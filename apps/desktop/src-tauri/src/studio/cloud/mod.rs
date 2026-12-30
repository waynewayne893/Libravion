//! Studio Cloud & GitHub backend module.
//!
//! Mainline integration contract:
//! - In `apps/desktop/src-tauri/src/studio.rs`, add:
//!   ```rust
//!   pub(crate) mod cloud;
//!   pub(crate) use cloud::*;
//!   ```
//! - In `apps/desktop/src-tauri/src/main.rs`, register in `tauri::generate_handler!`:
//!   ```rust
//!   #[cfg(target_os = "macos")]
//!   studio::cloud_request,
//!   ```
//!
//! Strictly enforces:
//! - No shell interpolation (direct argv execution via `Command::new`).
//! - Explicit authorization required before task submission, billing, or remote writes.
//! - Write-ahead SQLite receipt ledger with anti-resubmit lock when outcome is unknown.
//! - Explicit separation between `live_remote`, `local_receipt_store`, and `synthetic` evidence.

pub mod commands;
pub mod github;
pub mod model;
pub mod providers;
pub mod receipt;
pub mod runner;
pub mod service;

// Glob re-export preserves Tauri v2's generated `__cmd__cloud_request` macro helpers.
pub(crate) use commands::*;
