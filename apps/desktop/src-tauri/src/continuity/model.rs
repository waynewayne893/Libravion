use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Goal {
    pub objective: String,
    pub scope: String,
    pub constraints: String,
    pub criteria: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Baseline {
    pub repository: String,
    pub branch: String,
    pub worktree: String,
    pub sha: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Task {
    pub scope: String,
    pub criteria: Vec<String>,
    pub baseline: Baseline,
    pub sources: Vec<String>,
    pub decisions: Vec<String>,
    pub risks: Vec<String>,
    pub tests: Vec<String>,
    pub deliverables: Vec<String>,
    pub risk_review: bool,
    pub human: bool,
    pub capability: String,
    pub complexity: u8,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Create {project: i64, goal: Goal},
    Revise {id: i64, version: i64, goal: Goal},
    Lifecycle {id: i64, version: i64, state: String},
    Task {goal: i64, version: i64, logical: String, spec: Task, dependencies: Vec<i64>},
    Depend {task: i64, dependency: i64},
    List {project: i64},
    Inspect {task: i64, baseline: Baseline},
    Lookup {dispatch: String},
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Availability { Available, Unavailable, Unknown }
#[derive(Serialize, Deserialize, Clone)]
pub struct Resource {
    pub agent: String,
    pub capabilities: Vec<String>,
    pub availability: Availability,
    pub quota: Availability,
    pub pool: Option<String>,
    pub profiles: Vec<String>,
    pub capacity: u8,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Assignment {
    pub agent: String,
    pub profile: String,
    pub eligibility: Availability,
}
impl Resource {
    pub fn evaluate(&self, t: &Task) -> Assignment {
        use Availability::*;
        let profile = "offline".to_owned();
        let eligibility = if !self.capabilities.contains(&t.capability) || !self.profiles.contains(&profile)
             || self.capacity<t.complexity || self.availability == Unavailable || self.quota == Unavailable {
            Unavailable
        } else if self.availability == Unknown || self.quota == Unknown ||
            self.pool.as_deref().is_none_or(|s|s.trim().is_empty()) {Unknown} else {Available};
        Assignment {agent: self.agent.clone(), profile, eligibility}
    }
}

// One immutable authorization target. The issue aliases are deliberately absent.
#[derive(Serialize, Deserialize, Clone)]
pub struct Intent {
    pub task: i64,
    pub expected_epoch: i64,
    pub stage: String,
    pub attempt: i64,
    pub dispatch: String,
    pub instance: String,
    pub agent: String,
    pub runtime: String,
    pub session: Option<String>,
    pub thread: Option<String>,
    pub request: Option<String>,
    pub turn: Option<String>,
    pub baseline: Baseline,
    pub candidate: Option<String>,
    pub params_digest: String,
    pub permit: String,
    pub contract_digest: String,
    pub resume_digest: Option<String>,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Work {
    pub output: Option<String>,
    pub done: Vec<String>,
    pub remaining: Vec<String>,
    pub blockers: Vec<String>,
    pub files: Vec<String>,
    pub patch: Option<String>,
    pub evidence: String,
    pub artifacts: BTreeMap<String, String>,
    pub tests: BTreeMap<String, String>,
    pub recipient: String,
    pub access: String,
}
#[derive(Serialize, Deserialize)]
pub struct Checkpoint {
    pub schema: u8,
    pub revision: i64,
    pub source: Intent,
    pub fingerprint: String,
    pub owner_epoch: i64,
    pub execution: String,
    pub proof: Option<String>,
    #[serde(default)]
    pub proof_digest: Option<String>,
    pub work: Work,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Binding {
    pub dispatch: String,
    pub instance: String,
    pub epoch: i64,
    pub seq: i64,
}
/// Seven SHA-256 references to scoped offline facts, never instance IDs.
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct StopProof {
    // Keep the adapter wire spelling. The execution ID lives in Binding.
    #[serde(rename="instance")]
    pub instance_ref: String,
    pub process_tree: String,
    pub jobs: String,
    pub child_agents: String,
    pub remote_runs: String,
    pub other_writers: String,
    pub reconciliation: String,
}
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Outcome {Succeeded, Failed, Cancelled}
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LimitScope { Runtime, Account, Pool, Unknown }

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Observation {
    Started, Pause, Exhausted, Limited(LimitScope), Unknown, RuntimeExit, LocalStop,
    Terminal(Outcome), Reconciled(Outcome, StopProof),
}
