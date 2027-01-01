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
fn local_scene_selection_uses_domain_phrases_and_preserves_explicit_criteria() -> Result<()> {
    let st = fixture()?;
    for goal in [
        "Dispatch a parcel",
        "What value does this function return?",
        "The filter returns all rows",
        "Collect product returns",
        "Locate a patchwork blanket",
        "Review grandfathered codewords",
        "Sort financials and an academician",
    ] {
        assert!(propose(&st, goal).is_err(), "{goal}");
    }
    for (goal, scene) in [
        ("Fix a bug where dispatch returns no rows", "software"),
        ("The software returns a summary table", "software"),
        ("Compare monthly returns with the benchmark", "empirical"),
        ("核对 backtesting 的样本范围", "empirical"),
        ("Review two research papers", "research"),
        ("Check theorems and logical proofs", "research"),
        ("给解析器补充 unit tests", "software"),
    ] {
        assert_eq!(propose(&st, goal)?["domain"], scene, "{goal}");
    }
    assert!(propose(&st, "Review financial software and academic literature").is_err());
    let goal = "修复代码的空输入问题\n验收标准：空数组返回缺失值，零值仍参与计算。";
    let p = propose(&st, goal)?;
    let d = &p["definition"];
    assert_eq!(d["goal"], goal);
    let criteria = "空数组返回缺失值，零值仍参与计算。";
    for i in [3, 5, 6, 7, 8] {
        let text = d["nodes"][i]["acceptance"].as_str().unwrap();
        assert!(text.contains(criteria), "{i}");
        assert_ne!(text, criteria);
    }
    assert!(d["nodes"][3]["acceptance"]
        .as_str()
        .unwrap()
        .contains("Diff"));
    assert_eq!(d["policy"]["maxAgentTurns"], 4);
    assert_eq!(d["policy"]["delegation"], false);
    let split = "Academic research\n1. Review source A\n2. Check assumption B\nAcceptance criteria: State each premise.";
    let p = send(
        &st,
        json!({"op":"proposeProductivity","goal":split,"splitItems":true}),
        T,
    )?;
    assert_eq!(p["definition"]["nodes"].as_array().unwrap().len(), 11);
    for i in [3, 5, 7, 8, 9, 10] {
        assert!(p["definition"]["nodes"][i]["acceptance"]
            .as_str()
            .unwrap()
            .contains("State each premise."));
    }
    for invalid in [
        "软件\n验收标准：",
        "金融实证\n验收条件：甲\n验收要求：乙",
        &format!("学术论文\n验收标准：{}", "字".repeat(1000)),
    ] {
        assert!(propose(&st, invalid).is_err(), "{invalid}");
    }
    assert_eq!(send(&st, json!({"op":"list"}), T)?, json!([]));
    Ok(())
}

#[test]
fn item_criteria_follow_the_exact_worker_and_its_approval_path() -> Result<()> {
    let st = fixture()?;
    let split = |goal: &str| {
        send(
            &st,
            json!({"op":"proposeProductivity","goal":goal,"splitItems":true}),
            T,
        )
    };
    let goal = "学术研究，分别并行\n验收标准：列清资料出处\n1. 核对假设\n  本项验收：标明时间范围\n2. 寻找反例\nItem acceptance: Demonstrate the exception.\n3. 整理局限";
    let proposal = split(goal)?;
    let d: Definition = serde_json::from_value(proposal["definition"].clone())?;
    assert_eq!(d.goal, goal);
    assert_eq!(d.policy.max_agent_turns, 6);
    assert_eq!(d.policy.parallel, 1);
    assert_eq!(
        proposal["parallelItems"],
        json!(["produce-1", "produce-2", "produce-3"])
    );
    for node in &d.nodes {
        let shared = matches!(node.id.as_str(), "review" | "verify" | "deliver" | "accept");
        let first = matches!(node.id.as_str(), "produce-1" | "share-1");
        let second = matches!(node.id.as_str(), "produce-2" | "share-2");
        assert_eq!(
            node.acceptance.matches("第 1 项验收　标明时间范围").count(),
            usize::from(first || shared),
            "{}",
            node.id
        );
        assert_eq!(
            node.acceptance
                .matches("第 2 项验收　Demonstrate the exception.")
                .count(),
            usize::from(second || shared),
            "{}",
            node.id
        );
        assert_eq!(
            node.acceptance.contains("列清资料出处"),
            shared || node.id.starts_with("produce-")
        );
        assert!(!node.title.contains("验收　"));
        assert!(node.agent.is_none());
    }
    let p = split(
        "金融实证\n- 筛选样本\n本项验收条件：缺失与零分开处理\n- 核对分母\n验收要求：注明样本窗口",
    )?;
    assert_eq!(p["definition"]["policy"]["maxAgentTurns"], 5);
    assert!(p["definition"]["nodes"][3]["acceptance"]
        .as_str()
        .unwrap()
        .contains("缺失与零分开处理"));
    assert!(!p["definition"]["nodes"][5]["acceptance"]
        .as_str()
        .unwrap()
        .contains("缺失与零分开处理"));
    for bad in [
        "软件\n本项验收：悬空\n1. 甲\n2. 乙",
        "软件\n1. 甲\n本项验收：\n2. 乙",
        "软件\n1. 甲\n本项验收：甲\n本项验收标准：乙\n2. 乙",
        "软件\n1. 甲\n验收标准：全局\n本项验收：悬空\n2. 乙",
        "软件\n1. 甲\n本项验收：甲\n2. 甲\n本项验收：乙",
        &format!(
            "软件\n1. 甲\n本项验收：{}\n2. 乙\n本项验收：{}",
            "甲".repeat(500),
            "乙".repeat(500)
        ),
    ] {
        assert!(split(bad).is_err(), "{bad}");
    }
    assert!(propose(&st, goal).is_err());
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
fn itemized_parallel_reopen_joins_only_both_authorized_selections() -> Result<()> {
    let root = tempfile::Builder::new()
        .prefix("workflow-itemized-")
        .tempdir()?;
    let path = root.path().join("isolated.sqlite3");
    let st = Store::open(&path)?;
    st.0.execute_batch(
        "INSERT INTO projects VALUES(1,'Cedar');
        INSERT INTO sessions VALUES(1,1,'Plan',NULL),(2,1,'First',NULL),(3,1,'Second',NULL);
        UPDATE selection SET project=1,session=1 WHERE id=1",
    )?;
    let call = |st: &Store, cmd: Value| send(st, cmd, now_ms()?);
    let read = |st: &Store| call(st, json!({"op":"read","id":1}));
    let control = |st: &Store, f: &Value, action: &str| {
        call(st, json!({"op":"control","flow":key(f),"action":action}))
    };
    let decide = |st: &Store, f: &Value, id: &str, action: &str, text: &str| {
        call(
            st,
            json!({"op":"node","flow":key(f),"nodeId":id,"action":action,"text":text,"agent":null,"evidence":[]}),
        )
    };
    let share = |st: &Store, f: &Value, id: &str, source: &str, excerpt: &str| {
        call(
            st,
            json!({"op":"handoff","flow":key(f),"nodeId":id,"sourceId":source,"excerpt":excerpt,"evidence":[]}),
        )
    };
    let submit = |st: &Store,
                  f: &Value,
                  id: &str,
                  session: i64,
                  request: &str,
                  result: Option<&str>|
     -> Result<Value> {
        let session_id = session.to_string();
        let preview = call(
            st,
            json!({"op":"preview","flow":key(f),"nodeId":id,"sessionId":session_id,
            "target":{"runtimeId":"run","model":"offline","effort":null,"catalogEpoch":7}}),
        )?;
        let mut b = binding(f, id, &preview)?;
        if preview["reviewInputs"] == true {
            b.reviewed_inputs = Some(b.digest.clone());
        }
        reserve(st, &b, &preview, &session_id, request, now_ms()?)?;
        let prompt = preview["prompt"].as_str().unwrap();
        if id.starts_with("produce-") {
            assert!(prompt.contains("核准方案"));
            assert!(!prompt.contains("内部草稿") && !prompt.contains("内部甲"));
        }
        inject_at(st, session, request, prompt, result, now_ms()?)?;
        read(st)
    };
    let p = call(
        &st,
        json!({"op":"proposeProductivity","splitItems":true,
        "goal":"学术研究，分别并行\n1. 检查甲\n2. 检查乙"}),
    )?;
    assert_eq!(p["parallelItems"], json!(["produce-1", "produce-2"]));
    let mut d = p["definition"].clone();
    d["policy"]["parallel"] = json!(2);
    d["nodes"][5]["dependsOn"] = json!(["brief"]);
    for i in [1, 3, 5, 9] {
        d["nodes"][i]["agent"] = json!("codex");
    }
    d["nodes"][7]["agent"] = json!("antigravity");
    let budget = call(&st, json!({"op":"projectBudget"}))?;
    assert!(budget["limits"].is_null());
    let limited = call(
        &st,
        json!({"op":"setBudget","stamp":budget["stamp"],
        "change":{"kind":"limit","maxAgentTurns":5,"parallel":2}}),
    )?;
    let saved = call(&st, json!({"op":"save","prior":null,"definition":d}))?;
    assert_eq!(saved["projectBudget"], limited);
    let f = control(&st, &saved, "start")?;
    let f = decide(&st, &f, "scope", "complete", "仅合成输入")?;
    let plan = "核准方案。内部草稿";
    submit(&st, &f, "plan", 1, REQUEST, Some(plan))?;
    drop(st);
    let st = Store::open(&path)?;
    let f = control(&st, &read(&st)?, "resume")?;
    let f = decide(&st, &f, "plan", "accept", plan)?;
    let f = share(&st, &f, "brief", "plan", "核准方案")?;
    let first = "甲成立。内部甲";
    let second = "乙待核。内部乙";
    let f = submit(&st, &f, "produce-1", 2, OTHER, Some(first))?;
    let third = "c03d7ebd-07bd-4119-99bb-c8f2a538eb6a";
    assert!(submit(&st, &f, "produce-2", 2, third, None).is_err());
    let f = submit(&st, &f, "produce-2", 3, third, None)?;
    assert_eq!(f["usedAgentTurns"], 3);
    assert_eq!(f["projectBudget"]["outstanding"], 2);
    assert_eq!(f["projectBudget"]["usedAgentTurns"], 3);
    assert!(f["projectBudget"]["blocked"].is_string());
    drop(st);
    let st = Store::open(&path)?;
    let f = read(&st)?;
    assert_eq!(f["state"], "unknown");
    assert_eq!(f["nodes"][3]["state"], "submitted");
    assert_eq!(f["nodes"][5]["state"], "unknown");
    assert_eq!(f["projectBudget"]["unknown"], 1);
    assert_eq!(f["projectBudget"]["outstanding"], 1);
    assert!(control(&st, &f, "resume").is_err());
    assert!(decide(&st, &f, "produce-2", "retry", "").is_err());
    assert!(decide(&st, &f, "produce-1", "accept", first).is_err());
    drop(st);
    let st = Store::open(&path)?;
    assert_eq!(read(&st)?, f);
    st.0.execute(
        "UPDATE turns SET reply=?,state='completed',native_id='other-receipt' WHERE request_id=?",
        params![second, third],
    )?;
    let f = decide(&st, &f, "produce-2", "reconcile", "")?;
    let f = control(&st, &f, "resume")?;
    let f = decide(&st, &f, "produce-2", "accept", second)?;
    let f = share(&st, &f, "share-2", "produce-2", "乙待核")?;
    assert!(Flow::load(&st.0, 1, 1)?.message(&st, 7).is_err());
    let f = decide(&st, &f, "produce-1", "accept", first)?;
    assert!(share(&st, &f, "share-1", "produce-2", "乙待核").is_err());
    let f = share(&st, &f, "share-1", "produce-1", "甲成立")?;
    let (agent, msg) = Flow::load(&st.0, 1, 1)?.message(&st, 7)?;
    assert_eq!(agent, Provider::Antigravity);
    assert!(msg.contains("甲成立") && msg.contains("乙待核"));
    assert!(!msg.contains("内部") && !msg.contains("核准方案") && !msg.contains(third));
    assert_eq!(f["usedAgentTurns"], 3);
    assert_eq!(f["projectBudget"]["outstanding"], 0);
    assert_eq!(f["projectBudget"]["usedAgentTurns"], 3);
    assert_eq!(f["projectBudget"]["unknown"], 0);
    let counts: (i64, i64) = st.0.query_row(
        "SELECT count(*),count(DISTINCT request_id) FROM turns",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    assert_eq!(counts, (3, 3));
    let ids = [1, 3, 5].map(|i| f["nodes"][i]["requestId"].clone());
    assert_eq!(ids, [json!(REQUEST), json!(OTHER), json!(third)]);
    assert!(f["projectBudget"]["blocked"].is_null());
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
