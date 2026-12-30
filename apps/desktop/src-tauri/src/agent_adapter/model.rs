//! Vendor-neutral identities, capability dimensions and provider-neutral
//! status vocabulary for the M5 Agent Adapter Core.
//!
//! This module contains data only. It never writes the M4 continuity database.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fmt;

/// Result type used by the adapter core. The variants intentionally keep
/// "not known", "not supported", "not available" and "not admitted" distinct.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AdapterError {
    Invalid(String),
    Duplicate(String),
    NotFound(String),
    UnknownCapability(AdapterOperation),
    Unsupported(AdapterOperation),
    Unavailable(AdapterOperation, Availability),
    AdmissionRequired(AdapterOperation, Admission),
    EvidenceUnverified(AdapterOperation),
    IdentityMismatch(String),
    InvalidRequest(String),
    MissingCoreClaim,
    CoreRejected(String),
    DuplicateEvent,
    IncompleteStopEvidence,
    AuthorizationDenied,
    HostPathOnly(AdapterOperation),
    NotAdmitted(String),
}

impl fmt::Display for AdapterError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Invalid(s) => write!(f, "invalid: {s}"),
            Self::Duplicate(s) => write!(f, "duplicate: {s}"),
            Self::NotFound(s) => write!(f, "not found: {s}"),
            Self::UnknownCapability(op) => write!(f, "capability is unknown: {op}"),
            Self::Unsupported(op) => write!(f, "unsupported operation: {op}"),
            Self::Unavailable(op, availability) => {
                write!(f, "operation {op} unavailable: {availability:?}")
            }
            Self::AdmissionRequired(op, admission) => {
                write!(f, "operation {op} admission is {admission:?}")
            }
            Self::EvidenceUnverified(op) => write!(f, "operation {op} evidence is unverified"),
            Self::IdentityMismatch(s) => write!(f, "identity mismatch: {s}"),
            Self::InvalidRequest(s) => write!(f, "invalid request: {s}"),
            Self::MissingCoreClaim => write!(f, "adapter event has no explicit Core claim"),
            Self::CoreRejected(s) => write!(f, "Core rejected adapter observation: {s}"),
            Self::DuplicateEvent => write!(f, "duplicate adapter event"),
            Self::IncompleteStopEvidence => write!(f, "stop evidence is incomplete"),
            Self::AuthorizationDenied => write!(f, "adapter operation lacks a current authorization"),
            Self::HostPathOnly(op) => {
                write!(f, "operation {op} remains on the existing M3 host path")
            }
            Self::NotAdmitted(s) => write!(f, "adapter not admitted: {s}"),
        }
    }
}

impl std::error::Error for AdapterError {}

pub type AdapterResult<T> = std::result::Result<T, AdapterError>;

fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_./".contains(&b))
}

fn valid_label(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= 512 && !value.chars().any(char::is_control)
}

fn valid_event_id(value: &str) -> bool {
    !value.trim().is_empty()
        && value.len() <= 512
        && !value.chars().any(|c| c.is_control() || c.is_whitespace())
}

macro_rules! id_type {
    ($(#[$meta:meta])* $name:ident) => {
        $(#[$meta])*
        #[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
        #[serde(transparent)]
        pub struct $name(String);

        impl $name {
            pub fn new(value: impl Into<String>) -> AdapterResult<Self> {
                let value = value.into();
                if valid_id(&value) {
                    Ok(Self(value))
                } else {
                    Err(AdapterError::Invalid(format!(
                        "{} must be 1..=128 characters from A-Z a-z 0-9 . _ - /",
                        stringify!($name)
                    )))
                }
            }

            pub fn as_str(&self) -> &str {
                &self.0
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(&self.0)
            }
        }

        impl AsRef<str> for $name {
            fn as_ref(&self) -> &str {
                &self.0
            }
        }
    };
}

id_type!(/// The vendor/product boundary, e.g. an OpenAI provider and a distinct
/// DeepSeek provider can coexist without sharing identities.
ProviderId);
id_type!(/// The stable agent identity. It is independent of the adapter version.
AgentId);
id_type!(/// The adapter implementation family. The version is part of
/// [`AdapterIdentity`] and is never inferred from the adapter id.
AdapterId);
id_type!(AccountId);
id_type!(/// Model identity is vendor-scoped in use, but globally unique in the
/// registry. It is deliberately *not* a resource-pool identifier.
ModelId);
id_type!(RuntimeId);
id_type!(SessionId);
id_type!(/// An explicit resource pool. Model names are never implicitly turned
/// into pool ids.
PoolId);

impl SessionId {
    /// Compatibility helper for M3's numeric SQLite session identifier.
    pub fn from_i64(value: i64) -> AdapterResult<Self> {
        if value <= 0 {
            return Err(AdapterError::Invalid("session id must be positive".into()));
        }
        Self::new(value.to_string())
    }

    pub fn as_i64(&self) -> AdapterResult<i64> {
        self.0
            .parse::<i64>()
            .ok()
            .filter(|v| *v > 0)
            .ok_or_else(|| AdapterError::Invalid("session id is not a positive M3 integer".into()))
    }
}

impl fmt::Display for AdapterOperation {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// The original eleven WF5-Bridge logical operations are retained with the
/// same names. The five additive operations cover M3's sessionful runtime
/// without creating a second, parallel adapter interface.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AdapterOperation {
    Capabilities,
    Health,
    Quota,
    RuntimeLifecycle,
    ModelDiscovery,
    SessionCreate,
    Start,
    Status,
    Events,
    Approval,
    Cancel,
    Checkpoint,
    Resume,
    Receipt,
    Reconcile,
    VerifyStop,
}

pub const ALL_OPERATIONS: [AdapterOperation; 16] = [
    AdapterOperation::Capabilities,
    AdapterOperation::Health,
    AdapterOperation::Quota,
    AdapterOperation::RuntimeLifecycle,
    AdapterOperation::ModelDiscovery,
    AdapterOperation::SessionCreate,
    AdapterOperation::Start,
    AdapterOperation::Status,
    AdapterOperation::Events,
    AdapterOperation::Approval,
    AdapterOperation::Cancel,
    AdapterOperation::Checkpoint,
    AdapterOperation::Resume,
    AdapterOperation::Receipt,
    AdapterOperation::Reconcile,
    AdapterOperation::VerifyStop,
];

impl AdapterOperation {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Capabilities => "capabilities",
            Self::Health => "health",
            Self::Quota => "quota",
            Self::RuntimeLifecycle => "runtime_lifecycle",
            Self::ModelDiscovery => "model_discovery",
            Self::SessionCreate => "session_create",
            Self::Start => "start",
            Self::Status => "status",
            Self::Events => "events",
            Self::Approval => "approval",
            Self::Cancel => "cancel",
            Self::Checkpoint => "checkpoint",
            Self::Resume => "resume",
            Self::Receipt => "receipt",
            Self::Reconcile => "reconcile",
            Self::VerifyStop => "verify_stop",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct AdapterKey {
    pub provider_id: ProviderId,
    pub adapter_id: AdapterId,
    pub adapter_version: String,
}

impl AdapterKey {
    pub fn new(
        provider_id: ProviderId,
        adapter_id: AdapterId,
        adapter_version: impl Into<String>,
    ) -> AdapterResult<Self> {
        let adapter_version = adapter_version.into();
        if !valid_id(&adapter_version) {
            return Err(AdapterError::Invalid("adapter version".into()));
        }
        Ok(Self {
            provider_id,
            adapter_id,
            adapter_version,
        })
    }
}

/// An adapter identity binds provider, agent, adapter id and adapter version.
/// Looking up an adapter by id alone is insufficient for this contract.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct AdapterIdentity {
    pub provider_id: ProviderId,
    pub agent_id: AgentId,
    pub adapter_id: AdapterId,
    pub adapter_version: String,
}

impl AdapterIdentity {
    pub fn new(
        provider_id: ProviderId,
        agent_id: AgentId,
        adapter_id: AdapterId,
        adapter_version: impl Into<String>,
    ) -> AdapterResult<Self> {
        let adapter_version = adapter_version.into();
        if !valid_id(&adapter_version) {
            return Err(AdapterError::Invalid("adapter version".into()));
        }
        Ok(Self {
            provider_id,
            agent_id,
            adapter_id,
            adapter_version,
        })
    }

    pub fn key(&self) -> AdapterKey {
        AdapterKey {
            provider_id: self.provider_id.clone(),
            adapter_id: self.adapter_id.clone(),
            adapter_version: self.adapter_version.clone(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderEntity {
    pub id: ProviderId,
    pub display_name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AdapterEntity {
    pub key: AdapterKey,
    pub display_name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentEntity {
    pub id: AgentId,
    pub provider_id: ProviderId,
    pub adapter_id: AdapterId,
    pub adapter_version: String,
    pub display_name: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthMode {
    NativeCli,
    OAuthDevice,
    Siwc,
    ApiKey,
    External,
    Unknown,
}

/// Account identity is distinct from provider/agent/runtime. No credential
/// value is stored or inspected by this module.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountEntity {
    pub id: AccountId,
    pub provider_id: ProviderId,
    pub auth_mode: AuthMode,
    pub fault_domain_group: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelEntity {
    pub id: ModelId,
    pub provider_id: ProviderId,
    pub agent_id: AgentId,
    pub display_name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionLocation {
    Local,
    NativeCloud,
    RemoteRuntime,
    ExternalHosted,
}

impl ExecutionLocation {
    pub fn is_local(self) -> bool {
        self == Self::Local
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResourcePoolEntity {
    pub id: PoolId,
    pub provider_id: Option<ProviderId>,
    pub display_name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RuntimeEntity {
    pub id: RuntimeId,
    pub provider_id: ProviderId,
    pub agent_id: AgentId,
    pub adapter_id: AdapterId,
    pub adapter_version: String,
    pub account_id: AccountId,
    pub location: ExecutionLocation,
    /// An explicit pool reference. It is optional because an unobserved or
    /// shared pool must stay unknown, not be inferred from a model name.
    pub resource_pool: Option<PoolId>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionEntity {
    pub id: SessionId,
    pub runtime_id: RuntimeId,
    pub model_id: Option<ModelId>,
    pub location: ExecutionLocation,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReasoningCapability {
    Supported,
    Unsupported,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReasoningEffortOption {
    pub value: String,
    pub description: String,
}

/// A dynamically discovered model. The id uses the protocol's requestable
/// `model` value (M3 uses `ModelSpec.model`); `source_id` preserves the
/// provider's separate display/catalog id when it is present.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelDescriptor {
    pub identity: ModelId,
    pub source_id: String,
    pub provider_id: ProviderId,
    pub agent_id: AgentId,
    pub display_name: String,
    pub reasoning: ReasoningCapability,
    pub supported_reasoning_efforts: Vec<ReasoningEffortOption>,
    pub default_reasoning_effort: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Availability {
    Available,
    Unavailable,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Support {
    Native,
    Config,
    Plugin,
    Custom,
    Unsupported,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Evidence {
    Documented,
    StaticVerified,
    RuntimeVerified,
    Unverified,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Admission {
    Allowed,
    Restricted,
    Blocked,
    Pending,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct OperationCapability {
    pub support: Support,
    pub evidence: Evidence,
    pub availability: Availability,
    pub admission: Admission,
    pub detail: Option<String>,
}

impl OperationCapability {
    pub fn unknown() -> Self {
        Self {
            support: Support::Unknown,
            evidence: Evidence::Unverified,
            availability: Availability::Unknown,
            admission: Admission::Pending,
            detail: None,
        }
    }

    pub fn validate(&self) -> AdapterResult<()> {
        if self.admission == Admission::Allowed
            && (matches!(self.support, Support::Unsupported | Support::Unknown)
                || self.evidence == Evidence::Unverified
                || self.availability != Availability::Available)
        {
            return Err(AdapterError::Invalid(
                "ALLOWED requires known support, verified evidence and available state".into(),
            ));
        }
        Ok(())
    }

    pub fn eligibility(&self) -> CapabilityEligibility {
        if matches!(self.support, Support::Unsupported) {
            CapabilityEligibility::Ineligible
        } else if matches!(self.support, Support::Unknown)
            || self.availability == Availability::Unknown
        {
            CapabilityEligibility::Unknown
        } else if self.availability == Availability::Available {
            CapabilityEligibility::Eligible
        } else {
            CapabilityEligibility::Ineligible
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CapabilityEligibility {
    Eligible,
    Ineligible,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CapabilityDescriptor {
    pub schema: u8,
    pub identity: AdapterIdentity,
    pub operations: BTreeMap<AdapterOperation, OperationCapability>,
}

impl CapabilityDescriptor {
    pub fn new(identity: AdapterIdentity) -> Self {
        Self {
            schema: 1,
            identity,
            operations: BTreeMap::new(),
        }
    }

    pub fn with(mut self, operation: AdapterOperation, capability: OperationCapability) -> Self {
        self.operations.insert(operation, capability);
        self
    }

    /// Missing operations are deliberately returned as unknown. The lookup
    /// itself never treats absence as support.
    pub fn get(&self, operation: AdapterOperation) -> OperationCapability {
        self.operations
            .get(&operation)
            .cloned()
            .unwrap_or_else(OperationCapability::unknown)
    }

    pub fn validate(&self) -> AdapterResult<()> {
        if self.schema != 1 {
            return Err(AdapterError::Invalid("unsupported capability schema".into()));
        }
        for capability in self.operations.values() {
            capability.validate()?;
        }
        Ok(())
    }

    /// Adapter-side claims only. The hub also requires host policy. Checks all
    /// four dimensions independently and never promotes
    /// Support/Evidence into Admission.
    pub fn gate(&self, operation: AdapterOperation) -> AdapterResult<&OperationCapability> {
        let Some(capability) = self.operations.get(&operation) else {
            return Err(AdapterError::UnknownCapability(operation));
        };
        match capability.support {
            Support::Unknown => return Err(AdapterError::UnknownCapability(operation)),
            Support::Unsupported => return Err(AdapterError::Unsupported(operation)),
            _ => {}
        }
        if capability.availability != Availability::Available {
            return Err(AdapterError::Unavailable(operation, capability.availability));
        }
        if capability.admission != Admission::Allowed {
            return Err(AdapterError::AdmissionRequired(operation, capability.admission));
        }
        if capability.evidence == Evidence::Unverified {
            return Err(AdapterError::EvidenceUnverified(operation));
        }
        Ok(capability)
    }
}

/// Exact M4 continuity binding plus the task/stage/attempt identity needed to
/// reject a vendor observation that refers to a different execution.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CoreExecutionBinding {
    pub goal: i64,
    pub task: i64,
    pub stage: String,
    pub attempt: i64,
    pub dispatch: String,
    pub instance: String,
    pub epoch: i64,
    pub seq: i64,
}

impl CoreExecutionBinding {
    pub fn validate(&self) -> AdapterResult<()> {
        if self.goal <= 0
            || self.task <= 0
            || self.attempt <= 0
            || self.epoch <= 0
            || self.seq < 0
            || !valid_id(&self.stage)
            || !valid_event_id(&self.dispatch)
            || !valid_event_id(&self.instance)
        {
            return Err(AdapterError::Invalid("invalid Core execution binding".into()));
        }
        Ok(())
    }
}

/// Resolved M3-compatible five-field binding. Session ids are strings here so
/// non-Codex adapters are not forced into Codex's integer session id shape.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExecutionIdentity {
    pub runtime_id: RuntimeId,
    pub session_id: SessionId,
    pub request_id: String,
    pub thread_id: String,
    pub turn_id: String,
}

impl ExecutionIdentity {
    pub fn validate(&self) -> AdapterResult<()> {
        if !valid_event_id(&self.request_id)
            || !valid_event_id(&self.thread_id)
            || !valid_event_id(&self.turn_id)
        {
            return Err(AdapterError::Invalid("invalid execution identity".into()));
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ExecutionState {
    NotStarted,
    Running,
    Succeeded,
    Failed,
    Cancelled,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum StopState {
    NotRequested,
    CancelRequested,
    StopConfirmed,
    StopUnknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TerminalOutcome {
    Succeeded,
    Failed,
    Cancelled,
}

/// Offline fact digests. Completeness checks syntax only. M4 verifies all contents.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StopEvidence {
    pub instance: String,
    pub process_tree: String,
    pub jobs: String,
    pub child_agents: String,
    pub remote_runs: String,
    pub other_writers: String,
    pub reconciliation: String,
}

impl StopEvidence {
    pub fn complete(&self) -> bool {
        [
            &self.instance,
            &self.process_tree,
            &self.jobs,
            &self.child_agents,
            &self.remote_runs,
            &self.other_writers,
            &self.reconciliation,
        ]
        .iter()
        .all(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()))
    }
}

/// Normalized observation that can be handed to the M4 Core. Adapters can
/// emit broader structured events, but only these frames are eligible for
/// Core observation ingestion.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CoreEventFrame {
    Started,
    Paused,
    QuotaExhausted,
    ScopedExhaustion { scope: crate::continuity::LimitScope },
    Unknown,
    RuntimeExit,
    LocalStop,
    Terminal { outcome: TerminalOutcome },
    Reconciled { outcome: TerminalOutcome, stop: StopEvidence },
}

pub fn valid_public_label(value: &str) -> bool {
    valid_label(value)
}

pub fn valid_event_label(value: &str) -> bool {
    valid_event_id(value)
}
