//! Host-side runtime quota evidence.
//!
//! Observation only: this module never starts a runtime, reads a credential,
//! authorizes a connection or sends a turn. It derives five independent
//! evidence sections — runtime identity, account, quota, reset and updated-at —
//! from the projections the host already owns. A missing, ambiguous, stale,
//! mismatched or timed-out reading leaves unknown values empty instead of
//! inferring them from another section.
//!
//! The functions that touch the global [`BOOK`] are additive integration
//! points for `mac_environment::status::check_client`,
//! `mac_environment::snapshot`, the Codex account view and the Antigravity
//! quota view. The billing interlock in `native/quota.rs` and the admission
//! parser in `native_preview/mac_personal_acp/usage.rs` are unchanged and
//! remain the only send-side authority.

use super::agy_usage::{parse_reset_time, ResetParse};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::{LazyLock, Mutex};

pub(crate) const SCHEMA: u64 = 1;
/// Same window the quota center treats as "live". Evidence older than this is
/// reported as stale and is never labelled fresh.
pub(crate) const LIVE_SECS: u64 = 60;
pub(crate) const CODEX: &str = "codex";
pub(crate) const ANTIGRAVITY: &str = "antigravity";

/// Host-verified runtime identity. `verified` is only true when the caller
/// re-checked the pinned binary/binding; unverified fields are dropped from
/// the serialized evidence so an unknown version is never implied.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RuntimeIdentity {
    pub agent: &'static str,
    pub version: Option<String>,
    pub fingerprint: Option<String>,
    pub verified: bool,
    pub source: &'static str,
}

impl RuntimeIdentity {
    pub(crate) fn verified(
        agent: &'static str,
        version: Option<String>,
        fingerprint: Option<String>,
        source: &'static str,
    ) -> Self {
        Self {
            agent,
            version,
            fingerprint,
            verified: true,
            source,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Applied {
    /// New evidence was stored and the revision advanced.
    Recorded,
    /// The identical observation was already stored; nothing changed.
    Unchanged,
    /// A late or older observation was refused and the newer one kept.
    Rejected,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Source {
    Codex,
    Antigravity,
}

impl Source {
    fn label(self) -> &'static str {
        match self {
            Self::Codex => "codex/account/read",
            Self::Antigravity => "agy/usage",
        }
    }
}

#[derive(Clone)]
struct Sample {
    sampled_at: Option<u64>,
    quota: Value,
    source: Source,
}

#[derive(Clone)]
struct Entry {
    runtime: Option<RuntimeIdentity>,
    account: Value,
    account_key: Option<String>,
    sample: Option<Sample>,
    failure: Option<&'static str>,
    revision: u64,
    last_sampled_at: Option<u64>,
    inflight: Option<u64>,
    next_ticket: u64,
}

impl Default for Entry {
    fn default() -> Self {
        Self {
            runtime: None,
            account: unknown_account(),
            account_key: None,
            sample: None,
            failure: Some("absent"),
            revision: 0,
            last_sampled_at: None,
            inflight: None,
            next_ticket: 0,
        }
    }
}

impl Entry {
    fn set_failure(&mut self, kind: &'static str) -> Applied {
        if self.sample.is_none() && self.failure == Some(kind) {
            return Applied::Unchanged;
        }
        self.sample = None;
        self.failure = Some(kind);
        self.revision = self.revision.wrapping_add(1);
        Applied::Recorded
    }

    fn apply_sample(&mut self, sample: Sample) -> Applied {
        // Samples are monotonic across failures and account switches. A
        // timestamp-less observation cannot supersede a timestamped one.
        if let (Some(new_at), Some(last_at)) = (sample.sampled_at, self.last_sampled_at) {
            if new_at < last_at {
                return Applied::Rejected;
            }
        } else if sample.sampled_at.is_none() && self.last_sampled_at.is_some() {
            return Applied::Rejected;
        }
        if let Some(old) = &self.sample {
            if old.source == sample.source
                && old.sampled_at == sample.sampled_at
                && old.quota == sample.quota
                && self.failure.is_none()
            {
                return Applied::Unchanged;
            }
        }
        if let Some(at) = sample.sampled_at {
            self.last_sampled_at = Some(self.last_sampled_at.map_or(at, |last| last.max(at)));
        }
        self.sample = Some(sample);
        self.failure = None;
        self.revision = self.revision.wrapping_add(1);
        Applied::Recorded
    }

    fn record_codex(&mut self, identity: Option<RuntimeIdentity>, view: &Value) -> Applied {
        let incoming_at = view["readAt"].as_u64().filter(|at| *at > 0);
        if let (Some(incoming), Some(last)) = (incoming_at, self.last_sampled_at) {
            if incoming < last {
                // A response from before the latest accepted sample is late;
                // it must not rewrite account or runtime evidence either.
                return Applied::Rejected;
            }
        }
        if let Some(identity) = identity {
            self.runtime = Some(identity);
        }
        let account_status = view["account"]["status"].as_str().unwrap_or("unknown");
        let account_failure = view["account"]["failure"]["kind"].as_str();
        let quota_failure = view["quota"]["failure"]["kind"].as_str();
        if account_failure == Some("accountMismatch") || quota_failure == Some("accountMismatch") {
            self.account = account_evidence("unknown", "accountMismatch", false);
            self.account_key = None;
            self.sample = None;
            return self.set_failure("accountMismatch");
        }
        match account_status {
            "signedIn" if account_failure.is_none() => {
                self.account = codex_account(&view["account"]);
            }
            "signedOut" => {
                self.account = codex_account(&view["account"]);
                self.account_key = None;
                self.sample = None;
                return self.set_failure("absent");
            }
            _ => {
                let evidence = match account_failure {
                    Some("timeout") => "timeout",
                    Some("accountMismatch") => "accountMismatch",
                    Some("notConnected" | "noProvider" | "pendingTurn" | "busy" | "signedOut") => {
                        "absent"
                    }
                    Some(_) => "error",
                    None => "absent",
                };
                self.account = account_evidence("unknown", evidence, false);
                self.account_key = None;
                self.sample = None;
                return self.set_failure(evidence);
            }
        }
        let new_key = view["accountRevision"]
            .as_u64()
            .map(|revision| revision.to_string());
        match (self.account_key.as_deref(), new_key.as_deref()) {
            (Some(old), Some(new)) if old != new => {
                // A different account cannot inherit the previous account's
                // quota, reset or update evidence.
                self.sample = None;
                self.failure = Some("stale");
            }
            (Some(_), None) => {
                // Signed in, but the host could not pin the read to a stable
                // account revision. Keep the identity but not the balance.
                self.account_key = None;
                self.sample = None;
                self.failure = Some("absent");
            }
            _ => {}
        }
        self.account_key = new_key;
        if let Some(kind) = quota_failure {
            self.sample = None;
            return self.set_failure(map_codex_failure(kind));
        }
        let sampled_at = view["readAt"].as_u64().filter(|at| *at > 0);
        self.apply_sample(Sample {
            sampled_at,
            quota: view["quota"].clone(),
            source: Source::Codex,
        })
    }

    fn record_antigravity(&mut self, identity: Option<RuntimeIdentity>, view: &Value) -> Applied {
        if let Some(identity) = identity {
            self.runtime = Some(identity);
        }
        let status = view["status"].as_str().unwrap_or("unavailable");
        if status != "ok" && status != "partial" {
            self.sample = None;
            return self.set_failure("absent");
        }
        let sampled_at = view["sampledAt"].as_u64().filter(|at| *at > 0);
        let mut quota = view.clone();
        if let Some(object) = quota.as_object_mut() {
            object.remove("evidence");
        }
        self.apply_sample(Sample {
            sampled_at,
            quota,
            source: Source::Antigravity,
        })
    }
}

#[derive(Default)]
pub(crate) struct Book {
    agents: BTreeMap<String, Entry>,
}

impl Book {
    fn entry(&mut self, agent: &str) -> &mut Entry {
        self.agents.entry(agent.to_owned()).or_default()
    }

    /// Start one refresh attempt for this runtime. A second concurrent attempt
    /// is refused instead of launching a duplicate read.
    pub(crate) fn begin(&mut self, agent: &str) -> Option<u64> {
        let entry = self.entry(agent);
        if entry.inflight.is_some() {
            return None;
        }
        entry.next_ticket = entry.next_ticket.wrapping_add(1).max(1);
        entry.inflight = Some(entry.next_ticket);
        Some(entry.next_ticket)
    }

    /// End the attempt that owns this ticket. A late ticket from an older
    /// attempt cannot clear a newer attempt's in-flight marker.
    pub(crate) fn finish(&mut self, agent: &str, ticket: u64) -> bool {
        match self.agents.get_mut(agent) {
            Some(entry) if entry.inflight == Some(ticket) => {
                entry.inflight = None;
                true
            }
            _ => false,
        }
    }

    pub(crate) fn fail(&mut self, agent: &str, kind: &'static str) -> Applied {
        self.entry(agent).set_failure(kind)
    }

    pub(crate) fn record_codex(
        &mut self,
        identity: Option<RuntimeIdentity>,
        view: &Value,
    ) -> Applied {
        let entry = self.entry(CODEX);
        let before = entry.clone();
        let outcome = entry.record_codex(identity, view);
        let identity_changed = before.runtime != entry.runtime
            || before.account != entry.account
            || before.account_key != entry.account_key;
        if identity_changed && outcome == Applied::Unchanged {
            entry.revision = entry.revision.wrapping_add(1);
            Applied::Recorded
        } else {
            outcome
        }
    }

    pub(crate) fn record_antigravity(
        &mut self,
        identity: Option<RuntimeIdentity>,
        view: &Value,
    ) -> Applied {
        let entry = self.entry(ANTIGRAVITY);
        let before = entry.clone();
        let outcome = entry.record_antigravity(identity, view);
        if before.runtime != entry.runtime && outcome == Applied::Unchanged {
            entry.revision = entry.revision.wrapping_add(1);
            Applied::Recorded
        } else {
            outcome
        }
    }

    /// Snapshot of every runtime's evidence. Never observed runtimes are still
    /// listed with empty values so the WebView does not have to infer them.
    pub(crate) fn view(&self, now: u64) -> Value {
        json!({
            "schema": SCHEMA,
            "agents": {
                "codex": self.view_agent(CODEX, now),
                "antigravity": self.view_agent(ANTIGRAVITY, now),
            }
        })
    }

    pub(crate) fn view_agent(&self, agent: &str, now: u64) -> Value {
        let entry = self.agents.get(agent);
        let (quota, reset, updated) = match entry.and_then(|entry| entry.sample.as_ref()) {
            Some(sample) => sample_sections(sample, now),
            None => failure_sections(
                agent,
                entry.and_then(|entry| entry.failure).unwrap_or("absent"),
            ),
        };
        json!({
            "observed": entry.is_some_and(|entry| entry.revision > 0),
            "revision": entry.map_or(0, |entry| entry.revision),
            "refreshing": entry.is_some_and(|entry| entry.inflight.is_some()),
            "runtime": runtime_evidence(entry.and_then(|entry| entry.runtime.as_ref())),
            "account": entry
                .map(|entry| entry.account.clone())
                .unwrap_or_else(unknown_account),
            "quota": quota,
            "reset": reset,
            "updatedAt": updated,
        })
    }
}

fn text(value: &Value) -> Value {
    value
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map_or(Value::Null, |text| json!(text))
}

fn opt(value: Option<&str>) -> Value {
    value
        .filter(|text| !text.is_empty())
        .map_or(Value::Null, |text| json!(text))
}

fn unknown_account() -> Value {
    account_evidence("unknown", "absent", false)
}

fn account_evidence(status: &str, evidence: &str, measured: bool) -> Value {
    json!({
        "status": status,
        "type": Value::Null,
        "planType": Value::Null,
        "hint": Value::Null,
        "workspace": Value::Null,
        "evidence": evidence,
        "source": if measured { json!("codex/account/read") } else { Value::Null },
    })
}

fn codex_account(account: &Value) -> Value {
    match account["status"].as_str() {
        Some("signedIn") if account["failure"].is_null() => json!({
            "status": "signedIn",
            "type": text(&account["type"]),
            "planType": text(&account["planType"]),
            "hint": text(&account["emailMasked"]),
            "workspace": text(&account["workspaceName"]),
            "evidence": "measured",
            "source": "codex/account/read",
        }),
        Some("signedOut") => json!({
            "status": "signedOut",
            "type": Value::Null,
            "planType": Value::Null,
            "hint": Value::Null,
            "workspace": Value::Null,
            "evidence": "absent",
            "source": "codex/account/read",
        }),
        _ => {
            let evidence = match account["failure"]["kind"].as_str() {
                Some("timeout") => "timeout",
                Some("accountMismatch") => "accountMismatch",
                Some("unknownAccountType") => "error",
                Some(_) => "error",
                None => "absent",
            };
            account_evidence("unknown", evidence, false)
        }
    }
}

fn runtime_evidence(identity: Option<&RuntimeIdentity>) -> Value {
    match identity {
        Some(identity) if identity.verified => json!({
            "id": identity.agent,
            "version": identity.version.clone(),
            "fingerprint": identity.fingerprint.clone(),
            "verified": true,
            "evidence": "hostBinding",
            "source": identity.source,
        }),
        Some(identity) => json!({
            "id": identity.agent,
            "version": Value::Null,
            "fingerprint": Value::Null,
            "verified": false,
            "evidence": "unconfirmed",
            "source": identity.source,
        }),
        None => json!({
            "id": Value::Null,
            "version": Value::Null,
            "fingerprint": Value::Null,
            "verified": Value::Null,
            "evidence": "absent",
            "source": Value::Null,
        }),
    }
}

fn map_codex_failure(kind: &str) -> &'static str {
    match kind {
        "timeout" => "timeout",
        "accountMismatch" => "accountMismatch",
        "quotaChanged" => "stale",
        "notConnected" | "noProvider" | "pendingTurn" | "busy" | "signedOut"
        | "quotaNotReturned" | "usageNotReturned" | "subscriptionOnly" | "readRestricted" => {
            "absent"
        }
        _ => "error",
    }
}

fn fresh_state(sampled_at: Option<u64>, now: u64) -> &'static str {
    match sampled_at {
        Some(at) if at > now => "clockSkew",
        Some(at) if now.saturating_sub(at) >= LIVE_SECS => "stale",
        Some(_) => "measured",
        None => "absent",
    }
}

fn reset_state(reset: Option<u64>, now: u64) -> &'static str {
    match reset {
        None => "unknown",
        Some(at) if at <= now => "reached",
        Some(_) => "pending",
    }
}

fn window_evidence(
    disabled: Option<bool>,
    remaining: Option<f64>,
    reset: Option<u64>,
    now: u64,
) -> &'static str {
    if disabled == Some(true) {
        "disabled"
    } else if reset.is_some_and(|at| at <= now) {
        "expired"
    } else if remaining.is_none() {
        "unknown"
    } else {
        "measured"
    }
}

fn percent(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .filter(|value| value.is_finite() && (0.0..=100.0).contains(value))
}

fn non_empty(value: &Value) -> Option<&str> {
    value
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

fn codex_windows(quota: &Value, now: u64) -> Vec<Value> {
    let mut windows = Vec::new();
    let Some(buckets) = quota.get("buckets").and_then(Value::as_array) else {
        return windows;
    };
    for bucket in buckets.iter().take(64) {
        let limit_id = non_empty(&bucket["limitId"]);
        let slug = non_empty(&bucket["normalModelSlug"]);
        let name = non_empty(&bucket["limitName"]).or(limit_id);
        for slot in ["primary", "secondary"] {
            let window = &bucket[slot];
            if !window.is_object() {
                continue;
            }
            let remaining = percent(&window["remainingPercent"]);
            let used = percent(&window["usedPercent"]);
            let reset = window["resetsAt"].as_u64().filter(|at| *at > 0);
            let minutes = window["windowMinutes"]
                .as_u64()
                .filter(|minutes| *minutes > 0);
            let evidence = window_evidence(None, remaining, reset, now);
            windows.push(json!({
                "group": opt(limit_id),
                "bucketId": opt(limit_id.or(slug)),
                "bucketName": opt(name),
                "slot": slot,
                "window": match minutes {
                    Some(300) => json!("5h"),
                    Some(10_080) => json!("weekly"),
                    _ => Value::Null,
                },
                "windowMinutes": minutes,
                "remainingPercent": remaining,
                "usedPercent": used,
                "disabled": Value::Null,
                "resetAt": reset,
                "resetState": reset_state(reset, now),
                "evidence": evidence,
            }));
        }
    }
    windows
}

fn agy_windows(view: &Value, now: u64) -> Vec<Value> {
    let mut windows = Vec::new();
    let Some(buckets) = view.get("buckets").and_then(Value::as_array) else {
        return windows;
    };
    for bucket in buckets.iter().take(64) {
        let remaining = percent(&bucket["remainingPercent"]);
        let used = percent(&bucket["usedPercent"]);
        let disabled = bucket["disabled"].as_bool();
        let reset = bucket["resetAt"].as_u64().filter(|at| *at > 0).or_else(|| {
            match bucket.get("resetTime") {
                Some(value) => match parse_reset_time(value) {
                    ResetParse::At(at) => Some(at),
                    _ => None,
                },
                None => None,
            }
        });
        let evidence = window_evidence(disabled, remaining, reset, now);
        let window = non_empty(&bucket["window"]).filter(|w| matches!(*w, "5h" | "weekly"));
        windows.push(json!({
            "group": opt(non_empty(&bucket["group"])),
            "bucketId": opt(non_empty(&bucket["bucketId"])),
            "bucketName": opt(non_empty(&bucket["bucketName"]).or(non_empty(&bucket["bucketId"]))),
            "window": opt(window),
            "remainingPercent": remaining,
            "usedPercent": used,
            "disabled": disabled,
            "resetAt": reset,
            "resetState": reset_state(reset, now),
            "evidence": evidence,
        }));
    }
    windows
}

fn has_quota_signal(quota: &Value, source: Source) -> bool {
    match source {
        Source::Codex => {
            quota
                .get("ordinaryUsageAllowed")
                .is_some_and(Value::is_boolean)
                || quota
                    .get("spendControlReached")
                    .is_some_and(Value::is_boolean)
                || quota
                    .get("resetCreditsAvailable")
                    .is_some_and(Value::is_u64)
                || quota
                    .get("buckets")
                    .and_then(Value::as_array)
                    .is_some_and(|buckets| !buckets.is_empty())
        }
        Source::Antigravity => quota
            .get("buckets")
            .and_then(Value::as_array)
            .is_some_and(|buckets| !buckets.is_empty()),
    }
}

fn failure_sections(agent: &str, kind: &'static str) -> (Value, Value, Value) {
    let source = match agent {
        CODEX => "codex/account/read",
        _ => "agy/usage",
    };
    let status = match kind {
        "absent" => "notRead",
        "stale" => "stale",
        _ => "error",
    };
    let quota = json!({
        "status": status,
        "evidence": kind,
        "source": source,
        "ordinaryUsageAllowed": Value::Null,
        "spendControlReached": Value::Null,
        "windows": [],
    });
    let reset = json!({
        "evidence": if kind == "absent" { "absent" } else { kind },
        "source": source,
        "resetCredits": Value::Null,
        "windows": [],
    });
    let updated = json!({
        "sampledAt": Value::Null,
        "ageSecs": Value::Null,
        "fresh": Value::Null,
        "source": Value::Null,
        "evidence": kind,
    });
    (quota, reset, updated)
}

fn sample_sections(sample: &Sample, now: u64) -> (Value, Value, Value) {
    let freshness = fresh_state(sample.sampled_at, now);
    let mut windows = match sample.source {
        Source::Codex => codex_windows(&sample.quota, now),
        Source::Antigravity => agy_windows(&sample.quota, now),
    };
    let overall = if freshness == "measured" {
        let states: Vec<&str> = windows
            .iter()
            .filter_map(|window| window["evidence"].as_str())
            .collect();
        if windows.is_empty() {
            if has_quota_signal(&sample.quota, sample.source) {
                "measured"
            } else {
                "absent"
            }
        } else if states
            .iter()
            .all(|state| matches!(*state, "measured" | "disabled"))
        {
            "measured"
        } else if states
            .iter()
            .any(|state| matches!(*state, "measured" | "disabled"))
        {
            "partial"
        } else if states.iter().any(|state| *state == "expired") {
            "expired"
        } else {
            "unknown"
        }
    } else {
        for window in &mut windows {
            if let Some(object) = window.as_object_mut() {
                object.insert("evidence".into(), json!(freshness));
            }
        }
        freshness
    };
    let status = match overall {
        "measured" => "ok",
        "partial" | "expired" | "unknown" => "partial",
        "stale" | "clockSkew" => "stale",
        _ => "unavailable",
    };
    let (allowed, spend) = match sample.source {
        Source::Codex => (
            sample.quota["ordinaryUsageAllowed"]
                .is_boolean()
                .then(|| sample.quota["ordinaryUsageAllowed"].clone())
                .unwrap_or(Value::Null),
            sample.quota["spendControlReached"]
                .is_boolean()
                .then(|| sample.quota["spendControlReached"].clone())
                .unwrap_or(Value::Null),
        ),
        Source::Antigravity => (Value::Null, Value::Null),
    };
    let reset_windows: Vec<Value> = windows
        .iter()
        .map(|window| {
            json!({
                "group": window["group"].clone(),
                "bucketId": window["bucketId"].clone(),
                "bucketName": window["bucketName"].clone(),
                "at": window["resetAt"].clone(),
                "state": window["resetState"].clone(),
            })
        })
        .collect();
    let reset_credits = match sample.source {
        Source::Codex => sample
            .quota
            .get("resetCreditsAvailable")
            .and_then(Value::as_u64)
            .map_or(Value::Null, |credits| json!(credits)),
        Source::Antigravity => Value::Null,
    };
    let reset_evidence = if freshness != "measured" {
        freshness
    } else if reset_windows.iter().any(|window| !window["at"].is_null())
        || reset_credits.is_number()
    {
        "measured"
    } else {
        "absent"
    };
    let quota = json!({
        "status": status,
        "evidence": overall,
        "source": sample.source.label(),
        "ordinaryUsageAllowed": allowed,
        "spendControlReached": spend,
        "windows": windows,
    });
    let reset = json!({
        "evidence": reset_evidence,
        "source": sample.source.label(),
        "resetCredits": reset_credits,
        "windows": reset_windows,
    });
    let updated = match sample.sampled_at {
        Some(at) => json!({
            "sampledAt": at,
            "ageSecs": now.checked_sub(at),
            "fresh": freshness == "measured",
            "source": sample.source.label(),
            "evidence": freshness,
        }),
        None => json!({
            "sampledAt": Value::Null,
            "ageSecs": Value::Null,
            "fresh": Value::Null,
            "source": sample.source.label(),
            "evidence": "absent",
        }),
    };
    (quota, reset, updated)
}

static BOOK: LazyLock<Mutex<Book>> = LazyLock::new(|| Mutex::new(Book::default()));

fn with_book<T>(f: impl FnOnce(&mut Book) -> T) -> T {
    let mut guard = match BOOK.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    f(&mut guard)
}

pub(crate) fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// Global integration points. They never block on I/O and never retry.
pub(crate) fn begin(agent: &str) -> Option<u64> {
    with_book(|book| book.begin(agent))
}

pub(crate) fn finish(agent: &str, ticket: u64) -> bool {
    with_book(|book| book.finish(agent, ticket))
}

pub(crate) fn fail(agent: &str, kind: &'static str) -> Applied {
    with_book(|book| book.fail(agent, kind))
}

pub(crate) fn observe_codex(identity: Option<RuntimeIdentity>, view: &Value) -> Applied {
    with_book(|book| book.record_codex(identity, view))
}

pub(crate) fn observe_antigravity(identity: Option<RuntimeIdentity>, view: &Value) -> Applied {
    with_book(|book| book.record_antigravity(identity, view))
}

/// Remember a re-verified runtime identity without touching the last sample.
pub(crate) fn remember_runtime(agent: &'static str, identity: RuntimeIdentity) {
    with_book(|book| {
        let entry = book.entry(agent);
        if entry.runtime.as_ref() != Some(&identity) {
            entry.runtime = Some(identity);
            entry.revision = entry.revision.wrapping_add(1);
        }
    });
}

pub(crate) fn snapshot(now: u64) -> Value {
    with_book(|book| book.view(now))
}

pub(crate) fn view_agent(agent: &str, now: u64) -> Value {
    with_book(|book| book.view_agent(agent, now))
}

/// Pure evidence for one existing Codex account snapshot. Used when the
/// host records the observation and when tests inspect the optional field.
pub(crate) fn codex_view_evidence(
    identity: Option<RuntimeIdentity>,
    view: &Value,
    now: u64,
) -> Value {
    let mut book = Book::default();
    book.record_codex(identity, view);
    book.view_agent(CODEX, now)
}

/// Pure evidence for one existing Antigravity quota view.
pub(crate) fn antigravity_view_evidence(
    identity: Option<RuntimeIdentity>,
    view: &Value,
    now: u64,
) -> Value {
    let mut book = Book::default();
    book.record_antigravity(identity, view);
    book.view_agent(ANTIGRAVITY, now)
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 1_800_000_000;

    fn identity(agent: &'static str, version: &str, fingerprint: Option<&str>) -> RuntimeIdentity {
        RuntimeIdentity::verified(
            agent,
            Some(version.to_owned()),
            fingerprint.map(str::to_owned),
            "test/host-binding",
        )
    }

    fn codex_view(revision: u64, read_at: u64, remaining: f64) -> Value {
        json!({
            "schema": 1,
            "readAt": read_at,
            "accountRevision": revision,
            "connection": "connected",
            "catalogEpoch": 7,
            "account": {
                "status": "signedIn", "type": "chatgpt", "planType": "plus",
                "emailMasked": "a***@example.com", "workspaceName": "Work",
                "failure": null
            },
            "quota": {
                "status": "ok", "ordinaryUsageAllowed": true, "accountMatched": true,
                "spendControlReached": false, "resetCreditsAvailable": 2,
                "buckets": [{
                    "limitId": "codex", "limitName": "Codex", "normalModelSlug": "gpt-5",
                    "planType": "plus",
                    "primary": {"usedPercent": 100.0 - remaining, "remainingPercent": remaining,
                                "windowMinutes": 300, "resetsAt": read_at + 3600},
                    "secondary": {"usedPercent": 10.0, "remainingPercent": 90.0,
                                  "windowMinutes": 10080, "resetsAt": read_at + 86_400},
                    "credits": null, "limitReached": null, "spendControlReached": false
                }],
                "failure": null
            },
            "usage": {"status": "notRead", "lifetimeTokens": null, "peakDailyTokens": null,
                      "longestRunningTurnSec": null, "currentStreakDays": null,
                      "longestStreakDays": null, "failure": {"kind": "readRestricted", "code": null}}
        })
    }

    fn agy_view(sampled_at: u64, remaining: f64, reset_at: Option<&str>) -> Value {
        json!({
            "status": "ok",
            "sampledAt": sampled_at,
            "detail": "Gemini Models · 每周",
            "runtimeId": "runtime-1",
            "buckets": [{
                "group": "Gemini Models", "bucketId": "g-week", "bucketName": "每周",
                "window": "weekly", "resetTime": reset_at,
                "disabled": false, "remainingPercent": remaining,
                "usedPercent": 100.0 - remaining
            }]
        })
    }

    #[test]
    fn never_observed_runtime_leaves_every_unknown_value_empty() {
        let book = Book::default();
        let view = book.view_agent("codex", NOW);
        assert_eq!(view["observed"], false);
        assert_eq!(view["refreshing"], false);
        assert_eq!(view["runtime"]["evidence"], "absent");
        assert!(view["runtime"]["version"].is_null());
        assert!(view["runtime"]["fingerprint"].is_null());
        assert!(view["runtime"]["verified"].is_null());
        assert_eq!(view["account"]["status"], "unknown");
        assert_eq!(view["account"]["evidence"], "absent");
        for field in ["planType", "hint", "workspace", "type"] {
            assert!(view["account"][field].is_null(), "{field} must stay empty");
        }
        assert_eq!(view["quota"]["evidence"], "absent");
        assert_eq!(view["quota"]["status"], "notRead");
        assert!(view["quota"]["ordinaryUsageAllowed"].is_null());
        assert!(view["quota"]["windows"].as_array().unwrap().is_empty());
        assert_eq!(view["reset"]["evidence"], "absent");
        assert!(view["reset"]["resetCredits"].is_null());
        assert!(view["reset"]["windows"].as_array().unwrap().is_empty());
        assert_eq!(view["updatedAt"]["evidence"], "absent");
        assert!(view["updatedAt"]["sampledAt"].is_null());
        assert!(view["updatedAt"]["fresh"].is_null());
    }

    #[test]
    fn missing_fields_and_an_unverified_identity_stay_empty() {
        let mut book = Book::default();
        let unverified = RuntimeIdentity {
            agent: "antigravity",
            version: Some("1.6.5".into()),
            fingerprint: Some("f".repeat(64)),
            verified: false,
            source: "test/not-rechecked",
        };
        let view = json!({"status": "ok", "buckets": [{
            "group": "Gemini Models", "bucketId": "g-week", "bucketName": "Weekly",
            "window": "weekly", "remainingPercent": 40.0, "usedPercent": 60.0,
            "disabled": false
        }]});
        assert_eq!(
            book.record_antigravity(Some(unverified), &view),
            Applied::Recorded
        );
        let evidence = book.view_agent("antigravity", NOW);
        assert_eq!(evidence["runtime"]["evidence"], "unconfirmed");
        assert_eq!(evidence["runtime"]["verified"], false);
        assert!(evidence["runtime"]["version"].is_null());
        assert!(evidence["runtime"]["fingerprint"].is_null());
        // No sampledAt: the quota window is present but cannot be proven current.
        assert_eq!(evidence["updatedAt"]["evidence"], "absent");
        assert!(evidence["updatedAt"]["sampledAt"].is_null());
        assert_eq!(evidence["quota"]["evidence"], "absent");
        let window = &evidence["quota"]["windows"][0];
        assert_eq!(window["remainingPercent"], 40.0);
        assert!(window["resetAt"].is_null());
        assert_eq!(window["resetState"], "unknown");
        assert_eq!(window["evidence"], "absent");
        assert_eq!(evidence["reset"]["evidence"], "absent");
        assert!(evidence["reset"]["windows"][0]["at"].is_null());
        // Antigravity has no account evidence here; it must not be invented.
        assert_eq!(evidence["account"]["status"], "unknown");
        assert!(evidence["account"]["hint"].is_null());
    }

    #[test]
    fn codex_evidence_separates_runtime_account_quota_reset_and_updated_at() {
        let mut book = Book::default();
        let view = codex_view(1, NOW - 5, 42.0);
        book.record_codex(
            Some(identity("codex", "0.179.0", Some(&"a".repeat(64)))),
            &view,
        );
        let evidence = book.view_agent("codex", NOW);
        assert_eq!(evidence["runtime"]["evidence"], "hostBinding");
        assert_eq!(evidence["runtime"]["version"], "0.179.0");
        assert_eq!(evidence["runtime"]["verified"], true);
        assert_eq!(evidence["account"]["status"], "signedIn");
        assert_eq!(evidence["account"]["planType"], "plus");
        assert_eq!(evidence["account"]["hint"], "a***@example.com");
        assert_eq!(evidence["account"]["evidence"], "measured");
        assert_eq!(evidence["quota"]["status"], "ok");
        assert_eq!(evidence["quota"]["evidence"], "measured");
        assert_eq!(evidence["quota"]["ordinaryUsageAllowed"], true);
        assert_eq!(evidence["quota"]["spendControlReached"], false);
        assert_eq!(evidence["quota"]["windows"].as_array().unwrap().len(), 2);
        let primary = &evidence["quota"]["windows"][0];
        assert_eq!(primary["slot"], "primary");
        assert_eq!(primary["window"], "5h");
        assert_eq!(primary["remainingPercent"], 42.0);
        assert_eq!(primary["remainingPercent"].as_f64(), Some(42.0));
        assert_eq!(primary["resetAt"], NOW - 5 + 3600);
        assert_eq!(primary["resetState"], "pending");
        assert_eq!(primary["evidence"], "measured");
        assert_eq!(evidence["reset"]["evidence"], "measured");
        assert_eq!(evidence["reset"]["resetCredits"], 2);
        assert_eq!(evidence["reset"]["windows"].as_array().unwrap().len(), 2);
        assert_eq!(evidence["reset"]["windows"][0]["state"], "pending");
        assert_eq!(evidence["updatedAt"]["sampledAt"], NOW - 5);
        assert_eq!(evidence["updatedAt"]["ageSecs"], 5);
        assert_eq!(evidence["updatedAt"]["fresh"], true);
        assert_eq!(evidence["updatedAt"]["evidence"], "measured");
        assert_eq!(evidence["updatedAt"]["source"], "codex/account/read");
    }

    #[test]
    fn stale_and_future_timestamps_are_never_measured_and_reset_reaching_is_expired() {
        let mut book = Book::default();
        let stale = codex_view(1, NOW - LIVE_SECS, 42.0);
        book.record_codex(None, &stale);
        let evidence = book.view_agent("codex", NOW);
        assert_eq!(evidence["updatedAt"]["evidence"], "stale");
        assert_eq!(evidence["updatedAt"]["fresh"], false);
        assert_eq!(evidence["quota"]["evidence"], "stale");
        assert_eq!(evidence["quota"]["status"], "stale");
        assert_eq!(evidence["quota"]["windows"][0]["evidence"], "stale");
        assert_eq!(evidence["reset"]["evidence"], "stale");
        assert_eq!(evidence["reset"]["windows"][0]["state"], "pending");

        // A reset time at or before the sample time keeps the last measured
        // value visible but marks that window expired.
        let reset_reached = agy_view(NOW - 1, 0.0, Some("2026-12-31T00:00:00Z"));
        let mut book = Book::default();
        book.record_antigravity(Some(identity("antigravity", "1.6.5", None)), &reset_reached);
        let evidence = book.view_agent("antigravity", NOW);
        assert_eq!(evidence["quota"]["windows"][0]["resetState"], "reached");
        assert_eq!(evidence["quota"]["windows"][0]["evidence"], "expired");
        assert_eq!(evidence["quota"]["evidence"], "expired");
        assert_eq!(evidence["quota"]["status"], "partial");
        assert_eq!(evidence["reset"]["windows"][0]["at"], 1798675200);
        assert_eq!(evidence["reset"]["windows"][0]["state"], "reached");

        // A future sample time is clock skew, not fresh evidence.
        let future = codex_view(1, NOW + 1, 42.0);
        let mut book = Book::default();
        book.record_codex(None, &future);
        let evidence = book.view_agent("codex", NOW);
        assert_eq!(evidence["updatedAt"]["evidence"], "clockSkew");
        assert_eq!(evidence["updatedAt"]["fresh"], false);
        assert_eq!(evidence["quota"]["evidence"], "clockSkew");
        assert_eq!(evidence["quota"]["windows"][0]["evidence"], "clockSkew");
    }

    #[test]
    fn switching_accounts_drops_the_previous_balance_and_refuses_late_old_reads() {
        let mut book = Book::default();
        let first = codex_view(1, NOW - 30, 75.0);
        assert_eq!(book.record_codex(None, &first), Applied::Recorded);
        assert_eq!(
            book.view_agent("codex", NOW)["quota"]["windows"][0]["remainingPercent"],
            75.0
        );

        // Account B is a different host revision. Its sample must be the only
        // balance shown from now on.
        let second = codex_view(2, NOW - 10, 20.0);
        assert_eq!(book.record_codex(None, &second), Applied::Recorded);
        let evidence = book.view_agent("codex", NOW);
        assert_eq!(evidence["account"]["status"], "signedIn");
        assert_eq!(evidence["quota"]["windows"][0]["remainingPercent"], 20.0);
        assert_eq!(evidence["updatedAt"]["sampledAt"], NOW - 10);

        // A late response associated with the old account/revision is refused.
        let late = codex_view(1, NOW - 20, 75.0);
        assert_eq!(book.record_codex(None, &late), Applied::Rejected);
        assert_eq!(
            book.view_agent("codex", NOW)["quota"]["windows"][0]["remainingPercent"],
            20.0
        );

        // The host's own account-mismatch projection clears the balance and
        // marks the account evidence separately from quota evidence.
        let mut mismatch = second.clone();
        mismatch["account"] =
            json!({"status": "unconfirmed", "failure": {"kind": "accountMismatch", "code": null}});
        mismatch["accountRevision"] = Value::Null;
        mismatch["quota"]["status"] = json!("error");
        mismatch["quota"]["buckets"] = json!([]);
        mismatch["quota"]["failure"] = json!({"kind": "accountMismatch", "code": null});
        assert_eq!(book.record_codex(None, &mismatch), Applied::Recorded);
        let evidence = book.view_agent("codex", NOW);
        assert_eq!(evidence["account"]["evidence"], "accountMismatch");
        assert_eq!(evidence["quota"]["evidence"], "accountMismatch");
        assert_eq!(evidence["quota"]["status"], "error");
        assert!(evidence["quota"]["windows"].as_array().unwrap().is_empty());
        assert!(evidence["updatedAt"]["sampledAt"].is_null());
        assert!(evidence["account"]["planType"].is_null());
    }

    #[test]
    fn timeout_clears_quota_but_keeps_independent_account_and_recovers_on_a_fresh_read() {
        let mut book = Book::default();
        let good = codex_view(4, NOW - 15, 55.0);
        book.record_codex(None, &good);
        let timed_out = json!({
            "readAt": NOW,
            "accountRevision": Value::Null,
            "connection": "connected",
            "account": {"status": "signedIn", "type": "chatgpt", "planType": "plus",
                        "emailMasked": "a***@example.com", "workspaceName": "Work", "failure": null},
            "quota": {"status": "notRead", "ordinaryUsageAllowed": null, "spendControlReached": null,
                      "resetCreditsAvailable": null, "buckets": [],
                      "failure": {"kind": "timeout", "code": null}},
            "usage": {"status": "notRead", "failure": {"kind": "timeout", "code": null}}
        });
        assert_eq!(book.record_codex(None, &timed_out), Applied::Recorded);
        let evidence = book.view_agent("codex", NOW);
        // Account identity was read successfully, so it remains measured…
        assert_eq!(evidence["account"]["evidence"], "measured");
        assert_eq!(evidence["account"]["planType"], "plus");
        // …while quota, reset and updated-at are unknown with no old values.
        assert_eq!(evidence["quota"]["evidence"], "timeout");
        assert_eq!(evidence["quota"]["status"], "error");
        assert!(evidence["quota"]["windows"].as_array().unwrap().is_empty());
        assert!(evidence["quota"]["ordinaryUsageAllowed"].is_null());
        assert_eq!(evidence["reset"]["evidence"], "timeout");
        assert!(evidence["reset"]["windows"].as_array().unwrap().is_empty());
        assert!(evidence["reset"]["resetCredits"].is_null());
        assert_eq!(evidence["updatedAt"]["evidence"], "timeout");
        assert!(evidence["updatedAt"]["sampledAt"].is_null());
        assert!(evidence["updatedAt"]["fresh"].is_null());
        assert!(evidence["updatedAt"]["ageSecs"].is_null());

        // Antigravity timeout keeps its runtime identity, drops its balance.
        let mut book = Book::default();
        book.record_antigravity(
            Some(identity("antigravity", "1.6.5", Some(&"b".repeat(64)))),
            &agy_view(NOW - 5, 30.0, None),
        );
        assert_eq!(book.fail("antigravity", "timeout"), Applied::Recorded);
        let evidence = book.view_agent("antigravity", NOW);
        assert_eq!(evidence["runtime"]["evidence"], "hostBinding");
        assert_eq!(evidence["runtime"]["version"], "1.6.5");
        assert_eq!(evidence["quota"]["evidence"], "timeout");
        assert!(evidence["quota"]["windows"].as_array().unwrap().is_empty());
        assert!(evidence["updatedAt"]["sampledAt"].is_null());

        // Recovery: a later valid sample for the same account restores fresh
        // evidence and advances the revision.
        let revision = book.view_agent("codex", NOW)["revision"].as_u64().unwrap();
        let recovered = codex_view(4, NOW, 55.0);
        assert_eq!(book.record_codex(None, &recovered), Applied::Recorded);
        let evidence = book.view_agent("codex", NOW);
        assert_eq!(evidence["quota"]["evidence"], "measured");
        assert_eq!(evidence["quota"]["status"], "ok");
        assert_eq!(evidence["quota"]["windows"][0]["remainingPercent"], 55.0);
        assert_eq!(evidence["reset"]["evidence"], "measured");
        assert_eq!(evidence["updatedAt"]["evidence"], "measured");
        assert_eq!(evidence["updatedAt"]["sampledAt"], NOW);
        assert_eq!(evidence["updatedAt"]["fresh"], true);
        assert_eq!(evidence["account"]["evidence"], "measured");
        assert!(evidence["revision"].as_u64().unwrap() > revision);
    }

    #[test]
    fn duplicate_refreshes_are_refused_and_identical_or_older_samples_are_idempotent() {
        let mut book = Book::default();
        let ticket = book.begin("codex").expect("first refresh");
        assert_eq!(book.begin("codex"), None, "second concurrent refresh");
        assert_eq!(book.view_agent("codex", NOW)["refreshing"], true);
        assert!(!book.finish("codex", ticket + 1), "wrong ticket");
        assert!(book.finish("codex", ticket));
        assert_eq!(book.view_agent("codex", NOW)["refreshing"], false);
        // A stale ticket cannot clear a newer attempt.
        let first = book.begin("codex").unwrap();
        assert!(book.finish("codex", first));
        let second = book.begin("codex").unwrap();
        assert!(!book.finish("codex", first));
        assert!(book.finish("codex", second));

        let view = codex_view(9, NOW - 2, 60.0);
        assert_eq!(book.record_codex(None, &view), Applied::Recorded);
        let revision = book.view_agent("codex", NOW)["revision"].as_u64().unwrap();
        // Same sample delivered again: no revision bump, no duplicate work.
        assert_eq!(book.record_codex(None, &view), Applied::Unchanged);
        assert_eq!(book.view_agent("codex", NOW)["revision"], revision);
        // An older sample (late response) cannot replace the newer one.
        let older = codex_view(9, NOW - 20, 99.0);
        assert_eq!(book.record_codex(None, &older), Applied::Rejected);
        assert_eq!(
            book.view_agent("codex", NOW)["quota"]["windows"][0]["remainingPercent"],
            60.0
        );
        assert_eq!(book.view_agent("codex", NOW)["revision"], revision);
        // A newer sample is accepted and advances the revision.
        let newer = codex_view(9, NOW - 1, 61.0);
        assert_eq!(book.record_codex(None, &newer), Applied::Recorded);
        let after = book.view_agent("codex", NOW);
        assert_eq!(after["quota"]["windows"][0]["remainingPercent"], 61.0);
        assert!(after["revision"].as_u64().unwrap() > revision);
    }

    #[test]
    fn antigravity_unavailable_reading_empties_the_balance_but_not_the_runtime() {
        let mut book = Book::default();
        let runtime = identity("antigravity", "1.6.5", Some(&"c".repeat(64)));
        let view = agy_view(NOW - 1, 30.0, None);
        assert_eq!(
            book.record_antigravity(Some(runtime.clone()), &view),
            Applied::Recorded
        );
        assert_eq!(
            book.view_agent("antigravity", NOW)["quota"]["windows"][0]["remainingPercent"],
            30.0
        );
        let unavailable =
            json!({"status": "unavailable", "buckets": [], "detail": "额度查询失败，请稍后重试。"});
        assert_eq!(
            book.record_antigravity(None, &unavailable),
            Applied::Recorded
        );
        let evidence = book.view_agent("antigravity", NOW);
        assert_eq!(evidence["runtime"]["version"], "1.6.5");
        assert_eq!(evidence["quota"]["evidence"], "absent");
        assert!(evidence["quota"]["windows"].as_array().unwrap().is_empty());
        assert!(evidence["updatedAt"]["sampledAt"].is_null());
        // Recovered sample for the same runtime is measured again.
        let recovered = agy_view(NOW, 25.0, None);
        assert_eq!(book.record_antigravity(None, &recovered), Applied::Recorded);
        let evidence = book.view_agent("antigravity", NOW);
        assert_eq!(evidence["quota"]["evidence"], "measured");
        assert_eq!(evidence["quota"]["windows"][0]["remainingPercent"], 25.0);
        assert_eq!(evidence["updatedAt"]["fresh"], true);
    }

    #[test]
    fn disabled_windows_are_a_measured_state_without_a_fabricated_balance() {
        let mut book = Book::default();
        let view = agy_view(NOW, 30.0, None);
        let mut disabled = view.clone();
        disabled["buckets"][0] = json!({
            "group": "Gemini Models", "bucketId": "g-week", "bucketName": "每周",
            "window": "weekly", "disabled": true,
            "remainingPercent": null, "usedPercent": null
        });
        book.record_antigravity(None, &disabled);
        let evidence = book.view_agent("antigravity", NOW);
        let window = &evidence["quota"]["windows"][0];
        assert_eq!(window["disabled"], true);
        assert!(window["remainingPercent"].is_null());
        assert!(window["usedPercent"].is_null());
        assert_eq!(window["evidence"], "disabled");
        assert_eq!(evidence["quota"]["evidence"], "measured");
        assert_eq!(evidence["quota"]["status"], "ok");
    }

    #[test]
    fn standalone_view_helpers_match_the_book_without_touching_global_state() {
        let codex = codex_view(3, NOW, 10.0);
        let evidence = codex_view_evidence(None, &codex, NOW);
        assert_eq!(evidence["quota"]["evidence"], "measured");
        assert_eq!(evidence["account"]["status"], "signedIn");
        let agy = agy_view(NOW, 80.0, None);
        let evidence = antigravity_view_evidence(None, &agy, NOW);
        assert_eq!(evidence["quota"]["evidence"], "measured");
        assert_eq!(evidence["quota"]["windows"][0]["remainingPercent"], 80.0);
        assert_eq!(evidence["account"]["status"], "unknown");
    }
}
