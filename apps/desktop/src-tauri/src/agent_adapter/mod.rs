//! M5-A · Unified Agent Adapter Core.
//!
//! Offline, provider-neutral adapter core built over the existing M3 Codex
//! runtime and M4 Persistent Goal Core. It contains identities, a validated
//! agent registry, capability/availability/admission gates, a small unified
//! contract, Codex compatibility projection, an honest DSH extension point,
//! a one-way verified Core observation bridge, and a non-dispatching scheduler
//! input contract.
//!
//! It does not open a new live model call path, read credentials, grant or
//! release M4 ownership, mint Attempts, or change M3 engineering gates.

pub mod codex;
pub mod contract;
pub mod core_link;
pub mod dsh;
pub mod hub;
pub mod model;
pub mod registry;
pub mod scheduler;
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

