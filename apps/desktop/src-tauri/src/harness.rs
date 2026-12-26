//! Engineering profiles are closed in the shipping host. Neither IPC nor
//! provider input can construct a Human decision or select fixture mode.
use crate::events::Events;
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Profile {
    ChatOnly,
    EngineeringReadOnly,
    ControlledWorkspaceWrite,
    ControlledToolExecution,
}
impl Profile {
    pub fn live(self) -> bool {
        self == Self::ChatOnly || crate::native::personal_mac_tier1a_engineering_enabled()
    }
}
pub fn admit_live(profile: Profile) -> crate::Result<()> {
    if !profile.live() {
        return Err("工程模式尚未准入".into());
    }
    Ok(())
}
pub fn capabilities() -> Value {
    let tier1a = crate::native::personal_mac_tier1a_engineering_enabled();
    let profiles = [
        Profile::ChatOnly,
        Profile::EngineeringReadOnly,
        Profile::ControlledWorkspaceWrite,
        Profile::ControlledToolExecution,
    ];
    let mut value = json!({
        "version": 1,
        "profiles": profiles.map(|p| json!({"profile": p, "available": p.live()})),
        "nativeApproval": tier1a,
        "fileAccess": tier1a,
        "tools": tier1a,
        "engineeringDispatch": tier1a,
        "cancelActiveTurn": true,
        "strictMediumVerified": tier1a
    });
    if tier1a {
        value["personalMacTier1a"] = json!(true);
    }
    value
}

pub const PERMISSIONS: &str = "item/permissions/requestApproval";
// No path, command line, token, provider error or raw RPC ID in the event bus.
pub fn reject_native(v: &Value, events: &mut Events) -> Value {
    let id = &v["id"];
    let (action, result) = match v["method"].as_str() {
        Some("item/commandExecution/requestApproval") => ("command", json!({"decision":"decline"})),
        Some("item/fileChange/requestApproval") => ("write", json!({"decision":"decline"})),
        Some(PERMISSIONS) => ("permissions", json!({"permissions":{},"scope":"turn"})),
        _ => ("unknown", Value::Null),
    };
    let key = events.approval(json!({"action":action,"available":false}));
    events.data(
        "approval.resolved",
        json!({"requestSeq":key,"decision":"denied","reason":"disabled"}),
    );
    if result.is_null() || !(id.is_string() || id.is_i64()) {
        json!({"id":id,"error":{"code":-32601,"message":"Denied by client"}})
    } else {
        json!({"id":id,"result":result})
    }
}

// Private offline driver. Never reachable via the production IPC dispatcher.
#[cfg(windows)]
#[cfg_attr(not(test), allow(dead_code))]
#[path = "policy.rs"]
pub(crate) mod policy;

pub fn public_activity(events: &mut Events, method: &str, item: &Value) {
    activity(events, method, item, None);
}

// A test is a command only when bound by the trusted harness. Never infer
// test status by parsing command text or provider-supplied descriptions.
fn activity(events: &mut Events, method: &str, item: &Value, test_item: Option<&str>) {
    let phase = match method {
        "item/started" => "tool.started",
        "item/completed" => "tool.ended",
        _ => return,
    };
    let kind = match item["type"].as_str() {
        Some("commandExecution") => "command",
        Some("fileChange") => "fileChange",
        _ => return,
    };
    let status = match item["status"].as_str() {
        Some(v @ ("completed" | "inProgress" | "failed" | "declined")) => Some(v),
        _ => None,
    };
    let test_status =
        if kind == "command" && test_item.is_some_and(|id| !id.is_empty() && item["id"] == id) {
            status
        } else {
            None
        };
    let count = item["changes"].as_array().map(Vec::len);
    events.data(phase,json!({"source":"provider","kind":kind,"status":status,"changeCount":count,"testStatus":test_status,"authorized":false}));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_live_grant_or_raw_activity() {
        for profile in [
            Profile::EngineeringReadOnly,
            Profile::ControlledToolExecution,
            Profile::ControlledWorkspaceWrite,
        ] {
            assert!(admit_live(profile).is_err())
        }
        let caps = capabilities();
        assert_eq!(caps["profiles"][0]["available"], true);
        for p in &caps["profiles"].as_array().unwrap()[1..] {
            assert_eq!(p["available"], false)
        }
        let (tx, rx) = std::sync::mpsc::channel();
        let mut events = Events::new("rt".into(), move |v| tx.send(v).unwrap());
        for method in [
            "item/commandExecution/requestApproval",
            "item/fileChange/requestApproval",
            PERMISSIONS,
            "item/tool/call",
            "unknown",
        ] {
            let v = reject_native(
                &json!({"id":1,"method":method,"params":{"command":"PRIVATE"}}),
                &mut events,
            );
            match method {
                PERMISSIONS => assert_eq!(v["result"]["permissions"], json!({})),
                "item/tool/call" | "unknown" => assert!(v.get("error").is_some()),
                _ => assert_eq!(v["result"]["decision"], "decline"),
            }
        }
        public_activity(
            &mut events,
            "item/started",
            &json!({"type":"commandExecution","command":"PRIVATE","status":"inProgress"}),
        );
        public_activity(
            &mut events,
            "item/completed",
            &json!({"type":"fileChange","changes":[{"path":"PRIVATE"}],"status":"declined"}),
        );
        activity(
            &mut events,
            "item/completed",
            &json!({"id":"test-1","type":"commandExecution","status":"failed"}),
            Some("test-1"),
        );
        let entries: Vec<_> = rx.try_iter().collect();
        assert!(entries[10]["data"]["testStatus"].is_null());
        assert_eq!(entries[12]["data"]["testStatus"], "failed");
        assert_eq!(entries[10]["kind"], "tool.started");
        assert_eq!(entries[11]["data"]["changeCount"], 1);
        assert!(!format!("{entries:?}").contains("PRIVATE"));
    }
}
