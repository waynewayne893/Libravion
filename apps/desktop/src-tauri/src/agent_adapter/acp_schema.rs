//! Official Agent Client Protocol (ACP) schema validation bridge powered by
//! `agent-client-protocol-schema` (Apache-2.0, agentclientprotocol/agent-client-protocol).
//!
//! Keeps Libravion's provider-independent adapter layer decoupled from Kody's
//! in-flight `dsh_acp.rs` and `mac_personal_acp.rs` runtime transports while
//! providing canonical typed validation for initialize, session update, tool
//! call, and cancel payloads.

pub use agent_client_protocol_schema::v1::{
    CancelNotification, InitializeRequest, InitializeResponse,
    SessionNotification, ToolCall, ToolCallUpdate,
};
pub use agent_client_protocol_schema::ProtocolVersion;

use serde_json::Value;

/// Validate and normalize an ACP `initialize` request against the official v1 schema.
pub fn parse_initialize_request(payload: &Value) -> Result<InitializeRequest, String> {
    serde_json::from_value(payload.clone())
        .map_err(|err| format!("invalid ACP InitializeRequest: {err}"))
}

/// Validate and normalize an ACP `initialize` response against the official v1 schema.
pub fn parse_initialize_response(payload: &Value) -> Result<InitializeResponse, String> {
    serde_json::from_value(payload.clone())
        .map_err(|err| format!("invalid ACP InitializeResponse: {err}"))
}

/// Validate an ACP `session/update` notification payload against the official v1 schema.
pub fn parse_session_notification(payload: &Value) -> Result<SessionNotification, String> {
    serde_json::from_value(payload.clone())
        .map_err(|err| format!("invalid ACP SessionNotification: {err}"))
}

/// Validate an ACP `session/cancel` notification payload against the official v1 schema.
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
    fn initialize_request_and_response_round_trip_against_official_schema() {
        let req_json = json!({
            "protocolVersion": 1,
            "clientCapabilities": {},
            "clientInfo": { "name": "Libravion", "version": "0.2.0-preview.14" }
        });
        let req = parse_initialize_request(&req_json).expect("valid ACP InitializeRequest");
        assert_eq!(req.protocol_version, ProtocolVersion::V1);

        let resp_json = json!({
            "protocolVersion": 1,
            "agentCapabilities": {},
            "agentInfo": { "name": "synthetic-agent", "version": "1.0.0" }
        });
        let resp = parse_initialize_response(&resp_json).expect("valid ACP InitializeResponse");
        assert_eq!(resp.protocol_version, ProtocolVersion::V1);
    }

    #[test]
    fn cancel_notification_and_malformed_payloads_are_validated() {
        let cancel = parse_cancel_notification(&json!({ "sessionId": "sess-001" }))
            .expect("valid CancelNotification");
        let serialized = serde_json::to_value(&cancel).unwrap();
        assert_eq!(serialized["sessionId"], "sess-001");

        assert!(parse_initialize_request(&json!({})).is_err());
        assert!(parse_cancel_notification(&json!({})).is_err());
        assert!(parse_tool_call(&json!({"unexpected": true})).is_err());
    }

    #[test]
    fn tool_call_and_update_validate_against_official_schema() {
        let call = parse_tool_call(&json!({
            "toolCallId": "tc-1",
            "title": "Read README.md",
            "kind": "read",
            "status": "pending"
        }))
        .expect("valid ToolCall");
        let call_val = serde_json::to_value(&call).unwrap();
        assert_eq!(call_val["toolCallId"], "tc-1");

        let update = parse_tool_call_update(&json!({
            "toolCallId": "tc-1",
            "status": "completed"
        }))
        .expect("valid ToolCallUpdate");
        let upd_val = serde_json::to_value(&update).unwrap();
        assert_eq!(upd_val["toolCallId"], "tc-1");
    }
}
