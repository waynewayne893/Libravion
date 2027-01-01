use super::*;

fn assign(st: &Store, flow: &Value, node: &str, agent: &str) -> Result<Value> {
    send(
        st,
        json!({"op":"node","action":"assign","nodeId":node,"flow":key(flow),"agent":agent,"text":"","evidence":[]}),
        T + 300,
    )
}

fn finish(st: &Store, flow: &Value, answer: Option<&str>) -> Result<Value> {
    let p = dispatch_first(st, flow)?;
    if answer.is_some() {
        inject(st, 1, REQUEST, p["prompt"].as_str().unwrap(), answer)?;
    }
    let mut f = Flow::load(&st.0, 1, flow["id"].as_i64().unwrap())?;
    f.settle(&st.0, None, 0, T + 300, answer.is_none())?;
    f.advance(&st.0)?;
    f.save(&st.0, T + 300)?;
    let view = f.view(&st.0)?;
    if let Some(text) = answer {
        return act(st, &view, "task", "accept", text);
    }
    Ok(view)
}

#[test]
fn audit_role_rejects_both_current_and_historical_contributors() -> Result<()> {
    let st = fixture()?;
    let mut review = spec("audit", "agent", &["report"]);
    review["role"] = json!("auditor");
    let mut first = spec("task", "agent", &[]);
    first["fallback"] = json!("deepseek-harness");
    let mut d = graph(vec![first, spec("report", "human", &["task"]), review]);
    assert!(save(&st, d.clone()).is_err());
    d["nodes"][2]["agent"] = Value::Null;
    let f = control(&st, &save(&st, d)?, "start")?;
    let f = finish(&st, &f, None)?;
    let choice = &f["nodes"][0]["routes"][0];
    assert_eq!(choice["agent"], "deepseek-harness");
    assert_eq!(choice["preferred"], true);
    let f = assign(&st, &f, "task", "deepseek-harness")?;
    assert_eq!(f["usedAgentTurns"], 1);
    assert_eq!(f["state"], "failed");
    assert!(f["events"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["label"].as_str().unwrap().contains("启用备用")));
    assert!(assign(&st, &f, "audit", "codex").is_err());
    assert!(assign(&st, &f, "audit", "deepseek-harness").is_err());
    let f = assign(&st, &f, "audit", "antigravity")?;
    assert!(assign(&st, &f, "task", "antigravity").is_err());
    assert!(assign(&st, &f, "audit", "cursor").is_err());
    assert_eq!(read(&st, &f)?["usedAgentTurns"], 1);
    Ok(())
}

#[test]
fn taking_one_job_keeps_the_completed_planner_and_the_independent_reviewer() -> Result<()> {
    let st = fixture()?;
    let mut plan = spec("task", "agent", &[]);
    plan["role"] = json!("planner");
    let mut audit = spec("audit", "agent", &["share"]);
    audit["role"] = json!("auditor");
    audit["agent"] = Value::Null;
    let f = start(
        &st,
        vec![
            plan,
            spec("produce", "agent", &["task"]),
            spec("share", "human", &["produce"]),
            audit,
            spec("gate", "approval", &["audit", "produce"]),
        ],
    )?;
    assert!(f["nodes"][0].get("canTakeOver").is_none());
    let ready = finish(&st, &f, Some("scope only"))?;
    assert_eq!(ready["nodes"][1]["canTakeOver"], true);
    let held = send(
        &st,
        json!({"op":"takeOver","flow":key(&ready),"nodeId":"produce"}),
        T + 300,
    )?;
    let active = control(&st, &held, "resume")?;
    assert_eq!(active["nodes"][0], ready["nodes"][0]);
    assert_eq!(
        active["definition"]["nodes"][2]["dependsOn"],
        json!(["produce"])
    );
    let work = act(&st, &active, "produce", "complete", "private manual work")?;
    let review = act(&st, &work, "share", "complete", "selected facts")?;
    assert!(assign(&st, &review, "audit", "codex").is_err());
    let routed = assign(&st, &review, "audit", "antigravity")?;
    assert!(routed["nodes"][3].get("canTakeOver").is_none());
    assert!(act(&st, &routed, "gate", "approve", "").is_err());
    let current = Flow::load(&st.0, 1, routed["id"].as_i64().unwrap())?;
    let (_, prompt) = current.render_message(&st, 3)?;
    assert!(prompt.contains("selected facts") && !prompt.contains("private manual work"));
    let actual = read(&st, &routed)?;
    assert_eq!(actual["nodes"][0], ready["nodes"][0]);
    assert_eq!(actual["usedAgentTurns"], 1);
    Ok(())
}

#[test]
fn paired_computation_requires_equal_sources_and_never_discloses_the_peer() -> Result<()> {
    let st = fixture()?;
    let first = spec("task", "agent", &[]);
    let mut independent = first.clone();
    independent["id"] = json!("blind");
    independent["agent"] = json!("antigravity");
    independent["role"] = json!("auditor");
    independent["blindPeer"] = json!("task");
    let d = graph(vec![
        first,
        independent,
        spec("judge", "approval", &["task", "blind"]),
    ]);
    for (i, k, v) in [
        (1, "dependsOn", json!(["task"])),
        (0, "context", json!("risk")),
        (1, "agent", json!("codex")),
        (2, "dependsOn", json!(["task"])),
        (1, "blindPeer", json!("blind")),
        (0, "role", json!("coordinator")),
        (1, "links", json!([])),
    ] {
        let mut bad = d.clone();
        bad["nodes"][i][k] = v;
        assert!(save(&st, bad).is_err(), "{k}");
    }
    let f = control(&st, &save(&st, d.clone())?, "start")?;
    assert!(act(&st, &f, "task", "correct", "leak").is_err());
    let first = preview(&st, &f, "task", "1")?;
    let f = finish(&st, &f, Some("private answer of first participant"))?;
    assert!(act(&st, &f, "judge", "approve", "").is_err());
    let next = Flow::load(&st.0, 1, 1)?;
    let (_, blind) = next.message(&st, 1)?;
    assert_eq!(first["prompt"], blind);
    assert!(!blind.contains("private answer") && !blind.contains("antigravity"));
    assert_eq!(f["nodes"][2]["state"], "blocked");
    let mut d = d;
    d["nodes"][0]["agent"] = json!("antigravity");
    d["nodes"][1]["agent"] = json!("codex");
    let r = control(&st, &save(&st, d)?, "start")?;
    assert!(preview(&st, &r, "blind", "1").is_err());
    assert!(preview(&st, &r, "blind", "2").is_ok());
    Ok(())
}

#[test]
fn rework_invalidates_downstream_approvals_without_releasing_turns_or_resending() -> Result<()> {
    for budget in [1, 2] {
        let st = fixture()?;
        let mut d = graph(vec![
            spec("task", "agent", &[]),
            spec("review", "human", &["task"]),
            spec("sign", "approval", &["review"]),
            spec("judge", "approval", &["sign"]),
        ]);
        d["policy"]["maxAgentTurns"] = json!(budget);
        let f = control(&st, &save(&st, d)?, "start")?;
        let f = finish(&st, &f, Some("old version"))?;
        let f = act(&st, &f, "review", "complete", "Reviewed")?;
        let f = act(&st, &f, "sign", "approve", "Old approval")?;
        let f = act(&st, &f, "judge", "reject", "Correct deliverable")?;
        if budget == 1 {
            assert!(act(&st, &f, "judge", "rework", "task").is_err());
            continue;
        }
        let r = act(&st, &f, "judge", "rework", "task")?;
        assert_eq!(r["state"], "paused");
        assert_eq!(r["usedAgentTurns"], 1);
        assert!(r["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .all(|n| n["result"] == "" && n["attempt"] == 1 && n["requestId"].is_null()));
        assert!(r["events"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["result"] == "Old approval"));
        let r = control(&st, &r, "resume")?;
        assert_eq!(r["nodes"][3]["state"], "blocked");
        let p = preview(&st, &r, "task", "2")?;
        assert!(reserve(&st, &binding(&r, "task", &p)?, &p, "2", REQUEST, T + 300).is_err());
        reserve(&st, &binding(&r, "task", &p)?, &p, "2", OTHER, T + 300)?;
        assert_eq!(read(&st, &r)?["usedAgentTurns"], 2);
    }
    Ok(())
}

#[test]
fn agent_decisions_require_the_reviewed_scope_or_an_exact_legacy_submission() -> Result<()> {
    for (damage, expected) in [
        ("UPDATE workflow_events SET event=json_remove(event,'$.decisionScope') \
          WHERE json_extract(event,'$.accepted')=1", "stopped"),
        ("UPDATE workflow_events SET event=json_set(event,'$.decisionScope','unrelated') \
          WHERE json_extract(event,'$.accepted')=1", "stopped"),
        ("UPDATE workflow_events SET event=json_remove(event,'$.decisionScope')", "done"),
        ("UPDATE workflow_events SET event=json_remove(event,'$.decisionScope'); \
          UPDATE workflows SET snapshot=json_set(snapshot,'$.definition.goal','replaced')", "stopped"),
    ] {
        let st = fixture()?;
        let f = start(&st, vec![spec("task", "agent", &[])])?;
        let accepted = finish(&st, &f, Some("verified sample"))?;
        st.0.execute_batch(damage)?;
        let current = read(&st, &accepted)?;
        assert_eq!(current["state"], expected, "{damage}");
        assert_eq!(current["nodes"][0]["result"], "verified sample");
        assert_eq!(current["usedAgentTurns"], 1);
    }
    Ok(())
}

#[test]
fn accepted_agent_decision_cannot_move_to_a_different_goal_or_criterion() -> Result<()> {
    for path in ["goal", "nodes[0].acceptance", "nodes[0].context", "nodes[0].links[0]"] {
        let st = fixture()?;
        let f = start(&st, vec![spec("task", "agent", &[])])?;
        let accepted = finish(&st, &f, Some("样本数为 42。"))?;
        assert_eq!(read(&st, &accepted)?["state"], "done");
        let value = if path.ends_with("links[0]") { "worktree:another" } else { "changed" };
        st.0.execute(
            "UPDATE workflows SET snapshot=json_set(snapshot,?1,?2)",
            params![format!("$.definition.{path}"), value],
        )?;
        let after = read(&st, &accepted)?;
        assert_eq!(after["state"], "stopped", "{path}");
        assert_eq!(after["nodes"][0]["result"], "样本数为 42。");
        assert_eq!(after["usedAgentTurns"], 1);
        assert_eq!(read(&st, &after)?["revision"], after["revision"]);
    }
    Ok(())
}

#[test]
fn accepted_agent_proposal_is_rechecked_before_adding_another_task() -> Result<()> {
    let answer = r#"{"task":{"title":"核对","goal":"重算数值","acceptance":"提供证据"}}"#;
    let st = fixture()?;
    let mut d = graph(vec![
        spec("task", "agent", &[]),
        spec("review", "approval", &["task"]),
    ]);
    d["policy"]["delegation"] = json!(true);
    d["nodes"][0]["role"] = json!("planner");
    let f = control(&st, &save(&st, d)?, "start")?;
    let f = finish(&st, &f, Some(answer))?;
    let digest = &f["nodes"][0]["proposals"][0]["digest"];
    assert!(digest.is_string());
    let cmd = json!({"op":"delegate","flow":key(&f),"parent":"task","before":"review","digest":digest});
    st.0.execute("UPDATE turns SET reply='withdrawn' WHERE request_id=?", [REQUEST])?;
    assert!(send(&st, cmd.clone(), T + 300).is_err());
    assert_eq!(read(&st, &f)?["revision"], f["revision"]);
    st.0.execute("UPDATE turns SET reply=? WHERE request_id=?", [answer, REQUEST])?;
    let added = send(&st, cmd, T + 300)?;
    assert_eq!(read(&st, &added)?["nodes"][0]["state"], "done");
    assert_eq!(added["usedAgentTurns"], 1);
    Ok(())
}

#[test]
fn planner_proposals_are_local_bounded_and_need_current_human_approval() -> Result<()> {
    let answer = r#"{"task":{"title":"交叉核查","goal":"查证结果","acceptance":"给出记录"}}"#;
    for (enabled, budget, depth, text, allow) in [
        (false, 2, 3, answer, false),
        (true, 1, 3, answer, false),
        (true, 2, 2, answer, false),
        (
            true,
            2,
            3,
            r#"{"task":{"goal":"a","title":"t","acceptance":"ok","agent":"codex"}}"#,
            false,
        ),
        (true, 2, 3, answer, true),
    ] {
        let st = fixture()?;
        let mut d = graph(vec![
            spec("task", "agent", &[]),
            spec("review", "approval", &["task"]),
        ]);
        d["policy"]["maxAgentTurns"] = json!(budget);
        d["policy"]["maxDepth"] = json!(depth);
        d["policy"]["delegation"] = json!(enabled);
        d["nodes"][0]["role"] = json!("planner");
        let f = control(&st, &save(&st, d)?, "start")?;
        let f = finish(&st, &f, Some(text))?;
        let claim = &f["nodes"][0]["proposals"][0];
        let cmd = |digest: &Value| json!({"op":"delegate","flow":key(&f),"parent":"task","before":"review","digest":digest});
        assert!(send(&st, cmd(&json!("forged")), T + 300).is_err());
        if !allow {
            assert!(claim.is_null());
            continue;
        }
        let req = cmd(&claim["digest"]);
        let r = send(&st, req.clone(), T + 300)?;
        assert_eq!(r["nodes"][1]["state"], "blocked");
        assert_eq!(r["definition"]["nodes"][2]["agent"], Value::Null);
        assert_eq!(r["definition"]["nodes"][2]["role"], "executor");
        assert_eq!(r["definition"]["policy"]["maxAgentTurns"], budget);
        assert_eq!(r["usedAgentTurns"], 1);
        assert_eq!(r["nodes"][0]["proposals"], json!([]));
        assert!(send(&st, req, T + 300).is_err());
        assert!(act(&st, &r, "review", "approve", "").is_err());
    }
    Ok(())
}

#[test]
fn v13_upgrade_preserves_legacy_run_pauses_and_rolls_back_on_invalid_tables() -> Result<()> {
    use std::fs;
    let root = crate::app_data::fixture_dir("workflow-v13");
    let path = root.join("workspace.sqlite3");
    {
        let st = Store::open(&path)?;
        st.0.execute_batch("INSERT INTO projects VALUES(1,'fixture'); UPDATE selection SET project=1,session=NULL WHERE id=1;")?;
        let mut f = Flow::draft(
            1,
            serde_json::from_value(graph(vec![spec("input", "human", &[])]))?,
        )?;
        f.control(model::Control::Start, now_ms()?)?;
        f.advance(&st.0)?;
        f.save(&st.0, now_ms()?)?;
        crate::store::prior_fixture(&st.0, 13)?;
        st.0.execute_batch("UPDATE workflows SET snapshot=json_remove(snapshot,'$.definition.policy.delegation');
            CREATE TABLE workflow_relay_history(evidence TEXT); INSERT INTO workflow_relay_history VALUES('preserve');")?;
    }
    assert!(Store::open(&path).is_err());
    {
        let db = Connection::open(&path)?;
        assert!(!db.table_exists(None, "workflow_interlock")?);
        assert_eq!(
            db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?,
            13
        );
        assert_eq!(
            db.query_row("SELECT evidence FROM workflow_relay_history", [], |r| {
                r.get::<_, String>(0)
            })?,
            "preserve"
        );
        db.execute_batch("DROP TABLE workflow_relay_history")?;
    }
    for _ in 0..2 {
        let st = Store::open(&path)?;
        let f = Flow::load(&st.0, 1, 1)?;
        assert_eq!(f.revision, 2);
        assert_eq!(f.state, Status::Paused);
        assert!(!f.data.definition.policy.delegation);
        assert!(interlock::open(&st.0).is_ok());
    }
    fs::remove_dir_all(root)?;
    Ok(())
}

#[test]
fn a_heading_cannot_drop_dependencies_or_override_later_constraints() -> Result<()> {
    let st = fixture()?;
    for goal in [
        "并行处理：\n1. 汇总研究证据\n2. 等第一项完成后依据其结论建模",
        "Run in parallel:\n1. Collect observations\n2. Derive estimates from the results of step 1.",
        "研究，分别并行\n1. 整理样本\n2. 核对来源\n前一份结果是第二项必需的材料。",
    ] {
        let proposal = send(&st, json!({"op":"propose","goal":goal}), T)?;
        let def: Definition = serde_json::from_value(proposal["definition"].clone())?;
        assert_eq!(def.goal, goal);
        assert_eq!(def.policy.parallel, 1);
        let last = def.nodes.iter().find(|node| node.id == "work-2").unwrap();
        assert!(last.depends_on.iter().any(|dep| dep == "work-1"));
    }
    assert_eq!(send(&st, json!({"op":"list"}), T)?, json!([]));
    Ok(())
}

#[test]
fn ordered_lists_use_explicit_dependencies_and_parallelism_is_only_a_draft() -> Result<()> {
    let st = fixture()?;
    for (prefix, parallel) in [
        ("研究，分别并行", true),
        ("Run in parallel:", true),
        ("禁止并行处理", false),
        ("不能并行处理", false),
        ("不要使用并行处理", false),
        ("别并行处理", false),
        ("切勿并行处理", false),
        ("do not run in parallel", false),
        ("never run in parallel", false),
        ("并行处理，修复代码", false),
        ("并行处理，登录", false),
    ] {
        let goal = format!("{prefix}\n1. 汇总材料\n2) 查找反例\n3、来源核对");
        let plan = send(&st, json!({"op":"propose","goal":goal}), T)?;
        let def: Definition = serde_json::from_value(plan["definition"].clone())?;
        let workers = def
            .nodes
            .iter()
            .filter(|s| s.kind == model::Kind::Agent)
            .collect::<Vec<_>>();
        assert_eq!(workers.len(), 3);
        assert_eq!(def.policy.parallel, 1);
        if parallel {
            assert_eq!(plan["parallelItems"], json!(["work-1", "work-2", "work-3"]));
        } else {
            assert!(plan.get("parallelItems").is_none());
        }
        assert_eq!(def.policy.max_agent_turns, 3);
        assert!(!def.policy.delegation);
        assert!(workers[1].depends_on.contains(&workers[0].id));
        assert!(workers[2].depends_on.contains(&workers[1].id));
        assert_eq!(workers[2].context, prefix);
        assert_eq!(workers[2].goal, "来源核对");
        assert!(workers.iter().all(|n| n.agent.is_none()));
        assert_eq!(def.nodes.last().unwrap().depends_on.len(), 4);
    }
    assert_eq!(send(&st, json!({"op":"list"}), T)?, json!([]));
    Ok(())
}

fn shared_graph() -> Value {
    let mut src = spec("source", "agent", &[]);
    src["agent"] = json!("deepseek-harness");
    let first = spec("left", "agent", &["source"]);
    let mut peer = first.clone();
    peer["id"] = json!("right");
    peer["role"] = json!("auditor");
    peer["blindPeer"] = json!("left");
    peer["agent"] = json!("antigravity");
    graph(vec![
        src,
        first,
        peer,
        spec("join", "approval", &["left", "right"]),
    ])
}

#[test]
fn d04_rejects_same_provider_backup_and_unsupported_routes_before_save() -> Result<()> {
    let st = fixture()?;
    let mut d = shared_graph();
    assert!(save(&st, d.clone()).is_ok());
    for (i, k, v) in [
        (2, "fallback", "codex"),
        (2, "fallback", "deepseek-harness"),
        (1, "fallback", "antigravity"),
        (0, "fallback", "antigravity"),
        (2, "agent", "codex"),
        (1, "agent", "cursor"),
        (1, "fallback", "grok-build"),
    ] {
        let mut item = d.clone();
        item["nodes"][i][k] = json!(v);
        assert!(save(&st, item).is_err(), "{i}/{k}/{v}");
    }
    d["nodes"][2]["fallback"] = json!("minimax-code");
    assert!(save(&st, d.clone()).is_ok());
    d["nodes"][0]["fallback"] = json!("minimax-code");
    assert!(save(&st, d.clone()).is_err());
    d["nodes"][0]["fallback"] = Value::Null;
    d["nodes"][2]["agent"] = Value::Null;
    d["nodes"][2]["fallback"] = json!("codex");
    assert!(save(&st, d.clone()).is_err());
    d["nodes"][2]["blindPeer"] = Value::Null;
    d["nodes"][2]["dependsOn"] = json!(["left"]);
    d["nodes"][2]["fallback"] = json!("deepseek-harness");
    assert!(save(&st, d).is_err());
    Ok(())
}

#[test]
fn invalid_legacy_backup_does_not_hide_approvals_stop_or_reconciliation() -> Result<()> {
    let st = fixture()?;
    let mut d = shared_graph();
    d["policy"]["maxAgentTurns"] = json!(4);
    let old = save(&st, d.clone())?;
    let corrupt = |flow: &Value| -> Result<()> {
        st.0.execute("UPDATE workflows SET snapshot=json_set(snapshot,'$.definition.nodes[2].fallback','codex') WHERE id=?",[flow["id"].as_i64().unwrap()])?;
        Ok(())
    };
    corrupt(&old)?;
    let prior = read(&st, &old)?;
    assert_eq!(prior["definition"]["nodes"][2]["fallback"], "codex");
    assert!(control(&st, &prior, "start").is_err());
    let fixed = send(
        &st,
        json!({"op":"save","prior":key(&prior),"definition":d}),
        T + 300,
    )?;
    let f = control(&st, &fixed, "start")?;
    corrupt(&f)?;
    assert!(read(&st, &f).is_ok());
    let paused = control(&st, &f, "pause")?;
    assert!(control(&st, &paused, "resume").is_err());
    assert_eq!(control(&st, &paused, "stop")?["state"], "stopped");
    // An attempt already sent by a previous version can still be settled.
    d["nodes"][0]["agent"] = json!("codex");
    d["nodes"][0]["id"] = json!("task");
    d["nodes"][1]["dependsOn"] = json!(["task"]);
    d["nodes"][2]["dependsOn"] = json!(["task"]);
    let run = control(&st, &save(&st, d)?, "start")?;
    let p = dispatch_first(&st, &run)?;
    corrupt(&run)?;
    inject(
        &st,
        1,
        REQUEST,
        p["prompt"].as_str().unwrap(),
        Some("完成的资料核对"),
    )?;
    let mut f = Flow::load(&st.0, 1, run["id"].as_i64().unwrap())?;
    f.settle(&st.0, None, 0, T + 300, false)?;
    f.advance(&st.0)?;
    f.save(&st.0, T + 300)?;
    let done = act(&st, &read(&st, &run)?, "task", "accept", "完成的资料核对")?;
    assert_eq!(done["nodes"][0]["state"], "done");
    assert_eq!(done["usedAgentTurns"], 1);
    assert!(preview(&st, &done, "left", "2").is_err());
    assert!(control(&st, &done, "stop").is_ok());
    Ok(())
}

#[test]
fn common_agent_through_a_human_checkpoint_is_still_shared_input() -> Result<()> {
    let st = fixture()?;
    let mut d = shared_graph();
    d["nodes"][0]["id"] = json!("task");
    d["nodes"][0]["agent"] = json!("codex");
    d["nodes"]
        .as_array_mut()
        .unwrap()
        .push(spec("source", "human", &["task"]));
    let f = control(&st, &save(&st, d)?, "start")?;
    let f = finish(&st, &f, Some("共同线索"))?;
    let f = act(&st, &f, "source", "complete", "人工整理后的数据")?;
    let p = preview(&st, &f, "left", "2")?;
    assert_eq!(p["sharedAgentInput"], true);
    let text = p["prompt"].as_str().unwrap();
    assert!(text.contains("共同输入不能作为独立证据") && text.contains("双方共用上游 Agent"));
    assert!(!text.contains("共同线索"));
    let f = Flow::load(&st.0, 1, 1)?;
    assert_eq!(text, f.message(&st, 2)?.1);
    Ok(())
}
