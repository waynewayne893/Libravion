//! A project archive is a reversible filing preference. It never owns a task,
//! grants access, hides the activity ledger or changes a session's project.
//! Like the optional engineering ledger, this versioned extension is created
//! only on use. The v14 tables and their interpretation remain unchanged.
//! A complete SQLite backup includes it, and pre-extension readers ignore it.
use crate::Result;
use rusqlite::{params, Connection, Transaction};
use serde::Deserialize;
use serde_json::{json, Value};

const TABLE: &str = "project_sidebar_v1";
const MAX_REVISION: i64 = 9_007_199_254_740_991;
const STALE: &str = "项目或归档状态已变化，请重新选择项目后再试。";
const INIT: &str = "CREATE TABLE project_sidebar_v1 (
    project INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    archived INTEGER NOT NULL CHECK(archived IN (0,1)),
    revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
    CHECK(archived = revision % 2)
) STRICT";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Change {
    pub(crate) id: i64,
    expected_name: String,
    expected_revision: i64,
    archived: bool,
}

pub(super) fn apply(tx: &Transaction<'_>, change: Change) -> Result<()> {
    let Change {
        id,
        expected_name,
        expected_revision,
        archived,
    } = change;
    if !(1..=MAX_REVISION).contains(&id)
        || !(0..MAX_REVISION).contains(&expected_revision)
        || archived != (expected_revision % 2 == 0)
    {
        return Err(STALE.into());
    }
    let selected: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM projects p JOIN selection s ON s.id=1 AND s.project=p.id
            WHERE p.id=?1 AND p.name=?2 COLLATE BINARY)",
        params![id, expected_name],
        |row| row.get(0),
    )?;
    if !selected {
        return Err(STALE.into());
    }
    if !tx.table_exists(None, TABLE)? {
        if expected_revision != 0 {
            return Err(STALE.into());
        }
        tx.execute_batch(INIT)?;
    }
    // Keep even a restored row so an old dialog cannot win an ABA race.
    let affected = if expected_revision == 0 {
        tx.execute(
            "INSERT INTO project_sidebar_v1(project,archived,revision)
            VALUES(?1,1,1) ON CONFLICT(project) DO NOTHING",
            [id],
        )?
    } else {
        tx.execute(
            "UPDATE project_sidebar_v1 SET archived=?1,revision=revision+1
            WHERE project=?2 AND revision=?3 AND archived<>?1",
            params![archived, id, expected_revision],
        )?
    };
    if affected != 1 {
        return Err(STALE.into());
    }
    Ok(())
}

pub(super) fn directory(db: &Connection, partial: &mut bool) -> Result<Vec<Value>> {
    let sql = if db.table_exists(None, TABLE)? {
        "SELECT p.id,p.name,coalesce(a.archived,0),coalesce(a.revision,0)
         FROM projects p LEFT JOIN project_sidebar_v1 a ON a.project=p.id ORDER BY p.id DESC"
    } else {
        "SELECT id,name,0,0 FROM projects ORDER BY id DESC"
    };
    let mut stmt = db.prepare(sql)?;
    let rows = stmt.query_map([], |row| {
        let archived = row.get::<_, i64>(2)?;
        let revision = row.get::<_, i64>(3)?;
        let mut item = json!({"id": row.get::<_,i64>(0)?, "name":row.get::<_,String>(1)?});
        // Keep the project accessible even if its filing preference is invalid.
        if (0..=MAX_REVISION).contains(&revision) && archived == revision % 2 {
            item["archived"] = json!(archived == 1);
            item["archiveRevision"] = json!(revision);
        }
        Ok(item)
    })?;
    crate::store::projection::rows(rows, partial)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Edit, Store, WORKSPACE_SCHEMA_VERSION};
    use std::path::Path;

    fn set(id: i64, name: &str, expected: i64, archived: bool) -> Edit {
        Edit::ProjectArchive(Change {
            id,
            expected_name: name.into(),
            expected_revision: expected,
            archived,
        })
    }

    #[test]
    fn filing_survives_backup_and_reopen_without_moving_sessions_or_changing_permissions(
    ) -> Result<()> {
        let root = crate::app_data::fixture_dir("project-archive");
        std::fs::create_dir_all(&root)?;
        let path = root.join("workspace.sqlite3");
        let backup = root.join("snapshot.sqlite3");
        let mut db = Store::open(&path)?;
        db.edit(Edit::Project {
            name: "杉木".into(),
        })?;
        db.edit(Edit::Session {
            project: Some(1),
            name: "记录".into(),
        })?;
        db.edit(Edit::Note {
            session: 1,
            text: "synthetic".into(),
        })?;
        db.edit(Edit::Resource {
            project: 1,
            name: "附件".into(),
            text: "text".into(),
        })?;
        crate::github_mcp::save_project_github_repository(&mut db, 1, "fixture/project")?;
        let grant =
            crate::github_mcp::set_project_github_mcp_enabled(&mut db, 1, "fixture/project", true)?;
        let mut before = db.snapshot()?;
        assert!(!db.0.table_exists(None, TABLE)?);
        assert_eq!(before["projects"][0]["archiveRevision"], 0);
        let filed = db.edit(set(1, "杉木", 0, true))?;
        before["projects"][0]["archived"] = json!(true);
        before["projects"][0]["archiveRevision"] = json!(1);
        assert_eq!(filed, before);
        assert_eq!(db.schema_version(), WORKSPACE_SCHEMA_VERSION);
        assert_eq!(
            crate::github_mcp::read_project_github_mcp(&db, 1)?,
            Some(grant)
        );
        db.backup_to(&backup)?;
        drop(db);
        for file in [&path, &backup] {
            let mut reopened = Store::open(file)?;
            assert_eq!(reopened.snapshot()?, filed);
            let restored = reopened.edit(set(1, "杉木", 1, false))?;
            assert_eq!(restored["projects"][0]["archived"], false);
            assert_eq!(restored["projects"][0]["archiveRevision"], 2);
            assert!(reopened.edit(set(1, "杉木", 0, true)).is_err());
            assert_eq!(reopened.snapshot()?, restored);
            assert_eq!(
                reopened
                    .0
                    .query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))?,
                "ok"
            );
        }
        Ok(())
    }

    #[test]
    fn reject_stale_renamed_or_other_project_and_never_create_preferences_on_read() -> Result<()> {
        let mut db = Store::open(Path::new(":memory:"))?;
        for name in ["Alpha", "Beta"] {
            db.edit(Edit::Project { name: name.into() })?;
        }
        for edit in [
            set(1, "Alpha", 0, true),
            set(2, "wrong", 0, true),
            set(2, "Beta", 1, false),
            set(2, "Beta", 0, false),
            set(2, "Beta", MAX_REVISION, false),
        ] {
            assert!(db.edit(edit).is_err());
        }
        assert!(!db.0.table_exists(None, TABLE)?);
        let edit = json!({"kind":"projectArchive","id":2,"expectedName":"Beta","archived":true,"expectedRevision":0});
        let mut injected = edit.clone();
        injected["project"] = json!(1);
        assert!(serde_json::from_value::<Edit>(injected).is_err());
        let saved = db.edit(serde_json::from_value(edit)?)?;
        assert!(db.edit(set(2, "Beta", 0, true)).is_err());
        assert_eq!(db.snapshot()?, saved);
        let renamed = db.edit(Edit::RenameProject {
            id: 2,
            name: "Gamma".into(),
        })?;
        assert_eq!(renamed["projects"][0]["archived"], true);
        assert!(db.edit(set(2, "Beta", 1, false)).is_err());
        db.edit(set(2, "Gamma", 1, false))?;
        assert_eq!(db.snapshot()?["projects"][1]["archiveRevision"], 0);
        Ok(())
    }
}
