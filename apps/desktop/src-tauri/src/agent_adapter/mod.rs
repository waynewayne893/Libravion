//! M5-A · Unified Agent Adapter Core.
//!
//! Offline, provider-neutral adapter core built over the existing M3 Codex
//! runtime and M4 Persistent Goal Core. It contains identities, a validated
//! agent registry, capability/availability/admission gates, a small unified
//! contract, Codex compatibility projection, an honest DSH extension point,
//! a verified Core observation bridge and offline scheduling. Only the
//! explicit native claim_reserved operation requests an M4 claim. The Core
//! remains the sole ownership authority. No outbound dispatch or new live calls.

pub mod acp_schema;
pub mod codex;
pub mod contract;
pub mod core_link;
pub mod dsh;
pub mod dsh_acp;
pub mod hub;
pub mod governance;
pub mod model;
pub mod registry;
pub mod scheduler;
#[cfg(test)]
mod vendor_acp_probe;
#[cfg(test)]
mod tests;

pub use codex::{CodexNativeAdapter, CodexSnapshot};
pub use contract::*;
pub use core_link::{CoreIngest, CoreLink};
pub use dsh::{DshAdapter, DshNotAdmitted};
pub use hub::AdapterHub;
pub use model::*;
pub use registry::AgentRegistry;
pub use scheduler::*;

