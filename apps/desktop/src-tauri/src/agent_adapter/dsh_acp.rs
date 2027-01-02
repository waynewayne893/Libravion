//! M5-C · DeepSeek Harness native ACP (Agent Client Protocol) Chat-only adapter.
//!
//! Protocol shapes follow the verified M5-B-R2 rc.2 pilot transcripts in
//! ops/m5-b-r2-chat/final-run-1/evidence. The currently installed DSH is
//! 0.3.0-rc.3; discovery reports that version drift and live admission stays
//! blocked. The dsh_live host owns admission and Job-managed process launch.

use super::contract::{AdapterHealth, AdapterRequest, AdapterResponse, UnifiedAdapter};
use super::dsh::DshAdapter;
use super::model::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
#[cfg(any(windows, not(test)))]
use std::process::Child;
#[cfg(all(not(windows), test))]
use crate::process_host::Child;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};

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
    /// True when an install directory or readable ASAR archive was found. It
    /// does not by itself admit live execution (admission is a separate gate).
    pub installed: bool,
    /// directory | asar: how the read-only metadata was obtained.
    pub read_method: Option<String>,
    /// not_found | permission_denied | archive_corrupt | archive_unreadable |
    /// cli_missing | unknown_version | version_drift | evidence_version_match
    pub state: String,
    pub detail: String,
}

impl DshInstallProbe {
    pub fn probe_installed() -> Self {
        match default_dsh_root() {
            Some(root) => Self::probe_root(&root),
            None => Self::probe_failed("not_found", "LOCALAPPDATA is unset", None),
        }
    }

    /// Probe either an unpacked directory or the path of a directory inside an
    /// Electron ASAR archive (the shape used by the real Windows installation:
    /// resources/app.asar/dsh). The archive is read only; no CLI is launched.
    pub fn probe_root(root: &Path) -> Self {
        let access = match locate_install_source(root) {
            Ok(Some(access)) => access,
            Ok(None) => {
                return Self::probe_failed(
                    "not_found",
                    "DSH installation archive or directory was not found",
                    None,
                )
            }
            Err(error) => return Self::probe_error(root, &error),
        };
        let read_method = Some(access.kind().to_string()).or(None);
        let cli_path_buf = root
            .join("node_modules")
            .join("@deepseek-ai")
            .join("dsh-desktop-host")
            .join("lib")
            .join("cli.js");
        match access.read(DSH_CLI_REL, DSH_PROBE_META_LIMIT) {
            Ok(Some(_)) => {}
            Ok(None) => {
                return Self {
                    cli_path: None,
                    executable_path: find_dsh_executable(root),
                    package_version: read_install_version(&access).ok().flatten(),
                    evidence_version: ACP_EVIDENCE_VERSION.to_string(),
                    version_matches_evidence: false,
                    installed: true,
                    read_method,
                    state: "cli_missing".to_string(),
                    detail: "DSH installation was found but the expected ACP CLI entry is missing".to_string(),
                }
            }
            Err(error) => return Self::probe_error_with_method(root, &error, read_method),
        }
        let package_version = match read_install_version(&access) {
            Ok(version) => version,
            Err(error) => return Self::probe_error_with_method(root, &error, read_method),
        };
        let (state, detail) = if package_version.is_none() {
            (
                "unknown_version",
                "DSH installation and CLI were found, but runtime package metadata could not establish a version".to_string(),
            )
        } else if package_version.as_deref() == Some(ACP_EVIDENCE_VERSION) {
            (
                "evidence_version_match",
                format!("installed DSH matches M5-B-R2 evidence version {ACP_EVIDENCE_VERSION}; live admission is still false"),
            )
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
            cli_path: Some(cli_path_buf.to_string_lossy().into_owned()),
            executable_path: find_dsh_executable(root),
            package_version,
            evidence_version: ACP_EVIDENCE_VERSION.to_string(),
            version_matches_evidence: state == "evidence_version_match",
            installed: true,
            read_method,
            state: state.to_string(),
            detail,
        }
    }

    fn probe_failed(state: &str, detail: &str, read_method: Option<String>) -> Self {
        Self {
            cli_path: None,
            executable_path: None,
            package_version: None,
            evidence_version: ACP_EVIDENCE_VERSION.to_string(),
            version_matches_evidence: false,
            installed: false,
            read_method,
            state: state.to_string(),
            detail: detail.to_string(),
        }
    }

    fn probe_error(root: &Path, error: &DshProbeError) -> Self {
        Self::probe_error_with_method(root, error, None)
    }

    fn probe_error_with_method(root: &Path, error: &DshProbeError, read_method: Option<String>) -> Self {
        Self {
            cli_path: None,
            executable_path: find_dsh_executable(root),
            package_version: None,
            evidence_version: ACP_EVIDENCE_VERSION.to_string(),
            version_matches_evidence: false,
            installed: false,
            read_method,
            state: error.state().to_string(),
            detail: error.detail(),
        }
    }

    #[cfg(test)]
    pub(crate) fn probe_injected_error(error: &DshProbeError) -> Self {
        Self::probe_failed(error.state(), &error.detail(), None)
    }

    pub fn live_evidence_ready(&self) -> bool {
        self.installed && self.version_matches_evidence && self.cli_path.is_some()
    }
}

const DSH_CLI_REL: &str = "node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js";
const DSH_PROBE_META_LIMIT: u64 = 32 * 1024 * 1024;
const DSH_ASAR_MAX_HEADER: u64 = 64 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum DshProbeError {
    NotFound,
    PermissionDenied,
    Corrupt(String),
    Unreadable(String),
}

impl DshProbeError {
    fn state(&self) -> &'static str {
        match self {
            Self::NotFound => "not_found",
            Self::PermissionDenied => "permission_denied",
            Self::Corrupt(_) => "archive_corrupt",
            Self::Unreadable(_) => "archive_unreadable",
        }
    }
    fn detail(&self) -> String {
        match self {
            Self::NotFound => "DSH installation archive or directory was not found".to_string(),
            Self::PermissionDenied => "access was denied while reading DSH installation metadata (read-only probe; not a version result)".to_string(),
            Self::Corrupt(message) => format!("DSH ASAR archive is malformed: {message}"),
            Self::Unreadable(message) => format!("DSH installation metadata could not be read: {message}"),
        }
    }
}

fn probe_io_error(error: &std::io::Error) -> DshProbeError {
    match error.kind() {
        std::io::ErrorKind::NotFound => DshProbeError::NotFound,
        std::io::ErrorKind::PermissionDenied => DshProbeError::PermissionDenied,
        _ => DshProbeError::Unreadable(clipped(&error.to_string(), 200)),
    }
}

enum InstallAccess {
    Directory(PathBuf),
    Archive { path: PathBuf, data_start: u64, file_len: u64, root: Value, prefix: Vec<String> },
}

impl InstallAccess {
    fn kind(&self) -> &'static str {
        match self {
            Self::Directory(_) => "directory",
            Self::Archive { .. } => "asar",
        }
    }

    fn read(&self, relative: &str, limit: u64) -> Result<Option<Vec<u8>>, DshProbeError> {
        match self {
            Self::Directory(root) => read_directory_entry(&root.join(relative), limit),
            Self::Archive { path, data_start, file_len, root, prefix } => {
                read_archive_entry(path, *data_start, *file_len, root, prefix, relative, limit)
            }
        }
    }
}

fn read_directory_entry(path: &Path, limit: u64) -> Result<Option<Vec<u8>>, DshProbeError> {
    let meta = match std::fs::metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(probe_io_error(&error)),
    };
    if !meta.is_file() { return Ok(None); }
    if meta.len() > limit {
        return Err(DshProbeError::Corrupt("installation metadata entry exceeds the read limit".into()));
    }
    std::fs::read(path).map(Some).map_err(|error| probe_io_error(&error))
}

fn read_archive_entry(
    path: &Path,
    data_start: u64,
    file_len: u64,
    header: &Value,
    prefix: &[String],
    relative: &str,
    limit: u64,
) -> Result<Option<Vec<u8>>, DshProbeError> {
    let mut node = header;
    for part in prefix.iter().map(String::as_str).chain(relative.split('/')) {
        if part.is_empty() { continue; }
        let files = match node.get("files").and_then(Value::as_object) {
            Some(files) => files,
            None => return Ok(None),
        };
        match files.get(part) {
            Some(child) => node = child,
            None => return Ok(None),
        }
    }
    if node.get("files").is_some() { return Ok(None); }
    if node.get("unpacked").and_then(Value::as_bool) == Some(true) {
        return Err(DshProbeError::Corrupt("required metadata entry is unpacked and not inside the archive".into()));
    }
    if node.get("link").is_some() {
        return Err(DshProbeError::Corrupt("required metadata entry is a link and cannot be read directly".into()));
    }
    let size = node.get("size").and_then(Value::as_u64)
        .ok_or_else(|| DshProbeError::Corrupt("archive file entry lacks a numeric size".into()))?;
    let offset = node.get("offset").and_then(Value::as_str)
        .ok_or_else(|| DshProbeError::Corrupt("archive file entry lacks an offset".into()))?
        .parse::<u64>()
        .map_err(|_| DshProbeError::Corrupt("archive file entry offset is not a number".into()))?;
    if size > limit {
        return Err(DshProbeError::Corrupt("archive metadata entry exceeds the read limit".into()));
    }
    let start = data_start.checked_add(offset)
        .ok_or_else(|| DshProbeError::Corrupt("archive file offset overflow".into()))?;
    let end = start.checked_add(size)
        .ok_or_else(|| DshProbeError::Corrupt("archive file length overflow".into()))?;
    if end > file_len {
        return Err(DshProbeError::Corrupt("archive file entry extends beyond the archive".into()));
    }
    let mut file = File::open(path).map_err(|error| probe_io_error(&error))?;
    file.seek(SeekFrom::Start(start)).map_err(|error| probe_io_error(&error))?;
    let mut bytes = vec![0u8; size as usize];
    file.read_exact(&mut bytes).map_err(|error| probe_io_error(&error))?;
    Ok(Some(bytes))
}

fn locate_install_source(root: &Path) -> Result<Option<InstallAccess>, DshProbeError> {
    match std::fs::metadata(root) {
        Ok(meta) if meta.is_dir() => return Ok(Some(InstallAccess::Directory(root.to_path_buf()))),
        Ok(_) => {}
        Err(error) if matches!(error.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) => {}
        Err(error) => return Err(probe_io_error(&error)),
    }
    // A path under resources/app.asar is not a normal filesystem directory.
    // Walk up until the first existing object: if it is a file, treat it as an
    // Electron ASAR archive and probe its JSON directory without extracting it.
    for ancestor in root.ancestors().skip(1) {
        match std::fs::metadata(ancestor) {
            Ok(meta) if meta.is_file() => {
                let inner = root.strip_prefix(ancestor).map_err(|_| DshProbeError::Unreadable("installation path is not below the archive".into()))?;
                let prefix: Vec<String> = inner.components()
                    .filter_map(|part| match part { std::path::Component::Normal(value) => Some(value.to_string_lossy().into_owned()), _ => None })
                    .collect();
                return open_asar_archive(ancestor, prefix).map(Some);
            }
            Ok(_) => return Ok(None),
            Err(error) if matches!(error.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) => continue,
            Err(error) => return Err(probe_io_error(&error)),
        }
    }
    Ok(None)
}

fn open_asar_archive(path: &Path, prefix: Vec<String>) -> Result<InstallAccess, DshProbeError> {
    let mut file = File::open(path).map_err(|error| probe_io_error(&error))?;
    let file_len = file.metadata().map_err(|error| probe_io_error(&error))?.len();
    let mut header_sizes = [0u8; 16];
    file.read_exact(&mut header_sizes).map_err(|error| {
        if error.kind() == std::io::ErrorKind::UnexpectedEof { DshProbeError::Corrupt("ASAR header is shorter than 16 bytes".into()) }
        else { probe_io_error(&error) }
    })?;
    let first = u32::from_le_bytes(header_sizes[0..4].try_into().unwrap());
    let header_pickle = u32::from_le_bytes(header_sizes[4..8].try_into().unwrap()) as u64;
    let size_pickle = u32::from_le_bytes(header_sizes[8..12].try_into().unwrap()) as u64;
    let json_len = u32::from_le_bytes(header_sizes[12..16].try_into().unwrap()) as u64;
    if first != 4
        || header_pickle != size_pickle + 4
        || json_len + 4 > size_pickle
        || header_pickle > DSH_ASAR_MAX_HEADER
        || 8u64.checked_add(header_pickle).map_or(true, |start| start > file_len)
    {
        return Err(DshProbeError::Corrupt("invalid ASAR header size fields".into()));
    }
    let mut header_bytes = vec![0u8; json_len as usize];
    file.seek(SeekFrom::Start(16)).map_err(|error| probe_io_error(&error))?;
    file.read_exact(&mut header_bytes).map_err(|error| probe_io_error(&error))?;
    let root: Value = serde_json::from_slice(&header_bytes)
        .map_err(|_| DshProbeError::Corrupt("ASAR header JSON is invalid".into()))?;
    if root.get("files").and_then(Value::as_object).is_none() {
        return Err(DshProbeError::Corrupt("ASAR header lacks a files directory".into()));
    }
    Ok(InstallAccess::Archive {
        path: path.to_path_buf(),
        data_start: 8 + header_pickle,
        file_len,
        root,
        prefix,
    })
}

fn read_install_version(access: &InstallAccess) -> Result<Option<String>, DshProbeError> {
    if let Some(bytes) = access.read("desktop-runtime.json", DSH_PROBE_META_LIMIT)? {
        if let Ok(value) = serde_json::from_slice::<Value>(&bytes) {
            if let Some(version) = value.pointer("/release/version").and_then(Value::as_str) {
                return Ok(Some(version.to_string()));
            }
        }
    }
    if let Some(bytes) = access.read("package.json", DSH_PROBE_META_LIMIT)? {
        if let Ok(value) = serde_json::from_slice::<Value>(&bytes) {
            if let Some(version) = value.get("version").and_then(Value::as_str) {
                return Ok(Some(version.to_string()));
            }
        }
    }
    Ok(None)
}

fn find_dsh_executable(root: &Path) -> Option<String> {
    for ancestor in root.ancestors().skip(1).take(5) {
        let candidate = ancestor.join("DeepSeek Harness.exe");
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().into_owned());
        }
    }
    None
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AcpError {
    Io(String),
    Timeout(String),
    Disconnected(String),
    Protocol(String),
    Rpc(i64, String),
    Invalid(String),
    Unknown(String),
    SelectionDrift { model: String, effort: Option<String> },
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
            Self::Unknown(s) => write!(f, "ACP UNKNOWN turn outcome: {s}"),
            Self::SelectionDrift { .. } => write!(f, "ACP selection needs a fresh read-only check"),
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

// Local stream identity, never a permission or a provider authentication token.
fn new_stream_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default().as_nanos();
    format!("{}-{now}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed))
}

fn topology_change(frame: &Value) -> bool {
    frame["method"] == "session/update" && matches!(
        frame.pointer("/params/update/sessionUpdate").and_then(Value::as_str),
        Some("config_option_update" | "current_mode_update"))
}

pub trait AcpTransport: Send {
    /// Stable for the lifetime of one connection, including across moves.
    fn stream_id(&self) -> &str;
    fn supports_ticks(&self) -> bool { false }
    fn live(&self) -> bool { false }
    // Some preview peers echo their selection change before the RPC reply.
    // No other transport gets an exception to topology checks.
    fn preview_config_echo(&self) -> bool { false }
    /// Whether this transport opts into projecting read-only tool call summaries
    /// (`tool_call` / `tool_call_update`) instead of failing closed as unsupported.
    /// Default `false`: DSH Live, plain Preview, and MacAntigravity chat-only
    /// transports continue rejecting tool updates and locking the turn.
    fn project_readonly_tool_events(&self) -> bool { false }
    fn before_control(&mut self) -> Result<(), AcpError> { Ok(()) }
    fn submit(&mut self, frame: &Value, check: &mut dyn FnMut() -> Result<(), AcpError>, submitted: &mut bool) -> Result<(), AcpError> {
        check()?;
        *submitted = true;
        self.send(frame)
    }
    fn send(&mut self, message: &Value) -> Result<(), AcpError>;
    fn recv(&mut self, timeout: Duration) -> Result<Value, AcpError>;
    /// Remove a frame that is already available without blocking. The default
    /// keeps scripted transports unchanged; the piped transport implements it
    /// so a new prompt never absorbs a notification left over from an older
    /// turn. Returning `Ok(None)` means the queue is currently empty.
    fn try_recv(&mut self) -> Result<Option<Value>, AcpError> { Ok(None) }
    fn shutdown(&mut self);
}

/// Real piped stdio transport. One stdout line is one JSON-RPC message; the
/// read loop owns blocking reads, while the caller can impose request deadlines.
pub struct StdioAcpTransport {
    live: bool,
    #[cfg(test)]
    pub(crate) partial: bool,
    stream_id: String,
    child: Option<Child>,
    stdin: Option<mpsc::SyncSender<Vec<u8>>>,
    writes: Receiver<std::io::Result<()>>,
    rx: Receiver<Result<Value, String>>,

}

impl StdioAcpTransport {
    /// Status checks have no in-flight prompts. Let the official client
    /// finish its local cleanup before the bounded shutdown fallback.
    #[cfg(target_os = "macos")]
    pub(crate) fn finish_check(&mut self) -> bool {
        self.stdin.take();
        let Some(child) = self.child.as_mut() else { return false };
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while std::time::Instant::now() < deadline {
            match child.try_wait() {
                Ok(Some(exit)) => {
                    self.child.take();
                    return exit.success();
                }
                Ok(None) => thread::sleep(Duration::from_millis(30)),
                Err(_) => break,
            }
        }
        false
    }

    pub fn spawn(mut command: Command) -> Result<Self, AcpError> {
        let child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| AcpError::Io(e.to_string()))?;
        #[cfg(all(not(windows), test))]
        let child = child.into();
        Self::attach(child, false)
    }

    pub(crate) fn attach(mut child: Child, live: bool) -> Result<Self, AcpError> {
        let stdin = child.stdin.take().ok_or_else(|| AcpError::Io("missing child stdin".into()))?;
        let stdout = child.stdout.take().ok_or_else(|| AcpError::Io("missing child stdout".into()))?;
        let stderr = child.stderr.take().ok_or_else(|| AcpError::Io("missing child stderr".into()))?;
        Ok(Self::from_pipes(Some(child), stdin, stdout, stderr, live))
    }

    /// The caller already owns a pinned Darwin session, not a std Child.
    /// Pipe attachment does not grant launch, login, or session permissions.
    #[cfg(target_os = "macos")]
    pub(crate) fn attach_observed_pipes(stdin: File, stdout: File, stderr: File, live: bool) -> Self {
        Self::from_pipes(None, stdin, stdout, stderr, live)
    }

    fn from_pipes(
        child: Option<Child>,
        mut stdin: impl Write + Send + 'static,
        stdout: impl Read + Send + 'static,
        stderr: impl Read + Send + 'static,
        live: bool,
    ) -> Self {
        let (tx, rx) = mpsc::sync_channel(64);
        thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            loop {
                let mut raw = String::new();
                let line = match reader.by_ref().take(4_194_305).read_line(&mut raw) {
                    Ok(0) => break,
                    Ok(n) if n > 4_194_304 => break,
                    Ok(_) => Ok(raw),
                    Err(e) => Err(e),
                };
                match line {
                    Ok(line) if line.trim().is_empty() => continue,
                    Ok(line) => match serde_json::from_str::<Value>(&line) {
                        Ok(mut value) => {
                            // Keep only routing metadata for Live. Never let a
                            // private body suppress an RPC or cross-session fault.
                            if value.pointer("/params/update/sessionUpdate").and_then(Value::as_str)
                                == Some("agent_thought_chunk")
                            {
                                if value["method"] != "session/update" || value.get("id").is_some()
                                    || value.get("result").is_some() || value.get("error").is_some()
                                {
                                    let _ = tx.send(Err("invalid private notification envelope".into()));
                                    break;
                                }
                                if !live { continue; }
                                value = json!({"jsonrpc":value["jsonrpc"],"method":"session/update",
                                    "params":{"sessionId":value["params"]["sessionId"],
                                    "update":{"sessionUpdate":"agent_thought_chunk"}}});
                            }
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

        // Peer diagnostics may include private content. Drain without retaining.
        thread::spawn(move || { let _ = std::io::copy(&mut BufReader::new(stderr), &mut std::io::sink()); });
        // Bound blocked writes too. Never enqueue a second write until the
        // original completes. A write timeout quarantines the host connection.
        let (writer, lines) = mpsc::sync_channel::<Vec<u8>>(1);
        let (done, writes) = mpsc::channel();
        thread::spawn(move || {
            for line in lines {
                let result = stdin.write_all(&line).and_then(|_| stdin.flush());
                if done.send(result).is_err() { break; }
            }
        });
        Self { live, #[cfg(test)] partial: false, stream_id: new_stream_id(), child, stdin: Some(writer), writes, rx }
    }

    /// No queued update from a prior turn or account topology change may
    /// silently spill into a subsequent prompt on this stream.
    pub(crate) fn ensure_quiet(&mut self) -> Result<(), AcpError> {
        match self.rx.try_recv() {
            Err(mpsc::TryRecvError::Empty) => Ok(()),
            Ok(Ok(frame)) => {
                if frame["method"] == "session/request_permission" && frame.get("id").is_some() {
                    self.send(&json!({"jsonrpc":"2.0","id":frame["id"],"result":{"outcome":{"outcome":"cancelled"}}}))?;
                }
                Err(AcpError::Protocol("unsolicited frame before dispatch".into()))
            }
            _ => Err(AcpError::Disconnected("reader closed".into())),
        }
    }

    /// Non-blockingly drains queued frames from the reader channel without
    /// dropping protocol notifications, so callers can detect unsolicited
    /// configuration or permission drift before submitting a prompt.
    pub(crate) fn drain_unsolicited_frames(&mut self) -> Result<Vec<Value>, AcpError> {
        let mut frames = Vec::new();
        loop {
            if frames.len() >= 128 {
                return Err(AcpError::Protocol("excessive unsolicited ACP frames".into()));
            }
            match self.rx.try_recv() {
                Err(mpsc::TryRecvError::Empty) => return Ok(frames),
                Ok(Ok(frame)) => frames.push(frame),
                Ok(Err(e)) => return Err(AcpError::Disconnected(clipped(&e, 400))),
                Err(mpsc::TryRecvError::Disconnected) => {
                    return Err(AcpError::Disconnected("ACP reader has stopped".into()));
                }
            }
        }
    }

    pub(crate) fn try_recv_frame(&mut self) -> Result<Option<Value>, AcpError> {
        match self.rx.try_recv() {
            Ok(Ok(value)) => Ok(Some(value)),
            Ok(Err(error)) => Err(AcpError::Disconnected(clipped(&error, 400))),
            Err(mpsc::TryRecvError::Empty) => Ok(None),
            Err(mpsc::TryRecvError::Disconnected) => Err(AcpError::Disconnected("ACP reader has stopped".into())),
        }
    }

    pub fn pid(&self) -> Option<u32> { self.child.as_ref().map(Child::id) }

    pub fn stderr_tail(&self) -> Vec<String> {
        Vec::new()
    }
}

impl AcpTransport for StdioAcpTransport {
    fn supports_ticks(&self) -> bool { true }
    fn stream_id(&self) -> &str { &self.stream_id }
    fn send(&mut self, message: &Value) -> Result<(), AcpError> {
        self.submit(message, &mut || Ok(()), &mut false)
    }
    fn live(&self) -> bool { self.live }
    fn before_control(&mut self) -> Result<(), AcpError> {
        if self.live { self.ensure_quiet()?; }
        Ok(())
    }
    fn submit(&mut self, message: &Value, check: &mut dyn FnMut() -> Result<(), AcpError>, submitted: &mut bool) -> Result<(), AcpError> {
        if self.live && message["method"] == "session/prompt" { self.ensure_quiet()?; }
        let stdin = self.stdin.as_mut().ok_or_else(|| AcpError::Disconnected("stdin closed".into()))?;
        let mut line = serde_json::to_vec(message).map_err(|e| AcpError::Invalid(e.to_string()))?;
        line.push(b'\n');
        check()?;
        #[cfg(test)]
        if self.partial { line.truncate(5); }
        stdin.try_send(line).map_err(|_| AcpError::Disconnected("writer unavailable".into()))?;
        // Queue ownership transferred. Even timeout or a short write
        // after this point must consume the reservation.
        *submitted = true;
        #[cfg(test)]
        if self.partial {
            self.writes.recv_timeout(Duration::from_secs(5)).unwrap().unwrap();
            return Err(AcpError::Io("synthetic partial write".into()));
        }
        self.writes.recv_timeout(Duration::from_secs(5))
            .map_err(|_| AcpError::Unknown("unconfirmed ACP write".into()))?
            .map_err(|e| AcpError::Io(e.to_string()))
    }

    fn recv(&mut self, timeout: Duration) -> Result<Value, AcpError> {
        match self.rx.recv_timeout(timeout) {
            Ok(Ok(v)) => Ok(v),
            Ok(Err(e)) => Err(AcpError::Disconnected(clipped(&e, 400))),
            Err(RecvTimeoutError::Timeout) => Err(AcpError::Timeout("no ACP frame before deadline".into())),
            Err(RecvTimeoutError::Disconnected) => Err(AcpError::Disconnected("ACP reader has stopped".into())),
        }
    }
    fn try_recv(&mut self) -> Result<Option<Value>, AcpError> { self.try_recv_frame() }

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

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpInitialize {
    pub protocol_version: u64,
    pub agent_name: String,
    pub agent_version: String,
    pub session_list: bool,
    pub session_resume: bool,
    #[serde(default)]
    pub load_session: bool,
    pub session_close: bool,
    #[serde(default)]
    pub auth_methods: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpConfigCatalog {
    pub model_config_id: Option<String>,
    pub effort_config_id: Option<String>,
    pub models: Vec<AcpModelOption>,
    pub efforts: Vec<AcpEffortOption>,
    pub current_model: Option<String>,
    pub current_effort: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode_config_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub modes: Vec<AcpModeOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_mode: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpModelOption {
    pub group: String,
    pub group_name: String,
    pub value: String,
    pub name: String,
    pub description: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpEffortOption {
    pub value: String,
    pub name: String,
    pub description: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpModeOption {
    pub value: String,
    pub name: String,
    pub description: Option<String>,
}

// DSH Preview may recompute the effort selector on a model change. Keep
// the exact model list (including provider groups) and explicit selection.
// Strict live ACP and effort-only changes still require full equality.
fn preview_model_refresh(expected: &AcpConfigCatalog, got: &AcpConfigCatalog) -> bool {
    if got.model_config_id != expected.model_config_id
        || got.current_model != expected.current_model
        || got.models != expected.models
        || got.models.iter().filter(|m| Some(&m.value) == got.current_model.as_ref()).count() != 1
        || got.mode_config_id != expected.mode_config_id
        || got.current_mode != expected.current_mode
        || got.modes != expected.modes
    {
        return false;
    }
    match (&got.effort_config_id, &got.current_effort) {
        (None, None) => got.efforts.is_empty(),
        (Some(id), Some(value)) if id == "reasoning_effort" => {
            let mut seen = std::collections::HashSet::new();
            got.effort_value_allowed(value) && got.efforts.iter().all(|e| seen.insert(&e.value))
        }
        _ => false,
    }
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
                if out.model_config_id.is_some() {
                    return Err(AcpError::Protocol("duplicate model selector".into()));
                }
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
                            let meta_gid = group.pointer("/_meta/minimax-code~1model/providerId")
                                .and_then(Value::as_str)
                                .map(str::to_owned)
                                .unwrap_or_default();
                            let meta_gname = group.pointer("/_meta/minimax-code~1model/providerName")
                                .and_then(Value::as_str)
                                .map(str::to_owned)
                                .unwrap_or_default();
                            out.models.push(AcpModelOption {
                                group: if gid.is_empty() { meta_gid } else { gid },
                                group_name: if gname.is_empty() { meta_gname } else { gname },
                                value,
                                name: opt_str(group, "name").unwrap_or_default(),
                                description: opt_str(group, "description"),
                            });
                        }
                    }
                }
            } else if category == "thought_level" || matches!(id, "reasoning_effort" | "thought_level" | "thinkingEffort") {
                if out.effort_config_id.is_some() {
                    return Err(AcpError::Protocol("duplicate reasoning selector".into()));
                }
                out.effort_config_id = Some(id.to_string());
                out.current_effort = opt_str(option, "currentValue");
                let mut seen = BTreeSet::new();
                let mut add = |item: &Value| -> Result<(), AcpError> {
                    let value = required_str(item, "value", "thought level")?;
                    if item.get("options").is_some() || !seen.insert(value.clone()) {
                        return Err(AcpError::Protocol("ambiguous thought level".into()));
                    }
                    out.efforts.push(AcpEffortOption {
                        value,
                        name: opt_str(item, "name").unwrap_or_default(),
                        description: opt_str(item, "description"),
                    });
                    Ok(())
                };
                if let Some(choices) = option.get("options").and_then(Value::as_array) {
                    for choice in choices {
                        if let Some(items) = choice.get("options") {
                            if choice.get("value").is_some() || !choice["group"].is_string() {
                                return Err(AcpError::Protocol("invalid thought level group".into()));
                            }
                            for item in items.as_array().ok_or_else(|| AcpError::Protocol("invalid effort options".into()))? {
                                add(item)?;
                            }
                        } else {
                            add(choice)?;
                        }
                    }
                }
            } else if category == "mode" || id == "mode" {
                if out.mode_config_id.is_some() {
                    return Err(AcpError::Protocol("duplicate mode selector".into()));
                }
                out.mode_config_id = Some(id.to_string());
                out.current_mode = opt_str(option, "currentValue");
                let mut seen = BTreeSet::new();
                if let Some(choices) = option.get("options").and_then(Value::as_array) {
                    for choice in choices {
                        if choice.get("options").is_some() || choice.get("group").is_some() {
                            return Err(AcpError::Protocol("invalid mode option".into()));
                        }
                        let value = required_str(choice, "value", "mode option")?;
                        if !seen.insert(value.clone()) {
                            return Err(AcpError::Protocol("ambiguous mode option".into()));
                        }
                        out.modes.push(AcpModeOption {
                            value,
                            name: opt_str(choice, "name").unwrap_or_default(),
                            description: opt_str(choice, "description"),
                        });
                    }
                }
            }
        }
        if out.model_config_id.is_some() && out.model_config_id == out.effort_config_id {
            return Err(AcpError::Protocol("collision between model and reasoning selectors".into()));
        }
        if out.mode_config_id.is_some()
            && (out.mode_config_id == out.model_config_id || out.mode_config_id == out.effort_config_id)
        {
            return Err(AcpError::Protocol("collision between mode and model/reasoning selectors".into()));
        }
        Ok(out)
    }

    pub fn model_value_allowed(&self, value: &str) -> bool {
        self.models.iter().any(|m| m.value == value)
    }
    pub fn effort_value_allowed(&self, value: &str) -> bool {
        self.efforts.iter().any(|e| e.value == value)
    }
    pub fn mode_value_allowed(&self, value: &str) -> bool {
        self.modes.iter().any(|m| m.value == value)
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
    pub runtime_id: String,
    pub session_id: String,
    pub cwd: String,
    pub config: AcpConfigCatalog,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpUsageUpdate { pub used: u64, pub size: u64 }

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AcpBusinessResult { Text, Empty, Truncated, Refused, Cancelled }

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpPromptOutcome {
    pub runtime_id: String,
    pub session_id: String,
    /// Caller-visible stable identity for this logical turn.
    pub request_id: String,
    /// Locally allocated JSON-RPC id; persisted in recovery state so late replies cannot alias a new request.
    pub json_rpc_id: u64,
    pub text: String,
    pub message_id: Option<String>,
    /// Protocol termination reason, not a business result or a stop proof.
    pub stop_reason: String,
    pub business_result: AcpBusinessResult,
    pub usage_updates: Vec<AcpUsageUpdate>,
    pub text_chunks: usize,
    pub permission_requested: bool,
    /// ACP end_turn/close/cancel is NOT a verified M3/M4 Stop or ownership release.
    pub stop_confirmed: bool,
}

/// Advisory ACP v1 checklist. Only bounded public state counts cross IPC.
/// Each notification replaces the complete list. Never retain or display
/// entry text, internal thoughts, tool payloads or extension metadata.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpPlanCounts {
    pending: u16,
    in_progress: u16,
    completed: u16,
}

impl AcpPlanCounts {
    fn snapshot(entries: &[Value]) -> Option<Self> {
        if entries.is_empty() || entries.len() > 256 {
            return None;
        }
        let mut counts = Self::default();
        for entry in entries {
            if !entry["content"].as_str().is_some_and(|s| !s.trim().is_empty())
                || !matches!(entry["priority"].as_str(), Some("high" | "medium" | "low"))
            {
                return None;
            }
            match entry["status"].as_str()? {
                "pending" => counts.pending += 1,
                "in_progress" => counts.in_progress += 1,
                "completed" => counts.completed += 1,
                _ => return None,
            }
        }
        Some(counts)
    }
}

fn is_zero_u32(v: &u32) -> bool {
    *v == 0
}

/// Sanitized, bounded read-only projection of a native ACP tool/command/file event.
/// Never carries raw arguments, file contents, diffs, stdout, or execution authority.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpToolEventSummary {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub status: String,
}

fn sanitize_tool_label(raw: &str, max_chars: usize) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '<' | '>'))
        .take(max_chars)
        .collect();
    cleaned.trim().to_owned()
}

fn map_tool_kind(raw: &str) -> &'static str {
    match raw {
        "execute" | "command" | "bash" | "shell" | "terminal" => "command",
        "edit" | "write" | "patch" | "delete" | "move" | "file" | "file_change" => "file_change",
        "read" | "search" | "fetch" | "think" | "tool" => "tool",
        _ => "other",
    }
}

fn map_tool_status(raw: &str) -> &'static str {
    match raw {
        "pending" => "pending",
        "in_progress" | "running" => "in_progress",
        "completed" | "done" | "ok" => "completed",
        "failed" | "error" => "failed",
        "cancelled" | "canceled" => "cancelled",
        _ => "pending",
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpPromptProgress {
    // Live view only. No saved plan, authority, budget or completion evidence.
    #[serde(skip)]
    pub plan: Option<AcpPlanCounts>,
    /// A rejected frame cannot subsequently become a successful result.
    pub invalid: bool,
    // Scoped to this turn, including a late response after a timeout. Never
    // infer permission activity from another session's global counter.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub permission_requested: bool,
    pub text: String,
    pub message_id: Option<String>,
    pub usage_updates: Vec<AcpUsageUpdate>,
    pub text_chunks: usize,
    /// Count of private `agent_thought_chunk` frames received during this turn.
    /// Raw thought text is still discarded immediately at receipt and never retained.
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub reasoning_chunks: u32,
    /// Bounded, sanitized read-only summary of native tool/command/file events.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tool_events: Vec<AcpToolEventSummary>,
}

impl AcpPromptProgress {
    fn observe_update(&mut self, msg: &Value, expected_session: &str, allow_tool_events: bool) -> Result<(), AcpError> {
        if self.invalid {
            return Err(AcpError::Protocol("turn already invalidated".into()));
        }
        let result = self.apply_update(msg, expected_session, allow_tool_events);
        if result.is_err() { self.invalid = true; }
        result
    }

    fn apply_update(&mut self, msg: &Value, expected_session: &str, allow_tool_events: bool) -> Result<(), AcpError> {
        if msg.get("method").and_then(Value::as_str) != Some("session/update") {
            return Err(AcpError::Protocol("unexpected notification during prompt".into()));
        }
        let params = msg.get("params").ok_or_else(|| AcpError::Protocol("session/update lacks params".into()))?;
        if params.get("sessionId").and_then(Value::as_str) != Some(expected_session) {
            return Err(AcpError::Protocol("session/update belongs to another session".into()));
        }
        let update = params.get("update").ok_or_else(|| AcpError::Protocol("session/update lacks update".into()))?;
        match update.get("sessionUpdate").and_then(Value::as_str).unwrap_or("") {
            "agent_message_chunk" => {
                if update.get("content").and_then(|c| c.get("type")).and_then(Value::as_str) != Some("text") {
                    return Err(AcpError::Protocol("non-text agent_message_chunk is outside Chat-only text mode".into()));
                }
                let chunk = update.get("content").and_then(|c| c.get("text")).and_then(Value::as_str)
                    .ok_or_else(|| AcpError::Protocol("text chunk misses text".into()))?;
                if self.text.len().saturating_add(chunk.len()) > 2_000_000 {
                    return Err(AcpError::Protocol("assistant text exceeds local safety limit".into()));
                }
                if let Some(id) = update.get("messageId").and_then(Value::as_str) {
                    if self.message_id.as_deref().is_some_and(|prev| prev != id) {
                        return Err(AcpError::Protocol("multiple assistant message ids in one turn".into()));
                    }
                    self.message_id = Some(id.to_string());
                }
                self.text_chunks += 1;
                self.text.push_str(chunk);
            }
            // This branch deliberately does not read or clone the content. The raw
            // notification Value is dropped at receipt and no thought text enters
            // progress, recovery state, errors, logs or snapshots. Only the bounded
            // activity count is surfaced so the UI can show reasoning activity.
            "agent_thought_chunk" => {
                self.reasoning_chunks = self.reasoning_chunks.saturating_add(1);
            }
            "tool_call" | "tool_call_update" if allow_tool_events => {
                let id = update
                    .get("toolCallId")
                    .or_else(|| update.get("id"))
                    .and_then(Value::as_str)
                    .map(|s| sanitize_tool_label(s, 64))
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| format!("event-{}", self.tool_events.len() + 1));
                let kind = update
                    .get("kind")
                    .and_then(Value::as_str)
                    .map(map_tool_kind)
                    .map(str::to_owned);
                let title = update
                    .get("title")
                    .and_then(Value::as_str)
                    .map(|s| sanitize_tool_label(s, 64))
                    .filter(|s| !s.is_empty());
                let status = update
                    .get("status")
                    .and_then(Value::as_str)
                    .map(map_tool_status)
                    .map(str::to_owned);
                if let Some(existing) = self.tool_events.iter_mut().find(|e| e.id == id) {
                    if let Some(k) = kind {
                        existing.kind = k;
                    }
                    if let Some(t) = title {
                        existing.title = t;
                    }
                    if let Some(s) = status {
                        existing.status = s;
                    }
                } else if self.tool_events.len() < 32 {
                    self.tool_events.push(AcpToolEventSummary {
                        id,
                        kind: kind.unwrap_or_else(|| "tool".to_owned()),
                        title: title.unwrap_or_else(|| "工具调用".to_owned()),
                        status: status.unwrap_or_else(|| "pending".to_owned()),
                    });
                }
            }
            "plan" if update["entries"].is_array() => {
                self.plan = update["entries"].as_array().and_then(|rows| AcpPlanCounts::snapshot(rows));
            }
            // Informational extensions are scoped to the expected session
            // above. Never use them to rename a session or register commands.
            "available_commands_update" if update["availableCommands"].is_array() => {}
            "session_info_update" if update.as_object().is_some_and(|fields| {
                fields.keys().all(|k| matches!(k.as_str(), "sessionUpdate" | "title" | "updatedAt" | "_meta"))
                    && ["title", "updatedAt"].iter().any(|k| update.get(*k).is_some())
                    && ["title", "updatedAt"].iter().all(|k| update[*k].is_string() || update[*k].is_null())
            }) => {}
            "usage_update" => {
                let used = update.get("used").and_then(Value::as_u64)
                    .ok_or_else(|| AcpError::Protocol("usage_update lacks used".into()))?;
                let size = update.get("size").and_then(Value::as_u64)
                    .ok_or_else(|| AcpError::Protocol("usage_update lacks size".into()))?;
                let snapshot = AcpUsageUpdate { used, size };
                // usage_update is a latest-context snapshot, not a text event. Equal
                // snapshots are idempotent and never added twice; no event is dropped
                // based on text/content equality.
                if self.usage_updates.last() != Some(&snapshot) {
                    self.usage_updates.push(snapshot);
                }
            }
            _ => return Err(AcpError::Protocol("unsupported sessionUpdate kind during prompt".into())),
        }
        Ok(())
    }

    fn into_outcome(
        self,
        result: &Value,
        runtime_id: &str,
        session_id: &str,
        request_id: &str,
        json_rpc_id: u64,
    ) -> Result<AcpPromptOutcome, AcpError> {
        if self.invalid {
            return Err(AcpError::Protocol("invalidated turn requires reconciliation".into()));
        }
        let stop_reason = result.get("stopReason").and_then(Value::as_str)
            .ok_or_else(|| AcpError::Protocol("prompt response lacks stopReason".into()))?;
        let business_result = match stop_reason {
            "end_turn" => if self.text.trim().is_empty() { AcpBusinessResult::Empty } else { AcpBusinessResult::Text },
            "max_tokens" | "max_turn_requests" => AcpBusinessResult::Truncated,
            "refusal" => AcpBusinessResult::Refused,
            "cancelled" => AcpBusinessResult::Cancelled,
            _ => return Err(AcpError::Protocol("unknown stopReason in prompt response".into())),
        };
        Ok(AcpPromptOutcome {
            runtime_id: runtime_id.to_string(),
            session_id: session_id.to_string(),
            request_id: request_id.to_string(),
            json_rpc_id,
            text: self.text,
            message_id: self.message_id,
            stop_reason: stop_reason.to_string(),
            business_result,
            usage_updates: self.usage_updates,
            text_chunks: self.text_chunks,
            permission_requested: self.permission_requested,
            stop_confirmed: false,
        })
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AcpSessionLifecycle { Active, Closed, NeedsReconcile }

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpUnknownTurn {
    pub request_id: String,
    pub json_rpc_id: u64,
    pub reason: String,
    pub progress: AcpPromptProgress,
    /// Only a stop reason or an RPC error code, never a raw protocol frame.
    pub late_reply: Option<Result<String, i64>>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpSessionBinding {
    pub runtime_id: String,
    pub session_id: String,
    pub cwd: String,
    pub lifecycle: AcpSessionLifecycle,
    pub config: Option<AcpConfigCatalog>,
    // Keep the last accepted selection even when close invalidates the catalog.
    pub selected_model: String,
    pub selected_effort: Option<String>,
    pub unknown_turn: Option<AcpUnknownTurn>,
    /// Request identities that reached a terminal (success, explicit RPC error or
    /// explicit reconciliation). Reusing one does not submit another turn.
    pub closed_request_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcpRecoveryState {
    pub stream_id: String,
    pub schema: u32,
    pub runtime_id: String,
    pub next_jsonrpc_id: u64,
    pub next_request_seq: u64,
    pub retired_response_ids: Vec<u64>,
    pub initialize: Option<AcpInitialize>,
    pub permission_requests: usize,
    pub sessions: Vec<AcpSessionBinding>,
}

pub const ACP_RECOVERY_SCHEMA: u32 = 2;

enum PromptFrame {
    Continue,
    Response(Value),
}

pub struct AcpClient<T: AcpTransport> {
    transport: T,
    runtime_id: String,
    next_id: u64,
    next_request_seq: u64,
    sessions: BTreeMap<String, AcpSessionBinding>,
    retired_response_ids: BTreeSet<u64>,
    // Only turns from a previous transport may be explicitly retired without
    // draining their response. ACP update notifications carry no request id.
    detached_turns: BTreeSet<u64>,
    pub initialize: Option<AcpInitialize>,
    pub permission_requests: usize,
    // These capabilities belong to the negotiated transport. Restoring a
    // history snapshot cannot authorize an account read or a browser flow.
    auth_status_capable: bool,
    agent_auth_methods: BTreeSet<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum AcpAuthStatus {
    Authenticated,
    Unauthenticated,
    Unknown,
    NotRequired,
}

impl<T: AcpTransport> AcpClient<T> {
    pub fn new(transport: T) -> Self {
        Self::new_for_runtime("acp-runtime-local", transport)
    }

    pub fn new_for_runtime(runtime_id: &str, transport: T) -> Self {
        Self {
            transport,
            runtime_id: runtime_id.to_string(),
            next_id: 1,
            next_request_seq: 1,
            sessions: BTreeMap::new(),
            retired_response_ids: BTreeSet::new(),
            detached_turns: BTreeSet::new(),
            initialize: None,
            permission_requests: 0,
            auth_status_capable: false,
            agent_auth_methods: BTreeSet::new(),
        }
    }

    pub fn runtime_id(&self) -> &str { &self.runtime_id }
    pub fn transport(&self) -> &T { &self.transport }
    pub fn shutdown(&mut self) { self.transport.shutdown(); }
    pub fn transport_mut(&mut self) -> &mut T { &mut self.transport }
    pub fn session(&self, session_id: &str) -> Option<&AcpSessionBinding> { self.sessions.get(session_id) }
    pub fn pending_unknown(&self, session_id: &str) -> Option<&AcpUnknownTurn> {
        self.sessions.get(session_id).and_then(|binding| binding.unknown_turn.as_ref())
    }

    pub fn recovery_state(&self) -> AcpRecoveryState {
        AcpRecoveryState {
            schema: ACP_RECOVERY_SCHEMA,
            stream_id: self.transport.stream_id().to_owned(),
            runtime_id: self.runtime_id.clone(),
            next_jsonrpc_id: self.next_id,
            next_request_seq: self.next_request_seq,
            retired_response_ids: self.retired_response_ids.iter().copied().collect(),
            initialize: self.initialize.clone(),
            permission_requests: self.permission_requests,
            sessions: self.sessions.values().cloned().collect(),
        }
    }

    /// The supplied transport must be fresh, isolated from the previous peer's
    /// unread frames. Recovery data does not itself authorize a retry.
    pub fn restore_from_recovery(transport: T, state: AcpRecoveryState) -> Result<Self, AcpError> {
        if state.schema != ACP_RECOVERY_SCHEMA {
            return Err(AcpError::Invalid("unsupported ACP recovery state schema".into()));
        }
        if state.stream_id.is_empty() || transport.stream_id().is_empty() || state.stream_id == transport.stream_id() {
            return Err(AcpError::Invalid("recovery requires a fresh ACP transport".into()));
        }
        if state.runtime_id.trim().is_empty() {
            return Err(AcpError::Invalid("recovery state lacks a runtime id".into()));
        }
        if state.next_jsonrpc_id == 0 {
            return Err(AcpError::Invalid("recovery state next JSON-RPC id must be positive".into()));
        }
        let mut sessions = BTreeMap::new();
        let mut max_seen_jsonrpc = 0u64;
        let mut detached_turns = BTreeSet::new();
        for binding in &state.sessions {
            if binding.runtime_id != state.runtime_id {
                return Err(AcpError::Invalid("recovery session runtime id does not match the client runtime".into()));
            }
            if binding.session_id.trim().is_empty() || sessions.contains_key(&binding.session_id) {
                return Err(AcpError::Invalid("recovery state has an empty or duplicate native session id".into()));
            }
            if let Some(unknown) = &binding.unknown_turn {
                if unknown.json_rpc_id == 0 || !detached_turns.insert(unknown.json_rpc_id)
                    || state.retired_response_ids.contains(&unknown.json_rpc_id)
                {
                    return Err(AcpError::Invalid("ambiguous recovery RPC identity".into()));
                }
                max_seen_jsonrpc = max_seen_jsonrpc.max(unknown.json_rpc_id);
            }
            sessions.insert(binding.session_id.clone(), binding.clone());
        }
        if state.next_jsonrpc_id <= max_seen_jsonrpc {
            return Err(AcpError::Invalid("recovery state next JSON-RPC id does not advance past an unknown turn".into()));
        }
        Ok(Self {
            transport,
            runtime_id: state.runtime_id,
            detached_turns,
            next_id: state.next_jsonrpc_id,
            next_request_seq: state.next_request_seq.max(1),
            sessions,
            retired_response_ids: state.retired_response_ids.into_iter().collect(),
            initialize: state.initialize,
            permission_requests: state.permission_requests,
            auth_status_capable: false,
            agent_auth_methods: BTreeSet::new(),
        })
    }

    fn response_result(msg: Value) -> Result<Value, AcpError> {
        if let Some(err) = msg.get("error").filter(|value| !value.is_null()) {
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

    /// All foreground waits share one ordered transport. Route a known late
    /// frame to its owner without consuming the foreground request's deadline.
    fn recv_for(&mut self, rpc: u64, deadline: Instant) -> Result<Value, AcpError> {
        loop {
            let remaining = deadline.checked_duration_since(Instant::now())
                .ok_or_else(|| AcpError::Timeout("ACP receive deadline".into()))?;
            let msg = self.transport.recv(remaining)?;
            if self.transport.live() {
                let notification = msg.get("method").is_some();
                if msg["jsonrpc"] != "2.0"
                    || (notification && (!msg["method"].is_string() || msg.get("result").is_some() || msg.get("error").is_some()))
                    || (!notification && (msg.get("result").is_some() == msg.get("error").is_some() || msg.get("params").is_some()))
                    || msg.pointer("/params/update/sessionUpdate").and_then(Value::as_str) == Some("config_option_update")
                {
                    return Err(AcpError::Protocol("invalid envelope or topology drift".into()));
                }
            }
            if let Some(method) = msg.get("method") {
                if method == "session/update" && msg.get("id").is_none() {
                    if let Some(sid) = msg.pointer("/params/sessionId").and_then(Value::as_str) {
                        if let Some(turn) = self.sessions.get_mut(sid).and_then(|s| s.unknown_turn.as_mut()) {
                            if turn.json_rpc_id != rpc {
                                if self.detached_turns.contains(&turn.json_rpc_id) {
                                    turn.progress.invalid = true;
                                    if self.transport.live() { return Err(AcpError::Protocol("detached or completed update".into())); }
                                } else if turn.late_reply.is_none() {
                                    // A response already captured this turn's terminal on
                                    // the same stream. Later updates are duplicate/late
                                    // traffic and must not invalidate the captured reply.
                                    let allow_tool_events = self.transport.project_readonly_tool_events();
                                    let is_live = self.transport.live();
                                    if let Err(error) = turn.progress.observe_update(&msg, sid, allow_tool_events) {
                                        if is_live { return Err(error); }
                                        turn.reason = error.to_string();
                                    }
                                }
                                continue;
                            }
                        }
                    }
                }
                return Ok(msg);
            }
            let Some(id) = msg.get("id").and_then(Value::as_u64) else { return Ok(msg) };
            if id == rpc { return Ok(msg); }
            if self.retired_response_ids.contains(&id) {
                if self.transport.live() { return Err(AcpError::Protocol("retired reply".into())); }
                continue;
            }
            let owner = self.sessions.values_mut()
                .filter_map(|binding| binding.unknown_turn.as_mut())
                .find(|turn| turn.json_rpc_id == id);
            let Some(turn) = owner else { return Ok(msg) };
            // A replacement stream cannot complete a turn from the old stream.
            // Only replies already captured in the snapshot are eligible for polling.
            if self.detached_turns.contains(&id) {
                turn.progress.invalid = true;
                if self.transport.live() { return Err(AcpError::Protocol("detached or duplicate reply".into())); }
                continue;
            }
            // The JSON-RPC id owns exactly one response. A duplicate response
            // on the same stream is the same captured terminal, not new data.
            if turn.late_reply.is_some() { continue; }
            match Self::response_result(msg) {
                Ok(result) => match result.get("stopReason").and_then(Value::as_str) {
                    Some(reason @ ("end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled")) => {
                        turn.late_reply = Some(Ok(reason.to_owned()));
                    }
                    _ => turn.progress.invalid = true,
                },
                Err(AcpError::Rpc(code, _)) => turn.late_reply = Some(Err(code)),
                Err(_) => turn.progress.invalid = true,
            }
        }
    }

    /// Before a new prompt is submitted, consume frames that were left behind
    /// by earlier turns. ACP updates carry no turn identity, so counting a
    /// queued old notification as part of the new turn would corrupt its
    /// progress. Updates are therefore dropped (or routed to their still
    /// unknown owner); duplicate responses of an already-settled request are
    /// ignored; a response nobody can attribute is a protocol error.
    ///
    /// Live mode keeps its stricter `ensure_quiet` contract and is unchanged.
    fn discard_stale_before_prompt(&mut self) -> Result<(), AcpError> {
        if self.transport.live() { return Ok(()); }
        for _ in 0..128 {
            let Some(msg) = self.transport.try_recv()? else { return Ok(()) };
            if topology_change(&msg) {
                return Err(AcpError::Protocol("ACP selection changed before dispatch".into()));
            }
            if let Some(method) = msg.get("method").and_then(Value::as_str) {
                if msg.get("id").is_some() {
                    self.reject_server_request(&msg)?;
                    continue;
                }
                if method == "session/update" {
                    if let Some(sid) = msg.pointer("/params/sessionId").and_then(Value::as_str) {
                        if let Some(turn) = self.sessions.get_mut(sid).and_then(|b| b.unknown_turn.as_mut()) {
                            if self.detached_turns.contains(&turn.json_rpc_id) {
                                turn.progress.invalid = true;
                            } else if turn.late_reply.is_none() {
                                let allow_tool_events = self.transport.project_readonly_tool_events();
                                if let Err(error) = turn.progress.observe_update(&msg, sid, allow_tool_events) {
                                    turn.reason = error.to_string();
                                }
                            }
                        }
                    }
                }
                // Stale notifications never belong to the prompt about to be sent.
                continue;
            }
            let Some(id) = msg.get("id").and_then(Value::as_u64) else {
                return Err(AcpError::Protocol("unexpected pre-prompt frame".into()));
            };
            if self.retired_response_ids.contains(&id) { continue; }
            if let Some(turn) = self.sessions.values_mut()
                .filter_map(|binding| binding.unknown_turn.as_mut())
                .find(|turn| turn.json_rpc_id == id)
            {
                if self.detached_turns.contains(&id) {
                    turn.progress.invalid = true;
                    continue;
                }
                if turn.late_reply.is_some() { continue; }
                match Self::response_result(msg) {
                    Ok(result) => match result.get("stopReason").and_then(Value::as_str) {
                        Some(reason @ ("end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled")) => {
                            turn.late_reply = Some(Ok(reason.to_owned()));
                        }
                        _ => turn.progress.invalid = true,
                    },
                    Err(AcpError::Rpc(code, _)) => turn.late_reply = Some(Err(code)),
                    Err(_) => turn.progress.invalid = true,
                }
                continue;
            }
            return Err(AcpError::Protocol("unexpected response before prompt dispatch".into()));
        }
        Err(AcpError::Protocol("excessive stale ACP frames".into()))
    }

    fn request(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value, AcpError> {
        self.transport.before_control()?;
        let id = self.next_id;
        self.next_id = self.next_id.saturating_add(1);
        self.transport.send(&json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}))?;
        let mut echoed: Option<Value> = None;
        let deadline = Instant::now() + timeout;
        loop {
            let now = Instant::now();
            if now >= deadline {
                return Err(AcpError::Timeout(format!("{method} did not answer in time; request id {id} is now ambiguous")));
            }
            let msg = self.recv_for(id, deadline)?;
            if msg.get("method").is_some() {
                if msg.get("id").is_some() {
                    self.reject_server_request(&msg)?;
                }
                if method == "session/load" && msg["method"] == "session/update"
                    && (msg["jsonrpc"] != "2.0" || msg.get("id").is_some() || msg["params"]["sessionId"] != params["sessionId"]
                        || !msg["params"]["update"]["sessionUpdate"].is_string())
                {
                    return Err(AcpError::Protocol("unexpected session/load replay".into()));
                }
                if method == "session/set_config_option" && self.transport.preview_config_echo()
                    && !self.transport.live() && msg["jsonrpc"] == "2.0"
                    && msg["method"] == "session/update" && msg.get("id").is_none()
                    && msg.get("error").is_none() && msg.get("result").is_none()
                    && params["sessionId"].as_str().is_some_and(|s| !s.is_empty())
                    && msg["params"]["sessionId"] == params["sessionId"]
                    && msg["params"]["update"]["sessionUpdate"] == "config_option_update"
                {
                    // A notification cannot substitute for the verified RPC
                    // response. If it supplied a catalog, both must agree.
                    if let Some(options) = msg["params"]["update"].get("configOptions") {
                        if !options.is_array() || echoed.as_ref().is_some_and(|v| v != options) {
                            return Err(AcpError::Protocol("conflicting ACP config echo".into()));
                        }
                        echoed = Some(options.clone());
                    }
                    continue;
                }
                if self.transport.live() || topology_change(&msg) {
                    return Err(AcpError::Protocol("ACP topology changed; reconnect and verify selection".into()));
                }
                // Notifications received outside an active prompt are not cached.
                // This is especially important for private thought notifications.
                continue;
            }
            let response_id = msg.get("id").and_then(Value::as_u64);
            if response_id == Some(id) {
                let response = Self::response_result(msg)?;
                if echoed.is_some_and(|options| response["configOptions"] != options) {
                    return Err(AcpError::Protocol("ACP config echo disagrees with response".into()));
                }
                return Ok(response);
            }
            return Err(AcpError::Protocol(format!("unexpected or out-of-order response id while awaiting {id}")));
        }
    }

    pub fn initialize(&mut self, timeout: Duration) -> Result<AcpInitialize, AcpError> {
        self.auth_status_capable = false;
        self.agent_auth_methods.clear();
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
        let auth_methods = result
            .get("authMethods")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| item.get("id").and_then(Value::as_str))
                    .filter(|id| {
                        !id.is_empty()
                            && id.len() <= 64
                            && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
                    })
                    .take(16)
                    .map(str::to_owned)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        let init = AcpInitialize {
            protocol_version,
            agent_name: agent.get("name").and_then(Value::as_str).unwrap_or("unknown").to_string(),
            agent_version: agent.get("version").and_then(Value::as_str).unwrap_or("unknown").to_string(),
            session_list: session_caps.and_then(|c| c.get("list")).map(|v| v.is_object()).unwrap_or(false),
            session_resume: session_caps.and_then(|c| c.get("resume")).map(|v| v.is_object()).unwrap_or(false),
            load_session: caps.get("loadSession").and_then(Value::as_bool) == Some(true),
            session_close: session_caps.and_then(|c| c.get("close")).map(|v| v.is_object()).unwrap_or(false),
            auth_methods,
        };
        self.auth_status_capable = caps.pointer("/auth/status").is_some_and(Value::is_object);
        if let Some(methods) = result["authMethods"].as_array().filter(|all| all.len() <= 16) {
            for method in methods {
                let Some(id) = method["id"].as_str() else { continue };
                if init.auth_methods.iter().any(|name| name == id)
                    && methods.iter().filter(|item| item["id"] == id).count() == 1
                    && method.get("type").is_none_or(|kind| kind == "agent")
                {
                    self.agent_auth_methods.insert(id.into());
                }
            }
        }
        self.initialize = Some(init.clone());
        Ok(init)
    }

    pub(crate) fn supports_agent_auth(&self, id: &str) -> bool {
        self.agent_auth_methods.contains(id)
    }

    /// ACP v1 declares accounts display-only. Never retain an email, token,
    /// profile label or plan as a stable identity or as evidence for billing.
    pub(crate) fn auth_status(&mut self, timeout: Duration) -> Result<AcpAuthStatus, AcpError> {
        if !self.auth_status_capable { return Ok(AcpAuthStatus::Unknown); }
        let status = self.request("auth/status", json!({}), timeout)?;
        match status["state"].as_str() {
            Some("authenticated") => Ok(AcpAuthStatus::Authenticated),
            Some("unauthenticated") => Ok(AcpAuthStatus::Unauthenticated),
            Some("not_required") => Ok(AcpAuthStatus::NotRequired),
            Some("unknown") => Ok(AcpAuthStatus::Unknown),
            _ => Err(AcpError::Protocol("invalid ACP authentication status".into())),
        }
    }

    /// Host-only protocol primitive. There is no IPC method taking a login
    /// method, command, credential or URL. Login success is not chat consent.
    pub(crate) fn authenticate_personal(&mut self, timeout: Duration) -> Result<(), AcpError> {
        if !self.auth_status_capable || !self.supports_agent_auth("oauth-personal") {
            return Err(AcpError::Invalid("personal OAuth was not negotiated".into()));
        }
        let reply = self.request("authenticate", json!({"methodId":"oauth-personal"}), timeout)?;
        if !reply.is_object() {
            return Err(AcpError::Protocol("invalid ACP authentication reply".into()));
        }
        Ok(())
    }

    fn parse_validated_config(&self, result: &Value, operation: &str) -> Result<AcpConfigCatalog, AcpError> {
        let value = result.get("configOptions").ok_or_else(|| AcpError::Protocol(format!("{operation} lacks configOptions")))?;
        if self.transport.live() {
            return AcpConfigCatalog::live_options(value);
        }
        let config = AcpConfigCatalog::from_config_options(value)?;
        config.validate_for_binding()?;
        Ok(config)
    }

    pub fn new_session(&mut self, cwd: &str, timeout: Duration) -> Result<AcpSessionOpen, AcpError> {
        if cwd.trim().is_empty() { return Err(AcpError::Invalid("session/new requires a non-empty cwd".into())); }
        let result = self.request("session/new", json!({"cwd": cwd, "mcpServers": []}), timeout)?;
        let session_id = required_str(&result, "sessionId", "session/new")?;
        if session_id.trim().is_empty() { return Err(AcpError::Protocol("session/new returned an empty session id".into())); }
        let config = self.parse_validated_config(&result, "session/new")?;
        if self.sessions.contains_key(&session_id) {
            return Err(AcpError::Protocol("session/new returned an already-bound native session id".into()));
        }
        self.sessions.insert(session_id.clone(), AcpSessionBinding {
            runtime_id: self.runtime_id.clone(),
            session_id: session_id.clone(),
            cwd: cwd.to_string(),
            lifecycle: AcpSessionLifecycle::Active,
            config: Some(config.clone()),
            selected_model: config.current_model.clone().expect("validated model"),
            selected_effort: config.current_effort.clone(),
            unknown_turn: None,
            closed_request_ids: Vec::new(),
        });
        Ok(AcpSessionOpen { runtime_id: self.runtime_id.clone(), session_id, cwd: cwd.to_string(), config })
    }

    fn mark_needs_reconcile(&mut self, session_id: &str) {
        if let Some(binding) = self.sessions.get_mut(session_id) {
            if binding.lifecycle != AcpSessionLifecycle::Closed {
                binding.lifecycle = AcpSessionLifecycle::NeedsReconcile;
            }
        }
    }

    /// Native Preview only: removes or clears a session binding when native
    /// permission, model, or billing evidence fails verification so no
    /// subsequent prompt can be dispatched on that session.
    pub fn invalidate_session(&mut self, session_id: &str) {
        if let Some(binding) = self.sessions.get_mut(session_id) {
            if binding.unknown_turn.is_some() {
                binding.lifecycle = AcpSessionLifecycle::NeedsReconcile;
                binding.config = None;
                return;
            }
        }
        self.sessions.remove(session_id);
    }

    // Prefer resume. With load-only peers history is replayed as notifications.
    // The local journal already owns that history. Never stream it as a new turn,
    // retry a failed restore with another method, or silently accept stale options.
    fn restore_session_request(&mut self, sid: &str, cwd: &str, timeout: Duration) -> Result<Value, AcpError> {
        let method = match &self.initialize {
            Some(caps) if caps.session_resume => "session/resume",
            Some(caps) if caps.load_session => "session/load",
            _ => return Err(AcpError::Invalid("native session restoration unavailable".into())),
        };
        let reply = self.request(method, json!({"sessionId": sid, "cwd": cwd, "mcpServers": []}), timeout)?;
        if !reply.is_object() || reply.get("sessionId").is_some_and(|id| id != sid) {
            return Err(AcpError::Protocol("invalid session restoration identity".into()));
        }
        if method == "session/load" && reply.get("configOptions").is_none() {
            return Err(AcpError::Protocol("session/load lacks fresh configOptions".into()));
        }
        Ok(reply)
    }

    /// Native Preview only: resumes a session and requires fresh `configOptions`
    /// from the peer (no cached fallback catalog), returning both the parsed
    /// catalog and raw JSON options for fail-closed host checks.
    pub fn resume_session_raw(
        &mut self,
        session_id: &str,
        cwd: &str,
        timeout: Duration,
    ) -> Result<(AcpConfigCatalog, Value), AcpError> {
        if session_id.trim().is_empty() || cwd.trim().is_empty() {
            return Err(AcpError::Invalid("session/resume requires non-empty sessionId and cwd".into()));
        }
        if let Some(binding) = self.sessions.get(session_id) {
            if binding.cwd != cwd {
                return Err(AcpError::Invalid("session/resume cwd differs from the native session binding".into()));
            }
        }
        let result = match self.restore_session_request(session_id, cwd, timeout) {
            Ok(result) => result,
            Err(error) => {
                self.mark_needs_reconcile(session_id);
                return Err(error);
            }
        };
        let Some(raw_options) = result.get("configOptions").cloned() else {
            self.mark_needs_reconcile(session_id);
            return Err(AcpError::Protocol("session/resume lacks configOptions".into()));
        };
        let config = match self.parse_validated_config(&result, "session/resume") {
            Ok(config) => config,
            Err(error) => {
                self.mark_needs_reconcile(session_id);
                return Err(error);
            }
        };
        match self.sessions.get_mut(session_id) {
            Some(binding) => {
                if (self.transport.live() && binding.config.as_ref() != Some(&config))
                    || config.current_model.as_deref() != Some(binding.selected_model.as_str())
                    || config.current_effort != binding.selected_effort
                {
                    binding.lifecycle = AcpSessionLifecycle::NeedsReconcile;
                    return Err(AcpError::Protocol("resume changed the accepted model or effort".into()));
                }
                binding.cwd = cwd.to_string();
                binding.config = Some(config.clone());
                binding.lifecycle = AcpSessionLifecycle::Active;
            }
            None => {
                self.sessions.insert(session_id.to_string(), AcpSessionBinding {
                    runtime_id: self.runtime_id.clone(),
                    session_id: session_id.to_string(),
                    cwd: cwd.to_string(),
                    lifecycle: AcpSessionLifecycle::Active,
                    config: Some(config.clone()),
                    selected_model: config.current_model.clone().expect("validated model"),
                    selected_effort: config.current_effort.clone(),
                    unknown_turn: None,
                    closed_request_ids: Vec::new(),
                });
            }
        }
        Ok((config, raw_options))
    }

    pub fn resume_session(&mut self, session_id: &str, cwd: &str, timeout: Duration) -> Result<AcpConfigCatalog, AcpError> {
        self.resume_session_inner(session_id, cwd, timeout, None)
    }

    /// Native Preview only: an agent such as Antigravity may acknowledge
    /// `session/resume` without echoing `configOptions`. The previously
    /// persisted and validated catalog is then re-bound unchanged. DSH Live
    /// keeps the strict `resume_session` path above.
    pub fn resume_session_with_catalog(
        &mut self,
        session_id: &str,
        cwd: &str,
        timeout: Duration,
        fallback: AcpConfigCatalog,
    ) -> Result<AcpConfigCatalog, AcpError> {
        self.resume_session_inner(session_id, cwd, timeout, Some(fallback))
    }

    fn resume_session_inner(
        &mut self,
        session_id: &str,
        cwd: &str,
        timeout: Duration,
        fallback: Option<AcpConfigCatalog>,
    ) -> Result<AcpConfigCatalog, AcpError> {
        if session_id.trim().is_empty() || cwd.trim().is_empty() {
            return Err(AcpError::Invalid("session/resume requires non-empty sessionId and cwd".into()));
        }
        if let Some(binding) = self.sessions.get(session_id) {
            if binding.cwd != cwd {
                return Err(AcpError::Invalid("session/resume cwd differs from the native session binding".into()));
            }
        }
        let result = match self.restore_session_request(session_id, cwd, timeout) {
            Ok(result) => result,
            Err(error) => {
                self.mark_needs_reconcile(session_id);
                return Err(error);
            }
        };
        let config = if result.get("configOptions").is_some() {
            match self.parse_validated_config(&result, "session/resume") {
                Ok(config) => config,
                Err(error) => {
                    self.mark_needs_reconcile(session_id);
                    return Err(error);
                }
            }
        } else {
            match fallback {
                Some(config) => {
                    if let Err(error) = config.validate_for_binding() {
                        self.mark_needs_reconcile(session_id);
                        return Err(error);
                    }
                    config
                }
                None => {
                    self.mark_needs_reconcile(session_id);
                    return Err(AcpError::Protocol("session/resume lacks configOptions".into()));
                }
            }
        };
        match self.sessions.get_mut(session_id) {
            Some(binding) => {
                if (self.transport.live() && binding.config.as_ref() != Some(&config))
                    || config.current_model.as_deref() != Some(binding.selected_model.as_str())
                    || config.current_effort != binding.selected_effort
                {
                    binding.lifecycle = AcpSessionLifecycle::NeedsReconcile;
                    return Err(AcpError::Protocol("resume changed the accepted model or effort".into()));
                }
                binding.cwd = cwd.to_string();
                binding.config = Some(config.clone());
                binding.lifecycle = AcpSessionLifecycle::Active;
                // An unresolved prompt is deliberately retained: a resume is not
                // proof that the earlier turn completed or was never delivered.
            }
            None => {
                self.sessions.insert(session_id.to_string(), AcpSessionBinding {
                    runtime_id: self.runtime_id.clone(),
                    session_id: session_id.to_string(),
                    cwd: cwd.to_string(),
                    lifecycle: AcpSessionLifecycle::Active,
                    config: Some(config.clone()),
                    selected_model: config.current_model.clone().expect("validated model"),
                    selected_effort: config.current_effort.clone(),
                    unknown_turn: None,
                    closed_request_ids: Vec::new(),
                });
            }
        }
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
        match self.sessions.get(session_id) {
            None => return Err(AcpError::Invalid("unknown DSH native session".into())),
            Some(binding) if binding.lifecycle == AcpSessionLifecycle::Closed => {
                return Err(AcpError::Invalid("DSH native session is already closed".into()));
            }
            Some(_) => {}
        }
        let result = self.request("session/close", json!({"sessionId": session_id}), timeout);
        match result {
            Ok(_) => {
                if let Some(binding) = self.sessions.get_mut(session_id) {
                    binding.lifecycle = AcpSessionLifecycle::Closed;
                    binding.config = None;
                }
                Ok(())
            }
            Err(error) => {
                self.mark_needs_reconcile(session_id);
                Err(error)
            }
        }
    }

    pub fn set_config_option(&mut self, session_id: &str, config_id: &str, value: &str, timeout: Duration) -> Result<AcpConfigCatalog, AcpError> {
        self.set_config_option_inner(session_id, config_id, value, timeout, false, false, |c| c)
    }

    /// Sends a raw `session/set_config_option` RPC and returns the resulting
    /// JSON payload so callers (e.g. MiniMax Code permission posture locking)
    /// can verify non-model/effort options such as `permissionMode`.
    pub fn set_raw_config_option(&mut self, session_id: &str, config_id: &str, value: &str, timeout: Duration) -> Result<Value, AcpError> {
        self.request("session/set_config_option", json!({"sessionId": session_id, "configId": config_id, "value": value}), timeout)
    }

    /// Exposes the last raw `session/new` or `session/resume` config options
    /// only when invoked through `new_session_raw` / `resume_session_raw`.
    pub fn new_session_raw(&mut self, cwd: &str, timeout: Duration) -> Result<(AcpSessionOpen, Value), AcpError> {
        if cwd.trim().is_empty() { return Err(AcpError::Invalid("session/new requires a non-empty cwd".into())); }
        let result = self.request("session/new", json!({"cwd": cwd, "mcpServers": []}), timeout)?;
        let session_id = required_str(&result, "sessionId", "session/new")?;
        if session_id.trim().is_empty() { return Err(AcpError::Protocol("session/new returned an empty session id".into())); }
        let raw_options = result.get("configOptions").cloned().unwrap_or(Value::Null);
        let config = self.parse_validated_config(&result, "session/new")?;
        if self.sessions.contains_key(&session_id) {
            return Err(AcpError::Protocol("session/new returned an already-bound native session id".into()));
        }
        self.sessions.insert(session_id.clone(), AcpSessionBinding {
            runtime_id: self.runtime_id.clone(),
            session_id: session_id.clone(),
            cwd: cwd.to_string(),
            lifecycle: AcpSessionLifecycle::Active,
            config: Some(config.clone()),
            selected_model: config.current_model.clone().expect("validated model"),
            selected_effort: config.current_effort.clone(),
            unknown_turn: None,
            closed_request_ids: Vec::new(),
        });
        Ok((AcpSessionOpen { runtime_id: self.runtime_id.clone(), session_id, cwd: cwd.to_string(), config }, raw_options))
    }

    /// Updates the in-memory catalog projection (e.g. filtering out custom
    /// API-key models) while keeping the binding consistent with the host.
    pub fn replace_session_catalog(&mut self, session_id: &str, config: AcpConfigCatalog) {
        if let Some(binding) = self.sessions.get_mut(session_id) {
            if let Some(model) = &config.current_model {
                binding.selected_model = model.clone();
            }
            binding.selected_effort = config.current_effort.clone();
            binding.config = Some(config);
        }
    }

    /// Native Preview only: Antigravity refreshes dependent effort options
    /// after a model change. The requested selector must still be confirmed and
    /// the model catalog must not change; only the dependent effort catalog and
    /// its current value may be refreshed by the agent. DSH Live keeps using
    /// the strict method above.
    pub fn set_config_option_for_preview(&mut self, session_id: &str, config_id: &str, value: &str, timeout: Duration, relaxed: bool) -> Result<AcpConfigCatalog, AcpError> {
        self.set_config_option_inner(session_id, config_id, value, timeout, relaxed, true, |c| c)
    }

    /// Native Preview only: applies a host catalog filter (e.g. stripping
    /// `custom_provider:*` API-key models for MiniMax Code) before validating
    /// selection equality so `model_catalog_same` compares filtered vs filtered.
    pub fn set_config_option_for_preview_filtered(
        &mut self,
        session_id: &str,
        config_id: &str,
        value: &str,
        timeout: Duration,
        relaxed: bool,
        transform: impl FnOnce(AcpConfigCatalog) -> AcpConfigCatalog,
    ) -> Result<AcpConfigCatalog, AcpError> {
        self.set_config_option_inner(session_id, config_id, value, timeout, relaxed, true, transform)
    }

    pub fn set_config_option_for_preview_filtered_raw(
        &mut self,
        session_id: &str,
        config_id: &str,
        value: &str,
        timeout: Duration,
        relaxed: bool,
        transform: impl FnOnce(AcpConfigCatalog) -> AcpConfigCatalog,
    ) -> Result<(AcpConfigCatalog, Value), AcpError> {
        self.set_config_option_inner_raw(session_id, config_id, value, timeout, relaxed, true, transform)
    }

    fn set_config_option_inner(
        &mut self,
        session_id: &str,
        config_id: &str,
        value: &str,
        timeout: Duration,
        relaxed: bool,
        preview: bool,
        transform: impl FnOnce(AcpConfigCatalog) -> AcpConfigCatalog,
    ) -> Result<AcpConfigCatalog, AcpError> {
        self.set_config_option_inner_raw(session_id, config_id, value, timeout, relaxed, preview, transform)
            .map(|(config, _)| config)
    }

    fn set_config_option_inner_raw(
        &mut self,
        session_id: &str,
        config_id: &str,
        value: &str,
        timeout: Duration,
        relaxed: bool,
        preview: bool,
        transform: impl FnOnce(AcpConfigCatalog) -> AcpConfigCatalog,
    ) -> Result<(AcpConfigCatalog, Value), AcpError> {
        let (current, is_model, is_effort) = {
            let binding = self.sessions.get(session_id).ok_or_else(|| AcpError::Invalid("unknown DSH native session".into()))?;
            if binding.unknown_turn.is_some() {
                return Err(AcpError::Unknown("an earlier prompt has UNKNOWN outcome; reconcile it before changing config".into()));
            }
            match binding.lifecycle {
                AcpSessionLifecycle::Active => {}
                AcpSessionLifecycle::Closed => return Err(AcpError::Invalid("closed DSH native session cannot be reconfigured".into())),
                AcpSessionLifecycle::NeedsReconcile => return Err(AcpError::Invalid("session config must be reconciled with session/resume before another change".into())),
            }
            let current = binding.config.as_ref().cloned().ok_or_else(|| AcpError::Invalid("session has no validated configOptions".into()))?;
            let is_model = current.model_config_id.as_deref() == Some(config_id);
            let is_effort = current.effort_config_id.as_deref() == Some(config_id);
            if !is_model && !is_effort { return Err(AcpError::Invalid("unknown config option id (only discovered options may be set)".into())); }
            if is_model && !current.model_value_allowed(value) { return Err(AcpError::Invalid("model value is not in this session's discovered options".into())); }
            if is_effort && !current.effort_value_allowed(value) { return Err(AcpError::Invalid("reasoning_effort value is not in this session's discovered options".into())); }
            (current, is_model, is_effort)
        };
        let result = match self.request("session/set_config_option", json!({"sessionId":session_id,"configId":config_id,"value":value}), timeout) {
            Ok(result) => result,
            Err(error) => {
                self.mark_needs_reconcile(session_id);
                return Err(error);
            }
        };
        let raw_options = result.get("configOptions").cloned().unwrap_or(Value::Null);
        let config = match self.parse_validated_config(&result, "set_config_option") {
            Ok(config) => transform(config),
            Err(error) => {
                self.mark_needs_reconcile(session_id);
                return Err(error);
            }
        };
        let mut expected = current.clone();
        if is_model { expected.current_model = Some(value.to_string()); }
        if is_effort { expected.current_effort = Some(value.to_string()); }
        let confirmed = if config.current_model.is_none() {
            false
        } else if relaxed {
            let selected_confirmed = if is_model { config.current_model.as_deref() == Some(value) } else {
                config.current_effort.as_deref() == Some(value) && config.current_model == current.current_model
            };
            let selectors_same = config.model_config_id == current.model_config_id && config.effort_config_id == current.effort_config_id;
            let model_catalog_same = config.models.len() == current.models.len()
                && config.models.iter().all(|m| current.models.iter().any(|old| old.value == m.value));
            selected_confirmed && selectors_same && model_catalog_same
        } else if preview && is_model && current.current_model.as_deref() != Some(value) {
            preview_model_refresh(&expected, &config)
        } else {
            config == expected
        };
        if !confirmed {
            self.mark_needs_reconcile(session_id);
            if preview && !self.transport.live() {
                return Err(AcpError::SelectionDrift {
                    model: expected.current_model.unwrap_or_else(|| value.to_string()),
                    effort: expected.current_effort,
                });
            }
            return Err(AcpError::Protocol("set_config_option response drifted from the explicitly selected change; reconcile with session/resume".into()));
        }
        if let Some(binding) = self.sessions.get_mut(session_id) {
            binding.selected_model = config.current_model.clone().expect("validated model");
            binding.selected_effort = config.current_effort.clone();
            binding.config = Some(config.clone());
        }
        Ok((config, raw_options))
    }

    /// Explicit recovery for a quarantined Preview selection. Never uses a
    /// cached catalog, does not repeat the set, and does not submit a turn.
    pub fn recheck_preview_config(
        &mut self, session_id: &str, cwd: &str, model: &str, effort: Option<&str>, timeout: Duration,
    ) -> Result<AcpConfigCatalog, AcpError> {
        self.recheck_preview_config_filtered(session_id, cwd, model, effort, timeout, |c| c)
    }

    pub fn recheck_preview_config_filtered(
        &mut self,
        session_id: &str,
        cwd: &str,
        model: &str,
        effort: Option<&str>,
        timeout: Duration,
        transform: impl FnOnce(AcpConfigCatalog) -> AcpConfigCatalog,
    ) -> Result<AcpConfigCatalog, AcpError> {
        self.recheck_preview_config_filtered_raw(session_id, cwd, model, effort, timeout, transform)
            .map(|(config, _)| config)
    }

    pub fn recheck_preview_config_filtered_raw(
        &mut self,
        session_id: &str,
        cwd: &str,
        model: &str,
        effort: Option<&str>,
        timeout: Duration,
        transform: impl FnOnce(AcpConfigCatalog) -> AcpConfigCatalog,
    ) -> Result<(AcpConfigCatalog, Value), AcpError> {
        if self.transport.live() || session_id.trim().is_empty() || cwd.trim().is_empty() || model.trim().is_empty() {
            return Err(AcpError::Invalid("invalid Preview recheck identity".into()));
        }
        if let Some(binding) = self.sessions.get(session_id) {
            if binding.cwd != cwd || binding.unknown_turn.is_some() || binding.lifecycle != AcpSessionLifecycle::NeedsReconcile {
                return Err(AcpError::Invalid("Preview recheck requires the same quarantined session and no unresolved turn".into()));
            }
        }
        let result = self.request("session/resume", json!({"sessionId":session_id,"cwd":cwd,"mcpServers":[]}), timeout)?;
        let raw_options = result.get("configOptions").cloned().unwrap_or(Value::Null);
        let config = transform(self.parse_validated_config(&result, "Preview recheck")?);
        if config.current_model.as_deref() != Some(model) || config.current_effort.as_deref() != effort {
            return Err(AcpError::SelectionDrift { model: model.to_string(), effort: effort.map(str::to_owned) });
        }
        let binding = self.sessions.entry(session_id.to_string()).or_insert_with(|| AcpSessionBinding {
            runtime_id: self.runtime_id.clone(), session_id: session_id.to_string(),
            cwd: cwd.to_string(), lifecycle: AcpSessionLifecycle::NeedsReconcile, config: None,
            selected_model: model.to_string(), selected_effort: effort.map(str::to_owned),
            unknown_turn: None, closed_request_ids: Vec::new(),
        });
        binding.selected_model = model.to_string();
        binding.selected_effort = effort.map(str::to_owned);
        binding.config = Some(config.clone());
        binding.lifecycle = AcpSessionLifecycle::Active;
        Ok((config, raw_options))
    }

    pub fn cancel(&mut self, session_id: &str) -> Result<(), AcpError> {
        match self.sessions.get(session_id) {
            None => return Err(AcpError::Invalid("unknown DSH native session".into())),
            Some(binding) if binding.lifecycle == AcpSessionLifecycle::Closed => {
                return Err(AcpError::Invalid("cannot cancel a closed DSH native session".into()));
            }
            Some(_) => {}
        }
        // This is only a notification. It neither clears UNKNOWN nor proves that
        // an active turn was cancelled.
        self.transport.send(&json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":session_id}}))
    }

    fn classify_prompt_frame(
        &mut self,
        msg: Value,
        session_id: &str,
        rpc_id: u64,
        progress: &mut AcpPromptProgress,
    ) -> Result<PromptFrame, AcpError> {
        if let Some(method) = msg.get("method").and_then(Value::as_str) {
            if msg.get("id").is_some() {
                self.reject_server_request(&msg)?;
                if self.transport.live() && (method != "session/request_permission"
                    || msg.pointer("/params/sessionId").and_then(Value::as_str) != Some(session_id)
                    || !(msg["id"].is_u64() || msg["id"].is_string()))
                {
                    return Err(AcpError::Protocol("unexpected peer request".into()));
                }
                if method == "session/request_permission" && msg["params"]["sessionId"] == session_id {
                    progress.permission_requested = true;
                }
                return Ok(PromptFrame::Continue);
            }
            if method != "session/update" {
                return Err(AcpError::Protocol("unexpected notification during prompt".into()));
            }
            let allow_tool_events = self.transport.project_readonly_tool_events();
            progress.observe_update(&msg, session_id, allow_tool_events)?;
            return Ok(PromptFrame::Continue);
        }
        let response_id = msg.get("id").and_then(Value::as_u64);
        if response_id == Some(rpc_id) { return Ok(PromptFrame::Response(msg)); }
        Err(AcpError::Protocol(format!("unexpected or out-of-order response id while awaiting {rpc_id}")))
    }

    fn record_unknown_turn(&mut self, session_id: &str, request_id: &str, json_rpc_id: u64, reason: String, progress: AcpPromptProgress) {
        if let Some(binding) = self.sessions.get_mut(session_id) {
            if binding.closed_request_ids.iter().any(|id| id == request_id) { return; }
            binding.unknown_turn = Some(AcpUnknownTurn {
                request_id: request_id.to_string(),
                json_rpc_id,
                reason,
                progress,
                late_reply: None,
            });
        }
    }

    fn update_unknown_progress(&mut self, session_id: &str, progress: AcpPromptProgress, reason: String) {
        if let Some(unknown) = self.sessions.get_mut(session_id).and_then(|binding| binding.unknown_turn.as_mut()) {
            unknown.progress = progress;
            unknown.reason = reason;
        }
    }

    fn accept_prompt_outcome(&mut self, session_id: &str, request_id: &str, json_rpc_id: u64) {
        // This JSON-RPC id is closed. A duplicate/late response frame for it
        // must be dropped rather than attributed to a later request.
        self.retired_response_ids.insert(json_rpc_id);
        if let Some(binding) = self.sessions.get_mut(session_id) {
            if let Some(turn) = binding.unknown_turn.take() {
                self.detached_turns.remove(&turn.json_rpc_id);
            }
            if !binding.closed_request_ids.iter().any(|id| id == request_id) {
                binding.closed_request_ids.push(request_id.to_string());
            }
        }
    }

    pub fn prompt(&mut self, session_id: &str, text: &str, timeout: Duration) -> Result<AcpPromptOutcome, AcpError> {
        if text.trim().is_empty() || text.len() > 32768 { return Err(AcpError::Invalid("prompt must be 1..=32768 bytes".into())); }
        let sequence = self.next_request_seq;
        self.next_request_seq = self.next_request_seq.saturating_add(1);
        let request_id = format!("{}-turn-{sequence}", self.runtime_id);
        self.prompt_with_request_id(session_id, &request_id, text, timeout)
    }

    /// Submit a logical turn with a caller-owned stable request id. Reusing a
    /// finished id is refused; a new id after explicit reconciliation is allowed.
    pub fn prompt_with_request_id(
        &mut self,
        session_id: &str,
        request_id: &str,
        text: &str,
        timeout: Duration,
    ) -> Result<AcpPromptOutcome, AcpError> {
        self.prompt_streaming(session_id, request_id, text, timeout, &mut || Ok(()), &mut false, |_| Ok(false))
    }

    /// The observer sees validated public progress only. It may request one
    /// cancellation while stdout is quiet, without a second writer on stdin.
    pub(crate) fn prompt_streaming(
        &mut self, session_id: &str, request_id: &str, text: &str, timeout: Duration,
        check: &mut dyn FnMut() -> Result<(), AcpError>, submitted: &mut bool,
        mut observe: impl FnMut(&AcpPromptProgress) -> Result<bool, AcpError>,
    ) -> Result<AcpPromptOutcome, AcpError> {
        if text.trim().is_empty() || text.len() > 32768 { return Err(AcpError::Invalid("prompt must be 1..=32768 bytes".into())); }
        if request_id.trim().is_empty() { return Err(AcpError::Invalid("prompt request_id must not be empty".into())); }
        {
            let binding = self.sessions.get(session_id).ok_or_else(|| AcpError::Invalid("unknown DSH native session".into()))?;
            if let Some(unknown) = &binding.unknown_turn {
                return Err(AcpError::Unknown(format!(
                    "previous prompt request {} is UNKNOWN; reconcile it before submitting another turn",
                    unknown.request_id
                )));
            }
            match binding.lifecycle {
                AcpSessionLifecycle::Active => {}
                AcpSessionLifecycle::Closed => return Err(AcpError::Invalid("closed DSH native session cannot send a prompt".into())),
                AcpSessionLifecycle::NeedsReconcile => return Err(AcpError::Invalid("session config needs reconciliation with session/resume before a prompt".into())),
            }
            if binding.config.is_none() { return Err(AcpError::Invalid("session has no validated configOptions".into())); }
            if binding.closed_request_ids.iter().any(|id| id == request_id) {
                return Err(AcpError::Invalid("prompt request_id was already closed; use a new logical request id".into()));
            }
        }
        self.discard_stale_before_prompt()?;
        let rpc_id = self.next_id;
        self.next_id = self.next_id.saturating_add(1);
        let send_result = self.transport.submit(&json!({
            "jsonrpc":"2.0","id":rpc_id,"method":"session/prompt",
            "params":{"sessionId":session_id,"prompt":[{"type":"text","text":text}]}
        }), check, submitted);
        if let Err(error) = send_result {
            self.record_unknown_turn(session_id, request_id, rpc_id, format!("send result is ambiguous: {error}"), AcpPromptProgress::default());
            return Err(error);
        }
        let mut deadline = Instant::now() + timeout;
        let mut progress = AcpPromptProgress::default();
        let mut cancelled = false;
        loop {
            let tick = observe(&progress).and_then(|cancel| {
                if cancel && !cancelled {
                    cancelled = true;
                    self.cancel(session_id)?;
                    // Bound the foreground wait. A silent peer remains UNKNOWN
                    // on the original reader, available for reconciliation.
                    deadline = deadline.min(Instant::now() + Duration::from_secs(2));
                }
                Ok(())
            });
            if let Err(error) = tick {
                self.record_unknown_turn(session_id, request_id, rpc_id, "observer or cancel failed".into(), progress);
                return Err(error);
            }
            let now = Instant::now();
            if now >= deadline {
                let error = AcpError::Timeout("session/prompt did not answer in time; outcome is UNKNOWN".into());
                self.record_unknown_turn(session_id, request_id, rpc_id, error.to_string(), progress);
                return Err(error);
            }
            let msg = match self.recv_for(rpc_id, if self.transport.supports_ticks() { deadline.min(now + Duration::from_millis(50)) } else { deadline }) {
                Ok(msg) => msg,
                Err(AcpError::Timeout(_)) if self.transport.supports_ticks() && Instant::now() < deadline => continue,
                Err(error) => {
                    self.record_unknown_turn(session_id, request_id, rpc_id, error.to_string(), progress);
                    return Err(error);
                }
            };
            let frame = match self.classify_prompt_frame(msg, session_id, rpc_id, &mut progress) {
                Ok(frame) => frame,
                Err(error) => {
                    self.record_unknown_turn(session_id, request_id, rpc_id, error.to_string(), progress);
                    return Err(error);
                }
            };
            match frame {
                PromptFrame::Continue => continue,
                PromptFrame::Response(response) => {
                    // Only a well-formed, correlated authentication denial
                    // before any output or permission activity is unambiguous.
                    if response["jsonrpc"] == "2.0" && response.get("result").is_none()
                        && response.get("method").is_none() && response.get("params").is_none()
                        && response["error"]["code"].as_i64() == Some(-32001)
                        && response["error"]["message"].is_string()
                        && !cancelled && progress == AcpPromptProgress::default()
                    {
                        let mut refusal = progress.into_outcome(&json!({"stopReason":"refusal"}),
                            &self.runtime_id, session_id, request_id, rpc_id)?;
                        refusal.stop_reason = "rpc_error_-32001".into();
                        self.accept_prompt_outcome(session_id, request_id, rpc_id);
                        return Ok(refusal);
                    }
                    match Self::response_result(response) {
                        Ok(result) => match progress.clone().into_outcome(&result, &self.runtime_id, session_id, request_id, rpc_id) {
                            Ok(outcome) => {
                                self.accept_prompt_outcome(session_id, request_id, rpc_id);
                                return Ok(outcome);
                            }
                            Err(error) => {
                                self.record_unknown_turn(session_id, request_id, rpc_id, error.to_string(), progress);
                                return Err(error);
                            }
                        },
                        Err(error @ AcpError::Rpc(_, _)) => {
                            self.accept_prompt_outcome(session_id, request_id, rpc_id);
                            return Err(error);
                        }
                        Err(error) => {
                            self.record_unknown_turn(session_id, request_id, rpc_id, error.to_string(), progress);
                            return Err(error);
                        }
                    }
                }
            }
        }
    }

    /// Poll the original transport once for a late response to an UNKNOWN
    /// prompt. A timeout leaves the lock in place. This never submits a prompt.
    pub fn poll_unknown_turn(&mut self, session_id: &str, wait: Duration) -> Result<Option<AcpPromptOutcome>, AcpError> {
        let unknown = match self.sessions.get(session_id).and_then(|binding| binding.unknown_turn.clone()) {
            Some(unknown) => unknown,
            None => return Ok(None),
        };
        let deadline = Instant::now() + wait;
        if unknown.progress.invalid {
            return Err(AcpError::Protocol("invalidated turn requires reconciliation".into()));
        }
        if let Some(reply) = unknown.late_reply {
            let outcome = match reply {
                Ok(reason) => Ok(unknown.progress.into_outcome(
                    &json!({"stopReason":reason}), &self.runtime_id, session_id,
                    &unknown.request_id, unknown.json_rpc_id,
                )?),
                Err(code) => Err(AcpError::Rpc(code, "late ACP RPC error".into())),
            };
            self.accept_prompt_outcome(session_id, &unknown.request_id, unknown.json_rpc_id);
            return outcome.map(Some);
        }
        if self.detached_turns.contains(&unknown.json_rpc_id) {
            return Err(AcpError::Unknown("old transport detached; reconcile explicitly".into()));
        }
        let mut progress = unknown.progress.clone();
        loop {
            let now = Instant::now();
            if now >= deadline {
                self.update_unknown_progress(session_id, progress, "poll deadline".into());
                return Ok(None);
            }
            let msg = match self.recv_for(unknown.json_rpc_id, deadline) {
                Ok(msg) => msg,
                Err(error @ AcpError::Timeout(_)) => {
                    self.update_unknown_progress(session_id, progress, error.to_string());
                    return Ok(None);
                }
                Err(error) => {
                    self.update_unknown_progress(session_id, progress, error.to_string());
                    return Err(error);
                }
            };
            let frame = match self.classify_prompt_frame(msg, session_id, unknown.json_rpc_id, &mut progress) {
                Ok(frame) => frame,
                Err(error) => {
                    self.update_unknown_progress(session_id, progress, error.to_string());
                    return Err(error);
                }
            };
            match frame {
                PromptFrame::Continue => continue,
                PromptFrame::Response(response) => match Self::response_result(response) {
                    Ok(result) => match progress.clone().into_outcome(&result, &self.runtime_id, session_id, &unknown.request_id, unknown.json_rpc_id) {
                        Ok(outcome) => {
                            self.accept_prompt_outcome(session_id, &unknown.request_id, unknown.json_rpc_id);
                            return Ok(Some(outcome));
                        }
                        Err(error) => {
                            self.update_unknown_progress(session_id, progress, error.to_string());
                            return Err(error);
                        }
                    },
                    Err(error @ AcpError::Rpc(_, _)) => {
                        self.accept_prompt_outcome(session_id, &unknown.request_id, unknown.json_rpc_id);
                        return Err(error);
                    }
                    Err(error) => {
                        self.update_unknown_progress(session_id, progress, error.to_string());
                        return Err(error);
                    }
                },
            }
        }
    }

    /// Clear an UNKNOWN lock only after the caller has explicitly reconciled the
    /// earlier turn against an independent record / operator decision. This
    /// method does not contact the runtime or claim that the old turn completed.
    pub fn reconcile_unknown_turn(&mut self, session_id: &str) -> Result<(), AcpError> {
        let id = self.pending_unknown(session_id)
            .ok_or_else(|| AcpError::Invalid("no UNKNOWN prompt turn to reconcile".into()))?.json_rpc_id;
        if !self.detached_turns.remove(&id) {
            return Err(AcpError::Unknown(
                "undrained ACP stream: poll the original reply or recover on a fresh transport".into(),
            ));
        }
        let unknown = match self.sessions.get_mut(session_id) {
            Some(binding) => binding.unknown_turn.take().ok_or_else(|| AcpError::Invalid("no UNKNOWN prompt turn to reconcile".into()))?,
            None => return Err(AcpError::Invalid("unknown DSH native session".into())),
        };
        if let Some(binding) = self.sessions.get_mut(session_id) {
            if !binding.closed_request_ids.iter().any(|id| id == &unknown.request_id) {
                binding.closed_request_ids.push(unknown.request_id.clone());
            }
        }
        self.retired_response_ids.insert(unknown.json_rpc_id);
        Ok(())
    }

    pub fn reconcile_unknown(&mut self, session_id: &str) -> Result<(), AcpError> {
        self.reconcile_unknown_turn(session_id)
    }
}

impl AcpConfigCatalog {
    pub(crate) fn live_options(value: &Value) -> Result<Self, AcpError> {
        let bad = || AcpError::Protocol("ambiguous Live configOptions".into());
        let mut keys = BTreeSet::new();
        for option in value.as_array().ok_or_else(bad)? {
            let id = option["id"].as_str().ok_or_else(bad)?;
            let choices = option["options"].as_array().ok_or_else(bad)?;
            if !keys.insert(id) || option["type"] != "select" || choices.is_empty() { return Err(bad()); }
            match id {
                "model" if option["category"] == "model" => {
                    let mut groups = BTreeSet::new();
                    for g in choices {
                        let name = g["group"].as_str().ok_or_else(bad)?;
                        let items = g["options"].as_array().ok_or_else(bad)?;
                        if !matches!(name, "deepseek-account" | "deepseek-official")
                            || !groups.insert(name) || g.get("value").is_some() || items.is_empty()
                            || items.iter().any(|m| m.get("options").is_some() || m.get("group").is_some())
                        { return Err(bad()); }
                    }
                }
                "reasoning_effort" if option["category"] == "thought_level" => {
                    if choices.iter().any(|e| !e["value"].is_string() || e.get("options").is_some() || e.get("group").is_some()) { return Err(bad()); }
                }
                _ => return Err(bad()),
            }
        }
        let mut config = Self::from_config_options(value)?;
        let mut seen = BTreeSet::new();
        for m in &config.models {
            let pair: [String;2] = serde_json::from_str(&m.value).map_err(|_| bad())?;
            if pair[0] != m.group || pair[1].trim().is_empty() || pair[1].trim() != pair[1]
                || !seen.insert(pair) { return Err(bad()); }
        }
        config.models.retain(|m| m.group == "deepseek-account");
        config.validate_live()?;
        Ok(config)
    }

    pub(crate) fn validate_live(&self) -> Result<(), AcpError> {
        self.validate_for_binding()?;
        let mut models = BTreeSet::new();
        let mut efforts = BTreeSet::new();
        if self.model_config_id.as_deref() != Some("model")
            || !matches!(self.effort_config_id.as_deref(), None | Some("reasoning_effort"))
            || (self.effort_config_id.is_none() && (!self.efforts.is_empty() || self.current_effort.is_some()))
            || self.efforts.iter().any(|e| e.value.trim().is_empty() || e.value.trim() != e.value || !efforts.insert(&e.value))
            || self.models.iter().any(|m| {
                let Ok([group,id]) = serde_json::from_str::<[String;2]>(&m.value) else { return true };
                group != "deepseek-account" || group != m.group || id.trim().is_empty() || id.trim() != id || !models.insert(id)
            })
        { return Err(AcpError::Protocol("invalid Account catalog".into())); }
        Ok(())
    }

    fn validate_for_binding(&self) -> Result<(), AcpError> {
        let model_id = self.model_config_id.as_deref().filter(|id| !id.trim().is_empty())
            .ok_or_else(|| AcpError::Protocol("configOptions lacks a usable model selector".into()))?;
        let _ = model_id;
        let current_model = self.current_model.as_deref()
            .ok_or_else(|| AcpError::Protocol("configOptions lacks a current model value".into()))?;
        if !self.model_value_allowed(current_model) {
            return Err(AcpError::Protocol("configOptions current model is not among its discovered options".into()));
        }
        if let Some(effort_id) = self.effort_config_id.as_deref() {
            if effort_id.trim().is_empty() { return Err(AcpError::Protocol("configOptions has an empty effort selector".into())); }
            let current_effort = self.current_effort.as_deref()
                .ok_or_else(|| AcpError::Protocol("configOptions lacks a current reasoning_effort value".into()))?;
            if !self.effort_value_allowed(current_effort) {
                return Err(AcpError::Protocol("configOptions current reasoning_effort is not among its discovered options".into()));
            }
        }
        if let Some(mode_id) = self.mode_config_id.as_deref() {
            if mode_id.trim().is_empty() {
                return Err(AcpError::Protocol("configOptions has an empty mode selector".into()));
            }
            let current_mode = self.current_mode.as_deref()
                .ok_or_else(|| AcpError::Protocol("configOptions lacks a current mode value".into()))?;
            if !self.mode_value_allowed(current_mode) {
                return Err(AcpError::Protocol("configOptions current mode is not among its discovered options".into()));
            }
        }
        Ok(())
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
    out.push_str(&format!("- id: credentials\n  config:\n    path: {}\n    watch: false\n", q(credential_path)));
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
/// Both detail flags and summary counts must agree; a summary "gate_pass" cannot
/// hide a false telemetry/retry/compaction detail. This is an offline gate
/// evaluator, not live admission or a stop proof.
pub fn evaluate_effective_chat_gate(gate: &Value, expected_workspace: &str, expected_sessions: &str) -> Result<(), Vec<String>> {
    let mut errors = Vec::new();
    let Some(_) = gate.as_object() else {
        return Err(vec!["effective config gate must be a JSON object".into()]);
    };

    match gate.get("path") {
        Some(Value::String(path)) if !path.trim().is_empty() => {}
        Some(Value::String(_)) => errors.push("gate path must not be empty".into()),
        Some(_) => errors.push("gate path must be a string".into()),
        None => errors.push("gate path is missing".into()),
    }
    let rows = match gate.get("row_count") {
        Some(Value::Number(number)) => match number.as_u64() {
            Some(rows) => rows,
            None => { errors.push("row_count must be a non-negative integer".into()); 0 }
        },
        Some(_) => { errors.push("row_count must be a number".into()); 0 }
        None => { errors.push("row_count is missing".into()); 0 }
    };
    if rows == 0 { errors.push("effective config has no rows".into()); }
    if gate.get("gate_pass").and_then(Value::as_bool) != Some(true) {
        errors.push("measured gate did not report a boolean true pass".into());
    }
    for key in ["missing_required_rows", "active_tool_provider_rows", "active_mcp_rows", "errors"] {
        match gate.get(key) {
            Some(Value::Array(items)) if items.is_empty() => {}
            Some(Value::Array(_)) => errors.push(format!("{key} is not empty")),
            Some(_) => errors.push(format!("{key} must be an array")),
            None => errors.push(format!("{key} is missing")),
        }
    }
    match gate.get("required_disabled_total") {
        Some(Value::Number(number)) if number.as_u64() == Some(CHAT_ONLY_REQUIRED_DISABLED.len() as u64) => {}
        Some(_) => errors.push("required_disabled_total must be 32".into()),
        None => errors.push("required_disabled_total is missing".into()),
    }
    let ok = match gate.get("required_disabled_ok") {
        Some(Value::Number(number)) => match number.as_u64() {
            Some(ok) => ok,
            None => { errors.push("required_disabled_ok must be a non-negative integer".into()); 0 }
        },
        Some(_) => { errors.push("required_disabled_ok must be a number".into()); 0 }
        None => { errors.push("required_disabled_ok is missing".into()); 0 }
    };
    if ok != CHAT_ONLY_REQUIRED_DISABLED.len() as u64 { errors.push("required_disabled_ok must be 32".into()); }
    if rows < CHAT_ONLY_REQUIRED_DISABLED.len() as u64 {
        errors.push("row_count is smaller than the 32 required disabled rows".into());
    }
    for (key, expected) in [("session_log_enabled", false), ("telemetry_disabled", true), ("llm_retry_disabled", true), ("compaction_disabled", true)] {
        match gate.get(key) {
            Some(Value::Bool(actual)) if *actual == expected => {}
            Some(Value::Bool(_)) => errors.push(format!("{key} must be {expected}")),
            Some(_) => errors.push(format!("{key} must be a boolean")),
            None => errors.push(format!("{key} is missing")),
        }
    }
    match gate.get("approval_policy").and_then(Value::as_str) {
        Some("never") => {}
        Some(_) => errors.push("approval_policy must be never".into()),
        None => errors.push("approval_policy is missing or not a string".into()),
    }
    match gate.get("sandbox_mode").and_then(Value::as_str) {
        Some("read-only") => {}
        Some(_) => errors.push("sandbox_mode must be read-only".into()),
        None => errors.push("sandbox_mode is missing or not a string".into()),
    }
    match gate.get("permission_defaultPreset").and_then(Value::as_str) {
        Some("chat-only") => {}
        Some(_) => errors.push("permission_defaultPreset must be chat-only".into()),
        None => errors.push("permission_defaultPreset is missing or not a string".into()),
    }
    match gate.get("permission_chat_only") {
        Some(Value::Object(preset)) => {
            let sandbox_ok = matches!(preset.get("sandbox"), Some(Value::String(value)) if value == "read-only");
            let approval_ok = matches!(preset.get("approval"), Some(Value::String(value)) if value == "never");
            if !sandbox_ok || !approval_ok { errors.push("permission chat-only preset must be read-only/never".into()); }
        }
        Some(_) => errors.push("permission_chat_only must be an object".into()),
        None => errors.push("permission_chat_only is missing".into()),
    }
    match gate.get("sandbox_workspaceRoot").and_then(Value::as_str) {
        Some(root) if root == expected_workspace => {}
        Some(_) => errors.push("sandbox_workspaceRoot does not match the isolated workspace".into()),
        None => errors.push("sandbox_workspaceRoot is missing or not a string".into()),
    }
    match gate.get("session_root").and_then(Value::as_str) {
        Some(root) if root == expected_sessions => {}
        Some(_) => errors.push("session_root does not match the isolated session root".into()),
        None => errors.push("session_root is missing or not a string".into()),
    }
    for key in ["acp_config", "acp_model"] {
        match gate.get(key) {
            Some(Value::String(value)) if !value.trim().is_empty() => {}
            Some(Value::String(_)) => errors.push(format!("{key} must not be empty")),
            Some(_) => errors.push(format!("{key} must be a string")),
            None => errors.push(format!("{key} is missing")),
        }
    }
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

/// Construct data only. The host independently verifies the complete plan,
/// measured effective configuration, file pins and Human grant before spawn.
pub(crate) fn chat_only_launch_spec(probe: &DshInstallProbe, runtime_root: &str, workspace: &str, credential_ref: &str, model: &str) -> Result<DshChatLaunchSpec, String> {
    if !probe.installed || probe.package_version.is_none() { return Err("DSH metadata missing".into()); }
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
        overlay_yaml: chat_only_overlay(workspace, &sessions, credential_ref, "deepseek-account", model),
        session_root: sessions,
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::collections::VecDeque;

    struct FakeTransport {
        stream_id: String,
        sent: Vec<Value>,
        incoming: VecDeque<Result<Value, AcpError>>,
    }
    impl FakeTransport {
        fn new(items: Vec<Result<Value, AcpError>>) -> Self {
            Self { stream_id: new_stream_id(), sent: Vec::new(), incoming: items.into() }
        }
        fn from_ok(items: Vec<Value>) -> Self { Self::new(items.into_iter().map(Ok).collect()) }
    }
    impl AcpTransport for FakeTransport {
        fn stream_id(&self) -> &str { &self.stream_id }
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

    fn bound_s1_client(next: Vec<Result<Value, AcpError>>) -> AcpClient<FakeTransport> {
        let mut items = vec![Ok(response(2, json!({"sessionId":"s1","configOptions":fixture_options()})))];
        items.extend(next);
        let mut client = initialized_transport(items);
        client.new_session("C:\\fixture\\work", Duration::from_secs(1)).unwrap();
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
    fn grouped_efforts_stay_bound_to_advertised_selectors() {
        let mut options = fixture_options();
        let effort = options.as_array_mut().unwrap().iter_mut()
            .find(|o| o["id"] == "reasoning_effort").unwrap();
        let children = effort["options"].take();
        effort["options"] = json!([{"group":"supported","name":"Supported","options":children}]);
        let cfg = AcpConfigCatalog::from_config_options(&options).unwrap();
        cfg.validate_for_binding().unwrap();
        assert!(cfg.effort_value_allowed("high"));
        assert!(!cfg.effort_value_allowed("invented"));
        // Strict account-only mode independently requires its pinned wire shape.
        assert!(AcpConfigCatalog::live_options(&options).is_err());
        let mut ambiguous = options.clone();
        let cloned = options[1].clone();
        ambiguous.as_array_mut().unwrap().push(cloned);
        assert!(AcpConfigCatalog::from_config_options(&ambiguous).is_err());
        options[1]["options"][0]["options"] = json!([{"value":"high"},{"value":"high"}]);
        assert!(AcpConfigCatalog::from_config_options(&options).is_err());
    }

    #[test]
    fn agy_1_6_7_config_options_discover_modes_and_stay_backwards_compatible() {
        let agy_options = json!([
            {
                "id": "model",
                "name": "Model",
                "category": "model",
                "type": "select",
                "currentValue": "gemini-4-neon",
                "options": [
                    { "value": "gemini-4-neon", "name": "Gemini Neon" },
                    { "value": "claude-opus-5-5", "name": "Claude Opus 5.5" },
                    { "value": "claude-sonnet-5-5", "name": "Claude Sonnet 5.5" }
                ]
            },
            {
                "id": "thought_level",
                "name": "Thinking Level",
                "category": "thought_level",
                "type": "select",
                "currentValue": "high",
                "options": [
                    { "value": "low", "name": "Low" },
                    { "value": "medium", "name": "Medium" },
                    { "value": "high", "name": "High" },
                    { "value": "xhigh", "name": "Extra" }
                ]
            },
            {
                "id": "mode",
                "name": "Mode",
                "category": "mode",
                "type": "select",
                "currentValue": "default",
                "options": [
                    { "value": "default", "name": "Default", "description": "Ask before edits and commands, per your permission settings." },
                    { "value": "accept-edits", "name": "Accept edits", "description": "Approve file edits in the workspace without asking." },
                    { "value": "auto", "name": "Auto", "description": "Approve edits and safe commands; ask before irreversible actions." },
                    { "value": "plan", "name": "Plan", "description": "Plan carefully before executing a task." }
                ]
            }
        ]);
        let cfg = AcpConfigCatalog::from_config_options(&agy_options).unwrap();
        cfg.validate_for_binding().unwrap();
        assert_eq!(cfg.models.len(), 3);
        assert!(cfg.model_value_allowed("claude-opus-5-5"));
        assert_eq!(cfg.efforts.len(), 4);
        assert_eq!(cfg.mode_config_id.as_deref(), Some("mode"));
        assert_eq!(cfg.current_mode.as_deref(), Some("default"));
        assert_eq!(cfg.modes.len(), 4);
        assert!(cfg.mode_value_allowed("accept-edits"));
        assert!(cfg.mode_value_allowed("auto"));
        assert!(cfg.mode_value_allowed("plan"));
        assert!(!cfg.mode_value_allowed("invented-mode"));
        // Strict DSH live_options must continue rejecting mode selectors.
        assert!(AcpConfigCatalog::live_options(&agy_options).is_err());

        // Duplicate mode selector rejected.
        let mut dup = agy_options.clone();
        let mode_opt = agy_options[2].clone();
        dup.as_array_mut().unwrap().push(mode_opt);
        assert!(AcpConfigCatalog::from_config_options(&dup).is_err());

        // Unknown current mode rejected at binding validation.
        let mut bad_current = agy_options.clone();
        bad_current[2]["currentValue"] = json!("yolo");
        let bad_cfg = AcpConfigCatalog::from_config_options(&bad_current).unwrap();
        assert!(bad_cfg.validate_for_binding().is_err());

        // Backwards compatibility: legacy catalog JSON without mode fields.
        let legacy_json = json!({
            "modelConfigId": "model",
            "effortConfigId": "reasoning_effort",
            "models": [],
            "efforts": [],
            "currentModel": null,
            "currentEffort": null
        });
        let legacy: AcpConfigCatalog = serde_json::from_value(legacy_json).unwrap();
        assert_eq!(legacy.mode_config_id, None);
        assert!(legacy.modes.is_empty());
        assert_eq!(legacy.current_mode, None);
        let serialized = serde_json::to_value(&legacy).unwrap();
        assert!(serialized.get("modeConfigId").is_none());
        assert!(serialized.get("modes").is_none());
        assert!(serialized.get("currentMode").is_none());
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
    fn public_plan_entries_are_scoped_bounded_and_never_serialized_with_unknown_turns() {
        let mut p = AcpPromptProgress::default();
        let item = json!({"content":"PRIVATE","priority":"low","status":"completed"});
        let plan = |rows: Value| update("s1", json!({"sessionUpdate":"plan","entries":rows}));
        for invalid in [
            json!([]), json!([{"content":"PRIVATE"}]), json!([item, {"status":"pending"}]),
            json!([{"content":"PRIVATE","priority":"low","status":"fake"}]), json!(vec![item.clone();257]),
        ] {
            p.observe_update(&plan(json!([item])), "s1", false).unwrap();
            assert_eq!(p.plan.unwrap().completed, 1);
            assert!(!serde_json::to_string(&p).unwrap().contains("plan"));
            p.observe_update(&plan(invalid), "s1", false).unwrap();
            assert_eq!(p, AcpPromptProgress::default());
        }
        assert!(p.observe_update(&plan(json!([item])), "other", false).is_err());
        assert!(p.invalid && p.plan.is_none());
        assert!(!serde_json::to_string(&p).unwrap().contains("PRIVATE"));
    }

    #[test]
    fn prompt_assembles_message_text_and_usage_but_discards_private_thought() {
        let mut client = bound_s1_client(vec![
            Ok(update("s1", json!({"sessionUpdate":"plan","entries":[{"content":"private plan"}]}))),
            Ok(update("s1", json!({"sessionUpdate":"agent_thought_chunk","messageId":"m1","content":{"type":"text","text":"PRIVATE_THOUGHT_MUST_NOT_LEAK"}}))),
            Ok(update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"hel"}}))),
            Ok(update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"lo"}}))),
            Ok(update("s1", json!({"sessionUpdate":"usage_update","used":275,"size":1048576}))),
            Ok(response(3, json!({"stopReason":"end_turn"}))),
        ]);
        let outcome = client.prompt("s1", "hello", Duration::from_secs(1)).unwrap();
        assert_eq!(outcome.text, "hello");
        assert_eq!(outcome.text_chunks, 2);
        assert_eq!(outcome.message_id.as_deref(), Some("m1"));
        assert_eq!(outcome.usage_updates, vec![AcpUsageUpdate { used: 275, size: 1048576 }]);
        assert_eq!(outcome.stop_reason, "end_turn");
        assert_eq!(outcome.business_result, AcpBusinessResult::Text);
        assert_eq!(outcome.request_id, "acp-runtime-local-turn-1");
        assert_eq!(outcome.session_id, "s1");
        assert!(!outcome.permission_requested);
        assert!(!outcome.stop_confirmed);
        assert!(!serde_json::to_string(&outcome).unwrap().contains("PRIVATE_THOUGHT_MUST_NOT_LEAK"));
        let prompt_frames: Vec<_> = client.transport().sent.iter().filter(|m| m["method"] == "session/prompt").collect();
        assert_eq!(prompt_frames.len(), 1);
        assert_eq!(prompt_frames[0]["params"]["prompt"][0]["text"], "hello");
    }

    #[test]
    fn live_progress_projects_reasoning_activity_and_tool_events_without_leaking_thoughts() {
        let mut p = AcpPromptProgress::default();
        p.observe_update(
            &update("s1", json!({"sessionUpdate":"agent_thought_chunk","messageId":"m1","content":{"type":"text","text":"PRIVATE_THOUGHT_MUST_NOT_LEAK"}})),
            "s1",
            true,
        ).unwrap();
        p.observe_update(
            &update("s1", json!({"sessionUpdate":"tool_call","toolCallId":"tc-1","kind":"execute","title":"Run cargo test <secret>","status":"in_progress","rawInput":{"cmd":"SECRET_CMD"}})),
            "s1",
            true,
        ).unwrap();
        p.observe_update(
            &update("s1", json!({"sessionUpdate":"tool_call_update","toolCallId":"tc-1","status":"completed","content":"RAW_STDOUT_MUST_NOT_LEAK"})),
            "s1",
            true,
        ).unwrap();
        assert_eq!(p.reasoning_chunks, 1);
        assert_eq!(p.tool_events.len(), 1);
        assert_eq!(p.tool_events[0].id, "tc-1");
        assert_eq!(p.tool_events[0].kind, "command");
        assert_eq!(p.tool_events[0].status, "completed");
        let serialized = serde_json::to_string(&p).unwrap();
        assert!(!serialized.contains("PRIVATE_THOUGHT_MUST_NOT_LEAK"));
        assert!(!serialized.contains("SECRET_CMD"));
        assert!(!serialized.contains("RAW_STDOUT_MUST_NOT_LEAK"));
        assert!(!serialized.contains('<'));
        assert!(!serialized.contains('>'));

        // Strict chat-only transports (allow_tool_events == false) must still fail closed.
        let mut strict = AcpPromptProgress::default();
        assert!(matches!(
            strict.observe_update(
                &update("s1", json!({"sessionUpdate":"tool_call","toolCallId":"tc-2","kind":"execute","title":"Blocked"})),
                "s1",
                false,
            ),
            Err(AcpError::Protocol(_))
        ));
    }

    #[test]
    fn prompt_rejects_wrong_session_unknown_update_and_unknown_stop_reason() {
        let cases: Vec<(Vec<Result<Value, AcpError>>, &str)> = vec![
            (vec![Ok(update("other-session", json!({"sessionUpdate":"agent_message_chunk","messageId":"m","content":{"type":"text","text":"x"}})))], "another session"),
            (vec![Ok(update("s1", json!({"sessionUpdate":"plan","content":"x"})))], "unsupported"),
            (vec![Ok(response(3, json!({"stopReason":"mystery"})))], "unknown stopReason"),
            (vec![Ok(response(99, json!({"stopReason":"end_turn"})))], "out-of-order response id"),
        ];
        for (items, needle) in cases {
            let mut client = bound_s1_client(items);
            let err = client.prompt("s1", "hi", Duration::from_secs(1)).unwrap_err();
            assert!(err.to_string().contains(needle), "unexpected error for {needle}: {err}");
            assert!(client.pending_unknown("s1").is_some(), "ambiguous prompt must leave an UNKNOWN lock for {needle}");
        }
    }

    #[test]
    fn permission_request_is_rejected_without_grant() {
        let permission = json!({"jsonrpc":"2.0","id":99,"method":"session/request_permission","params":{"sessionId":"s1","toolCall":{"toolCallId":"t1"},"options":[{"optionId":"allow","name":"Allow","kind":"allow_once"}]}});
        let mut client = bound_s1_client(vec![
            Ok(permission),
            Ok(update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m","content":{"type":"text","text":"done"}}))),
            Ok(response(3, json!({"stopReason":"end_turn"}))),
        ]);
        let outcome = client.prompt("s1", "hi", Duration::from_secs(1)).unwrap();
        assert!(outcome.permission_requested);
        let sent = client.transport().sent.iter().find(|m| m["id"] == 99).unwrap();
        assert_eq!(sent["result"]["outcome"]["outcome"], "cancelled");
        assert_eq!(client.permission_requests, 1);
        assert!(client.transport().sent.iter().all(|m| m.to_string() != "allow"));
    }

    #[test]
    fn a_denied_permission_remains_attached_to_the_original_late_response() {
        let mut client = bound_s1_client(vec![
            Ok(json!({"jsonrpc":"2.0","id":99,"method":"session/request_permission","params":{"sessionId":"s1"}})),
            Err(AcpError::Timeout("prompt deadline".into())),
            Ok(response(3, json!({"stopReason":"end_turn"}))),
            Ok(response(4, json!({"stopReason":"end_turn"}))),
        ]);
        assert!(client.prompt("s1", "first", Duration::from_secs(1)).is_err());
        let late = client.poll_unknown_turn("s1", Duration::from_secs(1)).unwrap().unwrap();
        assert!(late.permission_requested);
        assert!(!client.prompt("s1", "next", Duration::from_secs(1)).unwrap().permission_requested);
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
    fn load_never_reuses_stale_settings_or_retries_unknown_results() {
        let mut init = init_result();
        init["agentCapabilities"] = json!({"loadSession": true, "sessionCapabilities":{"list":{}}});
        for reply in [json!({}), json!({"sessionId":"other","configOptions":fixture_options()})] {
            let mut client = AcpClient::new(FakeTransport::from_ok(vec![
                response(1, init.clone()), response(2, reply),
            ]));
            let wait = Duration::from_secs(1);
            client.initialize(wait).unwrap();
            let cached = AcpConfigCatalog::from_config_options(&fixture_options()).unwrap();
            assert!(client.resume_session_with_catalog("prior", "/work", wait, cached).is_err());
            assert_eq!(client.transport().sent.len(), 2);
            assert!(client.sessions.is_empty());
        }
    }

    #[test]
    fn load_only_peer_restores_once_and_discards_replayed_chunks() {
        let mut init = init_result();
        init["agentCapabilities"] = json!({"loadSession":true,"sessionCapabilities":{"list":{}}});
        let mut client = AcpClient::new(FakeTransport::from_ok(vec![
            response(1, init),
            update("prior", json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"REPLAY_PRIVATE"}})),
            response(2, json!({"configOptions":fixture_options()})),
            update("other", json!({"sessionUpdate":"user_message_chunk"})),
        ]));
        let wait = Duration::from_secs(1);
        let hello = client.initialize(wait).unwrap();
        assert!(hello.load_session && !hello.session_resume);
        let (catalog, _) = client.resume_session_raw("prior", "/work", wait).unwrap();
        assert_eq!(catalog.current_effort.as_deref(), Some("high"));
        assert_eq!(client.transport().sent[1]["method"], "session/load");
        assert_eq!(client.transport().sent[1]["params"], json!({"sessionId":"prior","cwd":"/work","mcpServers":[]}));
        assert!(client.resume_session("prior", "/wrong", wait).is_err());
        assert!(client.resume_session("prior", "/work", wait).is_err());
        assert_eq!(client.transport().sent.len(), 3);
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
            evidence_version: ACP_EVIDENCE_VERSION.into(), version_matches_evidence: true, installed: true,
            read_method: Some("directory".into()), state: "evidence_version_match".into(), detail: "fixture".into(),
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
    fn chat_only_launch_plan_requires_installation_metadata() {
        let matched = DshInstallProbe {
            cli_path: Some("C:/fixture/cli.js".into()), executable_path: Some("C:/fixture/Harness.exe".into()), package_version: Some(ACP_EVIDENCE_VERSION.into()),
            evidence_version: ACP_EVIDENCE_VERSION.into(), version_matches_evidence: true, installed: true,
            read_method: Some("directory".into()), state: "evidence_version_match".into(), detail: "fixture".into(),
        };
        let spec = chat_only_launch_spec(&matched, "C:/runtime/dsh", "C:/workspace", "C:/cred/ref", "deepseek-flash").unwrap();
        assert_eq!(spec.args[2], "--profile");
        assert_eq!(spec.args[3], "acp");
        assert_eq!(spec.cwd, "C:/workspace");
        assert!(spec.env.iter().any(|(k, v)| k == "DSH_HOME" && v.contains("dsh-home")));
        assert!(spec.env.iter().any(|(k, _)| k == "DSH_AGENTS_HOME"));
        assert!(spec.env.iter().any(|(k, v)| k == "DSH_PERMISSION_MODE" && v == "read-only"));
        assert!(spec.env.iter().any(|(k, v)| k == "DSH_TELEMETRY_DISABLED" && v == "1"));
        let mut missing = matched.clone(); missing.package_version = None;
        assert!(chat_only_launch_spec(&missing, "C:/r", "C:/w", "C:/c", "m").is_err());
    }

    #[test]
    fn cancel_is_a_notification_not_an_ack_or_stop_proof() {
        let mut client = bound_s1_client(vec![]);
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


    static COUNTER_FIX_NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

    fn fix_temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "libravion-m5c-fix-{}-{}-{name}",
            std::process::id(),
            COUNTER_FIX_NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn align4(n: usize) -> usize { (n + 3) & !3 }

    fn insert_synthetic_asar(dir: &mut serde_json::Map<String, Value>, parts: &[&str], size: usize, offset: usize) {
        if parts.len() == 1 {
            dir.insert(parts[0].to_string(), json!({"size": size, "offset": offset.to_string()}));
            return;
        }
        let child = dir.entry(parts[0].to_string()).or_insert_with(|| json!({"files": {}}));
        let files = child.get_mut("files").unwrap().as_object_mut().unwrap();
        insert_synthetic_asar(files, &parts[1..], size, offset);
    }

    /// Minimal synthetic Electron ASAR: 16-byte header-size fields, JSON directory
    /// padded to four bytes, then file data. No real package or provider data.
    fn write_synthetic_asar(path: &Path, entries: &[(&str, &[u8])]) {
        let mut files = serde_json::Map::new();
        let mut data = Vec::new();
        for (name, bytes) in entries {
            let offset = data.len();
            data.extend_from_slice(bytes);
            let parts: Vec<&str> = name.split('/').collect();
            insert_synthetic_asar(&mut files, &parts, bytes.len(), offset);
        }
        let json_bytes = serde_json::to_vec(&json!({"files": files})).unwrap();
        let size_pickle = align4(4 + json_bytes.len());
        let header_pickle = size_pickle + 4;
        let mut out = Vec::new();
        out.extend_from_slice(&4u32.to_le_bytes());
        out.extend_from_slice(&(header_pickle as u32).to_le_bytes());
        out.extend_from_slice(&(size_pickle as u32).to_le_bytes());
        out.extend_from_slice(&(json_bytes.len() as u32).to_le_bytes());
        out.extend_from_slice(&json_bytes);
        out.resize(8 + header_pickle, 0);
        out.extend_from_slice(&data);
        std::fs::write(path, out).unwrap();
    }

    pub(crate) fn synthetic_asar_root(name: &str, version: Option<&str>, include_cli: bool) -> (PathBuf, PathBuf) {
        let dir = fix_temp_dir(name);
        let resources = dir.join("resources");
        std::fs::create_dir_all(&resources).unwrap();
        let asar = resources.join("app.asar");
        let mut entries: Vec<(&str, &[u8])> = Vec::new();
        let cli_js = b"// synthetic asar cli; never executed\n";
        if include_cli { entries.push(("dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js", cli_js)); }
        if let Some(version) = version {
            let runtime = format!("{{\"release\":{{\"version\":\"{version}\"}}}}");
            let runtime_box: &'static [u8] = Box::leak(runtime.into_boxed_str()).as_bytes();
            entries.push(("dsh/desktop-runtime.json", runtime_box));
        }
        write_synthetic_asar(&asar, &entries);
        (dir, asar.join("dsh"))
    }

    #[test]
    fn f01_counterexample_synthetic_asar_should_be_probed_read_only() {
        let (dir, root) = synthetic_asar_root("f01-asar", Some(ACP_EVIDENCE_VERSION), true);
        let probe = DshInstallProbe::probe_root(&root);
        assert_eq!(probe.state, "evidence_version_match", "detail={}", probe.detail);
        assert_eq!(probe.package_version.as_deref(), Some(ACP_EVIDENCE_VERSION));
        assert!(probe.cli_path.as_deref().unwrap_or("").contains("app.asar"));
        assert!(probe.live_evidence_ready());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn f01_nested_archive_path_walks_past_non_directory_components() {
        let (dir, root) = synthetic_asar_root("f01-nested", Some(ACP_EVIDENCE_VERSION), true);
        assert!(matches!(locate_install_source(&root.join("nested").join("leaf")), Ok(Some(InstallAccess::Archive { .. }))));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn f01_probe_distinguishes_install_version_cli_missing_corrupt_permission_and_absent() {
        let (dir, root) = synthetic_asar_root("f01-states", Some("0.3.0-rc.3"), true);
        let drift = DshInstallProbe::probe_root(&root);
        assert_eq!(drift.state, "version_drift");
        assert!(drift.installed);
        assert_eq!(drift.read_method.as_deref(), Some("asar"));
        assert_eq!(drift.package_version.as_deref(), Some("0.3.0-rc.3"));
        assert!(!drift.live_evidence_ready());
        struct ProbeCase<'a> { version: Option<&'a str>, cli: bool, expected: &'a str }
        for case in [
            ProbeCase { version: Some(ACP_EVIDENCE_VERSION), cli: true, expected: "evidence_version_match" },
            ProbeCase { version: None, cli: true, expected: "unknown_version" },
            ProbeCase { version: Some(ACP_EVIDENCE_VERSION), cli: false, expected: "cli_missing" },
        ] {
            let (case_dir, case_root) = synthetic_asar_root("f01-case", case.version, case.cli);
            let probe = DshInstallProbe::probe_root(&case_root);
            assert_eq!(probe.state, case.expected, "case expected {} detail {}", case.expected, probe.detail);
            assert_eq!(probe.installed, case.expected != "unknown_version" || case.cli);
            assert_eq!(probe.read_method.as_deref(), Some("asar"));
            assert!(!probe.live_evidence_ready() || case.expected == "evidence_version_match");
            let _ = std::fs::remove_dir_all(case_dir);
        }
        // Valid archive was replaced by non-ASAR bytes: a corrupt archive, not absent.
        let corrupt_resources = dir.join("resources");
        let corrupt_asar = corrupt_resources.join("app.asar");
        std::fs::write(&corrupt_asar, b"not an asar archive").unwrap();
        let corrupt = DshInstallProbe::probe_root(&root);
        assert_eq!(corrupt.state, "archive_corrupt");
        assert!(!corrupt.installed);
        // Missing archive/root is distinct from a readable archive with missing CLI.
        let empty_root = fix_temp_dir("f01-missing").join("resources").join("app.asar").join("dsh");
        std::fs::create_dir_all(empty_root.parent().unwrap()).unwrap();
        assert_eq!(DshInstallProbe::probe_root(&empty_root).state, "not_found");
        let permission = DshInstallProbe::probe_injected_error(&DshProbeError::PermissionDenied);
        assert_eq!(permission.state, "permission_denied");
        assert!(!permission.installed);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    #[ignore = "requires the local installed DeepSeek Harness; run explicitly for F01 evidence"]
    fn actual_windows_install_probe_uses_read_only_asar() {
        let probe = DshInstallProbe::probe_installed();
        eprintln!("actual_install_probe={}", serde_json::to_string(&probe).unwrap());
        assert!(probe.installed, "detail={}", probe.detail);
        assert_eq!(probe.read_method.as_deref(), Some("asar"));
        assert!(probe.cli_path.as_deref().unwrap_or("").to_lowercase().contains("app.asar"));
        assert_ne!(probe.state, "not_found");
        assert!(probe.package_version.is_some());
        assert_eq!(probe.version_matches_evidence, probe.package_version.as_deref() == Some(ACP_EVIDENCE_VERSION));
        assert!(!probe.live_evidence_ready() || probe.version_matches_evidence);
    }

    fn remove_model_option(options: &mut Value, value: &str) {
        for group in options[0]["options"].as_array_mut().unwrap() {
            if let Some(children) = group.get_mut("options").and_then(Value::as_array_mut) {
                children.retain(|child| child.get("value").and_then(Value::as_str) != Some(value));
            }
        }
    }

    #[test]
    fn f02_counterexample_later_session_catalog_cannot_authorize_earlier_session_value() {
        let value = "[\"deepseek-account\",\"deepseek-v4-pro\"]";
        let mut a_options = fixture_options();
        remove_model_option(&mut a_options, value);
        let b_options = fixture_options();
        let mut changed = fixture_options();
        changed[0]["currentValue"] = json!(value);
        let mut client = initialized_transport(vec![
            Ok(response(2, json!({"sessionId":"session-a","configOptions":a_options}))),
            Ok(response(3, json!({"sessionId":"session-b","configOptions":b_options}))),
            Ok(response(4, json!({"configOptions":changed}))),
        ]);
        client.new_session("C:\\fixture\\dir-a", Duration::from_secs(1)).unwrap();
        client.new_session("C:\\fixture\\dir-b", Duration::from_secs(1)).unwrap();
        let before = client.transport().sent.len();
        let res = client.set_config_option("session-a", "model", value, Duration::from_secs(1));
        assert!(res.is_err(), "session-a must not be authorized by session-b's catalog: {res:?}");
        assert_eq!(client.transport().sent.len(), before, "rejected value must be rejected before sending");
    }

    #[test]
    fn f02_counterexample_effort_change_cannot_silently_switch_account_to_api_model() {
        let mut switched = fixture_options();
        switched[0]["currentValue"] = json!("[\"deepseek-official\",\"deepseek-flash\"]");
        switched[1]["currentValue"] = json!("low");
        let mut client = initialized_transport(vec![
            Ok(response(2, json!({"sessionId":"s1","configOptions":fixture_options()}))),
            Ok(response(3, json!({"configOptions":switched}))),
        ]);
        client.new_session("C:\\fixture\\work", Duration::from_secs(1)).unwrap();
        let res = client.set_config_option("s1", "reasoning_effort", "low", Duration::from_secs(1));
        assert!(res.is_err(), "unrequested Account→API mode switch must be blocked: {res:?}");
    }

    #[test]
    fn f03_counterexample_identical_chunks_are_meaningful_text() {
        let mut client = initialized_transport(vec![
            Ok(response(2, json!({"sessionId":"s1","configOptions":fixture_options()}))),
            Ok(update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"ha"}}))),
            Ok(update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"ha"}}))),
            Ok(response(3, json!({"stopReason":"end_turn"}))),
        ]);
        client.new_session("C:\\fixture\\work", Duration::from_secs(1)).unwrap();
        let outcome = client.prompt("s1", "say haha", Duration::from_secs(1)).expect("identical text chunks must append");
        assert_eq!(outcome.text, "haha");
        assert_eq!(outcome.text_chunks, 2);
    }

    #[test]
    fn f03_counterexample_identical_usage_snapshots_are_idempotent_not_duplicate_failure() {
        let usage = json!({"sessionUpdate":"usage_update","used":275,"size":1048576});
        let mut client = initialized_transport(vec![
            Ok(response(2, json!({"sessionId":"s1","configOptions":fixture_options()}))),
            Ok(update("s1", usage.clone())),
            Ok(update("s1", usage)),
            Ok(response(3, json!({"stopReason":"end_turn"}))),
        ]);
        client.new_session("C:\\fixture\\work", Duration::from_secs(1)).unwrap();
        let outcome = client.prompt("s1", "usage", Duration::from_secs(1)).expect("equal usage snapshots must not fail the turn");
        assert_eq!(outcome.usage_updates, vec![AcpUsageUpdate { used: 275, size: 1048576 }]);
    }

    #[test]
    fn f04_counterexample_timeout_unknown_locks_same_turn_before_duplicate_send() {
        let mut client = initialized_transport(vec![
            Ok(response(2, json!({"sessionId":"s1","configOptions":fixture_options()}))),
            Err(AcpError::Timeout("synthetic receipt lost after send".into())),
        ]);
        client.new_session("C:\\fixture\\work", Duration::from_secs(1)).unwrap();
        assert!(client.prompt("s1", "first prompt", Duration::from_secs(1)).is_err());
        assert!(client.prompt("s1", "different text is not a new turn identity", Duration::from_secs(1)).is_err());
        let sends = client.transport().sent.iter().filter(|m| m["method"] == "session/prompt").count();
        assert_eq!(sends, 1, "an unreconciled UNKNOWN turn must not be sent twice");
    }

    #[test]
    fn f05_counterexample_thought_is_dropped_at_receipt_not_cached_on_error() {
        let marker = "SYNTHETIC_PRIVATE_THOUGHT_F05_MARKER_DO_NOT_STORE";
        let thought = update("s1", json!({"sessionUpdate":"agent_thought_chunk","messageId":"m1","content":{"type":"text","text":marker}}));
        let mut client = initialized_transport(vec![
            Ok(response(2, json!({"sessionId":"s1","configOptions":fixture_options()}))),
            Ok(thought),
            Err(AcpError::Timeout("synthetic timeout after thought".into())),
        ]);
        client.new_session("C:\\fixture\\work", Duration::from_secs(1)).unwrap();
        let err = client.prompt("s1", "hi", Duration::from_secs(1)).unwrap_err();
        assert!(!err.to_string().contains(marker));
        let cached = serde_json::to_string(&client.recovery_state()).unwrap();
        assert!(!cached.contains(marker), "thought content remained in recovery/notification state after error");
    }


    fn prompt_sends(client: &AcpClient<FakeTransport>) -> usize {
        client.transport().sent.iter().filter(|m| m["method"] == "session/prompt").count()
    }

    #[test]
    fn f02_same_native_session_id_in_two_runtimes_is_isolated_and_outcome_carries_both_ids() {
        let mut a = AcpClient::new_for_runtime("runtime-a", FakeTransport::from_ok(vec![
            response(1, init_result()),
            response(2, json!({"sessionId":"shared-native","configOptions":fixture_options()})),
            response(3, json!({"stopReason":"end_turn"})),
        ]));
        let mut b = AcpClient::new_for_runtime("runtime-b", FakeTransport::from_ok(vec![
            response(1, init_result()),
            response(2, json!({"sessionId":"shared-native","configOptions":fixture_options()})),
        ]));
        a.initialize(Duration::from_secs(1)).unwrap();
        b.initialize(Duration::from_secs(1)).unwrap();
        let opened_a = a.new_session("C:\\dir-a", Duration::from_secs(1)).unwrap();
        let opened_b = b.new_session("C:\\dir-b", Duration::from_secs(1)).unwrap();
        assert_eq!(opened_a.runtime_id, "runtime-a");
        assert_eq!(opened_b.runtime_id, "runtime-b");
        assert_eq!(opened_a.session_id, opened_b.session_id);
        assert_eq!(a.session("shared-native").unwrap().cwd, "C:\\dir-a");
        assert_eq!(b.session("shared-native").unwrap().cwd, "C:\\dir-b");
        let out = a.prompt("shared-native", "hi", Duration::from_secs(1)).unwrap();
        assert_eq!(out.runtime_id, "runtime-a");
        assert_eq!(out.session_id, "shared-native");
        assert_eq!(out.json_rpc_id, 3);
        assert_eq!(b.transport().sent.len(), 2, "runtime-b transport must not be used by runtime-a");
        assert_eq!(a.transport().sent.len(), 3);
    }

    #[test]
    fn f02_unknown_or_closed_sessions_never_receive_config_prompt_cancel_or_close() {
        let mut client = bound_s1_client(vec![
            Ok(response(3, json!({}))),
            Ok(response(4, json!({"configOptions": fixture_options()}))),
            Ok(update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m","content":{"type":"text","text":"after resume"}}))),
            Ok(response(5, json!({"stopReason":"end_turn"}))),
        ]);
        let before_unknown = client.transport().sent.len();
        assert!(client.set_config_option("missing", "model", "[\"deepseek-account\",\"deepseek-v4-pro\"]", Duration::from_secs(1)).is_err());
        assert!(client.prompt("missing", "hi", Duration::from_secs(1)).is_err());
        assert!(client.cancel("missing").is_err());
        assert!(client.close_session("missing", Duration::from_secs(1)).is_err());
        assert_eq!(client.transport().sent.len(), before_unknown, "unknown session must fail before send");

        let before_wrong_cwd = client.transport().sent.len();
        assert!(client.resume_session("s1", "C:\\different-cwd", Duration::from_secs(1)).is_err());
        assert_eq!(client.transport().sent.len(), before_wrong_cwd, "resume with another cwd must fail before send");

        client.close_session("s1", Duration::from_secs(1)).unwrap();
        assert_eq!(client.session("s1").unwrap().lifecycle, AcpSessionLifecycle::Closed);
        assert!(client.session("s1").unwrap().config.is_none());
        let after_close = client.transport().sent.len();
        assert!(client.set_config_option("s1", "model", "[\"deepseek-account\",\"deepseek-v4-pro\"]", Duration::from_secs(1)).is_err());
        assert!(client.prompt("s1", "closed", Duration::from_secs(1)).is_err());
        assert!(client.cancel("s1").is_err());
        assert!(client.close_session("s1", Duration::from_secs(1)).is_err());
        assert_eq!(client.transport().sent.len(), after_close, "closed binding must not send");

        let cfg = client.resume_session("s1", "C:\\fixture\\work", Duration::from_secs(1)).unwrap();
        assert_eq!(cfg.current_effort.as_deref(), Some("high"));
        assert_eq!(client.session("s1").unwrap().lifecycle, AcpSessionLifecycle::Active);
        let outcome = client.prompt("s1", "after explicit resume", Duration::from_secs(1)).unwrap();
        assert_eq!(outcome.text, "after resume");
    }

    #[test]
    fn f02_config_response_drift_blocks_then_explicit_resume_reconciles() {
        let mut switched = fixture_options();
        switched[0]["currentValue"] = json!("[\"deepseek-official\",\"deepseek-flash\"]");
        switched[1]["currentValue"] = json!("low");
        let mut client = bound_s1_client(vec![
            Ok(response(3, json!({"configOptions": switched}))),
            Ok(response(4, json!({"configOptions": fixture_options()}))),
            Ok(update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m","content":{"type":"text","text":"reconciled"}}))),
            Ok(response(5, json!({"stopReason":"end_turn"}))),
        ]);
        assert!(client.set_config_option("s1", "reasoning_effort", "low", Duration::from_secs(1)).is_err());
        assert_eq!(client.session("s1").unwrap().lifecycle, AcpSessionLifecycle::NeedsReconcile);
        assert_eq!(client.session("s1").unwrap().config.as_ref().unwrap().current_model.as_deref(), Some("[\"deepseek-account\",\"deepseek-flash\"]"));
        assert_eq!(client.session("s1").unwrap().config.as_ref().unwrap().current_effort.as_deref(), Some("high"));
        let after_drift = client.transport().sent.len();
        assert!(client.prompt_with_request_id("s1", "blocked-after-drift", "hi", Duration::from_secs(1)).is_err());
        assert!(client.set_config_option("s1", "model", "[\"deepseek-account\",\"deepseek-v4-pro\"]", Duration::from_secs(1)).is_err());
        assert_eq!(client.transport().sent.len(), after_drift, "drifted config must block before send");
        let cfg = client.resume_session("s1", "C:\\fixture\\work", Duration::from_secs(1)).unwrap();
        assert_eq!(cfg.current_effort.as_deref(), Some("high"));
        assert_eq!(client.session("s1").unwrap().lifecycle, AcpSessionLifecycle::Active);
        let outcome = client.prompt_with_request_id("s1", "after-reconcile", "hi", Duration::from_secs(1)).unwrap();
        assert_eq!(outcome.text, "reconciled");
    }

    #[test]
    fn f02_unrequested_effort_drift_when_setting_model_also_blocks() {
        let mut drifted = fixture_options();
        drifted[0]["currentValue"] = json!("[\"deepseek-account\",\"deepseek-v4-pro\"]");
        drifted[1]["currentValue"] = json!("low");
        let mut client = bound_s1_client(vec![Ok(response(3, json!({"configOptions": drifted})))]);
        assert!(client.set_config_option("s1", "model", "[\"deepseek-account\",\"deepseek-v4-pro\"]", Duration::from_secs(1)).is_err());
        assert_eq!(client.session("s1").unwrap().lifecycle, AcpSessionLifecycle::NeedsReconcile);
    }


    #[test]
    fn preview_effort_must_not_switch_model_and_recheck_needs_fresh_expected_pair() {
        let mut drift = fixture_options();
        drift[0]["currentValue"] = json!("[\"deepseek-account\",\"deepseek-v4-pro\"]");
        drift[1]["currentValue"] = json!("low");
        let mut confirmed = fixture_options();
        confirmed[1]["currentValue"] = json!("low");
        let mut client = bound_s1_client(vec![
            Ok(response(3, json!({"configOptions": drift}))),
            Ok(response(4, json!({}))),
            Ok(response(5, json!({"configOptions": confirmed}))),
        ]);
        let model = "[\"deepseek-account\",\"deepseek-flash\"]";
        let err = client.set_config_option_for_preview("s1", "reasoning_effort", "low", Duration::from_secs(1), true).unwrap_err();
        assert!(matches!(err, AcpError::SelectionDrift { model: ref actual, effort: Some(ref e) } if actual == model && e == "low"));
        assert!(client.recheck_preview_config("s1", "C:\\fixture\\work", model, Some("low"), Duration::from_secs(1)).is_err());
        assert_eq!(client.session("s1").unwrap().lifecycle, AcpSessionLifecycle::NeedsReconcile);
        let cfg = client.recheck_preview_config("s1", "C:\\fixture\\work", model, Some("low"), Duration::from_secs(1)).unwrap();
        assert_eq!(cfg.current_model.as_deref(), Some(model));
        assert_eq!(cfg.current_effort.as_deref(), Some("low"));
        assert_eq!(prompt_sends(&client), 0);
    }

    #[test]
    fn f04_unknown_lock_survives_restart_is_per_session_and_reconciles_explicitly() {
        let mut client = initialized_transport(vec![
            Ok(response(2, json!({"sessionId":"s1","configOptions":fixture_options()}))),
            Ok(response(3, json!({"sessionId":"s2","configOptions":fixture_options()}))),
            Err(AcpError::Timeout("synthetic lost receipt for s1".into())),
            Ok(update("s2", json!({"sessionUpdate":"agent_message_chunk","messageId":"m2","content":{"type":"text","text":"independent result"}}))),
            Ok(response(5, json!({"stopReason":"end_turn"}))),
        ]);
        client.new_session("C:\\dir-one", Duration::from_secs(1)).unwrap();
        client.new_session("C:\\dir-two", Duration::from_secs(1)).unwrap();
        assert!(client.prompt_with_request_id("s1", "req-a", "first prompt", Duration::from_secs(1)).is_err());
        assert!(client.pending_unknown("s1").is_some());
        assert!(client.pending_unknown("s2").is_none());
        assert!(client.prompt_with_request_id("s1", "req-new", "same text is irrelevant here", Duration::from_secs(1)).is_err());
        assert_eq!(prompt_sends(&client), 1, "s1 UNKNOWN must not send again");
        let independent = client.prompt_with_request_id("s2", "req-b", "different session", Duration::from_secs(1)).unwrap();
        assert_eq!(independent.text, "independent result");
        assert_eq!(prompt_sends(&client), 2);
        assert_eq!(client.session("s1").unwrap().lifecycle, AcpSessionLifecycle::Active);
        assert!(client.pending_unknown("s1").is_some());

        let state = client.recovery_state();
        let encoded = serde_json::to_string(&state).unwrap();
        let decoded: AcpRecoveryState = serde_json::from_str(&encoded).unwrap();
        let expected_next = decoded.next_jsonrpc_id;
        let mut restored = AcpClient::restore_from_recovery(
            FakeTransport::from_ok(vec![response(expected_next, json!({"stopReason":"end_turn"}))]),
            decoded,
        ).unwrap();
        assert_eq!(restored.runtime_id(), "acp-runtime-local");
        assert!(restored.pending_unknown("s1").is_some(), "restart must retain UNKNOWN lock");
        assert!(restored.prompt_with_request_id("s1", "req-after-restart", "another attempt", Duration::from_secs(1)).is_err());
        assert_eq!(restored.transport().sent.len(), 0, "restored UNKNOWN must not send before reconcile");
        restored.reconcile_unknown_turn("s1").unwrap();
        let outcome = restored.prompt_with_request_id("s1", "req-after-restart", "another attempt", Duration::from_secs(1)).unwrap();
        assert!(restored.pending_unknown("s1").is_none());
        assert_eq!(outcome.request_id, "req-after-restart");
        assert_eq!(restored.transport().sent.len(), 1);
    }

    #[test]
    fn f04_explicit_reconciliation_allows_same_text_with_new_request_id_but_not_duplicate_closed_id() {
        let mut client = bound_s1_client(vec![
            Err(AcpError::Timeout("unknown receipt".into())),
            Ok(update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m","content":{"type":"text","text":"reconciled answer"}}))),
            Ok(response(4, json!({"stopReason":"end_turn"}))),
        ]);
        assert!(client.prompt_with_request_id("s1", "req-a", "same text", Duration::from_secs(1)).is_err());
        assert!(client.prompt_with_request_id("s1", "req-b", "same text", Duration::from_secs(1)).is_err());
        // A caller decision alone cannot disambiguate updates still in flight.
        assert!(client.reconcile_unknown_turn("s1").is_err());
        let state = client.recovery_state();
        assert_eq!(prompt_sends(&client), 1, "exactly one send on the original stream");
        let next_peer = FakeTransport::new(client.transport_mut().incoming.drain(..).collect());
        drop(client);
        let mut client = AcpClient::restore_from_recovery(next_peer, state).unwrap();
        client.reconcile_unknown_turn("s1").unwrap();
        let outcome = client.prompt_with_request_id("s1", "req-b", "same text", Duration::from_secs(1)).unwrap();
        assert_eq!(outcome.text, "reconciled answer");
        assert_eq!(outcome.request_id, "req-b");
        let before = prompt_sends(&client);
        assert!(client.prompt_with_request_id("s1", "req-b", "same text", Duration::from_secs(1)).is_err());
        assert_eq!(prompt_sends(&client), before, "closed request id must not submit a duplicate turn");
    }

    #[test]
    fn f04_late_old_response_after_reconcile_is_ignored_and_cannot_satisfy_new_request() {
        let mut client = bound_s1_client(vec![
            Err(AcpError::Timeout("lost receipt".into())),
            Ok(response(3, json!({"stopReason":"end_turn"}))),
            Ok(update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m","content":{"type":"text","text":"new result"}}))),
            Ok(response(4, json!({"stopReason":"end_turn"}))),
        ]);
        assert!(client.prompt_with_request_id("s1", "req-a", "same text", Duration::from_secs(1)).is_err());
        // A caller decision alone cannot disambiguate updates still in flight.
        assert!(client.reconcile_unknown_turn("s1").is_err());
        let state = client.recovery_state();
        assert_eq!(prompt_sends(&client), 1, "exactly one send on the original stream");
        let next_peer = FakeTransport::new(client.transport_mut().incoming.drain(..).collect());
        drop(client);
        let mut client = AcpClient::restore_from_recovery(next_peer, state).unwrap();
        client.reconcile_unknown_turn("s1").unwrap();
        let outcome = client.prompt_with_request_id("s1", "req-b", "same text", Duration::from_secs(1)).unwrap();
        assert_eq!(outcome.text, "new result");
        assert_eq!(outcome.json_rpc_id, 4);
        assert_eq!(prompt_sends(&client), 1, "exactly one send on the replacement stream");
    }

    #[test]
    fn f04_late_response_can_be_reconciled_by_polling_without_resending() {
        let mut client = bound_s1_client(vec![Err(AcpError::Timeout("lost receipt".into()))]);
        assert!(client.prompt_with_request_id("s1", "req-a", "prompt", Duration::from_secs(1)).is_err());
        assert!(client.poll_unknown_turn("s1", Duration::from_millis(1)).unwrap().is_none());
        assert!(client.pending_unknown("s1").is_some());
        client.transport_mut().incoming.push_back(Ok(update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m","content":{"type":"text","text":"late result"}}))));
        client.transport_mut().incoming.push_back(Ok(response(3, json!({"stopReason":"end_turn"}))));
        let outcome = client.poll_unknown_turn("s1", Duration::from_secs(1)).unwrap().expect("late response must resolve UNKNOWN");
        assert_eq!(outcome.text, "late result");
        assert_eq!(outcome.request_id, "req-a");
        assert!(client.pending_unknown("s1").is_none());
        assert_eq!(prompt_sends(&client), 1, "polling a late reply must not resend");
        assert_eq!(client.session("s1").unwrap().lifecycle, AcpSessionLifecycle::Active);
    }

    #[test]
    fn f04_disconnect_protocol_error_and_cancel_keep_unknown_until_reconciled() {
        for error in [AcpError::Disconnected("synthetic disconnect".into()), AcpError::Protocol("synthetic protocol error".into())] {
            let mut client = bound_s1_client(vec![Err(error)]);
            assert!(client.prompt_with_request_id("s1", "req-a", "prompt", Duration::from_secs(1)).is_err());
            assert!(client.pending_unknown("s1").is_some());
            assert!(client.prompt_with_request_id("s1", "req-b", "prompt", Duration::from_secs(1)).is_err());
            assert_eq!(prompt_sends(&client), 1);
            client.cancel("s1").unwrap();
            assert!(client.pending_unknown("s1").is_some(), "cancel notification is not reconciliation");
            assert!(client.prompt_with_request_id("s1", "req-b", "prompt", Duration::from_secs(1)).is_err());
            assert_eq!(prompt_sends(&client), 1);
        }
    }

    #[test]
    fn f04_empty_end_turn_is_a_business_result_not_unknown_or_stop_proof() {
        let mut client = bound_s1_client(vec![Ok(response(3, json!({"stopReason":"end_turn"})))]);
        let empty = client.prompt_with_request_id("s1", "req-empty", "hi", Duration::from_secs(1)).unwrap();
        assert_eq!(empty.text, "");
        assert_eq!(empty.text_chunks, 0);
        assert_eq!(empty.stop_reason, "end_turn");
        assert_eq!(empty.business_result, AcpBusinessResult::Empty);
        assert!(!empty.stop_confirmed);
        assert!(client.pending_unknown("s1").is_none());
        client.transport_mut().incoming.push_back(Ok(response(4, json!({"stopReason":"end_turn"}))));
        assert!(client.prompt_with_request_id("s1", "req-next", "next" , Duration::from_secs(1)).is_ok());
    }

    #[test]
    fn f04_missing_or_unknown_stop_reason_and_rpc_error_are_distinct_exits() {
        for (exit, expect_unknown) in [
            (json!({}), true),
            (json!({"stopReason":"error"}), true),
            (json!({"jsonrpc":"2.0","id":3,"error":{"code":-32000,"message":"synthetic rpc failure"}}), false),
        ] {
            let mut client = bound_s1_client(vec![Ok(if exit.get("jsonrpc").is_some() { exit } else { json!({"jsonrpc":"2.0","id":3,"result":exit}) })]);
            let err = client.prompt_with_request_id("s1", "req-a", "prompt", Duration::from_secs(1)).unwrap_err();
            assert!(matches!(err, AcpError::Protocol(_) | AcpError::Rpc(_, _)), "unexpected exit: {err}");
            assert_eq!(client.pending_unknown("s1").is_some(), expect_unknown);
        }
    }

    #[test]
    fn f04_cancelled_stop_reason_is_separate_from_stop_proof() {
        let mut client = bound_s1_client(vec![Ok(response(3, json!({"stopReason":"cancelled"})))]);
        let outcome = client.prompt_with_request_id("s1", "req-cancel-stop", "prompt", Duration::from_secs(1)).unwrap();
        assert_eq!(outcome.stop_reason, "cancelled");
        assert_eq!(outcome.business_result, AcpBusinessResult::Cancelled);
        assert!(!outcome.stop_confirmed);
        assert!(client.pending_unknown("s1").is_none());
    }

    fn leak_surface(client: &AcpClient<FakeTransport>) -> String {
        let state = serde_json::to_string(&client.recovery_state()).unwrap();
        let sent = serde_json::to_string(&client.transport().sent).unwrap();
        format!("{state}\n{sent}")
    }

    #[test]
    fn f05_thought_marker_is_absent_from_all_success_and_error_exits() {
        let marker = "SYNTHETIC_PRIVATE_THOUGHT_F05_MARKER_DO_NOT_STORE";
        let thought = update("s1", json!({"sessionUpdate":"agent_thought_chunk","messageId":"m1","content":{"type":"text","text":marker}}));
        let cases: Vec<(&str, Vec<Result<Value, AcpError>>, bool)> = vec![
            ("success", vec![Ok(thought.clone()), Ok(update("s1", json!({"sessionUpdate":"agent_message_chunk","messageId":"m1","content":{"type":"text","text":"visible"}}))), Ok(response(3, json!({"stopReason":"end_turn"})))], false),
            ("timeout", vec![Ok(thought.clone()), Err(AcpError::Timeout("synthetic timeout".into()))], true),
            ("disconnect", vec![Ok(thought.clone()), Err(AcpError::Disconnected("synthetic disconnect".into()))], true),
            ("rpc-error", vec![Ok(thought.clone()), Ok(json!({"jsonrpc":"2.0","id":3,"error":{"code":-32000,"message":"synthetic rpc error"}}))], false),
            ("wrong-id", vec![Ok(thought.clone()), Ok(response(99, json!({"stopReason":"end_turn"})))], true),
        ];
        for (name, items, should_be_unknown) in cases {
            let mut client = bound_s1_client(items);
            let result = client.prompt_with_request_id("s1", "req", "hi", Duration::from_secs(1));
            let rendered = match &result {
                Ok(outcome) => format!("{:?}\n{}", outcome, serde_json::to_string(outcome).unwrap()),
                Err(error) => format!("{:?}\n{}", error, error),
            };
            assert!(!rendered.contains(marker), "{name}: thought marker in outcome/error");
            assert!(!leak_surface(&client).contains(marker), "{name}: thought marker in recovery/sent surface");
            assert_eq!(client.pending_unknown("s1").is_some(), should_be_unknown, "{name}: wrong unknown state");
        }
        let thought_json = serde_json::to_string(&thought).unwrap();
        assert!(thought_json.contains(marker), "test fixture must actually contain the synthetic marker");
    }

    const WAIT: Duration = Duration::from_secs(1);

    #[test]
    fn g03_restoring_the_same_stream_does_not_release_a_lock() {
        let mut c = bound_s1_client(vec![lost(), Ok(chunk("s1", "old", "late")), Ok(end(3))]);
        assert!(c.prompt("s1", "first", WAIT).is_err());
        let state = c.recovery_state();
        assert!(AcpClient::restore_from_recovery(c.transport, state).is_err());
    }

    #[test]
    fn g02_control_rpc_does_not_lose_another_turn_or_its_usage() {
        let mut c = bound_s1_client(vec![lost(),
            Ok(update("s1", json!({"sessionUpdate":"usage_update","used":4,"size":10}))),
            Ok(end(3)), Ok(response(4, json!({"sessions":[]}))),
        ]);
        assert!(c.prompt("s1", "first", WAIT).is_err());
        c.list_sessions(None, None, WAIT).unwrap();
        let state = serde_json::from_value(serde_json::to_value(c.recovery_state()).unwrap()).unwrap();
        let mut fresh = AcpClient::restore_from_recovery(FakeTransport::new(vec![]), state).unwrap();
        let outcome = fresh.poll_unknown_turn("s1", WAIT).unwrap().unwrap();
        assert_eq!(outcome.usage_updates, vec![AcpUsageUpdate { used: 4, size: 10 }]);
        assert_eq!(outcome.json_rpc_id, 3);
        assert_eq!(prompt_sends(&fresh), 0);
    }

    #[test]
    fn g04_wrong_message_during_late_poll_stays_blocked_across_restart() {
        let mut c = bound_s1_client(vec![Ok(chunk("s1","valid","first")), lost(),
            Ok(chunk("s1","wrong","REJECTED_TEXT")), Ok(end(3))]);
        assert!(c.prompt("s1", "first", WAIT).is_err());
        assert!(c.poll_unknown_turn("s1", WAIT).is_err());
        let snapshot = serde_json::to_string(&c.recovery_state()).unwrap();
        assert!(!snapshot.contains("REJECTED_TEXT"));
        let mut fresh = AcpClient::restore_from_recovery(
            FakeTransport::from_ok(vec![end(3)]), serde_json::from_str(&snapshot).unwrap(),
        ).unwrap();
        assert!(fresh.poll_unknown_turn("s1", WAIT).is_err());
        assert!(fresh.pending_unknown("s1").is_some());
    }
    fn end(id: u64) -> Value { response(id, json!({"stopReason":"end_turn"})) }
    fn chunk(sid: &str, id: &str, text: &str) -> Value {
        update(sid, json!({"sessionUpdate":"agent_message_chunk","messageId":id,
                          "content":{"type":"text","text":text}}))
    }
    fn lost() -> Result<Value, AcpError> { Err(AcpError::Timeout("lost".into())) }

    #[test]
    fn g01_resume_never_authorizes_account_change() {
        for action in ["resume", "effort", "close"] {
            let mut api = fixture_options();
            api[0]["currentValue"] = json!("[\"deepseek-official\",\"deepseek-flash\"]");
            let mut c = bound_s1_client(vec![]);
            if action == "effort" {
                api[1]["currentValue"] = json!("low");
                c.transport_mut().incoming.push_back(Ok(response(3, json!({"configOptions":api}))));
                assert!(c.set_config_option("s1","reasoning_effort","low",WAIT).is_err());
            } else if action == "close" {
                c.transport_mut().incoming.push_back(Ok(response(3,json!({}))));
                c.close_session("s1", WAIT).unwrap();
            }
            let id = c.next_id;
            c.transport_mut().incoming.push_back(Ok(response(id,json!({"configOptions":api}))));
            assert!(c.resume_session("s1", "C:\\fixture\\work", WAIT).is_err(), "{action}");
            assert!(c.prompt("s1","blocked",WAIT).is_err());
            assert_eq!(prompt_sends(&c),0);
        }
    }

    #[test]
    fn g02_late_terminal_alone_does_not_lock_session_b() {
        let mut c = bound_s1_client(vec![
            Ok(response(3, json!({"sessionId":"B","configOptions":fixture_options()}))),
            lost(), Ok(end(4)), Ok(chunk("B", "b", "only B")), Ok(end(5)),
        ]);
        c.new_session("other", WAIT).unwrap();
        assert!(c.prompt("s1", "a", WAIT).is_err());
        assert_eq!(c.prompt("B", "b", WAIT).unwrap().text, "only B");
        assert!(c.pending_unknown("B").is_none());
        let late = c.poll_unknown_turn("s1", WAIT).unwrap().unwrap();
        assert_eq!(late.json_rpc_id, 4);
        assert_eq!(late.business_result, AcpBusinessResult::Empty);
        assert_eq!(prompt_sends(&c), 2);
    }

    #[test]
    fn g02_late_reply_is_routed_to_its_original_session() {
        let mut c = bound_s1_client(vec![
            Ok(response(3,json!({"sessionId":"B","configOptions":fixture_options()}))),
            lost(), Ok(chunk("s1","a","late A")), Ok(end(4)),
            Ok(chunk("B","b","only B")), Ok(end(5)),
        ]);
        c.new_session("other",WAIT).unwrap();
        assert!(c.prompt("s1","a",WAIT).is_err());
        assert_eq!(c.prompt("B","b",WAIT).unwrap().text,"only B");
        assert_eq!(c.poll_unknown_turn("s1",WAIT).unwrap().unwrap().text,"late A");
        assert_eq!(prompt_sends(&c),2);
    }

    fn check_detached_response(leaked: Value, during_prompt: bool) {
        let mut original = bound_s1_client(vec![
            Ok(response(3, json!({"sessionId":"B","configOptions":fixture_options()}))),
            Ok(chunk("s1", "a", "TRUNCATED_PARTIAL")), lost(),
        ]);
        original.new_session("other", WAIT).unwrap();
        assert!(original.prompt("s1", "first", WAIT).is_err());
        let snapshot = serde_json::to_vec(&original.recovery_state()).unwrap();
        let frames = if during_prompt {
            vec![leaked, chunk("B", "b", "only B"), end(5)]
        } else {
            vec![leaked, response(5, json!({"sessions":[]}))]
        };
        let mut fresh = AcpClient::restore_from_recovery(
            FakeTransport::from_ok(frames), serde_json::from_slice(&snapshot).unwrap(),
        ).unwrap();
        assert!(matches!(fresh.poll_unknown_turn("s1", WAIT), Err(AcpError::Unknown(_))));
        if during_prompt {
            assert_eq!(fresh.prompt("B", "other", WAIT).unwrap().text, "only B");
            assert!(fresh.pending_unknown("B").is_none());
        } else {
            fresh.list_sessions(None, None, WAIT).unwrap();
        }

        let polled = fresh.poll_unknown_turn("s1", WAIT);
        assert!(matches!(polled, Err(AcpError::Protocol(_))),
            "poll={polled:?}, locked={}", fresh.pending_unknown("s1").is_some());
        let turn = fresh.pending_unknown("s1").unwrap();
        assert_eq!(turn.json_rpc_id, 4);
        assert!(turn.progress.invalid && turn.late_reply.is_none());
        assert!(matches!(fresh.prompt("s1", "retry", WAIT), Err(AcpError::Unknown(_))));
        assert_eq!(prompt_sends(&fresh), usize::from(during_prompt));

        let mut restored = AcpClient::restore_from_recovery(
            FakeTransport::new(vec![]), fresh.recovery_state(),
        ).unwrap();
        assert!(matches!(restored.poll_unknown_turn("s1", WAIT), Err(AcpError::Protocol(_))));
        restored.reconcile_unknown_turn("s1").unwrap();
        assert!(restored.pending_unknown("s1").is_none());
        assert_eq!(prompt_sends(&restored), 0);
    }

    #[test]
    fn g03_detached_end_during_list_requires_reconciliation() {
        check_detached_response(end(4), false);
    }

    #[test]
    fn g03_detached_end_during_other_prompt_requires_reconciliation() {
        check_detached_response(end(4), true);
    }

    #[test]
    fn g03_detached_rpc_error_cannot_unlock_the_old_turn() {
        check_detached_response(json!({"jsonrpc":"2.0","id":4,"error":{"code":-32001,"message":"old"}}), false);
    }

    #[test]
    fn g03_no_new_turn_on_an_undrained_stream() {
        let mut c = bound_s1_client(vec![lost(), Ok(chunk("s1","old","OLD_ONLY")),
            Ok(update("s1",json!({"sessionUpdate":"usage_update","used":10,"size":20}))),
            Ok(end(3)),Ok(end(4))]);
        assert!(c.prompt("s1","a",WAIT).is_err());
        let _ = c.reconcile_unknown_turn("s1");
        assert!(c.prompt("s1","b",WAIT).is_err());
        assert_eq!(prompt_sends(&c),1);
        let old = c.poll_unknown_turn("s1",WAIT).unwrap().unwrap();
        assert_eq!(old.text,"OLD_ONLY");
        let new = c.prompt("s1","b",WAIT).unwrap();
        assert!(new.text.is_empty() && new.message_id.is_none() && new.usage_updates.is_empty());
    }

    #[test]
    fn g04_message_conflict_cannot_be_promoted_by_poll() {
        let mut c = bound_s1_client(vec![Ok(chunk("s1","a","first")),
            Ok(chunk("s1","b","WRONG_ID")),Ok(end(3))]);
        assert!(c.prompt("s1","a",WAIT).is_err());
        assert!(c.poll_unknown_turn("s1",WAIT).is_err());
        assert_eq!(c.pending_unknown("s1").unwrap().progress.text,"first");
        assert_eq!(c.pending_unknown("s1").unwrap().progress.text_chunks,1);
    }

    #[test]
    fn g05_stdio_drops_thought_before_queue_even_after_terminal() {
        let mut cmd = Command::new("node");
        cmd.args(["-e",r#"
            const thought = {method:"session/update",params:{sessionId:"s1",
                update:{sessionUpdate:"agent_thought_chunk",content:{text:"PRIVATE_SYNTHETIC"}}}};
            for (const frame of [thought,{id:1,result:{}},thought,{id:2,result:{}}])
                console.log(JSON.stringify(frame));
        "#]);
        let pipe = StdioAcpTransport::spawn(cmd).unwrap();
        for id in [1,2] {
            let frame = pipe.rx.recv_timeout(Duration::from_secs(10)).unwrap().unwrap();
            assert_eq!(frame.get("id").and_then(Value::as_u64),Some(id));
        }
    }

    #[test]
    fn s01t1_duplicate_terminal_response_is_retired_and_not_attributed_to_the_next_request() {
        let mut c = bound_s1_client(vec![
            Ok(response(3, json!({"stopReason":"end_turn"}))),
            Ok(response(3, json!({"stopReason":"end_turn"}))),
            Ok(response(4, json!({"stopReason":"end_turn"}))),
        ]);
        let first = c.prompt_with_request_id("s1", "req-first", "first", WAIT).unwrap();
        assert_eq!(first.json_rpc_id, 3);
        assert!(c.retired_response_ids.contains(&3), "settled prompt id must be retired");
        let second = c.prompt_with_request_id("s1", "req-second", "second", WAIT).unwrap();
        assert_eq!(second.request_id, "req-second");
        assert_eq!(second.json_rpc_id, 4);
        assert!(c.pending_unknown("s1").is_none());
        assert_eq!(prompt_sends(&c), 2);
    }

    #[test]
    fn s01t1_duplicate_and_late_updates_after_captured_terminal_do_not_invalidate_it() {
        let mut c = bound_s1_client(vec![
            lost(),
            Ok(update("s1", json!({"sessionUpdate":"usage_update","used":4,"size":10}))),
            Ok(end(3)),
            Ok(chunk("s1", "m", "LATE_AFTER_TERMINAL")),
            Ok(response(4, json!({"sessions":[]}))),
            Ok(end(3)),
        ]);
        assert!(c.prompt_with_request_id("s1", "req-a", "prompt", WAIT).is_err());
        // A control RPC observes the late terminal on the original transport.
        c.list_sessions(None, None, WAIT).unwrap();
        assert_eq!(c.pending_unknown("s1").and_then(|u| u.late_reply.clone()), Some(Ok("end_turn".into())));
        assert!(!c.pending_unknown("s1").unwrap().progress.invalid);
        let outcome = c.poll_unknown_turn("s1", WAIT).unwrap().expect("captured terminal is deliverable");
        assert_eq!(outcome.request_id, "req-a");
        assert_eq!(outcome.stop_reason, "end_turn");
        assert_eq!(outcome.text, "", "late update must not extend the settled turn");
        assert_eq!(outcome.usage_updates, vec![AcpUsageUpdate { used: 4, size: 10 }]);
        assert!(c.pending_unknown("s1").is_none());
        assert_eq!(prompt_sends(&c), 1);
    }
}

#[test]
fn preview_model_refresh_only_accepts_verified_dependent_options() {
    let mut expected = AcpConfigCatalog::default();
    expected.model_config_id = Some("model".into());
    expected.current_model = Some("new".into());
    expected.models.push(AcpModelOption {
        group:"deepseek-account".into(), group_name:"A".into(), value:"new".into(),
        name:"N".into(), description:None,
    });
    let mut got = expected.clone();
    got.effort_config_id = Some("reasoning_effort".into());
    got.efforts.push(AcpEffortOption {value:String::new(),name:"default".into(),description:None});
    got.current_effort = Some(String::new());
    assert!(preview_model_refresh(&expected, &got));
    assert!(preview_model_refresh(&got, &expected));
    got.current_effort = Some("not-offered".into());
    assert!(!preview_model_refresh(&expected, &got));
    got.current_effort = Some(String::new());
    got.models[0].group = "other".into();
    assert!(!preview_model_refresh(&expected, &got));
    got.models = expected.models.clone();
    got.efforts.push(got.efforts[0].clone());
    assert!(!preview_model_refresh(&expected, &got));
}
