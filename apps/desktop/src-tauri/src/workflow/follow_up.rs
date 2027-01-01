//! A one-time human choice at an untouched approval. Keep the original
//! prerequisites. Only an explicit excerpt reaches the extra reviewer.
use super::{ledger, model::*, routing, validation};
use crate::{provider_driver::Provider, Result};
use rusqlite::Connection;
use serde_json::{json, Value};

struct Extension {
    plan: Definition,
    source: String,
    auditors: Vec<Provider>,
}

impl Flow {
    fn extension(
        &self,
        gate: usize,
        mode: FollowUpMode,
        question: &str,
        history: &routing::History,
    ) -> Result<Extension> {
        let spec = &self.data.definition.nodes[gate];
        let current = &self.data.nodes[gate];
        if !self.allowed(gate).contains(&Action::Approve)
            || current.attempt != 0
            || self.data.nodes.len() > 30
            || self.data.stop_requested
        {
            return Err(ledger::STALE.into());
        }
        // A final gate may name both the original task and its downstream
        // reviewer. Only the unique last Agent can supply a further excerpt.
        // Parallel peers have no such order and may not be split.
        let d = &self.data.definition;
        let direct: Vec<_> = d
            .nodes
            .iter()
            .filter(|s| s.kind == Kind::Agent && spec.depends_on.contains(&s.id))
            .collect();
        let earlier: std::collections::HashSet<_> = direct
            .iter()
            .flat_map(|s| routing::upstream(d, &s.id))
            .collect();
        let mut sources = direct.iter().filter(|s| !earlier.contains(s.id.as_str()));
        let source = sources.next().ok_or(ledger::STALE)?.id.clone();
        if sources.next().is_some() || routing::paired(d, &source) {
            return Err(ledger::STALE.into());
        }
        let scope = format!("supplement-input-{}", gate + 1);
        let check = format!("supplement-check-{}", gate + 1);
        let mut plan = self.data.definition.clone();
        if plan.nodes.iter().any(|n| n.id == scope || n.id == check) {
            return Err(ledger::STALE.into());
        }
        let agent = mode == FollowUpMode::Auditor;
        if agent {
            let remaining = plan
                .nodes
                .iter()
                .zip(&self.data.nodes)
                .filter(|(s, n)| s.kind == Kind::Agent && n.state != State::Done)
                .count();
            if usize::from(self.data.used_agent_turns) + remaining + 1
                > usize::from(plan.policy.max_agent_turns)
            {
                return Err("现有轮次不足以完成新增复核和剩余任务，可选择人工补证。".into());
            }
        }
        let handoff = Spec {
            id: scope.clone(),
            title: "确认补查范围".into(),
            kind: Kind::Human,
            agent: None,
            role: None,
            fallback: None,
            blind_peer: None,
            depends_on: vec![source.clone()],
            goal: "只转交人工选定的成果原文".into(),
            context: String::new(),
            outputs: vec![],
            project_notes: vec![],
            acceptance: "与已验收成果逐字一致".into(),
            priority: spec.priority,
            links: vec![],
        };
        let follow = Spec {
            id: check.clone(),
            title: if agent {
                "追加独立复核"
            } else {
                "人工补充证据"
            }
            .into(),
            kind: if agent { Kind::Agent } else { Kind::Human },
            role: agent.then_some(Role::Auditor),
            depends_on: vec![scope],
            goal: question.to_owned(),
            acceptance: "回答补查问题，说明依据、不确定项和仍需人工核对的部分。".into(),
            ..handoff.clone()
        };
        plan.nodes[gate].depends_on.push(check);
        plan.nodes.extend([handoff, follow]);
        validation::validate(&plan)?;
        routing::independent(&plan, history)?;
        let mut auditors = Vec::new();
        if agent {
            for (provider, _, _) in routing::ROUTES {
                plan.nodes.last_mut().ok_or(ledger::STALE)?.agent = Some(provider);
                if routing::independent(&plan, history).is_ok() {
                    auditors.push(provider);
                }
            }
            plan.nodes.last_mut().ok_or(ledger::STALE)?.agent = None;
            if auditors.is_empty() {
                return Err("没有与上游及历史尝试独立的复核候选。".into());
            }
        }
        Ok(Extension {
            plan,
            source,
            auditors,
        })
    }

    pub(super) fn follow_up_options(
        &self,
        gate: usize,
        history: &routing::History,
    ) -> Option<Value> {
        let human = self
            .extension(gate, FollowUpMode::Human, "补查", history)
            .ok()?;
        let auditors = self
            .extension(gate, FollowUpMode::Auditor, "补查", history)
            .map(|v| v.auditors)
            .unwrap_or_default();
        Some(json!({"sourceId":human.source,"auditors":auditors}))
    }

    pub(super) fn follow_up(
        &mut self,
        db: &Connection,
        gate: usize,
        source: &str,
        mode: FollowUpMode,
        question: String,
        excerpt: String,
    ) -> Result<()> {
        validation::text(&question, 1000, false)?;
        if question.trim() != question {
            return Err(ledger::STALE.into());
        }
        let ext = self.extension(gate, mode, &question, &routing::history(db, self.id)?)?;
        if source != ext.source {
            return Err(ledger::STALE.into());
        }
        let scope = self.data.nodes.len();
        for s in &ext.plan.nodes[scope..] {
            self.data.nodes.push(Node::pending(&s.id, "等待补查"));
        }
        self.data.definition = ext.plan;
        self.data.nodes[gate].state = State::Blocked;
        self.data.nodes[gate].detail = "等待补查后再审批".into();
        self.record(
            Some(gate),
            match mode {
                FollowUpMode::Human => "人工选择补证，保留原审批与依赖",
                FollowUpMode::Auditor => "人工追加独立复核，未授予权限或增加预算",
            },
        );
        self.advance(db)?;
        self.handoff(scope, source, excerpt, vec![], None)?;
        Ok(())
    }
}
