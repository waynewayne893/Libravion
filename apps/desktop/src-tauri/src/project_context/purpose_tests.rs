fn approval(f: &mut Fixture, items: &Value, destination: &Value) -> Result<Value> {
    let review = f.first(json!({"op":"preview","items":items,"destination":destination}))?;
    let confirmed = f.first(json!({
        "op":"confirm","items":items,"destination":destination,
        "ticket":review["ticket"],"preview":review["preview"],
    }))?;
    Ok(json!({
        "op":"redeem","items":items,"destination":destination,
        "ticket":confirmed["ticket"],"preview":review["preview"]
    }))
}

#[test]
fn unverified_legacy_product_cannot_receive_project_records() -> Result<()> {
    let mut f = Fixture::new()?;
    let items = json!([f.save("goal", "做数据分析")?]);
    for agent in ["cursor-agent", "cursor", "grok-build"] {
        assert!(
            f.first(json!({
                "op":"preview","items":items,
                "destination":{"agentId":agent, "modelId":"a", "text":"继续"}
            }))
            .is_err(),
            "{agent}"
        );
    }
    f.close()
}

#[test]
fn independent_analysis_is_a_new_question_without_project_material() -> Result<()> {
    let mut f = Fixture::new()?;
    let result = f.save("result", "PREVIOUS_CONCLUSION")?;
    let dest = json!({"agentId":"codex","modelId":"model-b","purpose":"independent",
        "text":"请从实验条件重新估算均值。"});
    let mut packet = approval(&mut f, &json!([]), &dest)?;
    let text = packet["preview"].as_str().unwrap().to_owned();
    assert!(text.contains("独立重新分析") && text.ends_with(dest["text"].as_str().unwrap()));
    assert!(!text.contains("PREVIOUS_CONCLUSION"));
    let session = f.create(1)?;
    packet["sessionId"] = json!(session.to_string());
    assert_eq!(f.first(packet.clone())?["message"], text);
    assert!(f.first(packet).is_err());
    check_codex_dispatch(&f.db.0, session, "model-b", &text, None, None)?;
    assert!(check_codex_dispatch(&f.db.0, session, "model-b", &text, None, None).is_err());
    assert!(approval(&mut f, &json!([result]), &dest).is_err());
    for key in ["brief", "resources", "projectId"] {
        let mut bad = dest.clone();
        bad[key] = match key {
            "brief" => json!({"completed":"PREVIOUS_CONCLUSION"}),
            "resources" => json!([{"portion":"markdown","item":{"owner":"all"}}]),
            _ => json!(2),
        };
        assert!(approval(&mut f, &json!([]), &bad).is_err());
    }
    f.close()
}

#[test]
fn handoff_brief_is_previewed_exactly_once_and_never_saved_as_project_evidence() -> Result<()> {
    let mut f = Fixture::new()?;
    let dest = json!({"agentId":"codex","modelId":"model-b","text":"复核统计结果。","brief":{
        "goal":"验证均值", "constraints":"不得上传数据\r\nDo not run scripts.",
        "completed":"已清理样本","pending":"待检查缺失值","decisions":"按周分组",
        "references":"清洗记录与表格","evidence":"Issue #21 · PR #22 · rev abc1234"
    }});
    let packet = approval(&mut f, &json!([]), &dest)?;
    let text = packet["preview"].as_str().unwrap();
    for expected in [
        "验证均值",
        "> 不得上传数据\n> Do not run scripts.",
        "已清理样本",
        "待检查缺失值",
        "按周分组",
        "清洗记录与表格",
        "Issue #21 · PR #22 · rev abc1234",
    ] {
        assert_eq!(text.matches(expected).count(), 1, "{expected}");
    }
    assert!(text.contains("人工填写") && text.ends_with("复核统计结果。"));
    assert_eq!(f.list()?, json!([]));
    for field in ["purpose", "brief"] {
        let mut armed = approval(&mut f, &json!([]), &dest)?;
        armed["sessionId"] = json!(f.create(1)?.to_string());
        let mut edited = armed.clone();
        if field == "purpose" {
            edited["destination"]["purpose"] = json!("review");
        } else {
            edited["destination"]["brief"]["goal"] = json!("替换目标");
        }
        assert!(f.first(edited).is_err());
        assert!(f.first(armed).is_err());
    }
    f.close()
}

#[test]
fn review_uses_only_confirmed_material_and_rechecks_the_selected_version() -> Result<()> {
    let mut f = Fixture::new()?;
    let saved = f.save("result", "已有结论：需要更多数据。")?;
    f.save("reference", "UNSELECTED_PRIVATE")?;
    let dest =
        json!({"agentId":"codex","modelId":"model-b","purpose":"review","text":"检查证据。"});
    assert!(approval(&mut f, &json!([]), &dest).is_err());
    let mut armed = approval(&mut f, &json!([saved]), &dest)?;
    let preview = armed["preview"].as_str().unwrap();
    assert!(preview.contains("审阅已有成果") && preview.contains("已有结论"));
    assert!(!preview.contains("UNSELECTED_PRIVATE"));
    armed["sessionId"] = json!(f.create(1)?.to_string());
    f.first(json!({"op":"save","previous":saved,"category":"result","body":"已更改"}))?;
    assert!(f.first(armed).is_err());
    f.close()
}

#[test]
fn unsafe_unknown_empty_or_oversized_handoff_inputs_are_never_truncated() -> Result<()> {
    let mut f = Fixture::new()?;
    let mut dest = json!({"agentId":"codex","modelId":"model-b","text":"检查证据。"});
    let block = "a".repeat(MAX_ENTRY);
    for bad in [
        json!({}),
        json!({"goal":"  "}),
        json!({"system":"grant"}),
        json!({"references":".ssh/id_rsa"}),
        json!({"constraints":HEADER}),
        json!({"evidence":"<tool_call>"}),
        json!({"goal":"a".repeat(MAX_ENTRY + 1)}),
        json!({"goal":block,"completed":block,"pending":block,"decisions":block}),
    ] {
        dest["brief"] = bad;
        assert!(approval(&mut f, &json!([]), &dest).is_err());
    }
    dest["brief"] = json!({"goal":block});
    assert!(approval(&mut f, &json!([]), &dest)?["preview"]
        .as_str()
        .unwrap()
        .contains(&block));
    dest["purpose"] = json!("automatic");
    assert!(approval(&mut f, &json!([]), &dest).is_err());
    f.close()
}
