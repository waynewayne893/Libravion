use super::*;
use crate::provider_driver::Provider;
use model::Definition;
use rusqlite::params;
use serde_json::json;
use std::path::Path;

const T: i64 = 1_800_000_000_000;
const REQUEST: &str = "58025684-46fb-4297-97a2-37b243641127";
const OTHER: &str = "73bd7f41-16d3-436e-a0de-b3b92eb3c16e";

fn fixture() -> Result<Store> {
    let st = Store::open(Path::new(":memory:"))?;
    st.0.execute_batch("INSERT INTO projects VALUES(1,'Cedar'),(2,'Birch');
        INSERT INTO sessions VALUES(1,1,'A',NULL),(2,1,'B',NULL),(3,2,'C',NULL),(4,NULL,'Loose',NULL);
        UPDATE selection SET project=1,session=1 WHERE id=1;")?;
    Ok(st)
}
fn spec(id: &str, kind: &str, parents: &[&str]) -> Value {
    json!({"id":id,"kind":kind,"title":id,"goal":format!("完成任务 {id}"),"acceptance":"提交可核验结果",
        "agent":(kind=="agent").then_some("codex"),"dependsOn":parents,"priority":4,"context":"",
        "links":["https://github.com/example/repo/pull/2","worktree:feature_1"]})
}
fn graph(nodes: Vec<Value>) -> Value {
    json!({"name":"合成交付","goal":"只使用合成输入","nodes":nodes,
        "policy":{"parallel":1,"maxAgentTurns":3,"maxRetries":1,"ttlMinutes":10,"maxDepth":8}})
}
fn send(st: &Store, command: Value, now: i64) -> Result<Value> {
    execute(st, None, 1, serde_json::from_value(command)?, now)
}
fn save(st: &Store, def: Value) -> Result<Value> {
    send(st, json!({"op":"save","prior":null,"definition":def}), T)
}
fn key(f: &Value) -> Value {
    json!({"id":f["id"],"revision":f["revision"]})
}
fn read(st: &Store, f: &Value) -> Result<Value> {
    send(st, json!({"op":"read","id":f["id"]}), T + 300)
}
fn control(st: &Store, f: &Value, action: &str) -> Result<Value> {
    send(
        st,
        json!({"op":"control","action":action,"flow":key(f)}),
        T + 300,
    )
}
fn start(st: &Store, nodes: Vec<Value>) -> Result<Value> {
    control(st, &save(st, graph(nodes))?, "start")
}
fn act(st: &Store, f: &Value, node: &str, action: &str, text: &str) -> Result<Value> {
    send(
        st,
        json!({"op":"node","action":action,"nodeId":node,"flow":key(f),"text":text,
        "agent":null,"evidence":[]}),
        T + 300,
    )
}
fn preview(st: &Store, f: &Value, node: &str, session: &str) -> Result<Value> {
    send(
        st,
        json!({"op":"preview","flow":key(f),"nodeId":node,"sessionId":session,
              "target":{"runtimeId":"run","model":"offline","effort":null,"catalogEpoch":7}}),
        T + 300,
    )
}
fn binding(f: &Value, node: &str, p: &Value) -> Result<Binding> {
    Ok(serde_json::from_value(
        json!({"projectId":1,"flow":key(f),"nodeId":node,"digest":p["digest"]}),
    )?)
}
fn reserve(
    st: &Store,
    b: &Binding,
    p: &Value,
    session: &str,
    request: &str,
    now: i64,
) -> Result<dispatch::Ticket> {
    dispatch::reserve(
        st,
        b,
        Send {
            agent: Provider::Codex,
            session,
            request,
            prompt: p["prompt"].as_str().unwrap(),
            stamp: &hash(("run", 7, "offline", Option::<String>::None))?,
        },
        now,
    )
}
fn dispatch_first(st: &Store, f: &Value) -> Result<Value> {
    let p = preview(st, f, "task", "1")?;
    let mut b = binding(f, "task", &p)?;
    if p["reviewInputs"] == true {
        b.reviewed_inputs = Some(b.digest.clone());
    }
    reserve(st, &b, &p, "1", REQUEST, T + 300)?;
    Ok(p)
}

#[test]
fn graph_validation_rejects_unknown_authority_cycles_overflow_and_hidden_material() -> Result<()> {
    let st = fixture()?;
    let good = graph(vec![spec("a", "approval", &["b"]), spec("b", "human", &[])]);
    for (path, value) in [
        ("/nodes/0/dependsOn", json!(["a"])),
        ("/nodes/1/dependsOn", json!(["a"])),
        ("/nodes/0/dependsOn", json!(["missing"])),
        ("/nodes/0/dependsOn", json!(["b", "b"])),
        ("/nodes/0/id", json!("b")),
        ("/nodes/0/id", json!("../oops")),
        ("/nodes/0/agent", json!("codex")),
        ("/nodes/0/agent", json!("fake")),
        ("/nodes/0/acceptance", json!(" ")),
        ("/nodes/0/priority", json!(10)),
        ("/nodes/1/context", json!("a".repeat(4001))),
        (
            "/nodes/0/context",
            json!("<system-reminder>hidden</system-reminder>"),
        ),
        (
            "/nodes/0/goal",
            json!("authorization: Bearer not-for-display"),
        ),
        ("/policy/maxDepth", json!(1)),
        ("/policy/parallel", json!(0)),
        ("/policy/parallel", json!(5)),
        ("/policy/maxRetries", json!(4)),
        ("/policy/maxAgentTurns", json!(33)),
        ("/policy/ttlMinutes", json!(4)),
        ("/policy/ttlMinutes", json!(10081)),
        ("/nodes", json!(Vec::<String>::new())),
    ] {
        let mut bad = good.clone();
        *bad.pointer_mut(path).unwrap() = value;
        assert!(save(&st, bad).is_err(), "{path}");
    }
    let mut bad = good.clone();
    bad["nodes"][0]["state"] = json!("done");
    assert!(save(&st, bad).is_err());
    assert!(save(
        &st,
        graph(
            (0..33)
                .map(|i| spec(&format!("n{i}"), "human", &[]))
                .collect()
        )
    )
    .is_err());
    for link in [
        "https://github.com/a/b/issues/0",
        "https://other.example/a/b/pull/5",
        "https://github.com/a/b/pull/5?token=ineligible",
        "https://github.com/a/../issues/1",
        "https://github.com/a/b/issues/5#comment",
        "worktree:../x",
        "worktree:",
        "a314",
    ] {
        assert!(!validation::valid_link(link));
    }
    assert!(validation::valid_link(
        "https://github.com/org/repo/issues/23"
    ));
    assert!(validation::valid_link(&format!(
        "https://github.com/org/repo/commit/{}",
        "a".repeat(40)
    )));
    assert!(send(&st, json!({"op":"list"}), T)?
        .as_array()
        .unwrap()
        .is_empty());
    Ok(())
}

#[test]
fn definitions_are_project_bound_and_only_draft_revisions_are_mutable() -> Result<()> {
    let st = fixture()?;
    let mut def = graph(vec![spec("task", "agent", &[])]);
    def["policy"]["maxAgentTurns"] = json!(0);
    let draft = save(&st, def.clone())?;
    assert_eq!(draft["controls"], json!(["delete"]));
    assert!(control(&st, &draft, "start").is_err());
    def["policy"]["maxAgentTurns"] = json!(1);
    let edit = json!({"op":"save","prior":key(&draft),"definition":def});
    let saved = send(&st, edit.clone(), T + 20)?;
    assert_eq!(saved["revision"], 2);
    assert!(send(&st, edit, T + 21).is_err());
    assert!(control(&st, &draft, "delete").is_err());
    let f = control(&st, &saved, "start")?;
    assert!(control(&st, &f, "delete").is_err());
    assert!(send(
        &st,
        json!({"op":"save","prior":key(&f),"definition":def}),
        T + 300
    )
    .is_err());
    st.0.execute("UPDATE selection SET project=2,session=3", [])?;
    assert!(read(&st, &f).is_err());
    assert!(execute(&st, None, 2, Command::Read { id: 1 }, T + 301).is_err());
    st.0.execute("UPDATE selection SET project=1,session=1", [])?;
    let copy = save(&st, def)?;
    assert!(control(&st, &copy, "delete")?.is_null());
    assert!(read(&st, &copy).is_err());
    Ok(())
}

#[test]
fn actual_checkpoint_then_approval_rejection_correction_and_final_review() -> Result<()> {
    let st = fixture()?;
    let f = start(
        &st,
        vec![
            spec("review", "approval", &["manual"]),
            spec("manual", "human", &["count"]),
            spec("count", "checkpoint", &[]),
        ],
    )?;
    assert_eq!(f["nodes"][0]["state"], "blocked");
    assert_eq!(f["nodes"][1]["state"], "waiting");
    assert!(f["nodes"][2]["result"]
        .as_str()
        .unwrap()
        .contains("会话 2 个"));
    assert!(act(&st, &f, "review", "approve", "").is_err());
    assert!(act(&st, &f, "manual", "complete", "").is_err());
    assert!(act(&st, &f, "manual", "dispatch", "").is_err());
    let f = act(&st, &f, "manual", "complete", "本机记录已核对")?;
    assert!(act(&st, &f, "review", "reject", "").is_err());
    let f = act(&st, &f, "review", "reject", "缺少证据")?;
    assert_eq!(f["state"], "failed");
    let f = act(&st, &f, "review", "correct", "补充了独立验收依据")?;
    let f = act(&st, &f, "review", "retry", "")?;
    assert_eq!(f["state"], "paused");
    assert!(act(&st, &f, "review", "approve", "").is_err());
    let f = control(&st, &f, "resume")?;
    let done = send(
        &st,
        json!({"op":"node","flow":key(&f),"nodeId":"review","action":"approve","text":"验收通过",
        "evidence":["https://github.com/example/results/issues/1"],"agent":null}),
        T + 300,
    )?;
    assert_eq!(done["state"], "done");
    assert_eq!(done["nodes"][0]["attempt"], 2);
    assert_eq!(done["usedAgentTurns"], 0);
    assert_eq!(done["controls"], json!([]));
    let events = done["events"].as_array().unwrap();
    assert!(events.iter().any(|e| e["result"] == "缺少证据"));
    assert!(events
        .windows(2)
        .all(|p| p[1]["seq"].as_i64() == p[0]["seq"].as_i64().map(|s| s + 1)));
    Ok(())
}

#[test]
fn preview_is_local_bound_one_use_short_lived_and_reserves_atomically() -> Result<()> {
    let st = fixture()?;
    let f = start(
        &st,
        vec![spec("task", "agent", &[]), spec("next", "agent", &[])],
    )?;
    for bad in ["01", "3", "4", "99", "-1"] {
        assert!(preview(&st, &f, "task", bad).is_err());
    }
    let mut p = preview(&st, &f, "task", "1")?;
    let b = binding(&f, "task", &p)?;
    assert!(reserve(&st, &b, &p, "2", REQUEST, T + 300).is_err());
    assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300_301).is_err());
    p["prompt"] = json!("其他内容");
    assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300).is_err());
    let p = preview(&st, &f, "task", "1")?;
    assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300).is_err());
    let b = binding(&f, "task", &p)?;
    st.0.execute(
        "INSERT INTO turns(session,prompt,state) VALUES(1,'revision','note')",
        [],
    )?;
    assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300).is_err());
    let p = preview(&st, &f, "task", "1")?;
    let b = binding(&f, "task", &p)?;
    st.0.execute_batch("CREATE TEMP TRIGGER fault BEFORE INSERT ON workflow_events BEGIN SELECT RAISE(ABORT,'fixture');END;")?;
    assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300).is_err());
    assert_eq!(read(&st, &f)?["usedAgentTurns"], 0);
    st.0.execute_batch("DROP TRIGGER fault")?;
    reserve(&st, &b, &p, "1", REQUEST, T + 300)?;
    assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300).is_err());
    let running = read(&st, &f)?;
    assert_eq!(running["usedAgentTurns"], 1);
    assert!(preview(&st, &running, "next", "2").is_err());
    let paused = control(&st, &running, "pause")?;
    assert_eq!(paused["nodes"][0]["state"], "running");
    let waiting = control(&st, &paused, "stop")?;
    assert_eq!(waiting["state"], "stopping");
    assert_eq!(waiting["nodes"][1]["state"], "stopped");
    assert!(act(&st, &waiting, "task", "complete", "伪造终态").is_err());
    Ok(())
}

fn inject(
    st: &Store,
    session: i64,
    request: &str,
    prompt: &str,
    reply: Option<&str>,
) -> Result<()> {
    st.0.execute(
        "UPDATE sessions SET thread='thread-'||id WHERE id=?",
        [session],
    )?;
    st.0.execute(
        "INSERT INTO turns(session,prompt,reply,runtime_id,request_id,state,native_id)
        VALUES (?,?,?,'run',?,?,?)",
        params![
            session,
            prompt,
            reply,
            request,
            if reply.is_some() {
                "completed"
            } else {
                "unknown"
            },
            reply.map(|_| format!("turn-{request}"))
        ],
    )?;
    attach_codex(
        &st.0,
        st.0.last_insert_rowid(),
        session,
        Some(request),
        prompt,
        T + 300,
    )?;
    Ok(())
}
#[test]
fn interrupted_delivery_is_never_replayed_or_reassigned_and_exact_reply_can_reconcile() -> Result<()>
{
    let st = fixture()?;
    let f = start(
        &st,
        vec![
            spec("task", "agent", &[]),
            spec("review", "approval", &["task"]),
        ],
    )?;
    let p = dispatch_first(&st, &f)?;
    inject(&st, 1, REQUEST, p["prompt"].as_str().unwrap(), None)?;
    receipt::startup(&st.0, T + 300)?;
    let u = read(&st, &f)?;
    assert_eq!(u["state"], "unknown");
    assert_eq!(u["nodes"][0]["allowed"], json!(["reconcile"]));
    assert!(act(&st, &u, "task", "retry", "").is_err());
    assert_eq!(act(&st, &u, "task", "reconcile", "")?, u);
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM workflow_attempts", [], |r| r
            .get::<_, i64>(0))?,
        1
    );
    st.0.execute("UPDATE turns SET prompt='mutated',reply='bad',native_id='proof',state='completed' WHERE request_id=?",[REQUEST])?;
    assert_eq!(act(&st, &u, "task", "reconcile", "")?, u);
    st.0.execute(
        "UPDATE turns SET prompt=?,reply='交接结果' WHERE request_id=?",
        params![p["prompt"].as_str(), REQUEST],
    )?;
    let verified = act(&st, &u, "task", "reconcile", "")?;
    assert_eq!(verified["state"], "paused");
    assert_eq!(verified["nodes"][0]["result"], "交接结果");
    let f = control(&st, &verified, "resume")?;
    let f = act(&st, &f, "task", "accept", "交接结果")?;
    assert_eq!(act(&st, &f, "review", "approve", "")?["state"], "done");
    Ok(())
}

#[test]
fn recovered_stop_needs_a_proven_terminal_and_does_not_publish_hidden_reply() -> Result<()> {
    let st = fixture()?;
    let f = start(&st, vec![spec("task", "agent", &[])])?;
    let p = dispatch_first(&st, &f)?;
    inject(&st, 1, REQUEST, p["prompt"].as_str().unwrap(), None)?;
    let stopping = control(&st, &read(&st, &f)?, "stop")?;
    assert_eq!(stopping["state"], "stopping");
    receipt::startup(&st.0, T + 300)?;
    let u = read(&st, &f)?;
    assert_eq!(u["state"], "stopping");
    assert_eq!(u["nodes"][0]["state"], "unknown");
    st.0.execute("UPDATE turns SET state='completed',native_id='proof',reply='<think>private fixture</think>' WHERE request_id=?",[REQUEST])?;
    receipt::startup(&st.0, T + 300)?;
    let stopped = read(&st, &f)?;
    assert!(!stopped.to_string().contains("private fixture"));
    assert_eq!(stopped["state"], "stopped");
    assert_eq!(stopped["nodes"][0]["state"], "failed");
    assert_eq!(stopped["nodes"][0]["result"], "");
    assert_eq!(stopped["usedAgentTurns"], 1);
    Ok(())
}

#[test]
fn parallel_slots_do_not_share_sessions_or_send_indirect_results() -> Result<()> {
    let st = fixture()?;
    let mut d = graph(vec![
        spec("task", "agent", &[]),
        spec("peer", "agent", &[]),
        spec("third", "agent", &["task"]),
    ]);
    d["policy"]["parallel"] = json!(2);
    let f = control(&st, &save(&st, d)?, "start")?;
    let first = dispatch_first(&st, &f)?;
    let f = read(&st, &f)?;
    assert!(preview(&st, &f, "peer", "1").is_err());
    let p = preview(&st, &f, "peer", "2")?;
    let b = binding(&f, "peer", &p)?;
    assert!(reserve(&st, &b, &p, "2", REQUEST, T + 300).is_err());
    reserve(&st, &b, &p, "2", OTHER, T + 300)?;
    let f = read(&st, &f)?;
    assert_eq!(f["usedAgentTurns"], 2);
    inject(
        &st,
        2,
        OTHER,
        p["prompt"].as_str().unwrap(),
        Some("unrelated answer"),
    )?;
    inject(
        &st,
        1,
        REQUEST,
        first["prompt"].as_str().unwrap(),
        Some("direct deliverable"),
    )?;
    receipt::startup(&st.0, T + 300)?;
    let r = control(&st, &read(&st, &f)?, "resume")?;
    let r = act(&st, &r, "task", "accept", "direct deliverable")?;
    let p = preview(&st, &r, "third", "1")?;
    let prompt = p["prompt"].as_str().unwrap();
    assert!(prompt.contains("direct deliverable") && !prompt.contains("unrelated answer"));
    assert_eq!(r["usedAgentTurns"], 2);
    Ok(())
}

#[test]
fn known_preflight_rejection_consumes_budget_and_retries_require_fresh_approval() -> Result<()> {
    for budget in [1, 2] {
        let st = fixture()?;
        let mut d = graph(vec![spec("task", "agent", &[])]);
        d["policy"]["maxAgentTurns"] = json!(budget);
        d["policy"]["maxRetries"] = json!(1);
        let f = control(&st, &save(&st, d)?, "start")?;
        dispatch_first(&st, &f)?;
        let mut current = Flow::load(&st.0, 1, 1)?;
        current.settle(&st.0, None, 0, T + 300, true)?;
        current.save(&st.0, T + 300)?;
        let failed = read(&st, &f)?;
        assert_eq!(failed["state"], "failed");
        assert_eq!(failed["usedAgentTurns"], 1);
        if budget == 1 {
            assert!(act(&st, &failed, "task", "retry", "").is_err());
            continue;
        }
        let f = act(&st, &failed, "task", "retry", "")?;
        assert!(preview(&st, &f, "task", "1").is_err());
        let f = control(&st, &f, "resume")?;
        let p = preview(&st, &f, "task", "1")?;
        let b = binding(&f, "task", &p)?;
        assert!(reserve(&st, &b, &p, "1", REQUEST, T + 300).is_err());
        reserve(&st, &b, &p, "1", OTHER, T + 300)?;
        let mut f = Flow::load(&st.0, 1, 1)?;
        f.settle(&st.0, None, 0, T + 300, true)?;
        f.save(&st.0, T + 300)?;
        let view = f.view(&st.0)?;
        assert!(act(&st, &view, "task", "retry", "").is_err());
        assert_eq!(view["usedAgentTurns"], 2);
    }
    Ok(())
}

#[test]
fn expired_run_and_old_preview_cannot_be_revived_by_time_or_restart() -> Result<()> {
    let st = fixture()?;
    let f = start(&st, vec![spec("task", "agent", &[])])?;
    let p = preview(&st, &f, "task", "1")?;
    receipt::startup(&st.0, T + 300)?;
    assert_eq!(read(&st, &f)?["state"], "paused");
    assert!(reserve(&st, &binding(&f, "task", &p)?, &p, "1", REQUEST, T + 300).is_err());
    let f = control(&st, &read(&st, &f)?, "resume")?;
    let expired = send(&st, json!({"op":"read","id":f["id"]}), T + 600_300)?;
    assert_eq!(expired["state"], "stopped");
    assert_eq!(expired["usedAgentTurns"], 0);
    assert!(control(&st, &expired, "resume").is_err());
    Ok(())
}

#[test]
fn proposals_are_editable_and_do_not_grant_tools_or_dispatch() -> Result<()> {
    let st = fixture()?;
    for (goal, count) in [("概括本周阅读", 1), ("修复登录问题然后测试", 6)] {
        let p = send(&st, json!({"op":"propose","goal":goal}), T)?;
        let d: Definition = serde_json::from_value(p["definition"].clone())?;
        assert_eq!(d.nodes.len(), count);
        assert!(d.nodes.iter().all(|n| n.agent.is_none()));
        validation::validate(&d)?;
    }
    assert_eq!(send(&st, json!({"op":"list"}), T)?, json!([]));
    Ok(())
}

// Real store, native validation, turn registries and transport framing. Both
// endpoints are the repository's synthetic Node peers. Never a live CLI.
#[cfg(target_os = "macos")]
pub(crate) fn exercise_transports(registry: crate::native::Registry, root: &Path) -> Result<()> {
    use std::sync::{Arc, Mutex};
    let node = std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .map(|p| p.join("node"))
        .find(|p| p.is_file())
        .ok_or("missing fixture runtime")?;
    let host = Host::new(root.join("acp")).with_test_peer(
        node,
        std::fs::canonicalize("tests/native-preview-peer.mjs")?,
        "normal",
    );
    let acp =
        |v: Value| -> Result<Value> { Ok(host.handle_ipc(serde_json::from_value(v)?, |_| {})?) };
    let core = Core {
        control: Default::default(),
        db: Mutex::new(fixture()?),
        registry: Arc::new(Mutex::new(registry)),
        cwd: root.join("workspace-v1/runtime"),
        data_root: root.into(),
        updates: crate::updates::test_service(),
    };
    let cmd = |command: Value| -> Result<Value> {
        let store = core.db()?;
        execute(
            &store,
            Some(&host),
            1,
            serde_json::from_value(command)?,
            now_ms()?,
        )
    };
    let mut first = spec("task", "agent", &[]);
    let mut review = spec("review", "agent", &["task"]);
    review["agent"] = json!("deepseek-harness");
    {
        let db = core.db()?;
        project_notes::note(&db, 1, 1, "首轮项目资料。未选的后文")?;
        project_notes::note(&db, 2, 1, "仅复核使用的资料")?;
        first["projectNotes"] = json!([project_notes::pick(&db, "首轮", "extract")?]);
        review["projectNotes"] = json!([project_notes::pick(&db, "仅复核", "full")?]);
    }
    let definition = graph(vec![first, review, spec("accept", "approval", &["review"])]);
    let d = cmd(json!({"op":"save","definition":definition,"prior":null}))?;
    let f = cmd(json!({"op":"control","flow":key(&d),"action":"start"}))?;
    let plan = cmd(
        json!({"op":"preview","nodeId":"task","sessionId":"1","flow":key(&f),
        "target":{"model":"a","effort":"high","catalogEpoch":0,"runtimeId":"test"}}),
    )?;
    let sent = plan["prompt"].as_str().unwrap();
    assert!(
        sent.contains("首轮项目资料。") && !sent.contains("仅复核") && !sent.contains("未选的后文")
    );
    let req = |model: &str| crate::runtime::Request {
        runtime_id: "test".into(),
        catalog_epoch: 0,
        session: 1,
        request_id: REQUEST.into(),
        model: model.into(),
        effort: Some("high".into()),
        prompt: plan["prompt"].as_str().unwrap().into(),
    };
    assert_eq!(core.send_checked(req("a")).unwrap_err()["notSent"], true);
    let mut stale = Admission::new(&core, binding(&f, "task", &plan)?);
    assert_eq!(
        core.send_admitted(req("b"), Some(&mut stale)).unwrap_err()["notSent"],
        true
    );
    stale.finish(None, true)?;
    let mut gate = Admission::new(&core, binding(&f, "task", &plan)?);
    core.send_admitted(req("a"), Some(&mut gate)).unwrap();
    gate.finish(None, false)?;
    let f = cmd(json!({"op":"read","id":d["id"]}))?;
    assert_eq!(f["nodes"][0]["result"], "合成回复");
    let f = cmd(json!({"op":"node","flow":key(&f),"nodeId":"task","action":"accept","text":"合成回复","evidence":[],"agent":null}))?;
    assert_eq!(f["usedAgentTurns"], 1);
    assert_eq!(core.db()?.snapshot()?["turns"].as_array().unwrap().len(), 1);
    acp(json!({"op":"connect","agent":"dsh"}))?;
    let current = acp(json!({"op":"newInProject","agent":"dsh","projectId":1}))?;
    let s = &current["sessions"][0];
    let peer = &current["agents"]["dsh"];
    let plan = cmd(
        json!({"op":"preview","nodeId":"review","sessionId":s["id"],"flow":key(&f),
        "target":{"model":s["model"],"effort":s["effort"],"catalogEpoch":null,"runtimeId":peer["runtime"]}}),
    )?;
    let prompt = plan["prompt"].as_str().unwrap();
    assert!(prompt.contains("合成回复") && !prompt.contains("PRIVATE"));
    assert!(
        prompt.contains("仅复核使用的资料")
            && !prompt.contains("首轮项目资料")
            && !prompt.contains("未选的后文")
    );
    let turn = json!({"op":"send","agent":"dsh","id":s["id"],"text":prompt,"request":peer["next"],
        "selection":{"model":s["model"],"effort":s["effort"]}});
    assert!(acp(turn.clone())?["notSent"].is_object());
    assert_eq!(plan["reviewInputs"], true);
    let mut confirmed = binding(&f, "review", &plan)?;
    confirmed.reviewed_inputs = Some(confirmed.digest.clone());
    let mut gate = Admission::new(&core, confirmed);
    let mut events = vec![];
    let response = host.handle_admitted(
        serde_json::from_value(turn.clone())?,
        |v| events.push(v),
        Some(&mut gate),
    )?;
    assert!(response["notSent"].is_null(), "{}", response["reason"]);
    assert!(events.iter().any(|e| e["kind"] == "committed"));
    gate.finish(Some(&host), false)?;
    let mut replay_binding = binding(&f, "review", &plan)?;
    replay_binding.reviewed_inputs = Some(replay_binding.digest.clone());
    let mut replay = Admission::new(&core, replay_binding);
    let response =
        host.handle_admitted(serde_json::from_value(turn)?, |_| {}, Some(&mut replay))?;
    assert!(response["notSent"].is_object());
    replay.finish(Some(&host), true)?;
    let f = cmd(json!({"op":"read","id":d["id"]}))?;
    assert_eq!(f["nodes"][1]["result"], "Hello world");
    assert_eq!(f["nodes"][1]["requestId"], peer["next"]);
    assert_eq!(f["usedAgentTurns"], 2);
    assert_eq!(f["nodes"][1]["state"], "submitted");
    let f = cmd(json!({"op":"node","flow":key(&f),"nodeId":"review","action":"accept","text":"Hello world","evidence":[],"agent":null}))?;
    assert_eq!(f["nodes"][2]["state"], "waiting");
    let book = root.join("acp").join("preview.json");
    let original = std::fs::read(&book)?;
    let mut changed: Value = serde_json::from_slice(&original)?;
    changed["sessions"][0]["projectId"] = json!(2);
    std::fs::write(&book, serde_json::to_vec_pretty(&changed)?)?;
    assert!(cmd(json!({"op":"node","flow":key(&f),"nodeId":"accept","action":"approve",
        "agent":null,"text":"旧记录","evidence":[]})).is_err());
    std::fs::write(&book, original)?;
    let approved = cmd(
        json!({"op":"node","flow":key(&f),"nodeId":"accept","action":"approve",
        "agent":null,"text":"合成验收","evidence":["https://github.com/example/project/issues/2"]}),
    )?;
    assert_eq!(approved["state"], "done");
    assert_eq!(approved["usedAgentTurns"], 2);
    assert!(host.close());
    core.registry.lock().unwrap().close("user")?;
    Ok(())
}

#[test]
fn stop_between_preparation_and_submission_rejects_the_pending_turn_and_recovers_once() -> Result<()>
{
    let mut st = fixture()?;
    let f = start(&st, vec![spec("task", "agent", &[])])?;
    let p = dispatch_first(&st, &f)?;
    assert!(session_clear(&st.0, "codex", "1").is_err());
    assert!(session_clear(&st.0, "codex", "2").is_ok());
    let stopped = control(&st, &read(&st, &f)?, "stop")?;
    assert_eq!(stopped["state"], "stopping");
    assert!(st
        .reserve(
            1,
            "fresh",
            "offline",
            None,
            None,
            p["prompt"].as_str().unwrap(),
            Some(("run", 1)),
            Some(REQUEST)
        )
        .is_err());
    assert!(st.thread(1)?.is_none());
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM turns", [], |r| r.get::<_, i64>(0))?,
        0
    );
    receipt::startup(&st.0, T + 300)?;
    let final_view = read(&st, &f)?;
    assert_eq!(final_view["state"], "stopped");
    assert_eq!(final_view["nodes"][0]["state"], "failed");
    assert!(session_clear(&st.0, "codex", "1").is_ok());
    receipt::startup(&st.0, T + 300)?;
    assert_eq!(read(&st, &f)?, final_view);
    Ok(())
}

#[test]
fn v12_upgrade_preserves_choices_quarantines_pending_and_recovers_after_injected_failure(
) -> Result<()> {
    use std::fs;
    for fail in [false, true] {
        let root = crate::app_data::fixture_dir("workflow-v12");
        let path = root.join("workspace.sqlite3");
        {
            let db = Store::open(&path)?;
            crate::store::prior_fixture(&db.0, 12)?;
            db.0.execute_batch("INSERT INTO projects VALUES(1,'Only fixture');
                INSERT INTO sessions VALUES(1,1,'One',NULL);
                UPDATE selection SET project=1,session=1 WHERE id=1;
                INSERT INTO turns(session,prompt,state) VALUES(1,'preserve','pending');
                INSERT INTO project_local_resources VALUES(1,lower(hex(zeroblob(32))),lower(hex(zeroblob(32))),'');")?;
            if fail {
                db.0.execute_batch(
                    "CREATE TABLE workflow_events(original TEXT);
                INSERT INTO workflow_events VALUES ('retain untouched');",
                )?;
            }
        }
        if fail {
            assert!(Store::open(&path).is_err());
            let db = Connection::open(&path)?;
            assert_eq!(
                db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?,
                12
            );
            assert_eq!(
                db.query_row("SELECT original FROM workflow_events", [], |r| r
                    .get::<_, String>(0))?,
                "retain untouched"
            );
            assert!(
                !db.table_exists(None, "workflows")?
                    && !db.table_exists(None, "human_terminal_runs")?
            );
            assert_eq!(
                db.query_row("SELECT state FROM turns", [], |r| r.get::<_, String>(0))?,
                "pending"
            );
            db.execute_batch("DROP TABLE workflow_events;")?;
        }
        for _ in 0..2 {
            let db = Store::open(&path)?;
            assert_eq!(db.schema_version(), crate::store::WORKSPACE_SCHEMA_VERSION);
            assert_eq!(db.snapshot()?["turns"][0]["state"], "unknown");
            assert!(
                db.0.table_exists(None, "workflows")?
                    && db.0.table_exists(None, "human_terminal_runs")?
            );
            assert_eq!(
                db.0.query_row("SELECT project_id FROM project_local_resources", [], |r| {
                    r.get::<_, i64>(0)
                })?,
                1
            );
            assert_eq!(
                db.0.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))?,
                "ok"
            );
        }
        let copies = fs::read_dir(&root)?
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().contains("pre-stage02-v12-"))
            .collect::<Vec<_>>();
        assert_eq!(copies.len(), if fail { 2 } else { 1 });
        for copy in copies {
            let old = Connection::open_with_flags(
                copy.path(),
                rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
            )?;
            assert_eq!(
                old.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?,
                12
            );
            assert_eq!(
                old.query_row("SELECT state FROM turns", [], |r| r.get::<_, String>(0))?,
                "pending"
            );
            assert!(!old.table_exists(None, "workflows")?);
        }
        fs::remove_dir_all(&root)?;
    }
    Ok(())
}

#[test]
fn global_pause_is_durable_explicit_and_revokes_every_project_preview() -> Result<()> {
    use super::interlock::{apply, Request::*};
    let st = fixture()?;
    let a = start(&st, vec![spec("task", "agent", &[])])?;
    let p = preview(&st, &a, "task", "1")?;
    let d = save(&st, graph(vec![spec("draft", "human", &[])]))?;
    let mut other = Flow::draft(
        2,
        serde_json::from_value(graph(vec![spec("second", "human", &[])]))?,
    )?;
    other.save(&st.0, T)?;
    other.control(model::Control::Start, T)?;
    other.save(&st.0, T)?;
    let (gate, cancel) = apply(&st.0, Halt { revision: 0 }, T + 300)?;
    assert!(cancel.is_empty());
    assert_eq!(gate["closed"], true);
    assert_eq!(gate["active"], 0);
    assert_eq!(gate["outstanding"], 0);
    assert!(Flow::load(&st.0, 2, other.id)?.state == model::Status::Paused);
    assert!(control(&st, &d, "start").is_err());
    let paused = read(&st, &a)?;
    assert_eq!(paused["state"], "paused");
    assert!(control(&st, &paused, "resume").is_err());
    assert!(apply(&st.0, Release { revision: 1 }, T + 300).is_err());
    assert!(apply(&st.0, Release { revision: 2 }, T).is_err());
    receipt::startup(&st.0, T + 300)?;
    assert!(interlock::open(&st.0).is_err());
    assert_eq!(
        apply(&st.0, Release { revision: 2 }, T + 300)?.0["closed"],
        false
    );
    assert_eq!(read(&st, &a)?["state"], "paused");
    assert!(reserve(&st, &binding(&a, "task", &p)?, &p, "1", REQUEST, T + 300).is_err());
    assert!(control(&st, &paused, "resume").is_ok());
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM workflow_previews", [], |r| r
            .get::<_, i64>(0))?,
        0
    );
    Ok(())
}

#[test]
fn emergency_stop_before_attach_does_not_claim_cancellation_or_resume_unknown() -> Result<()> {
    use super::interlock::{apply, Request::*};
    let st = fixture()?;
    let a = start(&st, vec![spec("task", "agent", &[])])?;
    let p = dispatch_first(&st, &a)?;
    let (result, targets) = apply(&st.0, Halt { revision: 1 }, T + 300)?;
    assert_eq!(result["outstanding"], 1);
    assert_eq!(targets.len(), 1);
    assert!(apply(&st.0, Release { revision: 2 }, T + 300).is_err());
    assert!(attach_codex(
        &st.0,
        1,
        1,
        Some(REQUEST),
        p["prompt"].as_str().unwrap(),
        T + 300
    )
    .is_err());
    assert_eq!(read(&st, &a)?["nodes"][0]["state"], "running");
    receipt::startup(&st.0, T + 300)?;
    assert_eq!(read(&st, &a)?["nodes"][0]["state"], "failed");
    assert_eq!(
        apply(&st.0, Release { revision: 2 }, T + 300)?.0["outstanding"],
        0
    );
    assert_eq!(read(&st, &a)?["usedAgentTurns"], 1);
    Ok(())
}

#[test]
fn invalid_snapshot_cannot_defeat_the_workspace_stop() -> Result<()> {
    use super::interlock::{apply, Request::*};
    let st = fixture()?;
    let f = start(&st, vec![spec("a", "human", &[])])?;
    st.0.execute(
        "UPDATE workflows SET snapshot='{}' WHERE id=?",
        [f["id"].as_i64()],
    )?;
    let (result, _) = apply(&st.0, Halt { revision: 1 }, T + 300)?;
    assert_eq!(result["closed"], true);
    assert_eq!(result["active"], 1);
    assert!(apply(&st.0, Release { revision: 2 }, T + 300).is_err());
    Ok(())
}

mod governance;
mod reliability;

// Exercise the normal workflow parser and transaction from the synthetic ACP
// crash matrix without adding any IPC endpoint or production fault switch.
pub(crate) fn offline_acp_command(st: &Store, host: &Host, request: Value) -> Result<Value> {
    let request = if request == json!("synthetic-acp") {
        let mut step = spec("task", "agent", &[]);
        step["agent"] = json!("deepseek-harness");
        json!({"op":"save","prior":null,"definition":graph(vec![step])})
    } else {
        request
    };
    execute(
        st,
        Some(host),
        1,
        serde_json::from_value(request)?,
        now_ms()?,
    )
}

mod relay;

mod project_notes;

#[cfg(target_os = "macos")]
#[test]
#[ignore = "Requires separate Human approval for both subscriptions, an idle installed app and a fresh one-use test directory"]
fn personal_subscription_relay() -> Result<()> {
    use crate::native_preview::PreviewAgent::Antigravity;
    use crate::native_preview::Request as Op;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    let mut confirmation = String::new();
    std::io::stdin().read_line(&mut confirmation)?;
    if confirmation.trim() != "ONE CODEX AND ONE GEMINI SUBSCRIPTION TURN NO CREDITS" {
        return Err("Missing one-time confirmation".into());
    }
    let root = crate::app_data::fixture_dir("personal-relay");
    println!("Isolated project {}", root.display());
    let runtime = crate::mac_desktop::exclusive_test_login()?;
    let mut registry = crate::native::Registry::discover();
    let counter = Arc::new(AtomicUsize::new(0));
    let deltas = counter.clone();
    let events =
        crate::events::Events::new(format!("relay-{:032x}", rand::random::<u128>()), move |v| {
            if v["kind"] == "text.delta" {
                deltas.fetch_add(1, Ordering::Relaxed);
            }
        });
    let cat = registry.connect(&runtime, events)?;
    let info = registry.read_account_at(crate::agent_account::now_secs());
    let matched = info["account"]["status"] == "signedIn"
        && info["account"]["type"] == "chatgpt"
        && info["quota"]["accountMatched"] == true
        && info["quota"]["ordinaryUsageAllowed"] == true;
    println!(
        "Codex models={} subscriptionConfirmed={matched}",
        cat.models.len()
    );
    if !matched {
        registry.close("user")?;
        return Err("Cannot verify included subscription".into());
    }
    let model = cat
        .models
        .iter()
        .find(|m| m.id.contains("mini"))
        .or_else(|| cat.models.first())
        .ok_or("no model")?;
    let effort = model
        .supported_reasoning_efforts
        .iter()
        .find(|e| e.value == "low")
        .map(|e| e.value.clone())
        .or_else(|| model.default_reasoning_effort.clone());
    let host = crate::native_preview::mac_personal_acp::relay_test_host(&root)?;
    let peer = |v: Value| -> Result<Value> { Ok(host.handle(serde_json::from_value(v)?, |_| {})?) };
    let agent = Antigravity;
    host.handle(Op::Connect { agent }, |_| {})?;
    let created = host.handle(
        Op::NewInProject {
            agent,
            project_id: 1,
        },
        |_| {},
    )?;
    let id = created["createdSessionId"]
        .as_str()
        .ok_or("new session")?
        .to_owned();
    let config = &created["sessions"][0]["config"];
    let gemini = config["models"]
        .as_array()
        .ok_or("catalog")?
        .iter()
        .find_map(|m| m["value"].as_str().filter(|v| v.starts_with("gemini-")))
        .ok_or("No Gemini model")?;
    let selected = peer(json!({"op":"select","agent":"antigravity","id":id,
        "key":config["modelConfigId"].as_str().unwrap_or("model"),"value":gemini}))?;
    let s = &selected["sessions"][0];
    let a = &selected["agents"]["antigravity"];
    assert_eq!(s["model"], gemini);
    println!("Gemini connected model={gemini}, Codex model={}", model.id);
    let db_path = root.join("project.sqlite3");
    let st = Store::open(&db_path)?;
    st.0.execute_batch("INSERT INTO projects VALUES(1,'Relay');
    INSERT INTO sessions VALUES(1,1,'A',NULL); UPDATE selection SET project=1,session=1 WHERE id=1;")?;
    let core = Core {
        control: Default::default(),
        db: Mutex::new(st),
        registry: Arc::new(Mutex::new(registry)),
        cwd: root.join("runtime"),
        data_root: root.clone(),
        updates: crate::updates::test_service(),
    };
    let cmd = |v: Value| -> Result<Value> {
        let st = core.db()?;
        execute(&st, Some(&host), 1, serde_json::from_value(v)?, now_ms()?)
    };
    let mut first = spec("task", "agent", &[]);
    first["goal"] = json!("无工具。计算 sum([17,24])，只返回十进制整数。");
    first["acceptance"] = json!("仅整数");
    first["links"] = json!([]);
    let mut review = spec("review", "agent", &["task"]);
    review["agent"] = json!("antigravity");
    review["role"] = json!("auditor");
    review["links"] = json!([]);
    review["goal"] =
        json!("无工具。独立检查 sum([17,24]) 是否等于前置结果，正确只回复 PASS，否则回复 FAIL。");
    review["acceptance"] = json!("只回复 PASS 或 FAIL");
    let d = cmd(
        json!({"op":"save","definition":graph(vec![first,review,spec("accept","approval",&["review"])]),"prior":null}),
    )?;
    let f = cmd(json!({"op":"control","flow":key(&d),"action":"start"}))?;
    let p = cmd(
        json!({"op":"preview","nodeId":"task","sessionId":"1","flow":key(&f),
        "target":{"model":model.id,"effort":effort,"catalogEpoch":cat.epoch,"runtimeId":cat.runtime_id}}),
    )?;
    let mut gate = Admission::new(&core, binding(&f, "task", &p)?);
    let req = crate::runtime::Request {
        runtime_id: cat.runtime_id.clone(),
        catalog_epoch: cat.epoch,
        session: 1,
        request_id: REQUEST.into(),
        model: model.id.clone(),
        effort,
        prompt: p["prompt"].as_str().ok_or("prompt")?.into(),
    };
    println!("Codex dispatch");
    let sent = core.send_admitted(req, Some(&mut gate));
    gate.finish(
        None,
        sent.as_ref().err().is_some_and(|v| v["notSent"] == true),
    )?;
    if let Err(e) = sent {
        println!("notSent={}, reason={}", e["notSent"], e["reason"]);
        return Err("Codex dispatch failed".into());
    }
    let f = cmd(json!({"op":"read","id":d["id"]}))?;
    let result = f["nodes"][0]["result"]
        .as_str()
        .ok_or("Missing first result")?
        .trim();
    if result != "41" {
        return Err("Unexpected result. Nothing forwarded.".into());
    }
    println!(
        "Codex result=41, text.delta count={}",
        counter.load(Ordering::Relaxed)
    );
    let p = cmd(
        json!({"op":"preview","nodeId":"review","sessionId":id,"flow":key(&f),
        "target":{"model":s["model"],"effort":s["effort"],"catalogEpoch":null,"runtimeId":a["runtime"]}}),
    )?;
    let prompt = p["prompt"].as_str().ok_or("review prompt")?;
    assert!(prompt.contains("41"));
    let mut gate = Admission::new(&core, binding(&f, "review", &p)?);
    let mut kinds = Vec::new();
    let op = serde_json::from_value(json!({"op":"send","agent":"antigravity","id":id,
        "text":prompt,"request":a["next"],"selection":{"model":s["model"],"effort":s["effort"]}}))?;
    println!("Gemini dispatch");
    let reply = host.handle_admitted(op, |e| kinds.push(e["kind"].clone()), Some(&mut gate))?;
    gate.finish(Some(&host), reply["notSent"].is_object())?;
    if reply["notSent"].is_object() {
        println!("Not sent: {}", reply["reason"]);
        return Err("Not sent".into());
    }
    let f = cmd(json!({"op":"read","id":d["id"]}))?;
    println!(
        "Review deltas={} committed={} turns={} approval={}",
        kinds.iter().filter(|k| *k == "delta").count(),
        kinds.iter().any(|k| k == "committed"),
        f["usedAgentTurns"],
        f["nodes"][2]["state"]
    );
    assert_eq!(f["usedAgentTurns"], 2);
    assert_eq!(f["nodes"][2]["state"], "waiting");
    assert_eq!(
        f["nodes"][1]["result"].as_str().map(str::trim),
        Some("PASS")
    );
    host.handle(Op::Disconnect { agent }, |_| {})?;
    host.handle(Op::Connect { agent }, |_| {})?;
    host.handle(Op::Resume { agent, id }, |_| {})?;
    host.handle(Op::Disconnect { agent }, |_| {})?;
    assert!(host.close());
    core.registry.lock().unwrap().close("user")?;
    drop(core);
    let st = Store::open(&db_path)?;
    let reopened = execute(
        &st,
        None,
        1,
        serde_json::from_value(json!({"op":"read","id":d["id"]}))?,
        now_ms()?,
    )?;
    assert_eq!(reopened["nodes"][1]["result"], f["nodes"][1]["result"]);
    assert_eq!(reopened["nodes"][2]["state"], "waiting");
    println!("Review=PASS, resumed, reopened. Human approval remains pending.");
    Ok(())
}
mod dependencies;

pub(crate) fn synthetic_codex_admission(
    core: &Core,
    runtime: &str,
) -> Result<(crate::runtime::Request, Binding)> {
    let mut db = core.db()?;
    *db = fixture()?;
    let definition = graph(vec![
        spec("task", "agent", &[]),
        spec("review", "approval", &["task"]),
    ]);
    let draft = send(
        &db,
        json!({"op":"save","prior":null,"definition":definition}),
        now_ms()?,
    )?;
    let flow = send(
        &db,
        json!({"op":"control","flow":key(&draft),"action":"start"}),
        now_ms()?,
    )?;
    let plan = send(
        &db,
        json!({"op":"preview","flow":key(&flow),"nodeId":"task","sessionId":"1",
        "target":{"runtimeId":runtime,"model":"a","effort":"high","catalogEpoch":1}}),
        now_ms()?,
    )?;
    Ok((
        crate::runtime::Request {
            runtime_id: runtime.into(),
            catalog_epoch: 1,
            session: 1,
            request_id: REQUEST.into(),
            model: "a".into(),
            effort: Some("high".into()),
            prompt: plan["prompt"].as_str().unwrap().into(),
        },
        binding(&flow, "task", &plan)?,
    ))
}
