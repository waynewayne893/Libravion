//! A node's state is a projection. The matching event and (for an Agent)
//! settled attempt must exist. Re-read source material before reuse, without
//! requiring an old Agent or account to reconnect just to open history.
use super::{model::*, routing, validation::deliverable, Receipt, Target};
use crate::{native_preview::Host, provider_driver::Provider, Result, Store};
use rusqlite::{params, Connection, OptionalExtension};

const INVALID: &str = "前置结果与原始记录不一致。请保留记录，核对来源后重新安排。";

impl Flow {
    pub(super) fn parents_ready(&self, i: usize) -> bool {
        self.data.definition.nodes[i].depends_on.iter().all(|id| {
            self.data
                .nodes
                .iter()
                .any(|n| n.id == *id && n.state == State::Done)
        })
    }

    pub(super) fn requires_review(&self, i: usize) -> bool {
        let spec = &self.data.definition.nodes[i];
        !spec.depends_on.is_empty() || routing::paired(&self.data.definition, &spec.id)
    }

    pub(super) fn verify_history(&self, db: &Connection) -> Result<()> {
        if self.state == Status::Done && self.data.nodes.iter().any(|n| n.state != State::Done) {
            return Err(INVALID.into());
        }
        let mut log = db.prepare(
            "SELECT seq,revision,event FROM workflow_events
            WHERE flow=? AND json_extract(event,'$.nodeId')=? ORDER BY seq DESC LIMIT 1",
        )?;
        for (i, n) in self.data.nodes.iter().enumerate() {
            let spec = &self.data.definition.nodes[i];
            if !self.data.stop_requested
                && matches!(
                    n.state,
                    State::Running | State::Waiting | State::Unknown | State::Done
                )
                && !self.parents_ready(i)
            {
                return Err(INVALID.into());
            }
            if n.state != State::Done {
                continue;
            }
            let (seq, revision, raw): (i64, i64, String) = log
                .query_row(params![self.id, n.id], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })
                .optional()?
                .ok_or(INVALID)?;
            let e: Event = serde_json::from_str(&raw)?;
            if n.attempt == 0
                || e.seq != seq
                || revision > self.revision
                || e.time > self.updated
                || e.state != "done"
                || e.attempt != n.attempt
                || e.agent != spec.agent
                || e.session_id != n.session_id
                || e.request_id != n.request_id
                || e.result != n.result
                || e.evidence != n.evidence
                || (spec.kind == Kind::Agent) != n.request_id.is_some()
                || (spec.kind == Kind::Approval && e.label != "人工批准")
            {
                return Err(INVALID.into());
            }
            if spec.kind != Kind::Approval || !n.result.is_empty() {
                deliverable(&n.result, 4000)?;
            }
            if spec.kind == Kind::Agent {
                self.completed_attempt(db, i)?;
            }
        }
        Ok(())
    }

    fn completed_attempt(&self, db: &Connection, i: usize) -> Result<(String, i64)> {
        let n = &self.data.nodes[i];
        let agent = self.data.definition.nodes[i].agent.ok_or(INVALID)?;
        db.query_row(
            "SELECT proof, started FROM workflow_attempts WHERE flow=? AND project=?
            AND node=? AND attempt=? AND agent=? AND session=? AND request=? AND outcome='done'
            AND settled BETWEEN started AND ? AND (turn_id IS NOT NULL)=(agent='codex')",
            params![
                self.id,
                self.project,
                n.id,
                n.attempt,
                serde_json::to_value(agent)?.as_str(),
                n.session_id,
                n.request_id,
                self.updated
            ],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| INVALID.into())
    }

    pub(super) fn verify_inputs(&self, store: &Store, i: usize, source: Sources<'_>) -> Result<()> {
        let d = &self.data.definition;
        let upstream = routing::upstream(d, &d.nodes[i].id);
        for (j, spec) in d
            .nodes
            .iter()
            .enumerate()
            .filter(|(_, s)| upstream.contains(s.id.as_str()))
        {
            let node = &self.data.nodes[j];
            if node.state != State::Done {
                return Err(INVALID.into());
            }
            if !spec.project_notes.is_empty() {
                crate::project_context::node_inputs::render(
                    store,
                    self.project,
                    &spec.project_notes,
                )?;
            }
            if spec.kind != Kind::Agent {
                continue;
            }
            let agent = spec.agent.ok_or(INVALID)?;
            let (proof, started) = self.completed_attempt(&store.0, j)?;
            let target = Target {
                project: self.project,
                flow: self.id,
                node: &node.id,
                attempt: node.attempt,
                agent,
                started,
                session: node.session_id.as_deref().ok_or(INVALID)?,
                request: node.request_id.as_deref().ok_or(INVALID)?,
                proof: &proof,
            };
            let receipt = if agent == Provider::Codex {
                target.codex(&store.0)?
            } else {
                match source {
                    Sources::Inspect(host) => host.ok_or(INVALID)?.workflow_source(target)?,
                    Sources::CheckedBook => continue,
                }
            };
            if !matches!(receipt,Receipt::Completed(text) if text==node.result) {
                return Err(INVALID.into());
            }
        }
        Ok(())
    }
}

pub(super) enum Sources<'a> {
    Inspect(Option<&'a Host>),
    // At ACP reservation the host already holds its book lock. The one-use
    // preview includes that entire book, and the barrier rechecks it again
    // before the write. Codex submission independently reopens ACP sources.
    CheckedBook,
}
