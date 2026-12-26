//! Human-operated Native Preview workbench for DSH and Antigravity (ACP).
//!
//! This is NOT the production admission path (dsh_live / Engineering Admission
//! remain blocked) and is NOT connected to M4/M5 scheduling. It reuses the
//! shared ACP transport/client in `agent_adapter::dsh_acp` for both agents.
//! Every connection is started by an explicit local human action; nothing is
//! launched on startup and no request is retried automatically.

use crate::agent_adapter::dsh_acp::*;
use crate::process_host::ProcessTree;
use crate::state_contract::PreviewTurnState;
#[cfg(not(test))]
use crate::process_host::IntegrityLevel;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

mod session_lifecycle;
use session_lifecycle::Lifecycle;

const WAIT: Duration = Duration::from_secs(15);
const PROMPT_WAIT: Duration = Duration::from_secs(120);
// MiniMax Code 0.8.8 can legally keep its ACP prompt response open while its
// own post-turn settlement waits for follow-up activity (up to 600_000 ms).
// A shorter client deadline aborts that healthy wait and turns a live turn into
// UNKNOWN; keep the client bound above the provider's documented window.
const MINIMAX_PROMPT_WAIT: Duration = Duration::from_secs(630);
const MINIMAX_EVIDENCE_TTL: Duration = Duration::from_secs(15 * 60);
const PREVIEW_SCHEMA: u32 = 1;
const UNKNOWN: &str = "UNKNOWN · 未取得原连接可核验终态，禁止自动重发";
const WRITE: &str = "本地 Preview 记录写入失败";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum PreviewAgent {
    #[serde(rename = "dsh")]
    Dsh,
    #[serde(rename = "antigravity")]
    Antigravity,
    #[serde(rename = "minimax-code")]
    MiniMaxCode,
    #[serde(rename = "cursor-agent")]
    CursorAgent,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PreviewAuthState {
    Verified,
    NeedsLogin,
    Unknown,
}

pub const ALL_PREVIEW_AGENTS: [PreviewAgent; 4] = [
    PreviewAgent::Dsh,
    PreviewAgent::Antigravity,
    PreviewAgent::MiniMaxCode,
    PreviewAgent::CursorAgent,
];

impl PreviewAgent {
    pub fn key(self) -> &'static str {
        match self {
            Self::Dsh => "dsh",
            Self::Antigravity => "antigravity",
            Self::MiniMaxCode => "minimax-code",
            Self::CursorAgent => "cursor-agent",
        }
    }
    fn label(self) -> &'static str {
        match self {
            Self::Dsh => "DeepSeek Harness",
            Self::Antigravity => "Antigravity",
            Self::MiniMaxCode => "MiniMax Code",
            Self::CursorAgent => "Cursor / Grok Build",
        }
    }
    fn from_key(key: &str) -> Option<Self> {
        match key {
            "dsh" => Some(Self::Dsh),
            "antigravity" => Some(Self::Antigravity),
            "minimax-code" => Some(Self::MiniMaxCode),
            "cursor-agent" => Some(Self::CursorAgent),
            _ => None,
        }
    }
}

const AGY_APP_DATA_DIR: &str = "antigravity-acp";

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Status {},
    AutoStart {},
    Connect { agent: PreviewAgent },
    Disconnect { agent: PreviewAgent },
    New { agent: PreviewAgent },
    NewInProject { agent: PreviewAgent, #[serde(rename = "projectId")] project_id: i64 },
    SessionLifecycle {
        agent: PreviewAgent,
        id: String,
        action: session_lifecycle::Action,
        #[serde(rename = "expectedProjectId", deserialize_with = "Option::deserialize")]
        expected_project_id: Option<i64>,
        #[serde(rename = "projectId", deserialize_with = "Option::deserialize")]
        project_id: Option<i64>,
        #[serde(rename = "expectedTurns")]
        expected_turns: usize,
        #[serde(rename = "expectedRevision")]
        expected_revision: u64,
    },
    List { agent: PreviewAgent },
    Resume { agent: PreviewAgent, id: String },
    Select { agent: PreviewAgent, id: String, key: String, value: String },
    RecheckConfig { agent: PreviewAgent, id: String },
    Send { agent: PreviewAgent, id: String, request: String, text: String, selection: ExpectedSelection },
    Cancel { agent: PreviewAgent, id: String, request: String },
    Reconcile { agent: PreviewAgent, id: String, request: String },
    Quota { agent: PreviewAgent },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExpectedSelection {
    model: String,
    effort: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TurnRecord {
    request: String,
    prompt: String,
    /// pending | unknown | notSent | completed
    state: String,
    outcome: Option<AcpPromptOutcome>,
    cancel_registered: bool,
    reconciled: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SessionRecord {
    id: String,
    agent: String,
    title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    project_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    lifecycle: Option<Lifecycle>,
    native_session_id: Option<String>,
    cwd: String,
    created_at: u64,
    model: Option<String>,
    effort: Option<String>,
    config: Option<AcpConfigCatalog>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    selection_drift: Option<ExpectedSelection>,
    turns: Vec<TurnRecord>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Book {
    schema: u32,
    sessions: Vec<SessionRecord>,
}

impl Default for Book {
    fn default() -> Self {
        Self { schema: PREVIEW_SCHEMA, sessions: Vec::new() }
    }
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()
}

fn session_locked(session: &SessionRecord) -> bool {
    session
        .turns
        .iter()
        .any(|turn| PreviewTurnState::locks_session(&turn.state, turn.reconciled))
}

fn protocol(e: AcpError) -> String {
    match e {
        AcpError::Rpc(-32000..=-31999, _) | AcpError::Rpc(-32001, _) => "ACP 拒绝请求，请检查现有账户登录".into(),
        AcpError::Disconnected(_) => "ACP 连接已中断".into(),
        AcpError::Timeout(_) => "ACP 等待超时".into(),
        _ => "ACP 身份、选项或协议异常".to_string(),
    }
}

pub(crate) fn sync_parent_dir(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        let parent = path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        let dir = std::fs::File::open(parent)?;
        dir.sync_all()?;
        Ok(())
    }
    #[cfg(not(unix))]
    {
        // NTFS directory metadata durability is handled by the OS journal;
        // native Windows crash-consistency verification remains pending.
        let _ = path;
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum PersistError {
    /// Failed before `rename` replaced the target; prior file remains on disk.
    PreRename(String),
    /// `rename` already replaced the target on disk, but parent directory fsync
    /// failed; durability across abrupt power loss is uncertain. Callers must
    /// NOT roll back as if the old file were still authoritative.
    PostRenameDirSync(String),
}

impl PersistError {
    pub(crate) fn message(&self) -> &str {
        match self {
            Self::PreRename(msg) | Self::PostRenameDirSync(msg) => msg,
        }
    }

    pub(crate) fn is_post_rename(&self) -> bool {
        matches!(self, Self::PostRenameDirSync(_))
    }
}

impl std::fmt::Display for PersistError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.message())
    }
}

fn persist_book_with<W, R, D>(
    path: &Path,
    book: &Book,
    write_and_sync: W,
    rename_fn: R,
    dir_sync_fn: D,
) -> Result<(), PersistError>
where
    W: FnOnce(&Path, &[u8]) -> std::io::Result<()>,
    R: FnOnce(&Path, &Path) -> std::io::Result<()>,
    D: FnOnce(&Path) -> std::io::Result<()>,
{
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| PersistError::PreRename(e.to_string()))?;
    }
    let tmp = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec_pretty(book).map_err(|e| PersistError::PreRename(e.to_string()))?;
    if let Err(error) = write_and_sync(&tmp, &bytes) {
        let _ = std::fs::remove_file(&tmp);
        return Err(PersistError::PreRename(error.to_string()));
    }
    if let Err(error) = rename_fn(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(PersistError::PreRename(error.to_string()));
    }
    dir_sync_fn(path)
        .map_err(|e| PersistError::PostRenameDirSync(format!("sync preview state directory: {e}")))?;
    Ok(())
}

fn persist_book(path: &Path, book: &Book) -> Result<(), PersistError> {
    use std::io::Write;
    persist_book_with(
        path,
        book,
        |tmp, bytes| {
            let mut file = std::fs::File::create(tmp)?;
            file.write_all(bytes)?;
            file.sync_all()?;
            Ok(())
        },
        |tmp, dest| std::fs::rename(tmp, dest),
        sync_parent_dir,
    )
}

fn load_book(path: &Path) -> Result<Book, String> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Book::default()),
        Err(error) => return Err(format!("cannot read preview state: {error}")),
    };
    parse_book(&bytes)
}

fn parse_book(bytes: &[u8]) -> Result<Book, String> {
    let mut book: Book = serde_json::from_slice(bytes).map_err(|e| format!("invalid preview state: {e}"))?;
    session_lifecycle::validate_format(&book)?;
    // A process exit or app crash can leave an in-flight turn persisted as
    // pending. It is UNKNOWN after restart, never a success and never replayed.
    // Malformed `completed` records (missing outcome or mismatched request/session
    // identity) also downgrade to UNKNOWN and re-lock fail-closed.
    let mut seen = BTreeSet::new();
    for session in &mut book.sessions {
        if session.id.trim().is_empty() || !seen.insert(session.id.clone()) {
            return Err("preview state has an empty or duplicate session id".into());
        }
        let mut seen_requests = BTreeSet::new();
        for turn in &mut session.turns {
            if turn.request.trim().is_empty() || !seen_requests.insert(turn.request.clone()) {
                return Err("preview state has an empty or duplicate turn request id".into());
            }
            match PreviewTurnState::parse(&turn.state) {
                Some(PreviewTurnState::Pending) => {
                    turn.state = PreviewTurnState::Unknown.as_str().into();
                    turn.reconciled = false;
                }
                Some(PreviewTurnState::NotSent) => {
                    if turn.outcome.is_some() || turn.reconciled {
                        turn.state = PreviewTurnState::Unknown.as_str().into();
                        turn.reconciled = false;
                    }
                }
                Some(PreviewTurnState::Completed) => {
                    let valid_outcome = match &turn.outcome {
                        None => false,
                        Some(outcome) => {
                            let rt_ok = !outcome.runtime_id.trim().is_empty();
                            let req_ok = !outcome.request_id.trim().is_empty()
                                && outcome.request_id == turn.request;
                            let sid_ok = !outcome.session_id.trim().is_empty()
                                && session.native_session_id.as_deref()
                                    == Some(outcome.session_id.as_str());
                            rt_ok && req_ok && sid_ok
                        }
                    };
                    if !valid_outcome {
                        turn.state = PreviewTurnState::Unknown.as_str().into();
                        turn.reconciled = false;
                    }
                }
                Some(PreviewTurnState::Unknown) => {}
                None => {
                    turn.reconciled = false;
                }
            }
        }
    }
    Ok(book)
}

/// Fixed environment allowlist. The WebView cannot add variables, and
/// credential-like names (API keys / tokens), Orca routing variables and
/// DSH_PERMISSION_MODE are never inherited.
fn preview_env(agent: PreviewAgent) -> Vec<(OsString, OsString)> {
    const ALLOW: &[&str] = &[
        "SystemRoot", "SystemDrive", "WINDIR", "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH", "APPDATA",
        "LOCALAPPDATA", "PROGRAMDATA", "ProgramFiles", "ProgramFiles(x86)", "CommonProgramFiles",
        "CommonProgramFiles(x86)", "PATH", "PATHEXT", "COMSPEC", "TEMP", "TMP", "OS",
        "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "LANG", "LC_ALL", "USERNAME",
        "DSH_HOME", "DSH_AGENTS_HOME", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
        "ALL_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR",
    ];
    let allowed: BTreeSet<String> = ALLOW.iter().map(|key| key.to_ascii_lowercase()).collect();
    let mut out: Vec<(OsString, OsString)> = std::env::vars_os()
        .filter(|(key, _)| allowed.contains(&key.to_string_lossy().to_ascii_lowercase()))
        .collect();
    if matches!(agent, PreviewAgent::Dsh) {
        out.retain(|(key, _)| !key.to_string_lossy().eq_ignore_ascii_case("ELECTRON_RUN_AS_NODE"));
        out.push(("ELECTRON_RUN_AS_NODE".into(), "1".into()));
    } else if matches!(agent, PreviewAgent::Antigravity) {
        out.retain(|(key, _)| !key.to_string_lossy().eq_ignore_ascii_case("AGY_CLI_DISABLE_AUTO_UPDATE"));
        out.push(("AGY_CLI_DISABLE_AUTO_UPDATE".into(), "true".into()));
    }
    out
}

/// Discovers the official MiniMax Code CLI (`mcode 0.8.8`) entry point.
/// Rejects missing or zero-byte files so startup never offers a broken launcher.
pub(crate) fn mcode_command_in(local_app_data: &Path) -> Option<(PathBuf, PathBuf)> {
    let cli_dir = local_app_data.join("MiniMaxCode").join("cli");
    let cli_js = cli_dir
        .join("node_modules")
        .join("@minimax-ai")
        .join("code")
        .join("cli.js");
    let js_ok = std::fs::metadata(&cli_js)
        .map(|m| m.is_file() && m.len() > 0)
        .unwrap_or(false);
    if !js_ok {
        return None;
    }
    let bundled_node = cli_dir.join("node.exe");
    let node_bin = if std::fs::metadata(&bundled_node)
        .map(|m| m.is_file() && m.len() > 0)
        .unwrap_or(false)
    {
        bundled_node
    } else {
        std::env::var_os("PATH").and_then(|paths| {
            std::env::split_paths(&paths)
                .map(|p| p.join("node.exe"))
                .find(|p| std::fs::metadata(p).map(|m| m.is_file() && m.len() > 0).unwrap_or(false))
        })?
    };
    Some((node_bin, cli_js))
}

pub(crate) fn mcode_command_path() -> Option<(PathBuf, PathBuf)> {
    let local = std::env::var_os("LOCALAPPDATA")?;
    mcode_command_in(Path::new(&local))
}

/// Checks whether the installed `mcode` CLI version is readable from package.json.
pub(crate) fn mcode_version_in(local_app_data: &Path) -> Option<String> {
    let pkg = local_app_data
        .join("MiniMaxCode")
        .join("cli")
        .join("node_modules")
        .join("@minimax-ai")
        .join("code")
        .join("package.json");
    let text = std::fs::read_to_string(pkg).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    value.get("version").and_then(Value::as_str).map(str::to_owned)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub(crate) enum CursorCliKind {
    #[serde(rename = "grok")]
    Grok,
    #[serde(rename = "cursor-agent")]
    CursorAgent,
}

impl CursorCliKind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Grok => "grok",
            Self::CursorAgent => "cursor-agent",
        }
    }
    pub(crate) fn acp_args(self) -> &'static [&'static str] {
        match self {
            Self::Grok => &["agent", "--no-leader", "stdio"],
            Self::CursorAgent => &["acp"],
        }
    }
    pub(crate) fn login_args(self) -> &'static [&'static str] {
        match self {
            Self::Grok => &["login", "--oauth"],
            Self::CursorAgent => &["login"],
        }
    }
    pub(crate) fn status_args(self) -> &'static [&'static str] {
        match self {
            Self::Grok => &["models"],
            Self::CursorAgent => &["status"],
        }
    }
    pub(crate) fn display_label(self) -> &'static str {
        match self {
            Self::Grok => "Grok Build CLI",
            Self::CursorAgent => "Cursor Agent CLI",
        }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CursorInstallProbe {
    pub standalone_cli: Option<String>,
    pub cli_kind: Option<CursorCliKind>,
    pub ide_detected: bool,
    pub ide_path: Option<String>,
    pub blocked_reason: Option<String>,
}

fn is_usable_file(path: &Path) -> bool {
    std::fs::metadata(path)
        .map(|m| m.is_file() && m.len() > 0)
        .unwrap_or(false)
}

fn find_first_cli(dirs: &[PathBuf], names: &[&str]) -> Option<String> {
    for dir in dirs {
        for name in names {
            let candidate = dir.join(name);
            if is_usable_file(&candidate) {
                return Some(candidate.to_string_lossy().into_owned());
            }
        }
    }
    None
}

/// Unified discovery for Cursor / Grok Build (same software after merger).
/// Prefers standalone `grok` CLI (`agent stdio`), then `cursor-agent` (`acp`),
/// then `agent` strictly inside dedicated Cursor Agent install directories.
/// Never treats Electron IDE launchers (`cursor.cmd` / `grok-build.cmd`) as ACP servers.
pub(crate) fn probe_cursor_install_in(
    grok_dirs: &[PathBuf],
    cursor_dirs: &[PathBuf],
    dedicated_agent_dirs: &[PathBuf],
    ide_candidates: &[PathBuf],
) -> CursorInstallProbe {
    let (standalone_cli, cli_kind) = if let Some(p) = find_first_cli(grok_dirs, &["grok.exe", "grok.cmd"]) {
        (Some(p), Some(CursorCliKind::Grok))
    } else if let Some(p) = find_first_cli(cursor_dirs, &["cursor-agent.exe", "cursor-agent.cmd"]) {
        (Some(p), Some(CursorCliKind::CursorAgent))
    } else if let Some(p) = find_first_cli(dedicated_agent_dirs, &["agent.exe", "agent.cmd"]) {
        (Some(p), Some(CursorCliKind::CursorAgent))
    } else {
        (None, None)
    };
    let ide_path = ide_candidates
        .iter()
        .find(|p| is_usable_file(p))
        .map(|p| p.to_string_lossy().into_owned());
    let ide_detected = ide_path.is_some();
    let blocked_reason = if standalone_cli.is_some() {
        None
    } else if ide_detected {
        Some("检测到本机仅安装了 Cursor / Grok Build 桌面编辑器，尚未发现官方独立命令行工具（cursor-agent 或 grok）；桌面编辑器无法直接作为对话连接入口，请安装独立 CLI 后点击刷新。".into())
    } else {
        Some("未发现 Cursor / Grok Build 官方独立命令行工具（cursor-agent 或 grok）；请安装后点击刷新。".into())
    };
    CursorInstallProbe {
        standalone_cli,
        cli_kind,
        ide_detected,
        ide_path,
        blocked_reason,
    }
}

pub(crate) fn cursor_install_probe() -> CursorInstallProbe {
    let mut grok_dirs: Vec<PathBuf> = Vec::new();
    let mut cursor_dirs: Vec<PathBuf> = Vec::new();
    let mut dedicated_agent_dirs: Vec<PathBuf> = Vec::new();
    if let Some(paths) = std::env::var_os("PATH") {
        let split: Vec<PathBuf> = std::env::split_paths(&paths).collect();
        grok_dirs.extend(split.iter().cloned());
        cursor_dirs.extend(split);
    }
    if let Some(home) = std::env::var_os("USERPROFILE") {
        let h = PathBuf::from(home);
        grok_dirs.push(h.join(".grok").join("bin"));
        grok_dirs.push(h.join(".local").join("bin"));
        cursor_dirs.push(h.join(".local").join("bin"));
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let l = PathBuf::from(local);
        grok_dirs.push(l.join("grok"));
        grok_dirs.push(l.join("Programs").join("grok"));
        let ca1 = l.join("cursor-agent");
        let ca2 = l.join("Programs").join("cursor-agent");
        cursor_dirs.push(ca1.clone());
        cursor_dirs.push(ca2.clone());
        dedicated_agent_dirs.push(ca1);
        dedicated_agent_dirs.push(ca2);
    }
    let mut ide_candidates: Vec<PathBuf> = vec![
        PathBuf::from(r"D:\cursor\resources\app\bin\cursor.cmd"),
        PathBuf::from(r"D:\cursor\resources\app\bin\grok-build.cmd"),
    ];
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let base = PathBuf::from(local).join("Programs").join("cursor").join("resources").join("app").join("bin");
        ide_candidates.push(base.join("cursor.cmd"));
        ide_candidates.push(base.join("grok-build.cmd"));
    }
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            ide_candidates.push(dir.join("cursor.cmd"));
            ide_candidates.push(dir.join("grok-build.cmd"));
        }
    }
    probe_cursor_install_in(&grok_dirs, &cursor_dirs, &dedicated_agent_dirs, &ide_candidates)
}

/// Fail-closed audit for MiniMax Code's user home (`~/.minimax`).
/// Built-in official catalog items are fine; any user-installed plugin or hook
/// directory entry blocks admission so un-audited hooks cannot run silently.
pub(crate) fn audit_minimax_user_home(minimax_home: &Path) -> Result<(), String> {
    for sub in ["hooks", "plugins"] {
        let dir = minimax_home.join(sub);
        if dir.exists() {
            if is_reparse(&dir) {
                return Err(format!("MiniMax 用户 {sub} 目录含 reparse 点，已阻断启动"));
            }
            if dir.is_dir() {
                let mut entries = std::fs::read_dir(&dir)
                    .map_err(|_| format!("MiniMax 用户 {sub} 目录无法只读核验，已阻断启动"))?;
                if entries.next().is_some() {
                    return Err(format!("检测到 MiniMax 用户 {sub} 目录非空；为防止未审计钩子/插件执行，已阻断启动"));
                }
            } else {
                return Err(format!("MiniMax 用户 {sub} 路径不是目录，已阻断启动"));
            }
        }
    }
    Ok(())
}

/// Checks whether a state file (such as `jetski_state.pbtxt`) is currently
/// exclusively held by another process without modifying its bytes.
fn state_file_contended(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    let mut opts = std::fs::OpenOptions::new();
    opts.read(true).write(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        opts.share_mode(0);
    }
    match opts.open(path) {
        Ok(_) => false,
        Err(err) => {
            #[cfg(windows)]
            {
                // ERROR_SHARING_VIOLATION (32) or ERROR_LOCK_VIOLATION (33)
                matches!(err.raw_os_error(), Some(32 | 33))
            }
            #[cfg(not(windows))]
            {
                err.kind() == std::io::ErrorKind::WouldBlock
            }
        }
    }
}

/// Acquires an advisory exclusive lock file for the AGY isolated home so two
/// Libravion hosts cannot launch competing `agy.exe` instances against the same
/// `jetski_state.pbtxt`.
fn try_acquire_agy_host_lock(root: &Path) -> Result<std::fs::File, String> {
    let dir = root.join("antigravity-home");
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建隔离 AGY 目录：{e}"))?;
    let lock_path = dir.join("agy-host.lock");
    let mut opts = std::fs::OpenOptions::new();
    opts.read(true).write(true).create(true).truncate(false);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        opts.share_mode(0);
    }
    opts.open(&lock_path)
        .map_err(|_| "另一个进程正在占用 Antigravity 隔离状态文件（agy-host.lock）；已阻止重复启动".into())
}

/// Retains only MiniMax subscription models (`minimax/*`). Never falls back
/// to `models.first()` and never keeps a pure `custom_provider:*` catalog so
/// switching or resuming never accidentally routes through a paid API key.
pub(crate) fn filter_minimax_subscription_catalog(mut catalog: AcpConfigCatalog) -> AcpConfigCatalog {
    catalog.models.retain(|m| {
        m.value.starts_with("minimax/") && (m.group == "minimax" || m.group.is_empty())
    });
    if !catalog.current_model.as_ref().is_some_and(|current| catalog.model_value_allowed(current)) {
        catalog.current_model = None;
    }
    catalog
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum PermissionEvidence {
    DefaultConfirmed,
    NonDefault(String),
    Unknown(String),
    Missing,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct MiniMaxSessionProof {
    permission_default: bool,
    actual_model: String,
    actual_effort: Option<String>,
    billing_source: String,
    verified_at: std::time::Instant,
}

/// Inspects raw `configOptions` JSON for unambiguous `permissionMode` evidence.
/// Omitted, duplicated, empty, or unlisted values fail closed instead of being
/// treated as `default`.
fn inspect_minimax_permission_mode(raw_options: &Value) -> PermissionEvidence {
    let Some(arr) = raw_options.as_array() else {
        return PermissionEvidence::Missing;
    };
    let matches: Vec<&Value> = arr
        .iter()
        .filter(|item| {
            item.get("id").and_then(Value::as_str) == Some("permissionMode")
                || item.get("category").and_then(Value::as_str) == Some("_permission")
        })
        .collect();
    if matches.is_empty() {
        return PermissionEvidence::Missing;
    }
    if matches.len() > 1 {
        return PermissionEvidence::Unknown("duplicatePermissionMode".into());
    }
    let item = matches[0];
    if item.get("id").and_then(Value::as_str) != Some("permissionMode") {
        return PermissionEvidence::Unknown("unexpectedPermissionConfigId".into());
    }
    let Some(current) = item.get("currentValue").and_then(Value::as_str).map(str::trim) else {
        return PermissionEvidence::Unknown("missingCurrentPermissionValue".into());
    };
    if current.is_empty() {
        return PermissionEvidence::Unknown("emptyPermissionValue".into());
    }
    if let Some(options) = item.get("options").and_then(Value::as_array) {
        if !options.is_empty() {
            let listed = options.iter().any(|opt| {
                opt.get("value").and_then(Value::as_str) == Some(current)
                    || opt
                        .get("options")
                        .and_then(Value::as_array)
                        .is_some_and(|children| {
                            children.iter().any(|c| c.get("value").and_then(Value::as_str) == Some(current))
                        })
            });
            if !listed {
                return PermissionEvidence::Unknown(current.to_owned());
            }
        }
    }
    match current {
        "default" => PermissionEvidence::DefaultConfirmed,
        "bypassPermissions" | "auto" => PermissionEvidence::NonDefault(current.to_owned()),
        other => PermissionEvidence::Unknown(other.to_owned()),
    }
}

fn find_raw_model_option<'a>(raw_options: &'a Value, model_value: &str) -> Option<&'a Value> {
    let arr = raw_options.as_array()?;
    let model_item = arr.iter().find(|item| {
        item.get("category").and_then(Value::as_str) == Some("model")
            || item.get("id").and_then(Value::as_str) == Some("model")
    })?;
    let choices = model_item.get("options").and_then(Value::as_array)?;
    for entry in choices {
        if let Some(children) = entry.get("options").and_then(Value::as_array) {
            if let Some(found) = children.iter().find(|c| c.get("value").and_then(Value::as_str) == Some(model_value)) {
                return Some(found);
            }
        } else if entry.get("value").and_then(Value::as_str) == Some(model_value) {
            return Some(entry);
        }
    }
    None
}

/// Validates raw MiniMax model options and subscription billing metadata.
/// Rejects pure custom API catalogs, unconfirmed/non-subscription active models,
/// non-subscription `_meta` billing/provider tags, and model drift.
fn inspect_minimax_model_and_billing(
    raw_options: &Value,
    expected_model: Option<&str>,
) -> Result<(AcpConfigCatalog, String), String> {
    let arr = raw_options
        .as_array()
        .ok_or_else(|| "MiniMax Code 未返回有效的模型配置列表，已阻断".to_string())?;
    let model_item = arr
        .iter()
        .find(|item| {
            item.get("category").and_then(Value::as_str) == Some("model")
                || item.get("id").and_then(Value::as_str) == Some("model")
        })
        .ok_or_else(|| "MiniMax Code 缺少模型配置项，已阻断".to_string())?;
    let raw_current = model_item
        .get("currentValue")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .ok_or_else(|| "MiniMax Code 未确认当前实际模型，已阻断".to_string())?;
    if let Some(meta) = find_raw_model_option(raw_options, raw_current)
        .and_then(|opt| opt.pointer("/_meta/minimax-code~1model"))
    {
        if let Some(provider_id) = meta.get("providerId").and_then(Value::as_str) {
            if provider_id != "minimax" {
                return Err("MiniMax Code 当前模型的计费来源不属于订阅套餐（providerId 不匹配），已阻止使用按量付费 API".into());
            }
        }
        if let Some(billing) = meta.get("billingSource").and_then(Value::as_str) {
            if billing != "subscription" {
                return Err("MiniMax Code 当前模型计费来源不是订阅套餐，已阻止使用按量付费 API".into());
            }
        }
    }
    let parsed = AcpConfigCatalog::from_config_options(raw_options)
        .map_err(|_| "MiniMax Code 模型配置格式无效，已阻断".to_string())?;
    let filtered = filter_minimax_subscription_catalog(parsed);
    if filtered.models.is_empty() {
        return Err("MiniMax Code 仅返回了自定义或按量 API 模型目录，无可用订阅模型，已阻断".into());
    }
    let actual_model = filtered
        .current_model
        .clone()
        .ok_or_else(|| "MiniMax Code 未确认当前订阅模型，已阻断且不会自动回退或切换模型".to_string())?;
    if let Some(expected) = expected_model {
        if actual_model != expected {
            return Err("MiniMax Code 实际选中的模型与预期不一致，已阻断且不会自动切换或重发".into());
        }
    }
    Ok((filtered, actual_model))
}

fn is_drift_or_permission_frame(value: &Value) -> bool {
    let method = value.get("method").and_then(Value::as_str).unwrap_or("");
    if method == "session/request_permission" {
        return true;
    }
    if method == "session/update" {
        return matches!(
            value.pointer("/params/update/sessionUpdate").and_then(Value::as_str),
            Some("config_option_update" | "current_mode_update")
        );
    }
    false
}

/// Normalizes a path for case-insensitive Windows cwd equality comparison
/// without loosening directory boundaries (different folders still fail).
fn normalized_cwd_eq(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    if cfg!(windows) {
        let norm = |s: &str| {
            let mut v = s.replace('/', "\\");
            while v.len() > 3 && v.ends_with('\\') {
                v.pop();
            }
            v.to_ascii_lowercase()
        };
        norm(a) == norm(b)
    } else {
        false
    }
}

fn dsh_install() -> DshInstallProbe {
    DshInstallProbe::probe_installed()
}

fn dsh_launch(probe: &DshInstallProbe) -> Option<(String, Vec<String>)> {
    let executable = probe.executable_path.clone()?;
    let cli = probe.cli_path.clone()?;
    if !probe.installed || !Path::new(&executable).is_file() {
        return None;
    }
    Some((executable, vec!["--expose-internals".into(), cli, "--profile".into(), "acp".into()]))
}

/// The Antigravity CLI identity whose official isolated launch configuration
/// was covered by the 2026-12-18 process-open trace (AGY Native Integration
/// Lab, CLI 1.5.32). The isolation proof is bound to this identity: another or
/// missing CLI is not proven and never inherits the traced result.
const AGY_VERIFIED_CLI_VERSION: &str = "1.5.32";

/// True when the launch arguments are exactly the traced configuration. The
/// proof is a property of the shipped argv, not a constant: changing the
/// flags withdraws it.
fn agy_args_are_traced(args: &[String], gemini_dir: &Path) -> bool {
    args.len() == 8
        && args[0] == "acp"
        && args[1] == "--stdio"
        && args[2] == "--disable-telemetry"
        && args[3] == "--gemini-dir"
        && args[4] == gemini_dir.to_string_lossy().as_ref()
        && args[5] == "--app-data-dir"
        && args[6] == AGY_APP_DATA_DIR
        && args[7] == "--include-default-customizations=false"
}

/// The proof holds only for the argv this build actually launches.
fn agy_launch_args_is_traced(gemini_dir: &Path) -> bool {
    agy_args_are_traced(&agy_launch_args(gemini_dir), gemini_dir)
}

/// The CLI identity check for Antigravity: the trace covered one version.
fn agy_cli_identity_is_verified(hello: &AcpInitialize) -> bool {
    hello.agent_version.trim() == AGY_VERIFIED_CLI_VERSION
}

/// The Antigravity CLI inside a given local application data root. A zero
/// length file is not a runnable CLI: reporting it as an installed CLI would
/// offer a connection that can only fail.
pub(crate) fn agy_command_path_in(local_app_data: &Path) -> Option<PathBuf> {
    let candidate = local_app_data.join("agy").join("bin").join("agy.exe");
    let usable = std::fs::metadata(&candidate)
        .map(|meta| meta.is_file() && meta.len() > 0)
        .unwrap_or(false);
    usable.then_some(candidate)
}

fn agy_command_path() -> Option<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA")?;
    agy_command_path_in(Path::new(&local))
}

/// Official AGY ACP isolation flags (verified by `agy acp --help`): both the
/// Gemini home and the CLI application-data directory are redirected into a
/// Libravion-owned directory. The user's global ~/.gemini hooks/plugins are not
/// modified and are not inside this path.
fn agy_launch_args(gemini_dir: &Path) -> Vec<String> {
    vec![
        "acp".into(),
        "--stdio".into(),
        "--disable-telemetry".into(),
        "--gemini-dir".into(),
        gemini_dir.to_string_lossy().into_owned(),
        "--app-data-dir".into(),
        AGY_APP_DATA_DIR.into(),
        // Official bool flag. A traced `session/prompt` with this exact argv,
        // and without GEMINI_HOME, completed a text turn without opening the
        // user profile's hooks, plugins, MCP, skills, rules, or config.json.
        "--include-default-customizations=false".into(),
    ]
}

fn is_reparse(path: &Path) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(path) else { return false };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        meta.file_type().is_symlink()
    }
}

fn assert_no_reparse_chain(root: &Path, path: &Path) -> Result<(), String> {
    if !path.starts_with(root) {
        return Err("隔离路径不在 Native Preview 根目录内".into());
    }
    for ancestor in path.ancestors() {
        if !ancestor.starts_with(root) {
            break;
        }
        if ancestor.exists() && is_reparse(ancestor) {
            return Err(format!("隔离路径含 reparse/symlink 点：{}", ancestor.display()));
        }
    }
    Ok(())
}

fn hooks_file_has_entries(text: &str) -> bool {
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Object(groups)) => groups.values().any(|group| {
            group
                .as_object()
                .is_some_and(|events| events.values().any(|entries| entries.as_array().is_some_and(|items| !items.is_empty())))
        }),
        Ok(_) => false,
        Err(_) => !text.trim().is_empty(),
    }
}

/// Read-only safety audit of the Libravion-owned AGY isolated home. It never
/// touches the user's global config. Any hooks / plugin entries / non-empty MCP
/// config in the isolated home blocks the AGY launch (reason returned).
fn audit_agy_isolated_home(gemini_dir: &Path) -> Result<(), String> {
    let config = gemini_dir.join("config");
    let hooks = config.join("hooks.json");
    if hooks.exists() {
        let text = std::fs::read_to_string(&hooks)
            .map_err(|_| "隔离 AGY home 的 hooks.json 无法只读确认".to_string())?;
        if hooks_file_has_entries(&text) {
            return Err("隔离 AGY home 中存在非空 hooks.json；已阻止 AGY 启动".into());
        }
    }
    let plugins = config.join("plugins");
    if plugins.is_dir() {
        let mut stack = vec![plugins.clone()];
        let mut seen = 0usize;
        while let Some(dir) = stack.pop() {
            seen += 1;
            if seen > 200 {
                return Err("隔离 AGY home 的 plugins 目录过大，无法确认无 hooks".into());
            }
            if is_reparse(&dir) {
                return Err("隔离 AGY home 的 plugins 目录含 reparse 点".into());
            }
            let Ok(entries) = std::fs::read_dir(&dir) else {
                return Err("隔离 AGY home 的 plugins 目录无法只读确认".into());
            };
            for entry in entries.flatten() {
                let path = entry.path();
                if is_reparse(&path) {
                    return Err("隔离 AGY home 的 plugins 目录含 reparse 点".into());
                }
                if path.is_dir() {
                    stack.push(path);
                } else if path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.eq_ignore_ascii_case("hooks.json")) {
                    let text = std::fs::read_to_string(&path).unwrap_or_default();
                    if hooks_file_has_entries(&text) {
                        return Err("隔离 AGY home 存在插件 hooks.json；已阻止 AGY 启动".into());
                    }
                }
            }
        }
    }
    let config_json = config.join("config.json");
    if config_json.is_file() {
        if let Ok(text) = std::fs::read_to_string(&config_json) {
            if let Ok(value) = serde_json::from_str::<Value>(&text) {
                if value.get("plugins").and_then(Value::as_object).is_some_and(|m| !cli_builtin_plugin_seed(m)) {
                    return Err("隔离 AGY home 的 config.json 含插件条目，无法确认安全启动".into());
                }
            } else if !text.trim().is_empty() {
                return Err("隔离 AGY home 的 config.json 无法解析，无法确认安全启动".into());
            }
        }
    }
    let mcp = config.join("mcp_config.json");
    if let Ok(meta) = std::fs::metadata(&mcp) {
        if meta.len() > 2 {
            return Err("隔离 AGY home 存在非空 mcp_config.json，无法确认安全启动".into());
        }
    }
    Ok(())
}

/// The official CLI seeds its own builtin swarm plugin into the isolated
/// config on first boot. Any other plugin id or extra field still blocks.
fn cli_builtin_plugin_seed(plugins: &serde_json::Map<String, Value>) -> bool {
    if plugins.len() != 1 {
        return false;
    }
    let Some(swarm) = plugins.get("swarm").and_then(Value::as_object) else {
        return false;
    };
    swarm.len() == 1 && swarm.get("enabled").and_then(Value::as_bool) == Some(true)
}

fn user_global_agy_hooks_present() -> bool {
    let Some(profile) = std::env::var_os("USERPROFILE") else { return false };
    let hooks = PathBuf::from(profile).join(".gemini").join("config").join("hooks.json");
    std::fs::metadata(hooks).map(|m| m.len() > 2).unwrap_or(false)
}

/// Synthetic ACP peer used only by unit tests (no DSH/AGY executable involved).
#[cfg(test)]
struct TestPeer {
    node: PathBuf,
    script: PathBuf,
    env: Vec<(String, String)>,
}

/// A transport wrapper for ACP servers (AGY, MiniMax Code, Cursor) that drops
/// harmless protocol metadata notifications before the shared client sees them.
/// Tool/subagent updates and permission requests are NOT dropped: the shared
/// client rejects them as unsupported, which locks the turn.
enum PreviewTransport {
    Plain(StdioAcpTransport),
    Filtered(StdioAcpTransport),
}

impl PreviewTransport {
    fn wrap(agent: PreviewAgent, transport: StdioAcpTransport) -> Self {
        match agent {
            PreviewAgent::Dsh => Self::Plain(transport),
            PreviewAgent::Antigravity
            | PreviewAgent::MiniMaxCode
            | PreviewAgent::CursorAgent => Self::Filtered(transport),
        }
    }
    fn inner(&self) -> &StdioAcpTransport {
        match self {
            Self::Plain(t) | Self::Filtered(t) => t,
        }
    }
    fn inner_mut(&mut self) -> &mut StdioAcpTransport {
        match self {
            Self::Plain(t) | Self::Filtered(t) => t,
        }
    }
    fn drain_unsolicited_frames(&mut self) -> Result<Vec<Value>, AcpError> {
        self.inner_mut().drain_unsolicited_frames()
    }
}

fn is_harmless_metadata_frame(value: &Value) -> bool {
    if value.get("id").is_some() {
        return false;
    }
    let method = value.get("method").and_then(Value::as_str).unwrap_or("");
    if method.starts_with("mcode/session/") || method.starts_with("_x.ai/") {
        return true;
    }
    if method != "session/update" {
        return false;
    }
    matches!(
        value.pointer("/params/update/sessionUpdate").and_then(Value::as_str),
        Some(
            "available_commands_update"
                | "current_mode_update"
                | "user_message_chunk"
                | "config_option_update"
                | "session_info_update"
                | "plan"
        )
    )
}

impl AcpTransport for PreviewTransport {
    fn stream_id(&self) -> &str {
        self.inner().stream_id()
    }
    fn supports_ticks(&self) -> bool {
        self.inner().supports_ticks()
    }
    fn before_control(&mut self) -> Result<(), AcpError> {
        self.inner_mut().before_control()
    }
    fn submit(&mut self, frame: &Value, check: &mut dyn FnMut() -> Result<(), AcpError>, submitted: &mut bool) -> Result<(), AcpError> {
        self.inner_mut().submit(frame, check, submitted)
    }
    fn send(&mut self, message: &Value) -> Result<(), AcpError> {
        self.inner_mut().send(message)
    }
    fn recv(&mut self, timeout: Duration) -> Result<Value, AcpError> {
        match self {
            Self::Plain(t) => t.recv(timeout),
            Self::Filtered(t) => {
                // Dropping metadata frames must never renew the caller's wait.
                // One absolute deadline keeps prompt timeout, cancel ticks and
                // the caller's outer deadline effective under metadata floods.
                let deadline = Instant::now() + timeout;
                loop {
                    let remaining = deadline.checked_duration_since(Instant::now())
                        .filter(|remaining| !remaining.is_zero())
                        .ok_or_else(|| AcpError::Timeout("filtered ACP receive deadline".into()))?;
                    let value = t.recv(remaining)?;
                    if is_harmless_metadata_frame(&value) { continue; }
                    return Ok(value);
                }
            }
        }
    }
    fn try_recv(&mut self) -> Result<Option<Value>, AcpError> {
        match self {
            Self::Plain(t) => t.try_recv_frame(),
            Self::Filtered(t) => loop {
                match t.try_recv_frame()? {
                    Some(value) if is_harmless_metadata_frame(&value) => continue,
                    other => return Ok(other),
                }
            },
        }
    }
    fn shutdown(&mut self) {
        self.inner_mut().shutdown();
    }
}

struct Connection {
    client: AcpClient<PreviewTransport>,
    job: ProcessTree,
    #[allow(dead_code)]
    agy_lock: Option<std::fs::File>,
    hello: AcpInitialize,
    catalog: Option<AcpConfigCatalog>,
    auth_state: PreviewAuthState,
    runtime_id: String,
    cwd: String,
    present: BTreeSet<String>,
    open: BTreeSet<String>,
    minimax_proofs: BTreeMap<String, MiniMaxSessionProof>,
    blocked: bool,
    block_reason: Option<String>,
}

struct Inner {
    book: Book,
    store_error: Option<String>,
    connections: BTreeMap<String, Connection>,
    quota: BTreeMap<String, Value>,
    connecting: BTreeSet<String>,
    auto_start_done: bool,
    auto_reconnect_used: BTreeMap<String, bool>,
    manual_disconnect: BTreeSet<String>,
    last_error: BTreeMap<String, String>,
    closed: bool,
    start_attempts: BTreeMap<String, u64>,
}

struct Active {
    agent: String,
    id: String,
    request: String,
    cancel: bool,
}

pub struct Host {
    root: PathBuf,
    book_path: PathBuf,
    inner: Mutex<Inner>,
    active: Mutex<Option<Active>>,
    auth_host: Option<crate::agent_auth::Host>,
    no_provider: bool,
    #[cfg(test)]
    test_peer: Option<TestPeer>,
    #[cfg(test)]
    no_provider_override: Option<bool>,
    #[cfg(test)]
    minimax_ttl_override: Option<Duration>,
    #[cfg(test)]
    prompt_wait_override: Option<Duration>,
    #[cfg(test)]
    persist_hook: Option<std::sync::Arc<dyn Fn(&Path, &Book) -> Result<(), PersistError> + Send + Sync>>,
}

fn list_native(client: &mut AcpClient<PreviewTransport>, cwd: &str) -> Result<BTreeSet<String>, String> {
    let mut cursor: Option<String> = None;
    let mut found = BTreeSet::new();
    for _ in 0..64 {
        let page = client.list_sessions(Some(cwd), cursor.as_deref(), WAIT).map_err(protocol)?;
        for row in page.sessions {
            if !normalized_cwd_eq(&row.cwd, cwd) || !found.insert(row.session_id) {
                return Err("会话路径或身份冲突，已停止读取".into());
            }
        }
        cursor = page.next_cursor;
        if cursor.is_none() {
            return Ok(found);
        }
    }
    Err("会话分页未结束，已停止读取".into())
}

fn stop_job(job: &ProcessTree) -> bool {
    let _ = job.terminate();
    for _ in 0..50 {
        if matches!(job.active(), Ok(0)) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    false
}

impl Host {
    /// Read-only update probe: an active Preview mailbox, an in-flight host
    /// request, a connecting slot or an unreconciled pending/UNKNOWN turn all
    /// stop an update from silently interrupting the Agent.
    pub fn active_tasks(&self) -> Vec<String> {
        let mut tasks = Vec::new();
        match self.inner.try_lock() {
            Ok(inner) => {
                if inner.store_error.is_some() {
                    tasks.push(
                        "Native Preview 持久记录无法核验，需先只读核对；不会自动重发".into(),
                    );
                }
                if !inner.connecting.is_empty() {
                    tasks.push("Preview Agent 正在连接".into());
                }
                let locked_agents: BTreeSet<&str> = inner
                    .book
                    .sessions
                    .iter()
                    .filter(|session| session_locked(session))
                    .map(|session| session.agent.as_str())
                    .collect();
                for agent in locked_agents {
                    let label = PreviewAgent::from_key(agent)
                        .map(PreviewAgent::label)
                        .unwrap_or(agent);
                    tasks.push(format!("{label} 有未确认完成的任务"));
                }
            }
            Err(_) => tasks.push("Preview 正在处理请求".into()),
        }
        match self.active.try_lock() {
            Ok(slot) if slot.is_some() => tasks.push("Preview Agent 任务正在运行".into()),
            Err(_) => tasks.push("Preview 任务状态正在检查".into()),
            _ => {}
        }
        tasks
    }

    pub fn new(root: PathBuf) -> Self {
        let book_path = root.join("preview.json");
        let (book, store_error) = match load_book(&book_path) {
            Ok(book) => (book, None),
            Err(error) => (Book::default(), Some(error)),
        };
        Self {
            root,
            book_path,
            inner: Mutex::new(Inner {
                book,
                store_error,
                connections: BTreeMap::new(),
                quota: BTreeMap::new(),
                connecting: BTreeSet::new(),
                auto_start_done: false,
                auto_reconnect_used: BTreeMap::new(),
                manual_disconnect: BTreeSet::new(),
                last_error: BTreeMap::new(),
                closed: false,
                start_attempts: BTreeMap::new(),
            }),
            active: Mutex::new(None),
            auth_host: None,
            no_provider: crate::provider_stats::no_provider_mode(),
            #[cfg(test)]
            test_peer: None,
            #[cfg(test)]
            no_provider_override: None,
            #[cfg(test)]
            minimax_ttl_override: None,
            #[cfg(test)]
            prompt_wait_override: None,
            #[cfg(test)]
            persist_hook: None,
        }
    }

    fn persist_book(&self, book: &Book) -> Result<(), PersistError> {
        #[cfg(test)]
        if let Some(hook) = &self.persist_hook {
            return hook(&self.book_path, book);
        }
        persist_book(&self.book_path, book)
    }

    #[cfg(test)]
    fn with_persist_hook(
        mut self,
        hook: impl Fn(&Path, &Book) -> Result<(), PersistError> + Send + Sync + 'static,
    ) -> Self {
        self.persist_hook = Some(std::sync::Arc::new(hook));
        self
    }

    pub fn with_auth_host(mut self, auth_host: crate::agent_auth::Host) -> Self {
        self.auth_host = Some(auth_host);
        self
    }

    fn minimax_evidence_ttl(&self) -> Duration {
        #[cfg(test)]
        if let Some(ttl) = self.minimax_ttl_override {
            return ttl;
        }
        MINIMAX_EVIDENCE_TTL
    }

    fn prompt_wait(&self, agent: PreviewAgent) -> Duration {
        #[cfg(test)]
        if let Some(wait) = self.prompt_wait_override {
            return wait;
        }
        if agent == PreviewAgent::MiniMaxCode { MINIMAX_PROMPT_WAIT } else { PROMPT_WAIT }
    }

    fn verify_minimax_billing_source(&self) -> Result<String, String> {
        let auth_host = self
            .auth_host
            .as_ref()
            .ok_or_else(|| "MiniMax Code 计费来源尚未核验，已阻止操作且不会切换到付费 API".to_string())?;
        let record = auth_host
            .auth_record(crate::agent_auth::AuthAgent::MiniMaxCode)
            .ok_or_else(|| "MiniMax Code 授权记录缺失，已阻止操作".to_string())?;
        if record.status != "signedIn" {
            return Err("MiniMax Code 尚未确认登录状态，已阻止操作且不会切换到付费 API".into());
        }
        if record.billing_source != "subscription" {
            return Err("MiniMax Code 计费来源不是已确认的订阅套餐，已阻止操作且不会切到按量付费 API".into());
        }
        let checked_at = record
            .checked_at
            .ok_or_else(|| "MiniMax Code 计费来源缺少核验时间，已阻止操作".to_string())?;
        let now = now_secs();
        let ttl_secs = self.minimax_evidence_ttl().as_secs();
        if checked_at > now.saturating_add(60) || now.saturating_sub(checked_at) > ttl_secs {
            return Err("MiniMax Code 计费来源证据已过期，请刷新授权状态后再试".into());
        }
        Ok(record.billing_source)
    }

    #[cfg(test)]
    fn with_minimax_ttl_for_test(mut self, ttl: Duration) -> Self {
        self.minimax_ttl_override = Some(ttl);
        self
    }

    #[cfg(test)]
    fn with_prompt_wait_for_test(mut self, wait: Duration) -> Self {
        self.prompt_wait_override = Some(wait);
        self
    }

    #[cfg(test)]
    fn expire_minimax_proof_for_test(&self, id: &str, age: Duration) {
        let mut inner = self.inner.lock().unwrap();
        let sid = inner
            .book
            .sessions
            .iter()
            .find(|s| s.agent == "minimax-code" && s.id == id)
            .and_then(|s| s.native_session_id.clone())
            .expect("minimax session native id");
        if let Some(conn) = inner.connections.get_mut("minimax-code") {
            if let Some(proof) = conn.minimax_proofs.get_mut(&sid) {
                proof.verified_at = std::time::Instant::now()
                    .checked_sub(age)
                    .unwrap_or_else(std::time::Instant::now);
            }
        }
    }

    #[cfg(test)]
    fn with_no_provider(mut self, value: bool) -> Self {
        self.no_provider_override = Some(value);
        self
    }

    fn is_no_provider_mode(&self) -> bool {
        #[cfg(test)]
        if let Some(value) = self.no_provider_override {
            return value;
        }
        self.no_provider
    }

    /// The isolation proof covers the shipped launch configuration for one
    /// verified CLI identity. It is never a constant and never an environment
    /// variable: `LIBRAVION_AGY_ISOLATION_PROVEN` cannot grant or withdraw it,
    /// and a changed argv withdraws it. The connected CLI must additionally
    /// report the verified identity before a session may be opened.
    fn agy_isolation_proven(&self) -> bool {
        let (gemini, _) = self.agy_isolated_dirs();
        agy_launch_args_is_traced(&gemini)
    }

    #[cfg(test)]
    pub(crate) fn with_test_peer(mut self, node: PathBuf, script: PathBuf, scenario: &str) -> Self {
        self.test_peer = Some(TestPeer {
            node,
            script,
            env: vec![("LIBRAVION_PREVIEW_SCENARIO".into(), scenario.into())],
        });
        self
    }

    fn workspace(&self, agent: PreviewAgent) -> PathBuf {
        self.root.join("workspaces").join(agent.key())
    }

    /// Libravion-owned isolated AGY home: <root>/antigravity-home/gemini with
    /// app data at <gemini>/antigravity-acp (official --gemini-dir / --app-data-dir).
    fn agy_isolated_dirs(&self) -> (PathBuf, PathBuf) {
        let gemini = self.root.join("antigravity-home").join("gemini");
        let app_data = gemini.join(AGY_APP_DATA_DIR);
        (gemini, app_data)
    }

    fn agy_safety_check(&self) -> Result<(), String> {
        // AGY may also read workspace-level hook files from the working
        // directory or an ancestor; reject any non-empty .agents/hooks.json.
        for ancestor in self.workspace(PreviewAgent::Antigravity).ancestors() {
            let candidate = ancestor.join(".agents").join("hooks.json");
            if let Ok(meta) = std::fs::metadata(&candidate) {
                if meta.len() > 2 {
                    return Err(format!("AGY 工作目录祖先存在非空 .agents/hooks.json：{}；已独立阻断 AGY", candidate.display()));
                }
            }
        }
        let (gemini, _) = self.agy_isolated_dirs();
        assert_no_reparse_chain(&self.root, &gemini)?;
        if gemini.exists() {
            if !gemini.is_dir() {
                return Err("隔离 AGY gemini 路径不是目录".into());
            }
            let config = gemini.join("config");
            if config.exists() {
                assert_no_reparse_chain(&self.root, &config)?;
                audit_agy_isolated_home(&gemini)?;
            }
        }
        Ok(())
    }

    fn mcode_safety_check(&self) -> Result<(), String> {
        if mcode_command_path().is_none() {
            return Err("未找到可用的 MiniMax Code CLI（%LOCALAPPDATA%\\MiniMaxCode\\cli）".into());
        }
        let ws = self.workspace(PreviewAgent::MiniMaxCode);
        assert_no_reparse_chain(&self.root, &ws)?;
        if let Some(home) = std::env::var_os("USERPROFILE") {
            audit_minimax_user_home(&PathBuf::from(home).join(".minimax"))?;
        }
        Ok(())
    }

    fn agent_safe_to_start(&self, agent: PreviewAgent) -> Result<(), String> {
        #[cfg(test)]
        if self.test_peer.is_some() {
            return Ok(());
        }
        match agent {
            PreviewAgent::Dsh => {
                let probe = dsh_install();
                dsh_launch(&probe)
                    .map(|_| ())
                    .ok_or_else(|| "未找到可用的官方 DSH 安装 / ACP CLI".to_string())
            }
            PreviewAgent::Antigravity => {
                if agy_command_path().is_none() {
                    return Err("未找到可用的 Antigravity CLI（%LOCALAPPDATA%\\agy\\bin\\agy.exe）".into());
                }
                self.agy_safety_check()
            }
            PreviewAgent::MiniMaxCode => self.mcode_safety_check(),
            PreviewAgent::CursorAgent => {
                let probe = cursor_install_probe();
                if probe.standalone_cli.is_some() {
                    Ok(())
                } else {
                    Err(probe.blocked_reason.unwrap_or_else(|| "未发现 Cursor / Grok Build 独立命令行运行时".into()))
                }
            }
        }
    }

    fn agy_isolation_view(&self) -> Value {
        let (gemini, app_data) = self.agy_isolated_dirs();
        let proven = self.agy_isolation_proven();
        let jetski_path = app_data.join("jetski_state.pbtxt");
        let contention = state_file_contended(&jetski_path);
        let blocked = if agy_command_path().is_none() {
            Some("未找到可用的 Antigravity CLI（%LOCALAPPDATA%\\agy\\bin\\agy.exe）".to_string())
        } else {
            self.agy_safety_check().err()
        };
        json!({
            "mode": "official-gemini-dir",
            "geminiDir": gemini.to_string_lossy(),
            "appDataDir": AGY_APP_DATA_DIR,
            "includeDefaultCustomizations": false,
            "geminiHomeSet": false,
            "safe": blocked.is_none(),
            "proven": proven,
            "verifiedCliVersion": AGY_VERIFIED_CLI_VERSION,
            "quotaAllowed": false,
            "stateFileContention": contention,
            "stateFileNote": if contention {
                "检测到隔离目录内的 jetski_state.pbtxt 正被其他进程占用；请关闭重复实例后重试。"
            } else {
                "隔离状态文件位于 Libravion 专属 antigravity-acp 目录，未与用户全局目录混用。"
            },
            "blockedReason": blocked,
            "globalHooksPresent": user_global_agy_hooks_present(),
            "note": "官方 --gemini-dir/--app-data-dir/--include-default-customizations=false，且不设置 GEMINI_HOME。2026-12-18 进程打开追踪：一次完整 prompt 未打开用户 hooks/plugins/MCP/skills/rules/config.json。agy usage 与 agy login --status 均无隔离参数，实机会打开用户目录配置，因此保持阻断。",
        })
    }

    fn build_command(&self, agent: PreviewAgent, workspace: &Path) -> Result<Command, String> {
        #[cfg(test)]
        if let Some(peer) = &self.test_peer {
            let mut command = Command::new(&peer.node);
            command.arg(&peer.script).arg(agent.key());
            let mut env = preview_env(agent);
            for (key, value) in &peer.env {
                env.retain(|(existing, _)| !existing.to_string_lossy().eq_ignore_ascii_case(key));
                env.push((key.into(), value.into()));
            }
            command.current_dir(workspace).env_clear().envs(env);
            return Ok(command);
        }
        match agent {
            PreviewAgent::Dsh => {
                let probe = dsh_install();
                let (program, args) = dsh_launch(&probe)
                    .ok_or("未找到可用的 DSH 官方安装（DeepSeek Harness.exe / ACP CLI）；未启动")?;
                let mut command = Command::new(program);
                command.args(args);
                command.current_dir(workspace).env_clear().envs(preview_env(agent));
                Ok(command)
            }
            PreviewAgent::Antigravity => {
                let program = agy_command_path()
                    .ok_or("未找到可用的 Antigravity CLI（%LOCALAPPDATA%\\agy\\bin\\agy.exe）；未启动")?;
                self.agy_safety_check()?;
                let (gemini, app_data) = self.agy_isolated_dirs();
                std::fs::create_dir_all(&gemini).map_err(|e| format!("无法创建隔离 AGY home：{e}"))?;
                std::fs::create_dir_all(&app_data).map_err(|e| format!("无法创建隔离 AGY app-data：{e}"))?;
                let mut command = Command::new(program);
                command.args(agy_launch_args(&gemini));
                let env = preview_env(agent);
                command.current_dir(workspace).env_clear().envs(env);
                Ok(command)
            }
            PreviewAgent::MiniMaxCode => {
                let (node_bin, cli_js) = mcode_command_path()
                    .ok_or("未找到可用的 MiniMax Code CLI（%LOCALAPPDATA%\\MiniMaxCode\\cli）；未启动")?;
                let mut command = Command::new(node_bin);
                command.arg(cli_js).arg("acp");
                command.current_dir(workspace).env_clear().envs(preview_env(agent));
                Ok(command)
            }
            PreviewAgent::CursorAgent => {
                let probe = cursor_install_probe();
                let cli = probe.standalone_cli.ok_or_else(|| {
                    probe.blocked_reason.unwrap_or_else(|| "未发现 Cursor / Grok Build 独立命令行运行时；未启动".into())
                })?;
                let args = probe.cli_kind.unwrap_or(CursorCliKind::CursorAgent).acp_args();
                let mut command = Command::new(cli);
                command.args(args);
                command.current_dir(workspace).env_clear().envs(preview_env(agent));
                Ok(command)
            }
        }
    }

    pub fn close(&self) -> bool {
        let Ok(mut inner) = self.inner.try_lock() else {
            return false;
        };
        if inner.closed {
            return true;
        }
        // A connection attempt in flight is part of the ownership state. While
        // any `connecting` slot exists we refuse to finish closing (the main
        // CloseRequested handler prevents teardown), so the attempt can never
        // register a connection into an already-closing window. Once it settles
        // a later close drains the registered connection. Only after all
        // connections and connecting slots are clear do we latch `closed`; every
        // later connect / autoStart / status reconnect sees that latch.
        if !inner.connecting.is_empty() {
            return false;
        }
        let keys: Vec<String> = inner.connections.keys().cloned().collect();
        for key in keys {
            if let Some(mut conn) = inner.connections.remove(&key) {
                conn.client.shutdown();
                if !stop_job(&conn.job) {
                    inner.connections.insert(key, conn);
                    return false;
                }
            }
        }
        inner.closed = true;
        true
    }

    // A rejected invoke alone never proves non-delivery. Registration is
    // synchronous here, even if the WebView never receives its channel event.
    pub fn handle_ipc(&self, request: Request, mut emit: impl FnMut(Value)) -> Result<Value, String> {
        let identity = match &request {
            Request::Send { agent, id, request, .. } =>
                Some(json!({"notSent": {"agent":agent, "id":id, "request":request}})),
            _ => None,
        };
        let mut not_sent = true;
        let result = self.handle(request, |event| {
            not_sent = event["kind"] == "notSent";
            emit(event);
        });
        match (result, identity.filter(|_| not_sent)) {
            (Err(error), Some(mut receipt)) => {
                receipt["reason"] = json!(error);
                Ok(receipt)
            }
            (result, _) => result,
        }
    }

    pub fn handle(&self, request: Request, mut emit: impl FnMut(Value)) -> Result<Value, String> {
        if let Request::Cancel { agent, id, request } = request {
            let mut slot = self.active.lock().map_err(|_| UNKNOWN)?;
            let active = slot
                .as_mut()
                .filter(|a| a.agent == agent.key() && a.id == id && a.request == request && !a.cancel)
                .ok_or("没有匹配的可取消 Preview 请求")?;
            active.cancel = true;
            return Ok(json!({"queued": true, "stopConfirmed": false}));
        }
        match request {
            Request::Connect { agent } => {
                self.connect_agent(agent, true)?;
                self.snapshot_current()
            }
            Request::AutoStart {} => {
                self.auto_start();
                self.snapshot_current()
            }
            Request::Status {} => {
                // Job active-process counts can drop between the reap check and
                // the snapshot on Windows. A second pass sees a process that
                // exited in that window and still honors the UNKNOWN lock.
                for _ in 0..2 {
                    let retries = {
                        let mut inner = self.inner.lock().map_err(|_| "Native Preview 状态已锁定".to_string())?;
                        if inner.closed {
                            Vec::new()
                        } else {
                            self.detect_lost_connections(&mut inner)
                        }
                    };
                    for agent in retries {
                        let _ = self.connect_agent(agent, false);
                    }
                }
                self.snapshot_current()
            }
            lifecycle @ Request::SessionLifecycle { .. } => self.change_session(lifecycle),
            other => {
                let mut inner = self.inner.lock().map_err(|_| "Native Preview 状态已锁定".to_string())?;
                if inner.closed {
                    return Err("工作台已关闭，拒绝新的 Native Preview 操作".into());
                }
                // A stale WebView must not bypass archive by invoking an older IPC op.
                if let Request::Resume { agent, id } | Request::Select { agent, id, .. }
                    | Request::RecheckConfig { agent, id } | Request::Send { agent, id, .. }
                    | Request::Reconcile { agent, id, .. } = &other
                {
                    if inner.book.sessions.iter().any(|s| s.agent == agent.key() &&
                        s.id == *id && s.lifecycle().archived) {
                        return Err("会话已归档，请先从归档中恢复。".into());
                    }
                }
                match other {
                    Request::Disconnect { agent } => self.disconnect(&mut inner, agent)?,
                    Request::New { agent } => {
                        let id = self.new_session(&mut inner, agent, None)?;
                        let mut snapshot = self.snapshot(&inner);
                        snapshot["createdSessionId"] = json!(id);
                        return Ok(snapshot);
                    }
                    Request::NewInProject { agent, project_id } => {
                        let id = self.new_session(&mut inner, agent, Some(project_id))?;
                        let mut snapshot = self.snapshot(&inner);
                        snapshot["createdSessionId"] = json!(id);
                        return Ok(snapshot);
                    }
                    Request::List { agent } => self.refresh_presence(&mut inner, agent)?,
                    Request::Resume { agent, id } => self.resume(&mut inner, agent, &id)?,
                    Request::Select { agent, id, key, value } => self.select(&mut inner, agent, &id, &key, &value)?,
                    Request::RecheckConfig { agent, id } => self.recheck_config(&mut inner, agent, &id)?,
                    Request::Send { agent, id, request, text, selection } => self.send(&mut inner, agent, &id, &request, &text, &selection, &mut emit)?,
                    Request::Reconcile { agent, id, request } => self.reconcile(&mut inner, agent, &id, &request)?,
                    Request::Quota { agent } => self.read_quota(&mut inner, agent)?,
                    Request::SessionLifecycle { .. } | Request::Cancel { .. } | Request::Connect { .. }
                    | Request::AutoStart {} | Request::Status {} => unreachable!(),
                }
                Ok(self.snapshot(&inner))
            }
        }
    }

    fn snapshot_current(&self) -> Result<Value, String> {
        let inner = self.inner.lock().map_err(|_| "Native Preview 状态已锁定".to_string())?;
        Ok(self.snapshot(&inner))
    }

    fn connect_agent(&self, agent: PreviewAgent, manual: bool) -> Result<(), String> {
        let key = agent.key().to_string();
        {
            let mut inner = self.inner.lock().map_err(|_| "Native Preview 状态已锁定".to_string())?;
            if inner.closed {
                return Err("工作台已关闭，拒绝建立新的 Preview 连接".into());
            }
            if self.is_no_provider_mode() {
                let message = "无 Provider GUI 测试模式已禁用 Agent 启动（LIBRAVION_GUI_NO_PROVIDER=1）".to_string();
                inner.last_error.insert(key, message.clone());
                return Err(message);
            }
            if inner.connecting.contains(&key) {
                return Err("该 Agent 正在连接".into());
            }
            if inner.connections.contains_key(&key) {
                return Err("该 Agent 已有 Preview 连接，禁止重复启动".into());
            }
            if let Some(error) = &inner.store_error {
                return Err(format!("本地 Preview 记录不可用，已保留原文件：{error}"));
            }
            if manual {
                inner.manual_disconnect.remove(&key);
                inner.auto_reconnect_used.insert(key.clone(), false);
            }
            inner.connecting.insert(key.clone());
            inner.last_error.remove(&key);
        }
        let result = self.open_connection(agent, manual);
        let mut inner = self.inner.lock().map_err(|_| "Native Preview 状态已锁定".to_string())?;
        inner.connecting.remove(&key);
        if inner.closed {
            drop(inner);
            if let Ok(mut conn) = result {
                conn.client.shutdown();
                let _ = stop_job(&conn.job);
            }
            return Err("工作台已关闭，连接已取消并释放".into());
        }
        match result {
            Ok(conn) => {
                inner.connections.insert(key.clone(), conn);
                inner.last_error.remove(&key);
                Ok(())
            }
            Err(error) => {
                inner.last_error.insert(key, error.clone());
                Err(error)
            }
        }
    }

    fn open_connection(&self, agent: PreviewAgent, lazy_minimax_probe: bool) -> Result<Connection, String> {
        self.agent_safe_to_start(agent)?;
        let key = agent.key().to_string();
        let workspace = self.workspace(agent);
        std::fs::create_dir_all(&workspace).map_err(|e| format!("无法创建 Preview 工作目录：{e}"))?;
        let cwd = workspace.to_string_lossy().into_owned();
        let is_test_peer = {
            #[cfg(test)]
            { self.test_peer.is_some() }
            #[cfg(not(test))]
            { false }
        };
        let agy_lock = if agent == PreviewAgent::Antigravity && !is_test_peer {
            Some(try_acquire_agy_host_lock(&self.root)?)
        } else {
            None
        };
        let mut command = self.build_command(agent, &workspace)?;
        {
            let mut inner = self.inner.lock().map_err(|_| "Native Preview 状态已锁定".to_string())?;
            if inner.closed {
                return Err("工作台已关闭，取消启动 Preview 进程".into());
            }
            *inner.start_attempts.entry(key.clone()).or_insert(0) += 1;
        }
        crate::provider_stats::note_preview_start(&key);
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(all(test, not(windows)))]
        let spawned = if is_test_peer {
            ProcessTree::spawn_fixture(&mut command)
        } else {
            ProcessTree::spawn(&mut command, |_, _| false)
        };
        #[cfg(any(not(test), windows))]
        let spawned = ProcessTree::spawn(&mut command, |_host, _root| {
            #[cfg(test)]
            {
                true
            }
            #[cfg(not(test))]
            {
                _host.rid == _root.rid && _root.integrity != IntegrityLevel::Unknown
            }
        });
        let (child, job) = spawned.map_err(|_| "进程启动或 Windows Job 初始化失败（需同一普通用户上下文）".to_string())?;
        let io = match StdioAcpTransport::attach(child, false) {
            Ok(io) => io,
            Err(_) => {
                let _ = stop_job(&job);
                return Err("ACP 管道无法建立".into());
            }
        };
        let transport = PreviewTransport::wrap(agent, io);
        let runtime_id = format!("{}-{}", key, transport.stream_id().to_owned());
        let mut client = AcpClient::new_for_runtime(&runtime_id, transport);
        let hello = match client.initialize(WAIT) {
            Ok(hello) => hello,
            Err(error) => {
                client.shutdown();
                let _ = stop_job(&job);
                return Err(format!("ACP 初始化失败：{}", protocol(error)));
            }
        };
        let caps_ok = if agent == PreviewAgent::CursorAgent {
            hello.protocol_version == 1 && hello.session_list
        } else {
            hello.protocol_version == 1 && hello.session_list && hello.session_resume
        };
        if !caps_ok {
            client.shutdown();
            let _ = stop_job(&job);
            return Err("该 Agent 未声明 ACP protocolVersion=1 及所需会话能力；Preview 未建立".into());
        }
        // The isolation proof is bound to the verified CLI identity. Another
        // Antigravity CLI is not covered by the 2026-12-18 trace, so the
        // connection is refused instead of being trusted.
        if agent == PreviewAgent::Antigravity && !agy_cli_identity_is_verified(&hello) {
            client.shutdown();
            let _ = stop_job(&job);
            return Err(format!(
                "该 Antigravity CLI 版本（{}）未经过隔离验证；未建立连接",
                hello.agent_version.trim()
            ));
        }
        let present = match list_native(&mut client, &cwd) {
            Ok(present) => present,
            Err(error) => {
                client.shutdown();
                let _ = stop_job(&job);
                return Err(error);
            }
        };
        // For MiniMax Code in real runtime mode, lazily refresh the native OAuth
        // probe only on manual connect (never during auto_start's thread::scope,
        // so slow `mcode provider list --json` does not stall DSH/AGY readiness).
        if agent == PreviewAgent::MiniMaxCode && !is_test_peer && lazy_minimax_probe {
            if let Some(auth_host) = &self.auth_host {
                let _ = auth_host.ensure_minimax_probe(self.minimax_evidence_ttl());
            }
        }
        // Zero-inference catalog probe (Scheme A): discover available models &
        // thinking effort immediately on connect and confirm native keychain auth
        // without leaving a stray session open or persisting anything.
        let (catalog, auth_state) = self.probe_connection_catalog(agent, &mut client, &hello, &cwd);
        Ok(Connection {
            client,
            job,
            agy_lock,
            hello,
            catalog,
            auth_state,
            runtime_id,
            cwd,
            present,
            open: BTreeSet::new(),
            minimax_proofs: BTreeMap::new(),
            blocked: false,
            block_reason: None,
        })
    }

    fn probe_connection_catalog(
        &self,
        agent: PreviewAgent,
        client: &mut AcpClient<PreviewTransport>,
        hello: &AcpInitialize,
        cwd: &str,
    ) -> (Option<AcpConfigCatalog>, PreviewAuthState) {
        if !hello.session_close {
            return (None, PreviewAuthState::Unknown);
        }
        if agent == PreviewAgent::MiniMaxCode {
            match self.verify_minimax_billing_source() {
                Ok(_) => {}
                Err(_) => {
                    let needs_login = self
                        .auth_host
                        .as_ref()
                        .and_then(|ah| ah.auth_record(crate::agent_auth::AuthAgent::MiniMaxCode))
                        .is_some_and(|r| r.status == "signedOut" || r.billing_source == "payg_api");
                    return (
                        None,
                        if needs_login {
                            PreviewAuthState::NeedsLogin
                        } else {
                            PreviewAuthState::Unknown
                        },
                    );
                }
            }
        }
        let (probe_sid, probed_catalog, probe_auth) = match client.new_session_raw(cwd, WAIT) {
            Ok((open, raw_options)) => {
                let sid = open.session_id.clone();
                if agent == PreviewAgent::MiniMaxCode {
                    let final_raw = match inspect_minimax_permission_mode(&raw_options) {
                        PermissionEvidence::DefaultConfirmed => Ok(raw_options),
                        PermissionEvidence::NonDefault(_) => client
                            .set_raw_config_option(&sid, "permissionMode", "default", WAIT)
                            .map(|resp| resp.get("configOptions").cloned().unwrap_or(Value::Null))
                            .map_err(|_| ()),
                        PermissionEvidence::Missing | PermissionEvidence::Unknown(_) => Err(()),
                    };
                    let result = final_raw
                        .ok()
                        .filter(|raw| inspect_minimax_permission_mode(raw) == PermissionEvidence::DefaultConfirmed)
                        .and_then(|raw| inspect_minimax_model_and_billing(&raw, None).ok())
                        .map(|(filtered, _)| filtered);
                    match result {
                        Some(cat) => (Some(sid), Some(cat), PreviewAuthState::Verified),
                        None => (Some(sid), None, PreviewAuthState::Unknown),
                    }
                } else {
                    (Some(sid), Some(open.config), PreviewAuthState::Verified)
                }
            }
            Err(AcpError::Rpc(code, _)) if (-32001..=-32000).contains(&code) => {
                (None, None, PreviewAuthState::NeedsLogin)
            }
            Err(_) => (None, None, PreviewAuthState::Unknown),
        };
        if let Some(sid) = probe_sid {
            if hello.session_close {
                let _ = client.close_session(&sid, WAIT);
            }
            client.invalidate_session(&sid);
        }
        (probed_catalog, probe_auth)
    }

    /// Open the workbench: initialize every configured, safe-to-start agent once
    /// per Host lifetime. Agents connect concurrently and independently; a failure
    /// is recorded per agent and never automatically retried as a startup loop.
    fn auto_start(&self) {
        let targets: Vec<PreviewAgent> = {
            let Ok(mut inner) = self.inner.lock() else { return };
            if inner.closed {
                return;
            }
            if inner.auto_start_done {
                return;
            }
            inner.auto_start_done = true;
            if inner.store_error.is_some() {
                return;
            }
            // Unified host-side operator/test switch (never a WebView request
            // field): disables auto-start for Codex (Desktop + Registry guard)
            // and for both Preview agents here, so a GUI smoke can prove zero
            // provider starts for Codex, DSH and AGY.
            if self.is_no_provider_mode() {
                for agent in ALL_PREVIEW_AGENTS {
                    inner.last_error.insert(
                        agent.key().to_string(),
                        "无 Provider GUI 测试模式：已禁用自动初始化（LIBRAVION_GUI_NO_PROVIDER=1）".into(),
                    );
                }
                return;
            }
            // Legacy Preview-only operator switch kept for old smoke scripts.
            if std::env::var("LIBRAVION_NATIVE_PREVIEW_AUTOSTART").ok().as_deref() == Some("0") {
                for agent in ALL_PREVIEW_AGENTS {
                    inner.last_error.insert(
                        agent.key().to_string(),
                        "自动初始化已禁用（LIBRAVION_NATIVE_PREVIEW_AUTOSTART=0；操作员/测试开关）".into(),
                    );
                }
                return;
            }
            let mut targets = Vec::new();
            for agent in ALL_PREVIEW_AGENTS {
                let key = agent.key();
                if inner.connections.contains_key(key) || inner.connecting.contains(key) {
                    continue;
                }
                match self.agent_safe_to_start(agent) {
                    Ok(()) => targets.push(agent),
                    Err(reason) => {
                        inner.last_error.insert(key.to_string(), format!("自动初始化未启动：{reason}"));
                    }
                }
            }
            targets
        };
        if targets.len() > 1 {
            std::thread::scope(|scope| {
                for agent in targets {
                    scope.spawn(move || {
                        let _ = self.connect_agent(agent, false);
                    });
                }
            });
        } else if let Some(agent) = targets.first().copied() {
            let _ = self.connect_agent(agent, false);
        }
    }

    /// Only a confirmed dead job (ActiveProcesses == 0) with no unknown/pending
    /// turn and no active prompt is eligible for ONE automatic reconnect. The
    /// old client is dropped first; nothing is resent and sessions stay closed
    /// until the human explicitly resumes them.
    fn detect_lost_connections(&self, inner: &mut Inner) -> Vec<PreviewAgent> {
        if inner.closed {
            return Vec::new();
        }
        let keys: Vec<String> = inner.connections.keys().cloned().collect();
        let mut retries = Vec::new();
        for key in keys {
            let active = match inner.connections.get(&key) {
                Some(conn) => conn.job.active(),
                None => continue,
            };
            match active {
                Ok(0) => {
                    if let Some(mut conn) = inner.connections.remove(&key) {
                        conn.client.shutdown();
                        let _ = stop_job(&conn.job);
                    }
                    let Some(agent) = PreviewAgent::from_key(&key) else { continue };
                    let locked = inner.book.sessions.iter().any(|s| s.agent == key && session_locked(s));
                    let active_turn = self.active.lock().map(|slot| slot.is_some()).unwrap_or(true);
                    let manual = inner.manual_disconnect.contains(&key);
                    let used = inner.auto_reconnect_used.get(&key).copied().unwrap_or(false);
                    if !locked && !active_turn && !manual && !used {
                        inner.auto_reconnect_used.insert(key.clone(), true);
                        retries.push(agent);
                    } else {
                        let reason = if locked {
                            "ACP 本地进程已退出，但存在未决轮次（UNKNOWN 锁）；不自动重连，请人工恢复并只读核对。"
                        } else if active_turn {
                            "ACP 本地进程已退出，但仍有活动轮次；不自动重连。"
                        } else if manual {
                            "已手动断开，不自动重连。"
                        } else {
                            "ACP 本地进程已退出；自动重连已使用一次，请人工恢复。"
                        };
                        inner.last_error.insert(key, reason.to_string());
                    }
                }
                Ok(_) => {}
                Err(_) => {
                    if let Some(conn) = inner.connections.get_mut(&key) {
                        conn.blocked = true;
                        conn.block_reason = Some("无法确认本地 ACP 进程退出状态，未自动重连".into());
                    }
                    inner.last_error.insert(key, "无法确认本地 ACP 进程退出状态，未自动重连".into());
                }
            }
        }
        retries
    }

    fn disconnect(&self, inner: &mut Inner, agent: PreviewAgent) -> Result<(), String> {
        let key = agent.key();
        let mut conn = inner.connections.remove(key).ok_or("该 Agent 尚未连接 Preview")?;
        conn.client.shutdown();
        if !stop_job(&conn.job) {
            inner.connections.insert(key.to_string(), conn);
            return Err("Windows Job 退出状态未知，保留连接所有权，请再次断开".into());
        }
        inner.manual_disconnect.insert(key.to_string());
        inner.last_error.remove(key);
        Ok(())
    }

    fn refresh_presence(&self, inner: &mut Inner, agent: PreviewAgent) -> Result<(), String> {
        let conn = inner.connections.get_mut(agent.key()).ok_or("请先连接 Preview")?;
        if conn.blocked {
            return Err("连接已锁定，请断开并重新连接".into());
        }
        let present = list_native(&mut conn.client, &conn.cwd)?;
        conn.present = present;
        Ok(())
    }

    fn new_session(&self, inner: &mut Inner, agent: PreviewAgent, project_id: Option<i64>) -> Result<String, String> {
        if project_id.is_some_and(|id| id <= 0) { return Err("项目身份无效".into()); }
        let key = agent.key().to_string();
        let is_test_peer = {
            #[cfg(test)]
            { self.test_peer.is_some() }
            #[cfg(not(test))]
            { false }
        };
        let minimax_billing = if agent == PreviewAgent::MiniMaxCode {
            let first = self.verify_minimax_billing_source();
            match first {
                Ok(billing) => Some(billing),
                Err(err) if !is_test_peer => {
                    if let Some(auth_host) = &self.auth_host {
                        let _ = auth_host.ensure_minimax_probe(self.minimax_evidence_ttl());
                        Some(self.verify_minimax_billing_source()?)
                    } else {
                        return Err(err);
                    }
                }
                Err(err) => return Err(err),
            }
        } else {
            None
        };
        let (open, cwd) = {
            let conn = inner.connections.get_mut(&key).ok_or("请先连接 Preview")?;
            if conn.blocked {
                return Err("连接已锁定，请断开并重新连接".into());
            }
            let (mut open, raw_options) = conn.client.new_session_raw(&conn.cwd.clone(), WAIT).map_err(protocol)?;
            if agent == PreviewAgent::MiniMaxCode {
                // MiniMax Code must provide explicit native evidence that
                // permissionMode is locked to "default" (Ask), the active model
                // belongs to the subscription catalog, and billing matches.
                let final_raw = match inspect_minimax_permission_mode(&raw_options) {
                    PermissionEvidence::DefaultConfirmed => raw_options,
                    PermissionEvidence::NonDefault(_) => {
                        let resp = match conn.client.set_raw_config_option(&open.session_id, "permissionMode", "default", WAIT) {
                            Ok(resp) => resp,
                            Err(err) => {
                                conn.client.invalidate_session(&open.session_id);
                                conn.minimax_proofs.remove(&open.session_id);
                                let reason = format!("MiniMax Code 权限模式收紧失败：{}", protocol(err));
                                conn.blocked = true;
                                conn.block_reason = Some(reason.clone());
                                return Err(reason);
                            }
                        };
                        let updated = resp.get("configOptions").cloned().unwrap_or(Value::Null);
                        if inspect_minimax_permission_mode(&updated) != PermissionEvidence::DefaultConfirmed {
                            conn.client.invalidate_session(&open.session_id);
                            conn.minimax_proofs.remove(&open.session_id);
                            let reason = "MiniMax Code 未确认 permissionMode=default，已阻断会话".to_string();
                            conn.blocked = true;
                            conn.block_reason = Some(reason.clone());
                            return Err(reason);
                        }
                        updated
                    }
                    PermissionEvidence::Missing => {
                        conn.client.invalidate_session(&open.session_id);
                        conn.minimax_proofs.remove(&open.session_id);
                        let reason = "MiniMax Code 缺少 permissionMode 原生证据，已阻断会话".to_string();
                        conn.blocked = true;
                        conn.block_reason = Some(reason.clone());
                        return Err(reason);
                    }
                    PermissionEvidence::Unknown(_) => {
                        conn.client.invalidate_session(&open.session_id);
                        conn.minimax_proofs.remove(&open.session_id);
                        let reason = "MiniMax Code 返回未知 permissionMode，已阻断会话".to_string();
                        conn.blocked = true;
                        conn.block_reason = Some(reason.clone());
                        return Err(reason);
                    }
                };
                let (filtered, actual_model) = match inspect_minimax_model_and_billing(&final_raw, None) {
                    Ok(pair) => pair,
                    Err(reason) => {
                        conn.client.invalidate_session(&open.session_id);
                        conn.minimax_proofs.remove(&open.session_id);
                        conn.blocked = true;
                        conn.block_reason = Some(reason.clone());
                        return Err(reason);
                    }
                };
                let billing_source = minimax_billing.clone().unwrap_or_default();
                let proof = MiniMaxSessionProof {
                    permission_default: true,
                    actual_model,
                    actual_effort: filtered.current_effort.clone(),
                    billing_source,
                    verified_at: std::time::Instant::now(),
                };
                open.config = filtered;
                conn.client.replace_session_catalog(&open.session_id, open.config.clone());
                conn.minimax_proofs.insert(open.session_id.clone(), proof);
            }
            (open, conn.cwd.clone())
        };
        let count = inner.book.sessions.iter().filter(|s| s.agent == key).count();
        let mut local_id = format!("{}-s{}", key, count + 1);
        let mut suffix = count + 2;
        while inner.book.sessions.iter().any(|s| s.id == local_id) {
            local_id = format!("{}-s{}", key, suffix);
            suffix += 1;
        }
        let saved_config = open.config.clone();
        let record = SessionRecord {
            id: local_id.clone(),
            agent: key.clone(),
            title: format!("{} 会话 {}", agent.label(), count + 1),
            project_id,
            lifecycle: (inner.book.schema == session_lifecycle::BOOK_SCHEMA).then(Lifecycle::default),
            native_session_id: Some(open.session_id.clone()),
            cwd,
            created_at: now_secs(),
            model: open.config.current_model.clone(),
            effort: open.config.current_effort.clone(),
            config: Some(open.config),
            selection_drift: None,
            turns: Vec::new(),
        };
        let mut next = inner.book.clone();
        next.sessions.push(record);
        if let Err(error) = self.persist_book(&next) {
            if error.is_post_rename() {
                inner.book = next;
                inner.store_error = Some(format!("{WRITE}（文件已替换但目录同步未确认） · {error}"));
            }
            if let Some(conn) = inner.connections.get_mut(&key) {
                conn.blocked = true;
                conn.block_reason = Some(WRITE.into());
            }
            let message = if error.is_post_rename() {
                format!("{WRITE}（文件已替换但目录同步未确认） · {error}")
            } else {
                format!("{WRITE} · {error}")
            };
            return Err(message);
        }
        inner.book = next;
        if let Some(conn) = inner.connections.get_mut(&key) {
            conn.open.insert(open.session_id.clone());
            conn.present.insert(open.session_id);
            conn.catalog = Some(saved_config);
            conn.auth_state = PreviewAuthState::Verified;
        }
        Ok(local_id)
    }

    fn resume(&self, inner: &mut Inner, agent: PreviewAgent, id: &str) -> Result<(), String> {
        let key = agent.key().to_string();
        if let Some(error) = &inner.store_error {
            return Err(format!("本地 Preview 记录不可用，已保留原文件：{error}"));
        }
        let index = inner
            .book
            .sessions
            .iter()
            .position(|s| s.id == id && s.agent == key)
            .ok_or("未找到该 Agent 的 Preview 会话")?;
        if inner.book.sessions[index].selection_drift.is_some() {
            return Err("请先重新核对模型设置，不会使用旧设置恢复会话。".into());
        }
        let (sid, cwd, fallback, locked) = {
            let s = &inner.book.sessions[index];
            (
                s.native_session_id.clone().ok_or("会话没有原生 session ID")?,
                s.cwd.clone(),
                s.config.clone(),
                session_locked(s),
            )
        };
        if locked {
            return Err(format!("{UNKNOWN}；请先只读核对并解除本地锁"));
        }
        let (minimax_billing, saved_model, saved_effort) = if agent == PreviewAgent::MiniMaxCode {
            let billing = self.verify_minimax_billing_source()?;
            let s = &inner.book.sessions[index];
            let model = s
                .model
                .clone()
                .filter(|m| !m.trim().is_empty())
                .ok_or_else(|| "MiniMax Code 历史会话缺少已确认的预期模型，已阻断恢复".to_string())?;
            (Some(billing), Some(model), s.effort.clone())
        } else {
            (None, None, None)
        };
        let listed = {
            let conn = inner.connections.get_mut(&key).ok_or("请先连接 Preview")?;
            if conn.blocked {
                return Err("连接已锁定，请断开并重新连接".into());
            }
            if !conn.hello.session_resume {
                return Err("该 Agent 未声明 session/resume 能力，无法恢复历史会话；请新建会话。".into());
            }
            if conn.open.contains(&sid) {
                return Err("会话已经打开".into());
            }
            list_native(&mut conn.client, &conn.cwd)?
        };
        if !listed.contains(&sid) {
            return Err("原生会话清单不包含该会话，无法恢复".into());
        }
        let config = {
            let conn = inner.connections.get_mut(&key).ok_or("请先连接 Preview")?;
            if agent == PreviewAgent::MiniMaxCode {
                // Resume must return fresh native configOptions (no cached fallback).
                let (_, raw_options) = match conn.client.resume_session_raw(&sid, &cwd, WAIT) {
                    Ok(pair) => pair,
                    Err(error) => {
                        conn.client.invalidate_session(&sid);
                        conn.minimax_proofs.remove(&sid);
                        conn.blocked = true;
                        let reason = format!("MiniMax Code 恢复时未取得有效原生配置：{}", protocol(error));
                        conn.block_reason = Some(reason.clone());
                        return Err(reason);
                    }
                };
                match inspect_minimax_permission_mode(&raw_options) {
                    PermissionEvidence::DefaultConfirmed => {}
                    PermissionEvidence::Missing => {
                        conn.client.invalidate_session(&sid);
                        conn.minimax_proofs.remove(&sid);
                        let reason = "MiniMax Code 恢复时缺少 permissionMode 原生证据，已阻断".to_string();
                        conn.blocked = true;
                        conn.block_reason = Some(reason.clone());
                        return Err(reason);
                    }
                    PermissionEvidence::NonDefault(_) => {
                        conn.client.invalidate_session(&sid);
                        conn.minimax_proofs.remove(&sid);
                        let reason = "MiniMax Code 恢复后 permissionMode 漂移为非 default，已阻断".to_string();
                        conn.blocked = true;
                        conn.block_reason = Some(reason.clone());
                        return Err(reason);
                    }
                    PermissionEvidence::Unknown(_) => {
                        conn.client.invalidate_session(&sid);
                        conn.minimax_proofs.remove(&sid);
                        let reason = "MiniMax Code 恢复时返回未知 permissionMode，已阻断".to_string();
                        conn.blocked = true;
                        conn.block_reason = Some(reason.clone());
                        return Err(reason);
                    }
                }
                let expected_model = saved_model.as_deref();
                let (filtered, actual_model) = match inspect_minimax_model_and_billing(&raw_options, expected_model) {
                    Ok(pair) => pair,
                    Err(reason) => {
                        conn.client.invalidate_session(&sid);
                        conn.minimax_proofs.remove(&sid);
                        conn.blocked = true;
                        conn.block_reason = Some(reason.clone());
                        return Err(reason);
                    }
                };
                if filtered.current_effort != saved_effort {
                    conn.client.invalidate_session(&sid);
                    conn.minimax_proofs.remove(&sid);
                    let reason = "MiniMax Code 恢复后思考强度与预期不一致，已阻断".to_string();
                    conn.blocked = true;
                    conn.block_reason = Some(reason.clone());
                    return Err(reason);
                }
                let billing_source = minimax_billing.clone().unwrap_or_default();
                conn.client.replace_session_catalog(&sid, filtered.clone());
                conn.minimax_proofs.insert(
                    sid.clone(),
                    MiniMaxSessionProof {
                        permission_default: true,
                        actual_model,
                        actual_effort: filtered.current_effort.clone(),
                        billing_source,
                        verified_at: std::time::Instant::now(),
                    },
                );
                filtered
            } else {
                let result = match fallback {
                    Some(catalog) => conn.client.resume_session_with_catalog(&sid, &cwd, WAIT, catalog),
                    None => conn.client.resume_session(&sid, &cwd, WAIT),
                };
                match result {
                    Ok(config) => config,
                    Err(error) => {
                        conn.blocked = true;
                        conn.block_reason = Some(protocol(error.clone()));
                        return Err(protocol(error));
                    }
                }
            }
        };
        let mut next = inner.book.clone();
        next.sessions[index].model = config.current_model.clone();
        next.sessions[index].effort = config.current_effort.clone();
        next.sessions[index].config = Some(config.clone());
        if let Err(error) = self.persist_book(&next) {
            if error.is_post_rename() {
                inner.book = next;
                inner.store_error = Some(format!("{WRITE}（文件已替换但目录同步未确认） · {error}"));
            }
            if let Some(conn) = inner.connections.get_mut(&key) {
                conn.blocked = true;
                conn.block_reason = Some(WRITE.into());
            }
            let message = if error.is_post_rename() {
                format!("{WRITE}（文件已替换但目录同步未确认） · {error}")
            } else {
                format!("{WRITE} · {error}")
            };
            return Err(message);
        }
        inner.book = next;
        if let Some(conn) = inner.connections.get_mut(&key) {
            conn.open.insert(sid.clone());
            conn.present.insert(sid);
        }
        Ok(())
    }

    fn select(&self, inner: &mut Inner, agent: PreviewAgent, id: &str, key: &str, value: &str) -> Result<(), String> {
        if inner.store_error.is_some() {
            return Err("会话记录待核对，无法更改模型设置。".into());
        }
        let agent_key = agent.key().to_string();
        let index = inner
            .book
            .sessions
            .iter()
            .position(|s| s.id == id && s.agent == agent_key)
            .ok_or("未找到该 Agent 的 Preview 会话")?;
        if inner.book.sessions[index].selection_drift.is_some() {
            return Err("请先重新核对模型设置。".into());
        }
        let (sid, locked) = {
            let s = &inner.book.sessions[index];
            (s.native_session_id.clone().ok_or("会话没有原生 session ID")?, session_locked(s))
        };
        if locked {
            return Err(format!("{UNKNOWN}；请先只读核对并解除本地锁"));
        }
        let (expected_minimax_model, is_minimax_model_change) = if agent == PreviewAgent::MiniMaxCode {
            let _ = self.verify_minimax_billing_source()?;
            let session = &inner.book.sessions[index];
            let model_cfg_id = session.config.as_ref().and_then(|c| c.model_config_id.as_deref());
            let changing_model = model_cfg_id == Some(key) || key == "model";
            if changing_model && !value.starts_with("minimax/") {
                return Err("MiniMax Code 仅允许选择订阅模型，已阻止切换到自定义或按量 API 模型".into());
            }
            let expected = if changing_model {
                Some(value.to_string())
            } else {
                session.model.clone()
            };
            (expected, changing_model)
        } else {
            (None, false)
        };
        let config_result = {
            let conn = inner.connections.get_mut(&agent_key).ok_or("请先连接 Preview")?;
            if conn.blocked {
                return Err("连接已锁定，请断开并重新连接".into());
            }
            if !conn.open.contains(&sid) {
                return Err("会话尚未打开，请先新建或恢复会话".into());
            }
            conn.client.set_config_option_for_preview_filtered_raw(
                &sid,
                key,
                value,
                WAIT,
                matches!(
                    agent,
                    PreviewAgent::Antigravity
                        | PreviewAgent::MiniMaxCode
                        | PreviewAgent::CursorAgent
                ),
                |catalog| {
                    if agent == PreviewAgent::MiniMaxCode {
                        filter_minimax_subscription_catalog(catalog)
                    } else {
                        catalog
                    }
                },
            )
        };
        let (config, raw_options) = match config_result {
            Ok(pair) => pair,
            Err(AcpError::SelectionDrift { model, effort }) => {
                if agent == PreviewAgent::MiniMaxCode {
                    if let Some(conn) = inner.connections.get_mut(&agent_key) {
                        conn.minimax_proofs.remove(&sid);
                    }
                }
                let mut next = inner.book.clone();
                next.sessions[index].selection_drift = Some(ExpectedSelection { model, effort });
                if let Err(error) = self.persist_book(&next) {
                    if error.is_post_rename() {
                        inner.book = next;
                        inner.store_error = Some(format!("{WRITE}（文件已替换但目录同步未确认） · {error}"));
                    } else {
                        inner.store_error = Some(format!("{WRITE} · {error}"));
                    }
                    if let Some(conn) = inner.connections.get_mut(&agent_key) {
                        conn.blocked = true;
                        conn.block_reason = Some(WRITE.into());
                    }
                    let message = if error.is_post_rename() {
                        format!("{WRITE}（文件已替换但目录同步未确认） · {error}")
                    } else {
                        format!("{WRITE} · {error}")
                    };
                    return Err(message);
                }
                inner.book = next;
                return Err("模型设置未确认；消息未发出，请先重新核对设置。".into());
            }
            Err(error) => {
                if agent == PreviewAgent::MiniMaxCode {
                    if let Some(conn) = inner.connections.get_mut(&agent_key) {
                        conn.minimax_proofs.remove(&sid);
                    }
                }
                if matches!(error, AcpError::Protocol(_)) {
                    if let Some(conn) = inner.connections.get_mut(&agent_key) {
                        conn.blocked = true;
                        conn.block_reason = Some("模型设置响应异常，请断开后重连。".into());
                    }
                }
                return Err(match error { AcpError::Protocol(message) => message, other => protocol(other) });
            }
        };
        let config = if agent == PreviewAgent::MiniMaxCode {
            let conn = inner.connections.get_mut(&agent_key).ok_or("请先连接 Preview")?;
            if inspect_minimax_permission_mode(&raw_options) != PermissionEvidence::DefaultConfirmed {
                conn.client.invalidate_session(&sid);
                conn.minimax_proofs.remove(&sid);
                let reason = "MiniMax Code 配置变更后未确认 permissionMode=default，已阻断会话".to_string();
                conn.blocked = true;
                conn.block_reason = Some(reason.clone());
                return Err(reason);
            }
            let expected_model = if is_minimax_model_change {
                Some(value)
            } else {
                expected_minimax_model.as_deref()
            };
            let (filtered, actual_model) = match inspect_minimax_model_and_billing(&raw_options, expected_model) {
                Ok(pair) => pair,
                Err(reason) => {
                    conn.client.invalidate_session(&sid);
                    conn.minimax_proofs.remove(&sid);
                    conn.blocked = true;
                    conn.block_reason = Some(reason.clone());
                    return Err(reason);
                }
            };
            let billing_source = match self.verify_minimax_billing_source() {
                Ok(billing) => billing,
                Err(reason) => {
                    conn.client.invalidate_session(&sid);
                    conn.minimax_proofs.remove(&sid);
                    conn.blocked = true;
                    conn.block_reason = Some(reason.clone());
                    return Err(reason);
                }
            };
            conn.client.replace_session_catalog(&sid, filtered.clone());
            conn.minimax_proofs.insert(
                sid.clone(),
                MiniMaxSessionProof {
                    permission_default: true,
                    actual_model,
                    actual_effort: filtered.current_effort.clone(),
                    billing_source,
                    verified_at: std::time::Instant::now(),
                },
            );
            filtered
        } else {
            config
        };
        let mut next = inner.book.clone();
        next.sessions[index].model = config.current_model.clone();
        next.sessions[index].effort = config.current_effort.clone();
        next.sessions[index].config = Some(config);
        if let Err(error) = self.persist_book(&next) {
            if error.is_post_rename() {
                inner.book = next;
                inner.store_error = Some(format!("{WRITE}（文件已替换但目录同步未确认） · {error}"));
            }
            if let Some(conn) = inner.connections.get_mut(&agent_key) {
                conn.blocked = true;
                conn.block_reason = Some(WRITE.into());
            }
            let message = if error.is_post_rename() {
                format!("{WRITE}（文件已替换但目录同步未确认） · {error}")
            } else {
                format!("{WRITE} · {error}")
            };
            return Err(message);
        }
        inner.book = next;
        Ok(())
    }


    fn recheck_config(&self, inner: &mut Inner, agent: PreviewAgent, id: &str) -> Result<(), String> {
        let key = agent.key().to_string();
        if let Some(error) = &inner.store_error {
            return Err(format!("本地 Preview 记录不可用，已保留原文件：{error}"));
        }
        let index = inner.book.sessions.iter().position(|s| s.agent == key && s.id == id)
            .ok_or("未找到对应会话")?;
        let session = &inner.book.sessions[index];
        if session_locked(session) {
            return Err("会话仍有未确认的轮次，请先只读核对该轮次。".into());
        }
        let expected = session.selection_drift.clone().ok_or("此会话没有待核对的模型设置。")?;
        let minimax_billing = if agent == PreviewAgent::MiniMaxCode {
            if !expected.model.starts_with("minimax/") {
                return Err("MiniMax Code 待核对模型不属于订阅模型，已阻断".into());
            }
            Some(self.verify_minimax_billing_source()?)
        } else {
            None
        };
        let sid = session.native_session_id.clone().ok_or("缺少原生会话身份")?;
        let cwd = session.cwd.clone();
        let conn = inner.connections.get_mut(&key).ok_or("请先连接该 Agent。")?;
        if conn.blocked || conn.cwd != cwd || conn.client.pending_unknown(&sid).is_some() {
            return Err("连接、目录或轮次状态未通过核对，未读取设置。".into());
        }
        if !list_native(&mut conn.client, &cwd)?.contains(&sid) {
            return Err("原生会话身份未确认，未读取设置。".into());
        }
        let (config, raw_options) = conn
            .client
            .recheck_preview_config_filtered_raw(
                &sid,
                &cwd,
                &expected.model,
                expected.effort.as_deref(),
                WAIT,
                |catalog| {
                    if agent == PreviewAgent::MiniMaxCode {
                        filter_minimax_subscription_catalog(catalog)
                    } else {
                        catalog
                    }
                },
            )
            .map_err(|_| {
                if agent == PreviewAgent::MiniMaxCode {
                    conn.minimax_proofs.remove(&sid);
                }
                "未收到与所选模型和思考强度一致的新设置；仍未发送消息。".to_string()
            })?;
        let config = if agent == PreviewAgent::MiniMaxCode {
            if inspect_minimax_permission_mode(&raw_options) != PermissionEvidence::DefaultConfirmed {
                conn.client.invalidate_session(&sid);
                conn.minimax_proofs.remove(&sid);
                let reason = "MiniMax Code 重新核对时未确认 permissionMode=default，已阻断".to_string();
                conn.blocked = true;
                conn.block_reason = Some(reason.clone());
                return Err(reason);
            }
            let (filtered, actual_model) = match inspect_minimax_model_and_billing(&raw_options, Some(&expected.model)) {
                Ok(pair) => pair,
                Err(reason) => {
                    conn.client.invalidate_session(&sid);
                    conn.minimax_proofs.remove(&sid);
                    conn.blocked = true;
                    conn.block_reason = Some(reason.clone());
                    return Err(reason);
                }
            };
            conn.client.replace_session_catalog(&sid, filtered.clone());
            conn.minimax_proofs.insert(
                sid.clone(),
                MiniMaxSessionProof {
                    permission_default: true,
                    actual_model,
                    actual_effort: filtered.current_effort.clone(),
                    billing_source: minimax_billing.unwrap_or_default(),
                    verified_at: std::time::Instant::now(),
                },
            );
            filtered
        } else {
            config
        };
        let mut next = inner.book.clone();
        let session = &mut next.sessions[index];
        session.selection_drift = None;
        session.model = config.current_model.clone();
        session.effort = config.current_effort.clone();
        session.config = Some(config);
        if let Err(error) = self.persist_book(&next) {
            if error.is_post_rename() {
                inner.book = next;
                inner.store_error = Some(format!("{WRITE}（文件已替换但目录同步未确认） · {error}"));
            }
            conn.blocked = true;
            conn.block_reason = Some(WRITE.into());
            let message = if error.is_post_rename() {
                format!("{WRITE}（文件已替换但目录同步未确认） · {error}")
            } else {
                format!("{WRITE} · {error}")
            };
            return Err(message);
        }
        inner.book = next;
        conn.open.insert(sid.clone());
        conn.present.insert(sid);
        Ok(())
    }
    // Only observe the original response. Listing a native session, even on
    // the same transport, says nothing about the result of this request.
    fn reconcile(&self, inner: &mut Inner, agent: PreviewAgent, id: &str, request: &str) -> Result<(), String> {
        let index = inner.book.sessions.iter()
            .position(|s| s.agent == agent.key() && s.id == id).ok_or(UNKNOWN)?;
        let session = &inner.book.sessions[index];
        let sid = session.native_session_id.as_deref().ok_or(UNKNOWN)?;
        let turn = session.turns.last().filter(|t| t.request == request).ok_or(UNKNOWN)?;
        if matches!(
            PreviewTurnState::parse(&turn.state),
            Some(PreviewTurnState::Completed | PreviewTurnState::NotSent)
        ) {
            // Lost IPC response. Require the committed record on disk too.
            let stored = load_book(&self.book_path)?;
            let saved = stored.sessions.get(index).ok_or(UNKNOWN)?;
            if serde_json::to_value(saved).map_err(|_| UNKNOWN)? !=
                serde_json::to_value(session).map_err(|_| UNKNOWN)? {
                return Err(UNKNOWN.into());
            }
            return Ok(());
        }
        let conn = inner.connections.get_mut(agent.key()).ok_or(UNKNOWN)?;
        if conn.blocked || !conn.client.pending_unknown(sid).is_some_and(|u| u.request_id == request) {
            return Err(UNKNOWN.into());
        }
        let outcome = conn.client.poll_unknown_turn(sid, Duration::from_millis(150))
            .map_err(protocol)?.ok_or(UNKNOWN)?;
        if outcome.runtime_id != conn.client.runtime_id() || outcome.session_id != sid ||
            outcome.request_id != request {
            return Err(UNKNOWN.into());
        }
        let mut next = inner.book.clone();
        let resolved = next.sessions[index].turns.last_mut().ok_or(UNKNOWN)?;
        resolved.state = PreviewTurnState::Completed.as_str().into();
        resolved.outcome = Some(outcome);
        resolved.reconciled = true;
        if let Err(error) = self.persist_book(&next) {
            if error.is_post_rename() {
                inner.book = next;
                inner.store_error = Some(format!("{WRITE}（对账结果已写入磁盘但目录同步未确认） · {error}"));
                if let Some(conn) = inner.connections.get_mut(agent.key()) {
                    conn.blocked = true;
                    conn.block_reason = Some(WRITE.into());
                }
            }
            let message = if error.is_post_rename() {
                format!("{WRITE}（文件已替换但目录同步未确认） · {error}")
            } else {
                format!("{WRITE} · {error}")
            };
            return Err(message);
        }
        inner.book = next;
        Ok(())
    }

    fn send(
        &self,
        inner: &mut Inner,
        agent: PreviewAgent,
        id: &str,
        request: &str,
        text: &str,
        selection: &ExpectedSelection,
        emit: &mut dyn FnMut(Value),
    ) -> Result<(), String> {
        let key = agent.key().to_string();
        if let Some(error) = &inner.store_error {
            return Err(format!("本地 Preview 记录不可用，已保留原文件：{error}"));
        }
        let index = inner
            .book
            .sessions
            .iter()
            .position(|s| s.id == id && s.agent == key)
            .ok_or("未找到该 Agent 的 Preview 会话")?;
        {
            let session = &inner.book.sessions[index];
            if session.selection_drift.is_some() {
                return Err("模型设置待重新核对，消息未发出。".into());
            }
            if session_locked(session) {
                return Err(format!("{UNKNOWN}；请先只读核对并解除本地锁"));
            }
            let sid = session.native_session_id.clone().ok_or("会话没有原生 session ID")?;
            let conn = inner.connections.get(&key).ok_or("请先连接 Preview")?;
            if conn.blocked {
                return Err("连接已锁定，请断开并重新连接".into());
            }
            if !conn.open.contains(&sid) {
                return Err("会话尚未打开，请先新建或恢复会话".into());
            }
            let binding = conn.client.session(&sid).ok_or("会话尚未在 ACP 客户端中绑定")?;
            if binding.lifecycle != AcpSessionLifecycle::Active
                || binding.unknown_turn.is_some()
                || binding.config.is_none()
            {
                return Err("会话状态不可发送，请核对会话清单".into());
            }
        }
        if !inner.connections.get(&key)
            .and_then(|conn| inner.book.sessions[index].native_session_id.as_deref()
                .and_then(|sid| conn.client.session(sid)))
            .is_some_and(|binding| !selection.model.is_empty()
                && binding.selected_model == selection.model
                && binding.selected_effort == selection.effort)
        {
            return Err("模型或思考强度已变化，消息未发出。请核对后再发送。".into());
        }
        if agent == PreviewAgent::MiniMaxCode {
            let live_billing = self.verify_minimax_billing_source()?;
            let sid = inner.book.sessions[index]
                .native_session_id
                .clone()
                .ok_or("会话没有原生 session ID")?;
            let session_model = inner.book.sessions[index].model.clone();
            let ttl = self.minimax_evidence_ttl();
            let conn = inner.connections.get_mut(&key).ok_or("请先连接 Preview")?;
            match conn.client.transport_mut().drain_unsolicited_frames() {
                Ok(frames) => {
                    if frames.iter().any(is_drift_or_permission_frame) {
                        conn.minimax_proofs.remove(&sid);
                        let reason = "MiniMax Code 会话权限或模型配置发生漂移，已阻止发送且保留草稿".to_string();
                        conn.blocked = true;
                        conn.block_reason = Some(reason.clone());
                        return Err(reason);
                    }
                }
                Err(_) => {
                    conn.minimax_proofs.remove(&sid);
                    let reason = "MiniMax Code 连接状态已中断，无法确认权限与模型，已阻止发送".to_string();
                    conn.blocked = true;
                    conn.block_reason = Some(reason.clone());
                    return Err(reason);
                }
            }
            let proof = conn.minimax_proofs.get(&sid).ok_or_else(|| {
                "MiniMax Code 缺少当前会话的权限与模型原生证据，已阻止发送且保留草稿".to_string()
            })?;
            if !proof.permission_default {
                return Err("MiniMax Code 权限模式未确认为 default，已阻止发送且保留草稿".into());
            }
            if proof.verified_at.elapsed() > ttl {
                return Err("MiniMax Code 当前会话的权限与模型证据已过期，已阻止发送且保留草稿".into());
            }
            if proof.billing_source != "subscription" || live_billing != "subscription" {
                return Err("MiniMax Code 计费来源与订阅套餐不一致，已阻止发送且不会切到付费 API".into());
            }
            if !selection.model.starts_with("minimax/")
                || proof.actual_model != selection.model
                || session_model.as_deref() != Some(selection.model.as_str())
                || proof.actual_effort != selection.effort
            {
                return Err("MiniMax Code 实际选中的模型或思考强度与预期不一致，已阻止发送且保留草稿".into());
            }
            let binding_ok = conn.client.session(&sid).is_some_and(|binding| {
                binding.selected_model == selection.model
                    && binding.selected_effort == selection.effort
                    && binding.config.as_ref().is_some_and(|c| {
                        c.model_value_allowed(&selection.model)
                            && c.current_model.as_deref() == Some(selection.model.as_str())
                    })
            });
            if !binding_ok {
                return Err("MiniMax Code 模型目录未确认当前订阅模型，已阻止发送且保留草稿".into());
            }
        }
        if text.trim().is_empty() || text.len() > 32768 {
            return Err("文本长度必须为 1..=32768 字节".into());
        }
        let expected = {
            let conn = inner.connections.get(&key).ok_or("请先连接 Preview")?;
            let total: usize = inner.book.sessions.iter().filter(|s| s.agent == key).map(|s| s.turns.len()).sum();
            format!("{}-{}", conn.client.runtime_id(), total + 1)
        };
        if request != expected {
            return Err("请求身份与当前快照不一致，未发送".into());
        }
        {
            let mut slot = self.active.lock().map_err(|_| UNKNOWN)?;
            if slot.is_some() {
                return Err("已有一个 Preview 轮次正在运行，请等待或取消".into());
            }
            *slot = Some(Active { agent: key.clone(), id: id.to_string(), request: request.to_string(), cancel: false });
        }
        let result = self.do_send(inner, index, agent, id, request, text, emit);
        if let Ok(mut slot) = self.active.lock() {
            *slot = None;
        }
        result
    }

    fn do_send(
        &self,
        inner: &mut Inner,
        index: usize,
        agent: PreviewAgent,
        id: &str,
        request: &str,
        text: &str,
        emit: &mut dyn FnMut(Value),
    ) -> Result<(), String> {
        let key = agent.key().to_string();
        let sid = inner.book.sessions[index].native_session_id.clone().ok_or("会话没有原生 session ID")?;
        let runtime = inner.connections.get(&key).ok_or("请先连接 Preview")?.client.runtime_id().to_string();
        let transport = inner.connections.get(&key).ok_or("请先连接 Preview")?.client.transport().stream_id().to_string();
        inner.book.sessions[index].turns.push(TurnRecord {
            request: request.to_string(),
            prompt: text.to_string(),
            state: PreviewTurnState::Pending.as_str().into(),
            outcome: None,
            cancel_registered: false,
            reconciled: false,
        });

        let book = inner.book.clone();
        if let Err(error) = self.persist_book(&book) {
            if error.is_post_rename() {
                // Disk already contains the pending turn; do NOT pop it. Mark
                // it UNKNOWN/locked in memory (matching what restart load_book
                // will produce), record store_error, block the connection, and
                // refuse to emit the ACP prompt.
                if let Some(turn) = inner.book.sessions[index].turns.last_mut() {
                    turn.state = PreviewTurnState::Unknown.as_str().into();
                    turn.reconciled = false;
                }
                inner.store_error = Some(format!("{WRITE}（请求记录已替换但目录同步未确认） · {error}"));
                if let Some(conn) = inner.connections.get_mut(&key) {
                    conn.blocked = true;
                    conn.block_reason = Some(WRITE.into());
                }
                return Err(format!("{WRITE}（请求已写入但目录同步未确认，未发送且已锁定） · {error}"));
            }
            inner.book.sessions[index].turns.pop();
            let message = if error.is_post_rename() {
                format!("{WRITE}（文件已替换但目录同步未确认） · {error}")
            } else {
                format!("{WRITE} · {error}")
            };
            return Err(message);
        }

        let mut sequence = 0u64;
        let mut event = |emit: &mut dyn FnMut(Value), kind: &str, payload: Value, message: Option<&str>| {
            sequence += 1;
            emit(json!({
                "agent": key, "runtime": runtime, "transport": transport, "session": id,
                "nativeSession": sid, "request": request, "sequence": sequence,
                "kind": kind, "payload": payload, "message": message,
            }));
        };
        event(emit, "registered", Value::Null, None);

        let mut submitted = false;
        let mut bytes = 0usize;
        let mut usages = 0usize;
        let mut cancel_registered = false;
        let mut cancelled_sent = false;
        let prompt_wait = self.prompt_wait(agent);

        let answer = {
            let conn = inner.connections.get_mut(&key).ok_or("请先连接 Preview")?;
            let transport = &mut conn.client;
            transport.prompt_streaming(
                &sid,
                request,
                text,
                prompt_wait,
                &mut || Ok(()),
                &mut submitted,
                |progress: &AcpPromptProgress| {
                    if progress.text.len() > bytes {
                        let delta = progress.text[bytes..].to_string();
                        bytes = progress.text.len();
                        event(emit, "delta", json!(delta), progress.message_id.as_deref());
                    }
                    if progress.usage_updates.len() > usages {
                        usages = progress.usage_updates.len();
                        event(emit, "usage", json!(progress.usage_updates.last()), progress.message_id.as_deref());
                    }
                    if !cancelled_sent {
                        let wanted = self
                            .active
                            .lock()
                            .map_err(|_| AcpError::Unknown(UNKNOWN.into()))?
                            .as_ref()
                            .is_some_and(|a| a.agent == key && a.id == id && a.request == request && a.cancel);
                        if wanted {
                            cancelled_sent = true;
                            cancel_registered = true;
                            event(emit, "cancelRegistered", Value::Null, progress.message_id.as_deref());
                            return Ok(true);
                        }
                    }
                    Ok(false)
                },
            )
        };

        match answer {
            Ok(outcome) => {
                let mut next = inner.book.clone();
                let turn = next.sessions[index].turns.last_mut().ok_or(UNKNOWN)?;
                turn.state = PreviewTurnState::Completed.as_str().into();
                turn.outcome = Some(outcome.clone());
                turn.cancel_registered = cancel_registered;
                if let Err(error) = self.persist_book(&next) {
                    if error.is_post_rename() {
                        // Disk already contains the valid `completed` outcome.
                        // Retain it in memory to stay consistent with disk,
                        // quarantine durability, and avoid emitting a false
                        // `unknown` event.
                        inner.book = next;
                        inner.store_error = Some(format!("{WRITE}（结果已写入磁盘但目录同步未确认） · {error}"));
                        if let Some(conn) = inner.connections.get_mut(&key) {
                            conn.blocked = true;
                            conn.block_reason = Some(WRITE.into());
                        }
                        return Err(format!("{WRITE}（结果已写入磁盘但目录同步未确认） · {error}"));
                    }
                    // Pre-rename failure: disk still holds `pending`.
                    inner.book.sessions[index].turns.last_mut().ok_or(UNKNOWN)?.state =
                        PreviewTurnState::Unknown.as_str().into();
                    event(emit, "unknown", Value::Null, outcome.message_id.as_deref());
                    return Err(format!("{WRITE} · {UNKNOWN} · {error}"));
                }
                inner.book = next;
                event(emit, "terminal", json!(outcome.stop_reason), outcome.message_id.as_deref());
                event(emit, "committed", json!(outcome.business_result), outcome.message_id.as_deref());
                Ok(())
            }
            Err(error) => {
                let state = if submitted {
                    PreviewTurnState::Unknown
                } else {
                    PreviewTurnState::NotSent
                };
                let mut next = inner.book.clone();
                if let Some(turn) = next.sessions[index].turns.last_mut() {
                    turn.state = state.as_str().into();
                    turn.cancel_registered = cancel_registered;
                }
                let persist_res = self.persist_book(&next);
                let (saved, post_rename_err) = match persist_res {
                    Ok(()) => {
                        inner.book = next;
                        (true, None)
                    }
                    Err(error) if error.is_post_rename() => {
                        // Disk already holds `next`; adopt it and fail closed.
                        inner.book = next;
                        inner.store_error = Some(format!("{WRITE}（状态已写入磁盘但目录同步未确认） · {error}"));
                        (false, Some(error))
                    }
                    Err(_) => {
                        inner.book.sessions[index].turns.last_mut().ok_or(UNKNOWN)?.state =
                            PreviewTurnState::Unknown.as_str().into();
                        (false, None)
                    }
                };
                // A timeout keeps the original ACP reader available for late
                // evidence. Transport/protocol faults and post-rename dir-sync
                // failures quarantine the pipe.
                if let Some(conn) = inner.connections.get_mut(&key)
                    .filter(|_| post_rename_err.is_some() || !submitted || !matches!(error, AcpError::Timeout(_))) {
                    conn.blocked = true;
                    conn.block_reason = Some(if let Some(dir_err) = &post_rename_err {
                        format!("{WRITE} · {dir_err}")
                    } else if submitted {
                        format!("{} · {UNKNOWN}", protocol(error.clone()))
                    } else {
                        "未发送（传输在提交前失败）".into()
                    });
                }
                if submitted || !saved {
                    if let Some(dir_err) = post_rename_err {
                        if submitted {
                            event(emit, "unknown", Value::Null, None);
                        }
                        return Err(format!("{WRITE}（状态已写入磁盘但目录同步未确认） · {dir_err}"));
                    }
                    event(emit, "unknown", Value::Null, None);
                    Err(format!("{} · {UNKNOWN}", protocol(error)))
                } else {
                    event(emit, "notSent", Value::Null, None);
                    Err("未发送；已保留会话与记录，请重新连接后手动恢复".into())
                }
            }
        }
    }

    fn read_quota(&self, inner: &mut Inner, agent: PreviewAgent) -> Result<(), String> {
        // Unified no-provider GUI mode: reject AGY quota BEFORE any workspace
        // directory creation or `agy usage --json` CLI launch.
        if matches!(agent, PreviewAgent::Antigravity) && self.is_no_provider_mode() {
            return Err("无 Provider GUI 测试模式已禁用 AGY 只读额度查询（LIBRAVION_GUI_NO_PROVIDER=1）；未创建工作目录、未启动 CLI".into());
        }
        match agent {
            PreviewAgent::Dsh => {
                inner.quota.insert(
                    "dsh".into(),
                    json!({
                        "status": "unknown",
                        "detail": "DSH ACP 未提供已核验的额度接口；请人工登记（本 Preview 不读取账户凭据）",
                        "buckets": [],
                    }),
                );
                Ok(())
            }
            PreviewAgent::Antigravity => {
                // `agy usage` accepts neither --gemini-dir nor
                // --include-default-customizations. A traced `agy usage --json`
                // opened the user profile plugin config before any quota payload
                // was read. Refuse before creating a workspace or spawning the CLI.
                Err("AGY usage 没有官方隔离参数，实机会打开用户目录下的插件配置；未创建工作目录、未启动额度查询".into())
            }
            PreviewAgent::MiniMaxCode => {
                inner.quota.insert(
                    "minimax-code".into(),
                    json!({
                        "status": "unavailable",
                        "detail": "mcode 没有非交互的额度命令；官方入口为 MiniMax Code 设置或会话内 /status。",
                        "buckets": [],
                    }),
                );
                Ok(())
            }
            PreviewAgent::CursorAgent => {
                inner.quota.insert(
                    "cursor-agent".into(),
                    json!({
                        "status": "unavailable",
                        "detail": "官方 CLI 暂未提供个人额度查询接口；请在官方网页仪表盘（grok.com/dashboard/usage）或编辑器设置查看。",
                        "buckets": [],
                    }),
                );
                Ok(())
            }
        }
    }

    fn snapshot(&self, inner: &Inner) -> Value {
        let dsh_probe = dsh_install();
        let dsh_ready = dsh_launch(&dsh_probe).is_some();
        let agy_path = agy_command_path();
        let agy_available = agy_path.is_some();
        let agy_isolation = self.agy_isolation_view();
        let agy_safe = agy_isolation["safe"].as_bool().unwrap_or(false);
        let agy_detail = if !agy_available {
            "未找到 %LOCALAPPDATA%\\agy\\bin\\agy.exe".to_string()
        } else if agy_safe {
            "官方 --gemini-dir/--app-data-dir 隔离 home；满足安全条件时自动初始化 agy acp --stdio --disable-telemetry".to_string()
        } else {
            "AGY 安全启动条件未满足；仅 AGY 被阻断，不影响 Codex/DSH".to_string()
        };
        let mcode_path = mcode_command_path();
        let mcode_available = mcode_path.is_some();
        let mcode_version = std::env::var_os("LOCALAPPDATA")
            .and_then(|local| mcode_version_in(Path::new(&local)));
        let mcode_detail = match self.mcode_safety_check() {
            Ok(()) => "已发现官方 MiniMax Code 命令行运行时；启动时强制收紧权限模式为 default，仅保留订阅模型并沿用本机 OAuth 授权。".to_string(),
            Err(reason) => reason,
        };
        let cursor_probe = cursor_install_probe();
        let cursor_available = cursor_probe.standalone_cli.is_some();
        let cursor_detail = cursor_probe.blocked_reason.clone().unwrap_or_else(|| {
            match cursor_probe.cli_kind {
                Some(CursorCliKind::Grok) => "已发现独立的 Grok Build 命令行运行时（grok agent --no-leader stdio）。".to_string(),
                _ => "已发现独立的 Cursor / Grok Build 命令行运行时（cursor-agent acp）。".to_string(),
            }
        });
        let agents = json!({
            "dsh": self.agent_view(inner, PreviewAgent::Dsh, json!({
                "kind": "dsh",
                "available": dsh_ready,
                "probe": dsh_probe,
                "detail": if dsh_ready { "官方安装探测完成；满足启动安全条件时随工作台自动初始化 dsh --profile acp（沿用现有登录）" }
                    else { "未找到可用的官方 DSH 安装 / ACP CLI" },
            })),
            "antigravity": self.agent_view(inner, PreviewAgent::Antigravity, json!({
                "kind": "antigravity",
                "available": agy_available,
                "path": agy_path.as_ref().map(|p| p.to_string_lossy().into_owned()),
                "detail": agy_detail,
                "isolation": agy_isolation,
            })),
            "minimax-code": self.agent_view(inner, PreviewAgent::MiniMaxCode, json!({
                "kind": "minimax-code",
                "available": mcode_available,
                "version": mcode_version,
                "path": mcode_path.as_ref().map(|(_, cli)| cli.to_string_lossy().into_owned()),
                "permissionPosture": "default-enforced",
                "detail": mcode_detail,
            })),
            "cursor-agent": self.agent_view(inner, PreviewAgent::CursorAgent, json!({
                "kind": "cursor-agent",
                "available": cursor_available,
                "cliKind": cursor_probe.cli_kind.map(CursorCliKind::as_str),
                "acpArgs": cursor_probe.cli_kind.map(CursorCliKind::acp_args),
                "loginArgs": cursor_probe.cli_kind.map(CursorCliKind::login_args),
                "statusArgs": cursor_probe.cli_kind.map(CursorCliKind::status_args),
                "ideDetected": cursor_probe.ide_detected,
                "idePath": cursor_probe.ide_path,
                "path": cursor_probe.standalone_cli,
                "blockedReason": cursor_probe.blocked_reason,
                "detail": cursor_detail,
            })),
        });
        let sessions: Vec<Value> = inner.book.sessions.iter().map(|s| self.session_view(inner, s)).collect();
        json!({
            "schema": PREVIEW_SCHEMA,
            "mode": "persistent-preview",
            "autoStartDone": inner.auto_start_done,
            "closed": inner.closed,
            "noProviderMode": self.is_no_provider_mode(),
            "providerStarts": crate::provider_stats::start_counts(),
            "productionAdmission": false,
            "autoDispatch": false,
            "strongIsolation": false,
            "stopConfirmed": false,
            "storeError": inner.store_error,
            "agents": agents,
            "sessions": sessions,
        })
    }

    fn agent_view(&self, inner: &Inner, agent: PreviewAgent, install: Value) -> Value {
        let key = agent.key();
        let conn = inner.connections.get(key);
        let blocked = conn.is_some_and(|c| c.blocked);
        let next = match conn {
            Some(c) if !c.blocked => {
                let total: usize = inner.book.sessions.iter().filter(|s| s.agent == key).map(|s| s.turns.len()).sum();
                Some(format!("{}-{}", c.runtime_id, total + 1))
            }
            _ => None,
        };
        let quota = match inner.quota.get(key) {
            Some(q) => q.clone(),
            None if matches!(agent, PreviewAgent::Dsh) => json!({
                "status": "unknown",
                "detail": "DSH ACP 未提供已核验的额度接口；请人工登记",
                "buckets": [],
            }),
            None if matches!(agent, PreviewAgent::MiniMaxCode) => json!({
                "status": "unavailable",
                "detail": "mcode 没有非交互的额度命令；官方入口为 MiniMax Code 设置或会话内 /status。",
                "buckets": [],
            }),
            None if agent == PreviewAgent::CursorAgent => json!({
                "status": "unavailable",
                "detail": "官方 CLI 暂未提供个人额度查询接口；请在官方网页仪表盘（grok.com/dashboard/usage）或编辑器设置查看。",
                "buckets": [],
            }),
            None => json!({
                "status": "notRead",
                "detail": "尚未读取；现有隔离门禁禁用额度读取",
                "buckets": [],
            }),
        };
        json!({
            "label": agent.label(),
            "connected": conn.is_some(),
            "blocked": blocked,
            "reason": conn.and_then(|c| c.block_reason.clone()),
            "runtime": conn.map(|c| c.runtime_id.clone()),
            "transport": conn.map(|c| c.client.transport().stream_id().to_owned()),
            "hello": conn.map(|c| c.hello.clone()),
            "catalog": conn.and_then(|c| c.catalog.as_ref()),
            "authState": conn.map(|c| c.auth_state).unwrap_or(PreviewAuthState::Unknown),
            "jobActive": conn.and_then(|c| c.job.active().ok()),
            "connecting": inner.connecting.contains(key),
            "startAttempts": inner.start_attempts.get(key).copied().unwrap_or(0),
            "lastError": inner.last_error.get(key),
            "safeToStart": self.agent_safe_to_start(agent).is_ok(),
            "autoReconnectUsed": inner.auto_reconnect_used.get(key).copied().unwrap_or(false),
            "manualDisconnect": inner.manual_disconnect.contains(key),
            "next": next,
            "install": install,
            "quota": quota,
        })
    }

    fn session_view(&self, inner: &Inner, session: &SessionRecord) -> Value {
        let conn = inner.connections.get(&session.agent);
        let sid = session.native_session_id.as_deref();
        let open = match (conn, sid) {
            (Some(c), Some(sid)) => c.open.contains(sid),
            _ => false,
        };
        let present = match (conn, sid) {
            (Some(c), Some(sid)) => c.present.contains(sid),
            _ => false,
        };
        json!({
            "id": session.id,
            "agent": session.agent,
            "title": session.title,
            "projectId": session.project_id,
            "archived": session.lifecycle().archived,
            "lifecycleRevision": session.lifecycle().revision,
            "lifecycleBlocked": session.lifecycle_blocked(inner),
            "configRecheckNeeded": session.selection_drift.is_some(),
            "nativeSessionId": session.native_session_id,
            "cwd": session.cwd,
            "createdAt": session.created_at,
            "model": session.model,
            "effort": session.effort,
            "config": session.config,
            "open": open,
            "present": present,
            "locked": session_locked(session),
            "history": session.turns,
        })
    }
}

/// Parse the read-only `agy usage --json` print envelope (verified shape from
/// the AGY integration handoff / Orca's parser at the fixed reference).
/// Returns None for anything that is not a SUCCESS usage reply. A reply with a
/// positive num_turns is rejected: it was a model turn, not a quota sample.
#[allow(dead_code)] // retained for the usage parser test; the product path does not call it
pub fn parse_agy_usage(stdout: &str) -> Option<Vec<Value>> {
    for line in stdout.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(trimmed) else { continue };
        if value.get("status").and_then(Value::as_str) != Some("SUCCESS") {
            continue;
        }
        let Some(command) = value.get("command") else { continue };
        if command.get("name").and_then(Value::as_str) != Some("usage") {
            continue;
        }
        let Some(data) = command.get("data") else { continue };
        if data.get("num_turns").and_then(Value::as_u64).is_some_and(|n| n > 0) {
            continue;
        }
        let Some(groups) = data.get("groups").and_then(Value::as_array) else { continue };
        let mut out = Vec::new();
        for group in groups {
            let Some(group_name) = group.get("name").and_then(Value::as_str) else { continue };
            let Some(buckets) = group.get("buckets").and_then(Value::as_array) else { continue };
            for bucket in buckets {
                if bucket.get("disabled").and_then(Value::as_bool) == Some(true) {
                    continue;
                }
                let Some(fraction) = bucket.get("remaining_fraction").and_then(Value::as_f64) else { continue };
                if !fraction.is_finite() {
                    continue;
                }
                let clamped = fraction.clamp(0.0, 1.0);
                out.push(json!({
                    "group": group_name,
                    "bucketId": bucket.get("id").and_then(Value::as_str).unwrap_or(""),
                    "bucketName": bucket.get("name").and_then(Value::as_str).unwrap_or(""),
                    "window": bucket.get("window").and_then(Value::as_str),
                    "remainingPercent": (clamped * 100.0).round() as i64,
                    "usedPercent": ((1.0 - clamped) * 100.0).round() as i64,
                    "resetTime": bucket.get("reset_time").and_then(Value::as_str),
                }));
            }
        }
        return Some(out);
    }
    None
}

#[cfg(test)]
mod tests;
