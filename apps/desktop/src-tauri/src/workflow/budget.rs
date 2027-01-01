//! Optional project-wide ceilings across workflows. Count every reservation
//! exactly once, including interruptions and unknown outcomes. No token or
//! currency conversion. Changing a limit never authorizes a provider call.
use super::{hash, CHANGED};
use crate::Result;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const TABLE: &str = "workflow_project_limits_v1";
const SQL: &str = "CREATE TABLE IF NOT EXISTS workflow_project_limits_v1(
  project INTEGER NOT NULL REFERENCES projects(id),
  revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
  changed INTEGER NOT NULL CHECK(changed BETWEEN 1 AND 9007199254740991),
  turns INTEGER CHECK(turns BETWEEN 0 AND 4294967295),
  parallel INTEGER CHECK(parallel BETWEEN 1 AND 4),
  used INTEGER NOT NULL CHECK(used>=0),
  outstanding INTEGER NOT NULL CHECK(outstanding BETWEEN 0 AND used),
  CHECK((turns IS NULL)=(parallel IS NULL)),
  PRIMARY KEY(project,revision)
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS workflow_attempts_by_project_v1
 ON workflow_attempts(project,agent,started DESC,request)";
const STALE: &str = "项目预算或用量已变化。请刷新预算后重新确认。";

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Change {
    Limit { max_agent_turns: u32, parallel: u8 },
    Remove {},
}
#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Limits {
    max_agent_turns: u32,
    parallel: u8,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Budget {
    project_id: i64,
    revision: i64,
    updated_at: Option<i64>,
    limits: Option<Limits>,
    used_agent_turns: u64,
    outstanding: u64,
    unknown: u64,
    pub blocked: Option<&'static str>,
    stamp: String,
}

impl Budget {
    // Unconfigured projects behave as before. Do not make independent
    // previews compete for a nonexistent common limit.
    pub fn preview_scope(&self) -> Result<Option<&str>> {
        if let Some(reason) = self.blocked {
            return Err(reason.into());
        }
        Ok(self.limits.map(|_| self.stamp.as_str()))
    }
    pub fn policy_scope(&self) -> Result<String> {
        hash((
            "project-limits/v1",
            self.project_id,
            self.revision,
            self.updated_at,
            self.limits,
        ))
    }
    pub fn check_registered(&self, prior: &str) -> Result<()> {
        // This ticket already occupies one slot. A separate admission may
        // have filled the remaining slots without invalidating this one.
        if self.policy_scope()? != prior
            || self.limits.is_some_and(|l| {
                self.used_agent_turns > u64::from(l.max_agent_turns)
                    || self.outstanding > u64::from(l.parallel)
            })
        {
            return Err(CHANGED.into());
        }
        Ok(())
    }
    pub fn configured(&self) -> bool {
        self.limits.is_some()
    }
}

pub(super) fn read(db: &Connection, project: i64) -> Result<Budget> {
    let (used, outstanding, unknown):(u64,u64,u64) = db.query_row(
        "SELECT count(*), count(*) FILTER(WHERE settled IS NULL), count(*) FILTER(WHERE outcome='unknown')
         FROM workflow_attempts WHERE project=?", [project], |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
    let record = if db.table_exists(None, TABLE)? {
        db.query_row(
            "SELECT revision,changed,turns,parallel,used FROM workflow_project_limits_v1
          WHERE project=? ORDER BY revision DESC LIMIT 1",
            [project],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, Option<u32>>(2)?,
                    r.get::<_, Option<u8>>(3)?,
                    r.get::<_, u64>(4)?,
                ))
            },
        )
        .optional()?
    } else {
        None
    };
    let (revision, updated_at, limits) = match record {
        None => (0, None, None),
        Some((rev, time, turns, parallel, prior)) => {
            if rev <= 0 || time <= 0 || prior > used {
                return Err(STALE.into());
            }
            let limits = match (turns, parallel) {
                (None, None) => None,
                (Some(max_agent_turns), Some(parallel @ 1..=4)) => Some(Limits {
                    max_agent_turns,
                    parallel,
                }),
                _ => return Err(STALE.into()),
            };
            (rev, Some(time), limits)
        }
    };
    let blocked = match limits {
        Some(l) if used >= u64::from(l.max_agent_turns) => Some("项目累计轮次已达上限。"),
        Some(l) if outstanding >= u64::from(l.parallel) => Some("项目并发已满，请先核对在途请求。"),
        _ => None,
    };
    let stamp = hash((
        "project-budget/v1",
        project,
        revision,
        updated_at,
        limits,
        used,
        outstanding,
        unknown,
    ))?;
    Ok(Budget {
        project_id: project,
        revision,
        updated_at,
        limits,
        used_agent_turns: used,
        outstanding,
        unknown,
        blocked,
        stamp,
    })
}

pub(super) fn change(
    db: &Connection,
    project: i64,
    stamp: &str,
    change: Change,
    now: i64,
) -> Result<Value> {
    let current = read(db, project)?;
    if current.stamp != stamp || current.updated_at.is_some_and(|t| t > now) {
        return Err(STALE.into());
    }
    let limits = match change {
        Change::Limit {
            max_agent_turns,
            parallel: parallel @ 1..=4,
        } => Some(Limits {
            max_agent_turns,
            parallel,
        }),
        Change::Limit { .. } => return Err("项目并发上限为 1 至 4。".into()),
        Change::Remove {} => None,
    };
    if limits == current.limits {
        return Err("项目预算没有变化。".into());
    }
    db.execute_batch(SQL)?;
    db.execute("INSERT INTO workflow_project_limits_v1(project,revision,changed,turns,parallel,used,outstanding)
      VALUES (?,?,?,?,?,?,?)",params![project,current.revision.checked_add(1).ok_or(STALE)?,now,
        limits.map(|v|v.max_agent_turns),limits.map(|v|v.parallel),current.used_agent_turns,current.outstanding])?;
    db.execute(
        "DELETE FROM workflow_previews WHERE flow IN(SELECT id FROM workflows WHERE project=?)",
        [project],
    )?;
    Ok(serde_json::to_value(read(db, project)?)?)
}
