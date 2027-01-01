//! Local observations of native identities. These rows cannot authorize a send.
//! Existing v14 attempts without an observation keep their identity unknown.
use super::{hash, model::*, validation, Send, Target, CHANGED};
use crate::{provider_driver::Provider, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

const TABLE: &str = "workflow_execution_v1";
const INIT: &str = "CREATE TABLE IF NOT EXISTS workflow_execution_v1(
    request TEXT PRIMARY KEY,
    flow INTEGER NOT NULL,
    node TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    runtime TEXT NOT NULL,
    model TEXT NOT NULL,
    effort TEXT,
    epoch INTEGER CHECK(epoch BETWEEN 0 AND 9007199254740991),
    progress INTEGER NOT NULL DEFAULT 0 CHECK(progress IN (0,1)),
    FOREIGN KEY(flow,node,attempt) REFERENCES workflow_attempts(flow,node,attempt) ON DELETE CASCADE
) STRICT, WITHOUT ROWID";

impl Destination {
    // The registration event and the in-process ticket refer to the same
    // destination. Neither replaces the native preview or permission checks.
    pub(super) fn scope(&self, attempt: &Target<'_>) -> Result<String> {
        hash((
            "destination/v1",
            attempt,
            &self.runtime_id,
            self.catalog_epoch,
            &self.model,
            &self.effort,
        ))
    }

    pub(super) fn validate(&self, agent: Provider) -> Result<()> {
        validation::text(&self.runtime_id, 256, false)?;
        validation::text(&self.model, 512, false)?;
        if let Some(effort) = &self.effort {
            validation::text(effort, 128, false)?;
            if agent == Provider::Codex && effort.trim() != effort {
                return Err(CHANGED.into());
            }
        }
        if (agent == Provider::Codex) != self.catalog_epoch.is_some()
            || self
                .catalog_epoch
                .is_some_and(|e| e > 9_007_199_254_740_991)
        {
            return Err(CHANGED.into());
        }
        Ok(())
    }
}

pub(super) fn register(db: &Connection, turn: &Send<'_>) -> Result<()> {
    let d = &turn.destination;
    d.validate(turn.agent)?;
    if turn.agent == Provider::Codex
        && hash((
            &d.runtime_id,
            d.catalog_epoch.ok_or(CHANGED)?,
            &d.model,
            &d.effort,
        ))? != turn.stamp
    {
        return Err(CHANGED.into());
    }
    db.execute_batch(INIT)?;
    if db.execute(
        "INSERT INTO workflow_execution_v1(request,runtime,model,effort,epoch,flow,node,attempt)
         SELECT request,?2,?3,?4,?5,flow,node,attempt FROM workflow_attempts WHERE request=?1",
        params![
            turn.request,
            d.runtime_id,
            d.model,
            d.effort,
            d.catalog_epoch
        ],
    )? != 1
    {
        return Err(CHANGED.into());
    }
    Ok(())
}

// The ACP writer can own bytes without a reply. Only the first observed
// stream update is evidence of execution. Never emit a synthetic completion.
pub(super) fn progress(db: &Connection, ticket: &super::dispatch::Ticket) -> Result<()> {
    if db.execute(
        "UPDATE workflow_execution_v1 SET progress=1 WHERE request=?1 AND epoch IS NULL
         AND EXISTS(SELECT 1 FROM workflow_attempts WHERE request=?1 AND project=?2 AND flow=?3
                    AND outcome='running' AND settled IS NULL)",
        params![ticket.request, ticket.project, ticket.flow],
    )? != 1
    {
        return Err(CHANGED.into());
    }
    Ok(())
}

pub(super) struct Observation {
    pub index: usize,
    pub phase: &'static str,
    pub scope: String,
    pub value: Value,
}

struct Registration {
    target: Destination,
    scope: String,
    settled: Option<i64>,
    progress: bool,
}

impl Target<'_> {
    // Legacy attempts have no destination decision. They still need their
    // original native proof. A new attempt must never fall back to that path
    // because its observation disappeared or changed after a restart.
    fn registration(&self, db: &Connection) -> Result<Option<Registration>> {
        let expected = db
            .prepare_cached(
                "SELECT json_extract(event,'$.decisionScope') FROM workflow_events
             WHERE flow=? AND json_extract(event,'$.requestId')=?
             AND json_extract(event,'$.state')='running' ORDER BY seq LIMIT 1",
            )?
            .query_row(params![self.flow, self.request], |r| {
                r.get::<_, Option<String>>(0)
            })
            .optional()?
            .flatten();
        let row = if db.table_exists(None, TABLE)? {
            let mut query = db.prepare_cached(
                "SELECT x.runtime,x.model,x.effort,x.epoch,a.settled,
                 CASE WHEN a.agent='codex' THEN length(trim(coalesce(t.native_id,'')))>0 ELSE x.progress END,
                 x.flow=a.flow AND x.node=a.node AND x.attempt=a.attempt
                 AND (a.turn_id IS NULL OR (a.agent='codex'
                   AND cast(t.session AS TEXT)=a.session AND t.runtime_id IS x.runtime
                   AND t.model IS x.model AND t.requested_effort IS x.effort))
                 FROM workflow_execution_v1 x JOIN workflow_attempts a ON a.request=x.request
                 LEFT JOIN turns t ON t.id=a.turn_id AND t.request_id=a.request
                 WHERE a.flow=? AND a.project=? AND a.node=? AND a.attempt=?
                   AND a.request=? AND a.session=? AND a.agent=?",
            )?;
            query
                .query_row(
                    params![
                        self.flow,
                        self.project,
                        self.node,
                        self.attempt,
                        self.request,
                        self.session,
                        json!(self.agent).as_str()
                    ],
                    |r| {
                        Ok((
                            Destination {
                                runtime_id: r.get(0)?,
                                model: r.get(1)?,
                                effort: r.get(2)?,
                                catalog_epoch: r.get(3)?,
                            },
                            r.get::<_, Option<i64>>(4)?,
                            r.get::<_, bool>(5)?,
                            r.get::<_, bool>(6)?,
                        ))
                    },
                )
                .optional()?
        } else {
            None
        };
        let Some((target, settled, progress, bound)) = row else {
            if expected.is_some() {
                return Err(CHANGED.into());
            }
            return Ok(None);
        };
        target.validate(self.agent)?;
        let scope = target.scope(self)?;
        if !bound
            || expected.is_some_and(|v| v != scope)
            || !(0..=9_007_199_254_740_991).contains(&self.started)
            || settled.is_some_and(|at| !(self.started..=9_007_199_254_740_991).contains(&at))
            || (self.agent != Provider::Codex
                && self.request.rsplit_once('-').map(|(r, _)| r)
                    != Some(target.runtime_id.as_str()))
        {
            return Err(CHANGED.into());
        }
        Ok(Some(Registration {
            target,
            scope,
            settled,
            progress,
        }))
    }

    pub(super) fn check_registration(&self, db: &Connection) -> Result<()> {
        self.registration(db).map(|_| ())
    }
}

impl Flow {
    // Collect before projecting. A single unreadable row must not leave a
    // partly trusted set of identities in a response.
    pub(super) fn executions(&self, db: &Connection) -> Result<Vec<Observation>> {
        let mut observations = Vec::new();
        if !self.data.nodes.iter().any(|n| n.request_id.is_some()) {
            return Ok(observations);
        }
        let mut attempts = db.prepare_cached(
            "SELECT started,proof,outcome FROM workflow_attempts WHERE request=? AND flow=? AND project=?
             AND node=? AND attempt=? AND session=? AND agent=?",
        )?;
        for (i, n) in self.data.nodes.iter().enumerate() {
            let spec = &self.data.definition.nodes[i];
            let (Some(request), Some(session), Some(agent)) =
                (&n.request_id, &n.session_id, spec.agent)
            else {
                continue;
            };
            let (started, proof, outcome): (i64, String, String) = attempts.query_row(
                params![
                    request,
                    self.id,
                    self.project,
                    n.id,
                    n.attempt,
                    session,
                    json!(agent).as_str()
                ],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            let attempt = Target {
                flow: self.id,
                project: self.project,
                node: &n.id,
                attempt: n.attempt,
                session,
                request,
                agent,
                started,
                proof: &proof,
            };
            let Some(Registration {
                target,
                scope,
                settled,
                progress,
            }) = attempt.registration(db)?
            else {
                continue;
            };
            // A provider can have a settled reply even if Human rejects it.
            // Never infer the attempt outcome from the business state.
            let valid = match n.state {
                State::Submitted | State::Done => outcome == "done",
                State::Failed | State::Stopped => matches!(outcome.as_str(), "done" | "failed"),
                State::Running => outcome == "running",
                State::Unknown => outcome == "unknown",
                _ => false,
            };
            if !valid || settled.is_none() != n.state.unsettled() {
                return Err(CHANGED.into());
            }
            let phase = match n.state {
                State::Running if progress => "running",
                State::Running => "dispatched",
                State::Submitted => "submitted",
                State::Done => "accepted",
                State::Stopped => "stopped",
                State::Failed => "failed",
                State::Unknown => "unknown",
                _ => continue,
            };
            let instance = hash((
                "instance/v1",
                self.project,
                agent,
                &target.runtime_id,
                session,
            ))?;
            let value = json!({
                "instanceId":instance, "runtimeId":target.runtime_id, "model":target.model,
                "effort":target.effort, "catalogEpoch":target.catalog_epoch,
                "protocol":if agent == Provider::Codex { "app-server" } else { "acp" },
                "phase":phase,"registeredAt":started,"settledAt":settled,"attemptOutcome":outcome
            });
            observations.push(Observation {
                index: i,
                phase,
                scope,
                value,
            });
        }
        Ok(observations)
    }
}
