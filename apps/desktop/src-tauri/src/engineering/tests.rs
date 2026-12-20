use super::*;
use crate::store::Edit;
use std::{
    process::Command,
    time::{Duration, Instant},
};
const ID: &str = "00000000-0000-4000-8000-000000000001";
fn fixture(mode: &str) -> Result<(Job, Server)> {
    let j = Job::new(1, 2, ID.into(), r"D:\fixture".into());
    let mut cmd = Command::new("node");
    cmd.args(["tests/stdio-fixture.mjs", mode]);
    let mut s = Server::spawn(cmd)?;
    s.control = j.control.clone();
    s.job = Some(j.clone());
    s.events = crate::events::Events::new("runtime".into(), |_| {});
    s.events.scope(2, ID);
    s.initialize()?;
    Ok((j, s))
}

#[test]
fn engineering_closed_and_bound() -> Result<()> {
    assert!(admit().is_err());
    assert!(serde_json::from_value::<Request>(json!({"op":"start","project":1,"session":2,"bound":1,"model":"a","request":ID,"prompt":"hi","cwd":"injected"})).is_err());
    let (_, mut s) = fixture("engineering-drift")?;
    assert!(s.prepare(None, "a", Some("high")).is_err());
    let (_, mut auto) = fixture("engineering-auto")?;
    assert!(auto.prepare(None, "a", Some("high")).is_err());
    let mut db = Store::open(Path::new(":memory:"))?;
    db.edit(Edit::Project {
        name: "synthetic".into(),
    })?;
    db.edit(Edit::Session {
        project: Some(1),
        name: "session".into(),
    })?;
    let cwd = std::env::temp_dir().canonicalize()?;
    let folder = db.bind_project_folder(1, cwd.to_str().unwrap())?;
    let bound = folder.bound_at_ms;
    assert!(reserve(&db, 2, 1, ID, "hi", bound).is_err());
    assert!(reserve(&db, 1, 1, ID, "hi", bound + 1).is_err());
    let j = reserve(&db, 1, 1, ID, "hi", bound)?;
    assert_eq!(j.cwd, folder.canonical_path);
    let bench = Workbench(Mutex::new(Some(j)));
    assert!(bench.binding_guard(1).is_err());
    assert!(bench.binding_guard(2).is_ok());
    assert!(last(&db, 2, 1)?.is_none());
    assert_eq!(last(&db, 1, 1)?.unwrap()["phase"], "unknown");
    assert!(reserve(
        &db,
        1,
        1,
        "00000000-0000-4000-8000-000000000002",
        "hi",
        bound
    )
    .is_err());
    Ok(())
}

#[test]
fn engineering_history_requires_matching_request_and_turn() -> Result<()> {
    let (_, mut s) = fixture("reopen")?;
    s.verify_engineering_turn("thread-1", ID, "turn-1")?;
    assert!(s
        .verify_engineering_turn("thread-1", "other", "turn-1")
        .is_err());
    assert!(s.verify_engineering_turn("thread-1", ID, "turn-2").is_err());
    Ok(())
}

fn exercise(mode: &str) -> Result<()> {
    let (j, mut s) = fixture(mode)?;
    let p = s.prepare(None, "a", Some("high"))?;
    let job = j.clone();
    let stop = mode == "engineering-stop";
    let accept = mode != "engineering-decline";
    let responder = std::thread::spawn(move || -> Result<()> {
        let until = Instant::now() + Duration::from_secs(5);
        while Instant::now() < until {
            let view = job.snapshot()?;
            if let Some(id) = view["approval"]["item"].as_str() {
                assert!(job.decide("wrong", id, true).is_err());
                assert!(job.decide(ID, "wrong", true).is_err());
                if stop {
                    job.stop(ID)?;
                    assert!(job.decide(ID, id, true).is_err());
                    return Ok(());
                }
                job.decide(ID, id, id == "cmd" || accept)?;
                assert!(job.decide(ID, id, true).is_err());
                if id == "edit" {
                    return Ok(());
                }
            }
            std::thread::sleep(Duration::from_millis(10))
        }
        Err("missing approval".into())
    });
    let result = s.submit(&p.thread_id, "a", Some("high"), ID, "hi", |_| Ok(()));
    responder.join().unwrap()?;
    if stop {
        assert!(result.is_err());
        assert!(s.stop.terminated && s.stop.acknowledged);
        s.shutdown("cancel")?;
        assert_eq!(
            s.stop.verdict(cfg!(windows)),
            if cfg!(windows) {
                "stop.confirmed"
            } else {
                "stop.unknown"
            }
        );
    } else {
        result?;
        let view = j.snapshot()?;
        let tools = &view["tools"];
        assert_eq!(tools[0]["kind"], "read");
        assert_eq!(tools[0]["output"], "sample output");
        assert_eq!(tools[0]["exitCode"], 0);
        assert_eq!(
            tools[1]["status"],
            if accept { "completed" } else { "declined" }
        );
        assert_eq!(tools[1]["changes"][0]["diff"], "-before\n+after");
        assert!(view.get("approval").is_none());
    }
    Ok(())
}
#[test]
fn engineering_approval_and_output() -> Result<()> {
    exercise("engineering")
}
#[test]
fn engineering_decline_patch() -> Result<()> {
    exercise("engineering-decline")
}
#[test]
fn engineering_interrupt_during_approval() -> Result<()> {
    exercise("engineering-stop")
}

#[test]
fn engineering_mismatch_and_escalation_fail_closed() -> Result<()> {
    let j = Job::new(1, 2, ID.into(), r"D:\fixture".into());
    j.bind(crate::stop::Binding {
        runtime_id: "r".into(),
        session_id: 2,
        request_id: ID.into(),
        thread_id: "t".into(),
        turn_id: "u".into(),
    })?;
    let mut start = json!({"method":"item/started","params":{"threadId":"t","turnId":"u","item":{"type":"fileChange","id":"i","status":"inProgress","changes":[{"path":"../outside","kind":{"type":"add"},"diff":"+test"}]}}});
    assert!(j.observe(&start).is_err());
    start["params"]["item"]["changes"][0]["path"] = json!("inside");
    assert!(j.observe(&start)?);
    let mut req = json!({"id":1,"method":"item/fileChange/requestApproval","params":{"threadId":"t","turnId":"wrong","itemId":"i"}});
    assert!(j.request(&req).is_err());
    req["params"]["turnId"] = json!("u");
    req["params"]["grantRoot"] = json!("outside");
    assert!(j.request(&req).is_err());
    req["params"]["grantRoot"] = Value::Null;
    assert!(j.request(&req).is_err());
    req["id"] = json!(2);
    j.request(&req)?;
    assert!(j.complete().is_err());
    assert!(j.reply()?.is_none());
    j.observe(&json!({"method":"serverRequest/resolved","params":{"threadId":"t","requestId":2}}))?;
    assert!(j.decide(ID, "i", true).is_err());
    start["params"]["item"]["id"] = json!("timeout");
    j.observe(&start)?;
    req["id"] = json!("rpc-timeout");
    req["params"]["itemId"] = json!("timeout");
    j.request(&req)?;
    j.decide(ID, "timeout", true)?;
    assert_eq!(
        j.reply_at(Instant::now() + Duration::from_secs(31))?
            .unwrap()["result"]["decision"],
        "decline"
    );
    assert!(j.reply()?.is_none());
    Ok(())
}
