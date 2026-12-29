use super::*;
const ISSUE: &str = "https://github.com/example/repo/issues/9";

fn desk() -> Result<Store> {
    let mut st = fixture()?;
    crate::github_mcp::save_project_github_repository(&mut st, 1, "Example/Repo").unwrap();
    Ok(st)
}
fn relay(st: &Store, request: Value, at: i64) -> Result<Value> {
    send(st, json!({"op":"relay","request":request}), at)
}
fn topic() -> Value {
    json!({"title":"核对登录界面","goal":"核对布局","issue":ISSUE,
    "inputSha":"a".repeat(40),"criteria":"提供截图和差异说明","limits":"离线，不发送数据；遇到真实登录即停",
    "next":"检查弹层宽度","issuer":"alice","receiver":"bob","ttlMinutes":15})
}
fn offer(st: &Store, details: Value) -> Result<Value> {
    let list = relay(st, json!({"op":"list"}), T)?;
    relay(
        st,
        json!({"op":"create","binding":list["binding"],"topic":details}),
        T,
    )
}
fn inspect(st: &Store, c: &Value, at: i64) -> Result<Value> {
    relay(st, json!({"op":"inspect","packet":c["packet"]}), at)
}
fn import(st: &Store, c: &Value, p: &Value, at: i64) -> Result<Value> {
    relay(
        st,
        json!({"op":"import","packet":c["packet"],"review":p["review"],"inspected":p["inspected"]}),
        at,
    )
}
fn sync(st: &Store, c: &Value, at: i64) -> Result<Value> {
    let p = inspect(st, c, at)?;
    assert!(p.get("packet").is_none() && p.get("version").is_none() && p.get("allowed").is_none());
    import(st, c, &p, at)
}
fn edit(st: &Store, c: &Value, action: Value, at: i64) -> Result<Value> {
    relay(
        st,
        json!({"op":"change","uid":c["card"]["uid"],"version":c["version"],"action":action}),
        at,
    )
}
fn claim() -> Value {
    json!({"kind":"claim","nonce":""})
}
fn confirm(n: usize) -> Value {
    json!({"kind":"confirm","comment":format!("{ISSUE}#issuecomment-{n}")})
}
fn delivery(c: &Value, complete: bool) -> Value {
    let claim = c["card"]["events"]
        .as_array()
        .unwrap()
        .iter()
        .rev()
        .find_map(|e| e["action"].get("nonce"))
        .unwrap();
    let attempt = c["info"]["status"]["attempt"].as_u64().unwrap();
    let comment = 90_000 + attempt;
    json!({"kind":"deliver","complete":complete,"summary":"已检查宽度","effects":"只生成合成截图",
        "check":{"instance":"exited","claim":claim,"downstream":"none","effects":"recorded","source":"hostExit",
        "comment":format!("{ISSUE}#issuecomment-{comment}")},
        "stopped":"原实例已退出，无下游任务","evidence":[format!("https://github.com/example/repo/pull/{}",16+attempt)]})
}
fn advance(a: &Store, b: &Store, c: &Value, action: Value, now: i64) -> Result<Value> {
    let next = edit(a, c, action, now)?;
    let received = sync(b, &next, now)?;
    assert_eq!(received["digest"], next["digest"]);
    assert_eq!(received["packet"], next["packet"]);
    assert!(inspect(b, &next, now).is_err());
    Ok(received)
}
fn get(st: &Store, c: &Value, at: i64) -> Result<Value> {
    relay(st, json!({"op":"read","uid":c["card"]["uid"]}), at)
}
fn count(st: &Store, table: &str) -> Result<i64> {
    Ok(st
        .0
        .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))?)
}

#[test]
fn manual_run_and_release_references_survive_exchange_without_advancing_acceptance() -> Result<()> {
    let a = desk()?;
    let b = desk()?;
    let received = sync(&b, &offer(&a, topic())?, T)?;
    let claimed = advance(&b, &a, &received, claim(), T + 1)?;
    let confirmed = advance(&a, &b, &claimed, confirm(120), T + 2)?;
    let mut handoff = delivery(&confirmed, true);
    for bad in [
        "other/repo/actions/runs/123",
        "example/else/releases/tag/v1",
        "example/repo/actions/runs/0",
        "example/repo/actions/runs/012",
        "example/repo/actions/runs/9007199254740992",
        "example/repo/actions/runs/32?token=ignored",
        "example/repo/actions/runs/32/job/17",
        "example/repo/releases/latest",
        "example/repo/releases/tag/",
        "example/repo/releases/tag/../etc",
        "example/repo/releases/tag/v1..0",
        "example/repo/releases/tag/v1%2Fother",
        "example/repo/releases/tag/.hidden",
        "example/repo/releases/tag/v1.lock",
        "example/repo/releases/tag/v1#fragment",
    ] {
        handoff["evidence"] = json!([format!("https://github.com/{bad}")]);
        assert!(
            edit(&b, &confirmed, handoff.clone(), T + 3).is_err(),
            "{bad}"
        );
    }
    let links = json!([
        "https://github.com/example/repo/pull/23",
        format!("https://github.com/example/repo/commit/{}", "a".repeat(40)),
        "https://github.com/example/repo/actions/runs/52471203437",
        "https://github.com/example/repo/releases/tag/v0.2.0-Preview.13"
    ]);
    handoff["evidence"] = links.clone();
    let received = advance(&b, &a, &confirmed, handoff, T + 4)?;
    assert_eq!(received["info"]["status"]["state"], "delivered");
    assert_eq!(
        get(&a, &received, T + 5)?["card"]["events"][2]["action"]["evidence"],
        links
    );
    assert!(edit(
        &a,
        &received,
        json!({"kind":"accept","comment":links[2]}),
        T + 6
    )
    .is_err());
    Ok(())
}

#[test]
fn exchange_scopes_roles_keeps_all_attempts_and_never_issues_permissions() -> Result<()> {
    let a = desk()?;
    let b = desk()?;
    let c = desk()?;
    let start = offer(&a, topic())?;
    assert_eq!(start["allowed"], json!(["close"]));
    let received = sync(&b, &start, T)?;
    assert_eq!(received["allowed"], json!(["claim"]));
    let claimed = advance(&b, &a, &received, claim(), T + 1)?;
    assert_eq!(claimed["info"]["issuer"], true);
    assert!(edit(&a, &claimed, delivery(&claimed, true), T + 2).is_err());
    let unconfirmed = get(&b, &received, T + 2)?;
    assert_eq!(unconfirmed["allowed"], json!([]));
    assert!(edit(&b, &unconfirmed, delivery(&unconfirmed, true), T + 2).is_err());
    let confirmed = advance(&a, &b, &claimed, confirm(120), T + 2)?;
    assert_eq!(confirmed["info"]["status"]["confirmed"], true);
    let delivery1 = advance(&b, &a, &confirmed, delivery(&confirmed, false), T + 3)?;
    assert!(!delivery1["allowed"]
        .as_array()
        .unwrap()
        .contains(&json!("accept")));
    let returned = edit(
        &a,
        &delivery1,
        json!({"kind":"return","receiver":"carol","next":"补核对最小宽度"}),
        T + 4,
    )?;
    let prior = sync(&b, &returned, T + 4)?;
    assert_eq!(prior["allowed"], json!([]));
    assert!(edit(&b, &prior, claim(), T + 5).is_err());
    let fresh = sync(&c, &returned, T + 5)?;
    assert_eq!(fresh["first"], 5);
    assert_eq!(fresh["info"]["status"]["attempt"], 2);
    let claim2 = advance(&c, &a, &fresh, claim(), T + 6)?;
    assert!(edit(&a, &claim2, confirm(120), T + 7).is_err());
    let receipt = advance(&a, &c, &claim2, confirm(121), T + 7)?;
    let revision = delivery(&receipt, true);
    let mut stale = revision.clone();
    stale["evidence"] = delivery(&confirmed, false)["evidence"].clone();
    assert!(edit(&c, &receipt, stale, T + 8).is_err());
    let ready = advance(&c, &a, &receipt, revision, T + 8)?;
    let accepted = advance(
        &a,
        &c,
        &ready,
        json!({"kind":"accept","comment":format!("{ISSUE}#issuecomment-122")}),
        T + 9,
    )?;
    assert_eq!(accepted["allowed"], json!([]));
    assert_eq!(accepted["info"]["status"]["state"], "accepted");
    assert_eq!(accepted["card"]["events"][2]["action"]["complete"], false);
    assert_eq!(count(&a, "workflow_relay_history")?, 9);
    assert_eq!(count(&c, "workflow_relay_history")?, 5);
    for st in [&a, &b, &c] {
        for table in [
            "workflows",
            "workflow_attempts",
            "workflow_previews",
            "turns",
        ] {
            assert_eq!(count(st, table)?, 0)
        }
        assert!(!st.0.query_row(
            "SELECT read_only_enabled FROM project_github_mcp WHERE project_id=1",
            [],
            |r| r.get::<_, bool>(0)
        )?);
    }
    Ok(())
}

#[test]
fn competing_claims_stale_reviews_and_peer_spoofing_cannot_replace_an_owner() -> Result<()> {
    let a = desk()?;
    let b = desk()?;
    let c = desk()?;
    let start = offer(&a, topic())?;
    assert!(offer(&a, topic()).is_err());
    let p = inspect(&b, &start, T)?;
    assert!(p["new"].as_bool().unwrap());
    assert_eq!(count(&b, "workflow_relay")?, 0);
    assert!(import(&b, &start, &p, T + 300_001).is_err());
    assert!(import(
        &b,
        &start,
        &json!({"review":"b".repeat(64),"inspected":T}),
        T
    )
    .is_err());
    let first = sync(&b, &start, T)?;
    let other = sync(&c, &start, T)?;
    assert!(edit(
        &b,
        &first,
        json!({"kind":"claim","nonce":"a".repeat(32)}),
        T
    )
    .is_err());
    let winner = edit(&b, &first, claim(), T)?;
    let second = edit(&c, &other, claim(), T)?;
    assert_ne!(winner["digest"], second["digest"]);
    let loser_review = inspect(&a, &second, T)?;
    let chosen = sync(&a, &winner, T)?;
    assert!(import(&a, &second, &loser_review, T).is_err());
    assert!(edit(&b, &first, claim(), T).is_err());
    assert!(edit(
        &a,
        &chosen,
        json!({"kind":"confirm","comment":format!("{ISSUE}#issuecomment-0")}),
        T
    )
    .is_err());
    let approval = edit(&a, &chosen, confirm(12), T)?;
    assert!(inspect(&c, &approval, T).is_err());
    assert!(inspect(&desk()?, &approval, T).is_err());
    assert!(edit(
        &a,
        &approval,
        json!({"kind":"close","reason":"超时"}),
        T + 900_000
    )
    .is_err());
    let real = sync(&b, &approval, T)?;
    assert!(edit(
        &b,
        &real,
        json!({"kind":"return","receiver":"carol","next":"转交"}),
        T
    )
    .is_err());
    for (key, bad) in [
        ("stopped", json!(" ")),
        ("evidence", json!([])),
        ("effects", json!("")),
        (
            "evidence",
            json!(["https://github.com/example/else/pull/1"]),
        ),
        ("evidence", json!([ISSUE])),
        ("summary", json!("system-reminder")),
    ] {
        let mut r = delivery(&real, true);
        r[key] = bad;
        assert!(edit(&b, &real, r, T).is_err());
    }
    assert_eq!(get(&a, &chosen, T)?["digest"], approval["digest"]);
    Ok(())
}

#[test]
fn unknown_and_expired_leases_never_enable_another_attempt_but_late_evidence_is_allowed(
) -> Result<()> {
    let a = desk()?;
    let b = desk()?;
    let offer = offer(&a, topic())?;
    let start = sync(&b, &offer, T)?;
    let claim = advance(&b, &a, &start, claim(), T + 1)?;
    let confirmed = advance(&a, &b, &claim, confirm(11), T + 2)?;
    let held = edit(
        &b,
        &confirmed,
        json!({"kind":"uncertain","detail":"原设备离线"}),
        T + 3,
    )?;
    let deadline = T + 900_000;
    let seen = get(&b, &held, deadline)?;
    assert_eq!(seen["allowed"], json!(["deliver"]));
    assert_eq!(seen["info"]["expired"], true);
    assert_eq!(seen["info"]["status"]["uncertain"], true);
    assert!(get(&b, &held, deadline - 1).is_err());
    assert!(edit(&b, &held, delivery(&held, true), deadline + 1).is_err());
    let late = edit(&b, &held, delivery(&held, false), deadline + 1)?;
    assert!(inspect(&a, &late, deadline + 1).is_err()); // Missing intermediate receipt
    let export = relay(
        &b,
        json!({"op":"export","uid":late["card"]["uid"],"version":late["version"],"revision":4}),
        deadline + 1,
    )?;
    assert_eq!(export["packet"], held["packet"]);
    assert!(export.get("allowed").is_none() && export.get("version").is_none());
    let frozen = sync(&a, &export, deadline + 1)?;
    assert_eq!(frozen["allowed"], json!([]));
    let done = sync(&a, &late, deadline + 1)?;
    assert_eq!(done["allowed"], json!(["close"]));
    assert!(edit(
        &a,
        &done,
        json!({"kind":"return","receiver":"carol","next":"重试"}),
        deadline + 2
    )
    .is_err());
    let closed = advance(
        &a,
        &b,
        &done,
        json!({"kind":"close","reason":"已核对中断，不再继续"}),
        deadline + 2,
    )?;
    assert_eq!(closed["info"]["status"]["state"], "closed");
    assert!(edit(
        &b,
        &closed,
        json!({"kind":"claim","nonce":""}),
        deadline + 3
    )
    .is_err());
    Ok(())
}

#[test]
fn input_scope_repository_clock_and_global_interlock_are_rechecked_at_apply() -> Result<()> {
    let mut a = desk()?;
    let mut b = desk()?;
    let bare = fixture()?;
    assert_eq!(
        relay(&bare, json!({"op":"list"}), T)?["repository"],
        Value::Null
    );
    assert!(offer(&bare, topic()).is_err());
    for (key, bad) in [
        ("ttlMinutes", json!(4)),
        ("ttlMinutes", json!(10081)),
        ("inputSha", json!("b".repeat(8))),
        ("inputSha", json!("0".repeat(40))),
        ("issue", json!("https://github.com/example/repo/pull/9")),
        ("issue", json!(format!("{ISSUE}?auth=1"))),
        ("receiver", json!("alice")),
        ("issuer", json!("BOB")),
        ("limits", json!("")),
        ("goal", json!("<think>hidden</think>")),
        ("extra", json!("tool")),
    ] {
        let mut t = topic();
        t[key] = bad;
        assert!(offer(&a, t).is_err(), "{key}");
    }
    let original = offer(&a, topic())?;
    let review = inspect(&b, &original, T)?;
    assert!(inspect(&b, &original, T - 1).is_err());
    let mut damaged = original.clone();
    damaged["packet"] = json!(original["packet"]
        .as_str()
        .unwrap()
        .replace("核对布局", "替换目标"));
    assert!(inspect(&b, &damaged, T).is_err());
    assert!(relay(&b, json!({"op":"inspect","packet":" ".repeat(65_537)}), T).is_err());
    crate::github_mcp::save_project_github_repository(&mut b, 1, "example/else").unwrap();
    assert!(import(&b, &original, &review, T).is_err());
    crate::github_mcp::save_project_github_repository(&mut b, 1, "example/repo").unwrap();
    assert!(import(&b, &original, &review, T).is_err());
    let draft = sync(&b, &original, T)?;
    b.0.execute(
        "UPDATE workflow_interlock SET closed=1,revision=revision+1",
        [],
    )?;
    assert!(edit(&b, &draft, claim(), T).is_err());
    let paused = get(&b, &draft, T)?;
    assert!(edit(&b, &paused, claim(), T).is_err());
    b.0.execute(
        "UPDATE workflow_interlock SET closed=0,revision=revision+1",
        [],
    )?;
    assert!(edit(&b, &draft, claim(), T).is_err());
    let now = get(&b, &draft, T + 900_000)?;
    assert!(edit(&b, &now, claim(), T + 900_000).is_err());
    assert!(edit(&b, &now, claim(), T + 1).is_err());
    crate::github_mcp::save_project_github_repository(&mut a, 1, "other/repo").unwrap();
    assert_eq!(relay(&a, json!({"op":"list"}), T)?["items"], json!([]));
    assert!(get(&a, &original, T).is_err());
    crate::github_mcp::save_project_github_repository(&mut a, 2, "example/repo").unwrap();
    a.0.execute("UPDATE selection SET project=2,session=3", [])?;
    assert!(get(&a, &original, T).is_err());
    let read = json!({"op":"relay","request":{"op":"read","uid":original["card"]["uid"]}});
    assert!(execute(&a, None, 2, serde_json::from_value(read)?, T).is_err());
    Ok(())
}

#[test]
fn bounded_returns_cannot_reset_deadline_and_history_corruption_never_silently_heals() -> Result<()>
{
    let a = desk()?;
    let b = desk()?;
    let mut received = sync(&b, &offer(&a, topic())?, T)?;
    for i in 1..=3 {
        let taken = advance(&b, &a, &received, claim(), T)?;
        let verified = advance(&a, &b, &taken, confirm(i), T)?;
        let d = advance(&b, &a, &verified, delivery(&verified, false), T)?;
        assert_eq!(d["info"]["status"]["until"], T + 900_000);
        assert_eq!(d["info"]["status"]["attempt"], i);
        let changes = json!({"kind":"return","receiver":"bob","next":"补齐结果"});
        if i < 3 {
            received = advance(&a, &b, &d, changes, T)?;
        } else {
            assert!(edit(&a, &d, changes, T).is_err())
        }
    }
    let affected =
        a.0.execute("DELETE FROM workflow_relay_history WHERE revision=5", [])?;
    assert_eq!(affected, 1);
    assert!(get(&a, &received, T).is_err());
    let list = relay(&a, json!({"op":"list"}), T)?;
    assert_eq!(list["unavailable"], 1);
    assert_eq!(list["items"], json!([]));
    assert!(get(&a, &received, T).is_err());
    Ok(())
}

#[test]
fn project_queue_projects_live_priority_deadlines_and_unknown_without_messages() -> Result<()> {
    let st = fixture()?;
    let mut second = spec("queue", "agent", &["first"]);
    second["priority"] = json!(9);
    let mut first = spec("first", "human", &[]);
    first["priority"] = json!(1);
    first["context"] = json!("not-for-queue");
    let first_flow = start(&st, vec![first, second])?;
    let mut task = spec("task", "agent", &[]);
    task["context"] = json!("PRIVATE");
    let another = start(&st, vec![task])?;
    let _draft = save(&st, graph(vec![spec("draft", "human", &[])]))?;
    let queue = |at| send(&st, json!({"op":"queue"}), at);
    let before = queue(T + 301)?;
    assert_eq!(before["items"].as_array().unwrap().len(), 3);
    assert_eq!(before["items"][0]["flowId"], another["id"]);
    assert_eq!(before["items"][1]["flowId"], first_flow["id"]);
    assert_eq!(before["items"][2]["remaining"], 1);
    assert!(!before.to_string().contains("not-for-queue"));
    let p = dispatch_first(&st, &another)?;
    inject(&st, 1, REQUEST, p["prompt"].as_str().unwrap(), None)?;
    assert!(p["prompt"].as_str().unwrap().contains("PRIVATE"));
    assert_eq!(queue(T + 302)?["items"][0]["state"], "running");
    receipt::startup(&st.0, T + 303)?;
    let q = queue(T + 600_500)?;
    assert_eq!(q["items"][0]["state"], "unknown");
    assert!(!q.to_string().contains("PRIVATE"));
    assert_eq!(q["items"].as_array().unwrap().len(), 1);
    assert_eq!(count(&st, "workflow_attempts")?, 1);
    st.0.execute("UPDATE selection SET project=2,session=3", [])?;
    assert!(queue(T + 302).is_err());
    let scoped = execute(
        &st,
        None,
        2,
        serde_json::from_value(json!({"op":"queue"}))?,
        T + 303,
    )?;
    assert_eq!(scoped["items"], json!([]));
    Ok(())
}

#[test]
fn reboot_and_rollback_preserve_the_same_actor_and_never_grant_the_origin_role() -> Result<()> {
    let dir = crate::app_data::fixture_dir("workflow-relay");
    let path = dir.join("receiver.sqlite3");
    let a = desk()?;
    let root = offer(&a, topic())?;
    let received = {
        let mut st = Store::open(&path)?;
        st.0.execute_batch(
            "INSERT INTO projects VALUES (1,'Synthetic');
            UPDATE selection SET project=1,session=NULL WHERE id=1;",
        )?;
        crate::github_mcp::save_project_github_repository(&mut st, 1, "example/repo").unwrap();
        let r = sync(&st, &root, T)?;
        st.0.execute_batch(
            "CREATE TEMP TRIGGER fail_history BEFORE INSERT ON workflow_relay_history
            BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;",
        )?;
        assert!(edit(&st, &r, claim(), T + 1).is_err());
        r
    };
    let b = Store::open(&path)?;
    let record = get(&b, &root, T + 2)?;
    assert_eq!(record, received);
    assert_eq!(count(&b, "workflow_relay_history")?, 1);
    let issued = edit(&b, &record, claim(), T + 2)?;
    b.0.execute("UPDATE workflow_relay SET document=json_set(document,'$.issuer',json('true'),'$.actor','alice')",[])?;
    assert!(get(&b, &issued, T + 3).is_err());
    assert!(edit(&b, &issued, confirm(100), T + 3).is_err());
    assert_eq!(count(&b, "workflow_relay_history")?, 2);
    drop(b);
    std::fs::remove_dir_all(dir)?;
    Ok(())
}

#[test]
fn exhausted_failed_flows_leave_the_queue_on_the_first_observation() -> Result<()> {
    let st = fixture()?;
    let f = start(&st, vec![spec("check", "approval", &[])])?;
    let failed = act(&st, &f, "check", "reject", "证据不足")?;
    assert_eq!(failed["state"], "failed");
    let q = |at| send(&st, json!({"op":"queue"}), at);
    assert_eq!(q(T + 301)?["items"][0]["state"], "failed");
    assert_eq!(q(T + 600_300)?["items"], json!([]));
    assert_eq!(q(T + 600_301)?["items"], json!([]));
    Ok(())
}

#[test]
fn a_former_receiver_can_follow_other_participants_without_acting_for_them() -> Result<()> {
    let (a, b, c) = (desk()?, desk()?, desk()?);
    let item = sync(&b, &offer(&a, topic())?, T)?;
    let claimed = advance(&b, &a, &item, claim(), T + 1)?;
    let granted = advance(&a, &b, &claimed, confirm(100), T + 2)?;
    let first = advance(&b, &a, &granted, delivery(&granted, false), T + 3)?;
    let next = advance(
        &a,
        &b,
        &first,
        json!({"kind":"return","receiver":"carol","next":"核对截图"}),
        T + 4,
    )?;
    let second = sync(&c, &next, T + 4)?;
    let claimed = advance(&c, &a, &second, claim(), T + 5)?;
    let observed = sync(&b, &claimed, T + 5)?;
    assert_eq!(observed["allowed"], json!([]));
    assert!(edit(&b, &observed, confirm(101), T + 5).is_err());
    let confirmed = advance(&a, &c, &claimed, confirm(101), T + 6)?;
    let observed = sync(&b, &confirmed, T + 6)?;
    assert_eq!(observed["allowed"], json!([]));
    assert!(edit(&b, &observed, delivery(&observed, true), T + 6).is_err());
    let second = advance(&c, &a, &confirmed, delivery(&confirmed, true), T + 7)?;
    let reassigned = edit(
        &a,
        &second,
        json!({"kind":"return","receiver":"bob","next":"复查"}),
        T + 8,
    )?;
    assert!(inspect(&b, &reassigned, T + 8).is_err());
    assert_eq!(sync(&b, &second, T + 8)?["allowed"], json!([]));
    let mine = sync(&b, &reassigned, T + 8)?;
    assert_eq!(mine["allowed"], json!(["claim"]));
    let proposed = edit(&b, &mine, claim(), T + 9)?;
    assert_eq!(proposed["info"]["status"]["attempt"], 3);
    assert_eq!(proposed["allowed"], json!([]));
    assert_eq!(
        sync(&a, &proposed, T + 9)?["info"]["status"]["receiver"],
        "bob"
    );
    Ok(())
}

#[test]
fn l04_unverified_text_never_clears_an_uncertain_attempt() -> Result<()> {
    let (a, b) = (desk()?, desk()?);
    let x = sync(&b, &offer(&a, topic())?, T)?;
    let x = advance(&b, &a, &x, claim(), T)?;
    let x = advance(&a, &b, &x, confirm(2), T)?;
    let held = edit(
        &b,
        &x,
        json!({"kind":"uncertain","detail":"正在核对外部任务"}),
        T,
    )?;
    for bad in [
        "仍未知",
        "TBD",
        "下游仍在运行",
        "未退出",
        "退出证明待核对",
        "unknown",
        "?",
    ] {
        let mut d = delivery(&held, true);
        d["stopped"] = json!(bad);
        assert!(edit(&b, &held, d, T).is_err(), "{bad}");
    }
    assert_eq!(get(&b, &x, T)?["info"]["status"]["uncertain"], true);
    Ok(())
}

#[test]
fn typed_stop_evidence_is_specific_to_the_claim_and_distinct_from_acceptance() -> Result<()> {
    let (a, b) = (desk()?, desk()?);
    let first = sync(&b, &offer(&a, topic())?, T)?;
    let next = advance(&b, &a, &first, claim(), T + 1)?;
    let current = advance(&a, &b, &next, confirm(21), T + 2)?;
    let mut d = delivery(&current, true);
    for (key, value) in [
        ("instance", json!("unknown")),
        ("claim", json!("1".repeat(32))),
        ("downstream", json!("running")),
        ("effects", json!("unverified")),
        ("source", json!("noLaunch")),
        ("comment", json!(format!("{ISSUE}#issuecomment-21"))),
        (
            "comment",
            json!("https://github.com/example/repo/issues/99#issuecomment-111"),
        ),
        ("unexpected", json!(true)),
    ] {
        let mut bad = d.clone();
        bad["check"][key] = value;
        assert!(edit(&b, &current, bad, T + 3).is_err(), "{key}");
    }
    let mut legacy = d.clone();
    legacy.as_object_mut().unwrap().remove("check");
    assert!(edit(&b, &current, legacy, T + 3).is_err());
    let mut inconsistent = d.clone();
    inconsistent["effects"] = json!("仍未知");
    assert!(edit(&b, &current, inconsistent, T + 3).is_err());
    d["check"]["instance"] = json!("neverStarted");
    d["check"]["source"] = json!("noLaunch");
    assert!(edit(&b, &current, d.clone(), T + 3).is_err());
    d["check"]["effects"] = json!("none");
    assert!(edit(&b, &current, d.clone(), T + 3).is_err());
    d["complete"] = json!(false);
    d["stopped"] = json!("原设备未启动任务且未创建下游");
    d["effects"] = json!("未发生任何操作");
    let back = advance(&b, &a, &current, d, T + 3)?;
    assert_eq!(
        serde_json::from_str::<Value>(back["packet"].as_str().unwrap())?["protocol"],
        "libravion.task.v2"
    );
    let mut down: Value = serde_json::from_str(back["packet"].as_str().unwrap())?;
    down["protocol"] = json!("libravion.task.v1");
    assert!(relay(&a, json!({"op":"inspect","packet":down.to_string()}), T + 3).is_err());
    let v1 = relay(
        &a,
        json!({"op":"export","uid":back["info"]["uid"],"version":back["version"],"revision":3}),
        T + 3,
    )?;
    assert_eq!(v1["packet"], current["packet"]);
    let sent = advance(
        &a,
        &b,
        &back,
        json!({"kind":"return","receiver":"bob","next":"继续核对"}),
        T + 4,
    )?;
    let next = advance(&b, &a, &sent, claim(), T + 5)?;
    let confirmed = advance(&a, &b, &next, confirm(22), T + 6)?;
    let mut proof = delivery(&confirmed, true);
    proof["check"]["comment"] = json!(format!("{ISSUE}#issuecomment-90001"));
    assert!(edit(&b, &confirmed, proof, T + 7).is_err());
    let checked = advance(&b, &a, &confirmed, delivery(&confirmed, true), T + 7)?;
    assert!(edit(
        &a,
        &checked,
        json!({"kind":"accept","comment":format!("{ISSUE}#issuecomment-90002")}),
        T + 8
    )
    .is_err());
    assert_eq!(count(&a, "workflow_attempts")?, 0);
    Ok(())
}

#[test]
fn broken_history_cannot_hide_a_different_handoff_or_authorize_an_edit() -> Result<()> {
    let a = desk()?;
    let bad = offer(&a, topic())?;
    let mut details = topic();
    details["title"] = json!("另一个研究项目");
    let healthy = offer(&a, details)?;
    a.0.execute(
        "DELETE FROM workflow_relay_history WHERE uid=?",
        [bad["card"]["uid"].as_str()],
    )?;
    let rows = relay(&a, json!({"op":"list"}), T)?;
    assert_eq!(rows["unavailable"], 1);
    assert_eq!(rows["items"].as_array().unwrap().len(), 1);
    assert_eq!(rows["items"][0]["uid"], healthy["card"]["uid"]);
    assert!(!rows
        .to_string()
        .contains(bad["card"]["uid"].as_str().unwrap()));
    assert!(get(&a, &bad, T).is_err());
    assert!(get(&a, &healthy, T).is_ok());
    assert_eq!(
        a.0.query_row("SELECT count(*) FROM workflow_relay", [], |r| r
            .get::<_, i64>(0))?,
        2
    );
    Ok(())
}

#[test]
fn no_acceptance_for_reused_claims_stale_inputs_placeholders_or_expired_handovers() -> Result<()> {
    let a = desk()?;
    let b = desk()?;
    let received = sync(&b, &offer(&a, topic())?, T)?;
    let claimed = advance(&b, &a, &received, claim(), T + 1)?;
    let confirmed = advance(&a, &b, &claimed, confirm(120), T + 2)?;
    for (key, v) in [
        ("summary", json!("TBD")),
        ("summary", json!("已拒绝")),
        ("evidence", json!([format!("{ISSUE}#issuecomment-120")])),
        (
            "evidence",
            json!([format!(
                "https://github.com/example/repo/commit/{}",
                "a".repeat(40)
            )]),
        ),
    ] {
        let mut d = delivery(&confirmed, true);
        d[key] = v;
        assert!(edit(&b, &confirmed, d, T + 3).is_err(), "{key}");
    }
    let mut d = delivery(&confirmed, true);
    d["evidence"] = json!([format!("{ISSUE}#issuecomment-124")]);
    let ready = advance(&b, &a, &confirmed, d, T + 4)?;
    assert!(edit(
        &a,
        &ready,
        json!({"kind":"accept","comment":format!("{ISSUE}#issuecomment-124")}),
        T + 5
    )
    .is_err());
    let deadline = T + 900_000;
    assert_eq!(get(&a, &ready, deadline)?["allowed"], json!(["close"]));
    assert!(edit(
        &a,
        &ready,
        json!({"kind":"accept","comment":format!("{ISSUE}#issuecomment-125")}),
        deadline
    )
    .is_err());
    Ok(())
}
