//! Compatibility adapter for the existing M3 Codex runtime.
//!
//! This is intentionally a thin projection. It does not implement JSON-RPC,
//! spawn a process, read credentials, discover models itself, or replace the
//! existing policy/session/process-host flow. Dynamic discovery, reasoning
//! effort, events and stop verdicts are taken from the existing M3 types and
//! transformed into the vendor-neutral contract.

use super::contract::*;
use super::model::*;
use crate::events::Events;
use crate::native::{self, Catalog, ModelSpec};
use crate::runtime;
use serde_json::{json, Value};

#[derive(Clone, Debug, Default)]
pub struct CodexSnapshot {
    pub connected: bool,
    pub access_blocked: bool,
    pub access_warning: Option<String>,
    pub catalog: Option<Catalog>,
}

#[derive(Clone)]
pub struct CodexNativeAdapter {
    identity: AdapterIdentity,
    pool: Option<PoolId>,
    snapshot: CodexSnapshot,
    runtime_id: Option<RuntimeId>,
}

fn capability(
    support: Support,
    evidence: Evidence,
    availability: Availability,
    admission: Admission,
    detail: &str,
) -> OperationCapability {
    OperationCapability {
        support,
        evidence,
        availability,
        admission,
        detail: Some(detail.to_owned()),
    }
}

impl CodexNativeAdapter {
    pub fn new(
        identity: AdapterIdentity,
        pool: Option<PoolId>,
        snapshot: CodexSnapshot,
    ) -> AdapterResult<Self> {
        let runtime_id = snapshot
            .catalog
            .as_ref()
            .map(|catalog| RuntimeId::new(catalog.runtime_id.clone()))
            .transpose()?;
        Ok(Self {
            identity,
            pool,
            snapshot,
            runtime_id,
        })
    }

    pub fn from_catalog(
        identity: AdapterIdentity,
        pool: Option<PoolId>,
        catalog: Catalog,
    ) -> AdapterResult<Self> {
        Self::new(
            identity,
            pool,
            CodexSnapshot {
                connected: true,
                access_blocked: false,
                access_warning: None,
                catalog: Some(catalog),
            },
        )
    }

    pub fn runtime_id(&self) -> Option<&RuntimeId> {
        self.runtime_id.as_ref()
    }

    pub fn snapshot(&self) -> &CodexSnapshot {
        &self.snapshot
    }

    fn runtime_availability(&self) -> Availability {
        if self.snapshot.access_blocked {
            Availability::Unavailable
        } else if self.snapshot.connected {
            Availability::Available
        } else {
            Availability::Unknown
        }
    }

    fn model_descriptor(&self, model: &ModelSpec) -> AdapterResult<ModelDescriptor> {
        let reasoning = match model.reasoning_capability {
            native::ReasoningCapability::Supported => ReasoningCapability::Supported,
            native::ReasoningCapability::Unsupported => ReasoningCapability::Unsupported,
            native::ReasoningCapability::Unknown => ReasoningCapability::Unknown,
        };
        Ok(ModelDescriptor {
            identity: ModelId::new(model.model.clone())?,
            source_id: model.id.clone(),
            provider_id: self.identity.provider_id.clone(),
            agent_id: self.identity.agent_id.clone(),
            display_name: if model.display_name.trim().is_empty() {
                model.model.clone()
            } else {
                model.display_name.clone()
            },
            reasoning,
            supported_reasoning_efforts: model
                .supported_reasoning_efforts
                .iter()
                .map(|option| ReasoningEffortOption {
                    value: option.value.clone(),
                    description: option.description.clone(),
                })
                .collect(),
            default_reasoning_effort: model.default_reasoning_effort.clone(),
        })
    }

    pub fn model_descriptors(&self) -> AdapterResult<Vec<ModelDescriptor>> {
        let catalog = self.snapshot.catalog.as_ref().ok_or_else(|| {
            AdapterError::Unavailable(AdapterOperation::ModelDiscovery, Availability::Unknown)
        })?;
        catalog
            .models
            .iter()
            .map(|model| self.model_descriptor(model))
            .collect()
    }

    fn health(&self) -> AdapterHealth {
        if self.snapshot.access_blocked {
            AdapterHealth {
                availability: Availability::Unavailable,
                connected: self.snapshot.connected,
                detail: self
                    .snapshot
                    .access_warning
                    .clone()
                    .or_else(|| Some("M3 access gate blocks Codex startup".into())),
            }
        } else if self.snapshot.connected {
            AdapterHealth {
                availability: Availability::Available,
                connected: true,
                detail: Some(
                    "Existing M3 runtime connection snapshot; strict Medium IL is not verified"
                        .into(),
                ),
            }
        } else {
            AdapterHealth {
                availability: Availability::Unknown,
                connected: false,
                detail: Some(
                    "No live Codex runtime snapshot; M5-A does not initiate a connection".into(),
                ),
            }
        }
    }

    fn quota(&self) -> ResourceReadout {
        ResourceReadout {
            pool: self.pool.clone(),
            state: ResourceState {
                availability: Availability::Unknown,
                quota: Availability::Unknown,
                capacity: None,
                detail: Some(
                    "M5-A does not re-query account quotas; M3's ordinaryUsageAllowed gate and \
                     existing M4 Resource checks remain authoritative"
                        .into(),
                ),
            },
            detail: Some(
                "Resource status is Unknown until an authorized runtime observation supplies it"
                    .into(),
            ),
        }
    }

    /// Preserve the M3 `runtime::Request` shape without spawning or sending.
    pub fn to_runtime_request(&self, request: &StartRequest) -> AdapterResult<runtime::Request> {
        request.validate()?;
        if self.runtime_id.as_ref() != Some(&request.runtime_id) {
            return Err(AdapterError::IdentityMismatch("Codex runtime id".into()));
        }
        let catalog = self.snapshot.catalog.as_ref().ok_or_else(|| {
            AdapterError::Unavailable(AdapterOperation::Start, Availability::Unknown)
        })?;
        if request.catalog_epoch != Some(catalog.epoch) {
            return Err(AdapterError::InvalidRequest(
                "catalog_epoch must equal the captured M3 catalog epoch".into(),
            ));
        }
        if !catalog
            .models
            .iter()
            .any(|model| model.model == request.model_id.as_str())
        {
            return Err(AdapterError::InvalidRequest(
                "model is not in the dynamically discovered M3 catalog".into(),
            ));
        }
        Ok(runtime::Request {
            runtime_id: request.runtime_id.as_str().to_owned(),
            catalog_epoch: catalog.epoch,
            request_id: request.request_id.clone(),
            session: request.session_id.as_i64()?,
            model: request.model_id.as_str().to_owned(),
            effort: request.requested_effort.clone(),
            prompt: request.prompt.clone(),
        })
    }

    /// Reverse projection for an already-bound M4 attempt. This preserves the
    /// exact request UUID, session, model and optional effort fields.
    pub fn from_runtime_request(
        &self,
        request: &runtime::Request,
        binding: CoreExecutionBinding,
        account_id: AccountId,
    ) -> AdapterResult<StartRequest> {
        if let Some(runtime_id) = &self.runtime_id {
            if runtime_id.as_str() != request.runtime_id {
                return Err(AdapterError::IdentityMismatch("Codex runtime id".into()));
            }
        }
        let result = StartRequest {
            binding,
            runtime_id: RuntimeId::new(request.runtime_id.clone())?,
            account_id,
            session_id: SessionId::from_i64(request.session)?,
            request_id: request.request_id.clone(),
            model_id: ModelId::new(request.model.clone())?,
            requested_effort: request.effort.clone(),
            prompt: request.prompt.clone(),
            catalog_epoch: Some(request.catalog_epoch),
        };
        result.validate()?;
        Ok(result)
    }

    /// Preserve M3 Runtime Event v1 fields as the neutral structured event.
    /// This performs no I/O. Correlation with M4 requires a separate,
    /// explicitly verified `CoreEventClaim`.
    pub fn runtime_event_v1(
        &self,
        account_id: AccountId,
        envelope: &Value,
    ) -> AdapterResult<AdapterEvent> {
        if envelope["version"] != json!(1) {
            return Err(AdapterError::InvalidRequest(
                "unsupported Runtime Event version".into(),
            ));
        }
        let runtime = self.runtime_id.as_ref().ok_or_else(|| {
            AdapterError::Unavailable(AdapterOperation::Events, Availability::Unknown)
        })?;
        let runtime_value = envelope["runtimeId"]
            .as_str()
            .filter(|value| !value.is_empty())
            .ok_or_else(|| AdapterError::InvalidRequest("missing runtimeId".into()))?;
        if runtime_value != runtime.as_str() {
            return Err(AdapterError::IdentityMismatch("Runtime Event runtimeId".into()));
        }
        let seq = envelope["seq"]
            .as_u64()
            .filter(|value| *value > 0)
            .ok_or_else(|| AdapterError::InvalidRequest("missing Runtime Event seq".into()))?;
        let kind = envelope["kind"]
            .as_str()
            .filter(|value| !value.trim().is_empty())
            .ok_or_else(|| AdapterError::InvalidRequest("missing Runtime Event kind".into()))?;
        let session_id = match &envelope["sessionId"] {
            Value::Null => None,
            value => Some(SessionId::from_i64(value.as_i64().ok_or_else(|| {
                AdapterError::InvalidRequest("invalid Runtime Event sessionId".into())
            })?)?),
        };
        let optional_text = |key: &str| -> Option<String> {
            envelope[key]
                .as_str()
                .filter(|value| !value.is_empty())
                .map(str::to_owned)
        };
        Ok(AdapterEvent {
            event_id: format!("{}:{seq}", runtime.as_str()),
            sequence: Some(seq),
            observed_at: None,
            identity: self.identity.clone(),
            runtime_id: runtime.clone(),
            account_id,
            session_id,
            request_id: optional_text("requestId"),
            thread_id: optional_text("threadId"),
            turn_id: optional_text("turnId"),
            kind: kind.to_owned(),
            payload: envelope.get("data").cloned().unwrap_or(Value::Null),
            evidence_refs: Vec::new(),
            core_claim: None,
        })
    }

    /// Read the existing five-field M3 stop/cancel binding from a live
    /// `Events` journal and project it without changing its semantics.
    pub fn execution_identity_from_events(
        &self,
        events: &Events,
    ) -> AdapterResult<Option<ExecutionIdentity>> {
        let Some(binding) = events.binding() else {
            return Ok(None);
        };
        if let Some(runtime) = &self.runtime_id {
            if runtime.as_str() != binding.runtime_id {
                return Err(AdapterError::IdentityMismatch(
                    "Runtime Event binding runtimeId".into(),
                ));
            }
        }
        let identity = ExecutionIdentity {
            runtime_id: RuntimeId::new(binding.runtime_id)?,
            session_id: SessionId::from_i64(binding.session_id)?,
            request_id: binding.request_id,
            thread_id: binding.thread_id,
            turn_id: binding.turn_id,
        };
        identity.validate()?;
        Ok(Some(identity))
    }

    /// Existing M3 stop verdict is preserved; only confirmed terminal AND
    /// proven tree exit yields STOP_CONFIRMED. Everything else stays unknown.
    pub fn stop_state(stop: &crate::stop::Stop, tree_exited: bool) -> StopState {
        match stop.verdict(tree_exited) {
            "stop.confirmed" => StopState::StopConfirmed,
            _ => StopState::StopUnknown,
        }
    }
}

impl UnifiedAdapter for CodexNativeAdapter {
    fn identity(&self) -> &AdapterIdentity {
        &self.identity
    }

    fn capabilities(&self) -> CapabilityDescriptor {
        let runtime_available = self.runtime_availability();
        let blocked = self.snapshot.access_blocked;
        let (model_availability, model_admission) = if self.snapshot.catalog.is_some() {
            (Availability::Available, Admission::Allowed)
        } else {
            (Availability::Unknown, Admission::Pending)
        };
        let local_only = "Existing M3 guard/policy path governs this operation; M5-A exposes no new \
                          live invocation path";
        let mut descriptor = CapabilityDescriptor::new(self.identity.clone());
        for (operation, capability) in [
            (
                AdapterOperation::Capabilities,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    Availability::Available,
                    Admission::Allowed,
                    "Provider-neutral descriptor over the existing M3 adapter",
                ),
            ),
            (
                AdapterOperation::Health,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    Availability::Available,
                    Admission::Allowed,
                    "Projects the existing M3 access/connection snapshot without I/O",
                ),
            ),
            (
                AdapterOperation::Quota,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    Availability::Unknown,
                    Admission::Pending,
                    "M3 checks ordinaryUsageAllowed during send; no verified structured quota API is exposed here",
                ),
            ),
            (
                AdapterOperation::RuntimeLifecycle,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    if blocked {
                        Availability::Unavailable
                    } else {
                        Availability::Available
                    },
                    Admission::Restricted,
                    local_only,
                ),
            ),
            (
                AdapterOperation::ModelDiscovery,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    model_availability,
                    model_admission,
                    "Maps the existing dynamic ModelSpec list; no hardcoded model names or capabilities",
                ),
            ),
            (
                AdapterOperation::SessionCreate,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    runtime_available,
                    Admission::Restricted,
                    local_only,
                ),
            ),
            (
                AdapterOperation::Start,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    runtime_available,
                    Admission::Restricted,
                    "Chat-only M3 send remains behind existing guard; strict Medium IL remains unverified",
                ),
            ),
            (
                AdapterOperation::Status,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    runtime_available,
                    Admission::Restricted,
                    local_only,
                ),
            ),
            (
                AdapterOperation::Events,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    runtime_available,
                    Admission::Restricted,
                    "Runtime Event v1 is projected without changing its semantics",
                ),
            ),
            (
                AdapterOperation::Approval,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    runtime_available,
                    Admission::Blocked,
                    "M3 observes provider approval requests and auto-denies; no grant path",
                ),
            ),
            (
                AdapterOperation::Cancel,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    runtime_available,
                    Admission::Restricted,
                    "M3 single-scope cancellation remains on the existing host path",
                ),
            ),
            (
                AdapterOperation::Checkpoint,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    runtime_available,
                    Admission::Restricted,
                    "Same-host runtime facts only; engineering continuation still requires M4 verification",
                ),
            ),
            (
                AdapterOperation::Resume,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    runtime_available,
                    Admission::Restricted,
                    "M3 session continuity remains authoritative; M5-A does not mint a new Attempt",
                ),
            ),
            (
                AdapterOperation::Receipt,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    runtime_available,
                    Admission::Restricted,
                    local_only,
                ),
            ),
            (
                AdapterOperation::Reconcile,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    runtime_available,
                    Admission::Restricted,
                    "M3 positive native-turn reconciliation remains behind its existing guard",
                ),
            ),
            (
                AdapterOperation::VerifyStop,
                capability(
                    Support::Native,
                    Evidence::StaticVerified,
                    runtime_available,
                    Admission::Restricted,
                    "M3 local stop evidence only; full six-scope stop proof must still pass M4",
                ),
            ),
        ] {
            descriptor = descriptor.with(operation, capability);
        }
        descriptor
    }

    fn call(&mut self, request: AdapterRequest) -> AdapterResult<AdapterResponse> {
        let operation = request.operation();
        match request {
            AdapterRequest::Capabilities => {
                Ok(AdapterResponse::Capabilities(self.capabilities()))
            }
            AdapterRequest::Health => Ok(AdapterResponse::Health(self.health())),
            AdapterRequest::Quota => Ok(AdapterResponse::Quota(self.quota())),
            AdapterRequest::ModelDiscovery => {
                Ok(AdapterResponse::Models(self.model_descriptors()?))
            }
            _ => Err(AdapterError::HostPathOnly(operation)),
        }
    }
}
