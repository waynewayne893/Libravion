use super::*;

fn get(st: &Store) -> Result<Value> {
    send(st, json!({"op":"projectBudget"}), T + 300)
}
fn set(st: &Store, current: &Value, turns: u32, parallel: u8) -> Result<Value> {
    send(
        st,
        json!({"op":"setBudget","stamp":current["stamp"],
          "change":{"kind":"limit","maxAgentTurns":turns,"parallel":parallel}}),
        T + 300,
    )
}
fn remove(st: &Store, current: &Value) -> Result<Value> {
    send(
        st,
        json!({"op":"setBudget","stamp":current["stamp"],"change":{"kind":"remove"}}),
        T + 300,
    )
}
fn run(st: &Store) -> Result<Value> {
    start(st, vec![spec("task", "agent", &[])])
}

#[test]
fn budget_is_project_local_explicit_and_survives_reopen_at_zero() -> Result<()> {
    let root = crate::app_data::fixture_dir("budget");
    let path = root.join("test.sqlite3");
    let st = Store::open(&path)?;
    st.0.execute_batch(
        "INSERT INTO projects VALUES(1,'A'),(2,'B');
        INSERT INTO sessions VALUES(1,1,'A',NULL),(2,2,'B',NULL);
        UPDATE selection SET project=1,session=1",
    )?;
    let old = get(&st)?;
    assert_eq!(old["limits"], Value::Null);
    assert_eq!(old["revision"], 0);
    assert!(remove(&st, &old).is_err());
    for bad in [0, 5] {
        assert!(set(&st, &old, 3, bad).is_err());
    }
    for change in [
        json!({"kind":"limit","parallel":1}),
        json!({"kind":"remove","unlimited":true}),
        json!({"kind":"limit","maxAgentTurns":-1,"parallel":1}),
    ] {
        assert!(send(
            &st,
            json!({"op":"setBudget","stamp":old["stamp"],"change":change}),
            T + 300
        )
        .is_err());
    }
    let limited = set(&st, &old, 0, 1)?;
    assert!(set(&st, &old, 5, 1).is_err());
    drop(st);
    let st = Store::open(&path)?;
    assert_eq!(get(&st)?, limited);
    let f = run(&st)?;
    assert!(!f["nodes"][0]["allowed"]
        .as_array()
        .unwrap()
        .contains(&json!("dispatch")));
    assert!(preview(&st, &f, "task", "1").is_err());
    st.0.execute_batch("UPDATE selection SET project=2,session=2")?;
    let other = execute(
        &st,
        None,
        2,
        serde_json::from_value(json!({"op":"projectBudget"}))?,
        T + 300,
    )?;
    assert_eq!(other["revision"], 0);
    assert_ne!(other["stamp"], old["stamp"]);
    assert!(remove(&st, &limited).is_err());
    st.0.execute_batch("UPDATE selection SET project=1,session=1")?;
    let clear = remove(&st, &limited)?;
    assert_eq!(clear["revision"], 2);
    assert_eq!(clear["limits"], Value::Null);
    assert!(preview(&st, &f, "task", "1").is_ok());
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM workflow_project_limits_v1", [], |r| r
            .get::<_, i64>(0))?,
        2
    );
    drop(st);
    let absolute = root.canonicalize()?;
    assert_eq!(path.canonicalize()?.parent(), Some(absolute.as_path()));
    assert!(absolute
        .file_name()
        .unwrap()
        .to_string_lossy()
        .starts_with("libravion-budget-"));
    std::fs::remove_dir_all(absolute)?;
    Ok(())
}

#[test]
fn separate_flows_cannot_both_spend_the_last_project_turn() -> Result<()> {
    let st = fixture()?;
    let current = set(&st, &get(&st)?, 1, 2)?;
    let a = run(&st)?;
    let b = run(&st)?;
    let p = preview(&st, &a, "task", "1")?;
    let q = preview(&st, &b, "task", "2")?;
    assert_eq!(p["projectBudget"], current);
    let ticket = reserve(&st, &binding(&a, "task", &p)?, &p, "1", REQUEST, T + 300)?;
    ticket.active(&st, T + 300)?;
    assert!(reserve(&st, &binding(&b, "task", &q)?, &q, "2", OTHER, T + 300).is_err());
    assert!(set(&st, &current, 3, 2).is_err());
    assert!(preview(&st, &b, "task", "2").is_err());
    let after = get(&st)?;
    assert_eq!(after["usedAgentTurns"], 1);
    assert_eq!(after["outstanding"], 1);
    assert!(after["blocked"].is_string());
    assert_eq!(read(&st, &b)?["usedAgentTurns"], 0);
    inject(&st, 1, REQUEST, p["prompt"].as_str().unwrap(), Some("结果"))?;
    receipt::startup(&st.0, T + 300)?;
    let f = control(&st, &read(&st, &a)?, "resume")?;
    let done = act(&st, &f, "task", "accept", "结果")?;
    assert_eq!(done["state"], "done");
    let after = get(&st)?;
    assert_eq!(after["outstanding"], 0);
    assert_eq!(after["usedAgentTurns"], 1);
    assert!(after["blocked"].is_string());
    Ok(())
}

#[test]
fn unknown_holds_project_slot_even_after_stop_and_failed_attempt_is_not_refunded() -> Result<()> {
    let mut st = fixture()?;
    set(&st, &get(&st)?, 4, 1)?;
    let a = run(&st)?;
    let b = run(&st)?;
    let p = dispatch_first(&st, &a)?;
    inject(&st, 1, REQUEST, p["prompt"].as_str().unwrap(), None)?;
    receipt::startup(&st.0, T + 300)?;
    let a = read(&st, &a)?;
    let b = control(&st, &read(&st, &b)?, "resume")?;
    assert_eq!(a["state"], "unknown");
    assert!(preview(&st, &b, "task", "2").is_err());
    let stopped = control(&st, &a, "stop")?;
    let budget = get(&st)?;
    assert_eq!(budget["outstanding"], 1);
    assert_eq!(budget["unknown"], 1);
    assert!(preview(&st, &b, "task", "2").is_err());
    let turn = st.0.query_row(
        "UPDATE turns SET native_id='confirmed-failure' WHERE request_id=? RETURNING id",
        [REQUEST],
        |row| row.get(0),
    )?;
    st.record_unsuccessful(
        turn,
        &crate::native::turn_outcome::Unsuccessful {
            outcome: "interrupted",
            binding: crate::stop::Binding {
                session_id: 1,
                runtime_id: "run".into(),
                request_id: REQUEST.into(),
                thread_id: "thread-1".into(),
                turn_id: "confirmed-failure".into(),
            },
        },
        false,
    )?;
    act(&st, &stopped, "task", "reconcile", "")?;
    let after = get(&st)?;
    assert_eq!(after["outstanding"], 0);
    assert_eq!(after["usedAgentTurns"], 1);
    assert!(preview(&st, &b, "task", "2").is_ok());
    Ok(())
}

#[test]
fn policy_changes_invalidate_both_open_previews_and_the_final_transport_barrier() -> Result<()> {
    let st = fixture()?;
    let a = run(&st)?;
    let p = preview(&st, &a, "task", "1")?;
    let before = set(&st, &get(&st)?, 2, 2)?;
    assert!(reserve(&st, &binding(&a, "task", &p)?, &p, "1", REQUEST, T + 300).is_err());
    let p = preview(&st, &a, "task", "1")?;
    let ticket = reserve(&st, &binding(&a, "task", &p)?, &p, "1", REQUEST, T + 300)?;
    let b = run(&st)?;
    let q = preview(&st, &b, "task", "2")?;
    let second = reserve(&st, &binding(&b, "task", &q)?, &q, "2", OTHER, T + 300)?;
    ticket.active(&st, T + 300)?;
    second.active(&st, T + 300)?;
    assert!(remove(&st, &before).is_err());
    let current = set(&st, &get(&st)?, 0, 1)?;
    assert!(ticket.active(&st, T + 300).is_err());
    assert!(second.active(&st, T + 300).is_err());
    remove(&st, &current)?;
    assert!(ticket.active(&st, T + 300).is_err());
    assert_eq!(get(&st)?["outstanding"], 2);
    Ok(())
}

#[test]
fn corrupt_policy_is_read_only_for_dispatch_but_does_not_prevent_stopping() -> Result<()> {
    let st = fixture()?;
    let a = run(&st)?;
    st.0.execute_batch("CREATE TABLE workflow_project_limits_v1(incorrect TEXT)")?;
    let view = read(&st, &a)?;
    assert_eq!(view["budgetUnavailable"], true);
    assert!(get(&st).is_err());
    assert!(preview(&st, &a, "task", "1").is_err());
    assert_eq!(control(&st, &view, "stop")?["state"], "stopped");
    Ok(())
}
