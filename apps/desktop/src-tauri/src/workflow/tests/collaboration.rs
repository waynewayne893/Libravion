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
fn a_changed_or_missing_registration_blocks_the_final_write_without_replaying() -> Result<()> {
    for sql in [
        "UPDATE workflow_execution_v1 SET runtime='other'",
        "UPDATE workflow_execution_v1 SET model='different'",
        "UPDATE workflow_execution_v1 SET epoch=8",
        "UPDATE workflow_execution_v1 SET effort='high'",
        "DELETE FROM workflow_execution_v1",
    ] {
        let st = fixture()?;
        let f = start(&st, vec![spec("task", "agent", &[])])?;
        let p = preview(&st, &f, "task", "1")?;
        let ticket = reserve(&st, &binding(&f, "task", &p)?, &p, "1", REQUEST, T + 300)?;
        assert!(ticket.active(&st, T + 301).is_ok());
        st.0.execute(sql, [])?;
        assert!(ticket.active(&st, T + 301).is_err(), "{sql}");
        let status = read(&st, &f)?;
        assert_eq!(status["usedAgentTurns"], 1);
        assert_eq!(status["nodes"][0]["requestId"], REQUEST);
        assert!(ledger::session_clear(&st.0, "codex", "1").is_err());
        assert_eq!(control(&st, &status, "stop")?["state"], "stopping");
    }
    Ok(())
}

#[test]
fn damaged_optional_observations_do_not_hide_an_unsettled_request_or_block_stop() -> Result<()> {
    for (sql, flag) in [
        (
            "UPDATE workflow_execution_v1 SET model=''",
            "executionUnavailable",
        ),
        (
            "CREATE TABLE workflow_publications_v1(invalid INTEGER)",
            "publicationsUnavailable",
        ),
    ] {
        let st = fixture()?;
        let f = start(&st, vec![spec("task", "agent", &[])])?;
        let p = dispatch_first(&st, &f)?;
        inject(&st, 1, REQUEST, p["prompt"].as_str().unwrap(), None)?;
        st.0.execute_batch(sql)?;
        let current = read(&st, &f)?;
        assert_eq!(current[flag], true);
        assert_eq!(current["nodes"][0]["requestId"], REQUEST);
        assert_eq!(
            current["nodes"][0]["execution"].is_null(),
            flag == "executionUnavailable"
        );
        assert_eq!(control(&st, &current, "stop")?["state"], "stopping");
        receipt::startup(&st.0, T + 300)?;
        let stopped = read(&st, &f)?;
        assert_eq!(stopped["nodes"][0]["state"], "unknown");
        assert!(ledger::session_clear(&st.0, "codex", "1").is_err());
        assert_eq!(stopped["usedAgentTurns"], 1);
    }
    Ok(())
}

#[test]
fn unreadable_execution_blocks_a_parallel_preview_and_consumption_of_an_old_preview() -> Result<()>
{
    let st = fixture()?;
    let mut def = graph(vec![
        spec("task", "agent", &[]),
        spec("other", "agent", &[]),
    ]);
    def["policy"]["parallel"] = json!(2);
    let f = control(&st, &save(&st, def)?, "start")?;
    dispatch_first(&st, &f)?;
    let f = read(&st, &f)?;
    let p = preview(&st, &f, "other", "2")?;
    st.0.execute("UPDATE workflow_execution_v1 SET runtime=''", [])?;
    let damaged = read(&st, &f)?;
    assert_eq!(damaged["executionUnavailable"], true);
    let queue = send(&st, json!({"op":"queue"}), T + 300)?;
    assert_eq!(queue["items"][0]["state"], "running");
    assert!(queue["items"][0].get("executionPhase").is_none());
    assert!(!damaged["nodes"][1]["allowed"]
        .as_array()
        .unwrap()
        .contains(&json!("dispatch")));
    assert!(preview(&st, &damaged, "other", "2").is_err());
    assert!(reserve(&st, &binding(&f, "other", &p)?, &p, "2", OTHER, T + 300).is_err());
    assert_eq!(read(&st, &f)?["usedAgentTurns"], 1);
    assert_eq!(control(&st, &damaged, "stop")?["state"], "stopping");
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
    let queue = send(&st, json!({"op":"queue"}), T + 300)?;
    let items = queue["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    for (i, item) in items.iter().enumerate() {
        assert_eq!(item["nodeId"], view["nodes"][i]["id"]);
        assert_eq!(
            item["executionPhase"],
            view["nodes"][i]["execution"]["phase"]
        );
        for key in ["requestId", "sessionId", "execution", "model", "runtimeId"] {
            assert!(item.get(key).is_none());
        }
    }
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
