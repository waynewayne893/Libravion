//! A closed, data-free vocabulary for replaying a collaboration structure.
//! Only ordinal references cross the project boundary. The recipient supplies
//! a new goal and decides whether to assign agents and grant any turns.
use super::{dependencies::Sources, model::*, planner, routing, validation, Host, Store};
use crate::Result;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const INVALID: &str = "请核对协作模板版本、节点关系、独立性和权限边界。";
const INCOMPLETE: &str = "仅能复用已全部验收且由一个最终人工审批汇总的协作流程。";

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Template {
    format: u8,
    version: u8,
    collaboration: Collaboration,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Collaboration {
    steps: Vec<Step>,
    policy: Boundary,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Boundary {
    parallel: u8,
    max_agent_turns: u8,
    max_retries: u8,
    ttl_minutes: u32,
    delegation: bool,
    tools: bool,
    extra_billing: bool,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Step {
    task: Task,
    depends_on: Vec<u8>,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Capability {
    PlainText,
    FreshText,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Purpose {
    Input,
    Handoff,
    Synthesis,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Task {
    Agent {
        role: Role,
        needs: Capability,
        #[serde(skip_serializing_if = "Option::is_none")]
        blind_peer: Option<u8>,
    },
    Human {
        purpose: Purpose,
    },
    Approval {},
    Checkpoint {},
}

fn boundary(parallel: u8) -> Boundary {
    Boundary {
        parallel,
        max_agent_turns: 0,
        max_retries: 0,
        ttl_minutes: 120,
        delegation: false,
        tools: false,
        extra_billing: false,
    }
}

pub(super) fn final_gate(d: &Definition) -> Result<usize> {
    if !d.nodes.iter().any(|n| n.kind == Kind::Agent) {
        return Err(INCOMPLETE.into());
    }
    d.nodes
        .iter()
        .position(|n| {
            n.kind == Kind::Approval && routing::upstream(d, &n.id).len() + 1 == d.nodes.len()
        })
        .ok_or_else(|| INCOMPLETE.into())
}

// Canonical projection. This is also the parser's check that capabilities,
// human handoffs and blind comparisons match their actual dependency graph.
pub(super) fn shape(d: &Definition) -> Result<Template> {
    validation::validate(d)?;
    final_gate(d)?;
    let index = |id: &String| -> Result<u8> {
        Ok(d.nodes
            .iter()
            .position(|n| n.id == *id)
            .ok_or(INVALID)?
            .try_into()?)
    };
    let mut steps = Vec::new();
    for n in &d.nodes {
        let depends_on = n.depends_on.iter().map(index).collect::<Result<Vec<_>>>()?;
        let task = match n.kind {
            Kind::Approval => Task::Approval {},
            Kind::Checkpoint => Task::Checkpoint {},
            Kind::Human => Task::Human {
                purpose: match depends_on.as_slice() {
                    [] => Purpose::Input,
                    [i] if d.nodes[*i as usize].kind == Kind::Agent => Purpose::Handoff,
                    _ => Purpose::Synthesis,
                },
            },
            Kind::Agent => Task::Agent {
                role: n.role.unwrap_or(Role::Executor),
                needs: if n.role == Some(Role::Auditor) || routing::paired(d, &n.id) {
                    Capability::FreshText
                } else {
                    Capability::PlainText
                },
                blind_peer: n.blind_peer.as_ref().map(index).transpose()?,
            },
        };
        steps.push(Step { task, depends_on });
    }
    Ok(Template {
        format: 1,
        version: 2,
        collaboration: Collaboration {
            steps,
            policy: boundary(d.policy.parallel),
        },
    })
}

pub(super) fn verified(
    store: &Store,
    host: Option<&Host>,
    project: i64,
    key: Ref,
    now: i64,
) -> Result<Flow> {
    let flow = Flow::current(&store.0, project, key, now)?;
    if flow.state != Status::Done {
        return Err(INCOMPLETE.into());
    }
    let gate = final_gate(&flow.data.definition)?;
    flow.verify_inputs(store, gate, Sources::Inspect(host))?;
    Ok(flow)
}

pub(super) fn capture(
    store: &Store,
    host: Option<&Host>,
    project: i64,
    key: Ref,
    now: i64,
) -> Result<Value> {
    let flow = verified(store, host, project, key, now)?;
    Ok(json!({"projectId":project, "flow":key, "template":shape(&flow.data.definition)?}))
}

fn id(i: u8) -> String {
    format!("step{}", u16::from(i) + 1)
}

fn task(step: &Step, i: u8) -> Spec {
    use Role::*;
    let (kind, title, goal, acceptance) = match step.task {
        Task::Human {
            purpose: Purpose::Input,
        } => (
            Kind::Human,
            "给定输入",
            "明确目标、允许使用的资料和限制。",
            "输入范围与使用权限可核对。",
        ),
        Task::Human {
            purpose: Purpose::Handoff,
        } => (
            Kind::Human,
            "人工交接",
            "核对已验收成果，选取必要原文或手工整理摘要及证据。",
            "只包含获准交接的内容，不含私人记录。",
        ),
        Task::Human {
            purpose: Purpose::Synthesis,
        } => (
            Kind::Human,
            "人工汇总",
            "核对直接依赖的结果、分歧和来源，整理可交付内容。",
            "说明已确认项、证据和仍待核对的问题。",
        ),
        Task::Approval {} => (
            Kind::Approval,
            "人工审批",
            "对照目标与验收标准，逐项核对输入、成果和证据。",
            "记录决定与剩余限制，拒绝时给出原因。",
        ),
        Task::Checkpoint {} => (
            Kind::Checkpoint,
            "本地快照",
            "汇总本项目的本地计数。",
            "计数来源可核对。",
        ),
        Task::Agent { role: Planner, .. } => (
            Kind::Agent,
            "制定方案",
            "依据给定输入列出目标、依赖、约束和验证步骤。",
            "方案有清晰边界和可核查的完成条件。",
        ),
        Task::Agent {
            role: Coordinator, ..
        } => (
            Kind::Agent,
            "协调任务",
            "核对已给信息，指出任务分工、前置条件和风险。",
            "责任边界与交接要求明确。",
        ),
        Task::Agent {
            role: Integrator, ..
        } => (
            Kind::Agent,
            "整合交付",
            "比对给定输入，综合已有结论，保留冲突和缺口。",
            "结论可追溯到依据，未验证项单列。",
        ),
        Task::Agent {
            role: Auditor,
            blind_peer: None,
            ..
        } => (
            Kind::Agent,
            "独立复核",
            "独立核对交接内容，给出依据、反例和缺失信息。",
            "复核可重现，明确尚未验证的部分。",
        ),
        // Blind peers must receive exactly the same task and criteria.
        Task::Agent { .. } => (
            Kind::Agent,
            "提交成果",
            "仅依据本次目标与明确提供的输入，给出结果、证据和限制。",
            "成果可独立核对，未验证项单列。",
        ),
    };
    let mut spec = planner::task(
        &id(i),
        &format!("{} · {title}", i + 1),
        kind,
        goal,
        acceptance,
        &[],
    );
    spec.depends_on = step.depends_on.iter().copied().map(id).collect();
    if let Task::Agent {
        role, blind_peer, ..
    } = step.task
    {
        spec.role = Some(role);
        spec.blind_peer = blind_peer.map(id);
    }
    spec
}

impl Template {
    pub(super) fn draft(&self, goal: String) -> Result<Definition> {
        validation::text(&goal, 2000, false)?;
        let c = &self.collaboration;
        if self.format != 1
            || self.version != 2
            || !(2..=32).contains(&c.steps.len())
            || c.steps.iter().any(|s| s.depends_on.len() >= c.steps.len())
            || c.policy != boundary(c.policy.parallel)
        {
            return Err(INVALID.into());
        }
        let nodes = c
            .steps
            .iter()
            .enumerate()
            .map(|(i, s)| task(s, i as u8))
            .collect();
        let def = Definition {
            name: "星座协作".into(),
            goal,
            nodes,
            policy: Policy {
                parallel: c.policy.parallel,
                max_agent_turns: 0,
                max_retries: 0,
                ttl_minutes: c.policy.ttl_minutes,
                max_depth: 16,
                delegation: false,
            },
        };
        if shape(&def)? != *self {
            return Err(INVALID.into());
        }
        Ok(def)
    }

    pub(super) fn propose(&self, project: i64, goal: String) -> Result<Value> {
        let def = self.draft(goal)?;
        Ok(json!({"projectId":project, "definition":def, "reasons":[
            "从协作模板 v2 新建。项目目标由本次输入提供，请逐项核对任务与验收标准。",
            "没有带入原项目内容、指派、会话或权限。Agent 预算为零，需人工选择服务与轮次。"
        ]}))
    }
}
