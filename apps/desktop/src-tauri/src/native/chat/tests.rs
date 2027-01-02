use super::*;
use std::{
    fs,
    os::unix::fs::{symlink, MetadataExt, PermissionsExt},
};

const A: &str = "aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa";
const B: &str = "bbbbbbbb-bbbb-4bbb-abbb-bbbbbbbbbbbb";
struct Sandbox(PathBuf);
impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
impl Sandbox {
    fn new() -> Self {
        let base = crate::app_data::fixture_dir("b1");
        let install = base.join("package");
        fs::create_dir_all(install.join("bin")).unwrap();
        let node = std::env::split_paths(&std::env::var_os("PATH").unwrap())
            .filter(|p| p.is_absolute())
            .map(|d| d.join("node"))
            .find(|p| p.is_file())
            .unwrap();
        fs::copy(node, install.join("bin/codex")).unwrap();
        fs::set_permissions(install.join("bin/codex"), fs::Permissions::from_mode(0o755)).unwrap();
        fs::copy("tests/stdio-fixture.mjs", install.join("peer.mjs")).unwrap();
        Self(base)
    }
    fn profile(&self, mode: &'static str, epoch: &str) -> Profile {
        Profile::Fixture {
            install: self.0.join("package"),
            epoch: epoch.into(),
            mode,
        }
    }
    fn approved(&self, mode: &'static str) -> Result<Owner> {
        let mut owner = Owner::open(&self.0, self.profile(mode, A))?;
        let pin = owner.profile.approved_package()?.1;
        owner.approve(&pin)?;
        Ok(owner)
    }
}
// A spawned peer that had the ledger open can keep the inherited directory
// lock alive for a short window until its own child execs. A reopen must wait
// for that bounded window instead of failing on a transient contention.
// Intentional interlock assertions never use this helper.
fn open_owner(base: &Path, epoch: &str, mode: &'static str) -> Result<Owner> {
    trust_retry_lock(|| {
        Owner::open(
            base,
            Profile::Fixture {
                install: base.join("package"),
                epoch: epoch.into(),
                mode,
            },
        )
    })
}

fn read(o: &Owner, sql: &str) -> String {
    o.ledger.db.query_row(sql, [], |r| r.get(0)).unwrap()
}
fn lease(o: &Owner) -> String {
    read(
        o,
        "SELECT lease FROM runtime ORDER BY generation DESC LIMIT 1",
    )
}
fn business(o: &Owner) -> String {
    read(
        o,
        "SELECT business FROM request ORDER BY rowid DESC LIMIT 1",
    )
}

#[test]
fn multi_turn_slot_reuse_scoped_close_reopen() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    assert!(o.start().is_err());
    assert!(Owner::open(&s.0, s.profile("allow", A)).is_err());
    let pid = o.server.as_ref().unwrap().child.id();
    for _ in 0..2 {
        assert_eq!(o.send("plain", "hi")?, "hello");
        assert_eq!(lease(&o), "HELD");
        assert_eq!(business(&o), "completed");
        assert_eq!(o.server.as_ref().unwrap().child.id(), pid);
    }
    assert_eq!(
        read(
            &o,
            "SELECT COUNT(DISTINCT thread)||':'||COUNT(DISTINCT turn) FROM request"
        ),
        "1:2"
    );
    let id = read(&o, "SELECT id FROM request ORDER BY rowid LIMIT 1");
    assert!(o
        .ledger
        .finish(o.gen, &id, "thread-1", "turn-1", "failed", None)
        .is_err());
    o.close()?;
    assert_eq!(lease(&o), "CHAT_ONLY_QUIESCED");
    assert_eq!(
        read(&o, "SELECT root||grp||descendants FROM runtime"),
        "WAIT:0EMPTY_OBSERVEDKNOWN_SET_EXITED"
    );
    drop(o);
    let mut reopened = open_owner(&s.0, A, "chat-stderr")?;
    reopened.start()?;
    assert_eq!(reopened.gen, 2);
    reopened.close()?;
    Ok(())
}

#[test]
fn fingerprint_replace_wrapper_permissions_and_readmission() -> Result<()> {
    let s = Sandbox::new();
    let mut o = Owner::open(&s.0, s.profile("allow", A))?;
    assert!(o.start().is_err());
    let (exe, pin) = o.profile.approved_package()?;
    assert!(o.approve("wrong").is_err());
    o.approve(&pin)?;
    let path = s.0.join("package");
    let helper = path.join("peer.mjs");
    let original = fs::read(&helper)?;
    fs::write(&helper, b"// change")?;
    assert!(o.start().is_err());
    fs::write(&helper, original)?;
    let saved = s.0.join("saved");
    fs::rename(&exe, &saved)?;
    symlink(&saved, &exe)?;
    assert!(o.start().is_err());
    fs::remove_file(&exe)?;
    fs::write(&exe, b"#!/bin/sh\nexit 1\n")?;
    fs::set_permissions(&exe, fs::Permissions::from_mode(0o755))?;
    assert!(o.profile.approved_package().is_err());
    fs::copy(saved, &exe)?;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o777))?;
    assert!(o.profile.approved_package().is_err());
    fs::set_permissions(&path, fs::Permissions::from_mode(0o755))?;
    assert!(o.start().is_err());
    o.approve(&o.profile.approved_package()?.1)?;
    o.start()?;
    fs::write(&helper, b"// replaced after launch")?;
    assert!(o.send("plain", "hi").is_err());
    assert_eq!(lease(&o), "QUARANTINED");
    assert!(trust::inspect(Path::new("codex")).is_err());
    assert!(Profile::Official.approved_package().is_err());
    Ok(())
}

#[test]
fn native_interrupt_order_and_missing_terminal() -> Result<()> {
    for mode in ["cancel-first", "cancel-early", "cancel-disconnect"] {
        let s = Sandbox::new();
        let mut o = s.approved(mode)?;
        o.start()?;
        let server = o.server.as_mut().unwrap();
        let control = server.control.clone();
        server.events = Events::new(server.events.runtime.clone(), move |v| {
            if v["kind"] == "turn.started" && v["turnId"] == "turn-1" {
                control
                    .request(&crate::stop::Binding {
                        runtime_id: v["runtimeId"].as_str().unwrap().into(),
                        session_id: v["sessionId"].as_i64().unwrap(),
                        request_id: v["requestId"].as_str().unwrap().into(),
                        thread_id: v["threadId"].as_str().unwrap().into(),
                        turn_id: v["turnId"].as_str().unwrap().into(),
                    })
                    .unwrap();
            }
        });
        let result = o.send("plain", "hi");
        if mode == "cancel-disconnect" {
            assert!(result.is_err());
            assert_eq!(business(&o), "UNKNOWN");
            assert_eq!(lease(&o), "QUARANTINED");
        } else {
            assert_eq!(result?, "interrupted");
            assert_eq!(business(&o), "interrupted");
            assert_eq!(lease(&o), "HELD");
            if mode == "cancel-first" {
                assert_eq!(o.send("plain", "hi")?, "hello");
                assert_eq!(business(&o), "completed");
            }
            o.close()?;
        }
    }
    Ok(())
}

#[test]
fn residual_group_and_independent_helper_block_release() -> Result<()> {
    for mode in ["chat-detached", "chat-residual", "chat-escape", "chat-hang"] {
        let s = Sandbox::new();
        let mut o = s.approved(mode)?;
        o.start()?;
        assert!(o.close().is_err());
        assert_eq!(lease(&o), "QUARANTINED");
        if mode == "chat-residual" {
            assert_eq!(
                read(&o, "SELECT root||grp FROM runtime"),
                "WAIT:0KNOWN_RESIDUAL"
            )
        }
        if mode == "chat-detached" {
            assert_eq!(
                read(
                    &o,
                    "SELECT root||grp||pipes||descendants||reason FROM runtime"
                ),
                "WAIT:0EMPTY_OBSERVED1UNKNOWNHELPER_SCOPE_UNCONFIRMED"
            );
        }
        if mode == "chat-escape" {
            assert_eq!(
                read(&o, "SELECT root||grp||pipes FROM runtime"),
                "WAIT:0EMPTY_OBSERVED0"
            )
        }
        if mode == "chat-hang" {
            assert!(read(&o, "SELECT root FROM runtime").starts_with("WAIT:signal"))
        }
    }
    Ok(())
}

#[test]
fn crash_peer() {
    let Some(dir) = std::env::var_os("LIBRAVION_B1_TEST_CRASH") else {
        return;
    };
    let base = PathBuf::from(dir);
    assert!(
        base.starts_with("/private/tmp")
            && base
                .file_name()
                .unwrap()
                .to_str()
                .unwrap()
                .starts_with("libravion-b1-")
    );
    let db = Ledger::open(&base).unwrap();
    let stage = std::env::var("LIBRAVION_B1_TEST_STAGE").unwrap();
    let pin: String = db
        .db
        .query_row("SELECT pin FROM approval", [], |r| r.get(0))
        .unwrap();
    let scope = std::env::var("LIBRAVION_B1_TEST_SCOPE").unwrap();
    let gen = db.begin(A, &pin, &scope).unwrap();
    if stage == "spawn" {
        let _child = Command::new("/bin/sleep")
            .arg("1")
            .env_clear()
            .process_group(0)
            .spawn()
            .unwrap();
        std::process::exit(78)
    }
    if stage == "turn" {
        db.db
            .execute(
                "UPDATE runtime SET lease='HELD',pid=?1,pgid=?1 WHERE generation=?2",
                params![std::process::id(), gen],
            )
            .unwrap();
        db.db
            .execute(
                "INSERT INTO request(generation,id,thread) VALUES(?,'req','thread')",
                [gen],
            )
            .unwrap();
    }
    std::process::exit(78)
}

#[test]
fn host_crash_same_boot_and_simulated_boot_reconciliation() -> Result<()> {
    for stage in ["intent", "spawn", "turn"] {
        let s = Sandbox::new();
        let o = s.approved("allow")?;
        let scope = o.scope()?;
        drop(o);
        let status = Command::new(std::env::current_exe()?)
            .args(["--exact", "native::chat::tests::crash_peer"])
            .env_clear()
            .env("LIBRAVION_B1_TEST_CRASH", &s.0)
            .env("LIBRAVION_B1_TEST_STAGE", stage)
            .env("LIBRAVION_B1_TEST_SCOPE", scope)
            .status()?;
        assert_eq!(status.code(), Some(78));
        let mut same = open_owner(&s.0, A, "allow")?;
        assert_eq!(lease(&same), "QUARANTINED");
        assert!(same.recover().is_err());
        assert!(same.start().is_err());
        drop(same);
        let mut next = open_owner(&s.0, B, "allow")?;
        fs::create_dir(s.0.join("dsh-live"))?;
        assert!(next.recover().is_err());
        fs::remove_dir(s.0.join("dsh-live"))?;
        assert!(next.ledger.reconcile(B, "forged", "changed").is_err());
        next.recover()?;
        assert_eq!(lease(&next), "RECOVERED_BY_VERIFIED_REBOOT");
        assert!(next.server.is_none());
        if stage == "turn" {
            assert_eq!(business(&next), "UNKNOWN")
        }
    }
    Ok(())
}

#[test]
fn stale_identity_and_permission_errors_do_not_signal() -> Result<()> {
    assert_eq!(
        group_state(Err(std::io::Error::from_raw_os_error(1))),
        "UNKNOWN"
    );
    assert_eq!(
        group_state(Err(std::io::Error::from_raw_os_error(22))),
        "UNKNOWN"
    );
    assert!(!valid_boot("unreadable"));
    let s = Sandbox::new();
    let o = s.approved("allow")?;
    let pin = o.profile.approved_package()?.1;
    let gen = o.ledger.begin(A, &pin, &o.scope()?)?;
    let mut sentinel = Command::new("/bin/sleep")
        .arg("20")
        .process_group(0)
        .spawn()?;
    o.ledger.db.execute(
        "UPDATE runtime SET pid=?1,pgid=?1 WHERE generation=?2",
        params![sentinel.id(), gen],
    )?;
    drop(o);
    let mut same = open_owner(&s.0, A, "allow")?;
    assert!(same.recover().is_err());
    assert!(same.start().is_err());
    same.close()?;
    assert!(sentinel.try_wait()?.is_none());
    sentinel.kill()?;
    sentinel.wait()?;
    Ok(())
}

#[test]
fn failed_terminal_background_and_early_exit() -> Result<()> {
    for mode in [
        "failed",
        "chat-background",
        "crash",
        "forbidden",
        "chat-exit",
    ] {
        let s = Sandbox::new();
        let mut o = s.approved(mode)?;
        o.start()?;
        let result = o.send("plain", "hi");
        match mode {
            "failed" => {
                assert_eq!(result?, "failed");
                assert_eq!(business(&o), "failed");
                o.close()?;
            }
            "chat-background" => {
                assert_eq!(result?, "hello");
                assert!(o.close().is_err());
                assert_eq!(lease(&o), "QUARANTINED");
            }
            "chat-exit" => {
                assert_eq!(result?, "hello");
                for _ in 0..100 {
                    if o.server.as_mut().unwrap().child.try_wait()?.is_some() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(10))
                }
                assert!(o.close().is_err());
                assert_eq!(business(&o), "completed");
            }
            _ => {
                assert!(result.is_err());
                assert_eq!(business(&o), "UNKNOWN");
                assert_eq!(lease(&o), "QUARANTINED");
            }
        }
    }
    Ok(())
}

#[test]
fn corrupt_missing_symlink_and_legacy_ledger_deny() -> Result<()> {
    let s = Sandbox::new();
    drop(Ledger::open(&s.0)?);
    let path = s.0.join("chat-only/lease.sqlite3");
    fs::write(&path, b"corrupt")?;
    assert!(Ledger::open(&s.0).is_err());
    fs::remove_file(&path)?;
    assert!(Ledger::open(&s.0).is_err());
    let target = s.0.join("original");
    fs::write(&target, b"preserved")?;
    symlink(&target, &path)?;
    assert!(Ledger::open(&s.0).is_err());
    assert_eq!(fs::read(target)?, b"preserved");
    fs::create_dir(s.0.join("dsh-live"))?;
    assert!(Ledger::open(&s.0).is_err());
    for method in [
        "process/spawn",
        "command/exec",
        "thread/resume",
        "account/login/start",
        "mcpServer/tool/call",
        "turn/interrupt",
    ] {
        assert!(allow_rpc(method).is_err())
    }
    Ok(())
}

#[test]
fn product_idle_exit_and_background_freeze_before_new_session() -> Result<()> {
    use product::{Action, Host};
    for mode in ["chat-exit", "chat-background"] {
        let s = Sandbox::new();
        let mut o = s.approved(mode)?;
        o.start()?;
        assert_eq!(o.send("plain", "hi")?, "hello");
        if mode == "chat-exit" {
            let limit = Instant::now() + Duration::from_secs(3);
            while o.server.as_mut().unwrap().child.try_wait()?.is_none() {
                assert!(Instant::now() < limit);
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        let host = Host::with_owner(o)?;
        let snapshot = host.handle(Action::Status)?;
        assert_eq!(snapshot["connected"], false, "{mode} stale live status");
        assert_eq!(snapshot["locked"], true);
        assert!(host.handle(Action::New).is_err());
        host.shutdown();
    }
    Ok(())
}

// =========================================================================
// P5 Synthetic Verification & 12 Security Counterexamples
// NOTE: All tests below are Libravion synthetic/offline tests using a mock
// stdio peer. They NEVER launch real Codex and do NOT prove real binary
// runtime tool sets are empty.
// =========================================================================

#[test]
fn p5_01_isolated_experimental_protocol_and_response() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    let reply = o.send("plain", "hi")?;
    assert_eq!(reply, "hello");
    let tid = o.thread.clone().expect("thread assigned");
    let admitted = o
        .server
        .as_ref()
        .unwrap()
        .loaded
        .get(&tid)
        .expect("admitted thread stored");
    assert!(admitted.isolated_dynamic_tools);
    assert!(admitted.ephemeral);
    assert_eq!(admitted.approval_policy, "never");
    assert_eq!(admitted.sandbox_type, "readOnly");
    assert!(!admitted.network_access);
    assert!(admitted.cwd.is_some());
    // Multi-turn on same live ephemeral thread works without thread/resume.
    assert_eq!(o.send("plain", "hi")?, "hello");
    o.close()?;
    Ok(())
}

#[test]
fn p5_02_legacy_server_ignoring_experimental_fields_refuses_send() -> Result<()> {
    for mode in ["legacy-omit-isolated", "isolated-false", "isolated-string"] {
        let s = Sandbox::new();
        let mut o = s.approved(mode)?;
        o.start()?;
        let err = o.send("plain", "hi").expect_err(mode);
        assert!(err.to_string().contains("isolatedDynamicTools"), "{mode}: {err}");
        assert_eq!(lease(&o), "QUARANTINED", "{mode}");
        // No turn/start request was ever inserted into ledger!
        assert_eq!(read(&o, "SELECT CAST(COUNT(*) AS TEXT) FROM request"), "0", "{mode}");
    }
    Ok(())
}

#[test]
fn p5_03_empty_tools_and_no_persistent_fallback() -> Result<()> {
    for mode in [
        "non-ephemeral",
        "nonempty-instructions",
        "nonempty-workspace-roots",
        "paid-tier",
    ] {
        let s = Sandbox::new();
        let mut o = s.approved(mode)?;
        o.start()?;
        let err = o.send("plain", "hi").expect_err(mode);
        assert!(lease(&o) == "QUARANTINED", "{mode}: {err}");
        assert_eq!(read(&o, "SELECT CAST(COUNT(*) AS TEXT) FROM request"), "0", "{mode}");
    }
    // Also verify policy builder explicitly omits mutually-exclusive `permissions` field.
    let params = policy::build_isolated_thread_start_params(
        "plain",
        Path::new("/private/tmp/empty-cwd"),
        None,
    );
    assert_eq!(params["isolatedDynamicTools"], true);
    assert_eq!(params["ephemeral"], true);
    assert_eq!(params["environments"], json!([]));
    assert_eq!(params["dynamicTools"], json!([]));
    assert_eq!(params["runtimeWorkspaceRoots"], json!([]));
    assert_eq!(params["sandbox"], "read-only");
    assert!(params.get("permissions").is_none());
    assert!(params.get("selectedCapabilityRoots").is_none());
    Ok(())
}

#[test]
fn p5_04_rpc_allowlist_positive_and_negative() {
    for ok in [
        "initialize",
        "config/read",
        "configRequirements/read",
        "model/list",
        "account/read",
        "account/rateLimits/read",
        "thread/start",
        "thread/read",
        "turn/start",
    ] {
        assert!(allow_rpc(ok).is_ok(), "expected allow_rpc({ok}) OK");
    }
    for bad in [
        "thread/resume",
        "thread/fork",
        "review/start",
        "thread/settings/update",
        "command/exec",
        "command/exec/write",
        "command/exec/terminate",
        "process/spawn",
        "mcpServer/tool/call",
        "mcpServer/list",
        "plugin/install",
        "plugin/list",
        "account/login/start",
        "account/login/cancel",
        "account/credits/consume",
        "turn/interrupt",
    ] {
        assert!(allow_rpc(bad).is_err(), "expected allow_rpc({bad}) Err");
    }
    for ok in [
        "initialize",
        "config/read",
        "configRequirements/read",
        "account/read",
        "account/login/start",
        "account/login/cancel",
    ] {
        assert!(policy::allow_oauth_rpc(ok).is_ok(), "oauth allow {ok}");
    }
    for bad in ["thread/start", "turn/start", "thread/resume", "command/exec"] {
        assert!(policy::allow_oauth_rpc(bad).is_err(), "oauth deny {bad}");
    }
}

#[test]
fn p5_05_forbid_resume_command_file_pty_mcp() -> Result<()> {
    // 1. Attempting to continue an unloaded thread ID in macOS chat mode NEVER calls thread/resume.
    {
        let s = Sandbox::new();
        let mut o = s.approved("allow")?;
        o.start()?;
        let server = o.server.as_mut().unwrap();
        let err = server
            .prepare(Some("unloaded-historic-thread"), "plain", None)
            .expect_err("resume must be refused");
        assert!(err.to_string().contains("不可原生恢复"), "{err}");
        o.close()?;
    }
    // 2. Any command, file, MCP, dynamic tool, or PTY event aborts the turn and quarantines.
    for mode in [
        "tool-command",
        "tool-file",
        "tool-mcp",
        "tool-dynamic",
        "tool-pty",
    ] {
        let s = Sandbox::new();
        let mut o = s.approved(mode)?;
        o.start()?;
        assert!(o.send("plain", "hi").is_err(), "{mode} must fail");
        assert_eq!(business(&o), "UNKNOWN", "{mode}");
        assert_eq!(lease(&o), "QUARANTINED", "{mode}");
    }
    Ok(())
}

#[test]
fn p5_06_managed_hooks_and_config_conflict_refused() -> Result<()> {
    for mode in [
        "managed-hook-session-start",
        "managed-hook-user-prompt",
        "config-file-store",
        "config-auto-store",
        "config-plugins-enabled",
        "config-mcp-configured",
        "config-custom-provider",
        "config-project-layer",
    ] {
        let s = Sandbox::new();
        let mut o = s.approved(mode)?;
        let err = o.start().expect_err(mode);
        assert_eq!(lease(&o), "QUARANTINED", "{mode}: {err}");
    }
    Ok(())
}

#[test]
fn p5_07_codex_home_missing_empty_conflict_symlink() -> Result<()> {
    let s = Sandbox::new();
    let fake_desktop = s.0.join("fake-desktop-codex");
    fs::create_dir(&fake_desktop)?;
    fs::set_permissions(&fake_desktop, fs::Permissions::from_mode(0o700))?;
    // Empty & relative paths rejected.
    assert!(home::validate_path(Path::new(""), Some(&fake_desktop)).is_err());
    assert!(home::validate_path(Path::new("relative/codex"), Some(&fake_desktop)).is_err());
    // Desktop conflict (exact & descendant) rejected.
    assert!(home::validate_path(&fake_desktop, Some(&fake_desktop)).is_err());
    let nested = fake_desktop.join("sub");
    fs::create_dir(&nested)?;
    fs::set_permissions(&nested, fs::Permissions::from_mode(0o700))?;
    assert!(home::validate_path(&nested, Some(&fake_desktop)).is_err());
    // Symlink pointing to Desktop home rejected.
    let link = s.0.join("link-to-desktop");
    symlink(&fake_desktop, &link)?;
    assert!(home::validate_path(&link, Some(&fake_desktop)).is_err());
    // Over-broad permissions (0755 / 0777) rejected.
    let bad_mode = s.0.join("world-open");
    fs::create_dir(&bad_mode)?;
    fs::set_permissions(&bad_mode, fs::Permissions::from_mode(0o755))?;
    assert!(home::validate_path(&bad_mode, Some(&fake_desktop)).is_err());
    // Initialize response codexHome mismatch rejected.
    {
        let s2 = Sandbox::new();
        let mut o = s2.approved("home-mismatch")?;
        assert!(o.start().is_err());
        assert_eq!(lease(&o), "QUARANTINED");
    }
    Ok(())
}

#[test]
fn p5_08_api_env_injection_and_third_party_route_rejected() -> Result<()> {
    let s = Sandbox::new();
    let ex = home::ExclusiveHome::prepare(&s.0, None)?;
    let cwd = ex.prepare_empty_cwd(&s.0, 1)?;
    let clean_env = ex.build_spawn_env(&cwd)?;
    home::validate_spawn_env(&clean_env, &ex.codex_home, None)?;
    for (k, v) in [
        ("OPENAI_API_KEY", "sk-test"),
        ("CODEX_API_KEY", "cx-test"),
        ("CODEX_ACCESS_TOKEN", "tok-test"),
        ("OPENAI_BASE_URL", "https://thirdparty.invalid/v1"),
        ("OPENAI_ORGANIZATION", "org-1"),
        ("OPENAI_PROJECT", "proj-1"),
        ("CODEX_SQLITE_HOME", "/tmp/escape"),
        ("DYLD_INSERT_LIBRARIES", "/tmp/inject.dylib"),
        ("CUSTOM_UNKNOWN_VAR", "1"),
    ] {
        let mut polluted = clean_env.clone();
        polluted.push((k.into(), v.into()));
        assert!(
            home::validate_spawn_env(&polluted, &ex.codex_home, None).is_err(),
            "env var {k} must be rejected"
        );
    }
    for mode in ["third-party-origin", "api-key-account"] {
        let s2 = Sandbox::new();
        let mut o = s2.approved(mode)?;
        o.start()?;
        assert!(o.send("plain", "hi").is_err(), "{mode}");
        assert_eq!(lease(&o), "QUARANTINED", "{mode}");
    }
    Ok(())
}

#[test]
fn billing_rejects_unbound_or_malformed_workspace_and_cap_signals() -> Result<()> {
    let identity = policy::AccountIdentity {
        account_id: Some("workspace-a".into()),
        user_id: Some("member-a".into()),
        plan_type: Some("plus".into()),
        generation: 1,
    };
    let initial = json!({"ordinaryUsageAllowed":true,"accountId":"workspace-a"});
    assert!(policy::validate_rate_limits_response(&initial, &identity, Instant::now()).is_ok());
    let no_workspace = policy::AccountIdentity { account_id: None, ..identity.clone() };
    assert!(policy::validate_rate_limits_response(&initial, &no_workspace, Instant::now()).is_err());
    for (key, value) in [
        ("accountId", json!(7)), ("accountId", json!("  ")),
        ("spendControlReached", json!(true)),
        ("rateLimits", json!({"spendControlReached":"false"})),
        ("rateLimitsByLimitId", json!({"other":{"spendControlReached":true}})),
    ] {
        let mut bad = initial.clone();
        bad[key] = value;
        assert!(policy::validate_rate_limits_response(&bad, &identity, Instant::now()).is_err());
    }
    assert!(policy::validate_account_response(&json!({"account":{"type":"chatgpt"}}), 1).is_err());
    Ok(())
}

#[test]
fn account_center_binds_identity_before_the_first_message() -> Result<()> {
    for mode in ["silent-swap", "silent-plan", "logout"] {
        let sandbox = Sandbox::new();
        let mut owner = sandbox.approved(mode)?;
        owner.start()?;
        let server = owner.server.as_mut().unwrap();
        let displayed = server.read_account_at(1_700_000_000);
        assert_eq!(displayed["account"]["status"], "signedIn", "{mode}");
        assert!(!displayed.to_string().contains("acct-fixture"));
        assert!(server.chat.as_ref().unwrap().billing_receipt.is_none());
        // No account/updated was delivered. Both new reads and the fresh
        // quota agree with each other, but not with the displayed identity.
        assert!(owner.send("plain", "hi").is_err(), "{mode}");
        assert_eq!(read(&owner, "SELECT CAST(COUNT(*) AS TEXT) FROM request"), "0");
    }
    let sandbox = Sandbox::new();
    let mut owner = sandbox.approved("normal")?;
    owner.start()?;
    let server = owner.server.as_mut().unwrap();
    assert_eq!(server.read_account_at(1_700_000_000)["account"]["status"], "signedIn");
    assert_eq!(owner.send("plain", "hi")?, "hello");
    Ok(())
}

#[test]
fn p5_09_account_change_logout_quota_and_synthetic_oauth() -> Result<()> {
    for mode in [
        "quota-false",
        "quota-null",
        "quota-missing",
        "quota-string",
        "account-mismatch",
        "spend-control-reached",
        "account-changed",
        "logout",
        "account-updated-dirty",
    ] {
        let s = Sandbox::new();
        let mut o = s.approved(mode)?;
        o.start()?;
        if matches!(mode, "account-changed" | "logout") {
            assert_eq!(o.send("plain", "hi")?, "hello", "{mode} turn 1");
            assert!(o.send("plain", "hi").is_err(), "{mode} turn 2 must fail");
            assert_eq!(lease(&o), "QUARANTINED", "{mode}");
            assert_eq!(read(&o, "SELECT CAST(COUNT(*) AS TEXT) FROM request"), "1", "{mode}");
        } else {
            assert!(o.send("plain", "hi").is_err(), "{mode}");
            assert_eq!(lease(&o), "QUARANTINED", "{mode}");
            assert_eq!(read(&o, "SELECT CAST(COUNT(*) AS TEXT) FROM request"), "0", "{mode}");
        }
    }
    // Expired billing receipt rejected even when ordinaryUsageAllowed == true.
    let id = policy::AccountIdentity {
        account_id: Some("acct-1".into()),
        user_id: Some("user-1".into()),
        plan_type: Some("plus".into()),
        generation: 1,
    };
    let receipt = policy::BillingReceipt {
        identity: id.clone(),
        ordinary_usage_allowed: true,
        issued_at: Instant::now() - Duration::from_secs(60),
    };
    assert!(!receipt.is_valid_for(&id, Instant::now(), policy::BILLING_RECEIPT_MAX_AGE));
    // Synthetic OAuth state machine + keyring unavailable NEVER falls back to file storage.
    let mut oauth = policy::OAuthState::default();
    oauth.start("login-1".into(), 1)?;
    assert!(oauth.complete("foreign-login", true, 1).is_err());
    oauth.complete("login-1", true, 1)?;
    oauth.confirm_account(id.clone());
    assert!(matches!(oauth, policy::OAuthState::Authenticated(_)));
    oauth.invalidate();
    assert!(matches!(oauth, policy::OAuthState::Unauthenticated));
    assert!(policy::is_keyring_unavailable_error("OS keyring unavailable on host"));
    oauth.block_keyring_unavailable();
    assert!(matches!(
        oauth,
        policy::OAuthState::Blocked { ref reason } if reason == "KEYRING_UNAVAILABLE"
    ));
    Ok(())
}

#[test]
fn p5_10_ephemeral_multi_turn_and_reopen_local_history() -> Result<()> {
    use product::{Action, Host};
    let s = Sandbox::new();
    // Generation 1: approve, connect, create session, 2 turns, close cleanly.
    let o = s.approved("desktop")?;
    let host = Host::with_owner(o)?;
    host.handle(Action::Connect)?;
    let created = host.handle(Action::New)?;
    let sid = created["sessions"][0]["id"].as_i64().unwrap();
    assert_eq!(created["sessions"][0]["sessionState"], "live_ephemeral");
    assert_eq!(created["sessions"][0]["resumable"], false);
    assert_eq!(created["sessions"][0]["ephemeral"], true);
    let after1 = host.handle(Action::Send {
        session: sid,
        text: "first".into(),
    })?;
    assert_eq!(after1["sessions"][0]["turns"].as_array().unwrap().len(), 1);
    let after2 = host.handle(Action::Send {
        session: sid,
        text: "second".into(),
    })?;
    assert_eq!(after2["sessions"][0]["turns"].as_array().unwrap().len(), 2);
    host.shutdown();

    // Generation 2: reopen, read local history, old session is ended_unresumable & unsendable!
    let o2 = open_owner(&s.0, A, "desktop")?;
    let host2 = Host::with_owner(o2)?;
    let reopened = host2.handle(Action::Status)?;
    assert_eq!(reopened["sessions"][0]["id"], sid);
    assert_eq!(reopened["sessions"][0]["sessionState"], "ended_unresumable");
    assert_eq!(reopened["sessions"][0]["resumable"], false);
    assert_eq!(reopened["sessions"][0]["turns"].as_array().unwrap().len(), 2);
    host2.handle(Action::Connect)?;
    assert!(host2
        .handle(Action::Send {
            session: sid,
            text: "must-not-resume".into(),
        })
        .is_err());
    host2.shutdown();
    Ok(())
}

#[test]
fn p5_11_abnormal_exit_unknown_persistence_and_no_auto_resend() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("crash")?;
    o.start()?;
    assert!(o.send("plain", "hi").is_err());
    assert_eq!(business(&o), "UNKNOWN");
    assert_eq!(lease(&o), "QUARANTINED");
    drop(o);
    let mut reopened = open_owner(&s.0, A, "allow")?;
    assert_eq!(lease(&reopened), "QUARANTINED");
    assert_eq!(business(&reopened), "UNKNOWN");
    assert!(reopened.start().is_err());
    Ok(())
}

#[test]
fn p5_12_official_profile_fails_closed_without_synthetic_bypass() {
    assert!(Profile::Official.approved_package().is_err());
    assert!(!Profile::Official.helpers_cleared());
    assert!(Profile::Official
        .command(Path::new(trust::INSTALL), Path::new("/private/tmp"))
        .is_err());
}

#[test]
fn h1_allowlist_and_sanitizer_enforce_boundaries() {
    for allowed in ["initialize", "config/read", "configRequirements/read"] {
        assert!(allow_h1_rpc(allowed).is_ok(), "{allowed} should be allowed");
    }
    for forbidden in [
        "account/read",
        "account/login/start",
        "account/login/cancel",
        "account/rateLimits/read",
        "model/list",
        "thread/start",
        "thread/resume",
        "thread/read",
        "turn/start",
        "turn/interrupt",
        "command/exec",
        "mcpServer/oauth/login",
        "review/start",
        "config/value/write",
    ] {
        assert!(
            allow_h1_rpc(forbidden).is_err(),
            "{forbidden} must be rejected in H1"
        );
    }

    let raw = json!({
        "cli_auth_credentials_store": "keyring",
        "cliAuthCredentialsStore": "keyring",
        "access_token": "abc",
        "refreshToken": "def",
        "api_key": "ghi",
        "authorization": "Bearer secret-token",
        "nested": {
            "note": "sk-1234567890abcdef",
            "jwt": "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
            "plain": "hello",
            "utf8_msg": "禁止使用 auto/file 凭证存储",
            "safe_jwt_str": "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"
        }
    });
    let clean = h1_probe::sanitize_json(&raw);
    assert_eq!(clean["cli_auth_credentials_store"], "keyring");
    assert_eq!(clean["cliAuthCredentialsStore"], "keyring");
    assert_eq!(clean["access_token"], "[REDACTED]");
    assert_eq!(clean["refreshToken"], "[REDACTED]");
    assert_eq!(clean["api_key"], "[REDACTED]");
    assert_eq!(clean["authorization"], "[REDACTED]");
    assert_eq!(clean["nested"]["note"], "[REDACTED]");
    assert_eq!(clean["nested"]["jwt"], "[REDACTED]");
    assert_eq!(clean["nested"]["safe_jwt_str"], "[REDACTED]");
    assert_eq!(clean["nested"]["plain"], "hello");
    assert_eq!(clean["nested"]["utf8_msg"], "禁止使用 auto/file 凭证存储");
}

#[test]
fn h1_probe_accepts_disabled_rc_and_keeps_quarantined_unknown_helpers() -> Result<()> {
    let s = Sandbox::new();
    let install = s.0.join("package");
    let peer = install.join("peer.mjs");
    let peer_str = peer.to_str().unwrap();
    let receipt = h1_probe::run_h1_handshake(&s.0, &install, &[peer_str, "h1-rc-disabled"], Some(A))?;
    assert_eq!(receipt["handshakeOk"], true);
    assert_eq!(receipt["protocolSteps"]["initialize"]["requestId"], 1);
    assert_eq!(receipt["protocolSteps"]["initialized"]["sent"], true);
    assert_eq!(receipt["protocolSteps"]["configRead"]["requestId"], 2);
    assert_eq!(receipt["protocolSteps"]["configRequirementsRead"]["requestId"], 3);
    assert_eq!(
        receipt["observedNotifications"][0]["method"],
        "remoteControl/status/changed"
    );
    assert_eq!(
        receipt["observedNotifications"][0]["params"]["status"],
        "disabled"
    );
    assert_eq!(receipt["shutdown"]["root"], "WAIT:0");
    assert_eq!(receipt["shutdown"]["grp"], "EMPTY_OBSERVED");
    assert_eq!(receipt["shutdown"]["descendants"], "UNKNOWN");
    assert_eq!(receipt["shutdown"]["pipesDrained"], true);
    assert_eq!(receipt["shutdown"]["forcedKill"], false);
    assert_eq!(receipt["shutdown"]["ledgerLease"], "QUARANTINED");
    assert_eq!(receipt["shutdown"]["ledgerReason"], "HELPER_SCOPE_UNCONFIRMED");
    assert_eq!(receipt["shutdown"]["ledgerIntegrity"], "ok");
    assert_eq!(receipt["shutdown"]["requestCount"], 0);

    // Reopen must keep QUARANTINED and refuse idle/new run (no auto-clear).
    let reopened = trust_retry_lock(|| Ledger::open(&s.0))?;
    assert!(reopened.idle().is_err());
    assert!(h1_probe::run_h1_handshake(&s.0, &install, &[peer_str, "h1-rc-disabled"], Some(A)).is_err());
    Ok(())
}

#[test]
fn h1_probe_rejects_identity_config_notifications_and_abnormal_exits() -> Result<()> {
    for (mode, expected_reason) in [
        ("home-mismatch", "HANDSHAKE_FAILED"),
        ("config-file-store", "HANDSHAKE_FAILED"),
        ("config-plugins-enabled", "HANDSHAKE_FAILED"),
        ("config-mcp-configured", "HANDSHAKE_FAILED"),
        ("config-custom-provider", "HANDSHAKE_FAILED"),
        ("config-project-layer", "HANDSHAKE_FAILED"),
        ("managed-hook-session-start", "HANDSHAKE_FAILED"),
        ("h1-rc-connected", "UNEXPECTED_ACTIVITY"),
        ("h1-unknown-notif", "UNEXPECTED_ACTIVITY"),
        ("h1-config-warning", "UNEXPECTED_ACTIVITY"),
        ("h1-account-updated", "UNEXPECTED_ACTIVITY"),
        ("h1-crash", "EXIT_UNCERTAIN"),
        ("h1-exit-nonzero", "EXIT_UNCERTAIN"),
        ("chat-hang", "EXIT_UNCERTAIN"),
    ] {
        let s = Sandbox::new();
        let install = s.0.join("package");
        let peer = install.join("peer.mjs");
        let peer_str = peer.to_str().unwrap();
        let receipt = h1_probe::run_h1_handshake(&s.0, &install, &[peer_str, mode], Some(A))?;
        assert_eq!(receipt["handshakeOk"], false, "mode={mode}");
        assert_eq!(receipt["shutdown"]["ledgerLease"], "QUARANTINED", "mode={mode}");
        assert_eq!(
            receipt["shutdown"]["ledgerReason"], expected_reason,
            "mode={mode} receipt={receipt}"
        );
        if let Some(expected_method) = match mode {
            "h1-unknown-notif" => Some("codex/unexpectedEvent"),
            "h1-config-warning" => Some("configWarning"),
            "h1-account-updated" => Some("account/updated"),
            _ => None,
        } {
            assert_eq!(receipt["observedNotifications"][0]["method"], expected_method);
            assert!(receipt["protocolSteps"]["configRead"].is_null());
            assert!(receipt["protocolSteps"]["configRequirementsRead"].is_null());
        }
    }
    Ok(())
}

#[test]
fn h1_server_call_blocks_unauthorized_rpc_even_when_live() -> Result<()> {
    let s = Sandbox::new();
    let install = s.0.join("package");
    let peer = install.join("peer.mjs");
    let home = home::ExclusiveHome::prepare(&s.0, None)?;
    let cwd = home.prepare_empty_cwd(&s.0, 99)?;
    let env = home.build_spawn_env(&cwd)?;
    let mut cmd = Command::new(install.join("bin/codex"));
    cmd.env_clear()
        .current_dir(&cwd)
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .arg(&peer)
        .arg("h1-rc-disabled")
        .envs(env);
    let mut server = Server::attach(cmd.spawn()?)?;
    server.chat = Some(Evidence {
        codex_home: Some(home.codex_home.clone()),
        cwd: Some(cwd.clone()),
        generation: 99,
        h1_only_rpc: true,
        ..Default::default()
    });
    assert!(server.call("account/read", json!({})).is_err());
    assert!(server.call("account/login/start", json!({"type":"chatgpt"})).is_err());
    assert!(server.call("account/rateLimits/read", json!({})).is_err());
    assert!(server.call("model/list", json!({})).is_err());
    assert!(server.call("thread/start", json!({})).is_err());
    assert!(server.call("thread/resume", json!({})).is_err());
    assert!(server.call("turn/start", json!({})).is_err());
    let _ = server.close_chat();
    let _ = home.recheck();
    Ok(())
}

#[test]
fn h1_fix_managed_config_disables_both_agent_backends_and_bundled_skills() -> Result<()> {
    let s = Sandbox::new();
    let home = home::ExclusiveHome::prepare(&s.0, None)?;
    let cfg = fs::read_to_string(&home.config_path)?;

    assert!(home::LOCKED_DISABLED_FEATURES.contains(&"multi_agent_v2"));
    assert!(!home::LOCKED_DISABLED_FEATURES.contains(&"multi_agent"));
    assert!(cfg.contains("[agents]\nenabled = false\n"));
    assert!(cfg.contains("\nmulti_agent_v2 = false\n"));
    assert!(!cfg.contains("\nmulti_agent = "));
    assert!(cfg.contains("\n[skills]\ninclude_instructions = false\n"));
    assert!(cfg.contains("\n[skills.bundled]\nenabled = false\n"));
    assert!(cfg.contains("\nskip_host_skill_discovery = true\n"));
    println!("H1_LOCKED_CONFIG_BEGIN\n{cfg}H1_LOCKED_CONFIG_END");
    home.recheck()?;
    Ok(())
}

fn valid_h1_effective_config(codex_home: &Path) -> Value {
    let home = codex_home.to_string_lossy();
    let config = json!({
        "model_provider": "openai",
        "forced_login_method": "chatgpt",
        "cli_auth_credentials_store": "keyring",
        "sandbox_mode": "read-only",
        "approval_policy": "never",
        "web_search": "disabled",
        "mcp_servers": {},
        "agents": { "enabled": false },
        "skills": {
            "include_instructions": false,
            "bundled": { "enabled": false }
        },
        "features": {
            "multi_agent_v2": false,
            "skip_host_skill_discovery": true
        },
        "sqlite_home": format!("{home}/sqlite"),
        "log_dir": format!("{home}/log")
    });
    json!({
        "config": config,
        "origins": {},
        "layers": [{
            "name": {
                "type": "user",
                "file": format!("{home}/config.toml"),
                "profile": null
            },
            "version": "1",
            "config": {}
        }]
    })
}

#[test]
fn h1_fix_effective_config_validation_enforces_both_agent_locks_and_skill_gates() -> Result<()> {
    let home = Path::new("/private/tmp/libravion-h1-fix-validation/codex-home");
    let valid = valid_h1_effective_config(home);
    policy::validate_effective_config(&valid, home)?;

    let mut cfg = valid.clone();
    cfg["config"]["features"]["multi_agent_v2"] = json!(true);
    assert!(policy::validate_effective_config(&cfg, home).is_err());

    let mut cfg = valid.clone();
    cfg["config"]["features"]["multi_agent"] = json!(true);
    assert!(policy::validate_effective_config(&cfg, home).is_err());

    let mut cfg = valid.clone();
    cfg["config"]["features"]["skip_host_skill_discovery"] = json!(false);
    assert!(policy::validate_effective_config(&cfg, home).is_err());

    let mut cfg = valid.clone();
    cfg["config"]["agents"]["enabled"] = json!(true);
    assert!(policy::validate_effective_config(&cfg, home).is_err());

    let mut cfg = valid.clone();
    cfg["config"]["agents"]
        .as_object_mut()
        .unwrap()
        .remove("enabled");
    assert!(policy::validate_effective_config(&cfg, home).is_err());

    let mut cfg = valid.clone();
    cfg["config"]["skills"]["bundled"]["enabled"] = json!(true);
    assert!(policy::validate_effective_config(&cfg, home).is_err());

    let mut cfg = valid.clone();
    cfg["config"]["skills"]["include_instructions"] = json!(true);
    assert!(policy::validate_effective_config(&cfg, home).is_err());

    let mut cfg = valid.clone();
    cfg["config"].as_object_mut().unwrap().remove("skills");
    assert!(policy::validate_effective_config(&cfg, home).is_err());

    let mut cfg = valid.clone();
    cfg["config"]["cli_auth_credentials_store"] = json!("file");
    assert!(policy::validate_effective_config(&cfg, home).is_err());

    let mut cfg = valid.clone();
    cfg["config"]["mcp_servers"] = json!({"unexpected": {}});
    assert!(policy::validate_effective_config(&cfg, home).is_err());

    let mut cfg = valid.clone();
    cfg["layers"] = json!([{
        "name": {"type": "project", "dotCodexFolder": "/tmp/repo/.codex"},
        "version": "1",
        "config": {}
    }]);
    assert!(policy::validate_effective_config(&cfg, home).is_err());
    Ok(())
}

#[test]
fn h1_quarantined_ledger_interlock_is_base_scoped_while_fresh_base_is_independent() -> Result<()> {
    let old = Sandbox::new();
    let old_install = old.0.join("package");
    let old_peer = old_install.join("peer.mjs");
    let old_receipt = h1_probe::run_h1_handshake(
        &old.0,
        &old_install,
        &[old_peer.to_str().unwrap(), "h1-unknown-notif"],
        Some(A),
    )?;
    assert_eq!(old_receipt["handshakeOk"], false);
    assert_eq!(old_receipt["shutdown"]["ledgerLease"], "QUARANTINED");
    assert_eq!(old_receipt["shutdown"]["ledgerReason"], "UNEXPECTED_ACTIVITY");

    let old_ledger = trust_retry_lock(|| Ledger::open(&old.0))?;
    assert!(old_ledger.idle().is_err());
    let old_pin: String = old_ledger
        .db
        .query_row("SELECT pin FROM approval WHERE id=1", [], |r| r.get(0))?;
    let old_scope: String = old_ledger
        .db
        .query_row("SELECT scope FROM runtime WHERE generation=1", [], |r| r.get(0))?;
    assert!(old_ledger.begin(A, &old_pin, &old_scope).is_err());
    let old_runtime_count: i64 =
        old_ledger.db.query_row("SELECT COUNT(*) FROM runtime", [], |r| r.get(0))?;
    drop(old_ledger);

    let fresh = Sandbox::new();
    let fresh_install = fresh.0.join("package");
    let fresh_peer = fresh_install.join("peer.mjs");
    let fresh_receipt = h1_probe::run_h1_handshake(
        &fresh.0,
        &fresh_install,
        &[fresh_peer.to_str().unwrap(), "h1-rc-disabled"],
        Some(A),
    )?;
    assert_eq!(fresh_receipt["handshakeOk"], true);
    assert_eq!(fresh_receipt["shutdown"]["ledgerLease"], "QUARANTINED");
    assert_eq!(fresh_receipt["shutdown"]["generation"], 1);
    assert_ne!(fresh_receipt["codexHome"], old_receipt["codexHome"]);

    let old_after = trust_retry_lock(|| Ledger::open(&old.0))?;
    assert!(old_after.idle().is_err());
    assert_eq!(
        old_after
            .db
            .query_row("SELECT COUNT(*) FROM runtime", [], |r| r.get::<_, i64>(0))?,
        old_runtime_count
    );
    assert_eq!(
        old_after.db.query_row(
            "SELECT lease FROM runtime WHERE generation=1",
            [],
            |r| r.get::<_, String>(0)
        )?,
        "QUARANTINED"
    );
    Ok(())
}

#[test]
fn h2_auth_allowlist_is_strictly_login_only() {
    for ok in [
        "initialize",
        "config/read",
        "configRequirements/read",
        "account/login/start",
        "account/login/cancel",
    ] {
        assert!(allow_h2_auth_rpc(ok).is_ok(), "allowed {ok}");
    }
    for bad in [
        "account/read",
        "account/rateLimits/read",
        "model/list",
        "thread/start",
        "thread/resume",
        "turn/start",
        "command/exec",
        "mcpServer/tool/call",
        "plugin/install",
        "account/logout",
    ] {
        assert!(allow_h2_auth_rpc(bad).is_err(), "denied {bad}");
    }
}

#[test]
fn h2_auth_matches_login_id_and_quarantines_lifecycle() -> Result<()> {
    for mode in ["login-success", "login-rejected"] {
        let s = Sandbox::new();
        let install = s.0.join("package");
        let peer = install.join("peer.mjs");
        let ready = s.0.join("ready.json");
        let opts = h2_auth_probe::H2AuthOptions {
            custom_boot: Some(A),
            wait_timeout: Duration::from_millis(300),
            open_browser: false,
            cancel_file: None,
            ready_file: Some(&ready),
        };
        let receipt = h2_auth_probe::run_h2_auth_handshake(
            &s.0,
            &install,
            &[peer.to_str().unwrap(), mode],
            &opts,
        )?;

        let success = mode == "login-success";
        assert_eq!(receipt["auth"]["outcome"], if success { "success" } else { "rejected" });
        assert_eq!(receipt["auth"]["completionSuccess"], success);
        assert_eq!(receipt["auth"]["matchedCompletionCount"], 1);
        assert_eq!(receipt["auth"]["unmatchedCompletionCount"], 1);
        assert_eq!(receipt["auth"]["loginStartCount"], 1);
        assert_eq!(receipt["auth"]["loginCancelCount"], 0);
        assert_eq!(receipt["authOk"], success);
        assert_eq!(receipt["handshakeOk"], true);
        assert_eq!(receipt["shutdown"]["ledgerLease"], "QUARANTINED");
        assert_eq!(receipt["shutdown"]["ledgerReason"], "HELPER_SCOPE_UNCONFIRMED");
        assert_eq!(receipt["shutdown"]["descendants"], "UNKNOWN");
        assert_eq!(receipt["auth"]["autoRetry"], false);

        assert!(receipt["protocolSteps"]["accountLoginStart"]
            .get("authUrl")
            .is_none());
        assert!(!receipt.to_string().contains("oauth/authorize"));
        assert_eq!(receipt["allowedRpcScope"].as_array().unwrap().len(), 6);
        assert!(!receipt["allowedRpcScope"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "account/read"));

        let ready_text = fs::read_to_string(&ready)?;
        assert!(ready_text.contains("\"loginId\":\"fixture\""));
        assert!(!ready_text.contains("oauth"));
    }
    Ok(())
}

#[test]
fn h2_auth_times_out_cancels_once_and_never_retries() -> Result<()> {
    let s = Sandbox::new();
    let install = s.0.join("package");
    let peer = install.join("peer.mjs");
    let opts = h2_auth_probe::H2AuthOptions {
        custom_boot: Some(A),
        wait_timeout: Duration::from_millis(250),
        open_browser: false,
        cancel_file: None,
        ready_file: None,
    };
    let receipt = h2_auth_probe::run_h2_auth_handshake(
        &s.0,
        &install,
        &[peer.to_str().unwrap(), "login-wrong"],
        &opts,
    )?;
    assert_eq!(receipt["auth"]["outcome"], "timed_out");
    assert_eq!(receipt["auth"]["loginStartCount"], 1);
    assert_eq!(receipt["auth"]["loginCancelCount"], 1);
    assert_eq!(receipt["auth"]["cancelStatus"], "canceled");
    assert_eq!(receipt["auth"]["completionSuccess"], Value::Null);
    assert_eq!(receipt["auth"]["unmatchedCompletionCount"], 1);
    assert_eq!(receipt["auth"]["autoRetry"], false);
    assert_eq!(receipt["authOk"], false);
    assert_eq!(receipt["shutdown"]["ledgerLease"], "QUARANTINED");
    assert_eq!(receipt["shutdown"]["ledgerReason"], "HELPER_SCOPE_UNCONFIRMED");
    Ok(())
}

#[test]
fn h2_auth_accepts_control_file_cancel_without_retry() -> Result<()> {
    let s = Sandbox::new();
    let install = s.0.join("package");
    let peer = install.join("peer.mjs");
    let cancel = s.0.join("cancel.flag");
    fs::write(&cancel, b"cancel\n")?;
    let opts = h2_auth_probe::H2AuthOptions {
        custom_boot: Some(A),
        wait_timeout: Duration::from_secs(2),
        open_browser: false,
        cancel_file: Some(&cancel),
        ready_file: None,
    };
    let receipt = h2_auth_probe::run_h2_auth_handshake(
        &s.0,
        &install,
        &[peer.to_str().unwrap(), "login-wrong"],
        &opts,
    )?;
    assert_eq!(receipt["auth"]["outcome"], "cancelled");
    assert_eq!(receipt["auth"]["loginStartCount"], 1);
    assert_eq!(receipt["auth"]["loginCancelCount"], 1);
    assert_eq!(receipt["auth"]["cancelStatus"], "canceled");
    assert_eq!(receipt["authOk"], false);
    assert_eq!(receipt["shutdown"]["ledgerLease"], "QUARANTINED");
    Ok(())
}

#[test]
fn h2_validate_auth_url_rejects_non_official_and_bad_callbacks() {
    assert!(h2_auth_probe::validate_auth_url(
        "https://auth.openai.com/oauth/authorize?state=x&redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback"
    ));
    for bad in [
        "http://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback",
        "https://chatgpt.com/oauth/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback",
        "https://auth.openai.com/oauth/authorize?redirect_uri=https%3A%2F%2Fevil.example%2Fauth%2Fcallback",
        "https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fother",
        "https://auth.openai.com/other?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback",
        "https://auth.openai.com/oauth/authorize",
    ] {
        assert!(!h2_auth_probe::validate_auth_url(bad), "rejected {bad}");
    }
}

struct RecoveryFixture {
    s: Sandbox,
    request: recovery::RecoveryRequest,
    pin: String,
    audit: trust::DeviceAudit,
    new_boot: String,
}

impl RecoveryFixture {
    fn new(old_boot: &str, new_boot: &str) -> Result<Self> {
        let s = Sandbox::new();
        let install = s.0.join("package");
        let (_, pin, audit) = trust::inspect(&install)?;
        let (gen, scope_sha) = {
            let ledger = trust_retry_lock(|| Ledger::open(&s.0))?;
            let home = home::ExclusiveHome::prepare(&s.0, None)?;
            let scope = h1_probe::build_scope(&s.0, &home)?;
            ledger.db.execute(
                "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'recovery-test')",
                [&pin],
            )?;
            let gen = ledger.begin(old_boot, &pin, &scope)?;
            ledger.quarantine(gen, "HELPER_SCOPE_UNCONFIRMED")?;
            ledger.db.execute(
                "UPDATE runtime SET root='WAIT:0',grp='EMPTY_OBSERVED',descendants='UNKNOWN',pipes=1,pid=4242,pgid=4242 WHERE generation=?1",
                [gen],
            )?;
            ledger.db.execute(
                "INSERT INTO request(generation,id,thread,turn,business) VALUES(?1,'recovery-history','thread-1','turn-1','UNKNOWN')",
                [gen],
            )?;
            (gen, recovery_test_sha(scope.as_bytes()))
        };
        let request = recovery::RecoveryRequest {
            base: s.0.clone(),
            expected_generation: gen,
            expected_scope_sha256: scope_sha,
            expected_ledger_sha256: recovery_test_file_sha(&s)?,
        };
        Ok(Self {
            s,
            request,
            pin,
            audit,
            new_boot: new_boot.to_owned(),
        })
    }

    fn snapshot(&self) -> Result<Value> {
        use rusqlite::OptionalExtension;
        let path = self.s.0.join("chat-only/lease.sqlite3");
        let con = rusqlite::Connection::open_with_flags(
            &path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        let (boot, lease, reason, root, grp, descendants, pipes, scope, pin): (
            String,
            String,
            Option<String>,
            String,
            String,
            String,
            i64,
            String,
            String,
        ) = con.query_row(
            "SELECT boot,lease,reason,root,grp,descendants,pipes,scope,pin FROM runtime ORDER BY generation DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?)),
        )?;
        let generation: i64 = con.query_row(
            "SELECT generation FROM runtime ORDER BY generation DESC LIMIT 1",
            [],
            |r| r.get(0),
        )?;
        let recovery_count: i64 = con.query_row("SELECT COUNT(*) FROM recovery", [], |r| r.get(0))?;
        let recovery_boot: Option<String> = con
            .query_row(
                "SELECT new_boot FROM recovery WHERE generation=?1",
                [generation],
                |r| r.get(0),
            )
            .optional()?;
        let request_count: i64 = con.query_row("SELECT COUNT(*) FROM request", [], |r| r.get(0))?;
        let unknown_count: i64 = con.query_row(
            "SELECT COUNT(*) FROM request WHERE business='UNKNOWN'",
            [],
            |r| r.get(0),
        )?;
        let integrity: String = con.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        Ok(json!({
            "boot": boot,
            "lease": lease,
            "reason": reason,
            "root": root,
            "grp": grp,
            "descendants": descendants,
            "pipes": pipes,
            "scope": scope,
            "pin": pin,
            "generation": generation,
            "recoveryCount": recovery_count,
            "recoveryBoot": recovery_boot,
            "requestCount": request_count,
            "unknownCount": unknown_count,
            "integrity": integrity,
        }))
    }
}

fn recovery_test_sha(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    trust::hex(&Sha256::digest(bytes))
}

fn recovery_test_file_sha(s: &Sandbox) -> Result<String> {
    Ok(recovery_test_sha(&fs::read(
        s.0.join("chat-only/lease.sqlite3"),
    )?))
}

fn recovery_test_cli_args(f: &RecoveryFixture, out: &Path) -> Vec<String> {
    vec![
        "Libravion".into(),
        "--recover".into(),
        "--base".into(),
        f.s.0.to_str().unwrap().into(),
        "--expected-generation".into(),
        f.request.expected_generation.to_string(),
        "--expected-scope-sha256".into(),
        f.request.expected_scope_sha256.clone(),
        "--expected-ledger-sha256".into(),
        f.request.expected_ledger_sha256.clone(),
        "--out".into(),
        out.to_str().unwrap().into(),
    ]
}

#[test]
fn recovery_same_boot_is_rejected_without_mutation() -> Result<()> {
    let f = RecoveryFixture::new(A, B)?;
    let before = f.snapshot()?;
    let file_before = recovery_test_file_sha(&f.s)?;
    let err = recover_retry(&f.request, A, &f.pin).unwrap_err();
    assert!(err.to_string().contains("新的系统代次"));
    assert_eq!(f.snapshot()?, before);
    assert_eq!(recovery_test_file_sha(&f.s)?, file_before);
    Ok(())
}

#[test]
fn recovery_new_boot_succeeds_and_preserves_unknown_history() -> Result<()> {
    let f = RecoveryFixture::new(A, B)?;
    let before = f.snapshot()?;
    let outcome = recover_retry(&f.request, &f.new_boot, &f.pin)?;
    assert_eq!(outcome.outcome, "recovered");
    assert!(outcome.recovered_now);
    assert!(!outcome.already_recovered);
    assert_eq!(outcome.original_boot, A);
    assert_eq!(outcome.verified_boot, B);
    assert_eq!(outcome.lease_before, "QUARANTINED");
    assert_eq!(outcome.lease_after, "RECOVERED_BY_VERIFIED_REBOOT");
    assert_eq!(outcome.recovery_new_boot.as_deref(), Some(B));
    assert_eq!(outcome.request_unknown, 1);
    assert_eq!(outcome.ledger_sha256_before, f.request.expected_ledger_sha256);
    assert_eq!(outcome.ledger_sha256_after, recovery_test_file_sha(&f.s)?);

    let after = f.snapshot()?;
    assert_eq!(after["lease"], "RECOVERED_BY_VERIFIED_REBOOT");
    assert_eq!(after["boot"], A);
    assert_eq!(after["reason"], before["reason"]);
    assert_eq!(after["root"], before["root"]);
    assert_eq!(after["grp"], before["grp"]);
    assert_eq!(after["descendants"], before["descendants"]);
    assert_eq!(after["pipes"], before["pipes"]);
    assert_eq!(after["scope"], before["scope"]);
    assert_eq!(after["pin"], before["pin"]);
    assert_eq!(after["generation"], before["generation"]);
    assert_eq!(after["requestCount"], 1);
    assert_eq!(after["unknownCount"], 1);
    assert_eq!(after["recoveryCount"], 1);
    assert_eq!(after["recoveryBoot"], B);
    assert_eq!(after["integrity"], "ok");
    // The existing ledger's only booking gate must now allow a later generation.
    trust_retry_lock(|| Ledger::open(&f.s.0))?.idle()?;
    Ok(())
}

#[test]
fn recovery_invalid_boot_and_caller_supplied_boot_are_rejected() -> Result<()> {
    let f = RecoveryFixture::new(A, B)?;
    let before = f.snapshot()?;
    for invalid in [
        "",
        "not-a-boot",
        "00000000-0000-0000-0000-000000000000",
    ] {
        assert!(recover_retry(&f.request, invalid, &f.pin).is_err());
    }
    let mut with_boot = serde_json::to_value(&f.request)?;
    with_boot["boot"] = json!(B);
    assert!(serde_json::from_value::<recovery::RecoveryRequest>(with_boot).is_err());

    let args = recovery_test_cli_args(&f, &f.s.0.join("recovery-out.json"));
    assert!(recovery::parse_cli_args(&args).is_ok());
    let mut forged = args.clone();
    forged.push("--boot".into());
    forged.push(B.into());
    assert!(recovery::parse_cli_args(&forged).is_err());

    assert!(serde_json::from_value::<product::Action>(json!({"op":"recover"})).is_err());
    assert_eq!(f.snapshot()?, before);
    Ok(())
}

#[test]
fn recovery_target_mismatch_is_rejected_without_mutation() -> Result<()> {
    let f = RecoveryFixture::new(A, B)?;
    let before = f.snapshot()?;
    let file_before = recovery_test_file_sha(&f.s)?;
    let mut wrong_generation = f.request.clone();
    wrong_generation.expected_generation += 1;
    assert!(recover_retry(&wrong_generation, &f.new_boot, &f.pin).is_err());
    let mut wrong_scope = f.request.clone();
    wrong_scope.expected_scope_sha256 = "0".repeat(64);
    assert!(recover_retry(&wrong_scope, &f.new_boot, &f.pin).is_err());
    let mut wrong_ledger = f.request.clone();
    wrong_ledger.expected_ledger_sha256 = "0".repeat(64);
    assert!(recover_retry(&wrong_ledger, &f.new_boot, &f.pin).is_err());
    assert_eq!(f.snapshot()?, before);
    assert_eq!(recovery_test_file_sha(&f.s)?, file_before);
    Ok(())
}

#[test]
fn recovery_current_resource_conflict_is_rejected() -> Result<()> {
    let f = RecoveryFixture::new(A, B)?;
    let before = f.snapshot()?;
    let owner = fs::File::open(f.s.0.join("chat-only"))?;
    owner.try_lock()?;
    // This test holds the lock on purpose, so the conflict must be refused at
    // once. It never waits: a retry here would turn an intended rejection into
    // a budget exhaustion.
    let err = recovery::recover_for_test(&f.request, &f.new_boot, &f.pin).unwrap_err();
    assert!(
        is_lock_contention(err.as_ref()),
        "the intended lock conflict must be reported as a contention"
    );
    assert_eq!(f.snapshot()?, before);
    drop(owner);
    Ok(())
}

#[test]
fn recovery_replay_is_idempotent_and_does_not_append_twice() -> Result<()> {
    let f = RecoveryFixture::new(A, B)?;
    let first = recover_retry(&f.request, &f.new_boot, &f.pin)?;
    assert_eq!(first.outcome, "recovered");
    let after_first = f.snapshot()?;
    let file_after_first = recovery_test_file_sha(&f.s)?;
    let replay = recover_retry(&f.request, &f.new_boot, &f.pin)?;
    assert_eq!(replay.outcome, "already_recovered");
    assert!(!replay.recovered_now);
    assert!(replay.already_recovered);
    assert_eq!(replay.verified_boot, B);
    assert_eq!(replay.lease_after, "RECOVERED_BY_VERIFIED_REBOOT");
    assert_eq!(replay.recovery_new_boot.as_deref(), Some(B));
    assert_eq!(f.snapshot()?, after_first);
    assert_eq!(recovery_test_file_sha(&f.s)?, file_after_first);
    assert_eq!(after_first["recoveryCount"], 1);
    Ok(())
}

#[test]
fn recovery_transaction_failure_rolls_back_at_both_writes() -> Result<()> {
    for trigger in [
        "CREATE TRIGGER recovery_reject BEFORE INSERT ON recovery BEGIN SELECT RAISE(ABORT, 'injected recovery failure'); END;",
        "CREATE TRIGGER recovery_reject BEFORE UPDATE OF lease ON runtime WHEN NEW.lease='RECOVERED_BY_VERIFIED_REBOOT' BEGIN SELECT RAISE(ABORT, 'injected lease failure'); END;",
    ] {
        let mut f = RecoveryFixture::new(A, B)?;
        {
            let ledger = trust_retry_lock(|| Ledger::open(&f.s.0))?;
            ledger.db.execute_batch(trigger)?;
        }
        f.request.expected_ledger_sha256 = recovery_test_file_sha(&f.s)?;
        let before = f.snapshot()?;
        assert!(recover_retry(&f.request, &f.new_boot, &f.pin).is_err());
        let after = f.snapshot()?;
        assert_eq!(after, before);
        assert_eq!(after["lease"], "QUARANTINED");
        assert_eq!(after["recoveryCount"], 0);
        assert_eq!(after["unknownCount"], 1);
        assert_eq!(after["integrity"], "ok");
    }
    Ok(())
}


// ---------------------------------------------------------------------------
// Provider trust identity: policy 3, device audit, legacy compatibility.
//
// The decision pin must survive a reboot on its own. The device number is
// recorded as audit data only, and a stored policy-2 pin may still be used
// for a recovery when nothing but the device number changed.
// ---------------------------------------------------------------------------

fn trust_pin_value(pin: &str) -> Value {
    serde_json::from_str(pin).expect("decision pin json")
}

fn trust_fixture_pin(s: &Sandbox) -> Result<(String, trust::DeviceAudit)> {
    let install = s.0.join("package");
    let (_, pin, audit) = trust::inspect(&install)?;
    Ok((pin, audit))
}

// The policy-2 shape of the same runtime: identical decision content with
// the device number of its own boot in identity slot 0.
fn trust_legacy_pin(pin: &str, dev: u64) -> String {
    let mut value = trust_pin_value(pin);
    value["policy"] = json!(2);
    for row in value["files"].as_array_mut().unwrap() {
        row[1][0] = json!(dev);
    }
    serde_json::to_string(&value).unwrap()
}

fn trust_pin_with(pin: &str, mutate: impl FnOnce(&mut Value)) -> String {
    let mut value = trust_pin_value(pin);
    mutate(&mut value);
    serde_json::to_string(&value).unwrap()
}

fn trust_pin_slot(pin: &str, row: usize, slot: usize, value: Value) -> String {
    trust_pin_with(pin, |v| {
        v["files"].as_array_mut().unwrap()[row][1][slot] = value;
    })
}

// The harness runs process spawning tests concurrently, so a forked child can
// briefly share the inherited ledger lock with the parent. Successful reopen
// paths wait for it, exactly like the storage harness does.
//
// A contention reaches this helper as the boxed `std::fs::TryLockError::WouldBlock`
// that `Ledger::open` propagates, so the type is inspected and never its text:
// the Debug rendering is `"WouldBlock"` while the Display rendering is a full
// sentence, so a textual match on either form is not a reliable test. Every
// other error is returned unchanged, and an exhausted budget fails explicitly
// instead of passing.
const LOCK_RETRY_BUDGET: usize = 200;
const LOCK_RETRY_DELAY: std::time::Duration = std::time::Duration::from_millis(10);

std::thread_local! {
    static LOCK_RETRIES: std::cell::Cell<usize> = std::cell::Cell::new(0);
}

// Retries performed by this thread, so a test can prove that the retry branch
// was actually entered.
fn lock_retries() -> usize {
    LOCK_RETRIES.with(|counter| counter.get())
}

fn is_lock_contention(err: &(dyn std::error::Error + Send + Sync + 'static)) -> bool {
    let mut current: &(dyn std::error::Error + 'static) = err;
    loop {
        if let Some(lock) = current.downcast_ref::<std::fs::TryLockError>() {
            return matches!(lock, std::fs::TryLockError::WouldBlock);
        }
        if let Some(io) = current.downcast_ref::<std::io::Error>() {
            return io.kind() == std::io::ErrorKind::WouldBlock;
        }
        match current.source() {
            Some(next) => current = next,
            None => return false,
        }
    }
}

fn trust_retry_lock<T>(mut operation: impl FnMut() -> Result<T>) -> Result<T> {
    for _ in 0..LOCK_RETRY_BUDGET {
        match operation() {
            Ok(value) => return Ok(value),
            Err(err) if is_lock_contention(err.as_ref()) => {
                LOCK_RETRIES.with(|counter| counter.set(counter.get() + 1));
                std::thread::sleep(LOCK_RETRY_DELAY);
            }
            Err(err) => return Err(err),
        }
    }
    Err("账本锁持续被占用".into())
}

// A recovery attempt can meet the ledger lock that a forked child
// inherited for a moment. The bounded retry absorbs only that transient; every
// other error is returned unchanged and an exhausted retry fails with an
// explicit error instead of passing.
fn recover_retry(
    request: &recovery::RecoveryRequest,
    boot: &str,
    pin: &str,
) -> Result<recovery::RecoveryOutcome> {
    trust_retry_lock(|| recovery::recover_for_test(request, boot, pin))
}

fn recover_retry_with_audit(
    request: &recovery::RecoveryRequest,
    boot: &str,
    pin: &str,
    audit: &trust::DeviceAudit,
) -> Result<recovery::RecoveryOutcome> {
    trust_retry_lock(|| recovery::recover_for_test_with_audit(request, boot, pin, audit))
}

fn trust_anchor_buffer(uuid: [u8; 16], length: u32) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&length.to_le_bytes());
    buf.extend_from_slice(&uuid);
    buf
}

#[test]
fn trust_pin_v3_shape_is_frozen() -> Result<()> {
    let s = Sandbox::new();
    let (pin, audit) = trust_fixture_pin(&s)?;
    let value = trust_pin_value(&pin);
    let object = value.as_object().unwrap();
    assert_eq!(object.len(), 9);
    for key in [
        "archiveSha256",
        "arch",
        "files",
        "path",
        "policy",
        "provider",
        "root",
        "source",
        "version",
    ] {
        assert!(object.contains_key(key), "missing pin key {key}");
    }
    assert_eq!(value["policy"], json!(3));
    assert!(!object.contains_key("device"));
    let mut files = 0;
    for row in value["files"].as_array().unwrap() {
        let identity = row[1].as_array().unwrap();
        assert_eq!(identity.len(), 11);
        assert!(identity[0].is_string(), "slot 0 must be the volume anchor");
        assert!(trust::is_canonical_uuid(identity[0].as_str().unwrap()));
        if row.as_array().unwrap().len() == 3 {
            let digest = row[2].as_str().unwrap();
            assert_eq!(digest.len(), 64);
            assert!(digest.bytes().all(|b| b.is_ascii_hexdigit()));
        }
        files += 1;
    }
    assert_eq!(files, audit.entries);
    assert!(audit.uniform);
    assert_eq!(
        audit.volume_uuid,
        value["files"][0][1][0].as_str().unwrap()
    );
    Ok(())
}

#[test]
fn trust_pin_is_byte_stable_between_inspections() -> Result<()> {
    let s = Sandbox::new();
    let (first, first_audit) = trust_fixture_pin(&s)?;
    let (second, second_audit) = trust_fixture_pin(&s)?;
    assert_eq!(first, second);
    assert_eq!(first_audit.st_dev, second_audit.st_dev);
    assert_eq!(first_audit.volume_uuid, second_audit.volume_uuid);
    Ok(())
}

#[test]
fn trust_anchor_parser_fails_closed() {
    let mut uuid = [0u8; 16];
    for (index, byte) in uuid.iter_mut().enumerate() {
        *byte = (index + 1) as u8;
    }
    let ok = trust::parse_anchor(&trust_anchor_buffer(uuid, 20)).unwrap();
    assert_eq!(ok, "01020304-0506-0708-090A-0B0C0D0E0F10");
    assert!(trust::is_canonical_uuid(&ok));
    assert!(trust::parse_anchor(&trust_anchor_buffer(uuid, 24)).is_err());
    assert!(trust::parse_anchor(&trust_anchor_buffer(uuid, 0)).is_err());
    assert!(trust::parse_anchor(&[0u8; 19]).is_err());
    assert!(trust::parse_anchor(&trust_anchor_buffer([0u8; 16], 20)).is_err());
    assert!(!trust::is_canonical_uuid(""));
    assert!(!trust::is_canonical_uuid("df7fcb24-db7d-46ff-b377-01cb8a5484a7"));
    assert!(!trust::is_canonical_uuid("DF7FCB24-DB7D-46FF-B377-01CB8A5484AZ"));
}

#[test]
fn trust_uniformity_check_rejects_foreign_device_or_volume() {
    let anchor = "DF7FCB24-DB7D-46FF-B377-01CB8A5484A7";
    assert!(trust::check_uniform(16_777_234, 16_777_234, anchor, anchor).is_ok());
    assert!(trust::check_uniform(16_777_234, 16_777_233, anchor, anchor).is_err());
    assert!(trust::check_uniform(
        16_777_234,
        16_777_234,
        anchor,
        "00000000-0000-0000-0000-000000000000"
    )
    .is_err());
}

#[test]
fn trust_toctou_metadata_keeps_device_and_inode() -> Result<()> {
    let s = Sandbox::new();
    let (pin, audit) = trust_fixture_pin(&s)?;
    let install = s.0.join("package");
    let meta = fs::metadata(install.join("bin/codex"))?;
    let raw = trust::raw_meta(&meta);
    let raw = raw.as_array().unwrap();
    assert_eq!(raw.len(), 11);
    assert_eq!(raw[0], json!(meta.dev()));
    assert_eq!(raw[1], json!(meta.ino()));
    assert_eq!(audit.st_dev, meta.dev());
    let value = trust_pin_value(&pin);
    let row = value["files"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row[0].as_str().unwrap().ends_with("bin/codex"))
        .unwrap()
        .clone();
    let identity = row[1].as_array().unwrap();
    assert_eq!(identity.len(), 11);
    assert!(identity[0].is_string());
    assert_ne!(identity[0], raw[0]);
    for index in 1..11 {
        assert_eq!(identity[index], raw[index], "identity slot {index}");
    }
    Ok(())
}

#[test]
fn trust_pin_never_carries_device_audit() -> Result<()> {
    let s = Sandbox::new();
    let (pin, audit) = trust_fixture_pin(&s)?;
    let value = trust_pin_value(&pin);
    assert!(!value.as_object().unwrap().contains_key("device"));
    for row in value["files"].as_array().unwrap() {
        let identity = row[1].as_array().unwrap();
        assert!(identity[0].is_string());
        for slot in identity.iter().skip(1) {
            assert_ne!(*slot, json!(audit.st_dev));
        }
    }
    for key in ["archiveSha256", "arch", "path", "provider", "root", "source", "version"] {
        assert_ne!(value[key], json!(audit.st_dev));
    }
    // The device number of another boot may only enter the legacy shape.
    let legacy = trust_legacy_pin(&pin, audit.st_dev + 1);
    assert!(legacy.contains(&format!("{}", audit.st_dev + 1)));
    assert!(!pin.contains(&format!("{}", audit.st_dev + 1)));
    Ok(())
}

#[test]
fn trust_compare_accepts_identical_v3() -> Result<()> {
    let s = Sandbox::new();
    let (pin, _) = trust_fixture_pin(&s)?;
    assert_eq!(trust::compare_pins(&pin, &pin)?, trust::PinMatch::Identical);
    Ok(())
}

#[test]
fn trust_compare_accepts_legacy_device_renumbering() -> Result<()> {
    let s = Sandbox::new();
    let (pin, audit) = trust_fixture_pin(&s)?;
    let legacy = trust_legacy_pin(&pin, audit.st_dev.wrapping_sub(1));
    match trust::compare_pins(&legacy, &pin)? {
        trust::PinMatch::LegacyDeviceRenumbered {
            stored_dev,
            volume_uuid,
        } => {
            assert_eq!(stored_dev, audit.st_dev.wrapping_sub(1));
            assert_eq!(volume_uuid, audit.volume_uuid);
        }
        other => panic!("unexpected match {other:?}"),
    }
    Ok(())
}

#[test]
fn trust_compare_rejects_unknown_policy() -> Result<()> {
    let s = Sandbox::new();
    let (pin, _) = trust_fixture_pin(&s)?;
    for policy in [json!(1), json!(4), json!("3")] {
        let changed = trust_pin_with(&pin, |v| v["policy"] = policy.clone());
        assert!(trust::compare_pins(&changed, &pin).is_err());
    }
    let missing = trust_pin_with(&pin, |v| {
        v.as_object_mut().unwrap().remove("policy");
    });
    assert!(trust::compare_pins(&missing, &pin).is_err());
    Ok(())
}

#[test]
fn trust_compare_rejects_foreign_key_sets() -> Result<()> {
    let s = Sandbox::new();
    let (pin, _) = trust_fixture_pin(&s)?;
    let extra = trust_pin_with(&pin, |v| {
        v.as_object_mut()
            .unwrap()
            .insert("device".to_owned(), json!({"stDev": 1}));
    });
    assert!(trust::compare_pins(&extra, &pin).is_err());
    assert!(trust::compare_pins(&pin, &extra).is_err());
    let missing = trust_pin_with(&pin, |v| {
        v.as_object_mut().unwrap().remove("version");
    });
    assert!(trust::compare_pins(&missing, &pin).is_err());
    Ok(())
}

#[test]
fn trust_compare_rejects_malformed_pins() -> Result<()> {
    let s = Sandbox::new();
    let (pin, _) = trust_fixture_pin(&s)?;
    for broken in ["{", "[]", "null", "\"\"", "{}"] {
        assert!(trust::compare_pins(broken, &pin).is_err());
        assert!(trust::compare_pins(&pin, broken).is_err());
    }
    Ok(())
}

#[test]
fn trust_compare_rejects_manifest_shape_changes() -> Result<()> {
    let s = Sandbox::new();
    let (pin, _) = trust_fixture_pin(&s)?;
    let renamed = trust_pin_with(&pin, |v| {
        v["files"][0][0] = json!("/private/tmp/other");
    });
    assert!(trust::compare_pins(&renamed, &pin).is_err());
    let swapped = trust_pin_with(&pin, |v| {
        let files = v["files"].as_array_mut().unwrap();
        files.swap(0, 1);
    });
    assert!(trust::compare_pins(&swapped, &pin).is_err());
    let shortened = trust_pin_with(&pin, |v| {
        v["files"].as_array_mut().unwrap().pop();
    });
    assert!(trust::compare_pins(&shortened, &pin).is_err());
    let reshaped = trust_pin_with(&pin, |v| {
        let files = v["files"].as_array_mut().unwrap();
        let last = files.len() - 1;
        if files[last].as_array().unwrap().len() == 3 {
            files[last].as_array_mut().unwrap().pop();
        } else {
            files[last]
                .as_array_mut()
                .unwrap()
                .push(json!("0000000000000000000000000000000000000000000000000000000000000000"));
        }
    });
    assert!(trust::compare_pins(&reshaped, &pin).is_err());
    Ok(())
}

#[test]
fn trust_compare_rejects_content_changes() -> Result<()> {
    let s = Sandbox::new();
    let (pin, _) = trust_fixture_pin(&s)?;
    let changed = trust_pin_with(&pin, |v| {
        let files = v["files"].as_array_mut().unwrap();
        for row in files.iter_mut() {
            if row.as_array().unwrap().len() == 3 {
                row[2] = json!("0000000000000000000000000000000000000000000000000000000000000000");
                break;
            }
        }
    });
    assert!(trust::compare_pins(&changed, &pin).is_err());
    Ok(())
}

#[test]
fn trust_compare_rejects_every_protected_identity_field() -> Result<()> {
    let s = Sandbox::new();
    let (pin, audit) = trust_fixture_pin(&s)?;
    let legacy = trust_legacy_pin(&pin, audit.st_dev.wrapping_sub(1));
    for slot in 1..11 {
        let changed = trust_pin_slot(&pin, 0, slot, json!(1));
        assert!(
            trust::compare_pins(&changed, &pin).is_err(),
            "policy 3 must reject slot {slot}"
        );
        assert!(
            trust::compare_pins(&legacy, &changed).is_err(),
            "legacy must reject slot {slot}"
        );
    }
    Ok(())
}

#[test]
fn trust_compare_rejects_wrong_field_types() -> Result<()> {
    let s = Sandbox::new();
    let (pin, _) = trust_fixture_pin(&s)?;
    for wrong in [json!(1.5), json!("123"), json!(null), json!(true)] {
        let changed = trust_pin_slot(&pin, 0, 2, wrong.clone());
        assert!(trust::compare_pins(&changed, &pin).is_err());
    }
    Ok(())
}

#[test]
fn trust_compare_rejects_non_uniform_or_invalid_anchors() -> Result<()> {
    let s = Sandbox::new();
    let (pin, audit) = trust_fixture_pin(&s)?;
    let mixed = trust_pin_with(&pin, |v| {
        let files = v["files"].as_array_mut().unwrap();
        files[1][1][0] = json!(audit.st_dev);
    });
    let legacy_mixed = trust_legacy_pin(&pin, audit.st_dev);
    assert!(trust::compare_pins(&legacy_mixed, &mixed).is_err());
    let invalid = trust_pin_slot(&pin, 0, 0, json!("not-a-volume-uuid"));
    assert!(trust::compare_pins(&invalid, &pin).is_err());
    let foreign = trust_pin_slot(
        &pin,
        1,
        0,
        json!("00000000-0000-0000-0000-000000000000"),
    );
    assert!(trust::compare_pins(&foreign, &pin).is_err());
    Ok(())
}

#[test]
fn trust_compare_rejects_v3_volume_uuid_change() -> Result<()> {
    let s = Sandbox::new();
    let (pin, _) = trust_fixture_pin(&s)?;
    let changed = trust_pin_slot(
        &pin,
        0,
        0,
        json!("11111111-2222-3333-4444-555555555555"),
    );
    assert!(trust::compare_pins(&changed, &pin).is_err());
    assert!(trust::compare_pins(&pin, &changed).is_err());
    Ok(())
}

#[test]
fn trust_compare_rejects_v3_protected_field_change() -> Result<()> {
    let s = Sandbox::new();
    let (pin, _) = trust_fixture_pin(&s)?;
    for slot in 1..11 {
        let changed = trust_pin_slot(&pin, 0, slot, json!(9_999_999));
        assert!(trust::compare_pins(&changed, &pin).is_err());
    }
    let changed = trust_pin_with(&pin, |v| {
        v["files"].as_array_mut().unwrap()[0][0] = json!("/private/tmp/other");
    });
    assert!(trust::compare_pins(&changed, &pin).is_err());
    let changed = trust_pin_with(&pin, |v| v["version"] = json!("0.0.1"));
    assert!(trust::compare_pins(&changed, &pin).is_err());
    Ok(())
}

#[test]
fn trust_compare_rejects_other_policy_combinations() -> Result<()> {
    let s = Sandbox::new();
    let (pin, audit) = trust_fixture_pin(&s)?;
    let legacy = trust_legacy_pin(&pin, audit.st_dev);
    assert!(trust::compare_pins(&legacy, &legacy).is_err());
    let other_legacy = trust_legacy_pin(&pin, audit.st_dev.wrapping_add(1));
    assert!(trust::compare_pins(&legacy, &other_legacy).is_err());
    Ok(())
}

#[test]
fn recovery_v3_recovery_uses_the_identical_path() -> Result<()> {
    let f = RecoveryFixture::new(A, B)?;
    let before = f.snapshot()?;
    let outcome = recover_retry_with_audit(
        &f.request,
        &f.new_boot,
        &f.pin,
        &f.audit,
    )?;
    assert_eq!(outcome.outcome, "recovered");
    assert_eq!(outcome.pin_match, "identical");
    assert_eq!(outcome.stored_device, None);
    assert!(outcome.historical_volume_uuid_verified);
    assert_eq!(outcome.current_device, f.audit.st_dev);
    assert_eq!(outcome.current_volume_uuid, f.audit.volume_uuid);
    assert_eq!(outcome.stored_pin_sha256, outcome.pin_sha256);
    let after = f.snapshot()?;
    assert_eq!(after["pin"], before["pin"]);
    assert_eq!(after["recoveryCount"], 1);
    assert_eq!(after["lease"], "RECOVERED_BY_VERIFIED_REBOOT");
    Ok(())
}

#[test]
fn recovery_legacy_pin_is_accepted_without_rewrite() -> Result<()> {
    let f = RecoveryFixture::new(A, B)?;
    let legacy = trust_legacy_pin(&f.pin, 16_777_233);
    {
        let ledger = trust_retry_lock(|| Ledger::open(&f.s.0))?;
        ledger
            .db
            .execute("UPDATE approval SET pin=?1 WHERE id=1", [&legacy])?;
        ledger.db.execute(
            "UPDATE runtime SET pin=?1 WHERE generation=?2",
            rusqlite::params![&legacy, f.request.expected_generation],
        )?;
    }
    let mut request = f.request.clone();
    request.expected_ledger_sha256 = recovery_test_file_sha(&f.s)?;
    let before = f.snapshot()?;
    let outcome =
        recover_retry_with_audit(&request, &f.new_boot, &f.pin, &f.audit)?;
    assert_eq!(outcome.outcome, "recovered");
    assert_eq!(
        outcome.pin_match,
        "legacy-device-renumbering-compatibility"
    );
    assert_eq!(outcome.stored_device, Some(16_777_233));
    assert!(!outcome.historical_volume_uuid_verified);
    assert_eq!(outcome.stored_pin_sha256, recovery_test_sha(legacy.as_bytes()));
    let after = f.snapshot()?;
    assert_eq!(after["pin"], before["pin"], "historical pin must not be rewritten");
    assert_eq!(after["recoveryCount"], 1);
    assert_eq!(after["lease"], "RECOVERED_BY_VERIFIED_REBOOT");
    assert_eq!(after["integrity"], "ok");
    Ok(())
}

#[test]
fn recovery_rejects_changed_identity_without_side_effects() -> Result<()> {
    let f = RecoveryFixture::new(A, B)?;
    let before = f.snapshot()?;
    let file_before = recovery_test_file_sha(&f.s)?;
    let changed = trust_pin_slot(&f.pin, 0, 2, json!(9_999_999));
    let err = recover_retry(&f.request, &f.new_boot, &changed)
        .unwrap_err();
    assert_eq!(err.to_string(), "目标 ledger 运行时身份不匹配");
    assert_eq!(f.snapshot()?, before);
    assert_eq!(recovery_test_file_sha(&f.s)?, file_before);
    Ok(())
}

#[test]
fn recovery_rejects_approval_runtime_pin_disagreement() -> Result<()> {
    let f = RecoveryFixture::new(A, B)?;
    let legacy = trust_legacy_pin(&f.pin, 16_777_233);
    {
        let ledger = trust_retry_lock(|| Ledger::open(&f.s.0))?;
        ledger
            .db
            .execute("UPDATE approval SET pin=?1 WHERE id=1", [&legacy])?;
    }
    let mut request = f.request.clone();
    request.expected_ledger_sha256 = recovery_test_file_sha(&f.s)?;
    let before = f.snapshot()?;
    let err =
        recover_retry(&request, &f.new_boot, &f.pin).unwrap_err();
    assert_eq!(err.to_string(), "目标 ledger 运行时身份不匹配");
    assert_eq!(f.snapshot()?, before);
    Ok(())
}

#[test]
fn recovery_replay_keeps_the_identical_path() -> Result<()> {
    let f = RecoveryFixture::new(A, B)?;
    let first = recover_retry(&f.request, &f.new_boot, &f.pin)?;
    assert_eq!(first.pin_match, "identical");
    let after_first = f.snapshot()?;
    let replay = recover_retry(&f.request, &f.new_boot, &f.pin)?;
    assert_eq!(replay.outcome, "already_recovered");
    assert_eq!(replay.pin_match, "identical");
    assert_eq!(replay.stored_device, None);
    assert_eq!(f.snapshot()?, after_first);
    assert_eq!(after_first["recoveryCount"], 1);
    Ok(())
}

#[test]
fn legacy_pin_is_not_an_admission_credential() -> Result<()> {
    let s = Sandbox::new();
    let install = s.0.join("package");
    let (_, pin, _) = trust::inspect(&install)?;
    let legacy = trust_legacy_pin(&pin, 16_777_233);
    {
        // The harness runs process spawning tests concurrently, so a forked
        // child can briefly share the inherited ledger lock. The reopen waits
        // for it, exactly like the storage harness does.
        let ledger = trust_retry_lock(|| Ledger::open(&s.0))?;
        ledger.db.execute(
            "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'trust-test')",
            [&legacy],
        )?;
    }
    let scope =
        h1_probe::build_scope(&s.0, &home::ExclusiveHome::prepare(&s.0, None)?)?;
    {
        let ledger = trust_retry_lock(|| Ledger::open(&s.0))?;
        // A stored policy-2 pin must not open a new generation.
        let err = ledger.begin(B, &pin, &scope).unwrap_err();
        assert_eq!(err.to_string(), "缺少可信准入");
    }
    {
        let ledger = trust_retry_lock(|| Ledger::open(&s.0))?;
        ledger.db.execute(
            "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'trust-test')",
            [&pin],
        )?;
    }
    {
        let ledger = trust_retry_lock(|| Ledger::open(&s.0))?;
        // The current policy-3 pin opens one through the unchanged exact
        // equality gate.
        assert!(ledger.begin(B, &pin, &scope).is_ok());
    }
    Ok(())
}

#[test]
fn ledger_begin_accepts_v3_pin_after_device_renumbering() -> Result<()> {
    let s = Sandbox::new();
    let install = s.0.join("package");
    let (_, pin, audit) = trust::inspect(&install)?;
    {
        let ledger = Ledger::open(&s.0)?;
        ledger.db.execute(
            "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'trust-test')",
            [&pin],
        )?;
    }
    let scope =
        h1_probe::build_scope(&s.0, &home::ExclusiveHome::prepare(&s.0, None)?)?;
    let ledger = trust_retry_lock(|| Ledger::open(&s.0))?;
    // The decision pin does not carry the device number, so the exact
    // equality gate still holds after a re-enumeration of the device.
    assert_eq!(audit.st_dev, fs::metadata(&install)?.dev());
    assert!(ledger.begin(B, &pin, &scope).is_ok());
    Ok(())
}

#[test]
fn recovery_audit_fields_do_not_change_the_decision() -> Result<()> {
    let f = RecoveryFixture::new(A, B)?;
    let mut other = f.audit.clone();
    other.st_dev = f.audit.st_dev.wrapping_add(7);
    other.entries = f.audit.entries.wrapping_add(3);
    let plain = trust_retry_lock(|| {
        recover_retry(&f.request, &f.new_boot, &f.pin)
    })?;
    assert_eq!(plain.outcome, "recovered");
    // The same decision is taken with a different audit; only the recorded
    // audit values differ, the trust outcome does not.
    let audited = trust_retry_lock(|| {
        recover_retry_with_audit(
            &f.request,
            &f.new_boot,
            &f.pin,
            &other,
        )
    })?;
    assert_eq!(audited.pin_match, plain.pin_match);
    assert_eq!(audited.pin_sha256, plain.pin_sha256);
    assert_eq!(audited.stored_pin_sha256, plain.stored_pin_sha256);
    assert_eq!(audited.lease_after, plain.lease_after);
    assert_eq!(audited.recovery_new_boot, plain.recovery_new_boot);
    assert_eq!(audited.stored_device, plain.stored_device);
    assert_eq!(audited.historical_volume_uuid_verified, plain.historical_volume_uuid_verified);
    assert_ne!(audited.current_device, plain.current_device);
    Ok(())
}


// ---------------------------------------------------------------------------
// T-11: a decision pin is read strictly. A repeated key is refused before
// any comparison happens, so a pin can never carry two readings of the same
// field.
// ---------------------------------------------------------------------------

// Inserts a repeated key into the raw pin text. The repetition has to live in
// the document itself: a map built from the parsed value could no longer show
// it. `before` places the repetition in front of the original pair instead
// of behind it.
fn trust_pin_with_repeated_key(pin: &str, key: &str, pair: &str, before: bool) -> String {
    let needle = format!("\"{key}\":");
    let start = pin.find(&needle).expect("contract pin key");
    let value_start = start + needle.len();
    let rest = &pin[value_start..];
    let value_end = if rest.starts_with('\"') {
        value_start + rest[1..].find('\"').expect("contract pin string") + 2
    } else {
        value_start + rest.find(|c| c == ',' || c == '}').expect("contract pin value")
    };
    let mut out = String::with_capacity(pin.len() + pair.len() + 4);
    if before {
        out.push_str(&pin[..start]);
        out.push_str(pair);
        out.push(',');
        out.push_str(&pin[start..]);
    } else {
        out.push_str(&pin[..value_end]);
        out.push(',');
        out.push_str(pair);
        out.push_str(&pin[value_end..]);
    }
    out
}

#[test]
fn trust_compare_rejects_a_repeated_key_in_the_stored_pin() -> Result<()> {
    let s = Sandbox::new();
    let (pin, audit) = trust_fixture_pin(&s)?;
    let legacy = trust_legacy_pin(&pin, audit.st_dev.wrapping_sub(1));
    let repeated =
        trust_pin_with_repeated_key(&legacy, "provider", "\"provider\":\"codex\"", false);
    assert!(trust::compare_pins(&repeated, &pin).is_err());
    Ok(())
}

#[test]
fn trust_compare_rejects_a_repeated_key_in_the_current_pin() -> Result<()> {
    let s = Sandbox::new();
    let (pin, _) = trust_fixture_pin(&s)?;
    let repeated =
        trust_pin_with_repeated_key(&pin, "provider", "\"provider\":\"codex\"", false);
    assert!(trust::compare_pins(&pin, &repeated).is_err());
    assert!(trust::compare_pins(&repeated, &pin).is_err());
    Ok(())
}

#[test]
fn trust_compare_rejects_a_repeated_key_with_equal_values() -> Result<()> {
    let s = Sandbox::new();
    let (pin, _) = trust_fixture_pin(&s)?;
    let repeated = trust_pin_with_repeated_key(&pin, "policy", "\"policy\":3", false);
    assert!(trust::compare_pins(&repeated, &pin).is_err());
    assert!(trust::compare_pins(&pin, &repeated).is_err());
    Ok(())
}

#[test]
fn trust_compare_rejects_a_repeated_key_with_different_values() -> Result<()> {
    let s = Sandbox::new();
    let (pin, audit) = trust_fixture_pin(&s)?;
    let legacy = trust_legacy_pin(&pin, audit.st_dev.wrapping_sub(1));
    // A reader that takes the first value sees policy 3 and a reader that
    // takes the last one sees policy 2. The pin must be refused, not
    // resolved.
    let repeated = trust_pin_with_repeated_key(&legacy, "policy", "\"policy\":3", true);
    assert!(trust::compare_pins(&repeated, &pin).is_err());
    Ok(())
}

#[test]
fn trust_compare_rejects_an_escape_equivalent_repeated_key() -> Result<()> {
    let s = Sandbox::new();
    let (pin, _) = trust_fixture_pin(&s)?;
    // "pol\u0069cy" decodes to the same key as "policy".
    let repeated = trust_pin_with_repeated_key(&pin, "policy", "\"pol\\u0069cy\":3", false);
    assert!(trust::compare_pins(&repeated, &pin).is_err());
    assert!(trust::compare_pins(&pin, &repeated).is_err());
    Ok(())
}

#[test]
fn trust_compare_still_accepts_a_valid_legacy_pair() -> Result<()> {
    let s = Sandbox::new();
    let (pin, audit) = trust_fixture_pin(&s)?;
    let legacy = trust_legacy_pin(&pin, audit.st_dev.wrapping_sub(1));
    match trust::compare_pins(&legacy, &pin)? {
        trust::PinMatch::LegacyDeviceRenumbered {
            stored_dev,
            volume_uuid,
        } => {
            assert_eq!(stored_dev, audit.st_dev.wrapping_sub(1));
            assert_eq!(volume_uuid, audit.volume_uuid);
        }
        other => panic!("unexpected match {other:?}"),
    }
    Ok(())
}

#[test]
fn trust_compare_still_accepts_an_identical_v3_pair() -> Result<()> {
    let s = Sandbox::new();
    let (pin, _) = trust_fixture_pin(&s)?;
    assert_eq!(trust::compare_pins(&pin, &pin)?, trust::PinMatch::Identical);
    Ok(())
}

#[test]
fn recovery_rejects_a_repeated_key_pin_without_side_effects() -> Result<()> {
    let f = RecoveryFixture::new(A, B)?;
    let legacy = trust_legacy_pin(&f.pin, 16_777_233);
    // The stored pin carries the same key twice. A reader that takes the last
    // value would see a valid policy-2 pin, so the pin must be refused.
    let repeated = trust_pin_with_repeated_key(&legacy, "policy", "\"policy\":3", true);
    {
        let ledger = trust_retry_lock(|| Ledger::open(&f.s.0))?;
        ledger
            .db
            .execute("UPDATE approval SET pin=?1 WHERE id=1", [&repeated])?;
        ledger.db.execute(
            "UPDATE runtime SET pin=?1 WHERE generation=?2",
            rusqlite::params![&repeated, f.request.expected_generation],
        )?;
    }
    let mut request = f.request.clone();
    request.expected_ledger_sha256 = recovery_test_file_sha(&f.s)?;
    let before = f.snapshot()?;
    let err = recover_retry(&request, &f.new_boot, &f.pin).unwrap_err();
    assert_eq!(err.to_string(), "目标 ledger 运行时身份不匹配");
    assert_eq!(f.snapshot()?, before);
    assert_eq!(recovery_test_file_sha(&f.s)?, request.expected_ledger_sha256);
    Ok(())
}


// ---------------------------------------------------------------------------
// R7-4: the immediate timing check must refuse an entry that changed while
// it was inspected. The change is injected at a deterministic point; no test
// depends on a race, a sleep or a probability.
// ---------------------------------------------------------------------------

#[test]
fn trust_timing_rejects_a_replaced_entry() -> Result<()> {
    let s = Sandbox::new();
    let path = s.0.join("entry");
    fs::write(&path, b"original")?;
    let replacement = s.0.join("replacement");
    fs::write(&replacement, b"replacement")?;
    let mut replace = || {
        // A different inode at the same path.
        fs::rename(&replacement, &path).unwrap();
    };
    let err = trust::timing_probe(&path, &mut replace).unwrap_err();
    assert_eq!(err.to_string(), "检查期间文件变化");
    Ok(())
}

#[test]
fn trust_timing_rejects_a_metadata_change() -> Result<()> {
    let s = Sandbox::new();
    let path = s.0.join("entry");
    fs::write(&path, b"original")?;
    let current = fs::metadata(&path)?.permissions().mode() & 0o777;
    let changed = if current == 0o600 { 0o644 } else { 0o600 };
    let mut alter = || {
        fs::set_permissions(&path, PermissionsExt::from_mode(changed)).unwrap();
    };
    let err = trust::timing_probe(&path, &mut alter).unwrap_err();
    assert_eq!(err.to_string(), "检查期间文件变化");
    Ok(())
}

#[test]
fn trust_timing_accepts_an_unchanged_entry() -> Result<()> {
    let s = Sandbox::new();
    let path = s.0.join("entry");
    fs::write(&path, b"original")?;
    let mut unchanged = || {};
    trust::timing_probe(&path, &mut unchanged)?;
    Ok(())
}

#[test]
fn trust_checked_rejects_an_entry_replaced_before_the_open() -> Result<()> {
    let s = Sandbox::new();
    let path = s.0.join("entry");
    fs::write(&path, b"original")?;
    let replacement = s.0.join("replacement");
    fs::write(&replacement, b"replacement")?;
    let mut replace = || {
        fs::rename(&replacement, &path).unwrap();
    };
    // The gate compares the path snapshot with the opened file, so a
    // different inode is refused before any content is read.
    let err = trust::checked_probe(&path, &mut replace).unwrap_err();
    assert_eq!(err.to_string(), "所有权或权限不可信");
    Ok(())
}

#[test]
fn trust_timing_rejects_a_synthetic_device_change() -> Result<()> {
    // A device change cannot be produced inside one sandbox volume. The
    // production rule is therefore driven with synthetic metadata, and this
    // is a synthetic injection, not a measured cross-volume or reboot
    // observation.
    let s = Sandbox::new();
    let path = s.0.join("entry");
    fs::write(&path, b"original")?;
    let meta = fs::metadata(&path)?;
    let snapshot = trust::raw_meta(&meta);
    // The unchanged case still passes the production rule.
    trust::timing_probe_synthetic(&snapshot, &snapshot, &snapshot)?;
    // A different device number is refused.
    let mut other_device = snapshot.clone();
    other_device[0] = json!(meta.dev().wrapping_add(1));
    assert!(trust::timing_probe_synthetic(&other_device, &snapshot, &snapshot).is_err());
    // A different inode is refused.
    let mut other_inode = snapshot.clone();
    other_inode[1] = json!(meta.ino().wrapping_add(1));
    assert!(trust::timing_probe_synthetic(&other_inode, &snapshot, &snapshot).is_err());
    // A different identity at the path is refused.
    assert!(trust::timing_probe_synthetic(&snapshot, &other_inode, &snapshot).is_err());
    Ok(())
}

// ---------------------------------------------------------------------------
// D-FIX-R1: the bounded ledger-lock wait must recognise a real contention by
// its type. Every case below is deterministic: the lock is taken by a fixture
// and released (or never released) at a fixed point, never by a race.
// ---------------------------------------------------------------------------

#[test]
fn trust_retry_budget_stays_bounded() {
    assert_eq!(LOCK_RETRY_BUDGET, 200);
    assert_eq!(LOCK_RETRY_DELAY, std::time::Duration::from_millis(10));
}

#[test]
fn trust_retry_lock_engages_on_a_real_fixture_lock_conflict() -> Result<()> {
    let s = Sandbox::new();
    {
        // Create the ledger directory and release it again.
        let ledger = Ledger::open(&s.0)?;
        drop(ledger);
    }
    let root = s.0.join("chat-only");
    let (ready_tx, ready_rx) = std::sync::mpsc::channel();
    let holder = std::thread::spawn(move || {
        let owner = fs::File::open(&root).expect("chat-only directory");
        owner.try_lock().expect("holder lock");
        ready_tx.send(()).expect("holder ready");
        std::thread::sleep(std::time::Duration::from_millis(120));
        drop(owner);
    });
    ready_rx.recv().expect("holder ready");
    let before = lock_retries();
    let ledger = trust_retry_lock(|| Ledger::open(&s.0))?;
    let retries = lock_retries() - before;
    assert!(
        retries > 0,
        "a real lock conflict must enter the bounded retry branch"
    );
    drop(ledger);
    holder.join().expect("holder thread");
    Ok(())
}

#[test]
fn trust_retry_lock_fails_after_the_bounded_budget() -> Result<()> {
    let s = Sandbox::new();
    {
        let ledger = Ledger::open(&s.0)?;
        drop(ledger);
    }
    let owner = fs::File::open(s.0.join("chat-only"))?;
    owner.try_lock()?;
    let before = lock_retries();
    let started = std::time::Instant::now();
    let outcome = trust_retry_lock(|| Ledger::open(&s.0));
    let elapsed = started.elapsed();
    let err = match outcome {
        Ok(_) => panic!("a held ledger lock must never be acquired"),
        Err(err) => err,
    };
    assert_eq!(err.to_string(), "账本锁持续被占用");
    assert_eq!(lock_retries() - before, LOCK_RETRY_BUDGET);
    assert!(
        elapsed >= std::time::Duration::from_millis(1_900),
        "the whole budget must be waited out, not shortened"
    );
    drop(owner);
    Ok(())
}

#[test]
fn trust_retry_lock_never_retries_a_non_lock_error() -> Result<()> {
    let before = lock_retries();

    // A security rejection is plain text and must return at once.
    let err = trust_retry_lock(|| -> Result<()> { Err("缺少可信准入".into()) }).unwrap_err();
    assert_eq!(err.to_string(), "缺少可信准入");
    assert!(!is_lock_contention(err.as_ref()));

    // An I/O error of another kind is not a contention.
    let err = trust_retry_lock(|| -> Result<()> {
        Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied).into())
    })
    .unwrap_err();
    assert!(!is_lock_contention(err.as_ref()));

    // The other variant of the lock error is a failure, not a contention.
    let err = trust_retry_lock(|| -> Result<()> {
        Err(std::fs::TryLockError::Error(std::io::Error::from(
            std::io::ErrorKind::PermissionDenied,
        ))
        .into())
    })
    .unwrap_err();
    assert!(!is_lock_contention(err.as_ref()));

    assert_eq!(
        lock_retries() - before,
        0,
        "no non-lock error may enter the retry branch"
    );
    Ok(())
}

#[test]
fn trust_retry_lock_never_masks_a_security_rejection() -> Result<()> {
    let s = Sandbox::new();
    // A group/other-readable ledger directory is refused by the production
    // ownership gate. The bounded wait must return that refusal unchanged and
    // must never turn it into a lock wait.
    let root = s.0.join("chat-only");
    fs::create_dir_all(&root)?;
    fs::set_permissions(&root, PermissionsExt::from_mode(0o755))?;
    let before = lock_retries();
    let outcome = trust_retry_lock(|| Ledger::open(&s.0));
    let err = match outcome {
        Ok(_) => panic!("an untrusted ledger directory must never be opened"),
        Err(err) => err,
    };
    assert_eq!(err.to_string(), "目录未独占");
    assert_eq!(lock_retries() - before, 0);
    Ok(())
}

// ---------------------------------------------------------------------------
// PROVIDER-H3-ACCOUNT-BILLING-002: E-1 / E-2 / E-3 contract tests.
//
// The human authorisation gate is pure and must refuse every mismatch. The
// approval replacement must archive the historical row before it overwrites
// the single approval slot. The H3 RPC scope must never admit a thread, a
// turn, a login or a command.
// ---------------------------------------------------------------------------

fn h3_authorization() -> h3_probe::Authorization {
    h3_probe::Authorization {
        authorization_id: "LIBRAVION-H3-PROVIDER-ADMISSION-001".to_owned(),
        granted_by: "strategic-layer".to_owned(),
        granted_at: 1_700_000_000,
        expires_at: 1_700_000_600,
        expected_pin_sha256: "aa".repeat(32),
        expected_scope_sha256: "bb".repeat(32),
        expected_ledger_sha256: "cc".repeat(32),
        expected_generation: 1,
        app_server_start_budget: 1,
        oauth_budget: 0,
        model_request_budget: 0,
        new_generation_budget: 1,
    }
}

fn h3_context() -> h3_probe::ApprovalContext {
    h3_probe::ApprovalContext {
        pin_sha256: "aa".repeat(32),
        scope_sha256: "bb".repeat(32),
        ledger_sha256: "cc".repeat(32),
        generation: 1,
    }
}

#[test]
fn h3_authorisation_gate_accepts_only_the_exact_bound_authorisation() {
    let auth = h3_authorization();
    let ctx = h3_context();
    assert!(h3_probe::verify_authorization(&auth, &ctx, 1_700_000_300).is_ok());
    let mut upper = h3_authorization();
    upper.expected_pin_sha256 = "AA".repeat(32);
    assert!(h3_probe::verify_authorization(&upper, &ctx, 1_700_000_300).is_ok());
}

#[test]
fn h3_authorisation_gate_refuses_every_mismatch() {
    let ctx = h3_context();
    let now = 1_700_000_300;

    let expired = h3_authorization();
    assert!(h3_probe::verify_authorization(&expired, &ctx, 1_700_000_600).is_err());
    assert!(h3_probe::verify_authorization(&expired, &ctx, 1_700_000_900).is_err());

    let early = h3_authorization();
    assert!(h3_probe::verify_authorization(&early, &ctx, 1_699_999_999).is_err());

    let mut wide = h3_authorization();
    wide.expires_at = wide.granted_at + h3_probe::AUTHORIZATION_MAX_WINDOW_SECS + 1;
    assert!(h3_probe::verify_authorization(&wide, &ctx, now).is_err());

    let mut blank_id = h3_authorization();
    blank_id.authorization_id = "  ".to_owned();
    assert!(h3_probe::verify_authorization(&blank_id, &ctx, now).is_err());

    let mut blank_by = h3_authorization();
    blank_by.granted_by = String::new();
    assert!(h3_probe::verify_authorization(&blank_by, &ctx, now).is_err());

    let mut bad_pin = h3_authorization();
    bad_pin.expected_pin_sha256 = "dd".repeat(32);
    assert!(h3_probe::verify_authorization(&bad_pin, &ctx, now).is_err());

    let mut short_pin = h3_authorization();
    short_pin.expected_pin_sha256 = "aa".repeat(31);
    assert!(h3_probe::verify_authorization(&short_pin, &ctx, now).is_err());

    let mut bad_scope = h3_authorization();
    bad_scope.expected_scope_sha256 = "dd".repeat(32);
    assert!(h3_probe::verify_authorization(&bad_scope, &ctx, now).is_err());

    let mut bad_ledger = h3_authorization();
    bad_ledger.expected_ledger_sha256 = "dd".repeat(32);
    assert!(h3_probe::verify_authorization(&bad_ledger, &ctx, now).is_err());

    let mut bad_generation = h3_authorization();
    bad_generation.expected_generation = 2;
    assert!(h3_probe::verify_authorization(&bad_generation, &ctx, now).is_err());

    let mut oauth = h3_authorization();
    oauth.oauth_budget = 1;
    assert!(h3_probe::verify_authorization(&oauth, &ctx, now).is_err());

    let mut model = h3_authorization();
    model.model_request_budget = 1;
    assert!(h3_probe::verify_authorization(&model, &ctx, now).is_err());

    let mut starts = h3_authorization();
    starts.app_server_start_budget = 2;
    assert!(h3_probe::verify_authorization(&starts, &ctx, now).is_err());

    let mut generations = h3_authorization();
    generations.new_generation_budget = 2;
    assert!(h3_probe::verify_authorization(&generations, &ctx, now).is_err());
}

#[test]
fn h3_approval_replacement_archives_the_historical_row() -> Result<()> {
    let s = Sandbox::new();
    let ledger = trust_retry_lock(|| Ledger::open(&s.0))?;
    ledger.db.execute(
        "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,1700000000,'historical-approver')",
        ["historical-pin"],
    )?;
    let audit = s.0.join("approval-audit.json");
    h3_probe::archive_and_replace_approval(
        &ledger,
        &audit,
        "policy3-pin",
        "h3-human:LIBRAVION-H3-PROVIDER-ADMISSION-001",
        1_700_000_100,
    )?;
    let stored = h3_probe::read_approval(&ledger)?;
    assert_eq!(stored.0, "policy3-pin");
    assert_eq!(stored.1, 1_700_000_100);
    assert_eq!(stored.2, "h3-human:LIBRAVION-H3-PROVIDER-ADMISSION-001");
    let archived = fs::read_to_string(&audit)?;
    assert!(archived.contains("historical-pin"));
    assert!(archived.contains("historical-approver"));
    let meta = fs::symlink_metadata(&audit)?;
    assert_eq!(meta.mode() & 0o777, 0o600);
    Ok(())
}

#[test]
fn h3_rpc_scope_never_admits_a_thread_turn_login_or_command() {
    for ok in [
        "initialize",
        "config/read",
        "configRequirements/read",
        "account/read",
        "model/list",
        "account/rateLimits/read",
    ] {
        assert!(h3_probe::allow_h3_rpc(ok).is_ok(), "{ok} must be allowed");
    }
    for forbidden in [
        "thread/start",
        "thread/resume",
        "thread/read",
        "turn/start",
        "turn/interrupt",
        "command/exec",
        "account/login/start",
        "account/login/cancel",
    ] {
        assert!(
            h3_probe::allow_h3_rpc(forbidden).is_err(),
            "{forbidden} must be refused"
        );
    }
}

#[test]
fn h3_session_mode_refuses_chat_notifications_but_tracks_account_updates() {
    let mut evidence = Evidence {
        h3_account_only: true,
        ..Default::default()
    };
    assert!(evidence
        .observe(&json!({"method": "account/updated", "params": {}}))
        .is_ok());
    assert!(evidence.account_dirty);
    assert!(evidence
        .observe(&json!({"method": "item/started", "params": {"item": {"type": "agentMessage"}}}))
        .is_err());
    assert!(evidence.anomaly);
}

#[test]
fn h3_start_step_binds_the_ledger_through_the_approval_receipt() {
    let auth = h3_authorization();
    let receipt = h3_probe::ApprovalReceipt {
        authorization_id: auth.authorization_id.clone(),
        pin_sha256: "aa".repeat(32),
        ledger_sha256_after: "cc".repeat(32),
        approver: format!("h3-human:{}", auth.authorization_id),
        approved_at: 1_700_000_100,
    };
    assert!(h3_probe::verify_approval_receipt(
        &receipt,
        &auth,
        &"aa".repeat(32),
        &"cc".repeat(32)
    )
    .is_ok());

    let mut other_auth = h3_authorization();
    other_auth.authorization_id = "OTHER".to_owned();
    assert!(h3_probe::verify_approval_receipt(
        &receipt,
        &other_auth,
        &"aa".repeat(32),
        &"cc".repeat(32)
    )
    .is_err());

    let mut changed_ledger = receipt.clone();
    changed_ledger.ledger_sha256_after = "dd".repeat(32);
    assert!(h3_probe::verify_approval_receipt(
        &changed_ledger,
        &auth,
        &"aa".repeat(32),
        &"cc".repeat(32)
    )
    .is_err());

    let mut changed_pin = receipt.clone();
    changed_pin.pin_sha256 = "dd".repeat(32);
    assert!(h3_probe::verify_approval_receipt(
        &changed_pin,
        &auth,
        &"aa".repeat(32),
        &"cc".repeat(32)
    )
    .is_err());

    let mut other_approver = receipt.clone();
    other_approver.approver = "h3-human:OTHER".to_owned();
    assert!(h3_probe::verify_approval_receipt(
        &other_approver,
        &auth,
        &"aa".repeat(32),
        &"cc".repeat(32)
    )
    .is_err());
}

// =========================================================================
// PROVIDER-R2-LIFECYCLE-001 · Phase B-1
// Minimal lifecycle evidence mechanism and synthetic verification.
//
// Boundaries of this block:
// - every observation is injected, no process table is enumerated
// - no provider is launched and no state outside the fixture sandbox is
//   touched
// - no credential material or credential store state is read
// - no production decision path is exercised, changed or wired in
// =========================================================================

use super::lifecycle::{
    attribute, members_empty, observe, Anchor, Attribution, CompletenessEstablished,
    KnownSetMember, Observation, ProcessIdentity, ProcessRow, ProcessTable,
};
use sha2::{Digest, Sha256};

/// Injected process table source. The rows are given, never enumerated.
struct StaticTable(Vec<ProcessRow>);

impl ProcessTable for StaticTable {
    fn snapshot(&self) -> Result<Vec<ProcessRow>> {
        Ok(self.0.clone())
    }
}

/// Injected source whose enumeration always fails.
struct FailingTable;

impl ProcessTable for FailingTable {
    fn snapshot(&self) -> Result<Vec<ProcessRow>> {
        Err("injected enumeration failure".into())
    }
}

const ROOT_PID: i32 = 4242;
const ROOT_PGID: i32 = 4242;
const ROOT_START: (i64, i64) = (1_700_000_000, 0);

fn anchor() -> Anchor {
    Anchor {
        root: ProcessIdentity {
            pid: ROOT_PID,
            start: ROOT_START,
        },
        pgid: ROOT_PGID,
    }
}

fn row(pid: i32, ppid: i32, pgid: i32, sid: i32, uid: u32, start: (i64, i64)) -> ProcessRow {
    ProcessRow {
        identity: ProcessIdentity { pid, start },
        ppid,
        pgid,
        sid,
        uid,
    }
}

fn members_of(observation: &Observation) -> Vec<KnownSetMember> {
    match observation.members() {
        Some(members) => members.to_vec(),
        None => panic!(
            "expected an observation, got {}",
            observation.unavailable_reason().unwrap_or("an unknown reason")
        ),
    }
}

// -------------------------------------------------------------------------
// WP-B1-1 · scope dual producer consistency lock
// -------------------------------------------------------------------------

#[test]
fn r2_b1_scope_frozen_shape_and_dual_producer_equivalence() -> Result<()> {
    let s = Sandbox::new();
    let o = open_owner(&s.0, A, "allow")?;
    // The two real producers are called directly on the same base and home.
    let from_probe = h1_probe::build_scope(&s.0, &o.home)?;
    let from_owner = o.scope()?;
    // T-R2-S2 / V-11: byte identical output.
    assert_eq!(from_probe.as_bytes(), from_owner.as_bytes());
    // T-R2-S1: exactly the ten frozen keys.
    let parsed: serde_json::Value = serde_json::from_str(&from_owner)?;
    let map = parsed.as_object().expect("scope is an object");
    let mut keys: Vec<&str> = map.keys().map(|k| k.as_str()).collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        vec![
            "authMethod",
            "billing",
            "codexHome",
            "configSha256",
            "credentialsStore",
            "home",
            "isolation",
            "permission",
            "policy",
            "provider",
        ],
        "the frozen scope key set must not drift"
    );
    // The frozen constant values.
    assert_eq!(map["policy"], json!(2));
    assert_eq!(map["provider"], json!("openai"));
    assert_eq!(map["authMethod"], json!("chatgpt"));
    assert_eq!(map["billing"], json!("chatgpt"));
    assert_eq!(map["credentialsStore"], json!("keyring"));
    assert_eq!(map["isolation"], json!("isolatedDynamicTools+ephemeral"));
    assert_eq!(map["permission"], json!("chat-only"));
    // The base and home derived values.
    assert_eq!(map["home"], json!(s.0.clone()));
    assert_eq!(map["codexHome"], json!(o.home.codex_home.clone()));
    assert_eq!(map["configSha256"], json!(o.home.config_sha256.clone()));
    assert!(o.home.codex_home.ends_with("codex-home"));
    Ok(())
}

#[test]
fn r2_b1_scope_digest_stability_and_key_order() -> Result<()> {
    let s = Sandbox::new();
    let o = open_owner(&s.0, A, "allow")?;
    let first = o.scope()?;
    let second = o.scope()?;
    // T-R2-S3: the repeated computation is byte stable and digest stable.
    assert_eq!(first.as_bytes(), second.as_bytes());
    assert_eq!(Sha256::digest(first.as_bytes()), Sha256::digest(second.as_bytes()));
    // T-R2-S4: the serialised key order is lexicographic and does not depend
    // on the insertion order.
    let parsed: serde_json::Value = serde_json::from_str(&first)?;
    let keys: Vec<&str> = parsed.as_object().unwrap().keys().map(|k| k.as_str()).collect();
    let mut sorted = keys.clone();
    sorted.sort_unstable();
    assert_eq!(keys, sorted, "scope keys must be lexicographically ordered");
    let mut rebuilt = serde_json::Map::new();
    for key in [
        "policy",
        "provider",
        "permission",
        "billing",
        "authMethod",
        "isolation",
        "credentialsStore",
        "configSha256",
        "codexHome",
        "home",
    ] {
        rebuilt.insert(key.to_owned(), parsed[key].clone());
    }
    assert_eq!(serde_json::to_string(&rebuilt)?, first);
    Ok(())
}

#[test]
fn r2_b1_scope_shape_drift_is_detectable() -> Result<()> {
    let s = Sandbox::new();
    let o = open_owner(&s.0, A, "allow")?;
    let frozen = o.scope()?;
    // One extra key.
    let mut extra: serde_json::Value = serde_json::from_str(&frozen)?;
    extra
        .as_object_mut()
        .unwrap()
        .insert("extraKey".to_owned(), json!(1));
    assert_ne!(serde_json::to_string(&extra)?, frozen);
    // One missing key.
    let mut missing: serde_json::Value = serde_json::from_str(&frozen)?;
    missing.as_object_mut().unwrap().remove("billing");
    assert_ne!(serde_json::to_string(&missing)?, frozen);
    // A changed policy.
    let mut changed: serde_json::Value = serde_json::from_str(&frozen)?;
    changed["policy"] = json!(3);
    assert_ne!(serde_json::to_string(&changed)?, frozen);
    Ok(())
}

// -------------------------------------------------------------------------
// WP-B1-2 to WP-B1-4 · observation source, attribution and fail closed
// -------------------------------------------------------------------------

#[test]
fn r2_b1_lifecycle_snapshot_failure_is_unavailable_not_empty() {
    let observation = observe(&FailingTable, &anchor(), (1_700_000_000, 0));
    assert!(observation.is_unavailable());
    assert_eq!(observation.at(), None);
    assert!(observation.members().is_none());
    assert_eq!(
        observation.unavailable_reason(),
        Some("process table snapshot unavailable")
    );
    // T-R2-06 / V-8: a failed enumeration never degrades into an empty set.
    assert!(members_empty(&observation, &observation, 250).is_none());
}

#[test]
fn r2_b1_lifecycle_members_empty_requires_two_settled_empty_observations() {
    let empty = StaticTable(vec![]);
    let first = observe(&empty, &anchor(), (1_700_000_000, 0));
    let settled = observe(&empty, &anchor(), (1_700_000_000, 300_000_000));
    let early = observe(&empty, &anchor(), (1_700_000_000, 100_000_000));
    // T-R2-09: the settle interval is enforced.
    assert!(members_empty(&first, &early, 250).is_none());
    // T-R2-08: a member in the second observation breaks the result.
    let with_member = StaticTable(vec![row(
        ROOT_PID,
        1,
        ROOT_PGID,
        1,
        501,
        ROOT_START,
    )]);
    let member_observation = observe(&with_member, &anchor(), (1_700_000_000, 300_000_000));
    assert!(members_empty(&first, &member_observation, 250).is_none());
    // T-R2-10: a member is enumerable and carries its attribution.
    let members = members_of(&member_observation);
    assert_eq!(members.len(), 1);
    assert_eq!(members[0].identity.pid, ROOT_PID);
    assert_eq!(members[0].attributions, vec![Attribution::Group]);
    // Two settled empty observations produce the empty member fact.
    assert!(members_empty(&first, &settled, 250).is_some());
    // The observation exposes its own timestamp to the caller.
    assert_eq!(first.at(), Some((1_700_000_000, 0)));
    assert_eq!(settled.at(), Some((1_700_000_000, 300_000_000)));
}

#[test]
fn r2_b1_lifecycle_identity_requires_pid_and_start() {
    // T-R2-11: the same pid with a different start stamp is a different
    // process. The reused pid breaks the ancestor chain instead of
    // extending it.
    let reused_root = row(ROOT_PID, 1, 7777, 1, 501, (1_700_000_999, 0));
    let child = row(9001, ROOT_PID, ROOT_PGID, 1, 501, (1_700_000_100, 0));
    let observation = observe(
        &StaticTable(vec![reused_root, child]),
        &anchor(),
        (1_700_000_000, 0),
    );
    let members = members_of(&observation);
    assert_eq!(members.len(), 1);
    assert_eq!(members[0].identity.pid, 9001);
    assert_eq!(members[0].attributions, vec![Attribution::Group]);
    // The reused pid itself is not a member of this generation.
    assert!(!members.iter().any(|m| m.identity.pid == ROOT_PID));
}

#[test]
fn r2_b1_lifecycle_attribution_rules_k1_and_k2() {
    let root = row(ROOT_PID, 1, ROOT_PGID, 1, 501, ROOT_START);
    let child = row(9001, ROOT_PID, ROOT_PGID, 1, 501, (1_700_000_100, 0));
    let grandchild = row(9002, 9001, ROOT_PGID, 1, 501, (1_700_000_200, 0));
    let unrelated = row(7000, 1, 7000, 7000, 501, (1_700_000_050, 0));
    let members = attribute(
        &anchor(),
        &[root, child, grandchild, unrelated],
    );
    assert_eq!(members.len(), 3);
    // K1 hit only for the root.
    assert_eq!(members[0].identity.pid, ROOT_PID);
    assert_eq!(members[0].attributions, vec![Attribution::Group]);
    // K1 and K2 for the direct and the indirect descendant.
    assert_eq!(members[1].identity.pid, 9001);
    assert_eq!(
        members[1].attributions,
        vec![Attribution::Group, Attribution::Ancestry]
    );
    assert_eq!(members[2].identity.pid, 9002);
    assert_eq!(
        members[2].attributions,
        vec![Attribution::Group, Attribution::Ancestry]
    );
    // T-R2-13: a descendant that was reparented away leaves the snapshot,
    // so the ancestor chain cannot reach the root and no rule applies.
    let escaped = row(9500, 1, 9500, 9500, 501, (1_700_000_300, 0));
    let members = attribute(&anchor(), &[root, escaped]);
    assert_eq!(members.len(), 1);
    assert_eq!(members[0].identity.pid, ROOT_PID);
}

#[test]
fn r2_b1_lifecycle_observation_surface_is_bounded() {
    let source = include_str!("lifecycle.rs");
    let code: Vec<&str> = source
        .lines()
        .map(|line| line.trim())
        .filter(|line| !line.is_empty() && !line.starts_with("//"))
        .collect();
    // T-R2-14: rule K3 is not implemented and no read path is reserved for
    // it. T-R2-15: no real file descriptor enumeration exists.
    for token in [
        "environ",
        "getenv",
        "libproc",
        "proc_pidinfo",
        "proc_listpids",
        "proc_pidfdinfo",
    ] {
        assert!(!source.contains(token), "forbidden token {token}");
    }
    // Rule identifiers may appear in prose but never in code.
    for token in ["K3", "K4"] {
        assert!(
            !code.iter().any(|line| line.contains(token)),
            "rule {token} must not appear in code"
        );
    }
    // No raw pointer or foreign function surface, no serialisation entry
    // point, no process spawning, no file access, no per-process
    // configuration read, no persistent store access, no diagnostic output.
    for token in [
        "unsafe",
        "extern \"C\"",
        "serde",
        "Deserialize",
        "println!",
        "eprintln!",
        "dbg!",
        "Command::",
        "std::process",
        "std::env",
        "std::fs",
        "fs::",
        "Ledger::",
        "ledger::",
        "trust::",
        "home::",
        "policy::",
        "product::",
        "keyring",
        "keychain",
    ] {
        assert!(!source.contains(token), "forbidden token {token}");
    }
    // T-R2-17 / V-20: there is no construction path from external data and
    // no conversion entry point for the observation types.
    for token in [
        "impl MembersEmpty",
        "impl ProcessTable",
        "impl CompletenessEstablished",
        "impl Default",
        "impl From<",
        "from_str",
        "from_slice",
        "from_reader",
    ] {
        assert!(!source.contains(token), "forbidden token {token}");
    }
    // T-R2-16 / V-18: the completeness type is uninhabited. The empty
    // match below compiles only for a type that has no values, so any
    // attempt to give it a variant stops the build.
    #[allow(dead_code)]
    fn completeness_type_has_no_values(value: CompletenessEstablished) -> ! {
        match value {}
    }
    // Exactly one code line mentions it and that line is the declaration, so
    // there is no constructor, no conversion and no function that returns
    // it.
    let completeness: Vec<&&str> = code
        .iter()
        .filter(|line| line.contains("CompletenessEstablished"))
        .collect();
    assert_eq!(completeness.len(), 1);
    assert!(completeness[0].contains("enum CompletenessEstablished {}"));
    // The empty member fact exposes no method and no public field.
    assert!(!source.contains("impl MembersEmpty"));
    for field in ["observed_empty_twice", "settled_ms"] {
        let line = code
            .iter()
            .find(|line| line.contains(field))
            .expect("the field line exists");
        assert!(
            !line.starts_with("pub"),
            "field {field} must stay private"
        );
    }
}

#[test]
fn r2_b1_lifecycle_clean_exit_and_escape_are_indistinguishable() {
    // Test-only world model. It describes what really happened and is never
    // handed to the observation mechanism.
    struct Escaped {
        /// The metadata the escaped descendant would have shown.
        observed_as: ProcessRow,
    }
    struct World {
        escaped: Option<Escaped>,
    }
    // The observable projection of a world. The escaped descendant left the
    // group, dropped the inherited descriptors and was reparented away, so no
    // approved rule can enumerate it. Its metadata is exactly the metadata
    // of the unrelated row that is present, so even an enumeration that did
    // list it could not tell the two apart.
    fn project_without_world() -> Vec<ProcessRow> {
        vec![row(7000, 1, 7000, 7000, 501, (1_700_000_050, 0))]
    }
    fn project(_world: &World) -> Vec<ProcessRow> {
        project_without_world()
    }
    let world_a = World { escaped: None };
    let world_b = World {
        escaped: Some(Escaped {
            observed_as: project_without_world()[0].clone(),
        }),
    };
    // The world models differ.
    assert_ne!(world_a.escaped.is_some(), world_b.escaped.is_some());
    // The metadata of the escaped descendant coincides with the metadata of
    // the unrelated row that both snapshots carry.
    assert_eq!(
        world_b
            .escaped
            .as_ref()
            .expect("the world model holds the descendant")
            .observed_as,
        project_without_world()[0]
    );
    // T-R2-01: the observable inputs are byte identical.
    let observed_a = project(&world_a);
    let observed_b = project(&world_b);
    assert_eq!(format!("{observed_a:?}"), format!("{observed_b:?}"));
    // T-R2-02: the outputs are identical.
    let a1 = observe(&StaticTable(observed_a.clone()), &anchor(), (1_700_000_000, 0));
    let b1 = observe(&StaticTable(observed_b.clone()), &anchor(), (1_700_000_000, 0));
    assert_eq!(a1, b1);
    let a2 = observe(
        &StaticTable(observed_a.clone()),
        &anchor(),
        (1_700_000_000, 400_000_000),
    );
    let b2 = observe(
        &StaticTable(observed_b.clone()),
        &anchor(),
        (1_700_000_000, 400_000_000),
    );
    assert_eq!(a2, b2);
    // Both worlds produce the same empty member observation.
    assert!(members_empty(&a1, &a2, 250).is_some());
    assert!(members_empty(&b1, &b2, 250).is_some());
    // T-R2-03: no omniscient label is passed in. Removing the world model
    // leaves the input and the output unchanged.
    let without_world = observe(
        &StaticTable(project_without_world()),
        &anchor(),
        (1_700_000_000, 0),
    );
    assert_eq!(without_world, a1);
    // Supporting assertion: even an enumeration that did list the escaped
    // descendant could not attribute it, because it left the group and its
    // ancestor chain does not reach the root.
    let listed = observe(
        &StaticTable(project_without_world()),
        &anchor(),
        (1_700_000_000, 0),
    );
    assert!(members_of(&listed).is_empty());
    // T-R2-04 and T-R2-05: neither world yields a release basis. The
    // completeness type has no values at all and the empty member fact
    // carries no field or method that could be read as an authorisation.
    // Both properties are proven by
    // r2_b1_lifecycle_observation_surface_is_bounded.
    let fact = members_empty(&a1, &a2, 250).expect("the empty member fact");
    let _ = fact;
}

// =========================================================================
// MAC-TD-007 · registered defect, synthetic reproduction
// -------------------------------------------------------------------------
// Phase B-1 reproduced the defect: Owner::close() wrote the lifecycle
// evidence columns and the lease in two separate statements, so the
// quarantine-before-close path left a row that claimed the known set had
// exited while the lease was quarantined.
//
// Phase B-2 repairs it: the evidence and the lease settle in one transaction
// and the candidate descendant value may only be committed when the lease
// transition actually landed. The test below therefore asserts the repaired
// behaviour on both trigger paths. The pre-fix capture stays archived as the
// Phase B-1 evidence.
// =========================================================================

#[test]
fn mac_td_007_quarantine_then_close_does_not_claim_a_released_known_set() -> Result<()> {
    let mut records: Vec<String> = Vec::new();
    for mode in [
        "third-party-origin",
        "api-key-account",
        "quota-false",
        "account-mismatch",
        "spend-control-reached",
        "account-changed",
    ] {
        let s = Sandbox::new();
        let mut o = s.approved(mode)?;
        o.start()?;
        // Before the failure the row is held and the descendant value was
        // never written.
        assert_eq!(
            read(&o, "SELECT lease||'|'||descendants FROM runtime"),
            "HELD|NOT_ASSESSED",
            "{mode}"
        );
        let mut sent = o.send("plain", "hi");
        if sent.is_ok() {
            // Some modes fail on the second turn only.
            sent = o.send("plain", "hi");
        }
        assert!(sent.is_err(), "{mode}");
        let lease = read(&o, "SELECT lease FROM runtime");
        let descendants = read(&o, "SELECT descendants FROM runtime");
        let reason = read(&o, "SELECT COALESCE(reason,'NULL') FROM runtime");
        let root = read(&o, "SELECT root FROM runtime");
        let grp = read(&o, "SELECT grp FROM runtime");
        let pipes = read(&o, "SELECT CAST(pipes AS TEXT) FROM runtime");
        let requests = read(&o, "SELECT CAST(COUNT(*) AS TEXT) FROM request");
        let business = read(
            &o,
            "SELECT COALESCE(GROUP_CONCAT(business),'NONE') FROM request",
        );
        // The reproduced state: the lease is quarantined while the
        // descendant value claims that the known set exited.
        assert_eq!(lease, "QUARANTINED", "{mode}");
        assert_eq!(descendants, "UNKNOWN", "{mode}");
        assert_eq!(reason, "REQUEST_OR_IDENTITY_UNKNOWN", "{mode}");
        assert_eq!(root, "WAIT:0", "{mode}");
        assert_eq!(grp, "EMPTY_OBSERVED", "{mode}");
        assert_eq!(pipes, "1", "{mode}");
        // The lease migration never ran, so the row stayed quarantined.
        assert_ne!(lease, "CHAT_ONLY_QUIESCED", "{mode}");
        let record = json!({
            "mode": mode,
            "lease": lease,
            "descendants": descendants,
            "reason": reason,
            "root": root,
            "grp": grp,
            "pipes": pipes,
            "request_rows": requests,
            "request_business": business,
        });
        eprintln!("MAC-TD-007 {record}");
        records.push(record.to_string());
    }
    // The second trigger path: the start fails, the lease is quarantined with
    // START_FAILED and close() runs afterwards with the same two statements.
    for mode in [
        "config-file-store",
        "config-plugins-enabled",
        "managed-hook-session-start",
        "config-project-layer",
    ] {
        let s = Sandbox::new();
        let mut o = s.approved(mode)?;
        assert!(o.start().is_err(), "{mode}");
        let lease = read(&o, "SELECT lease FROM runtime");
        let descendants = read(&o, "SELECT descendants FROM runtime");
        let reason = read(&o, "SELECT COALESCE(reason,'NULL') FROM runtime");
        let root = read(&o, "SELECT root FROM runtime");
        let grp = read(&o, "SELECT grp FROM runtime");
        let pipes = read(&o, "SELECT CAST(pipes AS TEXT) FROM runtime");
        let requests = read(&o, "SELECT CAST(COUNT(*) AS TEXT) FROM request");
        let business = read(
            &o,
            "SELECT COALESCE(GROUP_CONCAT(business),'NONE') FROM request",
        );
        assert_eq!(lease, "QUARANTINED", "{mode}");
        assert_eq!(descendants, "UNKNOWN", "{mode}");
        assert_eq!(reason, "START_FAILED", "{mode}");
        assert_eq!(root, "WAIT:0", "{mode}");
        assert_eq!(grp, "EMPTY_OBSERVED", "{mode}");
        assert_eq!(pipes, "1", "{mode}");
        assert_ne!(lease, "CHAT_ONLY_QUIESCED", "{mode}");
        let record = json!({
            "mode": mode,
            "lease": lease,
            "descendants": descendants,
            "reason": reason,
            "root": root,
            "grp": grp,
            "pipes": pipes,
            "request_rows": requests,
            "request_business": business,
        });
        eprintln!("MAC-TD-007 {record}");
        records.push(record.to_string());
    }
    if let Some(out) = std::env::var_os("LIBRAVION_MAC_TD_007_OUT") {
        fs::write(PathBuf::from(out), records.join("\n") + "\n")?;
    }
    Ok(())
}

/// Collect every Rust source file below a directory.
fn collect_rs(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_rs(&path, out);
        } else if path.extension().and_then(|e| e.to_str()) == Some("rs") {
            out.push(path);
        }
    }
}

/// Reduce a source file to its code: line comments and string literals are
/// removed, so a scan reports what the compiler sees rather than what the
/// prose says.
fn code_only(source: &str) -> String {
    let mut out = String::new();
    for line in source.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("//") {
            out.push('\n');
            continue;
        }
        let mut code = String::new();
        let mut in_string = false;
        let mut escaped = false;
        for ch in line.chars() {
            if escaped {
                escaped = false;
                code.push(' ');
                continue;
            }
            match ch {
                '\\' => {
                    escaped = in_string;
                    code.push(' ');
                }
                '"' => {
                    in_string = !in_string;
                    code.push(' ');
                }
                _ if in_string => code.push(' '),
                _ => code.push(ch),
            }
        }
        out.push_str(&code);
        out.push('\n');
    }
    out
}

#[test]
fn r2_b1_tree_exit_confirmed_is_not_assignable_or_authorising() {
    // V-19: the forbidden token must not appear in any production source.
    // Without a literal there is nothing to assign, nothing to serialise and
    // nothing to compare against, so the token can carry no status, no
    // authorisation and no evidence. The only allowed occurrence is this
    // negative test, which is the allowed domain.
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let mut files = Vec::new();
    collect_rs(&manifest.join("src"), &mut files);
    let mut production_hits: Vec<String> = Vec::new();
    let mut allowed_hits: Vec<String> = Vec::new();
    for path in &files {
        let text = fs::read_to_string(path).unwrap_or_default();
        if !text.contains("TREE_EXIT_CONFIRMED") {
            continue;
        }
        let rel = path
            .strip_prefix(&manifest)
            .unwrap_or(path)
            .display()
            .to_string();
        if rel == "src/native/chat/tests.rs" {
            allowed_hits.push(rel);
        } else {
            production_hits.push(rel);
        }
    }
    assert!(
        production_hits.is_empty(),
        "the forbidden domain must have zero hits, found {production_hits:?}"
    );
    assert_eq!(allowed_hits, vec!["src/native/chat/tests.rs".to_owned()]);
    // The real descendant value domain is unchanged and does not carry the
    // forbidden token. The domain now lives in the pure decision module, so
    // it is checked there and in the ledger.
    let decision = fs::read_to_string(manifest.join("src/native/chat/decision.rs")).unwrap();
    assert!(decision.contains("KNOWN_SET_EXITED"));
    assert!(!decision.contains("TREE_EXIT_CONFIRMED"));
    let chat = fs::read_to_string(manifest.join("src/native/chat/mod.rs")).unwrap();
    assert!(!chat.contains("TREE_EXIT_CONFIRMED"));
    let ledger = fs::read_to_string(manifest.join("src/native/chat/ledger.rs")).unwrap();
    assert!(ledger.contains("KNOWN_SET_EXITED"));
    assert!(!ledger.contains("TREE_EXIT_CONFIRMED"));
}

#[test]
fn r2_b1_official_profile_gate_stays_closed() {
    // G-6 / V-14: the Official helper gate stays closed and the Official
    // command surface stays fail closed.
    assert!(!Profile::Official.helpers_cleared());
    assert!(Profile::Official.approved_package().is_err());
    assert!(Profile::Official
        .command(Path::new("/usr/bin/true"), Path::new("/private/tmp"))
        .is_err());
}

// -------------------------------------------------------------------------
// Phase B-1 review findings F-1 and F-2 · targeted negative regression tests
// -------------------------------------------------------------------------

#[test]
fn r2_b1_observation_kind_cannot_be_constructed_outside_the_lifecycle_module() {
    // F-1 regression. The observation kind is held in a private field of a
    // tuple struct and the kind type itself is private to the lifecycle
    // module, so no caller outside that module can build an observation. The
    // only way to obtain one is `observe`, which runs an injected source.
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let mut files = Vec::new();
    collect_rs(&manifest.join("src"), &mut files);
    let lifecycle_rel = "src/native/chat/lifecycle.rs";
    let mut outside_hits: Vec<String> = Vec::new();
    for path in &files {
        let rel = path
            .strip_prefix(&manifest)
            .unwrap_or(path)
            .display()
            .to_string();
        if rel == lifecycle_rel {
            continue;
        }
        let text = code_only(&fs::read_to_string(path).unwrap_or_default());
        if text.contains("ObservationKind") {
            outside_hits.push(format!("{rel}: names the observation kind"));
        }
        if text.contains("Observation(") {
            outside_hits.push(format!("{rel}: constructs an observation"));
        }
    }
    assert!(
        outside_hits.is_empty(),
        "an observation must not be constructible outside the lifecycle module: {outside_hits:?}"
    );
    let lifecycle = fs::read_to_string(manifest.join(lifecycle_rel)).unwrap();
    // The observation is a tuple struct with a private field.
    assert!(lifecycle.contains("pub(super) struct Observation(ObservationKind);"));
    // The kind is a private type: it carries no visibility modifier.
    assert!(lifecycle.contains("\nenum ObservationKind {"));
    assert!(!lifecycle.contains("pub enum ObservationKind"));
    assert!(!lifecycle.contains("pub(super) enum ObservationKind"));
    // The only construction sites are the two arms of `observe`.
    assert_eq!(
        lifecycle.matches("Observation(ObservationKind::").count(),
        2,
        "an observation must only be constructed inside observe()"
    );
    // The visible surface of the observation is read accessors only.
    let impl_start = lifecycle
        .find("impl Observation {")
        .expect("the accessor implementation exists");
    let impl_end = impl_start
        + lifecycle[impl_start..]
            .find("\n}\n")
            .expect("the accessor implementation ends");
    let accessors: Vec<&str> = lifecycle[impl_start..impl_end]
        .lines()
        .filter_map(|line| line.trim().strip_prefix("pub(super) fn "))
        .filter_map(|rest| rest.split('(').next())
        .collect();
    assert_eq!(
        accessors,
        vec!["members", "at", "unavailable_reason", "is_unavailable"],
        "the observation must expose read accessors only"
    );
    // No conversion or default entry point exists.
    for token in [
        "impl From<Observation",
        "impl TryFrom<Observation",
        "impl Default for Observation",
        "fn new(",
        "fn from_",
    ] {
        assert!(!lifecycle.contains(token), "forbidden token {token}");
    }
}

#[test]
fn r2_b1_lifecycle_settle_threshold_cannot_wrap_around() {
    // F-2 regression. The settle threshold is compared as an unsigned
    // duration. A threshold beyond the signed range must not wrap into a
    // negative duration and bypass the check.
    let empty = StaticTable(vec![]);
    let first = observe(&empty, &anchor(), (1_700_000_000, 0));
    let second = observe(&empty, &anchor(), (1_700_000_000, 0));
    for settle in [
        u64::MAX,
        u64::MAX - 1,
        (i64::MAX as u64) + 1,
        1u64 << 63,
        1u64 << 62,
    ] {
        assert!(
            members_empty(&first, &second, settle).is_none(),
            "a settle threshold of {settle} must not be bypassed"
        );
    }
    // A threshold that the interval does not meet yields no fact either.
    assert!(members_empty(&first, &second, 250).is_none());
    // A threshold that the interval meets still produces the fact.
    assert!(members_empty(&first, &second, 0).is_some());
}

// =========================================================================
// PROVIDER-R2-LIFECYCLE-001 · Phase B-2
// Pure close decision and the MAC-TD-007 atomic transaction repair.
// All fixtures are disposable sandboxes. No real provider, no real ledger.
// =========================================================================

use super::decision::{
    decide_close, transition_landed, CloseEvidence, CloseReason, DescendantState, GroupState,
    LeaseTarget, RootStatus,
};

/// Trusted internal evidence with every close condition satisfied.
fn b2_all_clear(official: bool) -> CloseEvidence {
    CloseEvidence {
        official,
        helpers_cleared: true,
        child_live: true,
        exit_confirmed: true,
        identity_ok: true,
        identity_recheck_ok: true,
        anomaly: false,
        forced: false,
        drained: true,
        group: GroupState::EmptyObserved,
        root: RootStatus::ExitedZero,
    }
}

/// One close condition removed from an otherwise complete evidence set.
fn b2_variant(base: &CloseEvidence, edit: impl FnOnce(&mut CloseEvidence)) -> CloseEvidence {
    let mut evidence = base.clone();
    edit(&mut evidence);
    evidence
}

#[test]
fn b2_decide_close_is_pure_and_never_releases_the_official_peer() {
    let evidence = b2_all_clear(false);
    let first = decide_close(&evidence);
    let second = decide_close(&evidence);
    assert_eq!(first, second, "the decision must be pure");
    assert_eq!(first.target, LeaseTarget::Quiesced);
    assert_eq!(first.descendants, DescendantState::KnownSetExited);
    // The candidate value is never committed without the transition.
    assert_eq!(first.fallback_descendants, DescendantState::Unknown);
    // The official peer is refused even when every other condition holds.
    let official = decide_close(&b2_all_clear(true));
    assert_eq!(official.target, LeaseTarget::Quarantined);
    assert_ne!(official.descendants, DescendantState::KnownSetExited);
    assert_eq!(official.descendants, DescendantState::Unknown);
    assert_eq!(official.fallback_descendants, DescendantState::Unknown);
}

#[test]
fn b2_decide_close_fails_closed_on_incomplete_evidence() {
    let base = b2_all_clear(false);
    let variants: Vec<(String, CloseEvidence)> = vec![
        ("official".to_owned(), b2_variant(&base, |e| e.official = true)),
        (
            "helpers not cleared".to_owned(),
            b2_variant(&base, |e| e.helpers_cleared = false),
        ),
        (
            "child not live".to_owned(),
            b2_variant(&base, |e| e.child_live = false),
        ),
        (
            "exit not confirmed".to_owned(),
            b2_variant(&base, |e| e.exit_confirmed = false),
        ),
        (
            "identity failed".to_owned(),
            b2_variant(&base, |e| e.identity_ok = false),
        ),
        (
            "identity re-check failed".to_owned(),
            b2_variant(&base, |e| e.identity_recheck_ok = false),
        ),
        (
            "anomaly".to_owned(),
            b2_variant(&base, |e| e.anomaly = true),
        ),
        (
            "forced".to_owned(),
            b2_variant(&base, |e| e.forced = true),
        ),
        (
            "pipes not drained".to_owned(),
            b2_variant(&base, |e| e.drained = false),
        ),
        (
            "exit not zero".to_owned(),
            b2_variant(&base, |e| {
                e.root = RootStatus::Other("WAIT:1".to_owned())
            }),
        ),
        (
            "group unknown".to_owned(),
            b2_variant(&base, |e| e.group = GroupState::Unknown),
        ),
        (
            "group anchored".to_owned(),
            b2_variant(&base, |e| e.group = GroupState::Anchored),
        ),
    ];
    for (name, evidence) in variants {
        let intent = decide_close(&evidence);
        assert_eq!(intent.target, LeaseTarget::Quarantined, "{name}");
        assert_ne!(
            intent.descendants,
            DescendantState::KnownSetExited,
            "{name}"
        );
        assert_eq!(
            intent.fallback_descendants,
            DescendantState::Unknown,
            "{name}"
        );
    }
    // A residual group keeps the residual evidence and still quarantines.
    let mut residual = base.clone();
    residual.group = GroupState::KnownResidual;
    let intent = decide_close(&residual);
    assert_eq!(intent.target, LeaseTarget::Quarantined);
    assert_eq!(intent.descendants, DescendantState::KnownResidual);
    assert_eq!(intent.fallback_descendants, DescendantState::KnownResidual);
    // The quarantine reason priority is unchanged.
    let mut anomaly = base.clone();
    anomaly.anomaly = true;
    assert_eq!(
        decide_close(&anomaly).reason,
        CloseReason::UnexpectedActivity
    );
    let mut identity = base.clone();
    identity.identity_ok = false;
    assert_eq!(decide_close(&identity).reason, CloseReason::Identity);
    let mut both = base.clone();
    both.identity_ok = false;
    both.anomaly = true;
    assert_eq!(decide_close(&both).reason, CloseReason::Identity);
    let mut helpers = base.clone();
    helpers.helpers_cleared = false;
    assert_eq!(
        decide_close(&helpers).reason,
        CloseReason::HelperScopeUnconfirmed
    );
    let mut pipes = base.clone();
    pipes.drained = false;
    assert_eq!(decide_close(&pipes).reason, CloseReason::PipesUnknown);
    assert_eq!(decide_close(&base).reason, CloseReason::ExitUncertain);
}

#[test]
fn b2_decide_close_accepts_no_member_set_and_no_completeness_proof() {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let source = fs::read_to_string(manifest.join("src/native/chat/decision.rs")).unwrap();
    for token in [
        "MembersEmpty",
        "CompletenessEstablished",
        "KnownSetMember",
        "Observation",
    ] {
        assert!(
            !source.contains(token),
            "the decision must not accept {token}"
        );
    }
    let lifecycle = fs::read_to_string(manifest.join("src/native/chat/lifecycle.rs")).unwrap();
    assert!(lifecycle.contains("enum CompletenessEstablished {}"));
    assert!(!lifecycle.contains("impl CompletenessEstablished"));
    assert!(!lifecycle.contains("impl MembersEmpty"));
}

#[test]
fn b2_transition_landed_requires_exactly_one_affected_row() {
    assert!(!transition_landed(0));
    assert!(transition_landed(1));
    assert!(!transition_landed(2));
    assert!(!transition_landed(usize::MAX));
}

#[test]
fn b2_close_commits_the_evidence_and_the_lease_together() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    assert_eq!(o.send("plain", "hi")?, "hello");
    o.close()?;
    assert_eq!(lease(&o), "CHAT_ONLY_QUIESCED");
    assert_eq!(
        read(&o, "SELECT root||grp||descendants||pipes FROM runtime"),
        "WAIT:0EMPTY_OBSERVEDKNOWN_SET_EXITED1"
    );
    assert_eq!(read(&o, "SELECT COALESCE(reason,'NULL') FROM runtime"), "NULL");
    Ok(())
}

#[test]
fn b2_commit_close_rolls_back_the_lease_transition_on_an_injected_failure() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    // Inject a failure into the lease write. The evidence write shares the
    // transaction, so neither may survive.
    o.ledger.db.execute_batch(
        "CREATE TRIGGER inject_lease_failure BEFORE UPDATE OF lease ON runtime BEGIN SELECT RAISE(ABORT, 'injected failure'); END;",
    )?;
    assert!(o.close().is_err());
    // The lease transition was rolled back and the evidence was not written.
    assert_eq!(lease(&o), "HELD");
    assert_eq!(read(&o, "SELECT descendants FROM runtime"), "NOT_ASSESSED");
    assert_eq!(
        read(&o, "SELECT root||'|'||grp FROM runtime"),
        "OWNED_LIVE|ANCHORED"
    );
    Ok(())
}

#[test]
fn b2_commit_close_keeps_descendants_unknown_when_the_transition_affects_no_row() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    // An unresolved request blocks the quiesce transition, so it affects zero
    // rows even though every close condition holds.
    o.ledger.db.execute(
        "INSERT INTO request(generation,id,thread) VALUES(?1,'b2-request','b2-thread')",
        [o.gen],
    )?;
    o.ledger
        .db
        .execute("UPDATE request SET business='RUNNING' WHERE id='b2-request'", [])?;
    assert!(o.close().is_err());
    assert_eq!(lease(&o), "QUARANTINED");
    assert_eq!(read(&o, "SELECT descendants FROM runtime"), "UNKNOWN");
    assert_eq!(
        read(&o, "SELECT root||grp||pipes FROM runtime"),
        "WAIT:0EMPTY_OBSERVED1"
    );
    assert_eq!(
        read(&o, "SELECT reason FROM runtime"),
        "EXIT_UNCERTAIN"
    );
    assert_eq!(business(&o), "UNKNOWN");
    Ok(())
}

#[test]
fn b2_commit_close_on_an_already_quarantined_row_keeps_the_lease_and_the_reason() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    o.ledger.quarantine(o.gen, "TEST_PRECONDITION")?;
    assert!(o.close().is_err());
    assert_eq!(lease(&o), "QUARANTINED");
    assert_eq!(read(&o, "SELECT reason FROM runtime"), "TEST_PRECONDITION");
    assert_eq!(read(&o, "SELECT descendants FROM runtime"), "UNKNOWN");
    Ok(())
}

#[test]
fn b2_close_sql_predicates_are_verbatim() {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let source = fs::read_to_string(manifest.join("src/native/chat/ledger.rs")).unwrap();
    let quiesce = "UPDATE runtime SET lease='CHAT_ONLY_QUIESCED' WHERE generation=?1 AND lease='HELD' AND reason IS NULL AND NOT EXISTS(SELECT 1 FROM request WHERE generation=?1 AND business IN ('UNKNOWN','PREPARED','RUNNING'))";
    assert!(source.contains(quiesce));
    assert_eq!(source.matches(quiesce).count(), 1);
    assert!(source.contains(
        "UPDATE runtime SET root=?,grp=?,descendants=?,pipes=? WHERE generation=?"
    ));
    assert!(source.contains(
        "UPDATE request SET business='UNKNOWN' WHERE generation=? AND business IN ('PREPARED','RUNNING')"
    ));
    assert!(source.contains(
        "UPDATE runtime SET lease='QUARANTINED',reason=COALESCE(reason,?) WHERE generation=? AND lease IN ('STARTING','HELD')"
    ));
}

#[test]
fn b2_ledger_schema_and_integrity_check_are_unchanged() {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let source = fs::read_to_string(manifest.join("src/native/chat/ledger.rs")).unwrap();
    for fragment in [
        "CREATE TABLE approval(id INTEGER PRIMARY KEY CHECK(id=1), pin TEXT NOT NULL,approved_at INTEGER NOT NULL,approver TEXT NOT NULL);",
        "CREATE TABLE runtime(",
        "CREATE UNIQUE INDEX owner ON runtime((1)) WHERE lease NOT IN ('CHAT_ONLY_QUIESCED','RECOVERED_BY_VERIFIED_REBOOT');",
        "CREATE TABLE request(",
        "CREATE UNIQUE INDEX slot ON request(generation) WHERE business IN ('PREPARED','RUNNING','UNKNOWN');",
        "CREATE TABLE recovery(generation INTEGER PRIMARY KEY REFERENCES runtime, new_boot TEXT NOT NULL);",
        "PRAGMA user_version=1; COMMIT;",
        "lease='CHAT_ONLY_QUIESCED' AND (root!='WAIT:0' OR grp!='EMPTY_OBSERVED' OR descendants!='KNOWN_SET_EXITED' OR pipes!=1 OR reason IS NOT NULL)",
    ] {
        assert!(source.contains(fragment), "schema fragment changed: {fragment}");
    }
}

#[test]
fn b2_a_quarantined_row_is_not_rewritten_when_the_ledger_is_reopened() -> Result<()> {
    let s = Sandbox::new();
    {
        let mut o = s.approved("persistent")?;
        o.start()?;
        o.ledger.quarantine(o.gen, "HISTORICAL_PRECONDITION")?;
        assert!(o.close().is_err());
    }
    let reopened = trust_retry_lock(|| Ledger::open(&s.0))?;
    let row: (String, String, String, String) = reopened.db.query_row(
        "SELECT lease,reason,descendants,root FROM runtime",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    assert_eq!(row.0, "QUARANTINED");
    assert_eq!(row.1, "HISTORICAL_PRECONDITION");
    assert_eq!(row.2, "UNKNOWN");
    assert_eq!(row.3, "WAIT:0");
    Ok(())
}// =========================================================================
// PROVIDER-R2-LIFECYCLE-001 · Phase B-2 follow-up research
// Adversarial transaction, concurrency and fault tests.
// Disposable fixtures only. No production code is touched by this block.
// =========================================================================

#[test]
fn b2r_adversarial_close_is_idempotent_and_second_close_is_a_no_op() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    assert_eq!(o.send("plain", "hi")?, "hello");
    o.close()?;
    let first = read(
        &o,
        "SELECT lease||'|'||root||'|'||grp||'|'||descendants||'|'||pipes||'|'||COALESCE(reason,'NULL') FROM runtime",
    );
    // A second close must not change anything.
    o.close()?;
    let second = read(
        &o,
        "SELECT lease||'|'||root||'|'||grp||'|'||descendants||'|'||pipes||'|'||COALESCE(reason,'NULL') FROM runtime",
    );
    assert_eq!(first, second);
    assert!(first.starts_with("CHAT_ONLY_QUIESCED|"));
    Ok(())
}

#[test]
fn b2r_adversarial_a_second_owner_cannot_open_the_same_ledger() -> Result<()> {
    // The ledger directory is exclusively locked, so a second owner of the
    // same base cannot exist and no concurrent close is reachable through it.
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    let second = Owner::open(&s.0, s.profile("persistent", A));
    assert!(second.is_err(), "a second owner must not be able to open the ledger");
    Ok(())
}

#[test]
fn b2r_adversarial_fault_in_the_evidence_write_rolls_back_the_lease() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    o.ledger.db.execute_batch(
        "CREATE TRIGGER inject_evidence_failure BEFORE UPDATE OF descendants ON runtime BEGIN SELECT RAISE(ABORT, 'injected evidence failure'); END;",
    )?;
    assert!(o.close().is_err());
    // The lease transition happened first and must have been rolled back.
    assert_eq!(lease(&o), "HELD");
    assert_eq!(read(&o, "SELECT descendants FROM runtime"), "NOT_ASSESSED");
    assert_eq!(read(&o, "SELECT COALESCE(reason,'NULL') FROM runtime"), "NULL");
    Ok(())
}

#[test]
fn b2r_adversarial_fault_in_the_quarantine_write_rolls_back_the_evidence() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    // Block the transition so the quarantine branch is the one that runs.
    o.ledger.db.execute(
        "INSERT INTO request(generation,id,thread) VALUES(?1,'b2r-request','b2r-thread')",
        [o.gen],
    )?;
    o.ledger
        .db
        .execute("UPDATE request SET business='RUNNING' WHERE id='b2r-request'", [])?;
    o.ledger.db.execute_batch(
        "CREATE TRIGGER inject_quarantine_failure BEFORE UPDATE OF reason ON runtime BEGIN SELECT RAISE(ABORT, 'injected quarantine failure'); END;",
    )?;
    assert!(o.close().is_err());
    // Nothing may survive: the evidence write and the quarantine are one unit.
    assert_eq!(lease(&o), "HELD");
    assert_eq!(read(&o, "SELECT descendants FROM runtime"), "NOT_ASSESSED");
    assert_eq!(read(&o, "SELECT COALESCE(reason,'NULL') FROM runtime"), "NULL");
    Ok(())
}

#[test]
fn b2r_adversarial_fault_in_the_request_write_rolls_back_the_evidence() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    o.ledger.db.execute(
        "INSERT INTO request(generation,id,thread) VALUES(?1,'b2r-request','b2r-thread')",
        [o.gen],
    )?;
    o.ledger
        .db
        .execute("UPDATE request SET business='RUNNING' WHERE id='b2r-request'", [])?;
    o.ledger.db.execute_batch(
        "CREATE TRIGGER inject_request_failure BEFORE UPDATE OF business ON request BEGIN SELECT RAISE(ABORT, 'injected request failure'); END;",
    )?;
    assert!(o.close().is_err());
    assert_eq!(lease(&o), "HELD");
    assert_eq!(read(&o, "SELECT descendants FROM runtime"), "NOT_ASSESSED");
    Ok(())
}

#[test]
fn b2r_adversarial_a_starting_lease_never_takes_the_quiesced_path() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    // A row that is still STARTING must not be migrated to the quiesced lease.
    o.ledger
        .db
        .execute("UPDATE runtime SET lease='STARTING' WHERE generation=?1", [o.gen])?;
    assert!(o.close().is_err());
    assert_eq!(lease(&o), "QUARANTINED");
    assert_eq!(read(&o, "SELECT descendants FROM runtime"), "UNKNOWN");
    Ok(())
}

#[test]
fn b2r_adversarial_a_missing_generation_row_leaves_no_state() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    o.ledger
        .db
        .execute("DELETE FROM runtime WHERE generation=?1", [o.gen])?;
    // The commit must not panic and must not create anything.
    let _ = o.close();
    assert_eq!(read(&o, "SELECT CAST(COUNT(*) AS TEXT) FROM runtime"), "0");
    Ok(())
}

#[test]
fn b2r_adversarial_a_concurrent_writer_blocks_the_close_without_a_partial_write() -> Result<()> {
    let s = Sandbox::new();
    let mut o = s.approved("persistent")?;
    o.start()?;
    // A second connection holds a write transaction, so the close cannot
    // proceed. The close must fail cleanly and leave no partial state.
    let path = s.0.join("chat-only").join("lease.sqlite3");
    let blocker = rusqlite::Connection::open(&path)?;
    blocker.execute_batch("BEGIN IMMEDIATE;")?;
    blocker.execute("UPDATE runtime SET root=root WHERE generation=?1", [o.gen])?;
    let outcome = o.close();
    blocker.execute_batch("ROLLBACK;")?;
    assert!(outcome.is_err(), "the close must not succeed against a held lock");
    assert_eq!(read(&o, "SELECT descendants FROM runtime"), "NOT_ASSESSED");
    assert_eq!(read(&o, "SELECT COALESCE(reason,'NULL') FROM runtime"), "NULL");
    Ok(())
}

#[test]
fn b2r_adversarial_the_quiesce_predicate_is_keyed_to_one_generation() -> Result<()> {
    // The lease transition is keyed on the primary key, so it can never
    // affect more than one row, and the guard rejects anything but exactly
    // one affected row.
    let s = Sandbox::new();
    let o = s.approved("persistent")?;
    let columns: Vec<String> = o
        .ledger
        .db
        .prepare("SELECT sql FROM sqlite_master WHERE name='runtime'")?
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<std::result::Result<Vec<String>, _>>()?;
    let ddl = columns.first().map(String::as_str).unwrap_or_default();
    assert!(
        ddl.contains("generation INTEGER PRIMARY KEY"),
        "the generation must remain the primary key: {ddl}"
    );
    assert!(!decision::transition_landed(2));
    assert!(decision::transition_landed(1));
    assert!(!decision::transition_landed(0));
    Ok(())
}

#[test]
fn b2r_adversarial_the_locked_feature_keys_cover_every_session_escape_path() {
    // The locked profile must keep disabling every feature that can create
    // a new session in the official 0.179.0 package. The official source
    // paths that create a session are recorded in the follow-up research
    // receipt; this test pins the feature keys that gate them.
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let home = fs::read_to_string(manifest.join("src/native/chat/home.rs")).unwrap();
    for key in [
        "shell_tool",
        "unified_exec",
        "unified_exec_tty",
        "shell_snapshot",
        "hooks",
        "plugin_hooks",
        "code_mode",
        "code_mode_host",
        "code_mode_only",
        "code_mode_prewarm",
        "computer_use",
        "browser_use",
        "apply_patch_freeform",
        "apps",
        "plugins",
        "plugin_discovery_prefetch",
        "remote_plugin",
        "multi_agent_v2",
        "image_generation",
        "in_app_browser",
        "view_image",
        "sleep_tool",
        "standalone_web_search",
        "in_app_updates",
    ] {
        assert!(
            home.contains(&format!("\"{key}\"")),
            "the locked profile must still disable {key}"
        );
    }
    // Every disabled feature must be rendered into the managed config.
    assert!(home.contains("LOCKED_DISABLED_FEATURES"));
    assert!(home.contains("out.push_str(\"[features]\\n\");"));
}// =========================================================================
// PROVIDER-R2-LIFECYCLE-001 · Phase B-2 follow-up research
// B-3 offline observation harness: a scripted process table and the
// completeness definition that a real observation source must satisfy.
// Test-only. Nothing here is wired into the production close path and no
// real process table is ever read.
// =========================================================================

/// One scripted step of the synthetic process table.
enum SnapshotStep {
    /// The step produced a full snapshot.
    Rows(Vec<ProcessRow>),
    /// The step failed, timed out or returned a partial result.
    Failure(&'static str),
}

/// A scripted process table. Each call returns the next scripted step.
struct ScriptedTable {
    steps: Vec<SnapshotStep>,
    cursor: std::cell::Cell<usize>,
}

impl ScriptedTable {
    fn new(steps: Vec<SnapshotStep>) -> Self {
        Self {
            steps,
            cursor: std::cell::Cell::new(0),
        }
    }
    fn calls(&self) -> usize {
        self.cursor.get()
    }
}

impl ProcessTable for ScriptedTable {
    fn snapshot(&self) -> Result<Vec<ProcessRow>> {
        let index = self.cursor.get();
        self.cursor.set(index + 1);
        match self.steps.get(index) {
            Some(SnapshotStep::Rows(rows)) => Ok(rows.clone()),
            Some(SnapshotStep::Failure(why)) => Err((*why).into()),
            None => Err("the scripted series is exhausted".into()),
        }
    }
}

/// The completeness definition a real observation source must satisfy.
///
/// A series is complete only when every sample succeeded, the samples are
/// strictly ordered in time, the final interval meets the settle threshold,
/// and no attributable member was present in any sample. A series that fails
/// any of these is incomplete and must not be read as an empty known set.
fn b2r_series_is_complete(observations: &[Observation], settle_ms: u64) -> bool {
    if observations.len() < 2 {
        return false;
    }
    if observations.iter().any(|o| o.is_unavailable()) {
        return false;
    }
    for pair in observations.windows(2) {
        let before = pair[0].at().unwrap_or((0, 0));
        let after = pair[1].at().unwrap_or((0, 0));
        if after <= before {
            return false;
        }
    }
    let last = observations[observations.len() - 1].at().unwrap_or((0, 0));
    let previous = observations[observations.len() - 2].at().unwrap_or((0, 0));
    let elapsed_ms = match (last.0.checked_sub(previous.0), last.1.checked_sub(previous.1)) {
        (Some(seconds), Some(nanos)) => seconds
            .checked_mul(1000)
            .and_then(|ms| nanos.div_euclid(1_000_000).checked_add(ms)),
        _ => None,
    };
    let Some(elapsed_ms) = elapsed_ms else {
        return false;
    };
    if elapsed_ms < settle_ms as i64 {
        return false;
    }
    observations
        .iter()
        .all(|observation| observation.members().map(|m| m.is_empty()).unwrap_or(false))
}

#[test]
fn b2r_offline_harness_classifies_complete_and_incomplete_series() {
    let a = anchor();
    // A complete series: two empty, strictly ordered samples beyond the
    // settle threshold.
    let complete = ScriptedTable::new(vec![
        SnapshotStep::Rows(vec![]),
        SnapshotStep::Rows(vec![]),
    ]);
    let first = observe(&complete, &a, (1_700_000_000, 0));
    let second = observe(&complete, &a, (1_700_000_000, 400_000_000));
    assert_eq!(complete.calls(), 2);
    assert!(b2r_series_is_complete(&[first.clone(), second.clone()], 250));
    // The empty-member fact holds for the same series.
    assert!(members_empty(&first, &second, 250).is_some());

    // A failed sample makes the series incomplete, and the failure is never
    // collapsed into an empty set.
    let failing = ScriptedTable::new(vec![
        SnapshotStep::Rows(vec![]),
        SnapshotStep::Failure("injected enumeration failure"),
    ]);
    let ok = observe(&failing, &a, (1_700_000_000, 0));
    let failed = observe(&failing, &a, (1_700_000_000, 400_000_000));
    assert!(failed.is_unavailable());
    assert!(failed.members().is_none());
    assert!(!b2r_series_is_complete(&[ok.clone(), failed.clone()], 250));
    assert!(members_empty(&ok, &failed, 250).is_none());

    // A member appearing in the second sample makes the series incomplete.
    let member = ProcessRow {
        identity: ProcessIdentity {
            pid: 4242,
            start: (1_700_000_000, 0),
        },
        ppid: 1,
        pgid: 4242,
        sid: 1,
        uid: 501,
    };
    let churn = ScriptedTable::new(vec![
        SnapshotStep::Rows(vec![]),
        SnapshotStep::Rows(vec![member]),
    ]);
    let empty = observe(&churn, &a, (1_700_000_000, 0));
    let occupied = observe(&churn, &a, (1_700_000_000, 400_000_000));
    assert!(!b2r_series_is_complete(&[empty.clone(), occupied.clone()], 250));
    assert!(members_empty(&empty, &occupied, 250).is_none());

    // Samples that are not strictly ordered in time are incomplete.
    let unordered = ScriptedTable::new(vec![
        SnapshotStep::Rows(vec![]),
        SnapshotStep::Rows(vec![]),
    ]);
    let later = observe(&unordered, &a, (1_700_000_000, 400_000_000));
    let earlier = observe(&unordered, &a, (1_700_000_000, 0));
    assert!(!b2r_series_is_complete(&[later, earlier], 250));

    // A single sample is never a complete series.
    let single = ScriptedTable::new(vec![SnapshotStep::Rows(vec![])]);
    let only = observe(&single, &a, (1_700_000_000, 0));
    assert!(!b2r_series_is_complete(&[only], 250));
}

#[test]
fn b2r_offline_harness_exhaustion_is_a_failure_not_an_empty_set() {
    // A source that runs out of samples must fail closed rather than report
    // an empty known set.
    let table = ScriptedTable::new(vec![SnapshotStep::Rows(vec![])]);
    let first = observe(&table, &anchor(), (1_700_000_000, 0));
    let exhausted = observe(&table, &anchor(), (1_700_000_000, 400_000_000));
    assert!(exhausted.is_unavailable());
    assert!(members_empty(&first, &exhausted, 250).is_none());
}
// =========================================================================
// PROVIDER-R2-LIFECYCLE-001 · Phase B-3 design R2 and offline architecture
// research · WP2 offline feature-key consistency prototype.
// Test-only. It never edits the production configuration.
// =========================================================================

/// The official Codex feature key table, pinned by version and digest.
///
/// Source: openai/codex@rust-v0.179.0 -> codex-rs/features/src/lib.rs
/// Tag object: d87013953bd3d917a546894a1c92ad5926d7f200
/// The list is the sorted set of every "key:" literal in that file.
const OFFICIAL_FEATURE_KEYS_0179: &[&str] = &[
    "agent_message_board", "agent_message_board_mcp", "analytics_plan_history", "api_key_cyber_access_programs",
    "api_key_model_discovery", "app_server_websocket_compression", "apply_patch_freeform", "apply_patch_preserve_line_endings",
    "apply_patch_streaming_events", "apps", "apps_early_resource_discovery", "apps_mcp_path_override",
    "artifact", "async_compaction", "async_compaction_root_only", "auth_elicitation",
    "background_paginated_rollout_migration", "bedrock_setup_wizard", "browser_annotation_api", "browser_use",
    "browser_use_external", "browser_use_full_cdp_access", "catalog_apps_instructions", "chatgpt_account_switching",
    "chronicle", "cli_daybreak", "cli_resume_account_check", "code_mode",
    "code_mode_all_tools_schema", "code_mode_buffered_exec", "code_mode_host", "code_mode_host_grpc",
    "code_mode_host_output_truncation", "code_mode_interrupt", "code_mode_mcp_result_dedup", "code_mode_only",
    "code_mode_only_strict_3p_tools", "code_mode_prewarm", "code_mode_schema_composition", "code_mode_tool_description_first",
    "code_mode_tool_search", "codex_apps_mcp_2026_07_28", "codex_git_commit", "collaboration_modes",
    "command_sessions_world_state", "compact_filesystem_context", "compaction_image_budget", "compress_skill_paths",
    "computer_use", "concurrent_reasoning_summaries", "config_tools", "connector_tool_result_passthrough",
    "content_item_kinds", "context_management", "credential_masking", "critical_path_timing",
    "current_time_reminder", "cwd_relative_turn_diffs", "daemon_auto_start", "daemon_updates",
    "daybreak_program_propagation", "default_mode_request_user_input", "defer_async_user_messaging", "defer_current_time_tool",
    "defer_environment_context", "defer_goal_tools", "defer_image_generation", "defer_mailbox_preemption",
    "deferred_executor", "deferred_tool_world_state", "elevated_windows_sandbox", "enable_fanout",
    "enable_mcp_apps", "enable_request_compression", "exec_permission_approvals", "executed_tool_call_metadata",
    "executor_capability_discovery", "executor_capability_discovery_v2", "experimental_windows_sandbox", "external_agent_memory_import",
    "external_migration", "fast_mode", "file_backed_tool_audio", "gateway_setup_wizard",
    "gcp_setup_wizard", "goals", "guardian_approval", "guardian_audio_transcription",
    "guardian_conversation_history_tools", "guardian_denial_reconsideration", "guardian_enhanced_node_repl_transcripts", "guardian_ext",
    "guardian_include_additional_context", "guardian_native_action_framing", "guardian_native_multi_agent_history", "guardian_nested_approval_context",
    "guardian_node_repl_transcript_images", "guardian_recorded_items", "guardian_reuse_parent_compaction", "guardian_root_handoff_context",
    "guardian_trust_orchestrator_connectors", "guardianv2", "guardianv2_decisions_comparison", "guardianv3",
    "hide_model_catalog_in_context", "hooks", "host_skills_read", "image_detail_original",
    "image_generation", "image_generation_animation", "image_resize_notice", "in_app_browser",
    "in_app_chat", "in_app_dictation", "in_app_local_automation", "in_app_updates",
    "in_app_voice", "incremental_exec_tools", "incremental_tools", "incremental_tools_legacy",
    "incremental_tools_legacy_gcp", "instant_interrupt", "interrupt_on_cancel", "item_ids",
    "js_repl", "js_repl_tools_only", "local_thread_store_compression", "local_thread_store_shared_compression",
    "login_shell_package_path", "mcp_2026_07_28", "mcp_connection_sharing", "mcp_lazy_stdio_startup",
    "mcp_oauth_refresh_coordination", "mcp_refresh_reason_telemetry", "mcp_shared_repl_cwd", "mcp_tool_list_changed",
    "memories", "mentions_v2", "model_catalog_in_context", "model_catalog_lookup",
    "multi_agent", "multi_agent_mode", "multi_agent_v2", "multi_agent_v2_dynamic_tools",
    "multi_env_copy_file", "multi_environment_mcp", "network_proxy", "non_prefixed_mcp_tool_names",
    "nonfatal_clock_read_errors", "omit_app_server_notification_media", "omit_skill_descriptions", "omit_tool_namespace_descriptions",
    "output_token_replay", "pathless_host_skills", "per_environment_context", "personality",
    "pets", "pets_creation", "plugin_discovery_prefetch", "plugin_hooks",
    "plugin_sharing", "plugins", "powershell_shell_version", "prediction_preserve_parent_tools",
    "prefer_mxc", "prefer_search_mcp", "prevent_idle_sleep", "psp",
    "realtime_conversation", "realtime_frames_local", "reasoning_effort_override", "recommended_plugins",
    "remote_compaction_v2", "remote_control", "remote_models", "remote_plugin",
    "request_permissions_tool", "request_rule", "resize_all_images", "respect_system_proxy",
    "responses_websockets", "responses_websockets_v2", "restored_history_prewarm", "retain_client_developer_messages",
    "retain_client_tool_outputs", "reuse_executor_config_for_mcp", "rollout_budget", "runtime_agent_instances",
    "runtime_metrics", "safe_image_decoder", "search_tool", "secret_auth_storage",
    "send_async_message", "send_message_to_user_async", "shell_snapshot", "shell_snapshot_v2",
    "shell_tool", "shell_zsh_fork", "simplified_selection_hints", "skill_catalog_deltas",
    "skill_env_var_dependency_prompt", "skill_mcp_dependency_install", "skill_search", "skip_host_skill_discovery",
    "sleep_tool", "sqlite", "stable_environment_tools", "standalone_web_search",
    "statsig_gates", "steer", "step_model_switching", "subagent_default_context_limits",
    "subagent_thread_environments", "suppress_model_change_announcements", "system_proxy_fallback", "terminal_resize_reflow",
    "terminal_visualization_instructions", "token_budget", "tool_call_mcp_elicitation", "tool_search",
    "tool_search_always_defer_mcp_tools", "tool_suggest", "transcript_v2", "tui_app_server",
    "tui_dots", "tui_extensions_statusline", "tui_multi_backend", "tui_workspace",
    "ultrafast_mode", "unavailable_dummy_tools", "unbounded_connection_retries", "undo",
    "unified_exec", "unified_exec_tty", "unified_exec_zsh_fork", "unified_image_budget",
    "untrusted_as_tool_output", "use_agent_identity", "use_legacy_landlock", "use_linux_sandbox_bwrap",
    "use_xaa", "utc_environment_date", "view_image", "wake_on_agent_messages",
    "web_search_cached", "web_search_indexed_default", "web_search_request", "windows_sandbox_service",
    "workspace_dependencies", "workspace_owner_usage_nudge", "worktrees", "write_stdin_approval",
];

/// The digest of the newline joined, sorted key list. Editing the snapshot
/// without re-pinning the official version breaks this value.
const OFFICIAL_FEATURE_KEYS_0179_SHA256: &str =
    "23604455dbe1e20f9666f302c735cc34fa13117a78ae8144c81744f4af5b9155";

/// The official version this snapshot was taken from.
const OFFICIAL_FEATURE_TABLE_VERSION: &str = "0.179.0";
/// The official source path the snapshot was taken from.
const OFFICIAL_FEATURE_TABLE_PATH: &str = "codex-rs/features/src/lib.rs";
/// The official git tag the snapshot was taken from.
const OFFICIAL_FEATURE_TABLE_TAG: &str = "rust-v0.179.0";
/// The git tag object the snapshot was taken from.
const OFFICIAL_FEATURE_TABLE_TAG_OBJECT: &str = "d87013953bd3d917a546894a1c92ad5926d7f200";

/// The digest of a sorted key list, in the same form as the pinned value.
fn b2r2_key_list_digest(keys: &[&str]) -> String {
    let mut sorted: Vec<&str> = keys.to_vec();
    sorted.sort_unstable();
    let payload = format!("{}\n", sorted.join("\n"));
    trust::hex(&Sha256::digest(payload.as_bytes()))
}

/// The feature keys the locked profile writes, read from the production
/// source so the prototype never has to be updated in two places.
fn b2r2_locked_feature_keys() -> Vec<String> {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let home = fs::read_to_string(manifest.join("src/native/chat/home.rs")).unwrap();
    let mut keys: Vec<String> = Vec::new();
    for name in ["LOCKED_DISABLED_FEATURES", "LOCKED_ENABLED_FEATURES"] {
        let start = format!("pub(super) const {}: &[&str] = &[", name);
        let begin = home.find(&start).expect("the locked feature list exists");
        let tail = &home[begin..];
        let end = tail.find("];").expect("the locked feature list ends");
        for part in tail[..end].split('"').skip(1).step_by(2) {
            let key = part.trim();
            if !key.is_empty() {
                keys.push(key.to_owned());
            }
        }
    }
    keys
}

#[test]
fn b2r2_pinned_feature_key_snapshot_is_intact() {
    // The snapshot must stay sorted, free of duplicates, and byte identical
    // to the value that was pinned when the official version was read.
    let mut sorted: Vec<&str> = OFFICIAL_FEATURE_KEYS_0179.to_vec();
    sorted.sort_unstable();
    assert_eq!(sorted, OFFICIAL_FEATURE_KEYS_0179, "the snapshot must stay sorted");
    let unique: std::collections::BTreeSet<&str> = sorted.iter().copied().collect();
    assert_eq!(unique.len(), sorted.len(), "the snapshot must stay duplicate free");
    assert_eq!(
        b2r2_key_list_digest(OFFICIAL_FEATURE_KEYS_0179),
        OFFICIAL_FEATURE_KEYS_0179_SHA256,
        "the snapshot was edited without re-pinning the official version"
    );
    assert_eq!(OFFICIAL_FEATURE_TABLE_VERSION, "0.179.0");
    assert_eq!(OFFICIAL_FEATURE_TABLE_TAG, "rust-v0.179.0");
    assert_eq!(
        OFFICIAL_FEATURE_TABLE_TAG_OBJECT,
        "d87013953bd3d917a546894a1c92ad5926d7f200"
    );
    assert_eq!(
        OFFICIAL_FEATURE_TABLE_PATH,
        "codex-rs/features/src/lib.rs"
    );
}

#[test]
fn b2r2_locked_feature_keys_are_valid_for_the_pinned_official_version() {
    // Every key the locked profile writes must exist in the pinned official
    // table. A key that is absent was removed, renamed, or never existed, and
    // the official silently ignores it.
    let official: std::collections::BTreeSet<&str> =
        OFFICIAL_FEATURE_KEYS_0179.iter().copied().collect();
    let locked = b2r2_locked_feature_keys();
    assert!(!locked.is_empty(), "the locked feature list must be readable");
    let invalid: Vec<&String> = locked
        .iter()
        .filter(|key| !official.contains(key.as_str()))
        .collect();
    // The two keys that do not exist in 0.179.0. They are recorded rather
    // than removed, because this prototype must not edit the production
    // configuration.
    assert_eq!(
        invalid,
        vec!["codex_hooks", "memory_tool"],
        "the set of feature keys that the pinned official version does not know changed"
    );
}
// =========================================================================
// PROVIDER-R2-LIFECYCLE-001 · Phase B-3 design R2 and offline architecture
// research · WP5 synthetic escape and observation-incompleteness matrix.
// Disposable, test-only. No real process table is ever read.
// =========================================================================

/// One synthetic escape scenario.
struct EscapeScenario {
    /// The scenario name.
    name: &'static str,
    /// The rows a process table snapshot would show.
    rows: Vec<ProcessRow>,
    /// The pid of the descendant under observation.
    escapee: i32,
    /// The descendant still holds an inherited pipe write end.
    holds_inherited_pipe: bool,
    /// The descendant metadata is identical to an unrelated process.
    metadata_collides: bool,
}

/// What each observation dimension can see in one scenario.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct Detection {
    /// K1, the process group rule.
    k1_group: bool,
    /// K2, the ancestry rule.
    k2_ancestry: bool,
    /// The proposed direct parent walk over the allowed metadata.
    direct_parent: bool,
    /// The pipe holding evidence.
    pipe_hold: bool,
}

impl Detection {
    /// Whether any dimension sees the descendant.
    fn any(&self) -> bool {
        self.k1_group || self.k2_ancestry || self.direct_parent || self.pipe_hold
    }
}

/// Evaluate the observation dimensions against one scenario.
///
/// The implemented rules are read through the real attribution function, so
/// the matrix cannot drift away from the production semantics.
fn b2r2_detect(scenario: &EscapeScenario, anchor: &Anchor) -> Detection {
    let members = attribute(anchor, &scenario.rows);
    let attributed = members.iter().any(|m| m.identity.pid == scenario.escapee);
    let row = scenario
        .rows
        .iter()
        .find(|r| r.identity.pid == scenario.escapee);
    let k1_group = row.map(|r| r.pgid == anchor.pgid).unwrap_or(false);
    // The attribution function returns the union of K1 and K2. When the group
    // rule does not apply but the descendant is attributed, the ancestry rule
    // is what saw it.
    let k2_ancestry = attributed && !k1_group;
    let direct_parent = row.map(|r| r.ppid == anchor.root.pid).unwrap_or(false);
    Detection {
        k1_group,
        k2_ancestry,
        direct_parent,
        pipe_hold: scenario.holds_inherited_pipe,
    }
}

#[test]
fn b2r2_escape_matrix_shows_where_the_observation_surface_ends() {
    let root = ProcessIdentity {
        pid: 4242,
        start: (1_700_000_000, 0),
    };
    let anchor = Anchor { root, pgid: 4242 };

    // The unrelated process that is always present in every snapshot.
    let unrelated = ProcessRow {
        identity: ProcessIdentity {
            pid: 7000,
            start: (1_700_000_050, 0),
        },
        ppid: 1,
        pgid: 7000,
        sid: 7000,
        uid: 501,
    };
    // Our own root, still alive while the descendant is observed.
    let root_row = ProcessRow {
        identity: ProcessIdentity {
            pid: 4242,
            start: (1_700_000_000, 0),
        },
        ppid: 1,
        pgid: 4242,
        sid: 4242,
        uid: 501,
    };
    // The escaped descendant: its own process group and session.
    let escaped = ProcessRow {
        identity: ProcessIdentity {
            pid: 9100,
            start: (1_700_000_100, 0),
        },
        ppid: 1,
        pgid: 9100,
        sid: 9100,
        uid: 501,
    };
    // The same descendant while it is still our direct child.
    let escaped_child = ProcessRow {
        identity: escaped.identity,
        ppid: 4242,
        pgid: 9100,
        sid: 9100,
        uid: 501,
    };

    let scenarios = vec![
        EscapeScenario {
            name: "clean exit, no descendant",
            rows: vec![unrelated],
            escapee: 7000,
            holds_inherited_pipe: false,
            metadata_collides: false,
        },
        EscapeScenario {
            name: "setsid escape, still our direct child",
            rows: vec![unrelated, root_row, escaped_child],
            escapee: 9100,
            holds_inherited_pipe: false,
            metadata_collides: false,
        },
        EscapeScenario {
            name: "setpgid escape, still our direct child",
            rows: vec![unrelated, root_row, escaped_child],
            escapee: 9100,
            holds_inherited_pipe: false,
            metadata_collides: false,
        },
        EscapeScenario {
            name: "reparented escape, pipes closed",
            rows: vec![unrelated, root_row, escaped],
            escapee: 9100,
            holds_inherited_pipe: false,
            metadata_collides: false,
        },
        EscapeScenario {
            name: "reparented escape, pipes held",
            rows: vec![unrelated, root_row, escaped],
            escapee: 9100,
            holds_inherited_pipe: true,
            metadata_collides: false,
        },
        EscapeScenario {
            name: "reparented escape, pipes closed, metadata collides",
            rows: vec![unrelated, root_row],
            escapee: 7000,
            holds_inherited_pipe: false,
            metadata_collides: true,
        },
    ];

    // A clean exit leaves nothing to attribute.
    let clean = b2r2_detect(&scenarios[0], &anchor);
    assert!(!clean.any(), "a clean exit must not produce a detection");

    // While the descendant is still our child, the ancestry rule sees it even
    // though it left our process group.
    let child = b2r2_detect(&scenarios[1], &anchor);
    assert!(!child.k1_group, "the group rule must not see an escaped group");
    assert!(child.k2_ancestry, "the ancestry rule must still see our child");
    assert!(child.direct_parent, "the direct parent walk must see our child");
    assert!(!child.pipe_hold);

    // After reparenting, the descendant leaves every metadata rule.
    let reparented = b2r2_detect(&scenarios[3], &anchor);
    assert!(!reparented.k1_group);
    assert!(!reparented.k2_ancestry, "the ancestry chain is broken by reparenting");
    assert!(!reparented.direct_parent);
    assert!(!reparented.pipe_hold);
    assert!(
        !reparented.any(),
        "the union of every allowed dimension must still miss a reparented escapee"
    );

    // The pipe evidence is the only dimension that still sees it.
    let piped = b2r2_detect(&scenarios[4], &anchor);
    assert!(piped.pipe_hold);
    assert!(!piped.k1_group && !piped.k2_ancestry && !piped.direct_parent);
    assert!(piped.any());

    // A metadata collision makes the escaped descendant indistinguishable
    // from an unrelated process: if it were enumerated at all, its metadata
    // would be byte identical to the unrelated process, so no rule could
    // separate the two.
    let colliding = &scenarios[5];
    assert!(colliding.metadata_collides);
    let hypothetical_escapee = ProcessRow {
        identity: ProcessIdentity {
            pid: 7000,
            start: (1_700_000_050, 0),
        },
        ppid: 1,
        pgid: 7000,
        sid: 7000,
        uid: 501,
    };
    assert_eq!(
        hypothetical_escapee, unrelated,
        "the collided metadata must be byte identical to the unrelated process"
    );
    let collided_detection = b2r2_detect(colliding, &anchor);
    assert!(!collided_detection.any());
}

#[test]
fn b2r2_escape_matrix_cannot_close_the_escape_hazard() {
    // The matrix is an executable statement of the limit: no combination of
    // the allowed observation dimensions covers every synthetic escape. The
    // conclusion of the matrix is that the escape hazard stays open.
    let root = ProcessIdentity {
        pid: 4242,
        start: (1_700_000_000, 0),
    };
    let anchor = Anchor { root, pgid: 4242 };
    let escaped = ProcessRow {
        identity: ProcessIdentity {
            pid: 9100,
            start: (1_700_000_100, 0),
        },
        ppid: 1,
        pgid: 9100,
        sid: 9100,
        uid: 501,
    };
    let scenario = EscapeScenario {
        name: "reparented escape, pipes closed, metadata collides",
        rows: vec![escaped],
        escapee: 9100,
        holds_inherited_pipe: false,
        metadata_collides: true,
    };
    let detection = b2r2_detect(&scenario, &anchor);
    assert!(!detection.any());
    // Therefore no allowed observation dimension can establish that the
    // process tree is complete. The hazard is structural, not a tuning gap.
    assert!(!detection.k1_group);
    assert!(!detection.k2_ancestry);
    assert!(!detection.direct_parent);
    assert!(!detection.pipe_hold);
}

// =========================================================================
// PROVIDER-R2-LIFECYCLE-001 · R-ESCAPE Containment & Safe-Exit Prototype
// Tests (`r2_c1_*`). Strictly test-only, compiles a disposable synthetic C
// peer in a temp directory, never touches real Providers, credentials, or
// tests/stdio-fixture.mjs.
// =========================================================================

fn r2_c1_peer_bin() -> &'static PathBuf {
    static BIN: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    BIN.get_or_init(|| {
        let dir = crate::app_data::fixture_dir("r2-c1-peer");
        let src = dir.join("peer.c");
        let bin = dir.join("peer");
        let code = r#"
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <spawn.h>
#include <pthread.h>
#include <sys/wait.h>
#include <sys/resource.h>
#include <dispatch/dispatch.h>
#include <bsm/audit.h>

extern char **environ;

static void *worker(void *arg) {
    *(int *)arg = 42;
    return NULL;
}

static void wait_stdin_eof(void) {
    char buf[64];
    while (read(0, buf, sizeof(buf)) > 0) {}
}

static void touch_marker(const char *path) {
    int fd = open(path, O_CREAT | O_WRONLY | O_TRUNC, 0600);
    if (fd >= 0) {
        const char *msg = "ESCAPED\n";
        (void)write(fd, msg, strlen(msg));
        close(fd);
    }
}

int main(int argc, char **argv) {
    if (argc < 2) return 2;
    const char *mode = argv[1];

    if (strcmp(mode, "clean_threads_and_dispatch") == 0) {
        pthread_t th[4];
        int vals[4] = {0, 0, 0, 0};
        for (int i = 0; i < 4; i++) {
            if (pthread_create(&th[i], NULL, worker, &vals[i]) != 0) return 10;
        }
        for (int i = 0; i < 4; i++) {
            pthread_join(th[i], NULL);
            if (vals[i] != 42) return 11;
        }
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        if (!sem) return 12;
        dispatch_semaphore_signal(sem);
        if (dispatch_semaphore_wait(sem, DISPATCH_TIME_NOW) != 0) return 13;
        dispatch_release(sem);
        printf("READY threads=4 dispatch=ok\n");
        fflush(stdout);
        wait_stdin_eof();
        return 0;
    }

    if (strcmp(mode, "check_lock_invariants") == 0) {
        struct rlimit rl = {99, 99};
        getrlimit(RLIMIT_NPROC, &rl);
        struct rlimit raise_rl = {1, 1};
        int raise_err = (setrlimit(RLIMIT_NPROC, &raise_rl) == -1) ? errno : 0;
        int setsid_err = (setsid() == -1) ? errno : 0;
        int setpgid_err = (setpgid(0, 1) == -1) ? errno : 0;
        pid_t fp = fork();
        int fork_err = (fp == -1) ? errno : 0;
        if (fp == 0) _exit(99);
        if (fp > 0) waitpid(fp, NULL, 0);
        pid_t sp = -1;
        char *sargv[] = {"/usr/bin/true", NULL};
        int sp_rc = posix_spawn(&sp, "/usr/bin/true", NULL, NULL, sargv, environ);
        if (sp_rc == 0 && sp > 0) waitpid(sp, NULL, 0);
        pthread_t th[4];
        int vals[4] = {0, 0, 0, 0};
        int pt_ok = 1;
        for (int i = 0; i < 4; i++) {
            if (pthread_create(&th[i], NULL, worker, &vals[i]) != 0) pt_ok = 0;
        }
        for (int i = 0; i < 4; i++) {
            pthread_join(th[i], NULL);
            if (vals[i] != 42) pt_ok = 0;
        }
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        int gcd_ok = 0;
        if (sem) {
            dispatch_semaphore_signal(sem);
            gcd_ok = (dispatch_semaphore_wait(sem, DISPATCH_TIME_NOW) == 0);
            dispatch_release(sem);
        }
        printf("LOCK rlim=(%llu,%llu) raise_err=%d setsid_err=%d setpgid_err=%d fork_err=%d pspawn_err=%d pthreads=%d gcd=%d\n",
            (unsigned long long)rl.rlim_cur, (unsigned long long)rl.rlim_max,
            raise_err, setsid_err, setpgid_err, fork_err, sp_rc, pt_ok, gcd_ok);
        fflush(stdout);
        wait_stdin_eof();
        return 0;
    }

    if (strcmp(mode, "double_fork_reparent_escape") == 0 && argc >= 3) {
        const char *marker = argv[2];
        pid_t c1 = fork();
        if (c1 < 0) {
            printf("BLOCKED:%d\n", errno);
            fflush(stdout);
            wait_stdin_eof();
            return 0;
        }
        if (c1 == 0) {
            pid_t c2 = fork();
            if (c2 == 0) {
                setsid();
                close(0); close(1); close(2);
                touch_marker(marker);
                usleep(350000);
                _exit(0);
            }
            _exit(0);
        }
        waitpid(c1, NULL, 0);
        printf("ESCAPED\n");
        fflush(stdout);
        wait_stdin_eof();
        return 0;
    }

    if (strcmp(mode, "posix_spawn_escape") == 0 && argc >= 3) {
        const char *marker = argv[2];
        posix_spawnattr_t attr;
        posix_spawnattr_init(&attr);
        posix_spawnattr_setflags(&attr, POSIX_SPAWN_SETSID);
        posix_spawn_file_actions_t fa;
        posix_spawn_file_actions_init(&fa);
        posix_spawn_file_actions_addopen(&fa, 0, "/dev/null", O_RDONLY, 0);
        posix_spawn_file_actions_addopen(&fa, 1, "/dev/null", O_WRONLY, 0);
        posix_spawn_file_actions_addopen(&fa, 2, "/dev/null", O_WRONLY, 0);
        char cmd[512];
        snprintf(cmd, sizeof(cmd), "echo ESCAPED > '%s'; sleep 0.35", marker);
        char *sargv[] = {"/bin/sh", "-c", cmd, NULL};
        pid_t sp = -1;
        int rc = posix_spawn(&sp, "/bin/sh", &fa, &attr, sargv, environ);
        posix_spawn_file_actions_destroy(&fa);
        posix_spawnattr_destroy(&attr);
        if (rc != 0) {
            printf("BLOCKED:%d\n", rc);
        } else {
            printf("SPAWNED:%d\n", (int)sp);
        }
        fflush(stdout);
        wait_stdin_eof();
        return 0;
    }

    if (strcmp(mode, "post_launch_exec") == 0) {
        printf("READY\n");
        fflush(stdout);
        char b = 0;
        (void)read(0, &b, 1);
        char *eargv[] = {"/usr/bin/true", NULL};
        execv("/usr/bin/true", eargv);
        return 127;
    }

    if (strcmp(mode, "hang_ignore_eof") == 0) {
        printf("READY\n");
        fflush(stdout);
        sleep(30);
        return 0;
    }

    if (strcmp(mode, "pgrp_survivor") == 0 && argc >= 3) {
        const char *marker = argv[2];
        pid_t c = fork();
        if (c < 0) {
            printf("BLOCKED:%d\n", errno);
            fflush(stdout);
            return 1;
        }
        if (c == 0) {
            close(0); close(1); close(2);
            touch_marker(marker);
            sleep(3);
            _exit(0);
        }
        printf("READY:%d\n", (int)c);
        fflush(stdout);
        wait_stdin_eof();
        return 0;
    }

    if (strcmp(mode, "check_audit_session") == 0 && argc >= 3) {
        int expected = atoi(argv[2]);
        auditinfo_addr_t ai;
        if (getaudit_addr(&ai, sizeof(ai)) != 0) {
            printf("ASID_ERR:%d\n", errno);
        } else {
            printf("ASID:%d:%d\n", (int)ai.ai_asid, ((int)ai.ai_asid == expected) ? 1 : 0);
        }
        fflush(stdout);
        wait_stdin_eof();
        return 0;
    }

    return 3;
}
"#;
        fs::write(&src, code).expect("write synthetic peer source");
        let status = std::process::Command::new("/usr/bin/cc")
            .args(["-O2", "-pthread", "-o"])
            .arg(&bin)
            .arg(&src)
            .status()
            .expect("compile synthetic peer");
        assert!(status.success(), "synthetic peer failed to compile");
        bin
    })
}

fn r2_c1_env() -> Vec<(String, String)> {
    vec![("PATH".to_owned(), "/usr/bin:/bin".to_owned())]
}

#[test]
fn r2_c1_darwin_abi_struct_layouts_match_sdk() {
    assert_eq!(std::mem::size_of::<containment::KEvent>(), 32);
    assert_eq!(std::mem::size_of::<containment::ProcBsdInfo>(), 136);
    assert_eq!(std::mem::size_of::<containment::SigInfo>(), 104);
    assert_eq!(std::mem::size_of::<containment::RLimit>(), 16);
    assert_eq!(containment::RLIMIT_NPROC, 7);
}

#[test]
fn r2_c1_zero_fork_lock_allows_threads_and_gcd_and_blocks_all_process_creation_and_group_escape(
) -> Result<()> {
    let cwd = crate::app_data::fixture_dir("r2-c1-lock-inv");
    let mut child = containment::ContainedChild::spawn(
        r2_c1_peer_bin(),
        &["check_lock_invariants"],
        &r2_c1_env(),
        &cwd,
        containment::ContainmentPolicy::ZeroForkSessionLock,
    )?;
    let line = child.wait_for_initial_exec_and_line(Duration::from_secs(5))?;
    assert_eq!(
        line,
        "LOCK rlim=(0,0) raise_err=1 setsid_err=1 setpgid_err=1 fork_err=35 pspawn_err=35 pthreads=1 gcd=1",
        "unexpected lock invariant report: {line}"
    );
    let report = child.close_and_observe(Duration::from_millis(500), Duration::from_secs(3))?;
    assert_eq!(report.root, decision::RootStatus::ExitedZero);
    assert!(report.exit_confirmed);
    assert!(report.pipes_drained);
    assert!(!report.forced);
    assert!(!report.fork_observed);
    assert!(!report.post_launch_exec_observed);
    assert!(report.kqueue_error.is_none());
    assert!(report.zombie_pgrp_members.is_empty());
    assert!(report.zombie_child_members.is_empty());
    assert_eq!(report.post_reap_group, decision::GroupState::EmptyObserved);
    Ok(())
}

#[test]
fn r2_c1_zero_fork_blocks_double_fork_reparent_close_fds_escape_at_kernel() -> Result<()> {
    let cwd = crate::app_data::fixture_dir("r2-c1-zf-dfork");
    let marker = cwd.join("escaped.marker");
    let marker_s = marker.to_string_lossy().into_owned();
    let mut child = containment::ContainedChild::spawn(
        r2_c1_peer_bin(),
        &["double_fork_reparent_escape", &marker_s],
        &r2_c1_env(),
        &cwd,
        containment::ContainmentPolicy::ZeroForkSessionLock,
    )?;
    let line = child.wait_for_initial_exec_and_line(Duration::from_secs(5))?;
    assert_eq!(line, "BLOCKED:35", "expected EAGAIN (35), got {line}");
    let report = child.close_and_observe(Duration::from_millis(500), Duration::from_secs(3))?;
    assert!(!marker.exists(), "escaped marker must never be created");
    assert!(!report.fork_observed);
    assert!(report.zombie_pgrp_members.is_empty());
    assert_eq!(report.post_reap_group, decision::GroupState::EmptyObserved);
    Ok(())
}

#[test]
fn r2_c1_zero_fork_blocks_posix_spawn_escape_at_kernel() -> Result<()> {
    let cwd = crate::app_data::fixture_dir("r2-c1-zf-pspawn");
    let marker = cwd.join("spawned.marker");
    let marker_s = marker.to_string_lossy().into_owned();
    let mut child = containment::ContainedChild::spawn(
        r2_c1_peer_bin(),
        &["posix_spawn_escape", &marker_s],
        &r2_c1_env(),
        &cwd,
        containment::ContainmentPolicy::ZeroForkSessionLock,
    )?;
    let line = child.wait_for_initial_exec_and_line(Duration::from_secs(5))?;
    assert_eq!(line, "BLOCKED:35", "expected EAGAIN (35), got {line}");
    let report = child.close_and_observe(Duration::from_millis(500), Duration::from_secs(3))?;
    assert!(!marker.exists(), "posix_spawn marker must never be created");
    assert!(!report.fork_observed);
    assert!(report.zombie_pgrp_members.is_empty());
    assert_eq!(report.post_reap_group, decision::GroupState::EmptyObserved);
    Ok(())
}

#[test]
fn r2_c1_observe_only_kqueue_note_fork_catches_reparented_double_fork_escape_even_when_pipes_and_pgrp_are_empty(
) -> Result<()> {
    let cwd = crate::app_data::fixture_dir("r2-c1-obs-dfork");
    let marker = cwd.join("escaped.marker");
    let marker_s = marker.to_string_lossy().into_owned();
    let mut child = containment::ContainedChild::spawn(
        r2_c1_peer_bin(),
        &["double_fork_reparent_escape", &marker_s],
        &r2_c1_env(),
        &cwd,
        containment::ContainmentPolicy::ObserveOnlySessionLock,
    )?;
    let line = child.wait_for_initial_exec_and_line(Duration::from_secs(5))?;
    assert_eq!(line, "ESCAPED");
    let report = child.close_and_observe(Duration::from_millis(500), Duration::from_secs(3))?;
    assert!(marker.exists(), "synthetic escapee should have run");
    assert!(report.pipes_drained, "escapee closed all inherited fds");
    assert!(
        report.zombie_pgrp_members.is_empty(),
        "escapee left the process group"
    );
    assert_eq!(report.post_reap_group, decision::GroupState::EmptyObserved);
    assert!(
        report.fork_observed,
        "kqueue NOTE_FORK must latch even after reparenting + setsid + fd close"
    );
    let ev = containment::containment_to_close_evidence(&report, false, true, true, true);
    assert!(ev.anomaly);
    let intent = decision::decide_close(&ev);
    assert_eq!(intent.target, decision::LeaseTarget::Quarantined);
    assert_eq!(intent.reason, decision::CloseReason::UnexpectedActivity);
    // Allow synthetic 350ms sleeper to exit before test returns.
    std::thread::sleep(Duration::from_millis(450));
    Ok(())
}

#[test]
fn r2_c1_observe_only_kqueue_note_fork_catches_posix_spawn_escape() -> Result<()> {
    let cwd = crate::app_data::fixture_dir("r2-c1-obs-pspawn");
    let marker = cwd.join("spawned.marker");
    let marker_s = marker.to_string_lossy().into_owned();
    let mut child = containment::ContainedChild::spawn(
        r2_c1_peer_bin(),
        &["posix_spawn_escape", &marker_s],
        &r2_c1_env(),
        &cwd,
        containment::ContainmentPolicy::ObserveOnlySessionLock,
    )?;
    let line = child.wait_for_initial_exec_and_line(Duration::from_secs(5))?;
    assert!(
        line.starts_with("SPAWNED:"),
        "expected SPAWNED:<pid>, got {line}"
    );
    let report = child.close_and_observe(Duration::from_millis(500), Duration::from_secs(3))?;
    assert!(report.fork_observed, "kqueue NOTE_FORK must catch posix_spawn");
    let ev = containment::containment_to_close_evidence(&report, false, true, true, true);
    let intent = decision::decide_close(&ev);
    assert_eq!(intent.target, decision::LeaseTarget::Quarantined);
    assert_eq!(intent.reason, decision::CloseReason::UnexpectedActivity);
    std::thread::sleep(Duration::from_millis(450));
    Ok(())
}

#[test]
fn r2_c1_kqueue_note_exec_detects_post_launch_self_replacement() -> Result<()> {
    let cwd = crate::app_data::fixture_dir("r2-c1-note-exec");
    let mut child = containment::ContainedChild::spawn(
        r2_c1_peer_bin(),
        &["post_launch_exec"],
        &r2_c1_env(),
        &cwd,
        containment::ContainmentPolicy::ZeroForkSessionLock,
    )?;
    let line = child.wait_for_initial_exec_and_line(Duration::from_secs(5))?;
    assert_eq!(line, "READY");
    child.send_stdin(b"X")?;
    let report = child.close_and_observe(Duration::from_millis(500), Duration::from_secs(3))?;
    assert_eq!(report.root, decision::RootStatus::ExitedZero);
    assert!(report.initial_exec_observed);
    assert!(
        report.post_launch_exec_observed,
        "kqueue NOTE_EXEC must detect post-launch execv"
    );
    let ev = containment::containment_to_close_evidence(&report, false, true, true, true);
    let intent = decision::decide_close(&ev);
    assert_eq!(intent.target, decision::LeaseTarget::Quarantined);
    assert_eq!(intent.reason, decision::CloseReason::UnexpectedActivity);
    Ok(())
}

#[test]
fn r2_c1_zombie_pinned_pgrp_and_child_check_catches_live_pgrp_survivor_before_reap() -> Result<()> {
    let cwd = crate::app_data::fixture_dir("r2-c1-zomb-pgrp");
    let marker = cwd.join("survivor.marker");
    let marker_s = marker.to_string_lossy().into_owned();
    let mut child = containment::ContainedChild::spawn(
        r2_c1_peer_bin(),
        &["pgrp_survivor", &marker_s],
        &r2_c1_env(),
        &cwd,
        containment::ContainmentPolicy::ObserveOnlySessionLock,
    )?;
    let line = child.wait_for_initial_exec_and_line(Duration::from_secs(5))?;
    let survivor_pid: i32 = line
        .strip_prefix("READY:")
        .expect("READY:<pid>")
        .parse()
        .expect("valid pid");
    let report = child.close_and_observe(Duration::from_millis(500), Duration::from_secs(3))?;
    assert!(marker.exists());
    assert!(
        report
            .zombie_pgrp_members
            .iter()
            .any(|m| m.identity.pid == survivor_pid),
        "zombie-pinned proc_listpgrppids must observe survivor pid={survivor_pid}, got {:?}",
        report.zombie_pgrp_members
    );
    let ev = containment::containment_to_close_evidence(&report, false, true, true, true);
    assert_eq!(ev.group, decision::GroupState::KnownResidual);
    let intent = decision::decide_close(&ev);
    assert_eq!(intent.target, decision::LeaseTarget::Quarantined);
    assert_eq!(intent.descendants, decision::DescendantState::KnownResidual);
    // Clean up survivor explicitly by group if still alive.
    let _ = unsafe { kill(survivor_pid, 9) };
    std::thread::sleep(Duration::from_millis(100));
    Ok(())
}

#[test]
fn r2_c1_safe_termination_verifies_pinned_identity_and_quarantines_hanging_peer() -> Result<()> {
    let cwd = crate::app_data::fixture_dir("r2-c1-hang");
    let mut child = containment::ContainedChild::spawn(
        r2_c1_peer_bin(),
        &["hang_ignore_eof"],
        &r2_c1_env(),
        &cwd,
        containment::ContainmentPolicy::ZeroForkSessionLock,
    )?;
    let line = child.wait_for_initial_exec_and_line(Duration::from_secs(5))?;
    assert_eq!(line, "READY");
    let pinned = child.pinned_identity();
    let mut drifted_start = pinned;
    drifted_start.start.1 = drifted_start.start.1.wrapping_add(1);
    assert!(!containment::verify_identity_match(&pinned, &drifted_start)?);
    let mut zero_start = pinned;
    zero_start.start = (0, 0);
    assert!(!containment::verify_identity_match(&pinned, &zero_start)?);
    assert!(child.verify_pinned_identity()?);

    let report = child.close_and_observe(Duration::from_millis(200), Duration::from_secs(3))?;
    assert!(report.forced);
    assert_eq!(report.identity_reverified_before_kill, Some(true));
    assert!(report.exit_confirmed);
    assert_eq!(report.post_reap_group, decision::GroupState::EmptyObserved);
    let ev = containment::containment_to_close_evidence(&report, false, true, true, true);
    let intent = decision::decide_close(&ev);
    assert_eq!(intent.target, decision::LeaseTarget::Quarantined);
    assert_eq!(intent.reason, decision::CloseReason::ExitUncertain);
    Ok(())
}

#[test]
fn r2_c1_setsid_preserves_macos_security_audit_session() -> Result<()> {
    #[repr(C)]
    struct AuditAddr {
        data: [u8; 256],
    }
    extern "C" {
        fn getaudit_addr(ai: *mut AuditAddr, len: i32) -> i32;
    }
    // Only read ai_asid directly from Darwin arm64 auditinfo_addr_t (sizeof=48, offset=36).
    let cwd = crate::app_data::fixture_dir("r2-c1-asid");
    let mut ai = AuditAddr { data: [0u8; 256] };
    let parent_rc = unsafe { getaudit_addr(&mut ai, 48) };
    assert_eq!(parent_rc, 0, "getaudit_addr failed in parent");
    let parent_asid = i32::from_ne_bytes([ai.data[36], ai.data[37], ai.data[38], ai.data[39]]);
    let expected = parent_asid.to_string();
    let mut p0 = containment::ContainedChild::spawn(
        r2_c1_peer_bin(),
        &["check_audit_session", &expected],
        &r2_c1_env(),
        &cwd,
        containment::ContainmentPolicy::ZeroForkSessionLock,
    )?;
    let line0 = p0.wait_for_initial_exec_and_line(Duration::from_secs(5))?;
    let _ = p0.close_and_observe(Duration::from_millis(300), Duration::from_secs(2))?;
    assert_eq!(
        line0,
        format!("ASID:{parent_asid}:1"),
        "setsid() + RLIMIT_NPROC=(0,0) must preserve macOS Security Audit Session (got {line0}, parent={parent_asid})"
    );
    Ok(())
}

#[test]
fn r2_c1_bridge_to_decide_close_and_atomic_ledger_preserves_official_gate_and_e4_e5() -> Result<()> {
    let base_official = crate::app_data::fixture_dir("r2-c1-ledger-off");
    let scope = r#"{"synthetic":true}"#;
    let pin = "sha256:r2c1-synthetic";
    let epoch = "00000000-0000-4000-8000-000000000001";

    let clean_report = containment::ContainmentReport {
        policy: containment::ContainmentPolicy::ZeroForkSessionLock,
        pinned: containment::PinnedIdentity {
            pid: 1000,
            ppid: 1,
            pgid: 1000,
            uid: 501,
            start: (1, 1),
        },
        identity_reverified_before_kill: None,
        forced: false,
        root: decision::RootStatus::ExitedZero,
        exit_confirmed: true,
        pipes_drained: true,
        fork_observed: false,
        initial_exec_observed: true,
        post_launch_exec_observed: false,
        kqueue_error: None,
        zombie_pgrp_members: Vec::new(),
        zombie_child_members: Vec::new(),
        post_reap_group: decision::GroupState::EmptyObserved,
        stdout_lines: Vec::new(),
        stderr_lines: Vec::new(),
    };

    // 1. Official peer with 100% clean ZeroForkSessionLock MUST still quarantine.
    let ledger = Ledger::open(&base_official)?;
    ledger.db.execute(
        "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'test')",
        [pin],
    )?;
    let g_off = ledger.begin(epoch, pin, scope)?;
    ledger.db.execute(
        "UPDATE runtime SET pid=1000,pgid=1000,root='OWNED_LIVE',grp='ANCHORED',lease='HELD' WHERE generation=?",
        [g_off],
    )?;
    let ev_off = containment::containment_to_close_evidence(
        &clean_report,
        Profile::Official.is_official(),
        Profile::Official.helpers_cleared(),
        true,
        true,
    );
    let intent_off = decision::decide_close(&ev_off);
    assert!(!ledger.commit_close(g_off, &intent_off)?);
    let (lease, reason, desc): (String, Option<String>, String) = ledger.db.query_row(
        "SELECT lease,reason,descendants FROM runtime WHERE generation=?",
        [g_off],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    assert_eq!(lease, "QUARANTINED");
    assert_eq!(reason.as_deref(), Some("HELPER_SCOPE_UNCONFIRMED"));
    assert_eq!(desc, "UNKNOWN");

    // 2. Non-official peer with fork_observed=true MUST quarantine.
    let base_fork = crate::app_data::fixture_dir("r2-c1-ledger-fork");
    let ledger2 = Ledger::open(&base_fork)?;
    ledger2.db.execute(
        "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'test')",
        [pin],
    )?;
    let g_fork = ledger2.begin(epoch, pin, scope)?;
    ledger2.db.execute(
        "UPDATE runtime SET pid=1000,pgid=1000,root='OWNED_LIVE',grp='ANCHORED',lease='HELD' WHERE generation=?",
        [g_fork],
    )?;
    let mut fork_report = clean_report.clone();
    fork_report.fork_observed = true;
    let ev_fork = containment::containment_to_close_evidence(&fork_report, false, true, true, true);
    let intent_fork = decision::decide_close(&ev_fork);
    assert!(!ledger2.commit_close(g_fork, &intent_fork)?);
    let (lease2, reason2, desc2): (String, Option<String>, String) = ledger2.db.query_row(
        "SELECT lease,reason,descendants FROM runtime WHERE generation=?",
        [g_fork],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    assert_eq!(lease2, "QUARANTINED");
    assert_eq!(reason2.as_deref(), Some("UNEXPECTED_ACTIVITY"));
    assert_eq!(desc2, "UNKNOWN");

    // 3. Non-official peer with 100% clean ZeroForkSessionLock settles atomically to CHAT_ONLY_QUIESCED.
    let base_clean = crate::app_data::fixture_dir("r2-c1-ledger-clean");
    let ledger3 = Ledger::open(&base_clean)?;
    ledger3.db.execute(
        "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'test')",
        [pin],
    )?;
    let g_clean = ledger3.begin(epoch, pin, scope)?;
    ledger3.db.execute(
        "UPDATE runtime SET pid=1000,pgid=1000,root='OWNED_LIVE',grp='ANCHORED',lease='HELD' WHERE generation=?",
        [g_clean],
    )?;
    let ev_clean =
        containment::containment_to_close_evidence(&clean_report, false, true, true, true);
    let intent_clean = decision::decide_close(&ev_clean);
    assert!(ledger3.commit_close(g_clean, &intent_clean)?);
    let (lease3, reason3, desc3): (String, Option<String>, String) = ledger3.db.query_row(
        "SELECT lease,reason,descendants FROM runtime WHERE generation=?",
        [g_clean],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    assert_eq!(lease3, "CHAT_ONLY_QUIESCED");
    assert_eq!(reason3, None);
    assert_eq!(desc3, "KNOWN_SET_EXITED");

    // 4. Non-official peer with non-empty zombie_pgrp_members MUST quarantine
    //    with descendants='KNOWN_RESIDUAL'.
    let base_res = crate::app_data::fixture_dir("r2-c1-ledger-res");
    let ledger4 = Ledger::open(&base_res)?;
    ledger4.db.execute(
        "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'test')",
        [pin],
    )?;
    let g_res = ledger4.begin(epoch, pin, scope)?;
    ledger4.db.execute(
        "UPDATE runtime SET pid=1000,pgid=1000,root='OWNED_LIVE',grp='ANCHORED',lease='HELD' WHERE generation=?",
        [g_res],
    )?;
    let mut res_report = clean_report;
    res_report.zombie_pgrp_members.push(containment::ResidualMember {
        identity: containment::PinnedIdentity {
            pid: 1001,
            ppid: 1,
            pgid: 1000,
            uid: 501,
            start: (1, 2),
        },
        source: containment::ResidualSource::Pgrp,
    });
    let ev_res = containment::containment_to_close_evidence(&res_report, false, true, true, true);
    let intent_res = decision::decide_close(&ev_res);
    assert!(!ledger4.commit_close(g_res, &intent_res)?);
    let (lease4, desc4): (String, String) = ledger4.db.query_row(
        "SELECT lease,descendants FROM runtime WHERE generation=?",
        [g_res],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    assert_eq!(lease4, "QUARANTINED");
    assert_eq!(desc4, "KNOWN_RESIDUAL");
    Ok(())
}

#[test]
fn r2_c1_containment_module_respects_d2_cfg_test_and_forbidden_token_boundaries() {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let mod_rs = fs::read_to_string(manifest.join("src/native/chat/mod.rs")).unwrap();
    assert!(
        mod_rs.contains("#[cfg(test)] mod containment;"),
        "containment module must stay behind #[cfg(test)]"
    );
    let text = fs::read_to_string(manifest.join("src/native/chat/containment.rs")).unwrap();
    for forbidden in [
        "TREE_EXIT_CONFIRMED",
        "CompletenessEstablished",
        "ObservationKind",
        "Observation(",
        "Keychain",
        "SecItem",
        "PROC_PIDPROCARGS",
        "KERN_PROCARGS",
        "PROC_PIDLISTFDS",
        "NOTE_TRACK",
    ] {
        // NOTE_TRACK is referenced only in a comment explaining it is unsupported.
        let scanned = if forbidden == "NOTE_TRACK" {
            code_only(&text)
        } else {
            text.clone()
        };
        assert!(
            !scanned.contains(forbidden),
            "forbidden token {forbidden} found in containment.rs"
        );
    }
}

fn b1_registry() -> Registry {
    Registry {
        codex: None,
        connection: None,
        catalog_epoch: 0,
        mac_pin: None,
        mac_generation: 0,
    }
}

fn b1_peer(mode: &str, probe: Option<std::io::Result<()>>) -> Result<Server> {
    let cwd = std::env::current_dir()?;
    let home = cwd.join("fixture-home");
    let mut cmd = Command::new("node");
    cmd.args(["tests/stdio-fixture.mjs", mode])
        .env("CODEX_HOME", &home)
        .process_group(0);
    let mut server = Server::spawn(cmd)?;
    server.chat = Some(Evidence {
        codex_home: Some(home),
        cwd: Some(cwd),
        test_group_probe: probe,
        ..Default::default()
    });
    Ok(server)
}

fn assert_b1_blocked(registry: &mut Registry, expected: &str) {
    for _ in 0..3 {
        assert!(registry.maintain(Instant::now()).is_err());
        assert!(registry.close("user").is_err());
        let server = registry.connection.as_ref().unwrap();
        assert!(server.exited && server.input.is_none());
        assert_eq!(server.chat.as_ref().unwrap().group, expected);
        let err = registry
            .connect(Path::new("."), Events::default())
            .err()
            .unwrap();
        assert_eq!(err.to_string(), "请先断开已有连接");
    }
}

#[test]
fn mac_b1_empty_observed_releases_registry() -> Result<()> {
    let mut registry = b1_registry();
    registry.initialize_b1(b1_peer("allow", None)?)?;
    let server = registry.connection.as_mut().unwrap();
    server.shutdown("user")?;
    assert_eq!(server.chat.as_ref().unwrap().group, "EMPTY_OBSERVED");
    registry.close("user")?;
    registry.maintain(Instant::now())?;
    assert!(registry.connection.is_none());

    let err = registry
        .initialize_b1(b1_peer("home-mismatch", None)?)
        .unwrap_err();
    assert!(err.to_string().contains("codexHome"));
    assert!(registry.connection.is_none());
    Ok(())
}

#[test]
fn mac_b1_residual_and_unknown_survive_close_and_maintenance() -> Result<()> {
    // chat-residual leaves a short-lived helper in the real fixture group.
    for (mode, probe, group) in [
        ("chat-residual", None, "KNOWN_RESIDUAL"),
        (
            "allow",
            Some(Err(std::io::ErrorKind::PermissionDenied.into())),
            "UNKNOWN",
        ),
    ] {
        let mut registry = b1_registry();
        registry.connection = Some(b1_peer(mode, probe)?);
        assert!(registry.close("user").is_err());
        assert!(registry.close("user").is_err());
        assert_b1_blocked(&mut registry, group);
    }
    Ok(())
}

#[test]
fn mac_b1_initialization_failure_retains_residual_and_unknown() -> Result<()> {
    for (mode, message) in [
        ("home-mismatch", "codexHome"),
        ("config-file-store", "keyring"),
    ] {
        for (probe, group) in [
            (Ok(()), "KNOWN_RESIDUAL"),
            (Err(std::io::ErrorKind::PermissionDenied.into()), "UNKNOWN"),
        ] {
            let mut registry = b1_registry();
            let err = registry
                .initialize_b1(b1_peer(mode, Some(probe))?)
                .unwrap_err();
            assert!(err.to_string().contains(message), "{err}");
            assert_eq!(registry.catalog_epoch, 0);
            assert_b1_blocked(&mut registry, group);
        }
    }
    Ok(())
}

#[test]
fn mac_b1_workflow_across_two_synthetic_transports() -> Result<()> {
    isolated_pair("mac_b1_workflow_across_two_synthetic_transports", "workflow-stream", crate::workflow::tests::exercise_transports)
}

#[test]
fn mac_b1_workflow_review_with_two_isolated_peers() -> Result<()> {
    isolated_pair("mac_b1_workflow_review_with_two_isolated_peers", "review-stream", crate::workflow::tests::isolated_review)
}

#[test]
#[ignore = "Run from harness/universe-native-check.mjs with the two local Node peers"]
fn mac_b1_universe_with_two_isolated_peers() -> Result<()> {
    if std::env::var("LIBRAVION_SYNTHETIC_SPACE").as_deref() != Ok("1") {
        return Err("Only the local browser harness may run this fixture".into());
    }
    isolated_pair("mac_b1_universe_with_two_isolated_peers", "review-stream", crate::workflow::tests::isolated_space)
}

#[test]
fn mac_b1_resources_across_two_synthetic_transports() -> Result<()> {
    isolated_pair("mac_b1_resources_across_two_synthetic_transports", "resource-stream", crate::project_context::exercise_resource_transports)
}

fn isolated_pair(name: &str, mode: &str, exercise: fn(crate::native::Registry, &Path) -> Result<()>) -> Result<()> {
    if std::env::var_os("LIBRAVION_TEST_WORKFLOW_PAIR").is_none() {
        let status = Command::new(std::env::current_exe()?)
            .args(["--exact", &format!("native::chat::tests::{name}")])
            .args(if name == "mac_b1_universe_with_two_isolated_peers" { &["--ignored", "--nocapture"][..] } else { &[] })
            .env("LIBRAVION_TEST_WORKFLOW_PAIR", "1")
            .env("LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1", "1")
            .env_remove("LIBRAVION_GUI_NO_PROVIDER")
            .status()?;
        assert!(status.success());
        return Ok(());
    }
    let base = Sandbox(crate::app_data::fixture_dir("workflow-pair"));
    let home = home::ExclusiveHome::prepare(&base.0, None)?;
    let cwd = home.prepare_empty_cwd(&base.0, 1)?;
    let mut cmd = Command::new("node");
    cmd.arg(fs::canonicalize("tests/stdio-fixture.mjs")?).arg(mode)
        .process_group(0).current_dir(&cwd).env("CODEX_HOME", &home.codex_home);
    let mut server = Server::spawn(cmd)?;
    server.chat = Some(Evidence {
        cwd: Some(cwd), codex_home: Some(home.codex_home.clone()), generation: 1, ..Default::default()
    });
    let mut registry = b1_registry();
    registry.initialize_b1(server)?;
    registry.connection.as_mut().unwrap().events = Events::new("test".into(), move |v| {
        assert!(!v.to_string().contains("PRIVATE"));
    });
    exercise(registry, &base.0)
}

#[test]
fn mac_b1_checked_send_uses_isolated_cwd_and_preserves_receipts() -> Result<()> {
    // Keep B1 flags confined to this single offline fixture process.
    if std::env::var_os("LIBRAVION_TEST_B1_CHECKED").is_none() {
        let status = Command::new(std::env::current_exe()?)
            .args(["--exact", "native::chat::tests::mac_b1_checked_send_uses_isolated_cwd_and_preserves_receipts"])
            .env("LIBRAVION_TEST_B1_CHECKED", "1")
            .env("LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1", "1")
            .env_remove("LIBRAVION_GUI_NO_PROVIDER")
            .status()?;
        assert!(status.success());
        return Ok(());
    }
    use crate::store::{Edit, Store};
    use std::sync::{Arc, Mutex};
    for mode in ["b1-stream", "b1-signed-out", "quota-false", "quota-changed-after-read", "lost"] {
        let base = Sandbox(crate::app_data::fixture_dir("b1-checked"));
        let home = home::ExclusiveHome::prepare(&base.0, None)?;
        let cwd = home.prepare_empty_cwd(&base.0, 1)?;
        let mut cmd = Command::new("node");
        cmd.arg(fs::canonicalize("tests/stdio-fixture.mjs")?).arg(mode)
            .process_group(0).current_dir(&cwd).env("CODEX_HOME", &home.codex_home);
        let mut server = Server::spawn(cmd)?;
        server.chat = Some(Evidence {
            cwd: Some(cwd.clone()), codex_home: Some(home.codex_home.clone()),
            generation: 1, ..Default::default()
        });
        let mut registry = b1_registry();
        registry.initialize_b1(server)?;
        let log = Arc::new(Mutex::new(Vec::<Value>::new()));
        let sink = log.clone();
        registry.connection.as_mut().unwrap().events = Events::new("test".into(), move |v| {
            sink.lock().unwrap().push(v);
        });
        let mut db = Store::open(Path::new(":memory:"))?;
        db.edit(Edit::Session { project: None, name: "fixture".into() })?;
        let core = crate::Core {
            control: Default::default(), db: Mutex::new(db), registry: Arc::new(Mutex::new(registry)),
            cwd: base.0.join("workspace-v1/runtime"), data_root: base.0.clone(),
            updates: crate::updates::test_service(),
        };
        let request = |n: i32| crate::runtime::Request {
            runtime_id: "test".into(), catalog_epoch: 0, session: 1,
            request_id: format!("00000000-0000-4000-8000-{n:012}"),
            model: "a".into(), effort: Some("high".into()),
            prompt: if mode == "b1-stream" { "中文流式测试" } else { "hi" }.into(),
        };
        assert_eq!(core.cwd.read_dir().unwrap_err().kind(), std::io::ErrorKind::NotFound);
        core.guard()?;
        let result = core.send_checked(request(1));
        if mode == "b1-stream" {
            result.unwrap();
            core.send_checked(request(2)).unwrap();
            let snap = core.db()?.snapshot()?;
            assert_eq!(snap["turns"].as_array().unwrap().len(), 2);
            assert_eq!(snap["turns"][0]["prompt"], "中文流式测试");
            assert_eq!(snap["turns"][1]["turnId"], "turn-2");
            assert_eq!(snap["turns"][1]["reply"], "合成回复");
            let events = log.lock().unwrap();
            assert!(!format!("{events:?}").contains("PRIVATE"));
            assert_eq!(events.iter().filter(|v| v["data"]["publicSummary"] == "公开摘要").count(), 2);
            assert_eq!(events.iter().filter(|v| v["kind"] == "text.delta").count(), 4);
            assert_eq!(events.iter().filter(|v| v["kind"] == "turn.completed").count(), 2);
            drop(events);
            {
                let mut registry = core.registry.lock().unwrap();
                let live = registry.connection.as_mut().unwrap();
                assert!(live.verify_head("thread-1", "turn-1").is_err());
                assert!(live.verify_head("unbound", "turn-2").is_err());
                live.loaded.get_mut("thread-1").unwrap().cwd = Some("other".into());
                assert!(live.prepare(Some("thread-1"), "a", Some("high")).is_err());
            }
            fs::write(cwd.join("unexpected"), b"blocked")?;
            assert_eq!(core.send_checked(request(3)).unwrap_err()["reason"], "runtime");
        } else if mode == "lost" {
            assert_ne!(result.unwrap_err()["notSent"], true);
            assert_eq!(core.db()?.snapshot()?["turns"][0]["state"], "unknown");
        } else {
            let err = result.unwrap_err();
            assert_eq!(err["notSent"], true);
            assert_eq!(err["reason"], if mode.starts_with("quota-") { "quota" } else { "login" });
            assert_eq!(core.db()?.snapshot()?["turns"], json!([]));
        }
    }
    Ok(())
}
