//! S01-WS02 frozen event/state contract (contract version 1).
//!
//! The machine-readable twin is `apps/desktop/src/contracts/s01-ws02-contract.json`.
//! TypeScript definitions and classifiers live in `apps/desktop/src/stateContract.ts`.
//! Both test suites compare against that shared JSON. The JSON is embedded at
//! compile time so an accidental drift is a build/test failure, not a runtime
//! surprise. Existing RuntimeEvent v1 envelope fields and Preview snapshot
//! strings are preserved; this module adds classification and closed state
//! vocabulary, it does not change persistence serialization.

#![allow(dead_code)] // frozen public vocabulary; consumed by tests and downstream T5/T6/T7

pub const CONTRACT_ID: &str = "libravion.s01-ws02.event-state";
pub const CONTRACT_VERSION: u32 = 1;
pub const RUNTIME_EVENT_VERSION: u32 = 1;
pub const CONTRACT_JSON: &str = include_str!("../../src/contracts/s01-ws02-contract.json");

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RuntimeEventClass {
    Runtime,
    Session,
    Turn,
    Output,
    Approval,
    Tool,
    Engineering,
    Cancel,
    Stop,
    Process,
    Unknown,
}

impl RuntimeEventClass {
    pub const ALL: [Self; 11] = [
        Self::Runtime, Self::Session, Self::Turn, Self::Output, Self::Approval,
        Self::Tool, Self::Engineering, Self::Cancel, Self::Stop, Self::Process,
        Self::Unknown,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Runtime => "runtime",
            Self::Session => "session",
            Self::Turn => "turn",
            Self::Output => "output",
            Self::Approval => "approval",
            Self::Tool => "tool",
            Self::Engineering => "engineering",
            Self::Cancel => "cancel",
            Self::Stop => "stop",
            Self::Process => "process",
            Self::Unknown => "unknown",
        }
    }
}

/// Closed classification of all established RuntimeEvent v1 kinds. A kind not
/// in this table is explicitly `Unknown` (never guessed into a terminal class).
pub fn classify_runtime_event(kind: &str) -> RuntimeEventClass {
    match kind {
        "runtime.connecting"
        | "connection.failed"
        | "connection.initialized"
        | "initialization.failed"
        | "runtime.ready"
        | "runtime.closing"
        | "runtime.disconnected" => RuntimeEventClass::Runtime,
        "session.checking"
        | "account.checked"
        | "resource.checked"
        | "models.checked"
        | "thread.started"
        | "thread.resumed"
        | "reconciliation.started"
        | "reconciliation.completed"
        | "reconciliation.blocked" => RuntimeEventClass::Session,
        "request.rejected"
        | "turn.started"
        | "turn.completed"
        | "turn.failed"
        | "turn.unknown"
        | "turn.terminated" => RuntimeEventClass::Turn,
        "text.delta" | "provider.activity" => RuntimeEventClass::Output,
        "approval.requested" | "approval.resolved" => RuntimeEventClass::Approval,
        "tool.started" | "tool.ended" => RuntimeEventClass::Tool,
        "engineering.requested" | "file.read" | "evidence.linked" => RuntimeEventClass::Engineering,
        "cancel.requested"
        | "cancel.deferred"
        | "cancel.sent"
        | "cancel.rejected"
        | "cancel.timeout"
        | "cancel.acknowledged" => RuntimeEventClass::Cancel,
        "stop.confirmed" | "stop.unknown" => RuntimeEventClass::Stop,
        "process.started" | "process.exit" | "process.unknown" => RuntimeEventClass::Process,
        _ => RuntimeEventClass::Unknown,
    }
}

pub const RUNTIME_TURN_START_KINDS: [&str; 6] = [
    "session.checking", "thread.started", "thread.resumed", "turn.started",
    "reconciliation.started", "request.rejected",
];
pub const RUNTIME_TURN_PROGRESS_KINDS: [&str; 2] = ["text.delta", "provider.activity"];
pub const RUNTIME_TURN_NATIVE_TERMINAL_KINDS: [&str; 1] = ["turn.terminated"];
pub const RUNTIME_TURN_NATIVE_FAILURE_KINDS: [&str; 1] = ["turn.failed"];
pub const RUNTIME_TURN_SETTLEMENT_KINDS: [&str; 5] = [
    "turn.completed", "turn.unknown", "request.rejected",
    "reconciliation.completed", "reconciliation.blocked",
];

#[allow(dead_code)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RuntimeTurnStatus {
    Idle,
    Checking,
    Running,
    Completed,
    Failed,
    Unknown,
    Rejected,
    Reconciling,
    Reconciled,
    ReconciliationBlocked,
}

impl RuntimeTurnStatus {
    pub const ALL: [Self; 10] = [
        Self::Idle, Self::Checking, Self::Running, Self::Completed, Self::Failed,
        Self::Unknown, Self::Rejected, Self::Reconciling, Self::Reconciled,
        Self::ReconciliationBlocked,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Checking => "checking",
            Self::Running => "running",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Unknown => "unknown",
            Self::Rejected => "rejected",
            Self::Reconciling => "reconciling",
            Self::Reconciled => "reconciled",
            Self::ReconciliationBlocked => "reconciliation_blocked",
        }
    }

    pub fn is_terminal(self) -> bool {
        matches!(
            self,
            Self::Completed | Self::Failed | Self::Unknown | Self::Rejected
                | Self::Reconciled | Self::ReconciliationBlocked
        )
    }
}

#[allow(dead_code)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ActivityStage {
    Submitting,
    Checking,
    Registered,
    Replying,
    Saving,
    Cancelling,
    Cancelled,
    Completed,
    Incomplete,
    Failed,
    NotSent,
    Unknown,
    Reconciling,
    Reconciled,
}

impl ActivityStage {
    pub const ALL: [Self; 14] = [
        Self::Submitting, Self::Checking, Self::Registered, Self::Replying,
        Self::Saving, Self::Cancelling, Self::Cancelled, Self::Completed,
        Self::Incomplete, Self::Failed, Self::NotSent, Self::Unknown,
        Self::Reconciling, Self::Reconciled,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Submitting => "submitting",
            Self::Checking => "checking",
            Self::Registered => "registered",
            Self::Replying => "replying",
            Self::Saving => "saving",
            Self::Cancelling => "cancelling",
            Self::Cancelled => "cancelled",
            Self::Completed => "completed",
            Self::Incomplete => "incomplete",
            Self::Failed => "failed",
            Self::NotSent => "notSent",
            Self::Unknown => "unknown",
            Self::Reconciling => "reconciling",
            Self::Reconciled => "reconciled",
        }
    }

    pub fn is_active(self) -> bool {
        !matches!(
            self,
            Self::Cancelled | Self::Completed | Self::Incomplete | Self::Failed
                | Self::NotSent | Self::Unknown | Self::Reconciled
        )
    }
}

pub const CONNECTION_PHASES: [&str; 13] = [
    "disconnected", "connecting", "initializing", "ready", "running", "reconciling",
    "closing", "failed", "exited_user", "exited_idle", "exited_cancel",
    "exited_abnormal", "process_unknown",
];
pub const SESSION_STATUSES: [&str; 4] = ["running", "needs_human", "idle", "error"];

/// Closed Preview turn-state vocabulary. Unknown persisted strings are not
/// silently accepted as success or idle; callers must treat them as attention.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PreviewTurnState {
    Pending,
    Unknown,
    NotSent,
    Completed,
}

impl PreviewTurnState {
    pub const ALL: [Self; 4] = [Self::Pending, Self::Unknown, Self::NotSent, Self::Completed];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Unknown => "unknown",
            Self::NotSent => "notSent",
            Self::Completed => "completed",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|state| state.as_str() == raw)
    }

    /// `reconciled` only unlocks a valid pending/unknown turn. Completed and
    /// notSent never lock. Unrecognized state is always fail-closed.
    pub fn locks_session(raw: &str, reconciled: bool) -> bool {
        match Self::parse(raw) {
            Some(Self::Completed | Self::NotSent) => false,
            Some(Self::Pending | Self::Unknown) => !reconciled,
            None => true,
        }
    }
}

pub const PREVIEW_BUSINESS_RESULTS: [&str; 5] = ["text", "empty", "truncated", "refused", "cancelled"];
pub const PREVIEW_STREAM_KINDS: [&str; 8] = [
    "registered", "delta", "usage", "terminal", "committed", "cancelRegistered",
    "unknown", "notSent",
];
pub const PREVIEW_STREAM_PROGRESS_KINDS: [&str; 4] = [
    "registered", "delta", "usage", "cancelRegistered",
];
pub const PREVIEW_STREAM_NATIVE_TERMINAL_KINDS: [&str; 1] = ["terminal"];
pub const PREVIEW_STREAM_SETTLEMENT_KINDS: [&str; 3] = ["committed", "unknown", "notSent"];

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;
    use std::collections::BTreeSet;

    fn contract() -> Value {
        serde_json::from_str(CONTRACT_JSON).expect("shared contract JSON must parse")
    }

    fn string_set(values: &[&str]) -> BTreeSet<String> {
        values.iter().map(|value| (*value).to_owned()).collect()
    }

    #[test]
    fn contract_metadata_and_runtime_event_classification_match_shared_json() {
        let contract = contract();
        assert_eq!(contract["contract"], CONTRACT_ID);
        assert_eq!(contract["version"].as_u64(), Some(u64::from(CONTRACT_VERSION)));
        assert_eq!(contract["runtime_event_version"].as_u64(), Some(u64::from(RUNTIME_EVENT_VERSION)));
        let classes = contract["runtime_event_classes"]
            .as_object()
            .expect("runtime_event_classes object");
        assert_eq!(classes.len(), 42, "all established RuntimeEvent v1 kinds are classified");
        for (kind, class) in classes {
            let actual = classify_runtime_event(kind);
            assert_ne!(actual, RuntimeEventClass::Unknown, "unclassified known kind: {kind}");
            assert_eq!(actual.as_str(), class.as_str().unwrap(), "classification drift for {kind}");
        }
        assert_eq!(classify_runtime_event("not.a.real.kind"), RuntimeEventClass::Unknown);
        let all_classes: BTreeSet<String> = RuntimeEventClass::ALL
            .iter()
            .map(|class| class.as_str().to_owned())
            .collect();
        let used_classes: BTreeSet<String> = classes
            .values()
            .map(|class| class.as_str().unwrap().to_owned())
            .collect();
        assert_eq!(used_classes, all_classes.into_iter().filter(|c| c != "unknown").collect());
    }

    #[test]
    fn runtime_turn_policy_lists_match_shared_json() {
        let contract = contract();
        let groups = &contract["runtime_turn_events"];
        assert_eq!(
            string_set(&RUNTIME_TURN_START_KINDS),
            groups["start_or_reset"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_owned()).collect()
        );
        assert_eq!(
            string_set(&RUNTIME_TURN_PROGRESS_KINDS),
            groups["progress"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_owned()).collect()
        );
        assert_eq!(
            string_set(&RUNTIME_TURN_NATIVE_TERMINAL_KINDS),
            groups["native_terminal_evidence"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_owned()).collect()
        );
        assert_eq!(
            string_set(&RUNTIME_TURN_NATIVE_FAILURE_KINDS),
            groups["native_failure"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_owned()).collect()
        );
        assert_eq!(
            string_set(&RUNTIME_TURN_SETTLEMENT_KINDS),
            groups["settlement"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_owned()).collect()
        );
    }

    #[test]
    fn runtime_state_vocabularies_match_shared_json() {
        let contract = contract();
        let states = &contract["runtime_states"];
        let expect = |key: &str| -> BTreeSet<String> {
            states[key].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_owned()).collect()
        };
        assert_eq!(string_set(&CONNECTION_PHASES), expect("connection_phases"));
        let turn_statuses: BTreeSet<String> = RuntimeTurnStatus::ALL
            .iter().map(|s| s.as_str().to_owned()).collect();
        assert_eq!(turn_statuses, expect("turn_statuses"));
        let terminal: BTreeSet<String> = RuntimeTurnStatus::ALL
            .iter().filter(|s| s.is_terminal()).map(|s| s.as_str().to_owned()).collect();
        assert_eq!(terminal, expect("terminal_turn_statuses"));
        let stages: BTreeSet<String> = ActivityStage::ALL.iter().map(|s| s.as_str().to_owned()).collect();
        assert_eq!(stages, expect("activity_stages"));
        let terminal_stages: BTreeSet<String> = ActivityStage::ALL
            .iter().filter(|s| !s.is_active()).map(|s| s.as_str().to_owned()).collect();
        assert_eq!(terminal_stages, expect("terminal_activity_stages"));
        assert_eq!(string_set(&SESSION_STATUSES), expect("session_statuses"));
    }

    #[test]
    fn preview_state_vocabulary_and_fail_closed_lock_match_shared_json() {
        let contract = contract();
        let preview = &contract["preview_states"];
        let expect = |key: &str| -> BTreeSet<String> {
            preview[key].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_owned()).collect()
        };
        let turn_states: BTreeSet<String> = PreviewTurnState::ALL
            .iter().map(|s| s.as_str().to_owned()).collect();
        assert_eq!(turn_states, expect("turn_states"));
        assert_eq!(
            string_set(&PREVIEW_BUSINESS_RESULTS),
            expect("business_results")
        );
        assert_eq!(string_set(&PREVIEW_STREAM_KINDS), expect("stream_kinds"));
        assert_eq!(string_set(&PREVIEW_STREAM_PROGRESS_KINDS), expect("stream_progress_kinds"));
        assert_eq!(
            string_set(&PREVIEW_STREAM_NATIVE_TERMINAL_KINDS),
            expect("stream_native_terminal_kinds")
        );
        assert_eq!(string_set(&PREVIEW_STREAM_SETTLEMENT_KINDS), expect("stream_settlement_kinds"));
        for state in PreviewTurnState::ALL {
            assert_eq!(PreviewTurnState::parse(state.as_str()), Some(state));
        }
        assert_eq!(PreviewTurnState::parse("garbled"), None);
        assert!(PreviewTurnState::locks_session("pending", false));
        assert!(PreviewTurnState::locks_session("unknown", false));
        assert!(!PreviewTurnState::locks_session("pending", true));
        assert!(!PreviewTurnState::locks_session("completed", false));
        assert!(!PreviewTurnState::locks_session("notSent", false));
        assert!(PreviewTurnState::locks_session("garbled", false));
        assert!(PreviewTurnState::locks_session("garbled", true));
    }

    #[test]
    fn runtime_event_emitter_uses_contract_version() {
        use std::sync::{Arc, Mutex};
        let sink = Arc::new(Mutex::new(Vec::<Value>::new()));
        let output = sink.clone();
        let mut events = crate::events::Events::new("rt-contract".into(), move |value| {
            output.lock().unwrap().push(value);
        });
        events.emit("turn.started");
        let captured = sink.lock().unwrap().clone();
        let value = captured.first().expect("one emitted event");
        assert_eq!(value["version"].as_u64(), Some(u64::from(RUNTIME_EVENT_VERSION)));
        assert_eq!(value["kind"], "turn.started");
        assert_eq!(value["runtimeId"], "rt-contract");
    }
}
