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
            #[cfg(target_os = "macos")]
            mac_pin: None,
            #[cfg(target_os = "macos")]
            mac_generation: 0,
        })),
        cwd: PathBuf::new(),
        data_root: PathBuf::new(),
        updates: crate::updates::test_service(),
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
    for mode in ["lost", "crash"] {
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
    for mode in ["cancel-early", "cancel-terminal", "cancel-disconnect", "cancel-stalled"] {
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
        let index = |k: &str| kinds.iter().position(|v| *v == k).unwrap_or_else(|| panic!("mode={mode} missing={k} events={kinds:?}"));
        assert_eq!(kinds.iter().filter(|&&k| k == "cancel.sent").count(), 1);
        assert!(index("cancel.requested") < index("cancel.deferred"));
        assert!(index("cancel.deferred") < index("cancel.sent"));
        assert_eq!(events[index("cancel.sent")]["data"]["ready"], mode == "cancel-early");
        if mode == "cancel-early" {
            let user_done = events.iter().position(|e| e["kind"] == "provider.activity"
                && e["data"]["method"] == "item/completed" && e["data"]["itemType"] == "userMessage").unwrap();
            assert!(index("cancel.deferred") < user_done && user_done < index("cancel.sent"));
        }
        if mode == "cancel-stalled" {
            assert!(index("cancel.timeout") < index("stop.unknown"));
        }
        assert!(index("cancel.sent") < index("cancel.acknowledged"));
        assert!(index("cancel.acknowledged") < index("text.delta"));
        assert!(index("text.delta") < index("process.exit"));
        let terminal = matches!(mode, "cancel-terminal" | "cancel-early");
        if terminal {
            assert!(index("text.delta") < index("turn.terminated"));
            assert!(index("turn.terminated") < index("process.exit"));
        }
        assert_eq!(events[index("process.exit")]["data"]["treeConfirmed"], cfg!(windows));
        assert_eq!(core.db()?.unsettled_turn_count()?, usize::from(!(cfg!(windows) && terminal)));
        if cfg!(windows) && terminal {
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

/// Both execution paths use the offline Node peers. No installed provider
/// executable or credentials are needed. Order is enforced by events, not sleeps.
#[cfg(windows)]
#[test]
fn dual_runtime_codex_stop_leaves_dsh_prompt_running() -> Result<()> {
    use crate::native_preview::Host;
    let root = std::env::temp_dir().join(format!(
        "libravion-dual-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_nanos()
    ));
    let node = std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .map(|dir| dir.join("node.exe"))
        .find(|path| path.is_file())
        .expect("node.exe on PATH");
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/native-preview-peer.mjs");
    let host = Host::new(root.clone()).with_test_peer(node, script, "dual-runtime");
    let parse = |value| serde_json::from_value(value).unwrap();
    host.handle(parse(json!({"op":"connect","agent":"dsh"})), |_| {})?;
    let snapshot = host.handle(parse(json!({"op":"new","agent":"dsh"})), |_| {})?;
    let session = &snapshot["sessions"][0];
    let agent = &snapshot["agents"]["dsh"];
    let send = parse(json!({
        "op":"send", "agent":"dsh", "id":session["id"], "request":agent["next"],
        "text":"two chunks", "selection":{"model":session["model"], "effort":session["effort"]}
    }));

    let mode = "cancel-terminal";
    let (core, _) = setup(mode)?;
    let control = core.control.clone();
    let (tx, rx) = std::sync::mpsc::channel();
    core.registry.lock().unwrap().connection.as_mut().unwrap().events =
        Events::new(mode.into(), move |event| {
            if event["kind"] == "turn.started" || event["kind"] == "stop.confirmed" {
                tx.send(event).unwrap();
            }
        });
    let worker = std::thread::spawn(move || core.execute(request(mode, 1, 1)));
    let started = rx.recv_timeout(Duration::from_secs(10))?;
    assert_eq!(started["kind"], "turn.started");
    let binding = crate::stop::Binding {
        runtime_id: mode.into(),
        session_id: 1,
        request_id: started["requestId"].as_str().unwrap().into(),
        thread_id: started["threadId"].as_str().unwrap().into(),
        turn_id: started["turnId"].as_str().unwrap().into(),
    };

    let mut deltas = Vec::new();
    let result = host.handle(send, |event| {
        assert_eq!(event["agent"], "dsh");
        assert_eq!(event["runtime"], agent["runtime"]);
        assert_eq!(event["session"], session["id"]);
        assert_eq!(event["request"], agent["next"]);
        if event["kind"] != "delta" {
            return;
        }
        deltas.push(event["payload"].as_str().unwrap().to_owned());
        if deltas.len() == 1 {
            assert!(!worker.is_finished());
            control.request(&binding).unwrap();
            let stopped = rx.recv_timeout(Duration::from_secs(10)).unwrap();
            assert_eq!(stopped["kind"], "stop.confirmed");
            assert_eq!(stopped["requestId"], started["requestId"]);
            std::fs::write(root.join("workspaces/dsh/codex-stopped"), b"ok").unwrap();
        }
    })?;
    assert!(worker.join().unwrap().is_err(), "interrupted Codex turn");
    assert_eq!(deltas, ["before ", "after"]);
    let turn = &result["sessions"][0]["history"][0];
    assert_eq!(turn["state"], "completed");
    assert_eq!(turn["cancelRegistered"], false);
    assert_eq!(turn["outcome"]["text"], "before after");
    assert!(host.close());
    std::fs::remove_dir_all(root)?;
    Ok(())
}

#[test]
fn ordinary_terminal_needs_identity_and_exit_without_claiming_success() -> Result<()> {
    for (mode, expected) in [
        ("failed", "failed"),
        ("interrupted", "interrupted"),
        ("start-failed", "failed"),
        ("empty-done", "failed"),
    ] {
        let (core, log) = setup(mode)?;
        let path = crate::app_data::fixture_dir(mode).join("workspace.sqlite3");
        let mut db = Store::open(&path)?;
        db.edit(Edit::Session {
            project: None,
            name: "A".into(),
        })?;
        *core.db()? = db;
        assert!(core.execute(request(mode, 1, 1)).is_err());
        assert!(core.registry.lock().unwrap().connection.is_none());
        let check = |db: &Store| -> Result<()> {
            let snapshot = db.snapshot()?;
            let t = &snapshot["turns"][0];
            assert_eq!(t["state"], expected, "{mode}");
            assert_eq!(t["turnId"], "turn-1");
            assert_eq!(t["prompt"], "hi");
            assert!(t["reply"].is_null());
            assert_eq!(db.unsettled_turn_count()?, 0);
            assert!(db.unresolved(1).is_err());
            assert!(db.reconcile(1, "turn-1", "invented").is_err());
            assert!(db.thread(1).is_err());
            assert!(db
                .check_request(&request(mode, 1, 1).request_id, "hi")
                .is_err());
            Ok(())
        };
        check(&*core.db()?)?;
        drop(core);
        let db = Store::open(&path)?;
        check(&db)?;
        let events = log.lock().unwrap();
        assert!(events.iter().any(|e| e["kind"] == "turn.failed"));
        assert!(events.iter().any(|e| e["kind"] == "process.exit"));
        assert!(!events
            .iter()
            .any(|e| e["kind"] == "turn.completed" || e["kind"] == "turn.unknown"));
        db.0.execute_batch("UPDATE turns SET runtime_id='other'")?;
        assert_eq!(db.unsettled_turn_count()?, 1);
        assert_eq!(db.snapshot()?["turns"][0]["state"], "unknown");
    }
    Ok(())
}

#[test]
fn conflicting_terminal_does_not_prove_success_or_failure() -> Result<()> {
    for mode in ["conflict-failed", "foreign-failed", "conflict-success"] {
        let (core, log) = setup(mode)?;
        assert!(core.execute(request(mode, 1, 1)).is_err(), "{mode}");
        assert_eq!(core.db()?.unsettled_turn_count()?, 1);
        assert!(core.db()?.unresolved(1).is_ok());
        assert!(log
            .lock()
            .unwrap()
            .iter()
            .any(|e| e["kind"] == "turn.unknown"));
    }
    Ok(())
}

#[test]
fn workflow_halt_between_turn_write_and_acknowledgement_reaches_only_that_turn() -> Result<()> {
    use crate::workflow::{interlock, tests::synthetic_codex_admission, Admission};
    for mode in ["cancel-before-ack", "cancel-missing-ack"] {
        let (core, log) = setup(mode)?;
        let core = Arc::new(core);
        let (req, binding) = synthetic_codex_admission(&core, mode)?;
        let weak = Arc::downgrade(&core);
        let history = log.clone();
        let dir = std::env::temp_dir().join(format!("halt-synthetic-{}", rand::random::<u64>()));
        std::fs::create_dir(&dir)?;
        let host = crate::native_preview::Host::isolated_context_book(dir.clone());
        core.registry
            .lock()
            .unwrap()
            .connection
            .as_mut()
            .unwrap()
            .events = Events::new(mode.into(), move |event| {
            let Some(core) = weak.upgrade() else { return };
            let mut events = history.lock().unwrap();
            if event["kind"] == "resource.checked" && event["data"]["reason"] == "quotaChanged" {
                // Synchronous fixture notification before the turn/start RPC response.
                assert!(event["turnId"].is_null());
                let result = interlock::apply_to_core(
                    &core,
                    &host,
                    interlock::Request::Halt { revision: 1 },
                )
                .unwrap();
                assert_eq!(result["outstanding"], 1);
                events.push(result);
            }
            if event["kind"] == "turn.started" && !core.control.requested().unwrap() {
                // Bound the negative test as well. Record the missed halt before
                // cleaning up the isolated process through an ordinary cancel.
                events.push(serde_json::json!({"kind":"missed"}));
                let stop: crate::stop::Binding = serde_json::from_value(serde_json::json!({
                    "runtimeId":mode,"sessionId":1,"requestId":event["requestId"],
                    "threadId":event["threadId"],"turnId":event["turnId"],
                }))
                .unwrap();
                core.control.request(&stop).unwrap();
            }
            events.push(event);
        });
        let mut gate = Admission::new(&core, binding);
        let stopped = core.execute_synthetic_workflow(req, &mut gate).unwrap_err();
        gate.finish(None, false)?;
        let events = log.lock().unwrap();
        std::fs::remove_dir_all(dir)?;
        let halt = events
            .iter()
            .find(|e| e["closed"] == true)
            .unwrap_or_else(|| panic!("halt missed: {stopped}"));
        assert_eq!(halt["cancelRequested"], 1);
        assert!(!events.iter().any(|e| e["kind"] == "missed"));
        let acknowledged = mode == "cancel-before-ack";
        for kind in [
            "cancel.sent",
            "cancel.acknowledged",
            "turn.terminated",
            "turn.started",
        ] {
            assert_eq!(
                events.iter().filter(|e| e["kind"] == kind).count(),
                usize::from(acknowledged),
                "{kind}"
            );
        }
        assert_eq!(
            events
                .iter()
                .filter(|e| e["kind"] == "process.exit")
                .count(),
            1
        );
        assert!(!events.iter().any(|e| e["kind"] == "turn.completed"));
        let proven = cfg!(windows) && acknowledged;
        assert_eq!(events.iter().any(|e| e["kind"] == "stop.confirmed"), proven);
        assert!(!core.control.requested()?);
        let outcome: String =
            core.db()?
                .0
                .query_row("SELECT outcome FROM workflow_attempts", [], |r| r.get(0))?;
        assert_eq!(outcome, if proven { "failed" } else { "unknown" });
    }
    Ok(())
}
