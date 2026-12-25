# PROVIDER-R2-ARCH-CORRECTION-DECISION-PACKET.md

- **Task**: `LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001`
- **Authorization**: Issue #32 `8068591149` · Issue #31 `8068590602`
- **Status**: Architecture correction delivered (`#[cfg(test)]`, offline synthetic only); **no self-review; no real experiment authorized or executed; Stage 01 freeze preparation only**

---

## 1. Explicit Human Decision Gates (`GD-A1..GD-A4`)

| Gate | Decision Question | Prerequisites | Status |
| --- | --- | --- | --- |
| **GD-A1** | Accept architecture correction (`ZeroFork` retained as research control; recommended path: **P4 + P1** near-term → staged **P2-A** control/execution split; optional Stage 02+ **P3-D MicroVM**) | **Grok Build** independent audit + **Codex** high-level security review | **Pending** |
| **GD-A2** | Formally **reject** handshake-only **`AUTH-B3-CONTAINMENT-COMPAT`** (cannot decide engineering compatibility; wastes irreversible ledger row #3) | Review of `r2_arch_falsify_zerofork_*` & Grok Build audit `3ddf45c6` | **Recommended: REJECT** |
| **GD-A3** | Decide whether to authorize minimal **engineering-capable** compatibility experiment **`AUTH-B4-ENGINEERING-COMPAT`** (§2 below, E1 or E2) | GD-A1 + explicit Human signature acknowledging irreversible ledger row #3 + 1 live model request. **NOTE: NOT required to freeze Stage 01 foundation.** | **NOT authorized / NOT executed** |
| **GD-A4** | Stage 02+ strategic ruling on `Profile::Official` admission gate, personal-mode residual-risk acceptance (`RR-1..RR-7`), and Tier 2 MicroVM investment | GD-A1 + Stage 01 freeze completion | **Deferred (out of Stage 01)** |

---

## 2. Separate Minimal Engineering-Capable Compatibility Proposal (`AUTH-B4-ENGINEERING-COMPAT`)

> **WARNING**: This section is a **proposal only**. It grants **zero** authorization and was **not** executed. **No real experiment is required to freeze Stage 01.**

Only authorize one sub-option if empirical real-binary validation on pinned `codex 0.179.0` is deemed necessary after GD-A1:

### Option E1 — Test Tier 1B (`P2-A` Split Control/Execution)
- **Single falsifiable question**: Can pinned `codex 0.179.0` run under `ZeroForkSessionLock` with `isolatedDynamicTools: true` and one read-only `DynamicToolSpec`, complete **1 turn**, emit `item/tool/call` for a read-only workspace inspection, consume the broker's response, and exit cleanly without `EAGAIN`?
- **Minimal budget**: `appServerStart = 1`, `newGeneration = 1`, `modelRequest = 1`, `oauth = 0`, `fileWrite = 0`, `shellExecInCodex = 0`, `Keychain content read = 0`.
- **Pre-registered outcomes**:
  - `SPLIT_COMPAT_PASS`: `item/tool/call` round-trips, `fork_observed = false`, `post_launch_exec_observed = false`, clean root exit, row #3 quarantined per closed gate.
  - `SPLIT_COMPAT_FAIL_NPROC`: Codex attempts an internal fork/spawn even under `isolatedDynamicTools` ⇒ control plane cannot use `ZeroForkSessionLock`; fall back to `ObserveOnlySessionLock` (Tier 1A).
  - `SPLIT_COMPAT_PROTOCOL_GAP`: `codex 0.179.0` refuses to disable built-in tools or fails to invoke `dynamicTools`.

### Option E2 — Test Tier 1A (`P1/P4` Hardened Personal Mode)
- **Single falsifiable question**: Can pinned `codex 0.179.0` under `ObserveOnlySessionLock` (`setsid` + `kqueue` + `WNOWAIT` + D2 identity pinning) execute **1 approved read-only command** (`/bin/echo`) and honor **`turn/interrupt`** cancellation with accurate Stop attribution (`PGRP_CONFIRMED_RESIDUALS_UNKNOWN` or `KNOWN_RESIDUAL_DETECTED`)?
- **Minimal budget**: `appServerStart = 1`, `newGeneration = 1`, `modelRequest = 1`, `oauth = 0`, `fileWrite = 0`, `approvedCommand = 1 (read-only /bin/echo)`, `Keychain content read = 0`.
- **Pre-registered outcomes**:
  - `P1_COMPAT_PASS`: command completes/interrupts cleanly, `kqueue` + `WNOWAIT` report matches actual exit behavior without PID-reuse race, row #3 quarantined per closed gate.
  - `P1_RESIDUAL_OBSERVED`: detached child survives root exit ⇒ validates honest `KNOWN_RESIDUAL_DETECTED` / `PGRP_CONFIRMED_RESIDUALS_UNKNOWN` wording requirement.

### Shared Safeguards & Irreversible Disclosure (Both E1 & E2)
- Separate `--cfg h1_handshake_probe` debug build only (never default Release); `Official::helpers_cleared()` remains `false`.
- **Irreversible ledger impact**: appends **row #3** to `chat-only/lease.sqlite3` (`runtime` 2 → 3), permanently changing the ledger digest. Historical rows 1 and 2 stay untouched; row #3 settles to `QUARANTINED` under the closed gate.
- **Hard STOP conditions**: any unexpected notification, workspace escape attempt, unapproved tool request, identity mismatch, or `kqueue` error ⇒ immediate quarantine and stop (zero auto-retry).
