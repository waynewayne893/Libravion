//! A corrupt title or resource is local to its row. SQL and I/O failures
//! abort the whole operation. Never pair a project's resources with a
//! transcript from an inconsistent selection.
use super::{json, Connection, Result, Value};
use rusqlite::Row;
use std::collections::HashSet;

const MAX_ID: i64 = 9_007_199_254_740_991;

fn visible(row: rusqlite::Result<Value>) -> Result<Option<Value>> {
    match row {
        Ok(item) => Ok(item["id"]
            .as_i64()
            .filter(|id| (1..=MAX_ID).contains(id))
            .map(|_| item)),
        Err(
            rusqlite::Error::FromSqlConversionFailure(..)
            | rusqlite::Error::InvalidColumnType(..)
            | rusqlite::Error::IntegralValueOutOfRange(..),
        ) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub(crate) fn rows(
    iter: impl Iterator<Item = rusqlite::Result<Value>>,
    partial: &mut bool,
) -> Result<Vec<Value>> {
    let mut items = Vec::new();
    for row in iter {
        match visible(row)? {
            Some(item) => items.push(item),
            None => *partial = true,
        }
    }
    Ok(items)
}

const HISTORY: &str = "SELECT id,effective_state,runtime_id,request_id,
    (SELECT thread FROM sessions WHERE id=t.session AND t.state!='note'),
    native_id,prompt,reply,model,requested_effort,effective_effort
    FROM codex_turns t WHERE session=? ORDER BY id";

fn turn(r: &Row<'_>) -> rusqlite::Result<Value> {
    let opt = |n: usize| r.get::<_, Option<String>>(n);
    Ok(
        json!({"id":r.get::<_,i64>(0)?,"state":r.get::<_,String>(1)?,
        "runtimeId":opt(2)?,"requestId":opt(3)?,"threadId":opt(4)?,"turnId":opt(5)?,
        "prompt":r.get::<_,String>(6)?,"reply":opt(7)?,"model":opt(8)?,
        "requestedEffort":opt(9)?,"effectiveEffort":opt(10)?}),
    )
}

// Session navigation can be concurrent with dispatch. Check the requested
// identity directly, never rely on a successful read of some other tab.
pub(super) fn require_readable(db: &Connection, session: i64) -> Result<()> {
    let (name,project,owner):(String,Option<i64>,Option<String>)=db.query_row(
        "SELECT s.name,s.project,p.name FROM sessions s LEFT JOIN projects p ON p.id=s.project WHERE s.id=?",
        [session],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
    let valid = |id| (1..=MAX_ID).contains(&id);
    if !valid(session)
        || name.trim().is_empty()
        || project.is_some_and(|id| !valid(id) || owner.is_none())
    {
        return Err("会话归属无法核对，已停止发送。".into());
    }
    // Validate the same columns as the projection without allocating another transcript.
    let mut q = db.prepare(HISTORY)?;
    let mut it = q.query([session])?;
    while let Some(r) = it.next()? {
        if !valid(r.get(0)?) {
            return Err("轮次标识无法核对。".into());
        }
        for i in 1..=10 {
            let field = r.get_ref(i)?;
            if !matches!(field, rusqlite::types::ValueRef::Null) {
                field
                    .as_str()
                    .map_err(|_| "会话历史无法核对，已停止发送。")?;
            }
        }
    }
    Ok(())
}

pub(super) fn snapshot(db: &Connection, selecting: bool) -> Result<Value> {
    let mut partial = false;
    let projects = crate::project_archive::directory(db, &mut partial)?;
    let ids = projects
        .iter()
        .filter_map(|p| p["id"].as_i64())
        .collect::<HashSet<_>>();
    let mut directory = crate::session_lifecycle::directory(db, &mut partial)?;
    directory.retain(|s| {
        let included =
            s["projectId"].is_null() || s["projectId"].as_i64().is_some_and(|id| ids.contains(&id));
        partial |= !included;
        included
    });
    let (saved_project, saved_session): (Option<i64>, Option<i64>) = db.query_row(
        "SELECT project,session FROM selection WHERE id=1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let project = saved_project.filter(|id| ids.contains(id));
    let sessions = directory
        .iter()
        .filter(|s| s["projectId"].as_i64() == project && s["archived"] == false)
        .map(|s| json!({"id":s["id"],"name":s["name"]}))
        .collect::<Vec<_>>();
    let session = saved_session
        .filter(|id| saved_project == project && sessions.iter().any(|s| s["id"] == *id));
    if project != saved_project || session != saved_session {
        if selecting {
            return Err("项目与会话归属无法核对，选择未保存。".into());
        }
        partial = true;
    }
    let mut q =
        db.prepare("SELECT id,name,body FROM resources WHERE project=? ORDER BY id DESC")?;
    let resources = rows(
        q.query_map([project], |r| {
            Ok(json!({
                "id":r.get::<_,i64>(0)?,"name":r.get::<_,String>(1)?,"text":r.get::<_,String>(2)?
            }))
        })?,
        &mut partial,
    )?;
    let mut history_error = false;
    let mut q = db.prepare(HISTORY)?;
    let turns = rows(q.query_map([session], turn)?, &mut history_error)?;
    if history_error {
        if let Some(row) = directory.iter_mut().find(|s| s["id"].as_i64() == session) {
            row["needsReview"] = json!(true);
            row["lifecycleBlocked"] = json!(true);
        }
    }
    let mut snapshot = json!({"project":project,"session":session,"projects":projects,
        "sessionDirectory":directory,"sessions":sessions,"resources":resources,"turns":turns});
    if partial || history_error {
        snapshot["partial"] = json!(true);
    }
    if history_error {
        snapshot["historyUnavailable"] = json!(true);
    }
    Ok(snapshot)
}

#[cfg(test)]
mod tests {
    use crate::{
        store::{Edit, Store},
        Result,
    };
    use std::path::Path;

    fn fixture() -> Result<Store> {
        let db = Store::open(Path::new(":memory:"))?;
        db.0.execute_batch(
            "INSERT INTO projects VALUES(1,'Day'),(2,'Night');
          INSERT INTO sessions VALUES(1,1,'Talk',NULL),(2,2,'Hidden',NULL);
          INSERT INTO turns(session,prompt,state) VALUES(2,'private note','note');
          INSERT INTO resources(project,name,body) VALUES(1,'Review','document');
          UPDATE selection SET session=1,project=1;",
        )?;
        Ok(db)
    }

    #[test]
    fn reply_projection_error_rolls_back_the_edit_and_selection() -> Result<()> {
        let mut db = fixture()?;
        db.0.execute_batch("DROP VIEW temp.codex_turns;")?;
        assert!(db
            .edit(Edit::Session {
                project: Some(2),
                name: "not saved".into()
            })
            .is_err());
        assert_eq!(
            db.0.query_row("SELECT count(*) FROM sessions", [], |r| r.get::<_, i64>(0))?,
            2
        );
        assert_eq!(
            db.0.query_row("SELECT session FROM selection", [], |r| r.get::<_, i64>(0))?,
            1
        );
        Ok(())
    }

    #[test]
    fn mixed_selection_never_combines_a_different_transcript_with_project_resources() -> Result<()>
    {
        let mut db = fixture()?;
        db.0.execute_batch("UPDATE selection SET session=2")?;
        let view = db.snapshot()?;
        assert!(view["session"].is_null());
        assert_eq!(view["partial"], true);
        assert!(!view.to_string().contains("private note"));
        assert_eq!(
            db.0.query_row("SELECT session FROM selection", [], |r| r.get::<_, i64>(0))?,
            2
        );
        let own = db.edit(Edit::Select {
            project: Some(2),
            session: Some(2),
        })?;
        assert_eq!(own["turns"][0]["prompt"], "private note");
        assert!(!own.to_string().contains("document"));
        Ok(())
    }

    #[test]
    fn local_conversion_errors_cannot_disable_an_unrelated_project_or_cross_expose_rows(
    ) -> Result<()> {
        let mut db = fixture()?;
        db.0.execute_batch(
            "UPDATE sessions SET name=x'80' WHERE id=2;
          INSERT INTO projects VALUES(3,CAST(x'80' AS TEXT));
          INSERT INTO sessions VALUES(3,3,'other',NULL);
          INSERT INTO resources(project,name,body) VALUES(1,'broken',x'88');",
        )?;
        let view = db.snapshot()?;
        assert_eq!(view["partial"], true);
        assert_eq!(view["sessionDirectory"].as_array().unwrap().len(), 1);
        assert_eq!(view["resources"].as_array().unwrap().len(), 1);
        assert_eq!(view["resources"][0]["text"], "document");
        assert_eq!(view["session"], 1);
        assert!(!view.to_string().contains("private note"));
        assert!(db
            .edit(Edit::Select {
                project: Some(2),
                session: Some(2)
            })
            .is_err());
        let ok = db.edit(Edit::Note {
            session: 1,
            text: "healthy".into(),
        })?;
        assert_eq!(ok["turns"][0]["prompt"], "healthy");
        assert_eq!(
            db.0.query_row("SELECT hex(name) FROM sessions WHERE id=2", [], |r| r
                .get::<_, String>(0))?,
            "80"
        );
        Ok(())
    }

    #[test]
    fn unreadable_history_keeps_the_owner_read_only_and_other_sessions_available() -> Result<()> {
        let mut db = fixture()?;
        db.0.execute_batch("INSERT INTO turns(session,prompt,state) VALUES(1,x'80','note')")?;
        let view = db.snapshot()?;
        assert_eq!(view["historyUnavailable"], true);
        assert_eq!(view["sessionDirectory"][1]["lifecycleBlocked"], true);
        assert!(db.thread(1).is_err());
        assert!(db
            .reserve(
                1,
                "thread",
                "model",
                None,
                None,
                "hello",
                Some(("run", 1)),
                Some("different")
            )
            .is_err());
        let other = db.edit(Edit::Select {
            project: Some(2),
            session: Some(2),
        })?;
        assert!(other.get("historyUnavailable").is_none());
        assert!(db.thread(2).is_ok());
        assert_eq!(other["turns"][0]["prompt"], "private note");
        Ok(())
    }
}
