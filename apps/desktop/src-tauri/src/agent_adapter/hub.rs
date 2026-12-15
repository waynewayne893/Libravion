//! The only dispatch entry for unified adapter operations. It applies the
//! default-deny capability gate before delegating to an adapter implementation
//! and verifies that the response matches the requested operation domain.

use super::codex::CodexNativeAdapter;
use super::contract::{AdapterRequest, AdapterResponse, UnifiedAdapter};
use super::model::*;
use super::registry::AgentRegistry;
use std::collections::BTreeMap;

/// Set by the host at registration, never parsed from a descriptor or request.
enum HostPolicy {
    DescriptorOnly,
    OfflineProjection,
    CodexSnapshot,
    #[cfg(test)]
    FixtureEvents,
}

impl HostPolicy {
    fn authorize(&self, operation: AdapterOperation) -> AdapterResult<()> {
        use AdapterOperation::*;
        match (self, operation) {
            (_, Capabilities) => Ok(()),
            (Self::CodexSnapshot, Health | ModelDiscovery) => Ok(()),
            #[cfg(test)]
            (Self::FixtureEvents, Events) => Ok(()),
            _ => Err(AdapterError::AuthorizationDenied),
        }
    }
}

struct Projection(CapabilityDescriptor);

impl UnifiedAdapter for Projection {
    fn identity(&self) -> &AdapterIdentity { &self.0.identity }
    fn capabilities(&self) -> CapabilityDescriptor { self.0.clone() }
    fn call(&mut self, _: AdapterRequest) -> AdapterResult<AdapterResponse> {
        Err(AdapterError::AuthorizationDenied)
    }
}

struct Registration {
    adapter: Box<dyn UnifiedAdapter>,
    policy: HostPolicy,
}

pub struct AdapterHub {
    registry: AgentRegistry,
    adapters: BTreeMap<AdapterIdentity, Registration>,
}

impl AdapterHub {
    pub fn new(registry: AgentRegistry) -> Self {
        Self {
            registry,
            adapters: BTreeMap::new(),
        }
    }

    pub fn registry(&self) -> &AgentRegistry {
        &self.registry
    }

    pub fn register_adapter(&mut self, adapter: Box<dyn UnifiedAdapter>) -> AdapterResult<()> {
        self.register(adapter, HostPolicy::DescriptorOnly)
    }

    // Native planning snapshots never enter the invocation path for Start.
    pub fn register_projection(&mut self, descriptor: CapabilityDescriptor) -> AdapterResult<()> {
        self.register(Box::new(Projection(descriptor)), HostPolicy::OfflineProjection)
    }

    pub(super) fn admits_projection(&self, id: &AdapterIdentity) -> bool {
        self.adapters.get(id).is_some_and(|r| matches!(r.policy, HostPolicy::OfflineProjection))
    }

    /// Only the concrete, offline M3 projection can receive this policy.
    pub fn register_codex_snapshot(&mut self, adapter: CodexNativeAdapter) -> AdapterResult<()> {
        self.register(Box::new(adapter), HostPolicy::CodexSnapshot)
    }

    #[cfg(test)]
    pub(super) fn register_event_fixture(&mut self, adapter: Box<dyn UnifiedAdapter>) -> AdapterResult<()> {
        self.register(adapter, HostPolicy::FixtureEvents)
    }

    fn register(&mut self, adapter: Box<dyn UnifiedAdapter>, policy: HostPolicy) -> AdapterResult<()> {
        let identity = adapter.identity().clone();
        self.registry.verify_identity(&identity)?;
        if self.adapters.contains_key(&identity) {
            return Err(AdapterError::Duplicate(format!(
                "adapter instance {} for {}",
                identity.adapter_version, identity.agent_id
            )));
        }
        let descriptor = adapter.capabilities();
        if descriptor.identity != identity {
            return Err(AdapterError::IdentityMismatch(
                "capability descriptor identity".into(),
            ));
        }
        descriptor.validate()?;
        self.adapters.insert(identity, Registration { adapter, policy });
        Ok(())
    }

    pub fn identities(&self) -> impl Iterator<Item = &AdapterIdentity> {
        self.adapters.keys()
    }

    pub fn descriptor(&self, identity: &AdapterIdentity) -> AdapterResult<CapabilityDescriptor> {
        let registration = self
            .adapters
            .get(identity)
            .ok_or_else(|| AdapterError::NotFound("adapter instance".into()))?;
        let descriptor = registration.adapter.capabilities();
        descriptor.validate()?;
        if descriptor.identity != *identity {
            return Err(AdapterError::IdentityMismatch(
                "capability descriptor identity".into(),
            ));
        }
        Ok(descriptor)
    }

    pub fn capability(
        &self,
        identity: &AdapterIdentity,
        operation: AdapterOperation,
    ) -> AdapterResult<OperationCapability> {
        Ok(self.descriptor(identity)?.get(operation))
    }

    /// Apply the capability gate, invoke the adapter, then verify response
    /// shape. Unknown operations are absent from the descriptor and fail
    /// closed without invoking adapter code.
    pub fn invoke(
        &mut self,
        identity: &AdapterIdentity,
        request: AdapterRequest,
    ) -> AdapterResult<AdapterResponse> {
        let operation = request.operation();
        let descriptor = self.descriptor(identity)?;
        descriptor.gate(operation)?;
        let registration = self.adapters.get_mut(identity)
            .ok_or_else(|| AdapterError::NotFound("adapter instance".into()))?;
        registration.policy.authorize(operation)?;
        if operation == AdapterOperation::Capabilities {
            return Ok(AdapterResponse::Capabilities(descriptor));
        }
        let response = registration.adapter.call(request)?;
        if !response.matches_operation(operation) {
            return Err(AdapterError::Invalid(format!(
                "adapter returned the wrong response domain for {operation}"
            )));
        }
        Ok(response)
    }
}

