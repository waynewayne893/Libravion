//! Official Agent Client Protocol (ACP) v1 typed schema adaptation, modeled on
//! `agentclientprotocol/agent-client-protocol` (Apache-2.0,
//! https://github.com/agentclientprotocol/agent-client-protocol).
//!
//! NOTE: We intentionally do NOT link the `agent-client-protocol-schema` crate
//! directly because v1.26.1 unconditionally enables `serde_json/preserve_order`,
//! which breaks Libravion's canonical lexicographic JSON security-digest
//! invariant (`native::chat::tests::r2_b1_scope_digest_stability_and_key_order`).
//! A dedicated unit test below guards against any future dependency re-enabling
//! `preserve_order`.
//!
//! Keeps Libravion's provider-independent adapter layer decoupled from Kody's
//! in-flight `dsh_acp.rs` and `mac_personal_acp.rs` runtime transports.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Canonical ACP protocol version (v1 = `1`).
pub const ACP_PROTOCOL_VERSION_V1: u16 = 1;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImplementationInfo {
    pub name: String,
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientCapabilities {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fs: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentCapabilities {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub load_session: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt_capabilities: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp_capabilities: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InitializeRequest {
    pub protocol_version: u16,
    #[serde(default)]
    pub client_capabilities: ClientCapabilities,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_info: Option<ImplementationInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InitializeResponse {
    pub protocol_version: u16,
    #[serde(default)]
    pub agent_capabilities: AgentCapabilities,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_info: Option<ImplementationInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelNotification {
    pub session_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionNotification {
    pub session_id: String,
    pub update: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCall {
    pub tool_call_id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_input: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_output: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCallUpdate {
    pub tool_call_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_output: Option<Value>,
}

/// Validate and normalize an ACP `initialize` request against the v1 schema.
pub fn parse_initialize_request(payload: &Value) -> Result<InitializeRequest, String> {
    serde_json::from_value(payload.clone())
        .map_err(|err| format!("invalid ACP InitializeRequest: {err}"))
}

/// Validate and normalize an ACP `initialize` response against the v1 schema.
pub fn parse_initialize_response(payload: &Value) -> Result<InitializeResponse, String> {
    serde_json::from_value(payload.clone())
        .map_err(|err| format!("invalid ACP InitializeResponse: {err}"))
}

/// Validate an ACP `session/update` notification payload against the v1 schema.
pub fn parse_session_notification(payload: &Value) -> Result<SessionNotification, String> {
    serde_json::from_value(payload.clone())
        .map_err(|err| format!("invalid ACP SessionNotification: {err}"))
}

/// Validate an ACP `session/cancel` notification payload against the v1 schema.
pub fn parse_cancel_notification(payload: &Value) -> Result<CancelNotification, String> {
    serde_json::from_value(payload.clone())
        .map_err(|err| format!("invalid ACP CancelNotification: {err}"))
}

/// Parse an ACP tool call payload for unified UI event normalization.
pub fn parse_tool_call(payload: &Value) -> Result<ToolCall, String> {
    serde_json::from_value(payload.clone())
        .map_err(|err| format!("invalid ACP ToolCall: {err}"))
}

/// Parse an ACP tool call update payload for incremental UI rendering.
pub fn parse_tool_call_update(payload: &Value) -> Result<ToolCallUpdate, String> {
    serde_json::from_value(payload.clone())
        .map_err(|err| format!("invalid ACP ToolCallUpdate: {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn initialize_request_and_response_round_trip_against_acp_v1() {
        let req_json = json!({
            "protocolVersion": 1,
            "clientCapabilities": {},
            "clientInfo": { "name": "Libravion", "version": "0.2.0-preview.14" }
        });
        let req = parse_initialize_request(&req_json).expect("valid ACP InitializeRequest");
        assert_eq!(req.protocol_version, ACP_PROTOCOL_VERSION_V1);

        let resp_json = json!({
            "protocolVersion": 1,
            "agentCapabilities": {},
            "agentInfo": { "name": "synthetic-agent", "version": "1.0.0" }
        });
        let resp = parse_initialize_response(&resp_json).expect("valid ACP InitializeResponse");
        assert_eq!(resp.protocol_version, ACP_PROTOCOL_VERSION_V1);
    }

    #[test]
    fn cancel_session_update_and_malformed_payloads_are_validated() {
        let cancel = parse_cancel_notification(&json!({ "sessionId": "sess-001" }))
            .expect("valid CancelNotification");
        assert_eq!(serde_json::to_value(&cancel).unwrap()["sessionId"], "sess-001");

        let note = parse_session_notification(&json!({
            "sessionId": "sess-001",
            "update": { "sessionUpdate": "agent_message_chunk" }
        }))
        .expect("valid SessionNotification");
        assert_eq!(note.session_id, "sess-001");

        assert!(parse_initialize_request(&json!({})).is_err());
        assert!(parse_cancel_notification(&json!({})).is_err());
        assert!(parse_tool_call(&json!({"unexpected": true})).is_err());
    }

    #[test]
    fn tool_call_and_update_validate_against_acp_v1() {
        let call = parse_tool_call(&json!({
            "toolCallId": "tc-1",
            "title": "Read README.md",
            "kind": "read",
            "status": "pending"
        }))
        .expect("valid ToolCall");
        assert_eq!(serde_json::to_value(&call).unwrap()["toolCallId"], "tc-1");

        let update = parse_tool_call_update(&json!({
            "toolCallId": "tc-1",
            "status": "completed"
        }))
        .expect("valid ToolCallUpdate");
        assert_eq!(serde_json::to_value(&update).unwrap()["toolCallId"], "tc-1");
    }

    #[test]
    fn serde_json_map_stays_lexicographically_sorted_without_preserve_order() {
        let mut map = serde_json::Map::new();
        map.insert("z".into(), json!(1));
        map.insert("a".into(), json!(2));
        map.insert("m".into(), json!(3));
        let keys: Vec<&str> = map.keys().map(String::as_str).collect();
        assert_eq!(
            keys,
            vec!["a", "m", "z"],
            "a dependency enabled serde_json/preserve_order, which breaks canonical scope digests"
        );
    }
}
