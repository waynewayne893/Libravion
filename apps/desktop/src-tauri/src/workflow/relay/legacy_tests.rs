use super::*;
use crate::Store;
use std::path::Path;
const ISSUE: &str = "https://github.com/example/repo/issues/7";

fn act(card: &mut Card, actor: &str, action: Value) -> Result<()> {
    card.events.push(Event {
        previous: card.digest()?,
        at: 5,
        actor: actor.into(),
        action: serde_json::from_value(action)?,
    });
    Ok(())
}

#[test]
fn old_unverified_delivery_is_readable_and_only_a_receiver_supplement_can_release_it() -> Result<()>
{
    let mut db = Store::open(Path::new(":memory:"))?;
    db.0.execute_batch(
        "INSERT INTO projects VALUES(1,'test');UPDATE selection SET project=1 WHERE id=1;",
    )?;
    crate::github_mcp::save_project_github_repository(&mut db, 1, "example/repo").unwrap();
    let uid = "a".repeat(32);
    let claim = "b".repeat(32);
    let mut c = Card {
        uid: uid.clone(),
        created: 1,
        topic: serde_json::from_value(json!({
        "issue":ISSUE,"ttlMinutes":10,"issuer":"alice","receiver":"bob","inputSha":"1".repeat(40),
        "title":"旧版记录","goal":"核对","criteria":"截图","limits":"离线","next":"查看"}))?,
        events: vec![],
    };
    let persist = |card: &Card| {
        storage::save(
            &db.0,
            1,
            &Local {
                actor: "bob".into(),
                issuer: false,
                first: 1,
                card: card.clone(),
            },
            &card.replay("example/repo")?,
            5,
            card.events.is_empty(),
        )
    };
    persist(&c)?;
    for (actor, a) in [
        ("bob", json!({"kind":"claim","nonce":claim})),
        (
            "alice",
            json!({"kind":"confirm","comment":format!("{ISSUE}#issuecomment-20")}),
        ),
        ("bob", json!({"kind":"uncertain","detail":"状态待查"})),
        (
            "bob",
            json!({"kind":"deliver","complete":true,"effects":"未知","stopped":"TBD","summary":"自报交付",
            "evidence":["https://github.com/example/repo/pull/3"]}),
        ),
    ] {
        act(&mut c, actor, a)?;
        persist(&c)?;
    }
    let old = c.digest()?;
    assert_eq!(old, hash(("libravion.task.v1", &c))?);
    assert!(!serde_json::to_string(&c)?.contains("check"));
    let status = c.replay("example/repo")?;
    assert!(status.uncertain && status.allowed(true, false, true).is_empty());
    let view = execute(&db.0, 1, 10, Request::Read { uid: uid.clone() })?;
    assert_eq!(view["allowed"], json!(["verifyStop"]));
    let mut old_return = c.clone();
    act(
        &mut old_return,
        "alice",
        json!({"kind":"return","receiver":"carol","next":"继续"}),
    )?;
    assert!(old_return
        .replay("example/repo")?
        .allowed(false, true, true)
        .is_empty());
    let packet = serde_json::to_string(&old_return.packet()?)?;
    assert!(execute(&db.0, 1, 10, Request::Inspect { packet }).is_err());
    let mut next = old_return.clone();
    act(
        &mut next,
        "carol",
        json!({"kind":"claim","nonce":"d".repeat(32)}),
    )?;
    assert!(next.check_incoming().is_err());
    assert!(next
        .replay("example/repo")?
        .allowed(true, false, true)
        .is_empty());
    let action = json!({"kind":"verifyStop","effects":"已核对外部操作清单","stopped":"原服务和下游都已退出",
        "check":{"claim":claim,"instance":"exited","downstream":"exited","effects":"recorded",
        "source":"externalExit","comment":format!("{ISSUE}#issuecomment-21")}});
    let request = || Request::Change {
        uid: uid.clone(),
        version: view["version"].as_str().unwrap().into(),
        action: serde_json::from_value(action.clone()).unwrap(),
    };
    let new = execute(&db.0, 1, 12, request())?;
    assert_eq!(new["info"]["status"]["uncertain"], false);
    assert!(execute(&db.0, 1, 12, request()).is_err());
    let checked = protocol::parse(new["packet"].as_str().unwrap())?;
    let downgraded = new["packet"]
        .as_str()
        .unwrap()
        .replace("libravion.task.v2", "libravion.task.v1");
    assert!(protocol::parse(&downgraded).is_err());
    assert_eq!(checked.events.last().unwrap().previous, old);
    assert!(checked
        .replay("example/repo")?
        .allowed(true, false, true)
        .contains(&"accept"));
    assert_eq!(
        execute(&db.0, 1, 12, Request::Read { uid })?["packet"],
        new["packet"]
    );
    Ok(())
}
