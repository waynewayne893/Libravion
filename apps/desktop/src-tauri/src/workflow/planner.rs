//! Inspectable, local fallback. It proposes a draft, never an authorization.
//! No prompt is sent to a model to obtain it.
use super::{
    model::*,
    validation::{text, validate},
};
use crate::Result;
use serde_json::{json, Value};

pub(super) fn task(id: &str, title: &str, kind: Kind, goal: &str, acceptance: &str, parents: &[&str]) -> Spec {
    Spec {
        id: id.into(),
        title: title.into(),
        kind,
        agent: None,
        role: None,
        fallback: None,
        blind_peer: None,
        outputs: vec![],
        project_notes: vec![],
        depends_on: parents.iter().map(|s| s.to_string()).collect(),
        goal: goal.into(),
        context: String::new(),
        acceptance: acceptance.into(),
        priority: 5,
        links: vec![],
    }
}

/// A minimum-disclosure review. Only the human-selected text, the
/// project goal and explicit inputs reach the reviewer. No provider grant.
pub(super) fn review(goal: String) -> Result<Value> {
    text(&goal, 2000, false)?;
    let mut produce = task("produce", "提交成果", Kind::Agent,
        "依据总目标给出可复查的结果，说明证据和限制。", "结果有依据，未验证的部分已注明。", &[]);
    produce.role = Some(Role::Executor);
    let share = task("share", "核对交接范围", Kind::Human,
        "只选取复核所需的成果原文，或手动整理摘要和证据。", "仅包含可交接的内容，无私人记录或授权。", &["produce"]);
    let mut reviewer = task("review", "独立复核交接内容", Kind::Agent,
        "按总目标核对已选内容，指出差错和独立依据。材料不足时列出缺口。", "复核结论可追溯，不代替人工验收。", &["share"]);
    reviewer.role = Some(Role::Auditor);
    let accept = task("accept", "人工最终验收", Kind::Approval,
        "对照原始成果、交接摘录和复核意见决定是否通过。", "记录结论、遗留限制和证据。", &["produce","share","review"]);
    let def = Definition {
        name: "双 Agent · 人工交接与复核".into(), goal,
        nodes: vec![produce,share,reviewer,accept],
        policy: Policy { parallel: 1, max_agent_turns: 2, max_retries: 0, ttl_minutes: 120,
            max_depth: 6, delegation: false },
    };
    validate(&def)?;
    Ok(json!({"definition":def,"reasons":[
        "选择两个不同服务。复核者需新会话，只收到总目标、直接交接内容和明确提供的资料。",
        "两轮逐次审批，不自动重试。为人工补证预留两层依赖。需要盲算时请改用独立复算分支。"
    ]}))
}

// Split only explicit, bounded lists. Normal punctuation in a single
// instruction is not a safe boundary between independently delegated jobs.
fn step(line: &str) -> Option<&str> {
    let line = line.trim();
    let after_number = line.trim_start_matches(|c: char| c.is_ascii_digit());
    let item = if line != after_number {
        after_number
            .strip_prefix(['.', ')', '、'])
            .filter(|value| !value.starts_with(|c: char| c.is_ascii_digit()))
    } else {
        line.strip_prefix("- ").or_else(|| line.strip_prefix("* "))
    }?;
    (!item.trim().is_empty()).then_some(item.trim())
}

fn steps(goal: &str) -> Vec<&str> {
    let parts: Vec<_> = goal.lines().filter_map(step).collect();
    if (2..=6).contains(&parts.len()) {
        parts
    } else {
        vec![]
    }
}

pub(super) fn propose(goal: String) -> Result<Value> {
    text(&goal, 2000, false)?;
    let lower = goal.to_lowercase();
    let has = |items: &[&str]| items.iter().any(|s| lower.contains(s));
    let engineering = has(&[
        "修复",
        "重构",
        "测试",
        "代码",
        "构建",
        "bug",
        "implement",
        "refactor",
        "commit",
        "pull request",
    ]);
    let research = has(&[
        "研究",
        "资料",
        "调研",
        "检索",
        "来源",
        "research",
        "review literature",
    ]);
    let content = has(&["撰写", "文章", "文案", "编辑", "写作", "publish", "article"]);
    let risky = has(&[
        "发布", "删除", "付款", "支付", "账号", "登录", "推送", "凭据", "账户", "deploy", "push",
        "delete", "release",
    ]);
    let listed = steps(&goal);
    // Free text (including quotes and constraints later in the goal) cannot
    // grant independence. Offer an editable alternative, never remove an
    // edge in the draft returned to old or new clients.
    let offer_parallel = !listed.is_empty()
        && lower.lines().next().is_some_and(|line| {
            line.split(['，', ',', '。', ':', '：']).any(|part| matches!(
                part.trim(), "分别并行" | "并行处理" | "并行完成" | "in parallel" | "run in parallel"
            ))
        })
        && !has(&[
            "不要并行",
            "禁止并行",
            "不并行",
            "不得并行",
            "不可并行",
            "不要同时",
            "顺序",
            "依次",
            "sequential",
            "not in parallel",
        ])
        && !engineering
        && !risky;
    let complex = !listed.is_empty()
        || engineering
        || risky
        || goal.chars().count() > 200
        || has(&[
            "然后", "分别", "再由", "并行", "审计", "复验", "分工", "audit", " then ",
        ]);
    let mut nodes = vec![];
    let mut reasons =
        vec!["本机按目标关键词和长度生成可编辑草稿，不读取文件，不访问模型。".to_string()];
    let criterion = if engineering {
        "提供具体改动、对应提交或差异、复现步骤、验证结果及未验证项。"
    } else if research {
        "列出来源、日期、证据与结论的对应关系，标明冲突和未知项。"
    } else if content {
        "给出可交付稿、目标受众和事实核查记录，引用可追溯。"
    } else {
        "给出可核验的结果、证据和仍未解决的限制。"
    };
    if complex {
        nodes.push(task(
            "scope",
            "确认范围与输入",
            Kind::Human,
            "核对目标，提供允许使用的材料、基线、边界和验收条件。",
            "确认任务范围，不在上下文中写入密钥或原始凭据。",
            &[],
        ));
        if engineering {
            nodes.push(task(
                "baseline",
                "记录项目会话概况",
                Kind::Checkpoint,
                "记录本机未归档 Codex 会话与完成轮次计数。",
                "本地工作区读取成功。",
                &["scope"],
            ));
        }
        if risky {
            nodes.push(task(
                "permission",
                "复核操作范围",
                Kind::Approval,
                "请核对外部操作与风险，工具和计费仍需各自单独授权。",
                "明确记录允许与禁止的操作。",
                &["scope"],
            ));
            reasons.push("识别到可能影响外部系统或账户的操作，增加人工复核。".into());
        }
    }
    let parents = nodes.iter().map(|n| n.id.as_str()).collect::<Vec<_>>();
    let work = task(
        "execute",
        if research {
            "整理依据与结论"
        } else if content {
            "形成初稿"
        } else {
            "执行目标"
        },
        Kind::Agent,
        &goal,
        criterion,
        &parents,
    );
    let mut results = vec![];
    if listed.is_empty() {
        nodes.push(work);
        results.push("execute".to_string());
    } else {
        let common = goal
            .lines()
            .filter(|line| step(line).is_none())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        let base = parents.into_iter().map(str::to_owned).collect::<Vec<_>>();
        for (index, step) in listed.iter().enumerate() {
            let id = format!("work-{}", index + 1);
            let mut item = task(
                &id,
                &format!(
                    "{} · {}",
                    index + 1,
                    step.chars().take(50).collect::<String>()
                ),
                Kind::Agent,
                step,
                criterion,
                &[],
            );
            item.depends_on = base.clone();
            item.context = common.clone();
            item.role = Some(Role::Executor);
            if index > 0 {
                item.depends_on.push(results[index - 1].clone());
            }
            nodes.push(item);
            results.push(id);
        }
        reasons.push(
            if offer_parallel {
                "清单提到了并行。默认保留顺序和上一步成果，请核对全部约束后决定是否移除依赖。"
            } else {
                "按清单顺序规划，避免未授权并行或同时改动同一资源。前一项结果会交给下一项。"
            }
            .into(),
        );
    }
    let mut inputs: Vec<_> = results.iter().map(String::as_str).collect();
    if complex {
        nodes.push(task(
            "review",
            "独立核对结果",
            Kind::Human,
            "请由独立复核人核验实际证据，注明身份、发现和整改结果。不可把执行者自测当作独立验收。",
            "记录复核依据、问题和剩余风险。",
            &inputs,
        ));
        inputs.push("review");
        nodes.push(task(
            "accept",
            "最终验收",
            Kind::Approval,
            "根据目标和复核记录决定是否接受结果。",
            criterion,
            &inputs,
        ));
        reasons.push("多步骤或工程目标保留明确范围、独立复核和人工验收。".into());
    } else {
        reasons.push("目标较短且未识别高风险操作，只建议一项直接执行任务。".into())
    }
    reasons.push(format!(
        "共 {} 个节点，至少 {} 轮 Agent 请求，费用和耗时未知。请手动指定 Agent，发送前再次核对。",
        nodes.len(),
        results.len()
    ));
    let def = Definition {
        name: goal
            .trim()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(60)
            .collect(),
        goal,
        nodes,
        policy: Policy {
            parallel: 1,
            max_agent_turns: results.len() as u8,
            max_retries: 0,
            ttl_minutes: 120,
            max_depth: if results.len() > 4 { 12 } else { 8 },
            delegation: false,
        },
    };
    validate(&def)?;
    let mut proposal = json!({"definition":def,"reasons":reasons});
    if offer_parallel {
        proposal["parallelItems"] = json!(results);
    }
    Ok(proposal)
}
