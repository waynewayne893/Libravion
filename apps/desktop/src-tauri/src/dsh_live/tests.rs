use super::*;
use gate::{digest, now, Approval};
use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};
use Request::*;

fn fixture() -> Gate {
    let (install, _) =
        crate::agent_adapter::dsh_acp::tests::synthetic_asar_root("host", Some("test-3"), true);
    let root = install.with_extension("isolated");
    for d in [
        "workspace",
        "overlay",
        "sessions",
        "agents-home",
        "dsh-home",
    ] {
        fs::create_dir_all(root.join(d)).unwrap()
    }
    fs::write(install.join("DeepSeek Harness.exe"), b"inert").unwrap();
    fs::write(root.join("effective.yml"), b"synthetic").unwrap();
    let mut report: Value =
        serde_json::from_str(include_str!("../../tests/r2-config-gate.isolated.json")).unwrap();
    report["sandbox_workspaceRoot"] = json!(root.join("workspace"));
    report["session_root"] = json!(root.join("sessions"));
    report["path"] = json!(root.join("effective.yml"));
    report["unexpected_active_rows"] = json!([]);
    report["auxiliary_inference_disabled"] = json!(true);
    report["session_private_content_disabled"] = json!(true);
    report["active_workflow_rows"] = json!([]);
    report["active_subagent_rows"] = json!([]);
    report["credentials_watch_disabled"] = json!(true);
    report["account_mode"] = json!("deepseek-account");
    report["credential_ref"] = json!("inert");
    let grant = Approval {
        scope: "Libravion#22/PhaseB/ACP-ChatOnly".into(),
        authorization: "test-only".into(),
        review: "synthetic".into(),
        measured: now(),
        expires: now() + 120,
        budget: 3,
        version: "test-3".into(),
        signer: "test".into(),
        exe_hash: digest(b"inert"),
        archive_hash: digest(&fs::read(install.join("resources/app.asar")).unwrap()),
        dependencies: BTreeMap::new(),
        install,
        launch_hash: String::new(),
        effective_hash: digest(b"synthetic"),
        report,
        credential_ref: "inert".into(),
        agent_name: "synthetic".into(),
        agent_version: "1".into(),
    };
    let node = std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .map(|p| p.join("node.exe"))
        .find(|p| p.is_file())
        .unwrap();
    let mut g = Gate {
        grant,
        clock: Mutex::default(),
        root,
        synthetic: Some((
            node,
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/dsh-live-peer.mjs"),
        )),
    };
    let spec = g.plan().unwrap();
    g.grant.launch_hash = digest(&serde_json::to_vec(&spec).unwrap());
    fs::write(spec.overlay_path, spec.overlay_yaml).unwrap();
    g
}
fn run(h: &Host, r: Request) -> Value {
    h.handle(r, |_| {}).unwrap()
}
fn boot() -> (Host, Value) {
    let h = Host::with_gate(Ok(fixture()));
    run(&h, Connect {});
    let v = run(&h, New {});
    (h, v)
}
fn id(v: &Value) -> String {
    v["sessions"][0]["id"].as_str().unwrap().into()
}
fn send(v: &Value, text: &str) -> Request {
    Send {
        id: id(v),
        request: v["next"].as_str().unwrap().into(),
        text: text.into(),
    }
}
fn count(h: &Host, file: &str) -> usize {
    fs::read(h.gate.as_ref().unwrap().root.join("workspace").join(file))
        .unwrap_or_default()
        .len()
}
#[test]
fn no_webview_authority() {
    let h = Host::new(fixture().root);
    assert_eq!(run(&h, Status {})["admitted"], false);
    assert!(h.handle(Connect {}, |_| {}).is_err());
    for k in ["cwd", "exe", "approval", "fixture", "credentials"] {
        let mut input = json!({"op":"new"});
        input[k] = json!("injected");
        assert!(serde_json::from_value::<Request>(input).is_err());
    }
}
#[test]
fn evidence_drift_and_replacement() {
    let mut g = fixture();
    g.verify().unwrap();
    let good = g.grant.clone();
    for k in [
        "scope",
        "authorization",
        "review",
        "version",
        "signer",
        "exe_hash",
        "archive_hash",
        "launch_hash",
        "effective_hash",
        "credential_ref",
    ] {
        let mut raw = json!(good);
        raw[k] = json!("");
        g.grant = serde_json::from_value(raw).unwrap();
        assert!(g.verify().is_err(), "{k}");
    }
    g.grant = good.clone();
    g.grant.expires = now();
    assert!(g.verify().is_err());
    for (k, v) in [
        ("acp_config", json!("deepseek-official")),
        ("telemetry_disabled", json!(false)),
        ("active_tool_provider_rows", json!(["fs"])),
        ("unexpected_active_rows", json!(["agent"])),
    ] {
        g.grant = good.clone();
        g.grant.report[k] = v;
        assert!(g.verify().is_err());
    }
    g.grant = good;
    fs::write(g.grant.install.join("DeepSeek Harness.exe"), b"other").unwrap();
    assert!(g.spawn(None, &mut None).is_err());
}
#[test]
fn streaming_active_cancel_is_single_and_not_stop() {
    let (h, v) = boot();
    let mut events = vec![];
    let out = h
        .handle(send(&v, "wait"), |e| {
            assert_eq!(e["sequence"], events.len() + 1);
            assert_eq!(e["transport"], v["transport"]);
            assert_eq!(e["request"], v["next"]);
            if e["kind"] == "usage" {
                let cancel = || Cancel {
                    id: id(&v),
                    request: v["next"].as_str().unwrap().into(),
                };
                assert_eq!(run(&h, cancel())["queued"], true);
                assert!(h.handle(cancel(), |_| {}).is_err());
            }
            events.push(e);
        })
        .unwrap();
    assert_eq!(
        events
            .iter()
            .map(|e| e["kind"].as_str().unwrap())
            .collect::<Vec<_>>(),
        [
            "registered",
            "delta",
            "usage",
            "cancelRegistered",
            "terminal",
            "committed"
        ]
    );
    assert_eq!(count(&h, "cancel-count"), 1);
    assert_eq!(
        out["sessions"][0]["history"][0]["outcome"]["stopReason"],
        "cancelled"
    );
    assert_eq!(
        out["sessions"][0]["history"][0]["outcome"]["stopConfirmed"],
        false
    );
    assert!(!json!([events, out]).to_string().contains("DO_NOT_RETAIN"));
    let c = h.connection.lock().unwrap();
    let c = c.as_ref().unwrap();
    assert!(c.peer.client.transport().stderr_tail().is_empty());
    assert!(!serde_json::to_string(&c.book)
        .unwrap()
        .contains("DO_NOT_RETAIN"));
}
#[test]
fn permission_denied_then_fresh_resume_without_resubmission() {
    let (h, v) = boot();
    let a = run(&h, send(&v, "permission"));
    assert_eq!(
        a["sessions"][0]["history"][0]["outcome"]["permissionRequested"],
        true
    );
    assert_eq!(run(&h, Disconnect {})["jobEmpty"], true);
    let b = run(&h, Connect {});
    assert_ne!(a["transport"], b["transport"]);
    assert_eq!(a["runtime"], b["runtime"]);
    run(&h, List {});
    let c = run(&h, Resume { id: id(&v) });
    assert_eq!(a["sessions"], c["sessions"]);
    assert!(h.handle(send(&v, "duplicate"), |_| {}).is_err());
    assert_eq!(count(&h, "dispatch-count"), 1);
}
#[test]
fn crash_and_foreign_session_remain_locked() {
    for text in ["crash", "wrong"] {
        let (h, v) = boot();
        run(&h, New {});
        assert!(h
            .handle(send(&v, text), |e| if text == "wrong" {
                assert_ne!(e["kind"], "delta")
            })
            .is_err());
        run(&h, Disconnect {});
        let b = run(&h, Connect {});
        assert_eq!(b["sessions"][0]["locked"], true);
        assert_eq!(b["sessions"][1]["locked"], false);
        assert!(h.handle(Reconcile { id: id(&v) }, |_| {}).is_err());
        assert_eq!(count(&h, "dispatch-count"), 1);
    }
}
#[test]
fn persistence_failure_before_dispatch_and_after_receipt() {
    for n in 0..=2 {
        let (h, v) = boot();
        h.connection
            .lock()
            .unwrap()
            .as_mut()
            .unwrap()
            .ledger
            .fail_at = Some(n);
        assert!(h.handle(send(&v, "hello"), |_| {}).is_err());
        run(&h, Disconnect {});
        let b = run(&h, Connect {});
        assert_eq!(b["sessions"][0]["locked"], n > 0);
        let reconciled = h.handle(Reconcile { id: id(&v) }, |_| {});
        assert_eq!(reconciled.is_ok(), n == 2);
        if n == 2 {
            assert_eq!(
                reconciled.unwrap()["sessions"][0]["history"][0]["outcome"]["text"],
                "hello"
            )
        }
        assert_eq!(count(&h, "dispatch-count"), usize::from(n > 0));
    }
}
#[test]
fn api_selection_and_server_drift_refused() {
    for (key, value) in [
        ("model", r#"["deepseek-official","deepseek-flash"]"#),
        ("reasoning_effort", "max"),
    ] {
        let (h, v) = boot();
        assert_eq!(
            v["sessions"][0]["config"]["models"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        assert!(h
            .handle(
                Select {
                    id: id(&v),
                    key: key.into(),
                    value: value.into()
                },
                |_| {}
            )
            .is_err());
        assert!(h.handle(send(&v, "blocked"), |_| {}).is_err());
        assert_eq!(count(&h, "dispatch-count"), 0)
    }
}

#[test]
fn one_owner_only_unknown_exit_keeps_lock() {
    let (h, _) = boot();
    let g = h.gate.as_ref().unwrap();
    assert!(Ledger::open(g).is_err());
    h.connection
        .lock()
        .unwrap()
        .as_mut()
        .unwrap()
        .peer
        .job
        .unavailable = true;
    assert!(!h.close());
    assert!(Ledger::open(g).is_err());
    h.connection
        .lock()
        .unwrap()
        .as_mut()
        .unwrap()
        .peer
        .job
        .unavailable = false;
    assert!(h.close());
    assert!(Ledger::open(g).is_ok());
}
#[test]
fn dynamic_selection_and_persisted_budget() {
    let mut g = fixture();
    g.grant.budget = 1;
    let h = Host::with_gate(Ok(g));
    run(&h, Connect {});
    let v = run(&h, New {});
    let id = id(&v);
    let selected = run(
        &h,
        Select {
            id: id.clone(),
            key: "reasoning_effort".into(),
            value: "low".into(),
        },
    );
    assert_eq!(selected["sessions"][0]["config"]["currentEffort"], "low");
    let done = run(&h, send(&selected, "one"));
    assert_eq!(done["remaining"], 0);
    run(&h, Disconnect {});
    let restored = run(&h, Connect {});
    assert_eq!(restored["remaining"], 0);
    assert_eq!(restored["sessions"][0]["config"]["currentEffort"], "low");
    // The replacement peer forgot the selection.
    assert!(h.handle(Resume { id }, |_| {}).is_err());
    assert_eq!(count(&h, "dispatch-count"), 1);
}
#[test]
fn mixed_ledger_fails_closed() {
    let g = fixture();
    let (ledger, mut b) = Ledger::open(&g).unwrap();
    b.provenance = "dsh-native".into();
    ledger
        .db
        .execute(
            "UPDATE live SET data=?1",
            [serde_json::to_string(&b).unwrap()],
        )
        .unwrap();
    drop(ledger);
    assert!(Ledger::open(&g).is_err());
}

#[test]
fn queued_topology_change_blocks_next_dispatch() {
    let (h, v) = boot();
    let next = run(&h, send(&v, "topology"));
    std::thread::sleep(Duration::from_millis(200));
    assert!(h.handle(send(&next, "unsafe"), |_| {}).is_err());
    assert_eq!(count(&h, "dispatch-count"), 1);
}

#[test]
fn final_expiry_refunds_only_before_queue_and_survives_restart() {
    for fail_refund in [false,true] {
        let (h,v) = boot();
        let g = h.gate.as_ref().unwrap();
        if fail_refund {
            h.connection.lock().unwrap().as_mut().unwrap().ledger.fail_at = Some(1);
        }
        let answer = h.handle(send(&v,"expire"), |e| {
            if e["kind"] == "registered" {
                assert!(g.clock.lock().unwrap().check(&g.grant, g.grant.expires).is_err());
            }
        });
        assert!(answer.is_err());
        assert_eq!(count(&h,"dispatch-count"),0);
        if fail_refund {
            assert!(!h.close());
            h.connection.lock().unwrap().as_mut().unwrap().ledger.fail_at = None;
        }
        assert!(h.close());
        let mut g = h.gate.unwrap();
        g.clock = Mutex::default();
        let restarted = Host::with_gate(Ok(g));
        let restored = run(&restarted, Connect{});
        assert_eq!(restored["remaining"],3);
        assert_eq!(restored["sessions"][0]["locked"],false);
        assert_eq!(restored["sessions"][0]["history"][0]["state"],"notSent");
        let resumed = run(&restarted, Resume{id:id(&v)});
        assert_ne!(resumed["next"],v["next"]);
        assert_eq!(run(&restarted,send(&resumed,"ok"))["remaining"],2);
        assert_eq!(count(&restarted,"dispatch-count"),1);
    }
}

#[test]
fn rollback_and_expiry_latch_without_status() {
    let (h,_) = boot();
    let g=h.gate.as_ref().unwrap();
    let mut clock=gate::Clock::default();
    clock.check(&g.grant,g.grant.measured+5).unwrap();
    assert!(clock.check(&g.grant,g.grant.measured+4).is_err());
    assert!(clock.check(&g.grant,g.grant.measured+6).is_err());
    assert!(g.clock.lock().unwrap().check(&g.grant,g.grant.expires).is_err());
    assert!(h.handle(List{}, |_|{}).is_err());
    assert!(h.connection.lock().unwrap().as_ref().unwrap().blocked);
    assert!(g.valid().is_err());
}

#[test]
fn partial_line_consumes_budget_even_without_peer_dispatch() {
    let (h,v)=boot();
    h.connection.lock().unwrap().as_mut().unwrap().peer.client.transport_mut().partial=true;
    assert!(h.handle(send(&v,"partial"), |_|{}).is_err());
    assert_eq!(count(&h,"dispatch-count"),0);
    run(&h,Disconnect{});
    let out=run(&h,Connect{});
    assert_eq!(out["sessions"][0]["locked"],true);
    assert_eq!(out["remaining"],2);
    assert!(h.handle(Reconcile{id:id(&v)}, |_|{}).is_err());
}

#[test]
fn control_isolation_and_private_envelopes() {
    for mode in ["stray","private-request","foreign-thought","unexpected","during-list","during-select","during-new"] {
        let (h,v)=boot();
        let result=h.handle(send(&v,mode), |_|{});
        if mode.starts_with("during") || mode=="stray" {
            result.unwrap();
            let op=match mode {
                "during-select"=>Select{id:id(&v),key:"reasoning_effort".into(),value:"low".into()},
                "during-new"=>New{},
                _=>List{},
            };
            assert!(h.handle(op, |_|{}).is_err(), "{mode}");
        } else { assert!(result.is_err(), "{mode}"); }
        assert!(!run(&h,Status{}).to_string().contains("DO_NOT_RETAIN"));
        assert!(h.handle(send(&v,"unsafe"), |_|{}).is_err());
        assert_eq!(count(&h,"dispatch-count"),1);
    }
}

#[test]
fn detached_updates_block_list_resume_reconcile_and_other_prompt() {
    for mode in ["list","resume","reconcile","prompt","topology","reply"] {
        let (h,v)=boot();
        let two=run(&h,New{})["sessions"][1]["id"].as_str().unwrap().to_owned();
        assert!(h.handle(send(&v,"crash"), |_|{}).is_err());
        run(&h,Disconnect{});
        run(&h,Connect{});
        let op=match mode {
            "list"=>List{},
            "resume"=>Resume{id:two},
            "reconcile"=>Reconcile{id:id(&v)},
            _=>{
                let snap=run(&h,Resume{id:two.clone()});
                Send{id:two, request:snap["next"].as_str().unwrap().into(), text:"ok".into()}
            }
        };
        fs::write(h.gate.as_ref().unwrap().root.join("workspace/inject"),mode).unwrap();
        let err=h.handle(op, |_|{}).unwrap_err();
        assert!(err.contains("协议异常"),"{mode}: {err}");
        assert_eq!(run(&h,Status{})["sessions"][0]["locked"],true);
    }
}

#[test]
fn catalog_rejects_ambiguous_selectors_and_strips_api() {
    let raw: Value=serde_json::from_str(include_str!("../dsh_native_fixture_config.json")).unwrap();
    for i in 0..8 {
        let mut bad=raw.clone();
        match i {
            0=>bad.as_array_mut().unwrap().push(raw[0].clone()),
            1=>bad[1]["category"]=json!("model"),
            2=>bad[1]["id"]=json!("extra"),
            3=>bad[1]["options"][1]=raw[1]["options"][0].clone(),
            4=>bad[0]["options"][1]["options"][0]=raw[0]["options"][0]["options"][0].clone(),
            5=>bad[0]["currentValue"]=raw[0]["options"][0]["options"][0]["value"].clone(),
            6=>bad[0]["options"][1]["options"][1]["value"]=json!(r#"["deepseek-account", "deepseek-flash"]"#),
            _=>bad[0]["options"][0]["group"]=json!("unknown"),
        }
        assert!(AcpConfigCatalog::live_options(&bad).is_err(),"{i}");
    }
    let (h,_)=boot();
    let slot=h.connection.lock().unwrap();
    let c=slot.as_ref().unwrap();
    assert!(!json!(c.peer.client.recovery_state()).to_string().contains("deepseek-official"));
    assert!(!json!(c.ledger.read().unwrap()).to_string().contains("deepseek-official"));
}

#[test]
fn directory_inventory_session_policy_and_watch() {
    for dir in ["agents-home","dsh-home","overlay","workspace","sessions"] {
        let g=fixture();
        fs::write(g.root.join(dir).join("config.yml"),"inert").unwrap();
        assert!(g.verify().is_err(),"{dir}");
    }
    let mut g=fixture();
    fs::write(g.root.join("sessions/one.jsonl"),"{}").unwrap();
    assert!(!g.plan().unwrap().args[1].contains('/'));
    assert!(gate::plain(&g.root.join("sessions/../workspace")).is_err());
    g.verify().unwrap();
    for flag in [Value::Null,json!(false),json!("true")] {
        g.grant.report["credentials_watch_disabled"]=flag;
        assert!(g.verify().is_err());
    }
    g.grant.report["credentials_watch_disabled"]=json!(true);
    for rel in ["resources/app.asar.unpacked/native.node","chrome.dll"] {
        let file=g.grant.install.join(rel);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file,b"inert").unwrap();
        assert!(g.verify().is_err());
        g.grant.dependencies.insert(rel.into(),digest(b"inert"));
        g.verify().unwrap();
        fs::write(&file,b"drift").unwrap();
        assert!(g.verify().is_err());
        fs::write(&file,b"inert").unwrap();
    }
}

#[test]
fn failed_hello_without_job_proof_keeps_owner() {
    let mut g=fixture();
    g.grant.agent_name="unprovable".into();
    let h=Host::with_gate(Ok(g));
    assert!(h.handle(Connect{}, |_|{}).is_err());
    assert!(!h.close());
    assert!(Ledger::open(h.gate.as_ref().unwrap()).is_err());
    h.failed_start.lock().unwrap().as_mut().unwrap().0.job.unavailable=false;
    assert!(h.close());
    assert!(Ledger::open(h.gate.as_ref().unwrap()).is_ok());
}

#[test]
fn exclusive_db_read_error_and_conflicting_receipt() {
    let (h,v)=boot();
    run(&h,send(&v,"ok"));
    let g=h.gate.as_ref().unwrap();
    let other=rusqlite::Connection::open(g.root.join("chat.sqlite3")).unwrap();
    other.busy_timeout(Duration::ZERO).unwrap();
    assert!(other.execute_batch("BEGIN IMMEDIATE").is_err());
    {
        let mut slot=h.connection.lock().unwrap();
        let c=slot.as_mut().unwrap();
        let mut b=c.book.clone();
        b.turns[0].receipt=b.turns[0].outcome.clone();
        assert!(c.ledger.save(&b).is_err());
        c.ledger.fail_read=true;
        c.ledger.fail_at=Some(0);
    }
    assert!(h.handle(New{}, |_|{}).is_err());
    let snapshot=run(&h,Status{});
    assert_eq!(snapshot["admitted"],false);
    assert_eq!(snapshot["sessions"].as_array().unwrap().len(),1);
    assert_eq!(snapshot["sessions"][0]["history"][0]["state"],"confirmed");
}

#[test]
fn profile_drift_at_submit_never_reaches_writer() {
    let (h,v)=boot();
    let g=h.gate.as_ref().unwrap();
    let out=h.handle(send(&v,"before"), |e| {
        if e["kind"]=="registered" {
            fs::write(g.root.join("dsh-home/plugin.yml"),"inert").unwrap();
        }
    });
    assert!(out.is_err());
    assert_eq!(count(&h,"dispatch-count"),0);
    let status=run(&h,Status{});
    assert_eq!(status["remaining"],3);
    assert_eq!(status["sessions"][0]["history"][0]["state"],"notSent");
}

#[test]
fn abrupt_host_exit_rolls_back_uncommitted_sidecar() {
    const CHILD: &str = "LIBRAVION_SYNTHETIC_SQLITE_EXIT";
    if std::env::var_os(CHILD).is_some() {
        let (h,v)=boot();
        run(&h,send(&v,"ok"));
        let slot=h.connection.lock().unwrap();
        let c=slot.as_ref().unwrap();
        c.ledger.db.execute_batch("BEGIN IMMEDIATE; UPDATE live SET data='incomplete';").unwrap();
        println!("SYNTHETIC_ROOT={}",h.gate.as_ref().unwrap().root.display());
        std::process::exit(23); // no Drop, no COMMIT
    }
    let output=std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact","dsh_live::tests::abrupt_host_exit_rolls_back_uncommitted_sidecar","--nocapture"])
        .env(CHILD,"1").output().unwrap();
    assert_eq!(output.status.code(),Some(23));
    let stdout=String::from_utf8(output.stdout).unwrap();
    let path=stdout.split_once("SYNTHETIC_ROOT=").unwrap().1.lines().next().unwrap();
    let mut g=fixture();
    g.root=PathBuf::from(path);
    assert_eq!(g.root.parent().unwrap(),std::env::temp_dir());
    assert!(g.root.file_name().unwrap().to_string_lossy().starts_with("libravion-m5c-fix-"));
    let (_,book)=Ledger::open(&g).unwrap();
    assert_eq!(book.turns.len(),1);
    assert_eq!(book.turns[0].state(),"confirmed");
}

#[test]
fn update_probe_sees_active_mailbox_and_clears_without_spawning_an_agent() {
    let host = Host::with_gate(Err("synthetic gate unavailable".into()));
    assert!(host.active_tasks().is_empty());
    *host.active.lock().unwrap() = Some(Active {
        id: "synthetic-session".into(),
        request: "rt-1".into(),
        cancel: false,
    });
    let tasks = host.active_tasks();
    assert!(
        tasks.iter().any(|task| task.contains("任务正在运行")),
        "{tasks:?}"
    );
    *host.active.lock().unwrap() = None;
    assert!(
        host.active_tasks().is_empty(),
        "a released mailbox must not keep updates blocked"
    );
}

#[test]
fn update_probe_sees_persisted_unknown_dsh_turn_after_restart() {
    let root = std::env::temp_dir().join(format!(
        "libravion-dsh-live-persisted-probe-{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    ));
    fs::create_dir_all(&root).unwrap();
    let path = root.join("chat.sqlite3");
    {
        let db = rusqlite::Connection::open(&path).unwrap();
        db.execute_batch(
            "CREATE TABLE live(id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
             PRAGMA user_version=1;",
        )
        .unwrap();
        let unknown = json!({
            "provenance": "synthetic",
            "recovery": null,
            "ids": {},
            "turns": [{
                "local_id": "synthetic-session",
                "session_id": "synthetic-native",
                "request_id": "req-1",
                "transport": "stream-1",
                "rpc": 1,
                "prompt": "synthetic",
                "model": "model",
                "effort": null,
                "authorization": "synthetic",
                "cancel_registered": false,
                "outcome": null,
                "receipt": null
            }]
        });
        db.execute("INSERT INTO live VALUES(1,?1)", [unknown.to_string()])
            .unwrap();
    }
    // Fresh Host: no live connection, no active mailbox: only persisted evidence.
    let host = Host::new(root.clone());
    let tasks = host.active_tasks();
    assert!(
        tasks.iter().any(|task| task.contains("持久轮次")),
        "{tasks:?}"
    );
    // Read-only probe must not settle the turn.
    let db = rusqlite::Connection::open(&path).unwrap();
    let data: String = db
        .query_row("SELECT data FROM live WHERE id=1", [], |row| row.get(0))
        .unwrap();
    assert!(data.contains("\"outcome\":null"));
    let not_sent = json!({
        "provenance": "synthetic",
        "recovery": null,
        "ids": {},
        "turns": [{
            "local_id": "synthetic-session",
            "session_id": "synthetic-native",
            "request_id": "req-1",
            "transport": "stream-1",
            "rpc": 1,
            "prompt": "synthetic",
            "model": "model",
            "effort": null,
            "authorization": "synthetic",
            "not_sent": true,
            "cancel_registered": false,
            "outcome": null,
            "receipt": null
        }]
    });
    db.execute("UPDATE live SET data=?1 WHERE id=1", [not_sent.to_string()])
        .unwrap();
    drop(db);
    assert!(host.active_tasks().is_empty(), "notSent turn must not stay unresolved");
    let _ = fs::remove_dir_all(&root);
}
