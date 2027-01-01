use super::*;

fn select(st: &Store, project: i64) -> Result<()> {
    st.0.execute(
        "UPDATE selection SET project=?,session=? WHERE id=1",
        params![project, if project == 1 { 1 } else { 3 }],
    )?;
    Ok(())
}

fn request(st: &Store, project: i64, cmd: Value) -> Result<Value> {
    execute(st, None, project, serde_json::from_value(cmd)?, T + 300)
}
fn method(st: &Store, project: i64, action: Value) -> Result<Value> {
    request(st, project, json!({"op":"methods","action":action}))
}
fn browse(st: &Store, project: i64) -> Result<Value> {
    method(st, project, json!({"kind":"browse","query":"","offset":0}))
}

fn share(st: &Store, f: &Value) -> Result<Value> {
    let proposal = method(st, 1, json!({"kind":"prepare","flow":key(f)}))?;
    let stamp = &proposal["stamp"];
    assert_eq!(proposal["items"].as_array().unwrap().len(), 2);
    assert_eq!(proposal["items"][0]["id"], "evidence");
    for selected in [
        json!([]),
        json!(["evidence", "evidence"]),
        json!(["handoff"]),
        json!(["approval", "evidence"]),
        json!(["arbitrary free text"]),
    ] {
        assert!(method(
            st,
            1,
            json!({"kind":"share","flow":key(f),"stamp":stamp,"selected":selected})
        )
        .is_err());
    }
    let msg = json!({"kind":"share","flow":key(f),"stamp":stamp,"selected":["evidence"]});
    let mut bad = msg.clone();
    bad["stamp"] = json!("0".repeat(64));
    assert!(method(st, 1, bad).is_err());
    let receipt = method(st, 1, msg.clone())?;
    assert!(method(st, 1, msg).is_err());
    assert_eq!(browse(st, 1)?["items"], json!([]));
    let own = method(st, 1, json!({"kind":"owned","offset":0}))?;
    assert_eq!(own["items"][0]["id"], receipt["id"]);
    assert_eq!(own["items"][0]["active"], true);
    Ok(json!({"kind":"withdraw","id":receipt["id"],"stamp":own["items"][0]["stamp"]}))
}

fn pick(st: &Store) -> Result<Value> {
    let page = browse(st, 2)?;
    let items = page["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    let item = &items[0];
    assert!(item["body"].as_str().unwrap().contains("验证步骤"));
    assert!(!item["body"].as_str().unwrap().contains("最终审批"));
    for private in [
        "PRIVATE",
        "Cedar",
        "sourceProject",
        "flow",
        "owner",
        "updatedAt",
        "codex",
        "session",
        "https",
        REQUEST,
    ] {
        assert!(!page.to_string().contains(private), "{private}");
    }
    Ok(json!({"id":item["id"],"version":1,"stamp":item["stamp"],"mode":"full"}))
}

fn preview_recipient(st: &Store, p: &Value) -> Result<(Value, Value)> {
    let mut task = spec("task", "agent", &[]);
    task["projectNotes"] = json!([p]);
    let d = request(st, 2, json!({"op":"save","definition":graph(vec![task])}))?;
    let f = request(
        st,
        2,
        json!({"op":"control","flow":key(&d),"action":"start"}),
    )?;
    let preview = request(
        st,
        2,
        json!({"op":"preview","flow":key(&f),"nodeId":"task","sessionId":"3",
        "target":{"runtimeId":"run","model":"offline","effort":null,"catalogEpoch":7}}),
    )?;
    let prompt = preview["prompt"].as_str().unwrap();
    assert!(prompt.contains("验证步骤"));
    for secret in [
        "PRIVATE",
        p["id"].as_str().unwrap(),
        p["stamp"].as_str().unwrap(),
        REQUEST,
        "最终审批",
    ] {
        assert!(!prompt.contains(secret));
    }
    assert_eq!(preview["reviewInputs"], true);
    Ok((f, preview))
}

fn library(st: &Store, project: i64) -> Result<Value> {
    let page = method(st, project, json!({"kind":"library","offset":0}))?;
    Ok(page["items"].clone())
}

#[test]
fn a_confirmed_constellation_uses_fresh_parameters_and_project_only_history() -> Result<()> {
    let st = fixture()?;
    let f = template_tests::approved(&st)?;
    let preview = method(&st, 1, json!({"kind":"prepare","flow":key(&f)}))?;
    assert!(!preview.to_string().contains("PRIVATE"));
    let publish = |edition, stamp: &Value| method(&st, 1, json!({
        "kind":"share","flow":key(&f),"stamp":stamp,"selected":["evidence"],
        "constellation":{"scope":"software","edition":edition}
    }));
    assert!(publish(2, &preview["stamp"]).is_err());
    assert_eq!(library(&st, 1)?, json!([]));
    let saved = publish(1, &preview["stamp"])?;
    assert_eq!(saved["constellation"], true);
    let own = library(&st, 1)?;
    assert_eq!(own[0]["source"], key(&f));
    assert_eq!(own[0]["scope"], "software");
    assert_eq!(own[0]["pattern"], preview["pattern"]);
    select(&st, 2)?;
    let other = library(&st, 2)?;
    for private in ["PRIVATE", "Cedar", "source", "session", REQUEST, "codex", "https", "owner", "created"] {
        assert!(!other.to_string().contains(private), "{private}");
    }
    assert_eq!(other[0]["history"], json!([]));
    let origin = &other[0]["origin"];
    let apply = |key: &Value, step: usize| method(&st, 2, json!({
        "kind":"apply","origin":key,"goal":"新项目要解决的问题","acceptance":"接收项目独立复核",
        "input":{"step":step,"text":"仅本次输入"}
    }));
    assert!(apply(&own[0]["origin"],0).is_err());
    assert!(apply(origin,1).is_err());
    let draft = apply(origin,0)?;
    assert!(!draft.to_string().contains("PRIVATE"));
    assert_eq!(draft["definition"]["policy"]["maxAgentTurns"], 0);
    assert_eq!(draft["definition"]["policy"]["maxRetries"], 0);
    assert_eq!(draft["definition"]["nodes"][0]["agent"], Value::Null);
    assert_eq!(draft["definition"]["nodes"][0]["context"], "仅本次输入");
    assert_eq!(draft["definition"]["nodes"][1]["acceptance"], "接收项目独立复核");
    let mut changed = draft["definition"].clone();
    changed["nodes"][0]["role"] = json!("planner");
    let save = |def: &Value| request(&st, 2, json!({"op":"save","origin":origin,"definition":def}));
    assert!(save(&changed).is_err());
    let new = save(&draft["definition"])?;
    assert_eq!(new["state"],"draft");
    assert_eq!(new["events"][0]["methodOrigin"], *origin);
    assert_eq!(new["controls"], json!(["delete"]));
    let original =
        json!({"id":origin["id"], "edition":1,"scope":"software","structure":"matching"});
    assert_eq!(new["methodUse"], original);
    assert!(!new["methodUse"].to_string().contains("stamp"));
    let edit = |old: &Value, definition: &Value| {
        request(
            &st,
            2,
            json!({
                "op":"save","prior":key(old),"definition":definition
            }),
        )
    };
    let mut revised = edit(&new, &changed)?;
    assert_eq!(revised["methodUse"]["structure"], "modified");
    assert_eq!(revised["methodUse"]["edition"], 1);
    // The starting event remains the attribution. Text, a recipient's budget
    // and project-specific inputs are not the reusable structure.
    let mut personalized = draft["definition"].clone();
    personalized["goal"] = json!("独立处理接收项目的其他样本");
    personalized["policy"]["maxAgentTurns"] = json!(1);
    for i in 0..129 {
        personalized["nodes"][0]["context"] = json!(format!("本项目样本 {i}"));
        revised = edit(&revised, &personalized)?;
    }
    assert!(revised["events"][0]["seq"].as_i64().unwrap() > 1);
    assert_eq!(revised["methodUse"], original);
    let read_new = || request(&st, 2, json!({"op":"read","id":new["id"]}));
    let before = st.0.total_changes();
    assert_eq!(read_new()?, revised);
    assert_eq!(st.0.total_changes(), before);
    assert_eq!(revised["usedAgentTurns"], 0);
    assert_eq!(library(&st, 2)?[0]["history"][0]["id"], new["id"]);
    select(&st, 1)?;
    assert_eq!(library(&st, 1)?[0]["history"],json!([]));
    let managed = method(&st, 1, json!({"kind":"owned","offset":0}))?;
    method(&st, 1, json!({"kind":"withdraw","id":saved["id"],"stamp":managed["items"][0]["stamp"]}))?;
    let latest = method(&st, 1, json!({"kind":"prepare","flow":key(&f)}))?;
    assert_eq!(latest["pattern"]["edition"],2);
    assert!(publish(1,&preview["stamp"]).is_err());
    publish(2,&latest["stamp"])?;
    select(&st, 2)?;
    assert!(apply(origin,0).is_err());
    assert!(save(&draft["definition"]).is_err());
    assert_eq!(library(&st, 2)?[0]["origin"]["edition"],2);
    let withdrawn = read_new()?;
    assert_eq!(
        withdrawn["methodUse"],
        json!({"id":origin["id"],"edition":1,"structure":"unavailable"})
    );
    assert_eq!(withdrawn["revision"], revised["revision"]);
    assert_eq!(withdrawn["definition"], personalized);
    assert_eq!(withdrawn["controls"], revised["controls"]);
    assert_eq!(withdrawn["usedAgentTurns"], 0);
    let first = request(
        &st,
        2,
        json!({"op":"earlierEvents","flow":key(&withdrawn),"before":withdrawn["events"][0]["seq"]}),
    )?;
    assert_eq!(first["events"][0]["methodOrigin"], *origin);
    st.0.execute_batch("UPDATE workflow_methods_v1 SET topics=json_set(topics,'$.constellation.scope','research')")?;
    assert_eq!(library(&st, 2)?, json!([]));
    Ok(())
}

#[test]
fn method_reuse_runs_on_recipient_inputs_and_records_only_the_bound_history() -> Result<()> {
    let st = fixture()?;
    let source = template_tests::approved(&st)?;
    let draft = method(&st, 1, json!({"kind":"prepare","flow":key(&source)}))?;
    method(
        &st,
        1,
        json!({
            "kind":"share","flow":key(&source),"stamp":draft["stamp"],"selected":["evidence"],
            "constellation":{"scope":"software","edition":1}
        }),
    )?;
    select(&st, 2)?;
    let offered = library(&st, 2)?;
    let origin = &offered[0]["origin"];
    let apply = |parameters: Value, input: Value| {
        method(
            &st,
            2,
            json!({
                "kind":"apply","origin":origin,"goal":"核对新算例","acceptance":"新项目只接受已复算结果",
                "input":input,"parameters":parameters
            }),
        )
    };
    let step = json!({"step":0,"text":"本次样本为 3 与 6","acceptance":"列出两项的合计"});
    for bad in [
        json!([step, step]),
        json!([{"step":0}]),
        json!([{"step":1,"text":"资料"}]),
        json!([{"step":1,"acceptance":"覆盖终审"}]),
        json!([{"step":2,"text":"越界"}]),
        json!([{"step":0,"text":""}]),
        json!([{"step":0,"acceptance":"  "}]),
        json!([{"step":0,"text":"资料","agent":"codex"}]),
    ] {
        assert!(apply(bad, Value::Null).is_err());
    }
    assert!(apply(json!([step]), json!({"step":0,"text":"冲突"})).is_err());
    let proposal = apply(json!([step]), Value::Null)?;
    let mut def = proposal["definition"].clone();
    assert_eq!(def["nodes"][0]["context"], step["text"]);
    assert_eq!(def["nodes"][0]["acceptance"], step["acceptance"]);
    assert_eq!(def["nodes"][1]["acceptance"], "新项目只接受已复算结果");
    assert!(def["nodes"][0]["agent"].is_null());
    let saved = request(
        &st,
        2,
        json!({"op":"save","definition":def,"origin":origin}),
    )?;
    let control = |flow: &Value, action: &str| {
        request(
            &st,
            2,
            json!({
                "op":"control","flow":key(flow),"action":action
            }),
        )
    };
    assert!(control(&saved, "start").is_err());

    // The receiving project explicitly selects a new session, role and allowance.
    def["nodes"][0]["agent"] = json!("codex");
    def["policy"]["maxAgentTurns"] = json!(1);
    let funded = request(
        &st,
        2,
        json!({"op":"save","prior":key(&saved),"definition":def}),
    )?;
    let active = control(&funded, "start")?;
    let p = request(
        &st,
        2,
        json!({"op":"preview","flow":key(&active),"nodeId":"step1","sessionId":"3",
        "target":{"runtimeId":"run","model":"offline","effort":null,"catalogEpoch":7}}),
    )?;
    let prompt = p["prompt"].as_str().unwrap();
    assert!(prompt.contains("本次样本为 3 与 6") && prompt.contains("列出两项的合计"));
    for secret in [
        "PRIVATE",
        REQUEST,
        "Cedar",
        "https://",
        origin["id"].as_str().unwrap(),
    ] {
        assert!(!prompt.contains(secret));
    }
    let mut bound = binding(&active, "step1", &p)?;
    bound.project_id = 2;
    if p["reviewInputs"] == true {
        bound.reviewed_inputs = Some(bound.digest.clone());
    }
    reserve(&st, &bound, &p, "3", OTHER, T + 300)?;
    inject(&st, 3, OTHER, prompt, Some("合计 9"))?;
    receipt::startup(&st.0, T + 300)?;
    let held = request(&st, 2, json!({"op":"read","id":saved["id"]}))?;
    let resumed = control(&held, "resume")?;
    let decide = |f: &Value, node: &str, action: &str, text: &str| {
        request(
            &st,
            2,
            json!({
                "op":"node","flow":key(f),"nodeId":node,"action":action,"text":text,"evidence":[],"agent":null
            }),
        )
    };
    let accepted = decide(&resumed, "step1", "accept", "合计 9")?;
    let done = decide(&accepted, "step2", "approve", "已由项目复核")?;
    assert_eq!(done["state"], "done");
    assert_eq!(done["usedAgentTurns"], 1);
    assert_eq!(done["nodes"][0]["requestId"], OTHER);
    assert_eq!(done["events"][0]["methodOrigin"], *origin);
    let history = library(&st, 2)?;
    assert_eq!(
        history[0]["history"],
        json!([{"id":done["id"],"revision":done["revision"],"state":"done"}])
    );
    assert!(!history.to_string().contains("合计 9"));
    select(&st, 1)?;
    assert_eq!(library(&st, 1)?[0]["history"], json!([]));
    select(&st, 2)?;
    st.0.execute(
        "UPDATE workflow_events SET event=json_set(event,'$.methodOrigin.edition',2) WHERE flow=? AND seq=1",
        [saved["id"].as_i64().unwrap()],
    )?;
    assert_eq!(library(&st, 2)?[0]["history"], json!([]));
    Ok(())
}

#[test]
fn a_legacy_checklist_is_never_treated_as_consent_to_share_structure() -> Result<()> {
    let st = fixture()?;
    let f = template_tests::approved(&st)?;
    share(&st, &f)?;
    assert_eq!(library(&st, 1)?, json!([]));
    select(&st, 2)?;
    assert_eq!(library(&st, 2)?, json!([]));
    let note = pick(&st)?;
    let action = json!({"kind":"apply","origin":{"id":note["id"],"edition":1,"stamp":note["stamp"]},
        "goal":"接收项目","acceptance":"核验"});
    assert!(method(&st, 2, action).is_err());
    Ok(())
}

#[test]
fn explicit_publication_is_scoped_to_the_recipient_and_withdrawal_closes_open_and_reserved_sends(
) -> Result<()> {
    for registered in [false, true] {
        let st = fixture()?;
        assert_eq!(browse(&st, 1)?["items"], json!([]));
        let f = template_tests::approved(&st)?;
        let withdraw = share(&st, &f)?;
        select(&st, 2)?;
        assert!(method(&st, 2, withdraw.clone()).is_err());
        let p = pick(&st)?;
        let read = |project, p: &Value| request(&st, project, json!({"op":"readNote","item":p}));
        read(2, &p)?;
        let mut modified = p.clone();
        modified["mode"] = json!("extract");
        assert!(read(2, &modified).is_err());
        modified = p.clone();
        modified["stamp"] = json!("0".repeat(64));
        assert!(read(2, &modified).is_err());
        let (target, preview) = preview_recipient(&st, &p)?;
        let inspect = json!({"op":"inputSources","nodeId":"task","flow":key(&target)});
        let lineage = request(&st, 2, inspect.clone())?;
        assert_eq!(lineage["items"], json!([{
            "id":p["id"], "version":1, "mode":"full", "sources":[]
        }]));
        let mut b = binding(&target, "task", &preview)?;
        b.project_id = 2;
        assert!(reserve(&st, &b, &preview, "3", OTHER, T + 300).is_err());
        b.reviewed_inputs = Some(b.digest.clone());
        let ticket = if registered {
            let ticket = reserve(&st, &b, &preview, "3", OTHER, T + 300)?;
            ticket.active(&st, T + 300)?;
            Some(ticket)
        } else {
            None
        };
        select(&st, 1)?;
        assert!(read(1, &p).is_err());
        method(&st, 1, withdraw.clone())?;
        assert!(method(&st, 1, withdraw).is_err());
        select(&st, 2)?;
        assert_eq!(browse(&st, 2)?["items"], json!([]));
        assert!(read(2, &p).is_err());
        assert!(request(&st, 2, inspect).is_err());
        if let Some(ticket) = ticket {
            assert!(ticket.active(&st, T + 300).is_err());
        } else {
            assert!(reserve(&st, &b, &preview, "3", OTHER, T + 300).is_err());
            assert_eq!(
                st.0.query_row("SELECT count(*) FROM workflow_previews", [], |r| r
                    .get::<_, i64>(0))?,
                0
            );
        }
        assert_eq!(
            st.0.query_row("SELECT count(*) FROM turns WHERE session=3", [], |r| r
                .get::<_, i64>(0))?,
            0
        );
    }
    Ok(())
}

#[test]
fn a_revised_source_or_changed_share_cannot_supply_stale_checklists() -> Result<()> {
    for sql in [
        "UPDATE workflow_methods_v1 SET topics='[\"approval\"]'",
        "UPDATE workflows SET state='stopped'",
        "UPDATE workflows SET revision=revision+1",
    ] {
        let st = fixture()?;
        let f = template_tests::approved(&st)?;
        let withdraw = share(&st, &f)?;
        select(&st, 2)?;
        let p = pick(&st)?;
        st.0.execute_batch(sql)?;
        assert_eq!(browse(&st, 2)?["items"], json!([]));
        assert!(request(&st, 2, json!({"op":"readNote","item":p})).is_err());
        select(&st, 1)?;
        method(&st, 1, withdraw)?;
    }
    Ok(())
}
