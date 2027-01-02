//! Unified native account authorization & read-only auth-status host for the
//! five Track A Agents (Codex, DeepSeek Harness, Antigravity, MiniMax Code,
//! legacy Cursor Agent). Grok Build is a separate product.
//!
//! Hard boundaries:
//! - Never reads/copies credential files, cookies, or private daemon stores.
//! - Never forwards raw emails, masked API keys, custom provider keys, or raw
//!   stderr/stdout to the WebView.
//! - Never starts any provider process or browser login in `noProvider` mode.
//! - `agy login --status` was traced (2026-12-20) opening
//!   `%USERPROFILE%\.gemini\config\config.json` with no isolation flags; the
//!   automated probe therefore fails closed as `blocked`.
//! - Cursor Agent fails closed as `blocked` when only the Electron IDE
//!   is installed and no standalone Cursor CLI exists.
//! - Official browser sign-in runs ONLY after an explicit user click, inside a
//!   Windows Job (`ProcessTree`), with a 180s timeout, cancel support, and
//!   automatic read-back verification (never assuming exit 0 == signed in).

use crate::agent_account::{mask_email, now_secs};
use crate::native_preview::{agy_command_path_in, cursor_install_probe, mcode_command_path, CursorCliKind, CursorInstallProbe};
use crate::process_host::ProcessTree;
#[cfg(not(test))]
use crate::process_host::IntegrityLevel;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::ffi::OsString;
use std::io::Read;
use std::path::Path;
#[cfg(all(test, windows))]
use std::process::Child;
#[cfg(all(test, not(windows)))]
use crate::process_host::Child;
use std::process::{Command, Stdio};
#[cfg(test)]
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{State, WebviewWindow};

#[cfg(target_os = "macos")]
pub(crate) mod mac_antigravity;

pub const SCHEMA: u64 = 1;
const PROBE_TIMEOUT: Duration = Duration::from_secs(8);
const MINIMAX_PROBE_TIMEOUT: Duration = Duration::from_secs(30);
const LOGIN_TIMEOUT: Duration = Duration::from_secs(180);
const CANCEL_EXIT_WAIT: Duration = Duration::from_millis(500);
const OUTPUT_LIMIT: u64 = 128 * 1024;

#[cfg(test)]
type TestLoginSpawner = Arc<dyn Fn(AuthAgent) -> Result<(Child, ProcessTree), String> + Send + Sync>;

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

#[cfg(windows)]
fn login_runtime(agent: AuthAgent) -> Option<crate::native_preview::PreviewAgent> {
    use crate::native_preview::PreviewAgent;
    match agent {
        AuthAgent::Antigravity => Some(PreviewAgent::Antigravity),
        AuthAgent::MiniMaxCode => Some(PreviewAgent::MiniMaxCode),
        _ => None,
    }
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

enum ActiveLogin {
    Starting { ticket: u64, cancel_requested: bool },
    Running { ticket: u64, job: Arc<ProcessTree> },
    CancelPending { ticket: u64, job: Arc<ProcessTree>, reason: String },
}

impl ActiveLogin {
    fn ticket(&self) -> u64 {
        match self {
            Self::Starting { ticket, .. }
            | Self::Running { ticket, .. }
            | Self::CancelPending { ticket, .. } => *ticket,
        }
    }
}

struct Inner {
    #[cfg(target_os = "macos")]
    mac_agy: Option<mac_antigravity::Subscription>,
    ticket_seq: u64,
    snapshot_seq: u64,
    // Local attempt number only. Never expose the vendor's login identifier.
    codex_attempt: u64,
    codex_readback: Option<Value>,
    // Never publish a probe begun under an older executable or login.
    minimax_revision: u64,
    closed: bool,
    update_holds: usize,
    records: BTreeMap<String, AuthRecord>,
    flows: BTreeMap<String, LoginFlowState>,
    jobs: BTreeMap<String, ActiveLogin>,
}

impl Inner {
    fn withdraw_minimax(&mut self) -> Result<u64, String> {
        self.minimax_revision = self.minimax_revision.checked_add(1).ok_or("请重新打开工作台")?;
        self.records.insert(AuthAgent::MiniMaxCode.key().into(), AuthRecord::initial());
        Ok(self.minimax_revision)
    }

    fn allow_minimax_probe(&self) -> Result<(), String> {
        if self.closed || self.update_holds > 0 || self.jobs.contains_key(AuthAgent::MiniMaxCode.key()) {
            return Err("MiniMax 登录或应用状态正在变化，请稍后重新核对。".into());
        }
        Ok(())
    }
}

#[allow(dead_code)]
pub(crate) struct UpdateHold {
    inner: Arc<Mutex<Inner>>,
}

impl Drop for UpdateHold {
    fn drop(&mut self) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.update_holds = inner.update_holds.saturating_sub(1);
        }
    }
}

#[allow(dead_code)]
pub(crate) fn request_blocked_during_update(request: &Request) -> bool {
    matches!(request, Request::StartLogin { .. } | Request::Probe { .. })
}

#[derive(Clone)]
pub struct Host {
    no_provider: bool,
    agy_login_status_safe: bool,
    cancel_wait: Duration,
    inner: Arc<Mutex<Inner>>,
    #[cfg(test)]
    test_spawner: Option<TestLoginSpawner>,
    #[cfg(test)]
    force_exit_unconfirmed: Arc<AtomicBool>,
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
            cancel_wait: CANCEL_EXIT_WAIT,
            inner: Arc::new(Mutex::new(Inner {
                #[cfg(target_os = "macos")]
                mac_agy: None,
                ticket_seq: 0,
                snapshot_seq: 0,
                codex_attempt: 0,
                codex_readback: None,
                minimax_revision: 0,
                closed: false,
                update_holds: 0,
                records,
                flows,
                jobs: BTreeMap::new(),
            })),
            #[cfg(test)]
            test_spawner: None,
            #[cfg(test)]
            force_exit_unconfirmed: Arc::new(AtomicBool::new(false)),
        }
    }

    pub(crate) fn auth_record(&self, agent: AuthAgent) -> Option<AuthRecord> {
        self.inner
            .lock()
            .ok()
            .and_then(|inner| inner.records.get(agent.key()).cloned())
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn replace_agy_binding(&self, save: impl FnOnce() -> crate::Ipc<()>) -> crate::Ipc<()> {
        let key = AuthAgent::Antigravity.key();
        let mut inner = self.inner.try_lock().map_err(|_| "busy")?;
        if self.no_provider || inner.closed { return Err("restricted".into()); }
        if inner.update_holds > 0 || !inner.jobs.is_empty() { return Err("busy".into()); }
        save()?;
        inner.mac_agy = None;
        inner.records.insert(key.into(), AuthRecord::initial());
        inner.flows.insert(key.into(), LoginFlowState::default());
        Ok(())
    }

    #[cfg(test)]
    pub(crate) fn set_record_for_test(&self, agent: AuthAgent, record: AuthRecord) {
        let mut inner = self.inner.lock().unwrap();
        inner.records.insert(agent.key().into(), record);
    }

    #[cfg(test)]
    pub(crate) fn is_closed(&self) -> bool {
        self.inner.lock().map_or(true, |inner| inner.closed)
    }

    #[allow(dead_code)]
    pub(crate) fn login_in_progress(&self) -> bool {
        self.inner.lock().map_or(true, |inner| !inner.jobs.is_empty())
    }

    #[allow(dead_code)]
    pub(crate) fn acquire_update_hold(&self) -> Result<UpdateHold, String> {
        let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
        inner.update_holds = inner.update_holds.saturating_add(1);
        Ok(UpdateHold {
            inner: Arc::clone(&self.inner),
        })
    }

    fn job_exited_now(&self, job: &ProcessTree) -> bool {
        #[cfg(test)]
        if self.force_exit_unconfirmed.load(Ordering::SeqCst) {
            return false;
        }
        matches!(job.active(), Ok(0))
    }

    fn confirm_tree_exited(&self, job: &ProcessTree) -> bool {
        let _ = job.terminate();
        let deadline = Instant::now() + self.cancel_wait;
        loop {
            if self.job_exited_now(job) {
                return true;
            }
            if Instant::now() >= deadline {
                return false;
            }
            thread::sleep(Duration::from_millis(10));
        }
    }

    fn reconcile_cancel_pending(&self, inner: &mut Inner) {
        let ready: Vec<(String, u64, String)> = inner
            .jobs
            .iter()
            .filter_map(|(key, entry)| match entry {
                ActiveLogin::CancelPending { ticket, job, reason } if self.job_exited_now(job) => {
                    Some((key.clone(), *ticket, reason.clone()))
                }
                _ => None,
            })
            .collect();
        for (key, ticket, reason) in ready {
            if inner.jobs.get(&key).is_some_and(|e| e.ticket() == ticket) {
                inner.jobs.remove(&key);
                let started_at = inner.flows.get(&key).and_then(|f| f.started_at);
                inner.flows.insert(
                    key,
                    LoginFlowState {
                        state: "cancelled".into(),
                        reason: Some(reason),
                        started_at,
                        finished_at: Some(now_secs()),
                    },
                );
            }
        }
    }

    pub fn snapshot(&self) -> Result<Value, String> {
        let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
        self.reconcile_cancel_pending(&mut inner);
        inner.snapshot_seq = inner.snapshot_seq.saturating_add(1);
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
            "revision": inner.snapshot_seq,
            "codexAttempt": inner.codex_attempt,
            "codexReadback": inner.codex_readback,
            "agents": agents,
        }))
    }

    /// Attempts to shut down all active login trees and latch `closed = true`.
    /// Returns `false` (leaving `closed = false` and the host usable for retry
    /// or cancellation) if the lock is contended, a login spawn is in flight,
    /// or any process tree exit has not yet been confirmed.
    pub fn close(&self) -> bool {
        let (pending_jobs, has_starting) = {
            let Ok(mut inner) = self.inner.try_lock() else {
                return false;
            };
            if inner.closed {
                return true;
            }
            self.reconcile_cancel_pending(&mut inner);
            let mut has_starting = false;
            let mut pending = Vec::new();
            let keys: Vec<String> = inner.jobs.keys().cloned().collect();
            for key in keys {
                match inner.jobs.get_mut(&key) {
                    Some(ActiveLogin::Starting { cancel_requested, .. }) => {
                        *cancel_requested = true;
                        has_starting = true;
                        let started_at = inner.flows.get(&key).and_then(|f| f.started_at);
                        inner.flows.insert(
                            key,
                            LoginFlowState {
                                state: "cancelling".into(),
                                reason: Some("windowClosed".into()),
                                started_at,
                                finished_at: None,
                            },
                        );
                    }
                    Some(ActiveLogin::Running { ticket, job }) => {
                        let ticket = *ticket;
                        let job = Arc::clone(job);
                        pending.push((key.clone(), ticket, Arc::clone(&job)));
                        inner.jobs.insert(
                            key.clone(),
                            ActiveLogin::CancelPending {
                                ticket,
                                job,
                                reason: "windowClosed".into(),
                            },
                        );
                        let started_at = inner.flows.get(&key).and_then(|f| f.started_at);
                        inner.flows.insert(
                            key,
                            LoginFlowState {
                                state: "cancelling".into(),
                                reason: Some("exitUnconfirmed".into()),
                                started_at,
                                finished_at: None,
                            },
                        );
                    }
                    Some(ActiveLogin::CancelPending { ticket, job, reason }) => {
                        *reason = "windowClosed".into();
                        pending.push((key, *ticket, Arc::clone(job)));
                    }
                    None => {}
                }
            }
            (pending, has_starting)
        };
        let mut results = Vec::with_capacity(pending_jobs.len());
        for (key, ticket, job) in pending_jobs {
            let exited = self.confirm_tree_exited(&job);
            results.push((key, ticket, exited));
        }
        let Ok(mut inner) = self.inner.lock() else {
            return false;
        };
        for (key, ticket, exited) in results {
            if exited && inner.jobs.get(&key).is_some_and(|e| e.ticket() == ticket) {
                inner.jobs.remove(&key);
                let started_at = inner.flows.get(&key).and_then(|f| f.started_at);
                inner.flows.insert(
                    key,
                    LoginFlowState {
                        state: "cancelled".into(),
                        reason: Some("windowClosed".into()),
                        started_at,
                        finished_at: Some(now_secs()),
                    },
                );
            }
        }
        if has_starting || !inner.jobs.is_empty() {
            return false;
        }
        inner.closed = true;
        true
    }

    pub fn handle(&self, request: Request) -> Result<Value, String> {
        if request_blocked_during_update(&request) {
            let inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
            if inner.update_holds > 0 {
                return Err("应用正在更新，暂停发起新的授权或登录操作；取消与只读状态仍可用".into());
            }
        }
        match request {
            Request::Status {} => self.snapshot(),
            Request::Probe { agent: AuthAgent::MiniMaxCode } if !self.no_provider => {
                self.refresh_minimax(None, || self.probe_minimax())?;
                self.snapshot()
            }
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
                self.reconcile_cancel_pending(&mut inner);
                if inner.jobs.contains_key(agent.key()) {
                    return Err("登录正在进行或退出待核对，请先取消并确认退出".into());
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

    /// Lazily refreshes the MiniMax Code native OAuth probe on a background
    /// connection thread when no fresh record exists yet. Never runs in
    /// `noProvider` mode or while an update hold is active.
    pub(crate) fn ensure_minimax_probe(&self, max_age: Duration) -> Result<AuthRecord, String> {
        self.refresh_minimax(Some(max_age), || self.probe_minimax())
    }

    // Called only for a newly confirmed Windows program, before publishing
    // its choice. No credential or vendor configuration is changed.
    #[cfg(any(windows, test))]
    pub(crate) fn changing_minimax_program(&self) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
        inner.allow_minimax_probe()?;
        inner.withdraw_minimax()?;
        inner.flows.insert(AuthAgent::MiniMaxCode.key().into(), LoginFlowState::default());
        Ok(())
    }

    fn refresh_minimax(
        &self,
        max_age: Option<Duration>,
        read: impl FnOnce() -> Result<AuthRecord, String>,
    ) -> Result<AuthRecord, String> {
        if self.no_provider {
            return Ok(AuthRecord::blocked("noProvider", None));
        }
        let key = AuthAgent::MiniMaxCode.key();
        let revision = {
            let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
            inner.allow_minimax_probe()?;
            if let (Some(max_age), Some(existing)) = (max_age, inner.records.get(key)) {
                let fresh = existing.reason.as_deref() != Some("notChecked")
                    && existing.checked_at.is_some_and(|checked_at| {
                        let now = now_secs();
                        checked_at <= now.saturating_add(60)
                            && now.saturating_sub(checked_at) <= max_age.as_secs()
                    });
                if fresh && existing.status != "unconfirmed"
                    && existing.reason.as_deref() != Some("programUnconfirmed")
                {
                    return Ok(existing.clone());
                }
            }
            inner.withdraw_minimax()?
        };
        // No lock across the external command. A newer explicit refresh,
        // login or runtime change invalidates this result even on success.
        let record = read()?;
        let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
        inner.allow_minimax_probe()?;
        if revision != inner.minimax_revision {
            return Err("核对期间 MiniMax 账户或程序已变化，请重新核对。".into());
        }
        inner.records.insert(key.into(), record.clone());
        Ok(record)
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
        #[cfg(windows)]
        let Ok(_files) = crate::windows_runtime::pin_acp_launch(
            crate::native_preview::PreviewAgent::Antigravity, &cmd,
        ) else {
            return Ok(AuthRecord::blocked("programUnconfirmed", None));
        };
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
        #[cfg(windows)]
        let Ok(_files) = crate::windows_runtime::pin_acp_launch(
            crate::native_preview::PreviewAgent::MiniMaxCode, &cmd,
        ) else {
            return Ok(AuthRecord::blocked("programUnconfirmed", None));
        };
        match run_bounded(cmd, MINIMAX_PROBE_TIMEOUT) {
            Ok((Some(0), stdout, _)) => Ok(parse_minimax_provider_list(&stdout)),
            Ok((_code, _, _)) => Ok(AuthRecord::unconfirmed("probeFailed")),
            Err(reason) => Ok(AuthRecord::unconfirmed(reason)),
        }
    }

    fn probe_cursor(&self) -> Result<AuthRecord, String> {
        let probe = cursor_install_probe();
        let kind = probe.cli_kind.unwrap_or(CursorCliKind::CursorAgent);
        Ok(probe_cli_with_install(&probe, kind.display_label(), |cli| {
            let mut cmd = Command::new(cli);
            cmd.args(kind.status_args());
            cmd.env_clear().envs(auth_env());
            run_bounded(cmd, PROBE_TIMEOUT)
        }))
    }

    fn login_command(&self, agent: AuthAgent) -> Result<Command, String> {
        match agent {
            // Codex is owned by the App Server protocol. Never fall back to a PATH shim.
            AuthAgent::Codex => Err("请通过 Codex 原生运行时登录".into()),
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
                    probe.blocked_reason.unwrap_or_else(|| "未发现 Cursor 独立登录命令行".into())
                })?;
                let args = probe.cli_kind.unwrap_or(CursorCliKind::CursorAgent).login_args();
                let mut cmd = Command::new(cli);
                cmd.args(args);
                cmd.env_clear().envs(auth_env());
                Ok(cmd)
            }
        }
    }

    fn reserve_login(&self, agent: AuthAgent) -> Result<(u64, LoginFlowState), String> {
        if self.no_provider {
            return Err("离线测试模式已禁止启动官方登录流程".into());
        }
        if matches!(agent, AuthAgent::DeepSeekHarness) {
            return Err("DeepSeek Harness 仅支持在其桌面应用内完成官方登录。".into());
        }
        let key = agent.key().to_owned();
        // Reserve the slot BEFORE building commands or spawning any subprocess,
        // so concurrent clicks for the same Agent cannot launch two processes.
        let (ticket, previous_flow) = {
            let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
            self.reconcile_cancel_pending(&mut inner);
            if inner.closed {
                return Err("工作台已关闭".into());
            }
            if inner.update_holds > 0 {
                return Err("应用正在更新，暂停发起新的登录流程；取消与只读状态仍可用".into());
            }
            if let Some(existing) = inner.jobs.get(&key) {
                return match existing {
                    ActiveLogin::CancelPending { .. } => {
                        Err("上一次登录的进程树退出尚未确认，请先重试取消或核对状态".into())
                    }
                    ActiveLogin::Starting { .. } | ActiveLogin::Running { .. } => {
                        Err("该 Agent 已有登录流程正在进行".into())
                    }
                };
            }
            if agent == AuthAgent::MiniMaxCode {
                // A cancelled login cannot certify that the previous account survived.
                inner.withdraw_minimax()?;
            }
            if agent == AuthAgent::Codex { inner.codex_readback = None; }
            inner.ticket_seq = inner.ticket_seq.saturating_add(1);
            let ticket = inner.ticket_seq;
            if agent == AuthAgent::Codex { inner.codex_attempt = ticket; }
            let previous_flow = inner.flows.get(&key).cloned().unwrap_or_default();
            inner.jobs.insert(
                key.clone(),
                ActiveLogin::Starting {
                    ticket,
                    cancel_requested: false,
                },
            );
            inner.flows.insert(
                key.clone(),
                LoginFlowState {
                    state: "waiting".into(),
                    reason: None,
                    started_at: Some(now_secs()),
                    finished_at: None,
                },
            );
            (ticket, previous_flow)
        };
        Ok((ticket, previous_flow))
    }

    fn codex_cancelled(&self, ticket: u64) -> bool {
        self.inner.lock().map_or(true, |inner| !matches!(inner.jobs.get("codex"),
            Some(ActiveLogin::Starting {ticket: t, cancel_requested:false}) if *t == ticket))
    }

    fn finish_codex(&self, ticket: u64, result: Result<Value, &'static str>) {
        let Ok(mut inner) = self.inner.lock() else { return };
        if !matches!(inner.jobs.get("codex"), Some(ActiveLogin::Starting {ticket:t,..}) if *t==ticket) {return;}
        let cancelled = matches!(inner.jobs.remove("codex"), Some(ActiveLogin::Starting {cancel_requested:true,..}));
        let (state, reason) = match result {
            Ok(snapshot) if !cancelled => {
                inner.codex_readback = Some(snapshot);
                ("succeeded", None)
            }
            Ok(_) => ("failed", Some("cancelUnconfirmed")),
            Err("cancelled") => ("cancelled", None),
            Err("timeout") => ("expired", Some("timeout")),
            Err(reason) => ("failed", Some(reason)),
        };
        if let Some(flow) = inner.flows.get_mut("codex") {
            flow.state = state.into();
            flow.reason = reason.map(str::to_owned);
            flow.finished_at = Some(now_secs());
        }
    }

    // Keep the reviewed image and entry script pinned until spawn returns.
    // Approval failures take the normal pre-spawn path that releases the ticket.
    fn checked_login_command(&self, agent: AuthAgent) -> Result<(Command, Vec<std::fs::File>), String> {
        let command = self.login_command(agent)?;
        #[cfg(windows)]
        if let Some(runtime) = login_runtime(agent) {
            let held = crate::windows_runtime::pin_acp_launch(runtime, &command)?;
            return Ok((command, held));
        }
        Ok((command, Vec::new()))
    }

    fn start_login(&self, agent: AuthAgent) -> Result<(), String> {
        let key = agent.key().to_owned();
        let (ticket, previous_flow) = self.reserve_login(agent)?;
        let spawned = {
            #[cfg(test)]
            let custom = self.test_spawner.clone();
            #[cfg(not(test))]
            let custom: Option<()> = None;
            #[cfg(test)]
            if let Some(spawner) = custom {
                spawner(agent).map_err(|err| (false, err))
            } else {
                match self.checked_login_command(agent) {
                    Ok((mut cmd, _files)) => {
                        cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
                        crate::provider_stats::note_auth_flow_start();
                        ProcessTree::spawn(&mut cmd, |_host, _root| true)
                            .map_err(|_| (true, "无法启动官方登录流程".to_owned()))
                    }
                    Err(err) => Err((false, err)),
                }
            }
            #[cfg(not(test))]
            {
                let _ = custom;
                match self.checked_login_command(agent) {
                    Ok((mut cmd, _files)) => {
                        cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
                        crate::provider_stats::note_auth_flow_start();
                        ProcessTree::spawn(&mut cmd, |host, root| {
                            host.rid == root.rid && root.integrity != IntegrityLevel::Unknown
                        })
                        .map_err(|_| (true, "无法启动官方登录流程".to_owned()))
                    }
                    Err(err) => Err((false, err)),
                }
            }
        };
        let (mut child, job) = match spawned {
            Ok(pair) => pair,
            Err((spawn_failed, err)) => {
                if let Ok(mut inner) = self.inner.lock() {
                    if inner.jobs.get(&key).is_some_and(|e| e.ticket() == ticket) {
                        inner.jobs.remove(&key);
                        if spawn_failed {
                            let started_at = inner.flows.get(&key).and_then(|f| f.started_at);
                            inner.flows.insert(
                                key,
                                LoginFlowState {
                                    state: "failed".into(),
                                    reason: Some("spawnFailed".into()),
                                    started_at,
                                    finished_at: Some(now_secs()),
                                },
                            );
                        } else {
                            inner.flows.insert(key, previous_flow);
                        }
                    }
                }
                return Err(err);
            }
        };
        let job = Arc::new(job);
        let abort_reason: Option<&'static str> = {
            let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
            let closed = inner.closed;
            let cancel_requested = matches!(
                inner.jobs.get(&key),
                Some(ActiveLogin::Starting { ticket: t, cancel_requested: true }) if *t == ticket
            );
            let still_reserved = matches!(
                inner.jobs.get(&key),
                Some(ActiveLogin::Starting { ticket: t, .. }) if *t == ticket
            );
            if closed || cancel_requested || !still_reserved {
                if closed {
                    Some("windowClosed")
                } else {
                    Some("userCancelled")
                }
            } else {
                inner.jobs.insert(
                    key.clone(),
                    ActiveLogin::Running {
                        ticket,
                        job: Arc::clone(&job),
                    },
                );
                None
            }
        };
        if let Some(reason) = abort_reason {
            let exited = self.confirm_tree_exited(&job);
            if let Ok(mut inner) = self.inner.lock() {
                let started_at = inner.flows.get(&key).and_then(|f| f.started_at);
                if exited {
                    if inner.jobs.get(&key).is_some_and(|e| e.ticket() == ticket) {
                        inner.jobs.remove(&key);
                    }
                    inner.flows.insert(
                        key,
                        LoginFlowState {
                            state: "cancelled".into(),
                            reason: Some(reason.into()),
                            started_at,
                            finished_at: Some(now_secs()),
                        },
                    );
                } else {
                    inner.jobs.insert(
                        key.clone(),
                        ActiveLogin::CancelPending {
                            ticket,
                            job: Arc::clone(&job),
                            reason: reason.into(),
                        },
                    );
                    inner.flows.insert(
                        key,
                        LoginFlowState {
                            state: "cancelling".into(),
                            reason: Some("exitUnconfirmed".into()),
                            started_at,
                            finished_at: None,
                        },
                    );
                }
            }
            if reason == "windowClosed" {
                return Err("工作台已关闭".into());
            }
            return Ok(());
        }
        let stdout_pipe = child.stdout.take();
        let stderr_pipe = child.stderr.take();
        let out_handle = thread::spawn(move || stdout_pipe.map(read_capped).unwrap_or_default());
        let err_handle = thread::spawn(move || stderr_pipe.map(read_capped).unwrap_or_default());
        let host = self.clone();
        thread::spawn(move || {
            let deadline = Instant::now() + LOGIN_TIMEOUT;
            let (final_state, final_reason, needs_terminate) = loop {
                match child.try_wait() {
                    Ok(Some(status)) => {
                        if status.success() {
                            break ("succeeded", None, false);
                        } else {
                            let stdout = out_handle.join().unwrap_or_default();
                            let stderr = err_handle.join().unwrap_or_default();
                            let reason = classify_login_failure(&stdout, &stderr);
                            break ("failed", Some(reason.to_owned()), false);
                        }
                    }
                    Ok(None) => {
                        if !host.is_ticket_running(&key, ticket) {
                            return;
                        }
                        if Instant::now() >= deadline {
                            break ("expired", Some("timeout".to_owned()), true);
                        }
                        thread::sleep(Duration::from_millis(100));
                    }
                    Err(_) => {
                        break ("failed", Some("waitError".to_owned()), true);
                    }
                }
            };
            if needs_terminate {
                let exited = host.confirm_tree_exited(&job);
                if !exited {
                    if let Ok(mut inner) = host.inner.lock() {
                        if matches!(
                            inner.jobs.get(&key),
                            Some(ActiveLogin::Running { ticket: t, .. }) if *t == ticket
                        ) {
                            let started_at = inner.flows.get(&key).and_then(|f| f.started_at);
                            inner.jobs.insert(
                                key.clone(),
                                ActiveLogin::CancelPending {
                                    ticket,
                                    job: Arc::clone(&job),
                                    reason: final_reason.unwrap_or_else(|| "exitUnconfirmed".into()),
                                },
                            );
                            inner.flows.insert(
                                key,
                                LoginFlowState {
                                    state: "cancelling".into(),
                                    reason: Some("exitUnconfirmed".into()),
                                    started_at,
                                    finished_at: None,
                                },
                            );
                        }
                    }
                    return;
                }
            }
            // On exit 0, perform an honest read-back for providers that have a safe probe.
            // Antigravity's `agy login --status` touches user config.json without isolation
            // flags, so do NOT overwrite the record with `blocked/loginStatusOpensUserConfig`
            // right after a successful sign-in. Let the isolated runtime reconnect verify it.
            let readback = if final_state == "succeeded" {
                if agent == AuthAgent::Antigravity && !host.agy_login_status_safe {
                    Some(AuthRecord::unconfirmed("loginCompletedReconnectToVerify"))
                } else {
                    host.probe(agent).ok()
                }
            } else {
                None
            };
            if let Ok(mut inner) = host.inner.lock() {
                if matches!(
                    inner.jobs.get(&key),
                    Some(ActiveLogin::Running { ticket: t, .. }) if *t == ticket
                ) {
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

    fn is_ticket_running(&self, key: &str, ticket: u64) -> bool {
        self.inner.lock().is_ok_and(|inner| {
            !inner.closed
                && matches!(
                    inner.jobs.get(key),
                    Some(ActiveLogin::Running { ticket: t, .. }) if *t == ticket
                )
        })
    }

    fn cancel_login(&self, agent: AuthAgent) -> Result<(), String> {
        let key = agent.key().to_owned();
        let target: Option<(u64, Arc<ProcessTree>)> = {
            let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
            self.reconcile_cancel_pending(&mut inner);
            match inner.jobs.get_mut(&key) {
                None => None,
                Some(ActiveLogin::Starting { cancel_requested, .. }) => {
                    *cancel_requested = true;
                    let started_at = inner.flows.get(&key).and_then(|f| f.started_at);
                    inner.flows.insert(
                        key.clone(),
                        LoginFlowState {
                            state: "cancelling".into(),
                            reason: Some("exitUnconfirmed".into()),
                            started_at,
                            finished_at: None,
                        },
                    );
                    None
                }
                Some(ActiveLogin::Running { ticket, job }) => {
                    let ticket = *ticket;
                    let job = Arc::clone(job);
                    inner.jobs.insert(
                        key.clone(),
                        ActiveLogin::CancelPending {
                            ticket,
                            job: Arc::clone(&job),
                            reason: "userCancelled".into(),
                        },
                    );
                    let started_at = inner.flows.get(&key).and_then(|f| f.started_at);
                    inner.flows.insert(
                        key.clone(),
                        LoginFlowState {
                            state: "cancelling".into(),
                            reason: Some("exitUnconfirmed".into()),
                            started_at,
                            finished_at: None,
                        },
                    );
                    Some((ticket, job))
                }
                Some(ActiveLogin::CancelPending { ticket, job, reason }) => {
                    *reason = "userCancelled".into();
                    Some((*ticket, Arc::clone(job)))
                }
            }
        };
        if let Some((ticket, job)) = target {
            let exited = self.confirm_tree_exited(&job);
            let mut inner = self.inner.lock().map_err(|_| "授权状态暂不可用".to_owned())?;
            if inner.jobs.get(&key).is_some_and(|e| e.ticket() == ticket) {
                let started_at = inner.flows.get(&key).and_then(|f| f.started_at);
                if exited {
                    inner.jobs.remove(&key);
                    inner.flows.insert(
                        key,
                        LoginFlowState {
                            state: "cancelled".into(),
                            reason: Some("userCancelled".into()),
                            started_at,
                            finished_at: Some(now_secs()),
                        },
                    );
                } else {
                    inner.flows.insert(
                        key,
                        LoginFlowState {
                            state: "cancelling".into(),
                            reason: Some("exitUnconfirmed".into()),
                            started_at,
                            finished_at: None,
                        },
                    );
                }
            }
        }
        Ok(())
    }
}

/// Minimal environment allowlist for auth probes and official browser login.
/// Never inherits API keys or credential tokens.
fn auth_env() -> Vec<(OsString, OsString)> {
    const ALLOW: &[&str] = &[
        "SystemRoot", "SystemDrive", "WINDIR", "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH", "APPDATA",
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

/// Classifies non-zero official login CLI exits inside the host without ever
/// forwarding raw stdout, stderr, URLs, or secrets to the WebView.
pub fn classify_login_failure(stdout: &str, stderr: &str) -> &'static str {
    let combined = format!("{stdout}\n{stderr}").to_ascii_lowercase();
    if combined.contains("cancelled")
        || combined.contains("canceled")
        || combined.contains("no authorization code")
        || combined.contains("access_denied")
    {
        return "cancelled";
    }
    if combined.contains("browser")
        && (combined.contains("failed") || combined.contains("could not open") || combined.contains("unable to open"))
    {
        return "browserFailed";
    }
    if combined.contains("network")
        || combined.contains("timeout")
        || combined.contains("timed out")
        || combined.contains("connect")
        || combined.contains("dns")
        || combined.contains("proxy")
    {
        return "networkError";
    }
    "nonZeroExit"
}

fn probe_cli_with_install(
    install: &CursorInstallProbe,
    label: &str,
    run_status: impl FnOnce(&Path) -> Result<(Option<i32>, String, String), &'static str>,
) -> AuthRecord {
    let Some(cli) = install.standalone_cli.as_deref() else {
        return AuthRecord::blocked("standaloneCliMissing", Some(install.ide_detected));
    };
    match run_status(Path::new(cli)) {
        Ok((Some(0), stdout, _)) => {
            let parsed_json = serde_json::from_str::<Value>(stdout.trim()).ok();
            let json_auth = parsed_json
                .as_ref()
                .and_then(|v| v.get("authenticated"))
                .and_then(Value::as_bool);
            let email_masked = parsed_json
                .as_ref()
                .and_then(|v| v.get("email").and_then(Value::as_str))
                .and_then(mask_email)
                .or_else(|| {
                    stdout
                        .split_whitespace()
                        .find(|tok| tok.contains('@'))
                        .map(|tok| tok.trim_matches(|c: char| matches!(c, '(' | ')' | ',' | '.' | ';' | ':' | '"' | '\'')))
                        .and_then(mask_email)
                });
            let lower = stdout.to_ascii_lowercase();
            let signed_out = json_auth == Some(false)
                || lower.contains("not logged in")
                || lower.contains("signed out")
                || lower.contains("not authenticated");
            let signed_in = json_auth == Some(true)
                || (!signed_out
                    && (lower.contains("logged in")
                        || lower.contains("signed in")));
            if signed_in {
                AuthRecord {
                    status: "signedIn".into(),
                    billing_source: "unknown".into(),
                    account_label: Some(label.into()),
                    email_masked,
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

#[cfg(test)]
fn probe_cursor_with_install(
    install: &CursorInstallProbe,
    run_status: impl FnOnce(&Path) -> Result<(Option<i32>, String, String), &'static str>,
) -> AuthRecord {
    probe_cli_with_install(install, "Cursor CLI", run_status)
}

pub(crate) async fn dispatch(
    window: WebviewWindow,
    host: State<'_, Host>,
    core: State<'_, crate::Core>,
    request: Request,
) -> crate::Ipc<Value> {
    crate::only_main_window(&window)?;
    #[cfg(target_os = "macos")]
    if let Request::Probe { agent } | Request::StartLogin { agent } = &request {
        if *agent != AuthAgent::Codex || !crate::native::personal_mac_b1_chat_enabled() {
            return Err("此 Agent 的原生登录与账户探测尚未在当前模式下开放。".into());
        }
    }
    let guard = if matches!(&request, Request::Probe { .. } | Request::StartLogin { .. }) {
        Some(core.updates.begin_agent_operation()?)
    } else { None };
    let host = host.inner().clone();
    if matches!(request, Request::StartLogin { agent: AuthAgent::Codex }) {
        let (ticket, _) = host.reserve_login(AuthAgent::Codex)?;
        crate::provider_stats::note_auth_flow_start();
        let registry = core.registry.clone();
        let cwd = core.cwd.clone();
        #[cfg(windows)]
        let app = tauri::Manager::app_handle(&window).clone();
        let worker = host.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let _guard = guard;
            let outcome = match registry.try_lock() {
                Ok(mut registry) => (|| {
                    let cancelled = || worker.codex_cancelled(ticket);
                    // Browser login may launch its own temporary App Server.
                    #[cfg(windows)]
                    let _image = crate::windows_runtime::confirm_codex(&app, &mut registry, cancelled)
                        .map_err(|reason| if reason == crate::windows_runtime::PROGRAM_CANCELLED {
                            "cancelled"
                        } else { "runtimeBlocked" })?;
                    registry.login_chatgpt(&cwd, cancelled, Instant::now() + LOGIN_TIMEOUT)
                })(),
                Err(_) => Err("runtimeBusy"),
            };
            worker.finish_codex(ticket, outcome);
        });
        return host.snapshot();
    }
    #[cfg(windows)]
    let app = tauri::Manager::app_handle(&window).clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        #[cfg(windows)]
        if let Request::StartLogin { agent } = &request {
            if let Some(runtime) = login_runtime(*agent) {
                crate::windows_runtime::confirm_acp(&app, runtime)?;
            }
        }
        host.handle(request)
    })
        .await
        .map_err(|_| "账户授权操作中断".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codex_login_ticket_cannot_be_replayed_or_confirmed_after_cancel() {
        let host = Host::new(false, false);
        let (first, _) = host.reserve_login(AuthAgent::Codex).unwrap();
        assert!(host.reserve_login(AuthAgent::Codex).is_err());
        assert!(!host.codex_cancelled(first));
        host.cancel_login(AuthAgent::Codex).unwrap();
        assert!(host.codex_cancelled(first));
        host.finish_codex(first, Ok(json!({"stale":true})));
        let status = host.snapshot().unwrap();
        assert_eq!(status["agents"]["codex"]["flow"]["reason"], "cancelUnconfirmed");
        assert!(status["codexReadback"].is_null());
        assert_eq!(status["codexAttempt"], first);
        let (second, _) = host.reserve_login(AuthAgent::Codex).unwrap();
        host.finish_codex(first, Ok(json!({"stale":true})));
        assert!(host.login_in_progress());
        host.finish_codex(second, Ok(json!({"account":{"type":"chatgpt"}})));
        let status = host.snapshot().unwrap();
        assert_eq!(status["agents"]["codex"]["flow"]["state"], "succeeded");
        assert_eq!(status["codexReadback"]["account"]["type"], "chatgpt");
        assert_eq!(status["codexAttempt"], second);
        assert!(host.login_command(AuthAgent::Codex).is_err());
        let _hold = host.acquire_update_hold().unwrap();
        assert!(host.reserve_login(AuthAgent::Codex).is_err());
    }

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
            cli_kind: None,
            ide_detected: true,
            ide_path: Some(r"D:\cursor\resources\app\bin\grok-build.cmd".into()),
            blocked_reason: Some("ide only".into()),
        };
        let blocked = probe_cursor_with_install(&ide_only, |_| panic!("must not spawn"));
        assert_eq!(blocked.status, "blocked");
        assert_eq!(blocked.reason.as_deref(), Some("standaloneCliMissing"));
        assert_eq!(blocked.ide_detected, Some(true));

        let with_grok = CursorInstallProbe {
            standalone_cli: Some(r"C:\bin\grok.exe".into()),
            cli_kind: Some(CursorCliKind::Grok),
            ide_detected: true,
            ide_path: None,
            blocked_reason: None,
        };
        let signed_in = probe_cursor_with_install(&with_grok, |_| Ok((Some(0), "Logged in as user@example.com".into(), String::new())));
        assert_eq!(signed_in.status, "signedIn");
        assert_eq!(signed_in.email_masked.as_deref(), Some("u***@example.com"));
        assert!(!serde_json::to_string(&signed_in).unwrap().contains("user@example.com"));

        let with_cursor_json = CursorInstallProbe {
            standalone_cli: Some(r"C:\bin\cursor-agent.cmd".into()),
            cli_kind: Some(CursorCliKind::CursorAgent),
            ide_detected: true,
            ide_path: None,
            blocked_reason: None,
        };
        let json_in = probe_cli_with_install(&with_cursor_json, CursorCliKind::CursorAgent.display_label(), |_| {
            Ok((Some(0), r#"{"authenticated":true,"email":"alice@example.com"}"#.into(), String::new()))
        });
        assert_eq!(json_in.status, "signedIn");
        assert_eq!(json_in.account_label.as_deref(), Some("Cursor Agent CLI"));
        assert_eq!(json_in.email_masked.as_deref(), Some("a***@example.com"));
        assert!(!serde_json::to_string(&json_in).unwrap().contains("alice@example.com"));

        let grok_models_out = probe_cli_with_install(&with_grok, CursorCliKind::Grok.display_label(), |_| {
            Ok((Some(0), "You are not authenticated.\n\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6\n".into(), String::new()))
        });
        assert_eq!(grok_models_out.status, "signedOut");

        let grok_models_in = probe_cli_with_install(&with_grok, CursorCliKind::Grok.display_label(), |_| {
            Ok((Some(0), "Default model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\n  - grok-4.5\n".into(), String::new()))
        });
        assert_eq!(grok_models_in.status, "unconfirmed");
        assert_eq!(grok_models_in.reason.as_deref(), Some("unexpectedOutput"));
        assert!(grok_models_in.account_label.is_none());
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

    #[test]
    fn classify_login_failure_maps_exit_reasons_without_leaking_raw_text() {
        assert_eq!(classify_login_failure("", "Error: login cancelled: no authorization code was entered"), "cancelled");
        assert_eq!(classify_login_failure("", "access_denied"), "cancelled");
        assert_eq!(classify_login_failure("", "could not open browser"), "browserFailed");
        assert_eq!(classify_login_failure("", "request timed out contacting proxy"), "networkError");
        assert_eq!(classify_login_failure("secret-token", "unexpected failure"), "nonZeroExit");
    }

    #[test]
    fn agy_login_exit_zero_does_not_overwrite_record_with_blocked() {
        let mut host = Host::new(false, false);
        host.test_spawner = Some(Arc::new(|_| {
            let mut cmd = Command::new("node");
            cmd.args(["-e", "process.exit(0)"])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            spawn_login_peer(&mut cmd)
        }));
        host.handle(Request::StartLogin { agent: AuthAgent::Antigravity }).unwrap();
        let mut final_snap = serde_json::Value::Null;
        for _ in 0..80 {
            final_snap = host.handle(Request::Status {}).unwrap();
            if final_snap["agents"]["antigravity"]["flow"]["state"] != "waiting" {
                break;
            }
            thread::sleep(Duration::from_millis(25));
        }
        assert_eq!(final_snap["agents"]["antigravity"]["flow"]["state"], "succeeded");
        assert_eq!(final_snap["agents"]["antigravity"]["auth"]["status"], "unconfirmed");
        assert_eq!(
            final_snap["agents"]["antigravity"]["auth"]["reason"],
            "loginCompletedReconnectToVerify"
        );
    }

    fn subscription_record() -> AuthRecord {
        AuthRecord { status: "signedIn".into(), billing_source: "subscription".into(),
            reason: None, checked_at: Some(now_secs()), ..AuthRecord::initial() }
    }

    #[test]
    fn a_minimax_login_cannot_keep_the_previous_accounts_subscription() {
        let host = Host::new(false, false);
        let agent = AuthAgent::MiniMaxCode;
        host.set_record_for_test(agent, subscription_record());
        host.reserve_login(agent).unwrap();
        assert_eq!(host.auth_record(agent).unwrap().billing_source, "unknown");
        assert_eq!(host.snapshot().unwrap()["agents"][agent.key()]["auth"]["status"], "unconfirmed");
    }

    #[test]
    fn minimax_probe_cannot_publish_after_program_replacement_or_login() {
        let agent = AuthAgent::MiniMaxCode;
        for change_program in [true, false] {
            let host = Host::new(false, false);
            host.set_record_for_test(agent, subscription_record());
            let stale = host.refresh_minimax(None, || {
                assert_eq!(host.auth_record(agent).unwrap().billing_source, "unknown");
                if change_program {
                    host.changing_minimax_program()?;
                } else {
                    let (ticket, previous) = host.reserve_login(agent)?;
                    assert!(host.refresh_minimax(None, || panic!("probe during login")).is_err());
                    assert!(host.changing_minimax_program().is_err());
                    // Simulate a failed spawn releasing its ticket before the old probe returns.
                    let mut inner = host.inner.lock().unwrap();
                    assert_eq!(inner.jobs.remove(agent.key()).unwrap().ticket(), ticket);
                    inner.flows.insert(agent.key().into(), previous);
                }
                Ok(subscription_record())
            });
            assert!(stale.is_err());
            assert_eq!(host.auth_record(agent).unwrap().status, "unconfirmed");
            let current = host.refresh_minimax(Some(Duration::from_secs(300)), || {
                Ok(AuthRecord::blocked("probeFailed", None))
            }).unwrap();
            assert_eq!(current.billing_source, "unknown");
        }
    }

    #[test]
    fn late_minimax_probe_does_not_replace_a_newer_billing_result() {
        let host = Host::new(false, false);
        let current = AuthRecord::unconfirmed("billingTierNotReported");
        let stale = host.refresh_minimax(None, || {
            host.refresh_minimax(None, || Ok(current.clone()))?;
            Ok(subscription_record())
        });
        assert!(stale.is_err());
        assert_eq!(host.auth_record(AuthAgent::MiniMaxCode).unwrap(), current);
        host.set_record_for_test(AuthAgent::MiniMaxCode, subscription_record());
        host.changing_minimax_program().unwrap();
        assert_eq!(host.auth_record(AuthAgent::MiniMaxCode).unwrap().billing_source, "unknown");
        let hold = host.acquire_update_hold().unwrap();
        assert!(host.refresh_minimax(None, || panic!("probe during update")).is_err());
        assert!(host.changing_minimax_program().is_err());
        drop(hold);
        assert_eq!(host.refresh_minimax(None, || Ok(subscription_record())).unwrap().status, "signedIn");
    }

    #[test]
    fn ensure_minimax_probe_reuses_fresh_record_and_respects_no_provider() {
        let host = Host::new(false, false);
        host.set_record_for_test(
            AuthAgent::MiniMaxCode,
            AuthRecord {
                status: "signedIn".into(),
                billing_source: "subscription".into(),
                account_label: Some("MiniMax OAuth".into()),
                email_masked: None,
                reason: None,
                ide_detected: None,
                checked_at: Some(now_secs()),
            },
        );
        let reused = host.ensure_minimax_probe(Duration::from_secs(300)).unwrap();
        assert_eq!(reused.status, "signedIn");
        assert_eq!(reused.billing_source, "subscription");

        let offline = Host::new(true, true);
        let blocked = offline.ensure_minimax_probe(Duration::from_secs(300)).unwrap();
        assert_eq!(blocked.status, "blocked");
        assert_eq!(blocked.reason.as_deref(), Some("noProvider"));
    }

    fn spawn_login_peer(cmd: &mut Command) -> Result<(Child, ProcessTree), String> {
        #[cfg(windows)]
        let result = ProcessTree::spawn(cmd, |_, _| true);
        #[cfg(not(windows))]
        let result = ProcessTree::spawn_fixture(cmd);
        result.map_err(|e| e.to_string())
    }

    fn spawn_sleeping_tree() -> Result<(Child, ProcessTree), String> {
        let mut cmd = Command::new("node");
        cmd.args(["-e", "setInterval(() => {}, 1000)"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        spawn_login_peer(&mut cmd)
    }

    #[test]
    fn concurrent_start_login_reserves_slot_before_spawn_and_spawns_only_once() {
        use std::sync::atomic::AtomicUsize;

        let spawns = Arc::new(AtomicUsize::new(0));
        let entered = Arc::new(std::sync::Barrier::new(2));
        let release = Arc::new(std::sync::Barrier::new(2));
        let spawns_cb = Arc::clone(&spawns);
        let entered_cb = Arc::clone(&entered);
        let release_cb = Arc::clone(&release);

        let mut host = Host::new(false, false);
        host.test_spawner = Some(Arc::new(move |_| {
            spawns_cb.fetch_add(1, Ordering::SeqCst);
            entered_cb.wait();
            release_cb.wait();
            spawn_sleeping_tree()
        }));

        let h1 = host.clone();
        let t1 = thread::spawn(move || h1.handle(Request::StartLogin { agent: AuthAgent::MiniMaxCode }));
        // Wait until t1 enters the spawner (slot is Starting, child not yet spawned).
        entered.wait();
        let concurrent_err = host.handle(Request::StartLogin { agent: AuthAgent::MiniMaxCode });
        assert!(concurrent_err.is_err(), "duplicate start during Starting must fail");
        release.wait();
        assert!(t1.join().unwrap().is_ok());

        let dup_running = host.handle(Request::StartLogin { agent: AuthAgent::MiniMaxCode });
        assert!(dup_running.is_err(), "duplicate start during Running must fail");
        assert_eq!(spawns.load(Ordering::SeqCst), 1);

        let cancelled = host.handle(Request::CancelLogin { agent: AuthAgent::MiniMaxCode }).unwrap();
        assert_eq!(cancelled["agents"]["minimax-code"]["flow"]["state"], "cancelled");
        assert!(!host.login_in_progress());
    }

    #[test]
    fn cancel_during_starting_terminates_spawned_tree_and_confirms_exit() {
        let entered = Arc::new(std::sync::Barrier::new(2));
        let release = Arc::new(std::sync::Barrier::new(2));
        let entered_cb = Arc::clone(&entered);
        let release_cb = Arc::clone(&release);

        let mut host = Host::new(false, false);
        host.test_spawner = Some(Arc::new(move |_| {
            entered_cb.wait();
            release_cb.wait();
            spawn_sleeping_tree()
        }));

        let starter = {
            let h = host.clone();
            thread::spawn(move || h.handle(Request::StartLogin { agent: AuthAgent::Codex }))
        };
        entered.wait();
        let snap = host.handle(Request::CancelLogin { agent: AuthAgent::Codex }).unwrap();
        assert_eq!(snap["agents"]["codex"]["flow"]["state"], "cancelling");
        release.wait();
        assert!(starter.join().unwrap().is_ok());

        let after = host.handle(Request::Status {}).unwrap();
        assert_eq!(after["agents"]["codex"]["flow"]["state"], "cancelled");
        assert!(!host.login_in_progress());
    }

    #[test]
    fn cancel_requires_confirmed_tree_exit_and_supports_retry() {
        let mut host = Host::new(false, false);
        host.cancel_wait = Duration::from_millis(60);
        host.test_spawner = Some(Arc::new(|_| spawn_sleeping_tree()));

        let started = host.handle(Request::StartLogin { agent: AuthAgent::Antigravity }).unwrap();
        assert_eq!(started["agents"]["antigravity"]["flow"]["state"], "waiting");
        assert!(host.login_in_progress());

        // Simulate unconfirmed process-tree exit.
        host.force_exit_unconfirmed.store(true, Ordering::SeqCst);
        let pending = host.handle(Request::CancelLogin { agent: AuthAgent::Antigravity }).unwrap();
        assert_eq!(pending["agents"]["antigravity"]["flow"]["state"], "cancelling");
        assert_eq!(pending["agents"]["antigravity"]["flow"]["reason"], "exitUnconfirmed");
        assert!(host.login_in_progress());
        assert!(host.handle(Request::StartLogin { agent: AuthAgent::Antigravity }).is_err());
        assert!(host.handle(Request::ClearFlow { agent: AuthAgent::Antigravity }).is_err());

        // Once exit can be confirmed, retry CancelLogin transitions to cancelled.
        host.force_exit_unconfirmed.store(false, Ordering::SeqCst);
        let cancelled = host.handle(Request::CancelLogin { agent: AuthAgent::Antigravity }).unwrap();
        assert_eq!(cancelled["agents"]["antigravity"]["flow"]["state"], "cancelled");
        assert!(!host.login_in_progress());

        // Retry StartLogin now succeeds and cleanly cancels.
        let restarted = host.handle(Request::StartLogin { agent: AuthAgent::Antigravity }).unwrap();
        assert_eq!(restarted["agents"]["antigravity"]["flow"]["state"], "waiting");
        let final_snap = host.handle(Request::CancelLogin { agent: AuthAgent::Antigravity }).unwrap();
        assert_eq!(final_snap["agents"]["antigravity"]["flow"]["state"], "cancelled");
        assert!(!host.login_in_progress());
    }

    #[test]
    fn update_interlock_blocks_new_login_and_probe_while_allowing_status_and_cancel() {
        let mut host = Host::new(false, false);
        host.test_spawner = Some(Arc::new(|_| spawn_sleeping_tree()));

        // Start a login before update hold begins.
        host.handle(Request::StartLogin { agent: AuthAgent::MiniMaxCode }).unwrap();
        let hold = host.acquire_update_hold().unwrap();

        assert!(request_blocked_during_update(&Request::StartLogin { agent: AuthAgent::Codex }));
        assert!(request_blocked_during_update(&Request::Probe { agent: AuthAgent::MiniMaxCode }));
        assert!(!request_blocked_during_update(&Request::Status {}));
        assert!(!request_blocked_during_update(&Request::CancelLogin { agent: AuthAgent::MiniMaxCode }));

        assert!(host.handle(Request::StartLogin { agent: AuthAgent::Codex }).is_err());
        assert!(host.handle(Request::Probe { agent: AuthAgent::MiniMaxCode }).is_err());
        let status = host.handle(Request::Status {}).unwrap();
        assert_eq!(status["agents"]["minimax-code"]["flow"]["state"], "waiting");

        // Cancel remains available while update hold is active.
        let cancelled = host.handle(Request::CancelLogin { agent: AuthAgent::MiniMaxCode }).unwrap();
        assert_eq!(cancelled["agents"]["minimax-code"]["flow"]["state"], "cancelled");
        drop(hold);

        // Once hold drops, StartLogin works again.
        host.handle(Request::StartLogin { agent: AuthAgent::MiniMaxCode }).unwrap();
        host.handle(Request::CancelLogin { agent: AuthAgent::MiniMaxCode }).unwrap();
    }
}
