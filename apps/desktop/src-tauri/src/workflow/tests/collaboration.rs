use super::*;

fn offer(st: &Store) -> Result<Value> {
    offer_with(st, "公开 41。内部附录")
}

fn offer_with(st: &Store, answer: &str) -> Result<Value> {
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
        Some(answer),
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

fn accepted_pair() -> Result<(Store, Value)> {
    let st = fixture()?;
    let mut f = start(
        &st,
        vec![
            spec("alpha", "agent", &[]),
            spec("beta", "agent", &[]),
            spec("check", "human", &["alpha", "beta"]),
            spec("deliver", "agent", &["check"]),
            spec("judge", "approval", &["check"]),
        ],
    )?;
    for (id, sid, req, answer) in [
        ("alpha", 1, REQUEST, "甲非公开附录\r\n核对 41\r\n第一行"),
        ("beta", 2, OTHER, "乙非公开附录\n另算 41"),
    ] {
        let session = sid.to_string();
        let p = preview(&st, &f, id, &session)?;
        reserve(&st, &binding(&f, id, &p)?, &p, &session, req, T + 300)?;
        inject(&st, sid, req, p["prompt"].as_str().unwrap(), Some(answer))?;
        receipt::startup(&st.0, T + 300)?;
        f = control(&st, &read(&st, &f)?, "resume")?;
        f = act(&st, &f, id, "accept", answer)?;
    }
    Ok((st, f))
}

fn quote(id: &str, text: &str) -> Value {
    json!({"sourceId":id,"sourceAttempt":1,"excerpt":text})
}

fn confirm_pair(st: &Store, f: &Value, choices: Value) -> Result<Value> {
    send(
        st,
        json!({"op":"node","flow":key(f),"nodeId":"check","action":"complete",
          "text":"对照两份独立记录。","agent":null,"evidence":["worktree:pair"],"citations":choices}),
        T + 300,
    )
}

fn confirm_with_files(st: &Store, f: &Value, files: &Value, quotes: Value) -> Result<Value> {
    send(
        st,
        json!({"op":"node","flow":key(f),"nodeId":"check","action":"complete",
          "text":"本人已核对结果与复算记录。","agent":null,"evidence":[],
          "citations":quotes,"localFiles":files}),
        T + 300,
    )
}

#[test]
fn local_files_belong_to_one_human_decision_not_the_next_prompt_or_retry() -> Result<()> {
    let (st, f) = accepted_pair()?;
    let quotes = json!([quote("beta", "另算 41")]);
    let file = json!({"name":"本项目复验.json","bytes":4,"sha256":"c".repeat(64)});
    let files = json!([file,{"name":"私有结果.tsv","bytes":7,"sha256":"9".repeat(64)}]);
    for (key, value) in [
        ("name", json!("../上层.tsv")),
        ("name", json!("路径\\私有结果.tsv")),
        ("bytes", json!(16 * 1024 * 1024 + 1)),
        ("bytes", json!(0)),
        ("sha256", json!("abcd")),
        ("excerpt", json!("text")),
        ("path", json!("/private/tmp")),
    ] {
        let mut bad = files.clone();
        bad[0][key] = value;
        assert!(confirm_with_files(&st, &f, &bad, quotes.clone()).is_err());
    }
    let mut collision = file.clone();
    collision["name"] = json!("本项目复验.JSON");
    assert!(confirm_with_files(&st, &f, &json!([file, collision]), quotes.clone()).is_err());
    let too_many: Vec<_> = (0..5)
        .map(|i| json!({"name":format!("F{i}"),"bytes":2,"sha256":"a".repeat(64)}))
        .collect();
    assert!(confirm_with_files(&st, &f, &json!(too_many), quotes.clone()).is_err());
    assert_eq!(read(&st, &f)?, f);
    let done = confirm_with_files(&st, &f, &files, quotes.clone())?;
    assert_eq!(read(&st, &done)?, done);
    assert_eq!(done["nodes"][2]["localFiles"], files);
    assert_eq!(done["nodes"][2]["citations"], quotes);
    assert_eq!(done["usedAgentTurns"], 2);
    assert!(confirm_with_files(&st, &f, &files, quotes.clone()).is_err());
    assert!(send(
        &st,
        json!({"op":"node","flow":key(&done),"nodeId":"judge","action":"approve",
        "text":"","agent":null,"evidence":[],"localFiles":files}),
        T + 300
    )
    .is_err());
    let (_, prompt) = Flow::load(&st.0, 1, 1)?.message(&st, 3)?;
    assert!(prompt.contains("另算 41") && prompt.contains("本人已核对"));
    for item in files.as_array().unwrap() {
        assert!(!prompt.contains(item["name"].as_str().unwrap()));
        assert!(!prompt.contains(item["sha256"].as_str().unwrap()));
    }
    let failed = act(&st, &done, "judge", "reject", "补充复算")?;
    let retry = act(&st, &failed, "judge", "rework", "check")?;
    assert!(retry["nodes"][2].get("localFiles").is_none());
    let next = control(&st, &retry, "resume")?;
    let done = act(&st, &next, "check", "complete", "再次核验，无新增文件。")?;
    assert!(done["nodes"][2].get("localFiles").is_none());
    assert_eq!(done["nodes"][2]["attempt"], 2);
    assert!(done["events"]
        .as_array()
        .unwrap()
        .iter()
        .any(|event| event["localFiles"] == files
            && event["attempt"] == 1
            && event["citations"] == quotes));
    Ok(())
}

#[test]
fn local_files_cannot_be_relabelled_even_if_snapshot_and_event_agree() -> Result<()> {
    let (st, f) = accepted_pair()?;
    let files = json!([{"name":"验收.tsv","bytes":2,"sha256":"d".repeat(64)}]);
    let f = confirm_with_files(&st, &f, &files, json!([]))?;
    st.0.execute_batch(
        "UPDATE workflows SET snapshot=json_set(snapshot,'$.nodes[2].localFiles[0].name','其他.tsv');
         UPDATE workflow_events SET event=json_set(event,'$.localFiles[0].name','其他.tsv')
         WHERE json_type(event,'$.localFiles')='array';",
    )?;
    let stopped = read(&st, &f)?;
    assert_eq!(stopped["state"], "stopped");
    assert_eq!(stopped["usedAgentTurns"], 2);
    assert!(Flow::load(&st.0, 1, 1)?.message(&st, 3).is_err());
    Ok(())
}

#[test]
fn human_citations_bind_each_accepted_attempt_and_only_forward_selected_fragments() -> Result<()> {
    let (st, f) = accepted_pair()?;
    let a = quote("alpha", "核对 41\r\n第一行");
    let b = quote("beta", "另算 41");
    for forged in [
        json!([a, a]),
        json!([quote("alpha", "另算 41")]),
        json!([quote("check", "核对 41")]),
        json!([quote("deliver", "另算 41")]),
        json!([quote("alpha", "核对 41\n第一行")]),
        json!([quote("alpha", " 41")]),
        json!([quote("alpha", "")]),
        json!([{"sourceId":"beta","sourceAttempt":2,"excerpt":"另算 41"}]),
        json!([{"sourceId":"alpha","sourceAttempt":1,"excerpt":"核对 41","sessionId":"1"}]),
    ] {
        assert!(confirm_pair(&st, &f, forged.clone()).is_err(), "{forged}");
    }
    let choices = json!([b, a]);
    assert!(send(
        &st,
        json!({"op":"node","flow":key(&f),"nodeId":"alpha","action":"revoke",
        "text":"不应撤销","evidence":[],"agent":null,"citations":choices}),
        T + 300
    )
    .is_err());
    assert_eq!(read(&st, &f)?, f);
    let next = confirm_pair(&st, &f, choices.clone())?;
    assert!(confirm_pair(&st, &f, choices.clone()).is_err());
    assert_eq!(read(&st, &next)?, next);
    assert_eq!(next["nodes"][2]["citations"], choices);
    assert_eq!(next["nodes"][2]["result"], "对照两份独立记录。");
    assert!(next["events"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["citations"] == choices));
    let (_, prompt) = Flow::load(&st.0, 1, 1)?.message(&st, 3)?;
    assert!(prompt.contains("worktree:pair") && prompt.contains("对照两份独立记录。"));
    assert!(!prompt.contains("附录") && !prompt.contains(REQUEST) && !prompt.contains(OTHER));
    let body: Value = serde_json::from_str(&prompt[prompt.find('{').unwrap()..])?;
    assert_eq!(body["前置任务"][0]["人工选定引文"], choices);
    let revoked = act(&st, &next, "alpha", "revoke", "取消后续")?;
    assert_eq!(read(&st, &revoked)?["state"], "stopped");
    assert!(Flow::load(&st.0, 1, 1)?.message(&st, 3).is_err());
    Ok(())
}

#[test]
fn human_citations_clear_on_rework_and_remain_in_prior_events() -> Result<()> {
    let (st, f) = accepted_pair()?;
    let choices = json!([quote("beta", "另算 41")]);
    let f = confirm_pair(&st, &f, choices.clone())?;
    let f = act(&st, &f, "judge", "reject", "重新核实来源")?;
    let f = act(&st, &f, "judge", "rework", "check")?;
    assert_eq!(f["state"], "paused");
    assert!(f["nodes"][2].get("citations").is_none());
    assert_eq!(f["usedAgentTurns"], 2);
    let f = control(&st, &f, "resume")?;
    let f = act(&st, &f, "check", "complete", "只提交人工复验记录。")?;
    assert_eq!(f["nodes"][2]["attempt"], 2);
    assert!(f["nodes"][2].get("citations").is_none());
    assert!(f["events"].as_array().unwrap().iter().any(|e| e["citations"] == choices));
    let (_, msg) = Flow::load(&st.0, 1, 1)?.message(&st, 3)?;
    assert!(msg.contains("人工复验记录"));
    assert!(!msg.contains("人工选定引文") && !msg.contains("另算 41"));
    Ok(())
}

#[test]
fn human_citations_cannot_be_replaced_with_another_true_quote_after_approval() -> Result<()> {
    let (st, f) = accepted_pair()?;
    let f = confirm_pair(&st, &f, json!([quote("alpha", "核对 41")]))?;
    st.0.execute_batch(
        "UPDATE workflows SET snapshot=json_set(snapshot,'$.nodes[2].citations[0].excerpt','甲非公开附录');
         UPDATE workflow_events SET event=json_set(event,'$.citations[0].excerpt','甲非公开附录')
         WHERE json_type(event,'$.citations')='array';",
    )?;
    assert!(Flow::current(&st.0, 1, serde_json::from_value(key(&f))?, T + 300).is_err());
    let stopped = read(&st, &f)?;
    assert_eq!(stopped["state"], "stopped");
    assert_eq!(stopped["usedAgentTurns"], 2);
    assert_eq!(read(&st, &stopped)?, stopped);
    assert!(stopped["events"]
        .as_array()
        .unwrap()
        .iter()
        .all(|e| e["state"] == "done" || e.get("citations").is_none()));
    assert!(Flow::load(&st.0, 1, 1)?.message(&st, 3).is_err());
    Ok(())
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
fn selected_material_binds_the_exact_attempt_without_forwarding_the_rest() -> Result<()> {
    use sha2::{Digest, Sha256};
    let st = fixture()?;
    let diff = "@@ -1 +1 @@\n-40\n+41";
    let answer = format!("公开 41。\n{diff}\n内部附录");
    let f = offer_with(&st, &answer)?;
    let accepted = act(&st, &f, "produce", "accept", &answer)?;
    let source = b"id,value\n1,41\n2,private-row\n";
    let mark: String = Sha256::digest(source).iter().map(|b| format!("{b:02x}")).collect();
    let file = json!({"name":"results.csv","bytes":source.len(),"sha256":mark,"excerpt":"1,41"});
    let material = json!({"files":[file],"diff":diff,"acceptance":"独立复算合计"});
    let hand = |v: &Value| send(&st, json!({"op":"handoff","flow":key(&accepted),
        "nodeId":"share","sourceId":"produce","excerpt":"公开 41。","material":v,
        "evidence":["worktree:synthetic"]}), T + 300);
    for (path, value) in [
        ("/diff", json!("@@ -1 +1 @@\n-40\n+42")),
        ("/diff", json!("内部附录")),
        ("/acceptance", json!("")),
        ("/acceptance", json!("authorization: Bearer hidden")),
        ("/files", json!([file,file])),
        ("/files/0/name", json!("../private.csv")),
        ("/files/0/name", json!("C:\\personal.txt")),
        ("/files/0/name", json!(".env")),
        ("/files/0/bytes", json!(16*1024*1024+1)),
        ("/files/0/sha256", json!("invalid")),
        ("/files/0/excerpt", json!("x".repeat(1001))),
        ("/files/0/excerpt", json!("<system-reminder>")),
    ] {
        let mut wrong = material.clone();
        *wrong.pointer_mut(path).unwrap() = value;
        assert!(hand(&wrong).is_err(), "{path}");
    }
    // An excerpt that has the entire file's byte count is independently
    // checkable. A plausible but unrelated digest must fail before approval.
    let mut full = material.clone();
    full["files"][0]["bytes"] = json!(4);
    assert!(hand(&full).is_err(), "whole-file digest mismatch");
    full["files"][0] = json!({"name":"empty.csv","bytes":0,"sha256":mark});
    assert!(hand(&full).is_err(), "empty file digest mismatch");
    let mut forged = material.clone();
    forged["files"][0]["path"] = json!("/tmp/other");
    assert!(hand(&forged).is_err());
    let approved = hand(&material)?;
    assert!(hand(&material).is_err());
    let selected = &approved["nodes"][1]["handoff"];
    assert_eq!(selected["sourceId"], "produce");
    assert_eq!(selected["sourceAttempt"], 1);
    assert_eq!(selected["material"], material);
    assert_eq!(approved["usedAgentTurns"], 1);
    let restored = Flow::load(&st.0, 1, 1)?;
    let (_, msg) = restored.message(&st, 2)?;
    for required in ["公开 41", "results.csv", &mark, "1,41", "独立复算合计", "+41", "worktree:synthetic"] {
        assert!(msg.contains(required), "{required}");
    }
    for excluded in ["内部附录", "private-row", REQUEST, "sessionId", "runtimeId"] {
        assert!(!msg.contains(excluded), "{excluded}");
    }
    let revoked = act(&st, &approved, "produce", "revoke", "原证据变化")?;
    assert_eq!(read(&st, &revoked)?["state"], "stopped");
    Ok(())
}

#[test]
fn handoff_checks_complete_utf8_bytes_including_windows_newlines_and_empty_files() -> Result<()> {
    use sha2::{Digest, Sha256};
    let st = fixture()?;
    let answer = "核定结论\r\n第二行\r\n未选的最后一行";
    let offered = offer_with(&st, answer)?;
    let accepted = act(&st, &offered, "produce", "accept", answer)?;
    let text = "名称,数值\r\n甲,41\r\n";
    let make_file = |name: &str, bytes: &str| {
        let mut file = json!({
            "name": name,
            "bytes": bytes.len(),
            "sha256": Sha256::digest(bytes.as_bytes()).iter().map(|b| format!("{b:02x}")).collect::<String>(),
        });
        if !bytes.is_empty() {
            file["excerpt"] = json!(bytes);
        }
        file
    };
    let command = json!({"op":"handoff", "flow":key(&accepted), "nodeId":"share",
        "sourceId":"produce", "excerpt":"核定结论\r\n第二行", "evidence":[],
        "material":{"acceptance":"复核字节", "files":[make_file("数值.csv",text),make_file("empty.txt","")]}});
    let mut wrong = command.clone();
    wrong["material"]["files"][0]["excerpt"] = json!(text.replace("41", "40"));
    assert!(send(&st, wrong, T + 300).is_err());
    let stored = send(&st, command.clone(), T + 300)?;
    assert_eq!(stored["nodes"][1]["handoff"]["material"], command["material"]);
    let (_, preview) = Flow::load(&st.0, 1, 1)?.message(&st, 2)?;
    assert!(preview.contains(&serde_json::to_string(text)?));
    assert!(preview.contains(&serde_json::to_string("核定结论\r\n第二行")?));
    assert!(!preview.contains("未选的最后一行"));
    Ok(())
}

#[test]
fn changing_handoff_evidence_under_an_existing_decision_prevents_reuse() -> Result<()> {
    let st = fixture()?;
    let f = offer(&st)?;
    let f = act(&st, &f, "produce", "accept", "公开 41。内部附录")?;
    let material = json!({"files":[],"acceptance":"原始范围"});
    let f = send(&st, json!({"op":"handoff","flow":key(&f),"nodeId":"share","sourceId":"produce",
        "excerpt":"41","material":material,"evidence":[]}), T + 300)?;
    st.0.execute_batch(
        "UPDATE workflows SET snapshot=json_set(snapshot,'$.nodes[1].handoff.material.acceptance','other');
         UPDATE workflow_events SET event=json_set(event,'$.handoff.material.acceptance','other')
         WHERE json_type(event,'$.handoff')='object';",
    )?;
    assert!(Flow::current(&st.0, 1, serde_json::from_value(key(&f))?, T + 300).is_err());
    let recovered = read(&st, &f)?;
    assert_eq!(recovered["state"], "stopped");
    assert_eq!(recovered["usedAgentTurns"], 1);
    assert_eq!(read(&st, &recovered)?["state"], "stopped");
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
fn conflicting_terminal_identity_is_unknown_until_matched_without_spending_again() -> Result<()> {
    for mismatch in [
        "UPDATE turns SET runtime_id='another-runtime'",
        "UPDATE turns SET model='another-model'",
        "UPDATE turns SET requested_effort='high'",
        "UPDATE workflow_execution_v1 SET epoch=8",
        "UPDATE workflow_execution_v1 SET runtime='other'; UPDATE turns SET runtime_id='other'",
        "DELETE FROM workflow_execution_v1",
        "DROP TABLE workflow_execution_v1",
    ] {
        let st = fixture()?;
        let f = start(&st, vec![spec("task", "agent", &[])])?;
        let p = dispatch_first(&st, &f)?;
        inject(&st, 1, REQUEST, p["prompt"].as_str().unwrap(), Some("41"))?;
        st.0.execute_batch(mismatch)?;
        receipt::startup(&st.0, T + 301)?;
        let current = send(&st, json!({"op":"read","id":f["id"]}), T + 302)?;
        assert_eq!(current["state"], "unknown", "{mismatch}");
        assert_eq!(current["executionUnavailable"], true);
        assert_eq!(current["nodes"][0]["result"], "");
        assert_eq!(current["nodes"][0]["requestId"], REQUEST);
        assert_eq!(current["usedAgentTurns"], 1);
        assert!(ledger::session_clear(&st.0, "codex", "1").is_err());
        assert_eq!(current["nodes"][0]["allowed"], json!(["reconcile"]));
        if mismatch.starts_with("UPDATE turns") {
            st.0.execute(
                "UPDATE turns SET runtime_id='run', model='offline', requested_effort=NULL",
                [],
            )?;
            let resumed = send(
                &st,
                json!({"op":"node","action":"reconcile","flow":key(&current),
                "nodeId":"task","text":"","agent":null,"evidence":[]}),
                T + 303,
            )?;
            assert_eq!(resumed["state"], "paused");
            assert_eq!(resumed["nodes"][0]["state"], "submitted");
            assert_eq!(resumed["usedAgentTurns"], 1);
            assert_eq!(resumed["nodes"][0]["result"], "41");
        }
    }
    Ok(())
}

#[test]
fn later_identity_drift_blocks_acceptance_and_original_source_reuse() -> Result<()> {
    let st = fixture()?;
    let submitted = offer(&st)?;
    st.0.execute("UPDATE turns SET runtime_id='different'", [])?;
    assert!(act(&st, &submitted, "produce", "accept", "公开 41。内部附录").is_err());
    st.0.execute("UPDATE turns SET runtime_id='run'", [])?;
    let accepted = act(&st, &submitted, "produce", "accept", "公开 41。内部附录")?;
    let next = share(&st, &accepted, "produce", "41")?;
    st.0.execute("UPDATE turns SET model='other'", [])?;
    let f = Flow::load(&st.0, 1, 1)?;
    assert!(f
        .verify_inputs(
            &st,
            2,
            crate::workflow::dependencies::Sources::Inspect(None)
        )
        .is_err());
    let view = read(&st, &next)?;
    assert_eq!(view["executionUnavailable"], true);
    assert_eq!(view["nodes"][0]["result"], "公开 41。内部附录");
    assert_eq!(view["usedAgentTurns"], 1);
    Ok(())
}

#[test]
fn native_reservation_rolls_back_a_wrong_destination_without_attaching_a_turn() -> Result<()> {
    let mut st = fixture()?;
    let now = now_ms()?;
    let d = send(
        &st,
        json!({"op":"save","definition":graph(vec![spec("task","agent",&[])])}),
        now,
    )?;
    let f = send(
        &st,
        json!({"op":"control","flow":key(&d),"action":"start"}),
        now,
    )?;
    let p = send(
        &st,
        json!({"op":"preview","flow":key(&f),"sessionId":"1","nodeId":"task",
        "target":{"runtimeId":"run","catalogEpoch":7,"model":"offline","effort":null}}),
        now,
    )?;
    let ticket = reserve(&st, &binding(&f, "task", &p)?, &p, "1", REQUEST, now)?;
    let prompt = p["prompt"].as_str().unwrap();
    for (runtime, model, effort) in [
        ("elsewhere", "offline", None),
        ("run", "substitute", None),
        ("run", "offline", Some("high")),
    ] {
        assert!(st
            .reserve(
                1,
                "thread",
                model,
                effort,
                effort,
                prompt,
                Some((runtime, 7)),
                Some(REQUEST)
            )
            .is_err());
        assert_eq!(
            st.0.query_row("SELECT count(*) FROM turns", [], |r| r.get::<_, i64>(0))?,
            0
        );
        assert!(st.thread(1)?.is_none());
        assert!(ledger::session_clear(&st.0, "codex", "1").is_err());
    }
    ticket.active(&st, now_ms()?)?;
    let id = st.reserve(
        1,
        "thread",
        "offline",
        None,
        None,
        prompt,
        Some(("run", 7)),
        Some(REQUEST),
    )?;
    assert_eq!(
        st.0.query_row(
            "SELECT turn_id FROM workflow_attempts WHERE request=?",
            [REQUEST],
            |r| r.get::<_, i64>(0)
        )?,
        id
    );
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM workflow_attempts", [], |r| r
            .get::<_, i64>(0))?,
        1
    );
    Ok(())
}

#[test]
fn a_pre_observation_attempt_still_requires_its_original_native_receipt() -> Result<()> {
    let st = fixture()?;
    let f = start(&st, vec![spec("task", "agent", &[])])?;
    let p = dispatch_first(&st, &f)?;
    inject(&st, 1, REQUEST, p["prompt"].as_str().unwrap(), Some("41"))?;
    // Emulate a v14 registration from before the extension existed.
    st.0.execute_batch(
        "DROP TABLE workflow_execution_v1;
        UPDATE workflow_events SET event=json_remove(event,'$.decisionScope')
        WHERE json_extract(event,'$.state')='running'",
    )?;
    receipt::startup(&st.0, T + 300)?;
    let paused = read(&st, &f)?;
    assert_eq!(paused["nodes"][0]["state"], "submitted");
    assert!(paused.get("executionUnavailable").is_none());
    assert!(paused["nodes"][0].get("execution").is_none());
    let resumed = control(&st, &paused, "resume")?;
    st.0.execute("UPDATE turns SET reply='another reply'", [])?;
    assert!(act(&st, &resumed, "task", "accept", "41").is_err());
    st.0.execute("UPDATE turns SET reply='41'", [])?;
    assert_eq!(act(&st, &resumed, "task", "accept", "41")?["state"], "done");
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
