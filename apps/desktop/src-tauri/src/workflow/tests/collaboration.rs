use super::*;

fn offer(st: &Store) -> Result<Value> {
    let p = send(st, json!({"op":"proposeReview","goal":"核对测量结果"}), T)?;
    assert_eq!(p["definition"]["policy"]["maxAgentTurns"], 2);
    assert_eq!(p["definition"]["policy"]["delegation"], false);
    assert!(send(st, json!({"op":"list"}), T)?
        .as_array()
        .unwrap()
        .is_empty());
    let mut def = p["definition"].clone();
    def["nodes"][0]["agent"] = json!("codex");
    def["nodes"][2]["agent"] = json!("codex");
    assert!(save(st, def.clone()).is_err());
    def["nodes"][2]["agent"] = json!("antigravity");
    let f = control(st, &save(st, def)?, "start")?;
    let p = preview(st, &f, "produce", "1")?;
    reserve(st, &binding(&f, "produce", &p)?, &p, "1", REQUEST, T + 300)?;
    let f = read(st, &f)?;
    let a = &f["nodes"][0]["execution"];
    assert_eq!(a["phase"], "dispatched");
    assert_eq!(a["model"], "offline");
    assert_eq!(a["runtimeId"], "run");
    assert_eq!(a["protocol"], "app-server");
    inject(
        st,
        1,
        REQUEST,
        p["prompt"].as_str().unwrap(),
        Some("公开 41。内部附录"),
    )?;
    assert_eq!(read(st, &f)?["nodes"][0]["execution"]["phase"], "running");
    receipt::startup(&st.0, T + 300)?;
    let paused = read(st, &f)?;
    assert_eq!(paused["nodes"][0]["execution"]["phase"], "submitted");
    control(st, &paused, "resume")
}

fn share(st: &Store, f: &Value, source: &str, text: &str) -> Result<Value> {
    send(
        st,
        json!({"op":"handoff","flow":key(f),"nodeId":"share","sourceId":source,
        "excerpt":text,"evidence":["worktree:sample"]}),
        T + 300,
    )
}

#[test]
fn reviewed_handoff_selects_original_text_and_preserves_provenance() -> Result<()> {
    let st = fixture()?;
    let f = offer(&st)?;
    assert!(share(&st, &f, "produce", "41").is_err());
    let accepted = act(&st, &f, "produce", "accept", "公开 41。内部附录")?;
    assert_eq!(accepted["nodes"][0]["execution"]["phase"], "accepted");
    assert!(share(&st, &f, "produce", "41").is_err());
    assert!(share(&st, &accepted, "review", "41").is_err());
    for text in ["", "42", "41。附录", " 41"] {
        assert!(share(&st, &accepted, "produce", text).is_err());
    }
    let next = share(&st, &accepted, "produce", "41")?;
    assert_eq!(next["nodes"][1]["result"], "41");
    assert!(next["nodes"][1]["detail"]
        .as_str()
        .unwrap()
        .contains("produce"));
    assert_eq!(next["nodes"][2]["state"], "waiting");
    assert!(share(&st, &accepted, "produce", "41").is_err());
    let f = Flow::load(&st.0, 1, 1)?;
    let (_, msg) = f.message(&st, 2)?;
    assert!(msg.contains("41") && msg.contains("worktree:sample"));
    assert!(!msg.contains("内部附录") && !msg.contains(REQUEST));
    st.0.execute("UPDATE turns SET reply='altered'", [])?;
    assert!(f
        .verify_inputs(
            &st,
            2,
            crate::workflow::dependencies::Sources::Inspect(None)
        )
        .is_err());
    Ok(())
}

#[test]
fn same_provider_sessions_have_separate_execution_state_and_legacy_is_unknown() -> Result<()> {
    let st = fixture()?;
    let mut def = graph(vec![
        spec("task", "agent", &[]),
        spec("other", "agent", &[]),
    ]);
    def["policy"]["parallel"] = json!(2);
    let f = control(&st, &save(&st, def)?, "start")?;
    let first = dispatch_first(&st, &f)?;
    let f = read(&st, &f)?;
    let second = preview(&st, &f, "other", "2")?;
    reserve(
        &st,
        &binding(&f, "other", &second)?,
        &second,
        "2",
        OTHER,
        T + 300,
    )?;
    inject(
        &st,
        1,
        REQUEST,
        first["prompt"].as_str().unwrap(),
        Some("原生回执"),
    )?;
    let view = read(&st, &f)?;
    let a = &view["nodes"][0]["execution"];
    let b = &view["nodes"][1]["execution"];
    assert_ne!(a["instanceId"], b["instanceId"]);
    assert_eq!(b["instanceId"].as_str().unwrap().len(), 64);
    assert_eq!(a["phase"], "running");
    assert_eq!(b["phase"], "dispatched");
    receipt::startup(&st.0, T + 300)?;
    let reopened = read(&st, &f)?;
    assert_eq!(
        reopened["nodes"][0]["execution"]["instanceId"],
        a["instanceId"]
    );
    assert_eq!(reopened["nodes"][1]["state"], "failed");
    st.0.execute("DROP TABLE workflow_execution_v1", [])?;
    assert!(read(&st, &f)?["nodes"][0].get("execution").is_none());
    Ok(())
}
