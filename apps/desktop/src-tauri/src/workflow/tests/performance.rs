//! Exercise realistic SQLite projections without a native client, network,
//! provider credentials or a clock-dependent pass criterion. Run with
//! --release -- --exact --nocapture --test-threads=1 to collect timings.
use super::*;
use std::time::Instant;

fn settled(st: &Store, serial: usize) -> Result<()> {
    let flow = start(st, vec![spec("task", "agent", &[])])?;
    let plan = preview(st, &flow, "task", "1")?;
    let id = format!("58025684-46fb-4297-97a2-{serial:012x}");
    reserve(
        st,
        &binding(&flow, "task", &plan)?,
        &plan,
        "1",
        &id,
        T + 300,
    )?;
    inject(st, 1, &id, plan["prompt"].as_str().unwrap(), Some("41"))?;
    receipt::startup(&st.0, T + 300)?;
    let resumed = control(st, &read(st, &flow)?, "resume")?;
    let accepted = act(st, &resumed, "task", "accept", "41")?;
    assert_eq!(accepted["state"], "done");
    assert_eq!(accepted["nodes"][0]["execution"]["phase"], "accepted");
    Ok(())
}

// Include request decoding and response encoding. Check every response
// against its initial observation outside the measured interval.
fn measure(st: &Store, label: &str, command: Value) -> Result<Value> {
    const N: usize = 50;
    let wire = serde_json::to_vec(&command)?;
    let expected = send(st, command, T + 300)?;
    let reference = serde_json::to_vec(&expected)?;
    let mut samples = [0_u128; N];
    for sample in &mut samples {
        let start = Instant::now();
        let value = execute(st, None, 1, serde_json::from_slice(&wire)?, T + 300)?;
        let bytes = serde_json::to_vec(&value)?;
        *sample = start.elapsed().as_micros();
        assert_eq!(bytes, reference);
    }
    samples.sort_unstable();
    println!(
        "WORKFLOW_SAMPLE {}",
        json!({
            "projection":label, "samples":N, "bytes":reference.len(), "unit":"us",
            "p50":samples[(N*50).div_ceil(100)-1],
            "p95":samples[(N*95).div_ceil(100)-1],
            "max":samples[N-1],
        })
    );
    Ok(expected)
}

#[test]
fn synthetic_projection_is_stable_and_read_only() -> Result<()> {
    let mut temp = tempfile::Builder::new();
    temp.prefix("libravion-projection-");
    let root = if cfg!(target_os = "macos") {
        temp.tempdir_in("/private/tmp")?
    } else {
        temp.tempdir()?
    };
    let db = root.path().join("synthetic.sqlite3");
    let st = Store::open(&db)?;
    st.0.execute_batch(
        "INSERT INTO projects VALUES(1,'Cedar');
        INSERT INTO sessions VALUES(1,1,'A',NULL);
        UPDATE selection SET project=1,session=1 WHERE id=1",
    )?;
    for i in 0..64 {
        settled(&st, i)?;
    }
    drop(st);
    let opened = Instant::now();
    let st = Store::open(&db)?;
    println!("WORKFLOW_REOPEN_US {}", opened.elapsed().as_micros());
    let mut wide = graph(
        (0..32)
            .map(|i| spec(&format!("task{i}"), "agent", &[]))
            .collect(),
    );
    wide["policy"]["parallel"] = json!(4);
    wide["policy"]["maxAgentTurns"] = json!(32);
    let draft = save(&st, wide.clone())?;
    let active = control(&st, &draft, "start")?;
    for _ in 0..2 {
        control(&st, &save(&st, wide.clone())?, "start")?;
    }
    let draft = save(&st, wide)?;
    let before = st.0.total_changes();
    let budget = measure(&st, "budget", json!({"op":"projectBudget"}))?;
    assert_eq!(budget["usedAgentTurns"], 64);
    let list = measure(&st, "list", json!({"op":"list"}))?;
    assert_eq!(list.as_array().unwrap().len(), 68);
    assert_eq!(
        list.as_array()
            .unwrap()
            .iter()
            .filter(|f| f["state"] == "done")
            .count(),
        64
    );
    let queue = measure(&st, "queue", json!({"op":"queue"}))?;
    assert_eq!(queue["unavailable"], 0);
    assert_eq!(queue["items"].as_array().unwrap().len(), 96);
    let ready = measure(&st, "active", json!({"op":"read","id":active["id"]}))?;
    assert_eq!(ready["state"], "active");
    for node in ready["nodes"].as_array().unwrap() {
        let routes = node["routes"].as_array().unwrap();
        // Five products are visible. Only four have a workflow route.
        // A Cursor-compatible history row is not a Grok dispatch credential.
        let mut ids = routes
            .iter()
            .map(|r| r["agent"].as_str().unwrap())
            .collect::<Vec<_>>();
        ids.sort_unstable();
        assert_eq!(
            ids,
            ["antigravity", "codex", "deepseek-harness", "minimax-code"]
        );
        let route = routes.iter().find(|c| c["agent"] == "codex").unwrap();
        assert_eq!(route["accepted"], 32);
        assert_eq!(route["reviewed"], 32);
        assert_eq!(route["active"], 0);
    }
    let fresh = measure(&st, "draft", json!({"op":"read","id":draft["id"]}))?;
    assert_eq!(fresh["state"], "draft");
    let done = measure(&st, "done", json!({"op":"read","id":1}))?;
    assert_eq!(done["state"], "done");
    assert_eq!(st.0.total_changes(), before);
    assert_eq!(
        st.0.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))?,
        "ok"
    );
    Ok(())
}
