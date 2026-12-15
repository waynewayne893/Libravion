//! DSH extension boundary for M5-A.
//!
//! No DSH protocol, method, event name, capability, credential or approval
//! behavior is claimed here. A future DSH adapter implements this marker trait
//! plus [`UnifiedAdapter`] in its own module. Until native protocol evidence
//! and explicit Human admission exist, [`DshNotAdmitted`] exposes unknown
//! capabilities and cannot pass the adapter hub's capability gate.

use super::contract::{AdapterRequest, AdapterResponse, UnifiedAdapter};
use super::model::*;

/// A dedicated extension point for the independently developed DSH adapter.
/// It adds no semantics to `UnifiedAdapter`; provider-specific protocol code
/// stays outside the core.
pub trait DshAdapter: UnifiedAdapter {}

/// Honest placeholder for a DSH runtime which has not been admitted.
pub struct DshNotAdmitted {
    identity: AdapterIdentity,
}

impl DshNotAdmitted {
    pub fn new(identity: AdapterIdentity) -> Self {
        Self { identity }
    }

    fn descriptor(&self) -> CapabilityDescriptor {
        let mut descriptor = CapabilityDescriptor::new(self.identity.clone());
        descriptor = descriptor.with(
            AdapterOperation::Capabilities,
            OperationCapability {
                support: Support::Custom,
                evidence: Evidence::StaticVerified,
                availability: Availability::Available,
                admission: Admission::Allowed,
                detail: Some(
                    "Local M5-A descriptor only; all DSH runtime capabilities remain unknown"
                        .into(),
                ),
            },
        );
        for operation in ALL_OPERATIONS {
            if operation == AdapterOperation::Capabilities {
                continue;
            }
            let detail = "No native DSH protocol evidence or Human admission is available in M5-A";
            descriptor = descriptor.with(
                operation,
                OperationCapability {
                    support: Support::Unknown,
                    evidence: Evidence::Unverified,
                    availability: Availability::Unknown,
                    admission: Admission::Blocked,
                    detail: Some(detail.into()),
                },
            );
        }
        descriptor
    }
}

impl UnifiedAdapter for DshNotAdmitted {
    fn identity(&self) -> &AdapterIdentity {
        &self.identity
    }

    fn capabilities(&self) -> CapabilityDescriptor {
        self.descriptor()
    }

    fn call(&mut self, request: AdapterRequest) -> AdapterResult<AdapterResponse> {
        match request {
            AdapterRequest::Capabilities => {
                Ok(AdapterResponse::Capabilities(self.capabilities()))
            }
            _ => Err(AdapterError::NotAdmitted(
                "DSH native protocol evidence, independent review and Human admission are required"
                    .into(),
            )),
        }
    }
}

