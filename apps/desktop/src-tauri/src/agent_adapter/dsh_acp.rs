//! M5-C · DeepSeek Harness native ACP (Agent Client Protocol) Chat-only adapter.
//!
//! Protocol shapes follow the verified M5-B-R2 rc.2 pilot transcripts in
//! ops/m5-b-r2-chat/final-run-1/evidence. The currently installed DSH is
//! 0.3.0-rc.3; discovery reports that version drift and live admission stays
//! blocked. This module is an offline implementation and does not launch a real
//! provider on its own.

use super::contract::{AdapterHealth, AdapterRequest, AdapterResponse, UnifiedAdapter};
use super::dsh::DshAdapter;
use super::model::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::fmt;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

pub const ACP_PROTOCOL_VERSION: u64 = 1;
pub const ACP_EVIDENCE_VERSION: &str = "0.3.0-rc.2";
pub const CHAT_ONLY_REQUIRED_DISABLED: [&str; 32] = [
    "tool-plugin-manager",
    "tool-bash",
    "tool-pwsh",
    "tool-jobs",
    "tool-fs",
    "tool-fs-search",
    "tool-skill",
    "tool-agent-team",
    "tool-subagent-control",
    "tool-subagent",
    "tool-subagent-fork",
    "tool-workflow",
    "tool-todo",
    "tool-goal",
    "tool-web",
    "mcp-resources",
    "plan-mode",
    "session-telemetry-otel",
    "llm-retry",
    "compaction-basic",
    "session-title-llm",
    "agent-instructions",
    "skill",
    "skill-filesystem",
    "upstream-skills",
    "web",
    "web-search-deepseek",
    "web-deepseek-api",
    "web-fetch-http",
    "plugin-package-inventory-deepseek",
    "subagent-spawn-in-process",
    "subagent-fork-in-process"
];

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DshInstallProbe {
    pub cli_path: Option<String>,
    pub executable_path: Option<String>,
    pub package_version: Option<String>,
    pub evidence_version: String,
    pub version_matches_evidence: bool,
    /// not_found | unknown_version | version_drift | evidence_version_match
    pub state: String,
    pub detail: String,
}

impl DshInstallProbe {
    pub fn probe_installed() -> Self {
        match default_dsh_root() {
            Some(root) => Self::probe_root(&root),
            None => Self::not_found("LOCALAPPDATA is unset"),
        }
    }

    pub fn probe_root(root: &Path) -> Self {
        let cli = root.join("node_modules").join("@deepseek-ai").join("dsh-desktop-host").join("lib").join("cli.js");
        let executable = root
            .parent()
            .and_then(Path::parent)
            .and_then(Path::parent)
            .map(|p| p.join("DeepSeek Harness.exe"));
        let package_version = read_package_version(root);
        let exists = cli.is_file();
        let (state, detail) = if !exists {
            ("not_found", "DSH desktop CLI was not found at the expected app.asar path".to_string())
        } else if package_version.is_none() {
            ("unknown_version", "DSH package version could not be read from the local runtime metadata".to_string())
        } else if package_version.as_deref() == Some(ACP_EVIDENCE_VERSION) {
            ("evidence_version_match", format!("matches M5-B-R2 evidence version {ACP_EVIDENCE_VERSION}"))
        } else {
            (
                "version_drift",
                format!(
                    "installed DSH {} differs from M5-B-R2 evidence version {ACP_EVIDENCE_VERSION}; live admission is blocked pending re-verification",
                    package_version.as_deref().unwrap_or("unknown")
                ),
            )
        };
        Self {
            cli_path: exists.then(|| cli.to_string_lossy().into_owned()),
            executable_path: executable.filter(|p| p.is_file()).map(|p| p.to_string_lossy().into_owned()),
            package_version,
            evidence_version: ACP_EVIDENCE_VERSION.to_string(),
            version_matches_evidence: state == "evidence_version_match",
            state: state.to_string(),
            detail,
        }
    }

    fn not_found(detail: &str) -> Self {
        Self {
            cli_path: None,
            executable_path: None,
            package_version: None,
            evidence_version: ACP_EVIDENCE_VERSION.to_string(),
            version_matches_evidence: false,
            state: "not_found".to_string(),
            detail: detail.to_string(),
        }
    }

    pub fn live_evidence_ready(&self) -> bool {
        self.version_matches_evidence && self.cli_path.is_some()
    }
}

fn default_dsh_root() -> Option<PathBuf> {
    if let Some(root) = std::env::var_os("LIBRAVION_DSH_ROOT") {
        let p = PathBuf::from(root);
        if !p.as_os_str().is_empty() {
            return Some(p);
        }
    }
    let local = std::env::var_os("LOCALAPPDATA")?;
    Some(PathBuf::from(local).join("Programs").join("DeepSeek Harness").join("resources").join("app.asar").join("dsh"))
}

fn read_package_version(root: &Path) -> Option<String> {
    let runtime = std::fs::read_to_string(root.join("desktop-runtime.json")).ok();
    if let Some(text) = runtime {
        if let Ok(value) = serde_json::from_str::<Value>(&text) {
            if let Some(version) = value.pointer("/release/version").and_then(Value::as_str) {
                return Some(version.to_string());
            }
        }
    }
    let package = std::fs::read_to_string(root.join("package.json")).ok()?;
    let value: Value = serde_json::from_str(&package).ok()?;
    value.get("version").and_then(Value::as_str).map(str::to_owned)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AcpError {
    Io(String),
    Timeout(String),
    Disconnected(String),
    Protocol(String),
    Rpc(i64, String),
    Invalid(String),
}

impl fmt::Display for AcpError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(s) => write!(f, "ACP transport I/O: {s}"),
            Self::Timeout(s) => write!(f, "ACP timeout: {s}"),
            Self::Disconnected(s) => write!(f, "ACP disconnected: {s}"),
            Self::Protocol(s) => write!(f, "ACP protocol error: {s}"),
            Self::Rpc(code, s) => write!(f, "ACP RPC error {code}: {s}"),
            Self::Invalid(s) => write!(f, "ACP invalid request: {s}"),
        }
    }
}

impl std::error::Error for AcpError {}

fn clipped(s: &str, max: usize) -> String {
    let mut out: String = s.chars().filter(|c| !c.is_control()).take(max).collect();
    if s.chars().count() > max {
        out.push_str("…");
    }
    out
}

/// Small, deliberately conservative log scrubber: protocol errors and stderr
/// tails may be shown to a user, but never carry credential-like text.
pub fn redact_for_log(input: &str) -> String {
    let lower = input.to_ascii_lowercase();
    if ["authorization", "api_key", "api-key", "apikey", "password", "secret", "bearer ", " token", "token="].iter().any(|m| lower.contains(m)) {
        return "[redacted sensitive log line]".to_string();
    }
    clipped(input, 240)
}

pub trait AcpTransport: Send {
    fn send(&mut self, message: &Value) -> Result<(), AcpError>;
    fn recv(&mut self, timeout: Duration) -> Result<Value, AcpError>;
    fn shutdown(&mut self);
}

/// Real piped stdio transport. One stdout line is one JSON-RPC message; the
/// read loop owns blocking reads, while the caller can impose request deadlines.
pub struct StdioAcpTransport {
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    rx: Receiver<Result<Value, String>>,
    stderr_tail: Arc<Mutex<Vec<String>>>,
}

impl StdioAcpTransport {
    pub fn spawn(mut command: Command) -> Result<Self, AcpError> {
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| AcpError::Io(e.to_string()))?;
        let stdin = child.stdin.take().ok_or_else(|| AcpError::Io("missing child stdin".into()))?;
        let stdout = child.stdout.take().ok_or_else(|| AcpError::Io("missing child stdout".into()))?;
        let stderr = child.stderr.take().ok_or_else(|| AcpError::Io("missing child stderr".into()))?;
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines() {
                match line {
                    Ok(line) if line.trim().is_empty() => continue,
                    Ok(line) => match serde_json::from_str::<Value>(&line) {
                        Ok(value) => {
                            if tx.send(Ok(value)).is_err() { break; }
                        }
                        Err(e) => {
                            let _ = tx.send(Err(format!("non-JSON ACP frame: {e}")));
                            break;
                        }
                    },
                    Err(e) => {
                        let _ = tx.send(Err(format!("stdout read failed: {e}")));
                        break;
                    }
                }
            }
            let _ = tx.send(Err("ACP peer closed stdout".into()));
        });
        let tail = Arc::new(Mutex::new(Vec::<String>::new()));
        let tail_clone = Arc::clone(&tail);
        thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines().flatten() {
                let mut guard = tail_clone.lock().unwrap_or_else(|e| e.into_inner());
                guard.push(redact_for_log(&line));
                if guard.len() > 20 { guard.remove(0); }
            }
        });
        Ok(Self { child: Some(child), stdin: Some(stdin), rx, stderr_tail: tail })
    }

    pub fn pid(&self) -> Option<u32> { self.child.as_ref().map(Child::id) }

    pub fn stderr_tail(&self) -> Vec<String> {
        self.stderr_tail.lock().map(|g| g.clone()).unwrap_or_default()
    }
}

impl AcpTransport for StdioAcpTransport {
    fn send(&mut self, message: &Value) -> Result<(), AcpError> {
        let stdin = self.stdin.as_mut().ok_or_else(|| AcpError::Disconnected("stdin closed".into()))?;
        let mut line = serde_json::to_vec(message).map_err(|e| AcpError::Invalid(e.to_string()))?;
        line.push(b'\n');
        stdin.write_all(&line).map_err(|e| AcpError::Io(e.to_string()))?;
        stdin.flush().map_err(|e| AcpError::Io(e.to_string()))
    }

    fn recv(&mut self, timeout: Duration) -> Result<Value, AcpError> {
        match self.rx.recv_timeout(timeout) {
            Ok(Ok(v)) => Ok(v),
            Ok(Err(e)) => Err(AcpError::Disconnected(clipped(&e, 400))),
            Err(RecvTimeoutError::Timeout) => Err(AcpError::Timeout("no ACP frame before deadline".into())),
            Err(RecvTimeoutError::Disconnected) => Err(AcpError::Disconnected("ACP reader has stopped".into())),
        }
    }

    fn shutdown(&mut self) {
        self.stdin.take();
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Drop for StdioAcpTransport {
    fn drop(&mut self) { self.shutdown(); }
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpInitialize {
    pub protocol_version: u64,
    pub agent_name: String,
    pub agent_version: String,
    pub session_list: bool,
    pub session_resume: bool,
    pub session_close: bool,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpConfigCatalog {
    pub model_config_id: Option<String>,
    pub effort_config_id: Option<String>,
    pub models: Vec<AcpModelOption>,
    pub efforts: Vec<AcpEffortOption>,
    pub current_model: Option<String>,
    pub current_effort: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpModelOption {
    pub group: String,
    pub group_name: String,
    pub value: String,
    pub name: String,
    pub description: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpEffortOption {
    pub value: String,
    pub name: String,
    pub description: Option<String>,
}

fn opt_str(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(str::to_owned)
}
fn required_str(v: &Value, key: &str, ctx: &str) -> Result<String, AcpError> {
    opt_str(v, key).ok_or_else(|| AcpError::Protocol(format!("{ctx} missing string {key}")))
}

impl AcpConfigCatalog {
    pub fn from_config_options(options: &Value) -> Result<Self, AcpError> {
        let arr = options.as_array().ok_or_else(|| AcpError::Protocol("configOptions is not an array".into()))?;
        let mut out = Self::default();
        for option in arr {
            let id = option.get("id").and_then(Value::as_str).unwrap_or("");
            let category = option.get("category").and_then(Value::as_str).unwrap_or("");
            if category == "model" || id == "model" {
                out.model_config_id = Some(id.to_string());
                out.current_model = opt_str(option, "currentValue");
                if let Some(choices) = option.get("options").and_then(Value::as_array) {
                    for group in choices {
                        let gid = opt_str(group, "group").unwrap_or_default();
                        let gname = opt_str(group, "name").unwrap_or_default();
                        if let Some(children) = group.get("options").and_then(Value::as_array) {
                            for child in children {
                                out.models.push(AcpModelOption {
                                    group: gid.clone(),
                                    group_name: gname.clone(),
                                    value: required_str(child, "value", "model option")?,
                                    name: opt_str(child, "name").unwrap_or_default(),
                                    description: opt_str(child, "description"),
                                });
                            }
                        } else if let Some(value) = opt_str(group, "value") {
                            out.models.push(AcpModelOption {
                                group: gid, group_name: gname, value,
                                name: opt_str(group, "name").unwrap_or_default(),
                                description: opt_str(group, "description"),
                            });
                        }
                    }
                }
            } else if category == "thought_level" || id == "reasoning_effort" {
                out.effort_config_id = Some(id.to_string());
                out.current_effort = opt_str(option, "currentValue");
                if let Some(choices) = option.get("options").and_then(Value::as_array) {
                    for child in choices {
                        if let Some(value) = opt_str(child, "value") {
                            out.efforts.push(AcpEffortOption {
                                value,
                                name: opt_str(child, "name").unwrap_or_default(),
                                description: opt_str(child, "description"),
                            });
                        }
                    }
                }
            }
        }
        Ok(out)
    }

    pub fn model_value_allowed(&self, value: &str) -> bool {
        self.models.iter().any(|m| m.value == value)
    }
    pub fn effort_value_allowed(&self, value: &str) -> bool {
        self.efforts.iter().any(|e| e.value == value)
    }
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpSessionInfo {
    pub session_id: String,
    pub cwd: String,
    pub title: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpSessionList {
    pub sessions: Vec<AcpSessionInfo>,
    pub next_cursor: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpSessionOpen {
    pub session_id: String,
    pub config: AcpConfigCatalog,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpUsageUpdate { pub used: u64, pub size: u64 }

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpPromptOutcome {
    pub text: String,
    pub message_id: Option<String>,
    pub stop_reason: String,
    pub usage_updates: Vec<AcpUsageUpdate>,
    pub text_chunks: usize,
    pub permission_requested: bool,
    /// ACP end_turn/close/cancel is NOT a verified M3/M4 Stop or ownership release.
    pub stop_confirmed: bool,
}

pub struct AcpClient<T: AcpTransport> {
    transport: T,
    next_id: u64,
    notifications: Vec<Value>,
    pub initialize: Option<AcpInitialize>,
    pub config: Option<AcpConfigCatalog>,
    pub permission_requests: usize,
}

impl<T: AcpTransport> AcpClient<T> {
    pub fn new(transport: T) -> Self {
        Self { transport, next_id: 1, notifications: Vec::new(), initialize: None, config: None, permission_requests: 0 }
    }
    pub fn transport(&self) -> &T { &self.transport }
    pub fn shutdown(&mut self) { self.transport.shutdown(); }
    pub fn transport_mut(&mut self) -> &mut T { &mut self.transport }

    fn response_result(msg: Value) -> Result<Value, AcpError> {
        if let Some(err) = msg.get("error") {
            let code = err.get("code").and_then(Value::as_i64).unwrap_or(-32603);
            let message = err.get("message").and_then(Value::as_str).unwrap_or("unknown ACP RPC error");
            return Err(AcpError::Rpc(code, redact_for_log(message)));
        }
        msg.get("result").cloned().ok_or_else(|| AcpError::Protocol("response has neither result nor error".into()))
    }

    fn reject_server_request(&mut self, msg: &Value) -> Result<(), AcpError> {
        let id = msg.get("id").cloned().unwrap_or(Value::Null);
        let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
        let response = if method == "session/request_permission" {
            self.permission_requests += 1;
            json!({"jsonrpc":"2.0","id":id,"result":{"outcome":{"outcome":"cancelled"}}})
        } else {
            json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Chat-only client rejects unsupported server requests"}})
        };
        self.transport.send(&response)
    }

    fn request(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value, AcpError> {
        let id = self.next_id;
        self.next_id = self.next_id.saturating_add(1);
        self.transport.send(&json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}))?;
        let deadline = Instant::now() + timeout;
        loop {
            let now = Instant::now();
            if now >= deadline { return Err(AcpError::Timeout(format!("{method} did not answer in time; request id {id} is now ambiguous"))); }
            let msg = self.transport.recv(deadline - now)?;
            if msg.get("method").is_some() {
                if msg.get("id").is_some() { self.reject_server_request(&msg)?; } else { self.notifications.push(msg); }
                continue;
            }
            if msg.get("id").and_then(Value::as_u64) == Some(id) { return Self::response_result(msg); }
            return Err(AcpError::Protocol(format!("unexpected or out-of-order response id while awaiting {id}")));
        }
    }

    pub fn initialize(&mut self, timeout: Duration) -> Result<AcpInitialize, AcpError> {
        let result = self.request("initialize", json!({
            "protocolVersion": ACP_PROTOCOL_VERSION,
            "clientCapabilities": {"fs": {"readTextFile": false, "writeTextFile": false}, "terminal": false},
            "clientInfo": {"name": "libravion-m5c", "version": "0.1.0"}
        }), timeout)?;
        let protocol_version = result.get("protocolVersion").and_then(Value::as_u64).ok_or_else(|| AcpError::Protocol("initialize lacks protocolVersion".into()))?;
        if protocol_version != ACP_PROTOCOL_VERSION { return Err(AcpError::Protocol(format!("unsupported ACP protocol version {protocol_version}"))); }
        let agent = result.get("agentInfo").cloned().unwrap_or(Value::Null);
        let caps = result.get("agentCapabilities").cloned().unwrap_or(Value::Null);
        let session_caps = caps.get("sessionCapabilities");
        let init = AcpInitialize {
            protocol_version,
            agent_name: agent.get("name").and_then(Value::as_str).unwrap_or("unknown").to_string(),
            agent_version: agent.get("version").and_then(Value::as_str).unwrap_or("unknown").to_string(),
            session_list: session_caps.and_then(|c| c.get("list")).map(|v| v.is_object()).unwrap_or(false),
            session_resume: session_caps.and_then(|c| c.get("resume")).map(|v| v.is_object()).unwrap_or(false),
            session_close: session_caps.and_then(|c| c.get("close")).map(|v| v.is_object()).unwrap_or(false),
        };
        self.initialize = Some(init.clone());
        Ok(init)
    }

    pub fn new_session(&mut self, cwd: &str, timeout: Duration) -> Result<AcpSessionOpen, AcpError> {
        let result = self.request("session/new", json!({"cwd": cwd, "mcpServers": []}), timeout)?;
        let session_id = required_str(&result, "sessionId", "session/new")?;
        let config = match result.get("configOptions") {
            Some(v) => AcpConfigCatalog::from_config_options(v)?,
            None => return Err(AcpError::Protocol("session/new lacks configOptions".into())),
        };
        self.config = Some(config.clone());
        Ok(AcpSessionOpen { session_id, config })
    }

    pub fn resume_session(&mut self, session_id: &str, cwd: &str, timeout: Duration) -> Result<AcpConfigCatalog, AcpError> {
        let result = self.request("session/resume", json!({"sessionId": session_id, "cwd": cwd, "mcpServers": []}), timeout)?;
        let config = match result.get("configOptions") {
            Some(v) => AcpConfigCatalog::from_config_options(v)?,
            None => return Err(AcpError::Protocol("session/resume lacks configOptions".into())),
        };
        self.config = Some(config.clone());
        Ok(config)
    }

    pub fn list_sessions(&mut self, cwd: Option<&str>, cursor: Option<&str>, timeout: Duration) -> Result<AcpSessionList, AcpError> {
        let mut params = serde_json::Map::new();
        if let Some(cwd) = cwd { params.insert("cwd".into(), Value::String(cwd.to_string())); }
        if let Some(cursor) = cursor { params.insert("cursor".into(), Value::String(cursor.to_string())); }
        let result = self.request("session/list", Value::Object(params), timeout)?;
        let rows = result.get("sessions").and_then(Value::as_array).ok_or_else(|| AcpError::Protocol("session/list lacking sessions array".into()))?;
        let mut sessions = Vec::new();
        for row in rows {
            sessions.push(AcpSessionInfo {
                session_id: required_str(row, "sessionId", "session/list item")?,
                cwd: required_str(row, "cwd", "session/list item")?,
                title: opt_str(row, "title"),
                updated_at: opt_str(row, "updatedAt"),
            });
        }
        Ok(AcpSessionList { sessions, next_cursor: result.get("nextCursor").and_then(Value::as_str).map(str::to_owned) })
    }

    pub fn close_session(&mut self, session_id: &str, timeout: Duration) -> Result<(), AcpError> {
        self.request("session/close", json!({"sessionId": session_id}), timeout)?;
        Ok(())
    }

    pub fn set_config_option(&mut self, session_id: &str, config_id: &str, value: &str, timeout: Duration) -> Result<AcpConfigCatalog, AcpError> {
        let current = self.config.as_ref().ok_or_else(|| AcpError::Invalid("no configOptions have been discovered".into()))?;
        let is_model = current.model_config_id.as_deref() == Some(config_id);
        let is_effort = current.effort_config_id.as_deref() == Some(config_id);
        if !is_model && !is_effort { return Err(AcpError::Invalid("unknown config option id (only discovered options may be set)".into())); }
        if is_model && !current.model_value_allowed(value) { return Err(AcpError::Invalid("model value is not in the discovered options".into())); }
        if is_effort && !current.effort_value_allowed(value) { return Err(AcpError::Invalid("reasoning_effort value is not in the discovered options".into())); }
        let result = self.request("session/set_config_option", json!({"sessionId":session_id,"configId":config_id,"value":value}), timeout)?;
        let config = AcpConfigCatalog::from_config_options(result.get("configOptions").ok_or_else(|| AcpError::Protocol("set_config_option lacks configOptions".into()))?)?;
        if is_model && config.current_model.as_deref() != Some(value) { return Err(AcpError::Protocol("set_config_option did not confirm the requested model".into())); }
        if is_effort && config.current_effort.as_deref() != Some(value) { return Err(AcpError::Protocol("set_config_option did not confirm the requested reasoning effort".into())); }
        self.config = Some(config.clone());
        Ok(config)
    }

    pub fn cancel(&mut self, session_id: &str) -> Result<(), AcpError> {
        self.transport.send(&json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":session_id}}))
    }

    fn prompt_outcome(&mut self, updates: Vec<Value>, session_id: &str, result: &Value) -> Result<AcpPromptOutcome, AcpError> {
        let mut text = String::new();
        let mut message_id: Option<String> = None;
        let mut usage_updates = Vec::new();
        let mut text_chunks = 0usize;
        let mut seen = BTreeSet::new();
        for msg in updates {
            if msg.get("method").and_then(Value::as_str) != Some("session/update") {
                return Err(AcpError::Protocol("unexpected notification during prompt".into()));
            }
            let signature = serde_json::to_string(&msg).unwrap_or_default();
            if !seen.insert(signature) { return Err(AcpError::Protocol("duplicate session/update; turn is ambiguous".into())); }
            let params = msg.get("params").cloned().unwrap_or(Value::Null);
            if params.get("sessionId").and_then(Value::as_str) != Some(session_id) {
                return Err(AcpError::Protocol("session/update belongs to another session".into()));
            }
            let update = params.get("update").cloned().unwrap_or(Value::Null);
            match update.get("sessionUpdate").and_then(Value::as_str).unwrap_or("") {
                "agent_message_chunk" => {
                    if update.get("content").and_then(|c| c.get("type")).and_then(Value::as_str) != Some("text") {
                        return Err(AcpError::Protocol("non-text agent_message_chunk is outside Chat-only text mode".into()));
                    }
                    let chunk = update.get("content").and_then(|c| c.get("text")).and_then(Value::as_str).ok_or_else(|| AcpError::Protocol("text chunk misses text".into()))?;
                    text_chunks += 1;
                    text.push_str(chunk);
                    if text.len() > 2_000_000 { return Err(AcpError::Protocol("assistant text exceeds local safety limit".into())); }
                    if let Some(id) = update.get("messageId").and_then(Value::as_str) {
                        if message_id.as_deref().is_some_and(|prev| prev != id) { return Err(AcpError::Protocol("multiple assistant message ids in one turn".into())); }
                        message_id = Some(id.to_string());
                    }
                }
                "agent_thought_chunk" => { /* intentionally discarded: private thought is never retained */ }
                "usage_update" => {
                    let used = update.get("used").and_then(Value::as_u64).ok_or_else(|| AcpError::Protocol("usage_update lacks used".into()))?;
                    let size = update.get("size").and_then(Value::as_u64).ok_or_else(|| AcpError::Protocol("usage_update lacks size".into()))?;
                    usage_updates.push(AcpUsageUpdate { used, size });
                }
                other => return Err(AcpError::Protocol(format!("unsupported sessionUpdate kind: {other}"))),
            }
        }
        let stop_reason = result.get("stopReason").and_then(Value::as_str).ok_or_else(|| AcpError::Protocol("prompt response lacks stopReason".into()))?;
        match stop_reason { "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled" => {}, other => return Err(AcpError::Protocol(format!("unknown stopReason: {other}"))) }
        Ok(AcpPromptOutcome { text, message_id, stop_reason: stop_reason.to_string(), usage_updates, text_chunks, permission_requested: false, stop_confirmed: false })
    }

    pub fn prompt(&mut self, session_id: &str, text: &str, timeout: Duration) -> Result<AcpPromptOutcome, AcpError> {
        if text.trim().is_empty() || text.len() > 32768 { return Err(AcpError::Invalid("prompt must be 1..=32768 bytes".into())); }
        let before = self.notifications.len();
        let before_permissions = self.permission_requests;
        let result = self.request("session/prompt", json!({"sessionId": session_id, "prompt":[{"type":"text","text":text}]}), timeout)?;
        let updates = self.notifications.split_off(before);
        let mut outcome = self.prompt_outcome(updates, session_id, &result)?;
        outcome.permission_requested = self.permission_requests > before_permissions;
        Ok(outcome)
    }
}

/// Capability descriptor and model-discovery projection over the existing DSH adapter.
pub struct DshNativeAdapter {
    identity: AdapterIdentity,
    probe: DshInstallProbe,
    catalog: Option<AcpConfigCatalog>,
}

impl DshNativeAdapter {
    pub fn new(identity: AdapterIdentity, probe: DshInstallProbe, catalog: Option<AcpConfigCatalog>) -> Self { Self { identity, probe, catalog } }
    fn evidence_availability(&self) -> Availability { if self.probe.live_evidence_ready() { Availability::Available } else { Availability::Unknown } }
    fn op(&self, support: Support, evidence: Evidence, admission: Admission, detail: &str) -> OperationCapability {
        OperationCapability { support, evidence, availability: self.evidence_availability(), admission, detail: Some(detail.to_string()) }
    }
    pub fn descriptor(&self) -> CapabilityDescriptor {
        let mut d = CapabilityDescriptor::new(self.identity.clone()).with(AdapterOperation::Capabilities, OperationCapability {
            support: Support::Custom, evidence: Evidence::StaticVerified, availability: Availability::Available, admission: Admission::Allowed,
            detail: Some("M5-C DSH native ACP implementation; runtime admission remains pending".into()),
        });
        d = d.with(AdapterOperation::Health, self.op(Support::Native, Evidence::RuntimeVerified, Admission::Pending, "M5-B-R2 rc.2 evidence only; installed version drift blocks live admission"));
        d = d.with(AdapterOperation::ModelDiscovery, self.op(Support::Native, Evidence::RuntimeVerified, Admission::Pending, "Model and reasoning_effort come from session/new or session/resume configOptions; no hard-coded model table"));
        d = d.with(AdapterOperation::SessionCreate, self.op(Support::Native, Evidence::RuntimeVerified, Admission::Pending, "ACP session/new is verified at rc.2; creating a live session is not admitted here"));
        d = d.with(AdapterOperation::Quota, self.op(Support::Unknown, Evidence::Unverified, Admission::Pending, "No reliable quota interface was verified; quota is UNKNOWN"));
        d = d.with(AdapterOperation::Cancel, self.op(Support::Native, Evidence::Documented, Admission::Blocked, "ACP session/cancel is documented but was not exercised in the rc.2 pilot"));
        d = d.with(AdapterOperation::Start, self.op(Support::Unsupported, Evidence::StaticVerified, Admission::Blocked, "Engineering Start/ownership is intentionally not implemented by this Chat-only adapter"));
        d = d.with(AdapterOperation::Resume, self.op(Support::Unsupported, Evidence::StaticVerified, Admission::Blocked, "Engineering Resume requires CoreExecutionBinding; Chat resume is a separate typed path"));
        d = d.with(AdapterOperation::Approval, self.op(Support::Unsupported, Evidence::StaticVerified, Admission::Blocked, "Chat-only client rejects permission requests; no approval grant"));
        d
    }
}

impl UnifiedAdapter for DshNativeAdapter {
    fn identity(&self) -> &AdapterIdentity { &self.identity }
    fn capabilities(&self) -> CapabilityDescriptor { self.descriptor() }
    fn call(&mut self, request: AdapterRequest) -> AdapterResult<AdapterResponse> {
        match request {
            AdapterRequest::Capabilities => Ok(AdapterResponse::Capabilities(self.descriptor())),
            AdapterRequest::Health => Ok(AdapterResponse::Health(AdapterHealth {
                availability: self.evidence_availability(),
                connected: false,
                detail: Some(self.probe.detail.clone()),
            })),
            AdapterRequest::ModelDiscovery => {
                let catalog = self.catalog.clone().ok_or_else(|| AdapterError::Unavailable(AdapterOperation::ModelDiscovery, Availability::Unknown))?;
                let mut models = Vec::new();
                for (index, option) in catalog.models.iter().enumerate() {
                    let identity = ModelId::new(format!("dsh.model.{index}")).map_err(|e| AdapterError::Invalid(e.to_string()))?;
                    let reasoning = if catalog.efforts.is_empty() { ReasoningCapability::Unknown } else { ReasoningCapability::Supported };
                    models.push(ModelDescriptor {
                        identity,
                        source_id: option.value.clone(),
                        provider_id: self.identity.provider_id.clone(),
                        agent_id: self.identity.agent_id.clone(),
                        display_name: format!("{} · {}", option.group_name, option.name),
                        reasoning,
                        supported_reasoning_efforts: catalog.efforts.iter().map(|e| ReasoningEffortOption { value: e.value.clone(), description: e.description.clone().unwrap_or_default() }).collect(),
                        default_reasoning_effort: catalog.current_effort.clone(),
                    });
                }
                Ok(AdapterResponse::Models(models))
            }
            _ => Err(AdapterError::NotAdmitted("M5-C Chat-only DSH adapter does not implement this unified operation".into())),
        }
    }
}

impl DshAdapter for DshNativeAdapter {}

/// Build the same launch-time Chat-only overlay verified in M5-B-R2, with
/// isolated paths filled in by the host. This text is not used as proof of
/// the effective config; `evaluate_effective_chat_gate` must also pass.
pub fn chat_only_overlay(workspace: &str, sessions: &str, credential_path: &str, provider: &str, model: &str) -> String {
    fn q(s: &str) -> String { format!("'{}'", s.replace('\'', "''")) }
    let mut out = String::new();
    out.push_str("# Libravion M5-C Chat-only overlay (launch-time only).\n");
    out.push_str(&format!("- id: acp\n  config:\n    provider: {}\n    model: {}\n", q(provider), q(model)));
    out.push_str(&format!("- id: credentials\n  config:\n    path: {}\n    watch: true\n", q(credential_path)));
    out.push_str(&format!("- id: session-persistence-jsonl\n  config:\n    root: {}\n", q(sessions)));
    out.push_str("- id: session-log-deepseek\n  config:\n    enabled: false\n");
    for id in CHAT_ONLY_REQUIRED_DISABLED {
        out.push_str(&format!("- id: {id}\n  disabled: true\n"));
    }
    out.push_str(&format!("- id: sandbox-policy\n  config:\n    mode: read-only\n    workspaceRoot: {}\n", q(workspace)));
    out.push_str("- id: approval\n  config:\n    policy: never\n");
    out.push_str("- id: permission\n  config:\n    presets:\n      read-only:\n        sandbox: read-only\n        approval: ask\n      workspace-write:\n        sandbox: workspace-write\n        approval: ask\n      danger-full-access:\n        sandbox: danger-full-access\n        approval: never\n      chat-only:\n        sandbox: read-only\n        approval: never\n    defaultPreset: chat-only\n");
    out
}

/// Validate the normalized gate output produced from the actual effective
/// config (the R2 inspect-effective-config.py shape), never just an overlay.
pub fn evaluate_effective_chat_gate(gate: &Value, expected_workspace: &str, expected_sessions: &str) -> Result<(), Vec<String>> {
    let mut errors = Vec::new();
    let rows = gate.get("row_count").and_then(Value::as_u64).unwrap_or(0);
    if rows == 0 { errors.push("effective config has no rows".into()); }
    if gate.get("gate_pass").and_then(Value::as_bool) != Some(true) { errors.push("measured gate did not report pass".into()); }
    for key in ["missing_required_rows", "active_tool_provider_rows", "active_mcp_rows", "errors"] {
        if gate.get(key).and_then(Value::as_array).map(|a| !a.is_empty()).unwrap_or(true) { errors.push(format!("{key} is not empty")); }
    }
    if gate.get("required_disabled_total").and_then(Value::as_u64) != Some(32) { errors.push("required_disabled_total must be 32".into()); }
    if gate.get("required_disabled_ok").and_then(Value::as_u64) != Some(32) { errors.push("required_disabled_ok must be 32".into()); }
    if gate.get("session_log_enabled").and_then(Value::as_bool) != Some(false) { errors.push("session_log_enabled must be false".into()); }
    if gate.get("approval_policy").and_then(Value::as_str) != Some("never") { errors.push("approval_policy must be never".into()); }
    if gate.get("sandbox_mode").and_then(Value::as_str) != Some("read-only") { errors.push("sandbox_mode must be read-only".into()); }
    if gate.get("permission_defaultPreset").and_then(Value::as_str) != Some("chat-only") { errors.push("permission_defaultPreset must be chat-only".into()); }
    let chat_only = gate.get("permission_chat_only");
    if chat_only.and_then(|c| c.get("sandbox")).and_then(Value::as_str) != Some("read-only") || chat_only.and_then(|c| c.get("approval")).and_then(Value::as_str) != Some("never") { errors.push("permission chat-only preset must be read-only/never".into()); }
    if gate.get("sandbox_workspaceRoot").and_then(Value::as_str) != Some(expected_workspace) { errors.push("sandbox_workspaceRoot does not match the isolated workspace".into()); }
    if gate.get("session_root").and_then(Value::as_str) != Some(expected_sessions) { errors.push("session_root does not match the isolated session root".into()); }
    if errors.is_empty() { Ok(()) } else { Err(errors) }
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DshChatLaunchSpec {
    pub program: String,
    pub args: Vec<String>,
    pub cwd: String,
    pub env: Vec<(String, String)>,
    pub overlay_path: String,
    pub overlay_yaml: String,
    pub session_root: String,
}

/// Build, but do not execute, the isolated Chat-only launch plan. A live caller
/// must also prove the measured effective-config gate and hold Human admission;
/// this M5-C task stops at the offline implementation and synthetic peer.
pub fn chat_only_launch_spec(probe: &DshInstallProbe, runtime_root: &str, workspace: &str, credential_ref: &str, provider: &str, model: &str, effective_gate_ok: bool) -> Result<DshChatLaunchSpec, String> {
    if !probe.live_evidence_ready() { return Err(format!("DSH evidence version mismatch or missing CLI: {}", probe.detail)); }
    if !effective_gate_ok { return Err("effective Chat-only config gate has not passed".into()); }
    let cli = probe.cli_path.clone().ok_or_else(|| "DSH CLI path missing".to_string())?;
    let exe = probe.executable_path.clone().ok_or_else(|| "DSH executable path missing".to_string())?;
    let overlay = format!("{runtime_root}\\overlay\\chat-only.override.yml");
    let sessions = format!("{runtime_root}\\sessions");
    let dsh_home = format!("{runtime_root}\\dsh-home");
    let agents_home = format!("{runtime_root}\\agents-home");
    Ok(DshChatLaunchSpec {
        program: exe,
        args: vec!["--expose-internals".into(), cli, "--profile".into(), "acp".into(), "--patch".into(), overlay.clone()],
        cwd: workspace.to_string(),
        env: vec![
            ("ELECTRON_RUN_AS_NODE".into(), "1".into()),
            ("DSH_HOME".into(), dsh_home),
            ("DSH_AGENTS_HOME".into(), agents_home),
            ("DSH_PROFILE".into(), "acp".into()),
            ("DSH_PERMISSION_MODE".into(), "read-only".into()),
            ("DSH_TELEMETRY_DISABLED".into(), "1".into()),
        ],
        overlay_path: overlay,
        overlay_yaml: chat_only_overlay(workspace, &sessions, credential_ref, provider, model),
        session_root: sessions,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;

    struct FakeTransport {
        sent: Vec<Value>,
        incoming: VecDeque<Result<Value, AcpError>>,
    }
    impl FakeTransport {
        fn new(items: Vec<Result<Value, AcpError>>) -> Self {
            Self { sent: Vec::new(), incoming: items.into() }
        }
        fn from_ok(items: Vec<Value>) -> Self { Self::new(items.into_iter().map(Ok).collect()) }
    }
    impl AcpTransport for FakeTransport {
        fn send(&mut self, message: &Value) -> Result<(), AcpError> { self.sent.push(message.clone()); Ok(()) }
        fn recv(&mut self, _timeout: Duration) -> Result<Value, AcpError> {
            self.incoming.pop_front().unwrap_or_else(|| Err(AcpError::Timeout("fake timeout".into())))
        }
        fn shutdown(&mut self) {}
    }

    fn response(id: u64, result: Value) -> Value { json!({"jsonrpc":"2.0","id":id,"result":result}) }
    fn update(session_id: &str, update: Value) -> Value {
        json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":session_id,"update":update}})
    }
    fn fixture_options() -> Value {
        serde_json::from_str(include_str!("../dsh_native_fixture_config.json")).expect("fixture configOptions")
    }
    fn init_result() -> Value {
        json!({
            "protocolVersion":1,
            "agentInfo":{"name":"deepseek-harness-acp","version":"0.0.1"},
            "agentCapabilities":{"sessionCapabilities":{"list":{},"resume":{},"close":{}},"promptCapabilities":{"image":true,"audio":false,"embeddedContext":false}},
            "authMethods":[]
        })
    }
    fn initialized_transport(next: Vec<Result<Value, AcpError>>) -> AcpClient<FakeTransport> {
        let mut items = vec![Ok(response(1, init_result()))];
        items.extend(next);
        let mut client = AcpClient::new(FakeTransport::new(items));
        client.initialize(Duration::from_secs(1)).expect("fake initialize");
        client
    }

    #[test]
    fn initialize_requires_protocol_one_and_reads_session_capabilities() {
        let mut client = AcpClient::new(FakeTransport::from_ok(vec![response(1, init_result())]));
        let init = client.initialize(Duration::from_secs(1)).unwrap();
        assert_eq!(init.protocol_version, 1);
        assert_eq!(init.agent_name, "deepseek-harness-acp");
        assert!(init.session_list && init.session_resume && init.session_close);
        let sent = &client.transport().sent[0];
        assert_eq!(sent["method"], "initialize");
        assert_eq!(sent["params"]["protocolVersion"], 1);
        assert_eq!(sent["params"]["clientCapabilities"]["terminal"], false);

        let mut wrong = AcpClient::new(FakeTransport::from_ok(vec![response(1, json!({"protocolVersion":0,"agentInfo":{},"agentCapabilities":{},"authMethods":[]}))]));
        assert!(matches!(wrong.initialize(Duration::from_secs(1)), Err(AcpError::Protocol(_))));
    }

    #[test]
    fn session_new_discovers_dynamic_models_and_reasoning_efforts() {
        let mut client = initialized_transport(vec![Ok(response(2, json!({"sessionId":"native-s1","configOptions":fixture_options()})))]);
        let opened = client.new_session("C:\\fixture\\workspace", Duration::from_secs(1)).unwrap();
        assert_eq!(opened.session_id, "native-s1");
        assert_eq!(opened.config.models.len(), 4);
        assert_eq!(opened.config.efforts.len(), 4);
        assert_eq!(opened.config.current_model.as_deref(), Some("[\"deepseek-account\",\"deepseek-flash\"]"));
        assert_eq!(opened.config.current_effort.as_deref(), Some("high"));
        assert!(opened.config.models.iter().any(|m| m.group == "deepseek-account" && m.group_name == "DeepSeek Account" && m.name == "DeepSeek-V4.1-Flash"));
        assert!(opened.config.models.iter().any(|m| m.value == "[\"deepseek-official\",\"deepseek-v4-pro\"]"));
        assert!(opened.config.effort_value_allowed("off") && opened.config.effort_value_allowed("max"));
        let sent = &client.transport().sent[1];
        assert_eq!(sent["method"], "session/new");
        assert_eq!(sent["params"]["cwd"], "C:\\fixture\\workspace");
        assert_eq!(sent["params"]["mcpServers"], json!([]));
    }

    #[test]
    fn config_option_selection_accepts_only_discovered_values_and_confirms_effective_value() {
        let mut client = initialized_transport(vec![
            Ok(response(2, json!({"sessionId":"s1","configOptions":fixture_options()}))),
            Ok(response(3, json!({"configOptions": fixture_options()}))),
        ]);
        client.new_session("C:\\work", Duration::from_secs(1)).unwrap();
        let before = client.transport().sent.len();
        assert!(client.set_config_option("s1", "model", "not-a-model", Duration::from_secs(1)).is_err());
        assert_eq!(client.transport().sent.len(), before);
        assert!(client.set_config_option("s1", "unknown_option", "x", Duration::from_secs(1)).is_err());

        let mut updated = fixture_options();
        updated[0]["currentValue"] = json!("[\"deepseek-account\",\"deepseek-v4-pro\"]");
        let mut c2 = initialized_transport(vec![
            Ok(response(2, json!({"sessionId":"s1","configOptions":fixture_options()}))),
            Ok(response(3, json!({"configOptions": updated}))),
        ]);
        c2.new_session("C:\\work", Duration::from_secs(1)).unwrap();
        let cfg = c2.set_config_option("s1", "model", "[\"deepseek-account\",\"deepseek-v4-pro\"]", Duration::from_secs(1)).unwrap();
        assert_eq!(cfg.current_model.as_deref(), Some("[\"deepseek-account\",\"deepseek-v4-pro\"]"));
    }

    #[test]
    fn prompt_assembles_message_text_and_usage_but_discards_private_thought() {
        let updates = vec![Ok(update("s1", json!({"sessionUpdate":"agent_thought_chunk","messageId":"m1","content":{"type":"text","text":"PRIVATE_THOUGHT_MUST_NOT_LEAK"}}))), Ok(update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"hel"}}))), Ok(update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"lo"}}))), Ok(update("s1", json!({"sessionUpdate":"usage_update","used":275,"size":1048576}))), Ok(response(1, json!({"stopReason":"end_turn"})))];
        let mut client = AcpClient::new(FakeTransport::new(updates));
        let outcome = client.prompt("s1", "hello", Duration::from_secs(1)).unwrap();
        assert_eq!(outcome.text, "hello");
        assert_eq!(outcome.text_chunks, 2);
        assert_eq!(outcome.message_id.as_deref(), Some("m1"));
        assert_eq!(outcome.usage_updates, vec![AcpUsageUpdate { used: 275, size: 1048576 }]);
        assert_eq!(outcome.stop_reason, "end_turn");
        assert!(!outcome.permission_requested);
        assert!(!outcome.stop_confirmed);
        assert!(!serde_json::to_string(&outcome).unwrap().contains("PRIVATE_THOUGHT_MUST_NOT_LEAK"));
        assert_eq!(client.transport().sent[0]["method"], "session/prompt");
        assert_eq!(client.transport().sent[0]["params"]["prompt"][0]["text"], "hello");
    }

    #[test]
    fn prompt_rejects_wrong_session_duplicate_update_unknown_update_and_unknown_stop_reason() {
        let cases: Vec<(Vec<Value>, &str)> = vec![
            (vec![update("other-session", json!({"sessionUpdate":"agent_message_chunk","messageId":"m","content":{"type":"text","text":"x"}})), response(1, json!({"stopReason":"end_turn"}))], "another session"),
            (vec![update("s1", json!({"sessionUpdate":"usage_update","used":1,"size":2})), update("s1", json!({"sessionUpdate":"usage_update","used":1,"size":2})), response(1, json!({"stopReason":"end_turn"}))], "duplicate"),
            (vec![update("s1", json!({"sessionUpdate":"plan","content":"x"})), response(1, json!({"stopReason":"end_turn"}))], "unsupported"),
            (vec![response(1, json!({"stopReason":"mystery"}))], "unknown stopReason"),
        ];
        for (items, needle) in cases {
            let mut client = AcpClient::new(FakeTransport::from_ok(items));
            let err = client.prompt("s1", "hi", Duration::from_secs(1)).unwrap_err();
            assert!(err.to_string().contains(needle), "unexpected error for {needle}: {err}");
        }
    }

    #[test]
    fn permission_request_is_rejected_without_grant() {
        let permission = json!({"jsonrpc":"2.0","id":99,"method":"session/request_permission","params":{"sessionId":"s1","toolCall":{"toolCallId":"t1"},"options":[{"optionId":"allow","name":"Allow","kind":"allow_once"}]}});
        let mut client = AcpClient::new(FakeTransport::from_ok(vec![permission, update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m","content":{"type":"text","text":"done"}})), response(1, json!({"stopReason":"end_turn"}))]));
        let outcome = client.prompt("s1", "hi", Duration::from_secs(1)).unwrap();
        assert!(outcome.permission_requested);
        let sent = client.transport().sent.last().unwrap();
        assert_eq!(sent["id"], 99);
        assert_eq!(sent["result"]["outcome"]["outcome"], "cancelled");
        assert_eq!(client.permission_requests, 1);
        assert!(client.transport().sent.iter().all(|m| m.to_string() != "allow"));
    }

    #[test]
    fn timeout_disconnect_and_out_of_order_response_are_errors_not_success() {
        let mut timeout = AcpClient::new(FakeTransport::new(vec![]));
        assert!(matches!(timeout.initialize(Duration::from_secs(1)), Err(AcpError::Timeout(_))));
        let mut disconnected = AcpClient::new(FakeTransport::new(vec![Err(AcpError::Disconnected("peer closed".into()))]));
        assert!(matches!(disconnected.initialize(Duration::from_secs(1)), Err(AcpError::Disconnected(_))));
        let mut out_of_order = AcpClient::new(FakeTransport::from_ok(vec![response(2, init_result()), response(1, init_result())]));
        assert!(matches!(out_of_order.initialize(Duration::from_secs(1)), Err(AcpError::Protocol(_))));
    }

    #[test]
    fn list_resume_close_use_verified_acp_shapes() {
        let mut client = initialized_transport(vec![
            Ok(response(2, json!({"sessions":[{"sessionId":"s-old","cwd":"C:\\work","title":"old","updatedAt":"2026-12-15T00:00:00Z"}],"nextCursor":"next"}))),
            Ok(response(3, json!({"configOptions":fixture_options()}))),
            Ok(response(4, json!({}))),
        ]);
        let listed = client.list_sessions(Some("C:\\work"), Some("cur"), Duration::from_secs(1)).unwrap();
        assert_eq!(listed.sessions.len(), 1);
        assert_eq!(listed.sessions[0].session_id, "s-old");
        assert_eq!(listed.next_cursor.as_deref(), Some("next"));
        let cfg = client.resume_session("s-old", "C:\\work", Duration::from_secs(1)).unwrap();
        assert_eq!(cfg.current_effort.as_deref(), Some("high"));
        client.close_session("s-old", Duration::from_secs(1)).unwrap();
        let sent = &client.transport().sent;
        assert_eq!(sent[1]["method"], "session/list");
        assert_eq!(sent[1]["params"]["cursor"], "cur");
        assert_eq!(sent[2]["method"], "session/resume");
        assert_eq!(sent[2]["params"]["sessionId"], "s-old");
        assert_eq!(sent[3]["method"], "session/close");
        assert_eq!(sent[3]["params"]["sessionId"], "s-old");
    }

    #[test]
    fn adapter_capabilities_keep_unproven_operations_blocked() {
        let probe = DshInstallProbe {
            cli_path: Some("fixture".into()), executable_path: None, package_version: Some(ACP_EVIDENCE_VERSION.into()),
            evidence_version: ACP_EVIDENCE_VERSION.into(), version_matches_evidence: true, state: "evidence_version_match".into(), detail: "fixture".into(),
        };
        let mut adapter = DshNativeAdapter::new(crate::dsh_native::dsh_chat_identity(), probe, Some(crate::dsh_native::fixture_catalog()));
        let descriptor = UnifiedAdapter::capabilities(&adapter);
        descriptor.validate().unwrap();
        assert_ne!(descriptor.get(AdapterOperation::ModelDiscovery).admission, Admission::Allowed);
        assert_ne!(descriptor.get(AdapterOperation::SessionCreate).admission, Admission::Allowed);
        assert_eq!(descriptor.get(AdapterOperation::Quota).support, Support::Unknown);
        assert_eq!(descriptor.get(AdapterOperation::Start).support, Support::Unsupported);
        assert!(descriptor.gate(AdapterOperation::ModelDiscovery).is_err());
        assert!(matches!(UnifiedAdapter::call(&mut adapter, AdapterRequest::Health), Ok(AdapterResponse::Health(_))));
    }
    #[test]
    fn stdio_transport_round_trips_synthetic_acp_peer_without_provider() {
        let script = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests").join("dsh-acp-fixture.mjs");
        let mut command = Command::new("node");
        command.arg(&script);
        let transport = StdioAcpTransport::spawn(command).expect("spawn synthetic ACP peer");
        assert!(transport.pid().is_some());
        let mut client = AcpClient::new(transport);
        let init = client.initialize(Duration::from_secs(15)).expect("synthetic initialize");
        assert_eq!(init.agent_name, "deepseek-harness-acp");
        assert!(init.session_list && init.session_resume && init.session_close);
        let session = client.new_session("C:\\fixture\\workspace", Duration::from_secs(15)).expect("synthetic session/new");
        assert_eq!(session.session_id, "native-fixture-1");
        assert_eq!(session.config.models.len(), 4);
        let select = "[\"deepseek-account\",\"deepseek-v4-pro\"]";
        let cfg = client.set_config_option(&session.session_id, "model", select, Duration::from_secs(15)).expect("synthetic set_config_option");
        assert_eq!(cfg.current_model.as_deref(), Some(select));
        let outcome = client.prompt(&session.session_id, "hello synthetic peer", Duration::from_secs(15)).expect("synthetic prompt");
        assert_eq!(outcome.text, "fixture-ok");
        assert_eq!(outcome.text_chunks, 2);
        assert_eq!(outcome.usage_updates, vec![AcpUsageUpdate { used: 275, size: 1048576 }]);
        assert!(!outcome.stop_confirmed);
        assert!(outcome.message_id.is_some());
        let listed = client.list_sessions(None, None, Duration::from_secs(15)).expect("synthetic list");
        assert_eq!(listed.sessions[0].session_id, "native-fixture-1");
        let resumed = client.resume_session(&session.session_id, "C:\\fixture\\workspace", Duration::from_secs(15)).expect("synthetic resume");
        assert_eq!(resumed.current_model.as_deref(), Some(select));
        client.close_session(&session.session_id, Duration::from_secs(15)).expect("synthetic close");
        client.transport_mut().shutdown();
    }

    #[test]
    fn chat_only_launch_spec_is_fail_closed_on_drift_or_gate_failure() {
        let matched = DshInstallProbe {
            cli_path: Some("C:/fixture/cli.js".into()), executable_path: Some("C:/fixture/Harness.exe".into()), package_version: Some(ACP_EVIDENCE_VERSION.into()),
            evidence_version: ACP_EVIDENCE_VERSION.into(), version_matches_evidence: true, state: "evidence_version_match".into(), detail: "fixture".into(),
        };
        let spec = chat_only_launch_spec(&matched, "C:/runtime/dsh", "C:/workspace", "C:/cred/ref", "deepseek-account", "deepseek-flash", true).unwrap();
        assert_eq!(spec.args[2], "--profile");
        assert_eq!(spec.args[3], "acp");
        assert_eq!(spec.cwd, "C:/workspace");
        assert!(spec.env.iter().any(|(k, v)| k == "DSH_HOME" && v.contains("dsh-home")));
        assert!(spec.env.iter().any(|(k, _)| k == "DSH_AGENTS_HOME"));
        assert!(spec.env.iter().any(|(k, v)| k == "DSH_PERMISSION_MODE" && v == "read-only"));
        assert!(spec.env.iter().any(|(k, v)| k == "DSH_TELEMETRY_DISABLED" && v == "1"));
        assert!(chat_only_launch_spec(&matched, "C:/r", "C:/w", "C:/c", "p", "m", false).is_err());
        let mut drift = matched.clone(); drift.version_matches_evidence = false;
        assert!(chat_only_launch_spec(&drift, "C:/r", "C:/w", "C:/c", "p", "m", true).is_err());
    }

    #[test]
    fn cancel_is_a_notification_not_an_ack_or_stop_proof() {
        let mut client = AcpClient::new(FakeTransport::new(vec![]));
        client.cancel("s1").unwrap();
        let sent = client.transport().sent.last().unwrap();
        assert_eq!(sent["method"], "session/cancel");
        assert!(sent.get("id").is_none());
        assert_eq!(sent["params"]["sessionId"], "s1");
    }

    #[test]
    fn credential_like_log_text_is_redacted() {
        assert_eq!(redact_for_log("Authorization: Bearer sk-very-secret"), "[redacted sensitive log line]");
        assert_eq!(redact_for_log("api_key=abc123"), "[redacted sensitive log line]");
        assert_eq!(redact_for_log("ordinary protocol error"), "ordinary protocol error");
    }

}
