//! Point-in-time fault injection, with an isolated synthetic stdio peer.
//! Capture SQLite and the actual on-disk file at the call sites (not the
//! final state). Each cut opens another Store and Host, never another client.
use super::*;
use crate::{
    workflow::{self, tests::offline_acp_command as run},
    Core, Result, Store,
};
use std::{fs, io::Write};

fn capture(core: &Core, book: &Path, cut: &str) {
    let dir = core.data_root.join(cut);
    if dir.exists() {
        return;
    }
    fs::create_dir(&dir).unwrap();
    core.db()
        .unwrap()
        .0
        .execute(
            "VACUUM INTO ?",
            [dir.join("workspace.db").to_str().unwrap()],
        )
        .unwrap();
    fs::copy(book, dir.join("preview.json")).unwrap();
    if book.with_extension("json.tmp").exists() {
        fs::copy(
            book.with_extension("json.tmp"),
            dir.join("preview.json.tmp"),
        )
        .unwrap();
    }
}
fn core(root: &Path) -> Result<Arc<Core>> {
    let st = Store::open(&root.join("live.db"))?;
    st.0.execute_batch(
        "INSERT INTO projects VALUES(1,'Synthetic'); INSERT INTO sessions VALUES(1,1,'A',NULL);
        UPDATE selection SET project=1,session=1 WHERE id=1;",
    )?;
    Ok(Arc::new(Core {
        db: Mutex::new(st),
        cwd: root.join("isolated"),
        data_root: root.to_owned(),
        registry: Arc::new(Mutex::new(crate::native::Registry {
            codex: None,
            connection: None,
            catalog_epoch: 0,
            #[cfg(target_os = "macos")]
            mac_pin: None,
            #[cfg(target_os = "macos")]
            mac_generation: 0,
        })),
        control: Default::default(),
        updates: crate::updates::test_service(),
    }))
}

fn command(core: &Core, h: &Host, request: Value) -> Result<Value> {
    let db = core.db()?;
    run(&db, h, request)
}

fn setup(c: &Core, h: &Host) -> Result<(workflow::Binding, Request)> {
    call(h, json!({"op":"connect","agent":"dsh"}))?;
    let s = call(h, json!({"op":"newInProject","agent":"dsh","projectId":1}))?;
    let peer = &s["agents"]["dsh"];
    let row = &s["sessions"][0];
    let d = command(c, h, json!("synthetic-acp"))?;
    let f = command(
        c,
        h,
        json!({"op":"control","action":"start","flow":{"id":d["id"],"revision":d["revision"]}}),
    )?;
    let key = json!({"id":f["id"],"revision":f["revision"]});
    let p = command(
        c,
        h,
        json!({"op":"preview","flow":key,"nodeId":"task","sessionId":row["id"],
        "target":{"model":row["model"],"effort":row["effort"],"catalogEpoch":null,"runtimeId":peer["runtime"]}}),
    )?;
    let binding = serde_json::from_value(
        json!({"projectId":1,"flow":key,"nodeId":"task","digest":p["digest"]}),
    )?;
    let request = parse(
        json!({"op":"send","agent":"dsh","id":row["id"],"request":peer["next"],
        "text":p["prompt"],"selection":{"model":row["model"],"effort":row["effort"]}}),
    );
    Ok((binding, request))
}

fn frames(root: &Path) -> Result<()> {
    let c = core(root)?;
    let db = c.clone();
    let h = host_at(root, "normal").with_persist_hook(move |path, b| {
        let state = b
            .sessions
            .first()
            .and_then(|s| s.turns.last())
            .map(|t| t.state.as_str());
        if state == Some(workflow_barrier::PREPARING) {
            capture(&db, path, "reserved");
            persist_book_with(
                path,
                b,
                |tmp, bytes| {
                    let mut f = fs::File::create(tmp)?;
                    f.write_all(bytes)?;
                    f.sync_all()?;
                    capture(&db, path, "temp");
                    Ok(())
                },
                |tmp, dest| {
                    fs::rename(tmp, dest)?;
                    capture(&db, path, "renamed");
                    Ok(())
                },
                |dir| {
                    sync_parent_dir(dir)?;
                    capture(&db, path, "synced");
                    Ok(())
                },
            )
        } else {
            if state == Some("pending") {
                capture(&db, path, "armed")
            }
            persist_book(path, b)?;
            if state == Some("pending") {
                capture(&db, path, "wire")
            }
            if state == Some("completed") {
                capture(&db, path, "terminal")
            }
            Ok(())
        }
    });
    let (binding, request) = setup(&c, &h)?;
    let mut gate = workflow::Admission::new(&c, binding);
    let reply = h.handle_admitted(
        request,
        |v| match v["kind"].as_str() {
            Some("registered") => capture(&c, &h.book_path, "registered"),
            Some("delta") => capture(&c, &h.book_path, "submitted"),
            Some("committed") => capture(&c, &h.book_path, "committed"),
            _ => {}
        },
        Some(&mut gate),
    )?;
    assert!(reply["notSent"].is_null(), "{}", reply["reason"]);
    gate.finish(Some(&h), false)?;
    assert!(h.close());
    assert_eq!(peer_prompt_count(root, "dsh"), 1);
    Ok(())
}

fn reconcile(st: &Store, h: &Host, f: &Value) -> Result<Value> {
    run(
        st,
        h,
        json!({"op":"node","flow":{"id":f["id"],"revision":f["revision"]},"nodeId":"task",
        "action":"reconcile","text":"","agent":null,"evidence":[]}),
    )
}

fn check(root: &Path, name: &str, expected: &str) -> Result<()> {
    let dir = root.join(name);
    let path = dir.join("workspace.db");
    assert!(path.exists(), "missing cut {name}");
    let st = Store::open(&path)?;
    let h = Host::new(dir.clone());
    let read = json!({"op":"read","id":1});
    let f = run(&st, &h, read.clone())?;
    assert_eq!(f["nodes"][0]["state"], "unknown", "{name}");
    assert_eq!(f["usedAgentTurns"], 1);
    assert!(!crate::updates::persisted_store_tasks(&st).is_empty());
    let session = f["nodes"][0]["sessionId"].as_str().unwrap();
    assert!(workflow::session_clear(&st.0, "deepseek-harness", session).is_err());
    let r = reconcile(&st, &h, &f)?;
    let n = &r["nodes"][0];
    assert_eq!(n["state"], expected, "{name}: {}", n["detail"]);
    assert_eq!(n["requestId"], f["nodes"][0]["requestId"]);
    let locked = expected == "unknown";
    assert_eq!(
        workflow::session_clear(&st.0, "deepseek-harness", session).is_err(),
        locked
    );
    assert_eq!(
        !crate::updates::persisted_store_tasks(&st).is_empty(),
        locked
    );
    if locked {
        assert_eq!(n["allowed"], json!(["reconcile"]));
        assert_eq!(reconcile(&st, &h, &r)?["revision"], r["revision"]);
    } else {
        assert!(reconcile(&st, &h, &f).is_err());
        if expected == "submitted" {
            assert_eq!(n["result"], "Hello world")
        } else {
            assert!(n["detail"].as_str().unwrap().contains("未送出"))
        }
    }
    assert!(h.close());
    drop(st);
    let st = Store::open(&path)?;
    let reopened = run(&st, &Host::new(dir), read)?;
    assert_eq!(reopened["nodes"][0]["state"], expected, "restart {name}");
    assert_eq!(reopened["usedAgentTurns"], 1);
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM workflow_attempts", [], |r| r
            .get::<_, i64>(0))?,
        1
    );
    assert_eq!(peer_prompt_count(root, "dsh"), 1);
    Ok(())
}

#[test]
fn prequeue_and_postqueue_cuts_reopen_without_release_or_replay_by_absence() -> Result<()> {
    let root = temp_root("workflow-acp-cuts");
    frames(&root)?;
    for name in ["reserved", "temp", "renamed", "synced", "registered"] {
        check(&root, name, "failed")?
    }
    for name in ["armed", "wire", "submitted"] {
        check(&root, name, "unknown")?
    }
    for name in ["terminal", "committed"] {
        check(&root, name, "submitted")?
    }
    fs::remove_dir_all(root)?;
    Ok(())
}

fn copy_cut(root: &Path, name: &str, db: &str, book: &str) -> Result<PathBuf> {
    let dir = root.join(name);
    fs::create_dir(&dir)?;
    fs::copy(root.join(db).join("workspace.db"), dir.join("workspace.db"))?;
    let dest = dir.join("preview.json");
    fs::copy(root.join(book).join("preview.json"), &dest)?;
    Ok(dest)
}

#[test]
fn absent_torn_replaced_and_legacy_records_cannot_certify_a_non_submission() -> Result<()> {
    let root = temp_root("workflow-acp-conflicts");
    frames(&root)?;
    for (name, db, book) in [
        ("missing", "reserved", "reserved"),
        ("damaged", "reserved", "reserved"),
        ("native", "reserved", "reserved"),
        ("account", "reserved", "reserved"),
        ("epoch", "registered", "registered"),
        ("message", "registered", "registered"),
        ("incomplete", "registered", "registered"),
        ("partial", "reserved", "reserved"),
        ("db-gap", "submitted", "reserved"),
        ("no-attempt-proof", "reserved", "submitted"),
        ("old-shape", "reserved", "reserved"),
        ("issued-as-not-sent", "submitted", "submitted"),
        ("legacy-incomplete", "registered", "reserved"),
        ("wrong-terminal", "committed", "terminal"),
        ("unrelated-terminal", "reserved", "terminal"),
        ("cancelled", "registered", "registered"),
    ] {
        let path = copy_cut(&root, name, db, book)?;
        let mut raw: Book = serde_json::from_slice(&fs::read(&path)?)?;
        let s = &mut raw.sessions[0];
        match name {
            "missing" => fs::remove_file(&path)?,
            "damaged" => fs::write(&path, b"{")?,
            "old-shape" => fs::write(&path, serde_json::to_vec(&raw)?)?,
            "legacy-incomplete" => {
                let db = rusqlite::Connection::open(root.join(name).join("workspace.db"))?;
                db.execute(
                    "UPDATE workflow_attempts SET stamp=lower(hex(randomblob(32)))",
                    [],
                )?;
            }
            _ => {
                match name {
                    "native" | "wrong-terminal" => {
                        s.native_session_id = Some("another-native".into())
                    }
                    "account" => s.project_id = Some(2),
                    "epoch" => s.created_at += 1,
                    "message" => s.turns[0].prompt.push('x'),
                    "incomplete" => s.turns[0].state = "unknown".into(),
                    "partial" => raw.sessions.clear(),
                    "issued-as-not-sent" => s.turns[0].state = "notSent".into(),
                    "cancelled" => s.turns[0].cancel_registered = true,
                    _ => {}
                }
                persist_book(&path, &raw).unwrap();
            }
        }
        check(&root, name, "unknown")?;
    }
    fs::remove_dir_all(root)?;
    Ok(())
}

#[test]
fn stop_or_a_lost_stamp_at_registration_blocks_the_actual_acp_write() -> Result<()> {
    for cut in ["stop", "tamper", "proof", "pause", "selected"] {
        let root = temp_root("workflow-acp-before-queue");
        let c = core(&root)?;
        let h = host_at(&root, "normal");
        let (binding, request) = setup(&c, &h)?;
        let mut gate = workflow::Admission::new(&c, binding);
        let mut registered = false;
        h.handle_admitted(
            request,
            |event| {
                if event["kind"] == "registered" {
                    registered = true;
                    match cut {
                        "stop" => assert!(h.request_workflow_stop(
                            crate::provider_driver::Provider::DeepSeekHarness,
                            event["session"].as_str().unwrap(),
                            event["request"].as_str().unwrap()
                        )),
                        "pause" => {
                            c.db()
                                .unwrap()
                                .0
                                .execute(
                                    "UPDATE workflow_interlock SET closed=1,revision=revision+1",
                                    [],
                                )
                                .unwrap();
                        }
                        "proof" => {
                            c.db()
                                .unwrap()
                                .0
                                .execute(
                                    "UPDATE workflow_attempts SET proof=lower(hex(randomblob(32)))",
                                    [],
                                )
                                .unwrap();
                        }
                        "tamper" => {
                            c.db()
                                .unwrap()
                                .0
                                .execute(
                                    "UPDATE workflow_attempts SET stamp=lower(hex(randomblob(32)))",
                                    [],
                                )
                                .unwrap();
                        }
                        _ => {
                            c.db()
                                .unwrap()
                                .0
                                .execute("UPDATE selection SET project=NULL,session=NULL", [])
                                .unwrap();
                        }
                    }
                }
            },
            Some(&mut gate),
        )?;
        assert!(registered);
        gate.finish(Some(&h), true)?;
        let db = c.db()?;
        let outcome: String =
            db.0.query_row("SELECT outcome FROM workflow_attempts", [], |r| r.get(0))?;
        assert_eq!(
            outcome,
            if matches!(cut, "tamper" | "proof") {
                "unknown"
            } else {
                "failed"
            },
            "{cut}"
        );
        assert_eq!(peer_prompt_count(&root, "dsh"), 0);
        assert!(h.close());
        drop(db);
        drop(c);
        fs::remove_dir_all(root)?;
    }
    Ok(())
}

#[test]
fn write_and_directory_sync_errors_do_not_unilaterally_settle_or_resend() -> Result<()> {
    for phase in [workflow_barrier::PREPARING, "pending", "completed"] {
        for after_rename in [false, true] {
            let root = temp_root("workflow-acp-storage");
            let c = core(&root)?;
            let h = host_at(&root, "normal").with_persist_hook(move |path, b| {
                if b.sessions
                    .first()
                    .and_then(|s| s.turns.last())
                    .is_some_and(|t| t.state == phase)
                {
                    return persist_book_with(
                        path,
                        b,
                        |tmp, bytes| {
                            if !after_rename {
                                return Err(std::io::Error::other("synthetic write"));
                            }
                            let mut f = fs::File::create(tmp)?;
                            f.write_all(bytes)?;
                            f.sync_all()
                        },
                        |tmp, dest| fs::rename(tmp, dest),
                        |_| Err(std::io::Error::other("synthetic fsync")),
                    );
                }
                persist_book(path, b)
            });
            let (binding, request) = setup(&c, &h)?;
            let mut gate = workflow::Admission::new(&c, binding);
            let _ = h.handle_admitted(request, |_| {}, Some(&mut gate));
            gate.finish(Some(&h), true)?;
            assert!(h.close());
            drop(h);
            drop(c);
            let st = Store::open(&root.join("live.db"))?;
            let h = Host::new(root.clone());
            let f = run(&st, &h, json!({"op":"read","id":1}))?;
            let r = if f["nodes"][0]["state"] == "unknown" {
                reconcile(&st, &h, &f)?
            } else {
                f
            };
            let state = match (phase, after_rename) {
                ("completed", true) => "submitted",
                ("completed", false) => "unknown",
                _ => "failed",
            };
            assert_eq!(
                r["nodes"][0]["state"], state,
                "{phase} post-rename: {after_rename}"
            );
            assert_eq!(
                peer_prompt_count(&root, "dsh"),
                u64::from(phase == "completed")
            );
            assert_eq!(r["usedAgentTurns"], 1);
            assert!(h.close());
            drop(st);
            fs::remove_dir_all(root)?;
        }
    }
    Ok(())
}

#[test]
fn quarantine_is_audited_and_blocks_ordinary_use_until_matching_evidence() -> Result<()> {
    let root = temp_root("workflow-acp-quarantine");
    frames(&root)?;
    let dir = root.join("reserved");
    let c = core(&dir)?;
    *c.db()? = Store::open(&dir.join("workspace.db"))?;
    let h = Host::new(dir);
    let f = command(&c, &h, json!({"op":"read","id":1}))?;
    let n = &f["nodes"][0];
    let isolation = json!({"op":"isolate","nodeId":"task","requestId":n["requestId"],"reason":"等待核对原实例",
        "flow":{"id":1,"revision":f["revision"]},"evidence":["https://github.com/example/repo/issues/1"]});
    for (field, bad) in [
        ("requestId", json!("other")),
        ("reason", json!("")),
        ("reason", json!("<think>private")),
        ("evidence", json!(["file:///local"])),
    ] {
        let mut r = isolation.clone();
        r[field] = bad;
        assert!(command(&c, &h, r).is_err());
    }
    let q = command(&c, &h, isolation.clone())?;
    assert_eq!(q["state"], "stopping");
    assert_eq!(q["nodes"][0]["state"], "unknown");
    assert_eq!(q["nodes"][0]["isolated"], true);
    let event = q["events"].as_array().unwrap().last().unwrap();
    assert_eq!(event["result"], isolation["reason"]);
    assert_eq!(event["evidence"], isolation["evidence"]);
    assert_eq!(event["requestId"], n["requestId"]);
    let mut repeated = isolation.clone();
    repeated["flow"]["revision"] = q["revision"].clone();
    assert!(command(&c, &h, repeated).is_err());
    assert!(command(&c, &h, isolation).is_err());
    let id = &n["sessionId"];
    let archive = json!({"op":"sessionLifecycle","agent":"dsh","id":id,"action":"archive",
        "expectedProjectId":1,"projectId":1,"expectedTurns":0,"expectedRevision":0});
    for cmd in [
        archive,
        json!({"op":"resume","agent":"dsh","id":id}),
        json!({"op":"recheckConfig","agent":"dsh","id":id}),
    ] {
        assert!(h
            .handle_checked(&c, parse(cmd), |_| {})
            .unwrap_err()
            .contains("未结清"));
    }
    let send = json!({"op":"send","id":id,"agent":"dsh","request":"other-1","text":"no",
        "selection":{"model":"offline","effort":null}});
    let refused = h.handle_checked(&c, parse(send), |_| panic!("unexpected frame"))?;
    assert!(refused["reason"].as_str().unwrap().contains("未结清"));
    let db = c.db()?;
    assert!(!crate::updates::persisted_store_tasks(&db).is_empty());
    let end = reconcile(&db, &h, &q)?;
    assert_eq!(end["state"], "stopped");
    assert_eq!(end["usedAgentTurns"], 1);
    assert_eq!(end["nodes"][0]["state"], "failed");
    assert!(crate::updates::persisted_store_tasks(&db).is_empty());
    assert_eq!(peer_prompt_count(&root, "dsh"), 1);
    drop(db);
    drop(c);
    fs::remove_dir_all(root)?;
    Ok(())
}

#[test]
fn legacy_terminals_still_reconcile_but_preflight_requires_a_new_proof() -> Result<()> {
    let root = temp_root("workflow-acp-legacy");
    frames(&root)?;
    for (cut, expected) in [("reserved", "unknown"), ("terminal", "submitted")] {
        let dir = root.join(cut);
        let path = dir.join("workspace.db");
        {
            let db = rusqlite::Connection::open(&path)?;
            let book: Book =
                serde_json::from_slice(&fs::read(root.join("reserved").join("preview.json"))?)?;
            let s = &book.sessions[0];
            let request: String =
                db.query_row("SELECT request FROM workflow_attempts", [], |r| r.get(0))?;
            let runtime = request.rsplit_once('-').unwrap().0;
            let stamp = workflow::hash((
                1,
                crate::provider_driver::Provider::DeepSeekHarness,
                &s.id,
                s.native_session_id.as_deref().unwrap(),
                runtime,
                s.lifecycle().revision,
                s.turns.len(),
                &s.model,
                &s.effort,
                s.created_at,
            ))?;
            db.execute("UPDATE workflow_attempts SET stamp=?", [stamp])?;
        }
        check(&root, cut, expected)?;
    }
    fs::remove_dir_all(root)?;
    Ok(())
}

#[test]
fn local_receipt_is_idempotent_across_a_failed_sqlite_settlement() -> Result<()> {
    let root = temp_root("workflow-acp-rollback");
    frames(&root)?;
    let dir = root.join("registered");
    {
        let st = Store::open(&dir.join("workspace.db"))?;
        let h = Host::new(dir.clone());
        let f = run(&st, &h, json!({"op":"read","id":1}))?;
        st.0.execute_batch(
            "CREATE TEMP TRIGGER deny_settlement BEFORE UPDATE OF settled ON workflow_attempts
            BEGIN SELECT RAISE(ABORT,'synthetic SQL failure'); END;",
        )?;
        assert!(reconcile(&st, &h, &f).is_err());
        assert_eq!(
            load_book(&h.book_path)?.sessions[0].turns[0].state,
            "notSent"
        );
        assert!(!crate::updates::persisted_store_tasks(&st).is_empty());
        assert_eq!(
            run(&st, &h, json!({"op":"read","id":1}))?["revision"],
            f["revision"]
        );
    }
    check(&root, "registered", "failed")?;
    fs::remove_dir_all(root)?;
    Ok(())
}
