//! Durable, workspace-wide stop for workflow traffic. Freeze admissions before
//! asking either driver to cancel. Never hold the DB while touching driver
//! locks (ACP admission takes active -> DB). No shell, PID or unrelated chat.
use super::{
    model::{Flow, Status},
    now_ms, Host,
};
use crate::{provider_driver::Provider, Core, Ipc, Result};
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

const CLOSED: &str = "所有项目的工作流派发均已暂停，请先核对在途请求。";
const STALE: &str = "紧急停止状态已变化，请刷新后再试。";

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
    Status {},
    Halt { revision: i64 },
    Release { revision: i64 },
}

fn state(db: &Connection) -> Result<(i64, bool, i64)> {
    Ok(db.query_row(
        "SELECT revision,closed,changed FROM workflow_interlock WHERE id=1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?)
}
pub(super) fn open(db: &Connection) -> Result<()> {
    if state(db)?.1 {
        return Err(CLOSED.into());
    }
    Ok(())
}

fn counts(db: &Connection) -> Result<(i64, i64)> {
    Ok(db.query_row("SELECT count(*),count(*) FILTER (WHERE outcome='unknown') FROM workflow_attempts WHERE settled IS NULL",
        [], |r| Ok((r.get(0)?,r.get(1)?)))?)
}
pub(super) struct Pending {
    agent: Provider,
    session: String,
    request: String,
}
fn snapshot(db: &Connection) -> Result<Value> {
    let (revision, closed, changed) = state(db)?;
    let (outstanding, unknown) = counts(db)?;
    let active: i64 = db.query_row(
        "SELECT count(*) FROM workflows WHERE state='active'",
        [],
        |r| r.get(0),
    )?;
    Ok(
        json!({"revision":revision,"closed":closed,"changedAt":changed,
        "active":active,"outstanding":outstanding,"unknown":unknown}),
    )
}

fn pause(db: &Connection, project: i64, id: i64, now: i64) -> Result<()> {
    let mut f = Flow::load(db, project, id)?;
    f.state = Status::Paused;
    f.record(
        None,
        "全局紧急停止，已暂停派发。在途请求需核对，解除后仍须手动继续。",
    );
    f.save(db, now)
}

pub(super) fn apply(db: &Connection, request: Request, now: i64) -> Result<(Value, Vec<Pending>)> {
    let tx = db.unchecked_transaction()?;
    let (current, closed, changed) = state(&tx)?;
    let mut pending = vec![];
    if let Request::Halt { revision } | Request::Release { revision } = request {
        let halt = matches!(request, Request::Halt { .. });
        // A stale on-screen status must never prevent a stop. A release
        // always needs the exact closed revision and zero in-flight work.
        if !halt && (!closed || current != revision || now < changed) {
            return Err(STALE.into());
        }
        if !halt
            && (counts(&tx)?.0 != 0
                || tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM workflows WHERE state='active')",
                    [],
                    |r| r.get::<_, bool>(0),
                )?)
        {
            return Err(CLOSED.into());
        }
        if tx.execute(
            "UPDATE workflow_interlock SET closed=?,revision=revision+1,changed=max(?,changed)
             WHERE id=1 AND revision=?",
            params![halt, now, current],
        )? != 1
        {
            return Err(STALE.into());
        }
        tx.execute("DELETE FROM workflow_previews", [])?;
        if halt {
            let mut q =
                tx.prepare("SELECT project,id FROM workflows WHERE state='active' ORDER BY id")?;
            let ids = q
                .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            for (project, id) in ids {
                // One invalid snapshot must not roll back the interlock for
                // every other project. Active rows veto any subsequent release.
                tx.execute_batch("SAVEPOINT pause_run")?;
                if pause(&tx, project, id, now).is_err() {
                    tx.execute_batch("ROLLBACK TO pause_run")?;
                }
                tx.execute_batch("RELEASE pause_run")?;
            }
            let mut q=tx.prepare("SELECT agent,session,request FROM workflow_attempts WHERE settled IS NULL AND outcome='running'")?;
            let mut rows = q.query([])?;
            while let Some(row) = rows.next()? {
                // Do not guess an owner for a malformed local identity.
                // Keep counting its unresolved row; a different healthy
                // request still needs to be stopped. SQL errors propagate.
                let (Ok(agent), Ok(session), Ok(request)) = (
                    row.get_ref(0)?.as_str(),
                    row.get_ref(1)?.as_str(),
                    row.get_ref(2)?.as_str(),
                ) else {
                    continue;
                };
                let Ok(agent) = serde_json::from_value(Value::String(agent.into())) else {
                    continue;
                };
                if !session.trim().is_empty() && !request.trim().is_empty() {
                    pending.push(Pending {
                        agent,
                        session: session.into(),
                        request: request.into(),
                    });
                }
            }
        }
    }
    let result = snapshot(&tx)?;
    tx.commit()?;
    Ok((result, pending))
}

pub(super) fn cancel_stopped(control: &crate::stop::Control, host: &Host, view: &Value) -> usize {
    if view["state"] != "stopping" { return 0; }
    let nodes = view["nodes"].as_array().into_iter().flatten();
    let specs = view["definition"]["nodes"].as_array().into_iter().flatten();
    let pending = nodes.zip(specs).filter_map(|(node, spec)| {
        if node["state"] != "running" || spec["id"] != node["id"] { return None; }
        Some(Pending {
            agent: serde_json::from_value(spec["agent"].clone()).ok()?,
            session: node["sessionId"].as_str()?.to_owned(),
            request: node["requestId"].as_str()?.to_owned(),
        })
    }).collect();
    cancel(control, host, pending)
}

fn cancel(control: &crate::stop::Control, host: &Host, requests: Vec<Pending>) -> usize {
    requests
        .into_iter()
        .filter(|p| {
            if p.agent == Provider::Codex {
                control.request_workflow_stop(&p.session, &p.request)
            } else {
                host.request_workflow_stop(p.agent, &p.session, &p.request)
            }
        })
        .count()
}

#[tauri::command]
pub(crate) fn workflow_safety(
    window: WebviewWindow,
    core: State<'_, Core>,
    host: State<'_, Host>,
    request: Request,
) -> Ipc<Value> {
    crate::only_main_window(&window)?;
    apply_to_core(&core, &host, request)
}

pub(crate) fn apply_to_core(core: &Core, host: &Host, request: Request) -> Ipc<Value> {
    let (mut out, pending) = {
        let store = core.db()?;
        apply(&store.0, request, now_ms().map_err(|_| "请核对时间。")?).map_err(|e| {
            match e.to_string().as_str() {
                CLOSED => CLOSED,
                STALE => STALE,
                _ => "无法核对全局派发状态，请勿重试任务，请检查本地存储。",
            }
        })?
    };
    out["cancelRequested"] = json!(cancel(&core.control, host, pending));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        stop::{Binding, Control},
        Store,
    };
    #[test]
    fn cancels_only_locked_workflow_owner_and_keeps_status_unsettled() -> Result<()> {
        let control = Control::default();
        control.reserve_workflow("run", 2, "req", "thread", || Ok(()))?;
        control.bind(Binding {
            runtime_id: "run".into(),
            session_id: 2,
            request_id: "req".into(),
            thread_id: "thread".into(),
            turn_id: "turn".into(),
        })?;
        assert!(!control.request_workflow_stop("1", "req"));
        assert!(!control.request_workflow_stop("2", "old"));
        assert!(!control.requested()?);
        assert!(control.request_workflow_stop("2", "req"));
        assert!(control.requested()?);
        assert!(!control.request_workflow_stop("2", "req"));
        assert!(control.finish()?);
        let db = Store::open(std::path::Path::new(":memory:"))?;
        db.0.execute("DELETE FROM workflow_interlock", [])?;
        assert!(open(&db.0).is_err());
        assert!(apply(&db.0, Request::Halt { revision: 1 }, 15).is_err());
        Ok(())
    }
}
