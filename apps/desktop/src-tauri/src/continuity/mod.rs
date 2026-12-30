//! Offline authority for a single workspace. Only Request is deserializable as IPC.
mod model;
pub mod ledger;
pub mod settlement;
pub mod checkpoint;
#[cfg(test)] mod tests;
pub use model::*;
use crate::Result;
use rusqlite::{params, Connection, TransactionBehavior};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

fn require(ok: bool, reason: &'static str) -> Result<()> {
    if !ok { return Err(reason.into()) }
    Ok(())
}
fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b|format!("{b:02x}")).collect()
}
fn hex(s: &str, n: usize) -> bool {s.len() == n && s.bytes().all(|b|b.is_ascii_hexdigit() && !b.is_ascii_uppercase())}
fn valid(s: &str) -> bool {!s.trim().is_empty() && s.len() <= 2048 && !s.contains('\0')}
fn key(s: &str) -> bool {s.len() <= 128 && !s.is_empty() && s.bytes().all(|b|b.is_ascii_lowercase() || b.is_ascii_digit() || b"-_.".contains(&b))}
fn fields(list: &[String]) -> bool {list.len() <= 128 && list.iter().all(|s|valid(s))}
fn encode(value: &impl serde::Serialize) -> Result<String> {
    let s = serde_json::to_string(value)?;
    require(s.len() <= 65536, "record too large")?;
    Ok(s)
}
fn scalar(db: &Connection, sql: &str, args: impl rusqlite::Params) -> Result<i64> {
    Ok(db.query_row(sql, args, |r|r.get(0))?)
}
fn strings(db: &Connection, sql: &str, id: i64) -> Result<Vec<String>> {
    let mut q = db.prepare(sql)?;
    let rows = q.query_map([id], |r|r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}
fn goal_data(g: Goal) -> Result<String> {
    require(valid(&g.objective) && valid(&g.scope) && valid(&g.constraints) && !g.criteria.is_empty() && fields(&g.criteria), "invalid goal")?;
    encode(&g)
}
pub(crate) fn spec(db: &Connection, id: i64) -> Result<Task> {
    Ok(serde_json::from_str(&db.query_row("SELECT spec FROM tasks WHERE id=?", [id], |r|r.get::<_, String>(0))?)?)
}
fn depend(db: &Connection, id: i64, other: i64) -> Result<()> {
    require(scalar(db, "SELECT count(*) FROM tasks t JOIN tasks d ON t.project=d.project JOIN goals g ON t.goal=g.id
        WHERE t.id=? AND d.id=? AND t.epoch=0 AND t.rev=g.rev AND g.state='active'
        AND NOT EXISTS(SELECT 1 FROM permits WHERE json_extract(binding,'$.task')=t.id AND revoked IS NULL AND expires>unixepoch())", params![id, other])? == 1, "dependency locked or missing")?;
    require(scalar(db, "WITH RECURSIVE reach(x) AS (VALUES(?) UNION SELECT dependency FROM edges JOIN reach ON task=x)
        SELECT count(*) FROM reach WHERE x=?", params![other, id])? == 0, "dependency cycle")?;
    db.execute("INSERT INTO edges VALUES(?,?)", params![id, other])?;
    Ok(())
}
fn ids(db: &Connection, sql: &str, id: i64) -> Result<Vec<i64>> {
    let mut q = db.prepare(sql)?;
    let rows = q.query_map([id], |r|r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}
fn contract(db: &Connection, id: i64) -> Result<Value> {
    let (project, logical, goal, rev, body): (i64, String, i64, i64, String) = db.query_row(
        "SELECT t.project,t.logical,t.goal,t.rev,r.contract FROM tasks t JOIN revisions r ON t.goal=r.goal AND t.rev=r.rev WHERE t.id=?",
        [id], |r|Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?;
    Ok(json!({"schema": 1, "project": project, "logical": logical, "goal": goal, "revision": rev,
        "contract": serde_json::from_str::<Goal>(&body)?, "spec": spec(db, id)?,
        "dependencies": ids(db, "SELECT dependency FROM edges WHERE task=? ORDER BY dependency", id)?}))
}
fn list(db: &Connection, project: i64) -> Result<Value> {
    let items = strings(db, "SELECT json_object('id',id,'project',project,'state',state,'version',version,'revision',rev,
        'created',created,'updated',updated,'history',(SELECT json_group_array(json_object('revision',rev,'at',created,'goal',json(contract)) ORDER BY rev) FROM revisions WHERE goal=g.id),
        'tasks',(SELECT json_group_array(json_object('id',id,'logical',logical,'revision',rev,'epoch',epoch,'baseline',json_extract(spec,'$.baseline'))) FROM tasks WHERE goal=g.id))
        FROM goals g WHERE project=? ORDER BY id", project)?;
    Ok(json!({"schema": 1, "goals": items.iter().map(|s|serde_json::from_str::<Value>(s)).collect::<serde_json::Result<Vec<_>>>()?}))
}

pub fn request(db: &mut Connection, req: Request) -> Result<Value> {
    use Request::*;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let id = match req {
        List {project} => return list(&tx, project),
        Inspect {task, baseline} => return checkpoint::inspect(&tx, task, &baseline),
        Lookup {dispatch} => return ledger::lookup(&tx, &dispatch),
        Create {project, goal} => {
            tx.execute("INSERT INTO goals(project) VALUES(?)", [project])?;
            let id = tx.last_insert_rowid();
            tx.execute("INSERT INTO revisions(goal,rev,contract) VALUES(?,1,?)", params![id, goal_data(goal)?])?;
            id
        }
        Revise {id, version, goal} => {
            require(tx.execute("UPDATE goals SET rev=rev+1,version=version+1,updated=unixepoch()
                WHERE id=? AND version=? AND state IN ('active','paused')", params![id, version])? == 1, "goal changed")?;
            tx.execute("INSERT INTO revisions(goal,rev,contract) SELECT id,rev,? FROM goals WHERE id=?", params![goal_data(goal)?, id])?;
            id
        }
        Lifecycle {id, version, state} => {
            let old: String = tx.query_row("SELECT state FROM goals WHERE id=?", [id], |r|r.get(0))?;
            require(matches!((old.as_str(), state.as_str()), ("active", "paused"|"completed"|"cancelled")|("paused", "active"|"cancelled")|("cancelled"|"completed", "archived")), "invalid transition")?;
            if state == "completed"{
                let tasks = ids(&tx, "SELECT id FROM tasks WHERE goal=? AND rev=(SELECT rev FROM goals WHERE id=goal)", id)?;
                require(!tasks.is_empty(), "no work")?;
                let current: String = tx.query_row("SELECT contract FROM revisions JOIN goals ON goal=id AND revisions.rev=goals.rev WHERE id=?", [id], |r|r.get(0))?;
                let mut covered = std::collections::HashSet::new();
                for t in tasks {checkpoint::complete(&tx, t)?;covered.extend(spec(&tx, t)?.criteria);}
                require(serde_json::from_str::<Goal>(&current)?.criteria.iter().all(|c|covered.contains(c)), "uncovered criteria")?;
            }
            if matches!(state.as_str(), "completed"|"archived") {
                require(scalar(&tx, "SELECT count(*) FROM attempts JOIN tasks ON task=id WHERE goal=? AND ownership!='RELEASED'", [id])? == 0, "still owned")?;
            }
            require(tx.execute("UPDATE goals SET state=?,version=version+1,updated=unixepoch() WHERE id=? AND version=?", params![state, id, version])? == 1, "goal changed")?;
            id
        }
        Task {goal, version, logical, spec, dependencies} => {
            let b = &spec.baseline;
            require(key(&logical) && hex(&b.sha, 40) && valid(&b.repository) && valid(&b.branch) && valid(&b.worktree) && valid(&spec.scope)
                 && valid(&spec.capability) && spec.complexity>0 && fields(&spec.sources) && fields(&spec.decisions) && fields(&spec.risks)
                 && [&spec.criteria, &spec.tests, &spec.deliverables].iter().all(|v|!v.is_empty() && fields(v)), "invalid task")?;
            require(tx.execute("INSERT INTO tasks(project,logical,goal,rev,spec)
                SELECT project,?,id,rev,? FROM goals WHERE id=? AND version=? AND state='active'",
                params![logical, encode(&spec)?, goal, version])? == 1, "inactive or stale goal")?;
            let id = tx.last_insert_rowid();
            for d in dependencies {depend(&tx, id, d)?;}
            id
        }
        Depend {task, dependency} => {depend(&tx, task, dependency)?;task}
    };
    tx.commit()?;
    Ok(json!({"schema": 1, "id": id}))
}

pub(crate) fn startup(db: &Connection) -> Result<()> {
    db.execute_batch("INSERT INTO journal(dispatch,kind,detail) SELECT dispatch,'restart',execution FROM attempts
        WHERE ownership!='RELEASED' AND execution IN ('NOT_STARTED','RUNNING');
        UPDATE attempts SET execution='UNKNOWN',stop='STOP_UNKNOWN',progress='blocked',seq=seq+1
        WHERE ownership!='RELEASED' AND execution IN ('NOT_STARTED','RUNNING');")?;
    Ok(())
}
