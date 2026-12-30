use super::*;
use crate::local_resources::{discover, projects, Change};
use crate::store::Edit;
use serde_json::json;
use std::fs;
use std::os::unix::fs::{symlink, PermissionsExt};
use std::time::Instant;

fn fixture() -> (tempfile::TempDir, Probe) {
    let dir = tempfile::tempdir_in("/private/tmp").unwrap();
    let home = dir.path();
    let bin = home.join(".local/bin");
    let config = home.join(".codex/config.toml");
    fs::create_dir_all(&bin).unwrap();
    fs::create_dir_all(config.parent().unwrap()).unwrap();
    let server = bin.join("fixture-mcp");
    fs::write(&server, [0xcf, 0xfa, 0xed, 0xfe]).unwrap();
    fs::set_permissions(&server, fs::Permissions::from_mode(0o700)).unwrap();
    fs::write(
        config,
        format!(
            "[mcp_servers.notes]\ncommand='{}'\ndisabled_tools=['excluded']\n",
            server.display()
        ),
    )
    .unwrap();
    let selected = discover(home).items.remove(0);
    let receipt =
        serde_json::to_value(preview::inspect(home, &selected.id, &selected.revision).unwrap())
            .unwrap();
    let request = serde_json::from_value(json!({"projectId":1,"item":{"id":selected.id,
        "revision":selected.revision,"serverId":receipt["servers"][0]["id"]}}))
    .unwrap();
    (dir, request)
}

#[test]
fn rejects_relative_executable_paths_and_untrusted_command_or_environment() {
    let (dir, probe) = fixture();
    let home = dir.path();
    let plan = probe.resolve(home).unwrap();
    assert_eq!(plan.name, "notes");
    for cmd in [
        "node",
        "./mcp",
        "/bin/sh",
        "/usr/bin/env",
        "/usr/local/bin/other",
    ] {
        let record = format!("command='{cmd}'").parse::<toml::Table>().unwrap();
        assert!(target(home, "notes".into(), record).is_err());
    }
    for bad in [
        "args=['-c','hi']",
        "args=['--token','private']",
        "enabled=false",
        "disabled=true",
        "url='https://example.invalid'",
        "env={KEY='synthetic'}",
        "cwd='/tmp'",
    ] {
        let input = format!("command='{}'\n{bad}", plan.exe.display())
            .parse::<toml::Table>()
            .unwrap();
        assert!(target(home, "notes".into(), input).is_err());
    }
    assert!(serde_json::from_value::<Probe>(
        json!({"projectId":1,"item":probe.item,"serverName":"other"})
    )
    .is_err());
    let old = plan.exe.with_extension("replaced");
    fs::rename(&plan.exe, &old).unwrap();
    symlink(&old, &plan.exe).unwrap();
    assert!(probe.resolve(home).is_err());
    fs::remove_file(&plan.exe).unwrap();
    fs::write(&plan.exe, "#!/bin/sh\n").unwrap();
    fs::set_permissions(&plan.exe, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(probe.resolve(home).is_err());
}

#[test]
fn exact_project_version_and_active_selection_required_throughout_inspection() -> crate::Result<()>
{
    let (dir, mut request) = fixture();
    let mut store = Store::open(&dir.path().join("synthetic.sqlite"))?;
    for name in ["one", "two"] {
        store.edit(Edit::Project { name: name.into() })?;
    }
    assert!(request.check(&store).is_err());
    projects::apply(&mut store, 1, Some(Change::Select(request.item.clone())))?;
    store.edit(Edit::Select {
        project: Some(1),
        session: None,
    })?;
    request.check(&store).unwrap();
    let original = request.item.clone();
    request.item.revision = "0".repeat(64);
    assert!(request.check(&store).is_err());
    request.item = original;
    store.edit(Edit::Select {
        project: Some(2),
        session: None,
    })?;
    assert!(request.check(&store).is_err());
    request.project_id = 2;
    assert!(request.check(&store).is_err());
    fs::write(
        dir.path().join(".codex/config.toml"),
        "[mcp_servers.notes]\ncommand='other'",
    )?;
    assert!(request.resolve(dir.path()).is_err());
    Ok(())
}

// Standalone compiled peer exercises the same deny-default sandbox, process
// identity barrier and byte/time limits as production. No agent or external
// server is consulted. Each path uses the same fixed command with no args.
fn compile_peer(dir: &Path, body: &str) -> Target {
    let exe = dir.join(".local/bin/fixture-mcp");
    let src = dir.join("peer.c");
    fs::write(
        &src,
        format!(
            r#"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
int main(void) {{
  // The source is a synthetic sibling outside the private scratch directory.
  if (fopen(__FILE__, "r")) return 14;
  char line[1024];
  if (!fgets(line,sizeof(line),stdin) || !strstr(line,"initialize")) return 10;
  {}
  return 0;
}}
"#,
            body
        ),
    )
    .unwrap();
    assert!(std::process::Command::new("/usr/bin/clang")
        .args(["-o"])
        .arg(&exe)
        .arg(&src)
        .status()
        .unwrap()
        .success());
    Target {
        name: "notes".into(),
        hash: executable_hash(&exe).unwrap(),
        exe,
        args: vec![],
        allowed: None,
        excluded: vec!["excluded".into()],
    }
}

#[test]
fn runs_readonly_initialize_and_tools_list_without_calling_tools() {
    let (dir, request) = fixture();
    let script = r#"
        if (getenv("PATH") || !getenv("HOME") || strcmp(getenv("HOME"),getenv("TMPDIR")) != 0) return 13;
        puts("{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"protocolVersion\":\"2025-06-18\",\"capabilities\":{\"tools\":{}},\"serverInfo\":{\"name\":\"fake\",\"version\":\"1\"}}}");
        fflush(stdout);
        if (!fgets(line,sizeof(line),stdin) || !strstr(line,"notifications/initialized")) return 11;
        if (!fgets(line,sizeof(line),stdin) || !strstr(line,"tools/list")) return 12;
        puts("{\"jsonrpc\":\"2.0\",\"method\":\"notifications/message\",\"params\":{\"text\":\"private\"}}");
        puts("{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"tools\":[{\"name\":\"read_item\",\"description\":\"private\"},{\"name\":\"excluded\"},{\"name\":\"api_key\"}]}}");
        fflush(stdout);
        if (fgets(line,sizeof(line),stdin)) return 99;
    "#;
    let peer = compile_peer(dir.path(), script);
    assert!(request.resolve(dir.path()).unwrap() == peer);
    let out = transport::discover(dir.path(), &peer, TIMEOUT, || Ok(())).unwrap();
    assert_eq!(out.protocol, "2025-06-18");
    assert_eq!(out.tools, ["read_item"]);
    assert!(out.partial);
    let receipt = serde_json::to_value(Receipt {
        project_id: 1,
        item: request.item,
        server: peer.name,
        protocol: out.protocol,
        tools: out.tools,
        partial: out.partial,
    })
    .unwrap();
    for term in [
        "private",
        "description",
        "excluded",
        "api_key",
        "fixture-mcp",
    ] {
        assert!(!receipt.to_string().contains(term));
    }
    let failed = compile_peer(dir.path(), &format!("{script}\n return 17;"));
    assert_eq!(
        transport::discover(dir.path(), &failed, TIMEOUT, || Ok(())).err(),
        Some("transport")
    );
}

#[test]
fn unterminated_frame_is_bounded_and_revocation_interrupts_a_silent_peer() {
    let (dir, _) = fixture();
    let plan = compile_peer(
        dir.path(),
        r#"fputs("{",stdout); fflush(stdout); sleep(8);"#,
    );
    let start = Instant::now();
    let failure =
        transport::discover(dir.path(), &plan, Duration::from_millis(400), || Ok(())).err();
    assert_eq!(failure, Some("timeout"));
    assert!(start.elapsed() < Duration::from_secs(4));
    let start = Instant::now();
    let revoked = transport::discover(dir.path(), &plan, TIMEOUT, || {
        if start.elapsed() > Duration::from_millis(220) {
            Err("project")
        } else {
            Ok(())
        }
    });
    assert_eq!(revoked.err(), Some("project"));
    assert!(start.elapsed() < Duration::from_secs(4));
}

#[test]
fn oversized_frame_and_non_mcp_response_never_become_a_tool_inventory() {
    let (dir, _) = fixture();
    let peer = compile_peer(
        dir.path(),
        r#"for(int i=0;i<300000;i++) putchar('x'); fflush(stdout);"#,
    );
    assert_eq!(
        transport::discover(dir.path(), &peer, TIMEOUT, || Ok(())).err(),
        Some("limit")
    );
    let bad = compile_peer(
        dir.path(),
        r#"puts("{\"jsonrpc\":\"2.0\",\"id\":1,\"error\":{\"message\":\"private\"}}");"#,
    );
    assert_eq!(
        transport::discover(dir.path(), &bad, TIMEOUT, || Ok(())).err(),
        Some("protocol")
    );
    assert_eq!(
        transport::discover(dir.path(), &peer, TIMEOUT, || Ok(())).err(),
        Some("changed")
    );
}

#[test]
fn quit_cancels_a_running_confined_peer_and_waits_for_marker_cleanup() {
    use std::sync::mpsc;
    let (dir, _) = fixture();
    let peer = compile_peer(
        dir.path(),
        r#"fputs("{",stdout); fflush(stdout); sleep(8);"#,
    );
    let root = dir.path();
    let owner = Host::default();
    let (tx, rx) = mpsc::channel();
    std::thread::scope(|scope| {
        let worker = scope.spawn(|| {
            let lease = owner.begin().unwrap();
            let ticks = std::cell::Cell::new(0);
            transport::discover(root, &peer, TIMEOUT, || {
                if blocks_update(root) {
                    ticks.set(ticks.get() + 1);
                    // Past both pre-exec checks and the initial RPC write,
                    // polling the deliberately silent peer.
                    if ticks.get() == 5 {
                        tx.send(()).unwrap();
                    }
                }
                lease.check()
            })
            .err()
        });
        rx.recv_timeout(Duration::from_secs(6)).unwrap();
        assert!(owner.active() && blocks_update(root));
        assert!(owner.begin().is_err());
        assert_eq!(marker::reconcile(root), Err("unsettled"));
        let start = Instant::now();
        assert!(owner.begin_close());
        assert!(start.elapsed() < Duration::from_secs(3));
        assert!(!owner.active() && !blocks_update(root));
        assert!(owner.begin().is_err());
        assert_eq!(worker.join().unwrap(), Some("closing"));
    });
    owner.resume();
    assert!(owner.begin().is_ok());
}

#[test]
fn closing_while_waiting_for_native_consent_does_not_need_the_main_thread() {
    use std::sync::{atomic::Ordering, mpsc};
    let owner = Host::default();
    let (ready, alerted) = mpsc::channel();
    let (_blocked, reply) = mpsc::channel();
    std::thread::scope(|scope| {
        let host = &owner;
        let worker = scope.spawn(move || {
            let lease = host.begin().unwrap();
            ready.send(lease.token()).unwrap();
            lease.confirmation(reply)
        });
        let token = alerted.recv_timeout(Duration::from_secs(2)).unwrap();
        assert!(owner.begin_close());
        assert!(token.load(Ordering::Acquire));
        assert_eq!(worker.join().unwrap(), Err("closing"));
    });
    owner.resume();
    let lease = owner.begin().unwrap();
    assert!(!owner.close_within(Duration::from_millis(5)));
    assert_eq!(lease.check(), Err("closing"));
    assert!(owner.begin().is_err());
    drop(lease);
    assert!(owner.begin().is_ok());
}
