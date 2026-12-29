pub(crate) mod projection;
mod turn_outcome;

use crate::Result;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;

/// Highest `PRAGMA user_version` this build can open. The updater manifest
/// records the same number; rollback is allowed only when the target release
/// declares it can open the database that is currently on disk.
pub const WORKSPACE_SCHEMA_VERSION: u32 = 14;
const WORKSPACE_SCHEMA_VERSION_I64: i64 = WORKSPACE_SCHEMA_VERSION as i64;

// Drop the SQLite connection before releasing its workspace or verification handles.
pub struct Store(pub(crate) Connection, pub(crate) Option<crate::updates::WorkspaceOwner>);

/// Reconstruct only synthetic workspaces used by recovery and migration
/// tests. Keep the exact table sets together as the production schema grows.
#[cfg(test)]
pub(crate) fn prior_fixture(db: &Connection, version: u32) -> Result<()> {
    assert!((8..=13).contains(&version));
    let tx = db.unchecked_transaction()?;
    tx.execute_batch("DROP TABLE workflow_relay_history; DROP TABLE workflow_relay;
        DROP TABLE workflow_interlock; DROP INDEX workflow_recent_attempts;")?;
    if version < 13 {
        tx.execute_batch("DROP TABLE workflow_previews; DROP TABLE workflow_attempts;
            DROP TABLE workflow_events; DROP TABLE workflows; DROP TABLE human_terminal_runs;")?;
    }
    if version < 12 {
        tx.execute_batch("DROP TABLE local_cli_bindings; DROP TABLE project_local_resources;")?;
    }
    if version < 11 {
        tx.execute_batch("DROP TABLE google_desktop_client; DROP TABLE project_context_revisions;")?;
    }
    if version < 10 { tx.execute_batch("DROP TABLE session_lifecycle;")?; }
    if version < 9 { tx.execute_batch("DROP TABLE project_github_mcp;")?; }
    tx.pragma_update(None, "user_version", version)?;
    tx.commit()?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Edit {
    SessionLifecycle(crate::session_lifecycle::Change),
    ProjectArchive(crate::project_archive::Change),
    Project {
        name: String,
    },
    Session {
        project: Option<i64>,
        name: String,
    },
    Select {
        project: Option<i64>,
        session: Option<i64>,
    },
    RenameProject {
        id: i64,
        name: String,
    },
    RenameSession {
        id: i64,
        name: String,
        expected: Option<crate::session_lifecycle::RenameGuard>,
    },
    Resource {
        project: i64,
        name: String,
        text: String,
    },
    RemoveResource {
        project: i64,
        id: i64,
    },
    Note {
        session: i64,
        text: String,
    },
}

fn valid(s: &str, max: usize) -> Result<&str> {
    let s = s.trim();
    if s.is_empty() || s.len() > max || s.contains('\0') {
        return Err("内容为空或过长".into());
    }
    Ok(s)
}

fn valid_effort(effort: Option<&str>) -> Result<Option<&str>> {
    match effort {
        None => Ok(None),
        Some(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() || trimmed.len() > 64 || trimmed.chars().any(char::is_control) {
                return Err("思考强度字段无效".into());
            }
            Ok(Some(trimmed))
        }
    }
}

fn changed(n: usize) -> Result<()> {
    if n == 1 {
        Ok(())
    } else {
        Err("记录已变更，请重新载入".into())
    }
}

pub(crate) fn copy_database(db: &Connection, destination: &Path) -> Result<()> {
    let mut target = Connection::open(destination)?;
    {
        let backup = rusqlite::backup::Backup::new(db, &mut target)?;
        backup.run_to_completion(64, std::time::Duration::from_millis(5), None)?;
    }
    let integrity: String = target.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    let violations: i64 =
        target.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0))?;
    if integrity != "ok" || violations != 0 {
        return Err("更新前数据库快照完整性检查失败".into());
    }
    Ok(())
}

impl Store {
    pub(crate) fn verify_owner(&self) -> std::result::Result<(),String> {
        if let Some(owner) = &self.1 {
            owner.verify()?;
        }
        Ok(())
    }

    pub fn open(path: &Path) -> Result<Self> {
        Self::open_with_backup_sync(path, crate::native_preview::sync_parent_dir)
    }

    pub(crate) fn open_with_backup_sync(
        path: &Path,
        sync_parent: fn(&Path) -> std::io::Result<()>,
    ) -> Result<Self> {
        // A nonempty SQLite file with no workspace schema is not a
        // first launch. In particular VACUUM can produce a valid empty
        // database which must not settle a pending upgrade.
        let existing = path != Path::new(":memory:") && path.try_exists()?;
        let nonempty = existing && path.metadata()?.len() > 0;
        let db = if existing {
            Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?
        } else {
            Connection::open(path)?
        };
        db.busy_timeout(std::time::Duration::from_millis(500))?;
        // Only the owner may reconcile interrupted turns. Keep this lock for the window lifetime.
        db.execute_batch(
            "PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE;",
        )?;
        let version = db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?;
        if version == 0 && nonempty {
            return Err("现有数据库缺少工作区版本，已保留原文件，请核对备份。".into());
        }
        if (1..WORKSPACE_SCHEMA_VERSION_I64).contains(&version) && path != Path::new(":memory:") {
            #[cfg(target_os = "macos")]
            crate::mac_desktop::check_upgrade(path, version)
                .map_err(crate::session_lifecycle::BackupFailure)?;
            // Backup cannot read from a write transaction. EXCLUSIVE locking
            // mode retains the writer lock while making the verified copy.
            db.execute_batch("COMMIT;")?;
            crate::session_lifecycle::backup_legacy(&db, path, version, sync_parent)
                .map_err(crate::session_lifecycle::BackupFailure)?;
            db.execute_batch("BEGIN EXCLUSIVE;")?;
        }
        match version {
            0 => db.execute_batch(include_str!("schema.sql"))?,
            1 => db.execute_batch(
                "ALTER TABLE turns ADD COLUMN requested_effort TEXT;
                 ALTER TABLE turns ADD COLUMN effective_effort TEXT;
                 PRAGMA user_version=2;",
            )?,
            2..=WORKSPACE_SCHEMA_VERSION_I64 => (),
            _ => return Err("不支持的数据库版本".into()),
        }
        if version < 3 {
            db.execute_batch(
                "ALTER TABLE turns ADD COLUMN runtime_id TEXT;
                              ALTER TABLE turns ADD COLUMN request_id TEXT;
                              CREATE UNIQUE INDEX turn_request ON turns(request_id);
                              PRAGMA user_version=3;",
            )?;
        }
        if version < 4 {
            db.execute_batch(include_str!("continuity/schema.sql"))?;
        }
        if version < 5 {
            db.execute_batch(include_str!("agent_adapter/governance.sql"))?;
        }
        if version < 6 {
            db.execute_batch(include_str!("continuity/safety.sql"))?;
            let integrity: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
            let violations: i64 = db.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0))?;
            if integrity != "ok" || violations != 0 {
                return Err("workspace migration integrity check failed".into());
            }
        }
        if version < 7 {
            db.execute_batch(include_str!("continuity/safety_v7.sql"))?;
            let integrity: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
            let violations: i64 = db.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0))?;
            if integrity != "ok" || violations != 0 {
                return Err("workspace v7 migration integrity check failed".into());
            }
        }
        if version < 8 {
            db.execute_batch(include_str!("project_folders_v8.sql"))?;
            let integrity: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
            let violations: i64 = db.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0))?;
            if integrity != "ok" || violations != 0 { return Err("workspace v8 migration integrity check failed".into()); }
        }
        if version < 9 {
            db.execute_batch(include_str!("github_mcp_v9.sql"))?;
            let integrity: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
            let violations: i64 = db.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0))?;
            if integrity != "ok" || violations != 0 { return Err("workspace v9 migration integrity check failed".into()); }
        }
        if version < 10 {
            db.execute_batch(include_str!("session_lifecycle_v10.sql"))?;
        }
        if version < 11 {
            db.execute_batch(include_str!("desktop_client_v11.sql"))?;
            db.execute_batch(include_str!("project_context_v11.sql"))?;
        }
        if version < 12 {
            db.execute_batch(include_str!("personal_v12.sql"))?;
        }
        if version < 13 {
            db.execute_batch(include_str!("human_terminal_v13.sql"))?;
            db.execute_batch(include_str!("workflow_v13.sql"))?;
        }
        if version < 14 {
            db.execute_batch(include_str!("workflow_v14.sql"))?;
        }
        crate::project_context::initialize(&db)?;
        crate::continuity::startup(&db)?;
        turn_outcome::project(&db)?;
        crate::workflow::startup(&db)?;
        let integrity: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        let violations: i64 =
            db.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0))?;
        if integrity != "ok" || violations != 0 {
            return Err("workspace integrity check failed".into());
        }
        db.execute_batch("UPDATE turns SET state='unknown' WHERE state='pending'; COMMIT;")?;
        Ok(Self(db, None))
    }

    pub fn schema_version(&self) -> u32 {
        self.0
            .query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap_or(-1)
            .max(0) as u32
    }

    /// Read-only count of Codex turns whose stream has no confirmed terminal
    /// state. Startup already converts stale `pending` rows to `unknown`.
    pub fn unsettled_turn_count(&self) -> Result<usize> {
        let count: i64 = self.0.query_row(
            "SELECT count(*) FROM codex_turns WHERE effective_state IN ('pending','unknown')",
            [],
            |row| row.get(0),
        )?;
        Ok(count.max(0) as usize)
    }

    /// Create a consistent SQLite snapshot while the live connection keeps
    /// its exclusive lock. Used immediately before launching an installer.
    pub fn backup_to(&self, destination: &Path) -> Result<()> {
        self.verify_owner()?;
        if destination.exists() {
            return Err("备份目标已存在，拒绝覆盖".into());
        }
        if let Some(parent) = destination.parent() {
            std::fs::create_dir_all(parent)?;
        }
        copy_database(&self.0, destination)
    }

    pub fn require_project(&self, project_id: i64) -> Result<()> {
        let exists: bool = self.0.query_row("SELECT EXISTS(SELECT 1 FROM projects WHERE id=?1)", [project_id], |r| r.get(0))?;
        if exists { Ok(()) } else { Err("项目不存在或已删除".into()) }
    }

    pub fn project_folder(&self, project_id: i64) -> Result<Option<crate::project_folder::ProjectFolder>> {
        use rusqlite::OptionalExtension;
        self.require_project(project_id)?;
        Ok(self.0.query_row(
            "SELECT project_id, canonical_path, bound_at_ms FROM project_folders WHERE project_id=?1",
            [project_id],
            |r| Ok(crate::project_folder::ProjectFolder {
                project_id: r.get(0)?,
                canonical_path: r.get(1)?,
                bound_at_ms: r.get(2)?,
                git: None,
            }),
        ).optional()?)
    }

    pub fn bind_project_folder(&mut self, project_id: i64, path: &str) -> Result<crate::project_folder::ProjectFolder> {
        self.require_project(project_id)?;
        let bound_at_ms = i64::try_from(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis())?;
        // A folder may still be attached for chat if it cannot be pinned.
        // Such a binding is never eligible for project execution.
        #[cfg(windows)]
        let identity = crate::harness::policy::workspace_guard::directory_id(std::path::Path::new(path)).ok();
        #[cfg(windows)]
        let identity = identity.map(|value| (value.0.to_string(), value.1.to_string()));
        #[cfg(target_os = "macos")]
        let identity = crate::project_folder::darwin_directory_identity(std::path::Path::new(path))
            .ok()
            .map(|identity| (identity.volume_uuid, identity.inode.to_string()));
        #[cfg(not(any(windows, target_os = "macos")))]
        let identity: Option<(String, String)> = None;
        let bound_at_ms: i64 = self.0.query_row(
            "INSERT INTO project_folders(project_id, canonical_path, bound_at_ms, volume_id, directory_id)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(project_id) DO UPDATE SET canonical_path=excluded.canonical_path,
             volume_id=excluded.volume_id, directory_id=excluded.directory_id,
             bound_at_ms=max(project_folders.bound_at_ms+1,excluded.bound_at_ms)
             RETURNING bound_at_ms",
            params![
                project_id,
                path,
                bound_at_ms,
                identity.as_ref().map(|value| value.0.as_str()),
                identity.as_ref().map(|value| value.1.as_str())
            ],
            |row| row.get(0),
        )?;
        Ok(crate::project_folder::ProjectFolder { project_id, canonical_path: path.into(), bound_at_ms, git: None })
    }

    pub fn unbind_project_folder(&mut self, project_id: i64) -> Result<()> {
        self.require_project(project_id)?;
        self.0.execute("DELETE FROM project_folders WHERE project_id=?1", [project_id])?;
        Ok(())
    }

    pub fn edit(&mut self, edit: Edit) -> Result<Value> {
        self.verify_owner()?;
        let tx = self.0.transaction()?;
        use Edit::*;
        let selecting = matches!(&edit, Select { .. } | Project { .. } | Session { .. });
        match &edit {
            Select { session: Some(id), .. } | Note { session: id, .. } | RenameSession { id, .. } =>
                crate::session_lifecycle::require_visible(&tx, *id)?,
            _ => {}
        }
        match edit {
            SessionLifecycle(change) => crate::session_lifecycle::apply(&tx, change)?,
            ProjectArchive(change) => crate::project_archive::apply(&tx, change)?,
            Project { name } => {
                tx.execute(
                    "INSERT INTO projects(name) VALUES (?)",
                    [valid(&name, 240)?],
                )?;
                tx.execute(
                    "UPDATE selection SET project=?,session=NULL",
                    [tx.last_insert_rowid()],
                )?;
            }
            Session { project, name } => {
                tx.execute(
                    "INSERT INTO sessions(project,name) VALUES (?,?)",
                    params![project, valid(&name, 240)?],
                )?;
                tx.execute(
                    "UPDATE selection SET project=?,session=?",
                    params![project, tx.last_insert_rowid()],
                )?;
            }
            Select { project, session } => {
                changed(tx.execute(
                    "UPDATE selection SET project=?1,session=?2 WHERE ?2 IS NULL OR EXISTS
                (SELECT 1 FROM sessions WHERE id=?2 AND project IS ?1)",
                    params![project, session],
                )?)?;
            }
            RenameProject { id, name } => changed(tx.execute(
                "UPDATE projects SET name=? WHERE id=?",
                params![valid(&name, 240)?, id],
            )?)?,
            RenameSession { id, name, expected } => {
                let name = valid(&name, 240)?;
                if name.chars().any(char::is_control) {
                    return Err("会话标题不能包含控制字符".into());
                }
                crate::session_lifecycle::guard_rename(&tx, id, expected)?;
                changed(tx.execute(
                    "UPDATE sessions SET name=? WHERE id=? AND name<>?",
                    params![name, id, name],
                )?)?;
            }
            Resource {
                project,
                name,
                text,
            } => {
                tx.execute(
                    "INSERT INTO resources(project,name,body) VALUES (?,?,?)",
                    params![project, valid(&name, 240)?, valid(&text, 65536)?],
                )?;
            }
            RemoveResource { project, id } => changed(tx.execute(
                "DELETE FROM resources WHERE id=? AND project=?",
                params![id, project],
            )?)?,
            Note { session, text } => {
                tx.execute(
                    "INSERT INTO turns(session,prompt,state) VALUES (?,?,'note')",
                    params![session, valid(&text, 32768)?],
                )?;
            }
        }
        let snapshot = projection::snapshot(&tx, selecting)?;
        tx.commit()?;
        Ok(snapshot)
    }
    pub fn snapshot(&self) -> Result<Value> {
        projection::snapshot(&self.0, false)
    }
    pub fn thread(&self, session: i64) -> Result<Option<String>> {
        projection::require_readable(&self.0, session)?;
        crate::session_lifecycle::require_visible(&self.0, session)?;
        self.0
            .query_row(
                "SELECT thread FROM sessions WHERE id=?1 AND NOT EXISTS
            (SELECT 1 FROM turns WHERE session=?1 AND state IN ('unknown','pending'))",
                [session],
                |r| r.get(0),
            )
            .optional()?
            .ok_or("会话不存在或上次发送状态未确认，请先核对".into())
    }
    pub fn runtime_id(&self) -> Result<String> {
        Ok(self
            .0
            .query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))?)
    }
    pub fn check_request(&self, request: &str, prompt: &str) -> Result<()> {
        valid(prompt, 32768)?;
        if request.len() != 36
            || !request.bytes().enumerate().all(|(i, c)| {
                if [8, 13, 18, 23].contains(&i) {
                    c == b'-'
                } else {
                    c.is_ascii_hexdigit() && !c.is_ascii_uppercase()
                }
            })
        {
            return Err("请求标识无效".into());
        }
        if self.0.query_row(
            "SELECT EXISTS(SELECT 1 FROM turns WHERE request_id=?)",
            [request],
            |r| r.get::<_, bool>(0),
        )? {
            return Err("请求已登记，禁止重发".into());
        }
        Ok(())
    }
    pub fn last_turn(&self, session: i64) -> Result<Option<String>> {
        Ok(self.0.query_row("SELECT native_id FROM turns WHERE session=? AND state='completed' ORDER BY id DESC LIMIT 1",[session],|r|r.get(0)).optional()?)
    }
    pub fn unresolved(&self, session: i64) -> Result<(i64, String, String, Option<String>)> {
        Ok(self.0.query_row("SELECT t.id,s.thread,t.request_id,t.native_id FROM codex_turns t JOIN sessions s ON s.id=t.session WHERE t.session=? AND t.effective_state='unknown' AND t.request_id IS NOT NULL ORDER BY t.id DESC LIMIT 1",[session],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))?)
    }
    pub fn acknowledge(&self, id: i64, turn: &str) -> Result<()> {
        changed(self.0.execute(
            "UPDATE turns SET native_id=? WHERE id=? AND state='pending' AND native_id IS NULL",
            params![valid(turn, 256)?, id],
        )?)
    }
    pub fn reconcile(&self, id: i64, turn: &str, reply: &str) -> Result<()> {
        changed(self.0.execute("UPDATE turns SET native_id=?1,reply=?2,state='completed' WHERE id=?3 AND state='unknown' AND EXISTS(SELECT 1 FROM codex_turns WHERE id=?3 AND effective_state='unknown') AND (native_id IS NULL OR native_id=?1)",params![turn,reply,id])?)
    }
    #[cfg(test)]
    pub fn begin(
        &mut self,
        session: i64,
        thread: &str,
        model: &str,
        requested_effort: Option<&str>,
        effective_effort: Option<&str>,
        text: &str,
    ) -> Result<i64> {
        self.reserve(
            session,
            thread,
            model,
            requested_effort,
            effective_effort,
            text,
            None,
            None,
        )
    }
    pub fn reserve(
        &mut self,
        session: i64,
        thread: &str,
        model: &str,
        requested_effort: Option<&str>,
        effective_effort: Option<&str>,
        text: &str,
        runtime: Option<(&str, u64)>,
        request: Option<&str>,
    ) -> Result<i64> {
        crate::project_context::check_codex_dispatch(
            &self.0, session, model, text, runtime, requested_effort,
        )?;
        let runtime = runtime.map(|(id, _)| id);
        let req_effort = valid_effort(requested_effort)?;
        let eff_effort = valid_effort(effective_effort)?;
        self.thread(session)?;
        let tx = self.0.transaction()?;
        changed(tx.execute(
            "UPDATE sessions SET thread=?1 WHERE id=?2 AND (thread IS NULL OR thread=?1)",
            params![valid(thread, 256)?, session],
        )?)?;
        tx.execute(
            "INSERT INTO turns(session,model,requested_effort,effective_effort,prompt,state,runtime_id,request_id) VALUES (?,?,?,?,?,'pending',?,?)",
            params![session, model, req_effort, eff_effort, valid(text, 32768)?,runtime,request],
        )?;
        let id = tx.last_insert_rowid();
        if text.trim().starts_with(crate::workflow::HEADER) {
            crate::workflow::attach_codex(&tx, id, session, request, text, crate::workflow::now_ms()?)?;
        }
        tx.commit()?;
        Ok(id)
    }
    pub fn finish(&self, id: i64, reply: Option<(&str, &str)>) -> Result<()> {
        let (turn, text, state) = match reply {
            Some((t, r)) => (Some(t), Some(r), "completed"),
            None => (None, None, "unknown"),
        };
        changed(self.0.execute(
            "UPDATE turns SET native_id=coalesce(?1,native_id),reply=?2,state=?3 WHERE id=?4 AND state='pending' AND (?1 IS NULL OR native_id IS NULL OR native_id=?1)",
            params![turn, text, state, id],
        )?)
    }
}
#[cfg(test)]
mod tests {
    use super::{Edit::*, *};

    #[test]
    fn v11_conflicting_table_retains_the_original_database_and_backup() -> Result<()> {
        let dir = crate::app_data::fixture_dir("existing-v11");
        let path = dir.join("workspace.sqlite3");
        {
            let db = Store::open(&path)?;
            prior_fixture(&db.0, 11)?;
            db.0.execute_batch("INSERT INTO projects VALUES(1,'keep');
                CREATE TABLE project_local_resources(original TEXT);
                INSERT INTO project_local_resources VALUES('preserve');")?;
        }
        assert!(Store::open(&path).is_err());
        let copies = std::fs::read_dir(&dir)?.flatten()
            .filter(|item| item.file_name().to_string_lossy().contains("pre-stage02-v11-"))
            .collect::<Vec<_>>();
        assert_eq!(copies.len(), 1);
        for p in [&path, &copies[0].path()] {
            let conn = Connection::open_with_flags(p, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            assert_eq!(conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?, 11);
            assert!(!conn.table_exists(None, "local_cli_bindings")?);
            assert_eq!(conn.query_row("SELECT name,original FROM projects,project_local_resources", [],
                |r| Ok((r.get::<_, String>(0)?,r.get::<_, String>(1)?)))?, ("keep".into(), "preserve".into()));
        }
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }
    #[test]
    fn isolated_projects_notes_and_resources() -> Result<()> {
        let mut db = Store::open(Path::new(":memory:"))?;
        assert!(db.edit(Project { name: " ".into() }).is_err());
        db.edit(Project {
            name: "测试".into(),
        })?;
        db.edit(Session {
            project: Some(1),
            name: "第一条".into(),
        })?;
        db.edit(Note {
            session: 1,
            text: "local only".into(),
        })?;
        let a = db.edit(Resource {
            project: 1,
            name: "参考".into(),
            text: "正文".into(),
        })?;
        assert_eq!(a["turns"][0]["state"], "note");
        assert_eq!(a["resources"][0]["text"], "正文");
        assert!(db
            .edit(Session {
                project: Some(99),
                name: "x".into()
            })
            .is_err());
        let b = db.edit(Project {
            name: "另一个".into(),
        })?;
        for k in ["sessions", "resources", "turns"] {
            assert_eq!(b[k], json!([]));
        }
        assert!(db
            .edit(Select {
                project: Some(2),
                session: Some(1)
            })
            .is_err());
        assert!(db.edit(RemoveResource { project: 2, id: 1 }).is_err());
        assert_eq!(db.snapshot()?, b);
        db.edit(RemoveResource { project: 1, id: 1 })?;
        let c = db.edit(Select {
            project: Some(1),
            session: Some(1),
        })?;
        assert_eq!(c["resources"], json!([]));
        assert_eq!(c["turns"], a["turns"]);
        Ok(())
    }
    #[test]
    fn reopen_restores_reply_and_blocks_ambiguous_retry() -> Result<()> {
        let file = std::env::temp_dir().join(format!(
            "libravion-{}-{}.db",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)?
                .as_nanos()
        ));
        {
            let mut db = Store::open(&file)?;
            db.edit(Session {
                project: None,
                name: "independent".into(),
            })?;
            let id = db.begin(1, "t", "test", Some("high"), Some("high"), "hello")?;
            assert!(db
                .begin(1, "t", "test", Some("high"), Some("high"), "twice")
                .is_err());
            db.finish(id, Some(("u", "fixture")))?;
            assert!(db.finish(id, None).is_err());
            assert!(db
                .begin(1, "other", "test", Some("low"), None, "no")
                .is_err());
            db.begin(1, "t", "test", Some("low"), None, "unknown")?;
            assert!(Store::open(&file).is_err());
        }
        let db = Store::open(&file)?;
        let s = db.snapshot()?;
        assert_eq!(s["session"], 1);
        assert_eq!(s["turns"][0]["reply"], "fixture");
        assert_eq!(s["turns"][0]["requestedEffort"], "high");
        assert_eq!(s["turns"][0]["effectiveEffort"], "high");
        assert_eq!(s["turns"][1]["state"], "unknown");
        assert_eq!(s["turns"][1]["requestedEffort"], "low");
        assert_eq!(s["turns"][1]["effectiveEffort"], Value::Null);
        assert!(db.thread(1).is_err());
        drop(db);
        std::fs::remove_file(file)?;
        Ok(())
    }
    #[test]
    fn migrates_legacy_v1_workspace_and_preserves_data() -> Result<()> {
        let file = std::env::temp_dir().join(format!(
            "libravion-v1-{}-{}.db",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)?
                .as_nanos()
        ));
        {
            let conn = Connection::open(&file)?;
            conn.execute_batch(
                "PRAGMA foreign_keys=ON;
                 CREATE TABLE projects(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE);
                 CREATE TABLE sessions(id INTEGER PRIMARY KEY,project INTEGER REFERENCES projects,name TEXT NOT NULL,thread TEXT UNIQUE);
                 CREATE TABLE resources(id INTEGER PRIMARY KEY AUTOINCREMENT,project INTEGER NOT NULL REFERENCES projects,name TEXT NOT NULL,body TEXT NOT NULL,UNIQUE(project,name));
                 CREATE TABLE selection(id INTEGER PRIMARY KEY CHECK(id=1),project INTEGER REFERENCES projects,session INTEGER REFERENCES sessions);
                 INSERT INTO selection(id) VALUES(1);
                 CREATE TABLE turns(
                  id INTEGER PRIMARY KEY,session INTEGER NOT NULL REFERENCES sessions,
                  native_id TEXT UNIQUE,model TEXT,prompt TEXT NOT NULL,reply TEXT,
                  state TEXT NOT NULL CHECK(state IN ('note','pending','completed','unknown')),
                  CHECK((state='completed')=(reply IS NOT NULL AND native_id IS NOT NULL))
                 );
                 INSERT INTO projects(id,name) VALUES(1,'遗留项目');
                 INSERT INTO sessions(id,project,name,thread) VALUES(1,1,'旧会话','thread-v1');
                 INSERT INTO selection(id,project,session) VALUES(1,1,1)
                   ON CONFLICT(id) DO UPDATE SET project=excluded.project,session=excluded.session;
                 INSERT INTO turns(id,session,native_id,model,prompt,reply,state)
                   VALUES(1,1,'turn-v1','gpt-6.3-astra','hi','ok','completed');
                 PRAGMA user_version=1;",
            )?;
        }
        {
            let mut db = Store::open(&file)?;
            let snap = db.snapshot()?;
            assert_eq!(snap["projects"][0]["name"], "遗留项目");
            assert_eq!(snap["turns"][0]["reply"], "ok");
            assert_eq!(snap["turns"][0]["requestedEffort"], Value::Null);
            assert_eq!(snap["turns"][0]["effectiveEffort"], Value::Null);

            let id = db.begin(
                1,
                "thread-v1",
                "gpt-6.3-astra",
                Some("xhigh"),
                None,
                "follow up",
            )?;
            db.finish(id, Some(("turn-v2", "done")))?;
        }
        {
            let db = Store::open(&file)?;
            let snap = db.snapshot()?;
            assert_eq!(snap["turns"][1]["requestedEffort"], "xhigh");
            assert_eq!(snap["turns"][1]["effectiveEffort"], Value::Null);
            assert_eq!(snap["turns"][1]["state"], "completed");
            let integrity: String = db.0.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
            assert_eq!(integrity, "ok");
            let fk_count: i64 =
                db.0.prepare("PRAGMA foreign_key_check")?
                    .query_map([], |_| Ok(1i64))?
                    .count() as i64;
            assert_eq!(fk_count, 0);
        }
        std::fs::remove_file(file)?;
        Ok(())
    }

    #[test]
    fn workbench_directory_is_global_but_messages_are_scoped() -> Result<()> {
        let mut db = Store::open(Path::new(":memory:"))?;
        db.edit(Project { name: "工程".into() })?;
        db.edit(Session { project: Some(1), name: "周报".into() })?;
        db.0.execute("INSERT INTO turns(session,prompt,state) VALUES(1,'hidden text','unknown')", [])?;
        let home = db.edit(Session { project: None, name: "周报".into() })?;
        assert_eq!(home["sessionDirectory"], json!([
            {"id":2,"name":"周报","projectId":null,"needsReview":false, "archived":false,
             "lifecycleRevision":0,"turnCount":0,"lifecycleBlocked":false},
            {"id":1,"name":"周报","projectId":1,"needsReview":true, "archived":false,
             "lifecycleRevision":0,"turnCount":1,"lifecycleBlocked":true}
        ]));
        assert_eq!(home["sessions"], json!([{"id":2,"name":"周报"}]));
        assert_eq!(home["turns"], json!([]));
        assert!(!home.to_string().contains("hidden text"));
        assert!(db.edit(Select { project: None, session: Some(1) }).is_err());
        assert_eq!(db.snapshot()?, home);
        let scoped = db.edit(Select { project: Some(1), session: Some(1) })?;
        assert_eq!(scoped["turns"][0]["prompt"], "hidden text");
        assert_eq!(scoped["sessionDirectory"], home["sessionDirectory"]);
        Ok(())
    }

    #[test]
    fn project_session_association_and_selection_survive_reopen() -> Result<()> {
        let file = std::env::temp_dir().join(format!(
            "libravion-session-project-{}-{}.db",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos()
        ));
        {
            let mut db = Store::open(&file)?;
            db.edit(Project { name: "Alpha".into() })?;
            db.edit(Project { name: "Beta".into() })?;
            let with_alpha = db.edit(Session { project: Some(1), name: "Alpha chat".into() })?;
            assert_eq!(with_alpha["project"], 1);
            assert_eq!(with_alpha["session"], 1);
            let with_beta = db.edit(Session { project: Some(2), name: "Beta chat".into() })?;
            assert_eq!(with_beta["session"], 2);
            assert_eq!(with_beta["sessions"].as_array().unwrap().len(), 1);
            assert_eq!(with_beta["sessions"][0]["name"], "Beta chat");
            // The foreign key guard keeps a session inside its own project on explicit selection too.
            assert!(db.edit(Select { project: Some(1), session: Some(2) }).is_err());
            let restored = db.edit(Select { project: Some(1), session: Some(1) })?;
            assert_eq!(restored["project"], 1);
            assert_eq!(restored["session"], 1);
            assert_eq!(restored["sessions"].as_array().unwrap().len(), 1);
            assert_eq!(restored["sessions"][0]["name"], "Alpha chat");
        }
        {
            let db = Store::open(&file)?;
            let snap = db.snapshot()?;
            assert_eq!(snap["project"], 1);
            assert_eq!(snap["session"], 1);
            assert_eq!(snap["sessions"].as_array().unwrap().len(), 1);
            assert_eq!(snap["sessions"][0]["name"], "Alpha chat");
            assert_eq!(snap["projects"].as_array().unwrap().len(), 2);
        }
        std::fs::remove_file(file)?;
        Ok(())
    }

    #[test]
    fn ws03a_v1_to_v9_migration_preserves_data_and_integrity() -> Result<()> {
        let file = crate::app_data::fixture_dir("ws03a-v1-v9").join("workspace.sqlite3");
        {
            let conn = Connection::open(&file)?;
            conn.execute_batch(
                "PRAGMA foreign_keys=ON;
                 CREATE TABLE projects(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE);
                 CREATE TABLE sessions(id INTEGER PRIMARY KEY,project INTEGER REFERENCES projects,name TEXT NOT NULL,thread TEXT UNIQUE);
                 CREATE TABLE resources(id INTEGER PRIMARY KEY AUTOINCREMENT,project INTEGER NOT NULL REFERENCES projects,name TEXT NOT NULL,body TEXT NOT NULL,UNIQUE(project,name));
                 CREATE TABLE selection(id INTEGER PRIMARY KEY CHECK(id=1),project INTEGER REFERENCES projects,session INTEGER REFERENCES sessions);
                 INSERT INTO selection(id) VALUES(1);
                 CREATE TABLE turns(
                  id INTEGER PRIMARY KEY,session INTEGER NOT NULL REFERENCES sessions,
                  native_id TEXT UNIQUE,model TEXT,prompt TEXT NOT NULL,reply TEXT,
                  state TEXT NOT NULL CHECK(state IN ('note','pending','completed','unknown')),
                  CHECK((state='completed')=(reply IS NOT NULL AND native_id IS NOT NULL))
                 );
                 INSERT INTO projects(id,name) VALUES(1,'T5 Project');
                 INSERT INTO sessions(id,project,name,thread) VALUES(1,1,'T5 Session','thread-t5');
                 UPDATE selection SET project=1, session=1 WHERE id=1;
                 INSERT INTO turns(id,session,native_id,model,prompt,reply,state)
                   VALUES(1,1,'turn-done','gpt-6.3-astra','hi','done','completed');
                 INSERT INTO turns(id,session,native_id,model,prompt,reply,state)
                   VALUES(2,1,NULL,'gpt-6.3-astra','inflight',NULL,'pending');
                 PRAGMA user_version=1;",
            )?;
        }
        let db = Store::open(&file)?;
        assert_eq!(db.schema_version(), WORKSPACE_SCHEMA_VERSION);
        let snap = db.snapshot()?;
        assert_eq!(snap["projects"][0]["name"], "T5 Project");
        assert_eq!(snap["sessions"][0]["name"], "T5 Session");
        assert_eq!(snap["turns"][0]["state"], "completed");
        assert_eq!(snap["turns"][1]["state"], "unknown");
        assert_eq!(db.unsettled_turn_count()?, 1);
        drop(db);
        let _ = std::fs::remove_dir_all(file.parent().unwrap());
        Ok(())
    }

    #[test]
    fn ws03a_corrupt_and_future_schema_databases_fail_closed() -> Result<()> {
        let dir = crate::app_data::fixture_dir("ws03a-corrupt-future");
        let corrupt = dir.join("corrupt.sqlite3");
        std::fs::write(&corrupt, b"not-a-valid-sqlite-database")?;
        let before = std::fs::read(&corrupt)?;
        assert!(Store::open(&corrupt).is_err());
        assert_eq!(std::fs::read(&corrupt)?, before);

        let future = dir.join("future.sqlite3");
        {
            let conn = Connection::open(&future)?;
            conn.execute_batch("CREATE TABLE marker(id INTEGER PRIMARY KEY); PRAGMA user_version=999;")?;
        }
        assert!(Store::open(&future).is_err());
        let check = Connection::open(&future)?;
        let version: i64 = check.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        assert_eq!(version, 999);
        drop(check);

        let negative = dir.join("negative.sqlite3");
        {
            let conn = Connection::open(&negative)?;
            conn.execute_batch("CREATE TABLE marker(id INTEGER PRIMARY KEY); PRAGMA user_version=-1;")?;
        }
        assert!(Store::open(&negative).is_err());

        let _ = std::fs::remove_dir_all(dir);
        Ok(())
    }

    #[test]
    fn ws03a_foreign_key_violation_fails_closed_on_open() -> Result<()> {
        let dir = crate::app_data::fixture_dir("ws03a-fk");
        let file = dir.join("workspace.sqlite3");
        {
            let db = Store::open(&file)?;
            assert_eq!(db.schema_version(), WORKSPACE_SCHEMA_VERSION);
        }
        {
            let conn = Connection::open(&file)?;
            conn.execute_batch(
                "PRAGMA foreign_keys=OFF;
                 INSERT INTO turns(id,session,native_id,model,prompt,reply,state)
                   VALUES(99,999,'orphan','m','p','r','completed');",
            )?;
        }
        assert!(Store::open(&file).is_err());
        let _ = std::fs::remove_dir_all(dir);
        Ok(())
    }

    #[test]
    fn ws03a_startup_converts_pending_turns_to_unknown_durably() -> Result<()> {
        let dir = crate::app_data::fixture_dir("ws03a-pending");
        let file = dir.join("workspace.sqlite3");
        {
            let mut db = Store::open(&file)?;
            db.edit(Session { project: None, name: "Restart".into() })?;
            db.begin(1, "thread-r", "test", Some("low"), None, "in-flight")?;
            assert_eq!(db.unsettled_turn_count()?, 1);
        }
        let reopened = Store::open(&file)?;
        assert_eq!(reopened.unsettled_turn_count()?, 1);
        let state: String = reopened
            .0
            .query_row("SELECT state FROM turns WHERE id=1", [], |r| r.get(0))?;
        assert_eq!(state, "unknown");
        drop(reopened);
        let _ = std::fs::remove_dir_all(dir);
        Ok(())
    }

    #[test]
    fn ws03a_synchronous_full_and_failed_migration_rolls_back_cleanly() -> Result<()> {
        let dir = crate::app_data::fixture_dir("ws03a-sync-rollback");
        let file = dir.join("workspace.sqlite3");
        {
            let db = Store::open(&file)?;
            let sync_mode: i64 = db.0.query_row("PRAGMA synchronous", [], |r| r.get(0))?;
            assert_eq!(sync_mode, 2, "expected PRAGMA synchronous=FULL (2)");
        }

        // Corrupt v1 database missing `turns` table must fail migration,
        // roll back transaction, and keep `PRAGMA user_version=1`.
        let broken = dir.join("broken-v1.sqlite3");
        {
            let conn = Connection::open(&broken)?;
            conn.execute_batch(
                "CREATE TABLE projects(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE);
                 INSERT INTO projects(id,name) VALUES(1,'Keep Me');
                 PRAGMA user_version=1;",
            )?;
        }
        assert!(Store::open(&broken).is_err());
        {
            let conn = Connection::open(&broken)?;
            let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
            assert_eq!(version, 1, "failed migration must not bump user_version");
            let name: String =
                conn.query_row("SELECT name FROM projects WHERE id=1", [], |r| r.get(0))?;
            assert_eq!(name, "Keep Me");
        }
        let _ = std::fs::remove_dir_all(dir);
        Ok(())
    }
}
