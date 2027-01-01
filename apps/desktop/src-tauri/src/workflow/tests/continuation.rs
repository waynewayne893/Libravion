//! A human continuation is an explicit change to the executor, not a response.
use super::*;

#[test]
fn closed_or_ambiguous_work_and_a_missing_final_gate_never_offer_manual_takeover() -> Result<()> {
    let st = fixture()?;
    let f = limited(&st)?;
    let prompt = dispatch_first(&st, &f)?;
    inject(&st, 1, REQUEST, prompt["prompt"].as_str().unwrap(), None)?;
    receipt::startup(&st.0, T + 300)?;
    let unknown = read(&st, &f)?;
    assert_eq!(unknown["state"], "unknown");
    assert!(unknown["nodes"][0]["canTakeOver"].is_null());
    assert!(take(&st, &unknown, "task").is_err());
    assert_eq!(read(&st, &f)?["nodes"][0]["requestId"], REQUEST);

    let st = fixture()?;
    let ungated = start(&st, vec![spec("task", "agent", &[])])?;
    assert!(take(&st, &ungated, "task").is_err());
    let mut audit = spec("audit", "agent", &["task"]);
    audit["role"] = json!("auditor");
    audit["agent"] = json!("antigravity");
    let paired = start(
        &st,
        vec![
            spec("task", "agent", &[]),
            audit,
            spec("gate", "approval", &["audit"]),
        ],
    )?;
    assert!(paired["nodes"][0]["canTakeOver"].is_null());
    assert!(take(&st, &paired, "task").is_err());
    let active = limited(&st)?;
    interlock::apply(&st.0, interlock::Request::Halt { revision: 0 }, T + 300)?;
    let halted = read(&st, &active)?;
    assert!(halted["nodes"][0]["canTakeOver"].is_null());
    assert!(take(&st, &halted, "task").is_err());
    Ok(())
}

#[test]
fn manual_takeover_checks_the_saved_preference_and_reopens_an_actual_failed_reservation(
) -> Result<()> {
    let root = tempfile::Builder::new()
        .prefix("human-continue-")
        .tempdir()?;
    let path = root.path().join("run.sqlite3");
    let st = Store::open(&path)?;
    st.0.execute_batch(
        "INSERT INTO projects VALUES(1,'Cedar');
        INSERT INTO sessions VALUES(1,1,'Plan',NULL);
        UPDATE selection SET project=1,session=1 WHERE id=1",
    )?;
    // Store::open uses the current clock. Reserve an interrupted preflight
    // on disk and let the real cold start settle it exactly once.
    let call = |s: &Store, cmd: Value| send(s, cmd, now_ms()?);
    let mut d = graph(vec![
        spec("task", "agent", &[]),
        spec("gate", "approval", &["task"]),
    ]);
    d["policy"]["maxAgentTurns"] = json!(1);
    let draft = call(&st, json!({"op":"save","prior":null,"definition":d}))?;
    let f = call(
        &st,
        json!({"op":"control","flow":key(&draft),"action":"start"}),
    )?;
    let p = call(
        &st,
        json!({"op":"preview","flow":key(&f),"nodeId":"task","sessionId":"1",
        "target":{"runtimeId":"run","model":"offline","effort":null,"catalogEpoch":7}}),
    )?;
    reserve(&st, &binding(&f, "task", &p)?, &p, "1", REQUEST, now_ms()?)?;
    drop(st);
    let st = Store::open(&path)?;
    let failed = call(&st, json!({"op":"read","id":f["id"]}))?;
    assert_eq!(failed["state"], "failed");
    let held = call(
        &st,
        json!({"op":"takeOver","flow":key(&failed),"nodeId":"task"}),
    )?;
    assert_eq!(held["state"], "paused");
    drop(st);
    let reopened = Store::open(&path)?;
    let actual = call(&reopened, json!({"op":"read","id":f["id"]}))?;
    assert_eq!(actual["definition"]["nodes"][0]["kind"], "human");
    assert_eq!(actual["nodes"][0]["continuedFrom"]["state"], "failed");
    assert_eq!(
        actual["nodes"][0]["continuedFrom"],
        held["nodes"][0]["continuedFrom"]
    );
    assert_eq!(actual["state"], "paused");
    assert_eq!(actual["usedAgentTurns"], 1);
    assert_eq!(
        reopened.0.query_row(
            "SELECT outcome FROM workflow_attempts WHERE request=?",
            [REQUEST],
            |r| r.get::<_, String>(0)
        )?,
        "failed"
    );
    let st = fixture()?;
    let ready = limited(&st)?;
    st.0.execute(
        "UPDATE workflow_requirements_v1 SET scope=lower(hex(zeroblob(32))) WHERE flow=1",
        [],
    )?;
    assert!(take(&st, &ready, "task").is_err());
    assert_eq!(read(&st, &ready)?["revision"], ready["revision"]);
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM workflow_requirements_v1", [], |r| r
            .get::<_, i64>(
            0
        ))?,
        1
    );
    Ok(())
}

fn take(st: &Store, f: &Value, node: &str) -> Result<Value> {
    send(
        st,
        json!({"op":"takeOver","flow":key(f),"nodeId":node}),
        T + 300,
    )
}

fn limited(st: &Store) -> Result<Value> {
    let mut t = spec("task", "agent", &[]);
    t["role"] = json!("executor");
    t["outputs"] = json!(["diff"]);
    let mut d = graph(vec![t, spec("gate", "approval", &["task"])]);
    d["policy"]["maxAgentTurns"] = json!(1);
    let f = send(
        st,
        json!({"op":"save","prior":null,"definition":d,
        "requirements":[{"nodeId":"task","complexity":"routine","preference":"balanced"}]}),
        T,
    )?;
    assert!(take(st, &f, "task").is_err());
    control(st, &f, "start")
}

#[test]
fn exhausted_turn_can_be_finished_manually_without_releasing_or_laundering_the_rejected_reply(
) -> Result<()> {
    let st = fixture()?;
    let f = limited(&st)?;
    let p = dispatch_first(&st, &f)?;
    let running = read(&st, &f)?;
    assert!(take(&st, &running, "task").is_err());
    inject(
        &st,
        1,
        REQUEST,
        p["prompt"].as_str().unwrap(),
        Some("rejected-original"),
    )?;
    receipt::startup(&st.0, T + 300)?;
    let submitted = control(&st, &read(&st, &f)?, "resume")?;
    assert!(take(&st, &submitted, "task").is_err());
    let no = act(&st, &submitted, "task", "reject", "原补丁缺少边界检查")?;
    assert!(act(&st, &no, "task", "retry", "").is_err());
    assert_eq!(no["nodes"][0]["canTakeOver"], true);
    let held = take(&st, &no, "task")?;
    assert!(take(&st, &no, "task").is_err());
    assert_eq!(held["state"], "paused");
    assert_eq!(held["nodes"][0]["state"], "pending");
    assert_eq!(held["nodes"][0]["attempt"], 1);
    assert_eq!(
        held["nodes"][0]["continuedFrom"],
        json!({"state":"failed","agent":"codex","attempt":1})
    );
    assert_eq!(held["usedAgentTurns"], 1);
    assert_eq!(held["definition"]["policy"], f["definition"]["policy"]);
    let manual = &held["definition"]["nodes"][0];
    assert_eq!(manual["kind"], "human");
    for k in ["agent", "fallback", "role", "energy"] {
        assert!(manual[k].is_null(), "{k}");
    }
    for k in [
        "id",
        "title",
        "dependsOn",
        "goal",
        "context",
        "acceptance",
        "outputs",
        "links",
    ] {
        assert_eq!(manual[k], f["definition"]["nodes"][0][k], "{k}");
    }
    assert!(held.get("requirementsUnavailable").is_none());
    assert_eq!(held["nodes"][0]["result"], "");
    for k in [
        "sessionId",
        "requestId",
        "decision",
        "execution",
        "canTakeOver",
    ] {
        assert!(held["nodes"][0][k].is_null(), "{k}");
    }
    assert!(act(&st, &held, "task", "complete", "too soon").is_err());
    assert!(act(&st, &held, "gate", "approve", "").is_err());
    receipt::startup(&st.0, T + 300)?;
    let ready = control(&st, &read(&st, &held)?, "resume")?;
    assert!(preview(&st, &ready, "task", "1").is_err());
    let submitted = act(&st, &ready, "task", "complete", "人工应用并验证修正补丁")?;
    assert_eq!(submitted["nodes"][0]["attempt"], 2);
    assert_eq!(submitted["nodes"][1]["state"], "waiting");
    let done = act(&st, &submitted, "gate", "approve", "验证记录已核实")?;
    let done = read(&st, &done)?;
    assert_eq!(done["state"], "done");
    assert_eq!(done["usedAgentTurns"], 1);
    assert_eq!(done["nodes"][0]["result"], "人工应用并验证修正补丁");
    assert!(done["nodes"][0]["decision"].is_null());
    assert!(done["events"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["requestId"] == REQUEST && e["rejectionReason"] == "原补丁缺少边界检查"));
    let attempts: (i64, String) = st.0.query_row(
        "SELECT count(*),max(outcome) FROM workflow_attempts WHERE settled IS NOT NULL",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    assert_eq!(attempts, (1, "done".into()));
    Ok(())
}

#[test]
fn manual_continuation_revokes_only_the_unsent_preview_and_preserves_the_gate() -> Result<()> {
    let st = fixture()?;
    let active = limited(&st)?;
    assert_eq!(active["nodes"][0]["canTakeOver"], true);
    let p = preview(&st, &active, "task", "1")?;
    let b = binding(&active, "task", &p)?;
    let held = take(&st, &active, "task")?;
    assert_eq!(held["state"], "paused");
    assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300).is_err());
    assert_eq!(read(&st, &held)?["usedAgentTurns"], 0);
    let mut latest = held;
    for i in 0..130 {
        latest = act(&st, &latest, "task", "correct", &format!("第 {i} 次本地修改"))?;
    }
    assert_eq!(latest["events"].as_array().unwrap().len(), 128);
    let ready = control(&st, &latest, "resume")?;
    let complete = act(&st, &ready, "task", "complete", "本机核验通过")?;
    assert_eq!(complete["nodes"][0]["attempt"], 1);
    assert_eq!(
        complete["nodes"][0]["continuedFrom"],
        json!({"state":"waiting","agent":"codex","attempt":0})
    );
    assert_eq!(complete["nodes"][1]["state"], "waiting");
    assert!(take(&st, &complete, "gate").is_err());
    assert!(take(&st, &complete, "task").is_err());
    Ok(())
}
