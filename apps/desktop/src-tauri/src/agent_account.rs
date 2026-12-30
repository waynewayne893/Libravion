//! Read-only account, billing-source and usage view for the Agent & Account
//! Center (LIBRAVION Track A · accounts and usage).
//!
//! The only live source is the Codex app-server connection the workbench
//! already owns. `account/read` (refreshToken false) brackets the quota and
//! optional usage reads. A change of identity invalidates the entire read.
//! Nothing here starts a process, signs in or out,
//! switches a credential, redeems a reset credit, buys anything or falls back
//! to another billing source. The WebView receives the projection built in
//! this module, never the raw payload: tokens, opaque account ids and
//! backend-authored banner text stay in the host.

use serde::Deserialize;
use serde_json::{json, Value};

pub const SCHEMA: u64 = 1;
const ACCOUNT_TYPES: [&str; 4] = ["chatgpt", "apiKey", "amazonBedrock", "gcp"];

/// A read request from the WebView. There is no field that could name a
/// method, a provider or a command: reading is the only operation.
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Read {},
}

pub type ReadError = Box<dyn std::error::Error + Send + Sync>;

/// The snapshot for a connection that cannot be read right now. Every field
/// stays unread; nothing is inferred from the connection state alone.
pub fn idle_view(connection: &str, read_at: u64) -> Value {
    let failure = failure(connection, None);
    json!({
        "schema": SCHEMA,
        "readAt": read_at,
        "connection": connection,
        "account": {
            "status": "unconfirmed", "type": Value::Null, "planType": Value::Null,
            "emailMasked": Value::Null, "workspaceName": Value::Null, "failure": failure,
        },
        "quota": {
            "status": "notRead", "ordinaryUsageAllowed": Value::Null,
            "resetCreditsAvailable": Value::Null, "buckets": [], "failure": failure,
        },
        "usage": {
            "status": "notRead", "lifetimeTokens": Value::Null, "peakDailyTokens": Value::Null,
            "longestRunningTurnSec": Value::Null, "currentStreakDays": Value::Null,
            "longestStreakDays": Value::Null, "failure": failure,
        },
    })
}

fn failure(kind: &str, code: Option<i64>) -> Value {
    json!({"kind": kind, "code": code})
}

/// Classifies a failed read from the host's own fixed error copy (see
/// `native::public_rpc` and `native::Server::call`). Only the kind and the
/// numeric JSON-RPC code survive; provider text never does.
pub fn classify(message: &str) -> (&'static str, Option<i64>) {
    const PREFIX: &str = "Codex 未完成 ";
    const CODE: &str = "，错误码 ";
    if let Some(rest) = message.strip_prefix(PREFIX) {
        let code = rest.find(CODE).and_then(|at| {
            rest[at + CODE.len()..]
                .chars()
                .take_while(|c| c.is_ascii_digit() || *c == '-')
                .collect::<String>()
                .parse()
                .ok()
        });
        return ("rpc", code);
    }
    if message == "聊天 RPC 未授权" {
        ("readRestricted", None)
    } else if message.contains("超时") {
        ("timeout", None)
    } else {
        ("transport", None)
    }
}

/// Keeps the first character of the local part and the domain, so the user can
/// tell accounts apart without the address itself leaving the host.
pub fn mask_email(email: &str) -> Option<String> {
    let email = email.trim();
    if email.is_empty() || email.len() > 254 || email.chars().any(char::is_control) {
        return None;
    }
    let (local, domain) = email.rsplit_once('@')?;
    let hint: String = local.chars().next().map(|c| c.to_string()).unwrap_or_default();
    Some(if domain.is_empty() {
        "***".to_owned()
    } else {
        format!("{hint}***@{domain}")
    })
}

fn finite(value: &Value) -> Option<f64> {
    value.as_f64().filter(|n| n.is_finite())
}

fn unsigned(value: &Value) -> Option<u64> {
    value.as_u64()
}

/// Short identifier in the vendor's own charset (plan types, limit ids,
/// reached types). Anything else is dropped rather than forwarded.
fn identifier(value: &Value) -> Option<String> {
    let text = value.as_str()?;
    ((1..=64).contains(&text.len())
        && text.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.')))
    .then(|| text.to_owned())
}

/// User-facing label. Length bounded and free of control characters.
fn label(value: &Value, max: usize) -> Option<String> {
    let text = value.as_str()?.trim();
    (!text.is_empty() && text.chars().count() <= max && !text.chars().any(char::is_control))
        .then(|| text.to_owned())
}

/// Decimal amount as the backend wrote it (credits balance). Not a number the
/// host interprets, so it keeps its precision.
fn amount(value: &Value) -> Option<String> {
    let text = value.as_str()?;
    ((1..=32).contains(&text.len())
        && text.parse::<f64>().is_ok_and(f64::is_finite))
    .then(|| text.to_owned())
}

type Read = Result<Value, ReadError>;

fn project_window(window: &Value) -> Value {
    let used = finite(&window["usedPercent"]).filter(|n| *n >= 0.0);
    let Some(used) = used else { return Value::Null };
    json!({
        "usedPercent": used,
        "remainingPercent": (100.0 - used).clamp(0.0, 100.0),
        "windowMinutes": unsigned(&window["windowDurationMins"]).filter(|n| *n > 0),
        "resetsAt": unsigned(&window["resetsAt"]).filter(|n| (1..=8_640_000_000_000).contains(n)),
    })
}

fn project_bucket(snapshot: &Value) -> Value {
    let credits = &snapshot["credits"];
    json!({
        "limitId": identifier(&snapshot["limitId"]),
        "limitName": label(&snapshot["limitName"], 64),
        "normalModelSlug": identifier(&snapshot["normalModelSlug"]),
        "planType": identifier(&snapshot["planType"]),
        "primary": project_window(&snapshot["primary"]),
        "secondary": project_window(&snapshot["secondary"]),
        "credits": if credits.is_object() {
            json!({
                "hasCredits": credits["hasCredits"].as_bool(),
                "unlimited": credits["unlimited"].as_bool(),
                "balance": amount(&credits["balance"]),
            })
        } else { Value::Null },
        "limitReached": identifier(&snapshot["rateLimitReachedType"]),
        "spendControlReached": snapshot["spendControlReached"].as_bool(),
    })
}

fn bucket_has_data(bucket: &Value) -> bool {
    !bucket["primary"].is_null()
        || !bucket["secondary"].is_null()
        || bucket["credits"].as_object().is_some_and(|fields| fields.values().any(|field| !field.is_null()))
        || bucket["limitReached"].is_string()
        || bucket["spendControlReached"].is_boolean()
}

/// Shared by the account view and the final native send gate. Optional
/// signals may be absent, but malformed values cannot prove a safe balance.
fn spend_control(read: &Value) -> Result<bool, &'static str> {
    let mut reached = false;
    let mut malformed = false;
    let mut observe = |bucket: &Value| {
        if !bucket.is_object() { malformed = true; return }
        match &bucket["spendControlReached"] {
            Value::Bool(true) => reached = true,
            // The optional cap signal is nullable in the App Server protocol.
            // Absence never substitutes for ordinaryUsageAllowed == true.
            Value::Null | Value::Bool(false) => {}
            _ => malformed = true,
        }
    };
    observe(read);
    // The protocol permits a missing or null optional snapshot. An entry
    // actually present in the keyed map must itself be a snapshot.
    if !read["rateLimits"].is_null() { observe(&read["rateLimits"]) }
    if let Some(by_id) = read["rateLimitsByLimitId"].as_object() {
        for bucket in by_id.values() { observe(bucket) }
    } else if !read["rateLimitsByLimitId"].is_null() {
        malformed = true;
    }
    if reached { Ok(true) } else if malformed { Err("无法确认账户消费上限") } else { Ok(false) }
}

fn check_workspace(response: &Value, workspace_id: Option<&str>) -> Result<(), &'static str> {
    // A userId cannot establish ownership of a workspace quota.
    if let Some(raw) = response.get("accountId").filter(|v| !v.is_null()) {
        let id = raw.as_str().filter(|s| !s.trim().is_empty())
            .ok_or("额度回执账户标识无效")?;
        if workspace_id != Some(id) {
            return Err("额度回执 accountId 与当前登录账户不匹配，拒绝发送");
        }
    }
    Ok(())
}

/// Both App Server send paths require a fresh positive subscription signal.
/// Never infer permission from displayed balances, reset credits or an API key.
pub(crate) fn require_subscription_quota(
    limits: &Value,
    workspace_id: Option<&str>,
) -> Result<(), &'static str> {
    if limits.get("ordinaryUsageAllowed") != Some(&Value::Bool(true)) {
        return Err("未确认普通订阅额度可用（ordinaryUsageAllowed 非 true），禁止发送且不切换付费 credits/API");
    }
    check_workspace(limits, workspace_id)?;
    if spend_control(limits)? {
        return Err("账户已触达消费上限，禁止发送");
    }
    Ok(())
}

/// Projects one rate-limit snapshot per metered bucket. The multi-bucket view
/// wins when the backend sends it; otherwise the single backward-compatible
/// bucket is used. The upsell banner, the account id and the reset-credit rows
/// are not projected.
fn project_quota(read: &Value) -> Value {
    let mut buckets: Vec<Value> = Vec::new();
    if let Some(by_id) = read["rateLimitsByLimitId"].as_object() {
        for (id, snapshot) in by_id {
            let mut bucket = project_bucket(snapshot);
            if bucket["limitId"].is_null() {
                bucket["limitId"] = identifier(&Value::String(id.clone())).map(Value::String).unwrap_or(Value::Null);
            }
            if bucket_has_data(&bucket) {
                buckets.push(bucket);
            }
        }
    }
    if buckets.is_empty() {
        let bucket = project_bucket(&read["rateLimits"]);
        if bucket_has_data(&bucket) {
            buckets.push(bucket);
        }
    }
    buckets.sort_by(|a, b| a["limitId"].as_str().cmp(&b["limitId"].as_str()));
    let cap = spend_control(read);
    let ordinary = read["ordinaryUsageAllowed"].as_bool().filter(|_| cap.is_ok());
    let reset_credits = unsigned(&read["rateLimitResetCredits"]["availableCount"]);
    // A metered map can omit the default bucket. Its explicit spending cap
    // must still override any positive ordinary-usage signal on the screen.
    let capped = cap == Ok(true);
    let available = !buckets.is_empty() || ordinary.is_some() || reset_credits.is_some() || capped;
    json!({
        "status": if available { "ok" } else { "notRead" },
        "ordinaryUsageAllowed": ordinary,
        "spendControlReached": capped.then_some(true),
        "resetCreditsAvailable": reset_credits,
        "buckets": buckets,
        "failure": if available { Value::Null } else { failure("quotaNotReturned", None) },
    })
}

fn project_usage(summary: &Value) -> Value {
    let available = [
        "lifetimeTokens", "peakDailyTokens", "longestRunningTurnSec",
        "currentStreakDays", "longestStreakDays",
    ].iter().any(|key| unsigned(&summary[*key]).is_some());
    json!({
        "status": if available { "ok" } else { "notRead" },
        "lifetimeTokens": unsigned(&summary["lifetimeTokens"]),
        "peakDailyTokens": unsigned(&summary["peakDailyTokens"]),
        "longestRunningTurnSec": unsigned(&summary["longestRunningTurnSec"]),
        "currentStreakDays": unsigned(&summary["currentStreakDays"]),
        "longestStreakDays": unsigned(&summary["longestStreakDays"]),
        "failure": if available { Value::Null } else { failure("usageNotReturned", None) },
    })
}

// Keep identity material in the host. The WebView receives only an in-memory
// revision for segregating cached readings, never a user id, hash or credential.
// A revision is not a login assertion and cannot authorize a model request.
fn account_revision(account: &Value) -> Option<u64> {
    use std::hash::{BuildHasher, RandomState};
    use std::sync::{Mutex, OnceLock};

    static KEY: OnceLock<RandomState> = OnceLock::new();
    static LAST: Mutex<(u64, u64)> = Mutex::new((0, 0));
    let workspace = account["workspaceRouting"]["chatgptAccountId"].as_str()?;
    let user = account["userId"].as_str()?;
    if workspace.trim().is_empty() || user.trim().is_empty() {
        return None;
    }
    let digest = KEY.get_or_init(RandomState::new).hash_one((workspace, user));
    let mut last = LAST.lock().ok()?;
    if last.0 != digest || last.1 == 0 {
        *last = (digest, last.1.checked_add(1)?);
    }
    Some(last.1)
}

pub(crate) fn valid_subscription(read: &Value) -> bool {
    if read["account"]["type"] != "chatgpt"
        || read.get("requiresOpenaiAuth").is_some_and(|v| v != true)
    {
        return false;
    }
    #[cfg(target_os = "macos")]
    if crate::native::chat::policy::validate_account_response(read, 0).is_err() {
        return false;
    }
    let routing = &read["workspaceRouting"];
    let workspace = &routing["chatgptAccountId"];
    let user = &read["userId"];
    let valid_id = |id: &Value| id.as_str().is_some_and(|s| !s.trim().is_empty());
    (routing.is_null() || routing.is_object())
        && (workspace.is_null() || valid_id(workspace))
        && (user.is_null() || valid_id(user))
        && (valid_id(workspace) || valid_id(user))
}

fn same_identity(before: &Value, after: &Value) -> bool {
    valid_subscription(after)
        && before["account"] == after["account"]
        && before["userId"] == after["userId"]
        && before["workspaceRouting"]["chatgptAccountId"] == after["workspaceRouting"]["chatgptAccountId"]
        && before["workspaceRouting"]["backendOrigin"] == after["workspaceRouting"]["backendOrigin"]
}

fn matches_workspace(response: &Value, account: &Value) -> bool {
    check_workspace(response, account["workspaceRouting"]["chatgptAccountId"].as_str()).is_ok()
}

pub(crate) fn identity_failure(read_at: u64, kind: &str) -> Value {
    let mut view = idle_view(kind, read_at);
    view["connection"] = json!("connected");
    view["quota"]["status"] = json!("error");
    view
}

/// Read-only snapshot on the already owned connection. A pending turn or stop
/// sends nothing. API, cloud and unconfirmed credentials stop after identity.
#[cfg(any(test, not(target_os = "macos")))]
pub fn codex_snapshot(pending: bool, read_at: u64, call: impl FnMut(&str, Value) -> Read) -> Value {
    snapshot_with_binding(pending, read_at, call, |_| {})
}

/// The native owner can retain the confirmed identity for a subsequent
/// preflight. It is deliberately excluded from the serialized projection.
pub(crate) fn snapshot_with_binding(
    pending: bool,
    read_at: u64,
    mut call: impl FnMut(&str, Value) -> Read,
    bind: impl FnOnce(&Value),
) -> Value {
    if pending {
        return idle_view("pendingTurn", read_at);
    }
    let read = match call("account/read", json!({"refreshToken": false})) {
        Ok(read) => read,
        Err(e) => {
            let (kind, code) = classify(&e.to_string());
            let mut view = idle_view("accountUnconfirmed", read_at);
            view["connection"] = json!("connected");
            view["account"]["failure"] = failure(kind, code);
            return view;
        }
    };
    let info = &read["account"];
    let signed_out = read.get("account").is_some_and(Value::is_null);
    let mut view = idle_view(if signed_out { "signedOut" } else { "accountUnconfirmed" }, read_at);
    view["connection"] = json!("connected");
    if signed_out {
        view["account"]["status"] = json!("signedOut");
        view["account"]["failure"] = Value::Null;
        return view;
    }
    let Some(kind) = info["type"].as_str().filter(|t| ACCOUNT_TYPES.contains(t)) else {
        view["account"]["failure"] = failure("unknownAccountType", None);
        return view;
    };
    view["account"] = json!({
        "status": "signedIn", "type": kind, "planType": identifier(&info["planType"]),
        "emailMasked": info["email"].as_str().and_then(mask_email),
        "workspaceName": label(&info["workspaceName"], 80),
        "failure": Value::Null,
    });
    if kind != "chatgpt" {
        view["quota"]["failure"] = failure("subscriptionOnly", None);
        view["usage"]["failure"] = failure("subscriptionOnly", None);
        return view;
    }
    if !valid_subscription(&read) {
        return identity_failure(read_at, "accountUnconfirmed");
    }

    let limits = call("account/rateLimits/read", json!({
        "supportsLunaReserve": false, "excludeResetCreditDetails": true,
    }));
    match limits {
        Ok(limits) => {
            if !matches_workspace(&limits, &read) {
                return identity_failure(read_at, "accountMismatch");
            }
            view["quota"] = project_quota(&limits);
            view["quota"]["accountMatched"] = json!(limits["accountId"].is_string());
        }
        Err(e) => {
            let (kind, code) = classify(&e.to_string());
            view["quota"]["status"] = json!("error");
            view["quota"]["failure"] = failure(kind, code);
            // Do not issue more calls on an out-of-sync transport.
            if kind != "rpc" {
                view["usage"]["failure"] = failure(kind, code);
                return view;
            }
        }
    }
    // On Mac the chat-only RPC policy still denies this optional method
    // before any bytes are written. Do not change that allowlist.
    match call("account/usage/read", json!({})) {
        Ok(usage) => {
            if !matches_workspace(&usage, &read) {
                return identity_failure(read_at, "accountMismatch");
            }
            view["usage"] = project_usage(&usage["summary"]);
        }
        Err(e) => {
            let (kind, code) = classify(&e.to_string());
            view["usage"]["status"] = json!("error");
            view["usage"]["failure"] = failure(kind, code);
        }
    }
    match call("account/read", json!({"refreshToken": false})) {
        Ok(after) if same_identity(&read, &after) => {
            bind(&read);
            view["accountRevision"] = json!(account_revision(&read));
            view
        }
        Ok(_) => identity_failure(read_at, "accountMismatch"),
        Err(_) => identity_failure(read_at, "accountUnconfirmed"),
    }
}

pub fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// Display-only identity of the host-reverified Codex package/binding. A
/// missing, changed or invalid release returns `None` rather than an assumed
/// version. This never grants a connection or a send.
#[cfg(target_os = "macos")]
fn codex_runtime_identity(
    core: &crate::Core,
) -> Option<crate::native::quota::evidence::RuntimeIdentity> {
    let db = core.db().ok()?;
    let selection = crate::native::chat::Selection::restore(&db.0);
    let (version, fingerprint) = selection.identity_evidence()?;
    Some(crate::native::quota::evidence::RuntimeIdentity::verified(
        "codex",
        Some(version),
        fingerprint,
        "native/chat/package-binding",
    ))
}

#[cfg(not(target_os = "macos"))]
fn codex_runtime_identity(
    _core: &crate::Core,
) -> Option<crate::native::quota::evidence::RuntimeIdentity> {
    None
}

/// Add the optional evidence object without touching any existing field.
fn attach_evidence(
    mut view: Value,
    identity: Option<crate::native::quota::evidence::RuntimeIdentity>,
    now: u64,
) -> Value {
    crate::native::quota::evidence::observe_codex(identity, &view);
    view["evidence"] = crate::native::quota::evidence::view_agent("codex", now);
    view
}

/// Entry point of the Tauri command. It never waits for the runtime: a busy
/// registry (a running turn or another operation) answers "busy" at once, and
/// the unified no-provider switch answers before any provider is touched.
pub fn read(core: &crate::Core) -> Value {
    let read_at = now_secs();
    if crate::provider_stats::no_provider_mode() {
        return idle_view("noProvider", read_at);
    }
    let identity = codex_runtime_identity(core);
    match core.registry.try_lock() {
        Ok(mut registry) => {
            let mut view = registry.read_account_at(read_at);
            if view["connection"] == "connected" {
                view["readAt"] = json!(now_secs());
            }
            // Optional evidence is additive: every existing account/quota/
            // usage field above is unchanged, and this observation never
            // authorizes a connection, a retry or a send.
            attach_evidence(view, identity, now_secs())
        },
        Err(_) => idle_view("busy", read_at),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native::{Registry, Server};
    use std::process::Command;
    use std::time::Instant;

    fn fixture(mode: &str) -> Server {
        let mut cmd = Command::new("node");
        cmd.args(["tests/account-fixture.mjs", mode]);
        Server::spawn(cmd).expect("fixture process")
    }
    fn read(mode: &str) -> Value {
        fixture(mode).read_account_at(1_700_000_000)
    }
    fn text(value: &Value) -> String {
        value.to_string()
    }

    #[test]
    fn read_errors_are_classified_from_the_fixed_host_copy_only() {
        assert_eq!(classify("Codex 未完成 account/read，错误码 -32000"), ("rpc", Some(-32000)));
        assert_eq!(classify("Codex 未完成 account/rateLimits/read，错误码 -1"), ("rpc", Some(-1)));
        assert_eq!(classify("account/read · Codex 等待响应超时"), ("timeout", None));
        assert_eq!(classify("account/read · Codex 标准输出已关闭 · exit status: 7 · 拒绝访问"), ("transport", None));
        assert_eq!(classify("已拒绝 Codex 客户端请求"), ("transport", None));
        assert_eq!(classify("响应序号不匹配"), ("transport", None));
    }

    #[test]
    fn email_masking_keeps_a_hint_and_the_domain_only() {
        assert_eq!(mask_email("user@example.com").as_deref(), Some("u***@example.com"));
        assert_eq!(mask_email("a@x.io").as_deref(), Some("a***@x.io"));
        assert_eq!(mask_email("  long.name@corp.cn  ").as_deref(), Some("l***@corp.cn"));
        assert_eq!(mask_email("@nodomain").as_deref(), Some("***@nodomain"));
        assert_eq!(mask_email("user@").as_deref(), Some("***"));
        assert_eq!(mask_email("no-at-sign"), None);
        assert_eq!(mask_email(""), None);
        assert_eq!(mask_email("bad\u{7}@x.io"), None);
    }

    #[test]
    fn evidence_is_optional_and_keeps_the_existing_codex_projection_intact() {
        let before = read("chatgpt");
        let mut expected = before.clone();
        expected["readAt"] = json!(1_700_000_010);
        let identity = crate::native::quota::evidence::RuntimeIdentity::verified(
            "codex",
            Some("0.179.0".into()),
            Some("a".repeat(64)),
            "test/binding",
        );
        let after = attach_evidence(expected.clone(), Some(identity), 1_700_000_010);
        for key in [
            "schema", "readAt", "connection", "accountRevision", "catalogEpoch", "account",
            "quota", "usage",
        ] {
            assert_eq!(after[key], expected[key], "{key} must stay unchanged");
        }
        let evidence = &after["evidence"];
        assert_eq!(evidence["runtime"]["version"], "0.179.0");
        assert_eq!(evidence["runtime"]["evidence"], "hostBinding");
        assert_eq!(evidence["account"]["status"], "signedIn");
        assert_eq!(evidence["account"]["evidence"], "measured");
        assert_eq!(evidence["quota"]["evidence"], "measured");
        assert_eq!(evidence["quota"]["windows"].as_array().unwrap().len(), 2);
        assert_eq!(evidence["reset"]["evidence"], "measured");
        assert_eq!(evidence["reset"]["resetCredits"], 2);
        assert_eq!(evidence["updatedAt"]["sampledAt"], 1_700_000_010);
        assert_eq!(evidence["updatedAt"]["fresh"], true);
        assert_eq!(evidence["updatedAt"]["source"], "codex/account/read");
    }

    #[test]
    fn window_projection_clamps_remaining_and_drops_non_numbers() {
        let window = project_window(&json!({"usedPercent": 25.0, "windowDurationMins": 300, "resetsAt": 1730947200}));
        assert_eq!(window["remainingPercent"], 75.0);
        assert_eq!(window["windowMinutes"], 300);
        assert_eq!(window["resetsAt"], 1730947200);
        assert_eq!(project_window(&json!({"usedPercent": 140.0}))["remainingPercent"], 0.0);
        assert!(project_window(&json!({"usedPercent": "25"})).is_null());
        assert!(project_window(&Value::Null).is_null());
        let sparse = project_window(&json!({"usedPercent": 3.5}));
        assert!(sparse["windowMinutes"].is_null() && sparse["resetsAt"].is_null());
    }

    #[test]
    fn chatgpt_login_is_masked_subscription_with_both_windows() {
        let v = read("chatgpt");
        assert_eq!(v["schema"], SCHEMA);
        assert_eq!(v["connection"], "connected");
        assert_eq!(v["readAt"], 1_700_000_000);
        assert_eq!(v["account"]["status"], "signedIn");
        assert_eq!(v["account"]["type"], "chatgpt");
        assert_eq!(v["account"]["planType"], "pro");
        assert_eq!(v["account"]["emailMasked"], "u***@example.com");
        assert_eq!(v["account"]["workspaceName"], "Acme");
        let quota = &v["quota"];
        assert_eq!(quota["status"], "ok");
        assert_eq!(quota["accountMatched"], true);
        assert!(v["accountRevision"].as_u64().is_some_and(|n| n > 0));
        assert_eq!(quota["ordinaryUsageAllowed"], true);
        assert_eq!(quota["resetCreditsAvailable"], 2);
        let buckets = quota["buckets"].as_array().unwrap();
        assert_eq!(buckets.len(), 2, "{buckets:?}");
        let by_id = |id: &str| buckets.iter().find(|b| b["limitId"] == id).expect("bucket");
        let codex = by_id("codex");
        assert_eq!(codex["primary"]["usedPercent"], 25.0);
        assert_eq!(codex["primary"]["remainingPercent"], 75.0);
        assert_eq!(codex["primary"]["windowMinutes"], 300);
        assert_eq!(codex["primary"]["resetsAt"], 1730947200);
        assert!(codex["secondary"].is_null());
        assert_eq!(codex["credits"]["hasCredits"], true);
        assert_eq!(codex["credits"]["unlimited"], false);
        assert_eq!(codex["credits"]["balance"], "12.5");
        assert_eq!(by_id("codex_other")["primary"]["windowMinutes"], 60);
        assert_eq!(by_id("codex_other")["normalModelSlug"], "fixture-model");
        assert_eq!(v["usage"]["status"], "ok");
        assert_eq!(v["usage"]["lifetimeTokens"], 1234567);
        assert_eq!(v["usage"]["currentStreakDays"], 8);
        // Raw identity, opaque ids and backend-authored text never leave the host.
        let all = text(&v);
        for secret in ["user@example.com", "acct_123", "user_123", "BUY MORE", "RateLimitResetCredit_1", "PRIVATE"] {
            assert!(!all.contains(secret), "{secret} leaked: {all}");
        }
        assert!(!all.contains("dailyUsageBuckets"));
    }

    #[test]
    fn api_key_login_never_requests_quota_or_usage() {
        let v = read("apiKey");
        assert_eq!(v["account"]["status"], "signedIn");
        assert_eq!(v["account"]["type"], "apiKey");
        assert!(v["account"]["planType"].is_null() && v["account"]["emailMasked"].is_null());
        assert_eq!(v["quota"]["status"], "notRead");
        assert_eq!(v["quota"]["failure"]["kind"], "subscriptionOnly");
        assert!(v["quota"]["ordinaryUsageAllowed"].is_null());
        assert_eq!(v["quota"]["buckets"].as_array().unwrap().len(), 0);
        assert_eq!(v["usage"]["status"], "notRead");
        assert_eq!(v["usage"]["failure"]["kind"], "subscriptionOnly");
    }

    #[test]
    fn mismatched_or_swapped_accounts_never_publish_amounts() {
        for mode in ["wrongWorkspace", "userAsAccount", "missingBinding", "wrongUsage",
                     "swapUser", "swapAccount", "logout", "lastReadFailed"] {
            let mut calls = vec![];
            let snapshot = codex_snapshot(false, 99, |method, params| {
                calls.push(method.to_owned());
                let mut account = json!({
                    "account":{"type":"chatgpt","email":"hidden@example.org"},
                    "userId":"private-user",
                    "workspaceRouting":{"chatgptAccountId":"private-account","backendOrigin":"https://chatgpt.com"}
                });
                if mode == "missingBinding" {
                    account["workspaceRouting"] = Value::Null;
                }
                match method {
                    "account/read" => {
                        assert_eq!(params, json!({"refreshToken":false}));
                        if calls.len() > 1 {
                            match mode {
                                "swapUser" => account["userId"] = json!("foreign-user"),
                                "swapAccount" => account["workspaceRouting"]["chatgptAccountId"] = json!("foreign"),
                                "logout" => account["account"] = Value::Null,
                                "lastReadFailed" => return Err("PRIVATE".into()),
                                _ => {}
                            }
                        }
                        Ok(account)
                    }
                    "account/rateLimits/read" => {
                        assert_eq!(params, json!({"supportsLunaReserve":false, "excludeResetCreditDetails":true}));
                        let id = match mode {
                            "wrongWorkspace" => "foreign",
                            "userAsAccount" => "private-user",
                            _ => "private-account",
                        };
                        Ok(json!({"accountId":id, "ordinaryUsageAllowed":true,
                            "rateLimits":{"primary":{"usedPercent":45}}}))
                    }
                    "account/usage/read" => {
                        assert!(!matches!(mode, "wrongWorkspace" | "userAsAccount" | "missingBinding"));
                        Ok(json!({
                            "accountId": if mode == "wrongUsage" { "foreign" } else { "private-account" },
                            "summary":{"lifetimeTokens":337}
                        }))
                    }
                    _ => panic!("unexpected method {method}"),
                }
            });
            assert_eq!(snapshot["account"]["status"], "unconfirmed", "{mode}");
            assert!(snapshot["accountRevision"].is_null());
            assert!(snapshot["quota"]["ordinaryUsageAllowed"].is_null());
            assert_eq!(snapshot["quota"]["buckets"], json!([]));
            assert!(snapshot["usage"]["lifetimeTokens"].is_null());
            assert_eq!(snapshot["quota"]["status"], "error");
            assert!(!snapshot.to_string().contains("private"));
        }
    }

    #[test]
    fn untrusted_or_unbound_accounts_stop_before_metadata_requests() {
        for response in [
            json!({"account":{"type":"amazonBedrock"}}),
            json!({"account":{"type":"gcp"}}),
            json!({"account":{"type":"chatgpt"}}),
            json!({"account":{"type":"chatgpt"},"userId":"abc","requiresOpenaiAuth":false}),
            json!({"account":{"type":"chatgpt"},"userId":"abc","workspaceRouting":{"chatgptAccountId":0}}),
            #[cfg(target_os = "macos")]
            json!({"account":{"type":"chatgpt"},"userId":"abc","workspaceRouting":{
                "chatgptAccountId":"abc","backendOrigin":"https://untrusted.example.org"
            }}),
        ] {
            let view = codex_snapshot(false, 77, |method, _| {
                assert_eq!(method, "account/read");
                Ok(response.clone())
            });
            assert_ne!(view["quota"]["status"], "ok");
            assert!(view["quota"]["ordinaryUsageAllowed"].is_null());
        }
    }

    #[test]
    fn malformed_metrics_and_caps_are_not_silent_successes() {
        assert_eq!(project_usage(&json!({"lifetimeTokens":-1}))["status"], "notRead");
        assert_eq!(project_usage(&json!({"lifetimeTokens":0}))["lifetimeTokens"], 0);
        assert!(project_window(&json!({"usedPercent":-2})).is_null());
        let window = project_window(&json!({"usedPercent":0, "windowDurationMins":0, "resetsAt":-1}));
        assert_eq!(window["remainingPercent"], 100.0);
        assert!(window["windowMinutes"].is_null() && window["resetsAt"].is_null());
        for value in ["-", "e", "1.2.3", "1e9999", "NaN", "Infinity"] {
            assert!(amount(&json!(value)).is_none());
        }
        let projected = project_quota(&json!({
            "ordinaryUsageAllowed":true, "rateLimits":{"spendControlReached":true},
            "rateLimitsByLimitId":{"special":{"primary":{"usedPercent":0}, "normalModelSlug":"unsafe string"}}
        }));
        assert_eq!(projected["spendControlReached"], true);
        assert!(projected["buckets"][0]["normalModelSlug"].is_null());
        assert_eq!(classify("聊天 RPC 未授权"), ("readRestricted", None));
    }

    #[test]
    fn signed_out_account_is_not_asked_for_quota_or_usage() {
        let v = read("signedOut");
        assert_eq!(v["account"]["status"], "signedOut");
        assert_eq!(v["quota"]["status"], "notRead");
        assert_eq!(v["quota"]["failure"]["kind"], "signedOut");
        assert_eq!(v["usage"]["failure"]["kind"], "signedOut");
    }

    #[test]
    fn legacy_single_bucket_and_empty_limits_are_both_honest() {
        let legacy = read("legacy");
        let buckets = legacy["quota"]["buckets"].as_array().unwrap();
        assert_eq!(buckets.len(), 1);
        assert_eq!(buckets[0]["primary"]["windowMinutes"], 300);
        assert_eq!(buckets[0]["secondary"]["windowMinutes"], 10080);
        let sparse = read("sparse");
        assert_eq!(sparse["quota"]["status"], "notRead");
        assert!(sparse["quota"]["ordinaryUsageAllowed"].is_null());
        assert_eq!(sparse["quota"]["buckets"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn missing_account_does_not_mean_signed_out() {
        let snapshot = codex_snapshot(false, 1, |method, _| {
            assert_eq!(method, "account/read");
            Ok(json!({"requiresOpenaiAuth": true}))
        });
        assert_eq!(snapshot["account"]["status"], "unconfirmed");
        assert_eq!(snapshot["quota"]["failure"]["kind"], "accountUnconfirmed");
        assert_eq!(snapshot["usage"]["failure"]["kind"], "accountUnconfirmed");
    }

    #[test]
    fn empty_projection_is_distinct_from_zero_remaining() {
        let malformed = project_quota(&json!({
            "rateLimitsByLimitId": { "codex": { "credits": {} } }
        }));
        assert_eq!(malformed["status"], "notRead");
        assert_eq!(malformed["failure"]["kind"], "quotaNotReturned");
        assert_eq!(malformed["buckets"], json!([]));
        let exhausted = project_quota(&json!({
            "rateLimitsByLimitId": {},
            "rateLimits": { "primary": { "usedPercent": 100.0 } }
        }));
        assert_eq!(exhausted["status"], "ok");
        assert_eq!(exhausted["buckets"][0]["primary"]["remainingPercent"], 0.0);
    }

    #[test]
    fn provider_failures_keep_only_kind_and_code() {
        let account = read("accountError");
        assert_eq!(account["account"]["status"], "unconfirmed");
        assert_eq!(account["account"]["failure"]["kind"], "rpc");
        assert_eq!(account["account"]["failure"]["code"], -32000);
        assert_eq!(account["quota"]["failure"]["kind"], "accountUnconfirmed");
        assert!(!text(&account).contains("PRIVATE"));
        let limits = read("limitsError");
        assert_eq!(limits["account"]["status"], "signedIn");
        assert_eq!(limits["quota"]["status"], "error");
        assert_eq!(limits["quota"]["failure"], json!({"kind": "rpc", "code": -32001}));
        assert_eq!(limits["usage"]["status"], "ok");
        assert!(!text(&limits).contains("PRIVATE"));
        let crashed = read("limitsCrash");
        assert_eq!(crashed["quota"]["failure"]["kind"], "transport");
        assert!(!text(&crashed).contains("PRIVATE"));
    }

    #[test]
    fn spend_caps_override_positive_signals_even_outside_displayed_buckets() {
        for mut view in [
            json!({"spendControlReached":true}),
            json!({"rateLimits":{"spendControlReached":true}}),
            json!({"rateLimitsByLimitId":{"ignored":{"spendControlReached":true}}}),
            json!({"spendControlReached":true, "rateLimitsByLimitId":"invalid"}),
        ] {
            view["ordinaryUsageAllowed"] = json!(true);
            assert_eq!(project_quota(&view)["spendControlReached"], true);
            assert_eq!(spend_control(&view), Ok(true));
            assert!(require_subscription_quota(&view, None).is_err());
        }
        for value in [json!("false"), json!(0), json!({})] {
            let view = json!({"ordinaryUsageAllowed":true,"rateLimits":{"spendControlReached":value}});
            assert!(spend_control(&view).is_err());
            assert!(require_subscription_quota(&view, None).is_err());
            assert_eq!(project_quota(&view)["ordinaryUsageAllowed"], Value::Null);
        }
    }

    #[test]
    fn token_usage_read_is_optional() {
        let v = read("usageUnsupported");
        assert_eq!(v["quota"]["status"], "ok");
        assert_eq!(v["usage"]["status"], "error");
        assert_eq!(v["usage"]["failure"], json!({"kind": "rpc", "code": -32601}));
    }

    #[test]
    fn unresolved_turn_sends_nothing() {
        let mut server = fixture("silent");
        server.events.turn = Some("turn-1".into());
        let started = Instant::now();
        let v = server.read_account_at(1_700_000_000);
        assert!(started.elapsed().as_secs() < 5, "no RPC may be sent");
        assert_eq!(v["connection"], "pendingTurn");
        assert_eq!(v["account"]["status"], "unconfirmed");
        assert_eq!(v["quota"]["failure"]["kind"], "pendingTurn");
        assert_eq!(v["usage"]["failure"]["kind"], "pendingTurn");
        assert!(v["quota"]["buckets"].as_array().unwrap().is_empty());
    }

    #[test]
    fn registry_without_a_live_connection_reports_not_connected() {
        let mut registry = Registry {
            codex: None,
            connection: None,
            catalog_epoch: 0,
            #[cfg(target_os = "macos")]
            mac_pin: None,
            #[cfg(target_os = "macos")]
            mac_generation: 0,
        };
        let v = registry.read_account_at(1_700_000_000);
        assert_eq!(v["connection"], "notConnected");
        assert_eq!(v["account"]["status"], "unconfirmed");
        assert_eq!(v["account"]["failure"]["kind"], "notConnected");
        assert_eq!(v["quota"]["status"], "notRead");
    }

    #[test]
    fn idle_views_never_infer_a_value() {
        for connection in ["noProvider", "busy", "notConnected"] {
            let v = idle_view(connection, 7);
            assert_eq!(v["connection"], connection);
            assert_eq!(v["account"]["status"], "unconfirmed");
            assert!(v["account"]["type"].is_null() && v["account"]["emailMasked"].is_null());
            assert_eq!(v["quota"]["status"], "notRead");
            assert!(v["quota"]["buckets"].as_array().unwrap().is_empty());
            assert_eq!(v["usage"]["status"], "notRead");
        }
    }
}
