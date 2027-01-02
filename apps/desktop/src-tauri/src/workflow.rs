//! Project-scoped workflows. Only an explicit send through provider_driver
//! may consume a one-use preview. No timer or restore path sends messages.
mod budget;
mod constellation;
mod continuation;
mod dependencies;
mod dispatch;
mod editing;
mod energy;
mod engine;
mod execution;
mod follow_up;
mod handoff;
pub(crate) mod interlock;
mod ledger;
pub(crate) mod methods;
mod model;
mod planner;
mod queue;
mod receipt;
mod relay;
mod routing;
#[cfg(test)]
pub(crate) mod tests;
mod validation;

use crate::{native_preview::Host, Core, Ipc, Result, Store};
pub(crate) use dependencies::verify_publications;
pub(crate) use dispatch::{hash, Admission, Send, CHANGED, HEADER, UNAVAILABLE, UNCONFIRMED};
pub(crate) use ledger::{attach_codex, session_clear};
use model::{Action, Command, Flow, Status};
pub(crate) use model::{Binding, Destination};
pub(crate) use receipt::{Receipt, Target};
pub(crate) use validation::deliverable;
use rusqlite::{params, Connection};
use serde_json::Value;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{State, WebviewWindow};

pub(crate) fn now_ms() -> Result<i64> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)?
        .as_millis()
        .try_into()?)
}

pub(crate) fn startup(db: &Connection) -> Result<()> {
    receipt::startup(db, now_ms()?)
}

fn execute(
    store: &Store,
    host: Option<&Host>,
    project: i64,
    command: Command,
    now: i64,
) -> Result<Value> {
    use Command::*;
    let tx = store.0.unchecked_transaction()?;
    ledger::selected(&tx, project)?;
    let value = match command {
        List {} => ledger::list(&tx, project)?,
        Queue {} => queue::read(&tx, project, now)?,
        Methods { action } => methods::execute(store, host, project, action, now)?,
        ProjectBudget {} => serde_json::to_value(budget::read(&tx, project)?)?,
        SetBudget { stamp, change } => budget::change(&tx, project, &stamp, change, now)?,
        InputSources { flow, node_id } => {
            let current = Flow::current(&tx, project, flow, now)?;
            let node = &current.data.definition.nodes[current.index(&node_id)?];
            if node.kind != model::Kind::Agent || node.project_notes.is_empty() {
                return Err(ledger::STALE.into());
            }
            let items = crate::project_context::node_inputs::sources(
                store, host, project, &node.project_notes,
            )?;
            serde_json::json!({"projectId":project, "flow":flow, "nodeId":node_id,
                "checkedAt":now, "items":items})
        }
        ReadNote { item } => {
            let (rendered, links) = crate::project_context::node_inputs::inputs(
                store,
                project,
                std::slice::from_ref(&item),
            )?;
            verify_publications(store, host, project, links)?;
            let row = rendered.first().ok_or(ledger::STALE)?;
            let field = |name: &str| row[name].as_str().ok_or(ledger::STALE);
            let text = format!(
                "{} · {} · {}\n{}",
                field("类别")?,
                field("来源")?,
                field("范围")?,
                field("内容")?
            );
            serde_json::json!({"projectId":project, "item":item, "text":text})
        }
        ProjectNotes { query, offset } => {
            crate::project_context::node_inputs::search(store, host, project, query, offset)?
        }
        Relay { request } => relay::execute(&tx, project, now, request)?,
        Propose { goal } => planner::propose(goal)?,
        ProposeReview { goal } => planner::review(goal)?,
        ProposeProductivity { goal, domain, split_items } => planner::productivity(goal, domain, split_items)?,
        ImportPlan { payload } => {
            let value = planner::import_plan(payload)?;
            let def: model::Definition = serde_json::from_value(value["definition"].clone())?;
            let _ = Flow::draft(project, def)?;
            value
        }
        Advise { definition } => routing::advise(&tx, project, definition)?,
        CaptureTemplate { flow } => constellation::capture(store, host, project, flow, now)?,
        ProposeTemplate { template, goal } => template.propose(project, goal)?,
        FollowUp { flow, node_id, source_id, mode, question, excerpt } => {
            interlock::open(&tx)?;
            let mut f = Flow::current(&tx, project, flow, now)?;
            f.expire(now);
            if f.changes.is_empty() {
                let gate = f.index(&node_id)?;
                f.verify_inputs(store, gate, dependencies::Sources::Inspect(host))?;
                f.follow_up(&tx, gate, &source_id, mode, question, excerpt)?;
                f.advance(&tx)?;
            }
            f.save(&tx, now)?;
            f.view(&tx)?
        }
        Publish { flow, node_id, excerpt } => {
            interlock::open(&tx)?;
            let mut f = Flow::current(&tx, project, flow, now)?;
            let i = f.index(&node_id)?;
            f.publish(store, host.ok_or(UNAVAILABLE)?, i, &excerpt)?;
            f.save(&tx, now)?;
            f.view(&tx)?
        }
        Handoff { flow, node_id, source_id, excerpt, evidence, material } => {
            interlock::open(&tx)?;
            let mut f = Flow::current(&tx, project, flow, now)?;
            f.expire(now);
            if f.changes.is_empty() {
                let i = f.index(&node_id)?;
                f.verify_inputs(store, i, dependencies::Sources::Inspect(host))?;
                f.handoff(i, &source_id, excerpt, evidence, material)?;
                f.advance(&tx)?;
            }
            f.save(&tx, now)?;
            f.view(&tx)?
        }
        EarlierEvents { flow, before } => ledger::earlier_events(&tx, project, flow, before, now)?,
        Read { id } => {
            let mut f = Flow::load(&tx, project, id)?;
            f.expire(now);
            f.save(&tx, now)?;
            f.view(&tx)?
        }
        Save { prior, definition, requirements, origin } => {
            let mut draft = Flow::draft(project, definition)?;
            if let Some(origin) = origin {
                if prior.is_some() {
                    return Err(ledger::STALE.into());
                }
                origin.record(&tx, &mut draft)?;
            }
            draft.check_notes(store, host)?;
            if let Some(key) = prior {
                let old = Flow::current(&tx, project, key, now)?;
                if old.state != Status::Draft {
                    return Err("已启动的工作流只能复制为新草稿。".into());
                }
                draft.id = old.id;
                draft.revision = old.revision;
            }
            draft.save(&tx, now)?;
            energy::replace(&tx, &draft, requirements)?;
            draft.view(&tx)?
        }
        Control {
            flow,
            action: model::Control::Delete,
        } => {
            let f = Flow::current(&tx, project, flow, now)?;
            if !f.controls().contains(&model::Control::Delete) ||
                tx.execute("DELETE FROM workflows WHERE id=? AND project=? AND revision=? AND state='draft'",
                    params![flow.id,project,flow.revision])?!=1{return Err(ledger::STALE.into())}
            Value::Null
        }
        Control { flow, action } => {
            if matches!(action, model::Control::Start | model::Control::Resume) {
                interlock::open(&tx)?;
            }
            let mut f = Flow::current(&tx, project, flow, now)?;
            f.expire(now);
            if !f.changes.is_empty() {
                // Commit expiration even when it supersedes the requested transition.
                f.save(&tx, now)?;
            } else {
                if matches!(action, model::Control::Start | model::Control::Resume) {
                    routing::independent(&f.data.definition, &routing::history(&tx, f.id)?)?;
                }
                if matches!(action, model::Control::Start) {
                    f.check_notes(store, host)?;
                }
                f.control(action, now)?;
                f.advance(&tx)?;
                f.save(&tx, now)?;
            }
            f.view(&tx)?
        }
        Node {
            flow,
            node_id,
            action,
            text,
            evidence,
            agent,
            citations,
            local_files,
        } => {
            if !citations.is_empty() || !local_files.is_empty() {
                if action != Action::Complete {
                    return Err(ledger::STALE.into());
                }
                interlock::open(&tx)?;
            }
            let mut f = Flow::current(&tx, project, flow, now)?;
            let i = f.index(&node_id)?;
            f.expire(now);
            if action == Action::Reconcile {
                if !f.allowed(i).contains(&action)
                    || !text.is_empty()
                    || !evidence.is_empty()
                    || agent.is_some()
                {
                    return Err(ledger::STALE.into());
                }
                f.settle(&tx, host, i, now, false)?;
            } else if f.changes.is_empty() {
                if action == Action::Accept {
                    interlock::open(&tx)?;
                }
                if matches!(action, Action::Approve | Action::Complete | Action::Accept) {
                    f.verify_inputs(store, i, dependencies::Sources::Inspect(host))?;
                }
                if !citations.is_empty() || !local_files.is_empty() {
                    f.check_citation_sources(i, &citations)?;
                    handoff::check_local_files(&local_files)?;
                    f.data.nodes[i].citations = citations;
                    f.data.nodes[i].local_files = local_files;
                }
                if action == Action::Assign {
                    f.assign(&tx, i, agent.ok_or(ledger::STALE)?, &text, &evidence)?;
                } else if action == Action::Rework {
                    if agent.is_some() || !evidence.is_empty() {
                        return Err(ledger::STALE.into());
                    }
                    f.rework(i, &text)?;
                } else {
                    f.act(i, action, text, evidence, agent)?;
                }
            }
            f.advance(&tx)?;
            f.save(&tx, now)?;
            f.view(&tx)?
        }
        TakeOver { flow, node_id } => {
            interlock::open(&tx)?;
            let mut f = Flow::current(&tx, project, flow, now)?;
            let i = f.index(&node_id)?;
            f.expire(now);
            if f.changes.is_empty() {
                f.take_over(store, host, i)?;
            }
            f.advance(&tx)?;
            f.save(&tx, now)?;
            f.view(&tx)?
        }
        Isolate {
            flow,
            node_id,
            request_id,
            reason,
            evidence,
        } => {
            let mut f = Flow::current(&tx, project, flow, now)?;
            let index = f.index(&node_id)?;
            f.isolate(&tx, index, &request_id, reason, evidence, now)?;
            f.save(&tx, now)?;
            f.view(&tx)?
        }
        Delegate {
            flow,
            parent,
            before,
            digest,
        } => {
            interlock::open(&tx)?;
            let mut f = Flow::current(&tx, project, flow, now)?;
            f.expire(now);
            if f.changes.is_empty() {
                // The preview digest alone cannot prove that the accepted
                // planner reply and all its upstream sources still exist.
                let i = f.index(&parent)?;
                f.verify_inputs(store, i, dependencies::Sources::Inspect(host))?;
                f.delegate(&tx, &parent, &before, &digest)?;
                f.advance(&tx)?;
            }
            f.save(&tx, now)?;
            f.view(&tx)?
        }
        Preview {
            flow,
            node_id,
            session_id,
            target,
        } => {
            let mut f = Flow::current(&tx, project, flow, now)?;
            f.expire(now);
            f.preview(store, host, f.index(&node_id)?, &session_id, &target, now)?
        }
    };
    tx.commit()?;
    Ok(value)
}

#[tauri::command]
pub(crate) fn workflow_request(
    window: WebviewWindow,
    core: State<'_, Core>,
    host: State<'_, Host>,
    project_id: i64,
    request: Command,
) -> Ipc<Value> {
    crate::only_main_window(&window)?;
    let _guard = core.updates.begin_agent_operation()?;
    let db = core.db()?;
    let stopping = matches!(&request,
        Command::Control { action: model::Control::Stop, .. }
        | Command::Node { action: Action::Stop | Action::Revoke, .. });
    let view = execute(
        &db,
        Some(&host),
        project_id,
        request,
        now_ms().map_err(|_| "请检查系统时间")?,
    )
    .map_err(|e| {
        if e.is::<rusqlite::Error>() || e.is::<serde_json::Error>() {
            "工作流记录读写失败，请保留现场、检查存储并刷新。".into()
        } else {
            e.to_string()
        }
    })?;
    drop(db);
    if stopping {
        interlock::cancel_stopped(&core.control, &host, &view);
    }
    Ok(view)
}
