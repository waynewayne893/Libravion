//! Readback is message-free. The separate ignored Codex continuity trial
//! requires its own scoped approval. Neither path seeds a grant, requests
//! a login or prints an RPC body.
use super::*;

// Mirror main's selection restore, without opening a store, running a
// migration or falling back to the bundled client on database errors.
fn bindings(runtime: &Path) -> rusqlite::Result<rusqlite::Connection> {
    use rusqlite::{Connection, OpenFlags};
    let path = runtime.with_file_name("workspace.sqlite3");
    Connection::open_with_flags(path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW)
}

fn failure_kind(detail: &str) -> &'static str {
    crate::mac_environment::status::codex_connection::failure(detail).0
}

// An ordinary-usage bit can coexist with a reached cap in a different
// bucket. Keep the raw bit visible, but report that conflict separately.
fn matching_subscription(view: &Value, epoch: u64) -> Option<u64> {
    let quota = &view["quota"];
    if view["connection"] != "connected"
        || view["catalogEpoch"] != epoch
        || view["account"]["status"] != "signedIn"
        || view["account"]["type"] != "chatgpt"
        || quota["status"] != "ok"
        || quota["accountMatched"] != true
        || quota["ordinaryUsageAllowed"] != true
        || !matches!(quota.get("spendControlReached"), Some(Value::Null | Value::Bool(false)))
    {
        return None;
    }
    view["accountRevision"].as_u64().filter(|id| *id != 0)
}

#[test]
fn current_account_projection_needs_both_included_usage_and_unreached_caps() {
    let view = json!({
        "connection":"connected", "catalogEpoch":9, "accountRevision":7,
        "account":{"type":"chatgpt", "status":"signedIn"},
        "quota":{"status":"ok","accountMatched":true,"ordinaryUsageAllowed":true,"spendControlReached":null}
    });
    assert_eq!(matching_subscription(&view, 9), Some(7));
    assert_eq!(matching_subscription(&view, 8), None);
    for (key, value) in [
        ("/accountRevision", json!(0)),
        ("/connection", json!("disconnected")),
        ("/account/status", json!("signedOut")),
        ("/account/type", json!("apiKey")),
        ("/quota/status", json!("notRead")),
        ("/quota/accountMatched", json!(false)),
        ("/quota/ordinaryUsageAllowed", json!("true")),
        ("/quota/spendControlReached", json!(true)),
        ("/quota/spendControlReached", json!("false")),
    ] {
        let mut changed = view.clone();
        *changed.pointer_mut(key).unwrap() = value;
        assert_eq!(matching_subscription(&changed, 9), None, "{key}");
    }
    let mut incomplete = view;
    incomplete["quota"].as_object_mut().unwrap().remove("spendControlReached");
    assert_eq!(matching_subscription(&incomplete, 9), None);
}

fn restore_codex(runtime: &Path) -> Result<&'static str, &'static str> {
    use crate::native::chat::Selection;
    let db = bindings(runtime).map_err(|_| "binding_database")?;
    crate::mac_desktop::restore_selection(&db).map_err(|_| "invalid_binding")?;
    match crate::mac_desktop::selection() {
        Selection::Bundled => Ok("bundled"),
        Selection::Bound { .. } => Ok("bound"),
        _ => Err("invalid_binding"),
    }
}

fn check_codex(runtime: &Path) {
    let source = match restore_codex(runtime) {
        Ok(source) => source,
        Err(reason) => {
            println!("codex handshake=false reason={reason}");
            return;
        }
    };
    let mut registry = crate::native::Registry::discover();
    let pinned = registry.codex.is_some() && registry.mac_pin.is_some();
    println!("codex binding={source} pinned={pinned}");
    let events = crate::events::Events::new(
        format!("onboarding-{:032x}", rand::random::<u128>()), |_| {},
    );
    let opened = registry.connect(runtime, events);
    if let Ok(catalog) = opened {
        let view = registry.read_account_at(crate::agent_account::now_secs());
        println!(
            "codex handshake=true chatgpt={} models={} quota_matched={} ordinary_allowed={} current_and_uncapped={}",
            view["account"]["status"] == "signedIn" && view["account"]["type"] == "chatgpt",
            catalog.models.len(),
            view["quota"]["accountMatched"] == true,
            view["quota"]["ordinaryUsageAllowed"] == true,
            matching_subscription(&view, catalog.epoch).is_some(),
        );
    } else if let Err(error) = opened {
        let reason = if !pinned { "runtime_identity" } else { failure_kind(&error.to_string()) };
        println!("codex handshake=false reason={reason}");
    }
    assert!(registry.close("user").is_ok(), "Codex exit unresolved");
}

fn check_acp(root: &Path, personal: &Path, agent: PreviewAgent, empty_session: bool) -> bool {
    let key = agent.key();
    let installed = personal.join("workspace-v1/native-preview");
    let Some(grant) = mac_personal_acp::opted_in_entry(personal, agent) else {
        println!("{key} no_grant");
        return true;
    };
    if grant.mode != "isolated" || agent == PreviewAgent::Antigravity {
        println!("{key} deferred_personal_confirmation");
        return true;
    }
    if mac_personal_acp::marker_exists(&installed, agent)
        || mac_personal_acp::marker_exists(&personal.join("mac-personal-acp"), agent)
    {
        println!("{key} previous_owner_unresolved");
        return true;
    }
    let host = Host::new(root.join(key));
    if !host.has_verified_mac_personal_opt_in(agent) {
        println!("{key} runtime_not_verified");
        return true;
    }
    let call = |req| host.handle_ipc(req, |_| {});
    if let Ok(view) = call(Request::Connect { agent }) {
        let row = &view["agents"][key];
        let hello = &row["hello"];
        let supports = hello["sessionResume"] == true || hello["loadSession"] == true;
        let connected = row["connected"] == true && row["blocked"] == false;
        let verified = row["authState"] == "verified";
        println!(
            "{key} connected={connected} protocol_1={} probe_verified={verified} needs_login={} models={:?} advertises_load_or_resume={supports} close={} billing_block={}",
            hello["protocolVersion"] == 1,
            row["authState"] == "needsLogin",
            row["catalog"]["models"].as_array().map(Vec::len),
            hello["sessionClose"] == true,
            row["sendBlockedReason"].is_string(),
        );
        if agent == PreviewAgent::Dsh && connected {
            // Count the unprojected session/new evidence in memory. Do not
            // print model labels, selectors, peer errors or session ids.
            if let Ok(inner) = host.inner.lock() {
                if let Some(catalog) = inner.connections.get(key).and_then(|c| c.catalog.as_ref()) {
                    let (total, account, selector, label) =
                        crate::provider_driver::dsh_catalog::evidence_counts(catalog);
                    println!("dsh total={total} account={account} selector={selector} label={label}");
                }
            }
        }
        // Only create a new empty session in a disposable, non-personal
        // DSH_HOME. Reopen that exact id, never any listed historical session.
        if empty_session && connected && agent == PreviewAgent::Dsh && supports && row["authState"] != "needsLogin" {
            if let Some(id) = call(Request::New { agent }).ok()
                .and_then(|v| v["createdSessionId"].as_str().map(str::to_owned))
            {
                let restored = call(Request::Disconnect { agent }).is_ok()
                    && call(Request::Connect { agent }).is_ok()
                    && call(Request::Resume { agent, id: id.clone() }).is_ok_and(|s| {
                        s["sessions"].as_array().is_some_and(|rows| rows.iter().any(|r|
                            r["id"] == id && r["open"] == true &&
                            r["history"].as_array().is_some_and(Vec::is_empty)))
                    });
                println!("{key} empty_session=true resumed={restored}");
            } else {
                println!("{key} empty_session=false");
            }
        }
    } else {
        println!("{key} handshake=false");
    }
    let _ = call(Request::Disconnect { agent });
    host.close() && !mac_personal_acp::marker_exists(&host.root, agent)
}

#[test]
#[ignore = "authorized Mac Personal readback only, no turns, exclusive installed profile"]
fn native_onboarding_readback() {
    let agents = match std::env::var("LIBRAVION_READBACK_SCOPE").as_deref() {
        Ok("CODEX_ONLY_NO_TURNS") => &[][..],
        Ok("CODEX_DSH_ONLY_NO_TURNS") => &[PreviewAgent::Dsh][..],
        Ok("NO_TURNS") => &ALL_PREVIEW_AGENTS[..],
        _ => panic!("Explicit no-message scope required"),
    };
    let Ok(runtime) = crate::mac_desktop::exclusive_test_login() else {
        panic!("Personal profile busy or B1 consent unavailable. No agents started.");
    };
    let personal = crate::mac_desktop::root().unwrap();
    let dir = tempfile::Builder::new().prefix("native-onboarding-")
        .tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    check_codex(&runtime);
    for &agent in agents {
        if !check_acp(dir.path(), personal, agent, agents.len() == ALL_PREVIEW_AGENTS.len()) {
            let _ = dir.keep();
            panic!("Exit unresolved, isolated ownership retained");
        }
    }
}

#[test]
fn probe_uses_read_only_selection_and_never_falls_back_on_unreadable_bindings() {
    use crate::native::chat::Selection;
    let tmp = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let runtime = tmp.path().join("runtime");
    let path = tmp.path().join("workspace.sqlite3");
    assert!(bindings(&runtime).is_err());
    assert!(!path.exists());
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("CREATE TABLE local_cli_bindings(agent,path,version,fingerprint)").unwrap();
    let ro = bindings(&runtime).unwrap();
    assert_eq!(Selection::restore(&ro), Selection::Bundled);
    assert!(ro.execute_batch("DROP TABLE local_cli_bindings").is_err());
    db.execute_batch("INSERT INTO local_cli_bindings VALUES('codex','private','unknown','invalid')").unwrap();
    assert_eq!(Selection::restore(&ro), Selection::Invalid);
    let linked = tmp.path().join("link");
    std::os::unix::fs::symlink(tmp.path(), &linked).unwrap();
    assert!(bindings(&linked.join("runtime")).is_err());
    assert_eq!(failure_kind("PRIVATE/PATH secret"), "unclassified");
    assert_eq!(failure_kind("PRIVATE/PATH 生效配置"), "config");
}

fn isolated_store(db: &Path) -> crate::Store {
    assert!(!db.exists());
    let store = crate::Store::open(db).expect("fresh store");
    store.0.execute_batch(
        "INSERT INTO projects VALUES(1,'Isolated');
         INSERT INTO sessions VALUES(1,1,'Continuity',NULL);
         UPDATE selection SET project=1,session=1 WHERE id=1;"
    ).unwrap();
    store
}

#[test]
fn trial_uses_a_blank_project_and_never_reopens_a_previous_run_for_sending() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("trial.sqlite3");
    let store = isolated_store(&path);
    assert_eq!(store.unsettled_turn_count().unwrap(), 0);
    assert!(store.thread(1).unwrap().is_none());
    assert!(store.last_turn(1).unwrap().is_none());
    assert!(store.project_folder(1).unwrap().is_none());
    assert!(store.verify_owner().is_ok());
    drop(store);
    assert_eq!(crate::Store::open(&path).unwrap().unsettled_turn_count().unwrap(), 0);
}

// Separate opt-in: the readback scopes above must never reach a model.
// No provider text, account id, native id, process argument or error body
// leaves the test. A failed reservation is never retried, even if notSent.
#[test]
#[ignore = "separate Human approval for up to two included Codex B1 turns, exclusive installed profile"]
fn codex_subscription_continuity() {
    use crate::{events::Events, native::Registry, Core, Store};
    use std::sync::{Arc, Mutex};

    assert!(std::env::var_os("LIBRAVION_READBACK_SCOPE").is_none());
    assert!(
        std::env::var("LIBRAVION_CODEX_TRIAL").as_deref()
            == Ok("TWO CODEX B1 SUBSCRIPTION TURNS NO CREDITS")
    );
    let root = std::env::temp_dir()
        .canonicalize()
        .unwrap()
        .join("track-d-codex-once");
    // Caller supplies a fresh private TMPDIR. Reusing this run cannot send again.
    use std::os::unix::fs::DirBuilderExt;
    assert!(std::fs::DirBuilder::new().mode(0o700).create(&root).is_ok());
    let mut ledger = tempfile::Builder::new().prefix("isolated-").tempdir_in(&root).unwrap();
    ledger.disable_cleanup(true);
    let private = ledger.path().to_path_buf();
    let db = private.join("trial.sqlite3");
    let store = isolated_store(&db);
    let Ok(runtime) = crate::mac_desktop::exclusive_test_login() else {
        panic!("profile busy or B1 consent unavailable");
    };
    assert!(restore_codex(&runtime).is_ok());
    let registry = Registry::discover();
    assert!(registry.codex.is_some() && registry.mac_pin.is_some());
    let core = Core {
        control: Default::default(),
        db: Mutex::new(store),
        registry: Arc::new(Mutex::new(registry)),
        cwd: private.join("workspace-v1/runtime"),
        data_root: private.clone(),
        updates: crate::updates::test_service(),
    };
    let _guard = core
        .updates
        .begin_agent_operation()
        .expect("update interlock");
    let counts = Arc::new(Mutex::new([0usize; 5]));
    let observed = Arc::clone(&counts);
    let events = Events::new(
        format!("isolated-{:032x}", rand::random::<u128>()),
        move |v| {
            let kinds = [
                "thread.started",
                "thread.resumed",
                "turn.started",
                "turn.completed",
                "text.delta",
            ];
            if let Some(index) = kinds.iter().position(|&kind| v["kind"] == kind) {
                observed.lock().unwrap()[index] += 1;
            }
        },
    );
    let result = (|| -> Result<String, &'static str> {
        let cat = core
            .registry
            .lock()
            .unwrap()
            .connect(&runtime, events)
            .map_err(|e| failure_kind(&e.to_string()))?;
        let (model, effort) = cat
            .models
            .iter()
            .filter(|m| m.model.starts_with("gpt-") && !m.model.contains("-pro"))
            .filter_map(|model| {
                let effort = model
                    .supported_reasoning_efforts
                    .iter()
                    .find(|e| e.value == "low")
                    .map(|e| e.value.as_str())
                    .or(model.default_reasoning_effort.as_deref());
                let valid =
                    crate::native::validate_effort_for_model(&cat.models, &model.model, effort)
                        .ok()?;
                Some((model.model.clone(), valid))
            })
            .min_by_key(|(m, _)| !m.contains("mini"))
            .ok_or("no catalog model")?;
        let mut identity = None;
        let mut thread = None;
        for (i, (prompt, answer)) in [
            ("No tools. What is 17 + 24? Reply with digits only.", "41"),
            (
                "No tools. Add 1 to the last answer. Reply with digits only.",
                "42",
            ),
        ]
        .into_iter()
        .enumerate()
        {
            let view = core
                .registry
                .lock()
                .unwrap()
                .read_account_at(crate::agent_account::now_secs());
            let current = matching_subscription(&view, cat.epoch);
            println!(
                "preflight={} chatgpt={} quota_matched={} ordinary={} capped={} revision_available={} current={}",
                i + 1,
                view["account"]["status"] == "signedIn" && view["account"]["type"] == "chatgpt",
                view["quota"]["accountMatched"] == true,
                view["quota"]["ordinaryUsageAllowed"] == true,
                view["quota"]["spendControlReached"] == true,
                view["accountRevision"].is_u64(),
                current.is_some(),
            );
            let current = current.ok_or("subscription not verified")?;
            if *identity.get_or_insert(current) != current {
                return Err("account changed");
            }
            let seq = format!("{:032x}", rand::random::<u128>());
            let request_id = format!(
                "{}-{}-{}-{}-{}",
                &seq[..8],
                &seq[8..12],
                &seq[12..16],
                &seq[16..20],
                &seq[20..]
            );
            let before = counts.lock().unwrap()[4];
            core.send_checked(crate::runtime::Request {
                runtime_id: cat.runtime_id.clone(),
                catalog_epoch: cat.epoch,
                request_id: request_id.clone(),
                session: 1,
                model: model.clone(),
                effort: effort.clone(),
                prompt: prompt.into(),
            })
            .map_err(|e| {
                if e["notSent"] != true {
                    return "unknown, preserve trial";
                }
                match e["reason"].as_str() {
                    Some("login") => "not sent, login",
                    Some("quota") => "not sent, quota",
                    Some("model") => "not sent, model",
                    Some("expiredThread") => "not sent, expired thread",
                    _ => "not sent, preflight",
                }
            })?;
            let s = core.db().map_err(|_| "store unavailable")?;
            let id = s
                .thread(1)
                .ok()
                .flatten()
                .ok_or("thread missing or unsettled")?;
            if id.is_empty() || thread.get_or_insert_with(|| id.clone()) != &id {
                return Err("thread changed");
            }
            let reply: String = s.0.query_row(
                "SELECT reply FROM turns WHERE request_id=? AND session=1 AND state='completed' AND native_id IS NOT NULL",
                [&request_id], |r| r.get(0)).map_err(|_| "missing completion")?;
            let [new, resumed, started, completed, deltas] = *counts.lock().unwrap();
            if (new, resumed, started, completed) != (1, i, i + 1, i + 1)
                || reply.trim() != answer
                || deltas <= before
            {
                return Err("incomplete stream, answer or receipt");
            }
            println!(
                "turns={} completed=true stream=true result_matched=true",
                i + 1
            );
        }
        thread.ok_or("missing thread")
    })();
    let closed = core.registry.lock().unwrap().close("user").is_ok();
    println!("exit_confirmed={closed}");
    assert!(closed);
    let thread = result.expect("stop here, never replay");
    drop(core);
    let reopened = Store::open(&db).expect("reopen local trial");
    assert!(reopened.thread(1).ok().flatten() == Some(thread));
    assert_eq!(reopened.unsettled_turn_count().unwrap(), 0);
    let rows: usize = reopened
        .0
        .query_row(
            "SELECT count(DISTINCT native_id) FROM turns WHERE state='completed'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(rows, 2);
    drop(reopened);
    // Only fully settled runs discard the temporary ledger. On any error
    // the one-use directory remains private and is never a replay source.
    assert_eq!(private.canonicalize().unwrap().parent(), Some(root.as_path()));
    ledger.close().unwrap();
    println!("same_live_thread=true local_reopen=2 cold_native_resume=not_tested");
}
