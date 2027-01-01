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
    assert_eq!(library(&st, 2)?[0]["history"][0]["id"],new["id"]);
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
    assert_eq!(request(&st,2,json!({"op":"read","id":new["id"]}))?["events"][0]["methodOrigin"], *origin);
    st.0.execute_batch("UPDATE workflow_methods_v1 SET topics=json_set(topics,'$.constellation.scope','research')")?;
    assert_eq!(library(&st, 2)?, json!([]));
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
