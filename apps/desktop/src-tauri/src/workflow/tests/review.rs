//! One exercise through the production dispatch barriers. The default test
//! uses two local Node peers. Only the ignored entry may use subscriptions.
use super::*;
use crate::native::Registry;
use crate::native_preview::{PreviewAgent::Antigravity, Request as Op};
use std::io::{self, IsTerminal, Write};
use std::sync::{Arc, Mutex};

enum Review {
    Fixture,
    Browser,
    Subscription,
}

fn confirm(words: &str) -> Result<()> {
    if !io::stdin().is_terminal() {
        return Err("Requires interactive Human review".into());
    }
    println!("Type {words} to continue. Any other input stops here.");
    io::stdout().flush()?;
    // Do not hold the profile lock indefinitely if the operator leaves.
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut line = String::new();
        if io::stdin().read_line(&mut line).is_ok() {
            let _ = tx.send(line);
        }
    });
    let reply = rx
        .recv_timeout(std::time::Duration::from_secs(180))
        .map_err(|_| "Timed out waiting for Human review. Never replay.")?;
    if reply.trim() != words {
        return Err("Missing one-time confirmation".into());
    }
    Ok(())
}

pub(super) fn subscription() -> Result<()> {
    confirm("ONE CODEX AND ONE GEMINI SUBSCRIPTION TURN NO CREDITS")?;
    let root = crate::app_data::fixture_dir("personal-relay");
    println!("Isolated evidence directory {}", root.display());
    let runtime = crate::mac_desktop::exclusive_test_login()?;
    println!("Exclusive installed profile and existing Codex consent verified.");
    let host = crate::native_preview::mac_personal_acp::relay_test_host(&root)?;
    println!("Existing personal ACP consent, runtime pin and ownership verified.");
    let mut registry = Registry::discover();
    let events =
        crate::events::Events::new(format!("relay-{:032x}", rand::random::<u128>()), |_| {});
    let cat = registry.connect(&runtime, events)?;
    let info = registry.read_account_at(crate::agent_account::now_secs());
    let matched = info["account"]["status"] == "signedIn"
        && info["account"]["type"] == "chatgpt"
        && info["quota"]["accountMatched"] == true
        && info["quota"]["ordinaryUsageAllowed"] == true;
    if !matched {
        registry.close("user")?;
        return Err("Cannot verify included subscription".into());
    }
    let Some(model) = cat
        .models
        .iter()
        .find(|m| m.id.contains("mini"))
        .or_else(|| cat.models.iter().find(|m| m.id.starts_with("gpt-")))
    else {
        registry.close("user")?;
        return Err("No eligible subscription model".into());
    };
    let effort = model
        .supported_reasoning_efforts
        .iter()
        .find(|e| e.value == "low")
        .map(|e| e.value.clone())
        .or_else(|| model.default_reasoning_effort.clone());
    let target = json!({"model":model.id,"effort":effort,"catalogEpoch":cat.epoch,"runtimeId":cat.runtime_id});
    exercise(&root, registry, host, target, Review::Subscription)
}

pub(crate) fn isolated_review(registry: Registry, root: &Path) -> Result<()> {
    fixture_peers(registry, root, Review::Fixture)
}

pub(crate) fn isolated_space(registry: Registry, root: &Path) -> Result<()> {
    fixture_peers(registry, root, Review::Browser)
}

fn fixture_peers(registry: Registry, root: &Path, mode: Review) -> Result<()> {
    let node = std::env::split_paths(&std::env::var_os("PATH").ok_or("PATH")?)
        .map(|p| p.join("node"))
        .find(|p| p.is_file())
        .ok_or("Missing Node peer")?;
    let host = Host::new(root.join("native-preview")).with_test_peer(
        node,
        std::fs::canonicalize("tests/native-preview-peer.mjs")?,
        "review-stream",
    );
    let target = json!({"model":"a","effort":"high","catalogEpoch":0,"runtimeId":"test"});
    exercise(root, registry, host, target, mode)
}

fn exercise(
    root: &Path,
    registry: Registry,
    host: Host,
    target: Value,
    mode: Review,
) -> Result<()> {
    let db_path = root.join("project.sqlite3");
    let st = Store::open(&db_path)?;
    st.0.execute_batch(
        "INSERT INTO projects VALUES(1,'Review');
        INSERT INTO sessions VALUES(1,1,'A',NULL);
        UPDATE selection SET project=1,session=1 WHERE id=1;",
    )?;
    let core = Core {
        control: Default::default(),
        db: Mutex::new(st),
        registry: Arc::new(Mutex::new(registry)),
        cwd: root.join("workspace-v1/runtime"),
        data_root: root.into(),
        updates: crate::updates::test_service(),
    };
    let outcome = run(&core, &host, target, mode);
    let peer_closed = host.close();
    core.registry
        .lock()
        .map_err(|_| "Registry busy")?
        .close("user")?;
    if !peer_closed {
        return Err("Unconfirmed ACP shutdown. Preserve the isolated workspace.".into());
    }
    let approved = outcome?;
    drop(core);
    let reopened = Store::open(&db_path)?;
    let current = send(
        &reopened,
        json!({"op":"read","id":approved["id"]}),
        now_ms()?,
    )?;
    assert_eq!(current["state"], "done");
    assert_eq!(current["nodes"], approved["nodes"]);
    assert_eq!(current["events"], approved["events"]);
    assert_eq!(current["usedAgentTurns"], 2);
    assert_eq!(
        reopened
            .0
            .query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))?,
        "ok"
    );
    println!("Two submitted and accepted turns, final approval and cold reopen verified.");
    Ok(())
}

fn run(core: &Core, host: &Host, target: Value, mode: Review) -> Result<Value> {
    let cmd = |v: Value| -> Result<Value> {
        let st = core.db()?;
        execute(&st, Some(host), 1, serde_json::from_value(v)?, now_ms()?)
    };
    // Confirm both possible destinations before spending the first turn.
    if matches!(mode, Review::Subscription)
        && (!host.has_verified_mac_personal_opt_in(Antigravity)
            || crate::provider_stats::no_provider_mode()
            || core.control.requested()?)
    {
        return Err("No current personal connection consent".into());
    }
    core.db()?.require_project(1)?;
    host.handle_checked(core, Op::Connect { agent: Antigravity }, |_| {})?;
    let created = host.handle_checked(
        core,
        Op::NewInProject {
            agent: Antigravity,
            project_id: 1,
        },
        |_| {},
    )?;
    let id = created["createdSessionId"].as_str().ok_or("new session")?;
    let config = &created["sessions"][0]["config"];
    let gemini = config["models"]
        .as_array()
        .ok_or("catalog")?
        .iter()
        .find_map(|m| m["value"].as_str().filter(|v| v.starts_with("gemini-")))
        .ok_or("No Gemini model")?;
    let selected = if created["sessions"][0]["model"] == gemini {
        created.clone()
    } else {
        host.handle_checked(
            core,
            serde_json::from_value(json!({"op":"select","agent":"antigravity","id":id,
            "key":config["modelConfigId"].as_str().unwrap_or("model"),"value":gemini}))?,
            |_| {},
        )?
    };
    let s = &selected["sessions"][0];
    let a = &selected["agents"]["antigravity"];
    if s["model"] != gemini || s["id"] != id || s["projectId"] != 1 {
        return Err("Missing current reviewer binding".into());
    }
    if matches!(mode, Review::Subscription) {
        host.check_relay_subscription(gemini)?;
    } else if matches!(mode, Review::Browser) {
        return super::space::serve(core, host, target, s, a);
    }
    let proposal =
        cmd(json!({"op":"proposeReview","goal":"只用给定数值核对 17 与 24 的和。禁止调用工具。"}))?;
    let mut def = proposal["definition"].clone();
    let nodes = &mut def["nodes"];
    nodes[0]["agent"] = json!("codex");
    nodes[0]["goal"] = json!("计算 17 与 24 的和。只返回十进制整数。");
    nodes[0]["acceptance"] = json!("仅整数");
    nodes[2]["agent"] = json!("antigravity");
    nodes[2]["goal"] =
        json!("独立计算 17 与 24 的和并核对交接值。仅返回形如 a+b=c 的算式，使用数字，不加空格。");
    nodes[2]["acceptance"] = json!("一行算式");
    let d = cmd(json!({"op":"save","definition":def,"prior":null}))?;
    let f = cmd(json!({"op":"control","flow":key(&d),"action":"start"}))?;
    let p = cmd(
        json!({"op":"preview","nodeId":"produce","sessionId":"1","flow":key(&f),"target":target}),
    )?;
    let mut gate = Admission::new(core, binding(&f, "produce", &p)?).with_sources(host);
    let id_hex = format!("{:032x}", rand::random::<u128>());
    let request_id = format!(
        "{}-{}-{}-{}-{}",
        &id_hex[..8],
        &id_hex[8..12],
        &id_hex[12..16],
        &id_hex[16..20],
        &id_hex[20..]
    );
    let req = serde_json::from_value(json!({
        "runtimeId":target["runtimeId"],"catalogEpoch":target["catalogEpoch"],
        "session":1,"requestId":request_id,"model":target["model"],
        "effort":target["effort"],"prompt":p["prompt"]
    }))?;
    println!("Codex · {}. Antigravity · {gemini}.", target["model"]);
    if matches!(mode, Review::Subscription) {
        println!(
            "First prompt\n{}",
            p["prompt"].as_str().ok_or("Missing initial prompt")?
        );
    }
    let sent = core.send_admitted(req, Some(&mut gate));
    gate.finish(
        Some(host),
        sent.as_ref().err().is_some_and(|v| v["notSent"] == true),
    )?;
    if sent.is_err() {
        return Err("Codex dispatch unconfirmed. Never replay.".into());
    }
    let f = cmd(json!({"op":"read","id":d["id"]}))?;
    let first = &f["nodes"][0];
    let result = first["result"].as_str().ok_or("Missing first result")?;
    let expected = match mode {
        Review::Fixture | Review::Browser => "41。未获准转交",
        Review::Subscription => "41",
    };
    if first["state"] != "submitted"
        || result.trim() != expected
        || f["nodes"][1]["state"] != "blocked"
    {
        return Err("Unexpected first submission. Nothing forwarded.".into());
    }
    if matches!(mode, Review::Subscription) {
        println!("A returned 41. Only 41 will be selected for the independent arithmetic review.");
        confirm("ACCEPT 41 AND SHARE 41")?;
    }
    let f = cmd(
        json!({"op":"node","flow":key(&f),"nodeId":"produce","action":"accept",
        "text":result,"agent":null,"evidence":[]}),
    )?;
    let f = cmd(
        json!({"op":"handoff","flow":key(&f),"sourceId":"produce","nodeId":"share",
        "excerpt":"41","evidence":[]}),
    )?;
    let p = cmd(
        json!({"op":"preview","nodeId":"review","sessionId":id,"flow":key(&f),
        "target":{"model":s["model"],"effort":s["effort"],"catalogEpoch":null,"runtimeId":a["runtime"]}}),
    )?;
    let prompt = p["prompt"].as_str().ok_or("Missing review prompt")?;
    if !prompt.contains(r#""结果": "41""#)
        || prompt.contains("未获准转交")
        || prompt.contains("PRIVATE")
        || p["reviewInputs"] != true
    {
        return Err("Review excerpt was not isolated".into());
    }
    if matches!(mode, Review::Subscription) {
        println!("Reviewer prompt\n{prompt}");
        confirm("SEND THIS REVIEW ONCE")?;
    }
    let mut confirmed = binding(&f, "review", &p)?;
    confirmed.reviewed_inputs = Some(confirmed.digest.clone());
    let mut gate = Admission::new(core, confirmed);
    let op = serde_json::from_value(json!({"op":"send","agent":"antigravity","id":id,
        "text":prompt,"request":a["next"],"selection":{"model":s["model"],"effort":s["effort"]}}))?;
    let mut committed = false;
    let mut saw_progress = false;
    if crate::provider_stats::no_provider_mode() || core.control.requested()? {
        return Err("Dispatch disabled".into());
    }
    let reply = host.handle_admitted_checked(
        core,
        op,
        |event| {
            if event["kind"] == "delta" {
                if let Ok(state) = cmd(json!({"op":"read","id":d["id"]})) {
                    saw_progress |= state["nodes"][2]["execution"]["phase"] == "running";
                }
            }
            committed |= event["kind"] == "committed";
        },
        Some(&mut gate),
    )?;
    gate.finish(Some(host), reply["notSent"].is_object())?;
    if !committed || reply["notSent"].is_object() {
        return Err("Review unconfirmed. Never replay.".into());
    }
    if matches!(mode, Review::Fixture) {
        assert!(saw_progress);
    }
    let f = cmd(json!({"op":"read","id":d["id"]}))?;
    let second = &f["nodes"][2];
    let answer = second["result"].as_str().ok_or("Missing review")?;
    if second["state"] != "submitted"
        || answer.trim() != "17+24=41"
        || second["requestId"] != a["next"]
        || second["execution"]["model"] != gemini
        || f["nodes"][3]["state"] != "blocked"
        || f["usedAgentTurns"] != 2
    {
        return Err("Review needs manual inspection. No approval issued.".into());
    }
    if matches!(mode, Review::Subscription) {
        println!("A = 41. Shared = 41. B = 17+24=41. Two submissions, no retry.");
        confirm("ACCEPT BOTH AND APPROVE FINAL RESULT")?;
    }
    let f = cmd(
        json!({"op":"node","flow":key(&f),"nodeId":"review","action":"accept",
        "text":answer,"agent":null,"evidence":[]}),
    )?;
    assert_eq!(f["nodes"][3]["state"], "waiting");
    let approved = cmd(
        json!({"op":"node","flow":key(&f),"nodeId":"accept","action":"approve",
        "text":"核对输入 17 与 24、交接值 41 和复核算式，结果一致。","evidence":[],"agent":null}),
    )?;
    assert_eq!(approved["state"], "done");
    host.handle_checked(core, Op::Disconnect { agent: Antigravity }, |_| {})?;
    Ok(approved)
}
