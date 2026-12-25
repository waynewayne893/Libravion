# Issue #32 Bounded Provider Evidence Correction — Independent Review Receipt (Grok Build)

- Role: independent audit and reproduction only
- Authorization: [#32 8070163775](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8070163775), [#31 8070163155](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8070163155)
- Claim: [#32 8070892876](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8070892876)
- AGY receipt: [#32 8070553949](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8070553949)
- Fixed HEAD: `50a62f0b683dc89b4bd689c1b8ac1f65e7778015`
- Fixed code: `1a0c34db653c4c1a6231bd69dfb7f0a519358239`
- Prior independent evidence: `258f799b54e2ba1d0cb2d54e6cad6f2e2a81c9d8`
- AUTH-B3: formally rejected. AUTH-B4: HOLD / not authorized / not executed.

## Verdict

**HOLD.** The Seatbelt exit-71 vs exit-0 conflict is independently resolved. The claimed flock retry does not match the real ledger-lock error text, so the honest-stop test still flakes and the full regression is not stably green.

## Independent results

| Check | Result |
| --- | --- |
| Code boundary | PASS. `c8e25680..50a62f0b` changes only `arch_eval.rs` plus docs/evidence. Frozen containment/mod/decision/home/ledger/lifecycle/policy files unchanged. |
| Seatbelt dual-environment matrix | PASS. Unsandboxed host 3/3: `C1=0 C2=0 C3=1 C4/C5/C6/C7/C9=71 C8=0 C10/C11=0` with `SBPL_SETSID_OK`. Cursor/pre-sandboxed runner 3/3: `C1..C11=71` and `sandbox_apply: Operation not permitted`. |
| Corrected P3-A test | PASS. Unsandboxed `r2_arch_*`: 8/8, `UNSANDBOXED_HOST_BRANCH_EXECUTED=true`. Controlled restrictive Seatbelt runner and Cursor sandbox: 8/8 and 1/1, `PRESANDBOXED_RUNNER_BRANCH_EXECUTED=true`. C4/C5/C7 remain unconditional exit-71 assertions. |
| `r2_c1_*` | **12/12** |
| Mutations M-A1 / M-A2 / M-A3 | all killed, exit 101; restored serial `r2_arch_*` 8/8 |
| Full Rust regression | Run 1: **488 passed / 0 failed / 3 ignored**. Run 2: **487 passed / 1 failed / 3 ignored**, `WouldBlock` on the honest-stop test. |
| Isolated parallel `r2_arch_*` | **13 passed / 7 failed** of 20. Every failure is the honest-stop test with `Error: "WouldBlock"`. Serial honest-stop passes. |
| flock retry | **FAIL.** `retry_would_block` matches `WouldBlock` or `Resource temporarily unavailable`. Actual `TryLockError` Display is `lock acquisition failed because the operation would block`. The retry branch never engages. This repeats the D-FIX-R1 Display/Debug mismatch already recorded in this repository. |
| Release G-1/G-2/G-3 | SHA-256 `20086afe5049eec6103e2e4b0de2c5f5921be857ed4a7f6e6758b91aca525196` matches AGY and prior Grok evidence; 34-token scan 0; G-3 exit 101 (`H1 handshake diagnostic probe is forbidden in release builds`) |
| G-4 | Debug `--cfg h1_handshake_probe` built and was never executed. Debug SHA is not a Release identity gate. |
| Official / ChatOnly gates | `Profile::Official::helpers_cleared()` remains `false` |
| SHA256SUMS | 75/75 OK |
| Real `codex 0.179.0` | `"not measured"`. Offline strings only: `isolatedDynamicTools`, `item/tool/call`, `(deny default)`, `allow process-fork`, `allow process-exec`, `cli_auth_credentials_store`, `keyring` present. Binary not launched. |

## Seatbelt conflict

Both prior observations were real. On unsandboxed macOS 27.3.1, vacuous `(allow default)` nested in `(allow default)` exits 0. Inside a pre-sandboxed runner, even single-layer `(allow default)` exits 71. Any restrictive outer or inner policy (`C4`/`C5`/`C6`/`C7`/`C9`) exits 71 in both environments. Standalone Codex-like `(deny default)` succeeds and still permits `fork()` + `setsid()`. AGY's retraction of the over-broad “`(allow default)` nesting exits 71” claim is independently confirmed. P3-A remains unsuitable as complete containment of Codex's restrictive SBPL.

The corrected test no longer hard-codes the brittle `C2==71` assertion. It keeps restrictive-nesting failures unconditional and does not mask unexpected C1 results.

## flock retry

The added helper is not a reasonable fix. It uses Display substring matching against strings that this Darwin/Rust combination does not emit for `Ledger::open` lock contention. Existing project helpers already avoid that mistake: `tests.rs` downcasts `TryLockError::WouldBlock`, and `provider_storage.rs` matches `would block`. Because the new helper never retries, parallel `r2_arch_*` and a second full regression still fail closed on `WouldBlock`. Serial execution hides the flake; it does not repair it.

## Tier 1A / 1B, Personal MVP, AUTH-B4

Tier 1A remains a disclosed personal workstation mode, not containment. Residual `setsid` escape, honest Stop `PGRP_CONFIRMED_RESIDUALS_UNKNOWN` / `KNOWN_RESIDUAL_DETECTED`, same-UID `ai_asid` Keychain access, live-window network, shared `codex-home`, and crash orphans until reboot remain open. Real Codex approval/lifecycle is unmeasured.

Tier 1B protocol strings are present, but that is not proof that built-in tools stay disabled or can be replaced. The only proven synthetic delta over Tier 1A is `CODEX_HOME`/secret-env stripping plus Rust-side approval/workspace checks. Execution-plane R-ESCAPE and shared `ai_asid` remain open.

Personal MVP minimum admission is coherent: honest non-containment disclosure, hardened host lifecycle with explicit close and honest Stop, per-action approval plus residual-risk acceptance, and separately authorized real `codex 0.179.0` verification. Criterion 4 remains blocked while AUTH-B4 is HOLD.

AUTH-B4 HOLD is justified. Prior E1/E2 drafts consume irreversible ledger row #3 and `modelRequest=1` without negative controls or full lifecycle proof. The corrected Keychain wording is required: host Libravion reads 0 Keychain secrets directly; pinned Codex may still access Keychain in-process through `keyring`. AUTH-B3 remains rejected.

## Remaining blockers

- `retry_would_block` does not match the real ledger-lock Display string; honest-stop / full regression remain flake-unstable.
- Personal MVP Provider admission remains a Stage 01 blocker.
- Real `codex 0.179.0` engineering runtime is unmeasured.
- Tier 1A residual process/auth/network/shared-home risks remain open.
- Tier 1B tool-replacement and approval enforcement are unproven.
- AUTH-B4 remains HOLD / not authorized.

ChatOnly foundation gates remain closed. No production edits, real Provider experiment, gate relaxation, formal merge, or Stage 02.
