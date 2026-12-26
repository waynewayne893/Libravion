//! Lifecycle evidence primitives for the R2 lifecycle work package B-1.
//!
//! Every item here is pure, injectable and test-only. The parent declares this
//! module behind a test-only gate, so it is absent from every shipped
//! artefact and cannot influence any persisted row.
//!
//! Limits that are part of the contract:
//!
//! - Nothing outside the arguments is read. There is no persistent store
//!   access, no credential-store access, no process table enumeration, no file
//!   access, no per-process configuration read and no clock read.
//! - Nothing here produces authorisation. The empty-member observation is an
//!   observation fact and carries no value that could be read as a release
//!   decision.
//! - The completeness type is uninhabited. This module cannot produce it, so
//!   completeness cannot be forged at compile time.
//! - Attribution covers the two approved rules only: process group and
//!   ancestor chain. Rule K3 is disabled and rule K4 is not implemented.

use super::Result;

/// Identity of a process.
///
/// A bare pid is not an identity because pids are reused. The start stamp
/// makes reuse observable, so two observations of the same pid with different
/// stamps describe two different processes.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(super) struct ProcessIdentity {
    pub pid: i32,
    /// (seconds, nanoseconds) since the epoch at process start.
    pub start: (i64, i64),
}

/// One row of an injected process table.
///
/// Only the metadata dimensions approved for attribution are present. There
/// is deliberately no field for per-process configuration values, command line
/// arguments, memory, open file handles, credential material or credential
/// store state.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) struct ProcessRow {
    pub identity: ProcessIdentity,
    pub ppid: i32,
    pub pgid: i32,
    pub sid: i32,
    pub uid: u32,
}

/// The generation anchor: the root identity that was spawned and the process
/// group that was created for it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) struct Anchor {
    pub root: ProcessIdentity,
    pub pgid: i32,
}

/// An injectable source of process table snapshots.
///
/// This phase ships no real source. A real source belongs to a later
/// authorisation and must preserve the failure behaviour defined here: a
/// failed, timed out or partial enumeration is an error, never an empty row
/// list.
pub(super) trait ProcessTable {
    fn snapshot(&self) -> Result<Vec<ProcessRow>>;
}

/// The attribution rules that may be applied to a row.
///
/// `Group` is the process group rule. `Ancestry` is the ancestor chain
/// rule, resolved through the parent pid and validated with the start stamp.
/// No other rule exists and no other rule may be added here.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Attribution {
    Group,
    Ancestry,
}

/// A member of the known set, with the rules that attributed it.
#[derive(Clone, PartialEq, Eq, Debug)]
pub(super) struct KnownSetMember {
    pub identity: ProcessIdentity,
    pub attributions: Vec<Attribution>,
}

/// The result of one observation.
///
/// An unavailable enumeration is the only representation of a failed, timed
/// out, partial or otherwise uncertain observation. A failure never degrades
/// into an empty member list.
///
/// The kind lives in a private field, so no caller outside this module can
/// build an observation: the only way to obtain one is `observe`, which runs
/// an injected source. There is no reading entry point for external data
/// either.
#[derive(Clone, PartialEq, Eq, Debug)]
pub(super) struct Observation(ObservationKind);

/// The private kind of an observation.
///
/// Enum variant fields inherit the visibility of their enum, so this kind is
/// deliberately not a visible enum with visible variants. It is a private
/// type of this module, and the only construction site is `observe`.
#[derive(Clone, PartialEq, Eq, Debug)]
enum ObservationKind {
    Observed {
        members: Vec<KnownSetMember>,
        /// (seconds, nanoseconds) at which the snapshot was taken.
        at: (i64, i64),
    },
    Unavailable {
        why: &'static str,
    },
}

impl Observation {
    /// The attributable members, or `None` when the enumeration was
    /// unavailable.
    pub(super) fn members(&self) -> Option<&[KnownSetMember]> {
        match &self.0 {
            ObservationKind::Observed { members, .. } => Some(members),
            ObservationKind::Unavailable { .. } => None,
        }
    }

    /// The observation timestamp, or `None` when the enumeration was
    /// unavailable.
    pub(super) fn at(&self) -> Option<(i64, i64)> {
        match &self.0 {
            ObservationKind::Observed { at, .. } => Some(*at),
            ObservationKind::Unavailable { .. } => None,
        }
    }

    /// The reason the enumeration was unavailable, if it was.
    pub(super) fn unavailable_reason(&self) -> Option<&'static str> {
        match &self.0 {
            ObservationKind::Observed { .. } => None,
            ObservationKind::Unavailable { why } => Some(why),
        }
    }

    /// Whether the enumeration was unavailable.
    pub(super) fn is_unavailable(&self) -> bool {
        matches!(self.0, ObservationKind::Unavailable { .. })
    }
}

/// The known set was observed empty.
///
/// This is an observation fact and nothing more. The fields are private, there
/// is no method, and no field on this type can be read as a release decision.
/// The type can only be built by `members_empty`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) struct MembersEmpty {
    observed_empty_twice: bool,
    settled_ms: u64,
}

/// The known set is known to be complete.
///
/// Uninhabited on purpose. There is no constructor, no conversion, no
/// default and no raw pointer escape, so this module cannot assert
/// completeness and neither can any caller that uses it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum CompletenessEstablished {}

/// Take one observation through an injected source.
///
/// A failed enumeration becomes `Unavailable`, never an empty member list.
pub(super) fn observe(table: &dyn ProcessTable, anchor: &Anchor, at: (i64, i64)) -> Observation {
    match table.snapshot() {
        Ok(rows) => Observation(ObservationKind::Observed {
            members: attribute(anchor, &rows),
            at,
        }),
        Err(_) => Observation(ObservationKind::Unavailable {
            why: "process table snapshot unavailable",
        }),
    }
}

/// Attribute rows to the known set of one generation.
///
/// Pure: the same anchor and the same rows always produce the same members
/// in the same order. Membership is the union of the approved rules.
pub(super) fn attribute(anchor: &Anchor, rows: &[ProcessRow]) -> Vec<KnownSetMember> {
    let mut members = Vec::new();
    for row in rows {
        let mut attributions = Vec::new();
        if row.pgid == anchor.pgid {
            attributions.push(Attribution::Group);
        }
        if ancestry_reaches(anchor, rows, row) {
            attributions.push(Attribution::Ancestry);
        }
        if !attributions.is_empty() {
            members.push(KnownSetMember {
                identity: row.identity,
                attributions,
            });
        }
    }
    members
}

/// Resolve the ancestor chain of one row up to the anchor root.
///
/// The chain is resolved through the parent pid and validated with the start
/// stamp: a parent cannot start after its child, so a reused pid breaks the
/// chain instead of extending it. A chain that leaves the snapshot, for
/// example because the row was reparented away, is not attributable.
fn ancestry_reaches(anchor: &Anchor, rows: &[ProcessRow], row: &ProcessRow) -> bool {
    let mut current = *row;
    let mut steps = 0usize;
    loop {
        steps += 1;
        if steps > rows.len() + 1 {
            return false;
        }
        if current.ppid <= 0 {
            return false;
        }
        let Some(parent) = rows.iter().find(|r| r.identity.pid == current.ppid) else {
            return false;
        };
        if parent.identity.start > current.identity.start {
            return false;
        }
        if parent.identity == anchor.root {
            return true;
        }
        current = *parent;
    }
}

/// Decide whether the known set was observed empty.
///
/// Requires two successful observations, both without attributable members,
/// separated by at least `settle_ms`. A missing, uncertain or premature
/// observation yields no result at all.
///
/// A process that starts and disappears strictly between the two samples is
/// not observable by this protocol. That limit is inherent to a two sample
/// design and is the reason an empty member set never implies a complete
/// process tree.
pub(super) fn members_empty(
    first: &Observation,
    second: &Observation,
    settle_ms: u64,
) -> Option<MembersEmpty> {
    let (first_members, first_at, second_members, second_at) = match (&first.0, &second.0) {
        (
            ObservationKind::Observed {
                members: first_members,
                at: first_at,
            },
            ObservationKind::Observed {
                members: second_members,
                at: second_at,
            },
        ) => (first_members, first_at, second_members, second_at),
        _ => return None,
    };
    if !first_members.is_empty() || !second_members.is_empty() {
        return None;
    }
    // The settle threshold is compared as an unsigned duration. It is never
    // cast into a signed type, so a threshold beyond the signed range cannot
    // wrap into a negative duration and bypass the check.
    let elapsed = elapsed_ms(*first_at, *second_at)?;
    if elapsed < settle_ms {
        return None;
    }
    Some(MembersEmpty {
        observed_empty_twice: true,
        settled_ms: settle_ms,
    })
}

/// Milliseconds between two stamps, or no result when the order is inverted.
///
/// The result is an unsigned duration. An inverted or negative interval
/// yields no result rather than a wrapped value.
fn elapsed_ms(first: (i64, i64), second: (i64, i64)) -> Option<u64> {
    let seconds = second.0.checked_sub(first.0)?;
    let nanos = second.1.checked_sub(first.1)?;
    let total = seconds.checked_mul(1_000_000_000)?.checked_add(nanos)?;
    u64::try_from(total.div_euclid(1_000_000)).ok()
}
