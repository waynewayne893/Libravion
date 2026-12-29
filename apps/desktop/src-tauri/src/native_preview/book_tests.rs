//! Local files and the synthetic stdio peer only.
use super::*;
use std::fs;

fn session(id: &str) -> Value {
    json!({
        "id": id, "agent":"dsh", "title":id, "nativeSessionId":format!("native-{id}"),
        "cwd":"isolated", "createdAt":1, "turns":[]
    })
}

fn ledger(rows: Vec<Value>) -> Vec<u8> {
    serde_json::to_vec(&json!({"schema":1, "sessions":rows})).unwrap()
}

#[test]
fn stale_hosts_cannot_recreate_or_replace_evidence() {
    let root = temp_root("two-book-hosts");
    let path = root.join("preview.json");
    let first = Host::new(root.clone()).with_no_provider(true);
    let other = Host::new(root.clone()).with_no_provider(true);
    let newer = parse_book(&ledger(vec![session("new")])).unwrap();
    first.persist_book(&newer).unwrap();
    let exact = fs::read(&path).unwrap();
    assert!(other.persist_book(&Book::default()).is_err());
    assert_eq!(fs::read(&path).unwrap(), exact);
    assert!(!other.active_tasks().is_empty());
    let copy = Host::new(root.clone()).with_no_provider(true);
    fs::write(&path, ledger(vec![session("replacement")])).unwrap();
    let replacement = fs::read(&path).unwrap();
    assert!(copy.persist_book(&newer).is_err());
    assert_eq!(fs::read(&path).unwrap(), replacement);
    assert!(!copy.active_tasks().is_empty());
    let fresh = Host::new(root).with_no_provider(true);
    fs::remove_file(&path).unwrap();
    assert!(fresh.persist_book(&newer).is_err());
    assert!(!path.exists());
}

#[test]
fn partial_write_is_retained_and_blocks_overwrite_and_upgrade() {
    let root = temp_root("partial-evidence");
    let path = root.join("preview.json");
    let tmp = path.with_extension("json.tmp");
    let prior = ledger(vec![session("prior")]);
    fs::write(&path, &prior).unwrap();
    let h = Host::new(root.clone()).with_no_provider(true);
    fs::write(&tmp, b"interrupted write").unwrap();
    assert!(h.persist_book(&Book::default()).is_err());
    assert_eq!(fs::read(&tmp).unwrap(), b"interrupted write");
    assert_eq!(fs::read(&path).unwrap(), prior);
    let reopened = Host::new(root).with_no_provider(true);
    assert!(!reopened.active_tasks().is_empty());
    let view = ok(&reopened, json!({"op":"status"}));
    assert!(view["storeError"].is_string());
    assert_eq!(view["sessions"][0]["id"], "prior");
}

#[cfg(unix)]
#[test]
fn no_linked_staging_or_history_is_followed() {
    let root = temp_root("book-link");
    let path = root.join("preview.json");
    let tmp = path.with_extension("json.tmp");
    let elsewhere = root.join("unrelated");
    let untouched = ledger(vec![session("foreign")]);
    fs::write(&elsewhere, &untouched).unwrap();
    std::os::unix::fs::symlink(&elsewhere, &tmp).unwrap();
    let h = Host::new(root.clone()).with_no_provider(true);
    assert!(h.persist_book(&Book::default()).is_err());
    assert!(tmp.is_symlink() && !path.exists());
    assert_eq!(fs::read(&elsewhere).unwrap(), untouched);
    fs::remove_file(&tmp).unwrap();
    for link in ["hard", "soft"] {
        if link == "hard" {
            fs::hard_link(&elsewhere, &path).unwrap()
        } else {
            std::os::unix::fs::symlink(&elsewhere, &path).unwrap()
        }
        let h = Host::new(root.clone()).with_no_provider(true);
        assert!(h.persist_book(&Book::default()).is_err());
        assert!(h.inner.lock().unwrap().book.sessions.is_empty());
        assert_eq!(fs::read(&elsewhere).unwrap(), untouched);
        fs::remove_file(&path).unwrap();
    }
}

#[test]
fn well_typed_native_aliases_across_projects_are_not_distinct_conversations() {
    let root = temp_root("cross-project-identity");
    let path = root.join("preview.json");
    let mut first = session("a");
    first["projectId"] = json!(1);
    let mut alias = session("b");
    alias["projectId"] = json!(2);
    alias["nativeSessionId"] = first["nativeSessionId"].clone();
    let mut other = session("other-agent");
    other["agent"] = json!("antigravity");
    other["nativeSessionId"] = first["nativeSessionId"].clone();
    assert!(parse_book(&ledger(vec![first.clone(), other.clone()])).is_ok());
    let mut archived = alias.clone();
    archived["lifecycle"] = json!({"revision":1, "archived":true});
    let mut current = first.clone();
    current["lifecycle"] = json!({"revision":0, "archived":false});
    let v2 = json!({"schema":2,"sessions":[current, archived]});
    assert!(parse_book(&serde_json::to_vec(&v2).unwrap()).is_err());
    let bytes = ledger(vec![session("healthy"), first, alias, other]);
    fs::write(&path, &bytes).unwrap();
    let h = Host::new(root).with_no_provider(true);
    let view = ok(&h, json!({"op":"status"}));
    assert!(view["storeError"].is_string());
    let ids = view["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["id"].as_str().unwrap())
        .collect::<BTreeSet<_>>();
    assert_eq!(ids, BTreeSet::from(["healthy", "other-agent"]));
    assert!(!h.active_tasks().is_empty());
    assert!(h.persist_book(&Book::default()).is_err());
    assert_eq!(fs::read(&path).unwrap(), bytes);
}

#[test]
fn well_typed_unattributable_rows_cannot_become_normal_preview_history() {
    for (field, invalid) in [
        ("agent", json!("other")),
        ("projectId", json!(0)),
        ("projectId", json!(9007199254740992_i64)),
        ("nativeSessionId", json!("   ")),
    ] {
        let mut bad = session("invalid");
        bad[field] = invalid;
        assert!(parse_book(&ledger(vec![bad])).is_err(), "{field}");
    }
    // Historical pending rows can lack a native binding. Do not alias those
    // unbound histories to one another or suppress their unresolved state.
    let mut a = session("old-a");
    a["nativeSessionId"] = Value::Null;
    let mut b = session("old-b");
    b["nativeSessionId"] = Value::Null;
    assert!(parse_book(&ledger(vec![a, b])).is_ok());
}

#[test]
fn malformed_row_keeps_unambiguous_history_read_only() {
    let root = temp_root("one-bad-row");
    let path = root.join("preview.json");
    let mut bad = session("bad");
    bad["turns"] = json!("broken");
    let mut duplicate = session("duplicate");
    duplicate["createdAt"] = json!(false);
    let rows = vec![session("healthy"), bad, session("duplicate"), duplicate];
    let bytes = ledger(rows);
    fs::write(&path, &bytes).unwrap();
    let h = host_at(&root, "normal");
    let view = ok(&h, json!({"op":"status"}));
    assert!(view["storeError"].is_string());
    assert_eq!(view["sessions"].as_array().unwrap().len(), 1);
    assert_eq!(view["sessions"][0]["id"], "healthy");
    assert!(call(&h, json!({"op":"connect","agent":"dsh"})).is_err());
    assert!(h.persist_book(&Book::default()).is_err());
    assert!(!h.active_tasks().is_empty());
    assert_eq!(fs::read(&path).unwrap(), bytes);
}

#[test]
fn changed_ledger_between_registration_and_enqueue_cannot_send() {
    let root = temp_root("stale-on-wire");
    let path = root.join("preview.json");
    let host = host_at(&root, "normal");
    ok(&host, json!({"op":"connect","agent":"dsh"}));
    let s = ok(&host, json!({"op":"new","agent":"dsh"}));
    let request = parse_for(
        &host,
        json!({"op":"send","agent":"dsh","id":s["sessions"][0]["id"],
        "request":s["agents"]["dsh"]["next"],"text":"synthetic"}),
    );
    let fresh = ledger(vec![session("replacement")]);
    let mut events = vec![];
    let result = host.handle_ipc(request, |event| {
        if event["kind"] == "registered" {
            fs::write(&path, &fresh).unwrap();
        }
        events.push(event["kind"].as_str().unwrap().to_owned());
    });
    assert!(result.is_err());
    assert_eq!(events, ["registered", "unknown"]);
    assert_eq!(fs::read(&path).unwrap(), fresh);
    let view = ok(&host, json!({"op":"status"}));
    assert!(view["storeError"].is_string());
    assert_eq!(view["sessions"][0]["locked"], true);
    assert!(call(&host, json!({"op":"new","agent":"dsh"})).is_err());
    ok(&host, json!({"op":"disconnect","agent":"dsh"}));
    assert_eq!(fs::read(&path).unwrap(), fresh);
}
#[test]
fn replaced_stage_belongs_to_neither_cleanup_nor_rename() {
    let root = temp_root("foreign-stage");
    let path = root.join("preview.json");
    let tmp = path.with_extension("json.tmp");
    let original = ledger(vec![session("prior")]);
    fs::write(&path, &original).unwrap();
    let result = persist_book_with(
        &path,
        &Book::default(),
        |t, b| {
            fs::write(t, b)?;
            fs::rename(t, root.join("displaced"))?;
            fs::write(t, b"new evidence")
        },
        |_, _| panic!("not our staging file"),
        |_| panic!("must not publish"),
    );
    assert!(matches!(result, Err(PersistError::PreRename(_))));
    assert_eq!(fs::read(&tmp).unwrap(), b"new evidence");
    assert_eq!(fs::read(&path).unwrap(), original);
}
