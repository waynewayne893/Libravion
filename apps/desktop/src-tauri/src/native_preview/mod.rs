//! Human-operated Native Preview workbench for DSH and Antigravity (ACP).
//!
//! This is NOT the production admission path (dsh_live / Engineering Admission
//! remain blocked) and is NOT connected to M4/M5 scheduling. It reuses the
//! shared ACP transport/client in `agent_adapter::dsh_acp` for both agents.
//! Every connection is started by an explicit local human action; nothing is
//! launched on startup and no request is retried automatically.

use crate::agent_adapter::dsh_acp::*;
use crate::process_host::ProcessTree;
#[cfg(not(test))]
use crate::process_host::IntegrityLevel;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsString;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const WAIT: Duration = Duration::from_secs(15);
const PROMPT_WAIT: Duration = Duration::from_secs(120);
const PREVIEW_SCHEMA: u32 = 1;
const UNKNOWN: &str = "UNKNOWN · 未取得原连接可核验终态，禁止自动重发";
const WRITE: &str = "本地 Preview 记录写入失败";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PreviewAgent {
    Dsh,
    Antigravity,
}

impl PreviewAgent {
    fn key(self) -> &'static str {
        match self {
            Self::Dsh => "dsh",
            Self::Antigravity => "antigravity",
        }
    }
    fn label(self) -> &'static str {
        match self {
            Self::Dsh => "DeepSeek Harness",
            Self::Antigravity => "Antigravity",
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Status {},
    Connect { agent: PreviewAgent },
    Disconnect { agent: PreviewAgent },
    New { agent: PreviewAgent },
    List { agent: PreviewAgent },
    Resume { agent: PreviewAgent, id: String },
    Select { agent: PreviewAgent, id: String, key: String, value: String },
    Send { agent: PreviewAgent, id: String, request: String, text: String },
    Cancel { agent: PreviewAgent, id: String, request: String },
    Reconcile { agent: PreviewAgent, id: String },
    Quota { agent: PreviewAgent },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SessionRecord {
    id: String,
    agent: String,
    title: String,
    native_session_id: Option<String>,
    cwd: String,
    created_at: u64,
    model: Option<String>,
    effort: Option<String>,
    config: Option<AcpConfigCatalog>,
    turns: Vec<TurnRecord>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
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
        .any(|turn| matches!(turn.state.as_str(), "pending" | "unknown") && !turn.reconciled)
}

fn protocol(e: AcpError) -> String {
    match e {
        AcpError::Rpc(-32000..=-31999, _) | AcpError::Rpc(-32001, _) => "ACP 拒绝请求，请检查现有账户登录".into(),
        AcpError::Disconnected(_) => "ACP 连接已中断".into(),
        AcpError::Timeout(_) => "ACP 等待超时".into(),
        _ => "ACP 身份、选项或协议异常".to_string(),
    }
}

fn persist_book(path: &Path, book: &Book) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec_pretty(book).map_err(|e| e.to_string())?;
    if let Err(error) = std::fs::write(&tmp, bytes) {
        let _ = std::fs::remove_file(&tmp);
        return Err(error.to_string());
    }
    if let Err(error) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(error.to_string());
    }
    Ok(())
}

fn load_book(path: &Path) -> Result<Book, String> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Book::default()),
        Err(error) => return Err(format!("cannot read preview state: {error}")),
    };
    let mut book: Book = serde_json::from_slice(&bytes).map_err(|e| format!("invalid preview state: {e}"))?;
    if book.schema != PREVIEW_SCHEMA {
        return Err(format!("unsupported preview state schema {}", book.schema));
    }
    // A process exit or app crash can leave an in-flight turn persisted as
    // pending. It is UNKNOWN after restart, never a success and never replayed.
    let mut seen = BTreeSet::new();
    for session in &mut book.sessions {
        if session.id.trim().is_empty() || !seen.insert(session.id.clone()) {
            return Err("preview state has an empty or duplicate session id".into());
        }
        for turn in &mut session.turns {
            if turn.state == "pending" {
                turn.state = "unknown".into();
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
        "SystemRoot", "WINDIR", "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH", "APPDATA",
        "LOCALAPPDATA", "PROGRAMDATA", "ProgramFiles", "ProgramFiles(x86)", "CommonProgramFiles",
        "CommonProgramFiles(x86)", "PATH", "PATHEXT", "COMSPEC", "TEMP", "TMP", "OS",
        "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "LANG", "LC_ALL", "USERNAME",
        "DSH_HOME", "DSH_AGENTS_HOME", "GEMINI_HOME", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
        "ALL_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR",
    ];
    let allowed: BTreeSet<String> = ALLOW.iter().map(|key| key.to_ascii_lowercase()).collect();
    let mut out: Vec<(OsString, OsString)> = std::env::vars_os()
        .filter(|(key, _)| allowed.contains(&key.to_string_lossy().to_ascii_lowercase()))
        .collect();
    if matches!(agent, PreviewAgent::Dsh) {
        out.retain(|(key, _)| !key.to_string_lossy().eq_ignore_ascii_case("ELECTRON_RUN_AS_NODE"));
        out.push(("ELECTRON_RUN_AS_NODE".into(), "1".into()));
    } else {
        out.retain(|(key, _)| !key.to_string_lossy().eq_ignore_ascii_case("AGY_CLI_DISABLE_AUTO_UPDATE"));
        out.push(("AGY_CLI_DISABLE_AUTO_UPDATE".into(), "true".into()));
    }
    out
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

fn agy_command_path() -> Option<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA")?;
    let candidate = PathBuf::from(local).join("agy").join("bin").join("agy.exe");
    candidate.is_file().then_some(candidate)
}

/// Synthetic ACP peer used only by unit tests (no DSH/AGY executable involved).
#[cfg(test)]
struct TestPeer {
    node: PathBuf,
    script: PathBuf,
    env: Vec<(String, String)>,
}

/// An AGY-specific transport wrapper that drops harmless protocol metadata
/// before the shared client sees it. Tool/subagent updates are NOT dropped:
/// the shared client rejects them as unsupported, which locks the turn.
enum PreviewTransport {
    Plain(StdioAcpTransport),
    Agy(StdioAcpTransport),
}

impl PreviewTransport {
    fn wrap(agent: PreviewAgent, transport: StdioAcpTransport) -> Self {
        match agent {
            PreviewAgent::Dsh => Self::Plain(transport),
            PreviewAgent::Antigravity => Self::Agy(transport),
        }
    }
    fn inner(&self) -> &StdioAcpTransport {
        match self {
            Self::Plain(t) | Self::Agy(t) => t,
        }
    }
    fn inner_mut(&mut self) -> &mut StdioAcpTransport {
        match self {
            Self::Plain(t) | Self::Agy(t) => t,
        }
    }
}

fn is_agy_metadata_frame(value: &Value) -> bool {
    if value.get("method").and_then(Value::as_str) != Some("session/update") || value.get("id").is_some() {
        return false;
    }
    matches!(
        value.pointer("/params/update/sessionUpdate").and_then(Value::as_str),
        Some("available_commands_update" | "current_mode_update" | "user_message_chunk")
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
            Self::Agy(t) => loop {
                let value = t.recv(timeout)?;
                if is_agy_metadata_frame(&value) {
                    continue;
                }
                return Ok(value);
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
    hello: AcpInitialize,
    runtime_id: String,
    cwd: String,
    present: BTreeSet<String>,
    open: BTreeSet<String>,
    blocked: bool,
    block_reason: Option<String>,
}

struct Inner {
    book: Book,
    store_error: Option<String>,
    connections: BTreeMap<String, Connection>,
    quota: BTreeMap<String, Value>,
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
    #[cfg(test)]
    test_peer: Option<TestPeer>,
}

fn list_native(client: &mut AcpClient<PreviewTransport>, cwd: &str) -> Result<BTreeSet<String>, String> {
    let mut cursor: Option<String> = None;
    let mut found = BTreeSet::new();
    for _ in 0..64 {
        let page = client.list_sessions(Some(cwd), cursor.as_deref(), WAIT).map_err(protocol)?;
        for row in page.sessions {
            if row.cwd != cwd || !found.insert(row.session_id) {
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
            }),
            active: Mutex::new(None),
            #[cfg(test)]
            test_peer: None,
        }
    }

    #[cfg(test)]
    fn with_test_peer(mut self, node: PathBuf, script: PathBuf, scenario: &str) -> Self {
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
                    .ok_or("未找到已验证的 Antigravity CLI 路径（%LOCALAPPDATA%\\agy\\bin\\agy.exe）；未启动")?;
                let mut command = Command::new(program);
                command.args(["acp", "--stdio", "--disable-telemetry"]);
                command.current_dir(workspace).env_clear().envs(preview_env(agent));
                Ok(command)
            }
        }
    }

    pub fn close(&self) -> bool {
        let Ok(mut inner) = self.inner.try_lock() else {
            return false;
        };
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
        true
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
        let mut inner = self.inner.lock().map_err(|_| "Native Preview 状态已锁定".to_string())?;
        match request {
            Request::Status {} => {}
            Request::Connect { agent } => self.connect(&mut inner, agent)?,
            Request::Disconnect { agent } => self.disconnect(&mut inner, agent)?,
            Request::New { agent } => self.new_session(&mut inner, agent)?,
            Request::List { agent } => self.refresh_presence(&mut inner, agent)?,
            Request::Resume { agent, id } => self.resume(&mut inner, agent, &id)?,
            Request::Select { agent, id, key, value } => self.select(&mut inner, agent, &id, &key, &value)?,
            Request::Send { agent, id, request, text } => self.send(&mut inner, agent, &id, &request, &text, &mut emit)?,
            Request::Reconcile { agent, id } => self.reconcile(&mut inner, agent, &id)?,
            Request::Quota { agent } => self.read_quota(&mut inner, agent)?,
            Request::Cancel { .. } => unreachable!(),
        }
        Ok(self.snapshot(&inner))
    }

    fn connect(&self, inner: &mut Inner, agent: PreviewAgent) -> Result<(), String> {
        let key = agent.key().to_string();
        if inner.connections.contains_key(&key) {
            return Err("该 Agent 已有 Preview 连接，禁止重复启动".into());
        }
        if let Some(error) = &inner.store_error {
            return Err(format!("本地 Preview 记录不可用，已保留原文件：{error}"));
        }
        let workspace = self.workspace(agent);
        std::fs::create_dir_all(&workspace).map_err(|e| format!("无法创建 Preview 工作目录：{e}"))?;
        let cwd = workspace.to_string_lossy().into_owned();
        let mut command = self.build_command(agent, &workspace)?;
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let (child, job) = ProcessTree::spawn(&mut command, |_host, _root| {
            #[cfg(test)]
            {
                true
            }
            #[cfg(not(test))]
            {
                _host.rid == _root.rid && _root.integrity != IntegrityLevel::Unknown
            }
        })
        .map_err(|_| "进程启动或 Windows Job 初始化失败（需同一普通用户上下文）".to_string())?;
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
        if hello.protocol_version != 1 || !hello.session_list || !hello.session_resume {
            client.shutdown();
            let _ = stop_job(&job);
            return Err("该 Agent 未声明 ACP protocolVersion=1 及 session/list+resume 能力；Preview 未建立".into());
        }
        let present = match list_native(&mut client, &cwd) {
            Ok(present) => present,
            Err(error) => {
                client.shutdown();
                let _ = stop_job(&job);
                return Err(error);
            }
        };
        inner.connections.insert(
            key,
            Connection {
                client,
                job,
                hello,
                runtime_id,
                cwd,
                present,
                open: BTreeSet::new(),
                blocked: false,
                block_reason: None,
            },
        );
        Ok(())
    }

    fn disconnect(&self, inner: &mut Inner, agent: PreviewAgent) -> Result<(), String> {
        let key = agent.key();
        let mut conn = inner.connections.remove(key).ok_or("该 Agent 尚未连接 Preview")?;
        conn.client.shutdown();
        if !stop_job(&conn.job) {
            inner.connections.insert(key.to_string(), conn);
            return Err("Windows Job 退出状态未知，保留连接所有权，请再次断开".into());
        }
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

    fn new_session(&self, inner: &mut Inner, agent: PreviewAgent) -> Result<(), String> {
        let key = agent.key().to_string();
        let (open, cwd) = {
            let conn = inner.connections.get_mut(&key).ok_or("请先连接 Preview")?;
            if conn.blocked {
                return Err("连接已锁定，请断开并重新连接".into());
            }
            let open = conn.client.new_session(&conn.cwd.clone(), WAIT).map_err(protocol)?;
            (open, conn.cwd.clone())
        };
        let count = inner.book.sessions.iter().filter(|s| s.agent == key).count();
        let mut local_id = format!("{}-s{}", key, count + 1);
        let mut suffix = count + 2;
        while inner.book.sessions.iter().any(|s| s.id == local_id) {
            local_id = format!("{}-s{}", key, suffix);
            suffix += 1;
        }
        let record = SessionRecord {
            id: local_id,
            agent: key.clone(),
            title: format!("{} 会话 {}", agent.label(), count + 1),
            native_session_id: Some(open.session_id.clone()),
            cwd,
            created_at: now_secs(),
            model: open.config.current_model.clone(),
            effort: open.config.current_effort.clone(),
            config: Some(open.config),
            turns: Vec::new(),
        };
        let mut next = inner.book.clone();
        next.sessions.push(record);
        if let Err(error) = persist_book(&self.book_path, &next) {
            if let Some(conn) = inner.connections.get_mut(&key) {
                conn.blocked = true;
                conn.block_reason = Some(WRITE.into());
            }
            return Err(format!("{WRITE} · {}", error));
        }
        inner.book = next;
        if let Some(conn) = inner.connections.get_mut(&key) {
            conn.open.insert(open.session_id.clone());
            conn.present.insert(open.session_id);
        }
        Ok(())
    }

    fn resume(&self, inner: &mut Inner, agent: PreviewAgent, id: &str) -> Result<(), String> {
        let key = agent.key().to_string();
        let index = inner
            .book
            .sessions
            .iter()
            .position(|s| s.id == id && s.agent == key)
            .ok_or("未找到该 Agent 的 Preview 会话")?;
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
        let listed = {
            let conn = inner.connections.get_mut(&key).ok_or("请先连接 Preview")?;
            if conn.blocked {
                return Err("连接已锁定，请断开并重新连接".into());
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
        };
        let mut next = inner.book.clone();
        next.sessions[index].model = config.current_model.clone();
        next.sessions[index].effort = config.current_effort.clone();
        next.sessions[index].config = Some(config.clone());
        if let Err(error) = persist_book(&self.book_path, &next) {
            if let Some(conn) = inner.connections.get_mut(&key) {
                conn.blocked = true;
                conn.block_reason = Some(WRITE.into());
            }
            return Err(format!("{WRITE} · {}", error));
        }
        inner.book = next;
        if let Some(conn) = inner.connections.get_mut(&key) {
            conn.open.insert(sid.clone());
            conn.present.insert(sid);
        }
        Ok(())
    }

    fn select(&self, inner: &mut Inner, agent: PreviewAgent, id: &str, key: &str, value: &str) -> Result<(), String> {
        let agent_key = agent.key().to_string();
        let index = inner
            .book
            .sessions
            .iter()
            .position(|s| s.id == id && s.agent == agent_key)
            .ok_or("未找到该 Agent 的 Preview 会话")?;
        let (sid, locked) = {
            let s = &inner.book.sessions[index];
            (s.native_session_id.clone().ok_or("会话没有原生 session ID")?, session_locked(s))
        };
        if locked {
            return Err(format!("{UNKNOWN}；请先只读核对并解除本地锁"));
        }
        let config = {
            let conn = inner.connections.get_mut(&agent_key).ok_or("请先连接 Preview")?;
            if conn.blocked {
                return Err("连接已锁定，请断开并重新连接".into());
            }
            if !conn.open.contains(&sid) {
                return Err("会话尚未打开，请先新建或恢复会话".into());
            }
            let result = if matches!(agent, PreviewAgent::Antigravity) {
                conn.client.set_config_option_relaxed(&sid, key, value, WAIT)
            } else {
                conn.client.set_config_option(&sid, key, value, WAIT)
            };
            match result {
                Ok(config) => config,
                Err(error) => {
                    if matches!(error, AcpError::Protocol(_)) {
                        conn.blocked = true;
                        conn.block_reason = Some("AC14 选项回执异常，需断开后重新核验".into());
                    }
                    return Err(match error {
                        AcpError::Protocol(m) => m,
                        other => protocol(other),
                    });
                }
            }
        };
        let mut next = inner.book.clone();
        next.sessions[index].model = config.current_model.clone();
        next.sessions[index].effort = config.current_effort.clone();
        next.sessions[index].config = Some(config);
        if let Err(error) = persist_book(&self.book_path, &next) {
            if let Some(conn) = inner.connections.get_mut(&agent_key) {
                conn.blocked = true;
                conn.block_reason = Some(WRITE.into());
            }
            return Err(format!("{WRITE} · {}", error));
        }
        inner.book = next;
        Ok(())
    }

    fn reconcile(&self, inner: &mut Inner, agent: PreviewAgent, id: &str) -> Result<(), String> {
        let key = agent.key().to_string();
        let index = inner
            .book
            .sessions
            .iter()
            .position(|s| s.id == id && s.agent == key)
            .ok_or("未找到该 Agent 的 Preview 会话")?;
        let sid = inner.book.sessions[index].native_session_id.clone().ok_or("会话没有原生 session ID")?;
        if !session_locked(&inner.book.sessions[index]) {
            return Err("该会话没有待核对的 UNKNOWN 锁".into());
        }
        let present = {
            let conn = inner.connections.get_mut(&key).ok_or("请先连接 Preview")?;
            if conn.blocked {
                return Err("连接已锁定，请断开并重新连接后再核对".into());
            }
            if conn.client.pending_unknown(&sid).is_some() {
                return Err("原连接仍有未决轮次，需断开重连后再核对".into());
            }
            list_native(&mut conn.client, &conn.cwd)?
        };
        if !present.contains(&sid) {
            return Err(UNKNOWN.into());
        }
        let mut next = inner.book.clone();
        let turn = next.sessions[index]
            .turns
            .iter_mut()
            .rev()
            .find(|t| matches!(t.state.as_str(), "pending" | "unknown") && !t.reconciled)
            .ok_or(UNKNOWN)?;
        turn.reconciled = true;
        persist_book(&self.book_path, &next).map_err(|e| format!("{WRITE} · {e}"))?;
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
        emit: &mut dyn FnMut(Value),
    ) -> Result<(), String> {
        let key = agent.key().to_string();
        let index = inner
            .book
            .sessions
            .iter()
            .position(|s| s.id == id && s.agent == key)
            .ok_or("未找到该 Agent 的 Preview 会话")?;
        {
            let session = &inner.book.sessions[index];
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
            state: "pending".into(),
            outcome: None,
            cancel_registered: false,
            reconciled: false,
        });

        let book = inner.book.clone();
        if let Err(error) = persist_book(&self.book_path, &book) {
            inner.book.sessions[index].turns.pop();
            return Err(format!("{WRITE} · {error}"));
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

        let answer = {
            let conn = inner.connections.get_mut(&key).ok_or("请先连接 Preview")?;
            let transport = &mut conn.client;
            transport.prompt_streaming(
                &sid,
                request,
                text,
                PROMPT_WAIT,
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
                let turn = inner.book.sessions[index].turns.last_mut().ok_or(UNKNOWN)?;
                turn.state = "completed".into();
                turn.outcome = Some(outcome.clone());
                turn.cancel_registered = cancel_registered;
                if let Err(error) = persist_book(&self.book_path, &inner.book) {
                    if let Some(conn) = inner.connections.get_mut(&key) {
                        conn.blocked = true;
                        conn.block_reason = Some(WRITE.into());
                    }
                    event(emit, "unknown", Value::Null, outcome.message_id.as_deref());
                    return Err(format!("{WRITE} · {UNKNOWN} · {error}"));
                }
                event(emit, "terminal", json!(outcome.stop_reason), outcome.message_id.as_deref());
                event(emit, "committed", json!(outcome.business_result), outcome.message_id.as_deref());
                Ok(())
            }
            Err(error) => {
                let state = if submitted { "unknown" } else { "notSent" };
                if let Some(turn) = inner.book.sessions[index].turns.last_mut() {
                    turn.state = state.into();
                    turn.cancel_registered = cancel_registered;
                }
                let _ = persist_book(&self.book_path, &inner.book);
                if let Some(conn) = inner.connections.get_mut(&key) {
                    conn.blocked = true;
                    conn.block_reason = Some(if submitted {
                        format!("{} · {UNKNOWN}", protocol(error.clone()))
                    } else {
                        "未发送（传输在提交前失败）".into()
                    });
                }
                if submitted {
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
                let exe = agy_command_path().ok_or("未找到已验证的 Antigravity CLI 路径")?;
                let workspace = self.workspace(agent);
                std::fs::create_dir_all(&workspace).map_err(|e| e.to_string())?;
                let mut command = Command::new(exe);
                command
                    .args(["usage", "--json"])
                    .current_dir(&workspace)
                    .env_clear()
                    .envs(preview_env(agent))
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::null());
                let mut child = command.spawn().map_err(|_| "无法启动只读额度查询".to_string())?;
                let stdout = child.stdout.take().ok_or("额度查询缺少标准输出")?;
                let (tx, rx) = std::sync::mpsc::channel();
                std::thread::spawn(move || {
                    let mut text = String::new();
                    let mut reader = BufReader::new(stdout).take(1024 * 1024);
                    let _ = reader.read_to_string(&mut text);
                    let _ = tx.send(text);
                });
                let deadline = Instant::now() + Duration::from_secs(10);
                loop {
                    match child.try_wait() {
                        Ok(Some(_)) => break,
                        Ok(None) => {}
                        Err(_) => {
                            let _ = child.kill();
                            return Err("额度查询状态未知".into());
                        }
                    }
                    if Instant::now() >= deadline {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err("额度查询超时（只读，不代表账户状态）".into());
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
                let text = rx.recv_timeout(Duration::from_secs(2)).unwrap_or_default();
                match parse_agy_usage(&text) {
                    Some(buckets) => {
                        inner.quota.insert(
                            "antigravity".into(),
                            json!({
                                "status": "ok",
                                "sampledAt": now_secs(),
                                "detail": "AGY CLI usage --json 只读采样，非账单；仅历史快照",
                                "buckets": buckets,
                            }),
                        );
                        Ok(())
                    }
                    None => {
                        inner.quota.insert(
                            "antigravity".into(),
                            json!({
                                "status": "unavailable",
                                "detail": "AGY usage 输出不是可核验的 SUCCESS/usage 摘要；未显示任何数值",
                                "buckets": [],
                            }),
                        );
                        Err("AGY 额度输出无法解析；未显示任何数值".into())
                    }
                }
            }
        }
    }

    fn snapshot(&self, inner: &Inner) -> Value {
        let dsh_probe = dsh_install();
        let dsh_ready = dsh_launch(&dsh_probe).is_some();
        let agy_path = agy_command_path();
        let agents = json!({
            "dsh": self.agent_view(inner, PreviewAgent::Dsh, json!({
                "kind": "dsh",
                "available": dsh_ready,
                "probe": dsh_probe,
                "detail": if dsh_ready { "官方安装探测完成；仅人工点击后启动 dsh --profile acp（沿用现有登录）" }
                    else { "未找到可用的官方 DSH 安装 / ACP CLI" },
            })),
            "antigravity": self.agent_view(inner, PreviewAgent::Antigravity, json!({
                "kind": "antigravity",
                "available": agy_path.is_some(),
                "path": agy_path.as_ref().map(|p| p.to_string_lossy().into_owned()),
                "detail": if agy_path.is_some() { "已验证路径 agy acp --stdio --disable-telemetry；沿用现有登录" }
                    else { "未找到 %LOCALAPPDATA%\\agy\\bin\\agy.exe" },
            })),
        });
        let sessions: Vec<Value> = inner.book.sessions.iter().map(|s| self.session_view(inner, s)).collect();
        json!({
            "schema": PREVIEW_SCHEMA,
            "mode": "human-preview",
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
            None => json!({
                "status": "notRead",
                "detail": "尚未读取；点击后仅调用 agy usage --json 只读采样",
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
            "jobActive": conn.and_then(|c| c.job.active().ok()),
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
