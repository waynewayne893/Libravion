//! Local Codex session organization. The request names the exact snapshot the
//! user saw, including a revision to catch move-away-and-back races.
use crate::Result;
use rusqlite::{params, Connection, Transaction};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Change {
    pub(crate) id: i64,
    action: Action,
    #[serde(deserialize_with = "Option::deserialize")]
    expected_project_id: Option<i64>,
    #[serde(deserialize_with = "Option::deserialize")]
    project_id: Option<i64>,
    expected_revision: i64,
    expected_turns: i64,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Action {
    Move,
    Archive,
    Restore,
    // Only Edit::RenameSession can carry the title and take this path.
    #[serde(skip)]
    Rename,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RenameGuard {
    #[serde(deserialize_with = "Option::deserialize")]
    project_id: Option<i64>,
    revision: i64,
    turns: i64,
}

// A title edit must invalidate any outstanding move/archive dialog and vice
// versa. Commit the revision and title in the same transaction. Older callers
// only named a local id: apply all visibility and busy checks to the current row.
pub fn guard_rename(tx: &Transaction<'_>, id: i64, expected: Option<RenameGuard>) -> Result<()> {
    let stamp = match expected {
        Some(value) => value,
        None => tx.query_row(
            "SELECT s.project, coalesce(l.revision,0), (SELECT count(*) FROM turns WHERE session=s.id)
             FROM sessions s LEFT JOIN session_lifecycle l ON l.session=s.id WHERE s.id=?",
            [id],
            |r| Ok(RenameGuard { project_id: r.get(0)?, revision: r.get(1)?, turns: r.get(2)? }),
        )?,
    };
    apply(
        tx,
        Change {
            id,
            action: Action::Rename,
            expected_project_id: stamp.project_id,
            project_id: stamp.project_id,
            expected_revision: stamp.revision,
            expected_turns: stamp.turns,
        },
    )
}

// A failed backup is not evidence that the live DB is corrupt. The updater
// must not replace that DB with an older snapshot when this guard fires.
#[derive(Debug)]
pub(crate) struct BackupFailure(pub Box<dyn std::error::Error + Send + Sync>);

impl std::fmt::Display for BackupFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "未能确认升级前备份，已停止迁移：{}", self.0)
    }
}

impl std::error::Error for BackupFailure {}

// Called after acquiring the exclusive workspace lock, before any migrations.
// The caller keeps locking_mode=EXCLUSIVE across the commit and backup.
pub fn backup_legacy(
    db: &Connection,
    path: &Path,
    version: i64,
    sync_parent: fn(&Path) -> std::io::Result<()>,
) -> Result<()> {
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)?
        .as_nanos();
    let mut name = path.file_name().ok_or("数据库路径无效")?.to_os_string();
    name.push(format!(".pre-stage02-v{version}-{timestamp}.bak"));
    let destination = path.with_file_name(name);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(&destination)?;
    crate::store::copy_database(db, &destination)?;
    file.sync_all()?;
    sync_parent(&destination)?;
    Ok(())
}

pub fn directory(db: &Connection, partial: &mut bool) -> Result<Vec<Value>> {
    // This ledger only exists on workspaces that opened engineering features.
    // Never re-parent a session carrying an engineering workspace binding.
    let bound = if db.table_exists(None, "engineering_runs")? {
        "EXISTS(SELECT 1 FROM engineering_runs e WHERE e.session=s.id)"
    } else {
        "0"
    };
    let sql = format!(
        "SELECT s.id, s.name, s.project, coalesce(l.archived,0), coalesce(l.revision,0),
          (SELECT count(*) FROM turns t WHERE t.session=s.id),
          EXISTS(SELECT 1 FROM codex_turns t WHERE t.session=s.id AND t.effective_state IN ('pending','unknown')),
          {bound}
         FROM sessions s LEFT JOIN session_lifecycle l ON l.session=s.id ORDER BY s.id DESC"
    );
    let mut statement = db.prepare(&sql)?;
    let rows = statement.query_map([], |row| {
        let review = row.get::<_, bool>(6)?;
        Ok(json!({
            "id": row.get::<_, i64>(0)?,
            "name": row.get::<_, String>(1)?,
            "projectId": row.get::<_, Option<i64>>(2)?,
            "archived": row.get::<_, bool>(3)?,
            "lifecycleRevision": row.get::<_, i64>(4)?,
            "turnCount": row.get::<_, i64>(5)?,
            "needsReview": review,
            "lifecycleBlocked": review || row.get::<_, bool>(7)?,
        }))
    })?;
    crate::store::projection::rows(rows, partial)
}

pub fn require_visible(db: &Connection, id: i64) -> Result<()> {
    db.query_row(
        "SELECT 1 FROM sessions s WHERE id=? AND NOT EXISTS
         (SELECT 1 FROM session_lifecycle WHERE session=s.id AND archived=1)",
        [id],
        |_| Ok(()),
    )
    .map_err(|_| "会话不存在或已归档".into())
}

pub fn apply(tx: &Transaction<'_>, edit: Change) -> Result<()> {
    let Change {
        id,
        action,
        project_id,
        expected_project_id,
        expected_revision,
        expected_turns,
    } = edit;
    crate::workflow::session_clear(tx, "codex", &id.to_string())?;
    let moved = project_id != expected_project_id;
    if id <= 0 || moved != (action == Action::Move) || project_id.is_some_and(|n| n <= 0) {
        return Err("会话操作与目标项目不匹配".into());
    }
    if tx.table_exists(None, "engineering_runs")?
        && tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM engineering_runs WHERE session=?)",
            [id],
            |r| r.get::<_, bool>(0),
        )?
    {
        return Err("会话有关联工程记录，暂时不能更改".into());
    }
    let valid: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM sessions s LEFT JOIN session_lifecycle l ON l.session=s.id
         WHERE s.id=?1 AND s.project IS ?2 AND coalesce(l.revision,0)=?3
         AND coalesce(l.archived,0)=?4 AND (?5 IS NULL OR EXISTS(SELECT 1 FROM projects WHERE id=?5))
         AND (SELECT count(*) FROM turns WHERE session=s.id)=?6
         AND NOT EXISTS(SELECT 1 FROM codex_turns WHERE session=s.id AND effective_state IN ('pending','unknown')))",
        params![id, expected_project_id, expected_revision, action == Action::Restore, project_id, expected_turns],
        |r| r.get(0),
    )?;
    if !valid {
        return Err("会话状态已改变或有未确认的任务，请重新选择".into());
    }
    tx.execute(
        "INSERT INTO session_lifecycle(session,archived,revision) VALUES(?1,?2,1)
         ON CONFLICT(session) DO UPDATE SET archived=excluded.archived,revision=revision+1",
        params![id, action == Action::Archive],
    )?;
    match action {
        Action::Move => {
            tx.execute(
                "UPDATE sessions SET project=? WHERE id=?",
                params![project_id, id],
            )?;
            tx.execute(
                "UPDATE selection SET project=? WHERE session=?",
                params![project_id, id],
            )?;
        }
        Action::Archive => {
            tx.execute("UPDATE selection SET session=NULL WHERE session=?", [id])?;
        }
        Action::Restore | Action::Rename => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Edit, Store};

    fn change(action: &str, from: Option<i64>, to: Option<i64>, revision: i64) -> Value {
        json!({"kind":"sessionLifecycle", "id":1, "action":action, "expectedProjectId":from,
            "projectId":to, "expectedRevision":revision, "expectedTurns":1})
    }

    fn seed(path: &Path) -> Result<Store> {
        let mut db = Store::open(path)?;
        db.edit(Edit::Project {
            name: "任务".into(),
        })?;
        db.edit(Edit::Session {
            name: "合成会话".into(),
            project: None,
        })?;
        db.0.execute_batch(
            "UPDATE sessions SET thread='local-thread' WHERE id=1;
            INSERT INTO turns(session,native_id,prompt,reply,state,request_id)
            VALUES(1,'local-turn','hello','world','completed','local-request');",
        )?;
        Ok(db)
    }

    #[test]
    fn move_archive_restore_preserve_identity_and_ledger_across_restarts() -> Result<()> {
        let dir = crate::app_data::fixture_dir("session-roundtrip");
        let file = dir.join("workspace.sqlite3");
        let mut db = seed(&file)?;
        let original = db.snapshot()?["turns"].clone();
        let moved = db.edit(serde_json::from_value(change("move", None, Some(1), 0))?)?;
        assert_eq!(moved["project"], 1);
        assert_eq!(moved["session"], 1);
        assert_eq!(moved["turns"], original);
        let archived = db.edit(serde_json::from_value(change(
            "archive",
            Some(1),
            Some(1),
            1,
        ))?)?;
        assert_eq!(archived["sessions"], json!([]));
        assert_eq!(archived["session"], Value::Null);
        assert!(db.thread(1).is_err());
        assert!(db
            .edit(Edit::Select {
                project: Some(1),
                session: Some(1)
            })
            .is_err());
        assert!(db
            .edit(Edit::Note {
                session: 1,
                text: "invalid".into()
            })
            .is_err());
        assert!(db
            .edit(Edit::RenameSession {
                id: 1,
                name: "invalid".into(),
                expected: None,
            })
            .is_err());
        drop(db);
        let mut db = Store::open(&file)?;
        assert_eq!(db.snapshot()?, archived);
        db.edit(serde_json::from_value(change(
            "restore",
            Some(1),
            Some(1),
            2,
        ))?)?;
        db.edit(serde_json::from_value(change("move", Some(1), None, 3))?)?;
        drop(db);
        let mut db = Store::open(&file)?;
        assert!(db
            .edit(serde_json::from_value(change("move", None, Some(1), 0))?)
            .is_err());
        let active = db.edit(Edit::Select {
            project: None,
            session: Some(1),
        })?;
        assert_eq!(active["turns"], original);
        assert_eq!(active["sessionDirectory"][0]["lifecycleRevision"], 4);
        assert_eq!(db.thread(1)?.as_deref(), Some("local-thread"));
        drop(db);
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }

    #[test]
    fn rename_preserves_selection_history_and_owner_and_rejects_stale_edits() -> Result<()> {
        let dir = crate::app_data::fixture_dir("session-rename");
        let file = dir.join("workspace.sqlite3");
        let mut db = seed(&file)?;
        let rename = |name: &str, revision: i64| {
            json!({
                "kind":"renameSession", "id":1, "name":name,
                "expected":{"projectId":null,"revision":revision,"turns":1}
            })
        };
        let turns = db.snapshot()?["turns"].clone();
        db.edit(Edit::Session {
            name: "合成会话".into(),
            project: Some(1),
        })?;
        let result = db.edit(serde_json::from_value(rename("  读书笔记  ", 0))?)?;
        assert_eq!(result["session"], 2);
        assert_eq!(result["project"], 1);
        assert_eq!(result["sessions"][0]["name"], "合成会话");
        let target = &result["sessionDirectory"][1];
        assert_eq!(target["name"], "读书笔记");
        assert_eq!(target["lifecycleRevision"], 1);
        assert_eq!(target["projectId"], Value::Null);
        let mut wrong_owner = rename("错误项目", 1);
        wrong_owner["expected"]["projectId"] = json!(1);
        let mut wrong_turns = rename("错误轮次", 1);
        wrong_turns["expected"]["turns"] = json!(2);
        let mut missing = rename("缺失项目", 1);
        missing["expected"]
            .as_object_mut()
            .unwrap()
            .remove("projectId");
        assert!(serde_json::from_value::<Edit>(missing).is_err());
        assert!(serde_json::from_value::<Edit>(change("rename", None, None, 1)).is_err());
        for request in [
            wrong_owner,
            wrong_turns,
            rename("过期", 0),
            rename("读书笔记", 1),
            rename("  ", 1),
            rename("line\nbreak", 1),
            rename(&"字".repeat(81), 1),
            change("archive", None, None, 0),
            change("move", None, Some(1), 0),
        ] {
            assert!(db.edit(serde_json::from_value(request)?).is_err());
            assert_eq!(db.snapshot()?, result);
        }
        drop(db);
        let mut db = Store::open(&file)?;
        assert_eq!(db.snapshot()?, result);
        assert_eq!(db.thread(1)?.as_deref(), Some("local-thread"));
        let reopened = db.edit(Edit::Select {
            project: None,
            session: Some(1),
        })?;
        assert_eq!(reopened["turns"], turns);
        db.edit(serde_json::from_value(change("move", None, Some(1), 1))?)?;
        db.edit(serde_json::from_value(change("move", Some(1), None, 2))?)?;
        assert!(db.edit(serde_json::from_value(rename("过期", 1))?).is_err());
        db.edit(serde_json::from_value(change("archive", None, None, 3))?)?;
        assert!(db.edit(serde_json::from_value(rename("归档", 4))?).is_err());
        db.edit(serde_json::from_value(change("restore", None, None, 4))?)?;
        let legacy = db.edit(serde_json::from_value(json!({
            "kind":"renameSession", "id":1, "name":"旧格式"
        }))?)?;
        assert_eq!(legacy["sessionDirectory"][1]["lifecycleRevision"], 6);
        assert_eq!(legacy["sessionDirectory"][1]["name"], "旧格式");
        drop(db);
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }

    #[test]
    fn both_rename_formats_refuse_locked_sessions() -> Result<()> {
        let mut db = seed(Path::new(":memory:"))?;
        for statement in [
            "UPDATE turns SET state='pending',reply=NULL,native_id=NULL",
            "UPDATE turns SET state='unknown'",
            "UPDATE turns SET state='note'; CREATE TABLE engineering_runs(session INTEGER);
             INSERT INTO engineering_runs VALUES(1)",
        ] {
            db.0.execute_batch(statement)?;
            let original = db.snapshot()?;
            for request in [
                json!({"kind":"renameSession", "id":1, "name":"blocked"}),
                json!({"kind":"renameSession", "id":1, "name":"blocked",
                    "expected":{"projectId":null,"revision":0,"turns":1}}),
            ] {
                assert!(db.edit(serde_json::from_value(request)?).is_err());
                assert_eq!(db.snapshot()?, original);
            }
        }
        Ok(())
    }

    #[test]
    fn malformed_stale_unresolved_and_bound_edits_are_rejected() -> Result<()> {
        let mut db = seed(Path::new(":memory:"))?;
        let valid = change("move", None, Some(1), 0);
        for key in [
            "projectId",
            "expectedProjectId",
            "expectedTurns",
            "expectedRevision",
        ] {
            let mut missing = valid.clone();
            missing.as_object_mut().unwrap().remove(key);
            assert!(serde_json::from_value::<Edit>(missing).is_err());
        }
        let mut stale = valid.clone();
        stale["expectedTurns"] = json!(0);
        let original = db.snapshot()?;
        for edit in [
            stale,
            change("move", None, Some(99), 0),
            change("restore", None, None, 0),
            change("archive", None, Some(1), 0),
            change("move", Some(9), None, 0),
        ] {
            assert!(db.edit(serde_json::from_value(edit)?).is_err());
            assert_eq!(db.snapshot()?, original);
        }
        for state in ["pending", "unknown"] {
            db.0.execute(
                "UPDATE turns SET state=?,reply=NULL,native_id=NULL",
                [state],
            )?;
            assert!(db.edit(serde_json::from_value(valid.clone())?).is_err());
            assert!(db
                .edit(serde_json::from_value(change("archive", None, None, 0))?)
                .is_err());
        }
        db.0.execute_batch(
            "UPDATE turns SET state='note'; CREATE TABLE engineering_runs(session INTEGER);
            INSERT INTO engineering_runs VALUES(1);",
        )?;
        assert!(db.edit(serde_json::from_value(valid)?).is_err());
        assert_eq!(
            db.snapshot()?["sessionDirectory"][0]["lifecycleBlocked"],
            true
        );
        Ok(())
    }

    #[test]
    fn backup_directory_sync_failure_vetoes_migration_before_any_schema_write() -> Result<()> {
        let dir = crate::app_data::fixture_dir("backup-sync");
        let path = dir.join("workspace.sqlite3");
        let db = seed(&path)?;
        crate::store::prior_fixture(&db.0, 9)?;
        drop(db);
        let original = std::fs::read(&path)?;
        let result = Store::open_with_backup_sync(&path, |backup| {
            assert!(backup.is_file());
            assert_eq!(backup.extension().unwrap(), "bak");
            Err(std::io::Error::other("injected parent sync failure"))
        });
        let err = result.err().expect("sync failure must stop the open");
        assert!(err.is::<super::BackupFailure>());
        assert!(err.to_string().contains("injected parent sync failure"));
        assert_eq!(std::fs::read(&path)?, original);
        let unchanged = Connection::open(&path)?;
        assert_eq!(unchanged.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?, 9);
        assert!(!unchanged.table_exists(None, "session_lifecycle")?);
        drop(unchanged);
        let reopened = Store::open(&path)?;
        assert_eq!(reopened.schema_version(), crate::store::WORKSPACE_SCHEMA_VERSION);
        assert_eq!(reopened.snapshot()?["turns"][0]["reply"], "world");
        drop(reopened);
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }

    #[test]
    fn v9_backup_reopens_and_failed_migration_is_atomic() -> Result<()> {
        let dir = crate::app_data::fixture_dir("session-backup");
        for broken in [false, true] {
            let path = dir.join(if broken {
                "blocked.sqlite3"
            } else {
                "old.sqlite3"
            });
            let db = seed(&path)?;
            crate::store::prior_fixture(&db.0, 9)?;
            if broken {
                db.0.execute_batch("CREATE TABLE session_lifecycle(sentinel);")?;
            }
            drop(db);
            if broken {
                assert!(Store::open(&path).is_err());
                let unchanged = Connection::open(&path)?;
                assert_eq!(
                    unchanged.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?,
                    9
                );
                assert!(unchanged
                    .prepare("SELECT sentinel FROM session_lifecycle")
                    .is_ok());
            } else {
                let migrated = Store::open(&path)?;
                assert_eq!(migrated.schema_version(), crate::store::WORKSPACE_SCHEMA_VERSION);
                assert_eq!(migrated.snapshot()?["turns"][0]["reply"], "world");
                drop(migrated);
                let backup = std::fs::read_dir(&dir)?
                    .flatten()
                    .map(|e| e.path())
                    .find(|p| p.extension().is_some_and(|e| e == "bak"))
                    .unwrap();
                let rollback = dir.join("restore.sqlite3");
                std::fs::copy(backup, &rollback)?;
                let old = Connection::open(&rollback)?;
                assert_eq!(
                    old.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?,
                    9
                );
                assert!(!old.table_exists(None, "session_lifecycle")?);
                assert_eq!(
                    old.query_row("SELECT reply FROM turns WHERE session=1", [], |r| r
                        .get::<_, String>(0))?,
                    "world"
                );
            }
        }
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }
}
