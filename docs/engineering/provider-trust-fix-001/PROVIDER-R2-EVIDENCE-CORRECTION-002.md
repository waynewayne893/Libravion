# PROVIDER-R2-EVIDENCE-CORRECTION-002.md

- **Task**: `LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Bounded Provider Evidence Correction
- **Authorizations**: [Issue #32 comment 8070163775](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8070163775) · [Issue #31 comment 8070163155](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8070163155)
- **Author / Execution Node**: Antigravity (AGY) — **no self-review** (Grok Build retains independent review; Codex high-level security review & Human acceptance remain separate)
- **Branch**: `agy/macos-provider-r2-arch-correction-002`
- **Preserved Frozen Inputs (immutable, unmodified)**:
  - Prior architecture correction: `agy/macos-provider-r2-arch-correction-001` @ `c8e25680b65ed0f30497d8f004ea2e1c73129f50` (code `12f6a074e0c0c5436d910559a1ee355c8527a6eb`)
  - Grok Build independent audit: `qa/grok-build-s01-independent-qa` @ `258f799b54e2ba1d0cb2d54e6cad6f2e2a81c9d8` ([Issue #32 comment 8070064000](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8070064000))
  - ZeroFork candidate: `agy/macos-provider-r2-containment-001` @ `22b8b43e4d1df266ddaca3f061268a43f419e17e` (code `dfa3b792494cdf1e863b62976b733f2fec52e2a6`)
  - Mac foundation freeze candidate: `agy/macos-foundation-freeze-001` @ `c191bea44265433313ee2bbe2c133a92e620b4c1` (untouched; ZCode `#36 8069863378` independent verification continues)
- **Scope**: Bounded evidence correction only. No new isolation paradigms, no MicroVM prototype, no real Provider launch, no production wiring, no scope/gate changes. **`AUTH-B3-CONTAINMENT-COMPAT` remains formally REJECTED; `AUTH-B4-ENGINEERING-COMPAT` is `HOLD` (NOT authorized / NOT executed).**

---

## 1. Resolution of Seatbelt Nested `sandbox-exec` Evidence Conflict (Exit 71 vs Exit 0)

### 1.1 Environment & Toolchain
- **OS / Kernel**: `macOS 27.3.1` (`arm64`), `Darwin 27.3.0`, `xnu-13432.61.2~6/RELEASE_ARM64_T8152`
- **Toolchain**: `rustc 1.100.1 (20ddd0171 2026-11-25)`
- **Binary**: `/usr/bin/sandbox-exec`

### 1.2 Root Cause of the Exit 71 vs Exit 0 Conflict (`[F]`)
- **AGY's prior assertion (`12f6a074`)** tested only `(version 1)(allow default)` inside `(version 1)(allow default)` **inside a pre-sandboxed execution runner**, where even a *single-layer* `(allow default)` call exits `71` (`sandbox-exec: sandbox_apply: Operation not permitted`).
- **Grok Build's independent audit (`258f799b`)** ran on an **unsandboxed macOS 27.3.1 host**, where vacuous `(allow default)` inside `(allow default)` exits **`0`**, while nesting a restrictive `(deny default)` inner profile exits **`71`**.
- **Both observations were real; AGY's prior wording ("`(allow default)` nesting exits `71`") was over-broad and is formally retracted.**

### 1.3 Controlled 11-Case Matrix (3/3 Identical Repeats)

| ID | Outer Policy | Inner Policy | Payload | Unsandboxed Host (3/3) | Pre-Sandboxed Runner (3/3) | Finding |
| --- | --- | --- | --- | --- | --- | --- |
| `C1` | *(none)* | `(version 1)(allow default)` | `/usr/bin/true` | **`rc=0`** | `rc=71` (`sandbox_apply: Operation not permitted`) | Distinguishes host vs pre-sandboxed runner |
| `C2` | `(allow default)` | `(allow default)` | `/usr/bin/true` | **`rc=0`** | `rc=71` | **Confirms Grok Build `258f799b`**: vacuous nesting succeeds on unsandboxed host |
| `C3` | *(none)* | `(allow default)(deny file-write* (literal "<tmp>"))` | `echo x > <tmp>` | **`rc=1`**, file absent (`Operation not permitted`) | `rc=71` | Single-layer Seatbelt **does** enforce file-write denial |
| `C4` | `(allow default)(deny file-write* (literal "<tmp>"))` | `(allow default)` | `echo x > <tmp>` | **`rc=71`** (`sandbox_apply: Operation not permitted`), file absent | `rc=71` | Outer restrictive blocks inner `sandbox-exec` |
| `C5` | `(allow default)` | `(allow default)(deny file-write* (literal "<tmp>"))` | `echo x > <tmp>` | **`rc=71`** (`sandbox_apply: Operation not permitted`), file absent | `rc=71` | Outer `(allow default)` blocks inner restrictive |
| `C6` | `(deny default)(allow process-exec)(allow process-fork)(allow file-read*)(allow sysctl-read)` | `(allow default)` | `/usr/bin/true` | **`rc=71`** (`sandbox_apply: Operation not permitted`) | `rc=71` | Outer restrictive blocks inner `(allow default)` |
| `C7` | `(allow default)` | `(deny default)(allow process-exec)(allow file-read*)(allow sysctl-read)` | `/usr/bin/true` | **`rc=71`** (`sandbox_apply: Operation not permitted`) | `rc=71` | **Models Codex's restrictive `(deny default)` SBPL inside ANY outer Seatbelt layer** |
| `C8` | *(none)* | `(deny default)(allow process-exec)(allow file-read*)(allow sysctl-read)` | `/usr/bin/true` | **`rc=0`** | *(not separately run pre-sandboxed; `C1=71`)* | Proves `C7`'s inner policy is valid standalone ⇒ `C7=71` is strictly nesting denial |
| `C9` | `(allow default)(deny file-write* (literal "<outer>"))` | `(allow default)(deny file-write* (literal "<inner>"))` | write both | **`rc=71`** (`sandbox_apply: Operation not permitted`) | *(not separately run pre-sandboxed; `C1=71`)* | Restrictive-in-restrictive fails |
| `C10` | *(none)* | `(allow default)(deny file-write* (literal "<tmp>"))` | `fork()` + `setsid()` | **`rc=0`** (`WAIT 0`) | *(not separately run pre-sandboxed; `C1=71`)* | `setsid()` succeeds under `deny file-write*` |
| `C11` | *(none)* | `(deny default)(allow process-exec)(allow process-fork)(allow file-read*)(allow sysctl-read)(allow mach-lookup)` | `fork()` + `setsid()` | **`rc=0`** (`WAIT 0` / C peer `SBPL_SETSID_OK`) | *(not separately run pre-sandboxed; `C1=71`)* | **Codex-like SBPL permits `fork()` + `setsid()`** |

### 1.4 Nestability vs Enforcement (Corrected Architectural Conclusion)
- **Nestability**: Vacuous `(allow default)` nested inside `(allow default)` exits `0` on unsandboxed macOS 27.3.1 (`C2=0`). However, **any non-vacuous restrictive outer or inner policy** (`C4`, `C5`, `C6`, `C7`, `C9`) exits **`71`** with `sandbox-exec: sandbox_apply: Operation not permitted`.
- **Enforcement**: Single-layer Seatbelt *does* enforce configured denials such as `deny file-write*` (`C3`), so it is wrong to claim Seatbelt has zero enforcement. However, Codex's own embedded SBPL (`bin/codex` @ `0xe8ce0b1`) explicitly includes `(allow process-exec)` and `(allow process-fork)`, and Codex-like restrictive SBPL still permits `fork()` + `setsid()` (`C11`).
- **Corrected validity of prior P3-A conclusion**: Wrapping `codex 0.179.0` inside an outer Seatbelt layer **remains unsuitable as complete containment and conflicts with Codex's own restrictive `(deny default)` SBPL (`C7=71`)** — now supported on corrected, dual-environment verified grounds.

---

## 2. Converged Tier 1A vs Tier 1B Feasibility & Personal MVP Minimum Admission Boundary

Scoped strictly to existing evidence (no new isolation paradigms, no MicroVM prototype):

| Dimension | **Tier 1A · `P4 + P1`** (Hardened Personal Mode) | **Tier 1B · `P4 + P2-A`** (Split Control/Execution) |
| --- | --- | --- |
| **Status of evidence** | Synthetic lifecycle verified (`r2_c1_*`, `r2_arch_*`). Real `codex 0.179.0` approval & lifecycle **`"not measured"`**. | Protocol strings present (`isolatedDynamicTools`, `dynamicTools`, `item/tool/call`), **synthetic broker only**. Real `codex 0.179.0` built-in tool suppression & replacement **`"not measured"`**. |
| **Proven delta** | Hardened `ObserveOnlySessionLock` (`setsid` + sticky `kqueue` + D2 identity pin + `WNOWAIT` scan + honest Stop + `HOST_LOST` reboot recovery). | **Only** proven delta over Tier 1A: `CODEX_HOME`/secret env stripped from approved tool execution plane + Rust-side approval/workspace check (assuming Codex actually delegates through `item/tool/call` and disables built-in tools). |
| **Residual process / R-ESCAPE** | **OPEN** — `kill(-root_pgid, SIGKILL)` misses `setsid`/double-fork escapees; honest Stop MUST say `PGRP_CONFIRMED_RESIDUALS_UNKNOWN` or `KNOWN_RESIDUAL_DETECTED`. | **Control plane**: fork-free only if `ZeroFork` works on real `codex` (`"not measured"`). **Exec plane**: **OPEN** (same host R-ESCAPE as Tier 1A). |
| **Auth / Keychain (`ai_asid`)** | **OPEN** — same-UID Darwin Security Audit session shared in-process (`cli_auth_credentials_store = "keyring"`). | **OPEN** — host Execution Plane still inherits identical Darwin `ai_asid` (`r2_arch_falsify_p2a_*`). |
| **Network / shared `codex-home` / crash orphans** | **OPEN** — live-window network egress, shared `codex-home` mutation (I-02), and orphans surviving parent crash until reboot (no Darwin `PR_SET_PDEATHSIG`). | **OPEN** on host — same live-window network, shared `codex-home` on control plane, and exec-plane crash orphans until reboot. |
| **Explicit unknowns** | Real `codex` `commandExecution` approval enforcement, `turn/interrupt` cleanup, and `setsid` frequency in real tasks. | Whether `codex 0.179.0` actually disables built-in tools under `isolatedDynamicTools: true`, honors `dynamicTools`, and stays fork-free under `RLIMIT_NPROC=(0,0)`. |

*(MicroVM / Tier 2 remains an unqualified Stage 02+ concept only — no prototype, no cost/auth-proxy evidence, outside Stage 01 scope.)*

### Personal MVP Minimum Acceptable Admission Boundary (Stage 01)
No personal engineering mode may be wired or admitted unless **all 4** criteria hold simultaneously:
1. **Honest non-containment disclosure**: explicitly labeled as a disclosed personal workstation mode (**NOT** complete containment; `Profile::Official::helpers_cleared()` remains `false` unless separately ruled).
2. **Hardened host lifecycle**: `ObserveOnlySessionLock` + D2 `PROC_PIDTBSDINFO` pinning + sticky `kqueue` telemetry + explicit `close_and_observe()` (never relying on `Drop`) + honest Stop verdict (`PGRP_CONFIRMED_RESIDUALS_UNKNOWN` / `KNOWN_RESIDUAL_DETECTED`) + `HOST_LOST` verified-reboot recovery.
3. **Explicit approval & user risk acceptance**: per-action approval bound to digest/canonical workspace, explicit user acceptance of residual same-UID Keychain (`ai_asid`), live-window network, shared `codex-home`, and crash-orphan risks.
4. **Empirical real-`codex 0.179.0` verification**: closing the `"not measured"` gap via a separately authorized bounded experiment (**currently BLOCKED — `AUTH-B4` is `HOLD`**).

---

## 3. `AUTH-B4-ENGINEERING-COMPAT` Verdict: **`HOLD`** (Not Authorized / Not Executed)

Aligning with Grok Build independent audit (`8070064000`) and `#32 8070163775`, **`AUTH-B4-ENGINEERING-COMPAT` is placed on formal `HOLD`**. Do **not** authorize either previously drafted sub-option (`E1` or `E2`) as scoped:

1. **Inaccurate Keychain claim corrected**: Prior draft wording `"Keychain content read = 0"` was misleading. It MUST distinguish:
   - **Host Libravion**: reads `0` Keychain secrets directly.
   - **Pinned `codex 0.179.0` in-process**: uses `cli_auth_credentials_store = "keyring"` (`Security.framework`), so **Codex itself may read/access Keychain in-process** to reuse native subscription auth. That cannot be guaranteed as zero.
2. **Insufficient test scope for irreversible cost**: Both prior drafts (`E1`: 1 read-only `item/tool/call`; `E2`: 1 approved `/bin/echo`) consume **irreversible ledger row #3** and **`modelRequest = 1`**, yet prove neither full engineering lifecycle nor complete Stop/recovery.
3. **Missing negative-control & enforcement checks**: Neither draft verified that (a) built-in Codex tools remain disabled/unusable when declined, (b) a declined approval actually prevents execution, or (c) `codex` performs zero unapproved spawns outside the declared path.

### Prerequisites Before Any Future Re-Proposal May Leave `HOLD`
1. **Human tier choice**: explicit ruling on whether to test **Tier 1A (`P4 + P1`)** or **Tier 1B (`P4 + P2-A`)** first.
2. **Explicit risk acknowledgment**: sign-off accepting (i) irreversible ledger row #3, (ii) bounded `modelRequest` cost, and (iii) **Codex in-process Keychain auth access** (distinct from host Libravion).
3. **Falsifiable negative-control & abort criteria** included in the revised design:
   - **Success** requires positive capability *plus* negative control (e.g., declined/unapproved tool call does NOT execute; for Tier 1B, built-in tools stay disabled and `fork_observed == false` across the turn).
   - **Abort / STOP** on any unapproved command, workspace escape, unexpected notification, identity mismatch, `kqueue` error, or (Tier 1B) any `NOTE_FORK` / post-launch `NOTE_EXEC`.
   - **Scope honesty**: explicitly state that passing a bounded probe still does **not** prove complete process-tree containment or eliminate `ai_asid` / network / crash-orphan residual risks.
