//! Process-wide provider start counters and the unified no-provider GUI test switch.
//!
//! The switch is an operator/CI environment variable read by the Rust host only
//! (never a WebView request field): `LIBRAVION_GUI_NO_PROVIDER=1` disables all
//! automatic provider initialization and refuses any Codex / ACP provider start
//! so an isolated GUI smoke can prove zero provider starts for Codex, DSH, AGY.

use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};

static CODEX_STARTS: AtomicU64 = AtomicU64::new(0);
static DSH_STARTS: AtomicU64 = AtomicU64::new(0);
static AGY_STARTS: AtomicU64 = AtomicU64::new(0);
static AGY_USAGE_STARTS: AtomicU64 = AtomicU64::new(0);
static MINIMAX_STARTS: AtomicU64 = AtomicU64::new(0);
static GROK_BUILD_STARTS: AtomicU64 = AtomicU64::new(0);
static CURSOR_STARTS: AtomicU64 = AtomicU64::new(0);
static AUTH_FLOW_STARTS: AtomicU64 = AtomicU64::new(0);

pub fn no_provider_mode_from(value: Option<&str>) -> bool {
    matches!(value.map(str::trim), Some("1") | Some("true") | Some("TRUE") | Some("yes") | Some("YES"))
}

pub fn no_provider_mode() -> bool {
    no_provider_mode_from(std::env::var("LIBRAVION_GUI_NO_PROVIDER").ok().as_deref())
}

pub fn start_counts() -> Value {
    json!({
        "codex": CODEX_STARTS.load(Ordering::SeqCst),
        "dsh": DSH_STARTS.load(Ordering::SeqCst),
        "antigravity": AGY_STARTS.load(Ordering::SeqCst),
        "agyUsage": AGY_USAGE_STARTS.load(Ordering::SeqCst),
        "minimaxCode": MINIMAX_STARTS.load(Ordering::SeqCst),
        "grokBuild": GROK_BUILD_STARTS.load(Ordering::SeqCst),
        "cursorAgent": CURSOR_STARTS.load(Ordering::SeqCst),
        "authFlow": AUTH_FLOW_STARTS.load(Ordering::SeqCst),
    })
}

/// Counts attempted `agy usage --json` launches (a CLI start, not a chat turn).
#[cfg(test)]
pub fn agy_usage_starts() -> u64 {
    AGY_USAGE_STARTS.load(Ordering::SeqCst)
}

/// The usage gate returns before any CLI spawn, so this counter stays at zero.
#[allow(dead_code)]
pub fn note_agy_usage_start() {
    AGY_USAGE_STARTS.fetch_add(1, Ordering::SeqCst);
}

pub fn note_codex_start() {
    CODEX_STARTS.fetch_add(1, Ordering::SeqCst);
}

pub fn note_auth_flow_start() {
    AUTH_FLOW_STARTS.fetch_add(1, Ordering::SeqCst);
}

pub fn note_preview_start(agent: &str) {
    match agent {
        "dsh" => { DSH_STARTS.fetch_add(1, Ordering::SeqCst); }
        "antigravity" => { AGY_STARTS.fetch_add(1, Ordering::SeqCst); }
        "minimax-code" => { MINIMAX_STARTS.fetch_add(1, Ordering::SeqCst); }
        "grok-build" => { GROK_BUILD_STARTS.fetch_add(1, Ordering::SeqCst); }
        "cursor-agent" => { CURSOR_STARTS.fetch_add(1, Ordering::SeqCst); }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_provider_switch_parses_only_explicit_truthy_values() {
        for yes in ["1", "true", "TRUE", "yes", "YES", " 1 "] {
            assert!(no_provider_mode_from(Some(yes)), "{yes}");
        }
        for no in [None, Some(""), Some("0"), Some("false"), Some("off")] {
            assert!(!no_provider_mode_from(no), "{no:?}");
        }
        let starts = start_counts();
        assert!(starts["codex"].is_number());
        assert!(starts["dsh"].is_number());
        assert!(starts["antigravity"].is_number());
    }
}
