//! An on-demand view of work already scheduled in this project. This never
//! starts work, chooses a provider, previews inputs or reads session history.
use super::model::{Flow, State};
use crate::Result;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::cmp::Reverse;

fn bucket(s: State) -> usize {
    match s {
        State::Unknown => 0,
        State::Running => 1,
        State::Failed => 2,
        State::Waiting | State::Submitted => 3,
        State::Blocked | State::Pending => 4,
        State::Done | State::Stopped => 5,
    }
}

pub(super) fn read(db: &Connection, project: i64, now: i64) -> Result<Value> {
    let ids=db.prepare("SELECT id FROM workflows WHERE project=? AND state NOT IN ('draft','stopped','done') ORDER BY id")?
        .query_map([project],|r|r.get::<_,i64>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut rows = vec![];
    let mut unavailable = 0usize;
    for id in ids {
        let Some(mut f) = super::ledger::readable(Flow::load(db, project, id))? else {
            unavailable += 1;
            continue;
        };
        f.expire(now);
        if !f.changes.is_empty() {
            f.save(db, now)?
        }
        if f.state.terminal() {
            continue;
        }
        let expires = f.data.expires_at.ok_or(super::ledger::STALE)?;
        // The queue only needs the phase. Never expose session details here.
        let observations = if f.data.nodes.iter().any(|n| n.state == State::Running) {
            f.executions(db).unwrap_or_default()
        } else {
            Vec::new()
        };
        for (i, (n, d)) in f
            .data
            .nodes
            .iter()
            .zip(&f.data.definition.nodes)
            .enumerate()
        {
            if matches!(n.state, State::Done | State::Stopped) {
                continue;
            }
            let mut waiting = 0;
            for key in &d.depends_on {
                if f.data.nodes[f.index(key)?].state != State::Done {
                    waiting += 1
                }
            }
            let mut item = json!({
                "flowId":id,"revision":f.revision,"flow":f.data.definition.name,"flowState":f.state,
                "nodeId":n.id,"title":d.title,"state":n.state,"attempt":n.attempt,"kind":d.kind,
                "priority":d.priority,"agent":d.agent,"remaining":waiting,"expiresAt":expires
            });
            if n.state == State::Running {
                if let Some(row) = observations.iter().find(|row| row.index == i) {
                    item["executionPhase"] = json!(row.phase);
                }
            }
            rows.push(((bucket(n.state), Reverse(d.priority), expires, id, i), item));
        }
    }
    rows.sort_by_key(|(key, _)| *key);
    Ok(
        json!({"projectId":project,"at":now,"unavailable":unavailable,"paused":super::interlock::open(db).is_err(),
        "items":rows.into_iter().map(|(_,value)|value).collect::<Vec<_>>()}),
    )
}
