//! A node's state is a projection. The matching event and (for an Agent)
//! settled attempt must exist. Re-read source material before reuse, without
//! requiring an old Agent or account to reconnect just to open history.
use super::{model::*, routing, validation::deliverable, Receipt, Target};
use crate::{native_preview::Host, project_context::{node_inputs, publications::{self, Link}}, provider_driver::Provider, Result, Store};
use std::collections::HashSet;
use rusqlite::{params, Connection, OptionalExtension};

pub(super) const ACCEPTED: &str = "人工验收 Agent 成果";
pub(super) const DECLINED: &str = "人工驳回 Agent 成果";
pub(super) const REVOKED: &str = "人工撤销批准";
const INVALID: &str = "前置结果与原始记录不一致。请保留记录，核对来源后重新安排。";

impl Flow {
    // Bind only the reviewed work. Reassigning an unrelated pending node
    // must not invalidate this decision. Each parent is checked in turn.
    pub(super) fn decision_scope(&self, i: usize) -> Result<String> {
        let d = &self.data.definition;
        let n = &self.data.nodes[i];
        let scope = super::hash(("human-decision/v1", self.project, self.id, &d.goal, &d.nodes[i],
                                 n.attempt, &n.result, &n.evidence))?;
        let scope = if n.local_files.is_empty() {
            scope
        } else {
            super::hash(("human-local-files/v1", scope, &n.local_files))?
        };
        if !n.citations.is_empty() {
            return super::hash(("human-citations/v1", scope, &n.citations));
        }
        match &n.handoff {
            Some(selection) => super::hash(("handoff/v1", scope, selection)),
            None => Ok(scope),
        }
    }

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
        !spec.project_notes.is_empty() || !spec.depends_on.is_empty() || routing::paired(&self.data.definition, &spec.id)
    }

    pub(super) fn verify_history(&mut self, db: &Connection) -> Result<()> {
        if self.state == Status::Done && self.data.nodes.iter().any(|n| n.state != State::Done) {
            return Err(INVALID.into());
        }
        let mut legacy = Vec::new();
        let mut log = db.prepare_cached(
            "SELECT seq,revision,event FROM workflow_events
            WHERE flow=? AND json_extract(event,'$.nodeId')=? ORDER BY seq DESC LIMIT 1",
        )?;
        for (i, n) in self.data.nodes.iter().enumerate() {
            let spec = &self.data.definition.nodes[i];
            if !self.data.stop_requested
                && matches!(
                    n.state,
                    State::Running | State::Waiting | State::Unknown | State::Submitted | State::Done
                )
                && !self.parents_ready(i)
            {
                return Err(INVALID.into());
            }
            if !n.citations.is_empty() || !n.local_files.is_empty() {
                if !matches!(n.state, State::Done | State::Stopped) || n.attempt == 0
                    || spec.kind != Kind::Human || n.handoff.is_some()
                {
                    return Err(INVALID.into());
                }
                self.check_citation_sources(i, &n.citations)?;
                super::handoff::check_local_files(&n.local_files)?;
            }
            if let Some(selection) = &n.handoff {
                selection.validate(self, i)?;
            }
            if !matches!(n.state, State::Submitted | State::Done) {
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
                || e.state != if n.state == State::Submitted { "submitted" } else { "done" }
                || (n.state == State::Submitted && spec.kind != Kind::Agent)
                || e.attempt != n.attempt
                || e.agent != spec.agent
                || e.session_id != n.session_id
                || e.request_id != n.request_id
                || e.result != n.result
                || e.handoff != n.handoff
                || e.citations != n.citations
                || e.local_files != n.local_files
                || e.evidence != n.evidence
                || (spec.kind == Kind::Agent) != n.request_id.is_some()
                || (spec.kind == Kind::Approval && e.label != "人工批准")
            {
                return Err(INVALID.into());
            }
            if spec.kind == Kind::Agent {
                super::validation::submission(&n.result, 4000)?;
            } else if spec.kind != Kind::Approval || !n.result.is_empty() {
                deliverable(&n.result, 4000)?;
            }
            if spec.kind == Kind::Agent {
                let (proof, _) = self.completed_attempt(db, i)?;
                let scope = self.decision_scope(i)?;
                if n.state == State::Submitted {
                    if e.decision_scope.as_ref().is_some_and(|s| s != &scope) {
                        legacy.push(i);
                    }
                } else {
                    // Delegation may have appended a later node event. Look
                    // up the decision for this exact submission separately.
                    let pair: Option<(String, String)> = db.prepare_cached(
                        "SELECT a.event,s.event FROM workflow_events a JOIN workflow_events s
                         ON s.flow=a.flow AND s.seq<a.seq AND s.revision<a.revision
                         WHERE a.flow=?1 AND a.revision<=?2 AND json_extract(a.event,'$.accepted')=1
                         AND json_extract(a.event,'$.state')='done' AND json_extract(s.event,'$.state')='submitted'
                         AND json_extract(a.event,'$.nodeId')=?3 AND json_extract(s.event,'$.nodeId')=?3
                         AND json_extract(a.event,'$.attempt')=?4 AND json_extract(s.event,'$.attempt')=?4
                         AND json_extract(a.event,'$.requestId')=?5 AND json_extract(s.event,'$.requestId')=?5
                         AND json_extract(a.event,'$.sessionId')=?6 AND json_extract(s.event,'$.sessionId')=?6
                         AND json_extract(a.event,'$.result')=?7 AND json_extract(s.event,'$.result')=?7
                         AND json_extract(a.event,'$.agent')=?8 AND json_extract(s.event,'$.agent')=?8
                         ORDER BY a.seq DESC, s.seq DESC LIMIT 1")?
                        .query_row(params![self.id, self.revision, n.id, n.attempt, n.request_id, n.session_id,
                            n.result, serde_json::to_value(spec.agent)?.as_str()],
                        |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
                    let Some((accepted, submitted)) = pair else {
                        legacy.push(i);
                        continue;
                    };
                    let a: Event = serde_json::from_str(&accepted)?;
                    let s: Event = serde_json::from_str(&submitted)?;
                    let same_subject = match (&a.decision_scope, &s.decision_scope) {
                        (Some(decision), original) => {
                            decision == &scope && original.as_ref().is_none_or(|v| v == &scope)
                        }
                        (None, None) => self.matches_legacy_input(i, &proof),
                        (None, Some(_)) => false,
                    };
                    if !same_subject || a.accepted != Some(true) || a.label != ACCEPTED
                        || a.evidence != n.evidence || s.evidence != n.evidence
                        || s.accepted.is_some() || s.time > a.time || a.time > self.updated
                    {
                        legacy.push(i);
                    }
                }
            } else if e.decision_scope.as_ref() != Some(&self.decision_scope(i)?) {
                // Missing legacy scope is not a grant for today's inputs.
                legacy.push(i);
            }
        }
        if !legacy.is_empty() {
            for i in legacy {
                let node = &mut self.data.nodes[i];
                node.state = State::Stopped;
                node.detail = "验收依据缺失或已变化，已保留原文。请核对后复制为草稿。".into();
                self.record(Some(i), "验收依据失效");
            }
            self.halt("缺少匹配的验收依据，停止后续派发");
        }
        Ok(())
    }

    // Record only the exact selection. An ordinary human summary remains
    // available via Complete and never receives the source-excerpt label.
    pub(super) fn handoff(&mut self, i: usize, source: &str, excerpt: String, evidence: Vec<String>,
        material: Option<super::handoff::Material>) -> Result<()> {
        let spec = &self.data.definition.nodes[i];
        let j = self.index(source)?;
        let parent = &self.data.nodes[j];
        if spec.kind != Kind::Human || spec.depends_on.len() != 1 || spec.depends_on[0] != source
            || self.data.definition.nodes[j].kind != Kind::Agent || parent.state != State::Done
            || !parent.result.contains(&excerpt) || excerpt.trim() != excerpt
        {
            return Err("请选择唯一上游已验收成果中的连续原文。".into());
        }
        let label = format!("人工确认交接摘录 · {source} · 第 {} 次", parent.attempt);
        if let Some(material) = material {
            let selection = super::handoff::Selection::new(parent, material)?;
            self.data.nodes[i].handoff = Some(selection);
        }
        self.act(i, Action::Complete, excerpt, evidence, None)?;
        self.data.nodes[i].detail = label.clone();
        self.changes.last_mut().ok_or(INVALID)?.label = label;
        Ok(())
    }

    fn completed_attempt(&self, db: &Connection, i: usize) -> Result<(String, i64)> {
        let n = &self.data.nodes[i];
        let agent = self.data.definition.nodes[i].agent.ok_or(INVALID)?;
        db.prepare_cached(
            "SELECT proof, started FROM workflow_attempts WHERE flow=? AND project=?
            AND node=? AND attempt=? AND agent=? AND session=? AND request=? AND outcome='done'
            AND settled BETWEEN started AND ? AND (turn_id IS NOT NULL)=(agent='codex')",
        )?
        .query_row(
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

    pub(super) fn publish(
        &mut self,
        store: &Store,
        host: &Host,
        i: usize,
        excerpt: &str,
    ) -> Result<()> {
        let spec = &self.data.definition.nodes[i];
        let node = &self.data.nodes[i];
        deliverable(excerpt, 4000)?;
        if self.state != Status::Done
            || spec.kind != Kind::Agent
            || node.state != State::Done
            || !node.result.contains(excerpt)
            || excerpt.trim() != excerpt
        {
            return Err("请在流程完成后，选取已验收 Agent 成果中的连续原文。".into());
        }
        self.verify_inputs(store, i, Sources::Inspect(Some(host)))?;
        let label = publications::publish(
            &store.0,
            host,
            self.project,
            publications::Accepted {
                flow: self.id,
                node: &node.id,
                attempt: node.attempt,
                agent: spec.agent.ok_or(INVALID)?,
                session: node.session_id.as_deref().ok_or(INVALID)?,
                request: node.request_id.as_deref().ok_or(INVALID)?,
                excerpt,
            },
        )?;
        // Do not put a second copy of the entire result in a publication event.
        self.record(None, &label);
        Ok(())
    }

    pub(super) fn verify_inputs(&self, store: &Store, i: usize, source: Sources<'_>) -> Result<()> {
        let links = self.verify_local(store, i, source)?;
        verify_link_set(store, self.project, source, links)
    }

    fn verify_local(&self, store: &Store, i: usize, source: Sources<'_>) -> Result<Vec<Link>> {
        let mut links = Vec::new();
        let d = &self.data.definition;
        let mut upstream = routing::upstream(d, &d.nodes[i].id);
        if matches!(self.data.nodes[i].state, State::Submitted | State::Done) {
            upstream.insert(&d.nodes[i].id);
        } else if !d.nodes[i].project_notes.is_empty() {
            links.extend(node_inputs::inputs(store, self.project, &d.nodes[i].project_notes)?.1);
        }
        for (j, spec) in d
            .nodes
            .iter()
            .enumerate()
            .filter(|(_, s)| upstream.contains(s.id.as_str()))
        {
            let node = &self.data.nodes[j];
            if node.state != State::Done && !(j == i && node.state == State::Submitted) {
                return Err(INVALID.into());
            }
            if !spec.project_notes.is_empty() {
                links.extend(node_inputs::inputs(store, self.project, &spec.project_notes)?.1);
            }
            if spec.kind != Kind::Agent {
                continue;
            }
            let agent = spec.agent.ok_or(INVALID)?;
            let (proof, started) = self.completed_attempt(&store.0, j)?;
            // Rebuild the approved payload to catch drift of the goal,
            // criteria, selected records and upstream evidence.
            if super::hash(self.render_message(store, j)?.1)? != proof {
                return Err(INVALID.into());
            }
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
            target.check_registration(&store.0)?;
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
        Ok(links)
    }
}

pub(crate) fn verify_publications(
    store: &Store,
    host: Option<&Host>,
    project: i64,
    links: Vec<Link>,
) -> Result<()> {
    verify_link_set(store, project, Sources::Inspect(host), links)
}

// Published results can span many old workflows. Walk the graph iteratively,
// once per publication. Inputs must predate the derived result, even if a
// damaged ledger points to the same workflow through a generated summary.
fn verify_link_set(
    store: &Store,
    project: i64,
    source: Sources<'_>,
    mut pending: Vec<Link>,
) -> Result<()> {
    let mut seen = HashSet::new();
    while let Some(link) = pending.pop() {
        if !seen.insert(link.serial) {
            continue;
        }
        let flow = Flow::load(&store.0, project, link.flow)?;
        if flow.state != Status::Done || !flow.changes.is_empty() {
            return Err(INVALID.into());
        }
        let i = flow.index(&link.node)?;
        let spec = &flow.data.definition.nodes[i];
        let node = &flow.data.nodes[i];
        let agent = spec.agent.ok_or(INVALID)?;
        let session = node.session_id.as_deref().ok_or(INVALID)?;
        if spec.kind != Kind::Agent
            || node.state != State::Done
            || node.attempt != link.attempt
            || node.request_id.as_ref() != Some(&link.request)
            || session != link.source.session_id
            || !node.result.contains(&link.excerpt)
        {
            return Err(INVALID.into());
        }
        match source {
            Sources::Inspect(host) => {
                link.verify_origin(&store.0, host, project, agent, session)?
            }
            Sources::CheckedBook if agent == Provider::Codex => {
                link.verify_origin(&store.0, None, project, agent, session)?
            }
            Sources::CheckedBook => {} // ACP book bound at preview and checked by transport.
        }
        let parents = flow.verify_local(store, i, source)?;
        if parents
            .iter()
            .any(|p| p.serial >= link.serial || p.flow == flow.id)
        {
            return Err(INVALID.into());
        }
        pending.extend(parents);
    }
    Ok(())
}

#[derive(Clone, Copy)]
pub(super) enum Sources<'a> {
    Inspect(Option<&'a Host>),
    // At ACP reservation the host already holds its book lock. The one-use
    // preview includes that entire book, and the barrier rechecks it again
    // before the write. Codex submission independently reopens ACP sources.
    CheckedBook,
}
