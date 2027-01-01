use super::*;

fn route(value: Value) -> Option<Route> {
    serde_json::from_value::<Request>(value).ok()?.route().ok()
}

#[test]
fn observation_and_recovery_are_separate_and_retry_targets_are_host_owned() {
    let Some(Route::Acp(None, status)) = route(json!({"action":{"op":"status"}})) else { panic!() };
    assert!(!acp::needs_admission(&status));
    let recovery = route(json!({"action":{"op":"reconnectLost"}})).unwrap();
    assert!(matches!(recovery, Route::ReconnectLost));
    assert!(recovery.stream_owner().is_none());
    assert!(route(json!({"provider":"deepseek-harness","action":{"op":"reconnectLost"}})).is_none());
    assert!(route(json!({"action":{"op":"reconnectLost","agent":"dsh"}})).is_none());
}

#[test]
fn canonical_product_ids_never_infer_a_transport_or_share_a_login() {
    let names = [
        "codex",
        "deepseek-harness",
        "antigravity",
        "minimax-code",
        "grok-build",
    ];
    for name in names {
        let id = serde_json::from_value::<Provider>(json!(name)).unwrap();
        assert_eq!(json!(id), name);
        let supported = name != "grok-build";
        assert_eq!(
            route(json!({"provider":name,"action":{"op":"startLogin"}})).is_some(),
            supported
        );
        assert_eq!(
            route(json!({"provider":name,"action":{"op":"connect"}})).is_some(),
            supported || (name == "grok-build" && cfg!(target_os = "macos"))
        );
    }
    for alias in ["dsh", "cursor", "cursor-agent", "grok", "Codex", "agent", "unknown"] {
        assert!(route(json!({"provider":alias,"action":{"op":"connect"}})).is_none());
    }
    for invalid in [
        json!({"provider":"codex","action":{"op":"connect","path":"/tmp/cli"}}),
        json!({"provider":"codex","action":{"op":"disconnect"}}),
        json!({"provider":"codex","action":{"op":"readAccount","request":{"op":"read","refreshToken":true}}}),
        json!({"provider":"antigravity","action":{"op":"windowsDsh","request":{"op":"status"}}}),
        json!({"provider":"cursor","action":{"op":"autoStart"}}),
        json!({"provider":"cursor","action":{"op":"new"}}),
        json!({"provider":"cursor","action":{"op":"newInProject","projectId":1}}),
        json!({"provider":"cursor","action":{"op":"resume","id":"legacy"}}),
        json!({"provider":"cursor","action":{"op":"send","turn":{"kind":"acp","id":"s","request":"r","text":"x","selection":{"model":"m"}}}}),
        json!({"provider":"deepseek-harness","action":{"op":"newInProject","projectId":1,"agent":"dsh"}}),
        json!({"provider":"codex","action":{"op":"authStatus"}}),
        json!({"action":{"op":"probe"}}),
        json!({"action":{"op":"send"}}),
        json!({"provider":"codex","action":{"op":"cancel","binding":{"kind":"acp","id":"demo","request":"1"}}}),
    ] {
        assert!(route(invalid).is_none());
    }
}

#[test]
fn scoped_streams_keep_native_evidence_and_separate_admission_from_stopping() {
    let open = route(json!({"provider":"codex","action":{"op":"connect"}})).unwrap();
    assert_eq!(open.stream_owner(), Some(Some(Provider::Codex)));
    let turn = json!({"runtimeId":"runtime","catalogEpoch":4,"session":1,"model":"fixture",
        "requestId":"test","prompt":"offline","effort":null});
    let call = |agent: &str, input: Value| {
        route(json!({"provider":agent,"action":{"op":"send",
        "turn":{"kind":"appServer","input":input}}}))
    };
    assert!(call("antigravity", turn.clone()).is_none());
    let mut invalid = turn.clone();
    invalid["projectId"] = json!(1);
    assert!(call("codex", invalid).is_none());
    let Route::Codex(send) = call("codex", turn).unwrap() else {
        panic!()
    };
    assert!(send.needs_admission());
    let target =
        json!({"runtimeId":"r","sessionId":1,"requestId":"req","threadId":"t","turnId":"turn"});
    let Route::Codex(cancel) = route(json!({"provider":"codex","action":{"op":"cancel",
        "binding":{"kind":"appServer","target":target}}}))
    .unwrap() else {
        panic!()
    };
    assert!(!cancel.needs_admission());
    let Route::Acp(_, cancel) = route(json!({"provider":"deepseek-harness",
        "action":{"op":"cancel","binding":{"kind":"acp","id":"s","request":"req"}}}))
    .unwrap() else {
        panic!()
    };
    assert!(!acp::needs_admission(&cancel));
    let active =
        route(json!({"provider":"deepseek-harness","action":{"op":"resume","id":"s"}})).unwrap();
    assert_eq!(active.stream_owner(), Some(Some(Provider::DeepSeekHarness)));
    let Route::Acp(_, command) = active else {
        panic!()
    };
    assert!(acp::needs_admission(&command));
    let frame =
        json!({"kind":"stop.unknown","version":1,"runtimeId":"r","seq":132,"turnId":"turn"});
    assert_eq!(
        json!(Frame {
            provider: Provider::Codex,
            event: frame.clone()
        }),
        json!({"provider":"codex","event":frame})
    );
}

#[test]
fn local_lifecycle_keeps_required_nullable_project_and_revision_fields() {
    let mut request = json!({"provider":"deepseek-harness","action":{"op":"sessionLifecycle","id":"s",
        "expectedProjectId":null,"projectId":1,"expectedTurns":2,"expectedRevision":3,"action":"move"}});
    assert!(matches!(
        route(request.clone()),
        Some(Route::Acp(
            _,
            native_preview::Request::SessionLifecycle {
                expected_project_id: None,
                project_id: Some(1),
                expected_turns: 2,
                expected_revision: 3,
                ..
            }
        ))
    ));
    request["action"]
        .as_object_mut()
        .unwrap()
        .remove("expectedProjectId");
    assert!(route(request).is_none());
}

#[test]
fn workflow_not_sent_receipt_matches_only_object_or_true() {
    assert!(acp::is_not_sent_receipt(&json!({"notSent": {"agent": "antigravity", "id": "s", "request": "r"}})));
    assert!(acp::is_not_sent_receipt(&json!({"notSent": true})));
    assert!(!acp::is_not_sent_receipt(&json!({"notSent": false})));
    assert!(!acp::is_not_sent_receipt(&json!({"notSent": null})));
    assert!(!acp::is_not_sent_receipt(&json!({"ok": true})));
}

#[test]
fn workflow_acp_route_carries_provider_and_binding() {
    let binding = json!({
        "projectId": 1,
        "flow": {"id": 2, "revision": 3},
        "nodeId": "review",
        "digest": "a".repeat(64)
    });
    let routed = route(json!({
        "provider": "antigravity",
        "action": {
            "op": "send",
            "turn": {
                "kind": "acp",
                "id": "s1",
                "request": "rt-1",
                "text": "check",
                "selection": {"model": "gemini-4-neon", "effort": null}
            },
            "workflow": binding
        }
    }));
    assert!(matches!(
        routed,
        Some(Route::WorkflowAcp(
            Provider::Antigravity,
            native_preview::Request::Send { agent: native_preview::PreviewAgent::Antigravity, .. },
            _
        ))
    ));
}

#[test]
fn grok_uses_the_legacy_ledger_without_aliasing_credentials_or_dispatch() {
    for name in ["cursor", "cursor-agent", "grok-build"] {
        let id: Provider = serde_json::from_value(json!(name)).unwrap();
        assert_eq!(json!(id), name, "historical identity must round-trip");
        assert!(id.auth().is_err());
        assert!(id.acp().is_err(), "no workflow dispatch or receipt borrowing");
        for op in ["probe", "startLogin", "cancelLogin", "quota", "new", "list"] {
            assert!(route(json!({"provider":name,"action":{"op":op}})).is_none());
        }
        for action in [
            json!({"op":"resume","id":"old"}),
            json!({"op":"newInProject","projectId":4}),
            json!({"op":"send","turn":{"kind":"acp","id":"s","request":"r","text":"x","selection":{"model":"m"}}}),
        ] {
            assert!(route(json!({"provider":name,"action":action})).is_none());
        }
        let archive = route(json!({"provider":name,"action":{"op":"sessionLifecycle",
            "id":"local","action":"archive","expectedProjectId":7,"projectId":7,
            "expectedTurns":1,"expectedRevision":0}}));
        assert_eq!(matches!(archive, Some(Route::Acp(Some(Provider::GrokBuild),
            native_preview::Request::SessionLifecycle {
                agent: native_preview::PreviewAgent::CursorAgent, expected_project_id: Some(7), ..
            }))), name == "grok-build");
        let rename = route(json!({"provider":name,"action":{"op":"renameLocalSession","edit":{
            "id":"local","name":"new","expectedTitle":"old",
            "expectedProjectId":7,"expectedTurns":1,"expectedRevision":0}}}));
        assert_eq!(matches!(rename, Some(Route::Acp(Some(Provider::GrokBuild),
            native_preview::Request::RenameLocalSession {
                agent: native_preview::PreviewAgent::CursorAgent, ..
            }))), name == "grok-build");
        let stop = route(json!({"provider":name,"action":{"op":"disconnect"}}));
        if name == "grok-build" {
            assert!(matches!(stop, Some(Route::Acp(Some(Provider::GrokBuild),
                native_preview::Request::Disconnect { agent: native_preview::PreviewAgent::CursorAgent }))));
        } else {
            assert!(stop.is_none());
        }
    }
}

#[test]
fn personal_exit_receipt_has_one_host_no_process_arguments_and_requires_admission() {
    let action = json!({"op":"reconcileExit","ticket":"b".repeat(64)});
    for provider in ["antigravity", "deepseek-harness", "minimax-code", "grok-build"] {
        let r = route(json!({"provider":provider,"action":action}));
        assert_eq!(r.is_some(), cfg!(target_os = "macos"));
        #[cfg(target_os = "macos")]
        {
            let Some(Route::Acp(Some(owner), req)) = r else { panic!() };
            assert_eq!(json!(owner), provider);
            assert!(acp::needs_admission(&req));
            assert!(matches!(req, native_preview::Request::ReconcileExit { .. }));
        }
    }
    for provider in ["codex", "cursor", "cursor-agent"] {
        assert!(route(json!({"provider":provider,"action":action})).is_none());
    }
    assert!(route(json!({"action":action})).is_none());
    for invalid in [
        json!({"ticket":""}), json!({"ticket":"b".repeat(64),"pid":123}),
        json!({"ticket":"b".repeat(64),"path":"/tmp/mock"}),
    ] {
        let mut invalid = invalid;
        invalid["op"] = json!("reconcileExit");
        assert!(route(json!({"provider":"antigravity","action":invalid})).is_none());
    }
}

#[cfg(target_os = "macos")]
#[path = "status_perf.rs"]
mod status_perf;

#[path = "session_checks.rs"]
mod session_checks;

// Exercise the header and drift checks on the Mac test host as well.
#[cfg(not(windows))]
#[path = "windows_image.rs"]
mod windows_image;

#[test]
fn a_late_peer_exit_withholds_only_its_next_request_and_keeps_the_receipt() {
    let ready = json!({
        "connected":true, "blocked":false, "safeToStart":true, "runtime":"live",
        "jobActive":2, "next":"live-next", "hello":{"protocolVersion":1}
    });
    let mut view = json!({"agents":{"dsh":ready,"minimax-code":ready,"antigravity":{
        "connected":false,"jobActive":null,"safeToStart":true,"next":null
    }},"sessions":[{"agent":"dsh","history":[{"state":"unknown","request":"old"}]}]});
    assert_eq!(acp::project_process_state(view.clone()), view);
    for count in [Value::Null, json!(0), json!(-1), json!("1")] {
        let peer = &mut view["agents"]["dsh"];
        peer["jobActive"] = count;
        peer["runtime"] = json!("old");
        peer["next"] = json!("old-next");
        let projected = acp::project_process_state(view.clone());
        let peer = &projected["agents"]["dsh"];
        assert_eq!(peer["blocked"], true);
        assert_eq!(peer["safeToStart"], false);
        assert!(peer["next"].is_null());
        assert_eq!(peer["connected"], true);
        assert_eq!(peer["runtime"], "old");
        assert_eq!(projected["agents"]["minimax-code"], ready);
        assert_eq!(
            projected["agents"]["antigravity"],
            view["agents"]["antigravity"]
        );
        assert_eq!(projected["sessions"], view["sessions"]);
        assert_eq!(acp::project_process_state(projected.clone()), projected);
    }
    view["agents"]["dsh"]["reason"] = json!("existing hold");
    assert_eq!(
        acp::project_process_state(view)["agents"]["dsh"]["reason"],
        "existing hold"
    );
    for receipt in [
        json!({"notSent":{"request":"old"}}),
        json!({"queued":true,"stopConfirmed":false}),
    ] {
        assert_eq!(acp::project_process_state(receipt.clone()), receipt);
    }
}
