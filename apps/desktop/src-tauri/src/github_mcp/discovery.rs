//! Negotiate a short-lived MCP session for one approved read. Inventory metadata
//! can veto a call, never select a different tool, endpoint or argument.
use super::*;
use std::collections::HashSet;

const MAX_PAGES: u8 = 4;
const MAX_PAGE_TOOLS: usize = 256;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Discovery {
    project_id: i64,
    revision: i64,
    tool: &'static str,
    protocol: String,
    pages: u8,
}

fn unsupported() -> GateError {
    GateError::new("github_mcp_protocol", "GitHub MCP 协议或工具声明不匹配")
}

fn incomplete() -> GateError {
    GateError::new("discovery_incomplete", "未能在限定范围内核对工具列表")
}

fn verify_session(reply: &McpHttpReply, expected: Option<&str>) -> Result<(), GateError> {
    if reply.session_id.is_some() && reply.session_id.as_deref() != expected {
        return Err(unsupported());
    }
    Ok(())
}

fn page_has_tool(result: &Value, name: &str) -> Result<bool, GateError> {
    let tools = result["tools"]
        .as_array()
        .filter(|list| list.len() <= MAX_PAGE_TOOLS)
        .ok_or_else(incomplete)?;
    let mut seen = HashSet::new();
    for tool in tools {
        let key = tool["name"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 256)
            .ok_or_else(unsupported)?;
        if !seen.insert(key) {
            return Err(unsupported());
        }
        if key == name {
            // Do not interpret or forward descriptions, prompts, external schema
            // references, or defaults to the host or to the selected agent.
            if tool["inputSchema"]["type"] != "object"
                || tool.get("annotations").is_some_and(|a| {
                    !a.is_object()
                        || a.get("readOnlyHint").is_some_and(|v| v != true)
                        || a.get("destructiveHint").is_some_and(|v| v != false)
                })
            {
                return Err(unsupported());
            }
        }
    }
    Ok(seen.contains(name))
}

pub(super) fn dispatch(
    call: &AuthorizedCall,
    check: &impl Fn() -> Result<(), GateError>,
    mut post: impl FnMut(&Value, Option<&str>, Option<&str>) -> Result<McpHttpReply, GateError>,
) -> Result<(Value, Discovery), GateError> {
    if read_tool_endpoint(call.tool) != Some(call.endpoint)
        || call.payload["method"] != "tools/call"
        || call.payload["params"]["name"] != call.tool
        || !call.payload["params"]["arguments"].is_object()
    {
        return Err(unsupported());
    }
    check()?;
    let init = post(
        &json!({
            "jsonrpc":"2.0", "id":1, "method":"initialize",
            "params":{"protocolVersion":MCP_PROTOCOL_VERSION, "capabilities":{},
                "clientInfo":{"name":"libravion-github-mcp", "version":env!("CARGO_PKG_VERSION")}}
        }),
        None,
        None,
    )?;
    let init_result = rpc_result_for_id(&init.messages, 1)?;
    let protocol = init_result["protocolVersion"]
        .as_str()
        .filter(|v| matches!(*v, MCP_PROTOCOL_VERSION | "2025-03-26"))
        .ok_or_else(unsupported)?;
    if !init_result["capabilities"]["tools"].is_object()
        || !init_result["serverInfo"]["name"].is_string()
        || !init_result["serverInfo"]["version"].is_string()
    {
        return Err(unsupported());
    }
    let session = init.session_id.as_deref();
    if session
        .is_some_and(|s| s.is_empty() || s.len() > 1024 || !s.bytes().all(|b| b.is_ascii_graphic()))
    {
        return Err(unsupported());
    }
    let mut send = |body: &Value| {
        check()?;
        let reply = post(body, session, Some(protocol))?;
        check()?;
        verify_session(&reply, session)?;
        Ok::<_, GateError>(reply)
    };
    let ack = send(&json!({"jsonrpc":"2.0", "method":"notifications/initialized"}))?;
    if !ack.messages.is_empty() {
        return Err(unsupported());
    }

    let mut params = json!({});
    let mut cursors = HashSet::new();
    for pages in 1..=MAX_PAGES {
        let id = i64::from(pages) + 1;
        let list =
            send(&json!({"jsonrpc":"2.0", "id":id, "method":"tools/list", "params":params}))?;
        let result = rpc_result_for_id(&list.messages, id)?;
        if page_has_tool(&result, call.tool)? {
            let mut payload = call.payload.clone();
            payload["id"] = json!(id + 1);
            let reply = send(&payload)?;
            let result = rpc_result_for_id(&reply.messages, id + 1)?;
            let discovery = Discovery {
                project_id: call.project_id,
                revision: call.revision,
                tool: call.tool,
                protocol: protocol.into(),
                pages,
            };
            return Ok((tool_result_payload(&result)?, discovery));
        }
        let Some(next) = result.get("nextCursor") else {
            return Err(GateError::new(
                "tool_unavailable",
                "当前 GitHub 只读端点没有提供该工具",
            ));
        };
        let cursor = next
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 1024 && !s.chars().any(char::is_control))
            .ok_or_else(incomplete)?;
        if !cursors.insert(cursor.to_owned()) {
            return Err(incomplete());
        }
        params = json!({"cursor":cursor});
    }
    Err(incomplete())
}
