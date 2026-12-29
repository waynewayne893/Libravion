use super::*;

fn approved_input(st: &Store) -> Result<Value> {
    let run = start(
        st,
        vec![
            spec("draft", "human", &[]),
            spec("check", "approval", &["draft"]),
            spec("task", "agent", &["check"]),
        ],
    )?;
    let ready = act(st, &run, "draft", "complete", "Tables 1 and 2 recalculated")?;
    act(
        st,
        &ready,
        "check",
        "approve",
        "Only the recalculated values",
    )
}

#[test]
fn downstream_requires_a_bound_review_and_revoking_approval_invalidates_the_preview() -> Result<()>
{
    let st = fixture()?;
    let f = approved_input(&st)?;
    let p = preview(&st, &f, "task", "1")?;
    assert_eq!(p["reviewInputs"], true);
    let mut b = binding(&f, "task", &p)?;
    assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300).is_err());
    b.reviewed_inputs = Some("0".repeat(64));
    assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300).is_err());
    b.reviewed_inputs = Some(b.digest.clone());
    assert!(act(&st, &f, "check", "revoke", "").is_err());
    let stopped = act(&st, &f, "check", "revoke", "Tables require a new sample")?;
    assert_eq!(stopped["state"], "stopped");
    assert_ne!(stopped["nodes"][1]["state"], "done");
    assert!(stopped["events"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["result"] == "Only the recalculated values"));
    assert!(stopped["events"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["result"] == "Tables require a new sample"));
    assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300).is_err());
    assert!(act(&st, &f, "check", "revoke", "another").is_err());
    assert!(preview(&st, &stopped, "task", "1").is_err());
    assert_eq!(read(&st, &f)?["usedAgentTurns"], 0);
    Ok(())
}

#[test]
fn withdrawal_during_preflight_denies_activation_but_retains_the_request_and_cost() -> Result<()> {
    let st = fixture()?;
    let f = approved_input(&st)?;
    let p = preview(&st, &f, "task", "1")?;
    let mut b = binding(&f, "task", &p)?;
    if p["reviewInputs"] == true {
        b.reviewed_inputs = Some(b.digest.clone())
    }
    let ticket = reserve(&st, &b, &p, "1", REQUEST, T + 300)?;
    ticket.active(&st, T + 300)?;
    let live = read(&st, &f)?;
    let stopping = act(&st, &live, "check", "revoke", "Evidence changed")?;
    assert_eq!(stopping["state"], "stopping");
    assert_eq!(stopping["usedAgentTurns"], 1);
    assert_eq!(stopping["nodes"][2]["requestId"], REQUEST);
    assert!(ticket.active(&st, T + 300).is_err());
    assert!(ledger::session_clear(&st.0, "codex", "1").is_err());
    receipt::startup(&st.0, T + 301)?;
    assert_eq!(read(&st, &f)?["state"], "stopped");
    assert!(ledger::session_clear(&st.0, "codex", "1").is_ok());
    Ok(())
}

#[test]
fn edited_snapshot_missing_event_or_impossible_wait_cannot_authorize_a_dependent() -> Result<()> {
    for damage in [
        "UPDATE workflows SET snapshot=json_set(snapshot,'$.nodes[0].result','forged')",
        "DELETE FROM workflow_events WHERE json_extract(event,'$.nodeId')='check' AND json_extract(event,'$.state')='done'",
        "UPDATE workflows SET snapshot=json_set(snapshot,'$.nodes[0].state','pending')",
        "UPDATE workflows SET snapshot=json_set(snapshot,'$.nodes[1].evidence',json('[\"https://github.com/example/repo/pull/46\"]'))",
    ] {
        let st=fixture()?;
        let f=approved_input(&st)?;
        st.0.execute_batch(damage)?;
        assert!(preview(&st,&f,"task","1").is_err(),"{damage}");
        let good=start(&st,vec![spec("other","human",&[])])?;
        assert_eq!(read(&st,&good)?["state"],"active");
    }
    let st = fixture()?;
    let f = start(
        &st,
        vec![
            spec("draft", "human", &[]),
            spec("check", "approval", &["draft"]),
        ],
    )?;
    st.0.execute_batch(
        "UPDATE workflows SET snapshot=json_set(snapshot,'$.nodes[1].state','waiting')",
    )?;
    assert!(act(&st, &f, "check", "approve", "").is_err());
    Ok(())
}

#[test]
fn changed_native_reply_or_moved_session_cannot_be_approved_or_reused() -> Result<()> {
    for damage in [
        "UPDATE turns SET reply='changed'",
        "UPDATE sessions SET project=2 WHERE id=1",
        "UPDATE workflow_attempts SET outcome='failed'",
        "UPDATE workflow_attempts SET request='different'",
    ] {
        let st = fixture()?;
        let f = start(
            &st,
            vec![
                spec("task", "agent", &[]),
                spec("review", "approval", &["task"]),
                spec("follow", "agent", &["task"]),
            ],
        )?;
        let p = dispatch_first(&st, &f)?;
        inject(
            &st,
            1,
            REQUEST,
            p["prompt"].as_str().unwrap(),
            Some("measured result"),
        )?;
        let mut loaded = Flow::load(&st.0, 1, 1)?;
        loaded.settle(&st.0, None, 0, T + 300, false)?;
        loaded.advance(&st.0)?;
        loaded.save(&st.0, T + 300)?;
        let done = act(&st, &read(&st, &f)?, "task", "accept", "measured result")?;
        let p = preview(&st, &done, "follow", "2")?;
        let mut b = binding(&done, "follow", &p)?;
        if p["reviewInputs"] == true {
            b.reviewed_inputs = Some(b.digest.clone())
        }
        st.0.execute_batch(damage)?;
        assert!(preview(&st, &done, "follow", "2").is_err(), "{damage}");
        assert!(reserve(&st, &b, &p, "2", OTHER, T + 300).is_err());
        assert!(act(&st, &done, "review", "approve", "").is_err());
    }
    Ok(())
}

#[test]
fn preflight_cannot_extend_an_expiring_review() -> Result<()> {
    let st = fixture()?;
    let f = approved_input(&st)?;
    let p = preview(&st, &f, "task", "1")?;
    let mut b = binding(&f, "task", &p)?;
    b.reviewed_inputs = Some(b.digest.clone());
    let end = T + 300 + 300_000;
    let ticket = reserve(&st, &b, &p, "1", REQUEST, end - 1)?;
    assert!(ticket.active(&st, end - 1).is_ok());
    assert!(ticket.active(&st, end).is_err());
    Ok(())
}

#[test]
fn human_decisions_cannot_be_reused_under_changed_requirements() -> Result<()> {
    let mut missed = Vec::new();
    for field in ["goal", "nodes[0].goal", "nodes[1].acceptance", "nodes[1].links[0]"] {
        let st = fixture()?;
        let f = approved_input(&st)?;
        let p = preview(&st, &f, "task", "1")?;
        let mut b = binding(&f, "task", &p)?;
        b.reviewed_inputs = Some(b.digest.clone());
        st.0.execute(
            "UPDATE workflows SET snapshot=json_set(snapshot,?1,?2)",
            params![format!("$.definition.{field}"), "https://github.com/example/repo/pull/22"],
        )?;
        if preview(&st, &f, "task", "1").is_ok()
            || reserve(&st, &b, &p, "1", REQUEST, T + 300).is_ok()
        {
            missed.push(field);
        }
    }
    assert!(missed.is_empty(), "stale approval still usable after changes to {missed:?}");
    Ok(())
}
