//! Explicit, single-process readback of an already authorized installation.
//! Never seeds a grant, requests a login, submits a turn or prints an RPC body.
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
    for (pattern, category) in [
        ("子进程组", "exit"), ("进程组归属", "ownership"),
        ("专属目录", "home"), ("工作目录", "workspace"),
        ("签名", "identity"), ("文件已变化", "drift"),
        ("initialize", "initialize"), ("生效配置", "config"),
        ("config/", "config"), ("keyring", "keyring"),
        ("模型目录", "catalog"), ("model/list", "catalog"),
        ("account/", "account"), ("账号", "account"), ("账户", "account"),
        ("超时", "timeout"), ("权限", "permission"),
    ] {
        if detail.contains(pattern) { return category; }
    }
    "unclassified"
}

fn check_codex(runtime: &Path) {
    use crate::native::chat::Selection;
    let Ok(db) = bindings(runtime) else {
        println!("codex handshake=false reason=binding_database");
        return;
    };
    let restored = crate::mac_desktop::restore_selection(&db).is_ok();
    drop(db);
    let source = match crate::mac_desktop::selection() {
        Selection::Bundled if restored => "bundled",
        Selection::Bound { .. } if restored => "bound",
        _ => {
            println!("codex handshake=false reason=invalid_binding");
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
            "codex handshake=true chatgpt={} models={} quota_matched={} ordinary_allowed={}",
            view["account"]["status"] == "signedIn" && view["account"]["type"] == "chatgpt",
            catalog.models.len(),
            view["quota"]["accountMatched"] == true,
            view["quota"]["ordinaryUsageAllowed"] == true,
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
    let limited = match std::env::var("LIBRAVION_READBACK_SCOPE").as_deref() {
        Ok("CODEX_DSH_ONLY_NO_TURNS") => true,
        Ok("NO_TURNS") => false,
        _ => panic!("Explicit no-message scope required"),
    };
    let Ok(runtime) = crate::mac_desktop::exclusive_test_login() else {
        panic!("Personal profile busy or B1 consent unavailable. No agents started.");
    };
    let personal = crate::mac_desktop::root().unwrap();
    let dir = tempfile::Builder::new().prefix("native-onboarding-")
        .tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    check_codex(&runtime);
    for agent in ALL_PREVIEW_AGENTS {
        if limited && agent != PreviewAgent::Dsh { continue; }
        if !check_acp(dir.path(), personal, agent, !limited) {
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
