use super::*;

fn propose(st: &Store, goal: &str) -> Result<Value> {
    send(st, json!({"op":"proposeProductivity","goal":goal}), T)
}

#[test]
fn local_plans_have_selective_inputs_products_and_a_human_gate() -> Result<()> {
    let st = fixture()?;
    for (goal, domain, expected) in [
        ("修复代码并给出回归测试", "software", json!(["diff"])),
        ("用收益率样本做金融实证", "empirical", json!(["script","dataset"])),
        ("整理文献并给出逻辑推导", "research", json!(["references","argument"])),
        ("Review an academic theorem", "research", json!(["references","argument"])),
    ] {
        let proposal = propose(&st, goal)?;
        assert_eq!(proposal["domain"], domain);
        let definition = &proposal["definition"];
        assert_eq!(definition["goal"], goal);
        let nodes = definition["nodes"].as_array().unwrap();
        assert_eq!(nodes.len(), 9);
        assert_eq!(nodes[1]["role"], "planner");
        assert_eq!(nodes[3]["role"], "executor");
        assert_eq!(nodes[3]["outputs"], expected);
        assert_eq!(nodes[5]["role"], "auditor");
        assert_eq!(nodes[7]["role"], "coordinator");
        assert_eq!(nodes[8]["kind"], "approval");
        for n in nodes.iter().filter(|n| n["kind"] == "agent") {
            assert!(n["agent"].is_null() && n.get("fallback").is_none());
            for parent in n["dependsOn"].as_array().unwrap() {
                assert!(nodes.iter().any(|p| &p["id"] == parent && p["kind"] == "human"));
            }
        }
        assert_eq!(definition["policy"]["maxAgentTurns"], 4);
        assert_eq!(definition["policy"]["delegation"], false);
        let d: Definition = serde_json::from_value(definition.clone())?;
        validation::validate(&d)?;
    }
    let risky = propose(&st, "修复代码并推送")?;
    assert_eq!(risky["definition"]["nodes"][1]["kind"], "approval");
    assert_eq!(risky["definition"]["nodes"][2]["dependsOn"], json!(["scope","permission"]));
    for goal in ["研究一下", "修复代码并写学术论文", " ", "请做点事"] {
        assert!(propose(&st, goal).is_err());
    }
    let explicit = send(&st, json!({"op":"proposeProductivity","domain":"research",
        "goal":"阅读材料，回答问题"}), T)?;
    assert_eq!(explicit["domain"], "research");
    assert!(send(&st, json!({"op":"proposeProductivity","domain":"other","goal":"goal"}),T).is_err());
    assert_eq!(send(&st, json!({"op":"list"}), T)?, json!([]));
    Ok(())
}

#[test]
fn itemized_productivity_keeps_serial_selections_and_a_single_independent_review() -> Result<()> {
    let st = fixture()?;
    let split = |goal: &str| {
        send(
            &st,
            json!({"op":"proposeProductivity","goal":goal,"splitItems":true}),
            T,
        )
    };
    let goal = "学术研究，分别并行\n1. 列出甲的前提\n2) 找出乙的反例\n3、分类丙的证据";
    let original = propose(&st, goal)?;
    assert_eq!(original["definition"]["policy"]["maxAgentTurns"], 4);
    assert!(original.get("parallelItems").is_none());
    let proposal = split(goal)?;
    assert_eq!(
        proposal["parallelItems"],
        json!(["produce-1", "produce-2", "produce-3"])
    );
    let mut d: Definition = serde_json::from_value(proposal["definition"].clone())?;
    assert_eq!(d.goal, goal);
    assert_eq!(d.policy.parallel, 1);
    assert_eq!(d.policy.max_agent_turns, 6);
    assert!(!d.policy.delegation);
    assert_eq!(d.nodes.len(), 13);
    let node = |id: &str| d.nodes.iter().find(|n| n.id == id).unwrap();
    assert_eq!(node("produce-1").depends_on, ["brief"]);
    assert_eq!(node("produce-2").depends_on, ["brief", "share-1"]);
    assert_eq!(node("produce-3").depends_on, ["brief", "share-2"]);
    assert!(node("produce-2").goal.contains("找出乙的反例"));
    assert!(!node("produce-2").goal.contains("列出甲的前提"));
    assert_eq!(node("share-3").depends_on, ["produce-3"]);
    assert_eq!(node("review").depends_on, ["share-1", "share-2", "share-3"]);
    assert_eq!(
        node("verify").depends_on,
        ["produce-1", "produce-2", "produce-3", "review"]
    );
    assert_eq!(node("deliver").depends_on, ["verify"]);
    assert_eq!(
        node("accept").depends_on,
        [
            "produce-1",
            "produce-2",
            "produce-3",
            "review",
            "verify",
            "deliver"
        ]
    );
    for n in &d.nodes {
        assert!(n.agent.is_none() && n.fallback.is_none() && n.blind_peer.is_none());
        if n.kind == model::Kind::Agent {
            assert!(n
                .depends_on
                .iter()
                .all(|id| node(id).kind == model::Kind::Human));
        }
    }
    validation::validate(&d)?;
    for n in d
        .nodes
        .iter_mut()
        .filter(|n| n.role == Some(model::Role::Executor))
    {
        n.depends_on.retain(|id| id == "brief");
    }
    d.policy.parallel = 2;
    validation::validate(&d)?;
    let mut parallel = serde_json::to_value(&d)?;
    parallel["nodes"][5]["agent"] = json!("codex");
    parallel["nodes"][9]["agent"] = json!("codex");
    assert!(send(&st, json!({"op":"advise","definition":parallel}), T).is_err());

    for (title, expect_parallel) in [
        ("金融实证，分别并行", true),
        ("并行处理，修复代码", false),
        ("学术研究，分别并行，必须按顺序", false),
        ("金融实证，分别并行，之后发布", false),
        ("学术论文", false),
    ] {
        let p = split(&format!("{title}\n- 输入甲\n- 输入乙\n- 输入丙\n- 输入丁"))?;
        assert_eq!(p.get("parallelItems").is_some(), expect_parallel);
        assert_eq!(p["definition"]["policy"]["maxAgentTurns"], 7);
        assert_eq!(p["definition"]["policy"]["parallel"], 1);
        if title.contains("发布") {
            assert_eq!(p["definition"]["nodes"][1]["kind"], "approval");
        }
    }
    for bad in [
        "代码",
        "代码\n- 只有一条",
        "软件\n1. 任务甲\n3. 任务乙",
        "软件\n- 甲\n- 乙\n- 丙\n- 丁\n- 戊",
        "软件\n- 甲\n- 甲",
        "学术\n1. 甲\n2. 乙\n3. ",
        "论文\n- 甲\n2. 乙",
    ] {
        assert!(split(bad).is_err(), "{bad}");
    }
    assert_eq!(send(&st, json!({"op":"list"}), T)?, json!([]));
    Ok(())
}

#[test]
fn advice_uses_real_budget_and_existing_independence_without_creating_a_flow() -> Result<()> {
    let st = fixture()?;
    let b = send(&st, json!({"op":"projectBudget"}), T)?;
    let limited = send(&st, json!({"op":"setBudget","stamp":b["stamp"],
        "change":{"kind":"limit","maxAgentTurns":0,"parallel":1}}), T)?;
    let mut plan = propose(&st, "做金融实证")?["definition"].take();
    plan["nodes"][3]["agent"] = json!("codex");
    let advice = send(&st, json!({"op":"advise","definition":plan}), T)?;
    assert_eq!(advice["projectBudget"], limited);
    assert_eq!(advice["projectId"], 1);
    assert_eq!(advice["suspended"], false);
    assert!(advice["projectBudget"]["blocked"].is_string());
    let tasks = advice["tasks"].as_array().unwrap();
    assert_eq!(tasks.len(), 4);
    let review = &tasks[2];
    assert_eq!(review["nodeId"], "review");
    assert!(review["routes"].as_array().unwrap().iter()
        .any(|r| r["agent"]=="codex" && r["blocked"].is_string()));
    assert!(!advice.to_string().contains("做金融实证"));
    plan["nodes"][5]["agent"] = json!("codex");
    assert!(send(&st, json!({"op":"advise","definition":plan}), T).is_err());
    assert_eq!(send(&st, json!({"op":"list"}), T)?, json!([]));
    assert_eq!(st.0.query_row("SELECT count(*) FROM workflow_attempts", [], |r| r.get::<_, i64>(0))?,0);
    Ok(())
}
