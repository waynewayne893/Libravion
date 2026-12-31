//! Explicit, single-process readback of an already authorized installation.
//! Never seeds a grant, requests a login, submits a turn or prints an RPC body.
use super::*;

fn check_codex(runtime: &Path) {
    let mut registry = crate::native::Registry::discover();
    let events = crate::events::Events::new(
        format!("onboarding-{:032x}", rand::random::<u128>()), |_| {},
    );
    if let Ok(catalog) = registry.connect(runtime, events) {
        let view = registry.read_account_at(crate::agent_account::now_secs());
        println!(
            "codex handshake=true chatgpt={} models={} quota_matched={} ordinary_allowed={}",
            view["account"]["status"] == "signedIn" && view["account"]["type"] == "chatgpt",
            catalog.models.len(),
            view["quota"]["accountMatched"] == true,
            view["quota"]["ordinaryUsageAllowed"] == true,
        );
    } else {
        println!("codex handshake=false");
    }
    assert!(registry.close("user").is_ok(), "Codex exit unresolved");
}

fn check_acp(root: &Path, personal: &Path, agent: PreviewAgent) -> bool {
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
            "{key} connected={connected} protocol_1={} auth_verified={verified} needs_login={} models={:?} resume={supports} close={} billing_block={}",
            hello["protocolVersion"] == 1,
            row["authState"] == "needsLogin",
            row["catalog"]["models"].as_array().map(Vec::len),
            hello["sessionClose"] == true,
            row["sendBlockedReason"].is_string(),
        );
        // Only create a new empty session in a disposable, non-personal
        // DSH_HOME. Reopen that exact id, never any listed historical session.
        if connected && agent == PreviewAgent::Dsh && supports && row["authState"] != "needsLogin" {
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
    assert_eq!(std::env::var("LIBRAVION_READBACK_SCOPE").as_deref(), Ok("NO_TURNS"));
    let Ok(runtime) = crate::mac_desktop::exclusive_test_login() else {
        panic!("Personal profile busy or B1 consent unavailable. No agents started.");
    };
    let personal = crate::mac_desktop::root().unwrap();
    let dir = tempfile::Builder::new().prefix("native-onboarding-")
        .tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    check_codex(&runtime);
    for agent in ALL_PREVIEW_AGENTS {
        if !check_acp(dir.path(), personal, agent) {
            let _ = dir.keep();
            panic!("Exit unresolved, isolated ownership retained");
        }
    }
}
