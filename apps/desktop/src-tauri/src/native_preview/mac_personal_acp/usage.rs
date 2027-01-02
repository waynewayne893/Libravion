//! The quota card and the last check before a prompt must agree. A sample
//! never authorizes another runtime, a different group, or use of AI Credits.
use super::{json, now_secs, Result, Value};
use std::collections::HashSet;

const GEMINI: &str = "Gemini Models";
const SHARED: &str = "Claude and GPT models";
const UNKNOWN: &str = "无法核对 Antigravity 的分组额度，已阻止发送。";

#[derive(PartialEq, Debug, Clone, Copy)]
enum Balance {
    Disabled,
    Unknown,
    Remaining(f64),
}

struct Window {
    id: String,
    name: &'static str,
    period: Option<&'static str>,
    reset: Option<String>,
    balance: Balance,
}

struct Group {
    label: &'static str,
    valid: bool,
    windows: Vec<Window>,
}

fn disabled(v: &Value) -> Option<bool> {
    // The existing CLI omits false. Explicit null or a string is ambiguous.
    v.get("disabled").map_or(Some(false), Value::as_bool)
}

fn window(bucket: &Value, group: &Value, now: u64) -> Window {
    let reset = bucket["reset_time"]
        .as_str()
        .filter(|s| s.len() <= 64)
        .and_then(|v| chrono::DateTime::parse_from_rfc3339(v).ok());
    let expired = bucket.get("reset_time").is_some_and(|v| !v.is_null())
        && !reset.is_some_and(|d| d.timestamp() > now as i64);
    let balance = match (disabled(group), disabled(bucket)) {
        (Some(true), _) | (Some(false), Some(true)) => Balance::Disabled,
        (Some(false), Some(false)) if !expired => bucket["remaining_fraction"]
            .as_f64()
            .filter(|v| v.is_finite() && (0.0..=1.0).contains(v))
            .map(Balance::Remaining)
            .unwrap_or(Balance::Unknown),
        _ => Balance::Unknown,
    };
    // Only known labels leave the host, never arbitrary command metadata.
    let period = match bucket["window"].as_str() {
        Some("week" | "weekly") => Some("weekly"),
        Some("5h") => Some("5h"),
        _ => None,
    };
    let name = match bucket["name"].as_str() {
        Some("Weekly" | "Weekly Limit Remaining") => "每周",
        Some("Five Hour Limit Remaining") => "5 小时",
        Some("Session") => "会话",
        _ => match period {
            Some("weekly") => "每周",
            Some("5h") => "5 小时",
            _ => "额度",
        },
    };
    let id = bucket["id"]
        .as_str()
        .filter(|id| {
            !id.is_empty()
                && id.len() <= 64
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
                && crate::project_context::safe_text(id, 64).is_ok()
        })
        .unwrap_or_default()
        .to_owned();
    Window {
        id,
        name,
        period,
        reset: reset.map(|d| d.to_rfc3339()),
        balance,
    }
}

fn parse(usage: &Value, now: u64) -> Result<Vec<Group>> {
    let command = &usage["command"];
    let data = &command["data"];
    if usage["status"] != "SUCCESS"
        || command.get("name").is_some_and(|n| n != "usage")
        || data.get("num_turns").is_some_and(|n| n.as_u64() != Some(0))
    {
        return Err(UNKNOWN.into());
    }
    let groups = data["groups"]
        .as_array()
        .filter(|v| v.len() <= 32)
        .ok_or(UNKNOWN)?;
    let mut result = Vec::new();
    for group in groups {
        let label = match group["name"].as_str() {
            Some(GEMINI) => GEMINI,
            Some(SHARED) => SHARED,
            _ => "未识别分组",
        };
        let mut valid = matches!(label, GEMINI | SHARED)
            && groups
                .iter()
                .filter(|g| {
                    g["name"]
                        .as_str()
                        .is_some_and(|n| n.trim().eq_ignore_ascii_case(label))
                })
                .count()
                == 1;
        let mut ids = HashSet::new();
        let mut names = HashSet::new();
        let mut windows = Vec::new();
        if let Some(items) = group["buckets"]
            .as_array()
            .filter(|items| items.len() <= 32)
        {
            for bucket in items {
                let item = window(bucket, group, now);
                if let Some(id) = bucket.get("id") {
                    if id.as_str() != Some(&item.id)
                        || item.id.is_empty()
                        || !ids.insert(item.id.clone())
                    {
                        valid = false;
                    }
                } else if !names.insert((item.name, item.period)) {
                    valid = false;
                }
                windows.push(item);
            }
        }
        if windows.is_empty() {
            valid = false;
        }
        if !valid {
            for item in &mut windows {
                item.balance = Balance::Unknown;
            }
        }
        result.push(Group {
            label,
            valid,
            windows,
        });
    }
    Ok(result)
}

fn percent(value: f64) -> String {
    if value > 0.0 && value < 0.001 {
        "<0.1%".into()
    } else if value > 0.999 && value < 1.0 {
        ">99.9%".into()
    } else {
        format!("{:.1}%", value * 100.0)
    }
}

pub(crate) fn check_agy_quota_value(usage: &Value, model_id: &str) -> Result<String> {
    let target = if model_id.starts_with("gemini-") {
        GEMINI
    } else if model_id.starts_with("claude-") || model_id.starts_with("gpt-") {
        SHARED
    } else {
        return Err("未知 Antigravity 模型分组，已阻止发送。".into());
    };
    let groups = parse(usage, now_secs())?;
    let group = groups
        .iter()
        .find(|g| g.label == target && g.valid)
        .ok_or(UNKNOWN)?;
    let mut parts = Vec::new();
    for item in &group.windows {
        match item.balance {
            Balance::Disabled => {
                return Err(
                    format!("{target} 处于受限状态，已阻止发送以免动用额外付费额度。").into(),
                )
            }
            Balance::Unknown => return Err(UNKNOWN.into()),
            Balance::Remaining(v) if v == 0.0 => {
                return Err(
                    format!("{target} 额度已耗尽，已阻止发送以免动用额外 AI Credits。").into(),
                )
            }
            Balance::Remaining(v) => parts.push(format!("{} {}", item.name, percent(v))),
        }
    }
    Ok(format!("{target} · {}", parts.join(" / ")))
}

pub(in crate::native_preview) fn parse_agy_quota_view(usage: &Value) -> Result<Value> {
    let now = now_secs();
    let mut buckets = Vec::new();
    let mut summaries = Vec::new();
    let mut complete = true;
    for group in parse(usage, now)? {
        let mut parts = Vec::new();
        complete &= group.valid;
        for item in group.windows {
            let (disabled, remaining, label) = match item.balance {
                Balance::Disabled => (Some(true), None, "已禁用".to_owned()),
                Balance::Unknown => {
                    complete = false;
                    (None, None, "未知".to_owned())
                }
                Balance::Remaining(v) => (Some(false), Some(v * 100.0), percent(v)),
            };
            parts.push(format!("{} {}", item.name, label));
            buckets.push(json!({
                "group":group.label, "bucketId":item.id,"bucketName":item.name,
                "window":item.period,"resetTime":item.reset,
                "disabled":disabled, "remainingPercent":remaining,
                "usedPercent":remaining.map(|n|100.0-n)
            }));
        }
        if !parts.is_empty() {
            summaries.push(format!("{} · {}", group.label, parts.join(" / ")));
        }
    }
    let mut view = json!({
        "status": if buckets.is_empty() {"unavailable"} else if !complete {"partial"} else {"ok"},
        "sampledAt":now,"detail":summaries.join("；"),"buckets":buckets
    });
    // Optional evidence only; the keys above, their values and the admission
    // parser (`check_agy_quota_value`) are unchanged.
    view["evidence"] = crate::native::quota::evidence::antigravity_view_evidence(None, &view, now);
    Ok(view)
}
#[cfg(test)]
mod tests {
    use super::*;

    fn sample(bucket: Value) -> Value {
        json!({"status":"SUCCESS","command":{"name":"usage","data":{"num_turns":0,"groups":[
            {"name":GEMINI,"buckets":[bucket]},
            {"name":SHARED,"buckets":[{"remaining_fraction":0.0}]}
        ]}}})
    }

    #[test]
    fn readout_and_admission_distinguish_a_tiny_balance_disabled_and_exhausted() {
        let good = sample(json!({"remaining_fraction":0.0001,"name":"<system-reminder>private"}));
        let view = parse_agy_quota_view(&good).unwrap();
        assert_eq!(view["status"], "ok");
        assert_eq!(view["buckets"][0]["remainingPercent"], 0.01);
        assert!(!view.to_string().contains("private"));
        assert!(check_agy_quota_value(&good, "gemini-4-neon")
            .unwrap()
            .contains("<0.1%"));
        for name in ["gpt-5", "claude-4"] {
            assert!(check_agy_quota_value(&good, name).is_err());
        }
        let disabled = sample(json!({"disabled":true,"remaining_fraction":1.0}));
        let view = parse_agy_quota_view(&disabled).unwrap();
        assert!(view["buckets"][0]["remainingPercent"].is_null());
        assert_eq!(view["buckets"][0]["disabled"], true);
        assert_eq!(view["buckets"][1]["remainingPercent"], 0.0);
        assert!(check_agy_quota_value(&disabled, "gemini-4-neon").is_err());
    }

    #[test]
    fn quota_view_keeps_its_shape_and_adds_only_optional_evidence() {
        let good = sample(json!({
            "id": "weekly", "remaining_fraction": 0.6,
            "reset_time": "2999-01-01T00:00:00Z", "name": "Weekly Limit Remaining"
        }));
        let view = parse_agy_quota_view(&good).unwrap();
        for key in ["status", "sampledAt", "detail", "buckets"] {
            assert!(view.get(key).is_some(), "{key} must stay present");
        }
        assert_eq!(view["status"], "ok");
        assert_eq!(view["buckets"][0]["remainingPercent"], 60.0);
        assert_eq!(view["buckets"][0]["bucketId"], "weekly");
        let evidence = &view["evidence"];
        assert_eq!(evidence["runtime"]["evidence"], "absent");
        assert_eq!(evidence["account"]["status"], "unknown");
        assert!(evidence["account"]["hint"].is_null());
        assert_eq!(evidence["quota"]["evidence"], "measured");
        assert_eq!(evidence["quota"]["windows"].as_array().unwrap().len(), 2);
        assert_eq!(evidence["reset"]["windows"][0]["state"], "pending");
        assert_eq!(evidence["updatedAt"]["fresh"], true);
        assert_eq!(evidence["updatedAt"]["source"], "agy/usage");

        // Missing reset values stay null rather than becoming epoch zero.
        let missing = sample(json!({"id": "weekly", "remaining_fraction": 0.6}));
        let view = parse_agy_quota_view(&missing).unwrap();
        assert!(view["buckets"][0]["resetTime"].is_null());
        assert!(view["evidence"]["reset"]["windows"][0]["at"].is_null());
        assert_eq!(view["evidence"]["reset"]["windows"][0]["state"], "unknown");
        assert_eq!(view["evidence"]["reset"]["evidence"], "absent");
        // The unknown shared bucket still has a measured remaining fraction.
        assert_eq!(view["evidence"]["quota"]["evidence"], "measured");
    }

    #[test]
    fn duplicate_expired_ambiguous_and_non_usage_envelopes_are_never_live() {
        let model = "gemini-4-neon";
        for time in ["2020-01-01T00:00:00Z", "invalid"] {
            let v = sample(json!({"remaining_fraction":0.6,"reset_time":time}));
            assert_eq!(parse_agy_quota_view(&v).unwrap()["status"], "partial");
            assert!(check_agy_quota_value(&v, model).is_err());
        }
        let good = sample(json!({"remaining_fraction":0.6,"id":"weekly"}));
        for (pointer, value) in [
            ("/command/data/groups/1/name", json!("gemini models")),
            (
                "/command/data/groups/0/buckets",
                json!([{"id":"weekly","remaining_fraction":0.6},{"id":"weekly","remaining_fraction":0.7}]),
            ),
            (
                "/command/data/groups/0/buckets/0/remaining_fraction",
                json!(1.2),
            ),
        ] {
            let mut invalid = good.clone();
            *invalid.pointer_mut(pointer).unwrap() = value;
            let view = parse_agy_quota_view(&invalid).unwrap();
            assert_eq!(view["status"], "partial");
            assert!(view["buckets"][0]["remainingPercent"].is_null());
            assert!(check_agy_quota_value(&invalid, model).is_err());
        }
        for (pointer, value) in [
            ("/command/name", json!("chat")),
            ("/command/data/num_turns", json!(1)),
            ("/command/data/num_turns", json!("0")),
        ] {
            let mut v = good.clone();
            *v.pointer_mut(pointer).unwrap() = value;
            assert!(parse_agy_quota_view(&v).is_err());
            assert!(check_agy_quota_value(&v, model).is_err());
        }
    }
}
