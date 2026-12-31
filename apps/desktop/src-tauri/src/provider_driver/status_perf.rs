//! Isolated native status benchmark. Same fixture and protocol on both revisions.
//! No Tauri webview, login, process launch, account probes or network.
use super::*;
use std::time::Instant;

fn fixture(count: usize, turns: usize) -> (tempfile::TempDir, native_preview::Host) {
    let dir = tempfile::tempdir().unwrap();
    let text: String = "合成段落，展示一段工作区说明。Synthetic data. "
        .chars()
        .cycle()
        .take(1024)
        .collect();
    let sessions: Vec<_> = (0..count)
        .map(|n| {
            let native = format!("s-{n}");
            let history: Vec<_> = (0..turns)
                .map(|t| {
                    let request = format!("test-{n}-{t}");
                    json!({
                        "request":request,"prompt":"合成请求","state":"completed",
                        "cancelRegistered":false,"reconciled":false,
                        "outcome":{"runtimeId":"rt","sessionId":native,"requestId":request,
                            "jsonRpcId":t,"text":text,"messageId":null,"stopReason":"end_turn",
                            "businessResult":"text","usageUpdates":[],"textChunks":16,
                            "permissionRequested":false,"stopConfirmed":false}
                    })
                })
                .collect();
            json!({"id":format!("local-{n}"),"agent":"dsh","title":format!("会话 {n}"),
            "nativeSessionId":native,"createdAt":1,"cwd":"synthetic","turns":history})
        })
        .collect();
    std::fs::write(
        dir.path().join("preview.json"),
        serde_json::to_vec(&json!({"schema":1,"sessions":sessions})).unwrap(),
    )
    .unwrap();
    let h = native_preview::Host::new(dir.path().to_owned())
        .with_mac_opt_in_root(dir.path().to_owned());
    (dir, h)
}

fn status(h: &native_preview::Host, action: &Value) -> Value {
    let Some(Route::Acp(None, cmd)) = route(json!({"provider":null,"action":action})) else {
        panic!("invalid status route")
    };
    assert!(!acp::needs_admission(&cmd));
    h.handle_ipc(cmd, |_| panic!("unexpected stream")).unwrap()
}

fn poll(snapshot: &Value) -> Value {
    let tags: Vec<_> = snapshot["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|s| s["historyTag"].as_str())
        .collect();
    if tags.is_empty() {
        json!({"op":"status"})
    } else {
        json!({"op":"status", "knownHistory":tags})
    }
}

#[test]
#[ignore = "release benchmark on a synthetic, local Mac ledger"]
fn measure_status() {
    for (count, turns) in [(10, 5), (100, 20)] {
        let (_dir, h) = fixture(count, turns);
        let full = json!({"op":"status"});
        let snapshot = status(&h, &full);
        assert!(snapshot["storeError"].is_null());
        assert_eq!(snapshot["sessions"].as_array().unwrap().len(), count);
        assert!(snapshot["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .all(|s| s["history"].as_array().unwrap().len() == turns
                && s["history"][0]["outcome"]["text"]
                    .as_str()
                    .unwrap()
                    .chars()
                    .count()
                    == 1024));
        let actions = [full, poll(&snapshot)];
        let mut times = [Vec::new(), Vec::new()];
        let mut sizes = [0; 2];
        for r in 0..35 {
            for i in [r % 2, 1 - r % 2] {
                let start = Instant::now();
                let view = status(&h, &actions[i]);
                let payload = serde_json::to_vec(&view).unwrap();
                let us = start.elapsed().as_secs_f64() * 1e6;
                assert!(view["storeError"].is_null());
                assert_eq!(view["sessions"].as_array().unwrap().len(), count);
                if r >= 4 {
                    times[i].push(us);
                }
                sizes[i] = payload.len();
            }
        }
        for (i, label) in ["full", "poll"].iter().enumerate() {
            let t = &mut times[i];
            t.sort_by(f64::total_cmp);
            println!(
                "P0_STATUS {}",
                json!({"sessions":count,"turns":turns,"operation":label,
                "known":actions[i]["knownHistory"].as_array().map_or(0, Vec::len),
                "samples":t.len(),"requestBytes":serde_json::to_vec(&actions[i]).unwrap().len(),
                "responseBytes":sizes[i],"p50us":t[15],"p95us":t[29],"q1us":t[7],"q3us":t[23]})
            );
        }
    }
}

#[test]
fn recent_status_pages_are_bounded_read_only_and_match_the_full_projection() {
    let (dir, h) = fixture(2, 76);
    let full = status(&h, &json!({"op":"status"}));
    let tail = status(&h, &json!({"op":"status","recent":true}));
    let row = &tail["sessions"][0];
    let all = full["sessions"][0]["history"].as_array().unwrap();
    assert_eq!(row["historyOffset"], 68);
    assert_eq!(row["history"].as_array().unwrap(), &all[68..]);
    assert_eq!(row["historyTag"], full["sessions"][0]["historyTag"]);
    assert_eq!(status(&h, &poll(&tail))["sessions"][0]["historyUnchanged"], true);
    let action = |before| json!({"op":"historyPage","tag":row["historyTag"],"before":before});
    for (before, start) in [(68,36),(36,4),(4,0)] {
        let page = status(&h, &action(before));
        assert_eq!(page["id"], row["id"]);
        assert_eq!(page["historyTag"], row["historyTag"]);
        assert_eq!(page["historyOffset"], start);
        assert_eq!(page["history"].as_array().unwrap(), &all[start..before]);
    }
    let denied = |a: Value| {
        let Some(Route::Acp(None, cmd)) = route(json!({"action":a})) else { return };
        assert!(h.handle_ipc(cmd, |_| panic!("unexpected stream")).is_err());
    };
    denied(action(0));
    denied(action(77));
    denied(json!({"op":"historyPage","tag": "0".repeat(64),"before":68}));
    assert!(route(json!({"provider":"codex","action":action(68)})).is_none());
    let path = dir.path().join("preview.json");
    let mut book: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    book["sessions"][0]["turns"][0]["state"] = json!("unknown");
    std::fs::write(&path, serde_json::to_vec(&book).unwrap()).unwrap();
    denied(action(68));
    let reopened = native_preview::Host::new(dir.path().to_owned()).with_mac_opt_in_root(dir.path().to_owned());
    let locked = status(&reopened, &json!({"op":"status","recent":true}));
    assert_eq!(locked["sessions"][0]["history"].as_array().unwrap().len(), 76);
    assert!(locked["sessions"][0]["history"][0]["outcome"].is_null());
    assert!(locked["sessions"][0].get("historyOffset").is_none());
}

#[test]
fn cached_status_omits_only_matching_histories_and_never_trusts_a_changed_book() {
    let (dir, h) = fixture(2, 2);
    let full = status(&h, &json!({"op":"status"}));
    let action = poll(&full);
    let compact = status(&h, &action);
    assert!(compact["sessions"][0].get("history").is_none());
    assert_eq!(compact["sessions"][0]["historyUnchanged"], true);
    assert_eq!(
        compact["sessions"][0]["historyTag"],
        full["sessions"][0]["historyTag"]
    );
    assert_eq!(compact["agents"], full["agents"]);
    assert_eq!(compact["sessions"][0]["locked"], false);
    assert!(serde_json::to_vec(&compact).unwrap().len() < serde_json::to_vec(&full).unwrap().len());
    let mut partial = action.clone();
    partial["knownHistory"].as_array_mut().unwrap().remove(1);
    let mixed = status(&h, &partial);
    assert_eq!(mixed["sessions"][0], compact["sessions"][0]);
    assert_eq!(mixed["sessions"][1], full["sessions"][1]);
    assert!(route(json!({"provider":"codex","action":action})).is_none());
    assert!(route(json!({"action":{"op":"status","knownHistory":["not-a-tag"]}})).is_none());

    // Same lengths, different content, and a later UNKNOWN must revoke the old reference.
    let path = dir.path().join("preview.json");
    let mut book: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    book["sessions"][0]["turns"][0]["outcome"]["text"] = json!("changed");
    book["sessions"][1]["turns"][1]["state"] = json!("unknown");
    std::fs::write(&path, serde_json::to_vec(&book).unwrap()).unwrap();
    let conflict = status(&h, &action);
    assert!(conflict["storeError"].is_string());
    assert!(conflict["sessions"][0]["history"].is_array());
    assert_eq!(conflict["sessions"][0]["lifecycleBlocked"], true);
    let reopened = native_preview::Host::new(dir.path().to_owned())
        .with_mac_opt_in_root(dir.path().to_owned());
    let changed = status(&reopened, &action);
    assert_eq!(
        changed["sessions"][0]["history"][0]["outcome"]["text"],
        "changed"
    );
    assert_eq!(changed["sessions"][1]["locked"], true);
    assert_eq!(changed["sessions"][1]["history"][1]["state"], "unknown");
    assert!(changed["sessions"][1]["history"][1]["outcome"].is_null());
    assert!(status(&reopened, &poll(&changed))["sessions"][1]["history"].is_array());
}

#[test]
fn status_references_never_survive_reopening_the_identical_ledger() {
    let (dir, h) = fixture(1, 2);
    let snapshot = status(&h, &json!({"op":"status"}));
    let reopened = native_preview::Host::new(dir.path().to_owned())
        .with_mac_opt_in_root(dir.path().to_owned());
    let result = status(&reopened, &poll(&snapshot));
    assert_eq!(
        result["sessions"][0]["history"],
        snapshot["sessions"][0]["history"]
    );
}
