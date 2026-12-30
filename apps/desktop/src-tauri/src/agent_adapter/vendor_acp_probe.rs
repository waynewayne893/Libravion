//! Initialize-only fixture integration for the two vendor ACP candidates.
//! This is intentionally not an IPC endpoint or a process launcher. Real
//! provider probing remains gated until the environment can enforce isolation.
use super::dsh_acp::{AcpClient, AcpError, AcpInitialize, AcpTransport};
use serde_json::Value;
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum VendorAcp {
    MiniMaxCode,
    CursorAgent,
}

impl VendorAcp {
    pub(crate) fn wire_id(self) -> &'static str {
        match self {
            Self::MiniMaxCode => "minimax-code",
            Self::CursorAgent => "cursor-agent",
        }
    }
}

// Avoid even answering permission or tool requests in this phase. Optional
// history support is recorded from initialize and never called here.
struct InitOnly<T>(T);
impl<T: AcpTransport> AcpTransport for InitOnly<T> {
    fn stream_id(&self) -> &str {
        self.0.stream_id()
    }
    fn before_control(&mut self) -> Result<(), AcpError> {
        self.0.before_control()
    }
    fn send(&mut self, frame: &Value) -> Result<(), AcpError> {
        if frame.get("method").and_then(Value::as_str) != Some("initialize") {
            return Err(AcpError::Protocol("fixture permits initialize only".into()));
        }
        self.0.send(frame)
    }
    fn recv(&mut self, timeout: Duration) -> Result<Value, AcpError> {
        let frame = self.0.recv(timeout)?;
        if frame.get("method").is_some() {
            return Err(AcpError::Protocol(
                "server method during initialize rejected".into(),
            ));
        }
        Ok(frame)
    }
    fn shutdown(&mut self) {
        self.0.shutdown();
    }
}

pub(crate) fn probe_fixture<T: AcpTransport>(
    vendor: VendorAcp,
    mut transport: T,
    timeout: Duration,
) -> Result<AcpInitialize, AcpError> {
    if transport.live() {
        transport.shutdown();
        return Err(AcpError::Invalid(
            "live provider is not admitted for this probe".into(),
        ));
    }
    let mut client = AcpClient::new_for_runtime(vendor.wire_id(), InitOnly(transport));
    let initialized = client.initialize(timeout);
    client.shutdown();
    initialized
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::{Arc, Mutex};
    type Trace = Arc<Mutex<(Vec<Value>, bool)>>;

    struct Fixture {
        live: bool,
        reply: Value,
        trace: Trace,
    }
    impl AcpTransport for Fixture {
        fn stream_id(&self) -> &str {
            "fixture"
        }
        fn live(&self) -> bool {
            self.live
        }
        fn send(&mut self, frame: &Value) -> Result<(), AcpError> {
            self.trace.lock().unwrap().0.push(frame.clone());
            Ok(())
        }
        fn recv(&mut self, _: Duration) -> Result<Value, AcpError> {
            Ok(self.reply.clone())
        }
        fn shutdown(&mut self) {
            self.trace.lock().unwrap().1 = true;
        }
    }
    fn fixture(live: bool, reply: Value) -> (Fixture, Trace) {
        let trace = Trace::default();
        (
            Fixture {
                live,
                reply,
                trace: trace.clone(),
            },
            trace,
        )
    }

    #[test]
    fn both_candidates_negotiate_without_requiring_history_calls() {
        for (vendor, list) in [
            (VendorAcp::MiniMaxCode, false),
            (VendorAcp::CursorAgent, true),
        ] {
            let mut caps = json!({});
            if list {
                caps = json!({"sessionCapabilities": {"list": {}}});
            }
            let (peer, trace) = fixture(
                false,
                json!({"jsonrpc":"2.0","id":1,
                "result":{"protocolVersion":1,"agentCapabilities":caps}}),
            );
            let hello = probe_fixture(vendor, peer, Duration::from_millis(100)).unwrap();
            assert_eq!(hello.session_list, list);
            assert!(!hello.session_resume);
            let trace = trace.lock().unwrap();
            assert_eq!(trace.0.len(), 1);
            assert_eq!(trace.0[0]["method"], "initialize");
            assert_eq!(
                trace.0[0]["params"]["clientCapabilities"]["terminal"],
                false
            );
            assert_eq!(
                trace.0[0]["params"]["clientCapabilities"]["fs"]["readTextFile"],
                false
            );
            assert!(trace.1);
        }
    }

    #[test]
    fn live_transport_and_server_permission_requests_fail_closed() {
        let abort = json!({"jsonrpc":"2.0","id":7,"method":"session/request_permission"});
        for live in [false, true] {
            let (peer, trace) = fixture(live, abort.clone());
            assert!(
                probe_fixture(VendorAcp::MiniMaxCode, peer, Duration::from_millis(100)).is_err()
            );
            let trace = trace.lock().unwrap();
            assert_eq!(trace.0.len(), if live { 0 } else { 1 });
            assert!(trace.1);
        }
    }

    // No real transport can reach this session path; distinct runtime IDs and
    // separate clients keep equal provider session IDs from becoming aliases.
    struct FixtureSessionTransport(Fixture, std::collections::VecDeque<Value>);
    impl AcpTransport for FixtureSessionTransport {
        fn stream_id(&self) -> &str {
            self.0.stream_id()
        }
        fn send(&mut self, frame: &Value) -> Result<(), AcpError> {
            match frame.get("method").and_then(Value::as_str) {
                Some("initialize" | "session/new" | "session/prompt") => self.0.send(frame),
                _ => Err(AcpError::Protocol(
                    "fixture does not dispatch this frame".into(),
                )),
            }
        }
        fn recv(&mut self, _: Duration) -> Result<Value, AcpError> {
            let frame = self
                .1
                .pop_front()
                .ok_or_else(|| AcpError::Disconnected("fixture exhausted".into()))?;
            if frame.get("method").is_some()
                && (frame.get("id").is_some()
                    || frame["method"] != "session/update"
                    || frame["params"]["update"]["sessionUpdate"] != "agent_message_chunk")
            {
                return Err(AcpError::Protocol(
                    "fixture rejected server request or tool event".into(),
                ));
            }
            Ok(frame)
        }
        fn shutdown(&mut self) {
            self.0.shutdown();
        }
    }

    #[test]
    fn new_session_and_prompt_stay_on_the_selected_vendor_fixture() {
        for (vendor, reply) in [
            (VendorAcp::MiniMaxCode, "mm reply"),
            (VendorAcp::CursorAgent, "cu reply"),
        ] {
            let (peer, trace) = fixture(false, Value::Null);
            let cfg = json!([{"id":"model","name":"Model","category":"model","type":"select",
                "currentValue":"fixture", "options":[{"value":"fixture","name":"Fixture"}]}]);
            let frames = [
                json!({"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}),
                json!({"jsonrpc":"2.0","id":2,"result":{"sessionId":"same-native-id","configOptions":cfg}}),
                json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"same-native-id",
                    "update":{"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":reply}}}}),
                json!({"jsonrpc":"2.0","id":3,"result":{"stopReason":"end_turn"}}),
            ];
            let mut client = AcpClient::new_for_runtime(
                vendor.wire_id(),
                FixtureSessionTransport(peer, frames.into()),
            );
            let timeout = Duration::from_millis(100);
            assert!(!client.initialize(timeout).unwrap().session_list);
            let opened = client.new_session("C:/fixture", timeout).unwrap();
            assert_eq!(opened.runtime_id, vendor.wire_id());
            let outcome = client
                .prompt(&opened.session_id, "fixture text", timeout)
                .unwrap();
            assert_eq!(outcome.runtime_id, vendor.wire_id());
            assert_eq!(outcome.text, reply);
            client.shutdown();
            let trace = trace.lock().unwrap();
            assert_eq!(
                trace
                    .0
                    .iter()
                    .map(|frame| frame["method"].as_str().unwrap())
                    .collect::<Vec<_>>(),
                vec!["initialize", "session/new", "session/prompt"]
            );
            assert_eq!(trace.0[1]["params"]["mcpServers"], json!([]));
            assert!(trace.1);
        }
    }
}
