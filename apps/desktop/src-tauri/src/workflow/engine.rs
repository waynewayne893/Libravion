//! A single deterministic transition engine. Waiting for a human consumes
//! no provider slot. Pausing closes admission, never claims a process exited.
use super::{model::*, validation::*};
use crate::{provider_driver::Provider, Result};
use rusqlite::Connection;

const DENIED: &str = "当前状态不允许此操作，请刷新后查看节点说明。";

fn label<T: serde::Serialize>(state: T) -> String {
    serde_json::to_value(state)
        .expect("enum")
        .as_str()
        .expect("enum key")
        .to_owned()
}

impl Node {
    pub(super) fn pending(id: &str, detail: &str) -> Self {
        Self {
            id: id.to_owned(),
            state: State::Pending,
            detail: detail.to_owned(),
            attempt: 0,
            result: String::new(),
            handoff: None,
            citations: vec![],
            local_files: vec![],
            evidence: vec![],
            session_id: None,
            request_id: None,
        }
    }
}

impl Flow {
    pub(super) fn draft(project: i64, definition: Definition) -> Result<Self> {
        validate(&definition)?;
        let nodes = definition
            .nodes
            .iter()
            .map(|n| Node::pending(&n.id, "草稿"))
            .collect();
        let mut flow = Self {
            project,
            id: 0,
            revision: 0,
            updated: 0,
            state: Status::Draft,
            data: Snapshot {
                definition,
                nodes,
                used_agent_turns: 0,
                expires_at: None,
                stop_requested: false,
            },
            changes: vec![],
        };
        flow.record(None, "保存草稿");
        Ok(flow)
    }

    pub(super) fn index(&self, id: &str) -> Result<usize> {
        self.data
            .nodes
            .iter()
            .position(|n| n.id == id)
            .ok_or_else(|| "当前工作流中没有这个任务。".into())
    }

    pub(super) fn record(&mut self, index: Option<usize>, title: &str) {
        let node = index.map(|i| &self.data.nodes[i]);
        let completed = node.filter(|n| n.state == State::Done);
        self.changes.push(Event {
            accepted: None,
            method_origin: None,
            rejection_reason: None,
            handoff: node.and_then(|n| n.handoff.clone()),
            citations: completed.map(|n| n.citations.clone()).unwrap_or_default(),
            local_files: completed.map(|n| n.local_files.clone()).unwrap_or_default(),
            decision_scope: None,
            seq: 0,
            time: 0,
            node_id: node.map(|n| n.id.clone()),
            label: title.to_owned(),
            state: node
                .map(|n| label(n.state))
                .unwrap_or_else(|| label(self.state)),
            agent: index.and_then(|i| self.data.definition.nodes[i].agent),
            attempt: node.map_or(0, |n| n.attempt),
            evidence: node.map(|n| n.evidence.clone()).unwrap_or_default(),
            session_id: node.and_then(|n| n.session_id.clone()),
            request_id: node.and_then(|n| n.request_id.clone()),
            result: node
                .filter(|n| matches!(n.state, State::Submitted | State::Done | State::Failed))
                .map(|n| n.result.clone())
                .unwrap_or_default(),
        });
    }

    pub(super) fn controls(&self) -> Vec<Control> {
        use Control::*;
        match self.state {
            Status::Draft if affordable(&self.data.definition) => vec![Start, Delete],
            Status::Draft => vec![Delete],
            Status::Active => vec![Pause, Stop],
            Status::Paused => vec![Resume, Stop],
            Status::Failed | Status::Unknown if !self.data.stop_requested => vec![Stop],
            _ => vec![],
        }
    }
    pub(super) fn can_spend(&self) -> bool {
        let outstanding = self
            .data
            .definition
            .nodes
            .iter()
            .zip(&self.data.nodes)
            .filter(|(spec, n)| {
                spec.kind == Kind::Agent
                    && !matches!(n.state, State::Done | State::Submitted | State::Running | State::Unknown)
            })
            .count();
        usize::from(self.data.used_agent_turns) + outstanding
            <= usize::from(self.data.definition.policy.max_agent_turns)
    }
    fn slot(&self) -> bool {
        self.data
            .nodes
            .iter()
            .filter(|n| n.state.unsettled())
            .count()
            < usize::from(self.data.definition.policy.parallel)
    }
    pub(super) fn allowed(&self, index: usize) -> Vec<Action> {
        use Action::*;
        let node = &self.data.nodes[index];
        let spec = &self.data.definition.nodes[index];
        if matches!(spec.kind, Kind::Approval | Kind::Agent) && node.state == State::Done && !self.data.stop_requested {
            return vec![Revoke];
        }
        if node.state == State::Unknown {
            return vec![Reconcile];
        }
        if node.state == State::Running {
            return if self.data.stop_requested {
                vec![]
            } else {
                vec![Stop]
            };
        }
        if !matches!(self.state, Status::Active | Status::Paused | Status::Failed)
            || matches!(node.state, State::Stopped | State::Done)
        {
            return vec![];
        }
        if node.state == State::Submitted {
            return if self.state == Status::Active && self.parents_ready(index) {
                vec![Accept, Reject]
            } else {
                vec![]
            };
        }
        let mut actions = vec![];
        if !super::routing::paired(&self.data.definition, &spec.id) {
            actions.push(Correct);
        }
        if spec.kind == Kind::Agent {
            actions.push(Assign)
        }
        if node.state == State::Failed
            && node.attempt <= self.data.definition.policy.max_retries
            && (spec.kind != Kind::Agent || self.can_spend())
        {
            actions.push(Retry);
        }
        if node.state == State::Failed
            && spec.kind == Kind::Approval
            && !self.rework_options(index).is_empty()
        {
            actions.push(Rework);
        }
        if self.state == Status::Active && node.state == State::Waiting && self.parents_ready(index) {
            match spec.kind {
                Kind::Human => actions.push(Complete),
                Kind::Approval => actions.extend([Approve, Reject]),
                Kind::Agent
                    if self.slot()
                        && self.can_spend()
                        && matches!(
                            spec.agent,
                            Some(
                                Provider::Codex
                                    | Provider::DeepSeekHarness
                                    | Provider::Antigravity
                                    | Provider::MiniMaxCode
                            )
                        ) =>
                {
                    actions.push(Dispatch)
                }
                _ => {}
            }
        }
        actions
    }
    pub(super) fn control(&mut self, action: Control, now: i64) -> Result<()> {
        if !self.controls().contains(&action) {
            return Err(DENIED.into());
        }
        let message = match action {
            Control::Start => {
                self.data.expires_at = Some(
                    now.checked_add(i64::from(self.data.definition.policy.ttl_minutes) * 60_000)
                        .ok_or("时限无效")?,
                );
                self.state = Status::Active;
                "启动工作流"
            }
            Control::Pause => {
                self.state = Status::Paused;
                "已暂停新任务，已在运行的任务继续"
            }
            Control::Resume => {
                self.state = Status::Active;
                "继续工作流"
            }
            Control::Stop => {
                self.halt("停止派发，已发送的请求仍需核对");
                return Ok(());
            }
            Control::Delete => return Err(DENIED.into()),
        };
        self.record(None, message);
        Ok(())
    }
    pub(super) fn halt(&mut self, reason: &str) {
        self.data.stop_requested = true;
        self.state = Status::Stopping;
        self.record(None, reason);
        for i in 0..self.data.nodes.len() {
            let node = &mut self.data.nodes[i];
            if node.state == State::Submitted {
                node.state = State::Stopped;
                node.detail = "工作流已停止，回复未验收".into();
                self.record(Some(i), "停止验收");
            } else if matches!(node.state, State::Pending | State::Blocked | State::Waiting) {
                node.state = State::Stopped;
                node.detail = "未派发，工作流已停止".into();
                self.record(Some(i), "停止未执行的任务");
            }
        }
        self.settle_state();
    }
    pub(super) fn expire(&mut self, now: i64) {
        if !self.data.stop_requested
            && !self.state.terminal()
            && self
                .data
                .expires_at
                .is_some_and(|deadline| now >= deadline || now < self.updated)
        {
            self.halt("已达时限或系统时间回退，停止派发");
        }
    }
    pub(super) fn act(
        &mut self,
        i: usize,
        action: Action,
        value: String,
        evidence: Vec<String>,
        agent: Option<Provider>,
    ) -> Result<()> {
        if !self.allowed(i).contains(&action) {
            return Err(DENIED.into());
        }
        use Action::*;
        if (action == Assign) != agent.is_some()
            || !matches!(action, Complete | Approve | Reject) && !evidence.is_empty()
            || !matches!(action, Accept | Complete | Approve | Reject | Revoke | Correct) && !value.is_empty()
        {
            return Err("请仅提交本次操作需要的内容。".into());
        }
        links(&evidence)?;
        let spec = &mut self.data.definition.nodes[i];
        let node = &mut self.data.nodes[i];
        // The rejection must survive a correction, retry or reassignment.
        // Keep it separate from the result and out of downstream prompts.
        let rejection = (action == Reject).then(|| value.clone());
        let message = match action {
            Revoke => {
                text(&value, 512, false)?;
                // Prior approvals and usage remain in the append-only events.
                // Revocation stops new dispatch; it cannot undo sent requests.
                node.state = State::Failed;
                node.detail = "批准已撤销，原决定已留档".into();
                node.result = value;
                node.evidence.clear();
                self.record(Some(i), super::dependencies::REVOKED);
                self.halt("已撤销批准，停止新任务。在途请求仍需逐一核对");
                return Ok(());
            }
            Accept => {
                // The exact text reviewed in this revision, never a replacement.
                if value != node.result { return Err(DENIED.into()); }
                node.state = State::Done;
                node.detail = super::dependencies::ACCEPTED.into();
                super::dependencies::ACCEPTED
            }
            Reject if node.state == State::Submitted => {
                text(&value, 512, false)?;
                node.result.clear();
                node.evidence = evidence;
                node.detail = value;
                node.state = State::Failed;
                super::dependencies::DECLINED
            }
            Complete | Approve | Reject => {
                if action == Reject {
                    text(&value, 4000, false)?;
                } else if action == Complete || !value.is_empty() {
                    super::deliverable(&value, 4000)?;
                }
                node.attempt += 1;
                node.evidence = evidence;
                node.result = value;
                node.state = if action == Reject {
                    State::Failed
                } else {
                    State::Done
                };
                let label = match action {
                    Complete => "人工完成",
                    Approve => "人工批准",
                    _ => "人工驳回",
                };
                node.detail = if action == Reject {
                    "人工驳回，请纠正后再复核或停止".into()
                } else {
                    label.into()
                };
                label
            }
            Retry => {
                // Never reuse the request ID or a prior acceptance. Old
                // attempt identities remain attached to their events.
                node.state = State::Pending;
                node.handoff = None;
                node.citations.clear();
                node.local_files.clear();
                node.result.clear();
                node.evidence.clear();
                node.session_id = None;
                node.request_id = None;
                node.detail = "已准备重试，等待确认".into();
                "安排重试"
            }
            Assign => {
                if spec.agent == agent {
                    return Err("请选择不同的 Agent。".into());
                }
                node.session_id = None;
                node.request_id = None;
                spec.agent = agent;
                "人工指定 Agent"
            }
            Correct => {
                text(&value, 4000, true)?;
                if spec.context == value {
                    return Err("上下文没有变化。".into());
                }
                spec.context = value;
                "人工修订任务上下文"
            }
            Stop => {
                self.halt("停止派发，运行中任务请到关联会话取消并核对");
                return Ok(());
            }
            Dispatch | Reconcile | Rework => return Err(DENIED.into()),
        };
        self.record(Some(i), message);
        self.changes.last_mut().ok_or(DENIED)?.rejection_reason = rejection;
        if matches!(action, Approve | Complete | Accept) {
            let scope = self.decision_scope(i)?;
            self.changes.last_mut().ok_or(DENIED)?.decision_scope = Some(scope);
        }
        if action == Accept {
            self.changes.last_mut().ok_or(DENIED)?.accepted = Some(true);
        }
        Ok(())
    }

    pub(super) fn settle_state(&mut self) {
        let nodes = &self.data.nodes;
        let result = if self.data.stop_requested {
            if nodes.iter().any(|n| n.state.unsettled()) {
                Status::Stopping
            } else {
                Status::Stopped
            }
        } else if nodes.iter().any(|n| n.state == State::Unknown) {
            Status::Unknown
        } else if nodes.iter().all(|n| n.state == State::Done) {
            Status::Done
        } else if nodes.iter().any(|n| n.state == State::Failed) {
            Status::Failed
        } else if matches!(self.state, Status::Unknown | Status::Failed) {
            // Recovery is manual. Never unpause merely because a receipt arrived.
            Status::Paused
        } else {
            self.state
        };
        if result != self.state {
            self.state = result;
            self.record(
                None,
                match result {
                    Status::Stopped => "已停止派发，所有在途结果已核对",
                    Status::Done => "全部节点完成",
                    Status::Unknown => "有任务待核对，已暂停派发",
                    Status::Failed => "任务未通过，已暂停派发",
                    _ => "已核对，请手动继续",
                },
            );
        }
    }
    // The sole automatic operation is a bounded local SQL checkpoint.
    // No prompt, filesystem, network, credential or shell action here.
    pub(super) fn advance(&mut self, db: &Connection) -> Result<()> {
        if self.state == Status::Draft || self.state.terminal() {
            return Ok(());
        }
        self.settle_state();
        if self.state != Status::Active {
            return Ok(());
        }
        let mut queue: Vec<usize> = (0..self.data.nodes.len()).collect();
        queue.sort_by_key(|i| std::cmp::Reverse(self.data.definition.nodes[*i].priority));
        loop {
            let mut advanced = false;
            for &i in &queue {
                if !matches!(
                    self.data.nodes[i].state,
                    State::Blocked | State::Pending | State::Waiting
                ) {
                    continue;
                }
                let spec = &self.data.definition.nodes[i];
                let open = self.parents_ready(i);
                let slot = self.slot();
                let n = &mut self.data.nodes[i];
                if !open {
                    n.state = State::Blocked;
                    n.detail = "等待前置任务完成".into();
                    continue;
                }
                if spec.kind == Kind::Checkpoint {
                    let (sessions,turns):(i64,i64)=db.query_row(
                        "SELECT count(DISTINCT s.id),count(t.id) FROM sessions s LEFT JOIN turns t
                         ON s.id=t.session AND t.state='completed' LEFT JOIN session_lifecycle l ON l.session=s.id
                         WHERE s.project=? AND coalesce(l.archived,0)=0",
                        [self.project],|r|Ok((r.get(0)?,r.get(1)?)))?;
                    n.attempt += 1;
                    n.state = State::Done;
                    n.detail = "已读取本机工作区记录".into();
                    n.result = format!(
                        "项目 #{} · 本机未归档 Codex 会话 {sessions} 个，已完成轮次 {turns} 个。",
                        self.project
                    );
                    self.record(Some(i), "读取项目检查点");
                    let scope = self.decision_scope(i)?;
                    self.changes.last_mut().ok_or(DENIED)?.decision_scope = Some(scope);
                    advanced = true;
                    continue;
                }
                let newly_ready = n.state != State::Waiting;
                n.state = State::Waiting;
                n.detail = match spec.kind {
                    Kind::Human => "等待人工提交结果",
                    Kind::Approval => "等待人工审批",
                    _ if spec.agent.is_none() => "请指定 Agent",
                    _ if matches!(spec.agent, Some(Provider::LegacyCursor | Provider::LegacyCursorAgent | Provider::GrokBuild)) => {
                        "此 Agent 暂不可用，请重新指定"
                    }
                    _ if !slot => "已达并发上限，等待其他任务结束",
                    _ => "请选择会话并核对本轮内容",
                }
                .into();
                if newly_ready {
                    self.record(Some(i), "依赖已满足");
                }
            }
            if !advanced {
                break;
            }
        }
        self.settle_state();
        Ok(())
    }
}
