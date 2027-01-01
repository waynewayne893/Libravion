//! Explicitly change one executor to Human. No extra turn, approval or output.
use super::{energy, ledger, model::*, routing, validation};
use crate::{native_preview::Host, Result, Store};
use rusqlite::{params, Connection, OptionalExtension};

use serde_json::{json, Value};

// Fixed event labels shared by the writer and reader. No snapshot or schema
// change is required, including on a project first opened by an older host.
const BEFORE: &str = "本人接续本项执行，保留原请求与用量";
const AFTER: &str = "已改为人工交付，请手动继续";

impl Flow {
    // The view is advisory. Build the same plan again under the command's
    // transaction, using all past participants to protect independent review.
    pub(super) fn manual_plan(
        &self,
        db: &Connection,
        i: usize,
        history: &routing::History,
    ) -> Result<Option<Definition>> {
        let d = &self.data.definition;
        let spec = &d.nodes[i];
        let n = &self.data.nodes[i];
        if spec.kind != Kind::Agent
            || !matches!(spec.role, None | Some(Role::Executor))
            || !spec.project_notes.is_empty()
            || spec.id.starts_with("delegated-")
            || routing::paired(d, &spec.id)
            || self.data.stop_requested
            || self.data.nodes.iter().any(|other| other.state.unsettled())
            || !self.parents_ready(i)
            || n.attempt > d.policy.max_retries
            || !n.result.is_empty()
        {
            return Ok(None);
        }

        match (self.state, n.state) {
            (Status::Active | Status::Paused, State::Waiting)
                if n.attempt == 0
                    && n.request_id.is_none()
                    && !history.iter().any(|(id, _)| id == &n.id) => {}
            (Status::Failed, State::Failed) if n.attempt > 0 => {
                let (Some(request), Some(session), Some(agent)) =
                    (&n.request_id, &n.session_id, spec.agent)
                else {
                    return Ok(None);
                };
                // A delivered response needs a matching, explicit rejection.
                // A preflight failure has no model response to accept or reject.
                let outcome: Option<String> = db
                    .prepare_cached(
                        "SELECT outcome FROM workflow_attempts
                     WHERE project=? AND flow=? AND node=? AND attempt=? AND request=? AND session=?
                         AND agent=? AND settled BETWEEN started AND ?",
                    )?
                    .query_row(
                        params![
                            self.project,
                            self.id,
                            n.id,
                            n.attempt,
                            request,
                            session,
                            serde_json::to_value(agent)?.as_str(),
                            self.updated
                        ],
                        |r| r.get(0),
                    )
                    .optional()?;
                let eligible = match outcome.as_deref() {
                    Some("failed") => true,
                    Some("done") => self
                        .decision(db, i)?
                        .is_some_and(|d| d["kind"] == "rejected"),
                    _ => false,
                };
                if !eligible {
                    return Ok(None);
                }
            }
            _ => return Ok(None),
        }
        // Preserve the final decision. Never turn a verification, blind peer,
        // or the sole upstream agent of an auditor into a self-certification.
        if !d.nodes.iter().any(|gate| {
            gate.kind == Kind::Approval && routing::upstream(d, &gate.id).len() + 1 == d.nodes.len()
        }) {
            return Ok(None);
        }
        let mut next = d.clone();
        let task = &mut next.nodes[i];
        task.kind = Kind::Human;
        task.role = None;
        task.agent = None;
        task.fallback = None;
        if validation::structure(&next).is_err() || routing::independent(&next, history).is_err() {
            return Ok(None);
        }
        Ok(Some(next))
    }

    // The recent events page may already have rolled past the transition.
    // Only the adjacent pair from one save describes this change. The old
    // request, conversation, decision and output stay out of the new node.
    pub(super) fn continuations(&self, db: &Connection, out: &mut Value) -> Result<()> {
        if !self
            .data
            .definition
            .nodes
            .iter()
            .any(|s| s.kind == Kind::Human)
            || self.state == Status::Draft
        {
            return Ok(());
        }
        let mut q = db.prepare_cached(
            "SELECT a.seq,a.event,b.event FROM workflow_events a JOIN workflow_events b
             ON b.flow=a.flow AND b.seq=a.seq+1 AND b.revision=a.revision
             WHERE a.flow=? AND a.revision<=? AND instr(a.event,?)>0
             AND json_extract(a.event,'$.label')=? AND json_extract(b.event,'$.label')=?",
        )?;
        let mut rows = q.query(params![self.id, self.revision, BEFORE, BEFORE, AFTER])?;
        while let Some(row) = rows.next()? {
            let first: Event = serde_json::from_str(&row.get::<_, String>(1)?)?;
            let second: Event = serde_json::from_str(&row.get::<_, String>(2)?)?;
            let i = self.index(first.node_id.as_deref().ok_or(ledger::STALE)?)?;
            let same = first.seq == row.get::<_, i64>(0)?
                && first.seq.checked_add(1) == Some(second.seq)
                && first.node_id == second.node_id
                && first.time == second.time
                && second.time <= self.updated
                && first.attempt == second.attempt
                && first.attempt <= self.data.nodes[i].attempt;
            let valid = match first.state.as_str() {
                "waiting" => {
                    first.attempt == 0 && first.request_id.is_none() && first.session_id.is_none()
                }
                "failed" => {
                    first.attempt > 0
                        && first.agent.is_some()
                        && first.request_id.is_some()
                        && first.session_id.is_some()
                }
                _ => false,
            };
            if !same
                || !valid
                || self.data.definition.nodes[i].kind != Kind::Human
                || second.state != "pending"
                || second.agent.is_some()
                || second.request_id.is_some()
                || second.session_id.is_some()
                || !out["nodes"][i]["continuedFrom"].is_null()
            {
                return Err(ledger::STALE.into());
            }
            out["nodes"][i]["continuedFrom"] =
                json!({"agent":first.agent, "attempt":first.attempt, "state":first.state});
        }
        Ok(())
    }

    pub(super) fn take_over(&mut self, store: &Store, host: Option<&Host>, i: usize) -> Result<()> {
        let db = &store.0;
        let next = self
            .manual_plan(db, i, &routing::history(db, self.id)?)?
            .ok_or(ledger::STALE)?;
        self.executions(db)?;
        self.verify_inputs(store, i, super::dependencies::Sources::Inspect(host))?;
        energy::retire(db, self, i)?;
        self.record(Some(i), BEFORE);
        let old = &self.data.nodes[i];
        let mut manual = Node::pending(&old.id, "待本人提交并核验");
        // The next human completion is a distinct attempt. The previous
        // request, provider reply and decision remain on their original rows.
        manual.attempt = old.attempt;
        self.data.nodes[i] = manual;
        self.data.definition = next;
        self.state = Status::Paused;
        self.record(Some(i), AFTER);
        Ok(())
    }
}
