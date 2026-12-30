fn invalidate_after_redemption(agent: &str, action: &str) -> Result<()> {
    let mut f = Fixture::new()?;
    let items = json!([f.save("progress", "本轮只核对公开资料")?]);
    let mut redeem = f.approve(&items, agent)?;
    let session = if agent == "codex" {
        f.create(1)?.to_string()
    } else {
        f.host.fixture_context_session(1, "fresh");
        "fresh".to_string()
    };
    redeem["sessionId"] = json!(session);
    let text = f.first(redeem.clone())?["message"]
        .as_str()
        .unwrap()
        .to_owned();
    match action {
        "discard" => {
            f.first(json!({"op":"discard","ticket":redeem["ticket"]}))?;
        }
        "supersede" => {
            let next = if agent == "codex" {
                "deepseek-harness"
            } else {
                "codex"
            };
            f.approve(&items, next)?;
        }
        "unrelated" => {
            f.call(2, json!({"op":"discard","ticket":redeem["ticket"]}))?;
            f.first(json!({"op":"discard","ticket":"expired-other-ticket"}))?;
        }
        _ => unreachable!(),
    }
    let permitted = if agent == "codex" {
        f.db.begin(session.parse()?, "thread", "model-b", None, None, &text)
            .is_ok()
    } else {
        f.host.fixture_dispatch(&session, "model-b", &text).is_ok()
    };
    assert_eq!(permitted, action == "unrelated", "{agent} {action}");
    f.close()
}

#[test]
fn discard_reaches_codex_reservation() -> Result<()> {
    invalidate_after_redemption("codex", "discard")
}
#[test]
fn discard_reaches_acp_reservation() -> Result<()> {
    invalidate_after_redemption("deepseek-harness", "discard")
}
#[test]
fn new_preview_revokes_redeemed_codex_grant() -> Result<()> {
    invalidate_after_redemption("codex", "supersede")
}
#[test]
fn new_preview_revokes_redeemed_acp_grant() -> Result<()> {
    invalidate_after_redemption("deepseek-harness", "supersede")
}
#[test]
fn late_discard_cannot_revoke_another_ticket_or_project() -> Result<()> {
    invalidate_after_redemption("codex", "unrelated")?;
    invalidate_after_redemption("deepseek-harness", "unrelated")
}

#[test]
fn resource_authority_does_not_move_to_another_runtime() -> Result<()> {
    let mut f = Fixture::new()?;
    let items = json!([f.save("progress", "只交给确认的运行时")?]);
    let mut packet = f.approve(&items, "codex")?;
    let session = f.create(1)?;
    packet["sessionId"] = json!(session.to_string());
    let resolved = f.first(packet)?;
    let text = resolved["message"].as_str().unwrap();
    assert!(f
        .db
        .reserve(
            session,
            "thread",
            "model-b",
            None,
            None,
            text,
            Some(("different-runtime", 1)),
            Some("different-request")
        )
        .is_err());
    assert!(f
        .db
        .begin(session, "thread", "model-b", None, None, text)
        .is_err());
    f.close()
}

#[test]
fn cancelled_or_denied_acp_output_is_not_an_excerpt_source() -> Result<()> {
    let mut f = Fixture::new()?;
    let mut book = json!({"schema":1,"sessions":[{
        "id":"dsh-s1","title":"来源","agent":"dsh","projectId":1,"cwd":"/synthetic",
        "createdAt":1,"nativeSessionId":"native-a","turns":[{"request":"rt-1","prompt":"question",
            "state":"completed","cancelRegistered":false,"reconciled":false,"outcome":{
                "runtimeId":"rt","sessionId":"native-a","requestId":"rt-1","jsonRpcId":1,
                "text":"执行结果。","stopReason":"end_turn","businessResult":"text",
                "usageUpdates":[],"textChunks":1,"permissionRequested":false,"stopConfirmed":false
            }}]
    }]});
    let read = json!({"op":"readSource","source":{"agentId":"deepseek-harness","sessionId":"dsh-s1","turn":1,"revision":0,"side":"agent"}});
    for (path, value) in [
        ("cancelRegistered", json!(true)),
        ("outcome/permissionRequested", json!(true)),
        ("outcome/stopConfirmed", json!(true)),
        ("outcome/stopReason", json!("max_tokens")),
        ("outcome/runtimeId", json!("reconnected")),
        ("outcome/text", json!("  ")),
        ("outcome/text", json!("任务已取消")),
        ("outcome/text", json!("执行结果。")),
    ] {
        let key = format!("/sessions/0/turns/0/{path}");
        let valid = value == "执行结果。";
        let old = std::mem::replace(book.pointer_mut(&key).unwrap(), value);
        fs::write(f.root.join("preview.json"), serde_json::to_vec(&book)?)?;
        f.reopen()?;
        assert_eq!(f.first(read.clone()).is_ok(), valid, "{path}");
        assert_eq!(
            f.first(json!({"op":"sources"}))?["sources"]
                .as_array()
                .unwrap()
                .len(),
            usize::from(valid)
        );
        *book.pointer_mut(&key).unwrap() = old;
    }
    f.close()
}

#[test]
fn incomplete_codex_turn_cannot_become_a_result_or_a_new_summary() -> Result<()> {
    let mut f = Fixture::new()?;
    let sid = f.create(1)?;
    let turn = f.db.begin(sid, "thread", "model", None, None, "问")?;
    f.db.finish(turn, Some(("tid", "结论。")))?;
    let source = json!({"agentId":"codex","sessionId":sid.to_string(),"turn":turn,"revision":0,"side":"agent"});
    let saved =
        f.first(json!({"op":"excerpt","category":"result","source":source,"body":"结论。"}))?;
    let items = json!([saved]);
    let packet = f.first(json!({"op":"summary","items":items}))?;
    let summary = f.first(json!({"op":"confirmSummary","items":items,"ticket":packet["ticket"],"preview":packet["preview"]}))?;
    f.db.0.execute(
        "UPDATE turns SET reply='任务已取消。结论。' WHERE id=?",
        [turn],
    )?;
    assert!(f.approve(&json!([summary]), "codex").is_err());
    assert!(f.first(json!({"op":"readSource","source":source})).is_err());
    f.db.0.execute(
        "UPDATE turns SET reply='结论。', runtime_id='partial' WHERE id=?",
        [turn],
    )?;
    assert!(f.approve(&items, "codex").is_err());
    f.close()
}

#[test]
fn project_departure_and_source_changes_revoke_both_hosts_after_redemption() -> Result<()> {
    for agent in ["codex", "deepseek-harness"] {
        for action in ["move", "archive", "switch", "same"] {
            let mut f = Fixture::new()?;
            let source = f.create(1)?;
            let turn =
                f.db.begin(source, "source-thread", "a", None, None, "question")?;
            f.db.finish(turn, Some(("turn1", "参考结论。")))?;
            let saved = f.first(json!({"op":"excerpt","category":"result","body":"参考结论。",
                "source":{"agentId":"codex","sessionId":source.to_string(),"turn":turn,"revision":0,"side":"agent"}}))?;
            let mut approval = f.approve(&json!([saved]), agent)?;
            let id = if agent == "codex" {
                edit_workspace(
                    &mut f.db,
                    &f.host,
                    Edit::Session {
                        project: Some(1),
                        name: "fresh".into(),
                    },
                )?["session"]
                    .as_i64()
                    .unwrap()
                    .to_string()
            } else {
                f.host.fixture_context_session(1, "fresh");
                edit_workspace(
                    &mut f.db,
                    &f.host,
                    Edit::Select {
                        project: Some(1),
                        session: None,
                    },
                )?;
                "fresh".to_owned()
            };
            approval["sessionId"] = json!(id);
            let message = f.first(approval)?["message"].as_str().unwrap().to_owned();
            if action == "switch" {
                for project in [2, 1] {
                    edit_workspace(
                        &mut f.db,
                        &f.host,
                        Edit::Select {
                            project: Some(project),
                            session: None,
                        },
                    )?;
                }
            } else if action != "same" {
                let edit = serde_json::from_value(json!({"kind":"sessionLifecycle","id":source,
                    "action":action,"expectedProjectId":1,"projectId":if action=="move"{2}else{1},
                    "expectedRevision":0,"expectedTurns":1}))?;
                edit_workspace(&mut f.db, &f.host, edit)?;
            }
            let ok = if agent == "codex" {
                f.db.begin(id.parse()?, "target", "model-b", None, None, &message)
                    .is_ok()
            } else {
                f.host.fixture_dispatch(&id, "model-b", &message).is_ok()
            };
            assert_eq!(ok, action == "same", "{agent} {action}");
            f.close()?;
        }
    }
    Ok(())
}

#[test]
fn codex_reservation_requires_the_reviewed_runtime_catalog_and_effort_without_extending_ttl(
) -> Result<()> {
    for (runtime, epoch, effort, allowed) in [
        ("rt", 4, Some("high"), true),
        ("rt", 5, Some("high"), false),
        ("other", 4, Some("high"), false),
        ("rt", 4, None, false),
    ] {
        let mut f = Fixture::new()?;
        let items = json!([f.save("next", "仅本次接续")?]);
        let destination = json!({"agentId":"codex","modelId":"model-b","text":"review",
            "route":{"runtimeId":"rt","catalogEpoch":4,"effort":"high"}});
        let preview = f.first(json!({"op":"preview","items":items,"destination":destination}))?;
        let grant = f.first(
            json!({"op":"confirm","items":items,"destination":destination,
            "preview":preview["preview"],"ticket":preview["ticket"]}),
        )?;
        let issued = now()? - 120_000;
        f.db.0.execute(
            "UPDATE temp.project_context_approvals SET issued=? WHERE stage='approved'",
            [issued],
        )?;
        let id = f.create(1)?;
        let resolved = f.first(
            json!({"op":"redeem","items":items,"destination":destination,
            "preview":preview["preview"],"ticket":grant["ticket"],"sessionId":id.to_string()}),
        )?;
        let retained: i64 = f.db.0.query_row(
            "SELECT issued FROM temp.project_context_approvals WHERE stage='codex'",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(retained, issued);
        let message = resolved["message"].as_str().unwrap();
        assert_eq!(
            f.db.reserve(
                id,
                "thread",
                "model-b",
                effort,
                effort,
                message,
                Some((runtime, epoch)),
                Some("req")
            )
            .is_ok(),
            allowed
        );
        assert!(f
            .db
            .reserve(
                id,
                "thread",
                "model-b",
                Some("high"),
                Some("high"),
                message,
                Some(("rt", 4)),
                Some("retry")
            )
            .is_err());
        f.close()?;
    }
    Ok(())
}

#[test]
fn prefixed_handoff_is_not_an_ordinary_prompt_on_either_transport() -> Result<()> {
    let mut f = Fixture::new()?;
    let id = f.create(2)?;
    f.host.fixture_context_session(2, "foreign");
    let forged = format!(".\n{HEADER}unconfirmed");
    assert!(f.db.begin(id, "thread", "model-b", None, None, &forged).is_err());
    assert!(f.host.fixture_dispatch("foreign", "model-b", &forged).is_err());
    f.close()
}
