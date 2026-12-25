# Issue #32 Tier 1A Core Implementation — Independent Targeted Acceptance (Grok Build)

- Role: independent targeted acceptance only
- Authorization: [#32 8072494775](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8072494775), [#31 8072495311](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8072495311)
- Claim: [#32 8073354267](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8073354267), [#31 8073354824](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8073354824)
- AGY receipt: [#32 8072906387](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8072906387)
- Fixed HEAD: `300301c4dec4d52494e2e1546c1c83fc59973563`
- Code SHA: `ae1eedc94023183012be0399345a3dd138a259f2`
- Prior HOLD: [#32 8072417379](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8072417379) / `6725e8442431374ceb4688281cbb482aab20465e`
- AUTH-B3: rejected. AUTH-B4-T1A: HOLD / not authorized / not executed.
- MiniMax matrix branch `minimax/macos-tier1a-matrix-001` was not reviewed and those task files were not modified.

## Verdict

**PASS** for this bounded Step-1 Tier 1A core implementation.

AUTH-B4-T1A remains **HOLD**. This PASS is not real-lifecycle acceptance, product admission, Codex high-level review, or Human residual-risk acceptance.

## Independent results

| Check | Result |
| --- | --- |
| Frozen files vs `5ca946c0` | PASS. 15 frozen paths/dirs = 0 bytes. Chat-only `policy.rs` still requires `approval_policy=never`. `mac_chat` still default-denies `engineering`. |
| Darwin runtime reuse | PASS. `darwin_session.rs` holds the shared `ObserveOnlySession` lifecycle. `containment.rs` imports those primitives. `ZeroForkSessionLock` / `RLIMIT_NPROC` remain `#[cfg(test)]`. Honest verdicts cannot represent `CHAT_ONLY_QUIESCED` / `KNOWN_SET_EXITED`. |
| Codex adapter boundary | PASS. `tier1a_codex.rs` is separate from frozen `home.rs`/`policy.rs`. Tier 1A config uses `shell_tool=true`, `approval_policy="untrusted"`, `keyring`, and omits dead keys. Spawn env reuses `ALLOWED_SPAWN_ENV_KEYS`. |
| Debug-only probe | PASS. `b4_probe` / `tier1a_codex` / `tier1a_runtime` compile only under `test` or `--cfg b4_tier1a_probe`. Release + `b4_tier1a_probe` exits 101. h1/b4 cfgs are mutually exclusive, exit 101. |
| Approval / budget / sentinel | PASS. Synthetic 5-stage run: declined sentinel absent, approved writes 0, declined attempts 1, starts 2, generations 2, model requests 3. Bypass, workspace escape, unauthenticated, and chat-only mutation abort as specified. |
| Honest stop / recovery | PASS. Synthetic Stage 3 records `PGRP_CONFIRMED_RESIDUALS_UNKNOWN`. Residual path checks Stage 4 restart blocked. Ledger reopen quarantines `HOST_LOST`. |
| Product admission | PASS. `current_product_admission_status()` is unconditionally `DisabledPendingAuthB4`. `Profile::Official::helpers_cleared()==false`. |
| Scoped synthetic tests | **39 passed / 0 failed** |
| Debug `--cfg b4_tier1a_probe` tests | **7 passed / 0 failed** |
| Full default regression | **509 passed / 0 failed / 3 ignored** |
| Release G-1 | Independent real-frontend build: 11610320 B, SHA-256 `d9b5d763de33b7e1bda2fe5b99627ec41d6de930afabf3d9dae69b1502c0ccbb`. AGY reported a placeholder-frontend hash; that hash was not used as the independent identity check. |
| Release G-2 | 45-token scan `TOTAL_VIOLATIONS=0`. Probe/runtime tokens absent from default Release. |
| Release G-3a / G-3b | both exit 101 |
| SHA256SUMS | 82/82 OK |
| Real Provider | not launched. `b4-tier1a-probe` CLI was not executed. |

## Six prior remediations

| # | Remediation | Status |
| --- | --- | --- |
| 1 | Break AUTH-B4 circular dependency | **Implemented.** Step-1 debug probe and shared runtime exist; product admission stays closed. |
| 2 | Mac host / IPC / folder-binding gap | **Mapped + inert contracts only.** Live `mac_chat` IPC, folder picker, and UI remain deferred, as authorized. |
| 3 | Windows reuse vs macOS adaptation map | **Published** in `PROVIDER-R2-TIER1A-IMPLEMENTATION-CONVERGENCE.md` §3. |
| 4 | Public runtime vs Codex adapter boundary | **Published** in §4. |
| 5 | AUTH-B4 sentinel vs write budget | **Implemented** in `B4Authorization` / `B4BudgetTracker` and the revised proposal. |
| 6 | Share Darwin primitives; freeze chat-only policy | **Implemented.** Frozen chat-only files unchanged. |

## Implemented vs interface-only

Implemented and synthetically tested:
- shared Darwin `ObserveOnlySession` lifecycle and honest Stop
- isolated `Tier1aLedger`, risk-acceptance, `HOST_LOST` / verified-reboot recovery
- Codex Tier 1A config/env/RPC allowlist adapter
- debug-only `b4_probe` 5-stage synthetic protocol, budgets, abort codes

Interface / plan only:
- `MacEngineeringHostContract`, live Mac IPC, `NSOpenPanel`/folder picker, MacChat disclosure/approval/Stop UI
- product `admit_macos_tier1a()`
- Personal Stable packaging

Semantic reuse, not a direct `job.rs` call:
- `tier1a_runtime::approval_digest` is a parallel digest. Frozen `engineering/job.rs` still uses `wp03-approval-v1` material. Workspace canonicalization does call `project_folder::validated_folder`.

## Remaining AUTH-B4-T1A prerequisites

AUTH-B4-T1A stays HOLD until all of the following are separately satisfied:

1. Codex high-level review, or an explicit Human interim waiver.
2. Human-signed Keychain disclosure distinguishing host Libravion from Codex in-process `keyring`.
3. Human-signed 24h `B4Authorization` JSON.
4. **CLI hardening before any real run:** `run_cli()` currently passes `forbidden_chat_only_root=None` and `chat_only_ledger_path=None`, and `verify_chat_only_unchanged()` returns true when those are absent. A real AUTH-B4 run must bind the real `state-v1/chat-only/` hash and disjoint-domain check. This review did not execute the CLI.
5. Disposable workspace prepared only at authorized run time.
6. Real `codex 0.179.0` lifecycle remains `"not measured"`.
7. MiniMax matrix work, if required by Human, remains a separate track and was not part of this acceptance.
8. Step-3 live Mac host/IPC/UI/packaging remains deferred until AUTH-B4 PASS and separate approval.

No production admission, real Provider experiment, gate relaxation, merge, release, or Stage 02.
