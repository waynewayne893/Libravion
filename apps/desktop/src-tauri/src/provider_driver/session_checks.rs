//! Exercise the same JSON boundary as the desktop with the repository's
//! synthetic ACP child. No installed provider or personal login is required.
use super::*;
use crate::native_preview::Host;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

fn host(root: &Path, scenario: &str) -> Host {
    let node = std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .map(|dir| dir.join(if cfg!(windows) { "node.exe" } else { "node" }))
        .find(|file| file.is_absolute() && file.is_file())
        .expect("Node on PATH for the synthetic ACP peer");
    let peer = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/native-preview-peer.mjs");
    Host::new(root.to_owned()).with_test_peer(node, peer, scenario)
}

fn request(op: Value) -> native_preview::Request {
    let payload = match op["op"].as_str() {
        Some("status" | "historyPage") => json!({"action":op}),
        _ => json!({"provider":"deepseek-harness", "action":op}),
    };
    let Some(Route::Acp(_, req)) = route(payload) else {
        panic!("expected a valid provider request")
    };
    req
}

fn call(h: &Host, op: Value) -> Value {
    h.handle_ipc(request(op), |_| {}).unwrap()
}

fn turn(view: &Value, text: &str) -> Value {
    let session = &view["sessions"][0];
    json!({"op":"send", "turn":{
        "kind":"acp", "id":session["id"], "request":view["agents"]["dsh"]["next"],
        "selection":{"model":session["model"],"effort":session["effort"]}, "text":text
    }})
}

#[test]
fn public_status_retains_only_account_flash_across_revisions_and_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let h = host(tmp.path(), "normal");
    let raw = json!({"op":"poll","known":[],"recent":true});
    assert!(route(json!({"action":raw})).is_none());
    assert!(serde_json::from_value::<native_preview::Request>(raw).is_err());
    assert!(
        route(json!({"action":{"op":"status","knownHistory":["bad"],"recent":true}})).is_none()
    );
    call(&h, json!({"op":"connect"}));
    let opened = call(&h, json!({"op":"new"}));
    let models = &opened["sessions"][0]["config"]["models"];
    assert_eq!(models.as_array().unwrap().len(), 1);
    assert_eq!(models[0]["group"], "deepseek-account");
    assert_eq!(models[0]["name"], "DeepSeek-V4.1-Flash");
    let first = turn(&opened, "first");
    let sent = call(&h, first.clone());
    let history = &sent["sessions"][0]["history"];
    assert_eq!(history[0]["state"], "completed");
    let recent = json!({"op":"status","recent":true,"knownHistory":[]});
    let full = call(&h, recent);
    let entry = &full["sessions"][0];
    let tag = entry["historyTag"].as_str().unwrap();
    assert_eq!(entry["history"], *history);
    assert_eq!(entry["flashSelected"], true);
    assert_eq!(entry["config"]["models"], *models);
    let known = json!({"op":"status","recent":true,"knownHistory":[tag]});
    let compact = call(&h, known.clone());
    let row = &compact["sessions"][0];
    assert_eq!(row["historyUnchanged"], true);
    assert!(row.get("history").is_none());
    assert_eq!(row["flashSelected"], true);
    assert_eq!(row["config"]["models"], *models);
    assert!(call(&h, first)["notSent"].is_object());
    call(&h, turn(&compact, "second"));
    assert!(h.close());
    drop(h);
    let h = host(tmp.path(), "normal");
    let restored = call(&h, known);
    let row = &restored["sessions"][0];
    assert_eq!(row["id"], entry["id"]);
    assert_eq!(row["nativeSessionId"], entry["nativeSessionId"]);
    assert_eq!(row["open"], false);
    assert_ne!(row["historyTag"], tag);
    assert_eq!(row["history"].as_array().unwrap().len(), 2);
    assert_eq!(row["history"][0], history[0]);
    assert_eq!(row["history"][1]["state"], "completed");
    assert!(h.close());
}

fn prompt_count(root: &Path) -> Option<usize> {
    std::fs::read_to_string(root.join("workspaces/dsh/peer-prompt-count.txt"))
        .ok()?
        .parse()
        .ok()
}

fn cancel(open: &Value) -> Value {
    json!({"op":"cancel","binding":{
        "kind":"acp", "id":open["sessions"][0]["id"], "request":open["agents"]["dsh"]["next"]
    }})
}

// One ACP launch is not necessarily one Windows process. ProcessTree::active
// counts the entire Job Object. Count starts separately, retain the IDs and
// check for growth during the idle period and after another job exits.
fn check_single_launch(row: &Value, initial: Option<&Value>) {
    assert_eq!(row["connected"], true);
    assert_eq!(row["hello"]["protocolVersion"], 1);
    assert_eq!(row["startAttempts"], 1);
    let active = row["jobActive"].as_u64().expect("missing process count");
    #[cfg(windows)]
    assert!(active > 0, "empty Job Object");
    #[cfg(not(windows))]
    assert_eq!(active, 1);
    if let Some(first) = initial {
        assert_eq!(first["startAttempts"], 1);
        assert_eq!(row["runtime"], first["runtime"]);
        assert_eq!(row["transport"], first["transport"]);
        assert!(active <= first["jobActive"].as_u64().unwrap(), "job grew without a new launch");
    }
}

// Four real child processes, separate data roots, one host per window.
// This does not change the single dispatch slot of any one workspace.
fn exercise_lanes(idle: Duration) {
    let roots: Vec<_> = (0..4)
        .map(|i| {
            tempfile::Builder::new()
                .prefix(&format!("并行 {i} 工作区 "))
                .tempdir()
                .unwrap()
        })
        .collect();
    let hosts: Vec<_> = roots.iter().map(|dir| host(dir.path(), "normal")).collect();
    let opened: Vec<_> = hosts
        .iter()
        .map(|h| {
            call(h, json!({"op":"connect"}));
            call(h, json!({"op":"new"}))
        })
        .collect();
    let requests: std::collections::BTreeSet<_> = opened
        .iter()
        .map(|s| s["agents"]["dsh"]["next"].as_str().unwrap())
        .collect();
    assert_eq!(requests.len(), hosts.len());
    let start = Instant::now();
    let mut samples = 0;
    loop {
        for (i, h) in hosts.iter().enumerate() {
            let state = call(h, json!({"op":"status","recent":true}));
            let row = &state["agents"]["dsh"];
            check_single_launch(row, Some(&opened[i]["agents"]["dsh"]));
            assert!(h.active_tasks().is_empty());
            assert_eq!(prompt_count(roots[i].path()), None);
        }
        samples += 1;
        if samples % 12 == 0 || start.elapsed() >= idle {
            println!(
                "lanes=4 idle_seconds={} samples={samples} prompts=0",
                start.elapsed().as_secs()
            );
        }
        if start.elapsed() >= idle {
            break;
        }
        std::thread::sleep(
            idle.saturating_sub(start.elapsed())
                .min(Duration::from_secs(5)),
        );
    }

    // Wait for evidence written by all four peers, not just local registration.
    // Withhold completion until cancellation. Even a failed check must release
    // the other lanes before joining, so a timeout does not strand a peer.
    let cancelled = std::thread::scope(|scope| {
        let workers: Vec<_> = hosts
            .iter()
            .zip(&opened)
            .map(|(h, view)| {
                scope.spawn(move || {
                    let mut events = vec![];
                    let result =
                        h.handle_ipc(request(turn(view, "wait")), |event| events.push(event));
                    (result, events)
                })
            })
            .collect();
        let deadline = Instant::now() + Duration::from_secs(12);
        let all_started = loop {
            if roots.iter().all(|dir| prompt_count(dir.path()) == Some(1)) {
                break true;
            }
            if Instant::now() >= deadline {
                break false;
            }
            std::thread::sleep(Duration::from_millis(10));
        };
        let held = hosts.iter().all(|h| !h.update_tasks().is_empty());
        let rejected = hosts.iter().enumerate().all(|(i, h)| {
            h.handle_ipc(request(cancel(&opened[(i + 1) % 4])), |_| {})
                .is_err()
        });
        let receipts: Vec<_> = hosts
            .iter()
            .zip(&opened)
            .map(|(h, view)| h.handle_ipc(request(cancel(view)), |_| {}))
            .collect();
        let results: Vec<_> = workers.into_iter().map(|w| w.join().unwrap()).collect();
        assert!(all_started && held && rejected);
        results
            .into_iter()
            .enumerate()
            .map(|(i, (result, events))| {
                let receipt = receipts[i].as_ref().unwrap();
                assert_eq!(receipt["queued"], true);
                assert_eq!(receipt["stopConfirmed"], false);
                let before = &opened[i];
                for (n, event) in events.iter().enumerate() {
                    assert_eq!(event["sequence"], n + 1);
                    assert_eq!(event["agent"], "dsh");
                    assert_eq!(event["session"], before["sessions"][0]["id"]);
                    assert_eq!(
                        event["nativeSession"],
                        before["sessions"][0]["nativeSessionId"]
                    );
                    assert_eq!(event["runtime"], before["agents"]["dsh"]["runtime"]);
                    assert_eq!(event["request"], before["agents"]["dsh"]["next"]);
                }
                assert!(events.iter().any(|e| e["kind"] == "cancelRegistered"));
                let state = result.unwrap();
                let row = &state["sessions"][0]["history"][0];
                assert_eq!(row["outcome"]["businessResult"], "cancelled");
                assert_eq!(row["outcome"]["stopConfirmed"], false);
                assert_eq!(row["cancelRegistered"], true);
                assert!(hosts[i]
                    .handle_ipc(request(cancel(before)), |_| {})
                    .is_err());
                state
            })
            .collect::<Vec<_>>()
    });

    let messages = ["first lane", "max", "slow", "crash"];
    let outputs = ["Hello world", "trunc", "slow done"];
    let responses = std::thread::scope(|scope| {
        let workers: Vec<_> = hosts
            .iter()
            .enumerate()
            .map(|(i, h)| {
                let req = request(turn(&cancelled[i], messages[i]));
                scope.spawn(move || h.handle_ipc(req, |_| {}))
            })
            .collect();
        workers
            .into_iter()
            .map(|w| w.join().unwrap())
            .collect::<Vec<_>>()
    });
    for (i, expected) in outputs.iter().enumerate() {
        let row = &responses[i].as_ref().unwrap()["sessions"][0];
        assert_eq!(row["history"][1]["outcome"]["text"], *expected);
        assert_eq!(row["history"][1]["state"], "completed");
        assert!(hosts[i]
            .handle_ipc(request(cancel(&cancelled[i])), |_| {})
            .is_err());
    }
    assert!(responses[3].is_err(), "a lost peer cannot settle the turn");
    for host in &hosts {
        assert!(host.close());
    }
    drop(hosts);
    for (i, root) in roots.iter().enumerate() {
        let h = host(root.path(), "normal");
        let state = call(&h, json!({"op":"status"}));
        let session = &state["sessions"][0];
        assert_eq!(state["sessions"].as_array().unwrap().len(), 1);
        assert_eq!(
            session["nativeSessionId"],
            opened[i]["sessions"][0]["nativeSessionId"]
        );
        assert_eq!(session["open"], false);
        assert_eq!(session["history"].as_array().unwrap().len(), 2);
        assert_eq!(session["history"][1]["prompt"], messages[i]);
        assert_eq!(session["locked"], i == 3);
        assert_eq!(!h.update_tasks().is_empty(), i == 3);
        assert_eq!(state["agents"]["dsh"]["connected"], false);
        assert_eq!(state["agents"]["dsh"]["startAttempts"], 0);
        assert_eq!(prompt_count(root.path()), Some(2));
        call(&h, json!({"op":"connect"}));
        let replay = call(&h, turn(&cancelled[i], messages[i]));
        assert!(replay["notSent"].is_object());
        if i < 3 {
            let resumed = call(&h, json!({"op":"resume", "id":session["id"]}));
            let restored = &resumed["sessions"][0];
            assert_eq!(restored["open"], true);
            assert_eq!(restored["nativeSessionId"], session["nativeSessionId"]);
            assert_eq!(restored["history"], session["history"]);
        } else {
            assert_eq!(session["history"][1]["state"], "unknown");
            assert!(!h.update_tasks().is_empty());
        }
        assert!(h.close());
        assert_eq!(prompt_count(root.path()), Some(2));
    }
    println!("lanes=4 prompts=8 cancelled=4 completed=3 unknown=1 resumes=3 resends=0");
}

#[test]
fn concurrent_peers_reject_cross_cancellation_replay_and_unknown_restart() {
    exercise_lanes(Duration::ZERO);
}

#[test]
#[ignore = "explicit isolated 30-minute four-peer idle and recovery trial"]
fn four_peer_idle_and_recovery() {
    exercise_lanes(Duration::from_secs(1800));
}

// Distinct ACP products may hold processes in the same workspace. The one
// active request slot is unchanged. A duplicate click must not create an
// additional owner and a session ID is never portable between products.
#[test]
fn one_workspace_keeps_distinct_providers_and_rejects_duplicate_connects() {
    const DSH: &str = "deepseek-harness";
    const AGY: &str = "antigravity";
    const MCODE: &str = "minimax-code";
    const GROK: &str = "grok-build";
    let products = [
        (DSH, "dsh"),
        (AGY, AGY),
        (MCODE, MCODE),
        #[cfg(target_os = "macos")]
        (GROK, "cursor-agent"),
    ];
    let root = tempfile::Builder::new()
        .prefix("同一工作区 不同厂商 ")
        .tempdir()
        .unwrap();
    let h = host(root.path(), "normal");
    let command = |product: &str, action: Value| {
        let Some(Route::Acp(_, req)) = route(json!({"provider":product,"action":action})) else {
            panic!("no route for {product}");
        };
        req
    };
    let run = |product: &str, action: Value| h.handle_ipc(command(product, action), |_| {});
    let status = || call(&h, json!({"op":"status","recent":true}));
    let start = std::sync::Barrier::new(products.len() + 1);
    std::thread::scope(|scope| {
        let jobs: Vec<_> = products
            .iter()
            .map(|&(product, _)| product)
            .chain(std::iter::once(DSH))
            .map(|product| {
                let barrier = &start;
                let worker = &run;
                scope.spawn(move || {
                    barrier.wait();
                    (product, worker(product, json!({"op":"connect"})))
                })
            })
            .collect();
        let mut duplicate = 0;
        for job in jobs {
            let (product, result) = job.join().unwrap();
            if result.is_err() {
                assert_eq!(product, DSH);
                duplicate += 1;
            }
        }
        assert_eq!(duplicate, 1);
    });
    let connected = status();
    let mut runtimes = std::collections::BTreeSet::new();
    let mut channels = std::collections::BTreeSet::new();
    for (_, slot) in products {
        let state = &connected["agents"][slot];
        check_single_launch(state, None);
        assert!(runtimes.insert(state["runtime"].as_str().unwrap()));
        assert!(channels.insert(state["transport"].as_str().unwrap()));
    }
    assert!(route(json!({"provider":GROK,"action":{"op":"new"}})).is_none());
    #[cfg(not(target_os = "macos"))]
    assert!(route(json!({"provider":GROK,"action":{"op":"connect"}})).is_none());
    let dsh = run(DSH, json!({"op":"new"})).unwrap();
    let agy = run(AGY, json!({"op":"new"})).unwrap();
    let id = &dsh["createdSessionId"];
    assert!(id.is_string() && id != &agy["createdSessionId"]);
    let mut crossed = turn(&dsh, "wrong owner");
    crossed["turn"]["request"] = agy["agents"][AGY]["next"].clone();
    assert!(run(AGY, crossed).unwrap()["notSent"].is_object());
    assert_eq!(prompt_count(root.path()), None);
    assert!(!root
        .path()
        .join("workspaces/antigravity/peer-prompt-count.txt")
        .exists());
    run(AGY, json!({"op":"disconnect"})).unwrap();
    let after = status();
    assert_eq!(after["agents"][AGY]["manualDisconnect"], true);
    assert!(after["agents"][AGY]["runtime"].is_null());
    assert!(after["agents"][AGY]["jobActive"].is_null());
    assert_eq!(after["agents"][AGY]["connected"], false);
    for (_, slot) in products.into_iter().filter(|(_, key)| *key != AGY) {
        let state = &after["agents"][slot];
        check_single_launch(state, Some(&connected["agents"][slot]));
    }
    assert!(h.close());
    let reopened = host(root.path(), "normal");
    let snapshot = call(&reopened, json!({"op":"status"}));
    assert_eq!(snapshot["sessions"].as_array().unwrap().len(), 2);
    for (slot, original) in [("dsh", &dsh), (AGY, &agy)] {
        let local_id = &original["createdSessionId"];
        let find = |view: &Value| {
            view["sessions"]
                .as_array()
                .unwrap()
                .iter()
                .find(|row| &row["id"] == local_id)
                .cloned()
                .unwrap()
        };
        let row = find(&snapshot);
        assert_eq!(row["agent"], slot);
        assert!(row["nativeSessionId"].is_string());
        assert_eq!(row["nativeSessionId"], find(original)["nativeSessionId"]);
        assert_eq!(row["open"], false);
        assert_eq!(row["history"], json!([]));
    }
    for (_, slot) in products {
        assert_eq!(snapshot["agents"][slot]["startAttempts"], 0);
    }
    assert!(reopened.close());
}
