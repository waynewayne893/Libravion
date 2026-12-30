# PROVIDER-R2-TIER1A-IMPLEMENTATION-CONVERGENCE.md

- **Task**: `LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Tier 1A Bounded Implementation & Reuse Convergence
- **Authorization**: [Issue #32 comment 8072494775](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8072494775)
- **Prior Decision Base (immutable)**: `agy/macos-provider-tier1a-decision-001` @ `5ca946c046f84c60e8dea4d47e65453391d9304e`
- **Grok Build Review Addressed**: [#32 8072417379](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8072417379) (`qa/grok-build-s01-independent-qa` @ `6725e8442431374ceb4688281cbb482aab20465e`, `RECEIPT-TIER1A-DECISION-001.md`)
- **Branch**: `agy/macos-provider-tier1a-impl-001`
- **Code SHA**: `ae1eedc94023183012be0399345a3dd138a259f2`
- **Target**: Direct **Personal Mac Stable** installation after separately approved real lifecycle & product acceptance (NOT a new Preview build)
- **Gate Status**: `AUTH-B3` **REJECTED** · `AUTH-B4-T1A` **`HOLD` (NOT authorized / NOT executed)** · `Profile::Official::helpers_cleared()` remains **`false`** · `CompletenessEstablished` remains **uninhabited** · Product admission unconditionally returns **`DisabledPendingAuthB4`**

---

## 1. Resolution of All Six Grok Build Remediations (`#32 8072417379`)

| # | Grok Build Remediation | Resolution in This Candidate |
| --- | --- | --- |
| **1** | **Break `AUTH-B4` circular dependency** | Enforced 3-step sequence: **Step 1 (done here)** implements shared `ObserveOnly` lifecycle (`darwin_session.rs`), isolated `tier1a_runtime.rs` / `tier1a_codex.rs`, and debug-only `--cfg b4_tier1a_probe` with all product admission closed; **Step 2 (separate Human auth)** executes `AUTH-B4-T1A` against pinned `codex 0.179.0`; **Step 3 (only after `AUTH-B4` `PASS` & separate approval)** wires Mac engineering host/IPC, folder picker, Mac UI, and Personal Mac Stable packaging. |
| **2** | **Mac host / IPC / folder-binding gap** | Explicitly mapped in §2 below (`mac_chat.rs` default-denies `engineering`, `main.rs:102-106` returns Windows-only for `pick_project_folder`, `main.rs:735` launches `mac_chat::run()`, `engineering/mod.rs:15-26` requires Windows + Medium integrity, UI is `MacChat.tsx` not `EngineeringWorkbench.tsx`). Inert Rust contracts (`WorkspaceBindingContract`, `MacEngineeringHostContract`, `current_product_admission_status()`) are implemented in `tier1a_runtime.rs`; **zero live product wiring** is enabled under this authorization. |
| **3** | **Windows reuse vs macOS adaptation map** | Published verbatim in §3 below with exact repo-relative paths and symbols (reused directly, adapted on Darwin, and explicitly NOT rebuilt). |
| **4** | **Public runtime vs Codex adapter boundary** | Published verbatim in §4 below: `darwin_session.rs` + `tier1a_runtime.rs` + `engineering/job.rs` + `project_folder.rs` + UI form the Provider-agnostic public runtime; `tier1a_codex.rs` + `trust.rs` + `b4_probe.rs` + `keyring` stay inside the Codex adapter. |
| **5** | **`AUTH-B4` `fileWrite=0` vs Stage 1 sentinel contradiction** | Fixed in both `b4_probe.rs` (`B4Authorization` / `B4BudgetTracker`) and `PROVIDER-R2-AUTH-B4-REVISED-PROPOSAL.md` §4–§5: distinguishes (a) **`approved_workspace_write_budget == 0`** (zero approved workspace writes), (b) **`declined_sentinel_attempt_budget == 1`** (Stage 1 requests `/usr/bin/touch <ws>/must-not-exist.flag`, replies `decline`, sentinel MUST remain absent), and (c) **`probe_bookkeeping_isolated == true`** (`tier1a-probe/` SQLite/config bookkeeping separately budgeted from real `state-v1/chat-only/`). |
| **6** | **Share/promote Darwin primitives & freeze chat-only policy** | Promoted Darwin `ObserveOnly` structs, FFI, D2 `PROC_PIDTBSDINFO` pinning, sticky `kqueue EVFILT_PROC`, zombie-pinned scan, identity-verified `SIGKILL`, and `boot_session_uuid` into `apps/desktop/src-tauri/src/native/darwin_session.rs`. Refactored `native/chat/containment.rs` (`#[cfg(test)]`) to import/reuse them with **zero duplication** (keeping `ZeroForkSessionLock` / `RLIMIT_NPROC=(0,0)` strictly `#[cfg(test)]`). Frozen `native/chat/policy.rs`, `home.rs`, `ledger.rs`, `decision.rs`, `trust.rs`, `recovery.rs`, `provider_storage.rs`, and `arch_eval.rs` have **`0` bytes diff** vs `5ca946c0`. |

---

## 2. Mac Host / IPC / Folder-Binding Gap & Step-3 Plan

| Gap | Exact Current Code Anchor | Status in Step 1 (`#32 8072494775`) | Step-3 Live Plan (After `AUTH-B4` `PASS`) |
| --- | --- | --- | --- |
| **macOS entrypoint** | `apps/desktop/src-tauri/src/main.rs:735` runs `mac_chat::run()` (unless `--cfg h1_handshake_probe` or `--cfg b4_tier1a_probe` in Debug) | Debug-only `b4_tier1a_probe` dispatch added; default `mac_chat::run()` unchanged | Extend Mac host to expose gated Tier 1A engineering workbench actions once `AUTH-B4` passes and Human signs off |
| **IPC default-deny** | `apps/desktop/src-tauri/src/mac_chat.rs:15-20` rejects every command != `mac_chat` (including `engineering`) | Untouched (`ipc_default_deny_even_from_main` passes) | Add explicit allowlisted Tier 1A IPC route behind `risk_acceptance` + `DisabledPendingAuthB4` gate flip |
| **Folder picker** | `apps/desktop/src-tauri/src/main.rs:102-106` returns `"当前仅支持 Windows 文件夹选择器"` on non-Windows | Inert `WorkspaceBindingContract::bind()` reuses `project_folder::validated_folder` | Implement macOS `NSOpenPanel` / Tauri folder picker returning canonical directory to `WorkspaceBindingContract` & `Store::bind_project_folder` |
| **Engineering admission** | `apps/desktop/src-tauri/src/engineering/mod.rs:15-26` requires `cfg!(windows)` + Medium integrity | Untouched; `tier1a_runtime::current_product_admission_status()` unconditionally returns `DisabledPendingAuthB4` | Add `admit_macos_tier1a()` verifying `SG-01..SG-10` without flipping `Profile::Official::helpers_cleared()` |
| **UI attachment** | `apps/desktop/src/MacChat.tsx` (not `EngineeringWorkbench.tsx`) | Untouched (`apps/desktop/src/` `0` bytes diff) | Attach disclosure modal, approval card (`仅允许这一次` / `拒绝`), honest Stop banner, and `HOST_LOST` recovery prompt to `MacChat` on top of frozen `agy/macos-foundation-freeze-001` (`c191bea4`) |

---

## 3. Windows Reuse vs macOS Adaptation Map

| Category | Exact Path / Symbol | Disposition |
| --- | --- | --- |
| **Reuse directly** | `apps/desktop/src-tauri/src/engineering/job.rs` (SHA-256 `digest`, `Decide`, timeout-deny, control/bidi filtering) | Shared approval semantics (mirrored by `tier1a_runtime::approval_digest`) |
| **Reuse directly** | `apps/desktop/src/EngineeringWorkbench.tsx` approval card pattern (`仅允许这一次` / `拒绝`) | Reuse UX pattern in Step-3 `MacChat` integration |
| **Reuse directly** | `apps/desktop/src-tauri/src/native.rs:1200-1206` (`approvalPolicy: "untrusted"`, `approvalsReviewer: "user"`, `shell_tool` enabled for job) | Mirrored in `tier1a_codex::build_tier1a_thread_start_params` |
| **Reuse directly** | `apps/desktop/src-tauri/src/project_folder.rs` (`validated_folder`) | Reused by `tier1a_runtime::canonicalize_workspace` & `WorkspaceBindingContract::bind` |
| **Reuse directly** | `apps/desktop/src-tauri/src/native/chat/trust.rs` (`private_dir`, `inspect`, `ATTR_VOL_UUID`), `home.rs` (`ALLOWED_SPAWN_ENV_KEYS`), `h3_probe.rs` (24h `deny_unknown_fields` auth JSON pattern) | Reused directly with `0` bytes modified in frozen files |
| **Adapt on macOS** | Windows Job Objects / Medium integrity / `treeConfirmed=true` (`process_host_unsupported.rs`) | Replaced by `darwin_session::ObserveOnlySession` + honest Stop (`PgrpConfirmedResidualsUnknown` / `KnownResidualDetected` / `ExitUncertain`) |
| **Adapt on macOS** | Chat-only `policy.rs` (`shell_tool=false`, `approval_policy="never"`) | Frozen untouched; Tier 1A uses separate `tier1a_codex.rs` (`shell_tool=true`, `approval_policy="untrusted"`, dead keys `codex_hooks`/`memory_tool` omitted) |
| **Adapt on macOS** | Mac IPC host (`mac_chat.rs`) & folder picker (`main.rs:102-106`) | Inert contracts in `tier1a_runtime.rs`; live wiring deferred to Step 3 |
| **Do NOT rebuild** | Second Codex app-server client, second approval digest engine, second trust-pin implementation, Darwin Job Object emulation, or chat-only Official admission relaxation | Explicitly forbidden |

---

## 4. Public Runtime vs Codex Adapter Boundary

| Layer | Files / Modules | Responsibility | Multi-Provider Reusable? |
| --- | --- | --- | --- |
| **Public Runtime** | `apps/desktop/src-tauri/src/native/darwin_session.rs`, `apps/desktop/src-tauri/src/native/tier1a_runtime.rs`, `apps/desktop/src-tauri/src/engineering/job.rs`, `apps/desktop/src-tauri/src/project_folder.rs`, Step-3 UI | Process session / D2 identity pin / `kqueue` telemetry / honest Stop / `Tier1aLedger` / `risk_acceptance` / `HOST_LOST` reboot recovery / approval digest / canonical workspace checks / inert Mac host contract | **Yes** |
| **Codex Adapter** | `apps/desktop/src-tauri/src/native/chat/tier1a_codex.rs`, `apps/desktop/src-tauri/src/native/chat/trust.rs`, `apps/desktop/src-tauri/src/native/chat/b4_probe.rs` (debug-only), `cli_auth_credentials_store = "keyring"` | Policy-3 bundle pin & `codex 0.179.0` argv, isolated `CODEX_HOME` & locked `config.toml` feature keys, `app-server` stdio JSON-RPC (`item/commandExecution/requestApproval`, `turn/interrupt`), effective config verification, keyring auth disclosure | Codex-specific |
| **Frozen Chat-Only & Research Control** | `apps/desktop/src-tauri/src/native/chat/{policy,home,ledger,decision,recovery,provider_storage,arch_eval}.rs`, `containment.rs` (`ZeroForkSessionLock`, `#[cfg(test)]`) | Unmodified Stage 01 chat-only gates (`Official::helpers_cleared()==false`, E4/E5 separation, `CompletenessEstablished` uninhabited) | Frozen |

---

## 5. MiniMax Deterministic Task Split (`MM-T1A-01..MM-T1A-03`)

> MiniMax may start **only** from the pushed fixed HEAD SHA of `agy/macos-provider-tier1a-impl-001` published in Issue #32, on a new isolated branch `minimax/macos-tier1a-matrix-001`. Zero overlapping edits with AGY core files or frozen files.

- **Fixed Public Interfaces (stable, read-only for MiniMax)**:
  - `crate::native::chat::b4_probe::{B4Authorization, B4AbortCode, B4BudgetTracker, B4ProbeParams, B4ProbeReport, run_b4_probe, B4_TIER_LABEL, B4_SENTINEL_FILENAME, B4_POSITIVE_MARKER, test_support}`
  - `crate::native::chat::tier1a_codex::{Tier1aCodexHome, render_tier1a_config, validate_spawn_env, allow_tier1a_probe_rpc, build_tier1a_thread_start_params, verify_tier1a_effective_config, TIER1A_DISABLED_FEATURES, TIER1A_ENABLED_FEATURES}`
  - `crate::native::tier1a_runtime::{Tier1aLedger, WorkspaceBindingContract, MacHostAdmissionStatus, MacEngineeringHostContract, current_product_admission_status, ensure_path_within_workspace, approval_digest, assert_disjoint_domain, TIER1A_DISCLOSURE_VERSION, LEASE_QUARANTINED, LEASE_PGRP_QUIESCED, LEASE_KNOWN_RESIDUAL, LEASE_RECOVERED}`
  - `crate::native::darwin_session::{ObserveOnlySession, HonestStopVerdict, boot_session_uuid, valid_boot_uuid}`

| Slice | Owns (Exact Repo-Relative Paths) | Deterministic Scope | Done Means |
| --- | --- | --- | --- |
| **`MM-T1A-01`** | `apps/desktop/src-tauri/src/native/chat/b4_probe_matrix_tests.rs` | Expand exhaustive synthetic matrix tests: expired/future/over-24h auth window, wrong `tier`, `disclosure_accepted=false`, `oauth_budget!=0`, `approved_workspace_write_budget!=0`, `declined_sentinel_attempt_budget!=1`, `probe_bookkeeping_isolated=false`, `apiKey` account rejection (`Abort07`), budget exhaustion (`consume_start`/`consume_generation`/`consume_model_request`/`consume_declined_sentinel`), missing approval before exec (`Abort02`), `config/read` drift (`hooks=true`, `codex_hooks` present, `approval_policy!=untrusted`, `managedHooks` non-empty). | All new `b4_probe_matrix_*` tests pass with `cargo test --offline -- b4_probe_matrix` and `RUSTFLAGS="--cfg b4_tier1a_probe" cargo test --offline -- b4_probe_matrix`. |
| **`MM-T1A-02`** | `apps/desktop/src-tauri/src/native/tier1a_host_contract_tests.rs` | Expand deterministic contract tests: `WorkspaceBindingContract::bind` rejecting `project_id<=0`/files/missing paths, symlink escape via `ensure_path_within_workspace`, `risk_acceptance` pin/version drift rejection, `TIER1A_KNOWN_RESIDUAL_DETECTED` blocking `idle()` until verified reboot, `reconcile_verified_reboot` rejecting same-boot & pin/config mismatch, `assert_disjoint_domain` rejecting `chat-only` & `~/.codex`, `MacEngineeringHostContract` default `DisabledPendingAuthB4`. | All new `tier1a_host_contract_*` tests pass with `cargo test --offline -- tier1a_host_contract`. |
| **`MM-T1A-03`** | `docs/engineering/provider-trust-fix-001/PROVIDER-R2-TIER1A-MINIMAX-MATRIX-RESULTS.md` & `docs/engineering/provider-trust-fix-001/evidence/tier1a-minimax-matrix.txt` | Archive sanitized exact counts, commands, and zero-diff proof confirming no files outside owned paths changed. | Sanitization scan 0 hits; Release G-2/G-3 unaffected; receipt posted on `#32` & `#31`. |

- **Must NOT Touch (Forbidden for MiniMax)**: `darwin_session.rs`, `tier1a_runtime.rs`, `tier1a_codex.rs`, `b4_probe.rs`, `containment.rs`, `mod.rs`, `main.rs`, `native.rs`, `build.rs`, `mac_chat.rs`, `engineering/`, `policy.rs`, `home.rs`, `ledger.rs`, `decision.rs`, `trust.rs`, `recovery.rs`, `provider_storage.rs`, `arch_eval.rs`, `project_folder.rs`, `tests/stdio-fixture.mjs`, `Cargo.toml`, `Cargo.lock`, `apps/desktop/src/`, `main`, and all frozen branches.
- **Hard Prohibitions**: No real `codex` launch, no model requests, no OAuth, no real ledger/credential access, no gate relaxation, no self-review, no merge/release/Stage 02.
