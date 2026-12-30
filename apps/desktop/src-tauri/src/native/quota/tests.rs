use super::super::{Events, Registry, Server};
use crate::Result;
use serde_json::{json, Value};
use std::{
    process::Command,
    sync::mpsc::{channel, Receiver},
    time::{Duration, Instant},
};

fn fixture(script: &str, mode: &str) -> Result<(Server, Receiver<Value>)> {
    let mut cmd = Command::new("node");
    cmd.args([script, mode]).env_remove("CODEX_HOME");
    let mut server = Server::spawn(cmd)?;
    if script == "tests/stdio-fixture.mjs" {
        server.initialize()?;
    }
    let (tx, rx) = channel();
    server.events = Events::new("quota".into(), move |message| {
        let _ = tx.send(message);
    });
    Ok((server, rx))
}

fn warnings(rx: &Receiver<Value>) -> usize {
    rx.try_iter()
        .filter(|frame| {
            assert!(!frame.to_string().contains("PRIVATE"));
            if frame["data"]["reason"] != "quotaChanged" {
                return false;
            }
            assert_eq!(frame["kind"], "resource.checked");
            assert_eq!(frame["data"], json!({"reason": "quotaChanged"}));
            true
        })
        .count()
}

#[test]
fn idle_cap_and_duplicates_clear_only_billing_without_an_account_change() -> Result<()> {
    let (mut server, rx) = fixture("tests/account-fixture.mjs", "idleQuota")?;
    server.quota.begin();
    server.quota.approve();
    server.call("account/read", json!({"refreshToken":false}))?;
    let mut registry = Registry {
        codex: None,
        connection: Some(server),
        catalog_epoch: 2,
        #[cfg(target_os = "macos")]
        mac_pin: None,
        #[cfg(target_os = "macos")]
        mac_generation: 0,
    };
    let until = Instant::now() + Duration::from_secs(5);
    while !registry.connection(2)?.quota.announced {
        assert!(Instant::now() < until);
        registry.maintain(Instant::now())?;
        std::thread::yield_now();
    }
    assert!(registry.connection(2)?.require_current_billing().is_err());
    assert!(registry.connection(2)?.require_current_account().is_ok());
    assert_eq!(warnings(&rx), 1);
    Ok(())
}

#[test]
fn account_read_crossed_by_change_keeps_identity_but_no_usage_or_permit() -> Result<()> {
    let (mut server, rx) = fixture("tests/account-fixture.mjs", "notifyQuota")?;
    let view = server.read_account_at(1700000000);
    assert_eq!(view["account"]["status"], "signedIn");
    for part in ["quota", "usage"] {
        assert_eq!(view[part]["failure"]["kind"], "quotaChanged");
        assert_eq!(view[part]["status"], "notRead");
    }
    assert_eq!(view["quota"]["buckets"], json!([]));
    assert!(view["quota"]["ordinaryUsageAllowed"].is_null());
    assert!(view["usage"]["lifetimeTokens"].is_null());
    assert!(!view.to_string().contains("PRIVATE"));
    assert!(server.consume_billing().is_err());
    assert_eq!(warnings(&rx), 1);
    Ok(())
}

#[test]
fn cap_on_thread_start_or_history_check_cannot_reach_turn_start() -> Result<()> {
    for mode in ["billing-cap-at-start", "billing-cap-at-head"] {
        let (mut s, rx) = fixture("tests/stdio-fixture.mjs", mode)?;
        let p = s.prepare(None, "a", Some("low"));
        let expected = if mode == "billing-cap-at-head" {
            let id = p?.thread_id;
            s.submit(&id, "a", Some("low"), "first", "hi", |_| Ok(()))?;
            s.prepare(Some(&id), "a", Some("low"))?;
            s.verify_head(&id, "turn-1")?;
            assert!(s.require_current_billing().is_err());
            assert!(s
                .submit(&id, "a", Some("low"), "blocked", "hi", |_| Ok(()))
                .is_err());
            1
        } else {
            assert!(p.unwrap_err().to_string().contains("额度"));
            0
        };
        assert_eq!(
            s.call("fixture/billingCounts", json!({}))?["turnsSent"],
            expected
        );
        assert_eq!(warnings(&rx), 1);
    }
    Ok(())
}

#[test]
fn queued_sparse_change_also_denies_before_consuming_or_reusing_a_permit() -> Result<()> {
    let (mut s, rx) = fixture("tests/stdio-fixture.mjs", "billing-allow")?;
    let p = s.prepare(None, "a", Some("low"))?;
    // The reader has decoded a frame that has not yet reached next().
    s.quota.reader()(
        &json!({"method":super::UPDATED,"params":{"rateLimits":{"spendControlReached":null}}}),
    );
    assert!(s
        .submit(&p.thread_id, "a", Some("low"), "blocked", "hi", |_| Ok(()))
        .is_err());
    assert_eq!(s.call("fixture/billingCounts", json!({}))?["turnsSent"], 0);
    assert_eq!(warnings(&rx), 1);
    Ok(())
}

#[test]
fn in_flight_limit_does_not_reclassify_a_turn_or_permit_replay() -> Result<()> {
    let (mut s, rx) = fixture("tests/stdio-fixture.mjs", "billing-cap-in-turn")?;
    let id = s.prepare(None, "a", Some("low"))?.thread_id;
    assert_eq!(
        s.submit(&id, "a", Some("low"), "first", "hi", |_| Ok(()))?
            .1,
        "hello"
    );
    assert!(s
        .submit(&id, "a", Some("low"), "replay", "hi", |_| Ok(()))
        .is_err());
    assert_eq!(s.call("fixture/billingCounts", json!({}))?["turnsSent"], 1);
    assert_eq!(warnings(&rx), 1);
    // Only a new full account and usage read for a new request can proceed.
    s.prepare(Some(&id), "a", Some("low"))?;
    assert_eq!(
        s.submit(&id, "a", Some("low"), "second", "hi", |_| Ok(()))?
            .1,
        "hello"
    );
    assert!(s.consume_billing().is_err());
    let counts = s.call("fixture/billingCounts", json!({}))?;
    assert_eq!(
        counts,
        json!({"accounts":2,"resources":2,"created":1,"turnsSent":2})
    );
    Ok(())
}
