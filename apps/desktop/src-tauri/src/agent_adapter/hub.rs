//! The only dispatch entry for unified adapter operations. It applies the
//! default-deny capability gate before delegating to an adapter implementation
//! and verifies that the response matches the requested operation domain.

use super::contract::{AdapterRequest, AdapterResponse, UnifiedAdapter};
use super::model::*;
use super::registry::AgentRegistry;
use std::collections::BTreeMap;

pub struct AdapterHub {
    registry: AgentRegistry,
    adapters: BTreeMap<AdapterIdentity, Box<dyn UnifiedAdapter>>,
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
        self.adapters.insert(identity, adapter);
        Ok(())
    }

    pub fn identities(&self) -> impl Iterator<Item = &AdapterIdentity> {
        self.adapters.keys()
    }

    pub fn descriptor(&self, identity: &AdapterIdentity) -> AdapterResult<CapabilityDescriptor> {
        let adapter = self
            .adapters
            .get(identity)
            .ok_or_else(|| AdapterError::NotFound("adapter instance".into()))?;
        let descriptor = adapter.capabilities();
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
        let adapter = self
            .adapters
            .get_mut(identity)
            .ok_or_else(|| AdapterError::NotFound("adapter instance".into()))?;
        let descriptor = adapter.capabilities();
        descriptor.validate()?;
        if descriptor.identity != *identity {
            return Err(AdapterError::IdentityMismatch(
                "capability descriptor identity".into(),
            ));
        }
        descriptor.gate(operation)?;
        let response = adapter.call(request)?;
        if !response.matches_operation(operation) {
            return Err(AdapterError::Invalid(format!(
                "adapter returned the wrong response domain for {operation}"
            )));
        }
        Ok(response)
    }
}

