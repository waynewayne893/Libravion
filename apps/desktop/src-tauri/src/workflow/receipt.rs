//! Reconcile against the existing turn ledgers. A successful RPC reply or a
//! disappearing session alone is never evidence of business completion.
use super::{
    dispatch::{hash, CHANGED, UNCONFIRMED},
    model::*,
    validation,
};
use crate::{native_preview::Host, provider_driver::Provider, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;

pub(crate) enum Receipt {
    Unknown,
    Absent,
    Completed(String),
    Failed(&'static str),
}

#[derive(serde::Serialize)]
pub(crate) struct Target<'a> {
    pub flow: i64,
    pub node: &'a str,
    pub attempt: u8,
    pub started: i64,
    pub project: i64,
    pub agent: Provider,
    pub session: &'a str,
    pub request: &'a str,
    pub proof: &'a str,
}

impl Target<'_> {
    // Domain separation is essential: neither a legacy stamp nor an armed
    // attempt proves non-delivery, even if its native record disappears.
    pub(crate) fn reserved(&self, prior: &str) -> Result<String> {
        hash(("acp/preflight/v1", self, prior))
    }
    pub(crate) fn armed(&self, session: &str) -> Result<String> {
        hash(("acp/submit/v1", self, session))
    }
    pub(super) fn codex(&self, db: &Connection) -> Result<Receipt> {
        let row=db.query_row(
            "SELECT s.project,t.session,t.prompt,t.effective_state,t.native_id,t.reply,t.runtime_id,s.thread
             FROM codex_turns t JOIN sessions s ON s.id=t.session
             JOIN workflow_attempts a ON a.turn_id=t.id AND t.request_id=a.request
             WHERE t.request_id=? AND a.flow=? AND a.project=? AND a.node=? AND a.attempt=?
                AND a.session=? AND a.agent='codex'
                AND NOT EXISTS(SELECT 1 FROM session_lifecycle WHERE session=t.session AND archived=1)",
            params![self.request,self.flow,self.project,self.node,self.attempt,self.session],|row|Ok((row.get::<_,Option<i64>>(0)?,row.get::<_,i64>(1)?,row.get::<_,String>(2)?,
                row.get::<_,String>(3)?,row.get::<_,Option<String>>(4)?,row.get::<_,Option<String>>(5)?,
                row.get::<_,Option<String>>(6)?,row.get::<_,Option<String>>(7)?))).optional()?;
        let Some((project, session, prompt, state, turn, reply, runtime, thread)) = row else {
            return Ok(Receipt::Absent);
        };
        if project != Some(self.project)
            || session.to_string() != self.session
            || hash(&prompt)? != self.proof
            || [turn, runtime, thread]
                .iter()
                .any(|v| v.as_ref().is_none_or(|s| s.trim().is_empty()))
        {
            return Ok(Receipt::Unknown);
        }
        if matches!(state.as_str(), "failed" | "interrupted") {
            return Ok(Receipt::Failed("原生轮次已失败或中断，请核对会话"));
        }
        if state != "completed" {
            return Ok(Receipt::Unknown);
        }
        Ok(match reply.filter(|s| !s.trim().is_empty()) {
            Some(text) => Receipt::Completed(text),
            None => Receipt::Failed("已结束但没有可用回复，请核对会话"),
        })
    }
}

impl Flow {
    pub(super) fn settle(
        &mut self,
        db: &Connection,
        host: Option<&Host>,
        i: usize,
        now: i64,
        not_sent: bool,
    ) -> Result<()> {
        let node = &mut self.data.nodes[i];
        if !node.state.unsettled() {
            return Err(CHANGED.into());
        }
        let request = node.request_id.as_deref().ok_or(CHANGED)?;
        let agent = self.data.definition.nodes[i].agent.ok_or(CHANGED)?;
        let (proof,started,stamp):(String,i64,String)=db.query_row(
            "SELECT proof,started,stamp FROM workflow_attempts WHERE request=? AND flow=? AND node=? AND attempt=? AND settled IS NULL",
            params![request,self.id,node.id,node.attempt],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
        let target = Target {
            flow: self.id,
            node: &node.id,
            attempt: node.attempt,
            started,
            project: self.project,
            agent,
            session: node.session_id.as_deref().ok_or(CHANGED)?,
            request,
            proof: &proof,
        };
        let receipt = if target.check_registration(db).is_err() {
            // Keep the reservation intact so that an inconsistent native
            // identity cannot release the session or authorize a result.
            Receipt::Unknown
        } else if agent == Provider::Codex {
            target.codex(db)?
        } else if let Some(host) = host {
            host.workflow_receipt(target, &stamp)?
        } else {
            Receipt::Unknown
        };
        let receipt = match receipt {
            Receipt::Absent if not_sent && agent == Provider::Codex => {
                Receipt::Failed("宿主已确认本轮未送出，请核对账户、模型和额度")
            }
            other => other,
        };
        let (state, label) = match receipt {
            Receipt::Completed(text) => {
                // Only a bounded public answer can be reused by a downstream
                // preview. Keep restricted or oversized text in its source.
                if !self.data.stop_requested && text.chars().take(4001).count() > 4000 {
                    node.result.clear();
                    (State::Failed, "回复超过 4000 个字符，全文保留在原会话。未截取或交接，请核对后分段或人工整理。")
                } else if !self.data.stop_requested && validation::submission(&text, 4000).is_ok() {
                    node.result = text;
                    (State::Submitted, "已收到回复，待人工验收。验收前不会解锁后续任务。")
                } else {
                    node.result.clear();
                    (State::Failed, "回复不适合作为交付，未传给后续任务。请核对原会话。")
                }
            }
            Receipt::Failed(reason) => (State::Failed, reason),
            Receipt::Absent | Receipt::Unknown => {
                if node.state == State::Unknown {
                    return Ok(());
                }
                (State::Unknown, UNCONFIRMED)
            }
        };
        // v13 records the provider attempt, not the business decision.
        // A submitted result releases the session, never the dependency.
        let outcome = if state == State::Submitted { State::Done } else { state };
        let settled = (!state.unsettled()).then_some(now);
        if db.execute(
            "UPDATE workflow_attempts SET outcome=?,settled=? WHERE request=? AND settled IS NULL",
            params![json!(outcome).as_str(), settled, request],
        )? != 1
        {
            return Err(CHANGED.into());
        }
        node.state = state;
        node.detail = label.into();
        self.record(Some(i), label);
        if state == State::Submitted {
            // Identify the exact submission even if the acceptance event
            // later loses its scope. This does not authorize any action.
            let scope = self.decision_scope(i)?;
            self.changes.last_mut().ok_or(CHANGED)?.decision_scope = Some(scope);
        }
        self.settle_state();
        Ok(())
    }
}

pub(super) fn startup(db: &Connection, now: i64) -> Result<()> {
    db.execute("DELETE FROM workflow_previews", [])?;
    let mut q = db.prepare(
        "SELECT project,id FROM workflows WHERE state NOT IN ('draft','done','stopped')",
    )?;
    let ids = q
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (project, id) in ids {
        // Skip only invalid records before making any changes to their
        // attempts. They keep their session locks and update vetoes.
        let Some(mut f) = super::ledger::readable(Flow::load(db, project, id))? else {
            continue;
        };
        // The ACP book belongs to another host. At database open it is
        // unavailable. Reconciliation remains explicit after that host loads.
        for i in 0..f.data.nodes.len() {
            if f.data.nodes[i].state.unsettled() {
                // A Codex submission cannot run until its turn and this FK
                // commit together. Only at exclusive startup can a missing
                // FK plus missing request prove an interrupted preflight.
                let preflight = db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM workflow_attempts a WHERE request=? AND agent='codex'
                    AND turn_id IS NULL AND NOT EXISTS(SELECT 1 FROM turns t WHERE t.request_id=a.request))",
                    [&f.data.nodes[i].request_id],|r|r.get::<_,bool>(0))?;
                f.settle(db, None, i, now, preflight)?;
            }
        }
        f.expire(now);
        if f.state == Status::Active {
            f.state = Status::Paused;
            f.record(None, "应用已重启，请核对后手动继续");
        }
        f.save(db, now)?;
    }
    Ok(())
}
