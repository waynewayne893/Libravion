use super::*;

fn preference() -> Value {
    json!({"nodeId":"task","complexity":"complex","preference":"planning",
        "candidate":{"agent":"codex","model":"human-selected-option"}})
}

#[test]
fn advisory_choices_are_bound_to_the_task_local_only_and_replaceable() -> Result<()> {
    let st = fixture()?;
    let d = graph(vec![
        spec("task", "agent", &[]),
        spec("gate", "approval", &["task"]),
    ]);
    let save = |prior: Value, requirements: Value| {
        send(
            &st,
            json!({
                "op":"save","prior":prior,"definition":d,"requirements":requirements
            }),
            T,
        )
    };
    let draft = save(Value::Null, json!([preference()]))?;
    let pref = &draft["definition"]["nodes"][0]["energy"];
    assert_eq!(pref["complexity"], "complex");
    assert_eq!(pref["candidate"]["model"], "human-selected-option");
    assert!(pref.get("nodeId").is_none());
    let raw: String =
        st.0.query_row("SELECT snapshot FROM workflows", [], |r| r.get(0))?;
    assert!(!raw.contains("human-selected-option"));
    let mut wrong = preference();
    wrong["nodeId"] = json!("gate");
    assert!(save(key(&draft), json!([wrong])).is_err());
    assert!(save(key(&draft), json!([preference(), preference()])).is_err());
    assert_eq!(read(&st, &draft)?, draft);
    let reset = save(key(&draft), json!([]))?;
    assert!(reset["definition"]["nodes"][0].get("energy").is_none());
    let chosen = save(key(&reset), json!([preference()]))?;
    let active = control(&st, &chosen, "start")?;
    let p = preview(&st, &active, "task", "1")?;
    assert!(!p["prompt"]
        .as_str()
        .unwrap()
        .contains("human-selected-option"));
    st.0.execute_batch("UPDATE workflow_requirements_v1 SET scope=lower(hex(zeroblob(32)))")?;
    let r = read(&st, &active)?;
    assert_eq!(r["requirementsUnavailable"], true);
    assert!(r["definition"]["nodes"][0].get("energy").is_none());
    assert_eq!(control(&st, &r, "stop")?["state"], "stopped");
    Ok(())
}

#[test]
fn a_preference_cannot_embed_authority_secrets_or_unsupported_models() -> Result<()> {
    let st = fixture()?;
    let d = graph(vec![spec("task", "agent", &[])]);
    for (key, v) in [
        ("complexity", json!("invented")),
        ("preference", json!("allowPaid")),
        ("sessionId", json!("1")),
        ("candidate", json!({"agent":"grok-build","model":"x"})),
        (
            "candidate",
            json!({"agent":"deepseek-harness","model":"pro"}),
        ),
        (
            "candidate",
            json!({"agent":"codex","model":"token\nprivate"}),
        ),
        (
            "candidate",
            json!({"agent":"antigravity","model":"<think>private</think>"}),
        ),
        (
            "candidate",
            json!({"agent":"minimax-code","model":"x","send":true}),
        ),
    ] {
        let mut pref = preference();
        pref[key] = v;
        assert!(
            send(
                &st,
                json!({"op":"save","definition":d,"requirements":[pref]}),
                T
            )
            .is_err(),
            "{key}"
        );
    }
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM workflows", [], |r| r.get::<_, i64>(0))?,
        0
    );
    let mut pref = preference();
    pref["candidate"] =
        json!({"agent":"deepseek-harness","model":r#"["deepseek-account","deepseek-flash"]"#});
    let draft = send(
        &st,
        json!({"op":"save","definition":d,"requirements":[pref]}),
        T,
    )?;
    control(&st, &draft, "delete")?;
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM workflow_requirements_v1", [], |r| r
            .get::<_, i64>(
            0
        ))?,
        0
    );
    Ok(())
}

fn totals(st: &Store, project: i64) -> Result<Value> {
    let routes = serde_json::to_value(routing::catalog(&st.0, project)?)?;
    let codex = routes
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["agent"] == "codex")
        .unwrap();
    Ok(json!([
        codex["replies"],
        codex["failures"],
        codex["accepted"],
        codex["reviewed"]
    ]))
}

#[test]
fn human_acceptance_is_not_a_reply_and_withdrawal_supersedes_the_original_vote() -> Result<()> {
    for decision in ["accept", "reject"] {
        let st = fixture()?;
        let f = start(&st, vec![spec("task", "agent", &[])])?;
        let p = dispatch_first(&st, &f)?;
        inject(
            &st,
            1,
            REQUEST,
            p["prompt"].as_str().unwrap(),
            Some("有依据"),
        )?;
        receipt::startup(&st.0, T + 300)?;
        let f = control(&st, &read(&st, &f)?, "resume")?;
        assert_eq!(totals(&st, 1)?, json!([1, 0, 0, 0]));
        let result = act(
            &st,
            &f,
            "task",
            decision,
            if decision == "accept" {
                "有依据"
            } else {
                "缺少复算"
            },
        )?;
        if decision == "accept" {
            assert_eq!(totals(&st, 1)?, json!([1, 0, 1, 1]));
            act(&st, &result, "task", "revoke", "需要重新核对")?;
        }
        assert_eq!(totals(&st, 1)?, json!([1, 0, 0, 1]));
        assert_eq!(totals(&st, 2)?, json!([0, 0, 0, 0]));
    }
    Ok(())
}
