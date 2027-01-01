//! Exercise the same JSON boundary as the desktop with the repository's
//! synthetic ACP child. No installed provider or personal login is required.
use super::*;
use crate::native_preview::Host;
use std::path::{Path, PathBuf};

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
    assert!(route(json!({"action":{"op":"status","knownHistory":["bad"],"recent":true}})).is_none());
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
