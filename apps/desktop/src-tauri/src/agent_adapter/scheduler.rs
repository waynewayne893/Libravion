//! Minimal Resource Scheduler input contract and pure eligibility evaluation.
//!
//! This module never selects, ranks or dispatches an agent. It only reports
//! whether one explicit candidate input satisfies the current gates, with a
//! stable blocker list. Model leaderboards and model names are not inputs.

use super::contract::ResourceState;
use super::model::*;
use super::registry::AgentRegistry;
use crate::continuity;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskRequirements {
    pub capability: String,
    pub complexity: u8,
    pub execution_profile: String,
    pub quota_required: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum BlockerReason {
    CallerBlocked(String),
    ExecutionProfileMismatch,
    AgentUnavailable,
    AgentUnknown,
    CapabilityUnsupported,
    CapabilityIneligible,
    CapabilityUnknown,
    AdmissionBlocked,
    AdmissionRestricted,
    AdmissionPending,
    ResourcePoolMissing,
    ResourceBindingMismatch,
    HostAdmissionDenied,
    ResourceUnavailable,
    ResourceUnknown,
    ResourceQuotaUnavailable,
    ResourceQuotaUnknown,
    ResourceCapacityInsufficient,
    ResourceCapacityUnknown,
}

/// Exactly the scheduler inputs requested by M5-A. All fields are explicit:
/// no preference score or implicit model ranking exists.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SchedulerInput {
    pub agent_id: AgentId,
    pub runtime_id: RuntimeId,
    pub account_id: AccountId,
    pub agent_availability: Availability,
    pub capability_eligibility: CapabilityEligibility,
    pub resource_pool: Option<PoolId>,
    pub resource_state: ResourceState,
    pub execution_profile: String,
    pub task_requirements: TaskRequirements,
    /// Adapter declaration only. Never a host grant.
    pub admission_state: Admission,
    pub blocker_reason: Option<BlockerReason>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SchedulerDecision {
    pub eligible: bool,
    pub blockers: Vec<BlockerReason>,
    /// Explicitly false: M5-A does not implement automatic dispatch.
    pub automatic_dispatch: bool,
}

/// A preview is a local eligibility calculation only. There is no live
/// execution profile admitted by the M5-A host.
pub fn evaluate(registry: &AgentRegistry, input: &SchedulerInput) -> SchedulerDecision {
    let mut blockers = Vec::new();
    if let Some(reason) = &input.blocker_reason {
        blockers.push(reason.clone());
    }
    if input.execution_profile != input.task_requirements.execution_profile {
        blockers.push(BlockerReason::ExecutionProfileMismatch);
    }
    match input.agent_availability {
        Availability::Available => {}
        Availability::Unavailable => blockers.push(BlockerReason::AgentUnavailable),
        Availability::Unknown => blockers.push(BlockerReason::AgentUnknown),
    }
    match input.capability_eligibility {
        CapabilityEligibility::Eligible => {}
        CapabilityEligibility::Ineligible => blockers.push(BlockerReason::CapabilityIneligible),
        CapabilityEligibility::Unknown => blockers.push(BlockerReason::CapabilityUnknown),
    }
    match input.admission_state {
        Admission::Allowed => {}
        Admission::Blocked => blockers.push(BlockerReason::AdmissionBlocked),
        Admission::Restricted => blockers.push(BlockerReason::AdmissionRestricted),
        Admission::Pending => blockers.push(BlockerReason::AdmissionPending),
    }
    if input.execution_profile != "offline" {
        blockers.push(BlockerReason::HostAdmissionDenied);
    }
    match &input.resource_pool {
        None => blockers.push(BlockerReason::ResourcePoolMissing),
        Some(pool) => {
            // SchedulerInput can be deserialized or changed after projection.
            let bound = registry.runtime(&input.runtime_id).is_some_and(|runtime| {
                runtime.agent_id == input.agent_id
                    && runtime.account_id == input.account_id
                    && registry.verify_pool(runtime, pool).is_ok()
            });
            if !bound {
                blockers.push(BlockerReason::ResourceBindingMismatch);
            }
        }
    }
    match input.resource_state.availability {
        Availability::Available => {}
        Availability::Unavailable => blockers.push(BlockerReason::ResourceUnavailable),
        Availability::Unknown => blockers.push(BlockerReason::ResourceUnknown),
    }
    if input.task_requirements.quota_required {
        match input.resource_state.quota {
            Availability::Available => {}
            Availability::Unavailable => blockers.push(BlockerReason::ResourceQuotaUnavailable),
            Availability::Unknown => blockers.push(BlockerReason::ResourceQuotaUnknown),
        }
    }
    match input.resource_state.capacity {
        None => blockers.push(BlockerReason::ResourceCapacityUnknown),
        Some(capacity) if capacity < u16::from(input.task_requirements.complexity) => {
            blockers.push(BlockerReason::ResourceCapacityInsufficient)
        }
        Some(_) => {}
    }
    SchedulerDecision {
        eligible: blockers.is_empty(),
        blockers,
        automatic_dispatch: false,
    }
}

fn map_m4_availability(value: &continuity::Availability) -> Availability {
    match value {
        continuity::Availability::Available => Availability::Available,
        continuity::Availability::Unavailable => Availability::Unavailable,
        continuity::Availability::Unknown => Availability::Unknown,
    }
}

/// Builds a scheduler input from M4's existing `Resource`/`Task` declarations
/// plus the current adapter descriptor. It only reads data; it does not call
/// M4 `claim` or start an agent.
pub fn from_m4_resource(
    registry: &AgentRegistry,
    descriptor: &CapabilityDescriptor,
    runtime_id: &RuntimeId,
    resource: &continuity::Resource,
    task: &continuity::Task,
    execution_profile: &str,
) -> AdapterResult<SchedulerInput> {
    descriptor.validate()?;
    let runtime = registry
        .runtime(runtime_id)
        .ok_or_else(|| AdapterError::NotFound(format!("runtime {runtime_id}")))?;
    if runtime.provider_id != descriptor.identity.provider_id
        || runtime.agent_id != descriptor.identity.agent_id
        || runtime.adapter_id != descriptor.identity.adapter_id
        || runtime.adapter_version != descriptor.identity.adapter_version
    {
        return Err(AdapterError::IdentityMismatch(
            "descriptor does not match scheduler runtime".into(),
        ));
    }
    if resource.agent != runtime.agent_id.as_str() {
        return Err(AdapterError::IdentityMismatch(
            "M4 resource agent does not match runtime".into(),
        ));
    }
    let resource_pool = match &resource.pool {
        Some(value) => {
            let pool = PoolId::new(value.clone())?;
            registry.verify_pool(runtime, &pool)?;
            Some(pool)
        }
        None => None,
    };
    let start = descriptor.get(AdapterOperation::Start);
    let task_capability_matches = resource.capabilities.contains(&task.capability);
    let profile_matches = resource
        .profiles
        .iter()
        .any(|profile| profile == execution_profile);
    let capacity_matches = resource.capacity >= task.complexity;
    let capability_eligibility =
        if task_capability_matches && profile_matches && capacity_matches {
            start.eligibility()
        } else {
            CapabilityEligibility::Ineligible
        };
    Ok(SchedulerInput {
        agent_id: runtime.agent_id.clone(),
        runtime_id: runtime.id.clone(),
        account_id: runtime.account_id.clone(),
        agent_availability: map_m4_availability(&resource.availability),
        capability_eligibility,
        resource_pool,
        resource_state: ResourceState {
            availability: map_m4_availability(&resource.availability),
            quota: map_m4_availability(&resource.quota),
            capacity: Some(u16::from(resource.capacity)),
            detail: None,
        },
        execution_profile: execution_profile.to_owned(),
        task_requirements: TaskRequirements {
            capability: task.capability.clone(),
            complexity: task.complexity,
            execution_profile: execution_profile.to_owned(),
            // M4 Resource::evaluate treats Unknown quota as blocking.
            quota_required: true,
        },
        admission_state: start.admission,
        blocker_reason: None,
    })
}
