//! Independently portable Antigravity (`agy`) usage-reply discovery and
//! parsing. Observation only: nothing here starts a CLI, reads a credential,
//! chooses an executable or grants a send.
//!
//! Fixed upstream references that were reviewed before adapting these rules:
//!
//! - Orca `v1.4.308`, commit `793dd75aa78902f328be633ec0dff17550b74cb3`
//!   (`MIT`, Copyright (c) 2026 Lovecast Inc.),
//!   `src/main/rate-limits/providers/antigravity/antigravity-usage-response.ts`
//!   and `antigravity-usage-command.ts`: tolerate CLI log noise while looking
//!   for a JSON envelope, require the reply to be a `usage` command, reject a
//!   reply that spent a model turn, keep unknown windows as named buckets and
//!   treat agy's zero reset timestamp as "no reset scheduled".
//! - CodexBar `v0.88.3`, commit `d96dcb15f2c1e7cd74e508ab29ea0f316af3bf68`
//!   (`MIT`, Copyright (c) 2026 Peter Steinberger),
//!   `Sources/CodexBarCore/Providers/Antigravity/AntigravityQuotaSummaryParser.swift`
//!   and `AntigravityStatusProbe.swift`: discover the payload under
//!   `command.data`, `response`, `summary` or the root object, accept the
//!   `displayName`/`name` and `bucketId`/`id` aliases and the
//!   `remaining.remainingFraction` shape, and parse ISO-8601 or numeric reset
//!   values while treating epoch zero as unknown.
//!
//! Only those independent parsing/discovery rules are adapted; no upstream
//! package, UI, credential store, local session database or PATH discovery is
//! imported. Libravion's host binding remains the only launch authority. Full
//! MIT notices are retained in `THIRD_PARTY_NOTICES.md`.

use serde_json::{json, Value};

/// Same bounds as the product's admission parser: a quota reply is small.
pub(crate) const MAX_GROUPS: usize = 32;
pub(crate) const MAX_BUCKETS: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ResetParse {
    /// No reset is scheduled, or the parser cannot tell (null / epoch zero).
    Unknown,
    /// A value was present but is not a usable timestamp.
    Invalid,
    /// Unix seconds, strictly positive.
    At(u64),
}

/// Parse an agy reset value. ISO-8601, numeric seconds and a numeric string
/// are accepted. Epoch zero (and anything before it) means "no reset
/// scheduled", matching both upstream parsers; it is never forwarded as 1970.
pub(crate) fn parse_reset_time(value: &Value) -> ResetParse {
    match value {
        Value::Null => ResetParse::Unknown,
        Value::Number(number) => match number.as_f64() {
            Some(seconds) if seconds.is_finite() => seconds_to_reset(seconds),
            _ => ResetParse::Invalid,
        },
        Value::String(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                return ResetParse::Invalid;
            }
            if let Some(seconds) = parse_rfc3339_secs(trimmed) {
                return seconds_to_reset(seconds as f64);
            }
            match trimmed.parse::<f64>() {
                Ok(seconds) if seconds.is_finite() => seconds_to_reset(seconds),
                _ => ResetParse::Invalid,
            }
        }
        _ => ResetParse::Invalid,
    }
}

fn seconds_to_reset(seconds: f64) -> ResetParse {
    if seconds <= 0.0 {
        return ResetParse::Unknown;
    }
    if seconds > 8_640_000_000_000_000.0 {
        return ResetParse::Invalid;
    }
    ResetParse::At(seconds.floor() as u64)
}

/// Days since 1970-01-01 for a proleptic Gregorian civil date.
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = year - i64::from(month <= 2);
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let month_index = month + if month > 2 { -3 } else { 9 };
    let day_of_year = (153 * month_index + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

fn days_in_month(year: i64, month: i64) -> i64 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 => 29,
        2 => 28,
        _ => 0,
    }
}

/// Minimal RFC 3339 parser for `YYYY-MM-DDTHH:MM:SS[.frac](Z|±HH:MM)`.
/// Returns `None` for anything outside that strict subset.
pub(crate) fn parse_rfc3339_secs(text: &str) -> Option<i64> {
    let bytes = text.as_bytes();
    if bytes.len() < 20 {
        return None;
    }
    let digits = |range: std::ops::Range<usize>| -> Option<i64> {
        let slice = bytes.get(range)?;
        if slice.iter().all(u8::is_ascii_digit) {
            std::str::from_utf8(slice).ok()?.parse::<i64>().ok()
        } else {
            None
        }
    };
    if bytes[4] != b'-'
        || bytes[7] != b'-'
        || !matches!(bytes[10], b'T' | b't' | b' ')
        || bytes[13] != b':'
        || bytes[16] != b':'
    {
        return None;
    }
    let year = digits(0..4)?;
    let month = digits(5..7)?;
    let day = digits(8..10)?;
    let hour = digits(11..13)?;
    let minute = digits(14..16)?;
    let second = digits(17..19)?;
    if !(1..=12).contains(&month)
        || day < 1
        || day > days_in_month(year, month)
        || hour > 23
        || minute > 59
        || second > 60
    {
        return None;
    }
    let mut cursor = 19;
    if bytes.get(cursor) == Some(&b'.') {
        cursor += 1;
        let start = cursor;
        while bytes.get(cursor).is_some_and(u8::is_ascii_digit) {
            cursor += 1;
        }
        if cursor == start {
            return None;
        }
    }
    let offset = match bytes.get(cursor) {
        Some(b'Z' | b'z') if cursor + 1 == bytes.len() => 0,
        Some(sign @ (b'+' | b'-')) if cursor + 6 == bytes.len() && bytes[cursor + 3] == b':' => {
            let hours = digits(cursor + 1..cursor + 3)?;
            let minutes = digits(cursor + 4..cursor + 6)?;
            if hours > 23 || minutes > 59 {
                return None;
            }
            let magnitude = hours * 3600 + minutes * 60;
            if *sign == b'+' {
                magnitude
            } else {
                -magnitude
            }
        }
        _ => return None,
    };
    let days = days_from_civil(year, month, day);
    Some(days * 86_400 + hour * 3600 + minute * 60 + second - offset)
}

fn non_empty(value: &Value) -> Option<&str> {
    value
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

/// Scan stdout for the first SUCCESS `usage` reply. Any other JSON line
/// (warnings, progress, an error envelope) is ignored, as in Orca's helper.
pub(crate) fn find_usage_reply(stdout: &str) -> Option<Value> {
    for line in stdout.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        if is_usage_reply(&value) {
            return Some(value);
        }
    }
    None
}

/// A reply is only a quota sample when it succeeded, came from the `usage`
/// command (when it names one) and did not spend a model turn. The
/// conversation/turn checks follow Orca's `didRunModelTurn` and are applied to
/// both the envelope and `command.data`.
pub(crate) fn is_usage_reply(value: &Value) -> bool {
    if value.get("status").and_then(Value::as_str) != Some("SUCCESS") {
        return false;
    }
    if let Some(command) = value.get("command").filter(|command| !command.is_null()) {
        if command.get("name").and_then(Value::as_str) != Some("usage") {
            return false;
        }
    } else if value.get("response").is_none()
        && value.get("summary").is_none()
        && value.get("groups").is_none()
    {
        // A bare SUCCESS acknowledgement without a payload is not a sample.
        return false;
    }
    let turn = |object: &Value| -> bool {
        if object
            .get("num_turns")
            .and_then(Value::as_u64)
            .is_some_and(|turns| turns > 0)
        {
            return true;
        }
        if object
            .get("denied_actions")
            .and_then(Value::as_array)
            .is_some_and(|actions| !actions.is_empty())
        {
            return true;
        }
        non_empty(&object["conversation_id"]).is_some()
    };
    if turn(value) {
        return false;
    }
    if let Some(command) = value.get("command") {
        if turn(&command["data"]) {
            return false;
        }
    }
    true
}

/// Find the payload that carries `groups`. CodexBar checks, in order, the
/// command data, the `response`/`summary` payloads and the root object.
fn payload(value: &Value) -> Option<(&Value, &[Value])> {
    let mut candidates = Vec::new();
    if let Some(data) = value.pointer("/command/data").filter(|v| v.is_object()) {
        candidates.push(data);
    }
    for key in ["response", "summary"] {
        if let Some(found) = value.get(key).filter(|v| v.is_object()) {
            candidates.push(found);
        }
    }
    if value.is_object() {
        candidates.push(value);
    }
    candidates.into_iter().find_map(|candidate| {
        let groups = candidate.get("groups")?.as_array()?;
        // An explicit non-zero turn count or a conversation id is model work,
        // even when the command envelope omitted it.
        let turn = |object: &Value| {
            object
                .get("num_turns")
                .and_then(Value::as_u64)
                .is_some_and(|turns| turns > 0)
                || non_empty(&object["conversation_id"]).is_some()
        };
        (!turn(candidate)).then_some((candidate, groups.as_slice()))
    })
}

fn remaining_fraction(bucket: &Value) -> Option<f64> {
    let direct = bucket
        .get("remaining_fraction")
        .or_else(|| bucket.get("remainingFraction"));
    if let Some(value) = direct {
        return value.as_f64();
    }
    let nested = bucket.get("remaining")?;
    if let Some(value) = nested
        .get("remainingFraction")
        .or_else(|| nested.get("remaining_fraction"))
    {
        return value.as_f64();
    }
    // CodexBar's oneof shape: {"case": "remainingFraction", "value": 0.5}.
    let case = nested.get("case").and_then(Value::as_str)?;
    (case == "remainingFraction")
        .then(|| nested.get("value")?.as_f64())
        .flatten()
}

fn window_label(value: &Value) -> Option<&'static str> {
    match value.as_str()? {
        "weekly" | "week" => Some("weekly"),
        "5h" => Some("5h"),
        _ => None,
    }
}

/// One normalized window kept for evidence. `valid` is false when a value was
/// present but ambiguous or malformed; those values stay `None`.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Window {
    pub group: String,
    pub bucket_id: Option<String>,
    pub name: Option<String>,
    pub window: Option<&'static str>,
    pub remaining_fraction: Option<f64>,
    pub disabled: Option<bool>,
    pub reset: ResetParse,
    pub valid: bool,
}

fn parse_bucket(group: &str, bucket: &Value, duplicate: bool) -> Window {
    let mut valid = !duplicate;
    let disabled = match bucket.get("disabled") {
        None => Some(false),
        Some(Value::Bool(flag)) => Some(*flag),
        Some(_) => {
            valid = false;
            None
        }
    };
    let fraction = remaining_fraction(bucket);
    let remaining_fraction = if !valid {
        // An ambiguous sibling field (for example a string `disabled`)
        // invalidates the whole window; the fraction is not shown alone.
        None
    } else {
        match fraction {
            Some(value) if value.is_finite() && (0.0..=1.0).contains(&value) => Some(value),
            Some(_) => {
                valid = false;
                None
            }
            None if disabled == Some(true) => None,
            None => {
                valid = false;
                None
            }
        }
    };
    if bucket.get("remaining_fraction").is_some_and(Value::is_null)
        || bucket.get("remainingFraction").is_some_and(Value::is_null)
    {
        // An explicit null fraction is ambiguous, like the admission parser.
        valid = false;
    }
    let reset = match bucket.get("reset_time").or_else(|| bucket.get("resetTime")) {
        Some(value) => {
            let parsed = parse_reset_time(value);
            if parsed == ResetParse::Invalid {
                valid = false;
            }
            parsed
        }
        None => ResetParse::Unknown,
    };
    let bucket_id = non_empty(&bucket["bucketId"])
        .or_else(|| non_empty(&bucket["id"]))
        .map(str::to_owned);
    let name = non_empty(&bucket["displayName"])
        .or_else(|| non_empty(&bucket["name"]))
        .map(str::to_owned);
    Window {
        group: group.to_owned(),
        bucket_id,
        name,
        window: window_label(&bucket["window"]),
        remaining_fraction,
        disabled,
        reset,
        valid,
    }
}

/// Discovery + parsing of the quota payload. Returns `None` when no usage
/// reply with a group list exists; an empty list is a successful but empty
/// sample and is returned as `Some(vec![])`.
pub(crate) fn parse_groups(value: &Value) -> Option<Vec<Window>> {
    if !is_usage_reply(value) {
        return None;
    }
    let (_, groups) = payload(value)?;
    if groups.len() > MAX_GROUPS {
        return None;
    }
    let mut windows = Vec::new();
    for group in groups {
        let Some(group_name) = non_empty(&group["name"])
            .or_else(|| non_empty(&group["displayName"]))
            .map(str::to_owned)
        else {
            continue;
        };
        let Some(buckets) = group.get("buckets").and_then(Value::as_array) else {
            continue;
        };
        if buckets.len() > MAX_BUCKETS {
            continue;
        }
        let mut seen = std::collections::HashSet::new();
        for bucket in buckets {
            if !bucket.is_object() {
                continue;
            }
            let id = non_empty(&bucket["bucketId"])
                .or_else(|| non_empty(&bucket["id"]))
                .map(str::to_owned);
            let duplicate = id.as_ref().is_some_and(|id| !seen.insert(id.clone()));
            windows.push(parse_bucket(&group_name, bucket, duplicate));
        }
    }
    Some(windows)
}

fn percent(fraction: f64) -> f64 {
    fraction * 100.0
}

/// Build the optional evidence view used by `check_client` and the host book.
/// It mirrors the existing Antigravity quota view keys (`status`, `sampledAt`,
/// `buckets`) so the existing return shape is unchanged, leaving every value
/// that the reply did not prove empty. This view is evidence only; sending
/// admission continues to use the product's strict parser.
pub(crate) fn evidence_view(reply: &Value, now: u64) -> Option<Value> {
    let windows = parse_groups(reply)?;
    let mut buckets = Vec::new();
    let mut any_valid = false;
    let mut all_valid = true;
    let mut seen = std::collections::HashSet::new();
    for window in windows {
        if window.valid {
            any_valid = true;
        } else {
            all_valid = false;
        }
        let key = (
            window.group.clone(),
            window.bucket_id.clone().unwrap_or_default(),
            window.name.clone().unwrap_or_default(),
        );
        let duplicate_key = !window.bucket_id.is_some() && !seen.insert(key);
        let mut valid = window.valid && !duplicate_key;
        if duplicate_key {
            all_valid = false;
        }
        // A disabled window is unmetered; never draw a fraction beside it,
        // matching the existing Antigravity quota view.
        let (remaining, used) = if window.disabled == Some(true) && valid {
            (None, None)
        } else {
            match window.remaining_fraction {
                Some(fraction) if valid => {
                    (Some(percent(fraction)), Some(100.0 - percent(fraction)))
                }
                _ => {
                    if valid {
                        valid = false;
                        all_valid = false;
                    }
                    (None, None)
                }
            }
        };
        buckets.push(json!({
            "group": window.group,
            "bucketId": window.bucket_id,
            "bucketName": window.name,
            "window": window.window,
            "resetAt": match window.reset { ResetParse::At(at) => Some(at), _ => None },
            "disabled": window.disabled,
            "remainingPercent": remaining,
            "usedPercent": used,
            "valid": valid,
        }));
    }
    let status = if buckets.is_empty() {
        "unavailable"
    } else if any_valid && all_valid {
        "ok"
    } else if any_valid {
        "partial"
    } else {
        "unavailable"
    };
    Some(json!({
        "status": status,
        "sampledAt": now,
        "buckets": buckets,
        "evidenceOnly": true,
    }))
}

/// Fallback for the legacy `{"status":"SUCCESS","response":"…"}` text
/// envelope that `mac_environment::status::check_client` already displays.
/// Each known label line becomes one named window; unparsed lines are dropped
/// and no reset value is invented. This is Libravion's own existing label
/// grammar, not an upstream parser.
pub(crate) fn legacy_text_evidence(reply: &Value, now: u64) -> Option<Value> {
    let text = reply.get("response").and_then(Value::as_str)?;
    let mut buckets = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut current_group = None;
    for line in text.lines().take(256) {
        let group_on_line = if line.contains("Gemini Models") {
            Some("Gemini Models")
        } else if line.contains("Claude and GPT models") {
            Some("Claude and GPT models")
        } else {
            None
        };
        let has_window =
            line.contains("Weekly Limit Remaining") || line.contains("Five Hour Limit Remaining");
        if let Some(group) = group_on_line {
            if !has_window {
                current_group = Some(group);
                continue;
            }
        }
        let Some(group) = group_on_line.or(current_group) else {
            continue;
        };
        let (window, name, prefix) = if line.contains("Weekly Limit Remaining") {
            ("weekly", "Weekly Limit Remaining", "week")
        } else if line.contains("Five Hour Limit Remaining") {
            ("5h", "Five Hour Limit Remaining", "5h")
        } else {
            continue;
        };
        let Some(percent) = line
            .split_once('%')
            .and_then(|(before, _)| before.rsplit(|c: char| !c.is_ascii_digit()).next())
            .and_then(|digits| digits.parse::<u8>().ok())
            .filter(|percent| *percent <= 100)
        else {
            continue;
        };
        let bucket_id = format!(
            "{}-{prefix}",
            if group == "Gemini Models" {
                "gemini"
            } else {
                "third"
            }
        );
        if !seen.insert(bucket_id.clone()) {
            continue;
        }
        buckets.push(json!({
            "group": group,
            "bucketId": bucket_id,
            "bucketName": name,
            "window": window,
            "resetAt": Value::Null,
            "disabled": false,
            "remainingPercent": f64::from(percent),
            "usedPercent": 100.0 - f64::from(percent),
        }));
    }
    if buckets.is_empty() {
        return None;
    }
    Some(json!({
        "status": "ok",
        "sampledAt": now,
        "buckets": buckets,
        "evidenceOnly": true,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn success(groups: Value) -> Value {
        json!({"status":"SUCCESS","command":{"name":"usage","data":{"num_turns":0,"groups":groups}}})
    }

    #[test]
    fn orca_style_stdout_discovery_tolerates_noise_and_rejects_other_envelopes() {
        let good = success(json!([
            {"name":"Gemini Models","buckets":[{"name":"Weekly Limit Remaining","remaining_fraction":0.75}]}
        ]));
        let stdout = format!(
            "warn: reading profile\nnot json\n{good}\n{{\"status\":\"ERROR\",\"error\":\"private\"}}\n"
        );
        let found = find_usage_reply(&stdout).expect("usage reply");
        assert_eq!(found["command"]["name"], "usage");
        let windows = parse_groups(&found).expect("groups");
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].group, "Gemini Models");
        assert_eq!(windows[0].remaining_fraction, Some(0.75));
        // A root-level groups payload is the CodexBar summary shape; an
        // explicitly different command name is not a usage reply.
        assert!(!is_usage_reply(
            &json!({"status":"SUCCESS","command":{"name":"chat","data":{"groups":[]}}})
        ));
        assert!(!is_usage_reply(
            &json!({"status":"ERROR","command":{"name":"usage"}})
        ));
        assert!(parse_groups(&json!({"status":"SUCCESS"})).is_none());
    }

    #[test]
    fn a_reply_that_spent_a_model_turn_is_never_a_quota_sample() {
        for mutate in [
            |v: &mut Value| v["command"]["data"]["num_turns"] = json!(1),
            |v: &mut Value| v["num_turns"] = json!(2),
            |v: &mut Value| v["command"]["data"]["denied_actions"] = json!(["run"]),
            |v: &mut Value| v["command"]["data"]["conversation_id"] = json!("private-conversation"),
            |v: &mut Value| v["conversation_id"] = json!("private-conversation"),
        ] {
            let mut reply = success(json!([
                {"name":"Gemini Models","buckets":[{"remaining_fraction":0.6}]}
            ]));
            mutate(&mut reply);
            assert!(!is_usage_reply(&reply));
            assert!(parse_groups(&reply).is_none());
            assert!(find_usage_reply(&reply.to_string()).is_none());
        }
    }

    #[test]
    fn codexbar_aliases_discover_response_summary_root_and_nested_remaining() {
        let expected = 0.42;
        for reply in [
            json!({"status":"SUCCESS","response":{"groups":[{"displayName":"Gemini Models","buckets":[{"bucketId":"g-week","displayName":"Weekly","window":"weekly","remaining":{"case":"remainingFraction","value":expected},"reset_time":"2026-12-30T06:00:00Z"}]}]}}),
            json!({"status":"SUCCESS","summary":{"groups":[{"name":"Gemini Models","buckets":[{"id":"g-week","name":"Weekly","window":"weekly","remaining":{"remainingFraction":expected},"reset_time":"2026-12-30T06:00:00Z"}]}]}}),
            json!({"status":"SUCCESS","groups":[{"displayName":"Gemini Models","buckets":[{"bucketId":"g-week","displayName":"Weekly","window":"weekly","remaining_fraction":expected,"reset_time":"2026-12-30T06:00:00Z"}]}]}),
        ] {
            assert!(is_usage_reply(&reply));
            let windows = parse_groups(&reply).expect("groups");
            assert_eq!(windows.len(), 1);
            assert_eq!(windows[0].group, "Gemini Models");
            assert_eq!(windows[0].bucket_id.as_deref(), Some("g-week"));
            assert_eq!(windows[0].name.as_deref(), Some("Weekly"));
            assert_eq!(windows[0].window, Some("weekly"));
            assert_eq!(windows[0].remaining_fraction, Some(expected));
            assert_eq!(windows[0].reset, ResetParse::At(1_798_610_400));
            assert!(windows[0].valid);
        }
    }

    #[test]
    fn zero_or_invalid_resets_stay_unknown_or_invalid_and_are_never_epoch_zero() {
        assert_eq!(
            parse_reset_time(&json!("1970-01-01T00:00:00Z")),
            ResetParse::Unknown
        );
        assert_eq!(parse_reset_time(&json!(0)), ResetParse::Unknown);
        assert_eq!(parse_reset_time(&json!("0")), ResetParse::Unknown);
        assert_eq!(parse_reset_time(&Value::Null), ResetParse::Unknown);
        assert_eq!(parse_reset_time(&json!("not a date")), ResetParse::Invalid);
        assert_eq!(parse_reset_time(&json!("")), ResetParse::Invalid);
        assert_eq!(
            parse_reset_time(&json!("2026-12-30T06:00:00+02:00")),
            ResetParse::At(1_798_603_200)
        );
        assert_eq!(
            parse_reset_time(&json!(1_798_610_400)),
            ResetParse::At(1_798_610_400)
        );
        assert_eq!(
            parse_reset_time(&json!("1798610400")),
            ResetParse::At(1_798_610_400)
        );
        let view = evidence_view(
            &success(json!([{"name":"Gemini Models","buckets":[
                {"name":"Weekly","remaining_fraction":0.5,"reset_time":"1970-01-01T00:00:00Z"}
            ]}])),
            1_700_000_000,
        )
        .unwrap();
        assert!(view["buckets"][0]["resetAt"].is_null());
        assert_eq!(view["status"], "ok");
        assert_eq!(view["buckets"][0]["remainingPercent"], 50.0);
    }

    #[test]
    fn malformed_disabled_and_missing_values_stay_empty_and_never_become_100_percent() {
        let reply = success(json!([{"name":"Gemini Models","buckets":[
            {"id":"a","disabled":true},
            {"id":"b","disabled":"true","remaining_fraction":0.9},
            {"id":"c","remaining_fraction":1.2},
            {"id":"d","remaining_fraction":null},
            {"id":"e"}
        ]}]));
        let windows = parse_groups(&reply).unwrap();
        assert_eq!(windows[0].disabled, Some(true));
        assert_eq!(windows[0].remaining_fraction, None);
        assert!(windows[0].valid);
        for window in &windows[1..] {
            assert_eq!(window.remaining_fraction, None);
            assert!(!window.valid || window.disabled == Some(true));
        }
        let view = evidence_view(&reply, 1_700_000_000).unwrap();
        assert_eq!(view["status"], "partial");
        for bucket in view["buckets"].as_array().unwrap() {
            if bucket["disabled"] == true {
                assert!(bucket["remainingPercent"].is_null());
            } else {
                assert!(bucket["remainingPercent"].is_null());
                assert_eq!(bucket["valid"], false);
            }
        }
    }

    #[test]
    fn oversized_or_duplicate_payloads_are_not_trusted_wholesale() {
        let many: Vec<Value> = (0..MAX_GROUPS + 1)
            .map(|i| json!({"name":format!("g{i}"),"buckets":[{"remaining_fraction":0.5}]}))
            .collect();
        assert!(parse_groups(&success(Value::Array(many))).is_none());
        let duplicate = success(json!([{"name":"Gemini Models","buckets":[
            {"id":"same","remaining_fraction":0.5},{"id":"same","remaining_fraction":0.6}
        ]}]));
        let windows = parse_groups(&duplicate).unwrap();
        assert!(!windows[1].valid);
        let view = evidence_view(&duplicate, 1_700_000_000).unwrap();
        assert_eq!(view["status"], "partial");
        assert!(view["buckets"][1]["remainingPercent"].is_null());
    }

    #[test]
    fn legacy_text_response_yields_known_labels_and_no_reset() {
        let reply = json!({"status":"SUCCESS","response":"Gemini Models\nWeekly Limit Remaining: 84%\nFive Hour Limit Remaining: 93%\nClaude and GPT models\nWeekly Limit Remaining: 0%\nprivate line 99%\n"});
        let view = evidence_view(&reply, 1_700_000_000);
        assert!(
            view.is_none(),
            "text stays a fallback, not a structured sample"
        );
        let view = legacy_text_evidence(&reply, 1_700_000_000).unwrap();
        assert_eq!(view["status"], "ok");
        let buckets = view["buckets"].as_array().unwrap();
        assert_eq!(buckets.len(), 3);
        assert_eq!(buckets[0]["bucketId"], "gemini-week");
        assert_eq!(buckets[0]["remainingPercent"], 84.0);
        assert_eq!(buckets[0]["usedPercent"], 16.0);
        assert_eq!(buckets[1]["window"], "5h");
        assert_eq!(buckets[2]["group"], "Claude and GPT models");
        assert_eq!(buckets[2]["remainingPercent"], 0.0);
        assert!(buckets.iter().all(|bucket| bucket["resetAt"].is_null()));
        assert!(
            legacy_text_evidence(&json!({"status":"SUCCESS","response":"nothing"}), 1).is_none()
        );
    }

    #[test]
    fn unknown_windows_keep_their_name_without_a_guessed_cadence() {
        let view = evidence_view(
            &success(json!([{"name":"Gemini Models","buckets":[
                {"id":"custom","displayName":"Custom pool","window":"monthly","remaining_fraction":0.25}
            ]}])),
            1_700_000_000,
        )
        .unwrap();
        assert!(view["buckets"][0]["window"].is_null());
        assert_eq!(view["buckets"][0]["bucketName"], "Custom pool");
        assert_eq!(view["buckets"][0]["remainingPercent"], 25.0);
        assert_eq!(view["status"], "ok");
    }
}
