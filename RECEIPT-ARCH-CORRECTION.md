# Issue #32 Provider Architecture Correction — Independent Audit Receipt (Grok Build)

- Role: independent audit and reproduction only
- Authorization: [#32 8069816928](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8069816928), [#31 8069815783](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8069815783)
- Claim: [#32 8069874953](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8069874953), [#31 8069875877](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8069875877)
- Fixed HEAD: `c8e25680b65ed0f30497d8f004ea2e1c73129f50`
- Fixed code: `12f6a074e0c0c5436d910559a1ee355c8527a6eb`
- AGY receipt: [#32 8069635933](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8069635933)
- AUTH-B3: formally rejected. AUTH-B4: not authorized and not executed.

## Independent results

| Check | Result |
| --- | --- |
| Code boundary | PASS. Only `arch_eval.rs` + `#[cfg(test)] mod arch_eval;`. Frozen containment/decision/ledger/policy files unchanged. |
| `r2_arch_*` | **7 passed / 1 failed**. Failure: `r2_arch_falsify_p3a_*` expected nested `sandbox-exec` exit 71, got 0. |
| `r2_c1_*` | **12/12** |
| Mutations M-A1 / M-A2 | both killed, exit 101 |
| Full Rust regression | **487 passed / 1 failed / 3 ignored**. Sole stable failure is the P3-A test. One earlier `WouldBlock` on the honest-stop test did not reproduce in isolation. |
| Release G-1/G-2/G-3 | SHA-256 `20086afe5049eec6103e2e4b0de2c5f5921be857ed4a7f6e6758b91aca525196` matches AGY; 34-token scan 0; G-3 exit 101 |
| Official / ChatOnly gates | `helpers_cleared()==false`; only `ChatOnly.live()`; engineering profiles remain closed |
| SHA256SUMS | 72/72 OK |

## Architecture findings

**ZeroFork vs engineering.** Independently reproduced: in-process handshake can succeed while `posix_spawn("/bin/sh")` and `posix_spawn("/usr/bin/sandbox-exec")` fail `EAGAIN=35`. AUTH-B3 remains an insufficient engineering test.

**Tier 1A residual risk.** Independently reproduced: `kill(-root_pgid, SIGKILL)` misses `setsid` children and reparented double-fork grandchildren. Honest Stop must stay `PGRP_CONFIRMED_RESIDUALS_UNKNOWN` / `KNOWN_RESIDUAL_DETECTED`. Auth, network, shared `codex-home`, same-UID Keychain session, and crash orphans until reboot remain open. Tier 1A is a disclosed personal-mode design, not containment.

**Tier 1B compatibility.** Offline read-only inspection confirms pinned `codex 0.179.0` contains `isolatedDynamicTools`, `dynamicTools`, `item/tool/call`, and approval method strings. That is protocol presence, not proof that built-in tools can be replaced. The P2-A prototype is a synthetic broker, not a real Codex control plane. Real `codex` runtime remains `"not measured"`. Shared `ai_asid` and exec-plane R-ESCAPE were independently reproduced in the synthetic hostile-tool test.

**P3-A Seatbelt.** AGY's nested `(allow default)` test is not reproduced on this macOS 27.3.1 host: nested exit was 0. Exit 71 did appear for a nested deny-default inner profile. Codex `bin/codex` still contains `(allow process-fork)` and `(allow process-exec)`. P3-A remains unsuitable as complete containment, but the candidate's exit-71 nestability claim is not independently verified.

**MicroVM.** Destroying a VM boundary is the only claimed complete tree-exit mechanism. No VM prototype was delivered. Cost, auth-proxy, and Keychain/subscription bridging remain unqualified. Stage 02+ only.

## AUTH-B4 design audit

AUTH-B4 was reviewed only.

- E1 asks whether Codex under ZeroFork + `isolatedDynamicTools` can complete one turn and one read-only `item/tool/call`. That is a protocol question, not full engineering.
- E2 asks whether ObserveOnly can run one approved `/bin/echo` and honor interrupt. That is one command, not full lifecycle proof.
- Both still append irreversible ledger row #3 and include `modelRequest=1`.
- `Keychain content read = 0` does not guarantee Codex will not touch Keychain in-process for native auth.
- Neither option proves built-in tools are actually disabled, that approval is enforced by real Codex, or that Stop/recovery is complete.

**Recommendation: HOLD.** Do not authorize AUTH-B4 as currently scoped. If Human later wants one bounded experiment, it must first prove that built-in tools stay disabled and that no Codex-side spawn occurs; a read-only echo/tool call is not full lifecycle proof.

## Remaining blockers

- Personal MVP Provider admission remains a Stage 01 blocker.
- Real `codex 0.179.0` engineering runtime is unmeasured.
- Tier 1A residual process/auth/network/shared-home risks remain open.
- Tier 1B tool-replacement and approval enforcement are unproven.
- P3-A nestability evidence failed independent reproduction.
- AUTH-B4 is not authorized.

ChatOnly foundation gates remain closed. No production edits, real experiment, formal merge, or Stage 02.
