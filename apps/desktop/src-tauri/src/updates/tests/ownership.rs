use super::*;

fn with_later_session(data: &AppData) -> PathBuf {
    let path = data.workspace_dir.join("workspace.sqlite3");
    Connection::open(&path)
        .unwrap()
        .execute(
            "INSERT INTO sessions(project,name) VALUES(1,'after snapshot')",
            [],
        )
        .unwrap();
    path
}

#[test]
fn busy_during_install_does_not_replace_or_archive_the_live_database() {
    let root = temp_root("busy-owner");
    let (data, _, _) = seed_install(&root);
    let db = with_later_session(&data);
    let first = Store::open(&db).unwrap();
    let next = Service::load(&data, "2.0.0").unwrap();
    let state = state_path(&next.updater_dir);
    let pending = fs::read(&state).unwrap();
    let result = open_workspace_with_recovery(&next, &db);
    assert!(result.is_err(), "a second owner was admitted");
    assert!(!next.recovery_marker_path().exists());
    assert!(
        !next.recovery_dir().exists(),
        "lock contention created a recovery archive"
    );
    assert_eq!(fs::read(&state).unwrap(), pending);
    first
        .0
        .execute("UPDATE sessions SET name='still live' WHERE id=3", [])
        .unwrap();
    drop(first);
    let (live, outcome) = open_workspace_with_recovery(&next, &db).unwrap();
    assert_eq!(outcome.unwrap().kind, "updated");
    assert_eq!(snapshot_names(&live).1[0], "still live");
    drop(live);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn ordinary_startup_errors_and_future_schemas_are_not_corruption() {
    for cause in ["record", "disk", "future"] {
        let root = temp_root(cause);
        let (data, _, _) = seed_install(&root);
        let db = with_later_session(&data);
        let service = Service::load(&data, "2.0.0").unwrap();
        if cause == "future" {
            Connection::open(&db)
                .unwrap()
                .execute_batch("PRAGMA user_version=999")
                .unwrap();
        }
        let original = fs::read(&db).unwrap();
        let state = state_path(&service.updater_dir);
        let pending = fs::read(&state).unwrap();
        let failed = open_workspace_with_recovery_inner(&service, &db, None, |path| match cause {
            "record" => Err("malformed workflow".into()),
            "disk" => Err(std::io::Error::other("unavailable").into()),
            _ => Store::open(path),
        });
        assert!(failed.is_err(), "unexpected replacement on {cause}");
        assert_eq!(fs::read(&db).unwrap(), original);
        assert_eq!(fs::read(&state).unwrap(), pending);
        assert!(!service.recovery_dir().exists());
        fs::remove_dir_all(root).unwrap();
    }
}

#[test]
fn opening_one_root_does_not_reconcile_a_different_database() {
    let root = temp_root("different-path");
    let (data, _, _) = seed_install(&root);
    let service = Service::load(&data, "2.0.0").unwrap();
    let other = root.join("unrelated.sqlite3");
    assert!(open_workspace_with_recovery(&service, &other).is_err());
    assert!(!other.exists());
    assert!(service.pending_install().unwrap().is_some());
    assert!(!service.recovery_dir().exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn an_established_workspace_must_not_reopen_empty() {
    for broken in ["missing", "empty", "unreadable-state"] {
        let root = temp_root(broken);
        let (data, _, _) = seed_install(&root);
        let db = with_later_session(&data);
        let service = Service::load(&data, "2.0.0").unwrap();
        drop(open_workspace_with_recovery(&service, &db).unwrap());
        let state = state_path(&service.updater_dir);
        match broken {
            "missing" => fs::remove_file(&db).unwrap(),
            "empty" => fs::write(&db, []).unwrap(),
            _ => fs::write(&state, b"{damaged").unwrap(),
        }
        let before = (fs::read(&db).ok(), fs::read(&state).unwrap());
        let next = Service::load(&data, "2.0.0").unwrap();
        assert!(
            open_workspace_with_recovery(&next, &db).is_err(),
            "{broken}"
        );
        assert_eq!(before, (fs::read(&db).ok(), fs::read(&state).unwrap()));
        fs::remove_dir_all(root).unwrap();
    }
}

#[test]
fn stale_startup_cannot_repeat_a_settled_transition() {
    let root = temp_root("two-launches");
    let (data, _, _) = seed_install(&root);
    let db = with_later_session(&data);
    let a = Service::load(&data, "2.0.0").unwrap();
    let stale = Service::load(&data, "2.0.0").unwrap();
    let (owner, _) = open_workspace_with_recovery(&a, &db).unwrap();
    let state = state_path(&a.updater_dir);
    let settled = fs::read(&state).unwrap();
    assert!(open_workspace_with_recovery(&stale, &db).is_err());
    assert_eq!(fs::read(&state).unwrap(), settled);
    drop(owner);
    assert!(open_workspace_with_recovery(&stale, &db).is_err());
    assert_eq!(fs::read(&state).unwrap(), settled);
    let current = Service::load(&data, "2.0.0").unwrap();
    let (live, outcome) = open_workspace_with_recovery(&current, &db).unwrap();
    assert!(outcome.is_none());
    assert_eq!(snapshot_names(&live).1[0], "after snapshot");
    drop(live);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn sqlite_writer_is_excluded_across_processes_until_store_drop() {
    // Use a separate process: a second SQLite connection in this process can
    // be blocked by SQLite's bookkeeping even when the OS lock was lost.
    const ROLE: &str = "LIBRAVION_TEST_WORKSPACE_LOCK_PROBE";
    if let Ok(expected) = std::env::var(ROLE) {
        let db = Connection::open_with_flags(
            "workspace.sqlite3",
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )
        .unwrap();
        db.busy_timeout(Duration::ZERO).unwrap();
        let begin = db.execute_batch("BEGIN EXCLUSIVE; ROLLBACK;");
        if expected == "held" {
            assert_eq!(
                begin.unwrap_err().sqlite_error_code(),
                Some(rusqlite::ErrorCode::DatabaseBusy)
            );
        } else {
            begin.unwrap();
        }
        return;
    }
    let root = temp_root("external-lock");
    let (data, _, _) = seed_install(&root);
    let service = Service::load(&data, "2.0.0").unwrap();
    let (store, _) =
        open_workspace_with_recovery(&service, &data.workspace_dir.join("workspace.sqlite3"))
            .unwrap();
    let test = std::thread::current().name().unwrap().to_owned();
    let probe = |expected: &str| {
        let run = std::process::Command::new(std::env::current_exe().unwrap())
            .current_dir(&data.workspace_dir)
            .env(ROLE, expected)
            .args(["--exact", &test, "--test-threads=1"])
            .output()
            .unwrap();
        let log = String::from_utf8_lossy(&run.stdout);
        assert!(
            run.status.success() && log.contains("1 passed"),
            "{expected}: {log}"
        );
    };
    probe("held");
    drop(store);
    probe("released");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn prepared_restore_cannot_overwrite_an_unrelated_healthy_workspace() {
    let root = temp_root("changed-before-swap");
    let (data, _, _) = seed_install(&root);
    let db = with_later_session(&data);
    let service = Service::load(&data, "2.0.0").unwrap();
    let pending = service.pending_install().unwrap().unwrap();
    let evidence = service.verify_snapshot_evidence(&pending).unwrap();
    service.create_restore_marker(&pending, &evidence).unwrap();
    let before = fs::read(&db).unwrap();
    let marker = fs::read(service.recovery_marker_path()).unwrap();
    assert!(open_workspace_with_recovery(&service, &db).is_err());
    assert_eq!(fs::read(&db).unwrap(), before);
    assert_eq!(fs::read(service.recovery_marker_path()).unwrap(), marker);
    assert!(service.pending_install().unwrap().is_some());
    fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[test]
fn swap_between_sqlite_open_and_settlement_keeps_the_pending_update() {
    let root = temp_root("swapped-open");
    let (data, _, image) = seed_install(&root);
    let path = with_later_session(&data);
    let service = Service::load(&data, "2.0.0").unwrap();
    let state = state_path(&service.updater_dir);
    let before = fs::read(&state).unwrap();
    let moved = root.join("original.sqlite3");
    let result = open_workspace_with_recovery_inner(&service, &path, None, |p| {
        let store = Store::open(p)?;
        fs::rename(p, &moved)?;
        fs::write(p, &image)?;
        Ok(store)
    });
    assert!(result.is_err(), "settled the wrong live file");
    assert_eq!(fs::read(&state).unwrap(), before);
    assert_eq!(fs::read(&path).unwrap(), image);
    assert_eq!(
        snapshot_names(&Store::open(&moved).unwrap()).1[0],
        "after snapshot"
    );
    fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[test]
fn a_detached_writer_cannot_publish_a_new_backup_or_admit_edits() {
    let root = temp_root("detached-snapshot");
    let (data, _, image) = seed_install(&root);
    let path = with_later_session(&data);
    let service = Service::load(&data, "2.0.0").unwrap();
    let (store, _) = open_workspace_with_recovery(&service, &path).unwrap();
    let moved = root.join("original.sqlite3");
    fs::rename(&path, &moved).unwrap();
    fs::write(&path, &image).unwrap();
    let db = Mutex::new(store);
    assert!(service
        .create_snapshot("install", "2.0.0", "3.0.0", &db)
        .is_err());
    assert!(!persisted_store_tasks(&db.lock().unwrap()).is_empty());
    assert!(db
        .lock()
        .unwrap()
        .edit(Edit::Project {
            name: "foreign".into()
        })
        .is_err());
    assert_eq!(fs::read(&path).unwrap(), image);
    drop(db);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn stale_updater_cannot_clear_a_different_pending_transition() {
    let root = temp_root("stale-clear");
    let (data, _, _) = seed_install(&root);
    let service = Service::load(&data, "1.0.0").unwrap();
    let state = state_path(&service.updater_dir);
    let mut other = service.inner.lock().unwrap().state.clone();
    other.pending.as_mut().unwrap().started_at += 1;
    write_json(&state, &other).unwrap();
    let before = fs::read(&state).unwrap();
    assert!(service.clear_pending().is_err());
    assert_eq!(fs::read(&state).unwrap(), before);
    assert!(service.pending_install().unwrap().is_some());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn stale_updater_cannot_replace_an_unseen_pending_transition() {
    let root = temp_root("stale-mark");
    let data = app_data(&root);
    let current = Service::load(&data, "1.0.0").unwrap();
    let stale = Service::load(&data, "1.0.0").unwrap();
    current
        .mark_pending("install", "1.0.0", "2.0.0", "original")
        .unwrap();
    let state = state_path(&current.updater_dir);
    let before = fs::read(&state).unwrap();
    assert!(stale
        .mark_pending("install", "1.0.0", "3.0.0", "replacement")
        .is_err());
    assert_eq!(fs::read(&state).unwrap(), before);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn valid_but_empty_sqlite_is_not_an_upgrade_success() {
    let root = temp_root("empty-sqlite");
    let (data, _, _) = seed_install(&root);
    let path = data.workspace_dir.join("workspace.sqlite3");
    fs::rename(&path, root.join("original.sqlite3")).unwrap();
    Connection::open(&path)
        .unwrap()
        .execute_batch("VACUUM")
        .unwrap();
    let before = fs::read(&path).unwrap();
    assert!(before.len() >= 100);
    let service = Service::load(&data, "2.0.0").unwrap();
    let state = state_path(&service.updater_dir);
    let pending = fs::read(&state).unwrap();
    assert!(open_workspace_with_recovery(&service, &path).is_err());
    assert_eq!(fs::read(&state).unwrap(), pending);
    assert_eq!(fs::read(&path).unwrap(), before);
    assert!(!service.recovery_dir().exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn launch_requires_the_published_database_and_same_non_sqlite_payload() {
    for kind in ["install", "rollback"] {
        for change in ["database", "staged", "live", "extra", "omitted", "none"] {
            let root = temp_root(change);
            let data = app_data(&root);
            let (from, to) = if kind == "install" {
                ("1.0.0", "2.0.0")
            } else {
                ("2.0.0", "1.0.0")
            };
            let service = Service::load(&data, from).unwrap();
            let db =
                Mutex::new(Store::open(&data.workspace_dir.join("workspace.sqlite3")).unwrap());
            let msg = data.workspace_dir.join("native-preview/preview.json");
            fs::create_dir_all(msg.parent().unwrap()).unwrap();
            fs::write(&msg, PREVIEW_FIXTURE).unwrap();
            let snapshot = service.create_snapshot(kind, from, to, &db).unwrap();
            let copy = service
                .updater_dir
                .join("snapshots")
                .join(&snapshot)
                .join("workspace-v1");
            let staged = copy.join("native-preview/preview.json");
            match change {
                "database" => fs::write(copy.join("workspace.sqlite3"), b"damaged").unwrap(),
                "staged" => fs::write(&staged, b"altered").unwrap(),
                "live" => fs::write(&msg, b"late write").unwrap(),
                "extra" => fs::write(copy.join("not-in-original"), b"unexpected").unwrap(),
                "omitted" => fs::remove_file(&staged).unwrap(),
                _ => {}
            }
            let permitted = mark_update_pending(&service, kind, from, to, &snapshot).is_ok();
            assert_eq!(permitted, change == "none", "{kind} {change}");
            assert_eq!(service.pending_install().unwrap().is_some(), permitted);
            assert!(copy.is_dir());
            drop(db);
            fs::remove_dir_all(root).unwrap();
        }
    }
}
#[test]
fn updater_cannot_clean_a_staging_name_it_failed_to_create() {
    let root = temp_root("update-write-collision");
    let path = root.join("state.json");
    fs::write(&path, b"prior").unwrap();
    let mut existing = None;
    let result = write_atomic_with(
        &path,
        b"new",
        |tmp, _| {
            fs::write(tmp, b"other writer")?;
            existing = Some(tmp.to_owned());
            fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(tmp)
                .map(drop)
        },
        |_, _| panic!("no rename without ownership"),
        |_| panic!("no sync without rename"),
    );
    assert!(matches!(
        result,
        Err(crate::native_preview::PersistError::PreRename(_))
    ));
    assert_eq!(fs::read(existing.unwrap()).unwrap(), b"other writer");
    assert_eq!(fs::read(path).unwrap(), b"prior");
}

#[test]
fn pending_worktree_vetoes_update_without_removing_the_journal() {
    let root = temp_root("pending-worktree");
    let (data, _, _) = seed_install(&root);
    let service = Service::load(&data, "2.0.0").unwrap();
    service.check_tier1a_interlock().unwrap();
    let journal = data.data_root.join("worktree-fixture-1.pending");
    fs::write(&journal, b"fixture").unwrap();
    assert!(service.check_tier1a_interlock().is_err());
    assert_eq!(fs::read(journal).unwrap(), b"fixture");
}
