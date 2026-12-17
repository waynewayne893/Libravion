//! The B-1 zero-inference measurement controller.
//!
//! The controller binds the candidate identity, the authorization window and
//! fresh isolated directories, takes the full installation inventory, proves
//! the host integrity, drives two ACP processes through the zero-prompt
//! sequence with a hard RPC whitelist, and writes the directory snapshot,
//! the raw protocol evidence and the ownership report.
//!
//! The controller never sends `session/prompt`: the whitelist is enforced by
//! the client before a frame is written to the peer, so the protection is
//! not a post hoc statistic.

use std::path::Path;
use std::process::Command;
use std::time::Duration;

use serde_json::{json, Value};

use crate::agent_adapter::dsh_acp::{AcpClient, StdioAcpTransport};
use crate::b1_controller_support::{
    git_output, inventory, now_epoch, snapshot, ALLOWED_RPC,
};
use crate::process_host::{host, IntegrityLevel, ProcessTree};

pub use crate::b1_controller_support::ControllerConfig;

/// The controller waits at most this long for one ACP answer.
const WAIT: Duration = Duration::from_secs(30);

/// The exact profile artifacts a booted rc.3 peer must have written.
pub const PROFILE_ARTIFACTS: [&str; 4] = [
    "package.json",
    "cordis.patch.yml",
    "cordis.yml",
    "pnpm-workspace.yaml",
];

/// The controller's own rule for the profile home: exactly the four rc.3
/// artifacts, no more and no less.
pub fn check_profile_home(dsh_home: &Path) -> Result<Vec<String>, String> {
    let acp = dsh_home.join("profiles").join("acp");
    let mut names = Vec::new();
    let entries = std::fs::read_dir(&acp)
        .map_err(|e| format!("the profile home is missing: {e}"))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("cannot read the profile home: {e}"))?;
        let name = entry.file_name().to_string_lossy().to_string();
        if !PROFILE_ARTIFACTS.contains(&name.as_str()) {
            return Err(format!("the profile home holds an unexpected artifact: {name}"));
        }
        names.push(name);
    }
    names.sort();
    if names.len() != PROFILE_ARTIFACTS.len() {
        return Err(format!("the profile home holds {} of 4 artifacts", names.len()));
    }
    Ok(names)
}

/// One controlled ACP process: the whitelist is installed before the first
/// frame, the zero-prompt sequence runs and the Job must clear.
fn run_process(
    config: &ControllerConfig,
    runtime_id: &str,
    create: bool,
    resume: Option<&str>,
) -> Result<Value, String> {
    let mut cmd = Command::new(&config.peer_command);
    cmd.args(&config.peer_args);
    cmd.current_dir(&config.workspace);
    cmd.env_clear();
    for (key, value) in &config.peer_env {
        cmd.env(key, value);
    }
    cmd.env("DSH_HOME", &config.dsh_home);
    cmd.env("LIBRAVION_WORKSPACE", &config.workspace);
    cmd.env("LIBRAVION_SESSIONS", &config.sessions);
    let (child, tree) = ProcessTree::spawn(&mut cmd, |owner, root| {
        owner.integrity == IntegrityLevel::Medium
            && root.integrity == IntegrityLevel::Medium
            && !root.elevated
    })
    .map_err(|e| format!("the controlled start failed: {e}"))?;
    let io = StdioAcpTransport::attach(child, true).map_err(|e| format!("the ACP pipe failed: {e}"))?;
    let mut client = AcpClient::new_for_runtime(runtime_id, io);
    // The whitelist is checked before a frame is written, so a prompt can
    // never reach the peer.
    client.restrict_to(&ALLOWED_RPC);
    let init = client
        .initialize(WAIT)
        .map_err(|e| format!("initialize failed: {e}"))?;
    let cwd = config.workspace.to_string_lossy().to_string();
    let mut created = String::new();
    if create {
        let opened = client
            .new_session(&cwd, WAIT)
            .map_err(|e| format!("session/new failed: {e}"))?;
        created = opened.session_id;
    }
    let listed = client
        .list_sessions(Some(&cwd), None, WAIT)
        .map_err(|e| format!("session/list failed: {e}"))?;
    let sessions: Vec<String> = listed.sessions.iter().map(|s| s.session_id.clone()).collect();
    if let Some(target) = resume {
        client
            .resume_session(target, &cwd, WAIT)
            .map_err(|e| format!("session/resume failed: {e}"))?;
    }
    for id in &sessions {
        let _ = client.close_session(id, WAIT);
    }
    let sent = client.sent_methods().to_vec();
    if sent.iter().any(|m| m == "session/prompt") {
        return Err("a prompt frame reached the peer".into());
    }
    let profile = check_profile_home(&config.dsh_home)?;
    client.shutdown();
    let mut active = tree.active().unwrap_or(u32::MAX);
    for _ in 0..100 {
        if active == 0 {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
        active = tree.active().unwrap_or(u32::MAX);
    }
    if active != 0 {
        return Err(format!("the job still holds {active} processes"));
    }
    Ok(json!({
        "runtime_id": runtime_id,
        "agent": init.agent_name,
        "created_session": created,
        "listed_sessions": sessions,
        "profile_artifacts": profile,
        "sent_methods": sent,
        "job_active_processes": active,
        "prompt_frames": 0,
    }))
}

/// Run the whole zero-inference measurement and return the report.
pub fn run(config: &ControllerConfig) -> Result<Value, String> {
    let started = now_epoch();
    if started < config.authorization_started || started >= config.authorization_expires {
        return Err("the authorization window is not open".into());
    }
    let head = git_output(&config.source, &["rev-parse", "HEAD"])?;
    let tree_sha = git_output(&config.source, &["rev-parse", "HEAD^{tree}"])?;
    if head != config.candidate_sha {
        return Err(format!("the working tree is at {head}, not the candidate"));
    }
    if tree_sha != config.candidate_tree {
        return Err(format!("the tree is {tree_sha}, not the candidate tree"));
    }
    if !git_output(&config.source, &["status", "--porcelain"])?.is_empty() {
        return Err("the working tree is not clean".into());
    }
    let identity = host().map_err(|e| format!("the host identity failed: {e}"))?;
    let level = format!("{:?}", identity.integrity).to_lowercase();
    if level != config.expect_integrity.to_lowercase() {
        return Err(format!("the host integrity is {level}, not {}", config.expect_integrity));
    }
    let inventory = inventory(&config.install)?;
    if inventory != config.expected_dependencies {
        return Err("the installation inventory does not match the authorized manifest".into());
    }
    for dir in [
        &config.workspace,
        &config.sessions,
        &config.agents_home,
        &config.dsh_home,
        &config.overlay,
    ] {
        std::fs::create_dir_all(dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
        if std::fs::read_dir(dir)
            .map_err(|e| format!("cannot read {}: {e}", dir.display()))?
            .next()
            .is_some()
        {
            return Err(format!("the isolated directory {} is not empty", dir.display()));
        }
    }
    let first = run_process(config, "b1-controller-1", true, None)?;
    let session = first["created_session"]
        .as_str()
        .map(str::to_string)
        .ok_or("the first process created no session")?;
    let second = run_process(config, "b1-controller-2", false, Some(&session))?;
    std::fs::create_dir_all(&config.evidence).ok();
    let snapshot = snapshot(&config.dsh_home)?;
    let report = json!({
        "candidate_sha": config.candidate_sha,
        "candidate_tree": config.candidate_tree,
        "authorization_started": config.authorization_started,
        "authorization_expires": config.authorization_expires,
        "measured_at": started,
        "host_integrity": level,
        "host_pid": identity.pid,
        "install_files": inventory.len(),
        "allowed_rpc": ALLOWED_RPC,
        "first_process": first,
        "second_process": second,
        "snapshot": snapshot,
        "ownership": {
            "first_job_active": first["job_active_processes"].clone(),
            "second_job_active": second["job_active_processes"].clone(),
            "prompt_frames": 0,
            "prompt_sent": false,
        },
    });
    let path = config.evidence.join("b1-controller-report.json");
    std::fs::write(&path, serde_json::to_vec_pretty(&report).unwrap_or_default())
        .map_err(|e| format!("cannot write the controller report: {e}"))?;
    Ok(report)
}
