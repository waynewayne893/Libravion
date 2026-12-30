//! Unified, provider-neutral adapter contract.
//!
//! The first eleven logical operations mirror WF5-Bridge's Adapter interface:
//! capabilities, health, quota, start, status, cancel, checkpoint, resume,
//! receipt, reconcile, verify_stop. Five additive operations preserve the
//! sessionful M3 runtime without creating a parallel adapter abstraction:
//! runtime_lifecycle, model_discovery, session_create, events, approval.

use super::model::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CoreEventClaim {
    pub binding: CoreExecutionBinding,
    pub frame: CoreEventFrame,
}

/// Structured, adapter-scoped event. `payload` is transport data and must
/// already be redacted by the adapter. Only an explicit `core_claim` may be
/// considered by the M4 Core integration; the rest is observational history.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AdapterEvent {
    pub event_id: String,
    pub sequence: Option<u64>,
    pub observed_at: Option<i64>,
    pub identity: AdapterIdentity,
    pub runtime_id: RuntimeId,
    pub account_id: AccountId,
    pub session_id: Option<SessionId>,
    pub request_id: Option<String>,
    pub thread_id: Option<String>,
    pub turn_id: Option<String>,
    pub kind: String,
    pub payload: Value,
    pub evidence_refs: Vec<String>,
    pub core_claim: Option<CoreEventClaim>,
}

impl AdapterEvent {
    /// Namespaced Core journal event key. Provider-native ids are only unique
    /// inside one adapter/agent/runtime boundary, so the namespace includes
    /// the complete adapter identity and runtime. Keep the native id opaque:
    /// it can itself contain separators. The tuple can't alias a legacy key.
    pub fn core_event_key(&self) -> AdapterResult<String> {
        if !valid_event_label(&self.event_id) {
            return Err(AdapterError::Invalid("invalid adapter event id".into()));
        }
        let namespace = serde_json::to_string(&(
            &self.identity.provider_id,
            &self.identity.agent_id,
            &self.identity.adapter_id,
            &self.identity.adapter_version,
            &self.runtime_id,
        ))
        .map_err(|e| AdapterError::Invalid(e.to_string()))?;
        Ok(format!("adapter:v2:{namespace}:{}", self.event_id))
    }

    pub(super) fn legacy_event_key(&self) -> String {
        format!(
            "adapter:{}:{}:{}@{}:{}",
            self.identity.provider_id,
            self.identity.agent_id,
            self.identity.adapter_id,
            self.identity.adapter_version,
            self.event_id
        )
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RuntimeLifecycleRequest {
    pub runtime_id: RuntimeId,
    pub connect: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionCreateRequest {
    pub runtime_id: RuntimeId,
    pub account_id: AccountId,
    pub model_id: Option<ModelId>,
    pub project: Option<i64>,
    pub title: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StartRequest {
    pub binding: CoreExecutionBinding,
    pub runtime_id: RuntimeId,
    pub account_id: AccountId,
    pub session_id: SessionId,
    pub request_id: String,
    pub model_id: ModelId,
    pub requested_effort: Option<String>,
    pub prompt: String,
    pub catalog_epoch: Option<u64>,
}

impl StartRequest {
    pub fn validate(&self) -> AdapterResult<()> {
        self.binding.validate()?;
        if self.request_id.len() != 36
            || !self.request_id.bytes().enumerate().all(|(i, c)| {
                if [8, 13, 18, 23].contains(&i) {
                    c == b'-'
                } else {
                    c.is_ascii_hexdigit() && !c.is_ascii_uppercase()
                }
            })
        {
            return Err(AdapterError::InvalidRequest(
                "request_id must be an M3 UUID".into(),
            ));
        }
        if self.prompt.trim().is_empty() || self.prompt.len() > 32768 {
            return Err(AdapterError::InvalidRequest("prompt is empty or too long".into()));
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RunHandle {
    pub binding: CoreExecutionBinding,
    pub runtime_id: RuntimeId,
    pub session_id: Option<SessionId>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApprovalRequest {
    pub binding: CoreExecutionBinding,
    pub request_id: String,
    pub action: String,
    pub expires_at: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReconcileRequest {
    pub dispatch: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "operation", rename_all = "snake_case")]
pub enum AdapterRequest {
    Capabilities,
    Health,
    Quota,
    RuntimeLifecycle(RuntimeLifecycleRequest),
    ModelDiscovery,
    SessionCreate(SessionCreateRequest),
    Start(StartRequest),
    Status(RunHandle),
    Events,
    Approval(ApprovalRequest),
    Cancel(RunHandle),
    Checkpoint(RunHandle),
    Resume(StartRequest),
    Receipt(RunHandle),
    Reconcile(ReconcileRequest),
    VerifyStop(RunHandle),
}

impl AdapterRequest {
    pub fn operation(&self) -> AdapterOperation {
        match self {
            Self::Capabilities => AdapterOperation::Capabilities,
            Self::Health => AdapterOperation::Health,
            Self::Quota => AdapterOperation::Quota,
            Self::RuntimeLifecycle(_) => AdapterOperation::RuntimeLifecycle,
            Self::ModelDiscovery => AdapterOperation::ModelDiscovery,
            Self::SessionCreate(_) => AdapterOperation::SessionCreate,
            Self::Start(_) => AdapterOperation::Start,
            Self::Status(_) => AdapterOperation::Status,
            Self::Events => AdapterOperation::Events,
            Self::Approval(_) => AdapterOperation::Approval,
            Self::Cancel(_) => AdapterOperation::Cancel,
            Self::Checkpoint(_) => AdapterOperation::Checkpoint,
            Self::Resume(_) => AdapterOperation::Resume,
            Self::Receipt(_) => AdapterOperation::Receipt,
            Self::Reconcile(_) => AdapterOperation::Reconcile,
            Self::VerifyStop(_) => AdapterOperation::VerifyStop,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AdapterHealth {
    pub availability: Availability,
    pub connected: bool,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResourceState {
    pub availability: Availability,
    pub quota: Availability,
    pub capacity: Option<u16>,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResourceReadout {
    pub pool: Option<PoolId>,
    pub state: ResourceState,
    pub detail: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RuntimePhase {
    Connected,
    Disconnected,
    Blocked,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RuntimeLifecycleResult {
    pub runtime_id: RuntimeId,
    pub phase: RuntimePhase,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionRef {
    pub id: SessionId,
    pub runtime_id: RuntimeId,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RunStatus {
    pub execution: ExecutionState,
    pub stop: StopState,
    pub conflict: bool,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CancelReceipt {
    pub accepted: bool,
    pub detail: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CheckpointKind {
    Runtime,
    Engineering,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CheckpointReference {
    pub digest: String,
    pub kind: CheckpointKind,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AdapterReceipt {
    pub binding: CoreExecutionBinding,
    pub execution: ExecutionState,
    pub stop: StopState,
    pub checkpoint: Option<CheckpointReference>,
    pub evidence_refs: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ApprovalDecisionKind {
    Allowed,
    Denied,
    Cancelled,
    Expired,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApprovalOutcome {
    pub request_id: String,
    pub available: bool,
    pub decision: ApprovalDecisionKind,
    pub reason: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ReconcileOutcome {
    Matched,
    NotStartedConfirmed,
    Conflict,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reconciliation {
    pub outcome: ReconcileOutcome,
    pub run: Option<RunHandle>,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StopVerification {
    pub stop: StopState,
    pub evidence: Option<StopEvidence>,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AdapterResponse {
    Capabilities(CapabilityDescriptor),
    Health(AdapterHealth),
    Quota(ResourceReadout),
    RuntimeLifecycle(RuntimeLifecycleResult),
    Models(Vec<ModelDescriptor>),
    Session(SessionRef),
    Accepted(RunHandle),
    Status(RunStatus),
    Events(Vec<AdapterEvent>),
    Approval(ApprovalOutcome),
    Cancel(CancelReceipt),
    Checkpoint(Option<CheckpointReference>),
    Receipt(AdapterReceipt),
    Reconciliation(Reconciliation),
    Stop(StopVerification),
}

impl AdapterResponse {
    pub fn matches_operation(&self, operation: AdapterOperation) -> bool {
        matches!(
            (self, operation),
            (Self::Capabilities(_), AdapterOperation::Capabilities)
                | (Self::Health(_), AdapterOperation::Health)
                | (Self::Quota(_), AdapterOperation::Quota)
                | (Self::RuntimeLifecycle(_), AdapterOperation::RuntimeLifecycle)
                | (Self::Models(_), AdapterOperation::ModelDiscovery)
                | (Self::Session(_), AdapterOperation::SessionCreate)
                | (Self::Accepted(_), AdapterOperation::Start | AdapterOperation::Resume)
                | (Self::Status(_), AdapterOperation::Status)
                | (Self::Events(_), AdapterOperation::Events)
                | (Self::Approval(_), AdapterOperation::Approval)
                | (Self::Cancel(_), AdapterOperation::Cancel)
                | (Self::Checkpoint(_), AdapterOperation::Checkpoint)
                | (Self::Receipt(_), AdapterOperation::Receipt)
                | (Self::Reconciliation(_), AdapterOperation::Reconcile)
                | (Self::Stop(_), AdapterOperation::VerifyStop)
        )
    }
}

/// Provider adapter extension point. Implementations return their true
/// capability matrix, and perform work only when called through
/// [`super::hub::AdapterHub::invoke`], which checks both descriptor and host policy.
pub trait UnifiedAdapter: Send + Sync {
    fn identity(&self) -> &AdapterIdentity;
    fn capabilities(&self) -> CapabilityDescriptor;
    fn call(&mut self, request: AdapterRequest) -> AdapterResult<AdapterResponse>;
}
