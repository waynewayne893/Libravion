use super::{parse, temp_root};
use crate::native_preview::*;
use std::fs;

fn legacy_book() -> Value {
    json!({"schema":1,"sessions":[{
        "id":"local", "agent":"dsh", "title":"讨论", "nativeSessionId":"ns", "projectId":7,
        "cwd":"/synthetic", "createdAt":1, "model":null, "effort":null, "config":null,
        "turns":[{"request":"turn", "prompt":"hello", "state":"completed",
            "outcome":{"runtimeId":"rt","sessionId":"ns","requestId":"turn","jsonRpcId":1,
                "text":"world","messageId":null,"stopReason":"end_turn","businessResult":"text",
                "usageUpdates":[],"textChunks":1,"permissionRequested":false,"stopConfirmed":false},
            "cancelRegistered":false,"reconciled":false}]
    },{
        "id":"other", "agent":"antigravity", "title":"讨论", "nativeSessionId":"ns",
        "cwd":"/other", "createdAt":2, "model":null, "effort":null, "config":null, "turns":[]
    }]})
}

fn change(action: &str, from: Value, to: Value, revision: u64) -> Value {
    json!({"op":"sessionLifecycle","agent":"dsh","id":"local","action":action,
        "expectedProjectId":from, "projectId":to, "expectedTurns":1,"expectedRevision":revision})
}

fn archive() -> Value {
    change("archive", json!(7), json!(7), 0)
}

fn save(root: &Path, book: &Value) -> Vec<u8> {
    let bytes = serde_json::to_vec(book).unwrap();
    fs::write(root.join("preview.json"), &bytes).unwrap();
    bytes
}

fn offline(root: &Path) -> Host {
    Host::new(root.to_owned()).with_no_provider(true)
}

fn run(host: &Host, request: Value) -> Result<Value, String> {
    host.handle_ipc(parse(request), |_| {
        panic!("a local action emitted an ACP event")
    })
}

fn backup(root: &Path) -> PathBuf {
    let files: Vec<_> = fs::read_dir(root)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|ext| ext == "bak"))
        .collect();
    assert_eq!(files.len(), 1);
    files[0].clone()
}

#[test]
fn move_archive_restore_reopen_and_rollback_preserve_identity_and_history() {
    let root = temp_root("lifecycle");
    let before = legacy_book();
    let bytes = save(&root, &before);
    for (n, (op, from, to)) in [
        ("move", json!(7), json!(8)),
        ("archive", json!(8), json!(8)),
        ("restore", json!(8), json!(8)),
        ("move", json!(8), Value::Null),
        ("move", Value::Null, json!(7)),
    ]
    .into_iter()
    .enumerate()
    {
        let host = offline(&root);
        let request = change(op, from, to.clone(), n as u64);
        let reply = run(&host, request.clone()).unwrap();
        assert!(run(&host, request).is_err());
        assert_eq!(reply["schema"], 1);
        assert!(host.inner.lock().unwrap().start_attempts.is_empty());
        let row = &reply["sessions"][0];
        assert_eq!(row["archived"], op == "archive");
        assert_eq!(row["projectId"], to);
        assert_eq!(row["lifecycleRevision"], n + 1);
        assert_eq!(row["lifecycleBlocked"], false);
        assert_eq!(row["history"], before["sessions"][0]["turns"]);
        for key in [
            "id",
            "agent",
            "nativeSessionId",
            "title",
            "cwd",
            "createdAt",
        ] {
            assert_eq!(row[key], before["sessions"][0][key]);
        }
        assert!(reply["sessions"][1]["projectId"].is_null());
        assert_eq!(reply["sessions"][1]["lifecycleRevision"], 0);
        assert_eq!(fs::read(backup(&root)).unwrap(), bytes);
    }
    let restored = offline(&root);
    assert!(
        run(&restored, archive()).is_err(),
        "old revision after ABA must not archive"
    );
    let rollback = temp_root("lifecycle-rollback");
    fs::copy(backup(&root), rollback.join("preview.json")).unwrap();
    let previous = load_book(&rollback.join("preview.json")).unwrap();
    assert_eq!(serde_json::to_value(previous).unwrap(), before);
    assert_eq!(load_book(&root.join("preview.json")).unwrap().schema, 2);
}

#[test]
fn archived_rows_reject_every_native_session_action_even_after_restart() {
    let root = temp_root("lifecycle-archive");
    save(&root, &legacy_book());
    run(&offline(&root), archive()).unwrap();
    let host = offline(&root);
    for op in ["resume", "select", "recheckConfig", "send", "reconcile"] {
        let mut req = json!({"op":op,"agent":"dsh","id":"local"});
        if op == "select" {
            req["key"] = json!("model");
            req["value"] = json!("m");
        }
        if op == "send" || op == "reconcile" {
            req["request"] = json!("turn");
        }
        if op == "send" {
            req["text"] = json!("x");
            req["selection"] = json!({"model":"m","effort":null});
            let denied = run(&host, req).unwrap();
            assert_eq!(denied["notSent"]["id"], "local");
            assert!(denied["reason"].as_str().unwrap().contains("已归档"));
        } else {
            assert!(run(&host, req).unwrap_err().contains("已归档"));
        }
    }
    assert!(run(&host, change("move", json!(7), json!(8), 1)).is_err());
    assert!(host.inner.lock().unwrap().start_attempts.is_empty());
}

#[test]
fn missing_null_owners_stale_receipts_and_wrong_targets_are_rejected() {
    let root = temp_root("lifecycle-guards");
    let original = save(&root, &legacy_book());
    let host = offline(&root);
    for name in [
        "projectId",
        "expectedProjectId",
        "expectedRevision",
        "expectedTurns",
    ] {
        let mut req = archive();
        req.as_object_mut().unwrap().remove(name);
        assert!(serde_json::from_value::<Request>(req).is_err(), "{name}");
    }
    for (key, value) in [
        ("extra", json!(true)),
        ("expectedTurns", json!(-1)),
        ("action", json!("delete")),
    ] {
        let mut req = archive();
        req[key] = value;
        assert!(serde_json::from_value::<Request>(req).is_err());
    }
    for (key, value) in [
        ("agent", json!("antigravity")),
        ("id", json!("other")),
        ("expectedProjectId", Value::Null),
        ("expectedTurns", json!(2)),
        ("expectedRevision", json!(1)),
        ("projectId", json!(8)),
        ("action", json!("restore")),
        ("action", json!("move")),
    ] {
        let mut req = archive();
        req[key] = value;
        assert!(run(&host, req).is_err(), "{key}");
    }
    assert!(run(&host, change("move", json!(7), json!(-1), 0)).is_err());
    assert!(run(
        &host,
        change("move", json!(7), json!(9007199254740992_i64), 0)
    )
    .is_err());
    assert_eq!(fs::read(&host.book_path).unwrap(), original);
    assert_eq!(fs::read_dir(root).unwrap().count(), 1);
}

#[test]
fn unsettled_busy_quarantined_and_replaced_books_cannot_be_changed() {
    let root = temp_root("lifecycle-unsettled");
    for (path, value) in [
        ("/turns/0/state", json!("pending")),
        ("/turns/0/state", json!("unknown")),
        ("/turns/0/state", json!("future")),
        ("/nativeSessionId", Value::Null),
        ("/turns/0/outcome/requestId", json!("mismatch")),
        ("/cwd", json!("")),
    ] {
        let mut book = legacy_book();
        *book["sessions"][0].pointer_mut(path).unwrap() = value;
        let bytes = save(&root, &book);
        let host = offline(&root);
        assert!(run(&host, archive()).is_err());
        assert_eq!(fs::read(&host.book_path).unwrap(), bytes);
    }
    let mut book = legacy_book();
    book["sessions"][0]["selectionDrift"] = json!({"model":"m","effort":null});
    save(&root, &book);
    assert!(run(&offline(&root), archive()).is_err());
    save(&root, &legacy_book());
    let host = offline(&root);
    let lock = host.inner.lock().unwrap();
    assert!(
        run(&host, archive()).is_err(),
        "do not wait behind a running turn"
    );
    drop(lock);
    *host.active.lock().unwrap() = Some(Active {
        agent: "dsh".into(),
        id: "local".into(),
        request: "other".into(),
        cancel: false,
    });
    assert!(run(&host, archive()).is_err());
    *host.active.lock().unwrap() = None;
    host.inner.lock().unwrap().connecting.insert("dsh".into());
    assert!(run(&host, archive()).is_err());
    host.inner.lock().unwrap().connecting.clear();
    let replaced = save(&root, &book);
    assert!(run(&host, archive()).is_err());
    assert_eq!(fs::read(&host.book_path).unwrap(), replaced);
    assert_eq!(fs::read_dir(root).unwrap().count(), 1);
}

#[test]
fn backup_collision_and_write_failures_never_report_success() {
    let root = temp_root("lifecycle-fault");
    let bytes = save(&root, &legacy_book());
    let before =
        offline(&root).with_persist_hook(|_, _| Err(PersistError::PreRename("fixture".into())));
    assert!(run(&before, archive()).is_err());
    assert!(
        !before.inner.lock().unwrap().book.sessions[0]
            .lifecycle()
            .archived
    );
    assert_eq!(fs::read(&before.book_path).unwrap(), bytes);
    let path = backup(&root);
    let mut collision = bytes.clone();
    collision[0] = b'!';
    fs::write(&path, &collision).unwrap();
    assert!(run(&offline(&root), archive())
        .unwrap_err()
        .contains("备份"));
    assert_eq!(fs::read(&path).unwrap(), collision);
    assert_eq!(fs::read(&before.book_path).unwrap(), bytes);
    fs::write(&path, &bytes).unwrap();
    let after = offline(&root).with_persist_hook(|path, book| {
        persist_book_with(
            path,
            book,
            |tmp, bytes| fs::write(tmp, bytes),
            |tmp, dest| fs::rename(tmp, dest),
            |_| Err(std::io::Error::other("injected dir sync fault")),
        )
    });
    assert!(run(&after, archive()).is_err());
    let inner = after.inner.lock().unwrap();
    assert!(inner.store_error.is_some());
    assert!(inner.book.sessions[0].lifecycle().archived);
    drop(inner);
    assert!(run(&after, change("restore", json!(7), json!(7), 1)).is_err());
    let select =
        json!({"op":"select","agent":"antigravity","id":"other","key":"model","value":"m"});
    assert!(run(&after, select).unwrap_err().contains("会话记录待核对"));
    assert!(
        load_book(&after.book_path).unwrap().sessions[0]
            .lifecycle()
            .archived
    );
    assert_eq!(fs::read(&path).unwrap(), bytes);
}

#[test]
fn incompatible_lifecycle_formats_never_silently_unarchive() {
    let mut book = legacy_book();
    book["sessions"][0]["lifecycle"] = json!({"archived":true,"revision":1});
    let rejected = |book: &Value| assert!(parse_book(&serde_json::to_vec(book).unwrap()).is_err());
    rejected(&book);
    book["schema"] = json!(2);
    rejected(&book);
    book["sessions"][1]["lifecycle"] = json!({"archived":false,"revision":0});
    book["sessions"][0]["lifecycle"]["revision"] = json!(0);
    rejected(&book);
    book["sessions"][0]["lifecycle"]["revision"] = json!(9007199254740992_u64);
    rejected(&book);
}

#[test]
fn synthetic_open_session_keeps_the_same_binding_and_quarantine_blocks_changes() {
    let root = temp_root("lifecycle-synthetic-peer");
    // The repository's fixed Node fixture owns an isolated synthetic workspace.
    let host = super::host_at(&root, "normal");
    assert!(host.test_peer.is_some());
    super::ok(&host, json!({"op":"connect", "agent":"dsh"}));
    let created = super::ok(
        &host,
        json!({"op":"newInProject", "agent":"dsh", "projectId":7}),
    );
    let mut req = change("move", json!(7), json!(8), 0);
    req["id"] = created["createdSessionId"].clone();
    req["expectedTurns"] = json!(0);
    let moved = run(&host, req.clone()).unwrap();
    let row = &moved["sessions"][0];
    assert_eq!(row["projectId"], 8);
    assert_eq!(row["open"], true);
    for key in ["nativeSessionId", "cwd", "history"] {
        assert_eq!(created["sessions"][0][key], row[key]);
    }
    for key in ["runtime", "transport", "next", "startAttempts"] {
        assert_eq!(created["agents"]["dsh"][key], moved["agents"]["dsh"][key]);
    }
    // A newly created row in a migrated book also needs explicit v2 metadata.
    let next = super::ok(&host, json!({"op":"new", "agent":"dsh"}));
    assert_eq!(next["sessions"][1]["lifecycleRevision"], 0);
    assert_eq!(load_book(&host.book_path).unwrap().sessions.len(), 2);
    req["action"] = json!("archive");
    req["expectedProjectId"] = json!(8);
    req["expectedRevision"] = json!(1);
    assert_eq!(
        run(&host, req.clone()).unwrap()["sessions"][0]["archived"],
        true
    );
    host.inner
        .lock()
        .unwrap()
        .connections
        .get_mut("dsh")
        .unwrap()
        .blocked = true;
    req["action"] = json!("restore");
    req["expectedRevision"] = json!(2);
    assert!(run(&host, req).is_err());
    assert!(!root.join("workspaces/dsh/peer-prompt-count.txt").exists());
    assert!(host.close());
}
