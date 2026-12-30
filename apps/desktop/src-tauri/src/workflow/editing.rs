//! Human-approved replanning. A reply may propose one task, never a target,
//! command, approval, extra budget, or new execution privilege.
use super::{hash, ledger, model::*, routing, validation};
use crate::Result;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Proposal {
    task: ProposedTask,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProposedTask {
    title: String,
    goal: String,
    acceptance: String,
}
const FORMAT: &str = r#"{"task":{"title":"标题","goal":"具体目标","acceptance":"验收条件"}}"#;

impl Flow {
    pub(super) fn may_propose(&self, i: usize) -> bool {
        self.data.definition.policy.delegation
            && matches!(
                self.data.definition.nodes[i].role,
                Some(Role::Coordinator | Role::Planner)
            )
    }
    pub(super) fn proposal_instruction(&self, i: usize) -> String {
        if !self.may_propose(i) {
            return String::new();
        }
        format!("若需追加一项任务，请仅回复此结构的 JSON 供人工审阅。不能指定执行者、权限或额度。{FORMAT}")
    }
    fn child(&self, i: usize) -> Option<Spec> {
        let source = &self.data.nodes[i];
        if !self.may_propose(i)
            || !matches!(self.state, Status::Active | Status::Paused)
            || source.state != State::Done
            || source.request_id.is_none()
            || self.data.nodes.len() >= 32
            || self.data.nodes.iter().any(|n| n.state.unsettled())
        {
            return None;
        }
        let task = serde_json::from_str::<Proposal>(&source.result).ok()?.task;
        let id = format!("delegated-{}", self.data.nodes.len() + 1);
        Some(Spec {
            id,
            title: task.title,
            kind: Kind::Agent,
            agent: None,
            role: Some(Role::Executor),
            fallback: None,
            blind_peer: None,
            project_notes: vec![],
            depends_on: vec![source.id.clone()],
            goal: task.goal,
            context: String::new(),
            acceptance: task.acceptance,
            priority: self.data.definition.nodes[i].priority,
            links: vec![],
        })
    }

    fn prepare_child(&self, parent: usize, before: usize) -> Result<(Definition, String)> {
        let mut def = self.data.definition.clone();
        let next = &def.nodes[before];
        let child = self.child(parent).ok_or(ledger::STALE)?;
        let run = &self.data.nodes[before];
        // Append only before an unstarted human checkpoint, at most once
        // per source. Never rewrite a dispatched task or remove an edge.
        if !matches!(next.kind, Kind::Human | Kind::Approval)
            || run.attempt != 0
            || !matches!(run.state, State::Blocked | State::Pending | State::Waiting)
            || !next.depends_on.contains(&def.nodes[parent].id)
            || def
                .nodes
                .iter()
                .any(|n| n.id.starts_with("delegated-") && n.depends_on == child.depends_on)
        {
            return Err(ledger::STALE.into());
        }
        let outstanding = def
            .nodes
            .iter()
            .zip(&self.data.nodes)
            .filter(|(s, n)| s.kind == Kind::Agent && n.state != State::Done)
            .count();
        if usize::from(self.data.used_agent_turns) + outstanding + 1
            > usize::from(def.policy.max_agent_turns)
        {
            return Err("剩余轮次不足，不能追加任务。".into());
        }
        let digest = hash((
            self.project,
            self.id,
            self.revision,
            &self.data.nodes[parent].request_id,
            &child,
            &next.id,
        ))?;
        def.nodes[before].depends_on.push(child.id.clone());
        def.nodes.push(child);
        validation::validate(&def)?;
        Ok((def, digest))
    }

    pub(super) fn proposals(&self, i: usize) -> Vec<Value> {
        if self.child(i).is_none() {
            return vec![];
        }
        self.data
            .nodes
            .iter()
            .enumerate()
            .filter_map(|(j, n)| {
                let (def, digest) = self.prepare_child(i, j).ok()?;
                Some(json!({"before":n.id,"digest":digest,"child":def.nodes.last()?}))
            })
            .collect()
    }

    pub(super) fn delegate(
        &mut self,
        db: &Connection,
        parent: &str,
        before: &str,
        digest: &str,
    ) -> Result<()> {
        let i = self.index(parent)?;
        let j = self.index(before)?;
        let (next, expected) = self.prepare_child(i, j)?;
        if expected != digest {
            return Err(ledger::STALE.into());
        }
        routing::independent(&next, &routing::history(db, self.id)?)?;
        let child = next.nodes.last().ok_or(ledger::STALE)?;
        self.data.nodes.push(Node {
            id: child.id.clone(),
            state: State::Pending,
            detail: "等待确认".into(),
            attempt: 0,
            result: String::new(),
            evidence: vec![],
            session_id: None,
            request_id: None,
        });
        self.data.definition = next;
        self.data.nodes[j].state = State::Blocked;
        self.data.nodes[j].detail = "等待补充任务交付".into();
        self.record(Some(i), "人工接受一项任务建议，未增加权限或预算");
        self.record(Some(j), "保留原前置条件，新增一项依赖");
        self.record(Some(self.data.nodes.len() - 1), "待人工指派，未发送");
        Ok(())
    }

    fn affected(&self, review: usize, source: usize) -> Option<Vec<usize>> {
        let d = &self.data.definition;
        if self.state != Status::Failed
            || self.data.nodes[review].state != State::Failed
            || d.nodes[review].kind != Kind::Approval
            || self.data.stop_requested
            || self.data.nodes.iter().any(|n| n.state.unsettled())
            || self.data.nodes[source].state != State::Done
            || !matches!(d.nodes[source].kind, Kind::Agent | Kind::Human)
        {
            return None;
        }
        let id = &d.nodes[source].id;
        let affected: Vec<_> = d
            .nodes
            .iter()
            .enumerate()
            .filter_map(|(i, s)| {
                (i == source || routing::upstream(d, &s.id).contains(id.as_str())).then_some(i)
            })
            .collect();
        // New proposals require a fresh human decision in a new workflow.
        if !affected.contains(&review)
            || affected.iter().any(|&i| {
                self.data.nodes[i].attempt > d.policy.max_retries
                    || d.nodes[i].id.starts_with("delegated-")
                    || routing::paired(d, &d.nodes[i].id)
            })
            || self
                .data
                .nodes
                .iter()
                .enumerate()
                .any(|(i, n)| n.state == State::Failed && i != review)
        {
            return None;
        }
        let future = d
            .nodes
            .iter()
            .enumerate()
            .filter(|(i, n)| {
                n.kind == Kind::Agent
                    && (affected.contains(i) || self.data.nodes[*i].state != State::Done)
            })
            .count();
        if usize::from(self.data.used_agent_turns) + future > usize::from(d.policy.max_agent_turns)
        {
            return None;
        }
        Some(affected)
    }

    pub(super) fn rework_options(&self, review: usize) -> Vec<Value> {
        (0..self.data.nodes.len())
            .filter_map(|i| {
                let affected = self.affected(review, i)?;
                let ids = affected
                    .iter()
                    .map(|&k| &self.data.nodes[k].id)
                    .collect::<Vec<_>>();
                Some(json!({"source":self.data.nodes[i].id,"affected":ids}))
            })
            .collect()
    }

    pub(super) fn rework(&mut self, review: usize, id: &str) -> Result<()> {
        let source = self.index(id)?;
        let affected = self
            .affected(review, source)
            .ok_or("当前结果无法退回，请核对在途任务、重试限制和预算。")?;
        // Record receipts prior to invalidation. The immutable attempt ledger
        // retains identity and usage. Nothing is resent when this action ends.
        for i in affected {
            self.record(Some(i), "人工退回整改，原结果已留档");
            let n = &mut self.data.nodes[i];
            n.state = State::Pending;
            n.session_id = None;
            n.request_id = None;
            n.evidence.clear();
            n.result.clear();
            n.detail = "待整改并重新核验".into();
        }
        self.state = Status::Paused;
        self.record(Some(source), "请手动补充整改要求，再继续运行");
        Ok(())
    }
}
