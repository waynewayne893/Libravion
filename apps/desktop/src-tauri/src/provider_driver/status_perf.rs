//! Isolated native status benchmark. Same fixture and protocol on both revisions.
//! No Tauri webview, login, process launch, account probes or network.
use super::*;
use std::time::Instant;

fn fixture(count: usize, turns: usize) -> (tempfile::TempDir, native_preview::Host) {
    let dir = tempfile::tempdir().unwrap();
    let text: String = "合成段落，展示一段工作区说明。Synthetic data. ".chars().cycle().take(1024).collect();
    let sessions: Vec<_> = (0..count).map(|n| {
        let native = format!("s-{n}");
        let history: Vec<_> = (0..turns).map(|t| {
            let request = format!("test-{n}-{t}");
            json!({
                "request":request,"prompt":"合成请求","state":"completed",
                "cancelRegistered":false,"reconciled":false,
                "outcome":{"runtimeId":"rt","sessionId":native,"requestId":request,
                    "jsonRpcId":t,"text":text,"messageId":null,"stopReason":"end_turn",
                    "businessResult":"text","usageUpdates":[],"textChunks":16,
                    "permissionRequested":false,"stopConfirmed":false}
            })
        }).collect();
        json!({"id":format!("local-{n}"),"agent":"dsh","title":format!("会话 {n}"),
            "nativeSessionId":native,"createdAt":1,"cwd":"synthetic","turns":history})
    }).collect();
    std::fs::write(dir.path().join("preview.json"),
        serde_json::to_vec(&json!({"schema":1,"sessions":sessions})).unwrap()).unwrap();
    let h = native_preview::Host::new(dir.path().to_owned()).with_mac_opt_in_root(dir.path().to_owned());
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
    let tags: Vec<_> = snapshot["sessions"].as_array().unwrap().iter()
        .filter_map(|s| s["historyTag"].as_str()).collect();
    if tags.is_empty() { json!({"op":"status"}) }
    else { json!({"op":"status", "knownHistory":tags}) }
}

#[test]
#[ignore = "release benchmark on a synthetic, local Mac ledger"]
fn measure_status() {
    for (count, turns) in [(10, 5), (100, 20)] {
        let (_dir,h) = fixture(count, turns);
        let full = json!({"op":"status"});
        let snapshot = status(&h,&full);
        assert!(snapshot["storeError"].is_null());
        assert_eq!(snapshot["sessions"].as_array().unwrap().len(), count);
        assert!(snapshot["sessions"].as_array().unwrap().iter().all(|s|
            s["history"].as_array().unwrap().len()==turns &&
            s["history"][0]["outcome"]["text"].as_str().unwrap().chars().count()==1024));
        let actions = [full,poll(&snapshot)];
        let mut times = [Vec::new(),Vec::new()];
        let mut sizes = [0;2];
        for r in 0..35 {
            for i in [r%2,1-r%2] {
                let start = Instant::now();
                let view = status(&h,&actions[i]);
                let payload = serde_json::to_vec(&view).unwrap();
                let us = start.elapsed().as_secs_f64()*1e6;
                assert!(view["storeError"].is_null());
                assert_eq!(view["sessions"].as_array().unwrap().len(), count);
                if r >= 4 { times[i].push(us); }
                sizes[i] = payload.len();
            }
        }
        for (i, label) in ["full","poll"].iter().enumerate() {
            let t = &mut times[i];
            t.sort_by(f64::total_cmp);
            println!("P0_STATUS {}", json!({"sessions":count,"turns":turns,"operation":label,
                "known":actions[i]["knownHistory"].as_array().map_or(0, Vec::len),
                "samples":t.len(),"requestBytes":serde_json::to_vec(&actions[i]).unwrap().len(),
                "responseBytes":sizes[i],"p50us":t[15],"p95us":t[29],"q1us":t[7],"q3us":t[23]}));
        }
    }
}
