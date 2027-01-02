use crate::provider_driver::Provider;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Kind {
    Human,
    Approval,
    Agent,
    Checkpoint,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum State {
    Pending,
    Running,
    Waiting,
    Submitted,
    Done,
    Failed,
    Blocked,
    Unknown,
    Stopped,
}
impl State {
    pub(super) fn unsettled(self) -> bool {
        matches!(self, Self::Running | Self::Unknown)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Status {
    Draft,
    Active,
    Paused,
    Stopping,
    Stopped,
    Done,
    Failed,
    Unknown,
}
impl Status {
    pub(super) fn terminal(self) -> bool {
        matches!(self, Self::Stopped | Self::Done)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Control {
    Start,
    Pause,
    Resume,
    Stop,
    Delete,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Action {
    Complete,
    Accept,
    Approve,
    Revoke,
    Reject,
    Retry,
    Rework,
    Assign,
    Correct,
    Dispatch,
    Reconcile,
    Stop,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Role {
    Planner,
    Coordinator,
    Executor,
    Auditor,
    Integrator,
}

/// Requested products are part of the reviewed task, never proof of delivery.
/// Omit the empty list to preserve existing v1 decision and prompt bindings.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Output {
    Plan,
    References,
    Dataset,
    Script,
    Diff,
    Verification,
    Argument,
    Report,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Spec {
    pub id: String,
    pub title: String,
    pub kind: Kind,
    pub agent: Option<Provider>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<Role>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback: Option<Provider>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blind_peer: Option<String>,
    pub depends_on: Vec<String>,
    pub goal: String,
    pub context: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub project_notes: Vec<crate::project_context::node_inputs::Pick>,
    pub acceptance: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub outputs: Vec<Output>,
    pub priority: u8,
    pub links: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Policy {
    pub parallel: u8,
    pub max_agent_turns: u8,
    pub max_retries: u8,
    pub ttl_minutes: u32,
    pub max_depth: u8,
    #[serde(default)]
    pub delegation: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Definition {
    pub(super) name: String,
    pub(super) goal: String,
    pub(super) nodes: Vec<Spec>,
    pub(super) policy: Policy,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Node {
    pub id: String,
    pub state: State,
    pub detail: String,
    pub attempt: u8,
    pub result: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handoff: Option<super::handoff::Selection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub citations: Vec<super::handoff::Citation>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub local_files: Vec<super::handoff::File>,
    pub evidence: Vec<String>,
    pub session_id: Option<String>,
    pub request_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Snapshot {
    pub definition: Definition,
    pub nodes: Vec<Node>,
    pub used_agent_turns: u8,
    pub expires_at: Option<i64>,
    // A stop request must survive transitions through UNKNOWN and restart.
    pub stop_requested: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Event {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accepted: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub method_origin: Option<super::methods::Origin>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rejection_reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handoff: Option<super::handoff::Selection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub citations: Vec<super::handoff::Citation>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub local_files: Vec<super::handoff::File>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decision_scope: Option<String>,
    pub seq: i64,
    pub time: i64,
    pub node_id: Option<String>,
    pub label: String,
    pub state: String,
    pub attempt: u8,
    pub agent: Option<Provider>,
    pub evidence: Vec<String>,
    pub request_id: Option<String>,
    pub session_id: Option<String>,
    pub result: String,
}

pub(super) struct Flow {
    pub project: i64,
    pub id: i64,
    pub revision: i64,
    pub updated: i64,
    pub state: Status,
    pub data: Snapshot,
    pub changes: Vec<Event>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum FollowUpMode {
    Human,
    Auditor,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Ref {
    pub id: i64,
    pub revision: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Destination {
    pub runtime_id: String,
    pub catalog_epoch: Option<u64>,
    pub model: String,
    pub effort: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Binding {
    pub project_id: i64,
    pub flow: Ref,
    pub node_id: String,
    pub digest: String,
    pub reviewed_inputs: Option<String>,
}

#[derive(Deserialize)]
#[serde(
    tag = "op",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Command {
    List {},
    Queue {},
    Methods {
        action: super::methods::Action,
    },
    ProjectBudget {},
    SetBudget {
        stamp: String,
        change: super::budget::Change,
    },
    InputSources {
        flow: Ref,
        node_id: String,
    },
    ReadNote {
        item: crate::project_context::node_inputs::Pick,
    },
    ProjectNotes {
        query: String,
        offset: usize,
    },
    Relay {
        request: super::relay::Request,
    },
    Read {
        id: i64,
    },
    EarlierEvents {
        flow: Ref,
        before: i64,
    },
    Propose {
        goal: String,
    },
    ProposeReview {
        goal: String,
    },
    ProposeProductivity {
        goal: String,
        domain: Option<super::planner::Domain>,
        #[serde(default)]
        split_items: bool,
    },
    ImportPlan {
        payload: String,
    },
    Advise {
        definition: Definition,
    },
    CaptureTemplate {
        flow: Ref,
    },
    ProposeTemplate {
        template: super::constellation::Template,
        goal: String,
    },
    FollowUp {
        flow: Ref,
        node_id: String,
        source_id: String,
        mode: FollowUpMode,
        question: String,
        excerpt: String,
    },
    Publish {
        flow: Ref,
        node_id: String,
        excerpt: String,
    },
    Handoff {
        flow: Ref,
        node_id: String,
        source_id: String,
        excerpt: String,
        evidence: Vec<String>,
        material: Option<super::handoff::Material>,
    },
    Save {
        prior: Option<Ref>,
        origin: Option<super::methods::Origin>,
        definition: Definition,
        #[serde(default)]
        requirements: Vec<super::energy::Requirement>,
    },
    Control {
        flow: Ref,
        action: Control,
    },
    Node {
        flow: Ref,
        node_id: String,
        action: Action,
        text: String,
        evidence: Vec<String>,
        agent: Option<Provider>,
        #[serde(default)]
        citations: Vec<super::handoff::Citation>,
        #[serde(default)]
        local_files: Vec<super::handoff::File>,
    },
    TakeOver {
        flow: Ref,
        node_id: String,
    },
    Isolate {
        flow: Ref,
        node_id: String,
        request_id: String,
        reason: String,
        evidence: Vec<String>,
    },
    Delegate {
        flow: Ref,
        parent: String,
        before: String,
        digest: String,
    },
    Preview {
        flow: Ref,
        node_id: String,
        session_id: String,
        target: Destination,
    },
}
