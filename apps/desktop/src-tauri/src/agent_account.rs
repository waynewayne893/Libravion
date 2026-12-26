//! Read-only account, billing-source and usage view for the Agent & Account
//! Center (LIBRAVION Track A · accounts and usage).
//!
//! The only live source is the Codex app-server connection the workbench
//! already owns. Three documented reads are issued in order and each one is
//! optional: `account/read` (refreshToken false), `account/rateLimits/read`
//! and `account/usage/read`. Nothing here starts a process, signs in or out,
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
    if message.contains("超时") {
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
        && text.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | '-' | '+' | 'e' | 'E')))
    .then(|| text.to_owned())
}

type Read = Result<Value, ReadError>;

fn project_window(window: &Value) -> Value {
    let used = finite(&window["usedPercent"]);
    let Some(used) = used else { return Value::Null };
    json!({
        "usedPercent": used,
        "remainingPercent": (100.0 - used).clamp(0.0, 100.0),
        "windowMinutes": unsigned(&window["windowDurationMins"]),
        "resetsAt": window["resetsAt"].as_i64(),
    })
}

fn project_bucket(snapshot: &Value) -> Value {
    let credits = &snapshot["credits"];
    json!({
        "limitId": identifier(&snapshot["limitId"]),
        "limitName": label(&snapshot["limitName"], 64),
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
    let ordinary = read["ordinaryUsageAllowed"].as_bool();
    let reset_credits = unsigned(&read["rateLimitResetCredits"]["availableCount"]);
    let available = !buckets.is_empty() || ordinary.is_some() || reset_credits.is_some();
    json!({
        "status": if available { "ok" } else { "notRead" },
        "ordinaryUsageAllowed": ordinary,
        "resetCreditsAvailable": reset_credits,
        "buckets": buckets,
        "failure": if available { Value::Null } else { failure("quotaNotReturned", None) },
    })
}

fn project_usage(summary: &Value) -> Value {
    json!({
        "status": "ok",
        "lifetimeTokens": unsigned(&summary["lifetimeTokens"]),
        "peakDailyTokens": unsigned(&summary["peakDailyTokens"]),
        "longestRunningTurnSec": unsigned(&summary["longestRunningTurnSec"]),
        "currentStreakDays": unsigned(&summary["currentStreakDays"]),
        "longestStreakDays": unsigned(&summary["longestStreakDays"]),
        "failure": Value::Null,
    })
}

/// Builds the Codex view from three reads. `pending` means the connection has
/// an unresolved turn or stop, in which case nothing is sent at all. Quota
/// and usage are only asked for once the runtime has reported an account.
pub fn codex_snapshot(pending: bool, read_at: u64, mut call: impl FnMut(&str, Value) -> Read) -> Value {
    let account_read: Result<Value, (&'static str, Option<i64>)> = if pending {
        Err(("pendingTurn", None))
    } else {
        call("account/read", json!({"refreshToken": false}))
            .map_err(|e| classify(&e.to_string()))
    };
    let unconfirmed = |kind: &str, code: Option<i64>| json!({
        "status": "unconfirmed", "type": Value::Null, "planType": Value::Null,
        "emailMasked": Value::Null, "workspaceName": Value::Null, "failure": failure(kind, code),
    });
    let account = match &account_read {
        // `account: null` is the vendor's own "signed out" answer.
        Ok(read) if read.get("account").is_some_and(Value::is_null) => json!({
            "status": "signedOut", "type": Value::Null, "planType": Value::Null,
            "emailMasked": Value::Null, "workspaceName": Value::Null, "failure": Value::Null,
        }),
        // A response that is not the documented object proves nothing.
        Ok(read) if !read.is_object() => unconfirmed("unknownAccountType", None),
        Ok(read) => {
            let info = &read["account"];
            let kind = info["type"].as_str().filter(|t| ACCOUNT_TYPES.contains(t));
            match kind {
                None => unconfirmed("unknownAccountType", None),
                Some(kind) => json!({
                    "status": "signedIn", "type": kind, "planType": identifier(&info["planType"]),
                    "emailMasked": info["email"].as_str().and_then(mask_email),
                    "workspaceName": label(&info["workspaceName"], 80),
                    "failure": Value::Null,
                }),
            }
        }
        Err((kind, code)) => unconfirmed(kind, *code),
    };
    let signed_in = account["status"] == "signedIn";
    let skip = |kind: &str| json!({
        "status": "notRead", "ordinaryUsageAllowed": Value::Null,
        "resetCreditsAvailable": Value::Null, "buckets": [], "failure": failure(kind, None),
    });
    let quota = if pending {
        skip("pendingTurn")
    } else if !signed_in {
        skip(if account["status"] == "signedOut" { "signedOut" } else { "accountUnconfirmed" })
    } else {
        match call("account/rateLimits/read", json!({})) {
            Ok(read) => project_quota(&read),
            Err(e) => {
                let (kind, code) = classify(&e.to_string());
                json!({
                    "status": "error", "ordinaryUsageAllowed": Value::Null,
                    "resetCreditsAvailable": Value::Null, "buckets": [], "failure": failure(kind, code),
                })
            }
        }
    };
    let usage = if pending {
        json!({"status": "notRead", "lifetimeTokens": Value::Null, "peakDailyTokens": Value::Null,
            "longestRunningTurnSec": Value::Null, "currentStreakDays": Value::Null,
            "longestStreakDays": Value::Null, "failure": failure("pendingTurn", None)})
    } else if !signed_in {
        json!({"status": "notRead", "lifetimeTokens": Value::Null, "peakDailyTokens": Value::Null,
            "longestRunningTurnSec": Value::Null, "currentStreakDays": Value::Null,
            "longestStreakDays": Value::Null, "failure": failure(if account["status"] == "signedOut" { "signedOut" } else { "accountUnconfirmed" }, None)})
    } else {
        match call("account/usage/read", json!({})) {
            Ok(read) => project_usage(&read["summary"]),
            Err(e) => {
                let (kind, code) = classify(&e.to_string());
                json!({"status": "error", "lifetimeTokens": Value::Null, "peakDailyTokens": Value::Null,
                    "longestRunningTurnSec": Value::Null, "currentStreakDays": Value::Null,
                    "longestStreakDays": Value::Null, "failure": failure(kind, code)})
            }
        }
    };
    json!({
        "schema": SCHEMA,
        "readAt": read_at,
        "connection": if pending { "pendingTurn" } else { "connected" },
        "account": account,
        "quota": quota,
        "usage": usage,
    })
}

pub fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// Entry point of the Tauri command. It never waits for the runtime: a busy
/// registry (a running turn or another operation) answers "busy" at once, and
/// the unified no-provider switch answers before any provider is touched.
pub fn read(core: &crate::Core) -> Value {
    let read_at = now_secs();
    if crate::provider_stats::no_provider_mode() {
        return idle_view("noProvider", read_at);
    }
    match core.registry.try_lock() {
        Ok(mut registry) => registry.read_account_at(read_at),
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
        assert_eq!(v["usage"]["status"], "ok");
        assert_eq!(v["usage"]["lifetimeTokens"], 1234567);
        assert_eq!(v["usage"]["currentStreakDays"], 8);
        // Raw identity, opaque ids and backend-authored text never leave the host.
        let all = text(&v);
        for secret in ["user@example.com", "acct_123", "BUY MORE", "RateLimitResetCredit_1", "PRIVATE"] {
            assert!(!all.contains(secret), "{secret} leaked: {all}");
        }
        assert!(!all.contains("dailyUsageBuckets"));
    }

    #[test]
    fn api_key_login_reports_no_plan_and_read_limits() {
        let v = read("apiKey");
        assert_eq!(v["account"]["status"], "signedIn");
        assert_eq!(v["account"]["type"], "apiKey");
        assert!(v["account"]["planType"].is_null() && v["account"]["emailMasked"].is_null());
        assert_eq!(v["quota"]["status"], "notRead");
        assert_eq!(v["quota"]["failure"]["kind"], "quotaNotReturned");
        assert!(v["quota"]["ordinaryUsageAllowed"].is_null());
        assert_eq!(v["quota"]["buckets"].as_array().unwrap().len(), 0);
        assert_eq!(v["usage"]["status"], "error");
        assert_eq!(v["usage"]["failure"]["kind"], "rpc");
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
