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

---

## 3. Correction Addendum (`#32 8070163775` / Grok Build Audit `8070064000`)

This addendum supersedes the status and wording of **`GD-A2`**, **`GD-A3`**, and the `"Keychain content read = 0"` phrase above (historical text retained verbatim for audit trail):

- **`GD-A2` (`AUTH-B3-CONTAINMENT-COMPAT`)**: Formally **REJECTED** by Human (`#31 8069815783` / `#32 8070163775`).
- **`GD-A3` (`AUTH-B4-ENGINEERING-COMPAT`)**: Updated recommendation is **`HOLD` (NOT authorized / NOT executed)**. Neither `E1` nor `E2` as drafted above should be authorized without first closing the prerequisites in `PROVIDER-R2-EVIDENCE-CORRECTION-002.md` §3:
  1. Human selection between **Tier 1A (`P4 + P1`)** and **Tier 1B (`P4 + P2-A`)**.
  2. Corrected Keychain disclosure: **host Libravion** reads `0` Keychain secrets directly, whereas **pinned `codex 0.179.0` in-process** uses `cli_auth_credentials_store = "keyring"` (`Security.framework`) and **may read Keychain in-process** to reuse native subscription auth.
  3. Falsifiable negative-control assertions (built-in tools remain disabled/unusable when declined; declined approval blocks execution; zero unapproved spawns outside declared path).
- **Seatbelt claim correction**: Vacuous `(allow default)` inside `(allow default)` exits `0` on unsandboxed macOS 27.3.1 (confirming Grok Build `258f799b`). Any non-vacuous restrictive outer or inner policy (`C4`/`C5`/`C6`/`C7`/`C9`) deterministically exits `71` (`sandbox_apply: Operation not permitted`), so P3-A remains unsuitable for wrapping Codex's restrictive `(deny default)` SBPL. See `PROVIDER-R2-EVIDENCE-CORRECTION-002.md` §1.

---

## 4. Interim Engineering Decision Package Addendum (`#32 8071870352`)

This addendum records the AGY interim engineering decision package authorized under [Issue #32 comment 8071870352](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8071870352) / [Issue #31 comment 8071870903](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8071870903) (due to Codex weekly quota constraints). §1–§3 above remain verbatim for audit trail. **This is engineering design only — NOT independent final review, NOT Human risk acceptance, and NOT Stage 02.**

- **Inputs**: MiniMax fixed candidate `250f48053b3cc192161fd45c15973f20ac9f76e8` (`flock` retry / test-stability remediation); Grok Build independent `PASS` receipt [#32 8071698078](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8071698078) (evidence `qa/grok-build-s01-independent-qa` @ `027291e8346f7f61ba59782f72b5fbde5a083191`).
- **Branch**: `agy/macos-provider-tier1a-decision-001` (documentation & public evidence manifest only; `0` bytes changed under `apps/`).
- **Target**: **Personal Mac Stable installation** after Stage 01 minimum real lifecycle acceptance (NOT a new Preview).

| Gate | Updated Status | Reference |
| --- | --- | --- |
| **GD-A1** | Interim **Tier 1A (`P4 + P1`)** Personal Mac Stable MVP design ready for Grok Build targeted review (Codex final review pending quota recovery; Tier 1B explicitly deferred/unproven) | `PROVIDER-R2-TIER1A-PERSONAL-MVP-DESIGN.md` |
| **GD-A2** | `AUTH-B3-CONTAINMENT-COMPAT` formally **REJECTED** (unchanged) | `#31 8069815783` / `#32 8070163775` |
| **GD-A3** | Revised **`AUTH-B4-T1A`** proposal delivered (**supersedes draft `E1`/`E2` in §2**); **remains `HOLD` — NOT authorized / NOT executed** | `PROVIDER-R2-AUTH-B4-REVISED-PROPOSAL.md` |
| **GD-A4** | Deferred (Stage 02+ MicroVM / `Profile::Official` admission) — unchanged | Out of Stage 01 scope |

- **Manifest archive closure**: Previously unlisted MiniMax candidate files (`PROVIDER-R2-ARCH-RETRY-STABILITY.md`, `PROVIDER-R2-ARCH-RETRY-STABILITY-EVIDENCE.json`) and both new AGY decision docs are now indexed in `EVIDENCE-BOUNDARY.md` (§16) and `SHA256SUMS-PUBLIC.txt`.
- **Parallel tracks unchanged**: ZCode `#36` verification of `agy/macos-foundation-freeze-001` (`c191bea44265433313ee2bbe2c133a92e620b4c1`) continues untouched; MiniMax remains on standby.

