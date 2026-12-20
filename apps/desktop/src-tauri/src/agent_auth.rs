//! Unified native account authorization & read-only auth-status host for the
//! five Track A Agents (Codex, DeepSeek Harness, Antigravity, MiniMax Code,
//! Cursor / Grok Build).
//!
//! Hard boundaries:
//! - Never reads/copies credential files, cookies, or private daemon stores.
//! - Never forwards raw emails, masked API keys, custom provider keys, or raw
//!   stderr/stdout to the WebView.
//! - Never starts any provider process or browser login in `noProvider` mode.
//! - `agy login --status` was traced (2026-12-20) opening
//!   `%USERPROFILE%\.gemini\config\config.json` with no isolation flags; the
//!   automated probe therefore fails closed as `blocked`.
//! - Cursor / Grok Build fails closed as `blocked` when only the Electron IDE
//!   is installed and no standalone `cursor-agent` / `grok` CLI exists.
//! - Official browser sign-in runs ONLY after an explicit user click, inside a
//!   Windows Job (`ProcessTree`), with a 180s timeout, cancel support, and
//!   automatic read-back verification (never assuming exit 0 == signed in).

use crate::agent_account::{mask_email, now_secs};
use crate::native_preview::{agy_command_path_in, cursor_install_probe, mcode_command_path, CursorInstallProbe};
use crate::process_host::ProcessTree;
#[cfg(not(test))]
use crate::process_host::IntegrityLevel;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::ffi::OsString;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{State, WebviewWindow};

pub const SCHEMA: u64 = 1;
const PROBE_TIMEOUT: Duration = Duration::from_secs(8);
const LOGIN_TIMEOUT: Duration = Duration::from_secs(180);
const OUTPUT_LIMIT: u64 = 128 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum AuthAgent {
    #[serde(rename = "codex")]
    Codex,
    #[serde(rename = "deepseek-harness")]
    DeepSeekHarness,
    #[serde(rename = "antigravity")]
    Antigravity,
    #[serde(rename = "minimax-code")]
    MiniMaxCode,
    #[serde(rename = "cursor-agent")]
    CursorAgent,
}

pub const ALL_AUTH_AGENTS: [AuthAgent; 5] = [
    AuthAgent::Codex,
    AuthAgent::DeepSeekHarness,
    AuthAgent::Antigravity,
    AuthAgent::MiniMaxCode,
    AuthAgent::CursorAgent,
];

impl AuthAgent {
    pub fn key(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::DeepSeekHarness => "deepseek-harness",
            Self::Antigravity => "antigravity",
            Self::MiniMaxCode => "minimax-code",
            Self::CursorAgent => "cursor-agent",
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Status {},
    Probe { agent: AuthAgent },
    StartLogin { agent: AuthAgent },
    CancelLogin { agent: AuthAgent },
    ClearFlow { agent: AuthAgent },
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AuthRecord {
    /// unconfirmed | signedIn | signedOut | blocked
    pub status: String,
    /// subscription | payg_api | account_wallet | unknown
    pub billing_source: String,
    pub account_label: Option<String>,
    pub email_masked: Option<String>,
    pub reason: Option<String>,
    pub ide_detected: Option<bool>,
    pub checked_at: Option<u64>,
}

impl AuthRecord {
    fn unconfirmed(reason: impl Into<String>) -> Self {
        Self {
            status: "unconfirmed".into(),
            billing_source: "unknown".into(),
            account_label: None,
            email_masked: None,
            reason: Some(reason.into()),
            ide_detected: None,
            checked_at: Some(now_secs()),
        }
    }
    fn blocked(reason: impl Into<String>, ide_detected: Option<bool>) -> Self {
        Self {
            status: "blocked".into(),
            billing_source: "unknown".into(),
            account_label: None,
            email_masked: None,
            reason: Some(reason.into()),
            ide_detected,
            checked_at: Some(now_secs()),
        }
    }
    fn initial() -> Self {
        Self {
            status: "unconfirmed".into(),
            billing_source: "unknown".into(),
            account_label: None,
            email_masked: None,
            reason: Some("notChecked".into()),
            ide_detected: None,
            checked_at: None,
        }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LoginFlowState {
    /// idle | waiting | succeeded | failed | cancelled | expired
    pub state: String,
    pub reason: Option<String>,
    pub started_at: Option<u64>,
    pub finished_at: Option<u64>,
}

impl Default for LoginFlowState {
    fn default() -> Self {
        Self {
            state: "idle".into(),
            reason: None,
            started_at: None,
            finished_at: None,
        }
    }
}

struct ActiveJob {
    ticket: u64,
    job: Arc<ProcessTree>,
}

struct Inner {
    ticket_seq: u64,
    closed: bool,
    records: BTreeMap<String, AuthRecord>,
    flows: BTreeMap<String, LoginFlowState>,
    jobs: BTreeMap<String, ActiveJob>,
}

#[derive(Clone)]
pub struct Host {
    no_provider: bool,
    agy_login_status_safe: bool,
    inner: Arc<Mutex<Inner>>,
}

impl Default for Host {
    fn default() -> Self {
        // Empirical trace (2026-12-20): `agy.exe login --status` opens
        // `%USERPROFILE%\.gemini\config\config.json` with no isolation flags.
        // Keep the automated read-only probe fail-closed.
        Self::new(crate::provider_stats::no_provider_mode(), false)
    }
}

impl Host {
    pub fn new(no_provider: bool, agy_login_status_safe: bool) -> Self {
        let mut records = BTreeMap::new();
        let mut flows = BTreeMap::new();
        for agent in ALL_AUTH_AGENTS {
            records.insert(agent.key().into(), AuthRecord::initial());
            flows.insert(agent.key().into(), LoginFlowState::default());
        }
        Self {
            no_provider,
            agy_login_status_safe,
            inner: Arc::new(Mutex::new(Inner {
                ticket_seq: 0,
                closed: false,
                records,
                flows,
                jobs: BTreeMap::new(),
            })),
        }
    }

    pub fn snapshot(&self) -> Result<Value, String> {
        let inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
        let mut agents = serde_json::Map::new();
        for agent in ALL_AUTH_AGENTS {
            let key = agent.key();
            let record = inner.records.get(key).cloned().unwrap_or_else(AuthRecord::initial);
            let flow = inner.flows.get(key).cloned().unwrap_or_default();
            agents.insert(
                key.to_owned(),
                json!({
                    "auth": record,
                    "flow": flow,
                }),
            );
        }
        Ok(json!({
            "schema": SCHEMA,
            "noProviderMode": self.no_provider,
            "agents": agents,
        }))
    }

    pub fn close(&self) {
        let jobs: Vec<Arc<ProcessTree>> = match self.inner.lock() {
            Ok(mut inner) => {
                inner.closed = true;
                for flow in inner.flows.values_mut() {
                    if flow.state == "waiting" {
                        flow.state = "cancelled".into();
                        flow.reason = Some("windowClosed".into());
                        flow.finished_at = Some(now_secs());
                    }
                }
                std::mem::take(&mut inner.jobs).into_values().map(|active| active.job).collect()
            }
            Err(_) => return,
        };
        for job in jobs {
            let _ = job.terminate();
        }
    }

    pub(crate) fn login_in_progress(&self) -> bool {
        self.inner.lock().map_or(true, |inner| !inner.jobs.is_empty())
    }

    pub fn handle(&self, request: Request) -> Result<Value, String> {
        match request {
            Request::Status {} => self.snapshot(),
            Request::Probe { agent } => {
                let record = self.probe(agent)?;
                {
                    let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
                    inner.records.insert(agent.key().into(), record);
                }
                self.snapshot()
            }
            Request::StartLogin { agent } => {
                self.start_login(agent)?;
                self.snapshot()
            }
            Request::CancelLogin { agent } => {
                self.cancel_login(agent)?;
                self.snapshot()
            }
            Request::ClearFlow { agent } => {
                let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
                if inner.jobs.contains_key(agent.key()) {
                    return Err("登录正在进行中，请先取消登录".into());
                }
                inner.flows.insert(agent.key().into(), LoginFlowState::default());
                drop(inner);
                self.snapshot()
            }
        }
    }

    fn probe(&self, agent: AuthAgent) -> Result<AuthRecord, String> {
        if self.no_provider {
            return Ok(AuthRecord::blocked("noProvider", None));
        }
        match agent {
            AuthAgent::Codex => Ok(AuthRecord::unconfirmed("useCodexAccountRead")),
            AuthAgent::DeepSeekHarness => Ok(AuthRecord::unconfirmed("channelNoAuthApi")),
            AuthAgent::Antigravity => self.probe_agy(),
            AuthAgent::MiniMaxCode => self.probe_minimax(),
            AuthAgent::CursorAgent => self.probe_cursor(),
        }
    }

    fn probe_agy(&self) -> Result<AuthRecord, String> {
        if !self.agy_login_status_safe {
            return Ok(AuthRecord::blocked("loginStatusOpensUserConfig", None));
        }
        let Some(local) = std::env::var_os("LOCALAPPDATA") else {
            return Ok(AuthRecord::blocked("cliMissing", None));
        };
        let Some(agy) = agy_command_path_in(Path::new(&local)) else {
            return Ok(AuthRecord::blocked("cliMissing", None));
        };
        let mut cmd = Command::new(agy);
        cmd.args(["login", "--status"]);
        cmd.env_clear().envs(auth_env());
        match run_bounded(cmd, PROBE_TIMEOUT) {
            Ok((exit_code, stdout, _)) => Ok(parse_agy_login_status(exit_code, &stdout)),
            Err(reason) => Ok(AuthRecord::unconfirmed(reason)),
        }
    }

    fn probe_minimax(&self) -> Result<AuthRecord, String> {
        let Some((node_bin, cli_js)) = mcode_command_path() else {
            return Ok(AuthRecord::blocked("cliMissing", None));
        };
        let mut cmd = Command::new(node_bin);
        cmd.arg(cli_js).args(["provider", "list", "--json"]);
        cmd.env_clear().envs(auth_env());
        match run_bounded(cmd, PROBE_TIMEOUT) {
            Ok((Some(0), stdout, _)) => Ok(parse_minimax_provider_list(&stdout)),
            Ok((_code, _, _)) => Ok(AuthRecord::unconfirmed("probeFailed")),
            Err(reason) => Ok(AuthRecord::unconfirmed(reason)),
        }
    }

    fn probe_cursor(&self) -> Result<AuthRecord, String> {
        let probe = cursor_install_probe();
        Ok(probe_cursor_with_install(&probe, |cli| {
            let mut cmd = Command::new(cli);
            cmd.arg("status");
            cmd.env_clear().envs(auth_env());
            run_bounded(cmd, PROBE_TIMEOUT)
        }))
    }

    fn login_command(&self, agent: AuthAgent) -> Result<Command, String> {
        match agent {
            AuthAgent::Codex => {
                let mut cmd = Command::new("codex");
                cmd.arg("login");
                cmd.env_clear().envs(auth_env());
                Ok(cmd)
            }
            AuthAgent::DeepSeekHarness => {
                Err("DeepSeek Harness 仅支持在其桌面应用内完成官方登录。".into())
            }
            AuthAgent::Antigravity => {
                let local = std::env::var_os("LOCALAPPDATA")
                    .ok_or("未找到 Antigravity 官方命令行入口")?;
                let agy = agy_command_path_in(Path::new(&local))
                    .ok_or("未找到 Antigravity 官方命令行入口")?;
                let mut cmd = Command::new(agy);
                cmd.arg("login");
                cmd.env_clear().envs(auth_env());
                Ok(cmd)
            }
            AuthAgent::MiniMaxCode => {
                let (node_bin, cli_js) = mcode_command_path()
                    .ok_or("未找到 MiniMax Code 官方命令行入口")?;
                let mut cmd = Command::new(node_bin);
                cmd.arg(cli_js).arg("login");
                cmd.env_clear().envs(auth_env());
                Ok(cmd)
            }
            AuthAgent::CursorAgent => {
                let probe = cursor_install_probe();
                let cli = probe.standalone_cli.ok_or_else(|| {
                    probe.blocked_reason.unwrap_or_else(|| "未发现独立的 cursor-agent / grok 登录命令行".into())
                })?;
                let mut cmd = Command::new(cli);
                cmd.arg("login");
                cmd.env_clear().envs(auth_env());
                Ok(cmd)
            }
        }
    }

    fn start_login(&self, agent: AuthAgent) -> Result<(), String> {
        if self.no_provider {
            return Err("离线测试模式已禁止启动官方登录流程".into());
        }
        let key = agent.key().to_owned();
        let mut cmd = self.login_command(agent)?;
        cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        let ticket = {
            let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
            if inner.closed {
                return Err("工作台已关闭".into());
            }
            if inner.jobs.contains_key(&key) {
                return Err("该 Agent 已有登录流程正在进行".into());
            }
            inner.ticket_seq = inner.ticket_seq.saturating_add(1);
            let ticket = inner.ticket_seq;
            inner.flows.insert(
                key.clone(),
                LoginFlowState {
                    state: "waiting".into(),
                    reason: None,
                    started_at: Some(now_secs()),
                    finished_at: None,
                },
            );
            ticket
        };
        crate::provider_stats::note_auth_flow_start();
        let spawned = ProcessTree::spawn(&mut cmd, |_host, _root| {
            #[cfg(test)]
            { true }
            #[cfg(not(test))]
            { _host.rid == _root.rid && _root.integrity != IntegrityLevel::Unknown }
        });
        let (mut child, job) = match spawned {
            Ok(pair) => pair,
            Err(_) => {
                if let Ok(mut inner) = self.inner.lock() {
                    if let Some(flow) = inner.flows.get_mut(&key) {
                        flow.state = "failed".into();
                        flow.reason = Some("spawnFailed".into());
                        flow.finished_at = Some(now_secs());
                    }
                }
                return Err("无法启动官方登录流程".into());
            }
        };
        let job = Arc::new(job);
        {
            let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
            if inner.closed {
                drop(inner);
                let _ = job.terminate();
                return Err("工作台已关闭".into());
            }
            inner.jobs.insert(
                key.clone(),
                ActiveJob {
                    ticket,
                    job: Arc::clone(&job),
                },
            );
        }
        let host = self.clone();
        thread::spawn(move || {
            let deadline = Instant::now() + LOGIN_TIMEOUT;
            let (final_state, final_reason) = loop {
                match child.try_wait() {
                    Ok(Some(status)) => {
                        if status.success() {
                            break ("succeeded", None);
                        } else {
                            break ("failed", Some("nonZeroExit".to_owned()));
                        }
                    }
                    Ok(None) => {
                        if !host.is_ticket_active(&key, ticket) {
                            let _ = job.terminate();
                            return;
                        }
                        if Instant::now() >= deadline {
                            let _ = job.terminate();
                            break ("expired", Some("timeout".to_owned()));
                        }
                        thread::sleep(Duration::from_millis(250));
                    }
                    Err(_) => {
                        let _ = job.terminate();
                        break ("failed", Some("waitError".to_owned()));
                    }
                }
            };
            // On exit 0, perform an honest read-back for providers that have a safe probe.
            let readback = if final_state == "succeeded" {
                host.probe(agent).ok()
            } else {
                None
            };
            if let Ok(mut inner) = host.inner.lock() {
                if inner.jobs.get(&key).is_some_and(|active| active.ticket == ticket) {
                    inner.jobs.remove(&key);
                    if let Some(record) = readback {
                        inner.records.insert(key.clone(), record);
                    }
                    let started_at = inner.flows.get(agent.key()).and_then(|f| f.started_at);
                    inner.flows.insert(
                        key,
                        LoginFlowState {
                            state: final_state.into(),
                            reason: final_reason,
                            started_at,
                            finished_at: Some(now_secs()),
                        },
                    );
                }
            }
        });
        Ok(())
    }

    fn is_ticket_active(&self, key: &str, ticket: u64) -> bool {
        self.inner
            .lock()
            .is_ok_and(|inner| !inner.closed && inner.jobs.get(key).is_some_and(|j| j.ticket == ticket))
    }

    fn cancel_login(&self, agent: AuthAgent) -> Result<(), String> {
        let key = agent.key();
        let active = {
            let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
            let removed = inner.jobs.remove(key);
            if removed.is_some() {
                let started_at = inner.flows.get(key).and_then(|f| f.started_at);
                inner.flows.insert(
                    key.to_owned(),
                    LoginFlowState {
                        state: "cancelled".into(),
                        reason: Some("userCancelled".into()),
                        started_at,
                        finished_at: Some(now_secs()),
                    },
                );
            }
            removed
        };
        if let Some(active) = active {
            let _ = active.job.terminate();
        }
        Ok(())
    }
}

/// Minimal environment allowlist for auth probes and official browser login.
/// Never inherits API keys or credential tokens.
fn auth_env() -> Vec<(OsString, OsString)> {
    const ALLOW: &[&str] = &[
        "SystemRoot", "WINDIR", "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH", "APPDATA",
        "LOCALAPPDATA", "PROGRAMDATA", "ProgramFiles", "ProgramFiles(x86)", "CommonProgramFiles",
        "CommonProgramFiles(x86)", "PATH", "PATHEXT", "COMSPEC", "TEMP", "TMP", "OS",
        "LANG", "LC_ALL", "USERNAME", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
        "ALL_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR",
    ];
    std::env::vars_os()
        .filter(|(k, _)| {
            let lower = k.to_string_lossy().to_ascii_lowercase();
            ALLOW.iter().any(|allowed| allowed.eq_ignore_ascii_case(&lower))
        })
        .collect()
}

fn read_capped(mut reader: impl Read) -> String {
    let mut buf = Vec::new();
    let _ = reader.by_ref().take(OUTPUT_LIMIT).read_to_end(&mut buf);
    String::from_utf8_lossy(&buf).into_owned()
}

fn run_bounded(mut cmd: Command, timeout: Duration) -> Result<(Option<i32>, String, String), &'static str> {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let (mut child, job) = ProcessTree::spawn(&mut cmd, |_host, _root| {
        #[cfg(test)]
        { true }
        #[cfg(not(test))]
        { _host.rid == _root.rid && _root.integrity != IntegrityLevel::Unknown }
    })
    .map_err(|_| "spawnFailed")?;
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let out_handle = thread::spawn(move || stdout_pipe.map(read_capped).unwrap_or_default());
    let err_handle = thread::spawn(move || stderr_pipe.map(read_capped).unwrap_or_default());
    let deadline = Instant::now() + timeout;
    let code = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.code(),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = job.terminate();
                    let _ = out_handle.join();
                    let _ = err_handle.join();
                    return Err("timeout");
                }
                thread::sleep(Duration::from_millis(40));
            }
            Err(_) => {
                let _ = job.terminate();
                return Err("waitError");
            }
        }
    };
    let stdout = out_handle.join().unwrap_or_default();
    let stderr = err_handle.join().unwrap_or_default();
    Ok((code, stdout, stderr))
}

/// Parses `agy login --status` output without retaining the raw email address.
/// AGY CLI reports sign-in provider only (not plan vs AI credits), so billing
/// source honestly stays `unknown`.
pub fn parse_agy_login_status(exit_code: Option<i32>, stdout: &str) -> AuthRecord {
    if exit_code == Some(1) {
        return AuthRecord {
            status: "signedOut".into(),
            billing_source: "unknown".into(),
            account_label: None,
            email_masked: None,
            reason: None,
            ide_detected: None,
            checked_at: Some(now_secs()),
        };
    }
    if exit_code != Some(0) {
        return AuthRecord::unconfirmed("probeFailed");
    }
    let line = stdout.lines().find(|l| l.trim().starts_with("Signed in as ")).map(str::trim);
    let Some(line) = line else {
        return AuthRecord::unconfirmed("unexpectedOutput");
    };
    let rest = line.trim_start_matches("Signed in as ").trim_end_matches('.');
    let (email_raw, provider_raw) = match rest.rsplit_once(" (") {
        Some((email, prov)) => (email.trim(), Some(prov.trim_end_matches(')').trim())),
        None => (rest.trim(), None),
    };
    let label = match provider_raw {
        Some(p) if p.eq_ignore_ascii_case("Google OAuth") => Some("Google OAuth".to_owned()),
        Some(p) if !p.is_empty() && p.len() <= 40 && !p.chars().any(char::is_control) => Some(p.to_owned()),
        _ => None,
    };
    AuthRecord {
        status: "signedIn".into(),
        billing_source: "unknown".into(),
        account_label: label,
        email_masked: mask_email(email_raw),
        reason: Some("billingTierNotReported".into()),
        ide_detected: None,
        checked_at: Some(now_secs()),
    }
}

/// Parses `mcode provider list --json` output. Drops `maskedApiKey`, custom
/// provider entries, and raw output so zero secrets or third-party keys leak.
pub fn parse_minimax_provider_list(stdout: &str) -> AuthRecord {
    let Ok(value) = serde_json::from_str::<Value>(stdout) else {
        return AuthRecord::unconfirmed("invalidJson");
    };
    let source = value.get("minimaxModelSource").and_then(Value::as_str).unwrap_or("");
    let providers = value.get("providers").and_then(Value::as_array);
    let has_active_provider = |id: &str, require_key: bool| {
        providers
            .into_iter()
            .flatten()
            .find(|p| p.get("providerId").and_then(Value::as_str) == Some(id))
            .is_some_and(|p| {
                p.get("active").and_then(Value::as_bool) == Some(true)
                    && (!require_key || p.get("hasApiKey").and_then(Value::as_bool) == Some(true))
            })
    };
    match source {
        "token_plan" if has_active_provider("minimax_oauth", false) => AuthRecord {
            status: "signedIn".into(),
            billing_source: "subscription".into(),
            account_label: Some("MiniMax OAuth (Token Plan)".into()),
            email_masked: None,
            reason: None,
            ide_detected: None,
            checked_at: Some(now_secs()),
        },
        "minimax_api_key" if has_active_provider("minimax_api", true) => AuthRecord {
            status: "signedIn".into(),
            billing_source: "payg_api".into(),
            account_label: Some("MiniMax API Key".into()),
            email_masked: None,
            reason: None,
            ide_detected: None,
            checked_at: Some(now_secs()),
        },
        "token_plan" | "minimax_api_key" | "" => AuthRecord {
            status: "signedOut".into(),
            billing_source: "unknown".into(),
            account_label: None,
            email_masked: None,
            reason: None,
            ide_detected: None,
            checked_at: Some(now_secs()),
        },
        _ => AuthRecord::unconfirmed("unknownSource"),
    }
}

fn probe_cursor_with_install(
    install: &CursorInstallProbe,
    run_status: impl FnOnce(&Path) -> Result<(Option<i32>, String, String), &'static str>,
) -> AuthRecord {
    let Some(cli) = install.standalone_cli.as_deref() else {
        return AuthRecord::blocked("standaloneCliMissing", Some(install.ide_detected));
    };
    match run_status(Path::new(cli)) {
        Ok((Some(0), stdout, _)) => {
            let lower = stdout.to_ascii_lowercase();
            let signed_out = lower.contains("not logged in") || lower.contains("signed out");
            let signed_in = !signed_out && (lower.contains("logged in") || lower.contains("signed in"));
            if signed_in {
                AuthRecord {
                    status: "signedIn".into(),
                    billing_source: "unknown".into(),
                    account_label: Some("Cursor / Grok Build CLI".into()),
                    email_masked: None,
                    reason: Some("billingTierNotReported".into()),
                    ide_detected: Some(install.ide_detected),
                    checked_at: Some(now_secs()),
                }
            } else if signed_out {
                AuthRecord {
                    status: "signedOut".into(),
                    billing_source: "unknown".into(),
                    account_label: None,
                    email_masked: None,
                    reason: None,
                    ide_detected: Some(install.ide_detected),
                    checked_at: Some(now_secs()),
                }
            } else {
                AuthRecord::unconfirmed("unexpectedOutput")
            }
        }
        Ok(_) => AuthRecord::unconfirmed("probeFailed"),
        Err(reason) => AuthRecord::unconfirmed(reason),
    }
}

#[tauri::command]
pub async fn agent_auth_request(
    window: WebviewWindow,
    host: State<'_, Host>,
    core: State<'_, crate::Core>,
    request: Request,
) -> crate::Ipc<Value> {
    crate::only_main_window(&window)?;
    let guard = if matches!(&request, Request::Probe { .. } | Request::StartLogin { .. }) {
        Some(core.updates.begin_agent_operation()?)
    } else { None };
    let host = host.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        host.handle(request)
    })
        .await
        .map_err(|_| "账户授权操作中断".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agy_status_parser_masks_email_and_keeps_billing_honest() {
        let ok = parse_agy_login_status(Some(0), "Signed in as alice.smith@example.com (Google OAuth).\n");
        assert_eq!(ok.status, "signedIn");
        assert_eq!(ok.email_masked.as_deref(), Some("a***@example.com"));
        assert_eq!(ok.account_label.as_deref(), Some("Google OAuth"));
        assert_eq!(ok.billing_source, "unknown");
        assert!(!serde_json::to_string(&ok).unwrap().contains("alice.smith@example.com"));

        let out = parse_agy_login_status(Some(1), "Not signed in.\n");
        assert_eq!(out.status, "signedOut");
        assert!(out.email_masked.is_none());

        let err = parse_agy_login_status(Some(2), "oops");
        assert_eq!(err.status, "unconfirmed");
    }

    #[test]
    fn minimax_provider_parser_strips_keys_and_classifies_billing() {
        let token_plan = r#"{
            "minimaxModelSource": "token_plan",
            "providers": [
                {"providerId":"minimax_oauth","active":true,"hasApiKey":false},
                {"providerId":"custom_provider:google","active":false,"hasApiKey":true,"maskedApiKey":"AQ.A****SECRET"}
            ]
        }"#;
        let parsed = parse_minimax_provider_list(token_plan);
        assert_eq!(parsed.status, "signedIn");
        assert_eq!(parsed.billing_source, "subscription");
        assert!(!serde_json::to_string(&parsed).unwrap().contains("SECRET"));
        assert!(!serde_json::to_string(&parsed).unwrap().contains("custom_provider"));

        let api_key = r#"{
            "minimaxModelSource": "minimax_api_key",
            "providers": [
                {"providerId":"minimax_oauth","active":false,"hasApiKey":false},
                {"providerId":"minimax_api","active":true,"hasApiKey":true,"maskedApiKey":"sk-****9999"}
            ]
        }"#;
        let parsed_key = parse_minimax_provider_list(api_key);
        assert_eq!(parsed_key.status, "signedIn");
        assert_eq!(parsed_key.billing_source, "payg_api");
        assert!(!serde_json::to_string(&parsed_key).unwrap().contains("9999"));

        let signed_out = r#"{"minimaxModelSource":"token_plan","providers":[{"providerId":"minimax_oauth","active":false}]}"#;
        assert_eq!(parse_minimax_provider_list(signed_out).status, "signedOut");
        assert_eq!(parse_minimax_provider_list("not-json").status, "unconfirmed");
    }

    #[test]
    fn cursor_probe_blocks_when_only_ide_is_installed() {
        let ide_only = CursorInstallProbe {
            standalone_cli: None,
            ide_detected: true,
            ide_path: Some(r"D:\cursor\resources\app\bin\grok-build.cmd".into()),
            blocked_reason: Some("ide only".into()),
        };
        let blocked = probe_cursor_with_install(&ide_only, |_| panic!("must not spawn"));
        assert_eq!(blocked.status, "blocked");
        assert_eq!(blocked.reason.as_deref(), Some("standaloneCliMissing"));
        assert_eq!(blocked.ide_detected, Some(true));

        let with_cli = CursorInstallProbe {
            standalone_cli: Some(r"C:\bin\grok.exe".into()),
            ide_detected: true,
            ide_path: None,
            blocked_reason: None,
        };
        let signed_in = probe_cursor_with_install(&with_cli, |_| Ok((Some(0), "Logged in as user@example.com".into(), String::new())));
        assert_eq!(signed_in.status, "signedIn");
        assert!(!serde_json::to_string(&signed_in).unwrap().contains("user@example.com"));
    }

    #[test]
    fn agy_probe_fails_closed_when_login_status_touches_user_config() {
        let host = Host::new(false, false);
        let snap = host.handle(Request::Probe { agent: AuthAgent::Antigravity }).unwrap();
        assert_eq!(snap["agents"]["antigravity"]["auth"]["status"], "blocked");
        assert_eq!(snap["agents"]["antigravity"]["auth"]["reason"], "loginStatusOpensUserConfig");
    }

    #[test]
    fn no_provider_mode_blocks_probe_and_login_without_spawning() {
        let host = Host::new(true, true);
        let snap = host.handle(Request::Probe { agent: AuthAgent::MiniMaxCode }).unwrap();
        assert_eq!(snap["agents"]["minimax-code"]["auth"]["status"], "blocked");
        assert_eq!(snap["agents"]["minimax-code"]["auth"]["reason"], "noProvider");
        assert!(host.handle(Request::StartLogin { agent: AuthAgent::Antigravity }).is_err());
    }

    #[test]
    fn status_returns_all_five_agents_and_clear_flow_resets_idle() {
        let host = Host::new(false, false);
        let snap = host.handle(Request::Status {}).unwrap();
        for key in ["codex", "deepseek-harness", "antigravity", "minimax-code", "cursor-agent"] {
            assert_eq!(snap["agents"][key]["auth"]["status"], "unconfirmed", "{key}");
            assert_eq!(snap["agents"][key]["flow"]["state"], "idle", "{key}");
        }
        assert!(host.handle(Request::StartLogin { agent: AuthAgent::DeepSeekHarness }).is_err());
        let cleared = host.handle(Request::ClearFlow { agent: AuthAgent::Codex }).unwrap();
        assert_eq!(cleared["agents"]["codex"]["flow"]["state"], "idle");
    }
}
