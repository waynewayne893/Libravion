# PROVIDER-R2-ARCH-CORRECTION-TEST-RESULTS.md

- **Task**: `LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Architecture Correction & Engineering Compatibility Assessment
- **Authorization**: Issue #32 `8068591149` · Issue #31 `8068590602`
- **Branch**: `agy/macos-provider-r2-arch-correction-001`
- **Code Commit SHA**: `12f6a074e0c0c5436d910559a1ee355c8527a6eb` (`2 files changed, 1126 insertions(+)`: `arch_eval.rs` +1125, `mod.rs` +1)
- **Preserved Base**: `22b8b43e4d1df266ddaca3f061268a43f419e17e` (Grok Build independent audit `3ddf45c676d69181736e81c3a319f530e7928488`)
- **Host**: macOS arm64 (`aarch64-apple-darwin`), offline Cargo (`--offline --locked`)
- **Boundaries**: synthetic disposable C peers compiled into unique private fixture dirs and cleaned via RAII `Drop` guards (including detached marker PID cleanup); zero real Provider launch, zero model requests, zero OAuth, zero real ledger access, zero Keychain/credential reads, frozen `containment.rs` and `tests/stdio-fixture.mjs` untouched.

## 1. Summary

| Check | Result | Time |
| --- | --- | --- |
| Targeted `r2_arch_*` falsification suite | **8 passed / 0 failed / 0 ignored** | 0.60 s |
| Existing `r2_c1_*` ZeroFork suite (unchanged) | **12 passed / 0 failed / 0 ignored** | 0.80 s |
| Mutation **M-A1** (disable `HostToolBroker` approval gate) | **FAILED (`exit 101`)** — 1/1 `r2_arch_prototype_p2a_*` killed | 0.27 s |
| Mutation **M-A2** (set `complete_tree_proven: true` on non-VM macOS tier) | **FAILED (`exit 101`)** — 1/1 `r2_arch_honest_stop_verdict_*` killed | 0.00 s |
| Restored `r2_arch_*` after mutations | **8 passed / 0 failed / 0 ignored** | 0.54 s |
| Full default Rust regression (`cargo test --offline --locked -- --quiet`) | **488 passed / 0 failed / 3 ignored** (491 total; `+8` vs `22b8b43e`'s 480 runnable) | 99.75 s |
| **G-1** default Release build (`--bin Libravion`) | **exit 0** — `Mach-O 64-bit executable arm64`, `11610320` B, SHA-256 `20086afe5049eec6103e2e4b0de2c5f5921be857ed4a7f6e6758b91aca525196` | 35.10 s |
| **G-2** byte-level Release scan (13 diag + 8 B-1 + 7 C-1 + 6 A-1 = 34 tokens) | **`TOTAL_VIOLATIONS=0`** | — |
| **G-3** Release + `--cfg h1_handshake_probe` | **exit 101** (compile-error gate intact) | 29.64 s |
| **G-4** Debug + `--cfg h1_handshake_probe` (build only, never executed) | **exit 0** — `7963352` B, SHA-256 `4197af4fbb56032abd7d96aca36027c8e689004041701edc69675c06bbc17ecd` | 21.20 s |

Note: real `codex 0.179.0` runtime compatibility under `ZeroForkSessionLock`, `P2-A Split`, or `P1/P4` is **`"not measured"`** (no real Provider launch authorized).

## 2. The 8 `r2_arch_*` Falsification & Architecture Tests

1. `r2_arch_falsify_zerofork_blocks_codex_style_shell_and_seatbelt_tool_exec` — in-process handshake (`initialize`, `config/read`, `configRequirements/read`) prints `HANDSHAKE_OK`, then both `posix_spawn("/bin/sh")` and `posix_spawn("/usr/bin/sandbox-exec")` fail with `EAGAIN (35)` while `fork_observed=false`.
2. `r2_arch_falsify_p1_pgrp_kill_misses_codex_style_setsid_shell_child` — detached single-fork `setsid()` child and reparented double-fork grandchild both escape `kill(-root_pgid, SIGKILL)` (`kill(pid, 0) == 0`); double-fork grandchild is absent from `zombie_pgrp_members` and `zombie_child_members` while sticky `fork_observed=true` triggers; RAII guard kills and verifies `ESRCH`.
3. `r2_arch_prototype_p2a_control_execution_split_isolates_home_and_allows_approved_tool` — control plane stays under `ZeroForkSessionLock` (`fork_observed=false`) emitting `item/tool/call`; `HostToolBroker` rejects unapproved shell (`approved=false`) and `../escape.txt` read; approved in-process workspace read succeeds; approved shell runs in canonical workspace with `CODEX_HOME=` stripped.
4. `r2_arch_falsify_p2a_execution_plane_still_has_rescape_and_audit_session_limits` — hostile approved tool in P2-A Execution Plane observes `TOOL_ASID == parent_asid` (Darwin Security Audit session preserved despite `setsid()` + stripped env) and spawns a reparented double-fork grandchild invisible to `zombie_pgrp_members`/`zombie_child_members` (`fork_observed=true`, non-discriminating for shell tools).
5. `r2_arch_falsify_p3a_seatbelt_non_nestable_and_codex_sbpl_allows_fork` — nested `/usr/bin/sandbox-exec` exits `71` (`EX_OSERR`); non-VM macOS Stop evaluation always keeps `complete_tree_proven=false`.
6. `r2_arch_verify_pre_exec_barrier_abort_cleanup_and_explicit_stop_vs_drop` — directly tests Grok Build's `3ddf45c6` observations: (a) closing `go[1]` without `'G'` aborts pre-exec child with `WIFEXITED && WEXITSTATUS == 117` and zero marker creation; (b) `Drop` kills and reaps hanging peer (`ESRCH`), contrasted with explicit `close_and_observe()` returning full zombie-pinned `CloseReport` (`forced=true`, `identity_reverified_before_kill=Some(true)`).
7. `r2_arch_honest_stop_verdict_and_crash_recovery_contract_for_engineering_personal_mode` — verifies `complete_tree_proven=false` across all 3 non-VM tiers (`ChatOnlyStrict`, `EngineeringPersonalP1`, `EngineeringPersonalSplitP2A`), `Profile::Official::helpers_cleared()==false`, `approved_package().is_err()`, `command().is_err()`, `decide_close` settling Official clean report to `QUARANTINED / HELPER_SCOPE_UNCONFIRMED / UNKNOWN`, and disposable SQLite `HOST_LOST` quarantine + `recovery::recover_for_test` requiring a changed boot UUID.
8. `r2_arch_module_respects_cfg_test_and_frozen_boundary_invariants` — verifies `#[cfg(test)] mod containment;` and `#[cfg(test)] mod arch_eval;` in `mod.rs` and zero forbidden diagnostic/E5/real-provider path literals in `arch_eval.rs` code lines.

Raw gate log summary: `evidence/r2-arch-correction-release-gates.txt`.
