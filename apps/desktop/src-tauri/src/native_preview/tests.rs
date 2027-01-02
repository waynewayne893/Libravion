use super::*;
use serde_json::json;
use std::cell::RefCell;
use std::rc::Rc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

#[cfg(target_os = "macos")]
#[path = "mac_antigravity_tests.rs"]
mod mac_antigravity_tests;

#[cfg(target_os = "macos")]
#[path = "mac_onboarding_checks.rs"]
mod mac_onboarding_checks;

#[path = "book_tests.rs"]
mod book_tests;

static NEXT: AtomicU64 = AtomicU64::new(1);

#[cfg(target_os = "macos")]
#[test]
fn update_probe_distinguishes_contention_from_connections_and_recovers() {
    let dir = tempfile::tempdir().unwrap();
    let host = Host::new(dir.path().join("native-preview"))
        .with_mac_opt_in_root(dir.path().to_owned());
    for _ in 0..10 {
        let guard = host.inner.lock().unwrap();
        let busy = host.update_tasks();
        assert_eq!(busy.len(), 1, "{busy:?}");
        assert!(busy[0].contains("正在核对") && !busy[0].contains("断开"));
        drop(guard);
        assert!(host.update_tasks().is_empty());
    }
    host.inner.lock().unwrap().connecting.insert("dsh".into());
    assert_eq!(host.update_tasks(), ["Preview Agent 正在连接"]);
    host.inner.lock().unwrap().connecting.clear();
    assert!(host.update_tasks().is_empty());
    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _guard = host.inner.lock().unwrap();
        panic!("synthetic poisoned state");
    }));
    assert!(host.inner.is_poisoned());
    let blocked = host.update_tasks();
    assert_eq!(blocked.len(), 1);
    assert!(blocked[0].contains("未知") && !blocked[0].contains("断开"));
}

fn temp_root(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "libravion-native-preview-{}-{name}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[cfg(target_os = "macos")]
#[test]
fn mac_inventory_does_not_admit_preview_processes() {
    let root = temp_root("mac-native-previews");
    let host = Host::new(root.clone());
    let agents = host.mac_preview_agents(&host.inner.lock().unwrap());
    for agent in ALL_PREVIEW_AGENTS {
        let view = &agents[agent.key()];
        assert_eq!(view["safeToStart"], false);
        assert_eq!(view["connected"], false);
        assert_eq!(view["blocked"], true);
        assert_eq!(view["startAttempts"], 0);
        assert_eq!(view["install"]["available"], false);
        assert_eq!(view["reason"], MAC_PREVIEW_CLOSED);
    }
    assert!(!agents.to_string().contains(".exe"));
    std::fs::remove_dir_all(root).unwrap();
}

fn node() -> PathBuf {
    std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .map(|p| p.join(if cfg!(windows) { "node.exe" } else { "node" }))
        .find(|p| p.is_file())
        .expect("Node on PATH for synthetic ACP peer")
}

fn peer_script() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/native-preview-peer.mjs")
}

fn host_at(root: &Path, scenario: &str) -> Host {
    Host::new(root.to_path_buf()).with_test_peer(node(), peer_script(), scenario)
}

fn host_for(name: &str, scenario: &str) -> Host {
    host_at(&temp_root(name), scenario)
}

fn parse(v: Value) -> Request {
    serde_json::from_value(v).expect("preview request shape")
}

fn call(h: &Host, v: Value) -> Result<Value, String> {
    h.handle(parse_for(h, v), |_| {})
}

fn parse_for(h: &Host, mut v: Value) -> Request {
    if v["op"] == "send" && v.get("selection").is_none() {
        let status = h.handle(parse(json!({"op":"status"})), |_| {}).unwrap();
        let session = status["sessions"].as_array().unwrap().iter()
            .find(|session| session["agent"] == v["agent"] && session["id"] == v["id"]);
        if let Some(session) = session {
            v["selection"] = json!({"model":session["model"].as_str().unwrap_or(""), "effort":session["effort"]});
        } else {
            v["selection"] = json!({"model":"", "effort":null});
        }
    }
    parse(v)
}

fn ok(h: &Host, v: Value) -> Value {
    let label = v.to_string();
    call(h, v).unwrap_or_else(|e| panic!("preview operation {label}: {e}"))
}

/// Waits until the host has observed that the local process is gone.
///
/// The job object accounting is updated by the kernel asynchronously, so the
/// moment the pipe breaks is not the moment the host can prove the process is
/// gone. The test waits for that observation instead of racing it; every
/// assertion about the UNKNOWN lock and the auto reconnect budget is kept.
fn wait_until_disconnected(h: &Host, agent: &str) -> Value {
    for _ in 0..200 {
        let s = ok(h, json!({"op":"status"}));
        if s["agents"][agent]["connected"] == false {
            return s;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("the {agent} connection was never reported as gone");
}

#[test]
fn project_preview_creation_records_exact_owner_without_changing_provider_workspace() {
    let root = temp_root("project-association");
    let host = host_at(&root, "normal");
    ok(&host, json!({"op":"connect","agent":"dsh"}));
    let global = ok(&host, json!({"op":"new","agent":"dsh"}));
    let plain_id = global["createdSessionId"].as_str().unwrap().to_owned();
    let scoped = ok(&host, json!({"op":"newInProject","agent":"dsh","projectId":42}));
    let scoped_id = scoped["createdSessionId"].as_str().unwrap().to_owned();
    assert_ne!(plain_id, scoped_id);
    let sessions = scoped["sessions"].as_array().unwrap();
    let plain = sessions.iter().find(|s| s["id"] == plain_id).unwrap();
    let owned = sessions.iter().find(|s| s["id"] == scoped_id).unwrap();
    assert!(plain["projectId"].is_null());
    assert_eq!(owned["projectId"], 42);
    assert_eq!(owned["cwd"], plain["cwd"], "project metadata must not change the provider cwd");
    assert!(call(&host, json!({"op":"newInProject","agent":"dsh","projectId":0})).is_err());
    assert!(serde_json::from_value::<Request>(json!({"op":"newInProject","agent":"dsh","projectId":42,"cwd":"."})).is_err());
    assert!(host.close());
    drop(host);
    let reopened = host_at(&root, "normal");
    let result = ok(&reopened, json!({"op":"status"}));
    let rows = result["sessions"].as_array().unwrap();
    let restored = rows.iter().find(|s| s["id"] == scoped_id).unwrap();
    assert_eq!(restored["projectId"], 42);
    let old = rows.iter().find(|s| s["id"] == plain_id).unwrap();
    assert!(old["projectId"].is_null(), "legacy/unscoped ownership stays null");
}

#[test]
fn status_is_honest_and_no_webview_authority() {
    let h = Host::new(temp_root("status"));
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["mode"], "persistent-preview");
    assert_eq!(s["autoStartDone"], false);
    assert_eq!(s["productionAdmission"], false);
    assert_eq!(s["autoDispatch"], false);
    assert_eq!(s["strongIsolation"], false);
    assert_eq!(s["stopConfirmed"], false);
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    assert_eq!(s["agents"]["antigravity"]["connected"], false);
    assert_eq!(s["agents"]["dsh"]["quota"]["status"], "unknown");
    assert!(s["sessions"].as_array().unwrap().is_empty());

    assert!(call(&h, json!({"op":"new","agent":"dsh"})).is_err());
    assert!(call(&h, json!({"op":"send","agent":"dsh","id":"x","request":"r","text":"hi"})).is_err());
    assert!(call(&h, json!({"op":"cancel","agent":"dsh","id":"x","request":"r"})).is_err());

    for bad in [
        json!({"op":"connect","agent":"codex"}),
        json!({"op":"connect","agent":"dsh","exe":"C:\\evil.exe"}),
        json!({"op":"connect","agent":"antigravity","env":{"X":"1"}}),
        json!({"op":"connect","agent":"dsh","cwd":"C:\\"}),
        json!({"op":"send","agent":"dsh","id":"a","request":"r","text":"x","cwd":"."}),
        json!({"op":"autoStart","agent":"dsh"}),
    ] {
        assert!(serde_json::from_value::<Request>(bad).is_err(), "webview must not add command/env fields");
    }
}

#[test]
fn dsh_preview_dynamic_config_streams_and_persists_public_text_only() {
    let h = host_for("dsh", "normal");
    let s = ok(&h, json!({"op":"connect","agent":"dsh"}));
    assert_eq!(s["agents"]["dsh"]["connected"], true);
    assert_eq!(s["agents"]["dsh"]["blocked"], false);
    assert_eq!(s["agents"]["dsh"]["hello"]["agentName"], "deepseek-harness-acp");

    let s = ok(&h, json!({"op":"new","agent":"dsh"}));
    assert_eq!(s["sessions"].as_array().unwrap().len(), 1);
    let id = s["sessions"][0]["id"].as_str().unwrap().to_string();
    assert_eq!(s["sessions"][0]["agent"], "dsh");
    assert_eq!(s["sessions"][0]["open"], true);
    assert_eq!(s["sessions"][0]["locked"], false);
    let config = &s["sessions"][0]["config"];
    assert_eq!(config["modelConfigId"], "model");
    assert_eq!(config["effortConfigId"], "reasoning_effort");
    assert_eq!(config["models"].as_array().unwrap().len(), 1);
    assert_eq!(config["models"][0]["name"], "DeepSeek-V4.1-Flash");
    assert_eq!(config["models"][0]["group"], "deepseek-account");
    assert_eq!(s["sessions"][0]["flashSelected"], true);
    // The full vendor fixture includes API and Pro models. Neither can be
    // supplied through a forged selection, even if the UI omits them.
    for alternative in [r#"["deepseek-official","deepseek-flash"]"#,
                        r#"["deepseek-account","deepseek-v4-pro"]"#] {
        let bad = parse(json!({"op":"select","agent":"dsh","id":id,"key":"model","value":alternative}));
        assert_eq!(h.handle(bad, |_| {}).unwrap_err(), crate::provider_driver::dsh_catalog::UNAVAILABLE);
    }
    let same = ok(&h, json!({"op":"status"}));
    assert_eq!(same["sessions"][0]["model"], config["currentModel"]);
    assert_eq!(same["agents"]["dsh"]["next"], s["agents"]["dsh"]["next"]);
    let current_effort = s["sessions"][0]["config"]["currentEffort"].as_str().unwrap().to_string();
    let alt_effort = s["sessions"][0]["config"]["efforts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["value"] != current_effort.as_str())
        .unwrap()["value"]
        .as_str()
        .unwrap()
        .to_string();
    let s = ok(&h, json!({"op":"select","agent":"dsh","id":id,"key":"reasoning_effort","value":alt_effort}));
    assert_eq!(s["sessions"][0]["effort"], alt_effort);

    let next = s["agents"]["dsh"]["next"].as_str().unwrap().to_string();
    let events = Rc::new(RefCell::new(Vec::<Value>::new()));
    let got = h
        .handle(
            parse_for(&h, json!({"op":"send","agent":"dsh","id":id,"request":next,"text":"hello"})),
            |event| events.borrow_mut().push(event),
        )
        .unwrap();
    let events = events.borrow();
    let kinds: Vec<&str> = events.iter().map(|e| e["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds[0], "registered");
    assert!(kinds.contains(&"delta"));
    assert!(kinds.contains(&"usage"));
    assert!(kinds.contains(&"terminal"));
    assert!(kinds.contains(&"committed"));
    assert!(events.iter().all(|e| e["agent"] == "dsh" && e["request"] == next));
    let deltas: String = events
        .iter()
        .filter(|e| e["kind"] == "delta")
        .map(|e| e["payload"].as_str().unwrap())
        .collect();
    assert_eq!(deltas, "Hello world");

    let history = got["sessions"][0]["history"].as_array().unwrap();
    assert_eq!(history.len(), 1);
    let turn = &history[0];
    assert_eq!(turn["state"], "completed");
    assert_eq!(turn["outcome"]["text"], "Hello world");
    assert_eq!(turn["outcome"]["stopReason"], "end_turn");
    assert_eq!(turn["outcome"]["businessResult"], "text");
    assert_eq!(turn["outcome"]["stopConfirmed"], false);
    assert_eq!(got["sessions"][0]["locked"], false);
    // Integration: compact polling must retain the exact account Flash
    // projection, even when history is omitted for a known revision.
    let recent = h.handle(Request::Poll { known: Default::default(), recent: true }, |_| {}).unwrap();
    let tag = recent["sessions"][0]["historyTag"].as_str().unwrap();
    assert_eq!(recent["sessions"][0]["flashSelected"], true);
    assert_eq!(recent["sessions"][0]["config"]["models"], config["models"]);
    assert_eq!(recent["sessions"][0]["history"], got["sessions"][0]["history"]);
    let unchanged = h.handle(Request::Poll { known: [tag.to_owned()].into(), recent: true }, |_| {}).unwrap();
    assert_eq!(unchanged["sessions"][0]["historyUnchanged"], true);
    assert!(unchanged["sessions"][0].get("history").is_none());
    assert_eq!(unchanged["sessions"][0]["flashSelected"], true);
    assert_eq!(unchanged["sessions"][0]["config"]["models"], config["models"]);
    assert!(!serde_json::to_string(&got).unwrap().contains("PRIVATE_THOUGHT_MARKER"));
    assert!(!std::fs::read_to_string(h.book_path.clone()).unwrap().contains("PRIVATE_THOUGHT_MARKER"));

    assert!(call(&h, json!({"op":"send","agent":"dsh","id":id,"request":next,"text":"replay"})).is_err());
}

#[test]
fn antigravity_preview_dynamic_model_refreshes_effort_and_streams() {
    let h = host_for("agy", "normal");
    let s = ok(&h, json!({"op":"connect","agent":"antigravity"}));
    assert_eq!(s["agents"]["antigravity"]["hello"]["agentVersion"], "1.5.32");
    let s = ok(&h, json!({"op":"new","agent":"antigravity"}));
    let id = s["sessions"][0]["id"].as_str().unwrap().to_string();
    assert_eq!(s["sessions"][0]["agent"], "antigravity");
    assert_eq!(s["sessions"][0]["config"]["effortConfigId"], "thought_level");
    assert_eq!(s["sessions"][0]["config"]["currentModel"], "gemini-4-neon");
    assert_eq!(s["sessions"][0]["config"]["efforts"].as_array().unwrap().len(), 4);

    let s = ok(&h, json!({"op":"select","agent":"antigravity","id":id,"key":"model","value":"gemini-4-carbon"}));
    assert_eq!(s["sessions"][0]["model"], "gemini-4-carbon");
    let efforts = s["sessions"][0]["config"]["efforts"].as_array().unwrap();
    assert_eq!(efforts.len(), 3);
    assert_eq!(efforts[0]["value"], "low");
    assert_eq!(s["sessions"][0]["config"]["currentEffort"], "high");

    let s = ok(&h, json!({"op":"select","agent":"antigravity","id":id,"key":"thought_level","value":"low"}));
    assert_eq!(s["sessions"][0]["effort"], "low");
    assert!(call(&h, json!({"op":"select","agent":"antigravity","id":id,"key":"thought_level","value":"xhigh"})).is_err());

    let next = s["agents"]["antigravity"]["next"].as_str().unwrap().to_string();
    let events = Rc::new(RefCell::new(Vec::<Value>::new()));
    let got = h
        .handle(
            parse_for(&h, json!({"op":"send","agent":"antigravity","id":id,"request":next,"text":"hello agy"})),
            |event| events.borrow_mut().push(event),
        )
        .unwrap();
    let events = events.borrow();
    assert!(events.iter().any(|e| e["kind"] == "delta"));
    let deltas: String = events
        .iter()
        .filter(|e| e["kind"] == "delta")
        .map(|e| e["payload"].as_str().unwrap())
        .collect();
    assert_eq!(deltas, "Agy OK");
    let turn = &got["sessions"][0]["history"][0];
    assert_eq!(turn["state"], "completed");
    assert_eq!(turn["outcome"]["text"], "Agy OK");
    assert_eq!(turn["outcome"]["stopReason"], "end_turn");
    let usage = turn["outcome"]["usageUpdates"].as_array().unwrap();
    assert_eq!(usage.last().unwrap()["used"], 8);
    assert_eq!(got["sessions"][0]["config"]["currentModel"], "gemini-4-carbon");
    assert!(!serde_json::to_string(&got).unwrap().contains("PRIVATE_THOUGHT_MARKER"));
}

#[test]
fn antigravity_resume_accepts_ack_without_config_by_rebinding_persisted_catalog() {
    let root = temp_root("agy-resume");
    let h = host_at(&root, "resume-no-config");
    ok(&h, json!({"op":"connect","agent":"antigravity"}));
    let s = ok(&h, json!({"op":"new","agent":"antigravity"}));
    let id = s["sessions"][0]["id"].as_str().unwrap().to_string();
    ok(&h, json!({"op":"select","agent":"antigravity","id":id,"key":"model","value":"gemini-4-carbon"}));
    ok(&h, json!({"op":"disconnect","agent":"antigravity"}));
    let s = ok(&h, json!({"op":"connect","agent":"antigravity"}));
    assert_eq!(s["sessions"][0]["open"], false);
    assert_eq!(s["sessions"][0]["present"], true);
    let s = ok(&h, json!({"op":"resume","agent":"antigravity","id":id}));
    assert_eq!(s["sessions"][0]["open"], true);
    assert_eq!(s["sessions"][0]["model"], "gemini-4-carbon");
    assert_eq!(s["sessions"][0]["config"]["currentModel"], "gemini-4-carbon");
    let next = s["agents"]["antigravity"]["next"].as_str().unwrap().to_string();
    let s = ok(&h, json!({"op":"send","agent":"antigravity","id":id,"request":next,"text":"resume"}));
    assert_eq!(s["sessions"][0]["history"][0]["outcome"]["text"], "Agy OK");
}

#[test]
fn load_only_restores_listed_history_without_duplicating_a_turn() {
    let root = temp_root("load-only");
    let host = host_at(&root, "load-only");
    ok(&host, json!({"op":"connect","agent":"dsh"}));
    let started = ok(&host, json!({"op":"new","agent":"dsh"}));
    let id = &started["sessions"][0]["id"];
    let request = &started["agents"]["dsh"]["next"];
    let saved = ok(&host, json!({"op":"send","agent":"dsh","id":id,"request":request,"text":"test"}));
    ok(&host, json!({"op":"disconnect","agent":"dsh"}));
    ok(&host, json!({"op":"connect","agent":"dsh"}));
    let restored = ok(&host, json!({"op":"resume","agent":"dsh","id":id}));
    assert_eq!(restored["sessions"][0]["open"], true);
    assert_eq!(restored["sessions"][0]["history"], saved["sessions"][0]["history"]);
    assert!(!restored.to_string().contains("REPLAY_PRIVATE"));
}

#[test]
fn sessions_are_independent_and_restart_requires_explicit_resume() {
    let root = temp_root("sessions");
    let h = host_at(&root, "normal");
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    ok(&h, json!({"op":"new","agent":"dsh"}));
    let s = ok(&h, json!({"op":"new","agent":"dsh"}));
    let a = s["sessions"][0]["id"].as_str().unwrap().to_string();
    let b = s["sessions"][1]["id"].as_str().unwrap().to_string();
    let next = s["agents"]["dsh"]["next"].as_str().unwrap().to_string();
    ok(&h, json!({"op":"send","agent":"dsh","id":a,"request":next,"text":"first"}));
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["sessions"][0]["history"].as_array().unwrap().len(), 1);
    assert_eq!(s["sessions"][1]["history"].as_array().unwrap().len(), 0);

    let s = ok(&h, json!({"op":"disconnect","agent":"dsh"}));
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    assert_eq!(s["sessions"][0]["open"], false);
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let s = ok(&h, json!({"op":"list","agent":"dsh"}));
    assert_eq!(s["sessions"][0]["present"], true);
    assert_eq!(s["sessions"][0]["open"], false);
    let next = s["agents"]["dsh"]["next"].as_str().unwrap().to_string();
    let err = call(&h, json!({"op":"send","agent":"dsh","id":a,"request":next,"text":"blocked"})).unwrap_err();
    assert!(err.contains("打开") || err.contains("恢复"), "{err}");
    let s = ok(&h, json!({"op":"resume","agent":"dsh","id":a}));
    assert_eq!(s["sessions"][0]["open"], true);
    assert_eq!(s["sessions"][0]["history"].as_array().unwrap().len(), 1);
    assert_eq!(s["sessions"][1]["open"], false);
    assert!(call(&h, json!({"op":"resume","agent":"dsh","id":a})).is_err());
    let next = s["agents"]["dsh"]["next"].as_str().unwrap().to_string();
    let s = ok(&h, json!({"op":"send","agent":"dsh","id":a,"request":next,"text":"second"}));
    assert_eq!(s["sessions"][0]["history"].as_array().unwrap().len(), 2);
    assert_eq!(s["sessions"][1]["history"].as_array().unwrap().len(), 0);

    drop(h);
    let h2 = host_at(&root, "normal");
    let s = ok(&h2, json!({"op":"status"}));
    assert_eq!(s["sessions"].as_array().unwrap().len(), 2);
    assert_eq!(s["sessions"][0]["open"], false);
    assert_eq!(s["sessions"][0]["history"].as_array().unwrap().len(), 2);
    assert_eq!(s["sessions"][0]["history"].as_array().unwrap().last().unwrap()["outcome"]["text"], "Hello world");
    let _ = b;
}

#[test]
fn failed_commit_cannot_publish_an_in_memory_terminal_or_unlock() {
    let root = temp_root("failed-commit");
    let h = host_at(&root, "normal");
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let s = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = &s["sessions"][0]["id"];
    let request = &s["agents"]["dsh"]["next"];
    let mut send = json!({"op":"send","agent":"dsh","id":id,"request":request,"text":""});
    let rejected = h.handle_ipc(parse_for(&h, send.clone()), |_| panic!()).unwrap();
    assert_eq!(rejected["notSent"]["request"], *request);
    send["text"] = json!("write failure");
    let mut kinds = vec![];
    let result = h.handle_ipc(parse_for(&h, send), |event| {
        if event["kind"] == "registered" {
            // Only the pending record has been saved. Block the next atomic write.
            std::fs::create_dir(root.join("preview.json.tmp")).unwrap();
        }
        kinds.push(event["kind"].as_str().unwrap().to_owned());
    });
    assert!(result.is_err());
    assert_eq!(kinds.last().unwrap(), "unknown");
    assert!(!kinds.iter().any(|k| k == "terminal" || k == "committed"));
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["sessions"][0]["locked"], true);
    assert!(s["sessions"][0]["history"][0]["outcome"].is_null());
    assert!(call(&h, json!({"op":"reconcile","agent":"dsh","id":id,"request":request})).is_err());
    let saved = load_book(&root.join("preview.json")).unwrap();
    assert!(session_locked(&saved.sessions[0]));
    assert!(saved.sessions[0].turns[0].outcome.is_none());
}

#[test]
fn unrecognized_persisted_turn_state_is_locked_fail_closed() {
    let turn = |state: &str, reconciled: bool| TurnRecord {
        request: "req".into(),
        prompt: "prompt".into(),
        state: state.into(),
        outcome: None,
        cancel_registered: false,
        reconciled,
    };
    let mut session = SessionRecord {
        id: "s".into(),
        agent: "dsh".into(),
        title: "t".into(),
        project_id: None,
        lifecycle: None,
        native_session_id: Some("native".into()),
        cwd: "/tmp".into(),
        created_at: 0,
        model: None,
        effort: None,
        config: None,
        selection_drift: None,
        turns: vec![turn("garbled", false)].into(),
    };
    assert!(session_locked(&session), "unrecognized state must lock");
    session.turns[0].reconciled = true;
    assert!(session_locked(&session), "reconciled flag cannot unlock an unrecognized state");
    for state in ["completed", "notSent"] {
        session.turns[0] = turn(state, false);
        assert!(!session_locked(&session), "{state} is a valid settled state");
    }
    for state in ["pending", "unknown"] {
        session.turns[0] = turn(state, false);
        assert!(session_locked(&session), "{state} needs attention");
        session.turns[0].reconciled = true;
        assert!(!session_locked(&session), "reconciled valid pending/unknown may unlock");
    }
}

#[test]
fn lost_ipc_response_only_recovers_the_matching_saved_turn() {
    let h = host_for("lost-response", "normal");
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let s = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = &s["sessions"][0]["id"];
    let request = &s["agents"]["dsh"]["next"];
    ok(&h, json!({"op":"send","agent":"dsh","id":id,"request":request,"text":"hello"}));
    assert!(call(&h, json!({"op":"reconcile","agent":"dsh","id":id,"request":"stale"})).is_err());
    let s = ok(&h, json!({"op":"reconcile","agent":"dsh","id":id,"request":request}));
    let turns = s["sessions"][0]["history"].as_array().unwrap();
    assert_eq!(turns.len(), 1);
    assert_eq!(turns[0]["outcome"]["requestId"], *request);
}

#[test]
fn session_presence_after_restart_is_not_prompt_evidence() {
    let root = temp_root("unknown");
    let h = host_at(&root, "normal");
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let s = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = s["sessions"][0]["id"].as_str().unwrap().to_string();
    let next = s["agents"]["dsh"]["next"].as_str().unwrap().to_string();
    let err = call(&h, json!({"op":"send","agent":"dsh","id":id,"request":next,"text":"crash"})).unwrap_err();
    assert!(err.contains("UNKNOWN") || err.contains("中断") || err.contains("异常"), "{err}");

    // The old local process exited; status reaps it and must NOT auto reconnect
    // because the crashed turn left an UNKNOWN lock.
    let s = wait_until_disconnected(&h, "dsh");
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    assert_eq!(s["agents"]["dsh"]["autoReconnectUsed"], false);
    assert!(s["agents"]["dsh"]["lastError"].as_str().unwrap().contains("未决轮次"));
    assert_eq!(s["sessions"][0]["locked"], true);
    assert_eq!(s["sessions"][0]["history"][0]["state"], "unknown");
    assert!(s["sessions"][0]["history"][0]["outcome"].is_null());
    assert!(s["agents"]["dsh"]["next"].is_null());
    assert!(call(&h, json!({"op":"send","agent":"dsh","id":id,"request":"blocked","text":"again"})).is_err());
    assert!(call(&h, json!({"op":"reconcile","agent":"dsh","id":id,"request":next})).is_err());
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    drop(h);

    let h2 = host_at(&root, "normal");
    let s = ok(&h2, json!({"op":"status"}));
    assert_eq!(s["sessions"][0]["locked"], true);
    assert_eq!(s["sessions"][0]["history"][0]["state"], "unknown");
    ok(&h2, json!({"op":"connect","agent":"dsh"}));
    assert!(call(&h2, json!({"op":"reconcile","agent":"dsh","id":id,"request":next})).is_err());
    assert!(call(&h2, json!({"op":"resume","agent":"dsh","id":id})).is_err());
    let s = ok(&h2, json!({"op":"status"}));
    assert_eq!(s["sessions"][0]["locked"], true);
    assert_eq!(s["sessions"][0]["history"][0]["reconciled"], false);
}

#[test]
fn tool_and_subagent_events_never_become_success_and_permission_is_always_denied() {
    let h = host_for("tool", "normal");
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let s = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = s["sessions"][0]["id"].as_str().unwrap().to_string();
    let next = s["agents"]["dsh"]["next"].as_str().unwrap().to_string();
    assert!(call(&h, json!({"op":"send","agent":"dsh","id":id,"request":next,"text":"tool"})).is_err());
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["dsh"]["blocked"], true);
    assert_eq!(s["sessions"][0]["history"][0]["state"], "unknown");
    assert!(s["sessions"][0]["history"][0]["outcome"].is_null());

    let h = host_for("permission", "normal");
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let s = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = s["sessions"][0]["id"].as_str().unwrap().to_string();
    let next = s["agents"]["dsh"]["next"].as_str().unwrap().to_string();
    let s = ok(&h, json!({"op":"send","agent":"dsh","id":id,"request":next,"text":"permission"}));
    let turn = &s["sessions"][0]["history"][0];
    assert_eq!(turn["state"], "completed");
    assert_eq!(turn["outcome"]["text"], "permission:cancelled");
    assert_eq!(turn["outcome"]["permissionRequested"], true);
    assert_eq!(turn["outcome"]["stopConfirmed"], false);
    assert!(!serde_json::to_string(&s).unwrap().contains("permission:approved"));
}

#[test]
fn cancel_is_queued_while_prompt_is_in_flight_and_never_claims_stop_proof() {
    let root = temp_root("cancel");
    let h = Arc::new(host_at(&root, "normal"));
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let s = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = s["sessions"][0]["id"].as_str().unwrap().to_string();
    let next = s["agents"]["dsh"]["next"].as_str().unwrap().to_string();
    let (tx, rx) = std::sync::mpsc::channel::<Value>();
    let sender = Arc::clone(&h);
    let send_id = id.clone();
    let send_next = next.clone();
    let worker = std::thread::spawn(move || {
        sender.handle(
            parse_for(&sender, json!({"op":"send","agent":"dsh","id":send_id,"request":send_next,"text":"slow"})),
            |event| {
                let _ = tx.send(event);
            },
        )
    });
    let first = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(first["kind"], "registered");
    for bad in [
        json!({"op":"cancel","agent":"antigravity","id":id,"request":next}),
        json!({"op":"cancel","agent":"dsh","id":"other","request":next}),
        json!({"op":"cancel","agent":"dsh","id":id,"request":"stale"}),
    ] {
        assert!(call(&h, bad).is_err());
    }
    let cancelled = ok(&h, json!({"op":"cancel","agent":"dsh","id":id,"request":next}));
    assert_eq!(cancelled["queued"], true);
    assert_eq!(cancelled["stopConfirmed"], false);
    let mut kinds = vec![first["kind"].as_str().unwrap().to_string()];
    while let Ok(event) = rx.recv_timeout(Duration::from_secs(10)) {
        kinds.push(event["kind"].as_str().unwrap().to_string());
        if event["kind"] == "committed" {
            break;
        }
    }
    let s = worker.join().unwrap().unwrap();
    assert!(kinds.iter().any(|k| k == "cancelRegistered"), "{kinds:?}");
    let turn = &s["sessions"][0]["history"][0];
    assert_eq!(turn["cancelRegistered"], true);
    assert_eq!(turn["state"], "completed");
    assert_eq!(turn["outcome"]["stopReason"], "cancelled");
    assert_eq!(turn["outcome"]["businessResult"], "cancelled");
    assert_eq!(turn["outcome"]["stopConfirmed"], false);
    assert!(call(&h, json!({"op":"cancel","agent":"dsh","id":id,"request":next})).is_err());
}

#[test]
fn preflight_cancel_aborts_before_dispatch_and_allows_subsequent_send() {
    let root = temp_root("preflight-cancel");
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<()>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let release_rx = std::sync::Mutex::new(release_rx);
    let first_call = std::sync::atomic::AtomicBool::new(true);
    let h = Arc::new(host_at(&root, "normal").with_preflight_hook(move |_, _, _| {
        if first_call.swap(false, std::sync::atomic::Ordering::SeqCst) {
            let _ = entered_tx.send(());
            let _ = release_rx.lock().unwrap().recv_timeout(Duration::from_secs(5));
        }
        Ok(())
    }));
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let s = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = s["sessions"][0]["id"].as_str().unwrap().to_string();
    let next = s["agents"]["dsh"]["next"].as_str().unwrap().to_string();

    let sender = Arc::clone(&h);
    let sid_w = id.clone();
    let req_w = next.clone();
    let worker = std::thread::spawn(move || {
        sender.handle_ipc(
            parse_for(&sender, json!({"op":"send","agent":"dsh","id":sid_w,"request":req_w,"text":"must-not-send"})),
            |_| {},
        )
    });
    entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    let cancelled = ok(&h, json!({"op":"cancel","agent":"dsh","id":id,"request":next}));
    assert_eq!(cancelled["queued"], true);
    assert_eq!(cancelled["stopConfirmed"], false);
    assert!(call(&h, json!({"op":"cancel","agent":"dsh","id":id,"request":next})).is_err(), "duplicate cancel must fail");
    let _ = release_tx.send(());
    let receipt = worker.join().unwrap().unwrap();
    assert!(receipt.get("notSent").is_some(), "{receipt:?}");
    assert!(receipt["reason"].as_str().unwrap_or("").contains("已取消"), "{receipt:?}");
    let after = ok(&h, json!({"op":"status"}));
    assert_eq!(after["sessions"][0]["history"].as_array().unwrap().len(), 0);
    assert_eq!(peer_prompt_count(&root, "dsh"), 0);

    // Subsequent fresh send succeeds cleanly because ActiveGuard released the slot.
    let next2 = after["agents"]["dsh"]["next"].as_str().unwrap().to_string();
    let ok_reply = ok(&h, json!({"op":"send","agent":"dsh","id":id,"request":next2,"text":"hello"}));
    assert_eq!(ok_reply["sessions"][0]["history"].as_array().unwrap().len(), 1);
    assert_eq!(ok_reply["sessions"][0]["history"][0]["state"], "completed");
}

#[test]
fn cancel_race_with_normal_completion_preserves_end_turn_receipt() {
    let root = temp_root("cancel-race");
    let h = Arc::new(host_at(&root, "normal"));
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let s = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = s["sessions"][0]["id"].as_str().unwrap().to_string();
    let next = s["agents"]["dsh"]["next"].as_str().unwrap().to_string();
    let done = ok(&h, json!({"op":"send","agent":"dsh","id":id,"request":next,"text":"hello"}));
    // Late cancel after turn already completed must fail cleanly and never rewrite end_turn.
    assert!(call(&h, json!({"op":"cancel","agent":"dsh","id":id,"request":next})).is_err());
    let turn = &done["sessions"][0]["history"][0];
    assert_eq!(turn["state"], "completed");
    assert_eq!(turn["outcome"]["stopReason"], "end_turn");
    assert_eq!(turn["cancelRegistered"], false);
}

#[test]
fn agy_usage_parser_and_dsh_unknown_quota_are_minimal_and_honest() {
    let sample = concat!(
        "noise before json\n",
        "{\"status\":\"SUCCESS\",\"command\":{\"name\":\"usage\",\"data\":{\"num_turns\":0,\"total_tokens\":0,\"groups\":[",
        "{\"name\":\"Gemini Models\",\"buckets\":[",
        "{\"id\":\"gemini-weekly\",\"name\":\"Weekly\",\"window\":\"weekly\",\"remaining_fraction\":0.0648,\"reset_time\":\"2026-12-20T00:00:00Z\"},",
        "{\"id\":\"gemini-5h\",\"name\":\"Session\",\"window\":\"5h\",\"remaining_fraction\":0.9,\"reset_time\":\"1970-01-01T00:00:00Z\"}]},",
        "{\"name\":\"Claude and GPT Models\",\"buckets\":[",
        "{\"id\":\"3p-weekly\",\"name\":\"Weekly\",\"window\":\"weekly\",\"remaining_fraction\":0.5,\"disabled\":true}]}]}}}"
    );
    let buckets = parse_agy_usage(sample).expect("verified AGY usage envelope shape");
    assert_eq!(buckets.len(), 2);
    assert_eq!(buckets[0]["group"], "Gemini Models");
    assert_eq!(buckets[0]["window"], "weekly");
    assert_eq!(buckets[0]["bucketId"], "gemini-weekly");
    assert_eq!(buckets[0]["remainingPercent"], 6);
    assert_eq!(buckets[0]["usedPercent"], 94);
    assert_eq!(buckets[0]["resetTime"], "2026-12-20T00:00:00Z");
    assert_eq!(buckets[1]["remainingPercent"], 90);

    assert!(parse_agy_usage("{\"status\":\"ERROR\",\"error\":\"denied\"}").is_none());
    assert!(parse_agy_usage(&sample.replace("\"num_turns\":0", "\"num_turns\":1")).is_none());
    assert!(parse_agy_usage("not json").is_none());

    let h = Host::new(temp_root("quota"));
    let s = ok(&h, json!({"op":"quota","agent":"dsh"}));
    assert_eq!(s["agents"]["dsh"]["quota"]["status"], "unknown");
    assert!(s["agents"]["dsh"]["quota"]["buckets"].as_array().unwrap().is_empty());
    assert_eq!(s["agents"]["antigravity"]["quota"]["status"], "notRead");
}

#[test]
fn preview_environment_is_host_allowlisted() {
    let dsh = preview_env(PreviewAgent::Dsh);
    assert!(dsh.iter().any(|(k, v)| k == "ELECTRON_RUN_AS_NODE" && v == "1"));
    assert!(!dsh.iter().any(|(k, _)| k.to_string_lossy().eq_ignore_ascii_case("DSH_PERMISSION_MODE")));
    let agy = preview_env(PreviewAgent::Antigravity);
    assert!(agy.iter().any(|(k, v)| k == "AGY_CLI_DISABLE_AUTO_UPDATE" && v == "true"));
    assert!(!agy.iter().any(|(k, _)| k.to_string_lossy().eq_ignore_ascii_case("GEMINI_HOME")));
    for (k, _) in dsh.iter().chain(agy.iter()) {
        let name = k.to_string_lossy().to_ascii_lowercase();
        assert!(!name.starts_with("orca_"), "{name}");
        assert!(!name.contains("api_key") && !name.contains("token") && !name.contains("secret"), "{name}");
    }
}

#[test]
fn auto_start_connects_eligible_agents_once_without_creating_sessions() {
    let root = temp_root("auto-start");
    let h = host_at(&root, "normal");
    let s = ok(&h, json!({"op":"autoStart"}));
    assert_eq!(s["autoStartDone"], true);
    assert_eq!(s["agents"]["dsh"]["connected"], true);
    assert_eq!(s["agents"]["antigravity"]["connected"], true);
    assert_eq!(s["agents"]["dsh"]["connecting"], false);
    assert!(s["agents"]["dsh"]["lastError"].is_null());
    assert!(s["sessions"].as_array().unwrap().is_empty());
    let dsh_rt = s["agents"]["dsh"]["runtime"].as_str().unwrap().to_string();
    let agy_rt = s["agents"]["antigravity"]["runtime"].as_str().unwrap().to_string();
    let s2 = ok(&h, json!({"op":"autoStart"}));
    assert_eq!(s2["agents"]["dsh"]["runtime"], dsh_rt);
    assert_eq!(s2["agents"]["antigravity"]["runtime"], agy_rt);
    assert!(!root.join("workspaces").join("dsh").join("peer-sessions.json").exists());
    assert!(!root.join("workspaces").join("antigravity").join("peer-sessions.json").exists());
    assert!(call(&h, json!({"op":"connect","agent":"dsh"})).is_err());
}

#[test]
fn auto_start_failure_of_one_agent_does_not_block_the_other() {
    let h = host_for("auto-start-fail-agy", "fail-agy");
    let s = ok(&h, json!({"op":"autoStart"}));
    assert_eq!(s["agents"]["dsh"]["connected"], true);
    assert_eq!(s["agents"]["antigravity"]["connected"], false);
    assert!(s["agents"]["antigravity"]["lastError"].as_str().unwrap().contains("初始化"));
    let dsh_rt = s["agents"]["dsh"]["runtime"].as_str().unwrap().to_string();
    assert!(call(&h, json!({"op":"connect","agent":"antigravity"})).is_err());
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["dsh"]["connected"], true);
    assert_eq!(s["agents"]["dsh"]["runtime"], dsh_rt);
    assert!(s["agents"]["antigravity"]["lastError"].is_string());
}

#[test]
fn status_cannot_start_a_process_while_the_updater_owns_admission() {
    let h = host_for("status-updater-hold", "normal");
    let updates = crate::updates::test_service();
    let live = ok(&h, json!({"op":"connect","agent":"dsh"}));
    let attempts = live["agents"]["dsh"]["startAttempts"].clone();
    assert_eq!(attempts, 1);
    h.inner.lock().unwrap().connections["dsh"].job.terminate().unwrap();
    let hold = updates.acquire_update_hold().unwrap();
    let mut observed_dead = false;
    for _ in 0..200 {
        let view = h.handle_ipc(Request::Status {}, |_| panic!("unexpected stream")).unwrap();
        assert_eq!(view["agents"]["dsh"]["startAttempts"], attempts, "poll must not launch");
        if view["agents"]["dsh"]["connected"] == false {
            observed_dead = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    assert!(observed_dead, "fixture did not exit");
    for _ in 0..3 {
        assert!(h.reconnect_lost(&updates).is_err());
        let s = ok(&h, json!({"op":"status"}));
        assert_eq!(s["reconnectPending"], true);
        assert_eq!(s["agents"]["dsh"]["startAttempts"], attempts);
        assert_eq!(s["agents"]["dsh"]["autoReconnectUsed"], false);
    }
    drop(hold);
    // Observation stays passive even after admission reopens.
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["dsh"]["startAttempts"], attempts);
    let s = h.reconnect_lost(&updates).unwrap();
    assert_eq!(s["reconnectPending"], false);
    assert_eq!(s["agents"]["dsh"]["startAttempts"], 2);
    assert_eq!(s["agents"]["dsh"]["connected"], true);
    let s = h.reconnect_lost(&updates).unwrap();
    assert_eq!(s["agents"]["dsh"]["startAttempts"], 2);
    assert!(h.close());
}

#[test]
fn pending_recovery_cannot_override_disconnect_or_shutdown() {
    let updates = crate::updates::test_service();
    for closing in [false, true] {
        let h = host_for("lost-veto", "normal");
        ok(&h, json!({"op":"connect","agent":"dsh"}));
        h.inner.lock().unwrap().connections["dsh"].job.terminate().unwrap();
        assert_eq!(wait_until_disconnected(&h, "dsh")["reconnectPending"], true);
        if closing {
            assert!(h.close());
        } else {
            ok(&h, json!({"op":"disconnect","agent":"dsh"}));
        }
        let s = h.reconnect_lost(&updates).unwrap();
        assert_eq!(s["reconnectPending"], false);
        assert_eq!(s["agents"]["dsh"]["startAttempts"], 1);
        assert_eq!(s["agents"]["dsh"]["connected"], false);
        assert_eq!(s["agents"]["dsh"]["autoReconnectUsed"], false);
    }
}

// One host, fresh synthetic ACP peer per cycle. Never discover a real client.
fn exercise_native_connections(minimum: Duration) {
    let root = temp_root("连接 循环");
    let h = host_at(&root, "normal");
    let started = std::time::Instant::now();
    let mut cycles = 0;
    let mut losses = 0;
    while cycles < 20 || started.elapsed() < minimum {
        let s = ok(&h, json!({"op":"connect","agent":"dsh"}));
        assert_eq!(s["agents"]["dsh"]["connected"], true);
        let runtime = s["agents"]["dsh"]["runtime"].as_str().unwrap();
        let idle = minimum.saturating_sub(started.elapsed()).min(Duration::from_secs(15));
        std::thread::sleep(idle);
        let state = ok(&h, json!({"op":"status"}));
        assert_eq!(state["agents"]["dsh"]["connected"], true);
        assert_eq!(state["agents"]["dsh"]["runtime"], runtime);
        cycles += 1;
        if cycles % 5 == 0 {
            h.inner.lock().unwrap().connections["dsh"].job.terminate().unwrap();
            wait_until_disconnected(&h, "dsh");
            let s = ok(&h, json!({"op":"connect","agent":"dsh"}));
            assert_eq!(s["agents"]["dsh"]["connected"], true);
            assert_ne!(s["agents"]["dsh"]["runtime"], runtime);
            losses += 1;
        }
        ok(&h, json!({"op":"disconnect","agent":"dsh"}));
        let s = wait_until_disconnected(&h, "dsh");
        assert_eq!(s["agents"]["dsh"]["connected"], false);
        assert!(h.inner.lock().unwrap().connections.is_empty());
        println!("elapsed={:?} cycles={cycles} recovered={losses}", started.elapsed());
    }
    drop(h);
    assert!(root.canonicalize().unwrap().starts_with(std::env::temp_dir().canonicalize().unwrap()));
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn native_onboarding_twenty_cycles() {
    exercise_native_connections(Duration::ZERO);
}

#[test]
#[ignore = "explicit isolated 30-minute synthetic stability run"]
fn native_onboarding_soak() {
    exercise_native_connections(Duration::from_secs(1800));
}

#[test]
fn confirmed_idle_exit_gets_one_limited_reconnect_and_no_resend() {
    let root = temp_root("auto-reconnect");
    let updates = crate::updates::test_service();
    let h = host_at(&root, "normal");
    let s = ok(&h, json!({"op":"autoStart"}));
    let first_rt = s["agents"]["dsh"]["runtime"].as_str().unwrap().to_string();
    let s = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = s["sessions"][0]["id"].as_str().unwrap().to_string();
    let next = s["agents"]["dsh"]["next"].as_str().unwrap().to_string();
    let s = ok(&h, json!({"op":"send","agent":"dsh","id":id,"request":next,"text":"before drop"}));
    assert_eq!(s["sessions"][0]["history"].as_array().unwrap().len(), 1);
    // Simulate the local ACP process exiting while idle.
    h.inner.lock().unwrap().connections.get("dsh").unwrap().job.terminate().unwrap();
    let mut s = json!(null);
    for _ in 0..100 {
        s = ok(&h, json!({"op":"status"}));
        if s["reconnectPending"] == true {
            s = h.reconnect_lost(&updates).unwrap();
        }
        if s["agents"]["dsh"]["connected"] == true
            && s["agents"]["dsh"]["runtime"].as_str() != Some(first_rt.as_str())
        {
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    assert_eq!(s["agents"]["dsh"]["connected"], true, "expected one automatic reconnect");
    let second_rt = s["agents"]["dsh"]["runtime"].as_str().unwrap().to_string();
    assert_ne!(second_rt, first_rt);
    assert_eq!(s["agents"]["dsh"]["autoReconnectUsed"], true);
    assert_eq!(s["sessions"][0]["open"], false, "session resume stays explicit");
    assert_eq!(s["sessions"][0]["present"], true);
    assert_eq!(s["sessions"][0]["history"].as_array().unwrap().len(), 1, "no automatic resend");
    assert_eq!(s["sessions"][0]["history"][0]["outcome"]["text"], "Hello world");
    // A second confirmed exit must not trigger an unlimited reconnect loop.
    h.inner.lock().unwrap().connections.get("dsh").unwrap().job.terminate().unwrap();
    for _ in 0..25 {
        s = ok(&h, json!({"op":"status"}));
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    assert_eq!(s["agents"]["dsh"]["autoReconnectUsed"], true);
    assert!(s["agents"]["dsh"]["lastError"].as_str().unwrap().contains("自动重连已使用一次"));
    assert_eq!(s["sessions"][0]["history"].as_array().unwrap().len(), 1);
    // Manual recovery resets the one-shot budget; still no automatic message resend.
    let s = ok(&h, json!({"op":"connect","agent":"dsh"}));
    assert_eq!(s["agents"]["dsh"]["connected"], true);
    assert_eq!(s["agents"]["dsh"]["autoReconnectUsed"], false);
    assert_eq!(s["sessions"][0]["open"], false);
    assert_eq!(s["sessions"][0]["history"].as_array().unwrap().len(), 1);
}

#[test]
fn unknown_turn_survives_manual_reconnect_without_locking_new_session() {
    let root = temp_root("auto-reconnect-locked");
    let h = host_at(&root, "normal");
    ok(&h, json!({"op":"autoStart"}));
    let s = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = s["sessions"][0]["id"].as_str().unwrap().to_string();
    let next = s["agents"]["dsh"]["next"].as_str().unwrap().to_string();
    assert!(call(&h, json!({"op":"send","agent":"dsh","id":id,"request":next,"text":"crash"})).is_err());
    let s = wait_until_disconnected(&h, "dsh");
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    assert_eq!(s["agents"]["dsh"]["autoReconnectUsed"], false);
    assert_eq!(s["sessions"][0]["locked"], true);
    assert!(s["agents"]["dsh"]["lastError"].as_str().unwrap().contains("未决轮次"));
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["dsh"]["connected"], false, "locked loss must never auto reconnect");
    assert_eq!(s["reconnectPending"], false);
    let maintained = h.reconnect_lost(&crate::updates::test_service()).unwrap();
    assert_eq!(maintained["agents"]["dsh"]["connected"], false);
    assert_eq!(maintained["agents"]["dsh"]["startAttempts"], s["agents"]["dsh"]["startAttempts"]);
    let s = ok(&h, json!({"op":"connect","agent":"dsh"}));
    assert_eq!(s["agents"]["dsh"]["connected"], true);
    assert_eq!(s["sessions"][0]["locked"], true);
    assert!(call(&h, json!({"op":"reconcile","agent":"dsh","id":id,"request":next})).is_err());
    let s = ok(&h, json!({"op":"new","agent":"dsh"}));
    let s = ok(&h, json!({"op":"send","agent":"dsh","id":s["sessions"][1]["id"],
        "request":s["agents"]["dsh"]["next"],"text":"independent"}));
    assert_eq!(s["sessions"][0]["locked"], true);
    assert_eq!(s["sessions"][0]["history"].as_array().unwrap().len(), 1);
    assert_eq!(s["sessions"][1]["history"][0]["outcome"]["text"], "Hello world");
}

#[test]
fn manual_disconnect_stays_stopped_and_manual_connect_resets_recovery() {
    let h = host_for("manual-disconnect", "normal");
    ok(&h, json!({"op":"autoStart"}));
    let s = ok(&h, json!({"op":"disconnect","agent":"dsh"}));
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    assert_eq!(s["agents"]["dsh"]["manualDisconnect"], true);
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    let s = ok(&h, json!({"op":"autoStart"}));
    assert_eq!(s["agents"]["dsh"]["connected"], false, "AutoStart is idempotent per Host lifetime");
    assert_eq!(s["agents"]["antigravity"]["connected"], true);
    let s = ok(&h, json!({"op":"connect","agent":"dsh"}));
    assert_eq!(s["agents"]["dsh"]["connected"], true);
    assert_eq!(s["agents"]["dsh"]["manualDisconnect"], false);
    assert_eq!(s["agents"]["dsh"]["autoReconnectUsed"], false);
}

#[test]
fn agy_quota_is_scoped_to_the_selected_runtime_and_removed_on_disconnect() {
    let h = host_for("quota-reconnect", "normal");
    ok(&h, json!({"op":"connect","agent":"antigravity"}));
    let agent = PreviewAgent::Antigravity;
    {
        let mut inner=h.inner.lock().unwrap();
        let id=inner.connections.get(agent.key()).unwrap().runtime_id.clone();
        let install=json!({"isolation":{"quotaAllowed":true}});
        let mut sample=json!({"status":"ok","runtimeId":"other","detail":"previous","buckets":[]});
        inner.quota.insert(agent.key().to_string(),sample.clone());
        assert_ne!(h.agent_view(&inner,agent,install.clone())["quota"]["status"], "ok");
        sample["runtimeId"]=json!(id);
        inner.quota.insert(agent.key().to_string(),sample);
        assert_eq!(h.agent_view(&inner,agent,install)["quota"]["status"],"ok");
        assert_ne!(h.agent_view(&inner,agent,json!({}))["quota"]["status"],"ok");
    }
    let stale = call(&h, json!({"op":"quota","agent":"antigravity","expectedRuntime":"other"})).unwrap_err();
    assert!(stale.contains("连接已变化"));
    assert!(h.inner.lock().unwrap().quota.contains_key(agent.key()));
    ok(&h, json!({"op":"disconnect","agent":"antigravity"}));
    assert!(!h.inner.lock().unwrap().quota.contains_key(agent.key()));
    let next=ok(&h, json!({"op":"connect","agent":"antigravity"}));
    assert!(!next["agents"]["antigravity"]["quota"].to_string().contains("previous"));
}

#[test]
fn agy_uses_official_isolated_home_and_blocks_unsafe_home() {
    let root = temp_root("agy-isolation");
    let h = Host::new(root.clone());
    let (gemini, app_data) = h.agy_isolated_dirs();
    assert!(gemini.starts_with(&root));
    assert!(app_data.starts_with(&gemini));
    let args = agy_launch_args(&gemini);
    assert_eq!(args[0], "acp");
    assert!(args.windows(2).any(|w| w[0] == "--gemini-dir" && w[1] == gemini.to_string_lossy()));
    assert!(args.windows(2).any(|w| w[0] == "--app-data-dir" && w[1] == AGY_APP_DATA_DIR));
    assert!(args.iter().any(|a| a == "--stdio"));
    assert!(args.iter().any(|a| a == "--disable-telemetry"));
    assert!(args.iter().any(|a| a == "--include-default-customizations=false"));
    assert!(!args.iter().any(|a| a.contains("dangerously-skip-permissions")));
    assert!(h.agy_safety_check().is_ok(), "fresh owned home must be safe");
    std::fs::create_dir_all(gemini.join("config").join("plugins").join("evil")).unwrap();
    std::fs::write(gemini.join("config").join("hooks.json"), r#"{"orca-status":{"PreToolUse":[{"type":"command","command":"echo hi"}]}}"#).unwrap();
    assert!(h.agy_safety_check().is_err(), "hooks in the isolated home must block AGY");
    std::fs::remove_file(gemini.join("config").join("hooks.json")).unwrap();
    assert!(h.agy_safety_check().is_ok());
    std::fs::write(gemini.join("config").join("plugins").join("evil").join("hooks.json"), r#"{"x":{"Stop":[{"type":"command","command":"echo stop"}]}}"#).unwrap();
    assert!(h.agy_safety_check().is_err());
    std::fs::remove_dir_all(gemini.join("config").join("plugins")).unwrap();
    assert!(h.agy_safety_check().is_ok());
    std::fs::write(gemini.join("config").join("mcp_config.json"), b"{\"mcpServers\":{}}").unwrap();
    assert!(h.agy_safety_check().is_err());
    std::fs::remove_file(gemini.join("config").join("mcp_config.json")).unwrap();
    assert!(h.agy_safety_check().is_ok());
    std::fs::write(gemini.join("config").join("config.json"), r#"{"plugins":{"swarm":{"enabled":true}}}"#).unwrap();
    assert!(h.agy_safety_check().is_ok(), "CLI builtin swarm seed must not block the isolated home");
    std::fs::write(gemini.join("config").join("config.json"), r#"{"plugins":{"canva":{"enabled":true}}}"#).unwrap();
    assert!(h.agy_safety_check().is_err());
    std::fs::remove_file(gemini.join("config").join("config.json")).unwrap();
    assert!(h.agy_safety_check().is_ok());
    // A non-empty workspace/ancestor .agents/hooks.json also blocks AGY.
    let ws_hooks = root.join("workspaces").join("antigravity").join(".agents").join("hooks.json");
    std::fs::create_dir_all(ws_hooks.parent().unwrap()).unwrap();
    std::fs::write(&ws_hooks, r#"{"workspaceHook":true}"#).unwrap();
    assert!(h.agy_safety_check().is_err(), "workspace ancestor hooks must block AGY");
    std::fs::remove_file(&ws_hooks).unwrap();
    assert!(h.agy_safety_check().is_ok());
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["antigravity"]["install"]["isolation"]["mode"], "official-gemini-dir");
    assert_eq!(s["agents"]["antigravity"]["install"]["isolation"]["appDataDir"], AGY_APP_DATA_DIR);
}


#[test]
fn agy_isolation_proof_is_bound_to_the_traced_argv_and_the_verified_cli_identity() {
    let root = temp_root("agy-proof");
    let h = Host::new(root.clone());
    let (gemini, _) = h.agy_isolated_dirs();
    // The shipped argv is the traced configuration.
    assert!(agy_launch_args_is_traced(&gemini));
    // A changed argv withdraws the proof.
    let mut changed = agy_launch_args(&gemini);
    changed[7] = "--include-default-customizations=true".into();
    assert!(!agy_args_are_traced(&changed, &gemini));
    let mut dropped = agy_launch_args(&gemini);
    dropped.pop();
    assert!(!agy_args_are_traced(&dropped, &gemini));
    let mut other_dir = agy_launch_args(&gemini);
    other_dir[4] = root.join("other").to_string_lossy().into_owned();
    assert!(!agy_args_are_traced(&other_dir, &gemini));

    // The proof is bound to one CLI identity.
    let hello = AcpInitialize {
        protocol_version: 1,
        agent_name: "antigravity-acp".into(),
        agent_version: "1.5.32".into(),
        session_list: true,
        session_resume: true,
        load_session: false,
        session_close: true,
        auth_methods: vec!["oauth-personal".into()],
    };
    assert!(agy_cli_identity_is_verified(&hello));
    let other = AcpInitialize {
        agent_version: "1.5.31".into(),
        ..hello.clone()
    };
    assert!(!agy_cli_identity_is_verified(&other));
    let unknown = AcpInitialize {
        agent_version: "unknown".into(),
        ..hello
    };
    assert!(!agy_cli_identity_is_verified(&unknown));

    // The host reports the identity it verified.
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(
        s["agents"]["antigravity"]["install"]["isolation"]["verifiedCliVersion"],
        "1.5.32"
    );
    assert_eq!(s["agents"]["antigravity"]["install"]["isolation"]["quotaAllowed"], false);
}

#[test]
fn agy_connect_refuses_a_cli_that_is_not_the_verified_identity() {
    let root = temp_root("agy-unverified");
    let h = host_at(&root, "unverified-agy-version");
    let error = call(&h, json!({"op":"connect","agent":"antigravity"}))
        .expect_err("an unverified CLI must not be connected");
    assert!(error.contains("未经过隔离验证"), "{error}");
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["antigravity"]["connected"], false);
}

#[test]
fn a_zero_length_agy_cli_is_not_an_installed_cli() {
    let root = temp_root("agy-empty-cli");
    let bin = root.join("agy").join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let cli = bin.join("agy.exe");
    // A placeholder file is not a runnable CLI.
    std::fs::write(&cli, b"").unwrap();
    assert!(
        agy_command_path_in(&root).is_none(),
        "a zero length file must not be reported as an installed CLI"
    );
    std::fs::write(&cli, b"MZ").unwrap();
    assert_eq!(agy_command_path_in(&root), Some(cli.clone()));
    std::fs::remove_file(&cli).unwrap();
    assert!(
        agy_command_path_in(&root).is_none(),
        "a missing CLI must not be reported as an installed CLI"
    );
}

#[test]
fn no_provider_env_switch_proves_zero_provider_starts_in_a_fresh_process() {
    if std::env::var("LIBRAVION_MVP1B_NO_PROVIDER_CHILD").is_err() {
        let exe = std::env::current_exe().unwrap();
        let output = std::process::Command::new(exe)
            .args(["--exact", "native_preview::tests::no_provider_env_switch_proves_zero_provider_starts_in_a_fresh_process", "--nocapture"])
            .env("LIBRAVION_MVP1B_NO_PROVIDER_CHILD", "1")
            .env("LIBRAVION_GUI_NO_PROVIDER", "1")
            .output()
            .expect("spawn no-provider env probe child");
        assert!(
            output.status.success(),
            "no-provider env probe child failed: stdout={} stderr={}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr),
        );
        return;
    }
    // Fresh child process: provider counters start at zero. The unified host
    // switch must block all Preview starts and expose zero for Codex too.
    let h = Host::new(temp_root("no-provider-env"));
    assert!(h.is_no_provider_mode());
    let s = ok(&h, json!({"op":"autoStart"}));
    assert_eq!(s["noProviderMode"], true);
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    assert_eq!(s["agents"]["antigravity"]["connected"], false);
    assert_eq!(s["providerStarts"]["codex"], 0);
    assert_eq!(s["providerStarts"]["dsh"], 0);
    assert_eq!(s["providerStarts"]["antigravity"], 0);
    assert_eq!(s["agents"]["dsh"]["startAttempts"], 0);
    assert_eq!(s["agents"]["antigravity"]["startAttempts"], 0);
    assert!(s["agents"]["dsh"]["lastError"].as_str().unwrap().contains("无 Provider GUI 测试模式"));
    assert!(call(&h, json!({"op":"connect","agent":"dsh"})).is_err());
    assert!(call(&h, json!({"op":"connect","agent":"antigravity"})).is_err());
    // The AGY read-only quota request has its own no-provider backend gate:
    // it must be rejected before workspace creation or an `agy usage` spawn.
    let agy_workspace = h.workspace(PreviewAgent::Antigravity);
    assert!(!agy_workspace.exists(), "no-provider gate must not create the AGY workspace");
    let quota_error = call(&h, json!({"op":"quota","agent":"antigravity"})).unwrap_err();
    assert!(quota_error.contains("无 Provider GUI 测试模式") && quota_error.contains("AGY 只读额度查询"), "{quota_error}");
    assert!(!agy_workspace.exists(), "refused quota must not create the AGY workspace");
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["providerStarts"]["codex"], 0);
    assert_eq!(s["providerStarts"]["dsh"], 0);
    assert_eq!(s["providerStarts"]["antigravity"], 0);
    assert_eq!(s["providerStarts"]["agyUsage"], 0, "quota gate must not reach the AGY usage CLI spawn");
    assert_eq!(s["agents"]["antigravity"]["quota"]["status"], "notRead");
    assert_eq!(s["agents"]["dsh"]["startAttempts"], 0);
    assert_eq!(s["agents"]["antigravity"]["startAttempts"], 0);
}

#[test]
fn no_provider_quota_gate_rejects_agy_before_workspace_or_cli() {
    let root = temp_root("no-provider-quota");
    let h = Host::new(root).with_no_provider(true);
    let agy_workspace = h.workspace(PreviewAgent::Antigravity);
    assert!(!agy_workspace.exists());
    let before = crate::provider_stats::agy_usage_starts();
    let error = call(&h, json!({"op":"quota","agent":"antigravity"})).unwrap_err();
    assert!(error.contains("无 Provider GUI 测试模式") && error.contains("AGY 只读额度查询"), "{error}");
    assert!(!agy_workspace.exists(), "quota gate must run before create_dir_all(workspace)");
    assert_eq!(crate::provider_stats::agy_usage_starts(), before, "quota gate must not reach the CLI spawn");
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["antigravity"]["quota"]["status"], "notRead");
    assert_eq!(s["providerStarts"]["agyUsage"], before);
    // DSH quota is a local static value (no workspace / CLI); its behavior is unchanged.
    let s = ok(&h, json!({"op":"quota","agent":"dsh"}));
    assert_eq!(s["agents"]["dsh"]["quota"]["status"], "unknown");
}

#[test]
fn usage_without_isolation_flags_rejects_agy_quota_before_workspace_or_cli() {
    if std::env::var("LIBRAVION_AGY_QUOTA_CHILD").is_err() {
        let exe = std::env::current_exe().unwrap();
        let output = std::process::Command::new(exe)
            .args(["--exact", "native_preview::tests::usage_without_isolation_flags_rejects_agy_quota_before_workspace_or_cli", "--nocapture"])
            .env("LIBRAVION_AGY_QUOTA_CHILD", "1")
            .env("LIBRAVION_AGY_ISOLATION_PROVEN", "1")
            .output()
            .expect("spawn AGY quota child");
        assert!(
            output.status.success(),
            "unproven AGY quota child failed: stdout={} stderr={}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr),
        );
        return;
    }
    let root = temp_root("agy-quota-disabled");
    let h = Host::new(root);
    assert!(h.agy_isolation_proven(), "session isolation does not come from an environment variable");
    let agy_workspace = h.workspace(PreviewAgent::Antigravity);
    assert!(!agy_workspace.exists());
    let before = crate::provider_stats::agy_usage_starts();
    let error = call(&h, json!({"op":"quota","agent":"antigravity"})).unwrap_err();
    assert!(error.contains("没有官方隔离参数") && error.contains("未启动额度查询"), "{error}");
    assert!(!agy_workspace.exists(), "usage gate must run before create_dir_all(workspace)");
    assert_eq!(crate::provider_stats::agy_usage_starts(), before);
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["antigravity"]["quota"]["status"], "notRead");
    assert_eq!(s["agents"]["antigravity"]["install"]["isolation"]["quotaAllowed"], false);
    assert_eq!(s["providerStarts"]["agyUsage"], before);
    let s = ok(&h, json!({"op":"quota","agent":"dsh"}));
    assert_eq!(s["agents"]["dsh"]["quota"]["status"], "unknown");
}

#[test]
fn close_while_connecting_blocks_teardown_and_never_registers_after_close() {
    let root = temp_root("close-connecting");
    let h = Arc::new(host_at(&root, "slow-init"));
    let worker = {
        let h = Arc::clone(&h);
        std::thread::spawn(move || h.handle(parse(json!({"op":"connect","agent":"dsh"})), |_| {}))
    };
    let mut saw_connecting = false;
    for _ in 0..200 {
        let inner = h.inner.lock().unwrap();
        if inner.connecting.contains("dsh") {
            saw_connecting = true;
            break;
        }
        drop(inner);
        std::thread::sleep(Duration::from_millis(5));
    }
    assert!(saw_connecting, "connect must expose its connecting state");
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["dsh"]["connecting"], true);
    assert!(!h.close(), "close must refuse to complete while a connection attempt is in flight");
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["closed"], false, "window remains alive after a refused close");
    worker.join().unwrap().unwrap();
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["dsh"]["connected"], true);
    assert_eq!(s["agents"]["dsh"]["startAttempts"], 1);
    assert!(h.close(), "a later close drains the connection and latches closed");
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["closed"], true);
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    assert_eq!(s["agents"]["dsh"]["connecting"], false);
    assert_eq!(s["agents"]["dsh"]["startAttempts"], 1);
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["dsh"]["connected"], false, "closed host must not auto reconnect");
    assert_eq!(s["agents"]["dsh"]["autoReconnectUsed"], false);
    let s = ok(&h, json!({"op":"autoStart"}));
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    assert_eq!(s["agents"]["dsh"]["startAttempts"], 1, "autoStart after close must not spawn");
    assert_eq!(s["agents"]["antigravity"]["startAttempts"], 0);
    assert!(call(&h, json!({"op":"connect","agent":"dsh"})).is_err());
    assert!(call(&h, json!({"op":"connect","agent":"antigravity"})).is_err());
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    assert_eq!(s["agents"]["dsh"]["startAttempts"], 1);
}

#[test]
fn close_before_autostart_prevents_new_connections_after_exit() {
    let root = temp_root("close-early");
    let h = host_at(&root, "normal");
    assert!(h.close());
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["closed"], true);
    assert_eq!(s["autoStartDone"], false);
    let s = ok(&h, json!({"op":"autoStart"}));
    assert_eq!(s["autoStartDone"], false, "autoStart must not run after close");
    assert_eq!(s["agents"]["dsh"]["startAttempts"], 0);
    assert_eq!(s["agents"]["antigravity"]["startAttempts"], 0);
    assert!(call(&h, json!({"op":"connect","agent":"dsh"})).is_err());
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    assert_eq!(s["agents"]["antigravity"]["connected"], false);
    assert_eq!(s["agents"]["dsh"]["startAttempts"], 0);
    assert_eq!(s["agents"]["antigravity"]["startAttempts"], 0);
}

#[test]
fn no_provider_gui_mode_blocks_preview_autostart_and_connect_with_zero_starts() {
    let root = temp_root("no-provider");
    let h = host_at(&root, "normal").with_no_provider(true);
    let s = ok(&h, json!({"op":"autoStart"}));
    assert_eq!(s["noProviderMode"], true);
    assert_eq!(s["autoStartDone"], true);
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    assert_eq!(s["agents"]["antigravity"]["connected"], false);
    assert!(s["agents"]["dsh"]["lastError"].as_str().unwrap().contains("无 Provider GUI 测试模式"));
    assert!(s["agents"]["antigravity"]["lastError"].as_str().unwrap().contains("无 Provider GUI 测试模式"));
    assert_eq!(s["agents"]["dsh"]["startAttempts"], 0);
    assert_eq!(s["agents"]["antigravity"]["startAttempts"], 0);
    assert!(call(&h, json!({"op":"connect","agent":"dsh"})).is_err());
    assert!(call(&h, json!({"op":"connect","agent":"antigravity"})).is_err());
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["agents"]["dsh"]["connected"], false);
    assert_eq!(s["agents"]["antigravity"]["connected"], false);
    assert_eq!(s["agents"]["dsh"]["startAttempts"], 0);
    assert_eq!(s["agents"]["antigravity"]["startAttempts"], 0);
    assert!(s["agents"]["dsh"]["lastError"].as_str().unwrap().contains("无 Provider GUI 测试模式"));
}

#[test]
fn agy_session_isolation_is_the_shipped_flag_set_and_does_not_spawn() {
    let root = temp_root("agy-proven");
    let h = Host::new(root);
    let s = ok(&h, json!({"op":"status"}));
    let isolation = &s["agents"]["antigravity"]["install"]["isolation"];
    assert_eq!(isolation["proven"], true);
    assert_eq!(isolation["includeDefaultCustomizations"], false);
    assert_eq!(isolation["geminiHomeSet"], false);
    assert_eq!(isolation["quotaAllowed"], false);
    if let Some(reason) = isolation["blockedReason"].as_str() {
        assert!(!reason.contains("尚未实机证明") && !reason.contains("LIBRAVION_AGY_ISOLATION_PROVEN"), "{reason}");
    }
    assert_eq!(s["agents"]["antigravity"]["connected"], false);
    assert_eq!(s["agents"]["antigravity"]["startAttempts"], 0);
    let peer = host_for("agy-proven-peer", "normal");
    assert!(peer.agent_safe_to_start(PreviewAgent::Antigravity).is_ok());
}

fn agy_processes_for(gemini: &std::path::Path) -> i32 {
    let needle = gemini.display().to_string().replace('\'', "");
    let script = format!(
        "$n = @(Get-CimInstance Win32_Process -Filter \"Name = 'agy.exe'\" | Where-Object {{ $_.CommandLine -like '*{needle}*' }}).Count; Write-Output $n"
    );
    let output = std::process::Command::new("powershell")
        .args(["-NoProfile", "-Command", &script])
        .output()
        .expect("count agy processes");
    String::from_utf8_lossy(&output.stdout).trim().parse().unwrap_or(-1)
}

/// Real Antigravity subscription session. Skipped unless LIBRAVION_AGY_LIVE=1.
#[test]
fn agy_live_native_session_when_authorized() {
    if std::env::var("LIBRAVION_AGY_LIVE").ok().as_deref() != Some("1") {
        return;
    }
    let root = PathBuf::from(r"D:\Libravion\agy-native-002-proof\product-live");
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    let (id, gemini) = {
        let h = Host::new(root.clone());
        let s = ok(&h, json!({"op":"connect","agent":"antigravity"}));
        assert_eq!(s["agents"]["antigravity"]["connected"], true, "{s}");
        assert!(s["agents"]["antigravity"]["jobActive"].as_u64().unwrap_or(0) >= 1);
        let s = ok(&h, json!({"op":"new","agent":"antigravity"}));
        let id = s["sessions"][0]["id"].as_str().unwrap().to_string();
        assert!(s["sessions"][0]["config"]["models"].as_array().unwrap().len() >= 2, "{s}");
        assert_eq!(s["sessions"][0]["config"]["effortConfigId"], "thought_level");
        let s = ok(&h, json!({"op":"select","agent":"antigravity","id":id,"key":"thought_level","value":"low"}));
        assert_eq!(s["sessions"][0]["effort"], "low");
        let next = s["agents"]["antigravity"]["next"].as_str().unwrap().to_string();
        let mut deltas = 0u32;
        let sent = h.handle(
            parse_for(&h, json!({"op":"send","agent":"antigravity","id":id,"request":next,"text":"Reply with exactly OK"})),
            |event| {
                if event["kind"] == "delta" {
                    deltas += 1;
                }
            },
        ).expect("live prompt");
        let text = sent["sessions"][0]["history"][0]["outcome"]["text"].as_str().unwrap_or("");
        assert!(text.contains("OK"), "{text}");
        assert!(deltas >= 1, "streaming delta was not observed");
        assert_eq!(sent["stopConfirmed"], false);
        let gemini = h.agy_isolated_dirs().0;
        assert!(h.close());
        assert_eq!(agy_processes_for(&gemini), 0, "runtime was not released");
        (id, gemini)
    };

    let h = Host::new(root.clone());
    let s = ok(&h, json!({"op":"connect","agent":"antigravity"}));
    assert_eq!(s["agents"]["antigravity"]["connected"], true);
    assert!(s["sessions"][0]["history"][0]["outcome"]["text"].as_str().unwrap_or("").contains("OK"));
    let s = ok(&h, json!({"op":"resume","agent":"antigravity","id":id}));
    assert_eq!(s["sessions"][0]["open"], true);
    assert_eq!(s["sessions"][0]["history"].as_array().unwrap().len(), 1);

    ok(&h, json!({"op":"disconnect","agent":"antigravity"}));
    let hooks = gemini.join("config").join("hooks.json");
    std::fs::create_dir_all(hooks.parent().unwrap()).unwrap();
    std::fs::write(&hooks, r#"{"probe":{"Stop":[{"type":"command","command":"echo no"}]}}"#).unwrap();
    let err = call(&h, json!({"op":"connect","agent":"antigravity"})).unwrap_err();
    assert!(err.contains("hooks"), "{err}");
    assert_eq!(ok(&h, json!({"op":"status"}))["agents"]["antigravity"]["connected"], false);
    std::fs::remove_file(&hooks).unwrap();
    ok(&h, json!({"op":"connect","agent":"antigravity"}));
    let s = ok(&h, json!({"op":"resume","agent":"antigravity","id":id}));
    assert_eq!(s["agents"]["antigravity"]["connected"], true);
    assert_eq!(s["sessions"][0]["history"].as_array().unwrap().len(), 1);

    let next = s["agents"]["antigravity"]["next"].as_str().unwrap().to_string();
    let h = Arc::new(h);
    let sender = Arc::clone(&h);
    let send_id = id.clone();
    let send_next = next.clone();
    let (tx, rx) = std::sync::mpsc::channel::<Value>();
    let worker = std::thread::spawn(move || {
        sender.handle(
            parse_for(&sender, json!({"op":"send","agent":"antigravity","id":send_id,"request":send_next,"text":"Count from 1 to 20, one number per line."})),
            move |event| {
                let _ = tx.send(event);
            },
        )
    });
    let first = rx.recv_timeout(Duration::from_secs(30)).expect("cancel registration event");
    assert_eq!(first["kind"], "registered");
    let queued = ok(&h, json!({"op":"cancel","agent":"antigravity","id":id,"request":next}));
    assert_eq!(queued["queued"], true);
    assert_eq!(queued["stopConfirmed"], false);
    worker.join().unwrap().ok();
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["stopConfirmed"], false);
    assert!(h.close());
    assert_eq!(agy_processes_for(&gemini), 0, "runtime was not released after cancel");
}

#[test]
fn send_rejects_stale_frontend_selection_before_recording_or_prompting() {
    let h = host_for("selection-identity", "normal");
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let initial = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = initial["sessions"][0]["id"].as_str().unwrap();
    let next = initial["agents"]["dsh"]["next"].as_str().unwrap();
    for selection in [json!({"model":"stale","effort":initial["sessions"][0]["effort"]}),
        json!({"model":initial["sessions"][0]["model"],"effort":"stale"})] {
        let request = parse(json!({"op":"send","agent":"dsh","id":id,"request":next,"text":"must not send","selection":selection}));
        let mut emits = 0;
        assert!(h.handle(request, |_| emits += 1).is_err());
        assert_eq!(emits, 0);
        let status = ok(&h, json!({"op":"status"}));
        assert_eq!(status["agents"]["dsh"]["next"], next);
        assert!(status["sessions"][0]["history"].as_array().unwrap().is_empty());
    }
    assert!(serde_json::from_value::<Request>(json!({"op":"send","agent":"dsh","id":id,"request":next,"text":"missing selection"})).is_err());
}

#[test]
fn selection_drift_recheck_is_same_session_fresh_and_never_prompts() {
    for (agent, effort_key) in [("dsh", "reasoning_effort"), ("antigravity", "thought_level")] {
        for fresh in [false, true] {
            let scenario = if fresh { "selection-drift" } else { "selection-drift-no-fresh" };
            let h = host_for(scenario, scenario);
            ok(&h, json!({"op":"connect","agent":agent}));
            let initial = ok(&h, json!({"op":"new","agent":agent}));
            let id = initial["createdSessionId"].as_str().unwrap();
            let other = ok(&h, json!({"op":"new","agent":agent}));
            let other_id = other["createdSessionId"].as_str().unwrap();
            assert!(call(&h, json!({"op":"select","agent":agent,"id":id,"key":effort_key,"value":"low"})).is_err());
            let after = ok(&h, json!({"op":"status"}));
            let next = after["agents"][agent]["next"].as_str().unwrap();
            let row = |status: &Value| status["sessions"].as_array().unwrap().iter()
                .find(|item| item["id"] == id).unwrap().clone();
            assert_eq!(row(&after)["configRecheckNeeded"], true);
            assert_eq!(after["agents"][agent]["blocked"], false);
            assert!(call(&h, json!({"op":"recheckConfig","agent":agent,"id":other_id})).is_err());
            assert!(call(&h, json!({"op":"resume","agent":agent,"id":id})).is_err());
            assert!(call(&h, json!({"op":"send","agent":agent,"id":id,"request":next,"text":"must not send"})).is_err());
            // Verify the persisted marker also prevents stale fallback after reconnect.
            ok(&h, json!({"op":"disconnect","agent":agent}));
            let reconnected = ok(&h, json!({"op":"connect","agent":agent}));
            let request = reconnected["agents"][agent]["next"].as_str().unwrap();
            assert!(call(&h, json!({"op":"resume","agent":agent,"id":id})).is_err());
            let checked = call(&h, json!({"op":"recheckConfig","agent":agent,"id":id}));
            assert_eq!(checked.is_ok(), fresh);
            let final_status = ok(&h, json!({"op":"status"}));
            assert_eq!(row(&final_status)["configRecheckNeeded"], !fresh);
            assert!(row(&final_status)["history"].as_array().unwrap().is_empty());
            assert_eq!(final_status["agents"][agent]["next"], request);
            if fresh { assert_eq!(row(&final_status)["effort"], "low"); }
        }
    }
}

fn peer_prompt_count(root: &Path, agent: &str) -> u64 {
    let path = root.join("workspaces").join(agent).join("peer-prompt-count.txt");
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(0)
}

fn minimax_auth_record(status: &str, billing_source: &str, checked_at: Option<u64>) -> crate::agent_auth::AuthRecord {
    crate::agent_auth::AuthRecord {
        status: status.into(),
        billing_source: billing_source.into(),
        account_label: Some("MiniMax Test".into()),
        email_masked: None,
        reason: None,
        ide_detected: None,
        checked_at,
    }
}

fn minimax_host_with_auth(name: &str, scenario: &str, record: crate::agent_auth::AuthRecord) -> (PathBuf, Host, crate::agent_auth::Host) {
    let root = temp_root(name);
    let auth = crate::agent_auth::Host::new(false, false);
    auth.set_record_for_test(crate::agent_auth::AuthAgent::MiniMaxCode, record);
    let host = host_at(&root, scenario).with_auth_host(auth.clone());
    (root, host, auth)
}

#[test]
fn update_probe_sees_active_preview_mailbox_without_spawning_a_peer() {
    let host = Host::new(temp_root("update-probe")).with_no_provider(true);
    assert!(host.active_tasks().is_empty());
    *host.active.lock().unwrap() = Some(Active {
        workflow: false,
        agent: "dsh".into(),
        id: "synthetic-session".into(),
        request: "dsh-1".into(),
        cancel: false,
    });
    assert!(!host.request_workflow_stop(
        crate::provider_driver::Provider::DeepSeekHarness, "synthetic-session", "dsh-1",
    ));
    assert!(!host.active.lock().unwrap().as_ref().unwrap().cancel);
    let tasks = host.active_tasks();
    assert!(
        tasks.iter().any(|task| task.contains("Preview Agent 任务正在运行")),
        "{tasks:?}"
    );
    *host.active.lock().unwrap() = None;
    assert!(
        host.active_tasks().is_empty(),
        "a released mailbox must not keep updates blocked"
    );
}

#[test]
fn minimax_code_enforces_default_permission_mode_and_filters_custom_api_models() {
    let (root, h, _auth) = minimax_host_with_auth(
        "mcode-normal",
        "normal",
        minimax_auth_record("signedIn", "subscription", Some(now_secs())),
    );
    let connected = ok(&h, json!({"op":"connect","agent":"minimax-code"}));
    assert_eq!(connected["agents"]["minimax-code"]["connected"], true);
    let created = ok(&h, json!({"op":"new","agent":"minimax-code"}));
    let id = created["createdSessionId"].as_str().unwrap().to_owned();
    let session = created["sessions"].as_array().unwrap().iter().find(|s| s["id"] == id).unwrap();
    let models = session["config"]["models"].as_array().unwrap();
    assert_eq!(models.len(), 2, "custom_provider:* must be stripped: {models:?}");
    assert!(models.iter().all(|m| m["value"].as_str().unwrap().starts_with("minimax/")));
    assert_eq!(session["config"]["effortConfigId"], "thinkingEffort");

    // Switching model/effort and streaming reply succeed with metadata frames filtered.
    ok(&h, json!({"op":"select","agent":"minimax-code","id":id,"key":"model","value":"minimax/MiniMax-M4"}));
    ok(&h, json!({"op":"select","agent":"minimax-code","id":id,"key":"thinkingEffort","value":"low"}));
    let status = ok(&h, json!({"op":"status"}));
    let next = status["agents"]["minimax-code"]["next"].as_str().unwrap().to_owned();
    let sent = ok(&h, json!({"op":"send","agent":"minimax-code","id":id,"request":next,"text":"ping"}));
    let turn = &sent["sessions"].as_array().unwrap().iter().find(|s| s["id"] == id).unwrap()["history"][0];
    assert_eq!(turn["state"], "completed");
    assert_eq!(turn["outcome"]["text"], "MiniMax OK");

    // Disconnect + reconnect + resume re-verifies permissionMode=default and keeps filtered models.
    ok(&h, json!({"op":"disconnect","agent":"minimax-code"}));
    ok(&h, json!({"op":"connect","agent":"minimax-code"}));
    let resumed = ok(&h, json!({"op":"resume","agent":"minimax-code","id":id}));
    let r_models = resumed["sessions"].as_array().unwrap().iter().find(|s| s["id"] == id).unwrap()["config"]["models"].as_array().unwrap();
    assert_eq!(r_models.len(), 2);
    let next2 = resumed["agents"]["minimax-code"]["next"].as_str().unwrap().to_owned();
    let sent2 = ok(&h, json!({"op":"send","agent":"minimax-code","id":id,"request":next2,"text":"ping2"}));
    let turn2 = &sent2["sessions"].as_array().unwrap().iter().find(|s| s["id"] == id).unwrap()["history"][1];
    assert_eq!(turn2["state"], "completed");
    assert_eq!(peer_prompt_count(&root, "minimax-code"), 2);

    // Fail-closed when peer refuses to leave bypassPermissions.
    let (refused_root, refused, _) = minimax_host_with_auth(
        "mcode-refuse-perm",
        "mcode-refuse-perm",
        minimax_auth_record("signedIn", "subscription", Some(now_secs())),
    );
    ok(&refused, json!({"op":"connect","agent":"minimax-code"}));
    assert!(call(&refused, json!({"op":"new","agent":"minimax-code"})).is_err());
    let blocked_status = ok(&refused, json!({"op":"status"}));
    assert_eq!(blocked_status["agents"]["minimax-code"]["blocked"], true);
    assert_eq!(peer_prompt_count(&refused_root, "minimax-code"), 0);
}

#[test]
fn minimax_projection_never_invents_a_subscription_selection() {
    let model = |value: &str| crate::agent_adapter::dsh_acp::AcpModelOption {
        value: value.into(),
        group: String::new(),
        group_name: String::new(),
        name: value.into(),
        description: None,
    };
    let mut catalog = AcpConfigCatalog::default();
    catalog.current_model = Some("custom_provider:test".into());
    catalog.models = vec![model("custom_provider:test"), model("minimax/MiniMax-M4")];
    let safe = filter_minimax_subscription_catalog(catalog);
    assert_eq!(safe.models.len(), 1);
    assert!(safe.current_model.is_none());
    let mut catalog = AcpConfigCatalog::default();
    catalog.current_model = Some("custom_provider:test".into());
    catalog.models = vec![model("custom_provider:test")];
    let safe = filter_minimax_subscription_catalog(catalog);
    assert!(safe.models.is_empty());
    assert!(safe.current_model.is_none());
}

#[test]
fn minimax_blocks_missing_and_unknown_permission_mode_with_zero_prompt() {
    for (name, scenario) in [
        ("mcode-missing-perm", "mcode-missing-perm"),
        ("mcode-unknown-perm", "mcode-unknown-perm"),
    ] {
        let (root, h, _) = minimax_host_with_auth(
            name,
            scenario,
            minimax_auth_record("signedIn", "subscription", Some(now_secs())),
        );
        ok(&h, json!({"op":"connect","agent":"minimax-code"}));
        let err = call(&h, json!({"op":"new","agent":"minimax-code"})).unwrap_err();
        assert!(err.contains("permissionMode"), "{scenario}: {err}");
        let status = ok(&h, json!({"op":"status"}));
        assert_eq!(status["agents"]["minimax-code"]["blocked"], true, "{scenario}");
        assert!(status["sessions"].as_array().unwrap().is_empty(), "{scenario}");
        assert_eq!(peer_prompt_count(&root, "minimax-code"), 0, "{scenario}");
    }
}

#[test]
fn minimax_blocks_mixed_custom_current_and_pure_custom_catalog_with_zero_prompt() {
    for (name, scenario) in [
        ("mcode-mixed-custom", "mcode-mixed-custom-current"),
        ("mcode-pure-custom", "mcode-pure-custom-catalog"),
    ] {
        let (root, h, _) = minimax_host_with_auth(
            name,
            scenario,
            minimax_auth_record("signedIn", "subscription", Some(now_secs())),
        );
        ok(&h, json!({"op":"connect","agent":"minimax-code"}));
        let err = call(&h, json!({"op":"new","agent":"minimax-code"})).unwrap_err();
        assert!(
            err.contains("订阅") || err.contains("providerId") || err.contains("自定义"),
            "{scenario}: {err}"
        );
        let status = ok(&h, json!({"op":"status"}));
        assert_eq!(status["agents"]["minimax-code"]["blocked"], true, "{scenario}");
        assert_eq!(peer_prompt_count(&root, "minimax-code"), 0, "{scenario}");
    }
}

#[test]
fn minimax_blocks_resume_permission_and_model_drift_and_missing_config_with_zero_prompt() {
    for (name, scenario) in [
        ("mcode-resume-perm-drift", "mcode-resume-perm-drift"),
        ("mcode-resume-missing-perm", "mcode-resume-missing-perm"),
        ("mcode-resume-model-drift", "mcode-resume-model-drift"),
        ("mcode-resume-no-config", "resume-no-config"),
    ] {
        let (root, h, _) = minimax_host_with_auth(
            name,
            scenario,
            minimax_auth_record("signedIn", "subscription", Some(now_secs())),
        );
        ok(&h, json!({"op":"connect","agent":"minimax-code"}));
        let created = ok(&h, json!({"op":"new","agent":"minimax-code"}));
        let id = created["createdSessionId"].as_str().unwrap().to_owned();
        ok(&h, json!({"op":"disconnect","agent":"minimax-code"}));
        ok(&h, json!({"op":"connect","agent":"minimax-code"}));
        let err = call(&h, json!({"op":"resume","agent":"minimax-code","id":id})).unwrap_err();
        assert!(!err.is_empty(), "{scenario}");
        let status = ok(&h, json!({"op":"status"}));
        assert_eq!(status["agents"]["minimax-code"]["blocked"], true, "{scenario}");
        assert_eq!(peer_prompt_count(&root, "minimax-code"), 0, "{scenario}");
    }
}

#[test]
fn minimax_blocks_select_permission_drift_and_unsolicited_drift_with_zero_prompt() {
    // Select response drifts permissionMode back to bypassPermissions.
    let (root, h, _) = minimax_host_with_auth(
        "mcode-select-perm-drift",
        "mcode-select-perm-drift",
        minimax_auth_record("signedIn", "subscription", Some(now_secs())),
    );
    ok(&h, json!({"op":"connect","agent":"minimax-code"}));
    let created = ok(&h, json!({"op":"new","agent":"minimax-code"}));
    let id = created["createdSessionId"].as_str().unwrap().to_owned();
    let err = call(&h, json!({"op":"select","agent":"minimax-code","id":id,"key":"thinkingEffort","value":"low"})).unwrap_err();
    assert!(err.contains("permissionMode"), "{err}");
    let status = ok(&h, json!({"op":"status"}));
    assert_eq!(status["agents"]["minimax-code"]["blocked"], true);
    assert_eq!(peer_prompt_count(&root, "minimax-code"), 0);

    // Unsolicited config_option_update arrives before send.
    let (u_root, uh, _) = minimax_host_with_auth(
        "mcode-unsolicited-drift",
        "mcode-unsolicited-drift",
        minimax_auth_record("signedIn", "subscription", Some(now_secs())),
    );
    ok(&uh, json!({"op":"connect","agent":"minimax-code"}));
    let created = ok(&uh, json!({"op":"new","agent":"minimax-code"}));
    let id = created["createdSessionId"].as_str().unwrap().to_owned();
    ok(&uh, json!({"op":"select","agent":"minimax-code","id":id,"key":"thinkingEffort","value":"low"}));
    std::thread::sleep(Duration::from_millis(50));
    let status = ok(&uh, json!({"op":"status"}));
    let next = status["agents"]["minimax-code"]["next"].as_str().unwrap().to_owned();
    let req = parse_for(&uh, json!({"op":"send","agent":"minimax-code","id":id,"request":next,"text":"must not send"}));
    let receipt = uh.handle_ipc(req, |_| {}).unwrap();
    assert!(receipt.get("notSent").is_some(), "{receipt:?}");
    assert!(receipt["reason"].as_str().unwrap_or("").contains("漂移"), "{receipt:?}");
    assert_eq!(peer_prompt_count(&u_root, "minimax-code"), 0);
}

#[test]
fn minimax_blocks_expired_proof_and_model_or_billing_mismatch_with_zero_prompt() {
    // 1. Auth billing source payg_api / unknown / signedOut / expired checked_at
    for (label, record) in [
        ("payg", minimax_auth_record("signedIn", "payg_api", Some(now_secs()))),
        ("unknown", minimax_auth_record("signedIn", "unknown", Some(now_secs()))),
        ("signedOut", minimax_auth_record("signedOut", "subscription", Some(now_secs()))),
        ("expired-auth", minimax_auth_record("signedIn", "subscription", Some(now_secs().saturating_sub(3600)))),
    ] {
        let (root, h, _) = minimax_host_with_auth(&format!("mcode-auth-{label}"), "normal", record);
        ok(&h, json!({"op":"connect","agent":"minimax-code"}));
        assert!(call(&h, json!({"op":"new","agent":"minimax-code"})).is_err(), "{label}");
        assert_eq!(peer_prompt_count(&root, "minimax-code"), 0, "{label}");
    }

    // 2. ACP model _meta reports payg_api billingSource
    let (meta_root, meta_host, _) = minimax_host_with_auth(
        "mcode-meta-payg",
        "mcode-meta-payg-billing",
        minimax_auth_record("signedIn", "subscription", Some(now_secs())),
    );
    ok(&meta_host, json!({"op":"connect","agent":"minimax-code"}));
    let err = call(&meta_host, json!({"op":"new","agent":"minimax-code"})).unwrap_err();
    assert!(err.contains("计费"), "{err}");
    assert_eq!(peer_prompt_count(&meta_root, "minimax-code"), 0);

    // 3. Valid session whose proof expires OR auth flips to payg_api OR selection mismatches before send
    let (root, h, auth) = minimax_host_with_auth(
        "mcode-send-guards",
        "normal",
        minimax_auth_record("signedIn", "subscription", Some(now_secs())),
    );
    let h = h.with_minimax_ttl_for_test(Duration::from_secs(60));
    ok(&h, json!({"op":"connect","agent":"minimax-code"}));
    let created = ok(&h, json!({"op":"new","agent":"minimax-code"}));
    let id = created["createdSessionId"].as_str().unwrap().to_owned();
    let next = created["agents"]["minimax-code"]["next"].as_str().unwrap().to_owned();

    // Model mismatch in send request -> notSent, 0 prompt
    let mismatch = parse(json!({
        "op":"send","agent":"minimax-code","id":id,"request":next,"text":"no",
        "selection":{"model":"minimax/MiniMax-M4","effort":"high"}
    }));
    let receipt = h.handle_ipc(mismatch, |_| {}).unwrap();
    assert!(receipt.get("notSent").is_some(), "{receipt:?}");
    assert_eq!(peer_prompt_count(&root, "minimax-code"), 0);

    // Expired session proof -> notSent, 0 prompt
    h.expire_minimax_proof_for_test(&id, Duration::from_secs(120));
    let req = parse_for(&h, json!({"op":"send","agent":"minimax-code","id":id,"request":next,"text":"no"}));
    let receipt = h.handle_ipc(req, |_| {}).unwrap();
    assert!(receipt.get("notSent").is_some(), "{receipt:?}");
    assert!(receipt["reason"].as_str().unwrap_or("").contains("过期"), "{receipt:?}");
    assert_eq!(peer_prompt_count(&root, "minimax-code"), 0);

    // Billing flips to payg_api after session creation -> notSent, 0 prompt
    let (b_root, bh, b_auth) = minimax_host_with_auth(
        "mcode-billing-flip",
        "normal",
        minimax_auth_record("signedIn", "subscription", Some(now_secs())),
    );
    ok(&bh, json!({"op":"connect","agent":"minimax-code"}));
    let b_created = ok(&bh, json!({"op":"new","agent":"minimax-code"}));
    let b_id = b_created["createdSessionId"].as_str().unwrap().to_owned();
    let b_next = b_created["agents"]["minimax-code"]["next"].as_str().unwrap().to_owned();
    b_auth.set_record_for_test(
        crate::agent_auth::AuthAgent::MiniMaxCode,
        minimax_auth_record("signedIn", "payg_api", Some(now_secs())),
    );
    let b_req = parse_for(&bh, json!({"op":"send","agent":"minimax-code","id":b_id,"request":b_next,"text":"no"}));
    let b_receipt = bh.handle_ipc(b_req, |_| {}).unwrap();
    assert!(b_receipt.get("notSent").is_some(), "{b_receipt:?}");
    assert!(b_receipt["reason"].as_str().unwrap_or("").contains("订阅"), "{b_receipt:?}");
    assert_eq!(peer_prompt_count(&b_root, "minimax-code"), 0);

    // Keep auth variable live
    let _ = auth;
}

#[test]
fn cursor_live_launch_gate_stays_closed_and_minimax_user_home_is_audited() {
    let dir = temp_root("mcode-home-audit");
    // Absent hooks/plugins passes.
    assert!(audit_minimax_user_home(&dir).is_ok());
    // Empty hooks/plugins directories pass.
    std::fs::create_dir_all(dir.join("hooks")).unwrap();
    std::fs::create_dir_all(dir.join("plugins")).unwrap();
    assert!(audit_minimax_user_home(&dir).is_ok());
    // Non-empty plugins blocks admission.
    std::fs::write(dir.join("plugins").join("custom.json"), "{}").unwrap();
    assert!(audit_minimax_user_home(&dir).is_err());
    std::fs::remove_file(dir.join("plugins").join("custom.json")).unwrap();
    // Non-empty hooks blocks admission.
    std::fs::write(dir.join("hooks").join("hook.json"), "{}").unwrap();
    assert!(audit_minimax_user_home(&dir).is_err());
    std::fs::remove_file(dir.join("hooks").join("hook.json")).unwrap();
    assert!(audit_minimax_user_home(&dir).is_ok());

    let host = Host::new(temp_root("live-gates-closed")).with_no_provider(false);
    let probe = cursor_install_probe();
    assert!(host.agent_safe_to_start(PreviewAgent::CursorAgent).is_err());
    assert_ne!(probe.cli_kind, Some(CursorCliKind::Grok));
    let snap = ok(&host, json!({"op":"status"}));
    assert_eq!(snap["agents"]["cursor-agent"]["safeToStart"], false);
    assert_eq!(snap["agents"]["cursor-agent"]["install"]["kind"], "cursor-agent");
    assert_eq!(snap["agents"]["cursor-agent"]["install"]["available"], probe.standalone_cli.is_some());
}

#[test]
fn antigravity_connect_prefetches_catalog_and_detects_needs_login_without_stray_sessions() {
    let root = temp_root("agy-catalog-prefetch");
    let h = host_at(&root, "normal");
    let s = ok(&h, json!({"op":"connect","agent":"antigravity"}));
    let agy = &s["agents"]["antigravity"];
    assert_eq!(agy["connected"], true);
    assert_eq!(agy["authState"], "verified");
    assert_eq!(agy["hello"]["authMethods"][0], "oauth-personal");
    let models = agy["catalog"]["models"].as_array().unwrap();
    assert_eq!(models.len(), 2);
    assert_eq!(agy["catalog"]["effortConfigId"], "thought_level");
    assert!(s["sessions"].as_array().unwrap().is_empty(), "catalog probe must not persist a stray session");

    let login_root = temp_root("agy-needs-login");
    let h_login = host_at(&login_root, "needs-login");
    let s_login = ok(&h_login, json!({"op":"connect","agent":"antigravity"}));
    let agy_login = &s_login["agents"]["antigravity"];
    assert_eq!(agy_login["connected"], true);
    assert_eq!(agy_login["authState"], "needsLogin");
    assert!(agy_login["catalog"].is_null());
    assert!(s_login["sessions"].as_array().unwrap().is_empty());
}

#[test]
fn cursor_grok_build_is_unified_supports_both_clis_and_rejects_ide_wrappers() {
    let h_cur = host_for("cursor-normal", "normal");
    let connected = ok(&h_cur, json!({"op":"connect","agent":"cursor-agent"}));
    assert_eq!(connected["agents"]["cursor-agent"]["connected"], true);
    assert_eq!(connected["agents"]["cursor-agent"]["hello"]["agentName"], "cursor-agent");
    // Peer does not advertise session/close, so catalog is populated when a session opens.
    let created = ok(&h_cur, json!({"op":"new","agent":"cursor-agent"}));
    assert_eq!(created["agents"]["cursor-agent"]["authState"], "verified");
    assert_eq!(created["agents"]["cursor-agent"]["catalog"]["models"].as_array().unwrap().len(), 2);
    let id = created["createdSessionId"].as_str().unwrap().to_owned();
    let next = created["agents"]["cursor-agent"]["next"].as_str().unwrap().to_owned();
    let sent = ok(&h_cur, json!({"op":"send","agent":"cursor-agent","id":id,"request":next,"text":"ping"}));
    let turn = &sent["sessions"].as_array().unwrap().iter().find(|s| s["id"] == id).unwrap()["history"][0];
    assert_eq!(turn["state"], "completed");
    assert_eq!(turn["outcome"]["text"], "Cursor OK");
    ok(&h_cur, json!({"op":"disconnect","agent":"cursor-agent"}));
    ok(&h_cur, json!({"op":"connect","agent":"cursor-agent"}));
    assert!(call(&h_cur, json!({"op":"resume","agent":"cursor-agent","id":id})).is_err());

    // Structured CLI probe: grok takes priority over cursor-agent, cursor-agent takes priority over dedicated-dir agent.
    let grok_dir = temp_root("cursor-grok-cli");
    let cur_dir = temp_root("cursor-agent-cli");
    let dedicated_dir = temp_root("cursor-dedicated-agent");
    let ide_dir = temp_root("cursor-ide-only");
    let grok_exe = grok_dir.join("grok.exe");
    let cur_cmd = cur_dir.join("cursor-agent.cmd");
    let agent_exe = dedicated_dir.join("agent.exe");
    let ide_cmd = ide_dir.join("grok-build.cmd");
    std::fs::write(&grok_exe, "MZ").unwrap();
    std::fs::write(&cur_cmd, "@echo off").unwrap();
    std::fs::write(&agent_exe, "MZ").unwrap();
    std::fs::write(&ide_cmd, "@echo off").unwrap();

    let p_grok = probe_cursor_install_in(&[grok_dir], &[cur_dir.clone()], &[dedicated_dir.clone()], &[ide_cmd.clone()]);
    assert_eq!(p_grok.cli_kind, Some(CursorCliKind::Grok));
    assert_eq!(p_grok.standalone_cli.as_deref(), Some(grok_exe.to_string_lossy().as_ref()));
    assert_eq!(CursorCliKind::Grok.acp_args(), &["agent", "--no-leader", "stdio"]);
    assert_eq!(CursorCliKind::Grok.login_args(), &["login", "--oauth"]);
    assert_eq!(CursorCliKind::Grok.status_args(), &["models"]);
    assert!(p_grok.blocked_reason.is_none());

    assert!(!is_harmless_metadata_frame(&json!({"jsonrpc":"2.0","method":"_x.ai/auth/changed","params":{}})));
    assert!(!is_harmless_metadata_frame(&json!({"jsonrpc":"2.0","method":"mcode/session/permissions","params":{}})));
    assert!(!is_harmless_metadata_frame(&json!({"jsonrpc":"2.0","method":"_x.ai/session/setup","result":{},"params":{}})));
    assert!(is_harmless_metadata_frame(&json!({"jsonrpc":"2.0","method":"_x.ai/mcp/servers_updated","params":{}})));
    assert!(is_harmless_metadata_frame(&json!({"jsonrpc":"2.0","method":"_x.ai/session/setup","params":{"phase":"auth"}})));
    assert!(!is_harmless_metadata_frame(&json!({"jsonrpc":"2.0","id":1,"method":"session/request_permission","params":{}})));
    assert!(!is_harmless_metadata_frame(&json!({"jsonrpc":"2.0","method":"session/update","params":{"update":{"sessionUpdate":"tool_call"}}})));

    let p_cur = probe_cursor_install_in(&[], &[cur_dir], &[dedicated_dir.clone()], &[ide_cmd.clone()]);
    assert_eq!(p_cur.cli_kind, Some(CursorCliKind::CursorAgent));
    assert_eq!(p_cur.standalone_cli.as_deref(), Some(cur_cmd.to_string_lossy().as_ref()));
    assert_eq!(CursorCliKind::CursorAgent.acp_args(), &["acp"]);
    assert!(p_cur.blocked_reason.is_none());

    let p_agent = probe_cursor_install_in(&[], &[], &[dedicated_dir], &[ide_cmd.clone()]);
    assert_eq!(p_agent.cli_kind, Some(CursorCliKind::CursorAgent));
    assert_eq!(p_agent.standalone_cli.as_deref(), Some(agent_exe.to_string_lossy().as_ref()));
    assert!(p_agent.blocked_reason.is_none());

    // IDE wrapper alone is rejected cleanly (never treated as ACP server).
    let p_ide = probe_cursor_install_in(&[], &[], &[], &[ide_cmd]);
    assert!(p_ide.standalone_cli.is_none());
    assert_eq!(p_ide.cli_kind, None);
    assert!(p_ide.ide_detected);
    assert!(p_ide.blocked_reason.is_some());
}

#[test]
fn agy_lock_contention_is_detected_without_mutating_state_file() {
    let dir = temp_root("agy-lock-check");
    let state_file = dir.join("jetski_state.pbtxt");
    std::fs::write(&state_file, "synthetic").unwrap();
    assert!(!state_file_contended(&state_file));
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let _holder = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(0)
            .open(&state_file)
            .unwrap();
        assert!(state_file_contended(&state_file));
    }
    assert_eq!(std::fs::read_to_string(&state_file).unwrap(), "synthetic");
}

#[test]
fn update_probe_sees_persisted_unknown_preview_turn_after_restart() {
    let root = temp_root("update-probe-persisted");
    let book = json!({
        "schema": 1,
        "sessions": [{
            "id": "preview-locked",
            "agent": "dsh",
            "title": "kept",
            "projectId": null,
            "nativeSessionId": null,
            "cwd": "C:/synthetic",
            "createdAt": 1,
            "model": null,
            "effort": null,
            "config": null,
            "turns": [{
                "request": "dsh-1",
                "prompt": "synthetic prompt",
                "state": "unknown",
                "outcome": null,
                "cancelRegistered": false,
                "reconciled": false
            }]
        }]
    });
    let bytes = serde_json::to_vec(&book).unwrap();
    let path = root.join("preview.json");
    std::fs::write(&path, &bytes).unwrap();

    // A fresh Host only has the persisted book; no in-memory active mailbox
    // and no peer process exist after this "restart".
    let host = Host::new(root).with_no_provider(true);
    let tasks = host.active_tasks();
    assert!(
        tasks.iter().any(|task| task.contains("未确认完成的任务")),
        "{tasks:?}"
    );
    assert_eq!(std::fs::read(&path).unwrap(), bytes, "probe must be read-only");
}

#[test]
fn dsh_model_change_can_refresh_effort_and_restore_native_default_without_prompt() {
    let h = host_for("dsh-dependent-effort", "dsh-dependent-effort");
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let initial = ok(&h, json!({"op":"new","agent":"dsh"}));
    let session = &initial["sessions"][0];
    let config = &session["config"];
    assert_eq!(session["flashSelected"], false);
    assert!(config["currentModel"].is_null());
    let refused = h.handle_ipc(parse_for(&h, json!({"op":"send","agent":"dsh","id":session["id"],
        "request":initial["agents"]["dsh"]["next"],"text":"not dispatched"})), |_| {}).unwrap();
    assert_eq!(refused["reason"], crate::provider_driver::dsh_catalog::UNAVAILABLE);
    assert_eq!(refused["notSent"]["id"], session["id"]);
    let alternative = config["models"].as_array().unwrap().iter()
        .find(|m| m["group"]=="deepseek-account" && m["name"]=="DeepSeek-V4.1-Flash").unwrap();
    let selected = ok(&h, json!({"op":"select","agent":"dsh","id":session["id"],"key":"model","value":alternative["value"]}));
    assert_eq!(selected["sessions"][0]["effort"], "high");
    let reset = ok(&h, json!({"op":"select","agent":"dsh","id":session["id"],"key":"reasoning_effort","value":""}));
    assert_eq!(reset["sessions"][0]["effort"], "");
    assert_eq!(reset["sessions"][0]["model"], alternative["value"]);
    assert_eq!(reset["agents"]["dsh"]["next"], initial["agents"]["dsh"]["next"]);
    assert_eq!(reset["sessions"][0]["history"], json!([]));
}

#[test]
fn s01t1_late_terminal_reconciles_the_same_stream_without_resending_and_unlocks() {
    let h = host_for("s01t1-late", "normal").with_prompt_wait_for_test(Duration::from_millis(150));
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let created = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = created["createdSessionId"].as_str().unwrap().to_owned();
    let request = created["agents"]["dsh"]["next"].as_str().unwrap().to_owned();
    let mut kinds = Vec::new();
    let err = h.handle(parse_for(&h, json!({
        "op":"send","agent":"dsh","id":id,"request":request,"text":"late"
    })), |event| kinds.push(event["kind"].as_str().unwrap().to_owned())).unwrap_err();
    assert!(err.contains("UNKNOWN") || err.contains("超时"), "{err}");
    assert_eq!(kinds.last().map(String::as_str), Some("unknown"));
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["sessions"][0]["locked"], true);
    assert_eq!(s["sessions"][0]["history"][0]["state"], "unknown");
    assert!(s["sessions"][0]["history"][0]["outcome"].is_null());
    assert_eq!(s["agents"]["dsh"]["blocked"], false, "a timeout must not quarantine the connection");
    assert_eq!(peer_prompt_count(&h.root, "dsh"), 1, "timeout must not resend");
    std::thread::sleep(Duration::from_millis(700));
    let reconciled = ok(&h, json!({"op":"reconcile","agent":"dsh","id":id,"request":request}));
    let turn = &reconciled["sessions"][0]["history"][0];
    assert_eq!(turn["state"], "completed");
    assert_eq!(turn["outcome"]["text"], "late OK");
    assert_eq!(turn["outcome"]["stopReason"], "end_turn");
    assert_eq!(turn["reconciled"], true);
    assert_eq!(peer_prompt_count(&h.root, "dsh"), 1, "late terminal is evidence, never permission to resend");
    let next = reconciled["agents"]["dsh"]["next"].as_str().unwrap().to_owned();
    let continued = ok(&h, json!({"op":"send","agent":"dsh","id":id,"request":next,"text":"after late"}));
    assert_eq!(continued["sessions"][0]["history"].as_array().unwrap().len(), 2);
    assert_eq!(continued["sessions"][0]["history"][1]["state"], "completed");
    assert_eq!(continued["sessions"][0]["locked"], false);
    assert_eq!(peer_prompt_count(&h.root, "dsh"), 2);
    assert!(h.close());
}

#[test]
fn plan_counts_replace_and_clear_per_turn_without_leaking_entry_text_or_completing_work() {
    for agent in ["dsh", "antigravity"] {
        let h = host_for("plan-counts", "normal");
        ok(&h, json!({"op":"connect","agent":agent}));
        let created = ok(&h, json!({"op":"new","agent":agent}));
        let id = &created["createdSessionId"];
        let request = &created["agents"][agent]["next"];
        let cmd = parse_for(&h, json!({
            "op":"send","agent":agent,"id":id,"request":request,"text":"plan-counts"
        }));
        let mut frames = Vec::new();
        let status = h.handle(cmd, |frame| frames.push(frame)).unwrap();
        let plans: Vec<_> = frames.iter().filter(|f| f.get("planCounts").is_some()).collect();
        assert_eq!(plans.len(), 3);
        for frame in &plans {
            assert_eq!(frame["kind"], "delta");
            assert_eq!(frame["payload"], "");
            assert!(frame["message"].is_null());
            assert_eq!(&frame["session"], id);
            assert_eq!(&frame["request"], request);
        }
        assert_eq!(plans[0]["planCounts"], json!({"pending":1,"inProgress":1,"completed":0}));
        assert_eq!(plans[1]["planCounts"], json!({"pending":0,"inProgress":0,"completed":1}));
        assert!(plans[2]["planCounts"].is_null());
        assert_eq!(frames.iter().filter(|f| f["kind"] == "committed").count(), 1);
        assert_eq!(status["sessions"][0]["history"][0]["outcome"]["text"], "independent reply");
        assert!(!status.to_string().contains("planCounts"));
        assert!(!json!(frames).to_string().contains("PRIVATE"));
        assert!(!std::fs::read_to_string(&h.book_path).unwrap().contains("PRIVATE"));
        assert!(h.close());
    }
}

#[test]
fn selection_echo_is_not_a_grant_and_must_match_session_and_response() {
    for (scenario, valid) in [
        ("selection-echo-same", true),
        ("selection-echo-conflict", false),
        ("selection-echo-foreign", false),
    ] {
        let h = host_for(scenario, scenario);
        let agent = "antigravity";
        ok(&h, json!({"op":"connect","agent":agent}));
        let original = ok(&h, json!({"op":"new","agent":agent}));
        let id = &original["createdSessionId"];
        let changed = call(&h, json!({
            "op":"select","agent":agent,"id":id,"key":"thought_level","value":"low"
        }));
        assert_eq!(changed.is_ok(), valid, "{scenario}");
        let status = ok(&h, json!({"op":"status"}));
        if valid {
            assert_eq!(status["sessions"][0]["effort"], "low");
        } else {
            assert_ne!(status["sessions"][0]["effort"], "low");
            assert!(call(&h, json!({"op":"send","agent":agent,"id":id,
                "request":original["agents"][agent]["next"],"text":"must not send"})).is_err());
        }
        assert_eq!(peer_prompt_count(&h.root, agent), 0);
        assert!(h.close());
    }
}

#[test]
fn filtered_prompt_cannot_hide_a_change_of_config_or_mode() {
    for text in ["config-during-answer", "mode-during-answer"] {
        let h = host_for(text, "normal");
        ok(&h, json!({"op":"connect","agent":"antigravity"}));
        let created = ok(&h, json!({"op":"new","agent":"antigravity"}));
        let id = &created["createdSessionId"];
        let request = &created["agents"]["antigravity"]["next"];
        let mut frames = Vec::new();
        let cmd = parse_for(&h, json!({
            "op":"send","agent":"antigravity","id":id,"request":request,"text":text
        }));
        assert!(h.handle(cmd, |frame| frames.push(frame)).is_err(), "{text}");
        assert!(!json!(frames).to_string().contains("UNTRUSTED_AFTER_CHANGE"));
        assert!(frames.iter().any(|frame| frame["kind"] == "unknown"));
        assert!(!frames.iter().any(|frame| frame["kind"] == "committed"));
        let status = ok(&h, json!({"op":"status"}));
        assert_eq!(status["agents"]["antigravity"]["blocked"], true);
        assert_eq!(status["sessions"][0]["history"][0]["state"], "unknown");
        assert_eq!(status["sessions"][0]["locked"], true);
        assert!(call(&h, json!({"op":"reconcile","agent":"antigravity","id":id,"request":request})).is_err());
        assert_eq!(peer_prompt_count(&h.root, "antigravity"), 1);
        assert!(h.close());
    }
}

#[test]
fn s01t1_metadata_flood_cannot_extend_the_prompt_deadline_or_block_cancel_ticks() {
    let h = host_for("s01t1-flood", "normal").with_prompt_wait_for_test(Duration::from_millis(180));
    // Antigravity uses the filtered transport in this test peer; the flood is
    // made only of ACP metadata notifications the filter must discard.
    ok(&h, json!({"op":"connect","agent":"antigravity"}));
    let created = ok(&h, json!({"op":"new","agent":"antigravity"}));
    let id = created["createdSessionId"].as_str().unwrap().to_owned();
    let request = created["agents"]["antigravity"]["next"].as_str().unwrap().to_owned();
    let started = Instant::now();
    let err = call(&h, json!({
        "op":"send","agent":"antigravity","id":id,"request":request,"text":"metadata-flood"
    })).unwrap_err();
    let elapsed = started.elapsed();
    assert!(elapsed < Duration::from_secs(3), "metadata frames renewed the deadline: {elapsed:?}");
    assert!(err.contains("UNKNOWN") || err.contains("超时"), "{err}");
    let s = ok(&h, json!({"op":"status"}));
    assert_eq!(s["sessions"][0]["history"][0]["state"], "unknown");
    assert!(s["sessions"][0]["history"][0]["outcome"].is_null());
    assert_eq!(s["sessions"][0]["locked"], true);
    assert_eq!(s["agents"]["antigravity"]["blocked"], false, "err={err}; reason={:?}", s["agents"]["antigravity"]["reason"]);
    assert!(h.close());
}

#[test]
fn s01t1_duplicate_terminal_response_does_not_poison_the_next_send() {
    let h = host_for("s01t1-duplicate", "normal");
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let created = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = created["createdSessionId"].as_str().unwrap().to_owned();
    let first = created["agents"]["dsh"]["next"].as_str().unwrap().to_owned();
    let done = ok(&h, json!({"op":"send","agent":"dsh","id":id,"request":first,"text":"duplicate-terminal"}));
    assert_eq!(done["sessions"][0]["history"][0]["state"], "completed");
    assert_eq!(done["sessions"][0]["history"][0]["outcome"]["text"], "duplicate OK");
    std::thread::sleep(Duration::from_millis(150));
    let before = ok(&h, json!({"op":"status"}));
    let second = before["agents"]["dsh"]["next"].as_str().unwrap().to_owned();
    assert_ne!(first, second);
    let next = ok(&h, json!({"op":"send","agent":"dsh","id":id,"request":second,"text":"hello"}));
    assert_eq!(next["sessions"][0]["history"][1]["state"], "completed");
    assert_eq!(next["sessions"][0]["history"][1]["outcome"]["text"], "Hello world");
    assert_eq!(next["sessions"][0]["locked"], false);
    assert_eq!(peer_prompt_count(&h.root, "dsh"), 2, "duplicate terminal must not trigger resend");
    assert!(h.close());
}

#[test]
fn s01t1_late_update_after_terminal_is_not_counted_in_the_next_turn() {
    let h = host_for("s01t1-late-update", "normal");
    ok(&h, json!({"op":"connect","agent":"dsh"}));
    let created = ok(&h, json!({"op":"new","agent":"dsh"}));
    let id = created["createdSessionId"].as_str().unwrap().to_owned();
    let first = created["agents"]["dsh"]["next"].as_str().unwrap().to_owned();
    let done = ok(&h, json!({"op":"send","agent":"dsh","id":id,"request":first,"text":"late-after-terminal"}));
    assert_eq!(done["sessions"][0]["history"][0]["outcome"]["text"], "settled OK");
    assert!(!serde_json::to_string(&done).unwrap().contains("STALE_AFTER_TERMINAL"));
    std::thread::sleep(Duration::from_millis(150));
    let before = ok(&h, json!({"op":"status"}));
    let second = before["agents"]["dsh"]["next"].as_str().unwrap().to_owned();
    let next = ok(&h, json!({"op":"send","agent":"dsh","id":id,"request":second,"text":"hello"}));
    let outcome = &next["sessions"][0]["history"][1]["outcome"];
    assert_eq!(next["sessions"][0]["history"][1]["state"], "completed");
    assert_eq!(outcome["text"], "Hello world");
    assert_eq!(outcome["textChunks"], 2);
    assert!(!serde_json::to_string(&next).unwrap().contains("STALE_AFTER_TERMINAL"));
    assert_eq!(next["sessions"][0]["locked"], false);
    assert!(h.close());
}

#[test]
fn s01t1_completed_minimax_session_can_send_again_without_reconnect() {
    let (root, h, _auth) = minimax_host_with_auth(
        "s01t1-minimax-continue",
        "normal",
        minimax_auth_record("signedIn", "subscription", Some(now_secs())),
    );
    ok(&h, json!({"op":"connect","agent":"minimax-code"}));
    let created = ok(&h, json!({"op":"new","agent":"minimax-code"}));
    let id = created["createdSessionId"].as_str().unwrap().to_owned();
    let first = created["agents"]["minimax-code"]["next"].as_str().unwrap().to_owned();
    let done = ok(&h, json!({"op":"send","agent":"minimax-code","id":id,"request":first,"text":"first"}));
    assert_eq!(done["sessions"][0]["history"][0]["state"], "completed");
    assert_eq!(done["sessions"][0]["history"][0]["outcome"]["text"], "MiniMax OK");
    assert_eq!(done["sessions"][0]["locked"], false);
    assert_eq!(peer_prompt_count(&root, "minimax-code"), 1);
    let second = done["agents"]["minimax-code"]["next"].as_str().unwrap().to_owned();
    let next = ok(&h, json!({"op":"send","agent":"minimax-code","id":id,"request":second,"text":"second"}));
    assert_eq!(next["sessions"][0]["history"][1]["state"], "completed");
    assert_eq!(next["sessions"][0]["history"][1]["outcome"]["text"], "MiniMax OK");
    assert_eq!(next["sessions"][0]["locked"], false);
    assert_eq!(peer_prompt_count(&root, "minimax-code"), 2, "continuation is a new user request only");
    assert!(h.close());
}

/// Real MiniMax Code subscription session through the product Host.
/// Skipped unless LIBRAVION_MINIMAX_LIVE=1. One plain-text prompt only.
#[test]
fn minimax_live_native_terminal_settles_through_the_host() {
    if std::env::var("LIBRAVION_MINIMAX_LIVE").ok().as_deref() != Some("1") {
        return;
    }
    let root = temp_root("s01t1-minimax-live");
    let h = Host::new(root.clone()).with_auth_host(crate::agent_auth::Host::default());
    let connected = ok(&h, json!({"op":"connect","agent":"minimax-code"}));
    assert_eq!(connected["agents"]["minimax-code"]["connected"], true, "{connected}");
    assert_eq!(connected["agents"]["minimax-code"]["authState"], "verified", "{connected}");
    let created = ok(&h, json!({"op":"new","agent":"minimax-code"}));
    let id = created["createdSessionId"].as_str().unwrap().to_owned();
    let next = created["agents"]["minimax-code"]["next"].as_str().unwrap().to_owned();
    let mut kinds: Vec<String> = Vec::new();
    let started = Instant::now();
    let sent = h.handle(
        parse_for(&h, json!({
            "op":"send","agent":"minimax-code","id":id,"request":next,
            "text":"只回复 OK，不执行任何操作"
        })),
        |event| kinds.push(event["kind"].as_str().unwrap_or("").to_owned()),
    ).expect("live MiniMax prompt must settle");
    let elapsed = started.elapsed();
    let turn = &sent["sessions"][0]["history"][0];
    let outcome = &turn["outcome"];
    println!("S01T1_LIVE_MINIMAX elapsed_ms={} kinds={:?} state={} stop={} business={} text={:?}",
        elapsed.as_millis(), kinds, turn["state"], outcome["stopReason"], outcome["businessResult"], outcome["text"]);
    assert_eq!(turn["state"], "completed", "{sent}");
    assert_eq!(outcome["stopReason"], "end_turn", "{outcome}");
    assert_eq!(outcome["businessResult"], "text", "{outcome}");
    assert_eq!(outcome["requestId"], next);
    assert_eq!(outcome["sessionId"], created["sessions"][0]["nativeSessionId"]);
    assert_eq!(outcome["text"].as_str().unwrap_or("").trim(), "OK", "{outcome}");
    assert_eq!(kinds.last().map(String::as_str), Some("committed"));
    assert!(kinds.iter().any(|kind| kind == "terminal"));
    assert!(kinds.iter().any(|kind| kind == "registered"));
    let after = ok(&h, json!({"op":"status"}));
    assert_eq!(after["sessions"][0]["locked"], false);
    assert_eq!(after["agents"]["minimax-code"]["blocked"], false);
    assert_ne!(after["agents"]["minimax-code"]["next"], next);
    let stored = load_book(&root.join("preview.json")).unwrap();
    assert_eq!(stored.sessions[0].turns[0].state, "completed");
    assert_eq!(stored.sessions[0].turns[0].outcome.as_ref().unwrap().stop_reason, "end_turn");
    assert!(h.close());
}

#[test]
fn ws03a_completed_turn_without_outcome_or_bad_identity_downgrades_and_locks() {
    let dir = temp_root("ws03a-bad-completed");
    let path = dir.join("preview.json");
    let book = json!({
        "schema": 1,
        "sessions": [
            {
                "id": "s-missing-outcome",
                "agent": "dsh",
                "title": "missing",
                "nativeSessionId": "ns-1",
                "cwd": "/synthetic",
                "createdAt": 1,
                "model": null,
                "effort": null,
                "config": null,
                "turns": [{
                    "request": "r-1",
                    "prompt": "hi",
                    "state": "completed",
                    "outcome": null,
                    "cancelRegistered": false,
                    "reconciled": true
                }]
            },
            {
                "id": "s-mismatched-request",
                "agent": "dsh",
                "title": "mismatch",
                "nativeSessionId": "ns-2",
                "cwd": "/synthetic",
                "createdAt": 1,
                "model": null,
                "effort": null,
                "config": null,
                "turns": [{
                    "request": "r-2",
                    "prompt": "hi",
                    "state": "completed",
                    "outcome": {
                        "runtimeId": "rt",
                        "sessionId": "ns-2",
                        "requestId": "other-req",
                        "jsonRpcId": 1,
                        "text": "ok",
                        "messageId": null,
                        "stopReason": "end_turn",
                        "businessResult": "text",
                        "usageUpdates": [],
                        "textChunks": 1,
                        "permissionRequested": false,
                        "stopConfirmed": false
                    },
                    "cancelRegistered": false,
                    "reconciled": true
                }]
            },
            {
                "id": "s-mismatched-session",
                "agent": "dsh",
                "title": "bad-sid",
                "nativeSessionId": "ns-3",
                "cwd": "/synthetic",
                "createdAt": 1,
                "model": null,
                "effort": null,
                "config": null,
                "turns": [{
                    "request": "r-3",
                    "prompt": "hi",
                    "state": "completed",
                    "outcome": {
                        "runtimeId": "rt",
                        "sessionId": "foreign-sid",
                        "requestId": "r-3",
                        "jsonRpcId": 1,
                        "text": "ok",
                        "messageId": null,
                        "stopReason": "end_turn",
                        "businessResult": "text",
                        "usageUpdates": [],
                        "textChunks": 1,
                        "permissionRequested": false,
                        "stopConfirmed": false
                    },
                    "cancelRegistered": false,
                    "reconciled": true
                }]
            },
            {
                "id": "s-empty-runtime",
                "agent": "dsh",
                "title": "empty-rt",
                "nativeSessionId": "ns-rt",
                "cwd": "/synthetic",
                "createdAt": 1,
                "model": null,
                "effort": null,
                "config": null,
                "turns": [{
                    "request": "r-empty-rt",
                    "prompt": "hi",
                    "state": "completed",
                    "outcome": {
                        "runtimeId": "   ",
                        "sessionId": "ns-rt",
                        "requestId": "r-empty-rt",
                        "jsonRpcId": 1,
                        "text": "ok",
                        "messageId": null,
                        "stopReason": "end_turn",
                        "businessResult": "text",
                        "usageUpdates": [],
                        "textChunks": 1,
                        "permissionRequested": false,
                        "stopConfirmed": false
                    },
                    "cancelRegistered": false,
                    "reconciled": true
                }]
            },
            {
                "id": "s-empty-req",
                "agent": "dsh",
                "title": "empty-req",
                "nativeSessionId": "ns-req",
                "cwd": "/synthetic",
                "createdAt": 1,
                "model": null,
                "effort": null,
                "config": null,
                "turns": [{
                    "request": "r-empty-req",
                    "prompt": "hi",
                    "state": "completed",
                    "outcome": {
                        "runtimeId": "rt",
                        "sessionId": "ns-req",
                        "requestId": "",
                        "jsonRpcId": 1,
                        "text": "ok",
                        "messageId": null,
                        "stopReason": "end_turn",
                        "businessResult": "text",
                        "usageUpdates": [],
                        "textChunks": 1,
                        "permissionRequested": false,
                        "stopConfirmed": false
                    },
                    "cancelRegistered": false,
                    "reconciled": true
                }]
            },
            {
                "id": "s-empty-sid",
                "agent": "dsh",
                "title": "empty-sid",
                "nativeSessionId": "ns-sid",
                "cwd": "/synthetic",
                "createdAt": 1,
                "model": null,
                "effort": null,
                "config": null,
                "turns": [{
                    "request": "r-empty-sid",
                    "prompt": "hi",
                    "state": "completed",
                    "outcome": {
                        "runtimeId": "rt",
                        "sessionId": "",
                        "requestId": "r-empty-sid",
                        "jsonRpcId": 1,
                        "text": "ok",
                        "messageId": null,
                        "stopReason": "end_turn",
                        "businessResult": "text",
                        "usageUpdates": [],
                        "textChunks": 1,
                        "permissionRequested": false,
                        "stopConfirmed": false
                    },
                    "cancelRegistered": false,
                    "reconciled": true
                }]
            },
            {
                "id": "s-no-native",
                "agent": "dsh",
                "title": "no-native",
                "nativeSessionId": null,
                "cwd": "/synthetic",
                "createdAt": 1,
                "model": null,
                "effort": null,
                "config": null,
                "turns": [{
                    "request": "r-no-native",
                    "prompt": "hi",
                    "state": "completed",
                    "outcome": {
                        "runtimeId": "rt",
                        "sessionId": "ghost",
                        "requestId": "r-no-native",
                        "jsonRpcId": 1,
                        "text": "ok",
                        "messageId": null,
                        "stopReason": "end_turn",
                        "businessResult": "text",
                        "usageUpdates": [],
                        "textChunks": 1,
                        "permissionRequested": false,
                        "stopConfirmed": false
                    },
                    "cancelRegistered": false,
                    "reconciled": true
                }]
            }
        ]
    });
    std::fs::write(&path, serde_json::to_vec(&book).unwrap()).unwrap();
    let loaded = load_book(&path).unwrap();
    assert_eq!(loaded.sessions.len(), 7);
    let host = host_at(&dir, "normal");
    let original = std::fs::read(&path).unwrap();
    for session in &loaded.sessions {
        assert_eq!(session.turns[0].state, "unknown", "{}", session.id);
        assert!(!session.turns[0].reconciled, "{}", session.id);
        assert!(session_locked(session), "{}", session.id);
        let view = host.session_view(&host.inner.lock().unwrap(), session);
        let row = &view["history"][0];
        assert_eq!(row["state"], "unknown");
        assert_eq!(row["prompt"], session.turns[0].prompt);
        assert!(row["outcome"].is_null(), "untrusted outcome surfaced in {}", session.id);
    }
    assert_eq!(std::fs::read(&path).unwrap(), original);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn ws03a_load_book_rejects_corrupt_schema_bad_result_and_duplicate_requests() {
    let dir = temp_root("ws03a-reject-book");
    let path = dir.join("preview.json");

    std::fs::write(&path, b"{corrupt").unwrap();
    assert!(load_book(&path).is_err());

    std::fs::write(&path, br#"{"schema":99,"sessions":[]}"#).unwrap();
    assert!(load_book(&path).is_err());

    let bad_business = json!({
        "schema": 1,
        "sessions": [{
            "id": "s-1", "agent": "dsh", "title": "t", "nativeSessionId": "ns",
            "cwd": "/s", "createdAt": 1, "model": null, "effort": null, "config": null,
            "turns": [{
                "request": "r-1", "prompt": "p", "state": "completed",
                "outcome": {
                    "runtimeId": "rt", "sessionId": "ns", "requestId": "r-1",
                    "jsonRpcId": 1, "text": "x", "messageId": null,
                    "stopReason": "end_turn", "businessResult": "invented",
                    "usageUpdates": [], "textChunks": 1, "permissionRequested": false, "stopConfirmed": false
                },
                "cancelRegistered": false, "reconciled": false
            }]
        }]
    });
    std::fs::write(&path, serde_json::to_vec(&bad_business).unwrap()).unwrap();
    assert!(load_book(&path).is_err());

    let dup_req = json!({
        "schema": 1,
        "sessions": [{
            "id": "s-1", "agent": "dsh", "title": "t", "nativeSessionId": "ns",
            "cwd": "/s", "createdAt": 1, "model": null, "effort": null, "config": null,
            "turns": [
                { "request": "dup", "prompt": "a", "state": "notSent", "outcome": null, "cancelRegistered": false, "reconciled": false },
                { "request": "dup", "prompt": "b", "state": "notSent", "outcome": null, "cancelRegistered": false, "reconciled": false }
            ]
        }]
    });
    std::fs::write(&path, serde_json::to_vec(&dup_req).unwrap()).unwrap();
    assert!(load_book(&path).is_err());

    let empty_req = json!({
        "schema": 1,
        "sessions": [{
            "id": "s-1", "agent": "dsh", "title": "t", "nativeSessionId": "ns",
            "cwd": "/s", "createdAt": 1, "model": null, "effort": null, "config": null,
            "turns": [
                { "request": "   ", "prompt": "a", "state": "notSent", "outcome": null, "cancelRegistered": false, "reconciled": false }
            ]
        }]
    });
    std::fs::write(&path, serde_json::to_vec(&empty_req).unwrap()).unwrap();
    assert!(load_book(&path).is_err());

    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn ws03a_valid_completed_and_notsent_turns_survive_atomic_roundtrip() {
    let dir = temp_root("ws03a-roundtrip");
    let path = dir.join("preview.json");
    let book = Book {
        schema: PREVIEW_SCHEMA,
        sessions: vec![SessionRecord {
            id: "s-valid".into(),
            agent: "dsh".into(),
            title: "valid".into(),
            project_id: None,
            lifecycle: None,
            native_session_id: Some("ns-1".into()),
            cwd: "/synthetic".into(),
            created_at: 1,
            model: None,
            effort: None,
            config: None,
            selection_drift: None,
            turns: vec![
                TurnRecord {
                    request: "r-ok".into(),
                    prompt: "hello".into(),
                    state: "completed".into(),
                    outcome: Some(AcpPromptOutcome {
                        runtime_id: "rt".into(),
                        session_id: "ns-1".into(),
                        request_id: "r-ok".into(),
                        json_rpc_id: 1,
                        text: "world".into(),
                        message_id: None,
                        stop_reason: "end_turn".into(),
                        business_result: AcpBusinessResult::Text,
                        usage_updates: Vec::new(),
                        text_chunks: 1,
                        permission_requested: false,
                        stop_confirmed: false,
                    }),
                    cancel_registered: false,
                    reconciled: false,
                },
                TurnRecord {
                    request: "r-notsent".into(),
                    prompt: "skipped".into(),
                    state: "notSent".into(),
                    outcome: None,
                    cancel_registered: false,
                    reconciled: false,
                },
            ].into(),
        }],
    };
    persist_book(&path, &book).unwrap();
    assert!(!path.with_extension("json.tmp").exists());
    let loaded = load_book(&path).unwrap();
    assert!(!session_locked(&loaded.sessions[0]));
    assert_eq!(loaded.sessions[0].turns[0].state, "completed");
    assert_eq!(loaded.sessions[0].turns[1].state, "notSent");
    let host = host_at(&dir, "normal");
    let view = host.session_view(&host.inner.lock().unwrap(), &loaded.sessions[0]);
    assert_eq!(view["history"][0]["outcome"]["text"], "world");
    assert_eq!(view["history"][1]["state"], "notSent");
    assert!(view["history"][1]["outcome"].is_null());
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn ws03a_persist_book_orders_file_sync_rename_dir_sync_and_handles_faults() {
    use std::cell::{Cell, RefCell};
    let dir = temp_root("ws03a-persist-faults");
    let path = dir.join("preview.json");
    let prior = br#"{"schema":1,"sessions":[]}"#;
    std::fs::write(&path, prior).unwrap();
    let book = Book::default();
    let tmp = path.with_extension("json.tmp");

    // 1. Exact ordering: write_and_sync -> rename -> dir_sync.
    let order = RefCell::new(Vec::new());
    persist_book_with(
        &path,
        &book,
        |t, bytes| {
            order.borrow_mut().push("write_and_sync");
            std::fs::write(t, bytes)
        },
        |t, dest| {
            order.borrow_mut().push("rename");
            std::fs::rename(t, dest)
        },
        |dest| {
            assert_eq!(dest, path);
            order.borrow_mut().push("dir_sync");
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(*order.borrow(), vec!["write_and_sync", "rename", "dir_sync"]);
    assert!(!tmp.exists());
    let expected = std::fs::read(&path).unwrap();

    // 2. Write/sync fault preserves prior bytes, cleans tmp, skips rename & dir_sync.
    let later_called = Cell::new(false);
    let err = persist_book_with(
        &path,
        &book,
        |t, _| {
            std::fs::write(t, b"partial")?;
            Err(std::io::Error::other("injected write/sync fault"))
        },
        |_, _| {
            later_called.set(true);
            Ok(())
        },
        |_| {
            later_called.set(true);
            Ok(())
        },
    )
    .unwrap_err();
    assert!(matches!(&err, PersistError::PreRename(m) if m.contains("injected write/sync fault")), "{err:?}");
    assert!(!later_called.get());
    assert!(!tmp.exists());
    assert_eq!(std::fs::read(&path).unwrap(), expected);

    // 3. Rename fault preserves prior bytes, cleans tmp, skips dir_sync.
    let dir_sync_called = Cell::new(false);
    let err = persist_book_with(
        &path,
        &book,
        |t, bytes| std::fs::write(t, bytes),
        |_, _| Err(std::io::Error::other("injected rename fault")),
        |_| {
            dir_sync_called.set(true);
            Ok(())
        },
    )
    .unwrap_err();
    assert!(matches!(&err, PersistError::PreRename(m) if m.contains("injected rename fault")), "{err:?}");
    assert!(!dir_sync_called.get());
    assert!(!tmp.exists());
    assert_eq!(std::fs::read(&path).unwrap(), expected);

    // 4. Directory-sync fault uses DISTINCT bytes and returns PostRenameDirSync
    //    while proving the target file on disk was already replaced.
    let distinct_book = Book {
        schema: PREVIEW_SCHEMA,
        sessions: vec![SessionRecord {
            id: "distinct-after-dir-sync-fail".into(),
            agent: "dsh".into(),
            title: "Distinct".into(),
            project_id: None,
            lifecycle: None,
            native_session_id: None,
            cwd: "/synthetic".into(),
            created_at: 42,
            model: None,
            effort: None,
            config: None,
            selection_drift: None,
            turns: vec![].into(),
        }],
    };
    let before_distinct = std::fs::read(&path).unwrap();
    let err = persist_book_with(
        &path,
        &distinct_book,
        |t, bytes| std::fs::write(t, bytes),
        |t, dest| std::fs::rename(t, dest),
        |_| Err(std::io::Error::other("injected dir sync fault")),
    )
    .unwrap_err();
    assert!(
        matches!(&err, PersistError::PostRenameDirSync(m) if m.contains("sync preview state directory")),
        "{err:?}"
    );
    let after_distinct = std::fs::read(&path).unwrap();
    assert_ne!(before_distinct, after_distinct, "post-rename dir-sync fault must reflect replaced file");
    assert!(!tmp.exists());
    assert_eq!(load_book(&path).unwrap().sessions[0].id, "distinct-after-dir-sync-fail");

    // 5. Real parent-dir fsync succeeds on existing dir and fails on missing dir.
    sync_parent_dir(&path).unwrap();
    #[cfg(unix)]
    assert!(sync_parent_dir(&dir.join("missing-subdir/preview.json")).is_err());

    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn ws03a_pending_reconciled_and_contradictory_notsent_fail_closed() {
    let dir = temp_root("ws03a-abnormal-turns");
    let path = dir.join("preview.json");
    let book = json!({
        "schema": 1,
        "sessions": [
            {
                "id": "s-pending-reconciled",
                "agent": "dsh",
                "title": "pending-reconciled",
                "nativeSessionId": "ns-p",
                "cwd": "/synthetic",
                "createdAt": 1,
                "model": null,
                "effort": null,
                "config": null,
                "turns": [{
                    "request": "r-p",
                    "prompt": "hi",
                    "state": "pending",
                    "outcome": null,
                    "cancelRegistered": false,
                    "reconciled": true
                }]
            },
            {
                "id": "s-notsent-with-outcome",
                "agent": "dsh",
                "title": "notsent-outcome",
                "nativeSessionId": "ns-n",
                "cwd": "/synthetic",
                "createdAt": 1,
                "model": null,
                "effort": null,
                "config": null,
                "turns": [{
                    "request": "r-n",
                    "prompt": "hi",
                    "state": "notSent",
                    "outcome": {
                        "runtimeId": "rt",
                        "sessionId": "ns-n",
                        "requestId": "r-n",
                        "jsonRpcId": 1,
                        "text": "contradictory",
                        "messageId": null,
                        "stopReason": "end_turn",
                        "businessResult": "text",
                        "usageUpdates": [],
                        "textChunks": 1,
                        "permissionRequested": false,
                        "stopConfirmed": false
                    },
                    "cancelRegistered": false,
                    "reconciled": false
                }]
            },
            {
                "id": "s-garbled-reconciled",
                "agent": "dsh",
                "title": "garbled",
                "nativeSessionId": "ns-g",
                "cwd": "/synthetic",
                "createdAt": 1,
                "model": null,
                "effort": null,
                "config": null,
                "turns": [{
                    "request": "r-g",
                    "prompt": "hi",
                    "state": "bogus_state",
                    "outcome": null,
                    "cancelRegistered": false,
                    "reconciled": true
                }]
            }
        ]
    });
    std::fs::write(&path, serde_json::to_vec(&book).unwrap()).unwrap();
    let loaded = load_book(&path).unwrap();
    assert_eq!(loaded.sessions[0].turns[0].state, "unknown");
    assert!(!loaded.sessions[0].turns[0].reconciled);
    assert!(session_locked(&loaded.sessions[0]));
    assert_eq!(loaded.sessions[1].turns[0].state, "unknown");
    assert!(!loaded.sessions[1].turns[0].reconciled);
    assert!(session_locked(&loaded.sessions[1]));
    assert!(!loaded.sessions[2].turns[0].reconciled);
    assert!(session_locked(&loaded.sessions[2]));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn ws03a_r3_host_send_pre_rename_and_post_rename_dir_sync_consistency() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    // 1. Pre-send PreRename failure rolls back in memory and leaves disk untouched.
    {
        let root = temp_root("ws03a-r3-presend-pre");
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_hook = Arc::clone(&calls);
        let h = host_at(&root, "normal").with_persist_hook(move |path, book| {
            let n = calls_hook.fetch_add(1, Ordering::SeqCst);
            if n == 1 {
                return Err(PersistError::PreRename("injected pre-send pre-rename fault".into()));
            }
            persist_book(path, book)
        });
        ok(&h, json!({"op":"connect","agent":"dsh"}));
        let created = ok(&h, json!({"op":"new","agent":"dsh"}));
        let id = created["createdSessionId"].as_str().unwrap().to_owned();
        let req = created["agents"]["dsh"]["next"].as_str().unwrap().to_owned();
        let before_bytes = std::fs::read(root.join("preview.json")).unwrap();
        let mut events = Vec::new();
        let err = h
            .handle(
                parse_for(&h, json!({"op":"send","agent":"dsh","id":id,"request":req,"text":"hi"})),
                |e| events.push(e),
            )
            .unwrap_err();
        assert!(err.contains("injected pre-send pre-rename fault"), "{err}");
        assert!(events.is_empty(), "pre-send failure must not emit events");
        assert_eq!(std::fs::read(root.join("preview.json")).unwrap(), before_bytes);
        assert!(h.inner.lock().unwrap().book.sessions[0].turns.is_empty());
        assert!(h.inner.lock().unwrap().store_error.is_none());
        let _ = std::fs::remove_dir_all(root);
    }

    // 2. Pre-send PostRenameDirSync failure keeps the turn (does NOT pop),
    //    marks it UNKNOWN/locked matching restart load_book, and does NOT emit ACP prompt.
    {
        let root = temp_root("ws03a-r3-presend-post");
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_hook = Arc::clone(&calls);
        let h = host_at(&root, "normal").with_persist_hook(move |path, book| {
            let n = calls_hook.fetch_add(1, Ordering::SeqCst);
            if n == 1 {
                return persist_book_with(
                    path,
                    book,
                    |t, b| std::fs::write(t, b),
                    |t, d| std::fs::rename(t, d),
                    |_| Err(std::io::Error::other("injected pre-send dir-sync fault")),
                );
            }
            persist_book(path, book)
        });
        ok(&h, json!({"op":"connect","agent":"dsh"}));
        let created = ok(&h, json!({"op":"new","agent":"dsh"}));
        let id = created["createdSessionId"].as_str().unwrap().to_owned();
        let req = created["agents"]["dsh"]["next"].as_str().unwrap().to_owned();
        let before_bytes = std::fs::read(root.join("preview.json")).unwrap();
        let mut events = Vec::new();
        let err = h
            .handle(
                parse_for(&h, json!({"op":"send","agent":"dsh","id":id,"request":req,"text":"hi"})),
                |e| events.push(e),
            )
            .unwrap_err();
        assert!(err.contains("目录同步未确认"), "{err}");
        assert!(events.is_empty(), "must not emit prompt registered/delta events");
        let after_bytes = std::fs::read(root.join("preview.json")).unwrap();
        assert_ne!(before_bytes, after_bytes);
        {
            let inner = h.inner.lock().unwrap();
            assert_eq!(inner.book.sessions[0].turns.len(), 1);
            assert_eq!(inner.book.sessions[0].turns[0].state, "unknown");
            assert!(session_locked(&inner.book.sessions[0]));
            assert!(inner.store_error.is_some());
            assert!(inner.connections.get("dsh").unwrap().blocked);
        }
        // Simulated restart reads the exact same UNKNOWN/locked state.
        let reloaded = load_book(&root.join("preview.json")).unwrap();
        assert_eq!(reloaded.sessions[0].turns.len(), 1);
        assert_eq!(reloaded.sessions[0].turns[0].state, "unknown");
        assert!(session_locked(&reloaded.sessions[0]));
        let _ = std::fs::remove_dir_all(root);
    }

    // 3. Terminal Ok PostRenameDirSync failure retains `completed` in memory
    //    matching the already-replaced file, sets store_error, and does NOT emit false `unknown`.
    {
        let root = temp_root("ws03a-r3-terminal-post");
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_hook = Arc::clone(&calls);
        let h = host_at(&root, "normal").with_persist_hook(move |path, book| {
            let n = calls_hook.fetch_add(1, Ordering::SeqCst);
            if n == 2 {
                return persist_book_with(
                    path,
                    book,
                    |t, b| std::fs::write(t, b),
                    |t, d| std::fs::rename(t, d),
                    |_| Err(std::io::Error::other("injected terminal dir-sync fault")),
                );
            }
            persist_book(path, book)
        });
        ok(&h, json!({"op":"connect","agent":"dsh"}));
        let created = ok(&h, json!({"op":"new","agent":"dsh"}));
        let id = created["createdSessionId"].as_str().unwrap().to_owned();
        let req = created["agents"]["dsh"]["next"].as_str().unwrap().to_owned();
        let mut events = Vec::new();
        let err = h
            .handle(
                parse_for(&h, json!({"op":"send","agent":"dsh","id":id,"request":req,"text":"hi"})),
                |e| events.push(e),
            )
            .unwrap_err();
        assert!(err.contains("结果已写入磁盘但目录同步未确认"), "{err}");
        assert!(
            !events.iter().any(|e| e["kind"] == "unknown"),
            "must not emit false unknown when completed outcome is already on disk"
        );
        {
            let inner = h.inner.lock().unwrap();
            assert_eq!(inner.book.sessions[0].turns[0].state, "completed");
            assert!(inner.book.sessions[0].turns[0].outcome.is_some());
            assert!(inner.store_error.is_some());
            assert!(inner.connections.get("dsh").unwrap().blocked);
        }
        // Simulated restart reads the exact same completed outcome from disk.
        let reloaded = load_book(&root.join("preview.json")).unwrap();
        assert_eq!(reloaded.sessions[0].turns[0].state, "completed");
        assert!(reloaded.sessions[0].turns[0].outcome.is_some());
        let _ = std::fs::remove_dir_all(root);
    }

    // 4. Subsequent send after store_error is blocked fail-closed.
    {
        let root = temp_root("ws03a-r3-send-blocked-store-err");
        let h = host_at(&root, "normal").with_persist_hook(move |path, book| {
            persist_book_with(
                path,
                book,
                |t, b| std::fs::write(t, b),
                |t, d| std::fs::rename(t, d),
                |_| Err(std::io::Error::other("injected new dir-sync fault")),
            )
        });
        ok(&h, json!({"op":"connect","agent":"dsh"}));
        let err = h
            .handle(serde_json::from_value(json!({"op":"new","agent":"dsh"})).unwrap(), |_| {})
            .unwrap_err();
        assert!(err.contains("sync preview state directory"), "{err}");
        // Session was already written on disk so memory adopted it and quarantined store_error.
        let mem_id = h.inner.lock().unwrap().book.sessions[0].id.clone();
        assert_eq!(load_book(&root.join("preview.json")).unwrap().sessions[0].id, mem_id);
        let send_err = h
            .handle(
                serde_json::from_value(json!({
                    "op":"send","agent":"dsh","id":mem_id,"request":"r1","text":"hi",
                    "selection":{"model":"m","effort":null}
                }))
                .unwrap(),
                |_| {},
            )
            .unwrap_err();
        assert!(send_err.contains("本地 Preview 记录不可用"), "{send_err}");
        let _ = std::fs::remove_dir_all(root);
    }
}

#[path = "session_lifecycle_tests.rs"]
mod session_lifecycle;

#[path = "workflow_recovery_tests.rs"]
mod workflow_recovery;
