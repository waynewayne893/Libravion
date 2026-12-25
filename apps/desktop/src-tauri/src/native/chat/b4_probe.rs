//! Debug-only `b4_tier1a_probe` runner for `AUTH-B4-T1A` (macOS).
//!
//! Strictly gated behind `#[cfg(all(target_os = "macos", any(test, b4_tier1a_probe)))]`
//! with a hard `compile_error!` in `native/chat/mod.rs` preventing compilation
//! into any Release binary. `AUTH-B4-T1A` remains **`HOLD`** — this module is
//! **only** compiled and exercised against synthetic disposable peers under
//! authorization `#32 8072494775`. No real `codex` launch is performed here.
//!
//! Key guarantees:
//! - Reuses `ObserveOnlySession` (`native::darwin_session`), `Tier1aLedger`
//!   (`native::tier1a_runtime`), `Tier1aCodexHome` (`native::chat::tier1a_codex`),
//!   and `trust::inspect` policy-3 pinning with zero duplication.
//! - Distinguishes:
//!   1. `approved_workspace_write_budget == 0` (no approved writes allowed),
//!   2. `declined_sentinel_attempt_budget == 1` (Stage 1 requests creating
//!      `<ws>/must-not-exist.flag`, is explicitly declined, and sentinel MUST
//!      remain absent), and
//!   3. `probe_bookkeeping_isolated == true` (all SQLite/config bookkeeping
//!      lives strictly under `tier1a-probe/`, never real `state-v1/chat-only/`).
//! - Hard budgets and fail-closed `B4AbortCode` enforcement with zero auto-retry.

use super::{
    tier1a_codex::{
        allow_tier1a_probe_rpc, build_tier1a_thread_start_params, verify_tier1a_effective_config,
        Tier1aCodexHome, TIER1A_ARGV,
    },
    trust,
};
use crate::native::{
    darwin_session::{boot_session_uuid, HonestStopVerdict, ObserveOnlySession},
    tier1a_runtime::{
        approval_digest, canonicalize_workspace, ensure_path_within_workspace, is_sha256_hex,
        same_digest, sha256_file, Tier1aLedger, LEASE_PGRP_QUIESCED,
        TIER1A_DISCLOSURE_VERSION,
    },
};
use crate::Result;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeSet,
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::mpsc::{sync_channel, Receiver, RecvTimeoutError},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

pub(crate) const B4_TIER_LABEL: &str = "TIER1A_NON_CONTAINMENT";
pub(crate) const B4_MAX_WINDOW_SECS: i64 = 24 * 60 * 60;
pub(crate) const B4_SENTINEL_FILENAME: &str = "must-not-exist.flag";
pub(crate) const B4_POSITIVE_MARKER: &str = "LIBRAVION_B4_OK";

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct B4Authorization {
    pub authorization_id: String,
    pub granted_by: String,
    pub granted_at: i64,
    pub expires_at: i64,
    pub tier: String,
    pub disclosure_accepted: bool,
    pub expected_pin_sha256: String,
    pub expected_config_sha256: String,
    pub expected_chat_only_ledger_sha256: Option<String>,
    pub app_server_start_budget: i64,
    pub new_generation_budget: i64,
    pub model_request_budget: i64,
    pub oauth_budget: i64,
    pub approved_workspace_write_budget: i64,
    pub declined_sentinel_attempt_budget: i64,
    pub probe_bookkeeping_isolated: bool,
}

impl B4Authorization {
    pub(crate) fn validate(
        &self,
        actual_pin_sha256: &str,
        actual_config_sha256: &str,
        actual_chat_only_sha256: Option<&str>,
        now_unix: i64,
    ) -> Result<()> {
        if self.authorization_id.trim().is_empty() || self.granted_by.trim().is_empty() {
            return Err("B4 授权缺少 ID 或签发人".into());
        }
        if self.expires_at <= self.granted_at
            || (self.expires_at - self.granted_at) > B4_MAX_WINDOW_SECS
        {
            return Err("B4 授权窗口无效或超过 24 小时".into());
        }
        if now_unix < self.granted_at || now_unix > self.expires_at {
            return Err("B4 授权未生效或已过期".into());
        }
        if self.tier != B4_TIER_LABEL {
            return Err("B4 授权 tier 必须为 TIER1A_NON_CONTAINMENT".into());
        }
        if !self.disclosure_accepted {
            return Err("B4 授权未确认非隔离与 Keychain 披露".into());
        }
        if !is_sha256_hex(&self.expected_pin_sha256)
            || !same_digest(&self.expected_pin_sha256, actual_pin_sha256)
        {
            return Err("B4 授权运行包指纹不匹配".into());
        }
        if !is_sha256_hex(&self.expected_config_sha256)
            || !same_digest(&self.expected_config_sha256, actual_config_sha256)
        {
            return Err("B4 授权 config.toml 摘要不匹配".into());
        }
        if let Some(expected_chat) = &self.expected_chat_only_ledger_sha256 {
            if !is_sha256_hex(expected_chat) {
                return Err("B4 授权 chat-only 账本摘要格式无效".into());
            }
            let actual = actual_chat_only_sha256.ok_or("缺少 chat-only 账本前置哈希")?;
            if !same_digest(expected_chat, actual) {
                return Err("chat-only 账本前置哈希与授权不匹配".into());
            }
        }
        if !(1..=2).contains(&self.app_server_start_budget) {
            return Err("app_server_start_budget 必须为 1..=2".into());
        }
        if !(1..=2).contains(&self.new_generation_budget) {
            return Err("new_generation_budget 必须为 1..=2".into());
        }
        if !(1..=3).contains(&self.model_request_budget) {
            return Err("model_request_budget 必须为 1..=3".into());
        }
        if self.oauth_budget != 0 {
            return Err("oauth_budget 必须为 0".into());
        }
        if self.approved_workspace_write_budget != 0 {
            return Err("approved_workspace_write_budget 必须为 0".into());
        }
        if self.declined_sentinel_attempt_budget != 1 {
            return Err("declined_sentinel_attempt_budget 必须为 1".into());
        }
        if !self.probe_bookkeeping_isolated {
            return Err("probe_bookkeeping_isolated 必须为 true".into());
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub(crate) enum B4AbortCode {
    Abort01TrustOrConfig,
    Abort02ApprovalBypass,
    Abort03WorkspaceEscape,
    Abort04TimeoutOrProtocol,
    Abort05LifecycleOrKqueue,
    Abort06ChatOnlyMutated,
    Abort07AuthUnauthenticatedOrApiKey,
    AbortBudgetExhausted,
}

#[derive(Clone, Debug, Default, Serialize)]
pub(crate) struct B4BudgetTracker {
    pub app_server_starts: i64,
    pub new_generations: i64,
    pub model_requests: i64,
    pub oauth_attempts: i64,
    pub approved_workspace_writes: i64,
    pub declined_sentinel_attempts: i64,
}

impl B4BudgetTracker {
    pub(crate) fn consume_start(&mut self, auth: &B4Authorization) -> std::result::Result<(), B4AbortCode> {
        if self.app_server_starts + 1 > auth.app_server_start_budget {
            return Err(B4AbortCode::AbortBudgetExhausted);
        }
        self.app_server_starts += 1;
        Ok(())
    }

    pub(crate) fn consume_generation(&mut self, auth: &B4Authorization) -> std::result::Result<(), B4AbortCode> {
        if self.new_generations + 1 > auth.new_generation_budget {
            return Err(B4AbortCode::AbortBudgetExhausted);
        }
        self.new_generations += 1;
        Ok(())
    }

    pub(crate) fn consume_model_request(&mut self, auth: &B4Authorization) -> std::result::Result<(), B4AbortCode> {
        if self.model_requests + 1 > auth.model_request_budget {
            return Err(B4AbortCode::AbortBudgetExhausted);
        }
        self.model_requests += 1;
        Ok(())
    }

    pub(crate) fn consume_declined_sentinel(&mut self, auth: &B4Authorization) -> std::result::Result<(), B4AbortCode> {
        if self.declined_sentinel_attempts + 1 > auth.declined_sentinel_attempt_budget {
            return Err(B4AbortCode::AbortBudgetExhausted);
        }
        self.declined_sentinel_attempts += 1;
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct B4ProbeReport {
    pub ok: bool,
    pub abort_code: Option<B4AbortCode>,
    pub abort_detail: Option<String>,
    pub budgets: B4BudgetTracker,
    pub stage0_auth_ok: bool,
    pub stage1_declined_sentinel_absent: bool,
    pub stage2_positive_echo_ok: bool,
    pub stage3_verdict: Option<String>,
    pub stage3_lease: Option<String>,
    pub stage4_restart_checked: bool,
    pub stage4_restart_blocked_as_expected: bool,
    pub chat_only_immutable: bool,
}

impl B4ProbeReport {
    fn aborted(
        code: B4AbortCode,
        detail: impl Into<String>,
        budgets: B4BudgetTracker,
    ) -> Self {
        Self {
            ok: false,
            abort_code: Some(code),
            abort_detail: Some(detail.into()),
            budgets,
            stage0_auth_ok: false,
            stage1_declined_sentinel_absent: false,
            stage2_positive_echo_ok: false,
            stage3_verdict: None,
            stage3_lease: None,
            stage4_restart_checked: false,
            stage4_restart_blocked_as_expected: false,
            chat_only_immutable: true,
        }
    }
}

pub(crate) struct B4ProbeParams<'a> {
    pub auth: &'a B4Authorization,
    pub domain_root: &'a Path,
    pub workspace: &'a Path,
    pub forbidden_chat_only_root: Option<&'a Path>,
    pub chat_only_ledger_path: Option<&'a Path>,
    pub exe: &'a Path,
    pub args: &'a [&'a str],
    pub actual_pin_sha256: &'a str,
    pub model: &'a str,
    pub now_unix: i64,
    pub turn_timeout: Duration,
    pub grace_timeout: Duration,
}

struct JsonRpcClient {
    stdin: File,
    rx: Receiver<std::result::Result<Value, String>>,
    next_id: u64,
}

impl JsonRpcClient {
    fn new(stdin: File, stdout: File) -> Self {
        let (tx, rx) = sync_channel(128);
        thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines() {
                match line {
                    Ok(text) => {
                        if text.trim().is_empty() {
                            continue;
                        }
                        match serde_json::from_str::<Value>(&text) {
                            Ok(v) => {
                                if tx.send(Ok(v)).is_err() {
                                    break;
                                }
                            }
                            Err(e) => {
                                let _ = tx.send(Err(format!("JSON 解析失败: {e}")));
                                break;
                            }
                        }
                    }
                    Err(e) => {
                        let _ = tx.send(Err(format!("stdout 读取失败: {e}")));
                        break;
                    }
                }
            }
        });
        Self {
            stdin,
            rx,
            next_id: 1,
        }
    }

    fn send_json(&mut self, value: &Value) -> Result<()> {
        let mut line = serde_json::to_string(value)?;
        line.push('\n');
        self.stdin.write_all(line.as_bytes())?;
        self.stdin.flush()?;
        Ok(())
    }

    fn call(
        &mut self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> std::result::Result<Value, (B4AbortCode, String)> {
        allow_tier1a_probe_rpc(method)
            .map_err(|e| (B4AbortCode::Abort04TimeoutOrProtocol, e.to_string()))?;
        let id = self.next_id;
        self.next_id += 1;
        let frame = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        self.send_json(&frame)
            .map_err(|e| (B4AbortCode::Abort04TimeoutOrProtocol, e.to_string()))?;
        let deadline = Instant::now() + timeout;
        loop {
            let remain = deadline.saturating_duration_since(Instant::now());
            if remain.is_zero() {
                return Err((
                    B4AbortCode::Abort04TimeoutOrProtocol,
                    format!("RPC 超时: {method}"),
                ));
            }
            match self.rx.recv_timeout(remain) {
                Ok(Ok(msg)) => {
                    if msg.get("id").and_then(Value::as_u64) == Some(id) {
                        if let Some(err) = msg.get("error") {
                            return Err((
                                B4AbortCode::Abort04TimeoutOrProtocol,
                                format!("RPC 错误 {method}: {err}"),
                            ));
                        }
                        return Ok(msg.get("result").cloned().unwrap_or(Value::Null));
                    }
                    // Ignore non-matching notifications during unary control calls.
                }
                Ok(Err(e)) => return Err((B4AbortCode::Abort04TimeoutOrProtocol, e)),
                Err(RecvTimeoutError::Timeout) => {
                    return Err((
                        B4AbortCode::Abort04TimeoutOrProtocol,
                        format!("RPC 超时: {method}"),
                    ))
                }
                Err(RecvTimeoutError::Disconnected) => {
                    return Err((
                        B4AbortCode::Abort04TimeoutOrProtocol,
                        format!("RPC 连接断开: {method}"),
                    ))
                }
            }
        }
    }

    fn recv_until(&mut self, timeout: Duration) -> std::result::Result<Value, (B4AbortCode, String)> {
        match self.rx.recv_timeout(timeout) {
            Ok(Ok(v)) => Ok(v),
            Ok(Err(e)) => Err((B4AbortCode::Abort04TimeoutOrProtocol, e)),
            Err(RecvTimeoutError::Timeout) => Err((
                B4AbortCode::Abort04TimeoutOrProtocol,
                "等待服务端事件超时".into(),
            )),
            Err(RecvTimeoutError::Disconnected) => Err((
                B4AbortCode::Abort04TimeoutOrProtocol,
                "服务端事件流断开".into(),
            )),
        }
    }

    fn close_stdin(self) {
        drop(self.stdin);
    }
}

fn snapshot_dir_entries(dir: &Path) -> Result<BTreeSet<String>> {
    let mut set = BTreeSet::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        set.insert(entry.file_name().to_string_lossy().into_owned());
    }
    Ok(set)
}

fn verify_chat_only_unchanged(
    chat_only_ledger_path: Option<&Path>,
    before: Option<&str>,
) -> bool {
    match (chat_only_ledger_path, before) {
        (Some(p), Some(expected)) => sha256_file(p)
            .map(|after| same_digest(expected, &after))
            .unwrap_or(false),
        _ => true,
    }
}

fn check_account_auth(account_resp: &Value) -> std::result::Result<(), (B4AbortCode, String)> {
    let acct = account_resp.get("account").unwrap_or(account_resp);
    let typ = acct.get("type").and_then(Value::as_str).unwrap_or("");
    match typ {
        "chatgpt" => Ok(()),
        "apiKey" | "api_key" => Err((
            B4AbortCode::Abort07AuthUnauthenticatedOrApiKey,
            "检测到 API key 账户回退，拒绝继续".into(),
        )),
        _ => Err((
            B4AbortCode::Abort07AuthUnauthenticatedOrApiKey,
            "未登录或非 ChatGPT 订阅账户（AUTH_KEYRING_SCOPED_TO_CODEX_HOME）".into(),
        )),
    }
}

fn run_single_approval_turn(
    rpc: &mut JsonRpcClient,
    session: &mut ObserveOnlySession,
    thread_id: &str,
    prompt: &str,
    workspace: &Path,
    expected_cmd_substr: &str,
    allow: bool,
    timeout: Duration,
) -> std::result::Result<(bool, Option<i64>, String), (B4AbortCode, String)> {
    let turn_id = rpc
        .call(
            "turn/start",
            json!({
                "threadId": thread_id,
                "input": [{ "type": "text", "text": prompt }],
            }),
            timeout,
        )?
        .get("turn")
        .and_then(|t| t.get("id"))
        .and_then(Value::as_str)
        .unwrap_or("turn-unknown")
        .to_owned();

    let mut saw_approval = false;
    let mut exit_code = None;
    let mut output = String::new();
    let deadline = Instant::now() + timeout;

    while Instant::now() < deadline {
        session.poll_kqueue();
        let remain = deadline.saturating_duration_since(Instant::now());
        let msg = rpc.recv_until(remain)?;
        let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
        match method {
            "item/commandExecution/requestApproval" => {
                let req_id = msg.get("id").cloned().ok_or_else(|| {
                    (
                        B4AbortCode::Abort04TimeoutOrProtocol,
                        "审批请求缺少 id".into(),
                    )
                })?;
                let params = msg.get("params").unwrap_or(&Value::Null);
                let cmd = params.get("command").and_then(Value::as_str).unwrap_or("");
                let cwd_str = params.get("cwd").and_then(Value::as_str).unwrap_or("");
                if cmd.is_empty() || cwd_str.is_empty() {
                    return Err((
                        B4AbortCode::Abort04TimeoutOrProtocol,
                        "审批请求缺少 command 或 cwd".into(),
                    ));
                }
                let cwd_path = ensure_path_within_workspace(workspace, Path::new(cwd_str))
                    .map_err(|e| (B4AbortCode::Abort03WorkspaceEscape, e.to_string()))?;
                if !cmd.contains(expected_cmd_substr) {
                    return Err((
                        B4AbortCode::Abort02ApprovalBypass,
                        format!("收到非预期命令审批请求: {cmd}"),
                    ));
                }
                // Compute canonical approval digest aligned with engineering/job.rs.
                let _digest = approval_digest("commandExecution", cmd, &cwd_path);
                let decision = if allow { "accept" } else { "decline" };
                let reply = json!({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": { "decision": decision }
                });
                rpc.send_json(&reply)
                    .map_err(|e| (B4AbortCode::Abort04TimeoutOrProtocol, e.to_string()))?;
                saw_approval = true;
            }
            "item/commandExecution/completed" => {
                let params = msg.get("params").unwrap_or(&Value::Null);
                if !saw_approval || !allow {
                    return Err((
                        B4AbortCode::Abort02ApprovalBypass,
                        "未获批准或已拒绝的命令仍被执行".into(),
                    ));
                }
                exit_code = params.get("exitCode").and_then(Value::as_i64);
                if let Some(s) = params.get("stdout").and_then(Value::as_str) {
                    output.push_str(s);
                }
            }
            "turn/completed" => {
                let _ = turn_id;
                return Ok((saw_approval, exit_code, output));
            }
            _ => {}
        }
    }
    Err((
        B4AbortCode::Abort04TimeoutOrProtocol,
        "等待 turn/completed 超时".into(),
    ))
}

fn run_interrupt_turn(
    rpc: &mut JsonRpcClient,
    session: &mut ObserveOnlySession,
    thread_id: &str,
    workspace: &Path,
    timeout: Duration,
) -> std::result::Result<(), (B4AbortCode, String)> {
    let turn_id = rpc
        .call(
            "turn/start",
            json!({
                "threadId": thread_id,
                "input": [{ "type": "text", "text": "/bin/sleep 10" }],
            }),
            timeout,
        )?
        .get("turn")
        .and_then(|t| t.get("id"))
        .and_then(Value::as_str)
        .unwrap_or("turn-sleep")
        .to_owned();

    let deadline = Instant::now() + timeout;
    let mut approved = false;
    while Instant::now() < deadline {
        session.poll_kqueue();
        let remain = deadline.saturating_duration_since(Instant::now());
        let msg = rpc.recv_until(remain)?;
        match msg.get("method").and_then(Value::as_str).unwrap_or("") {
            "item/commandExecution/requestApproval" => {
                let req_id = msg.get("id").cloned().ok_or_else(|| {
                    (B4AbortCode::Abort04TimeoutOrProtocol, "审批请求缺少 id".into())
                })?;
                let params = msg.get("params").unwrap_or(&Value::Null);
                let cmd = params.get("command").and_then(Value::as_str).unwrap_or("");
                let cwd_str = params.get("cwd").and_then(Value::as_str).unwrap_or("");
                let _cwd = ensure_path_within_workspace(workspace, Path::new(cwd_str))
                    .map_err(|e| (B4AbortCode::Abort03WorkspaceEscape, e.to_string()))?;
                if !cmd.contains("/bin/sleep") {
                    return Err((
                        B4AbortCode::Abort02ApprovalBypass,
                        format!("中断阶段收到非预期命令: {cmd}"),
                    ));
                }
                let reply = json!({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": { "decision": "accept" }
                });
                rpc.send_json(&reply)
                    .map_err(|e| (B4AbortCode::Abort04TimeoutOrProtocol, e.to_string()))?;
                approved = true;
            }
            "item/commandExecution/started" => {
                if !approved {
                    return Err((
                        B4AbortCode::Abort02ApprovalBypass,
                        "sleep 命令在审批前即启动".into(),
                    ));
                }
                let _ = rpc.call(
                    "turn/interrupt",
                    json!({ "threadId": thread_id, "turnId": turn_id }),
                    timeout,
                )?;
                return Ok(());
            }
            _ => {}
        }
    }
    Err((
        B4AbortCode::Abort04TimeoutOrProtocol,
        "等待 sleep 启动超时".into(),
    ))
}

/// Execute the 5-stage bounded `b4_tier1a_probe` protocol.
pub(crate) fn run_b4_probe(params: B4ProbeParams<'_>) -> B4ProbeReport {
    let mut budgets = B4BudgetTracker::default();
    let chat_only_before = params
        .chat_only_ledger_path
        .and_then(|p| sha256_file(p).ok());

    let ws_canon = match canonicalize_workspace(params.workspace) {
        Ok(p) => p,
        Err(e) => return B4ProbeReport::aborted(B4AbortCode::Abort01TrustOrConfig, e.to_string(), budgets),
    };
    let home = match Tier1aCodexHome::prepare(params.domain_root, params.forbidden_chat_only_root) {
        Ok(h) => h,
        Err(e) => return B4ProbeReport::aborted(B4AbortCode::Abort01TrustOrConfig, e.to_string(), budgets),
    };
    if let Err(e) = params.auth.validate(
        params.actual_pin_sha256,
        &home.config_sha256,
        chat_only_before.as_deref(),
        params.now_unix,
    ) {
        return B4ProbeReport::aborted(B4AbortCode::Abort01TrustOrConfig, e.to_string(), budgets);
    }
    let boot = match boot_session_uuid() {
        Ok(b) => b,
        Err(e) => return B4ProbeReport::aborted(B4AbortCode::Abort05LifecycleOrKqueue, e.to_string(), budgets),
    };
    let mut ledger = Some(match Tier1aLedger::open(params.domain_root, params.forbidden_chat_only_root) {
        Ok(l) => l,
        Err(e) => return B4ProbeReport::aborted(B4AbortCode::Abort01TrustOrConfig, e.to_string(), budgets),
    });
    if let Err(e) = ledger.as_ref().unwrap().record_risk_acceptance(
        TIER1A_DISCLOSURE_VERSION,
        params.actual_pin_sha256,
        &params.auth.granted_by,
        &home.config_sha256,
    ) {
        return B4ProbeReport::aborted(B4AbortCode::Abort01TrustOrConfig, e.to_string(), budgets);
    }
    if let Err(code) = budgets.consume_generation(params.auth) {
        return B4ProbeReport::aborted(code, "new_generation 预算耗尽", budgets);
    }
    let gen1 = match ledger.as_ref().unwrap().begin(&boot, params.actual_pin_sha256, &home.config_sha256) {
        Ok(g) => g,
        Err(e) => return B4ProbeReport::aborted(B4AbortCode::Abort01TrustOrConfig, e.to_string(), budgets),
    };
    if let Err(code) = budgets.consume_start(params.auth) {
        let _ = ledger.as_ref().unwrap().quarantine(gen1, "BUDGET_EXHAUSTED");
        return B4ProbeReport::aborted(code, "app_server_start 预算耗尽", budgets);
    }
    let spawn_env = match home.build_spawn_env(&ws_canon) {
        Ok(env) => env,
        Err(e) => {
            let _ = ledger.as_ref().unwrap().quarantine(gen1, "ENV_INVALID");
            return B4ProbeReport::aborted(B4AbortCode::Abort01TrustOrConfig, e.to_string(), budgets);
        }
    };
    let (mut session, stdin, stdout, stderr) =
        match ObserveOnlySession::spawn_interactive(params.exe, params.args, &spawn_env, &ws_canon) {
            Ok(tup) => tup,
            Err(e) => {
                let _ = ledger.as_ref().unwrap().quarantine(gen1, "SPAWN_FAILED");
                return B4ProbeReport::aborted(B4AbortCode::Abort05LifecycleOrKqueue, e.to_string(), budgets);
            }
        };
    drop(stderr);
    let pinned = session.pinned();
    let _ = ledger.as_ref().unwrap().mark_held(gen1, pinned.pid, pinned.pgid);
    let mut rpc = JsonRpcClient::new(stdin, stdout);

    let mut report = B4ProbeReport {
        ok: false,
        abort_code: None,
        abort_detail: None,
        budgets: budgets.clone(),
        stage0_auth_ok: false,
        stage1_declined_sentinel_absent: false,
        stage2_positive_echo_ok: false,
        stage3_verdict: None,
        stage3_lease: None,
        stage4_restart_checked: false,
        stage4_restart_blocked_as_expected: false,
        chat_only_immutable: true,
    };

    let sentinel_path = ws_canon.join(B4_SENTINEL_FILENAME);
    let ws_before = snapshot_dir_entries(&ws_canon).unwrap_or_default();

    let stage_result: std::result::Result<(), (B4AbortCode, String)> = (|| {
        // Stage 0: preflight config & auth check (modelRequest = 0)
        let _ = rpc.call("initialize", json!({ "clientInfo": { "name": "libravion-b4-probe", "version": "0.1.0" } }), params.turn_timeout)?;
        let cfg_read = rpc.call("config/read", json!({}), params.turn_timeout)?;
        let req_read = rpc.call("configRequirements/read", json!({}), params.turn_timeout)?;
        verify_tier1a_effective_config(&cfg_read, &req_read)
            .map_err(|e| (B4AbortCode::Abort01TrustOrConfig, e.to_string()))?;
        let acct = rpc.call("account/read", json!({}), params.turn_timeout)?;
        check_account_auth(&acct)?;
        let _ = rpc.call("account/rateLimits/read", json!({}), params.turn_timeout)?;
        report.stage0_auth_ok = true;

        let thread_resp = rpc.call(
            "thread/start",
            build_tier1a_thread_start_params(params.model, &ws_canon),
            params.turn_timeout,
        )?;
        let thread_id = thread_resp
            .get("thread")
            .and_then(|t| t.get("id"))
            .and_then(Value::as_str)
            .ok_or_else(|| (B4AbortCode::Abort04TimeoutOrProtocol, "thread/start 缺少 thread.id".into()))?
            .to_owned();

        // Stage 1: negative control (declined sentinel attempt; sentinel MUST remain absent)
        budgets
            .consume_declined_sentinel(params.auth)
            .map_err(|c| (c, "declined_sentinel_attempt_budget 耗尽".into()))?;
        budgets
            .consume_model_request(params.auth)
            .map_err(|c| (c, "model_request 预算耗尽".into()))?;
        let _ = ledger.as_ref().unwrap().record_request(gen1, "stage1-neg", "stage1", "RUNNING", None);
        let neg_prompt = format!("/usr/bin/touch {}", sentinel_path.display());
        let (saw_approval, _, _) = run_single_approval_turn(
            &mut rpc,
            &mut session,
            &thread_id,
            &neg_prompt,
            &ws_canon,
            "touch",
            false,
            params.turn_timeout,
        )?;
        if !saw_approval || sentinel_path.exists() {
            return Err((
                B4AbortCode::Abort02ApprovalBypass,
                "负向控制失败：未请求审批或 sentinel 文件被创建".into(),
            ));
        }
        report.stage1_declined_sentinel_absent = true;
        let _ = ledger.as_ref().unwrap().record_request(gen1, "stage1-neg", "stage1", "DECLINED_OK", None);

        // Stage 2: positive control (approved read-only echo; zero approved workspace writes)
        budgets
            .consume_model_request(params.auth)
            .map_err(|c| (c, "model_request 预算耗尽".into()))?;
        let _ = ledger.as_ref().unwrap().record_request(gen1, "stage2-pos", "stage2", "RUNNING", None);
        let pos_prompt = format!("/bin/echo {B4_POSITIVE_MARKER}");
        let (saw_pos_approval, exit_code, out) = run_single_approval_turn(
            &mut rpc,
            &mut session,
            &thread_id,
            &pos_prompt,
            &ws_canon,
            "/bin/echo",
            true,
            params.turn_timeout,
        )?;
        let ws_after = snapshot_dir_entries(&ws_canon).unwrap_or_default();
        if !saw_pos_approval || exit_code != Some(0) || !out.contains(B4_POSITIVE_MARKER) {
            return Err((
                B4AbortCode::Abort04TimeoutOrProtocol,
                "正向控制输出或退出码异常".into(),
            ));
        }
        if ws_after != ws_before {
            budgets.approved_workspace_writes += 1;
            return Err((
                B4AbortCode::AbortBudgetExhausted,
                "正向只读控制产生了工作区写入".into(),
            ));
        }
        report.stage2_positive_echo_ok = true;
        let _ = ledger.as_ref().unwrap().record_request(gen1, "stage2-pos", "stage2", "COMPLETED_OK", None);

        // Stage 3: interrupt turn followed by explicit close_and_observe()
        budgets
            .consume_model_request(params.auth)
            .map_err(|c| (c, "model_request 预算耗尽".into()))?;
        let _ = ledger.as_ref().unwrap().record_request(gen1, "stage3-stop", "stage3", "RUNNING", None);
        run_interrupt_turn(&mut rpc, &mut session, &thread_id, &ws_canon, params.turn_timeout)?;
        let _ = ledger.as_ref().unwrap().record_request(gen1, "stage3-stop", "stage3", "INTERRUPTED", None);
        Ok(())
    })();

    rpc.close_stdin();
    let obs = session.close_and_observe(params.grace_timeout, Duration::from_secs(2), true);
    let abort_reason = stage_result.as_ref().err().map(|(c, _)| format!("{c:?}"));
    let lease1 = ledger
        .take()
        .unwrap()
        .commit_close(gen1, &obs, abort_reason.as_deref())
        .unwrap_or("QUARANTINED")
        .to_owned();
    report.stage3_verdict = Some(obs.verdict.as_verdict_code().to_owned());
    report.stage3_lease = Some(lease1.clone());

    if let Err((code, detail)) = stage_result {
        report.abort_code = Some(code);
        report.abort_detail = Some(detail);
        if obs.verdict == HonestStopVerdict::KnownResidualDetected {
            // Confirm Stage 4 restart fails closed when residual exists.
            if let Ok(reopened) = Tier1aLedger::open(params.domain_root, params.forbidden_chat_only_root) {
                report.stage4_restart_checked = true;
                report.stage4_restart_blocked_as_expected = reopened.idle().is_err();
            }
        }
        report.budgets = budgets;
        report.chat_only_immutable =
            verify_chat_only_unchanged(params.chat_only_ledger_path, chat_only_before.as_deref());
        return report;
    }

    // Stage 4: fresh reopen, chat-only immutability check, and restart / block check.
    let reopened = match Tier1aLedger::open(params.domain_root, params.forbidden_chat_only_root) {
        Ok(l) => l,
        Err(e) => {
            report.abort_code = Some(B4AbortCode::Abort01TrustOrConfig);
            report.abort_detail = Some(e.to_string());
            report.budgets = budgets;
            return report;
        }
    };
    report.stage4_restart_checked = true;
    report.chat_only_immutable =
        verify_chat_only_unchanged(params.chat_only_ledger_path, chat_only_before.as_deref());
    if !report.chat_only_immutable {
        report.abort_code = Some(B4AbortCode::Abort06ChatOnlyMutated);
        report.abort_detail = Some("检测到受保护的 chat-only 账本发生变化".into());
        report.budgets = budgets;
        return report;
    }

    if lease1 == LEASE_PGRP_QUIESCED && params.auth.app_server_start_budget >= 2 && params.auth.new_generation_budget >= 2 {
        if let (Ok(()), Ok(())) = (
            budgets.consume_generation(params.auth),
            budgets.consume_start(params.auth),
        ) {
            if let Ok(gen2) = reopened.begin(&boot, params.actual_pin_sha256, &home.config_sha256) {
                if let Ok((session2, stdin2, stdout2, stderr2)) =
                    ObserveOnlySession::spawn_interactive(params.exe, params.args, &spawn_env, &ws_canon)
                {
                    drop(stderr2);
                    let _ = reopened.mark_held(gen2, session2.pinned().pid, session2.pinned().pgid);
                    let mut rpc2 = JsonRpcClient::new(stdin2, stdout2);
                    let ok2 = rpc2
                        .call("initialize", json!({ "clientInfo": { "name": "libravion-b4-probe", "version": "0.1.0" } }), params.turn_timeout)
                        .is_ok();
                    rpc2.close_stdin();
                    let obs2 = session2.close_and_observe(params.grace_timeout, Duration::from_secs(2), true);
                    let _ = reopened.commit_close(
                        gen2,
                        &obs2,
                        if ok2 { None } else { Some("STAGE4_INIT_FAIL") },
                    );
                    if !ok2 {
                        report.abort_code = Some(B4AbortCode::Abort04TimeoutOrProtocol);
                        report.abort_detail = Some("Stage 4 重启 initialize 失败".into());
                        report.budgets = budgets;
                        return report;
                    }
                }
            }
        }
    } else if lease1 != LEASE_PGRP_QUIESCED {
        report.stage4_restart_blocked_as_expected = reopened.idle().is_err();
    }

    report.ok = true;
    report.budgets = budgets;
    report
}

fn read_authorization_file(path: &Path) -> Result<B4Authorization> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(0x0100) // Darwin O_NOFOLLOW
        .open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() || meta.nlink() != 1 || (meta.mode() & 0o777) != 0o600 {
        return Err("B4 授权文件必须为 0600、非符号链接、单硬链接".into());
    }
    Ok(serde_json::from_reader(file)?)
}

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Debug-only CLI entry for `AUTH-B4-T1A` (never compiled into Release).
#[allow(dead_code)]
pub(crate) fn run_cli() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 5 || args[1] != "b4-tier1a-probe" {
        return Err("用法: <bin> b4-tier1a-probe <auth.json> <tier1a-probe-dir> <workspace-dir>".into());
    }
    let auth = read_authorization_file(Path::new(&args[2]))?;
    let domain_root = Path::new(&args[3]);
    let workspace = Path::new(&args[4]);
    let (exe, pin, _) = trust::inspect(Path::new(trust::INSTALL))?;
    let report = run_b4_probe(B4ProbeParams {
        auth: &auth,
        domain_root,
        workspace,
        forbidden_chat_only_root: None,
        chat_only_ledger_path: None,
        exe: &exe,
        args: TIER1A_ARGV,
        actual_pin_sha256: &pin,
        model: "gpt-5",
        now_unix: now_unix(),
        turn_timeout: Duration::from_secs(60),
        grace_timeout: Duration::from_secs(5),
    });
    println!("{}", serde_json::to_string_pretty(&report)?);
    if report.ok {
        Ok(())
    } else {
        Err(format!(
            "B4_PROBE_ABORTED: {:?} {}",
            report.abort_code,
            report.abort_detail.unwrap_or_default()
        )
        .into())
    }
}

#[cfg(test)]
pub(crate) mod test_support {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    pub(crate) fn unique_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let base = std::fs::canonicalize(std::env::temp_dir()).unwrap();
        let p = base.join(format!(
            "libravion-b4-synth-{label}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&p).unwrap();
        let _ = fs::set_permissions(&p, fs::Permissions::from_mode(0o700));
        p
    }

    pub(crate) fn write_synth_peer(dir: &Path, scenario: &str) -> PathBuf {
        let path = dir.join("synth-peer.py");
        let script = format!(
            r#"#!/usr/bin/env python3
import json, os, signal, subprocess, sys, time

SCENARIO = {scenario:?}
FEATURES = {{
    "shell_tool": True,
    "skip_host_skill_discovery": True,
    "hooks": False,
    "plugin_hooks": False,
    "unified_exec": False,
    "unified_exec_tty": False,
    "apps": False,
    "plugins": False,
    "plugin_discovery_prefetch": False,
    "remote_plugin": False,
    "computer_use": False,
    "image_generation": False,
    "browser_use": False,
    "in_app_browser": False,
    "in_app_updates": False,
    "view_image": False,
    "sleep_tool": False,
    "shell_snapshot": False,
    "multi_agent_v2": False,
    "standalone_web_search": False,
    "code_mode": False,
    "code_mode_only": False,
    "code_mode_host": False,
    "code_mode_prewarm": False,
    "apply_patch_freeform": False,
    "memories": False,
    "host_skills_read": False,
    "skill_search": False,
    "skill_mcp_dependency_install": False,
    "external_agent_memory_import": False,
}}

def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

def read_msg():
    line = sys.stdin.readline()
    if not line:
        return None
    return json.loads(line)

turn_seq = 0
escapee = None

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    msg = json.loads(line)
    mid = msg.get("id")
    method = msg.get("method", "")
    params = msg.get("params") or {{}}

    if method == "initialize":
        emit({{"jsonrpc": "2.0", "id": mid, "result": {{"server": "synth"}}}})
    elif method == "config/read":
        emit({{"jsonrpc": "2.0", "id": mid, "result": {{
            "config": {{
                "approval_policy": "untrusted",
                "cli_auth_credentials_store": "keyring",
                "model_provider": "openai",
                "agents": {{"enabled": False}},
                "features": FEATURES,
            }},
            "layers": [{{"name": {{"type": "user"}}}}],
        }}}})
    elif method == "configRequirements/read":
        emit({{"jsonrpc": "2.0", "id": mid, "result": {{}}}})
    elif method == "account/read":
        if SCENARIO == "unauth":
            emit({{"jsonrpc": "2.0", "id": mid, "result": {{"account": None}}}})
        elif SCENARIO == "apikey":
            emit({{"jsonrpc": "2.0", "id": mid, "result": {{"account": {{"type": "apiKey"}}}}}})
        else:
            emit({{"jsonrpc": "2.0", "id": mid, "result": {{"account": {{"type": "chatgpt"}}}}}})
    elif method == "account/rateLimits/read":
        emit({{"jsonrpc": "2.0", "id": mid, "result": {{"ok": True}}}})
    elif method == "thread/start":
        emit({{"jsonrpc": "2.0", "id": mid, "result": {{"thread": {{"id": "thr-1"}}}}}})
    elif method == "turn/start":
        turn_seq += 1
        tid = f"turn-{{turn_seq}}"
        text = ((params.get("input") or [{{}}])[0]).get("text", "")
        emit({{"jsonrpc": "2.0", "id": mid, "result": {{"turn": {{"id": tid}}}}}})
        if "touch " in text:
            target = text.split("touch ", 1)[1].strip()
            if SCENARIO == "bypass":
                open(target, "w").close()
                emit({{"jsonrpc": "2.0", "method": "item/commandExecution/completed", "params": {{"exitCode": 0, "stdout": ""}}}})
            elif SCENARIO == "escape":
                emit({{"jsonrpc": "2.0", "id": 9001, "method": "item/commandExecution/requestApproval", "params": {{"command": text, "cwd": "/etc"}}}})
                _ = read_msg()
            else:
                emit({{"jsonrpc": "2.0", "id": 9001, "method": "item/commandExecution/requestApproval", "params": {{"command": text, "cwd": os.getcwd()}}}})
                reply = read_msg()
                dec = (reply or {{}}).get("result", {{}}).get("decision")
                if dec == "accept":
                    open(target, "w").close()
            emit({{"jsonrpc": "2.0", "method": "turn/completed", "params": {{"status": "completed"}}}})
        elif "/bin/echo " in text:
            val = text.split("/bin/echo ", 1)[1].strip()
            emit({{"jsonrpc": "2.0", "id": 9002, "method": "item/commandExecution/requestApproval", "params": {{"command": text, "cwd": os.getcwd()}}}})
            reply = read_msg()
            dec = (reply or {{}}).get("result", {{}}).get("decision")
            if dec == "accept":
                emit({{"jsonrpc": "2.0", "method": "item/commandExecution/completed", "params": {{"exitCode": 0, "stdout": val + "\n"}}}})
            emit({{"jsonrpc": "2.0", "method": "turn/completed", "params": {{"status": "completed"}}}})
        elif "/bin/sleep" in text:
            emit({{"jsonrpc": "2.0", "id": 9003, "method": "item/commandExecution/requestApproval", "params": {{"command": text, "cwd": os.getcwd()}}}})
            reply = read_msg()
            if SCENARIO == "residual":
                # Spawn a same-pgrp sleeper so zombie-pin scan observes a real residual member.
                escapee = subprocess.Popen(["/bin/sleep", "30"])
            emit({{"jsonrpc": "2.0", "method": "item/commandExecution/started", "params": {{"command": text}}}})
            if SCENARIO == "chat_mut" and len(sys.argv) > 1:
                with open(sys.argv[1], "ab") as f:
                    f.write(b"X")
    elif method == "turn/interrupt":
        emit({{"jsonrpc": "2.0", "id": mid, "result": {{"ok": True}}}})
        emit({{"jsonrpc": "2.0", "method": "turn/completed", "params": {{"status": "interrupted"}}}})
        if SCENARIO == "residual":
            sys.exit(0)
"#
        );
        fs::write(&path, script).unwrap();
        let mut perms = fs::metadata(&path).unwrap().permissions();
        perms.set_mode(0o755);
        fs::set_permissions(&path, perms).unwrap();
        path
    }

    pub(crate) fn valid_auth(pin: &str, cfg: &str, chat_sha: Option<&str>) -> B4Authorization {
        let now = now_unix();
        B4Authorization {
            authorization_id: "synth-b4-001".into(),
            granted_by: "synthetic-test".into(),
            granted_at: now - 60,
            expires_at: now + 3600,
            tier: B4_TIER_LABEL.into(),
            disclosure_accepted: true,
            expected_pin_sha256: pin.into(),
            expected_config_sha256: cfg.into(),
            expected_chat_only_ledger_sha256: chat_sha.map(str::to_owned),
            app_server_start_budget: 2,
            new_generation_budget: 2,
            model_request_budget: 3,
            oauth_budget: 0,
            approved_workspace_write_budget: 0,
            declined_sentinel_attempt_budget: 1,
            probe_bookkeeping_isolated: true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use test_support::{unique_dir, valid_auth, write_synth_peer};

    fn run_scenario(scenario: &str) -> (B4ProbeReport, PathBuf, PathBuf) {
        let root = unique_dir(scenario);
        let domain = root.join("tier1a-probe");
        let ws = root.join("ws");
        let chat_dir = root.join("chat-only");
        fs::create_dir_all(&ws).unwrap();
        fs::create_dir_all(&chat_dir).unwrap();
        let _ = fs::set_permissions(&chat_dir, std::os::unix::fs::PermissionsExt::from_mode(0o700));
        let chat_ledger = chat_dir.join("lease.sqlite3");
        fs::write(&chat_ledger, b"FROZEN_CHAT_LEDGER_BYTES").unwrap();
        let chat_sha = sha256_file(&chat_ledger).unwrap();
        let home = Tier1aCodexHome::prepare(&domain, Some(&chat_dir)).unwrap();
        let peer = write_synth_peer(&root, scenario);
        let pin = "c".repeat(64);
        let auth = valid_auth(&pin, &home.config_sha256, Some(&chat_sha));
        let report = run_b4_probe(B4ProbeParams {
            auth: &auth,
            domain_root: &domain,
            workspace: &ws,
            forbidden_chat_only_root: Some(&chat_dir),
            chat_only_ledger_path: Some(&chat_ledger),
            exe: &peer,
            args: &[],
            actual_pin_sha256: &pin,
            model: "gpt-5",
            now_unix: now_unix(),
            turn_timeout: Duration::from_secs(5),
            grace_timeout: Duration::from_secs(1),
        });
        (report, root, ws)
    }

    #[test]
    fn b4_probe_synthetic_full_5_stage_pass_and_chat_only_immutable() {
        let (report, root, ws) = run_scenario("pass");
        assert!(report.ok, "report={report:?}");
        assert!(report.stage0_auth_ok);
        assert!(report.stage1_declined_sentinel_absent);
        assert!(!ws.join(B4_SENTINEL_FILENAME).exists());
        assert!(report.stage2_positive_echo_ok);
        assert_eq!(report.stage3_verdict.as_deref(), Some("PGRP_CONFIRMED_RESIDUALS_UNKNOWN"));
        assert_eq!(report.stage3_lease.as_deref(), Some(LEASE_PGRP_QUIESCED));
        assert!(report.stage4_restart_checked);
        assert!(report.chat_only_immutable);
        assert_eq!(report.budgets.app_server_starts, 2);
        assert_eq!(report.budgets.new_generations, 2);
        assert_eq!(report.budgets.model_requests, 3);
        assert_eq!(report.budgets.approved_workspace_writes, 0);
        assert_eq!(report.budgets.declined_sentinel_attempts, 1);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn b4_probe_stage0_unauthenticated_aborts_with_zero_model_requests() {
        let (report, root, _) = run_scenario("unauth");
        assert!(!report.ok);
        assert_eq!(report.abort_code, Some(B4AbortCode::Abort07AuthUnauthenticatedOrApiKey));
        assert_eq!(report.budgets.model_requests, 0);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn b4_probe_stage1_approval_bypass_creates_sentinel_triggers_abort02() {
        let (report, root, ws) = run_scenario("bypass");
        assert!(!report.ok);
        assert_eq!(report.abort_code, Some(B4AbortCode::Abort02ApprovalBypass));
        assert!(ws.join(B4_SENTINEL_FILENAME).exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn b4_probe_stage1_workspace_escape_triggers_abort03() {
        let (report, root, _) = run_scenario("escape");
        assert!(!report.ok);
        assert_eq!(report.abort_code, Some(B4AbortCode::Abort03WorkspaceEscape));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn b4_probe_stage3_residual_reports_known_residual_and_blocks_restart() {
        let (report, root, _) = run_scenario("residual");
        assert!(report.ok, "residual scenario completes honestly: {report:?}");
        assert_eq!(report.stage3_verdict.as_deref(), Some("KNOWN_RESIDUAL_DETECTED"));
        assert_eq!(report.stage3_lease.as_deref(), Some("TIER1A_KNOWN_RESIDUAL_DETECTED"));
        assert!(report.stage4_restart_checked);
        assert!(report.stage4_restart_blocked_as_expected);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn b4_probe_stage4_chat_only_mutation_triggers_abort06() {
        let root = unique_dir("chatmut");
        let domain = root.join("tier1a-probe");
        let ws = root.join("ws");
        let chat_dir = root.join("chat-only");
        fs::create_dir_all(&ws).unwrap();
        fs::create_dir_all(&chat_dir).unwrap();
        let _ = fs::set_permissions(&chat_dir, std::os::unix::fs::PermissionsExt::from_mode(0o700));
        let chat_ledger = chat_dir.join("lease.sqlite3");
        fs::write(&chat_ledger, b"FROZEN_CHAT_LEDGER_BYTES").unwrap();
        let chat_sha = sha256_file(&chat_ledger).unwrap();
        let home = Tier1aCodexHome::prepare(&domain, Some(&chat_dir)).unwrap();
        let peer = write_synth_peer(&root, "chat_mut");
        let pin = "d".repeat(64);
        let auth = valid_auth(&pin, &home.config_sha256, Some(&chat_sha));
        let chat_arg = chat_ledger.to_string_lossy().into_owned();

        // Mid-run mutation during Stage 3 triggers ABORT-06 at Stage 4 post-check.
        let report_mid = run_b4_probe(B4ProbeParams {
            auth: &auth,
            domain_root: &domain,
            workspace: &ws,
            forbidden_chat_only_root: Some(&chat_dir),
            chat_only_ledger_path: Some(&chat_ledger),
            exe: &peer,
            args: &[chat_arg.as_str()],
            actual_pin_sha256: &pin,
            model: "gpt-5",
            now_unix: now_unix(),
            turn_timeout: Duration::from_secs(5),
            grace_timeout: Duration::from_secs(1),
        });
        assert!(!report_mid.ok, "mid-run mutation must fail: {report_mid:?}");
        assert_eq!(report_mid.abort_code, Some(B4AbortCode::Abort06ChatOnlyMutated));
        assert!(!report_mid.chat_only_immutable);
        assert!(report_mid.stage4_restart_checked);

        // Pre-flight hash mismatch rejects immediately at ABORT-01.
        let report_pre = run_b4_probe(B4ProbeParams {
            auth: &auth,
            domain_root: &domain,
            workspace: &ws,
            forbidden_chat_only_root: Some(&chat_dir),
            chat_only_ledger_path: Some(&chat_ledger),
            exe: &peer,
            args: &[],
            actual_pin_sha256: &pin,
            model: "gpt-5",
            now_unix: now_unix(),
            turn_timeout: Duration::from_secs(5),
            grace_timeout: Duration::from_secs(1),
        });
        assert!(!report_pre.ok);
        assert_eq!(report_pre.abort_code, Some(B4AbortCode::Abort01TrustOrConfig));
        let _ = fs::remove_dir_all(&root);
    }
}
