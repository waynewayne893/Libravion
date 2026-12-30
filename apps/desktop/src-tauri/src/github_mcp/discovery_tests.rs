//! Scripted peer at the actual dispatch boundary. No HTTP, shell or credentials.
use super::*;
use std::cell::{Cell, RefCell};

fn init() -> Value {
    json!({"protocolVersion":"2025-06-18","capabilities":{"tools":{}},
           "serverInfo":{"name":"fixture","version":"1"}})
}
fn tool(key: &str) -> Value {
    json!({"name":key,"inputSchema":{"type":"object"},
           "annotations":{"readOnlyHint":true},"description":"private fixture"})
}
fn reply(id: &Value, value: Value) -> McpHttpReply {
    let messages = if id.is_null() {
        vec![]
    } else {
        vec![json!({"id":id,"jsonrpc":"2.0","result":value})]
    };
    McpHttpReply {
        session_id: Some("private-session".into()),
        messages,
    }
}

fn sample(tool: &str) -> AuthorizedCall {
    let mut store = super::tests::store();
    super::tests::enable(&mut store, 1, "acme/demo");
    authorize_call(&store, &super::tests::request(1, "acme/demo", tool)).unwrap()
}

#[test]
fn every_allowed_read_discovers_the_named_tool_then_sends_exactly_one_canonical_call() {
    for name in [
        ISSUE_LIST_TOOL,
        PULL_REQUEST_LIST_TOOL,
        REPOSITORY_SEARCH_TOOL,
        BRANCH_LIST_TOOL,
        COMMIT_LIST_TOOL,
    ] {
        let call = sample(name);
        let mut methods = Vec::new();
        let (payload, proof) = discovery::dispatch(&call, &|| Ok(()), |body, sid, version| {
            let method = body["method"].as_str().unwrap();
            methods.push(method.to_owned());
            if method == "initialize" {
                assert_eq!((sid, version), (None, None));
            } else {
                assert_eq!(
                    (sid, version),
                    (Some("private-session"), Some(MCP_PROTOCOL_VERSION))
                );
            }
            assert!(!body.to_string().contains("private fixture"));
            let result = match method {
                "initialize" => init(),
                "notifications/initialized" => Value::Null,
                "tools/list" if body["id"] == 2 => {
                    assert_eq!(body["params"], json!({}));
                    json!({"tools":[tool("other_tool")],"nextCursor":"next"})
                }
                "tools/list" => {
                    assert_eq!(body["params"], json!({"cursor":"next"}));
                    json!({"tools":[tool(name)]})
                }
                "tools/call" => {
                    assert_eq!(body["id"], 4);
                    assert_eq!(body["params"], call.payload["params"]);
                    json!({"content":[{"type":"text","text":"{\"fixture\":1}"}]})
                }
                _ => panic!("unexpected method"),
            };
            Ok(reply(&body["id"], result))
        })
        .unwrap();
        assert_eq!(
            methods,
            [
                "initialize",
                "notifications/initialized",
                "tools/list",
                "tools/list",
                "tools/call"
            ]
        );
        assert_eq!(payload, json!({"fixture":1}));
        assert_eq!(
            serde_json::to_value(proof).unwrap(),
            json!({
                "projectId":1,"revision":call.revision,"tool":name,"pages":2,"protocol":"2025-06-18"
            })
        );
    }
}

#[test]
fn missing_capabilities_conflicting_tools_cursors_and_session_changes_prevent_dispatch() {
    let call = sample(ISSUE_LIST_TOOL);
    let mut wrong = init();
    wrong["protocolVersion"] = json!("2099-01-01");
    let mut missing = init();
    missing["capabilities"] = json!({});
    let mut write = tool(call.tool);
    write["annotations"]["readOnlyHint"] = json!(false);
    for (handshake, page, change_id, expected) in [
        (json!({}), json!({}), false, "github_mcp_protocol"),
        (wrong, json!({}), false, "github_mcp_protocol"),
        (missing, json!({}), false, "github_mcp_protocol"),
        (
            init(),
            json!({"tools":[tool(call.tool)]}),
            true,
            "github_mcp_protocol",
        ),
        (
            init(),
            json!({"tools":[tool("list_issues_v2")]}),
            false,
            "tool_unavailable",
        ),
        (
            init(),
            json!({"tools":[write]}),
            false,
            "github_mcp_protocol",
        ),
        (
            init(),
            json!({"tools":[tool(call.tool),tool(call.tool)]}),
            false,
            "github_mcp_protocol",
        ),
        (
            init(),
            json!({"tools":[],"nextCursor":"same"}),
            false,
            "discovery_incomplete",
        ),
        (
            init(),
            json!({"tools":[],"nextCursor":false}),
            false,
            "discovery_incomplete",
        ),
    ] {
        let err = discovery::dispatch(&call, &|| Ok(()), |body, _, _| {
            assert_ne!(body["method"], "tools/call");
            let data = if body["method"] == "initialize" {
                handshake.clone()
            } else {
                page.clone()
            };
            let mut r = reply(&body["id"], data);
            if change_id && body["method"] == "tools/list" {
                r.session_id = Some("wrong".into());
            }
            Ok(r)
        })
        .unwrap_err();
        assert_eq!(err.code, expected);
        assert!(!err.message.contains("private"));
    }
}

#[test]
fn no_stale_ui_revision_or_reuse_after_regrant_while_discovery_is_in_flight() {
    let db = RefCell::new(super::tests::store());
    super::tests::enable(&mut db.borrow_mut(), 1, "acme/demo");
    let request = super::tests::request(1, "acme/demo", ISSUE_LIST_TOOL);
    let call = authorize_call(&db.borrow(), &request).unwrap();
    assert!(authorize_revision(&db.borrow(), &request, call.revision).is_ok());
    let requested = Cell::new(0);
    let err = discovery::dispatch(
        &call,
        &|| recheck_call(&db.borrow(), &request, &call),
        |body, _, _| {
            requested.set(requested.get() + 1);
            match body["method"].as_str().unwrap() {
                "initialize" => Ok(reply(&body["id"], init())),
                "notifications/initialized" => Ok(reply(&Value::Null, Value::Null)),
                "tools/list" => {
                    for enabled in [false, true] {
                        set_project_github_mcp_enabled(
                            &mut db.borrow_mut(),
                            1,
                            "acme/demo",
                            enabled,
                        )
                        .unwrap();
                    }
                    Ok(reply(&body["id"], json!({"tools":[tool(call.tool)]})))
                }
                _ => panic!("no dispatch after revocation"),
            }
        },
    )
    .unwrap_err();
    assert_eq!(err.code, "grant_changed");
    assert_eq!(requested.get(), 3);
    assert_eq!(
        authorize_revision(&db.borrow(), &request, call.revision)
            .unwrap_err()
            .code,
        "grant_changed"
    );
}

#[test]
fn unexpected_rpc_messages_and_invalid_sse_events_never_supply_evidence() {
    let valid = json!({"jsonrpc":"2.0","id":2,"result":{"tools":[]}});
    for bad in [
        json!({"jsonrpc":"2.0","id":3,"result":{}}),
        json!({"id":2,"result":{}}),
        json!({"jsonrpc":"2.0","id":2,"result":{},"error":{}}),
        json!({"jsonrpc":"2.0","id":2,"method":"tools/call","result":{}}),
        valid.clone(),
    ] {
        assert!(rpc_result_for_id(&[bad, valid.clone()], 2).is_err());
    }
    let body = format!("data: invalid\n\ndata: {valid}\n\n");
    assert!(parse_mcp_messages(Some("text/event-stream"), &body).is_err());
    let body = format!(": ping\r\n\r\ndata: {valid}\r\n\r\n");
    let list = parse_mcp_messages(Some("text/event-stream; charset=utf-8"), &body).unwrap();
    assert_eq!(rpc_result_for_id(&list, 2).unwrap(), valid["result"]);
    assert!(parse_mcp_messages(Some("text/html"), &valid.to_string()).is_err());
}

#[test]
fn only_a_valid_bound_result_gets_a_redacted_frontend_receipt() {
    let call = sample(ISSUE_LIST_TOOL);
    let read = |url: &str| {
        let (payload, discovery) = discovery::dispatch(&call, &|| Ok(()), |body, _, _| {
            let result = match body["method"].as_str().unwrap() {
                "initialize" => init(),
                "notifications/initialized" => Value::Null,
                "tools/list" => json!({"tools":[tool(call.tool)]}),
                "tools/call" => json!({"structuredContent":{"issues":[
                    {"number":3,"title":"issue title","state":"OPEN","html_url":url,
                     "body":"private fixture","user":{"login":"fixture"}}],"totalCount":1}}),
                _ => panic!("unknown method"),
            };
            Ok(reply(&body["id"], result))
        })
        .unwrap();
        verified_read(&call, payload, discovery, &|| Ok(()))
    };
    assert!(read("https://github.com/acme/other/issues/3").is_err());
    let view =
        serde_json::to_value(read("https://github.com/acme/demo/issues/3").unwrap()).unwrap();
    assert_eq!(view["repository"], "acme/demo");
    assert_eq!(view["issues"][0]["title"], "issue title");
    assert_eq!(view["discovery"]["tool"], ISSUE_LIST_TOOL);
    assert!(!view.to_string().contains("private"));
    let error = json!({"jsonrpc":"2.0","id":2,"error":{"message":"private raw value"}});
    assert!(!rpc_result_for_id(&[error], 2)
        .unwrap_err()
        .message
        .contains("private"));
}
