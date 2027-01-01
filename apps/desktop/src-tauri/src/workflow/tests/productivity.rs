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
