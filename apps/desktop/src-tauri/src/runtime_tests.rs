use super::*;
use crate::{
    runtime::Request,
    store::{Edit, Store},
    Core,
};
use std::sync::{Arc, Mutex};
type Log = Arc<Mutex<Vec<Value>>>;

fn attach(core: &Core, mode: &str, log: &Log) -> Result<()> {
    let mut cmd = Command::new("node");
    cmd.args(["tests/stdio-fixture.mjs", mode]);
    let mut server = Server::spawn(cmd)?;
    let history = log.clone();
    server.events = Events::new(mode.into(), move |v| history.lock().unwrap().push(v));
    server.initialize()?;
    let mut registry = core.registry.lock().unwrap();
    assert!(registry.connection.is_none());
    registry.connection = Some(server);
    Ok(())
}
fn setup(mode: &str) -> Result<(Core, Log)> {
    let mut db = Store::open(Path::new(":memory:"))?;
    for name in ["A", "B"] {
        db.edit(Edit::Session {
            project: None,
            name: name.into(),
        })?;
    }
    let core = Core {
        control: Default::default(),
        db: Mutex::new(db),
        registry: Arc::new(Mutex::new(Registry {
            codex: None,
            connection: None,
            catalog_epoch: 1,
        })),
        cwd: PathBuf::new(),
    };
    let log = Log::default();
    attach(&core, mode, &log)?;
    Ok((core, log))
}
fn request(runtime: &str, n: i64, session: i64) -> Request {
    let (model, effort) = if session == 1 {
        ("a", "high")
    } else {
        ("b", "medium")
    };
    Request {
        runtime_id: runtime.into(),
        catalog_epoch: 1,
        request_id: format!("00000000-0000-4000-8000-{n:012}"),
        session,
        model: model.into(),
        effort: Some(effort.into()),
        prompt: "hi".into(),
    }
}

#[test]
fn persistent_interleaved_sessions_dedupe_and_process_release() -> Result<()> {
    let (core, log) = setup("persistent")?;
    let pid = {
        let mut r = core.registry.lock().unwrap();
        assert!(core.execute(request("persistent", 1, 1)).is_err());
        r.connection(1)?.child.id()
    };
    core.execute(request("persistent", 1, 1))?;
    assert!(core.execute(request("persistent", 1, 1)).is_err());
    assert!(core.execute(request("previous", 2, 1)).is_err());
    core.execute(request("persistent", 2, 2))?;
    core.execute(request("persistent", 3, 1))?;
    let db = core.db()?;
    assert_eq!(db.thread(1)?.as_deref(), Some("thread-1"));
    assert_eq!(db.thread(2)?.as_deref(), Some("thread-2"));
    assert_eq!(db.last_turn(1)?.as_deref(), Some("turn-3"));
    let b = db.snapshot()?;
    assert_eq!(b["turns"][0]["reply"], "hello");
    assert_eq!(b["turns"][0]["runtimeId"], "persistent");
    assert_eq!(b["turns"][0]["requestedEffort"], "medium");
    drop(db);
    let mut r = core.registry.lock().unwrap();
    assert_eq!(r.connection(1)?.child.id(), pid);
    r.close("user")?;
    assert!(r.connection.is_none());
    let log = log.lock().unwrap();
    for (i, e) in log.iter().enumerate() {
        assert_eq!(e["version"], 1);
        assert_eq!(e["seq"], i + 1);
        if e["kind"] == "text.delta" {
            assert!(matches!(e["data"]["text"].as_str(), Some("hel" | "early")));
            assert!(
                e["turnId"].is_string() && e["sessionId"].is_number() && e["requestId"].is_string()
            );
        }
    }
    assert!(!format!("{log:?}").contains("PRIVATE"));
    for (kind, count) in [
        ("text.delta", 6),
        ("thread.resumed", 1),
        ("turn.started", 3),
        ("turn.completed", 3),
        ("process.exit", 1),
        ("runtime.disconnected", 1),
    ] {
        assert_eq!(
            log.iter().filter(|v| v["kind"] == kind).count(),
            count,
            "{kind}"
        );
    }
    Ok(())
}

#[test]
fn second_turn_gate_changes_never_issue_turn_start() -> Result<()> {
    for mode in [
        "exhaust",
        "logout",
        "drift",
        "active",
        "notice",
        "different-head",
        "racing",
    ] {
        let (core, log) = setup(mode)?;
        core.execute(request(mode, 1, 1))?;
        assert!(core.execute(request(mode, 2, 1)).is_err());
        assert_eq!(core.db()?.last_turn(1)?.as_deref(), Some("turn-1"));
        assert_eq!(
            log.lock()
                .unwrap()
                .iter()
                .filter(|v| v["kind"] == "turn.started")
                .count(),
            1
        );
        assert!(core.db()?.thread(1).is_ok());
    }
    Ok(())
}

#[test]
fn lost_ack_and_exit_require_positive_reconciliation() -> Result<()> {
    for mode in ["lost", "crash", "failed"] {
        let (core, log) = setup(mode)?;
        assert!(core.execute(request(mode, 1, 1)).is_err());
        assert!(core.db()?.thread(1).is_err());
        assert_eq!(core.db()?.unresolved(1)?.3.is_none(), mode == "lost");
        assert!(core.registry.lock().unwrap().connection.is_none());
        assert!(log
            .lock()
            .unwrap()
            .iter()
            .any(|e| e["kind"] == "turn.unknown"));
        if mode == "failed" {
            assert!(log
                .lock()
                .unwrap()
                .iter()
                .any(|e| e["kind"] == "turn.failed"));
            continue;
        }
        attach(&core, "wrong-client", &log)?;
        assert!(core.execute(request("wrong-client", 2, 1)).is_err());
        assert!(core.reconcile("wrong-client", 1).is_err());
        assert!(core.db()?.thread(1).is_err());
        attach(&core, "reopen", &log)?;
        core.reconcile("reopen", 1)?;
        assert_eq!(core.db()?.last_turn(1)?.as_deref(), Some("turn-1"));
        assert!(core.execute(request("reopen", 1, 1)).is_err());
        core.execute(request("reopen", 2, 1))?;
        assert_eq!(core.db()?.last_turn(1)?.as_deref(), Some("turn-2"));
    }
    Ok(())
}

#[test]
fn idle_connection_is_kept_and_unexpected_process_exit_is_reaped() -> Result<()> {
    let (core, _log) = setup("allow")?;
    core.execute(request("allow", 1, 1))?;
    {
        let mut r = core.registry.lock().unwrap();
        // More than 24h of inactivity must not release the connected runtime.
        r.maintain(Instant::now() + Duration::from_secs(24 * 60 * 60))?;
        assert!(
            r.connection.is_some(),
            "persistent workbench connection must survive idle time"
        );
    }
    let (core, log) = setup("exit")?;
    core.execute(request("exit", 1, 1))?;
    let mut r = core.registry.lock().unwrap();
    r.connection.as_mut().unwrap().child.wait()?;
    r.maintain(Instant::now())?;
    assert!(r.connection.is_none());
    let log = log.lock().unwrap();
    let exit = log.iter().find(|e| e["kind"] == "process.exit").unwrap();
    assert_eq!(exit["data"]["code"], 25);
    Ok(())
}

#[test]
fn restart_keeps_ledger_but_needs_a_new_native_connection() -> Result<()> {
    let file = std::env::temp_dir().join(format!(
        "runtime-v2-{}-{}.sqlite",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_nanos()
    ));
    {
        let legacy = rusqlite::Connection::open(&file)?;
        legacy.execute_batch(include_str!("schema.sql"))?;
        legacy.execute_batch(
            "INSERT INTO sessions(id,name) VALUES(1,'old');
        UPDATE selection SET session=1;
        INSERT INTO turns(session,prompt,state) VALUES(1,'local','note');",
        )?;
    }
    {
        let (core, _) = setup("first")?;
        *core.db()? = Store::open(&file)?;
        core.execute(request("first", 1, 1))?;
        core.registry.lock().unwrap().close("window")?;
    }
    {
        let (core, log) = setup("reopen")?;
        *core.db()? = Store::open(&file)?;
        let snap = core.db()?.snapshot()?;
        assert_eq!(snap["turns"][0]["prompt"], "local");
        assert_eq!(snap["turns"][1]["turnId"], "turn-1");
        assert_eq!(snap["turns"][1]["runtimeId"], "first");
        assert!(core.execute(request("first", 2, 1)).is_err());
        assert!(core.execute(request("reopen", 1, 1)).is_err());
        assert!(!log
            .lock()
            .unwrap()
            .iter()
            .any(|e| e["kind"] == "thread.resumed"));
        core.execute(request("reopen", 2, 1))?;
        let snap = core.db()?.snapshot()?;
        assert_eq!(snap["turns"][2]["threadId"], "thread-1");
        assert_eq!(snap["turns"][2]["turnId"], "turn-2");
        assert_eq!(snap["turns"][2]["runtimeId"], "reopen");
        assert!(log
            .lock()
            .unwrap()
            .iter()
            .any(|e| e["kind"] == "thread.resumed"));
    }
    std::fs::remove_file(file)?;
    Ok(())
}

#[test]
fn provider_approval_request_is_never_granted() -> Result<()> {
    let (core, log) = setup("forbidden")?;
    assert!(core
        .execute(request("forbidden", 1, 1))
        .unwrap_err()
        .to_string()
        .contains("已拒绝"));
    assert!(core.db()?.thread(1).is_err());
    assert!(log
        .lock()
        .unwrap()
        .iter()
        .any(|e| e["kind"] == "process.exit"));
    Ok(())
}

#[test]
fn cancellation_requires_both_terminal_and_exit() -> Result<()> {
    for mode in ["cancel-terminal", "cancel-disconnect", "cancel-stalled"] {
        let (core, log) = setup(mode)?;
        let ctl = core.control.clone();
        let history = log.clone();
        let req = request(mode, 1, 1);
        let binding = crate::stop::Binding {
            runtime_id: mode.into(),
            session_id: 1,
            request_id: req.request_id.clone(),
            thread_id: "thread-1".into(),
            turn_id: "turn-1".into(),
        };
        let mut stale = binding.clone();
        stale.session_id = 2;
        assert!(ctl.request(&binding).is_err());
        core.registry
            .lock()
            .unwrap()
            .connection
            .as_mut()
            .unwrap()
            .events = Events::new(mode.into(), move |v| {
            if v["kind"] == "turn.started" {
                assert!(ctl.request(&stale).is_err());
                ctl.request(&binding).unwrap();
                assert!(ctl.request(&binding).is_err());
            }
            history.lock().unwrap().push(v);
        });
        assert!(core.execute(req).is_err());
        assert!(core.db()?.thread(1).is_err());
        let events = log.lock().unwrap();
        let kinds: Vec<_> = events.iter().map(|e| e["kind"].as_str().unwrap()).collect();
        let index = |k: &str| kinds.iter().position(|v| *v == k).unwrap();
        assert!(index("cancel.requested") < index("cancel.acknowledged"));
        assert!(index("cancel.acknowledged") < index("text.delta"));
        assert!(index("text.delta") < index("process.exit"));
        if mode == "cancel-terminal" {
            assert!(index("turn.terminated") < index("process.exit"));
            assert!(index("process.exit") < index("stop.confirmed"));
        } else {
            assert!(!kinds.contains(&"stop.confirmed"));
            assert!(index("process.exit") < index("stop.unknown"));
        }
    }
    Ok(())
}
#[test]
fn unproven_exit_never_releases() {
    let stop = crate::stop::Stop {
        requested: true,
        deadline: None,
        rpc: Some(1),
        acknowledged: true,
        terminated: true,
    };
    assert_eq!(stop.verdict(false), "stop.unknown");
}

#[cfg(windows)]
#[test]
fn missing_job_accounting_retains_owner_until_proven() -> Result<()> {
    let (core, log) = setup("cancel-terminal")?;
    let mut registry = core.registry.lock().unwrap();
    let server = registry.connection.as_mut().unwrap();
    server.tree.unavailable = true;
    server.stop.requested = true;
    server.stop.terminated = true;
    assert!(registry.close("cancel").is_err());
    assert!(registry.connection.is_some());
    assert!(registry.connection(1).is_err());
    {
        let entries = log.lock().unwrap();
        for kind in ["process.unknown", "stop.unknown"] {
            assert!(entries.iter().any(|e| e["kind"] == kind));
        }
        assert!(!entries
            .iter()
            .any(|e| e["kind"] == "stop.confirmed" || e["kind"] == "process.exit"));
    }
    registry.connection.as_mut().unwrap().tree.unavailable = false;
    registry.close("exit")?;
    assert!(registry.connection.is_none());
    assert!(log
        .lock()
        .unwrap()
        .iter()
        .any(|e| e["kind"] == "stop.confirmed"));
    Ok(())
}
