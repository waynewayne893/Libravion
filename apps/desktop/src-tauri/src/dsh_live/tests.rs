use super::*;
use gate::{digest, now, Approval};
use std::fs;
use Request::*;

fn fixture() -> Gate {
    let (install, _) =
        crate::agent_adapter::dsh_acp::tests::synthetic_asar_root("host", Some("test-3"), true);
    let root = install.join("isolated");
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
    assert!(g.spawn(None).is_err());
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
