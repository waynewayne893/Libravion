//! Test binary only. One stdin pipe, one isolated project and two preselected
//! synthetic peers. No socket, general provider command or installed profile.
use super::*;
use crate::native_preview::Request as Op;
use std::io::{self, BufRead, Write};

fn emit(data: Value) -> Result<()> {
    println!("\nSPACE_TEST {data}");
    io::stdout().flush()?;
    Ok(())
}

fn submit(
    core: &Core,
    host: &Host,
    payload: &Value,
    session: &Value,
    agent: &Value,
) -> Result<Value> {
    let binding: Binding = serde_json::from_value(payload["binding"].clone())?;
    let stage = binding.node_id.clone();
    let msg = &payload["prompt"];
    let mut gate = Admission::new(core, binding).with_sources(host);
    match stage.as_str() {
        "produce" | "step1" => {
            let req = serde_json::from_value(json!({
                "runtimeId":"test", "catalogEpoch":0, "model":"a", "effort":"high",
                "requestId":REQUEST, "session":1, "prompt":msg
            }))?;
            let sent = core.send_admitted(req, Some(&mut gate));
            gate.finish(
                Some(host),
                sent.as_ref().err().is_some_and(|v| v["notSent"] == true),
            )?;
            if sent.is_err() {
                return Err("Fixture submit not confirmed".into());
            }
        }
        "review" | "step3" => {
            let op: Op = serde_json::from_value(json!({"op":"send","agent":"antigravity",
                "id":session["id"], "text":msg, "request":agent["next"],
                "selection":{"model":session["model"],"effort":session["effort"]}}))?;
            let mut ack = false;
            let sent = host.handle_admitted_checked(
                core,
                op,
                |event| ack |= event["kind"] == "committed",
                Some(&mut gate),
            );
            let blocked = sent.as_ref().is_ok_and(|v| v["notSent"].is_object());
            gate.finish(Some(host), blocked)?;
            if blocked || !ack || sent.is_err() {
                return Err("Fixture review not confirmed".into());
            }
        }
        _ => return Err("Only the two review steps are in this fixture".into()),
    }
    Ok(Value::Null)
}

pub(super) fn serve(
    core: &Core,
    host: &Host,
    codex: Value,
    session: &Value,
    agent: &Value,
) -> Result<Value> {
    let codex_empty: bool = core.db()?.0.query_row(
        "SELECT NOT EXISTS(SELECT 1 FROM turns WHERE session=1)", [], |r| r.get(0),
    )?;
    let reviewer_empty = session["history"].as_array().is_some_and(Vec::is_empty);
    emit(json!({"ready":[
        {"id":"1","agent":"codex","title":"A · 隔离任务","available":true,"reason":"","empty":codex_empty,"target":codex},
        {"id":session["id"],"agent":"antigravity","title":"B · 隔离复核","available":true,"reason":"",
         "empty":reviewer_empty,"target":{"runtimeId":agent["runtime"],"model":session["model"],"effort":session["effort"],"catalogEpoch":null}}
    ]}))?;
    let read = |request: Value| -> Result<Value> {
        let db = core.db()?;
        execute(
            &db,
            Some(host),
            1,
            serde_json::from_value(request)?,
            now_ms()?,
        )
    };
    for line in io::stdin().lock().lines().take(400) {
        let raw = line?;
        if raw.len() > 131072 {
            return Err("Oversized fixture message".into());
        }
        let packet: Value = serde_json::from_str(&raw)?;
        let req = &packet["request"];
        let answer = match packet["op"].as_str() {
            Some("finish") => {
                let flow = read(json!({"op":"read", "id":1}))?;
                assert_eq!(flow["state"], "done");
                for (i, result) in [(0, "41。未获准转交"), (1, "41"), (2, "17+24=41")] {
                    assert_eq!(flow["nodes"][i]["result"], result);
                }
                assert_eq!(flow["nodes"][0]["execution"]["protocol"], "app-server");
                assert_eq!(flow["nodes"][2]["execution"]["protocol"], "acp");
                assert_eq!(flow["nodes"][2]["publicationCount"], 1);
                assert_eq!(flow["projectBudget"]["usedAgentTurns"], 2);
                assert_eq!(flow["projectBudget"]["outstanding"], 0);
                assert_eq!(flow["projectBudget"]["limits"]["maxAgentTurns"], 2);
                let notes = read(json!({"op":"projectNotes","query":"","offset":0}))?;
                assert_eq!(notes["items"].as_array().unwrap().len(), 1);
                assert_eq!(notes["items"][0]["source"], "已验收工作流摘录");
                assert_eq!(notes["items"][0]["body"], "17+24=41");
                host.handle_checked(
                    core,
                    Op::Disconnect {
                        agent: crate::native_preview::PreviewAgent::Antigravity,
                    },
                    |_| {},
                )?;
                return Ok(flow);
            }
            _ if packet["projectId"] != 1 => Err("Wrong isolated project".into()),
            Some("workflow_request")
                if matches!(
                    req["op"].as_str(),
                    Some(
                        "list"
                            | "read"
                            | "preview"
                            | "save"
                            | "control"
                            | "node"
                            | "takeOver"
                            | "propose"
                            | "proposeReview"
                            | "proposeProductivity"
                            | "advise"
                            | "captureTemplate"
                            | "proposeTemplate"
                            | "handoff"
                            | "publish"
                            | "followUp"
                            | "methods"
                            | "projectBudget"
                            | "setBudget"
                            | "projectNotes"
                            | "readNote"
                    )
                ) =>
            {
                read(req.clone())
            }
            Some("project_context_request") if req["op"] == "list" => {
                let mut db = core.db()?;
                crate::project_context::fixture_entries(&mut db, host, 1)
            }
            Some("submit") => submit(core, host, req, session, agent),
            _ => Err("Operation outside synthetic fixture".into()),
        };
        // The browser deliberately switches to project 2, which is
        // outside this fixture. Do not mask an in-project listing failure.
        if req["op"] == "list" && answer.is_err() {
            assert_eq!(packet["projectId"], 2);
            assert_eq!(answer.as_ref().unwrap_err().to_string(), "Wrong isolated project");
        }
        emit(match answer {
            Ok(value) => json!({"seq":packet["seq"],"value":value}),
            Err(error) => json!({"seq":packet["seq"],"error":error.to_string()}),
        })?;
    }
    Err("Synthetic task did not finish".into())
}
