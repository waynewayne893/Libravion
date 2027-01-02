use super::*;

const PRIVATE: &str = "41。其余属于私有草稿";
const THIRD: &str = "d9a8edee-51a1-46fe-a847-f0db1f203122";

fn publish(st: &Store, flow: &Value, excerpt: &str) -> Result<Value> {
    let host =
        Host::new(std::env::temp_dir().join(format!("empty-workflow-host-{}", std::process::id())));
    execute(
        st,
        Some(&host),
        1,
        serde_json::from_value(json!({
            "op":"publish", "flow":key(flow), "nodeId":"task", "excerpt":excerpt
        }))?,
        T + 300,
    )
}

fn task(input: Option<&Value>) -> Value {
    let mut n = spec("task", "agent", &[]);
    if let Some(note) = input {
        n["projectNotes"] = json!([note]);
    }
    n
}

fn submit(st: &Store, input: Option<&Value>, request: &str, reply: &str) -> Result<Value> {
    let f = start(st, vec![task(input)])?;
    let sid = if input.is_some() { "2" } else { "1" };
    let p = preview(st, &f, "task", sid)?;
    let mut b = binding(&f, "task", &p)?;
    if input.is_some() {
        assert_eq!(p["reviewInputs"], true);
        assert!(reserve(st, &b, &p, sid, request, T + 300).is_err());
        b.reviewed_inputs = Some(b.digest.clone());
        let prompt = p["prompt"].as_str().unwrap();
        assert!(prompt.contains("已验收工作流摘录"));
        assert!(!prompt.contains("私有草稿") && !prompt.contains(REQUEST));
    }
    reserve(st, &b, &p, sid, request, T + 300)?;
    inject(
        st,
        sid.parse()?,
        request,
        p["prompt"].as_str().unwrap(),
        Some(reply),
    )?;
    receipt::startup(&st.0, T + 300)?;
    control(st, &read(st, &f)?, "resume")
}

fn original(st: &Store) -> Result<Value> {
    let f = submit(st, None, REQUEST, PRIVATE)?;
    let done = act(st, &f, "task", "accept", PRIVATE)?;
    publish(st, &done, "41")?;
    project_notes::pick(st, "41", "full")
}

#[test]
fn selected_input_sources_are_versioned_scoped_and_do_not_consume_the_preview() -> Result<()> {
    let st = fixture()?;
    let pick = original(&st)?;
    project_notes::note(&st, 7, 1, "not-an-excerpt")?;
    let manual = project_notes::pick(&st, "not-an-excerpt", "extract")?;
    let mut n = task(None);
    n["projectNotes"] = json!([manual, pick]);
    let f = start(&st, vec![n])?;
    let p = preview(&st, &f, "task", "2")?;
    let mut b = binding(&f, "task", &p)?;
    b.reviewed_inputs = Some(b.digest.clone());
    let request = json!({"op":"inputSources","flow":key(&f),"nodeId":"task"});
    let expected = json!({
        "projectId":1, "flow":key(&f), "nodeId":"task", "checkedAt":T+300,
        "items":[{"id":manual["id"],"version":1,"mode":"extract","sources":[]},
            {"id":pick["id"],"version":1,"mode":"full","sources":[{
            "entryId":pick["id"],"version":1,"flowId":1,"nodeId":"task","attempt":1
        }]}]
    });
    assert_eq!(send(&st, request.clone(), T + 300)?, expected);
    assert!(execute(
        &st,
        None,
        2,
        serde_json::from_value(request.clone())?,
        T + 300
    )
    .is_err());
    for (k, v) in [
        ("nodeId", json!("foreign")),
        ("flow", json!({"id":f["id"],"revision":1})),
        ("item", pick.clone()),
    ] {
        let mut other = request.clone();
        other[k] = v;
        assert!(send(&st, other, T + 300).is_err());
    }
    assert_eq!(read(&st, &f)?, f);
    assert!(!p["prompt"].as_str().unwrap().contains("flowId"));
    reserve(&st, &b, &p, "2", OTHER, T + 300)?;
    assert!(send(&st, request, T + 300).is_err());
    Ok(())
}

#[test]
fn publishing_requires_final_acceptance_and_exact_human_selection_in_current_flow() -> Result<()> {
    let st = fixture()?;
    let f = submit(&st, None, REQUEST, PRIVATE)?;
    assert!(publish(&st, &f, "41").is_err());
    let done = act(&st, &f, "task", "accept", PRIVATE)?;
    assert_eq!(done["state"], "done");
    for excerpt in ["", " 41", "42", "41草稿", "41\n"] {
        assert!(publish(&st, &done, excerpt).is_err());
    }
    st.0.execute_batch(
        "INSERT INTO temp.project_context_approvals(project_id,stage,ticket,digest,issued)
        VALUES (1,'preview','stale',x'01',1),(2,'preview','other',x'01',1)",
    )?;
    let recorded = publish(&st, &done, "41")?;
    assert_eq!(recorded["nodes"][0]["publicationCount"], 1);
    assert_eq!(recorded["usedAgentTurns"], 1);
    let event = recorded["events"].as_array().unwrap().last().unwrap();
    assert_eq!(event["result"], "");
    assert!(event["label"].as_str().unwrap().contains("保存成果摘录"));
    assert!(publish(&st, &done, "私有草稿").is_err());
    assert!(publish(&st, &recorded, "41").is_err());
    assert_eq!(
        st.0.query_row(
            "SELECT group_concat(ticket) FROM temp.project_context_approvals",
            [],
            |r| r.get::<_, String>(0)
        )?,
        "other"
    );
    let pick = project_notes::pick(&st, "41", "full")?;
    let cmd = json!({"op":"readNote","item":pick});
    let text = send(&st, cmd.clone(), T + 300)?.to_string();
    assert!(text.contains("41") && !text.contains("私有草稿") && !text.contains(REQUEST));
    st.0.execute_batch("UPDATE selection SET project=2,session=3")?;
    assert!(execute(&st, None, 2, serde_json::from_value(cmd)?, T + 300).is_err());
    assert!(publish(&st, &recorded, "草稿").is_err());
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM project_context_revisions", [], |r| {
            r.get::<_, i64>(0)
        })?,
        1
    );
    Ok(())
}

#[test]
fn publication_status_is_local_to_the_attempt_and_preserves_withdrawn_history() -> Result<()> {
    let st = fixture()?;
    let first = original(&st)?;
    let one = read(&st, &json!({"id":1}))?;
    let info = &one["nodes"][0]["publicationSummary"];
    assert_eq!(info["projectId"], 1);
    assert_eq!(info["visibility"], "project");
    assert_eq!(info["sourceState"], "accepted");
    assert_eq!(info["items"][0]["entryId"], first["id"]);
    assert_eq!(info["items"][0]["version"], 1);
    assert_eq!(info["items"][0]["state"], "current");
    assert_eq!(info["canWithdraw"], true);
    let two = publish(&st, &one, "私有草稿")?;
    let second = project_notes::pick(&st, "私有草稿", "full")?;
    assert_eq!(two["nodes"][0]["publicationCount"], 2);
    let info = &two["nodes"][0]["publicationSummary"];
    assert_eq!(info["count"], 2);
    assert_eq!(info["truncated"], false);
    assert!(!info.to_string().contains("私有草稿") && !info.to_string().contains(REQUEST));

    // The original publication stays sealed. Only the latest project revision changes.
    for (item, body, kind) in [(&first, "新版本", "edited"), (&second, "", "deleted")] {
        st.0.execute(
            "INSERT INTO project_context_revisions VALUES(1,?,2,'result',?,?,?,?)",
            params![
                item["id"].as_str(),
                body,
                json!({"kind":kind}).to_string(),
                T + 400,
                body.is_empty()
            ],
        )?;
        let updated = read(&st, &one)?;
        let n = &updated["nodes"][0];
        let info = &n["publicationSummary"];
        assert_eq!(info["supersededCount"], 1);
        if !body.is_empty() {
            assert_eq!(n["publicationCount"], 1);
            assert_eq!(info["count"], 1);
            assert_eq!(info["withdrawnCount"], 0);
            assert_eq!(info["canWithdraw"], true);
        } else {
            assert!(n.get("publicationCount").is_none());
            assert_eq!(info["count"], 0);
            assert_eq!(info["withdrawnCount"], 1);
            assert_eq!(info["canWithdraw"], false);
            assert!(!info.to_string().contains("新版本"));
        }
        let row = info["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["entryId"] == item["id"])
            .unwrap();
        assert_eq!(row["version"], 1);
        assert_eq!(
            row["state"],
            if body.is_empty() {
                "withdrawn"
            } else {
                "superseded"
            }
        );
    }
    let mut missing = json!([{"id":"task","attempt":1}]);
    crate::project_context::publications::annotate(&st.0, 2, 1, true, &mut missing)?;
    missing[0]["attempt"] = json!(2);
    crate::project_context::publications::annotate(&st.0, 1, 1, true, &mut missing)?;
    assert!(missing[0].get("publicationSummary").is_none());
    assert!(missing[0].get("publicationCount").is_none());
    Ok(())
}

#[test]
fn excerpt_projection_bounds_references_without_losing_the_project_count() -> Result<()> {
    let st = fixture()?;
    let pieces: Vec<_> = (0..25).map(|i| format!("entry-{i:02}")).collect();
    let reply = pieces.join(" ");
    let submitted = submit(&st, None, REQUEST, &reply)?;
    let mut flow = act(&st, &submitted, "task", "accept", &reply)?;
    for part in pieces {
        flow = publish(&st, &flow, &part)?;
    }
    let node = &read(&st, &flow)?["nodes"][0];
    assert_eq!(node["publicationCount"], 25);
    assert_eq!(node["publicationSummary"]["count"], 25);
    assert_eq!(node["publicationSummary"]["items"].as_array().unwrap().len(), 24);
    assert_eq!(node["publicationSummary"]["truncated"], true);
    assert!(!node["publicationSummary"].to_string().contains("entry-"));
    Ok(())
}

#[test]
fn damaged_excerpt_never_leaves_a_partial_display_or_withdrawal_hint() -> Result<()> {
    let st = fixture()?;
    original(&st)?;
    let flow = read(&st, &json!({"id":1}))?;
    publish(&st, &flow, "私有草稿")?;
    st.0.execute(
        "UPDATE workflow_publications_v1 SET request='other' WHERE serial=1",
        [],
    )?;
    let damaged = read(&st, &flow)?;
    assert_eq!(damaged["publicationsUnavailable"], true);
    assert!(damaged["nodes"][0].get("publicationSummary").is_none());
    assert!(damaged["nodes"][0].get("publicationCount").is_none());
    assert_eq!(damaged["nodes"][0]["state"], "done");
    Ok(())
}

#[test]
fn settled_node_cannot_publish_while_an_approval_is_pending() -> Result<()> {
    let st = fixture()?;
    let f = start(&st, vec![task(None), spec("sign", "approval", &["task"])])?;
    let p = dispatch_first(&st, &f)?;
    inject(
        &st,
        1,
        REQUEST,
        p["prompt"].as_str().unwrap(),
        Some(PRIVATE),
    )?;
    receipt::startup(&st.0, T + 300)?;
    let resumed = control(&st, &read(&st, &f)?, "resume")?;
    let accepted = act(&st, &resumed, "task", "accept", PRIVATE)?;
    assert!(publish(&st, &accepted, "41").is_err());
    let approved = act(&st, &accepted, "sign", "approve", "")?;
    publish(&st, &approved, "41")?;
    Ok(())
}

#[test]
fn tampered_or_removed_source_blocks_picks_preview_and_reservation_without_spending() -> Result<()>
{
    for sql in [
        "DELETE FROM workflow_publications_v1",
        "UPDATE workflow_publications_v1 SET serial=serial+1",
        "UPDATE workflow_publications_v1 SET request='other'",
        "UPDATE turns SET reply='41。不同的原文'",
        "UPDATE turns SET model='substitute'",
        "UPDATE turns SET runtime_id='other'",
        "UPDATE workflow_execution_v1 SET epoch=9",
        "DELETE FROM workflow_execution_v1",
        "UPDATE project_context_revisions SET body='私有草稿'",
        "UPDATE sessions SET project=2 WHERE id=1",
        "INSERT INTO session_lifecycle VALUES(1,1,1)",
        "INSERT INTO session_lifecycle VALUES(1,0,2)",
        "DELETE FROM workflow_events WHERE json_extract(event,'$.accepted')=1",
    ] {
        let st = fixture()?;
        let pick = original(&st)?;
        let node = task(Some(&pick));
        let f = start(&st, vec![node.clone()])?;
        let p = preview(&st, &f, "task", "2")?;
        let mut b = binding(&f, "task", &p)?;
        b.reviewed_inputs = Some(b.digest.clone());
        st.0.execute_batch(sql)?;
        let page = send(
            &st,
            json!({"op":"projectNotes","query":"","offset":0}),
            T + 300,
        )?;
        assert_eq!(page["items"], json!([]), "{sql}");
        assert!(
            send(&st, json!({"op":"readNote","item":pick}), T + 300).is_err(),
            "{sql}"
        );
        let check = json!({"op":"inputSources","flow":key(&f),"nodeId":"task"});
        assert!(send(&st, check, T + 300).is_err(), "{sql}");
        assert!(save(&st, graph(vec![node])).is_err(), "{sql}");
        assert!(preview(&st, &f, "task", "2").is_err(), "{sql}");
        assert!(reserve(&st, &b, &p, "2", OTHER, T + 300).is_err(), "{sql}");
        assert_eq!(read(&st, &f)?["usedAgentTurns"], 0);
    }
    Ok(())
}

#[test]
fn withdrawing_a_previous_acceptance_stops_future_reuse_without_erasing_history() -> Result<()> {
    let st = fixture()?;
    let pick = original(&st)?;
    let consuming = start(&st, vec![task(Some(&pick))])?;
    let p = preview(&st, &consuming, "task", "2")?;
    let mut b = binding(&consuming, "task", &p)?;
    b.reviewed_inputs = Some(b.digest.clone());
    let source = read(&st, &json!({"id":1}))?;
    let stopped = act(&st, &source, "task", "revoke", "需要额外复查")?;
    assert_eq!(stopped["state"], "stopped");
    let still_saved = &stopped["nodes"][0];
    assert_eq!(still_saved["publicationCount"], 1);
    assert_eq!(still_saved["publicationSummary"]["sourceState"], "invalidated");
    assert_eq!(still_saved["publicationSummary"]["withdrawnCount"], 0);
    assert_eq!(still_saved["publicationSummary"]["canWithdraw"], true);
    assert!(reserve(&st, &b, &p, "2", OTHER, T + 300).is_err());
    assert!(send(&st, json!({"op":"readNote","item":pick}), T + 300).is_err());
    assert_eq!(
        st.0.query_row("SELECT body FROM project_context_revisions", [], |r| r
            .get::<_, String>(
            0
        ))?,
        "41"
    );
    Ok(())
}

#[test]
fn a_summary_of_an_accepted_result_is_bound_to_the_original_turn() -> Result<()> {
    let st = fixture()?;
    let first = original(&st)?;
    let origin = json!({"kind":"summary","items":[{"id":first["id"],"version":1}]});
    st.0.execute(
        "INSERT INTO project_context_revisions VALUES(1,?,1,'summary','Agent 成果 · 41',?,?,0)",
        params!["9".repeat(32), origin.to_string(), T + 301],
    )?;
    let summary = project_notes::pick(&st, "Agent 成果 ·", "full")?;
    let f = start(&st, vec![task(Some(&summary))])?;
    let check = json!({"op":"inputSources","flow":key(&f),"nodeId":"task"});
    let lineage = send(&st, check.clone(), T + 300)?;
    assert_eq!(lineage["items"], json!([{
        "id":summary["id"], "version":1, "mode":"full",
        "sources":[{"entryId":first["id"],"version":1,"flowId":1,"nodeId":"task","attempt":1}]
    }]));
    let p = preview(&st, &f, "task", "2")?;
    assert_eq!(p["reviewInputs"], true);
    st.0.execute_batch("INSERT INTO session_lifecycle VALUES(1,1,1)")?;
    assert!(preview(&st, &f, "task", "2").is_err());
    assert!(send(&st, json!({"op":"readNote","item":summary}), T + 300).is_err());
    assert!(send(&st, check, T + 300).is_err());
    Ok(())
}

#[test]
fn deleting_original_invalidates_derived_results_right_to_the_transport_boundary() -> Result<()> {
    let st = fixture()?;
    let first = original(&st)?;
    let submitted = submit(&st, Some(&first), OTHER, "复核通过，另有笔记")?;
    let done = act(&st, &submitted, "task", "accept", "复核通过，另有笔记")?;
    publish(&st, &done, "复核通过")?;
    let second = project_notes::pick(&st, "复核通过", "full")?;
    let f = start(&st, vec![task(Some(&second))])?;
    let p = preview(&st, &f, "task", "2")?;
    let mut b = binding(&f, "task", &p)?;
    b.reviewed_inputs = Some(b.digest.clone());
    let ticket = reserve(&st, &b, &p, "2", THIRD, T + 300)?;
    ticket.active(&st, T + 300)?;
    st.0.execute("INSERT INTO project_context_revisions VALUES(1,?,2,'result','','{\"kind\":\"deleted\"}',?,1)",
        params![first["id"].as_str(),T+500])?;
    assert!(ticket.active(&st, T + 300).is_err());
    assert!(send(&st, json!({"op":"readNote","item":second}), T + 300).is_err());
    assert!(preview(&st, &f, "task", "1").is_err());
    assert_eq!(
        st.0.query_row("SELECT COUNT(*) FROM turns", [], |r| r.get::<_, i64>(0))?,
        2
    );
    Ok(())
}
