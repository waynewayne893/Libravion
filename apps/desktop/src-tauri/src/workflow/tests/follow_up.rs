use super::*;

const RESULT: &str = "41。不要转交这一句";

fn review(st: &Store, budget: u8, depth: u8) -> Result<Value> {
    let mut source = spec("task", "agent", &[]);
    source["fallback"] = json!("deepseek-harness");
    let mut d = graph(vec![source, spec("gate", "approval", &["task"])]);
    d["policy"]["maxAgentTurns"] = json!(budget);
    d["policy"]["maxDepth"] = json!(depth);
    let f = control(st, &save(st, d)?, "start")?;
    let p = dispatch_first(st, &f)?;
    inject(st, 1, REQUEST, p["prompt"].as_str().unwrap(), Some(RESULT))?;
    receipt::startup(&st.0, T + 300)?;
    let f = control(st, &read(st, &f)?, "resume")?;
    act(st, &f, "task", "accept", RESULT)
}

fn question(f: &Value, mode: &str) -> Value {
    json!({"op":"followUp","flow":key(f),"nodeId":"gate","sourceId":"task","mode":mode,
           "question":"按原始输入 17 和 24 重算并写明验证依据。","excerpt":"41"})
}

#[test]
fn choice_before_first_approval_preserves_original_edges_and_default_path() -> Result<()> {
    let st = fixture()?;
    let f = review(&st, 1, 4)?;
    assert_eq!(
        f["nodes"][1]["followUp"],
        json!({"sourceId":"task","auditors":[]})
    );
    assert!(send(&st, question(&f, "auditor"), T + 300).is_err());
    let q = question(&f, "human");
    let extended = send(&st, q.clone(), T + 300)?;
    assert_eq!(extended["definition"]["policy"], f["definition"]["policy"]);
    assert_eq!(
        extended["definition"]["nodes"][1]["dependsOn"],
        json!(["task", "supplement-check-2"])
    );
    assert_eq!(extended["nodes"][1]["state"], "blocked");
    assert_eq!(extended["nodes"][2]["result"], "41");
    assert_eq!(extended["nodes"][3]["state"], "waiting");
    assert!(act(&st, &extended, "gate", "approve", "").is_err());
    assert!(send(&st, q, T + 300).is_err());
    let delivered = act(&st, &extended, "supplement-check-2", "complete", "17+24=41")?;
    assert!(delivered["nodes"][1].get("followUp").is_none());
    assert!(send(&st, question(&delivered, "human"), T + 300).is_err());
    let done = act(&st, &delivered, "gate", "approve", "补证一致")?;
    assert_eq!(done["state"], "done");
    assert_eq!(read(&st, &done)?["usedAgentTurns"], 1);

    let st = fixture()?;
    let f = review(&st, 1, 3)?;
    assert!(f["nodes"][1].get("followUp").is_none());
    assert!(send(&st, question(&f, "human"), T + 300).is_err());
    assert_eq!(act(&st, &f, "gate", "approve", "")?["state"], "done");
    Ok(())
}

#[test]
fn independent_branch_has_no_grants_and_receives_only_verified_scope() -> Result<()> {
    let st = fixture()?;
    let f = review(&st, 2, 4)?;
    assert_eq!(
        f["nodes"][1]["followUp"]["auditors"],
        json!(["antigravity", "minimax-code"])
    );
    let f = send(&st, question(&f, "auditor"), T + 300)?;
    let spec = &f["definition"]["nodes"][3];
    assert_eq!(spec["agent"], Value::Null);
    assert_eq!(spec["role"], "auditor");
    assert_eq!(spec["dependsOn"], json!(["supplement-input-2"]));
    assert_eq!(f["usedAgentTurns"], 1);
    let assign = |agent: &str| {
        send(
            &st,
            json!({"op":"node","nodeId":spec["id"],"flow":key(&f),"action":"assign","agent":agent,"text":"","evidence":[]}),
            T + 300,
        )
    };
    assert!(assign("codex").is_err());
    assert!(assign("deepseek-harness").is_err());
    let f = assign("antigravity")?;
    let flow = Flow::load(&st.0, 1, f["id"].as_i64().unwrap())?;
    flow.verify_inputs(
        &st,
        3,
        crate::workflow::dependencies::Sources::Inspect(None),
    )?;
    let (_, message) = flow.message(&st, 3)?;
    assert!(message.contains("41") && message.contains("17 和 24"));
    assert!(!message.contains("不要转交") && !message.contains("feature_1"));
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM workflow_attempts", [], |r| r
            .get::<_, i64>(0))?,
        1
    );
    Ok(())
}

#[test]
fn invalid_branch_is_atomic_and_cannot_borrow_authority_from_an_old_decision() -> Result<()> {
    let st = fixture()?;
    let f = review(&st, 2, 6)?;
    for (field, bad) in [
        ("sourceId", json!("gate")),
        ("excerpt", json!("42")),
        ("excerpt", json!(" 41")),
        ("question", json!("")),
        ("question", json!("<think>internal</think>")),
        ("mode", json!("auto")),
        ("agent", json!("antigravity")),
        ("nodeId", json!("task")),
    ] {
        let mut q = question(&f, "human");
        q[field] = bad;
        assert!(send(&st, q, T + 300).is_err(), "{field}");
        assert_eq!(read(&st, &f)?, f);
    }
    let paused = control(&st, &f, "pause")?;
    assert!(send(&st, question(&paused, "human"), T + 300).is_err());
    let resumed = control(&st, &paused, "resume")?;
    assert!(send(&st, question(&f, "human"), T + 300).is_err());
    st.0.execute_batch("UPDATE turns SET reply='41。已变动'")?;
    assert!(send(&st, question(&resumed, "auditor"), T + 300).is_err());
    assert_eq!(read(&st, &resumed)?["revision"], resumed["revision"]);
    Ok(())
}

#[test]
fn parallel_answers_are_not_unilaterally_split_for_a_new_review() -> Result<()> {
    let st = fixture()?;
    let mut d = graph(vec![
        spec("task", "agent", &[]),
        spec("peer", "agent", &[]),
        spec("gate", "approval", &["task", "peer"]),
    ]);
    d["policy"]["parallel"] = json!(2);
    let f = control(&st, &save(&st, d)?, "start")?;
    let a = dispatch_first(&st, &f)?;
    let f = read(&st, &f)?;
    let b = preview(&st, &f, "peer", "2")?;
    reserve(&st, &binding(&f, "peer", &b)?, &b, "2", OTHER, T + 300)?;
    inject(&st, 1, REQUEST, a["prompt"].as_str().unwrap(), Some(RESULT))?;
    inject(
        &st,
        2,
        OTHER,
        b["prompt"].as_str().unwrap(),
        Some("第二份证据"),
    )?;
    receipt::startup(&st.0, T + 300)?;
    let f = control(&st, &read(&st, &f)?, "resume")?;
    let f = act(&st, &f, "task", "accept", RESULT)?;
    let f = act(&st, &f, "peer", "accept", "第二份证据")?;
    assert!(f["nodes"][2].get("followUp").is_none());
    for mode in ["human", "auditor"] {
        assert!(send(&st, question(&f, mode), T + 300).is_err());
    }
    assert_eq!(
        act(&st, &f, "gate", "approve", "已对照两份结果")?["state"],
        "done"
    );
    Ok(())
}

// Real on-disk SQLite closes and Store::open startup. One parallel reply is
// proven, the other was interrupted. No provider is connected during reopen.
#[test]
fn cold_reopen_parallel_unknown_reconciliation_follow_up_and_sequential_join() -> Result<()> {
    let root = crate::app_data::fixture_dir("parallel-join");
    let path = root.join("isolated.sqlite3");
    let st = Store::open(&path)?;
    st.0.execute_batch(
        "INSERT INTO projects VALUES(1,'Cedar');
          INSERT INTO sessions VALUES(1,1,'A',NULL),(2,1,'B',NULL);
          UPDATE selection SET project=1,session=1 WHERE id=1",
    )?;
    let call = |st: &Store, req: Value| send(st, req, now_ms()?);
    let read_now = |st: &Store| call(st, json!({"op":"read","id":1}));
    let action = |st: &Store, f: &Value, node: &str, name: &str, text: &str| {
        call(
            st,
            json!({
                "op":"node","nodeId":node,"action":name,"flow":key(f),"text":text,"agent":null,"evidence":[]
            }),
        )
    };
    let switch = |st: &Store, f: &Value, name: &str| {
        call(st, json!({"op":"control","flow":key(f),"action":name}))
    };
    let mut d = graph(vec![
        spec("task", "agent", &[]),
        spec("peer", "agent", &[]),
        spec("gate", "approval", &["task"]),
        spec("join", "approval", &["gate", "peer"]),
    ]);
    d["policy"]["parallel"] = json!(2);
    let draft = call(&st, json!({"op":"save","definition":d,"prior":null}))?;
    let active = switch(&st, &draft, "start")?;
    let mut f = active;
    for (node, session, req, reply) in [
        ("task", "1", REQUEST, Some(RESULT)),
        ("peer", "2", OTHER, None),
    ] {
        let p = call(
            &st,
            json!({"op":"preview","nodeId":node,"sessionId":session,"flow":key(&f),
            "target":{"runtimeId":"run","model":"offline","effort":null,"catalogEpoch":7}}),
        )?;
        let b = binding(&f, node, &p)?;
        reserve(&st, &b, &p, session, req, now_ms()?)?;
        inject_at(
            &st,
            session.parse()?,
            req,
            p["prompt"].as_str().unwrap(),
            reply,
            now_ms()?,
        )?;
        f = read_now(&st)?;
    }
    let id = |i: usize| f["nodes"][i]["execution"]["instanceId"].clone();
    assert!(id(0).is_string() && id(1).is_string());
    assert_ne!(id(0), id(1));
    drop(st);
    let st = Store::open(&path)?;
    let reopened = read_now(&st)?;
    assert_eq!(reopened["state"], "unknown");
    assert_eq!(reopened["nodes"][0]["state"], "submitted");
    assert_eq!(reopened["nodes"][1]["state"], "unknown");
    assert!(ledger::session_clear(&st.0, "codex", "2").is_err());
    assert!(action(&st, &reopened, "task", "accept", RESULT).is_err());
    assert!(switch(&st, &reopened, "resume").is_err());
    drop(st);
    let st = Store::open(&path)?;
    assert_eq!(read_now(&st)?, reopened);
    st.0.execute("UPDATE turns SET reply='第二份证据',state='completed',native_id='peer-receipt' WHERE request_id=?",[OTHER])?;
    let paused = action(&st, &reopened, "peer", "reconcile", "")?;
    assert_eq!(paused["state"], "paused");
    let active = switch(&st, &paused, "resume")?;
    let f = action(&st, &active, "peer", "accept", "第二份证据")?;
    let f = action(&st, &f, "task", "accept", RESULT)?;
    let f = call(&st, question(&f, "human"))?;
    drop(st);
    let st = Store::open(&path)?;
    let after = read_now(&st)?;
    assert_eq!(after["state"], "paused");
    assert_eq!(after["definition"], f["definition"]);
    assert_eq!(after["nodes"][4]["result"], "41");
    assert_eq!(after["nodes"][5]["state"], "waiting");
    assert!(!after["nodes"][5]["allowed"]
        .as_array()
        .unwrap()
        .contains(&json!("complete")));
    let f = switch(&st, &after, "resume")?;
    assert!(action(&st, &f, "join", "approve", "").is_err());
    let f = action(&st, &f, "supplement-check-3", "complete", "17+24=41")?;
    let f = action(&st, &f, "gate", "approve", "")?;
    let done = action(&st, &f, "join", "approve", "")?;
    assert_eq!(done["state"], "done");
    assert_eq!(done["usedAgentTurns"], 2);
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM turns", [], |r| r.get::<_, i64>(0))?,
        2
    );
    drop(st);
    let st = Store::open(&path)?;
    assert_eq!(read_now(&st)?, done);
    assert_eq!(
        st.0.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))?,
        "ok"
    );
    drop(st);
    let absolute = root.canonicalize()?;
    assert_eq!(path.canonicalize()?.parent(), Some(absolute.as_path()));
    assert!(absolute
        .file_name()
        .unwrap()
        .to_string_lossy()
        .starts_with("libravion-parallel-join-"));
    std::fs::remove_dir_all(absolute)?;
    Ok(())
}
