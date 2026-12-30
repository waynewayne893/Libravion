//! The pure close decision.
//!
//! This module turns trusted internal evidence into a **candidate** migration
//! intent. It is pure: no IO, no clock, no randomness, no global state, and
//! the same evidence always yields the same intent.
//!
//! The intent is not a state. The commit layer decides the final state from
//! the actual transaction and its affected row count, never from here.
//!
//! The decision deliberately accepts **no** member set and **no** completeness
//! proof. An E4 member set stays an observation fact and an E5 completeness
//! proof stays uninhabited, so neither can be mistaken for the other and
//! neither can be used to claim that a complete process tree exited. The
//! descendant value produced here is a candidate that the commit layer may
//! only commit together with a lease transition that actually landed.

/// The exit status of the direct child process.
#[derive(Clone, PartialEq, Eq, Debug)]
pub(super) enum RootStatus {
    /// The direct child exited with code zero.
    ExitedZero,
    /// The direct child exited with another code, or was signalled. The
    /// original text is preserved so the persisted value does not change.
    Other(String),
    /// The exit was not confirmed.
    Unknown,
}

impl RootStatus {
    /// Build the status from its persisted text form. Anything that is not a
    /// recognised form stays unknown rather than being guessed.
    pub(super) fn from_code(code: &str) -> Self {
        match code {
            "WAIT:0" => RootStatus::ExitedZero,
            "UNKNOWN" => RootStatus::Unknown,
            other => RootStatus::Other(other.to_owned()),
        }
    }

    /// The persisted text form.
    pub(super) fn as_str(&self) -> &str {
        match self {
            RootStatus::ExitedZero => "WAIT:0",
            RootStatus::Other(other) => other,
            RootStatus::Unknown => "UNKNOWN",
        }
    }
}

/// The process group observation.
#[derive(Clone, PartialEq, Eq, Debug)]
pub(super) enum GroupState {
    Anchored,
    EmptyObserved,
    KnownResidual,
    Unknown,
}

impl GroupState {
    /// Build the group state from its persisted text form.
    pub(super) fn from_code(code: &str) -> Self {
        match code {
            "ANCHORED" => GroupState::Anchored,
            "EMPTY_OBSERVED" => GroupState::EmptyObserved,
            "KNOWN_RESIDUAL" => GroupState::KnownResidual,
            _ => GroupState::Unknown,
        }
    }

    /// The persisted text form.
    pub(super) fn as_str(&self) -> &str {
        match self {
            GroupState::Anchored => "ANCHORED",
            GroupState::EmptyObserved => "EMPTY_OBSERVED",
            GroupState::KnownResidual => "KNOWN_RESIDUAL",
            GroupState::Unknown => "UNKNOWN",
        }
    }
}

/// The descendant evidence carried by the runtime row.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum DescendantState {
    Unknown,
    KnownResidual,
    KnownSetExited,
}

impl DescendantState {
    /// The persisted text form.
    pub(super) fn as_str(&self) -> &'static str {
        match self {
            DescendantState::Unknown => "UNKNOWN",
            DescendantState::KnownResidual => "KNOWN_RESIDUAL",
            DescendantState::KnownSetExited => "KNOWN_SET_EXITED",
        }
    }
}

/// The quarantine reason. The variants keep the existing priority order.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum CloseReason {
    Identity,
    UnexpectedActivity,
    HelperScopeUnconfirmed,
    PipesUnknown,
    ExitUncertain,
}

impl CloseReason {
    /// The persisted text form.
    pub(super) fn as_str(&self) -> &'static str {
        match self {
            CloseReason::Identity => "IDENTITY",
            CloseReason::UnexpectedActivity => "UNEXPECTED_ACTIVITY",
            CloseReason::HelperScopeUnconfirmed => "HELPER_SCOPE_UNCONFIRMED",
            CloseReason::PipesUnknown => "PIPES_UNKNOWN",
            CloseReason::ExitUncertain => "EXIT_UNCERTAIN",
        }
    }
}

/// The lease the commit layer should attempt.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum LeaseTarget {
    /// The quiesced lease. Only a transition that affected exactly one row
    /// may commit the candidate descendant value.
    Quiesced,
    /// The quarantined lease.
    Quarantined,
}

/// The trusted internal evidence the close decision is based on.
///
/// Every field is produced inside this process. No field is read from a
/// caller supplied document, a diagnostic log or a receipt file.
#[derive(Clone, PartialEq, Eq, Debug)]
pub(super) struct CloseEvidence {
    /// The peer is the official provider, which is not admitted. The
    /// decision never proposes a release for it.
    pub official: bool,
    /// The reviewed positive statement that the peer has no helper branches.
    pub helpers_cleared: bool,
    /// The direct child was still live at the observation point.
    pub child_live: bool,
    /// The close observation confirmed the exit of the direct child.
    pub exit_confirmed: bool,
    /// The identity re-check taken before the close observation passed.
    pub identity_ok: bool,
    /// The identity re-check taken after the close observation passed.
    pub identity_recheck_ok: bool,
    /// An unapproved activity notification was observed.
    pub anomaly: bool,
    /// The peer had to be killed.
    pub forced: bool,
    /// The stdout and stderr pipes are both drained.
    pub drained: bool,
    /// The process group observation.
    pub group: GroupState,
    /// The exit status of the direct child.
    pub root: RootStatus,
}

/// The candidate migration intent.
///
/// An intent, not a state. The commit layer may only commit the candidate
/// descendant value when the intended lease transition affected exactly one
/// row. Otherwise it commits the fallback value, which is never
/// `KNOWN_SET_EXITED`.
#[derive(Clone, PartialEq, Eq, Debug)]
pub(super) struct CloseIntent {
    /// The lease the commit layer should attempt.
    pub target: LeaseTarget,
    /// The root status to persist.
    pub root: RootStatus,
    /// The group observation to persist.
    pub group: GroupState,
    /// The descendant value to commit when the transition lands.
    pub descendants: DescendantState,
    /// The descendant value to commit when the transition does not land.
    pub fallback_descendants: DescendantState,
    /// Whether the pipes are drained.
    pub pipes: bool,
    /// The quarantine reason to apply when the transition does not land.
    pub reason: CloseReason,
}

/// Whether a lease transition may be treated as landed.
///
/// Only an exact single affected row counts. Zero rows and multiple rows
/// both mean the transition did not happen, so the candidate descendant
/// value must not be committed with it.
pub(super) fn transition_landed(affected: usize) -> bool {
    affected == 1
}

/// Decide the close transition from trusted internal evidence.
///
/// Pure. The same evidence always yields the same intent.
pub(super) fn decide_close(evidence: &CloseEvidence) -> CloseIntent {
    let residual = evidence.group == GroupState::KnownResidual;
    let clear = !evidence.official
        && evidence.helpers_cleared
        && evidence.child_live
        && evidence.exit_confirmed
        && evidence.identity_ok
        && evidence.identity_recheck_ok
        && !evidence.anomaly
        && !evidence.forced
        && evidence.drained
        && evidence.root == RootStatus::ExitedZero
        && evidence.group == GroupState::EmptyObserved;
    let descendants = if residual {
        DescendantState::KnownResidual
    } else if clear {
        DescendantState::KnownSetExited
    } else {
        DescendantState::Unknown
    };
    let reason = if !evidence.identity_ok {
        CloseReason::Identity
    } else if evidence.anomaly {
        CloseReason::UnexpectedActivity
    } else if !evidence.helpers_cleared {
        CloseReason::HelperScopeUnconfirmed
    } else if !evidence.drained {
        CloseReason::PipesUnknown
    } else {
        CloseReason::ExitUncertain
    };
    CloseIntent {
        target: if clear {
            LeaseTarget::Quiesced
        } else {
            LeaseTarget::Quarantined
        },
        root: evidence.root.clone(),
        group: evidence.group.clone(),
        descendants,
        fallback_descendants: if clear {
            DescendantState::Unknown
        } else {
            descendants
        },
        pipes: evidence.drained,
        reason,
    }
}