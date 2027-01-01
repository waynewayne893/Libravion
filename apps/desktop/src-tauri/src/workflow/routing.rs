//! Project-local review and routing. A plan is not a permission. Only the
//! existing ProviderDriver can verify live ownership and account entitlements.
use super::{ledger, model::*};
use crate::{
    agent_adapter::{
        AdapterEntity, AdapterId, AdapterKey, AgentEntity, AgentId, AgentRegistry, ProviderEntity,
        ProviderId,
    },
    provider_driver::Provider,
    Ipc, Result,
};
use rusqlite::{params, Connection};
use serde::Serialize;
use serde_json::json;
use std::collections::HashSet;

pub(super) fn upstream<'a>(d: &'a Definition, id: &str) -> HashSet<&'a str> {
    let mut parents = HashSet::new();
    let mut work = vec![id];
    while let Some(item) = work.pop() {
        if let Some(node) = d.nodes.iter().find(|n| n.id == item) {
            for parent in &node.depends_on {
                if parents.insert(parent.as_str()) {
                    work.push(parent.as_str());
                }
            }
        }
    }
    parents
}

pub(super) const ROUTES: [(Provider, &str, &str); 4] = [
    (Provider::Codex, "Codex", "app-server"),
    (Provider::Antigravity, "Antigravity", "acp"),
    (Provider::DeepSeekHarness, "DeepSeek Harness", "acp"),
    (Provider::MiniMaxCode, "MiniMax Code", "acp"),
];

pub(super) type History = Vec<(String, Provider)>;
pub(super) fn history(db: &Connection, flow: i64) -> Result<History> {
    let mut stmt = db.prepare_cached("SELECT DISTINCT node,agent FROM workflow_attempts WHERE flow=?")?;
    let mut rows = stmt.query([flow])?;
    let mut h = vec![];
    while let Some(r) = rows.next()? {
        h.push((
            r.get(0)?,
            serde_json::from_value(json!(r.get::<_, String>(1)?))?,
        ));
    }
    Ok(h)
}

pub(super) fn paired(d: &Definition, id: &str) -> bool {
    d.nodes
        .iter()
        .any(|n| n.blind_peer.as_deref() == Some(id) || n.id == id && n.blind_peer.is_some())
}

// A change of assignment cannot erase who actually contributed. A stricter
// provider boundary is intentional when separate principal IDs are unknown.
// This rejects self-review but cannot certify a human's independence.
pub(super) fn independent(d: &Definition, history: &[(String, Provider)]) -> Ipc<()> {
    if d.nodes
        .iter()
        .flat_map(|n| [n.agent, n.fallback])
        .flatten()
        .any(|a| !ROUTES.iter().any(|(supported, _, _)| *supported == a))
    {
        return Err("当前工作流不支持指定的主选或备用 Agent，请重新选择。".into());
    }
    disjoint(d, history, true)
}

// Pre-existing drafts and unsettled runs may contain a rejected fallback.
// Preserve the original reader invariants so stopping and reconciliation
// remain possible. Every new plan and dispatch uses independent() above.
pub(super) fn recorded(d: &Definition, history: &[(String, Provider)]) -> Ipc<()> {
    disjoint(d, history, false)
}

fn disjoint(d: &Definition, history: &[(String, Provider)], include_backup: bool) -> Ipc<()> {
    const PAIR: &str =
        "独立复算须使用相同的输入和前置资料。两份结果须共同交付，不能提前转交其中一份。";
    for reviewer in &d.nodes {
        if reviewer.role != Some(Role::Auditor) {
            if reviewer.blind_peer.is_some() {
                return Err(PAIR.into());
            }
            continue;
        }
        let mut parents = upstream(d, &reviewer.id);
        if let Some(id) = reviewer.blind_peer.as_deref() {
            let other = d.nodes.iter().find(|n| n.id == id).ok_or(PAIR)?;
            if other.kind != Kind::Agent
                || !matches!(other.role, None | Some(Role::Executor))
                || reviewer.goal != other.goal
                || reviewer.acceptance != other.acceptance
                || reviewer.outputs != other.outputs
                || reviewer.depends_on != other.depends_on
                || reviewer.context != other.context
                || reviewer.links != other.links
                || reviewer.project_notes != other.project_notes
                || d.nodes
                    .iter()
                    .filter(|n| n.blind_peer.as_deref() == Some(id))
                    .count()
                    != 1
            {
                return Err(PAIR.into());
            }
            let mut join = false;
            for consumer in &d.nodes {
                let left = consumer.depends_on.contains(&reviewer.id);
                let right = consumer.depends_on.contains(&other.id);
                if left != right {
                    return Err(PAIR.into());
                }
                join |= left;
            }
            if !join {
                return Err(PAIR.into());
            }
            parents.insert(&other.id);
        }
        if !d
            .nodes
            .iter()
            .any(|n| n.kind == Kind::Agent && parents.contains(n.id.as_str()))
        {
            return Err("请为复核者指定需要核验的上游 Agent 任务，或创建独立复算分支。".into());
        }
        let mut reviewers = history
            .iter()
            .filter(|(id, _)| *id == reviewer.id)
            .map(|(_, a)| *a)
            .collect::<Vec<_>>();
        reviewers.extend(reviewer.agent);
        if include_backup {
            reviewers.extend(reviewer.fallback);
        }
        if history
            .iter()
            .any(|(id, a)| parents.contains(id.as_str()) && reviewers.contains(a))
            || d.nodes.iter().any(|n| {
                parents.contains(n.id.as_str())
                    && (n.agent.is_some_and(|a| reviewers.contains(&a))
                        || include_backup && n.fallback.is_some_and(|a| reviewers.contains(&a)))
            })
        {
            return Err(
                "复核的主选和备用 Agent 均需与同伴及上游任务分开，包括备用和实际参与过的服务。"
                    .into(),
            );
        }
    }
    Ok(())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Candidate {
    agent: Provider,
    protocol: String,
    replies: u32,
    accepted: u32,
    reviewed: u32,
    failures: u32,
    active: u32,
    unknown: u32,
    mean_ms: Option<i64>,
    preferred: bool,
    blocked: Option<String>,
}

// Register only protocol identities. A vendor label does not create a
// runtime, model, account, pool or quota. Use recent settled observations
// separately from ALL unresolved turns. Never share statistics across projects.
pub(super) fn catalog(db: &Connection, project: i64) -> Result<Vec<Candidate>> {
    let mut registry = AgentRegistry::new();
    // Use the last explicit human decision for the same settled request.
    // Declines and revocations count in the denominator. Ongoing reviews,
    // transport errors and older records without a matched decision do not.
    let mut outcomes = db.prepare_cached(
        "WITH recent AS MATERIALIZED (
            SELECT flow,node,attempt,request,agent,session,outcome,started,settled
            FROM workflow_attempts WHERE project=?1 AND agent=?2 AND settled IS NOT NULL
            ORDER BY started DESC,request LIMIT 32
         ), decisions AS MATERIALIZED (
            SELECT a.*, CASE WHEN a.outcome='done' THEN (
              SELECT CASE WHEN json_extract(e.event,'$.label')=?3
                AND json_extract(e.event,'$.state')='done' AND json_extract(e.event,'$.accepted')=1
                AND length(json_extract(e.event,'$.decisionScope'))=64 THEN 1
                WHEN json_extract(e.event,'$.label') IN (?4,?5)
                AND json_extract(e.event,'$.state')='failed' THEN 0 END
              FROM workflow_events e WHERE e.flow=a.flow
                AND json_extract(e.event,'$.requestId')=a.request
                AND json_extract(e.event,'$.nodeId')=a.node
                AND json_extract(e.event,'$.attempt')=a.attempt
                AND json_extract(e.event,'$.sessionId')=a.session
                AND json_extract(e.event,'$.agent')=a.agent
                AND json_extract(e.event,'$.label') IN (?3,?4,?5)
              ORDER BY e.seq DESC LIMIT 1
            ) END AS accepted FROM recent a
         )
         SELECT count(*) FILTER(WHERE outcome='done'), count(*) FILTER(WHERE outcome='failed'),
           CAST(avg(CASE WHEN outcome='done' AND settled>=started THEN settled-started END) AS INTEGER),
           count(*) FILTER(WHERE accepted=1),count(accepted)
         FROM decisions",
    )?;
    let mut load = db.prepare_cached(
        "SELECT count(*) FILTER (WHERE outcome='running'),count(*) FILTER (WHERE outcome='unknown')
        FROM workflow_attempts WHERE project=? AND agent=? AND settled IS NULL",
    )?;
    let mut items = vec![];
    for (agent, name, protocol) in ROUTES {
        let key = serde_json::to_value(agent)?;
        let key = key.as_str().ok_or(ledger::STALE)?;
        let provider_id = ProviderId::new(key)?;
        registry.register_provider(ProviderEntity {
            id: provider_id.clone(),
            display_name: name.into(),
        })?;
        let adapter_id = AdapterId::new(protocol)?;
        registry.register_adapter(AdapterEntity {
            key: AdapterKey::new(provider_id.clone(), adapter_id.clone(), "workflow-v1")?,
            display_name: protocol.into(),
        })?;
        let id = AgentId::new(key)?;
        registry.register_agent(AgentEntity {
            id: id.clone(),
            provider_id,
            adapter_id,
            adapter_version: "workflow-v1".into(),
            display_name: name.into(),
        })?;
        let protocol = registry
            .agent(&id)
            .ok_or(ledger::STALE)?
            .adapter_id
            .as_str()
            .to_owned();
        use super::dependencies::{ACCEPTED, DECLINED, REVOKED};
        let (replies, failures, mean_ms, accepted, reviewed) = outcomes.query_row(
            params![project, key, ACCEPTED, DECLINED, REVOKED], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })?;
        let (active, unknown) =
            load.query_row(params![project, key], |r| Ok((r.get(0)?, r.get(1)?)))?;
        items.push(Candidate {
            agent,
            protocol,
            replies,
            accepted,
            reviewed,
            failures,
            active,
            unknown,
            mean_ms,
            preferred: false,
            blocked: None,
        });
    }
    Ok(items)
}

// A draft inspection has no durable ID, reservations, account reads or
// authority. Runtime availability is joined with this project-local snapshot
// by the same client filter used during explicit assignment.
pub(super) fn advise(
    db: &Connection,
    project: i64,
    definition: Definition,
) -> Result<serde_json::Value> {
    let draft = Flow::draft(project, definition)?;
    let routes = catalog(db, project)?;
    let mut tasks = Vec::new();
    for (i, n) in draft.data.definition.nodes.iter().enumerate() {
        if n.kind == Kind::Agent {
            tasks.push(json!({"nodeId":n.id, "routes":draft.candidates(i, &[], &routes)}));
        }
    }
    Ok(json!({
        "projectId":project,
        "suspended":super::interlock::open(db).is_err(),
        "projectBudget":super::budget::read(db, project)?,
        "tasks":tasks
    }))
}

impl Flow {
    pub(super) fn candidates(
        &self,
        index: usize,
        history: &[(String, Provider)],
        catalog: &[Candidate],
    ) -> Vec<Candidate> {
        let mut def = self.data.definition.clone();
        let spec = &self.data.definition.nodes[index];
        let failed = self.data.nodes[index].state == State::Failed;
        let mut options = catalog.to_vec();
        for item in &mut options {
            def.nodes[index].agent = Some(item.agent);
            item.preferred = Some(item.agent) == if failed { spec.fallback } else { spec.agent };
            item.blocked = independent(&def, history).err();
        }
        // Stable order breaks complete ties. No invented grade for a missing
        // price, model quality, context capacity or subscription window.
        options.sort_by_key(|c| {
            (
                c.blocked.is_some(),
                c.unknown > 0,
                c.active,
                !c.preferred,
                failed && Some(c.agent) == spec.agent,
                c.failures * 100 / (c.replies + c.failures).max(1),
                std::cmp::Reverse(c.replies),
                c.mean_ms.unwrap_or(i64::MAX),
            )
        });
        options
    }

    pub(super) fn assign(
        &mut self,
        db: &Connection,
        i: usize,
        agent: Provider,
        note: &str,
        evidence: &[String],
    ) -> Result<()> {
        if !note.is_empty() || !evidence.is_empty() {
            return Err(ledger::STALE.into());
        }
        let routes = self.candidates(i, &history(db, self.id)?, &catalog(db, self.project)?);
        let (rank, choice) = routes
            .iter()
            .enumerate()
            .find(|(_, c)| c.agent == agent)
            .ok_or("此服务暂不支持工作流。")?;
        if let Some(block) = &choice.blocked {
            return Err(block.clone().into());
        }
        let spec = &mut self.data.definition.nodes[i];
        let promoted = spec.fallback == Some(agent);
        if promoted {
            spec.fallback = None;
        }
        self.act(i, Action::Assign, String::new(), vec![], Some(agent))?;
        self.record(Some(i),&format!("人工{} · 本地排序第 {} · 近期回复 {}，未通过 {}，运行 {}，待核对 {}。实际费用未知，发送前复核。",if promoted {"启用备用"}else{"指定"},rank+1,choice.replies,choice.failures,choice.active,choice.unknown));
        Ok(())
    }
}
