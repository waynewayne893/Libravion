//! Host-only, offline planning. No provider calls or outbound dispatch.
use super::*;
use crate::{continuity::{self as m4, ledger}, Result};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

mod pool;
mod storage;
mod ranking;
pub use pool::*;
pub use storage::*;
pub use ranking::*;

fn ensure(ok: bool, msg: &'static str) -> Result<()> {
    if !ok { return Err(msg.into()); }
    Ok(())
}

fn label(s: &str) -> bool { !s.trim().is_empty() && s.len() <= 512 && !s.chars().any(char::is_control) }

fn clock(db: &Connection) -> Result<i64> { Ok(db.query_row("SELECT unixepoch()", [], |r| r.get(0))?) }

fn encode(value: &impl Serialize) -> Result<String> {
    let s = serde_json::to_string(value)?;
    ensure(s.len() <= 65536, "oversize scheduler record")?;
    Ok(s)
}

fn digest(value: &impl Serialize) -> Result<String> {
    Ok(Sha256::digest(encode(value)?.as_bytes()).iter().map(|b| format!("{b:02x}")).collect())
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(default, deny_unknown_fields)]
pub struct Policy {
    pub agent: Option<AgentId>,
    pub preferred: Vec<RuntimeId>,
    pub forbidden: BTreeSet<RuntimeId>,
    pub reserve: BTreeMap<PoolId, u32>,
    // Minimum complexity for scarce runtime capacity.
    pub min_complexity: BTreeMap<RuntimeId, u8>,
    pub max_micros: Option<u32>,
    pub prefer_by_capability: BTreeMap<String, Vec<AgentId>>,
}

pub fn install(db: &Connection, version: i64, p: &Policy) -> Result<()> {
    ensure(version > 0 && db.execute("INSERT INTO scheduling_policy(version,body)
        SELECT ?1,?2 WHERE ?1>coalesce((SELECT max(version) FROM scheduling_policy),0)",
            params![version, encode(p)?])? == 1, "policy version must increase")
}

fn policy(db: &Connection) -> Result<Option<(i64, Policy)>> {
    let row = db.query_row("SELECT version,body FROM scheduling_policy ORDER BY version DESC LIMIT 1", [],
        |r| Ok((r.get(0)?, r.get::<_, String>(1)?))).optional()?;
    row.map(|(v, s)| Ok((v, serde_json::from_str(&s)?))).transpose()
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq)]
pub enum Risk { Reversible, CrossModule, StateConcurrency, Security }

#[derive(Serialize, Clone, Copy, PartialEq, Eq)]
pub enum Authority { R1, R2, R3 }

#[derive(Serialize, Clone)]
pub struct Demand {
    pub risk: Risk,
    pub authority: Authority,
    pub location: ExecutionLocation,
    pub data_scope: String,
    pub profile: String,
    pub additional: BTreeSet<String>,
    pub desirable: BTreeSet<String>,
    pub independent: bool,
    pub after_fix: bool,
    pub units: u32,
    pub deadline: Option<i64>,
    pub max_micros: Option<u32>,
}

#[derive(Serialize)]
pub struct ReviewPlan {
    pub deterministic_tests: bool,
    pub human_acceptance: bool,
    pub independent: bool,
    pub scope: &'static str,
    pub authority: Authority,
}

pub fn review(task: &m4::Task, d: &Demand) -> ReviewPlan {
    let independent = task.risk_review || d.independent || d.risk != Risk::Reversible || d.authority == Authority::R3;
    let scope = match (independent, d.after_fix, d.risk) {
        (false, _, _) => "product",
        (true, true, Risk::Security|Risk::StateConcurrency) => "specialist_delta",
        (true, true, _) => "delta",
        (_, _, Risk::Security) => "security_and_authority",
        (_, _, Risk::StateConcurrency) => "state_and_concurrency",
        _ => "affected_modules"
    };
    ReviewPlan { deterministic_tests: true, human_acceptance: true, independent, scope, authority: d.authority }
}

// Only native host code supplies evidence. No deserialization of offers over IPC.
#[derive(Clone, Serialize)]
pub struct Estimate {
    pub value: u32,
    pub grade: Grade,
    pub evidence: String,
}

#[derive(Clone, Serialize)]
pub struct Offer {
    pub intent: m4::Intent,
    pub resource: m4::Resource,
    pub account: AccountId,
    pub args_digest: String,
    pub model: Option<ModelId>,
    pub data_scopes: BTreeSet<String>,
    pub valid_until: i64,
    pub evidence: String,
    pub micros: Option<Estimate>,
    pub seconds: Option<Estimate>,
}

pub struct Job {
    pub demand: Demand,
    pub observed: m4::Baseline,
    pub offers: BTreeMap<RuntimeId, Offer>,
}

pub struct Planner {
    pub hub: AdapterHub,
    pub jobs: BTreeMap<i64, Job>,
}

impl Default for Planner {
    fn default() -> Self { Self { hub: AdapterHub::new(AgentRegistry::new()), jobs: BTreeMap::new() } }
}

// Seal policy-independent constraints into the existing M4 permit, including
// the caller's original parameter digest. New scope => new approval.
pub fn parameters(d: &Demand, r: &RuntimeEntity, model: &Option<ModelId>, args: &str) -> Result<String> {
    ensure(args.len() == 64 && args.bytes().all(|b| b.is_ascii_hexdigit()), "argument digest")?;
    digest(&(1, d, r, model, args))
}
