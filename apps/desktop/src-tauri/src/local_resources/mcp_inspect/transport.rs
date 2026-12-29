//! Bounded MCP stdio over the existing Darwin process owner. No shell fallback.
use super::{executable_hash, valid_name, Check, Target, MAX_TOOLS};
use crate::native::darwin_session::{HonestStopVerdict, ObserveOnlySession};
use serde_json::{json, Value};
use std::{
    collections::BTreeSet,
    fs::File,
    io::{self, BufRead, BufReader, Write},
    os::fd::AsRawFd,
    path::Path,
    time::{Duration, Instant},
};

const MAX_FRAME: usize = 256 * 1024;
const TOTAL: usize = MAX_FRAME * 3;
const PROTOCOL: &str = "2025-06-18";

// Keep all filesystem paths out of executable SBPL text. Only the selected
// executable and the Apple runtime are readable. No network, fork, generic
// executable search, inherited HOME or ambient configuration access.
const PROFILE: &str = r#"(version 1)
(deny default)
(import "dyld-support.sb")
(allow process-exec (literal (param "SERVER")))
(allow file-read* file-map-executable
    (literal (param "SERVER"))
    (subpath "/usr/lib") (subpath "/System/Library"))
(allow file-read-metadata (literal "/") (literal "/usr") (literal "/System"))
(allow file-read* file-write* (subpath (param "TEMP")) (literal "/dev/null"))
(allow sysctl-read)
"#;

pub(super) struct Found {
    pub protocol: String,
    pub tools: Vec<String>,
    pub partial: bool,
}

fn remaining(deadline: Instant) -> Check<i32> {
    let time = deadline
        .checked_duration_since(Instant::now())
        .ok_or("timeout")?;
    Ok(time.as_millis().clamp(1, 160) as i32)
}

fn ready(pipe: &File, events: i16, deadline: Instant, check: &impl Fn() -> Check<()>) -> Check<()> {
    let mut pfd = libc::pollfd {
        fd: pipe.as_raw_fd(),
        events,
        revents: 0,
    };
    loop {
        check()?;
        let ms = remaining(deadline)?;
        // SAFETY: pfd has one initialized entry, borrowed from a live File.
        let result = unsafe { libc::poll(&mut pfd, 1, ms) };
        if result < 0 {
            if io::Error::last_os_error().kind() == io::ErrorKind::Interrupted {
                continue;
            }
            return Err("transport");
        }
        if result > 0 {
            remaining(deadline)?;
            if pfd.revents & events == 0 {
                return Err("transport");
            }
            return Ok(());
        }
    }
}

// Outgoing frames are fixed, smaller than PIPE_BUF and contain no user text.
fn send(
    pipe: &mut File,
    value: Value,
    deadline: Instant,
    check: &impl Fn() -> Check<()>,
) -> Check<()> {
    let mut bytes = serde_json::to_vec(&value).map_err(|_| "protocol")?;
    bytes.push(b'\n');
    if bytes.len() > 512 {
        return Err("limit");
    }
    ready(pipe, libc::POLLOUT, deadline, check)?;
    pipe.write_all(&bytes).map_err(|_| "transport")
}

fn response(
    input: &mut BufReader<File>,
    budget: &mut usize,
    id: u64,
    deadline: Instant,
    check: &impl Fn() -> Check<()>,
) -> Check<Value> {
    let mut frame = Vec::new();
    loop {
        remaining(deadline)?;
        if input.buffer().is_empty() {
            ready(input.get_ref(), libc::POLLIN, deadline, check)?;
        }
        let bytes = input.fill_buf().map_err(|_| "transport")?;
        if bytes.is_empty() {
            return Err("transport");
        }
        let pos = bytes.iter().position(|b| *b == b'\n');
        let n = pos.unwrap_or(bytes.len());
        let size = n + usize::from(pos.is_some());
        if frame.len() + n > MAX_FRAME || size > *budget {
            return Err("limit");
        }
        *budget -= size;
        frame.extend_from_slice(&bytes[..n]);
        input.consume(size);
        if pos.is_none() {
            continue;
        }
        let msg: Value = serde_json::from_slice(&frame).map_err(|_| "protocol")?;
        if msg["jsonrpc"] != "2.0" || msg.get("error").is_some() {
            return Err("protocol");
        }
        if msg.get("id").is_none()
            && msg.get("result").is_none()
            && msg["method"]
                .as_str()
                .is_some_and(|m| m.starts_with("notifications/"))
        {
            frame.clear();
            continue;
        }
        if msg["id"].as_u64() != Some(id)
            || msg.get("method").is_some()
            || !msg["result"].is_object()
        {
            return Err("protocol");
        }
        return Ok(msg);
    }
}

fn exchange(
    target: &Target,
    mut stdin: File,
    stdout: File,
    deadline: Instant,
    check: &impl Fn() -> Check<()>,
) -> Check<Found> {
    let mut input = BufReader::new(stdout);
    let mut budget = TOTAL;
    send(
        &mut stdin,
        json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{
            "protocolVersion":PROTOCOL, "capabilities":{},
            "clientInfo":{"name":"libravion-inspect","version":env!("CARGO_PKG_VERSION")}
        }}),
        deadline,
        check,
    )?;
    let init = response(&mut input, &mut budget, 1, deadline, check)?;
    let result = &init["result"];
    let protocol = result["protocolVersion"]
        .as_str()
        .filter(|v| matches!(*v, PROTOCOL | "2025-03-26" | "2024-11-05"))
        .ok_or("protocol")?;
    if !result["capabilities"]["tools"].is_object()
        || !result["serverInfo"]["name"].is_string()
        || !result["serverInfo"]["version"].is_string()
    {
        return Err("protocol");
    }
    send(
        &mut stdin,
        json!({"jsonrpc":"2.0","method":"notifications/initialized","params":{}}),
        deadline,
        check,
    )?;
    send(
        &mut stdin,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}),
        deadline,
        check,
    )?;
    let reply = response(&mut input, &mut budget, 2, deadline, check)?;
    project(&reply["result"], target, protocol)
}

fn project(result: &Value, target: &Target, protocol: &str) -> Check<Found> {
    let tools = result["tools"].as_array().ok_or("protocol")?;
    let mut names = BTreeSet::new();
    // A page can be partial. Never pass tool descriptions, schemas or
    // unreviewed instructions to the renderer or to a model.
    let mut partial = !result["nextCursor"].is_null();
    for tool in tools {
        let name = tool["name"].as_str().ok_or("protocol")?;
        if !valid_name(name)
            || target.excluded.iter().any(|n| n == name)
            || target
                .allowed
                .as_ref()
                .is_some_and(|list| !list.iter().any(|n| n == name))
        {
            partial = true;
            continue;
        }
        if names.len() >= MAX_TOOLS {
            partial = true;
            break;
        }
        if !names.insert(name.to_owned()) {
            return Err("protocol");
        }
    }
    Ok(Found {
        protocol: protocol.into(),
        tools: names.into_iter().collect(),
        partial,
    })
}

pub(super) fn discover(
    root: &Path,
    target: &Target,
    timeout: Duration,
    check: impl Fn() -> Check<()>,
) -> Check<Found> {
    let tmp = tempfile::Builder::new()
        .prefix("lv-mcp-inspect-")
        .tempdir_in("/private/tmp")
        .map_err(|_| "unsafe")?;
    let cwd = tmp.path();
    let path = cwd.to_str().ok_or("unsafe")?;
    let exe = target.exe.to_str().ok_or("unsafe")?;
    let server = format!("SERVER={exe}");
    let scratch = format!("TEMP={path}");
    let mut argv = vec!["-D", &server, "-D", &scratch, "-p", PROFILE, exe];
    argv.extend(target.args.iter().map(String::as_str));
    let env = [
        ("HOME".into(), path.into()),
        ("TMPDIR".into(), path.into()),
        ("NO_COLOR".into(), "1".into()),
    ];
    if executable_hash(&target.exe)? != target.hash {
        return Err("changed");
    }
    check()?;
    let mut marker = None;
    let spawned = ObserveOnlySession::spawn_guarded(
        Path::new("/usr/bin/sandbox-exec"),
        &argv,
        &env,
        cwd,
        |pinned| {
            check()?;
            marker = Some(super::marker::Marker::arm(root, pinned)?);
            check()?;
            Ok(())
        },
    );
    let (session, stdin, stdout, stderr) = spawned.map_err(|_| {
        if marker.is_some() || super::blocks_update(root) {
            "unsettled"
        } else {
            check().err().unwrap_or("unsafe")
        }
    })?;
    let marker = marker.ok_or("unsettled")?;
    let result = exchange(target, stdin, stdout, Instant::now() + timeout, &check);
    drop(stderr);
    // Closing the pipes and observing the process happens on every outcome,
    // including a silent server or a missing newline. No blocking drain.
    let evidence =
        session.close_and_observe(Duration::from_millis(200), Duration::from_secs(2), false);
    if !evidence.exit_confirmed
        || evidence.pgrp_empty_after_reap != Some(true)
        || evidence.verdict != HonestStopVerdict::PgrpConfirmedResidualsUnknown
    {
        return Err("unsettled");
    }
    marker.finish()?;
    if result.is_ok() && (evidence.forced || evidence.root != "WAIT:0") {
        return Err("transport");
    }
    check()?;
    result
}
