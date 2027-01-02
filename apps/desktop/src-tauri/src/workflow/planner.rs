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

fn external(lower: &str) -> bool {
    [
        "发布", "删除", "付款", "支付", "账号", "登录", "推送", "凭据", "账户", "deploy", "push",
        "delete", "release",
    ].iter().any(|word| lower.contains(word))
}

#[derive(Clone, Copy, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Domain {
    Software,
    Empirical,
    Research,
}

// English identifiers and partial words are weak signals. In particular,
// "dispatch" is not a patch and "returns" is also an ordinary verb.
fn subject_term(goal: &str, term: &str) -> bool {
    if !term.is_ascii() {
        return goal.contains(term);
    }
    let word = |ch: char| ch.is_ascii_alphanumeric() || ch == '_';
    goal.match_indices(term)
        .any(|(i, _)| !goal[..i].ends_with(word) && !goal[i + term.len()..].starts_with(word))
}

impl Domain {
    // Match explicit subject terms, not generic words like "test" or
    // "result". A mixed brief needs a choice, not a guessed discipline.
    fn recognize(goal: &str) -> Result<Self> {
        let groups: [(Self, &[&str]); 3] = [
            (
                Self::Software,
                &[
                    "软件",
                    "代码",
                    "缺陷",
                    "修复",
                    "重构",
                    "回归测试",
                    "补丁",
                    "software",
                    "bug fix",
                    "fix a bug",
                    "fix bug",
                    "refactor",
                    "refactoring",
                    "patch",
                    "patches",
                    "pull request",
                    "pull requests",
                    "unit test",
                    "unit tests",
                ],
            ),
            (
                Self::Empirical,
                &[
                    "实证",
                    "金融",
                    "收益率",
                    "回测",
                    "面板数据",
                    "样本数据",
                    "empirical",
                    "financial",
                    "backtest",
                    "backtesting",
                    "panel data",
                    "stock returns",
                    "portfolio returns",
                    "excess returns",
                    "monthly returns",
                    "daily returns",
                    "asset returns",
                ],
            ),
            (
                Self::Research,
                &[
                    "学术",
                    "文献",
                    "论文",
                    "命题",
                    "逻辑推导",
                    "数学推导",
                    "literature",
                    "theorem",
                    "theorems",
                    "research question",
                    "research paper",
                    "research papers",
                    "academic",
                    "logical proof",
                    "logical proofs",
                ],
            ),
        ];
        let mut matches = groups
            .into_iter()
            .filter(|(_, keys)| keys.iter().any(|key| subject_term(goal, key)));
        match (matches.next(), matches.next()) {
            (Some((only, _)), None) => Ok(only),
            _ => Err("无法唯一判断场景。请选择软件研发、金融实证或学术研究，也可手动新建。".into()),
        }
    }
}

// Only a standalone, deliberately labelled line is a shared criterion.
// It remains part of the original goal, not permission or a run result.
fn criterion_line(line: &str) -> Option<&str> {
    let (label, value) = line.split_once([':', '：'])?;
    let name = label.trim();
    (matches!(name, "验收标准" | "验收条件" | "验收要求")
        || name.eq_ignore_ascii_case("acceptance criteria"))
    .then_some(value.trim())
}

struct DeliveryItem<'a> {
    title: &'a str,
    criterion: Option<&'a str>,
}

fn item_criterion(line: &str) -> Option<&str> {
    let (label, value) = line.split_once([':', '：'])?;
    let name = label.trim();
    (matches!(
        name,
        "本项验收" | "本项验收标准" | "本项验收条件" | "本项验收要求"
    ) || name.eq_ignore_ascii_case("item acceptance")
        || name.eq_ignore_ascii_case("item acceptance criteria"))
    .then_some(value.trim())
}

fn append_criterion(node: &mut Spec, value: &str) -> Result<()> {
    node.acceptance.push('\n');
    node.acceptance.push_str(value);
    if node.acceptance.chars().count() > 1000 {
        return Err(format!(
            "「{}」的验收要求合计超过 1000 字，请精简后重试，或手动建稿。",
            node.title
        )
        .into());
    }
    Ok(())
}

/// A local draft for an artifact-producing task. All provider-to-provider
/// edges go through an explicit Human selection. The final gate can inspect
/// all original work, while the coordinator sees only verified material.
pub(super) fn productivity(goal: String, domain: Option<Domain>, split_items: bool) -> Result<Value> {
    use Output::*;
    text(&goal, 2000, false)?;
    let lower = goal.to_lowercase();
    let domain = match domain {
        Some(d) => d,
        None => Domain::recognize(&lower)?,
    };
    let (name, input, question, work, expected, review, verify, delivery) = match domain {
        Domain::Software => (
            "软件研发", "提供允许使用的需求、基线与复现条件，标明可修改范围。",
            "分析需求，列出最小改动、边界用例和测试步骤。",
            "按核定范围实现修改，给出可应用的 Diff、变更位置与复现步骤。",
            vec![Diff], "独立检查差异、回归风险与反例，区分已运行和建议执行的测试。",
            "对照原始代码应用差异并运行测试。核对退出状态、变更范围及未覆盖行为。",
            "交付 Diff、基线、验证记录和回滚方法。"),
        Domain::Empirical => (
            "金融实证", "核对数据来源、期间、单位、缺失值和使用权限，只提供允许共享的输入。",
            "定义样本、变量、计算口径和检验方案，列出可能偏差。",
            "编写可复算脚本，报告样本筛选与结果表。缺失值不补零，不外推到其他样本。",
            vec![Script, Dataset], "独立复算关键统计量，检查分母、时间顺序、缺失值和结论边界。",
            "在隔离数据上执行脚本，对照独立复算，核对行数、数值和结果文件。",
            "交付脚本、结果文件、统计口径、证据类型和局限。"),
        Domain::Research => (
            "学术研究", "核对资料出处、可引用片段与研究范围，保留待验证项。",
            "整理资料，提炼可检验的研究问题、假设和论证标准。",
            "逐步给出数学或逻辑推导，注明引文、前提及没有证明的部分。",
            vec![References, Argument], "独立复核每一步推导，寻找反例、遗漏的条件与来源错误。",
            "核对原始资料、推导和反例，明确局部验证与一般结论的边界。",
            "交付研究成果、出处、推导、复核记录与开放问题。"),
    };
    let mut nodes = vec![task("scope", "确认范围与输入", Kind::Human, input,
        "仅限已核准材料，确认目标、边界、基线和交付位置。", &[])];
    let risky = external(&lower);
    if risky {
        nodes.push(task("permission", "确认外部操作边界", Kind::Approval,
            "列出不得执行的操作，涉及账户、费用或发布时另行审批。",
            "仅批准规划范围。此决定不授予任何外部权限。", &["scope"]));
    }
    let mut plan = task("plan", "制定方案", Kind::Agent, question,
        "列出可复现的步骤、输入和预期结果，标出未知项。",
        if risky { &["scope", "permission"] } else { &["scope"] });
    plan.role = Some(Role::Planner);
    plan.outputs = vec![Plan];
    let select = task("brief", "核定执行输入", Kind::Human,
        "选取方案原文，或只整理执行者需要的要求和引用。",
        "确认执行范围，不带入未授权材料。", &["plan"]);
    let mut produce = task("produce", "完成核心任务", Kind::Agent, work,
        delivery, &["brief"]);
    produce.role = Some(Role::Executor);
    produce.outputs = expected;
    let share = task("share", "核对复核材料", Kind::Human,
        "只交接复核所需的原文、文件引用和验收要求，检查敏感信息。",
        "摘录与本次交付一致，可独立核验。", &["produce"]);
    let mut audit = task("review", "独立复核", Kind::Agent, review,
        "列出独立证据、具体差异和仍需补充的材料。", &["share"]);
    audit.role = Some(Role::Auditor);
    audit.outputs = vec![Verification];
    let mut check = task("verify", "验证实际产物", Kind::Human, verify,
        "记录实际操作、证据、差异和限制。只整理可提供给协调者的内容。", &["produce", "review"]);
    check.outputs = vec![Verification];
    let mut summarize = task("deliver", "汇总交付说明", Kind::Agent,
        "根据已核对的事实整理交付清单，标记仍需人工确认的内容。不得声称已运行未执行的操作。",
        delivery, &["verify"]);
    summarize.role = Some(Role::Coordinator);
    summarize.outputs = vec![Report];
    let mut gate = task("accept", "人工最终验收", Kind::Approval,
        "逐项对照原始成果、独立复核意见和可打开的交付物。证据不足时驳回并说明原因。",
        delivery, &["produce", "review", "verify", "deliver"]);
    nodes.extend([plan, select]);
    let mut reasons = vec![
        format!("本地规则识别或采用了「{name}」场景。请校订计划。未访问模型和文件。"),
        "每个 Agent 都会收到总目标。其他成果先由你核对摘录。复核者须使用不同于上游的新会话与服务。"
            .to_string(),
    ];
    let tailored = goal.lines().any(|line| item_criterion(line).is_some());
    if tailored && !split_items {
        return Err("请勾选「按清单逐项交付」，将本项验收要求写在对应任务的下一行，或改为手动建稿。".into());
    }
    let mut criteria = goal.lines().filter_map(criterion_line);
    if let Some(requirement) = criteria.next() {
        if requirement.is_empty() || criteria.next().is_some() {
            return Err(
                "请把共同验收标准写成一条非空的独立行。每项特有的要求可在草稿中调整。".into(),
            );
        }
        for node in [
            &mut produce,
            &mut audit,
            &mut check,
            &mut summarize,
            &mut gate,
        ] {
            append_criterion(node, &format!("共同验收要求　{requirement}"))?;
        }
        reasons.push("已把共同验收要求写入执行、独立复核、产物验证、汇总与最终审批。可逐项修改，原目标仍会发送给所有 Agent。".into());
    }
    let mut parallel_items = None;
    let turns = if split_items {
        let items = delivery_items(&goal)?;
        let mut producers = Vec::new();
        let mut shares: Vec<String> = Vec::new();
        for (i, entry) in items.iter().enumerate() {
            let item = entry.title;
            let number = i + 1;
            let mut worker = produce.clone();
            worker.id = format!("produce-{number}");
            worker.title = format!("{number} · {}", item.chars().take(50).collect::<String>());
            worker.goal = format!("本项交付要求为「{item}」。\n{work}");
            if let Some(previous) = shares.last() {
                worker.depends_on.push(previous.clone());
            }
            let mut selection = share.clone();
            selection.id = format!("share-{number}");
            selection.title = format!("核对第 {number} 项的交接材料");
            selection.depends_on = vec![worker.id.clone()];
            selection.goal = "只选取可同时交给直接下游执行者和复核者的材料，核对接收范围。".into();
            if let Some(requirement) = entry.criterion {
                let value = format!("第 {number} 项验收　{requirement}");
                for target in [
                    &mut worker, &mut selection, &mut audit, &mut check, &mut summarize, &mut gate,
                ] {
                    append_criterion(target, &value)?;
                }
            }
            producers.push(worker.id.clone());
            shares.push(selection.id.clone());
            nodes.extend([worker, selection]);
        }
        if tailored {
            reasons.push("各项验收要求已写入对应执行、交接与后续核验节点。编辑后请核对各处要求。总目标仍会发给所有 Agent。".into());
        }
        audit.depends_on = shares;
        check.depends_on = producers.clone();
        check.depends_on.push(audit.id.clone());
        gate.depends_on = check.depends_on.clone();
        gate.depends_on
            .extend([check.id.clone(), summarize.id.clone()]);
        if !risky
            && !matches!(domain, Domain::Software)
            && !engineering_goal(&lower)
            && parallel_intent(&lower)
            && ![
                "上一步",
                "前一项",
                "第一项",
                "依赖",
                "完成后",
                "previous",
                "depends on",
                "step 1",
            ]
            .iter()
            .any(|word| lower.contains(word))
        {
            parallel_items = Some(producers);
        }
        reasons.push(format!("逐项拆为 {} 项，默认按顺序执行。每项交接会发给独立复核者，串行时也发给下一项执行者。所有原件留待人工核对。", items.len()));
        items.len() as u8 + 3
    } else {
        nodes.extend([produce, share]);
        4
    };
    nodes.extend([audit, check, summarize, gate]);
    let definition = Definition {
        name: format!("{name} · 独立复核与交付"),
        goal,
        nodes,
        policy: Policy {
            parallel: 1,
            max_agent_turns: turns,
            max_retries: 1,
            ttl_minutes: 240,
            max_depth: if split_items { 16 } else { 14 },
            delegation: false,
        },
    };
    validate(&definition)?;
    reasons.push(format!(
        "共 {turns} 个 Agent 节点，逐轮确认。自动重发关闭，未额外预留轮次。重试会占用原总预算。"
    ));
    let mut proposal = json!({"definition":definition, "domain":domain, "reasons":reasons});
    if let Some(ids) = parallel_items {
        proposal["parallelItems"] = json!(ids);
    }
    Ok(proposal)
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

// Only expand an explicitly requested, complete list. At four items the
// longest chain (including a permission node) already uses all 16 layers.
fn delivery_items(goal: &str) -> Result<Vec<DeliveryItem<'_>>> {
    const ERROR: &str = "请用连续编号或同一种项目符号逐行列出 2 至 4 项不同的交付任务。共同要求放在清单之前，也可取消逐项拆分。";
    const MISPLACED: &str = "本项验收须紧跟对应的清单任务，每项最多填写一条非空要求。";
    let mut items: Vec<DeliveryItem<'_>> = Vec::new();
    let mut style = None;
    let mut after_item = false;
    for line in goal.lines().map(str::trim).filter(|line| !line.is_empty()) {
        if criterion_line(line).is_some() {
            after_item = false;
            continue;
        }
        if let Some(value) = item_criterion(line) {
            if !after_item || value.is_empty() {
                return Err(MISPLACED.into());
            }
            items.last_mut().ok_or(MISPLACED)?.criterion = Some(value);
            after_item = false;
            continue;
        }
        let digits = line.bytes().take_while(u8::is_ascii_digit).count();
        let marker = line[digits..].starts_with(['.', ')', '、']) && digits > 0;
        let bullet = line.starts_with(['-', '*']);
        if !marker && !bullet && items.is_empty() {
            continue;
        }
        let item = step(line).ok_or(ERROR)?;
        let kind = if marker { b'1' } else { line.as_bytes()[0] };
        if style.replace(kind).is_some_and(|previous| previous != kind)
            || (marker && line[..digits] != (items.len() + 1).to_string())
            || items.iter().any(|entry| entry.title == item)
            || items.len() == 4
        {
            return Err(ERROR.into());
        }
        items.push(DeliveryItem {
            title: item,
            criterion: None,
        });
        after_item = true;
    }
    if items.len() < 2 {
        return Err(ERROR.into());
    }
    Ok(items)
}

fn engineering_goal(lower: &str) -> bool {
    [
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
    ]
    .iter()
    .any(|key| lower.contains(key))
}

fn parallel_intent(lower: &str) -> bool {
    // Free text (including quotes and constraints later in the goal) cannot
    // grant independence. Offer an editable alternative, never remove an
    // edge in the draft returned to old or new clients.
    lower.lines().next().is_some_and(|line| {
        line.split(['，', ',', '。', ':', '：']).any(|part| {
            matches!(
                part.trim(),
                "分别并行" | "并行处理" | "并行完成" | "in parallel" | "run in parallel"
            )
        })
    }) && ![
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
    ]
    .iter()
    .any(|term| lower.contains(term))
}

pub(super) fn propose(goal: String) -> Result<Value> {
    text(&goal, 2000, false)?;
    let lower = goal.to_lowercase();
    let has = |items: &[&str]| items.iter().any(|s| lower.contains(s));
    let engineering = engineering_goal(&lower);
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
    let risky = external(&lower);
    let listed = steps(&goal);
    let offer_parallel = !listed.is_empty() && !engineering && !risky && parallel_intent(&lower);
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

/// Deterministic open-coordination import: accepts either raw JSON or a
/// Markdown document containing a single fenced ```json block, parses strictly
/// into `Definition` (`deny_unknown_fields`), and validates via the existing
/// Rust Core `validation::validate()` gate. Never auto-starts or calls an LLM.
pub(super) fn import_plan(payload: String) -> Result<Value> {
    if payload.trim().is_empty() || payload.len() > 65_536 {
        return Err("导入方案须为 1..=65536 字节的 JSON 或 Markdown（含 ```json 代码块）。".into());
    }
    let (json_text, source) = extract_json_fence(&payload)?;
    let def: Definition = serde_json::from_str(json_text)
        .map_err(|e| format!("方案 JSON 格式不符合 System Definition 约束：{e}"))?;
    validate(&def)?;
    Ok(json!({
        "definition": def,
        "status": "draft",
        "autoStart": false,
        "source": source,
        "reasons": [
            "已通过本地 Rust Core 校验并生成草稿方案，未调用任何模型。",
            "请在 Universe 确认节点、依赖与 Agent 分配后再手动启动。"
        ]
    }))
}

fn extract_json_fence(input: &str) -> Result<(&str, &'static str)> {
    let trimmed = input.trim();
    if trimmed.starts_with('{') {
        return Ok((trimmed, "json"));
    }
    let Some(start_marker) = trimmed.find("```json") else {
        return Err("未找到 JSON 对象或 ```json 代码块，已拒绝导入。".into());
    };
    let after_marker = &trimmed[start_marker + "```json".len()..];
    let after_newline = after_marker
        .strip_prefix("\r\n")
        .or_else(|| after_marker.strip_prefix('\n'))
        .ok_or("Markdown ```json 代码块后需换行。")?;
    let Some(end_offset) = after_newline.find("```") else {
        return Err("Markdown ```json 代码块未闭合，已拒绝导入。".into());
    };
    let body = after_newline[..end_offset].trim();
    if after_newline[end_offset + 3..].contains("```json") {
        return Err("仅支持单个 ```json 代码块，请先合并为唯一方案。".into());
    }
    if !body.starts_with('{') {
        return Err("Markdown ```json 代码块内容必须是 JSON 对象。".into());
    }
    Ok((body, "markdown"))
}

#[cfg(test)]
mod import_tests {
    use super::*;

    fn sample_json() -> String {
        json!({
            "name": "测试导入方案",
            "goal": "验证无模型调用的确定性方案导入",
            "nodes": [
                {
                    "id": "plan",
                    "title": "梳理任务",
                    "kind": "agent",
                    "agent": null,
                    "dependsOn": [],
                    "goal": "整理结构",
                    "context": "",
                    "acceptance": "无遗漏",
                    "priority": 5,
                    "links": []
                },
                {
                    "id": "accept",
                    "title": "人工验收",
                    "kind": "approval",
                    "agent": null,
                    "dependsOn": ["plan"],
                    "goal": "确认草稿",
                    "context": "",
                    "acceptance": "Human 确认",
                    "priority": 5,
                    "links": []
                }
            ],
            "policy": {
                "parallel": 1,
                "maxAgentTurns": 1,
                "maxRetries": 0,
                "ttlMinutes": 60,
                "maxDepth": 4,
                "delegation": false
            }
        }).to_string()
    }

    #[test]
    fn import_plan_accepts_raw_json_and_markdown_fence_as_draft_only() {
        let raw = import_plan(sample_json()).unwrap();
        assert_eq!(raw["status"], "draft");
        assert_eq!(raw["autoStart"], false);
        assert_eq!(raw["source"], "json");

        let md = format!("# 外部协调方案\n\n```json\n{}\n```\n", sample_json());
        let parsed = import_plan(md).unwrap();
        assert_eq!(parsed["status"], "draft");
        assert_eq!(parsed["autoStart"], false);
        assert_eq!(parsed["source"], "markdown");
        assert_eq!(parsed["definition"], raw["definition"]);
    }

    #[test]
    fn import_plan_rejects_unknown_fields_cycles_and_multiple_fences() {
        let with_autostart = sample_json().replace("\"delegation\":false", "\"delegation\":false,\"autoStart\":true");
        assert!(import_plan(with_autostart).is_err());

        let cyclic = sample_json().replace("\"dependsOn\":[]", "\"dependsOn\":[\"accept\"]");
        assert!(import_plan(cyclic).is_err());

        let two_fences = format!("```json\n{}\n```\n```json\n{}\n```", sample_json(), sample_json());
        assert!(import_plan(two_fences).is_err());

        assert!(import_plan("plain text without json".into()).is_err());
    }
}
