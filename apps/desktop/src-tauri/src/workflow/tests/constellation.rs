use super::*;

fn propose(st: &Store, template: &Value) -> Result<Value> {
    send(
        st,
        json!({"op":"proposeTemplate","template":template,"goal":"接收项目自行填写的目标"}),
        T + 300,
    )
}

pub(super) fn approved(st: &Store) -> Result<Value> {
    let mut task = spec("task", "agent", &[]);
    task["context"] = json!("PRIVATE context");
    task["title"] = json!("PRIVATE heading");
    let f = start(st, vec![task, spec("PRIVATE_final", "approval", &["task"])])?;
    let p = dispatch_first(st, &f)?;
    inject(
        st,
        1,
        REQUEST,
        p["prompt"].as_str().unwrap(),
        Some("PRIVATE 结果"),
    )?;
    receipt::startup(&st.0, T + 300)?;
    let f = control(st, &read(st, &f)?, "resume")?;
    let f = act(st, &f, "task", "accept", "PRIVATE 结果")?;
    assert!(send(st, json!({"op":"captureTemplate","flow":key(&f)}), T + 300).is_err());
    act(st, &f, "PRIVATE_final", "approve", "PRIVATE 人工决定")
}

#[test]
fn only_current_approved_structure_survives_a_cross_project_round_trip() -> Result<()> {
    let st = fixture()?;
    let f = approved(&st)?;
    let req = json!({"op":"captureTemplate","flow":key(&f)});
    let packet = send(&st, req.clone(), T + 300)?;
    let t = &packet["template"];
    assert_eq!(t["version"], 2);
    assert_eq!(packet["flow"], key(&f));
    for key in [
        "PRIVATE", "codex", "project", "session", "model", "runtime", "request", "auth", "context",
        "taskId", "https", "worktree", REQUEST, "结果",
    ] {
        assert!(!t.to_string().contains(key), "{key}");
    }
    assert_eq!(t["collaboration"]["steps"][1]["dependsOn"], json!([0]));
    let mut stale = req.clone();
    stale["flow"]["revision"] = json!(1);
    assert!(send(&st, stale, T + 300).is_err());
    st.0.execute("UPDATE selection SET project=2,session=3 WHERE id=1", [])?;
    let run = |cmd: Value| execute(&st, None, 2, serde_json::from_value(cmd)?, T + 301);
    assert!(run(req.clone()).is_err());
    let proposed = run(json!({"op":"proposeTemplate","template":t,"goal":"另一个项目的新目标"}))?;
    assert_eq!(proposed["projectId"], 2);
    assert_eq!(proposed["definition"]["goal"], "另一个项目的新目标");
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM workflows WHERE project=2", [], |r| {
            r.get::<_, i64>(0)
        })?,
        0
    );
    let draft = run(json!({"op":"save","definition":proposed["definition"]}))?;
    assert_eq!(draft["state"], "draft");
    assert_eq!(draft["definition"]["policy"]["maxAgentTurns"], 0);
    assert_eq!(draft["controls"], json!(["delete"]));
    assert!(run(json!({"op":"control","action":"start","flow":key(&draft)})).is_err());
    assert_eq!(
        st.0.query_row(
            "SELECT count(*) FROM workflow_attempts WHERE project=2",
            [],
            |r| r.get::<_, i64>(0)
        )?,
        0
    );
    st.0.execute("UPDATE selection SET project=1,session=1 WHERE id=1", [])?;
    st.0.execute("UPDATE turns SET reply='changed'", [])?;
    assert!(send(&st, req, T + 302).is_err());
    Ok(())
}

#[test]
fn review_templates_are_closed_to_text_authority_cycles_and_disconnected_jobs() -> Result<()> {
    let st = fixture()?;
    let d: Definition =
        serde_json::from_value(planner::review("合成目标".into())?["definition"].take())?;
    let t = serde_json::to_value(constellation::shape(&d)?)?;
    let draft = propose(&st, &t)?;
    let nodes = draft["definition"]["nodes"].as_array().unwrap();
    assert_eq!(nodes[2]["role"], "auditor");
    assert_eq!(nodes[2]["dependsOn"], json!(["step2"]));
    assert_eq!(nodes[3]["kind"], "approval");
    for n in nodes {
        assert_eq!(n["agent"], Value::Null);
        assert_eq!(n["links"], json!([]));
        assert_eq!(n["context"], "");
        for field in [
            "fallback",
            "projectNotes",
            "energy",
            "sessionId",
            "requestId",
            "execution",
        ] {
            assert!(n.get(field).is_none());
        }
    }
    for (path, change) in [
        ("/version", json!(3)),
        ("/format", json!(0)),
        ("/collaboration/steps/1/task/purpose", json!("input")),
        ("/collaboration/steps/2/task/needs", json!("plainText")),
        ("/collaboration/steps/3/dependsOn", json!([0, 1])),
        ("/collaboration/steps/2/dependsOn", json!([2])),
        ("/collaboration/steps/3/dependsOn", json!([0, 1, 2, 3])),
        ("/collaboration/steps/0/dependsOn", json!([31])),
        (
            "/collaboration/steps/3/task",
            json!({"kind":"human","purpose":"synthesis"}),
        ),
        ("/collaboration/policy/parallel", json!(5)),
        ("/collaboration/policy/maxAgentTurns", json!(1)),
        ("/collaboration/policy/maxRetries", json!(1)),
        ("/collaboration/policy/ttlMinutes", json!(10080)),
        ("/collaboration/policy/tools", json!(true)),
        ("/collaboration/policy/delegation", json!(true)),
        ("/collaboration/policy/extraBilling", json!(true)),
    ] {
        let mut bad = t.clone();
        *bad.pointer_mut(path).unwrap() = change;
        assert!(propose(&st, &bad).is_err(), "{path}");
    }
    for path in [
        "",
        "/collaboration",
        "/collaboration/policy",
        "/collaboration/steps/0",
        "/collaboration/steps/0/task",
        "/collaboration/steps/3/task",
    ] {
        let mut bad = t.clone();
        bad.pointer_mut(path).unwrap()["sessionId"] = json!("none");
        assert!(propose(&st, &bad).is_err(), "{path}");
    }
    Ok(())
}

#[test]
fn blind_peers_keep_identical_inputs_and_a_joint_approval_with_fresh_sessions() -> Result<()> {
    let st = fixture()?;
    let mut a = spec("x", "agent", &["brief"]);
    a["role"] = json!("executor");
    let mut b = a.clone();
    b["id"] = json!("y");
    b["role"] = json!("auditor");
    b["agent"] = json!("antigravity");
    b["blindPeer"] = json!("x");
    let mut graph = graph(vec![
        spec("accept", "approval", &["x", "y"]),
        a,
        b,
        spec("brief", "human", &[]),
    ]);
    graph["policy"]["parallel"] = json!(2);
    let d: Definition = serde_json::from_value(graph)?;
    let mut t = serde_json::to_value(constellation::shape(&d)?)?;
    let fresh = propose(&st, &t)?;
    let out = &fresh["definition"];
    assert_eq!(out["policy"]["parallel"], 2);
    assert_eq!(out["nodes"][2]["blindPeer"], "step2");
    assert_eq!(out["nodes"][1]["goal"], out["nodes"][2]["goal"]);
    assert_eq!(out["nodes"][1]["acceptance"], out["nodes"][2]["acceptance"]);
    assert_eq!(t["collaboration"]["steps"][1]["task"]["needs"], "freshText");
    t["collaboration"]["steps"][0]["dependsOn"] = json!([1]);
    assert!(propose(&st, &t).is_err());
    Ok(())
}
