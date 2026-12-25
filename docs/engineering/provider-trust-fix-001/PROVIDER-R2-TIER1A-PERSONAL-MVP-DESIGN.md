# PROVIDER-R2-TIER1A-PERSONAL-MVP-DESIGN.md

- **Task**: `LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Interim Engineering Decision Package (Tier 1A Personal Mac Stable MVP)
- **Authorizations**: [Issue #32 comment 8071870352](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8071870352) · [Issue #31 comment 8071870903](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8071870903)
- **Target**: **Personal Mac Stable installation after Stage 01 minimum real lifecycle acceptance** (NOT a new Preview build)
- **Branch**: `agy/macos-provider-tier1a-decision-001` (docs & public evidence manifest only; `0` bytes changed under `apps/`)
- **Author / Role**: Antigravity (AGY) interim engineering design & coordination in lieu of Codex quota. **NOT independent final review, NOT Human risk acceptance, NOT Stage 02.**
- **Review & Governance Pipeline**:
  1. Grok Build independent targeted review (after delivery)
  2. Codex high-level security final review (pending weekly quota recovery)
  3. Human explicit decision & risk acceptance (separate)
  4. ZCode `#36` Mac foundation freeze verification continues unchanged; MiniMax standby
- **Fixed Inputs (immutable, read-only)**:
  - MiniMax fixed candidate: `minimax/macos-arch-retry-stability-001` @ `250f48053b3cc192161fd45c15973f20ac9f76e8`
  - Grok Build independent `PASS` receipt: [#32 8071698078](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8071698078), evidence `qa/grok-build-s01-independent-qa` @ `027291e8346f7f61ba59782f72b5fbde5a083191` (`RECEIPT-ARCH-RETRY-STABILITY-001.md`)
  - Mac foundation freeze candidate (reference only, untouched): `agy/macos-foundation-freeze-001` @ `c191bea44265433313ee2bbe2c133a92e620b4c1`
  - Companion revised experiment proposal: `PROVIDER-R2-AUTH-B4-REVISED-PROPOSAL.md` (**`AUTH-B4-T1A` remains `HOLD` — NOT authorized / NOT executed**)
- **Hard Gate Status**: `AUTH-B3` **REJECTED** · `AUTH-B4` **`HOLD`** · `Profile::Official::helpers_cleared()` remains **`false`** · `CompletenessEstablished` remains **uninhabited**

---

## 1. Decision Summary: Converge on Tier 1A (`P4 + P1`) for Personal Mac Stable MVP

1. **Recommendation**: Converge Stage 01 Personal Mac Stable MVP engineering design on **Tier 1A (`P4 + P1`, Hardened Disclosed Personal Mode)** — NOT monolithic `ZeroFork`, NOT outer Seatbelt (`sandbox-exec`), NOT unproven Tier 1B (`P4 + P2-A`), and NOT Stage 02+ Tier 2 MicroVM (`P3-D`).
2. **Why Tier 1A now**:
   - Satisfies core local engineering workflow (approved shell/git/build/test) with **lowest deployment complexity** and **native ChatGPT subscription / keyring auth reuse** (`cli_auth_credentials_store = "keyring"`).
   - Preserves all frozen chat-only safety boundaries (`state-v1/chat-only/`, `Profile::Official::helpers_cleared() == false`, `decision.rs` E4/E5 separation).
   - Reuses already-verified Darwin lifecycle primitives (`ObserveOnlySessionLock`, D2 `PROC_PIDTBSDINFO` pinning, sticky `kqueue EVFILT_PROC`, `waitid(WNOWAIT)` scan, explicit `close_and_observe()`, `HOST_LOST` verified-reboot recovery) and existing `engineering/job.rs` approval digest machinery.
3. **Why Tier 1B (`P4 + P2-A`) is NOT assumed proven**:
   - Built-in tool suppression under `isolatedDynamicTools: true`, `dynamicTools` routing via `item/tool/call`, and `ZeroFork` (`RLIMIT_NPROC=(0,0)`) compatibility on pinned real `codex 0.179.0` all remain **`"not measured"`**.
   - Even if Tier 1B's control plane were proven fork-free, its **host execution plane** still shares the same Darwin UID, Security Audit Session (`ai_asid`), live-window network, crash orphans, and R-ESCAPE surface as Tier 1A.
   - Therefore Tier 1B is explicitly classified as **deferred (`TD-01`)**, not a Stage 01 assumption or blocker.
4. **Why no further broad architecture research**:
   - Monolithic `ZeroFork` is falsified for engineering (`r2_arch_falsify_zerofork_*`).
   - Outer Seatbelt wrapping Codex's restrictive `(deny default)` SBPL deterministically exits `71` (`sandbox-exec: sandbox_apply: Operation not permitted`, `C4`/`C5`/`C6`/`C7`/`C9` in `PROVIDER-R2-EVIDENCE-CORRECTION-002.md` §1.3).
   - Note that vacuous `(allow default)` inside `(allow default)` exits `0` on unsandboxed macOS 27.3.1 (`C2=0`), and single-layer Seatbelt enforces configured denials (`C3`), yet Codex-like restrictive SBPL still permits `fork()` + `setsid()` (`C11=SBPL_SETSID_OK`).
   - No new isolation paradigm is introduced in this package.
5. **Current admission blocker**: Real `codex 0.179.0` engineering lifecycle behavior (approval enforcement, decline blocking, `turn/interrupt` cleanup, restart/persistence) remains **`"not measured"`** until a separately authorized `AUTH-B4-T1A` experiment leaves **`HOLD`**.

---

## 2. Explicit Distinction: Host Non-Containment vs OS/VM Isolation

This design draws a strict, non-negotiable boundary between **honest host non-containment** and **true OS/VM isolation**:

| Dimension | **Tier 1A · Host Non-Containment (`P4 + P1`)** *(This MVP Design)* | **Tier 2 · OS/VM Isolation (`P3-D` MicroVM)** *(Deferred Stage 02+)* |
| --- | --- | --- |
| **Security claim** | **Disclosed personal workstation mode.** Hardens trust pinning, domain separation, approval binding, telemetry, and honest Stop/recovery — does **NOT** contain arbitrary descendants or sever same-UID credentials. | Guest VM boundary isolates process tree, filesystem, network, and host credentials from guest execution. |
| **Process tree / R-ESCAPE** | `setsid` + `kill(-root_pgid, SIGKILL)` misses detached `setsid()` / double-fork escapees. Must report `TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN` or `TIER1A_KNOWN_RESIDUAL_DETECTED`. | Destroying the VM deterministically terminates every guest process (`VM_BOUNDARY_DESTROYED`). |
| **Auth / Keychain (`ai_asid`)** | Same-UID Darwin Security Audit Session shared in-process (`cli_auth_credentials_store = "keyring"`) and across child processes. | Severed at VM boundary (requires separate host auth proxy). |
| **Host crash orphans** | No Darwin `PR_SET_PDEATHSIG`. Orphans may outlive a `SIGKILL`ed host until manual termination or reboot (`HOST_LOST` blocks silent reuse). | Reaped by VM lifecycle teardown. |
| **Filesystem reachability** | Approved shell commands execute with the local user's UID permissions (no outer Seatbelt due to `C7=71`). Mitigated by per-action approval and canonical workspace validation. | Restricted to explicitly mounted guest paths. |
| **Network egress** | Live-window outbound network access and subscription billing/quota remain active during running turns/commands. | Enforced by virtual network policy outside guest. |
| **Status** | Design ready; code not yet wired; real runtime `"not measured"`. | Concept only; out of Stage 01 scope. |

### Claims Explicitly Forbidden in Code, UI, Docs, and Receipts
1. **Forbidden**: Claiming Tier 1A provides complete process-tree containment or closes R-ESCAPE.
2. **Forbidden**: Setting `Profile::Official::helpers_cleared() == true` or constructing `CompletenessEstablished` for Tier 1A (or any non-VM macOS tier).
3. **Forbidden**: Recording a Tier 1A session as `CHAT_ONLY_QUIESCED` or implying `KNOWN_SET_EXITED` covers detached descendants.
4. **Forbidden**: Claiming `setsid()`, `RLIMIT_NPROC`, stripped env, or Seatbelt severs Darwin same-UID Keychain (`ai_asid`) access.
5. **Forbidden**: Claiming Tier 1B built-in tool suppression or `ZeroFork` compatibility on real `codex 0.179.0` is proven.
6. **Forbidden**: Shipping a new Preview app or weakening `state-v1/chat-only/` invariants to admit Tier 1A.

---

## 3. Three-Class Classification: Mandatory Safeguards, Residual Risks, and Deferred Debt

### 3.1 Class A — Mandatory Pre-Admission Safeguards (`SG-01..SG-10`, Non-Waivable Hard Gates)

Every safeguard below MUST be implemented, verified, and green before Tier 1A may be admitted on a Personal Mac Stable installation. None may be waived by user disclosure alone.

| ID | Safeguard | Requirement & Enforcement Mechanism | Failure Behavior |
| --- | --- | --- | --- |
| **SG-01** | **Policy-3 Bundle Trust Pinning** | Verify pinned official bundle `/Library/Application Support/Libravion/providers/codex/0.179.0` (`aarch64-apple-darwin`) via `native/chat/trust.rs` (`ATTR_VOL_UUID`, `0700`/ownership checks, non-symlink, `nlink=1`, ACL, SHA-256 digests). | Fail closed before spawn; emit trust mismatch error. |
| **SG-02** | **Strict Domain Isolation (`tier1a-v1/`)** | Provision dedicated `tier1a-v1/` (`tier1a-v1/codex-home/` + `tier1a-v1/lease.sqlite3`) separate from frozen `state-v1/chat-only/` and Desktop `~/.codex`. Zero writes to `chat-only/config.toml` or `chat-only/lease.sqlite3`. | Fail closed if paths overlap, resolve via symlink, or point into `chat-only/` / `~/.codex`. |
| **SG-03** | **Minimal Tier 1A `config.toml` Lock & Dead-Key Cleanup** | Render locked `tier1a-v1/codex-home/config.toml` enabling only the minimal engineering surface (`shell_tool = true` + approval-required policy). Keep `hooks = false`, `code_mode = false`, `code_mode_only = false`, `code_mode_host = false`, `code_mode_prewarm = false`, `multi_agent_v2 = false`, `[agents] enabled = false`, `plugins = false`, `apps = false`, `remote_plugin = false`, `computer_use = false`, `browser_use = false`, `standalone_web_search = false`, `shell_snapshot = false`, `in_app_updates = false`, and explicitly set `external_agent_memory_import = false`. Remove the two silent dead keys identified in `PROVIDER-R2-OFFICIAL-0179-HELPER-BEHAVIOUR.md` §5 (`codex_hooks`, `memory_tool`). Recheck `config.toml` SHA-256 before every launch. | Fail closed on config drift or missing hash match. |
| **SG-04** | **Minimal Spawn Env Whitelist** | Pass only `CODEX_HOME`, `TMPDIR`, `LANG`, `LC_ALL`, `PATH` (`home.rs::ALLOWED_SPAWN_ENV_KEYS`). Enforce `FORBIDDEN_ENV_KEYS` defense-in-depth (no inherited `OPENAI_API_KEY`, proxy overrides, `CODEX_THREAD_ID`, `CODEX_MCP_PARENT_*`, or Desktop tokens). | Fail closed before `execve` if any forbidden key is present or `CODEX_HOME` differs from `tier1a-v1/codex-home`. |
| **SG-05** | **Hardened Host Lifecycle (`ObserveOnlySessionLock`)** | Promote `ObserveOnlySessionLock` (NOT `ZeroForkSessionLock`) to production macOS code: `setsid()` session leader, `rdy`/`go` pipe barrier, pre-exec sticky `kqueue EVFILT_PROC` (`NOTE_FORK \| NOTE_EXEC \| NOTE_EXIT \| NOTE_EXITSTATUS`), D2 `PROC_PIDTBSDINFO` pinning (`pid`, `ppid`, `pgid`, `uid`, `(pbi_start_tvsec, pbi_start_tvusec)`), zombie-pinned `waitid(WNOWAIT)` scan (`proc_listpgrppids`, `proc_listchildpids`), identity-verified `SIGKILL` only, and mandatory explicit `close_and_observe()` (never rely on `Drop`). | Quarantine generation immediately on `kqueue` error, identity mismatch, or unconfirmed root exit. |
| **SG-06** | **Honest Stop & Tier 1A Lease State Machine** | Separate `tier1a-v1/lease.sqlite3` (`PRAGMA trusted_schema=OFF`, `foreign_keys=ON`, `synchronous=FULL`, `SQLITE_OPEN_NOFOLLOW`, `try_lock`). Lease states: `STARTING`, `HELD`, `QUARANTINED`, `TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN`, `TIER1A_KNOWN_RESIDUAL_DETECTED`, `RECOVERED_BY_VERIFIED_REBOOT`. Unclean reopen forces `HOST_LOST` → `QUARANTINED`, blocking new sessions until `kern.bootsessionuuid` changes. Never write `CHAT_ONLY_QUIESCED` or `KNOWN_SET_EXITED` for Tier 1A. | Block next launch (`idle()` rejects any non-quiesced/non-recovered row). |
| **SG-07** | **Per-Action Approval & Canonical Workspace Enforcement** | Reuse `engineering/job.rs` approval binding: SHA-256 `digest`, `Decide { request, item, digest, allow }`, `field()` control/bidi-char filtering, canonicalized workspace root check, deny-by-default on timeout/error/malformed RPC, single-slot pending approval. | Automatic deny; escalate to `QUARANTINED` on unexpected/out-of-protocol execution. |
| **SG-08** | **First-Run Non-Containment Disclosure & Versioned Risk Acceptance** | Store explicit Human acceptance in `tier1a-v1/lease.sqlite3` table `risk_acceptance(id, disclosure_version, pin_sha256, accepted_at, accepted_by, summary_sha256)`. Re-prompt whenever `disclosure_version` or `pin_sha256` changes. | Startup fails closed if record is missing, mismatched, or declined. |
| **SG-09** | **Release Build & Gate Hygiene** | Any diagnostic probe (`b4_tier1a_probe`, `h1_handshake_probe`, `b1_ui_fixture`) MUST stay behind `--cfg` + `#[cfg(all(..., not(debug_assertions)))] compile_error!`. Release binary token scan MUST report `TOTAL_VIOLATIONS=0`. Keep `Profile::Official::helpers_cleared() == false` and `decision.rs` E4/E5 separation unchanged. | Release build fails compilation if probe cfg is enabled; admission blocked if token scan > 0. |
| **SG-10** | **Empirical Real-`codex 0.179.0` Minimum Lifecycle Proof** | Separately authorized `AUTH-B4-T1A` must pass positive control (approved read-only execution), negative control (declined approval blocks execution), honest Stop/interrupt (`turn/interrupt` + `close_and_observe()`), and restart/persistence check on pinned `codex 0.179.0`. | **Currently BLOCKED — `AUTH-B4-T1A` is `HOLD` / NOT authorized / NOT executed.** |

### 3.2 Class B — Residual Risks Eligible for Explicit Human Acceptance (`RR-A1..RR-A6`, Personal Mac Workstation Only)

These risks are **structurally unclosable on host macOS without a MicroVM boundary** and may only be accepted explicitly by the Human user for single-user personal workstation use (after Class A safeguards are in place):

| ID | Residual Risk | Why Unclosable on Host macOS | Mitigation / Honest Visibility |
| --- | --- | --- | --- |
| **RR-A1** | **R-ESCAPE / Detached Descendants** | Child processes calling `setsid()` / double-fork escape `kill(-root_pgid, SIGKILL)` and may outlive root exit. | Honest Stop verdict (`TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN` or `TIER1A_KNOWN_RESIDUAL_DETECTED`); `hooks`/`code_mode`/`shell_snapshot` stay disabled (`SG-03`). |
| **RR-A2** | **Same-UID Keychain / Security Audit Session (`ai_asid`)** | `codex 0.179.0` links `Security.framework` and uses `cli_auth_credentials_store = "keyring"`; `getaudit_addr().ai_asid` is preserved across `setsid()` and stripped env. | Disclosed clearly (host Libravion performs `0` direct Keychain reads; Codex in-process and same-UID children share `ai_asid`). |
| **RR-A3** | **Live-Window Network Egress & Billing Exposure** | Active Codex process and approved shell commands can reach the network and consume subscription quota during live sessions. | User-scoped `account/read` + per-action approval; zero automatic API-key fallback. |
| **RR-A4** | **Dedicated `tier1a-v1/codex-home/` Metadata Mutation** | Codex mutates locks, caches, logs, and sqlite state inside its own `CODEX_HOME` at runtime. | Isolated from `chat-only/` and `~/.codex` (`SG-02`); `config.toml` SHA-256 rechecked before every launch (`SG-03`). |
| **RR-A5** | **Host-Crash Orphans Until Reboot** | macOS has no `PR_SET_PDEATHSIG`. If Libravion itself is `SIGKILL`ed, running children can remain alive until manually killed or rebooted. | Next reopen sets `HOST_LOST` → `QUARANTINED` and blocks silent reuse until verified `kern.bootsessionuuid` change (`SG-06`). |
| **RR-A6** | **Same-UID Filesystem Reachability by Approved Commands** | Outer Seatbelt wrapping Codex's restrictive `(deny default)` SBPL exits `71` (`C7=71`), so approved shell commands run with user UID filesystem access. | Explicit per-command approval showing command + canonical `cwd` + SHA-256 digest (`SG-07`); decline-by-default on timeout. |

### 3.3 Class C — Deferred Enhancements & Technical Debt (`TD-01..TD-06`, Out of Stage 01 MVP)

| ID | Item | Reason Deferred |
| --- | --- | --- |
| **TD-01** | **Tier 1B (`P4 + P2-A`) Split Control/Execution Plane** | Built-in tool suppression, `item/tool/call` routing, and `ZeroFork` compatibility on real `codex 0.179.0` are all `"not measured"`; even if proven, host exec plane keeps `RR-A1..RR-A6`. Do not block MVP on it. |
| **TD-02** | **Tier 2 (`P3-D`) MicroVM / `Virtualization.framework` + Host Auth Proxy** | Very high engineering cost and auth-proxy complexity; Stage 02+ strong-isolation track only. |
| **TD-03** | **Automated Codex Feature-Schema Consistency Validator** | Compare `home.rs` locked keys against pinned `codex` feature table during version upgrades to prevent future silent drift (follows §5 of `PROVIDER-R2-OFFICIAL-0179-HELPER-BEHAVIOUR.md`). |
| **TD-04** | **Manifest Governance for Undeclared Bundle Binaries** | `bin/codex-code-mode-host` (59,678,976 B) exists inside the `0.179.0` bundle but is absent from `codex-package.json`. Currently mitigated by `code_mode = false` + policy-3 digest pinning; formalize in Stage 02+. |
| **TD-05** | **Windows Native QA & `windows-qa-isolation.ps1` TOCTOU Closure** | Separate Windows release track; does not affect Mac Personal Stable design. |
| **TD-06** | **Live Residual PID Inspector UI** | Richer diagnostic UI listing residual D2 tuples when `TIER1A_KNOWN_RESIDUAL_DETECTED` occurs (Stage 02+ UX polish). |

---

## 4. Concrete Minimal Implementation Plan (`WP-T1A-01..WP-T1A-06`)

> **Execution gating (updated per Grok Build `8072417379` & Human `#32 8072494775`)**: The circular dependency below is resolved by a **3-step sequence** documented in `PROVIDER-R2-TIER1A-IMPLEMENTATION-CONVERGENCE.md`: (1) implement shared `ObserveOnly` lifecycle (`darwin_session.rs`), isolated `tier1a_runtime.rs`/`tier1a_codex.rs`, and debug-only `--cfg b4_tier1a_probe` with all product admission closed; (2) separately authorize & execute `AUTH-B4-T1A`; (3) only after `AUTH-B4` `PASS` and separate approval, wire Mac engineering host/IPC, folder picker, UI, and Personal Mac Stable packaging. That companion document also holds the exact **Windows reuse vs macOS adaptation map**, **Public Runtime vs Codex Adapter boundary**, and **MiniMax disjoint task split (`MM-T1A-01..03`)**.

| Slice | Exact Owned Files (Repo-Relative) | Concrete Symbols & Changes | Entry Gate | Observable Done Criteria |
| --- | --- | --- | --- | --- |
| **WP-T1A-01** Promote `ObserveOnlySessionLock` | `apps/desktop/src-tauri/src/native/provider_session.rs` (new, `#[cfg(target_os = "macos")]`), `apps/desktop/src-tauri/src/native/mod.rs` (1 line export) | Extract `ObserveOnlySessionLock`, D2 `PROC_PIDTBSDINFO` capture, sticky `kqueue EVFILT_PROC`, `waitid(WNOWAIT)` scan (`proc_listpgrppids`/`proc_listchildpids`), identity-verified `SIGKILL`, and explicit `close_and_observe()` (NOT `ZeroForkSessionLock`). Leave `native/chat/containment.rs` `#[cfg(test)]` untouched. | Package review + Human approval to implement | Unit tests pass; `ZeroForkSessionLock` absent from Release binary; `ObserveOnlySessionLock` refuses `Drop`-only silent close without telemetry warning/quarantine. |
| **WP-T1A-02** Add `tier1a-v1/` Domain, Config & Ledger | `apps/desktop/src-tauri/src/native/chat/provider_storage.rs`, `apps/desktop/src-tauri/src/native/chat/home.rs`, `apps/desktop/src-tauri/src/native/tier1a_ledger.rs` (new) | Add `tier1a_state_base()` resolving `tier1a-v1/` (`codex-home/` + `lease.sqlite3`), disjoint from `state-v1/chat-only/` and `~/.codex`. Add `render_tier1a_config()` with `SG-03` keys (removing dead `codex_hooks`/`memory_tool`, adding `external_agent_memory_import = false`). Add `Tier1aLedger` with `risk_acceptance`, `runtime`, `request`, `recovery` tables and `SG-06` lease states (`TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN`, `TIER1A_KNOWN_RESIDUAL_DETECTED`, `QUARANTINED`, `RECOVERED_BY_VERIFIED_REBOOT`). | `WP-T1A-01` green | Path-overlap / symlink rejection tests pass; config renderer SHA-256 test passes; `risk_acceptance` version/pin drift fails closed; `HOST_LOST` blocks restart until `kern.bootsessionuuid` changes; `chat-only/` 0-byte untouched. |
| **WP-T1A-03** Wire macOS Tier 1A Admission & Lifecycle | `apps/desktop/src-tauri/src/engineering/mod.rs`, `apps/desktop/src-tauri/src/engineering/job.rs` | Replace unconditional `!cfg!(windows)` rejection in `admit()` with explicit `admit_macos_tier1a()` verifying `SG-01..SG-08` (leaving Windows path unchanged and leaving `Profile::Official::helpers_cleared() == false`). Wire `Job` start/approve/stop to `ObserveOnlySessionLock` + `Tier1aLedger` + `turn/interrupt` → `close_and_observe()`, recording honest non-containment Stop verdict. | `WP-T1A-02` green + `AUTH-B4-T1A` `PASS` (`SG-10`) | Synthetic `engineering::tests` cover approve-exec, decline-blocks-exec, timeout-deny, workspace escape reject, `setsid` residual honest verdict, and clean restart. |
| **WP-T1A-04** Post-Freeze UI Integration | Desktop UI components on a branch rooted at frozen `agy/macos-foundation-freeze-001` (`c191bea44265433313ee2bbe2c133a92e620b4c1`) | Minimal UI additions only: (1) first-run Tier 1A non-containment disclosure modal (`RR-A1..RR-A6`) bound to `risk_acceptance`, (2) per-action approval card displaying exact command/cwd/SHA-256 digest, (3) honest Stop verdict banner (`PGRP_QUIESCED_RESIDUALS_UNKNOWN` / `KNOWN_RESIDUAL_DETECTED`), (4) `HOST_LOST` verified-reboot recovery guidance. | ZCode `#36` PASS + `WP-T1A-03` green | `typecheck`, `npm test`, `npm run build` green; no fake "contained" / "isolated" copy anywhere in UI strings. |
| **WP-T1A-05** Verification & Release Gates | Tests + Release gate scripts only | Run `tier1a_*` unit/adversarial suite, full `cargo test`, Release build + forbidden-token scan (`TOTAL_VIOLATIONS=0`, zero probe/fixture/ZeroFork symbols), `chat-only/` SHA-256 immutability check, and unmodified ARM64 Release native smoke (`LIBRAVION_GUI_NO_PROVIDER=1` + isolated `LIBRAVION_DATA_ROOT`). | `WP-T1A-04` green | All tests pass; Release token scan `0`; `Profile::Official::helpers_cleared() == false`; no regressions vs `c191bea4`. |
| **WP-T1A-06** Personal Mac Stable Packaging & Acceptance | Delivery checklist & local installation (separate Human sign-off) | Package directly as **Personal Mac Stable** (no new Preview build). Verify single-instance launch, disclosure gate, real approved/declined turn smoke under explicit Human acceptance, Stop verdict visibility, and clean restart. | Independent audit + Codex final review + Human acceptance | Signed acceptance checklist archived on GitHub before declaring Stage 01 complete. |

---

## 5. Must-Not-Touch / Preserved Invariants

| Protected Surface | Preserved Invariant |
| --- | --- |
| `apps/desktop/src-tauri/src/native/chat/decision.rs` | Pure close decision; E4 member set and E5 `CompletenessEstablished` remain strictly separated (E5 uninhabited). |
| `Profile::Official::helpers_cleared()` | Remains `false`. Chat-only `Owner::start()` remains fail-closed until separately governed. |
| `state-v1/chat-only/lease.sqlite3` & `state-v1/chat-only/config.toml` | Zero bytes modified; historical generations 1 and 2 untouched. |
| `apps/desktop/src-tauri/src/native/chat/containment.rs` | Remains `#[cfg(test)]` research boundary; `ZeroForkSessionLock` never promoted into Tier 1A. |
| `apps/desktop/src-tauri/tests/stdio-fixture.mjs` | Untouched. |
| `main`, `integration/stable-track-a`, `agy/macos-foundation-freeze-001` (`c191bea4`), `minimax/macos-arch-retry-stability-001` (`250f4805`) | Untouched / immutable. |
