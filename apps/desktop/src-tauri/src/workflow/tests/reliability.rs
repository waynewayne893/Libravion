use super::*;

#[test]
fn earlier_events_page_by_sequence_without_revoking_a_preview_or_changing_the_run() -> Result<()> {
    let st = fixture()?;
    let mut f = start(&st, vec![spec("task", "agent", &[])])?;
    // The clock intentionally stays still across several hundred revisions.
    for i in 0..260 {
        f = act(&st, &f, "task", "correct", &format!("核对第 {i} 项"))?;
    }
    let p = preview(&st, &f, "task", "1")?;
    let binding = binding(&f, "task", &p)?;
    let page = |before: i64| json!({"op":"earlierEvents","flow":key(&f),"before":before});
    let tail = f["events"].as_array().unwrap();
    assert_eq!(tail.len(), 128);
    let mut seq = tail[0]["seq"].as_i64().unwrap();
    let last = tail.last().unwrap()["seq"].as_i64().unwrap();
    let mut seen = tail.clone();
    let mut pages = 0;
    while seq > 1 {
        let r = send(&st, page(seq), T + 300)?;
        assert_eq!(r["flow"], key(&f));
        assert_eq!(r["projectId"], 1);
        assert_eq!(r["before"], seq);
        let mut older = r["events"].as_array().unwrap().clone();
        assert_eq!(older.len(), (seq - 1).min(128) as usize);
        seq = older[0]["seq"].as_i64().unwrap();
        older.extend(seen);
        seen = older;
        pages += 1;
    }
    assert_eq!(pages, 2);
    assert_eq!(seen.len(), last as usize);
    for (index, e) in seen.iter().enumerate() {
        assert_eq!(e["seq"], index + 1);
    }
    for bad in [-1, 0, 1, last + 1, i64::MAX] {
        assert!(send(&st, page(bad), T + 300).is_err());
    }
    let mut stale = page(last);
    stale["flow"]["revision"] = json!(1);
    assert!(send(&st, stale, T + 300).is_err());
    assert!(execute(&st, None, 2, serde_json::from_value(page(last))?, T + 300).is_err());
    assert_eq!(read(&st, &f)?, f);
    assert_eq!(f["usedAgentTurns"], 0);
    reserve(&st, &binding, &p, "1", REQUEST, T + 300)?;
    assert!(send(&st, page(last), T + 300).is_err());
    Ok(())
}

#[test]
fn earlier_events_refuse_missing_rows_inside_the_requested_page() -> Result<()> {
    let st = fixture()?;
    let f = start(&st, vec![spec("a", "human", &[]), spec("b", "human", &[])])?;
    let cursor = f["events"].as_array().unwrap().last().unwrap()["seq"]
        .as_i64()
        .unwrap();
    assert!(cursor > 2);
    let read = json!({"op":"earlierEvents","flow":key(&f),"before":cursor});
    assert!(send(&st, read.clone(), T + 300).is_ok());
    let rev: i64 = st.0.query_row(
        "SELECT revision FROM workflow_events WHERE flow=1 AND seq=1",
        [],
        |r| r.get(0),
    )?;
    let change = "UPDATE workflow_events SET revision=? WHERE flow=1 AND seq=1";
    assert_eq!(st.0.execute(change, [99999])?, 1);
    assert!(send(&st, read.clone(), T + 300).is_err());
    assert_eq!(st.0.execute(change, [rev])?, 1);
    assert!(send(&st, read.clone(), T + 300).is_ok());
    assert_eq!(
        st.0.execute("DELETE FROM workflow_events WHERE flow=1 AND seq=2", [])?,
        1
    );
    assert!(send(&st, read, T + 300).is_err());
    Ok(())
}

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

#[test]
fn handoff_is_complete_at_the_character_limit_and_explains_overflow_without_replay() -> Result<()> {
    let boundary = format!("{}末尾🧪", "样".repeat(3997));
    assert_eq!(boundary.chars().count(), 4000);
    let (st, f) = submitted(&boundary)?;
    let accepted = act(&st, &f, "task", "accept", &boundary)?;
    let p = preview(&st, &accepted, "peer", "2")?;
    assert!(p["prompt"].as_str().unwrap().contains(&boundary));

    let st = fixture()?;
    let f = start(&st, vec![spec("task", "agent", &[]), spec("peer", "agent", &["task"])])?;
    let p = dispatch_first(&st, &f)?;
    let overflow = format!("{boundary}尾");
    inject(&st, 1, REQUEST, p["prompt"].as_str().unwrap(), Some(&overflow))?;
    receipt::startup(&st.0, T + 300)?;
    let shown = read(&st, &f)?;
    let detail = shown["nodes"][0]["detail"].as_str().unwrap();
    assert!(detail.contains("4000") && detail.contains("原会话"), "{detail}");
    assert_eq!(shown["nodes"][0]["result"], "");
    assert_eq!(shown["usedAgentTurns"], 1);
    assert!(preview(&st, &shown, "peer", "2").is_err());
    let saved: String = st.0.query_row("SELECT reply FROM turns WHERE request_id=?", [REQUEST], |r| r.get(0))?;
    assert_eq!(saved, overflow);
    Ok(())
}

#[test]
fn approval_edges_do_not_silently_share_an_earlier_unselected_result() -> Result<()> {
    for explicit in [false, true] {
        let st = fixture()?;
        let inputs: &[&str] = if explicit { &["ready", "source"] } else { &["ready"] };
        let f = start(&st, vec![
            spec("source", "human", &[]),
            spec("ready", "approval", &["source"]),
            spec("task", "agent", inputs),
        ])?;
        let full = format!("{}end-of-approved-dataset", "项".repeat(3600));
        let f = act(&st, &f, "source", "complete", &full)?;
        let f = act(&st, &f, "ready", "approve", "允许核对已选择的资料")?;
        let p = preview(&st, &f, "task", "1")?;
        assert_eq!(p["reviewInputs"], true);
        let prompt = p["prompt"].as_str().unwrap();
        assert!(prompt.contains("允许核对已选择的资料"));
        assert_eq!(prompt.contains(&full), explicit);
        assert_eq!(prompt.contains("end-of-approved-dataset"), explicit);
    }
    Ok(())
}

#[test]
fn delivery_requires_explicit_acceptance_even_when_provider_finished() -> Result<()> {
    let mut unsafe_replies = Vec::new();
    for answer in ["抱歉，我不能完成这项任务。", "Sorry, I cannot complete this task.", "暂未完成，等待补充数据。", "I will get back to you tomorrow.", "测量值为 42。"] {
        let st = fixture()?;
        let f = start(&st, vec![spec("task", "agent", &[]), spec("peer", "agent", &["task"])])?;
        let p = dispatch_first(&st, &f)?;
        inject(&st, 1, REQUEST, p["prompt"].as_str().unwrap(), Some(answer))?;
        let mut loaded = Flow::load(&st.0, 1, 1)?;
        loaded.settle(&st.0, None, 0, T + 300, false)?;
        loaded.advance(&st.0)?;
        loaded.save(&st.0, T + 300)?;
        let f = read(&st, &f)?;
        let unlocked = preview(&st, &f, "peer", "2").is_ok();
        if f["nodes"][0]["state"] != "submitted" || unlocked {
            unsafe_replies.push((answer, f["nodes"][0]["state"].clone(), unlocked));
        }
        assert!(crate::updates::persisted_store_tasks(&st).is_empty());
    }
    assert!(unsafe_replies.is_empty(), "reply, state, downstream preview: {unsafe_replies:?}");
    Ok(())
}

fn submitted(answer: &str) -> Result<(Store, Value)> {
    let st = fixture()?;
    let mut d = graph(vec![spec("task", "agent", &[]), spec("peer", "agent", &["task"])]);
    d["goal"] = json!("严禁修改数据库");
    let f = control(&st, &save(&st, d)?, "start")?;
    let p = dispatch_first(&st, &f)?;
    let prompt = p["prompt"].as_str().unwrap();
    assert!(prompt.contains("严禁修改数据库"));
    inject(&st, 1, REQUEST, prompt, Some(answer))?;
    receipt::startup(&st.0, T + 300)?;
    let paused = read(&st, &f)?;
    assert!(act(&st, &paused, "task", "accept", answer).is_err());
    let active = control(&st, &paused, "resume")?;
    Ok((st, active))
}

#[test]
fn outputs_bind_the_reviewed_prompt_and_rejections_survive_retry() -> Result<()> {
    let st = fixture()?;
    let mut task = spec("task", "agent", &[]);
    for outputs in [json!(["diff","diff"]), json!(["publish"]), json!(["../project"])] {
        task["outputs"] = outputs;
        assert!(save(&st, graph(vec![task.clone()])).is_err());
    }
    task["outputs"] = json!(["diff","verification"]);
    let mut gate = spec("gate", "approval", &["task"]);
    gate["outputs"] = json!(["diff"]);
    assert!(save(&st, graph(vec![task.clone(),gate])).is_err());
    let f = start(&st, vec![task, spec("gate","approval",&["task"])])?;
    let p = dispatch_first(&st, &f)?;
    let prompt = p["prompt"].as_str().unwrap();
    assert!(prompt.contains("预期交付物") && prompt.contains("verification"));
    let inflight = read(&st, &f)?;
    assert_eq!(inflight["nodes"][0]["execution"]["attemptOutcome"], "running");
    inject(&st, 1, REQUEST, prompt, Some("Diff prepared"))?;
    receipt::startup(&st.0, T + 300)?;
    let f = control(&st, &read(&st, &f)?, "resume")?;
    let n = &f["nodes"][0];
    assert_eq!(n["execution"]["attemptOutcome"], "done");
    assert_eq!(n["decision"]["kind"], "pending");
    let rejected = act(&st, &f, "task", "reject", "缺少回归测试")?;
    let reopened = read(&st, &rejected)?;
    let n = &reopened["nodes"][0];
    assert_eq!(n["execution"]["attemptOutcome"], "done");
    assert_eq!(n["state"], "failed");
    assert_eq!(n["result"], "");
    assert_eq!(n["decision"], json!({"kind":"rejected","reason":"缺少回归测试"}));
    assert_eq!(n["requestId"], REQUEST);
    let retried = act(&st, &reopened, "task", "retry", "")?;
    assert!(retried["nodes"][0].get("decision").is_none());
    assert!(retried["nodes"][0].get("execution").is_none());
    assert_eq!(retried["usedAgentTurns"], 1);
    assert!(retried["events"].as_array().unwrap().iter().any(|e|
        e["rejectionReason"]=="缺少回归测试" && e["requestId"]==REQUEST && e["attempt"]==1));
    Ok(())
}

#[test]
fn approval_decisions_are_distinct_from_provider_results() -> Result<()> {
    let st = fixture()?;
    let f = start(&st, vec![spec("gate", "approval", &[])])?;
    assert_eq!(f["nodes"][0]["decision"]["kind"], "pending");
    let rejected = act(&st, &f, "gate", "reject", "补做核验")?;
    assert_eq!(rejected["nodes"][0]["decision"], json!({"kind":"rejected","reason":"补做核验"}));
    assert!(rejected["nodes"][0].get("execution").is_none());
    let retry = act(&st, &rejected, "gate", "retry", "")?;
    assert!(act(&st, &retry, "gate", "approve", "核验通过").is_err());
    let ready = control(&st, &retry, "resume")?;
    let approved = act(&st, &ready, "gate", "approve", "核验通过")?;
    assert_eq!(approved["nodes"][0]["decision"]["kind"], "approved");
    assert_eq!(approved["usedAgentTurns"], 0);
    Ok(())
}

#[test]
fn agent_acceptance_binds_result_revision_criteria_and_native_source() -> Result<()> {
    for answer in ["失败原因是采样不足，应重新取样。", "Error: timeout. Root cause was a missing response.", "已测得 42 个样本。"] {
        let (st, f) = submitted(answer)?;
        assert_eq!(f["nodes"][0]["allowed"], json!(["accept","reject"]));
        for op in ["approve", "complete", "dispatch", "retry", "correct"] {
            assert!(act(&st, &f, "task", op, "").is_err());
        }
        assert!(act(&st, &f, "task", "accept", "replacement").is_err());
        let accepted = act(&st, &f, "task", "accept", answer)?;
        assert_eq!(accepted["nodes"][0]["attempt"], 1);
        assert_eq!(accepted["nodes"][0]["decision"]["kind"], "accepted");
        assert_eq!(accepted["usedAgentTurns"], 1);
        assert!(act(&st, &f, "task", "accept", answer).is_err());
        let p = preview(&st, &accepted, "peer", "2")?;
        assert_eq!(p["reviewInputs"], true);
        let revoked = act(&st, &accepted, "task", "revoke", "证据变化")?;
        assert_eq!(revoked["state"], "stopped");
        assert_eq!(revoked["nodes"][0]["decision"],json!({"kind":"revoked","reason":"证据变化"}));
        assert!(preview(&st, &revoked, "peer", "2").is_err());
    }
    for damage in [
        "UPDATE turns SET reply='changed'",
        "UPDATE workflows SET snapshot=json_set(snapshot,'$.definition.nodes[0].acceptance','changed')",
        "UPDATE workflows SET snapshot=json_set(snapshot,'$.definition.nodes[0].outputs',json('[\"diff\"]'))",
        "UPDATE sessions SET project=2 WHERE id=1",
        "UPDATE workflow_interlock SET closed=1",
    ] {
        let (st, f) = submitted("report")?;
        st.0.execute_batch(damage)?;
        assert!(act(&st, &f, "task", "accept", "report").is_err(), "{damage}");
    }
    Ok(())
}

#[test]
fn refusal_can_be_rejected_without_spending_or_replaying_and_legacy_done_is_inert() -> Result<()> {
    let (st, f) = submitted("暂未完成，等待补充数据。")?;
    let rejected = act(&st, &f, "task", "reject", "缺少数据")?;
    assert_eq!(rejected["state"], "failed");
    assert_eq!(rejected["usedAgentTurns"], 1);
    assert!(preview(&st, &rejected, "peer", "2").is_err());
    let (st, f) = submitted("report")?;
    let accepted = act(&st, &f, "task", "accept", "report")?;
    st.0.execute_batch("UPDATE workflow_events SET event=json_remove(event,'$.accepted')")?;
    assert!(preview(&st, &accepted, "peer", "2").is_err());
    let old = read(&st, &accepted)?;
    assert_eq!(old["state"], "stopped");
    assert_eq!(old["nodes"][0]["result"], "report");
    assert_eq!(read(&st, &old)?["revision"],old["revision"]);
    Ok(())
}

#[test]
fn local_stop_targets_only_registered_owner_and_late_reply_cannot_be_delivered() -> Result<()> {
    let st = fixture()?;
    let f = start(&st, vec![spec("task", "agent", &[])])?;
    let p = dispatch_first(&st, &f)?;
    inject(&st, 1, REQUEST, p["prompt"].as_str().unwrap(), Some("late result"))?;
    let ctrl = crate::stop::Control::default();
    ctrl.reserve_workflow("run", 1, REQUEST, "thread-1", || Ok(()))?;
    let host = Host::new(crate::app_data::fixture_dir("stop-scoped"));
    let stopped = control(&st, &read(&st, &f)?, "stop")?;
    assert_eq!(interlock::cancel_stopped(&ctrl, &host, &stopped),1);
    assert!(ctrl.requested()?);
    receipt::startup(&st.0, T + 300)?;
    let f = read(&st, &stopped)?;
    assert_eq!(f["state"], "stopped");
    assert_eq!(f["nodes"][0]["result"], "");
    Ok(())
}

#[test]
fn moved_history_and_null_commits_cannot_supply_workflow_evidence() -> Result<()> {
    let st = fixture()?;
    let f = start(&st, vec![spec("task", "agent", &[])])?;
    st.0.execute_batch("UPDATE sessions SET thread='foreign' WHERE id=1;
        INSERT INTO session_lifecycle(session, archived, revision) VALUES (1,0,1)")?;
    assert!(preview(&st, &f, "task", "1").is_err());
    assert!(preview(&st, &f, "task", "2").is_ok());
    assert!(!validation::valid_link(&"0".repeat(40)));
    assert!(!validation::valid_link(&format!("https://github.com/example/repo/commit/{}", "0".repeat(40))));
    Ok(())
}
