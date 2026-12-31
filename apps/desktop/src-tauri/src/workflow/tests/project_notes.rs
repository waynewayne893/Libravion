use super::*;

fn record(
    st: &Store,
    project: i64,
    n: u32,
    ver: i64,
    body: &str,
    category: &str,
    origin: Value,
) -> Result<()> {
    st.0.execute(
        "INSERT INTO project_context_revisions VALUES(?,?,?,?,?,?,?,?)",
        params![
            project,
            format!("{n:032x}"),
            ver,
            category,
            body,
            origin.to_string(),
            T + n as i64 + ver,
            body.is_empty()
        ],
    )?;
    Ok(())
}
pub(super) fn note(st: &Store, n: u32, ver: i64, body: &str) -> Result<()> {
    record(
        st,
        1,
        n,
        ver,
        body,
        "decision",
        json!({"kind": if body.is_empty() {"deleted"} else {"manual"}}),
    )
}
fn search(st: &Store, query: &str, offset: usize) -> Result<Value> {
    send(
        st,
        json!({"op":"projectNotes","query":query,"offset":offset}),
        T,
    )
}
pub(super) fn pick(st: &Store, q: &str, mode: &str) -> Result<Value> {
    let row = search(st, q, 0)?;
    let [n] = row["items"].as_array().unwrap().as_slice() else {
        panic!("expected one record")
    };
    Ok(json!({"id":n["id"],"version":n["version"],"stamp":n["stamp"],"mode":mode}))
}
fn task(items: Value) -> Value {
    let mut x = spec("task", "agent", &[]);
    x["projectNotes"] = items;
    x
}

#[test]
fn lookup_is_project_scoped_paginated_and_omits_sensitive_or_session_bound_notes() -> Result<()> {
    let st = fixture()?;
    for n in 1..=13 {
        note(&st, n, 1, &format!("Alpha-{n}"))?;
    }
    note(&st, 14, 1, "<think>legacy private material</think>")?;
    note(&st, 15, 1, "legacy")?;
    note(&st, 15, 2, "")?;
    record(
        &st,
        1,
        16,
        1,
        "native excerpt",
        "progress",
        json!({"kind":"excerpt","source":{"agentId":"codex","sessionId":"1","revision":1,"side":"agent","turn":2}}),
    )?;
    record(
        &st,
        2,
        17,
        1,
        "DifferentProject",
        "decision",
        json!({"kind":"manual"}),
    )?;
    record(
        &st,
        1,
        18,
        1,
        "StaleFolder",
        "reference",
        json!({"kind":"git","binding":"unbound"}),
    )?;
    note(&st, 19, 1, crate::workflow::HEADER)?;
    let first = search(&st, "", 0)?;
    assert_eq!(first["items"].as_array().unwrap().len(), 12);
    assert_eq!(first["more"], true);
    assert_eq!(first["items"][0]["body"], "Alpha-13");
    let second = search(&st, "", 12)?;
    assert_eq!(second["items"].as_array().unwrap().len(), 1);
    assert_eq!(second["items"][0]["body"], "Alpha-1");
    assert_eq!(second["more"], false);
    assert_eq!(search(&st, "aLPha", 0)?, first);
    assert_eq!(search(&st, "已确认决策", 0)?, first);
    assert!(search(&st, "", 1).is_err());
    assert!(search(&st, "system-reminder", 0).is_err());
    assert!(search(&st, &"a".repeat(81), 0).is_err());
    st.0.execute_batch("UPDATE selection SET project=2,session=3")?;
    assert!(search(&st, "", 0).is_err());
    Ok(())
}

#[test]
fn selected_material_is_not_copied_into_the_definition_and_only_the_requested_scope_travels(
) -> Result<()> {
    let st = fixture()?;
    note(&st, 1, 1, "限定本地。不要投递第二句")?;
    note(&st, 2, 2, "本次是项目决策")?;
    note(&st, 3, 1, "未选的记录")?;
    let short = pick(&st, "限定", "extract")?;
    let full = pick(&st, "本次", "full")?;
    let inspected = send(&st, json!({"op":"readNote","item":short}), T)?;
    assert_eq!(inspected["item"], short);
    assert!(inspected["text"].as_str().unwrap().contains("限定本地。"));
    assert!(!inspected.to_string().contains("不要投递"));
    let f = start(&st, vec![task(json!([short, full]))])?;
    let stored: String =
        st.0.query_row("SELECT snapshot FROM workflows", [], |r| r.get(0))?;
    assert!(!stored.contains("限定") && !stored.contains("项目决策"));
    let p = dispatch_first(&st, &f)?;
    let text = p["prompt"].as_str().unwrap();
    for required in [
        "项目资料",
        "已确认决策",
        "人工记录",
        "本地首句摘录",
        "限定本地。",
        "本次是项目决策",
        "版本",
    ] {
        assert!(text.contains(required));
    }
    for forbidden in [
        "不要投递第二句",
        "未选的记录",
        full["stamp"].as_str().unwrap(),
    ] {
        assert!(!text.contains(forbidden));
    }
    assert_eq!(read(&st, &f)?["usedAgentTurns"], 1);
    Ok(())
}

#[test]
fn deleted_changed_or_same_version_corruption_never_spends_a_preview_or_turn() -> Result<()> {
    for change in ["deleted", "updated", "replaced", "foreign"] {
        let st = fixture()?;
        note(&st, 1, 1, "input")?;
        let node = task(json!([pick(&st, "input", "full")?]));
        let f = start(&st, vec![node.clone()])?;
        let p = preview(&st, &f, "task", "1")?;
        let mut b = binding(&f, "task", &p)?;
        b.reviewed_inputs = Some(b.digest.clone());
        match change {
            "deleted" => note(&st, 1, 2, "")?,
            "updated" => note(&st, 1, 2, "input")?,
            "replaced" => {
                st.0.execute_batch("UPDATE project_context_revisions SET body='replacement'")?;
            }
            _ => {
                st.0.execute_batch("UPDATE project_context_revisions SET project_id=2")?;
            }
        }
        assert!(save(&st, graph(vec![node])).is_err());
        assert!(preview(&st, &f, "task", "1").is_err());
        assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300).is_err());
        assert_eq!(read(&st, &f)?["usedAgentTurns"], 0);
        assert_eq!(
            st.0.query_row("SELECT count(*) FROM workflow_attempts", [], |r| r
                .get::<_, i64>(0))?,
            0
        );
        assert!(control(&st, &f, "stop").is_ok());
    }
    Ok(())
}

#[test]
fn a_summary_cannot_outlive_its_sources_and_duplicate_refs_cannot_be_persisted() -> Result<()> {
    let st = fixture()?;
    note(&st, 1, 1, "第一项。另一句")?;
    let source = pick(&st, "第一项", "full")?;
    record(
        &st,
        1,
        2,
        1,
        "已确认决策 · 第一项。…（仅为片段，后文可能含约束，须核对原文）",
        "summary",
        json!({"kind":"summary","items":[{"id":source["id"],"version":1}]}),
    )?;
    let s = pick(&st, "交接摘要", "extract")?;
    assert!(save(&st, graph(vec![task(json!([s, s]))])).is_err());
    let mut invalid = s.clone();
    invalid["stamp"] = json!("0".repeat(64));
    assert!(save(&st, graph(vec![task(json!([invalid]))])).is_err());
    invalid = s.clone();
    invalid["body"] = json!("injected");
    assert!(save(&st, graph(vec![task(json!([invalid]))])).is_err());
    let mut human = spec("h", "human", &[]);
    human["projectNotes"] = json!([s]);
    assert!(save(&st, graph(vec![human])).is_err());
    let f = save(&st, graph(vec![task(json!([s]))]))?;
    note(&st, 1, 2, "调整后的来源")?;
    assert!(control(&st, &f, "start").is_err());
    assert_eq!(search(&st, "交接摘要", 0)?["items"], json!([]));
    assert_eq!(read(&st, &f)?["state"], "draft");
    Ok(())
}

#[test]
fn independent_sources_and_review_are_bound_to_the_single_preview() -> Result<()> {
    let st = fixture()?;
    note(&st, 1, 1, "两方共用")?;
    let note = pick(&st, "共用", "full")?;
    let t = task(json!([note]));
    let mut peer = t.clone();
    peer["id"] = json!("review");
    peer["role"] = json!("auditor");
    peer["agent"] = json!("antigravity");
    peer["blindPeer"] = json!("task");
    let d = graph(vec![
        t,
        peer,
        spec("judge", "approval", &["task", "review"]),
    ]);
    let mut invalid = d.clone();
    invalid["nodes"][1]["projectNotes"][0]["mode"] = json!("extract");
    assert!(save(&st, invalid).is_err());
    let f = control(&st, &save(&st, d)?, "start")?;
    let p = preview(&st, &f, "task", "1")?;
    assert_eq!(p["reviewInputs"], true);
    let mut b = binding(&f, "task", &p)?;
    assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300).is_err());
    b.reviewed_inputs = Some("0".repeat(64));
    assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300).is_err());
    b.reviewed_inputs = Some(b.digest.clone());
    reserve(&st, &b, &p, "1", REQUEST, T + 300)?;
    assert!(read(&st, &f)?.to_string().contains("核查独立复算"));
    Ok(())
}

#[test]
fn last_native_check_after_preflight_requires_unchanged_inputs_and_authority() -> Result<()> {
    for change in [
        "deleted",
        "project",
        "pause",
        "deadline",
        "changedReference",
    ] {
        let st = fixture()?;
        note(&st, 1, 1, "仅限本项目")?;
        let node = task(json!([pick(&st, "本项目", "full")?]));
        let f = start(&st, vec![node])?;
        let p = preview(&st, &f, "task", "1")?;
        let mut b = binding(&f, "task", &p)?;
        b.reviewed_inputs = Some(b.digest.clone());
        let ticket = reserve(&st, &b, &p, "1", REQUEST, T + 300)?;
        ticket.active(&st, T + 300)?;
        match change {
            "deleted" => note(&st,1,2,"")?,
            "project" => st.0.execute_batch("UPDATE selection SET project=2,session=3")?,
            "pause" => { control(&st,&read(&st,&f)?,"pause")?; },
            "changedReference" => st.0.execute_batch("UPDATE workflows SET snapshot=json_remove(snapshot,'$.definition.nodes[0].projectNotes')")?,
            _=>{}
        }
        assert!(
            ticket
                .active(
                    &st,
                    if change == "deadline" {
                        T + 600_300
                    } else {
                        T + 301
                    }
                )
                .is_err(),
            "{change}"
        );
        assert_eq!(
            st.0.query_row("SELECT count(*) FROM turns", [], |r| r.get::<_, i64>(0))?,
            0
        );
    }
    Ok(())
}
#[test]
fn oversized_project_material_must_be_reduced_and_extraction_preserves_unicode() -> Result<()> {
    let st = fixture()?;
    let mut notes = vec![];
    for i in 0..9 {
        let query = format!("item-{i}");
        note(&st, i, 1, &format!("{query}{}", "模".repeat(2500)))?;
        notes.push(pick(&st, &query, "full")?);
    }
    assert!(save(&st, graph(vec![task(json!(notes[..4]))])).is_err());
    for item in &mut notes {
        item["mode"] = json!("extract");
    }
    assert!(save(&st, graph(vec![task(json!(notes))])).is_err());
    let run = start(&st, vec![task(json!(notes[..8]))])?;
    let p = preview(&st, &run, "task", "1")?;
    let prompt = p["prompt"].as_str().unwrap();
    assert!(prompt.contains("模…") && prompt.len() < 6000);
    Ok(())
}
