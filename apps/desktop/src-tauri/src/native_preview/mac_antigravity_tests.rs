use super::*;

// Darwin can present /var/... or /tmp as aliases of physical directories.
// Only the synthetic fixture resolves its own temporary parent. Production
// must continue rejecting symbolic links in any component of a supplied root.
fn physical_fixture() -> tempfile::TempDir {
    tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap()
}

#[test]
fn linked_fixture_parent_cannot_create_or_claim_an_exit_marker() {
    let temp = physical_fixture();
    let actual = temp.path().join("direct");
    let alias = temp.path().join("link");
    std::fs::create_dir(&actual).unwrap();
    std::os::unix::fs::symlink(&actual, &alias).unwrap();
    assert!(mac_antigravity::mark_start(&alias).is_err());
    assert!(!mac_antigravity::exit_marker_exists(&actual));
    let owner = mac_antigravity::mark_start(&actual).unwrap();
    assert!(mac_antigravity::mark_start(&alias).is_err());
    assert!(mac_antigravity::clear_exit_marker(&actual, &owner));
}

struct Peer {
    host: Host,
    accounts: crate::agent_auth::Host,
    runtime: String,
    root: tempfile::TempDir,
}

impl Peer {
    fn connect(scenario: &str) -> Self {
        let root = physical_fixture();
        let accounts = crate::agent_auth::Host::new(false, false);
        let host = host_at(root.path(), scenario)
            .with_auth_host(accounts.clone())
            .with_prompt_wait_for_test(Duration::from_millis(240));
        let snapshot = ok(&host, json!({"op":"connect","agent":"antigravity"}));
        let state = &snapshot["agents"]["antigravity"];
        assert_eq!(state["connected"], true);
        assert!(state["next"].is_null() && state["catalog"].is_null());
        assert!(!snapshot.to_string().contains("PRIVATE_"));
        let runtime = state["runtime"].as_str().unwrap().to_owned();
        Self {
            host,
            accounts,
            runtime,
            root,
        }
    }

    fn ready(&self, requests: u32) -> Value {
        self.accounts
            .synthetic_agy_subscription(&self.runtime, 1, requests, true);
        ok(
            &self.host,
            json!({"op":"newInProject","agent":"antigravity","projectId":12}),
        )
    }

    fn status(&self) -> Value {
        ok(&self.host, json!({"op":"status"}))
    }
    fn count(&self) -> u64 {
        peer_prompt_count(self.root.path(), "antigravity") as u64
    }
    fn send(&self, state: &Value, text: &str) -> Value {
        json!({"op":"send","agent":"antigravity","id":state["sessions"][0]["id"],
            "request":state["agents"]["antigravity"]["next"],"text":text})
    }
}

impl Drop for Peer {
    fn drop(&mut self) {
        assert!(self.host.close());
    }
}

#[test]
fn strict_hello_rejects_cross_product_wrong_version_and_ambiguous_login() {
    for scenario in [
        "mac-agy-wrong-agent",
        "mac-agy-wrong-version",
        "mac-agy-terminal",
        "mac-agy-duplicate-method",
    ] {
        let root = physical_fixture();
        let host = host_at(root.path(), scenario)
            .with_auth_host(crate::agent_auth::Host::new(false, false));
        assert!(call(&host, json!({"op":"connect","agent":"antigravity"})).is_err());
        let state = ok(&host, json!({"op":"status"}));
        assert_eq!(state["agents"]["antigravity"]["connected"], false);
        assert_eq!(state["reconnectPending"], false);
        assert!(host.close());
    }
}

#[test]
fn auth_capability_login_and_accounts_never_grant_chat_or_api_spending() {
    let absent = Peer::connect("mac-agy-no-status");
    absent
        .accounts
        .synthetic_agy_subscription(&absent.runtime, 1, 1, true);
    assert!(call(&absent.host, json!({"op":"new","agent":"antigravity"})).is_err());
    assert_eq!(
        absent.status()["agents"]["antigravity"]["authState"],
        "unknown"
    );
    let peer = Peer::connect("mac-agy-login");
    assert_eq!(
        peer.status()["agents"]["antigravity"]["authState"],
        "needsLogin"
    );
    {
        // Protocol only, no IPC login admission. The pinned synthetic peer
        // responds locally and never starts a browser or a second process.
        let mut inner = peer.host.inner.lock().unwrap();
        let client = &mut inner.connections.get_mut("antigravity").unwrap().client;
        client.authenticate_personal(WAIT).unwrap();
        assert_eq!(
            client.auth_status(WAIT).unwrap(),
            AcpAuthStatus::Authenticated
        );
    }
    let new = json!({"op":"new","agent":"antigravity"});
    assert!(call(&peer.host, new.clone()).is_err());
    peer.accounts
        .synthetic_agy_subscription("other-runtime", 1, 1, true);
    assert!(call(&peer.host, new.clone()).is_err());
    peer.accounts
        .synthetic_agy_subscription(&peer.runtime, 1, 1, false);
    assert!(call(&peer.host, new).is_err());
    assert!(peer.status()["agents"]["antigravity"]["catalog"].is_null());
    assert_eq!(peer.count(), 0);
}

#[test]
fn native_peer_round_trip_switches_model_streams_denies_tool_and_enforces_budget() {
    let peer = Peer::connect("mac-agy");
    let created = peer.ready(2);
    let id = &created["sessions"][0]["id"];
    assert_eq!(created["sessions"][0]["projectId"], 12);
    assert!(call(
        &peer.host,
        json!({"op":"select","agent":"antigravity","id":id,"key":"mode","value":"auto"})
    )
    .is_err());
    ok(
        &peer.host,
        json!({"op":"select","agent":"antigravity","id":id,"key":"model","value":"gemini-4-carbon"}),
    );
    let state = ok(
        &peer.host,
        json!({"op":"select","agent":"antigravity","id":id,"key":"thought_level","value":"low"}),
    );
    assert_eq!(state["sessions"][0]["model"], "gemini-4-carbon");
    assert_eq!(state["sessions"][0]["effort"], "low");
    let mut events = Vec::new();
    let first = peer.send(&state, "first");
    let reply = peer
        .host
        .handle(parse_for(&peer.host, first.clone()), |event| {
            events.push(event)
        })
        .unwrap();
    assert_eq!(events.iter().filter(|ev| ev["kind"] == "delta").count(), 2);
    assert!(events
        .iter()
        .all(|ev| ev["runtime"] == peer.runtime && ev["request"] == first["request"]));
    assert_eq!(
        reply["sessions"][0]["history"][0]["outcome"]["text"],
        "Agy OK"
    );
    assert!(call(&peer.host, first).is_err());
    let mut frames = Vec::new();
    let second = peer
        .host
        .handle(
            parse_for(&peer.host, peer.send(&reply, "permission")),
            |event| frames.push(event),
        )
        .unwrap();
    assert_eq!(
        frames
            .iter()
            .filter(|f| f["permissionDenied"] == true)
            .count(),
        1
    );
    assert_eq!(frames[1]["kind"], "delta");
    assert_eq!(frames[1]["permissionDenied"], true);
    assert_eq!(frames[1]["payload"], "");
    assert!(frames[1]["message"].is_null());
    assert!(frames
        .iter()
        .enumerate()
        .all(|(i, f)| f["sequence"] == i + 1
            && f["runtime"] == peer.runtime
            && f["request"] == reply["agents"]["antigravity"]["next"]));
    let outcome = &second["sessions"][0]["history"][1]["outcome"];
    assert_eq!(outcome["permissionRequested"], true);
    assert_eq!(outcome["text"], "permission:cancelled");
    assert_eq!(outcome["stopConfirmed"], false);
    assert!(second["agents"]["antigravity"]["next"].is_null());
    let mut over = peer.send(&second, "over-budget");
    over["request"] = json!(format!("{}-3", peer.runtime));
    assert!(call(&peer.host, over).is_err());
    assert!(call(&peer.host, json!({"op":"new","agent":"antigravity"})).is_err());
    assert_eq!(peer.count(), 2);
    assert_eq!(
        second["agents"]["antigravity"]["quota"]["status"],
        "notRead"
    );
    let saved = std::fs::read_to_string(&peer.host.book_path).unwrap();
    assert!(!format!("{events:?}{frames:?}{second}{saved}").contains("PRIVATE_"));
    ok(&peer.host, json!({"op":"disconnect","agent":"antigravity"}));
    assert!(!peer
        .host
        .workspace(PreviewAgent::Antigravity)
        .join("peer-sessions.json")
        .exists());
    assert!(!mac_antigravity::exit_marker_exists(peer.root.path()));
    let history = Host::new(peer.root.path().into());
    let snapshot = ok(&history, json!({"op":"status"}));
    assert_eq!(
        snapshot["sessions"][0]["history"],
        second["sessions"][0]["history"]
    );
    assert_eq!(snapshot["sessions"][0]["open"], false);
    assert!(call(
        &history,
        json!({"op":"resume","agent":"antigravity","id":id})
    )
    .is_err());
    assert!(history.close());
}

#[test]
fn model_choices_discard_private_labels_and_unentitled_alternatives() {
    let peer = Peer::connect("mac-agy-extra-models");
    let state = peer.ready(2);
    let saved = std::fs::read_to_string(&peer.host.book_path).unwrap();
    let exposed = format!("{state}{saved}");
    assert!(!exposed.contains("PRIVATE_"));
    assert!(!exposed.contains("other-billing"));
    assert!(exposed.contains("gemini-4-carbon"));
    let id = &state["sessions"][0]["id"];
    assert!(call(
        &peer.host,
        json!({"op":"select","agent":"antigravity","id":id,
        "key":"model","value":"other-billing"})
    )
    .is_err());
    assert_eq!(peer.count(), 0);
}

#[test]
fn unsafe_permission_modes_and_alternate_routes_are_never_published() {
    for scenario in [
        "mac-agy-auto",
        "mac-agy-duplicate-mode",
        "mac-agy-unknown-billing",
    ] {
        let peer = Peer::connect(scenario);
        peer.accounts
            .synthetic_agy_subscription(&peer.runtime, 1, 2, true);
        assert!(call(&peer.host, json!({"op":"new","agent":"antigravity"})).is_err());
        let s = peer.status();
        assert_eq!(s["agents"]["antigravity"]["blocked"], true);
        assert!(s["agents"]["antigravity"]["catalog"].is_null());
        assert_eq!(s["sessions"], json!([]));
        assert_eq!(peer.count(), 0);
    }
}

#[test]
fn account_epoch_or_provider_signout_revokes_before_submit() {
    for scenario in ["mac-agy", "mac-agy-signout"] {
        let peer = Peer::connect(scenario);
        let state = peer.ready(3);
        if scenario == "mac-agy" {
            peer.accounts
                .synthetic_agy_subscription(&peer.runtime, 2, 3, true);
        }
        let rejected = peer
            .host
            .handle_ipc(parse_for(&peer.host, peer.send(&state, "never")), |_| {})
            .unwrap();
        assert!(rejected["notSent"].is_object());
        let state = peer.status();
        assert_eq!(state["agents"]["antigravity"]["blocked"], true);
        assert!(state["agents"]["antigravity"]["catalog"].is_null());
        assert!(state["agents"]["antigravity"]["next"].is_null());
        assert_eq!(state["sessions"][0]["open"], false);
        assert_eq!(peer.count(), 0);
    }
}

#[test]
fn registration_does_not_freeze_an_expired_or_replaced_entitlement() {
    let peer = Peer::connect("mac-agy");
    let request = peer.send(&peer.ready(1), "never");
    let mut events = Vec::new();
    let result = peer.host.handle(parse_for(&peer.host, request), |event| {
        if event["kind"] == "registered" {
            peer.accounts
                .synthetic_agy_subscription(&peer.runtime, 2, 1, true);
        }
        events.push(event["kind"].clone());
    });
    assert!(result.is_err());
    assert_eq!(events, [json!("registered"), json!("notSent")]);
    assert_eq!(peer.count(), 0);
    assert_eq!(
        peer.status()["sessions"][0]["history"][0]["state"],
        "notSent"
    );
}

#[test]
fn unresolved_launch_retains_owner_across_restarts_until_exit_is_observed() {
    let peer = Peer::connect("mac-agy");
    let key = PreviewAgent::Antigravity.key();
    let _hold_pipe = {
        let mut inner = peer.host.inner.lock().unwrap();
        let Connection {
            job,
            agy_lock,
            client,
            ..
        } = inner.connections.remove(key).unwrap();
        inner
            .unconfirmed_exits
            .insert(key.into(), UnconfirmedExit { job, agy_lock });
        client
    };
    let reopen = host_at(peer.root.path(), "mac-agy").with_auth_host(peer.accounts.clone());
    for host in [&peer.host, &reopen] {
        let agents = host.mac_preview_agents(&host.inner.lock().unwrap());
        assert_eq!(agents[key]["reason"], EXIT_UNKNOWN);
        let state = ok(host, json!({"op":"status"}));
        assert_eq!(state["agents"][key]["blocked"], true);
        assert_eq!(state["agents"][key]["safeToStart"], false);
        assert_eq!(state["reconnectPending"], false);
        assert!(host.active_tasks().iter().any(|t| t == EXIT_UNKNOWN));
        assert!(host.replace_agy_binding(|| panic!("exit unknown")).is_err());
        assert_eq!(
            call(host, json!({"op":"connect","agent":key})).unwrap_err(),
            EXIT_UNKNOWN
        );
    }
    assert!(call(&reopen, json!({"op":"disconnect","agent":key})).is_err());
    assert!(mac_antigravity::exit_marker_exists(peer.root.path()));
    ok(&peer.host, json!({"op":"disconnect","agent":key}));
    assert!(!mac_antigravity::exit_marker_exists(peer.root.path()));
    assert!(reopen.active_tasks().is_empty());
    assert!(reopen.close());
}

#[test]
fn replaced_exit_marker_cannot_be_erased_by_a_stale_owner() {
    let root = physical_fixture();
    let first = mac_antigravity::mark_start(root.path()).unwrap();
    assert!(mac_antigravity::mark_start(root.path()).is_err());
    let path = root
        .path()
        .read_dir()
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    std::fs::rename(&path, root.path().join("previous")).unwrap();
    let second = mac_antigravity::mark_start(root.path()).unwrap();
    assert!(!mac_antigravity::clear_exit_marker(root.path(), &first));
    assert!(mac_antigravity::exit_marker_exists(root.path()));
    assert!(mac_antigravity::clear_exit_marker(root.path(), &second));
}

#[test]
fn account_change_during_idle_does_not_reconnect_or_reuse_old_session() {
    let peer = Peer::connect("mac-agy");
    let first = ok(&peer.host, peer.send(&peer.ready(3), "idle-change"));
    let mut state = peer.status();
    for _ in 0..100 {
        if state["agents"]["antigravity"]["blocked"] == true {
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
        state = peer.status();
    }
    assert_eq!(state["agents"]["antigravity"]["blocked"], true);
    assert!(state["agents"]["antigravity"]["catalog"].is_null());
    assert_eq!(state["agents"]["antigravity"]["authState"], "unknown");
    assert_eq!(state["reconnectPending"], false);
    assert!(call(&peer.host, peer.send(&first, "repeat")).is_err());
    assert_eq!(peer.count(), 1);
}

#[test]
fn explicit_auth_error_is_a_terminal_refusal_not_an_unknown_or_retry() {
    let peer = Peer::connect("mac-agy");
    let request = peer.send(&peer.ready(2), "rpc-failure");
    let result = call(&peer.host, request.clone());
    let status = peer.status();
    let row = &status["sessions"][0];
    assert_eq!(row["locked"], false);
    assert_eq!(row["history"][0]["outcome"]["businessResult"], "refused");
    assert!(!format!("{result:?}{status}").contains("PRIVATE_LOGIN_URL"));
    assert!(call(&peer.host, request).is_err());
    assert_eq!(peer.count(), 1);
    ok(&peer.host, json!({"op":"disconnect","agent":"antigravity"}));
    assert!(peer.host.active_tasks().is_empty());
}

#[test]
fn faults_after_submission_lock_the_turn_and_never_replay_or_leak() {
    for text in [
        "changed",
        "drift",
        "executed",
        "cross-session",
        "crash",
        "billable",
    ] {
        let peer = Peer::connect("mac-agy");
        let request = peer.send(&peer.ready(2), text);
        let mut events = Vec::new();
        let error = peer
            .host
            .handle(parse_for(&peer.host, request.clone()), |ev| events.push(ev))
            .unwrap_err();
        assert!(error.contains("UNKNOWN"), "{text}: {error}");
        let s = peer.status();
        assert_eq!(s["sessions"][0]["locked"], true);
        assert_eq!(s["reconnectPending"], false);
        assert!(!peer.host.active_tasks().is_empty());
        assert!(call(&peer.host, request).is_err());
        assert_eq!(peer.count(), 1);
        let saved = std::fs::read_to_string(&peer.host.book_path).unwrap();
        for secret in ["PRIVATE_", "OTHER_DATA", "UNTRUSTED_LATE_REPLY"] {
            assert!(!format!("{events:?}{s}{saved}{error}").contains(secret));
        }
    }
}

#[test]
fn matching_cancel_and_late_original_terminal_are_distinct_from_exit() {
    let peer = Peer::connect("mac-agy");
    let turn = peer.send(&peer.ready(2), "wait");
    let cancelled = peer.host.handle(parse_for(&peer.host, turn.clone()), |event| {
        if event["kind"] == "registered" {
            let cancel = json!({"op":"cancel","agent":"antigravity","id":turn["id"],"request":turn["request"]});
            let reply = ok(&peer.host, cancel.clone());
            assert_eq!(reply, json!({"queued":true,"stopConfirmed":false}));
            assert!(call(&peer.host, cancel).is_err());
        }
    }).unwrap();
    let outcome = &cancelled["sessions"][0]["history"][0]["outcome"];
    assert_eq!(outcome["businessResult"], "cancelled");
    assert_eq!(outcome["stopConfirmed"], false);
    let late = peer.send(&cancelled, "late");
    assert!(call(&peer.host, late.clone())
        .unwrap_err()
        .contains("UNKNOWN"));
    assert_eq!(peer.status()["sessions"][0]["locked"], true);
    assert!(call(&peer.host, late.clone()).is_err());
    std::thread::sleep(Duration::from_millis(400));
    let result = ok(
        &peer.host,
        json!({"op":"reconcile","agent":"antigravity","id":late["id"],"request":late["request"]}),
    );
    assert_eq!(
        result["sessions"][0]["history"][1]["outcome"]["text"],
        "late OK"
    );
    assert_eq!(peer.count(), 2);
}

#[test]
fn cli_rebinding_cannot_change_an_active_connection_or_reuse_auth_or_quota() {
    let peer = Peer::connect("mac-agy");
    peer.ready(1);
    assert!(peer.host.replace_agy_binding(|| panic!("active")).is_err());
    ok(&peer.host, json!({"op":"disconnect","agent":"antigravity"}));
    let key = "antigravity".to_string();
    {
        let mut inner = peer.host.inner.lock().unwrap();
        inner.quota.insert(key.clone(), json!({"status":"ok"}));
        inner.reconnect_pending.insert(key.clone());
    }
    let hold = peer.accounts.acquire_update_hold().unwrap();
    assert!(peer
        .host
        .replace_agy_binding(|| panic!("updating"))
        .is_err());
    drop(hold);
    peer.host.replace_agy_binding(|| Ok(())).unwrap();
    let state = peer.status();
    assert_eq!(state["reconnectPending"], false);
    assert_eq!(state["agents"][&key]["quota"]["status"], "notRead");
    assert_eq!(state["agents"][&key]["connected"], false);
    assert!(peer
        .accounts
        .check_agy_subscription(
            &peer.runtime,
            None,
            crate::agent_auth::mac_antigravity::Access::Observe
        )
        .is_none());
}
