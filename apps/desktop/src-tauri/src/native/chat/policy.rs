//! Strict P2/P3 protocol, effective config, managed hooks, OAuth, and billing validators
//! aligned with OpenAI Codex rust-v0.179.0 app-server-protocol definitions.
use super::home::LOCKED_DISABLED_FEATURES;
use crate::Result;
use serde_json::{json, Value};
use std::{
    path::Path,
    time::{Duration, Instant},
};
use url::Url;

pub(super) const EXPLICIT_BASE_INSTRUCTIONS: &str =
    "You are a plain-text conversational assistant. Respond directly in text without calling tools, commands, files, plugins, or external actions.";
pub(super) const EXPLICIT_DEVELOPER_INSTRUCTIONS: &str =
    "Respond only with plain text. Never use any tools, files, commands, agents or web search.";

pub(crate) const BILLING_RECEIPT_MAX_AGE: Duration = Duration::from_secs(15);

/// All PascalCase hook event fields from rust-v0.179.0 `ManagedHooksRequirements`.
const MANAGED_HOOK_EVENTS: &[&str] = &[
    "PreModelRequest",
    "PostModelRequest",
    "PreToolUse",
    "PermissionRequest",
    "PostToolUse",
    "PreCompact",
    "PostCompact",
    "SessionStart",
    "SessionEnd",
    "UserPromptSubmit",
    "SubagentStart",
    "SubagentStop",
    "Stop",
    "Interrupt",
];

/// Feature flags that must NEVER be true in effective config or required true by MDM.
const FORBIDDEN_ENABLED_FEATURES: &[&str] = LOCKED_DISABLED_FEATURES;

/// Deprecated in 0.179.0. The generated profile must omit it because an explicit
/// boolean emits a startup `configWarning`; if a higher layer forces it true,
/// reject the effective configuration as defense-in-depth.
const DEPRECATED_MULTI_AGENT_FEATURE: &str = "multi_agent";

/// Dedicated RPC allowlist for the explicit OAuth login flow (never allows chat turns or resume).
pub(super) fn allow_oauth_rpc(method: &str) -> Result<()> {
    match method {
        "initialize"
        | "config/read"
        | "configRequirements/read"
        | "account/read"
        | "account/login/start"
        | "account/login/cancel" => Ok(()),
        _ => Err("OAuth 流程 RPC 未授权".into()),
    }
}

/// Validates official OpenAI / ChatGPT origin URLs (no third-party routes or overrides).
pub(super) fn is_official_openai_origin(raw: &str) -> bool {
    let Ok(url) = Url::parse(raw) else {
        return false;
    };
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    matches!(
        host,
        "chatgpt.com" | "auth.openai.com" | "api.openai.com" | "ab.chatgpt.com"
    ) || host.ends_with(".openai.com")
}

/// Validates `InitializeResponse` from rust-v0.179.0 `app-server-protocol/src/protocol/v1.rs`.
pub(crate) fn validate_initialize_response(v: &Value, expected_codex_home: &Path) -> Result<()> {
    let home = v
        .get("codexHome")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or("initialize 响应缺少 codexHome")?;
    let home_path = Path::new(home);
    if !home_path.is_absolute() || home_path != expected_codex_home {
        return Err("initialize 响应的 codexHome 与专属目录不一致".into());
    }
    if let Some(family) = v.get("platformFamily") {
        if family.as_str() != Some("unix") {
            return Err("initialize 响应 platformFamily 不匹配".into());
        }
    }
    if let Some(os) = v.get("platformOs") {
        if os.as_str() != Some("macos") {
            return Err("initialize 响应 platformOs 不匹配".into());
        }
    }
    Ok(())
}

/// Builds the exact `rust-v0.179.0` `thread/start` parameters for isolated ephemeral chat.
/// `sandbox` and `permissions` are mutually exclusive in `thread_processor.rs:1476`;
/// we explicitly send `sandbox: "read-only"` and omit `permissions`, `selectedCapabilityRoots`,
/// `projectId`, `daybreakEnabled`, and `historyMode`.
pub(crate) fn build_isolated_thread_start_params(
    model: &str,
    cwd: &Path,
    effort: Option<&str>,
) -> Value {
    let mut args = json!({
        "model": model,
        "modelProvider": "openai",
        "allowProviderModelFallback": false,
        "isolatedDynamicTools": true,
        "ephemeral": true,
        "environments": [],
        "dynamicTools": [],
        "baseInstructions": EXPLICIT_BASE_INSTRUCTIONS,
        "developerInstructions": EXPLICIT_DEVELOPER_INSTRUCTIONS,
        "approvalPolicy": "never",
        "runtimeWorkspaceRoots": [],
        "sandbox": "read-only",
        "cwd": cwd.to_string_lossy(),
    });
    if let Some(req) = effort {
        args["config"] = json!({ "model_reasoning_effort": req });
    }
    args
}

/// Strictly verifies `ThreadStartResponse` against rust-v0.179.0 wire contract.
/// Missing, `false`, wrong-type, or drifted isolation fields FAIL CLOSED so `turn/start`
/// is never sent and no persistent-thread fallback can ever happen.
pub(crate) fn validate_isolated_thread_start_response(
    r: &Value,
    expected_model: &str,
    expected_cwd: &Path,
) -> Result<String> {
    if r.get("isolatedDynamicTools") != Some(&Value::Bool(true)) {
        return Err("服务端未确认 isolatedDynamicTools=true，禁止发送且不允许回退普通线程".into());
    }
    let thread = r.get("thread").ok_or("thread/start 响应缺少 thread")?;
    let id = thread
        .get("id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or("thread/start 响应缺少 thread.id")?;
    if thread.get("ephemeral") != Some(&Value::Bool(true)) {
        return Err("服务端未确认 thread.ephemeral=true，禁止使用持久线程".into());
    }
    if r.get("modelProvider").and_then(Value::as_str) != Some("openai") {
        return Err("thread/start modelProvider 必须为 openai".into());
    }
    if r.get("model").and_then(Value::as_str) != Some(expected_model) {
        return Err("thread/start 实际模型与请求不一致".into());
    }
    if r.get("approvalPolicy").and_then(Value::as_str) != Some("never") {
        return Err("thread/start approvalPolicy 必须为 never".into());
    }
    if r["sandbox"]["type"] != "readOnly" || r["sandbox"]["networkAccess"] != false {
        return Err("thread/start sandbox 必须为 readOnly 且无网络访问".into());
    }
    let expected_cwd_str = expected_cwd.to_str().ok_or("cwd 非 UTF-8")?;
    if r.get("cwd").and_then(Value::as_str) != Some(expected_cwd_str) {
        return Err("thread/start cwd 与受控空目录不一致".into());
    }
    match r.get("instructionSources") {
        Some(Value::Array(arr)) if arr.is_empty() => {}
        _ => return Err("thread/start instructionSources 必须为空数组".into()),
    }
    match r.get("runtimeWorkspaceRoots") {
        Some(Value::Array(arr)) if arr.is_empty() => {}
        _ => return Err("thread/start runtimeWorkspaceRoots 必须为空数组".into()),
    }
    if let Some(tier) = r.get("serviceTier") {
        if !tier.is_null() && tier.as_str() != Some("default") {
            return Err("thread/start serviceTier 不得切换为付费/加速档位".into());
        }
    }
    if thread["status"]["type"] != "idle" {
        return Err("thread/start 线程状态必须为 idle".into());
    }
    if thread["turns"]
        .as_array()
        .is_some_and(|ts| ts.iter().any(|t| t["status"] == "inProgress"))
    {
        return Err("thread/start 线程存在进行中轮次".into());
    }
    if let Some(envs) = thread.get("environments") {
        if !envs.is_null() && !envs.as_array().is_some_and(|a| a.is_empty()) {
            return Err("thread/start 挂载了未授权环境".into());
        }
    }
    Ok(id.to_owned())
}

fn path_within(candidate: &Path, root: &Path) -> bool {
    candidate.is_absolute() && (candidate == root || candidate.starts_with(root))
}

/// Validates `config/read` response (`includeLayers: true`).
pub(crate) fn validate_effective_config(v: &Value, codex_home: &Path) -> Result<()> {
    let cfg = v.get("config").ok_or("config/read 响应缺少 config")?;
    if cfg.get("model_provider").and_then(Value::as_str) != Some("openai") {
        return Err("生效配置 model_provider 必须为内置 openai".into());
    }
    if cfg.get("forced_login_method").and_then(Value::as_str) != Some("chatgpt") {
        return Err("生效配置 forced_login_method 必须为 chatgpt".into());
    }
    match cfg.get("cli_auth_credentials_store").and_then(Value::as_str) {
        Some("keyring") => {}
        Some("auto" | "file" | "ephemeral") => {
            return Err("禁止使用 auto/file/ephemeral 凭证存储，必须显式 keyring".into());
        }
        _ => return Err("生效配置缺少 cli_auth_credentials_store=keyring".into()),
    }
    if cfg.get("sandbox_mode").and_then(Value::as_str) != Some("read-only") {
        return Err("生效配置 sandbox_mode 必须为 read-only".into());
    }
    if cfg.get("approval_policy").and_then(Value::as_str) != Some("never") {
        return Err("生效配置 approval_policy 必须为 never".into());
    }
    if cfg.get("web_search").and_then(Value::as_str) != Some("disabled") {
        return Err("生效配置 web_search 必须为 disabled".into());
    }
    // Check flattened/additional fields for disallowed overrides & routes.
    for key in [
        "model_providers",
        "base_url",
        "openai_base_url",
        "env_key",
        "experimental_bearer_token",
        "usage_url",
        "auth_command",
        "hooks",
    ] {
        if let Some(val) = cfg.get(key) {
            let empty_map = val.as_object().is_some_and(|m| m.is_empty());
            if !val.is_null() && !empty_map {
                return Err(format!("生效配置包含禁止字段 {key}").into());
            }
        }
    }
    if let Some(base) = cfg.get("chatgpt_base_url").and_then(Value::as_str) {
        if !is_official_openai_origin(base) {
            return Err("生效配置包含非官方 chatgpt_base_url 路由".into());
        }
    }
    if let Some(mcp) = cfg.get("mcp_servers") {
        if !mcp.is_null() && !mcp.as_object().is_some_and(|m| m.is_empty()) {
            return Err("生效配置存在未禁用的 mcp_servers".into());
        }
    }
    if cfg.pointer("/agents/enabled") != Some(&Value::Bool(false)) {
        return Err("生效配置必须显式锁定 agents.enabled=false".into());
    }
    if let Some(sqlite) = cfg.get("sqlite_home").and_then(Value::as_str) {
        if !path_within(Path::new(sqlite), codex_home) {
            return Err("生效配置 sqlite_home 逃逸出专属 CODEX_HOME".into());
        }
    }
    if let Some(log_dir) = cfg.get("log_dir").and_then(Value::as_str) {
        if !path_within(Path::new(log_dir), codex_home) {
            return Err("生效配置 log_dir 逃逸出专属 CODEX_HOME".into());
        }
    }
    let feats = cfg
        .get("features")
        .and_then(Value::as_object)
        .ok_or("生效配置缺少 features")?;
    for flag in FORBIDDEN_ENABLED_FEATURES {
        if feats.get(*flag) == Some(&Value::Bool(true)) {
            return Err(format!("生效配置启用了禁止特性 {flag}").into());
        }
    }
    if feats.get(DEPRECATED_MULTI_AGENT_FEATURE) == Some(&Value::Bool(true)) {
        return Err("生效配置启用了已弃用的 multi_agent 回退".into());
    }
    if feats.get("multi_agent_v2") != Some(&Value::Bool(false)) {
        return Err("生效配置必须显式锁定 multi_agent_v2=false".into());
    }
    if feats.get("skip_host_skill_discovery") != Some(&Value::Bool(true)) {
        return Err("生效配置必须显式锁定 skip_host_skill_discovery=true".into());
    }
    if cfg.pointer("/skills/bundled/enabled") != Some(&Value::Bool(false)) {
        return Err("生效配置必须显式禁用 bundled system skills".into());
    }
    if cfg.pointer("/skills/include_instructions") != Some(&Value::Bool(false)) {
        return Err("生效配置必须显式禁用自动 skills 指令块".into());
    }
    if let Some(layers) = v.get("layers").and_then(Value::as_array) {
        for layer in layers {
            let src = &layer["name"];
            match src.get("type").and_then(Value::as_str) {
                Some("project") => {
                    return Err("检测到项目级配置层，拒绝隔离会话".into());
                }
                Some("user") => {
                    if let Some(file) = src.get("file").and_then(Value::as_str) {
                        if !path_within(Path::new(file), codex_home) {
                            return Err("用户配置层位于专属 CODEX_HOME 之外".into());
                        }
                    }
                    if src.get("profile").is_some_and(|p| !p.is_null()) {
                        return Err("检测到未授权的用户配置 profile".into());
                    }
                }
                _ => {}
            }
        }
    }
    Ok(())
}

/// Validates `configRequirements/read` response, including PascalCase `ManagedHooksRequirements`.
pub(crate) fn validate_config_requirements(v: &Value, codex_home: &Path) -> Result<()> {
    let Some(req) = v.get("requirements") else {
        return Ok(());
    };
    if req.is_null() {
        return Ok(());
    }
    if !req.is_object() {
        return Err("configRequirements/read requirements 格式无效".into());
    }
    if req.get("allowLocal") == Some(&Value::Bool(false)) {
        return Err("管理策略禁止本地会话".into());
    }
    if let Some(hooks) = req.get("hooks").filter(|h| !h.is_null()) {
        if hooks.get("managedDir").is_some_and(|d| !d.is_null())
            || hooks.get("windowsManagedDir").is_some_and(|d| !d.is_null())
        {
            return Err("存在托管钩子目录配置，拒绝启动".into());
        }
        for event in MANAGED_HOOK_EVENTS {
            if hooks
                .get(*event)
                .and_then(Value::as_array)
                .is_some_and(|arr| !arr.is_empty())
            {
                return Err(format!("存在托管钩子策略冲突：{event}").into());
            }
        }
    }
    if let Some(mp) = req.get("modelProvider").and_then(Value::as_str) {
        if mp != "openai" {
            return Err("管理策略要求非官方 modelProvider".into());
        }
    }
    if let Some(allowed) = req.get("allowedModelProviders").and_then(Value::as_array) {
        if !allowed.iter().any(|x| x.as_str() == Some("openai")) {
            return Err("管理策略不允许 openai provider".into());
        }
    }
    if let Some(providers) = req.get("modelProviders").filter(|p| !p.is_null()) {
        if providers.as_object().is_some_and(|m| !m.is_empty()) {
            return Err("管理策略注入了自定义 modelProviders 定义".into());
        }
    }
    if let Some(methods) = req.get("allowedLoginMethods").and_then(Value::as_array) {
        if !methods.iter().any(|x| x.as_str() == Some("chatgpt")) {
            return Err("管理策略不允许 chatgpt 登录方式".into());
        }
    }
    if let Some(store) = req.get("cliAuthCredentialsStore").and_then(Value::as_str) {
        if store != "keyring" {
            return Err("管理策略要求非 keyring 凭证存储，拒绝静默回退".into());
        }
    }
    if let Some(base) = req.get("chatgptBaseUrl").and_then(Value::as_str) {
        if !is_official_openai_origin(base) {
            return Err("管理策略设置了非官方 chatgptBaseUrl".into());
        }
    }
    if let Some(policies) = req.get("allowedApprovalPolicies").and_then(Value::as_array) {
        if !policies.iter().any(|x| x.as_str() == Some("never")) {
            return Err("管理策略不允许 approvalPolicy=never".into());
        }
    }
    if let Some(modes) = req.get("allowedSandboxModes").and_then(Value::as_array) {
        if !modes.iter().any(|x| x.as_str() == Some("read-only")) {
            return Err("管理策略不允许 sandboxMode=read-only".into());
        }
    }
    if let Some(ws) = req.get("allowedWebSearchModes").and_then(Value::as_array) {
        if !ws.iter().any(|x| x.as_str() == Some("disabled")) {
            return Err("管理策略不允许禁用 web_search".into());
        }
    }
    if let Some(feats) = req.get("featureRequirements").and_then(Value::as_object) {
        for flag in FORBIDDEN_ENABLED_FEATURES {
            if feats.get(*flag) == Some(&Value::Bool(true)) {
                return Err(format!("管理策略强制启用了禁止特性 {flag}").into());
            }
        }
        if feats.get(DEPRECATED_MULTI_AGENT_FEATURE) == Some(&Value::Bool(true)) {
            return Err("管理策略强制启用了已弃用的 multi_agent 回退".into());
        }
    }
    if let Some(sqlite) = req.get("sqliteHome").and_then(Value::as_str) {
        if !path_within(Path::new(sqlite), codex_home) {
            return Err("管理策略重定向 sqliteHome 至专属目录外".into());
        }
    }
    if let Some(log_dir) = req.get("logDir").and_then(Value::as_str) {
        if !path_within(Path::new(log_dir), codex_home) {
            return Err("管理策略重定向 logDir 至专属目录外".into());
        }
    }
    Ok(())
}

/// Non-secret account binding pinned to a single owner generation.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct AccountIdentity {
    pub account_id: Option<String>,
    pub user_id: Option<String>,
    pub plan_type: Option<String>,
    pub generation: i64,
}

impl AccountIdentity {
    pub fn matches(&self, other: &Self) -> bool {
        self.generation == other.generation
            && self.account_id == other.account_id
            && self.user_id == other.user_id
    }
}

/// Fresh billing receipt bound to one owner generation, account, and timestamp.
#[derive(Clone, Debug)]
pub(crate) struct BillingReceipt {
    pub identity: AccountIdentity,
    pub ordinary_usage_allowed: bool,
    pub issued_at: Instant,
}

impl BillingReceipt {
    pub fn is_valid_for(
        &self,
        expected_identity: &AccountIdentity,
        now: Instant,
        max_age: Duration,
    ) -> bool {
        self.ordinary_usage_allowed
            && self.identity.matches(expected_identity)
            && now
                .checked_duration_since(self.issued_at)
                .is_some_and(|age| age <= max_age)
    }
}

/// Native OAuth state machine (synthetic-verified only in this milestone).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum OAuthState {
    Unauthenticated,
    Pending { login_id: String, generation: i64 },
    Authenticated(AccountIdentity),
    Blocked { reason: String },
}

impl Default for OAuthState {
    fn default() -> Self {
        Self::Unauthenticated
    }
}

impl OAuthState {
    pub fn start(&mut self, login_id: String, generation: i64) -> Result<()> {
        if login_id.is_empty() || login_id.len() > 256 {
            return Err("无效的 loginId".into());
        }
        *self = Self::Pending {
            login_id,
            generation,
        };
        Ok(())
    }

    pub fn complete(&mut self, login_id: &str, success: bool, generation: i64) -> Result<()> {
        match self {
            Self::Pending {
                login_id: expected,
                generation: expected_gen,
            } if expected == login_id && *expected_gen == generation => {
                if success {
                    Ok(())
                } else {
                    *self = Self::Blocked {
                        reason: "LOGIN_REJECTED".into(),
                    };
                    Err("OAuth 登录被拒绝".into())
                }
            }
            _ => Err("OAuth 完成事件与当前登录会话不匹配".into()),
        }
    }

    pub fn confirm_account(&mut self, identity: AccountIdentity) {
        *self = Self::Authenticated(identity);
    }

    pub fn block_keyring_unavailable(&mut self) {
        *self = Self::Blocked {
            reason: "KEYRING_UNAVAILABLE".into(),
        };
    }

    pub fn invalidate(&mut self) {
        *self = Self::Unauthenticated;
    }
}

/// Validates an `account/read` payload for ChatGPT-only auth & official backend origin.
pub(crate) fn validate_account_response(
    account_resp: &Value,
    generation: i64,
) -> Result<AccountIdentity> {
    let account = account_resp
        .get("account")
        .ok_or("account/read 响应缺少 account")?;
    if account.is_null() {
        return Err("账户已登出或未认证".into());
    }
    if account.get("type").and_then(Value::as_str) != Some("chatgpt") {
        return Err("仅允许官方 ChatGPT OAuth 订阅账户".into());
    }
    if let Some(req_auth) = account_resp.get("requiresOpenaiAuth") {
        if req_auth != &Value::Bool(true) {
            return Err("account/read requiresOpenaiAuth 异常".into());
        }
    }
    let mut account_id = None;
    if let Some(routing) = account_resp.get("workspaceRouting").filter(|r| !r.is_null()) {
        let origin = routing
            .get("backendOrigin")
            .and_then(Value::as_str)
            .ok_or("workspaceRouting 缺少 backendOrigin")?;
        if !is_official_openai_origin(origin) {
            return Err("workspaceRouting backendOrigin 非官方地址，拒绝发送".into());
        }
        account_id = routing
            .get("chatgptAccountId")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
    }
    let user_id = account_resp
        .get("userId")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let plan_type = account
        .get("planType")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    Ok(AccountIdentity {
        account_id,
        user_id,
        plan_type,
        generation,
    })
}

/// Validates `account/rateLimits/read` strictly.
/// `ordinaryUsageAllowed` MUST be boolean `true` (never `false`, `null`, missing, or string).
pub(crate) fn validate_rate_limits_response(
    limits: &Value,
    identity: &AccountIdentity,
    issued_at: Instant,
) -> Result<BillingReceipt> {
    if limits.get("ordinaryUsageAllowed") != Some(&Value::Bool(true)) {
        return Err("未确认普通订阅额度可用（ordinaryUsageAllowed 非 true），禁止发送且不切换付费 credits/API".into());
    }
    let mut resolved = identity.clone();
    if let Some(limit_acct) = limits.get("accountId").and_then(Value::as_str) {
        if !limit_acct.is_empty() {
            if let Some(ref bound) = resolved.account_id {
                if bound != limit_acct {
                    return Err("额度回执 accountId 与当前登录账户不匹配，拒绝发送".into());
                }
            } else {
                resolved.account_id = Some(limit_acct.to_owned());
            }
        }
    }
    if limits["rateLimits"]["spendControlReached"] == Value::Bool(true) {
        return Err("账户已触达消费上限（spendControlReached=true），禁止发送".into());
    }
    if let Some(buckets) = limits["rateLimitsByLimitId"].as_object() {
        for snap in buckets.values() {
            if snap["spendControlReached"] == Value::Bool(true) {
                return Err("额度桶已触达消费上限，禁止发送".into());
            }
        }
    }
    Ok(BillingReceipt {
        identity: resolved,
        ordinary_usage_allowed: true,
        issued_at,
    })
}

/// Maps keyring errors during login/config checks to explicit refusal without file fallback.
pub(super) fn is_keyring_unavailable_error(msg: &str) -> bool {
    let lower = msg.to_ascii_lowercase();
    (lower.contains("keyring") || lower.contains("keychain") || lower.contains("credential"))
        && (lower.contains("unavailable")
            || lower.contains("denied")
            || lower.contains("locked")
            || lower.contains("not found")
            || lower.contains("不可用"))
}
