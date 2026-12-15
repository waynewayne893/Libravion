//! Verified ingress from a unified adapter event to the M4 Persistent Goal
//! ledger.
//!
//! Ownership authority remains `crate::continuity::ledger`. This bridge only:
//! * reads the already-verified source Intent and current dispatch state;
//! * checks adapter/runtime/account plus task/stage/attempt/correlation IDs;
//! * forwards a typed observation to the existing `ledger::observe` state
//!   machine.
//!
//! It never calls claim, release, decide or checkpoint save, never creates an
//! Attempt, and never writes the ownership column itself.

use super::contract::{AdapterEvent, AdapterReceipt, CheckpointKind, CheckpointReference, CoreEventClaim};
use super::model::*;
use super::registry::AgentRegistry;
use crate::continuity::{self, checkpoint, ledger, Observation};
use rusqlite::{Connection, OptionalExtension};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CoreIngest {
    Applied { binding_after: CoreExecutionBinding },
    Archived { binding_after: CoreExecutionBinding, conflict: bool },
}

fn core_error(error: impl std::fmt::Display) -> AdapterError {
    AdapterError::CoreRejected(error.to_string())
}

fn parse_execution(value: &str) -> AdapterResult<ExecutionState> {
    match value {
        "NOT_STARTED" => Ok(ExecutionState::NotStarted),
        "RUNNING" => Ok(ExecutionState::Running),
        "SUCCEEDED" => Ok(ExecutionState::Succeeded),
        "FAILED" => Ok(ExecutionState::Failed),
        "CANCELLED" => Ok(ExecutionState::Cancelled),
        "UNKNOWN" => Ok(ExecutionState::Unknown),
        _ => Err(core_error(format!("unknown execution state {value}"))),
    }
}

fn parse_stop(value: &str) -> AdapterResult<StopState> {
    match value {
        "NOT_REQUESTED" => Ok(StopState::NotRequested),
        "CANCEL_REQUESTED" => Ok(StopState::CancelRequested),
        "STOP_CONFIRMED" => Ok(StopState::StopConfirmed),
        "STOP_UNKNOWN" => Ok(StopState::StopUnknown),
        _ => Err(core_error(format!("unknown stop state {value}"))),
    }
}

fn outcome(value: TerminalOutcome) -> continuity::Outcome {
    match value {
        TerminalOutcome::Succeeded => continuity::Outcome::Succeeded,
        TerminalOutcome::Failed => continuity::Outcome::Failed,
        TerminalOutcome::Cancelled => continuity::Outcome::Cancelled,
    }
}

fn observation(frame: &CoreEventFrame) -> Observation {
    match frame {
        CoreEventFrame::Started => Observation::Started,
        CoreEventFrame::Paused => Observation::Pause,
        CoreEventFrame::QuotaExhausted => Observation::Exhausted,
        CoreEventFrame::ScopedExhaustion { scope } => Observation::Limited(*scope),
        CoreEventFrame::Unknown => Observation::Unknown,
        CoreEventFrame::RuntimeExit => Observation::RuntimeExit,
        CoreEventFrame::LocalStop => Observation::LocalStop,
        CoreEventFrame::Terminal { outcome: value } => Observation::Terminal(outcome(*value)),
        CoreEventFrame::Reconciled { outcome: value, stop } => {
            Observation::Reconciled(
                outcome(*value),
                continuity::StopProof {
                    instance_ref: stop.instance.clone(),
                    process_tree: stop.process_tree.clone(),
                    jobs: stop.jobs.clone(),
                    child_agents: stop.child_agents.clone(),
                    remote_runs: stop.remote_runs.clone(),
                    other_writers: stop.other_writers.clone(),
                    reconciliation: stop.reconciliation.clone(),
                },
            )
        }
    }
}

fn optional_matches(expected: &Option<String>, actual: Option<&str>) -> bool {
    match expected {
        Some(value) => actual == Some(value.as_str()),
        None => true,
    }
}

pub struct CoreLink;

impl CoreLink {
    /// Read-only. Reconstructs the exact M4 execution binding from the
    /// validated source Intent and the current dispatch row.
    pub fn binding_for_dispatch(
        db: &Connection,
        dispatch: &str,
    ) -> AdapterResult<CoreExecutionBinding> {
        let intent = ledger::intent_for_dispatch(db, dispatch).map_err(core_error)?;
        let row = ledger::lookup(db, dispatch).map_err(core_error)?;
        let goal: i64 = db
            .query_row("SELECT goal FROM tasks WHERE id=?", [intent.task], |r| r.get(0))
            .map_err(core_error)?;
        let binding = CoreExecutionBinding {
            goal,
            task: intent.task,
            stage: intent.stage,
            attempt: intent.attempt,
            dispatch: intent.dispatch,
            instance: row["instance"]
                .as_str()
                .ok_or_else(|| core_error("missing instance"))?
                .to_owned(),
            epoch: row["epoch"]
                .as_i64()
                .ok_or_else(|| core_error("missing epoch"))?,
            seq: row["seq"]
                .as_i64()
                .ok_or_else(|| core_error("missing seq"))?,
        };
        binding.validate()?;
        Ok(binding)
    }

    /// Validate one adapter observation and submit it to M4's existing
    /// observation state machine. Old-instance observations are archived by
    /// M4 and reported as `Archived`; they never overwrite current facts.
    pub fn ingest(
        db: &mut Connection,
        registry: &AgentRegistry,
        event: &AdapterEvent,
    ) -> AdapterResult<CoreIngest> {
        let CoreEventClaim { binding, frame } = event
            .core_claim
            .as_ref()
            .ok_or(AdapterError::MissingCoreClaim)?;
        binding.validate()?;

        let intent = ledger::intent_for_dispatch(db, &binding.dispatch).map_err(core_error)?;
        let goal: i64 = db
            .query_row("SELECT goal FROM tasks WHERE id=?", [intent.task], |r| r.get(0))
            .map_err(core_error)?;
        if intent.dispatch != binding.dispatch
            || goal != binding.goal
            || intent.task != binding.task
            || intent.stage != binding.stage
            || intent.attempt != binding.attempt
        {
            return Err(AdapterError::IdentityMismatch(
                "adapter Core claim does not match dispatch Intent".into(),
            ));
        }

        let runtime = registry.verify_event_origin(event)?;
        if intent.agent != event.identity.agent_id.as_str()
            || intent.runtime != event.runtime_id.as_str()
            || runtime.id != event.runtime_id
        {
            return Err(AdapterError::IdentityMismatch(
                "event agent/runtime does not match dispatch Intent".into(),
            ));
        }

        let session = event.session_id.as_ref().map(|id| id.as_str());
        if !optional_matches(&intent.session, session)
            || !optional_matches(&intent.thread, event.thread_id.as_deref())
            || !optional_matches(&intent.request, event.request_id.as_deref())
            || !optional_matches(&intent.turn, event.turn_id.as_deref())
        {
            return Err(AdapterError::IdentityMismatch(
                "event session/thread/request/turn does not match dispatch Intent".into(),
            ));
        }

        let mut event_key = event.core_event_key()?;
        // A pre-v2 journal row is a replay candidate only for its original
        // runtime. Let M4 retain its normal duplicate/conflict semantics.
        let legacy = event.legacy_event_key();
        let previous: Option<String> = db
            .query_row("SELECT dispatch FROM journal WHERE event=?", [&legacy], |r| r.get(0))
            .optional()
            .map_err(core_error)?;
        if let Some(dispatch) = previous {
            let source = ledger::intent_for_dispatch(db, &dispatch).map_err(core_error)?;
            if source.runtime == intent.runtime && source.agent == intent.agent {
                event_key = legacy;
            }
        }
        let core_binding = continuity::Binding {
            dispatch: binding.dispatch.clone(),
            instance: binding.instance.clone(),
            epoch: binding.epoch,
            seq: binding.seq,
        };
        let observation = observation(frame);
        let result = ledger::observe(db, &core_binding, &event_key, observation);
        match result {
            Ok(()) => Ok(CoreIngest::Applied {
                binding_after: Self::binding_for_dispatch(db, &binding.dispatch)?,
            }),
            Err(error) => {
                let message = error.to_string();
                if message == "stale event archived" {
                    let row = ledger::lookup(db, &binding.dispatch).map_err(core_error)?;
                    Ok(CoreIngest::Archived {
                        binding_after: Self::binding_for_dispatch(db, &binding.dispatch)?,
                        conflict: row["conflict"].as_i64() == Some(1),
                    })
                } else if message.contains("duplicate") {
                    Err(AdapterError::DuplicateEvent)
                } else if message.contains("incomplete stop proof") {
                    Err(AdapterError::IncompleteStopEvidence)
                } else if message.contains("authorization") {
                    Err(AdapterError::AuthorizationDenied)
                } else {
                    Err(AdapterError::CoreRejected(message))
                }
            }
        }
    }

    /// Read-only link to the latest verified M4 checkpoint for the Dispatch.
    pub fn checkpoint_for_dispatch(
        db: &Connection,
        dispatch: &str,
    ) -> AdapterResult<Option<CheckpointReference>> {
        let row = ledger::lookup(db, dispatch).map_err(core_error)?;
        if row["checkpoint"].as_i64().unwrap_or(0) == 0 {
            return Ok(None);
        }
        let (_, digest) = checkpoint::read(db, dispatch).map_err(core_error)?;
        Ok(Some(CheckpointReference {
            digest,
            kind: CheckpointKind::Engineering,
        }))
    }

    /// Read-only adapter receipt built from the same M4 lookup exposed by the
    /// existing continuity contract, plus its verified checkpoint digest.
    pub fn receipt(db: &Connection, dispatch: &str) -> AdapterResult<AdapterReceipt> {
        let binding = Self::binding_for_dispatch(db, dispatch)?;
        let row = ledger::lookup(db, dispatch).map_err(core_error)?;
        let execution = parse_execution(
            row["execution"]
                .as_str()
                .ok_or_else(|| core_error("missing execution"))?,
        )?;
        let stop = parse_stop(
            row["stop"]
                .as_str()
                .ok_or_else(|| core_error("missing stop"))?,
        )?;
        Ok(AdapterReceipt {
            binding,
            execution,
            stop,
            checkpoint: Self::checkpoint_for_dispatch(db, dispatch)?,
            evidence_refs: Vec::new(),
        })
    }
}
