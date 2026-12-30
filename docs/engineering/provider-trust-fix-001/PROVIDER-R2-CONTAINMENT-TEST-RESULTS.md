# PROVIDER-R2-CONTAINMENT-TEST-RESULTS.md

- **Task**: `LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · R-ESCAPE Containment Engineering Candidate
- **Branch**: `agy/macos-provider-r2-containment-001`
- **Base**: frozen B-3 R2 research `7afb7f6e43cafcd74902b0cf73d37a69696cfbfb` (ancestor: frozen B-2 `dcb601a58b6261f0df55eeb7c58b15e3e314b5b5`)
- **Host**: macOS arm64 (`aarch64-apple-darwin`), offline Cargo (`--offline --locked`)
- **Boundaries**: synthetic disposable C peer compiled into per-process fixture dir; zero real Provider launch, zero model requests, zero OAuth, zero real ledger access, zero Keychain/credential reads, `tests/stdio-fixture.mjs` untouched.

## 1. Summary

| Check | Result | Time |
| --- | --- | --- |
| Targeted `r2_c1_*` adversarial suite | **12 passed / 0 failed / 0 ignored** | 0.76 s |
| Full default Rust regression (`cargo test --offline --locked`) | **480 passed / 0 failed / 3 ignored** (483 total; +12 vs B-3 R2's 468 runnable) | 164.38 s |
| Mutation **M-C1** (disable `setrlimit(RLIMIT_NPROC)`) | **FAILED (`exit 101`)** — 3/3 `r2_c1_zero_fork_*` tests killed | 0.40 s |
| Mutation **M-C2** (remove `NOTE_FORK` from `EVFILT_PROC`) | **FAILED (`exit 101`)** — 2/2 `r2_c1_observe_only_*` tests killed | 0.28 s |
| Restored `r2_c1_*` after mutations | **12 passed / 0 failed / 0 ignored** | 0.76 s |
| **G-1** default Release build (`--bin Libravion`) | **exit 0** — `Mach-O 64-bit executable arm64`, 11,610,320 B, SHA-256 `c304c36f37e4cadab7a17c4094e39f2baf599af83fa656e17e795f684ebaf103` | 70 s |
| **G-2** byte-level Release scan (13 diag + 8 B-1 + 7 C-1 tokens) | **`TOTAL_VIOLATIONS=0`** | — |
| **G-3** Release + `--cfg h1_handshake_probe` | **exit 101** (compile-error gate intact) | 55 s |
| **G-4** Debug + `--cfg h1_handshake_probe` (build only, never executed) | **exit 0** — SHA-256 `dc4e08c7869cce5a3fb8514ee5a118a0c61481bf6b348ed03ad8566b19422e81` | 46 s |

Note: real-mode `codex 0.179.0` runtime compatibility under `ZeroForkSessionLock` is **`"not measured"`** (requires separate `AUTH-B3-CONTAINMENT-COMPAT`).

## 2. The 12 `r2_c1_*` Adversarial Tests

1. `r2_c1_darwin_abi_struct_layouts_match_sdk` — verifies `KEvent=32`, `ProcBsdInfo=136`, `SigInfo=104`, `RLimit=16`, `RLIMIT_NPROC=7`.
2. `r2_c1_zero_fork_lock_allows_threads_and_gcd_and_blocks_all_process_creation_and_group_escape` — verifies `rlim=(0,0)`, `raise_err=1 (EPERM)`, `setsid_err=1`, `setpgid_err=1`, `fork_err=35 (EAGAIN)`, `pspawn_err=35`, 4 pthreads OK, GCD `dispatch_semaphore` OK, clean exit.
3. `r2_c1_zero_fork_blocks_double_fork_reparent_close_fds_escape_at_kernel` — marker never created, `BLOCKED:35`, `fork_observed=false`.
4. `r2_c1_zero_fork_blocks_posix_spawn_escape_at_kernel` — marker never created, `BLOCKED:35`, `fork_observed=false`.
5. `r2_c1_observe_only_kqueue_note_fork_catches_reparented_double_fork_escape_even_when_pipes_and_pgrp_are_empty` — under `ObserveOnlySessionLock`, `pipes_drained=true` and `zombie_pgrp_members=[]` and `post_reap_group=EmptyObserved`, yet sticky `fork_observed=true` still forces `Quarantined` / `UnexpectedActivity`.
6. `r2_c1_observe_only_kqueue_note_fork_catches_posix_spawn_escape` — `NOTE_FORK` catches `posix_spawn(POSIX_SPAWN_SETSID)` and forces `Quarantined` / `UnexpectedActivity`.
7. `r2_c1_kqueue_note_exec_detects_post_launch_self_replacement` — post-launch `execv()` latches `post_launch_exec_observed=true` and forces `Quarantined` / `UnexpectedActivity`.
8. `r2_c1_zombie_pinned_pgrp_and_child_check_catches_live_pgrp_survivor_before_reap` — `waitid(WNOWAIT)` + `proc_listpgrppids` captures live survivor PID while root is pinned as unreaped zombie → `KnownResidual`.
9. `r2_c1_safe_termination_verifies_pinned_identity_and_quarantines_hanging_peer` — rejects drifted/zero start-time, verifies exact identity before `SIGKILL`, reaps cleanly, maps to `Quarantined` / `ExitUncertain`.
10. `r2_c1_setsid_preserves_macos_security_audit_session` — confirms `getaudit_addr().ai_asid` matches parent across `setsid()` + `RLIMIT_NPROC=(0,0)`.
11. `r2_c1_bridge_to_decide_close_and_atomic_ledger_preserves_official_gate_and_e4_e5` — 4 disposable SQLite sub-cases: (1) Official clean report still lands `QUARANTINED` / `HELPER_SCOPE_UNCONFIRMED` / `UNKNOWN`; (2) `fork_observed=true` lands `QUARANTINED` / `UNEXPECTED_ACTIVITY` / `UNKNOWN`; (3) non-official clean lands `CHAT_ONLY_QUIESCED` / `KNOWN_SET_EXITED`; (4) non-official residual `zombie_pgrp_members` lands `QUARANTINED` / `KNOWN_RESIDUAL`.
12. `r2_c1_containment_module_respects_d2_cfg_test_and_forbidden_token_boundaries` — confirms `#[cfg(test)] mod containment;` and zero forbidden D2/E5/token references.

Raw gate log summary: `evidence/r2-containment-release-gates.txt`.
