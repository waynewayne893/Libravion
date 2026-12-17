use super::*;
use gate::{digest, now, Approval};
use std::fs;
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
    // A synthetic effective configuration with the same row identity shape as
    // the measured rc.3 dump: every row carries an id and a package name, so
    // the host can bind the report to the pinned file.
    let mut ids: Vec<&str> = CHAT_ONLY_REQUIRED_DISABLED.to_vec();
    ids.extend_from_slice(&CHAT_ONLY_REQUIRED_ENABLED);
    ids.extend_from_slice(&[
        "acp",
        "credentials",
        "session-persistence-jsonl",
        "sandbox-policy",
        "approval",
        "permission",
    ]);
    let mut effective = String::new();
    for id in ids {
        effective.push_str(&format!("- id: {id}\n  name: '@deepseek-ai/{id}'\n"));
    }
    let effective_bytes = effective.as_bytes();
    fs::write(root.join("effective.yml"), effective_bytes).unwrap();
    let effective_rows = gate::effective_rows(effective_bytes);
    let mut report: Value =
        serde_json::from_str(include_str!("../../tests/r2-config-gate.isolated.json")).unwrap();
    report["sandbox_workspaceRoot"] = json!(root.join("workspace"));
    report["session_root"] = json!(root.join("sessions"));
    report["path"] = json!(root.join("effective.yml"));
    report["unexpected_active_rows"] = json!([]);
    report["auxiliary_inference_disabled"] = json!(true);
    // rc.3 offers no switch that stops DSH from persisting private session
    // content, so the grant states the honest split instead of a false claim.
    report["required_disabled_total"] = json!(CHAT_ONLY_REQUIRED_DISABLED.len());
    report["required_disabled_ok"] = json!(CHAT_ONLY_REQUIRED_DISABLED.len());
    report["required_disabled_values"] = Value::Object(
        CHAT_ONLY_REQUIRED_DISABLED
            .iter()
            .map(|id| (id.to_string(), json!(true)))
            .collect(),
    );
    report["required_enabled_values"] = Value::Object(
        CHAT_ONLY_REQUIRED_ENABLED
            .iter()
            .map(|id| (id.to_string(), json!(false)))
            .collect(),
    );
    report["session_compression"] = json!("zstd");
    report["row_count"] = json!(effective_rows.len());
    report["effective_sha256"] = json!(digest(effective_bytes));
    report["row_identity_sha256"] = json!(gate::row_identity_digest(&effective_rows));
    report["permission_enabled"] = json!(true);
    report["persistence_enabled"] = json!(true);
    report["active_upload_rows"] = json!([]);
    report["unknown_active_rows"] = json!([]);
    report["missing_required_services"] = json!([]);
    report["libravion_host_zero_retention"] = json!(true);
    report["dsh_native_private_content_storage"] = json!("isolated-local-sessions");
    report["all_log_upload_disabled"] = json!(true);
    report["api_route_disabled"] = json!(true);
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
        effective_hash: digest(effective_bytes),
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
    // rc.3 refuses the flat layout itself (legacyLayout), so the host must
    // not accept it either.
    assert!(g.verify().is_err());
    fs::remove_file(g.root.join("sessions/one.jsonl")).unwrap();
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

// The four rc.3 profile artifacts, byte for byte. The host pins their SHA-256;
// these literals let the offline suite prove both the positive and the
// tampered case without touching a real installation.
const PROFILE_PACKAGE_JSON: &str = "{\n  \"name\": \"dsh-profile-acp\",\n  \"private\": true,\n  \"dependencies\": {},\n  \"dsh\": {\n    \"profile\": {\n      \"bundles\": [\n        \"@deepseek-ai/dsh-base\",\n        \"@deepseek-ai/dsh-acp-app\"\n      ]\n    }\n  }\n}\n";
const PROFILE_CORDIS_PATCH_YML: &str = "# Your patch layer for this dsh profile, applied after every bundle layer:\n# a top-level YAML array of loader patch entries (id-targeted config\n# overrides, disables, and insert lists; `!!js` expressions allowed).\n[]\n";
const PROFILE_CORDIS_YML: &str = "# dsh profile root \u{2014} an empty entry list. The tree is composed as patches:\n# each bundle in package.json's dsh.profile.bundles, then cordis.patch.yml, then any\n# --patch overlays. Edit cordis.patch.yml, not this file.\n[]\n";
const PROFILE_PNPM_WORKSPACE_YAML: &str = "packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n";
const PROFILE_FILES: [(&str, &str); 4] = [
    ("package.json", PROFILE_PACKAGE_JSON),
    ("cordis.patch.yml", PROFILE_CORDIS_PATCH_YML),
    ("cordis.yml", PROFILE_CORDIS_YML),
    ("pnpm-workspace.yaml", PROFILE_PNPM_WORKSPACE_YAML),
];

fn variant(base: &Gate, mutate: impl FnOnce(&mut Value)) -> Gate {
    let mut grant = base.grant.clone();
    mutate(&mut grant.report);
    Gate {
        clock: Mutex::default(),
        root: base.root.clone(),
        grant,
        synthetic: base.synthetic.clone(),
    }
}
fn acp_home(g: &Gate) -> PathBuf {
    g.root.join("dsh-home").join("profiles").join("acp")
}
fn write_profile(g: &Gate) {
    let dir = acp_home(g);
    fs::create_dir_all(&dir).unwrap();
    for (name, bytes) in PROFILE_FILES {
        fs::write(dir.join(name), bytes).unwrap();
    }
}
fn session_dir(g: &Gate, id: &str) -> PathBuf {
    g.root
        .join("sessions")
        .join(gate::project_key(&g.cwd()))
        .join(id)
}
fn junction(link: &Path, target: &Path) {
    fs::create_dir_all(target).unwrap();
    // All arguments must share one type for the array literal.
    let link_arg = link.to_string_lossy().to_string();
    let target_arg = target.to_string_lossy().to_string();
    let out = std::process::Command::new("cmd")
        .args([
            "/C",
            "mklink",
            "/J",
            link_arg.as_str(),
            target_arg.as_str(),
        ])
        .output()
        .unwrap();
    assert!(out.status.success(), "junction creation failed: {out:?}");
}


/// A file with more than one hard link cannot prove that its writes stay
/// inside the isolated tree, so the host refuses it.
fn hard_link(src: &Path, dst: &Path) {
    fs::hard_link(src, dst).expect("hard link creation failed");
}

/// Windows only creates a file whose name is a reserved device name
/// through the verbatim (`\\?\`) path form.
fn verbatim(path: &Path) -> String {
    format!("\\\\?\\{}", path.to_string_lossy())
}
#[test]
fn t_b1_01_conditional_disable_expressions_are_refused() {
    let base = fixture();
    base.verify().unwrap();
    for id in ["plugin-manager", "config-editor", "settings", "bash-sandbox"] {
        for expression in [
            "!ctx.get('profileContext')",
            "process.platform === 'win32'",
            "true",
        ] {
            let g = variant(&base, |r| r["required_disabled_values"][id] = json!(expression));
            assert!(g.verify().is_err(), "{id} {expression}");
        }
    }
}

#[test]
fn t_b1_02_every_required_row_needs_an_explicit_boolean() {
    let base = fixture();
    base.verify().unwrap();
    for id in CHAT_ONLY_REQUIRED_DISABLED {
        for bad in [json!(false), json!(null), json!("true"), json!(1), json!([])] {
            let g = variant(&base, |r| r["required_disabled_values"][id] = bad.clone());
            assert!(g.verify().is_err(), "{id} {bad}");
        }
        let g = variant(&base, |r| {
            r["required_disabled_values"].as_object_mut().unwrap().remove(id);
        });
        assert!(g.verify().is_err(), "missing {id}");
    }
    for bad in [json!(true), json!("process.platform !== 'win32'"), json!(null)] {
        let g = variant(&base, |r| {
            r["required_enabled_values"]["pwsh-sandbox"] = bad.clone()
        });
        assert!(g.verify().is_err(), "pwsh-sandbox {bad}");
    }
    for key in ["required_disabled_total", "required_disabled_ok"] {
        let g = variant(&base, |r| r[key] = json!(CHAT_ONLY_REQUIRED_DISABLED.len() - 1));
        assert!(g.verify().is_err(), "{key}");
    }
}

#[test]
fn t_b1_03_empty_home_and_exact_profile_artifacts_both_pass() {
    let g = fixture();
    for (name, bytes) in PROFILE_FILES {
        let entry = gate::ACP_PROFILE_FILES
            .iter()
            .find(|entry| entry.0 == name)
            .unwrap();
        assert_eq!(gate::digest(bytes.as_bytes()), entry.1, "{name}");
        assert_eq!(bytes.len() as u64, entry.2, "{name}");
    }
    assert!(g.check_dirs(gate::Phase::Cold).is_ok());
    write_profile(&g);
    assert!(g.check_dirs(gate::Phase::Cold).is_ok());
    assert!(g.check_dirs(gate::Phase::Running).is_ok());
    assert!(g.verify().is_ok());
}

#[test]
fn t_b1_04_home_drift_is_refused() {
    let g = fixture();
    write_profile(&g);
    g.check_dirs(gate::Phase::Cold).unwrap();

    // profile-boot loads $DSH_HOME/cordis.patch.yml automatically.
    let home_patch = g.root.join("dsh-home").join("cordis.patch.yml");
    fs::write(&home_patch, "[]\n").unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_err());
    fs::remove_file(&home_patch).unwrap();

    for name in [".credentials.yaml", ".env", "storages", "node_modules"] {
        let path = g.root.join("dsh-home").join(name);
        if name.ends_with("node_modules") || name == "storages" {
            fs::create_dir(&path).unwrap();
            assert!(g.check_dirs(gate::Phase::Cold).is_err(), "{name}");
            fs::remove_dir(&path).unwrap();
        } else {
            fs::write(&path, "x").unwrap();
            assert!(g.check_dirs(gate::Phase::Cold).is_err(), "{name}");
            fs::remove_file(&path).unwrap();
        }
    }

    let desktop = g.root.join("dsh-home").join("profiles").join("desktop");
    fs::create_dir(&desktop).unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_err());
    fs::remove_dir(&desktop).unwrap();

    for (name, tampered) in [
        ("package.json", "{\"name\":\"dsh-profile-acp\"}\n"),
        ("cordis.yml", "[]\n"),
        ("pnpm-workspace.yaml", "packages: []\n"),
        ("cordis.patch.yml", "- id: skill\n  disabled: false\n"),
    ] {
        let path = acp_home(&g).join(name);
        let original = fs::read(&path).unwrap();
        fs::write(&path, tampered).unwrap();
        assert!(g.check_dirs(gate::Phase::Cold).is_err(), "{name}");
        fs::write(&path, original).unwrap();
    }

    let extra = acp_home(&g).join("extra.yml");
    fs::write(&extra, "[]\n").unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_err());
    fs::remove_file(&extra).unwrap();

    let missing = acp_home(&g).join("cordis.yml");
    fs::remove_file(&missing).unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_err());
    fs::write(&missing, PROFILE_CORDIS_YML).unwrap();

    let link = acp_home(&g).join("linked");
    junction(&link, &g.root.join("workspace"));
    assert!(g.check_dirs(gate::Phase::Cold).is_err());
    fs::remove_dir(&link).unwrap();
    g.check_dirs(gate::Phase::Cold).unwrap();
}

#[test]
fn t_b1_05_empty_and_bound_session_layouts_pass() {
    let g = fixture();
    write_profile(&g);
    assert!(g.check_dirs(gate::Phase::Cold).is_ok());
    let dir = session_dir(&g, "sess-1");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("session.v4.jsonl.zstd"), b"zstd").unwrap();
    fs::write(dir.join("session.lock"), b"").unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_ok());
    assert!(g.check_dirs(gate::Phase::Running).is_ok());

    let transient = dir.join("session.v4.jsonl.zstd.0123456789ab.tmp");
    fs::write(&transient, b"t").unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_err());
    assert!(g.check_dirs(gate::Phase::Running).is_ok());
    fs::remove_file(&transient).unwrap();

    let migration = dir.join("session.migration.0123456789abcdef.jsonl.zstd.tmp");
    fs::write(&migration, b"t").unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_err());
    assert!(g.check_dirs(gate::Phase::Running).is_ok());
    fs::remove_file(&migration).unwrap();
}

#[test]
fn t_b1_06_unbound_session_layouts_are_refused() {
    for bad in ["", ".", "..", "a/b", "a\\b", "~002e", "sess 1", "~00", "sess-1~"] {
        assert!(!gate::canonical_segment(bad), "{bad}");
    }
    for good in ["sess-1", "~002E", "A_b.c-1"] {
        assert!(gate::canonical_segment(good), "{good}");
    }

    let g = fixture();
    let project = gate::project_key(&g.cwd());
    let bound = session_dir(&g, "sess-1");
    fs::create_dir_all(&bound).unwrap();
    fs::write(bound.join("session.v4.jsonl.zstd"), b"z").unwrap();
    g.check_dirs(gate::Phase::Cold).unwrap();

    for dir in ["_no-cwd", "--C--other--"] {
        let path = g.root.join("sessions").join(dir);
        fs::create_dir_all(path.join("sess-1")).unwrap();
        fs::write(path.join("sess-1").join("session.v4.jsonl.zstd"), b"z").unwrap();
        assert!(g.check_dirs(gate::Phase::Cold).is_err(), "{dir}");
        fs::remove_dir_all(&path).unwrap();
    }

    let root_flat = g.root.join("sessions").join("one.jsonl");
    fs::write(&root_flat, b"{}").unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_err());
    fs::remove_file(&root_flat).unwrap();

    let project_flat = g.root.join("sessions").join(&project).join("one.jsonl");
    fs::write(&project_flat, b"{}").unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_err());
    fs::remove_file(&project_flat).unwrap();

    let nested = bound.join("nested");
    fs::create_dir(&nested).unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_err());
    fs::remove_dir(&nested).unwrap();

    for artifact in ["session.v4.jsonl", "session.jsonl.zstd", "notes.txt"] {
        let path = bound.join(artifact);
        fs::write(&path, b"x").unwrap();
        assert!(g.check_dirs(gate::Phase::Cold).is_err(), "{artifact}");
        fs::remove_file(&path).unwrap();
    }

    for bad in ["sess 1", "~002e"] {
        let path = g.root.join("sessions").join(&project).join(bad);
        fs::create_dir(&path).unwrap();
        assert!(g.check_dirs(gate::Phase::Cold).is_err(), "{bad}");
        fs::remove_dir(&path).unwrap();
    }

    let link = g.root.join("sessions").join(&project).join("linked");
    junction(&link, &g.root.join("workspace"));
    assert!(g.check_dirs(gate::Phase::Cold).is_err());
    fs::remove_dir(&link).unwrap();
    g.check_dirs(gate::Phase::Cold).unwrap();
}

#[test]
fn t_b1_07_private_content_boundary_is_honest() {
    let base = fixture();
    base.verify().unwrap();
    let forged = variant(&base, |r| r["session_private_content_disabled"] = json!(true));
    assert!(forged.verify().is_err());
    for key in ["libravion_host_zero_retention", "all_log_upload_disabled", "api_route_disabled"] {
        let g = variant(&base, |r| {
            r.as_object_mut().unwrap().remove(key);
        });
        assert!(g.verify().is_err(), "{key}");
    }
    for value in [json!("disabled"), json!(true), json!("uploaded")] {
        let g = variant(&base, |r| r["dsh_native_private_content_storage"] = value.clone());
        assert!(g.verify().is_err(), "{value}");
    }

    let (h, v) = boot();
    let out = h.handle(send(&v, "hello"), |_| {}).unwrap();
    assert!(!out.to_string().contains("DO_NOT_RETAIN"));
    let slot = h.connection.lock().unwrap();
    let c = slot.as_ref().unwrap();
    assert!(!serde_json::to_string(&c.book).unwrap().contains("DO_NOT_RETAIN"));
}


// ---- H1 · 运行期目录不变式 ----

#[test]
fn h1_running_requires_the_exact_profile_group() {
    let g = fixture();
    // Cold: DSH has not created the profile yet, so an empty home is the
    // expected first start state.
    assert!(g.check_dirs(gate::Phase::Cold).is_ok());
    // Running: the group must exist. An empty home is never a pass.
    assert!(g.check_dirs(gate::Phase::Running).is_err());
    write_profile(&g);
    assert!(g.check_dirs(gate::Phase::Running).is_ok());
    // The whole group may not disappear again.
    fs::remove_dir_all(acp_home(&g).parent().unwrap()).unwrap();
    assert!(g.check_dirs(gate::Phase::Running).is_err());
}

#[test]
fn h1_no_prompt_is_sent_after_the_profile_group_disappears() {
    let g = fixture();
    fs::write(g.root.join("workspace").join("remove-profiles"), "1").unwrap();
    let h = Host::with_gate(Ok(g));
    // The peer removes the profile group before it answers the handshake.
    assert!(h.handle(Connect {}, |_| {}).is_err());
    assert_eq!(count(&h, "dispatch-count"), 0, "no prompt may be dispatched");
}

#[test]
fn h1_list_is_refused_when_the_peer_changes_the_home_during_the_call() {
    let (h, v) = boot();
    run(&h, send(&v, "hello"));
    run(&h, Disconnect {});
    run(&h, Connect {});
    fs::write(
        h.gate.as_ref().unwrap().root.join("workspace").join("home-patch-on-list"),
        "1",
    )
    .unwrap();
    // The peer writes a home level patch while it answers the list, so the
    // check that follows the call has to refuse it.
    assert!(h.handle(List {}, |_| {}).is_err());
}

#[test]
fn h1_resume_is_refused_when_the_peer_changes_the_home_during_the_list() {
    let (h, v) = boot();
    run(&h, send(&v, "hello"));
    run(&h, Disconnect {});
    run(&h, Connect {});
    fs::write(
        h.gate.as_ref().unwrap().root.join("workspace").join("home-patch-on-list"),
        "1",
    )
    .unwrap();
    assert!(h.handle(List {}, |_| {}).is_err());
    assert!(h.handle(Resume { id: id(&v) }, |_| {}).is_err());
    assert_eq!(count(&h, "resume-count"), 0, "the resume must not be sent");
}

#[test]
fn h1_cancel_and_disconnect_keep_working_after_the_tree_drifted() {
    let (h, v) = boot();
    run(&h, send(&v, "hello"));
    fs::remove_dir_all(
        h.gate
            .as_ref()
            .unwrap()
            .root
            .join("dsh-home")
            .join("profiles")
            .join("acp"),
    )
    .unwrap();
    // The business gate still refuses to create a session.
    assert!(h.handle(New {}, |_| {}).is_err(), "the business gate still applies");
    // The control capabilities must survive the drift: a cancel is not
    // refused because of the directory gate.
    let cancel = h.handle(
        Cancel { id: id(&v), request: v["next"].as_str().unwrap().into() },
        |_| {},
    )
    .unwrap_err();
    assert!(!cancel.contains("profile"), "the cancel must not be blocked by the directory gate: {cancel}");
    assert!(h.handle(Disconnect {}, |_| {}).is_ok(), "the exit capability must survive");
}

// ---- H2 · 配置证据契约 ----

#[test]
fn h2_the_report_must_describe_the_pinned_effective_file() {
    let base = fixture();
    base.verify().unwrap();
    for (key, value) in [
        ("row_count", json!(59)),
        ("effective_sha256", json!("0".repeat(64))),
        ("row_identity_sha256", json!("1".repeat(64))),
    ] {
        let g = variant(&base, |r| r[key] = value.clone());
        assert!(g.verify().is_err(), "{key}");
    }
}

// ---- H3 · Windows 文件身份 ----

#[test]
fn h3_windows_reserved_device_names_are_refused() {
    let g = fixture();
    write_profile(&g);
    let device = g.root.join("sessions").join("CON.txt");
    fs::write(verbatim(&device), "x").unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_err(), "reserved device file");
    fs::remove_file(verbatim(&device)).unwrap();

    let project = gate::project_key(&g.cwd());
    fs::create_dir_all(g.root.join("sessions").join(&project)).unwrap();
    let lpt = g.root.join("sessions").join(&project).join("lpt1");
    fs::create_dir(verbatim(&lpt)).unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_err(), "reserved device directory");
    fs::remove_dir(verbatim(&lpt)).unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_ok());
}

#[test]
fn h3_hard_linked_session_files_are_refused() {
    let g = fixture();
    write_profile(&g);
    let dir = session_dir(&g, "sess-1");
    fs::create_dir_all(&dir).unwrap();
    let artifact = dir.join("session.v4.jsonl.zstd");
    fs::write(&artifact, b"zstd").unwrap();
    assert!(g.check_dirs(gate::Phase::Cold).is_ok());
    let outside = std::env::temp_dir().join(format!("libravion-b1-link-{}.bin", std::process::id()));
    let _ = fs::remove_file(&outside);
    hard_link(&artifact, &outside);
    assert!(g.check_dirs(gate::Phase::Cold).is_err(), "a second hard link breaks the isolation proof");
    let _ = fs::remove_file(&outside);
}

#[test]
fn h3_transient_names_follow_the_rc3_pattern() {
    let g = fixture();
    write_profile(&g);
    let dir = session_dir(&g, "sess-1");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("session.v4.jsonl.zstd"), b"zstd").unwrap();
    // Atomic write: exactly 12 lowercase hex digits.
    fs::write(dir.join("session.v4.jsonl.zstd.0123456789ab.tmp"), b"t").unwrap();
    assert!(g.check_dirs(gate::Phase::Running).is_ok());
    assert!(g.check_dirs(gate::Phase::Cold).is_err());
    // Migration: exactly 16 lowercase hex digits and the pinned suffix.
    fs::write(dir.join("session.migration.0123456789abcdef.jsonl.zstd.tmp"), b"t").unwrap();
    assert!(g.check_dirs(gate::Phase::Running).is_ok());
    // The accepted transient files are removed first: a file system that
    // ignores the case would map an uppercase variant onto the lowercase
    // one and hide the defect.
    fs::remove_file(dir.join("session.v4.jsonl.zstd.0123456789ab.tmp")).unwrap();
    fs::remove_file(dir.join("session.migration.0123456789abcdef.jsonl.zstd.tmp")).unwrap();
    for bad in [
        "session.migration.ab12.jsonl.zstd.tmp",
        "session.migration.NOT_A_TOKEN.jsonl.tmp",
        "session.migration.0123456789abcdef.jsonl.tmp",
        "session.v4.jsonl.0123456789ab.tmp",
        "session.v4.jsonl.zstd.0123456789AB.tmp",
        "session.v4.jsonl.zstd.0123456789a.tmp",
    ] {
        fs::write(dir.join(bad), b"t").unwrap();
        assert!(g.check_dirs(gate::Phase::Running).is_err(), "{bad}");
        fs::remove_file(dir.join(bad)).unwrap();
    }
}

// ---- M1 · 历史契约 ----

#[test]
fn m1_the_live_gate_must_not_downgrade_to_the_r2_summary() {
    let mut g = fixture();
    let mut report: Value =
        serde_json::from_str(include_str!("../../tests/r2-config-gate.isolated.json")).unwrap();
    report["sandbox_workspaceRoot"] = json!(g.root.join("workspace"));
    report["session_root"] = json!(g.root.join("sessions"));
    report["path"] = json!(g.root.join("effective.yml"));
    g.grant.report = report;
    assert!(g.verify().is_err(), "the rc.3 live gate must refuse the historical summary");
}
#[test]
fn t_b1_08_production_manifest_stays_unapproved() {
    assert!(Gate::production(PathBuf::from("C:/libravion-not-approved")).is_err());
}
