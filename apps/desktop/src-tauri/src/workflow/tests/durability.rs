//! Faults at the durable host boundary. No user profiles or provider processes.
use super::*;
use std::{
    fs,
    path::PathBuf,
    process::Command as Child,
    sync::{Barrier, Mutex},
};

fn command(st: &Store, value: Value) -> Result<Value> {
    send(st, value, now_ms()?)
}

fn prepare_three(st: &Store) -> Result<()> {
    st.0.execute_batch(
        "INSERT INTO projects VALUES(1,'Cedar');
        INSERT INTO sessions VALUES(1,1,'A',NULL),(2,1,'B',NULL),(3,1,'C',NULL);
        UPDATE selection SET project=1,session=1 WHERE id=1",
    )?;
    let mut def = graph(vec![
        spec("first", "agent", &[]),
        spec("second", "agent", &[]),
        spec("unused", "agent", &[]),
    ]);
    def["policy"]["parallel"] = json!(3);
    let budget = command(st, json!({"op":"projectBudget"}))?;
    command(
        st,
        json!({"op":"setBudget","stamp":budget["stamp"],
        "change":{"kind":"limit","maxAgentTurns":3,"parallel":3}}),
    )?;
    let draft = command(st, json!({"op":"save","definition":def}))?;
    let mut flow = command(
        st,
        json!({"op":"control","action":"start","flow":key(&draft)}),
    )?;
    for (node, session, request, reply) in [
        ("first", "1", REQUEST, Some("41")),
        ("second", "2", OTHER, None),
        ("unused", "3", "unused", None),
    ] {
        let plan = command(
            st,
            json!({"op":"preview","flow":key(&flow),"nodeId":node,
            "sessionId":session,"target":{"runtimeId":"run","catalogEpoch":7,"model":"offline","effort":null}}),
        )?;
        if node == "unused" {
            break;
        }
        reserve(
            st,
            &binding(&flow, node, &plan)?,
            &plan,
            session,
            request,
            now_ms()?,
        )?;
        inject_at(
            st,
            session.parse()?,
            request,
            plan["prompt"].as_str().unwrap(),
            reply,
            now_ms()?,
        )?;
        flow = command(st, json!({"op":"read","id":1}))?;
    }
    assert_eq!(flow["projectBudget"]["usedAgentTurns"], 2);
    assert_eq!(flow["projectBudget"]["outstanding"], 2);
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM workflow_previews", [], |r| r
            .get::<_, i64>(0))?,
        1
    );
    Ok(())
}

fn scratch_parent() -> Result<PathBuf> {
    let dir = if cfg!(target_os = "macos") {
        PathBuf::from("/private/tmp")
    } else {
        std::env::temp_dir()
    };
    Ok(dir.canonicalize()?)
}

#[test]
fn abrupt_exit_rolls_back_uncommitted_receipts_and_retains_the_unknown_attempt() -> Result<()> {
    const FLAG: &str = "LIBRAVION_ISOLATED_LEDGER_EXIT";
    const CASE: &str = "workflow::tests::durability::abrupt_exit_rolls_back_uncommitted_receipts_and_retains_the_unknown_attempt";
    const PREFIX: &str = "libravion-ledger-exit-";
    const FILE: &str = "isolated.sqlite3";
    if let Some(child) = std::env::var_os(FLAG) {
        let root = std::env::current_dir()?.canonicalize()?;
        // Never open a caller-supplied database. Only create a new file in
        // an otherwise empty, dedicated temporary directory.
        if root.parent() != Some(scratch_parent()?.as_path())
            || root.file_name() != Some(child.as_os_str())
            || !child.to_string_lossy().starts_with(PREFIX)
            || root.read_dir()?.next().is_some()
        {
            return Err("Invalid disposable ledger directory".into());
        }
        let path = root.join(FILE);
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)?;
        let st = Store::open(&path)?;
        prepare_three(&st)?;
        st.0.execute_batch("PRAGMA cache_size=2; BEGIN IMMEDIATE;
            UPDATE turns SET reply='uncommitted',native_id='unfinished',state='completed' WHERE session=2;
            UPDATE workflow_attempts SET outcome='done',settled=started WHERE session='2';
            UPDATE workflow_execution_v1 SET runtime='uncommitted';
            UPDATE workflows SET name='uncommitted' WHERE id=1;")?;
        assert!(!st.0.is_autocommit());
        // Only this nested test binary exits. Deliberately skip Drop,
        // ROLLBACK and all orderly shutdown / reconciliation hooks.
        std::process::exit(73);
    }
    let root = tempfile::Builder::new()
        .prefix(PREFIX)
        .tempdir_in(scratch_parent()?)?;
    let path = root.path().join(FILE);
    let output = Child::new(std::env::current_exe()?)
        .args(["--exact", CASE, "--test-threads=1", "--nocapture"])
        .env(FLAG, root.path().file_name().unwrap())
        .env("LIBRAVION_GUI_NO_PROVIDER", "1")
        .current_dir(root.path())
        .output()?;
    assert_eq!(
        output.status.code(),
        Some(73),
        "{} {}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(path.is_file() && path.canonicalize()?.parent() == Some(root.path()));
    let st = Store::open(&path)?;
    let read = |st: &Store| command(st, json!({"op":"read","id":1}));
    let current = read(&st)?;
    assert_eq!(current["state"], "unknown");
    assert_eq!(current["nodes"][0]["state"], "submitted");
    assert_eq!(current["nodes"][0]["result"], "41");
    assert_eq!(current["nodes"][1]["state"], "unknown");
    assert_eq!(current["nodes"][1]["execution"]["phase"], "unknown");
    assert_eq!(current["nodes"][1]["allowed"], json!(["reconcile"]));
    assert!(!current.to_string().contains("uncommitted"));
    assert_eq!(current["projectBudget"]["usedAgentTurns"], 2);
    assert_eq!(current["projectBudget"]["outstanding"], 1);
    assert_eq!(current["projectBudget"]["unknown"], 1);
    assert_eq!(current["nodes"][2]["attempt"], 0);
    assert!(ledger::session_clear(&st.0, "codex", "2").is_err());
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM workflow_previews", [], |r| r
            .get::<_, i64>(0))?,
        0
    );
    assert!(command(
        &st,
        json!({"op":"control","flow":key(&current),"action":"resume"})
    )
    .is_err());
    drop(st);
    let st = Store::open(&path)?;
    assert_eq!(read(&st)?, current);
    st.0.execute("UPDATE turns SET reply='matched',native_id='resolved',state='completed' WHERE request_id=?", [OTHER])?;
    let resolved = command(
        &st,
        json!({"op":"node","flow":key(&current),"nodeId":"second",
        "action":"reconcile","text":"","evidence":[],"agent":null}),
    )?;
    assert_eq!(resolved["state"], "paused");
    assert_eq!(resolved["nodes"][1]["state"], "submitted");
    assert_eq!(resolved["nodes"][1]["result"], "matched");
    assert_eq!(resolved["projectBudget"]["outstanding"], 0);
    assert_eq!(resolved["usedAgentTurns"], 2);
    assert_eq!(
        st.0.query_row("SELECT count(*) FROM turns", [], |r| r.get::<_, i64>(0))?,
        2
    );
    assert_eq!(
        st.0.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))?,
        "ok"
    );
    drop(st);
    root.close()?;
    Ok(())
}

#[test]
fn concurrent_requests_share_the_host_lock_without_double_spending() -> Result<()> {
    // Use the host's single-owner pattern. This test never opens a second
    // database connection or weakens the EXCLUSIVE workspace lock.
    for scenario in [
        "same-preview",
        "same-session",
        "same-request",
        "last-turn",
        "independent",
    ] {
        let st = fixture()?;
        if scenario == "last-turn" {
            let current = send(&st, json!({"op":"projectBudget"}), T)?;
            send(
                &st,
                json!({"op":"setBudget","stamp":current["stamp"],
                "change":{"kind":"limit","maxAgentTurns":1,"parallel":2}}),
                T,
            )?;
        }
        let first = start(&st, vec![spec("task", "agent", &[])])?;
        let a = preview(&st, &first, "task", "1")?;
        let sid = if matches!(scenario, "same-session" | "same-preview") {
            "1"
        } else {
            "2"
        };
        let req = if scenario == "same-request" {
            REQUEST
        } else {
            OTHER
        };
        let (second, b) = if scenario == "same-preview" {
            (first.clone(), a.clone())
        } else {
            let f = start(&st, vec![spec("task", "agent", &[])])?;
            let p = preview(&st, &f, "task", sid)?;
            (f, p)
        };
        let shared = Mutex::new(st);
        let ready = Barrier::new(2);
        let attempt = |binding: Binding, plan: &Value, session: &str, request: &str| {
            ready.wait();
            let db = shared.lock().unwrap();
            reserve(&db, &binding, plan, session, request, T + 300).ok()
        };
        let left = binding(&first, "task", &a)?;
        let right = binding(&second, "task", &b)?;
        let winners = std::thread::scope(|scope| {
            let other = scope.spawn(|| attempt(right, &b, sid, req));
            [attempt(left, &a, "1", REQUEST), other.join().unwrap()]
        });
        let st = shared.into_inner().unwrap();
        let expected = if scenario == "independent" { 2 } else { 1 };
        assert_eq!(winners.iter().flatten().count(), expected, "{scenario}");
        for t in winners.into_iter().flatten() {
            t.active(&st, T + 301)?;
        }
        let budget = send(&st, json!({"op":"projectBudget"}), T + 301)?;
        assert_eq!(budget["usedAgentTurns"], expected, "{scenario}");
        assert_eq!(budget["outstanding"], expected, "{scenario}");
        assert_eq!(budget["unknown"], 0);
        let (attempts, observations, native):(usize,usize,usize)=st.0.query_row(
            "SELECT (SELECT count(*) FROM workflow_attempts),(SELECT count(*) FROM workflow_execution_v1),
             (SELECT count(*) FROM turns)", [],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
        assert_eq!(
            (attempts, observations, native),
            (expected, expected, 0),
            "{scenario}"
        );
    }
    Ok(())
}
