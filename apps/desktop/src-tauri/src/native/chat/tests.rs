use super::*;
use std::{
    fs,
    os::unix::fs::{symlink, PermissionsExt},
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
    let mut reopened = Owner::open(&s.0, s.profile("chat-stderr", A))?;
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
        let mut same = Owner::open(&s.0, s.profile("allow", A))?;
        assert_eq!(lease(&same), "QUARANTINED");
        assert!(same.recover().is_err());
        assert!(same.start().is_err());
        drop(same);
        let mut next = Owner::open(&s.0, s.profile("allow", B))?;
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
    let mut same = Owner::open(&s.0, s.profile("allow", A))?;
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
