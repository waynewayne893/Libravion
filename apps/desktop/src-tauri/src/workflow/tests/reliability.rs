use super::*;

#[test]
fn invalid_workflow_is_retained_without_losing_healthy_projects_or_locks() -> Result<()> {
    let dir = crate::app_data::fixture_dir("local-damage");
    let path = dir.join("workspace.sqlite3");
    let st = Store::open(&path)?;
    st.0.execute_batch(
        "INSERT INTO projects VALUES(1,'Cedar'),(2,'Birch');
        INSERT INTO sessions VALUES(1,1,'One',NULL),(2,2,'Two',NULL);
        UPDATE selection SET project=1,session=1 WHERE id=1;",
    )?;
    let bad = start(&st, vec![spec("task", "agent", &[])])?;
    dispatch_first(&st, &bad)?;
    let ok = start(&st, vec![spec("keep", "human", &[])])?;
    st.0.execute("UPDATE workflows SET snapshot='{}' WHERE id=1", [])?;
    drop(st);
    let st = Store::open(&path)?;
    let rows = send(&st, json!({"op":"list"}), T + 300)?;
    assert_eq!(rows.as_array().unwrap().len(), 2);
    assert!(rows
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v["id"] == 1 && v["unavailable"] == true));
    assert!(read(&st, &bad).is_err());
    assert!(control(&st, &bad, "resume").is_err());
    assert!(ledger::session_clear(&st.0, "codex", "1").is_err());
    assert_eq!(
        st.0.query_row("SELECT snapshot FROM workflows WHERE id=1", [], |r| r
            .get::<_, String>(0))?,
        "{}"
    );
    assert_eq!(
        st.0.query_row(
            "SELECT count(*) FROM workflow_attempts WHERE settled IS NULL",
            [],
            |r| r.get::<_, i64>(0)
        )?,
        1
    );
    // The fixture's absolute deadline may already be past. Retain the
    // unaffected project and prove that new work can still be started.
    assert_eq!(read(&st, &ok)?["id"], ok["id"]);
    let other = start(&st, vec![spec("next", "human", &[])])?;
    let q = send(&st, json!({"op":"queue"}), T + 300)?;
    assert_eq!(q["unavailable"], 1);
    assert!(q["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v["flowId"] == other["id"]));
    st.0.execute_batch("UPDATE selection SET project=2,session=2 WHERE id=1")?;
    let q = execute(&st, None, 2, Command::Queue {}, T + 300)?;
    assert_eq!(q["unavailable"], 0);
    assert!(q["items"].as_array().unwrap().is_empty());
    assert!(ledger::session_clear(&st.0, "codex", "2").is_ok());
    drop(st);
    std::fs::remove_dir_all(dir)?;
    Ok(())
}

#[test]
fn missing_table_is_not_treated_as_a_single_bad_workflow() -> Result<()> {
    let st = fixture()?;
    start(&st, vec![spec("task", "agent", &[])])?;
    st.0.execute_batch("DROP TABLE workflow_attempts")?;
    assert!(receipt::startup(&st.0, T + 300).is_err());
    assert!(queue::read(&st.0, 1, T + 300).is_err());
    Ok(())
}

#[test]
fn exact_failure_releases_only_the_proven_attempt_without_enabling_dependents() -> Result<()> {
    let mut st = fixture()?;
    let f = start(
        &st,
        vec![
            spec("task", "agent", &[]),
            spec("approval", "approval", &["task"]),
        ],
    )?;
    let p = dispatch_first(&st, &f)?;
    inject(&st, 1, REQUEST, p["prompt"].as_str().unwrap(), None)?;
    let turn: i64 =
        st.0.query_row("SELECT id FROM turns WHERE request_id=?", [REQUEST], |r| {
            r.get(0)
        })?;
    st.0.execute("UPDATE turns SET native_id='turn' WHERE id=?", [turn])?;
    let mut proof = crate::native::turn_outcome::Unsuccessful {
        outcome: "interrupted",
        binding: crate::stop::Binding {
            session_id: 1,
            runtime_id: "run".into(),
            request_id: REQUEST.into(),
            thread_id: "foreign".into(),
            turn_id: "turn".into(),
        },
    };
    assert!(st.record_unsuccessful(turn, &proof, false).is_err());
    assert!(!st.0.table_exists(None, "codex_terminal_v1")?);
    assert_eq!(crate::updates::persisted_store_tasks(&st).len(), 2);
    proof.binding.thread_id = "thread-1".into();
    st.record_unsuccessful(turn, &proof, false)?;
    assert!(st.record_unsuccessful(turn, &proof, false).is_err());
    assert_eq!(crate::updates::persisted_store_tasks(&st).len(), 1);
    receipt::startup(&st.0, T + 300)?;
    assert!(crate::updates::persisted_store_tasks(&st).is_empty());
    let f = read(&st, &f)?;
    assert_eq!(f["nodes"][0]["state"], "failed");
    assert_ne!(f["nodes"][1]["state"], "waiting");
    assert!(act(&st, &f, "approval", "approve", "").is_err());
    assert_eq!(
        st.0.query_row("SELECT state FROM turns WHERE id=?", [turn], |r| r
            .get::<_, String>(0))?,
        "unknown"
    );
    Ok(())
}

#[test]
fn delivery_requires_a_public_result_not_a_refusal_placeholder_or_transport_success() -> Result<()>
{
    for answer in [
        "<think>private fixture</think>",
        &"A".repeat(4001),
        "我无法完成此请求。",
        "I can't help with that.",
        "已取消",
        "TODO",
        "N/A",
        "…",
        "本轮已结束，回复过长或含受限内容，未转交正文。请人工核对关联会话。",
    ] {
        let st = fixture()?;
        let f = start(
            &st,
            vec![spec("task", "agent", &[]), spec("peer", "agent", &["task"])],
        )?;
        let p = dispatch_first(&st, &f)?;
        inject(&st, 1, REQUEST, p["prompt"].as_str().unwrap(), Some(answer))?;
        receipt::startup(&st.0, T + 300)?;
        let f = read(&st, &f)?;
        assert_eq!(f["state"], "failed");
        assert_eq!(f["nodes"][0]["state"], "failed");
        assert_eq!(f["nodes"][0]["result"], "");
        assert_ne!(f["nodes"][1]["state"], "waiting");
        assert!(preview(&st, &f, "peer", "2").is_err());
        assert_eq!(
            st.0.query_row(
                "SELECT reply FROM turns WHERE request_id=?",
                [REQUEST],
                |r| r.get::<_, String>(0)
            )?,
            answer
        );
        assert!(crate::updates::persisted_store_tasks(&st).is_empty());
    }
    Ok(())
}

#[test]
fn manual_placeholders_never_advance_but_a_report_about_failure_is_valid() -> Result<()> {
    let st = fixture()?;
    let f = start(
        &st,
        vec![
            spec("note", "human", &[]),
            spec("review", "approval", &["note"]),
        ],
    )?;
    for value in [
        "TBD",
        "Failed",
        "没有结果",
        "---",
        "待补充",
        "已取消",
        "无法执行该任务",
    ] {
        assert!(act(&st, &f, "note", "complete", value).is_err(), "{value}");
    }
    let f = act(
        &st,
        &f,
        "note",
        "complete",
        "实验失败的主要原因是测量样本不足，建议重新抽取样本。",
    )?;
    assert!(act(&st, &f, "review", "approve", "拒绝").is_err());
    assert_eq!(
        act(&st, &f, "review", "approve", "同意补抽样本")?["state"],
        "done"
    );
    Ok(())
}

#[test]
fn damaged_request_identity_never_prevents_a_global_halt_or_frees_a_reservation() -> Result<()> {
    use interlock::{apply, Request::*};
    let st = fixture()?;
    let damaged = start(&st, vec![spec("task", "agent", &[])])?;
    dispatch_first(&st, &damaged)?;
    let healthy = start(&st, vec![spec("other", "agent", &[])])?;
    let p = preview(&st, &healthy, "other", "2")?;
    reserve(
        &st,
        &binding(&healthy, "other", &p)?,
        &p,
        "2",
        OTHER,
        T + 300,
    )?;
    st.0.execute(
        "UPDATE workflow_attempts SET request=CAST(X'FF' AS TEXT) WHERE request=?",
        [REQUEST],
    )?;
    let (state, pending) = apply(&st.0, Halt { revision: 1 }, T + 400)?;
    assert_eq!(state["closed"], true);
    assert_eq!(state["outstanding"], 2);
    assert_eq!(pending.len(), 1);
    let current = send(&st, json!({"op":"read","id":healthy["id"]}), T + 401)?;
    assert_eq!(current["state"], "paused");
    assert!(session_clear(&st.0, "codex", "1").is_err());
    assert!(apply(
        &st.0,
        Release {
            revision: state["revision"].as_i64().unwrap()
        },
        T + 500
    )
    .is_err());
    Ok(())
}
