use crate::Result;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;

pub struct Store(Connection);

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Edit {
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

fn changed(n: usize) -> Result<()> {
    if n == 1 {
        Ok(())
    } else {
        Err("记录已变更，请重新载入".into())
    }
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let db = Connection::open(path)?;
        db.busy_timeout(std::time::Duration::from_millis(500))?;
        // Only the owner may reconcile interrupted turns. Keep this lock for the window lifetime.
        db.execute_batch(
            "PRAGMA foreign_keys=ON; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE;",
        )?;
        match db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? {
            0 => db.execute_batch(include_str!("schema.sql"))?,
            1 => (),
            _ => return Err("不支持的数据库版本".into()),
        }
        db.execute_batch("UPDATE turns SET state='unknown' WHERE state='pending'; COMMIT;")?;
        Ok(Self(db))
    }
    pub fn edit(&mut self, edit: Edit) -> Result<Value> {
        let tx = self.0.transaction()?;
        use Edit::*;
        match edit {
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
            RenameSession { id, name } => changed(tx.execute(
                "UPDATE sessions SET name=? WHERE id=?",
                params![valid(&name, 240)?, id],
            )?)?,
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
        tx.commit()?;
        self.snapshot()
    }
    pub fn snapshot(&self) -> Result<Value> {
        let db = &self.0;
        let (project, session): (Option<i64>, Option<i64>) =
            db.query_row("SELECT project,session FROM selection", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })?;
        let list = |sql: &str, key: Option<i64>| -> Result<Vec<Value>> {
            let mut q = db.prepare(sql)?;
            let rows = q.query_map([key], |r| r.get::<_, String>(0))?;
            rows.map(|s| Ok(serde_json::from_str(&s?)?)).collect()
        };
        Ok(json!({
            "project":project,"session":session,
            "projects":list("SELECT json_object('id',id,'name',name) FROM projects WHERE ?1 IS NULL ORDER BY id DESC",None)?,
            "sessions":list("SELECT json_object('id',id,'name',name) FROM sessions WHERE project IS ? ORDER BY id DESC",project)?,
            "resources":list("SELECT json_object('id',id,'name',name,'text',body) FROM resources WHERE project=? ORDER BY id DESC",project)?,
            "turns":list("SELECT json_object('id',id,'state',state,'prompt',prompt,'reply',reply,'model',model) FROM turns WHERE session=? ORDER BY id",session)?
        }))
    }
    pub fn thread(&self, session: i64) -> Result<Option<String>> {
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
    pub fn begin(&mut self, session: i64, thread: &str, model: &str, text: &str) -> Result<i64> {
        self.thread(session)?;
        let tx = self.0.transaction()?;
        changed(tx.execute(
            "UPDATE sessions SET thread=?1 WHERE id=?2 AND (thread IS NULL OR thread=?1)",
            params![valid(thread, 256)?, session],
        )?)?;
        tx.execute(
            "INSERT INTO turns(session,model,prompt,state) VALUES (?,?,?,'pending')",
            params![session, model, valid(text, 32768)?],
        )?;
        let id = tx.last_insert_rowid();
        tx.commit()?;
        Ok(id)
    }
    pub fn finish(&self, id: i64, reply: Option<(&str, &str)>) -> Result<()> {
        let (turn, text, state) = match reply {
            Some((t, r)) => (Some(t), Some(r), "completed"),
            None => (None, None, "unknown"),
        };
        changed(self.0.execute(
            "UPDATE turns SET native_id=?,reply=?,state=? WHERE id=? AND state='pending'",
            params![turn, text, state, id],
        )?)
    }
}
#[cfg(test)]
mod tests {
    use super::{Edit::*, *};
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
            let id = db.begin(1, "t", "test", "hello")?;
            assert!(db.begin(1, "t", "test", "twice").is_err());
            db.finish(id, Some(("u", "fixture")))?;
            assert!(db.finish(id, None).is_err());
            assert!(db.begin(1, "other", "test", "no").is_err());
            db.begin(1, "t", "test", "unknown")?;
            assert!(Store::open(&file).is_err());
        }
        let db = Store::open(&file)?;
        let s = db.snapshot()?;
        assert_eq!(s["session"], 1);
        assert_eq!(s["turns"][0]["reply"], "fixture");
        assert_eq!(s["turns"][1]["state"], "unknown");
        assert!(db.thread(1).is_err());
        drop(db);
        std::fs::remove_file(file)?;
        Ok(())
    }
}
