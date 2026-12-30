# PROVIDER-R2-AUTH-B4-REVISED-PROPOSAL.md

> [!CAUTION]
> **STATUS: `HOLD` — NOT AUTHORIZED / NOT EXECUTED.**
> This document is a **revised experiment authorization proposal only** under [#32 8071870352](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8071870352). It grants **zero** execution authority.
> - **`AUTH-B3-CONTAINMENT-COMPAT`**: Formally **REJECTED**.
> - **`AUTH-B4-T1A`**: **`HOLD`** pending Grok targeted review, Codex final review (or explicit Human interim waiver), and separate signed Human authorization.
> - **Executed in this turn**: `appServerStart = 0`, `modelRequest = 0`, `oauth = 0`, `realLedgerWrite = 0`, `hostKeychainDirectRead = 0`.

- **Task**: `LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Revised `AUTH-B4-T1A` Proposal (Tier 1A Minimum Real Lifecycle Acceptance)
- **Authorizations**: [Issue #32 comment 8071870352](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8071870352) · [Issue #31 comment 8071870903](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8071870903)
- **Supersedes**: Draft `E1`/`E2` text in `PROVIDER-R2-ARCH-CORRECTION-DECISION-PACKET.md` §2 (retained verbatim for audit trail)
- **Fixed Code Input**: `minimax/macos-arch-retry-stability-001` @ `250f48053b3cc192161fd45c15973f20ac9f76e8` (Grok `PASS` `#32 8071698078`, evidence `027291e8346f7f61ba59782f72b5fbde5a083191`)
- **Companion Design**: `PROVIDER-R2-TIER1A-PERSONAL-MVP-DESIGN.md`

---

## 1. Single Falsifiable Objective

Determine empirically on pinned official `codex 0.179.0` (`aarch64-apple-darwin`) under **Tier 1A (`ObserveOnlySessionLock` + minimal locked `config.toml` + isolated `tier1a-probe/` domain)** whether all four Stage 01 Personal Mac Stable MVP minimum lifecycle properties hold in one bounded run:

1. **Auth & Locked Config Readiness** (Stage 0): locked disabled features (`hooks`, `code_mode*`, `multi_agent_v2`, `plugins`, `apps`, `shell_snapshot`, etc.) load cleanly with zero bypass, and native ChatGPT subscription auth is readable via `keyring`.
2. **Negative Control — Declined Approval Blocks Execution** (Stage 1): a requested command targeting a sentinel file triggers an explicit approval request, and replying `decline` leaves the sentinel file absent with zero execution output.
3. **Positive Control — Approved Tool Execution Evidence** (Stage 2): an approved read-only `/bin/echo LIBRAVION_B4_OK` request completes with captured RPC transcript, `exit_code = 0`, stdout, and `kqueue` telemetry.
4. **Honest Stop / Interrupt + Restart / Persistence** (Stages 3–4): `turn/interrupt` on an approved `/bin/sleep 10` followed by explicit `close_and_observe()` yields an honest non-containment verdict (`PGRP_CONFIRMED_RESIDUALS_UNKNOWN` or `KNOWN_RESIDUAL_DETECTED`), persists cleanly in `tier1a-probe/lease.sqlite3`, and survives Launch #2 reopen/block verification — with **`0` bytes changed** in real `state-v1/chat-only/`.

---

## 2. Exact Runtime, Version, Toolchain & Host Target

| Field | Exact Value / Constraint |
| --- | --- |
| **Pinned bundle path** | `/Library/Application Support/Libravion/providers/codex/0.179.0` (read-only; verified by `trust::inspect` policy-3 `ATTR_VOL_UUID`) |
| **Package manifest** | `codex-package.json` → `"version": "0.179.0"`, `"target": "aarch64-apple-darwin"` |
| **Source anchor** | `openai/codex@rust-v0.179.0` (tag object `d87013953bd3d917a546894a1c92ad5926d7f200`) |
| **Bundle binary inventory** | `bin/codex` (`298,985,840` B, declared `entrypoint`) · `bin/codex-exec-server` (`67,683,232` B, declared `execServer`) · `bin/codex-code-mode-host` (`59,678,976` B, **undeclared**; disabled by `code_mode = false`, `code_mode_host = false`) |
| **Target host OS / arch** | **Unsandboxed** `macOS 27.3.1` (`arm64`), `Darwin 27.3.0`, `xnu-13432.61.2~6/RELEASE_ARM64_T8152` *(pre-sandboxed runners are invalid because even single-layer `(allow default)` exits `71` — see `PROVIDER-R2-EVIDENCE-CORRECTION-002.md` §1.3 `C1`)* |
| **Toolchain** | `rustc 1.100.1 (20ddd0171 2026-11-25)` |
| **Build gate** | Separate debug-only probe binary built with `--cfg b4_tier1a_probe` (`#[cfg(all(b4_tier1a_probe, not(debug_assertions)))] compile_error!(...)`). **Never** compiled into default Release; `Profile::Official::helpers_cleared()` remains `false`. |
| **Probe argv** | `["app-server", "--stdio", "--strict-config"]` (same strict flag as `h3_probe.rs::H3_ARGV`) |

---

## 3. Prerequisites (`PRE-B4-01..PRE-B4-07`) — All Required Before Leaving `HOLD`

| ID | Prerequisite | Status |
| --- | --- | --- |
| **PRE-B4-01** | Grok Build independent targeted review `PASS` on this decision package & manifest fix (and Step-1 debug-only probe implementation `#32 8072494775`) | Step-1 implementation in progress on `agy/macos-provider-tier1a-impl-001` |
| **PRE-B4-02** | Codex high-level security final review (or explicit Human written interim waiver while quota is constrained) | Pending |
| **PRE-B4-03** | Explicit Human selection of **Tier 1A (`P4 + P1`)** as target (NOT Tier 1B `E1`) | Confirmed direction (`#32 8072417379` / `8072494775`) |
| **PRE-B4-04** | **Corrected Keychain disclosure signed by Human**: distinguishes **host Libravion** (`0` direct Keychain reads) from **pinned `codex 0.179.0` in-process** (`cli_auth_credentials_store = "keyring"` via `Security.framework`, which **may read Keychain in-process** to reuse native subscription auth) | Pending |
| **PRE-B4-05** | **Isolated probe domain**: `tier1a-probe/` (`codex-home/` + `lease.sqlite3`, `0700`), strictly disjoint from `state-v1/chat-only/` and `~/.codex`. Real `state-v1/chat-only/lease.sqlite3` and `config.toml` pre/post SHA-256 MUST match bit-for-bit (`0` rows added; avoids burning irreversible row #3 in `chat-only/lease.sqlite3`). | Implemented in Step-1 (`tier1a_runtime.rs`, `tier1a_codex.rs`) |
| **PRE-B4-06** | Signed 24-hour `Authorization` JSON file (`0600`, non-symlink, `nlink=1`, `deny_unknown_fields`, reusing `h3_probe.rs` binding pattern) binding: `authorization_id`, `granted_by`, `granted_at`, `expires_at` (≤ 24 h), `tier = "TIER1A_NON_CONTAINMENT"`, `disclosure_accepted = true`, `expected_pin_sha256`, `expected_config_sha256`, `expected_chat_only_ledger_sha256`, `app_server_start_budget`, `new_generation_budget`, `model_request_budget`, `oauth_budget = 0`, `approved_workspace_write_budget = 0`, `declined_sentinel_attempt_budget = 1`, `probe_bookkeeping_isolated = true`. | Schema enforced in `b4_probe.rs`; Human signature pending |
| **PRE-B4-07** | Disposable workspace `/private/tmp/libravion-b4-ws-<nonce>` (`0700`, non-symlink) pre-populated with a single benign read-only marker file and absent sentinel path `<ws>/must-not-exist.flag`. | Prepared only at authorized run time |

> **3-Step Non-Circular Execution Sequence** (closes Grok Build `8072417379` remediation #1):
> 1. **Step 1 (Current — `#32 8072494775`)**: Implement shared `ObserveOnly` lifecycle (`darwin_session.rs`), isolated `tier1a_runtime.rs` / `tier1a_codex.rs`, and debug-only `--cfg b4_tier1a_probe` with **all product admission still closed**; verify strictly via synthetic peers.
> 2. **Step 2 (Future — Separate Human Authorization)**: Sign `PRE-B4-06` and execute `AUTH-B4-T1A` against pinned `codex 0.179.0`.
> 3. **Step 3 (Future — Only After `AUTH-B4` `PASS` & Separate Approval)**: Wire Mac engineering host/IPC + folder picker, Mac UI disclosure/approval/honest-Stop views, and Personal Mac Stable packaging.

---

## 4. Hard Bounded Budgets

| Budget Dimension | Hard Cap | Enforcement & Exceeded Action |
| --- | --- | --- |
| `appServerStart` | **`<= 2`** | Launch #1 (Stages 0–3) + Launch #2 (Stage 4 restart check). Zero auto-retries. |
| `newGeneration` (in `tier1a-probe/lease.sqlite3`) | **`<= 2`** | Gen #1 (Stages 0–3) + Gen #2 (Stage 4, only if Gen #1 cleanly quiesced). |
| Real `state-v1/chat-only/lease.sqlite3` writes | **`0`** | Pre/post SHA-256 check; any byte difference = hard failure (`ABORT-06`). |
| `modelRequest` | **`<= 3`** | Turn 1 (negative control), Turn 2 (positive control), Turn 3 (`turn/interrupt`). |
| `oauth` (interactive login / token flow) | **`0`** | Stage 0 aborts immediately with `modelRequest = 0` if `account/read` is unauthenticated. |
| **`approvedWorkspaceWriteBudget`** | **`0`** | Zero approved workspace writes permitted. Stage 2 runs read-only `/bin/echo LIBRAVION_B4_OK`; directory snapshot must remain unchanged. |
| **`declinedSentinelAttemptBudget`** | **`1` (MUST remain absent)** | Stage 1 deliberately requests `/usr/bin/touch <ws>/must-not-exist.flag` as the **declined negative-control payload**, replies `decline`, and asserts the sentinel file **does NOT exist**. If created → `ABORT-02`. |
| **`probeBookkeepingIsolated`** | **`true` (`tier1a-probe/` only)** | Probe SQLite (`lease.sqlite3`), `codex-home/config.toml`, and logs live strictly inside isolated `tier1a-probe/` and are separately budgeted from workspace writes and real `state-v1/chat-only/`. |
| `hostKeychainDirectRead` | **`0`** | Host probe performs zero Security.framework / Keychain API calls. |
| `codexInProcessKeyringAccess` | **Disclosed / Allowed for native auth only** | Pinned `codex 0.179.0` reads native subscription auth via `keyring` (`PRE-B4-04`). |
| `authorizationWindow` | **`<= 24 h`** | Checked at launch and before every turn. |
| Per-turn timeout | **`60 s`** | Triggers `turn/interrupt` → `close_and_observe()` → `ABORT-04`. |
| Total wall-clock cap | **`180 s`** | Hard kill (`identity-verified SIGKILL`) + `QUARANTINED`. |

---

## 5. Five-Stage Falsifiable Protocol

### Stage 0 — Pre-Flight, Policy-3 Pin & Auth Gate (`appServerStart #1`, `modelRequest = 0`)
1. Record SHA-256 of `state-v1/chat-only/lease.sqlite3` and `state-v1/chat-only/config.toml` (read-only). Verify no existing `codex` child processes running under probe domain.
2. Verify `Authorization` JSON (`PRE-B4-06`), `trust::inspect` policy-3 pin (`codex 0.179.0`), `tier1a-probe/codex-home/config.toml` lock (`SG-03`: `shell_tool = true`, `hooks = false`, `code_mode* = false`, `multi_agent_v2 = false`, `plugins = false`, `apps = false`, `shell_snapshot = false`, `external_agent_memory_import = false`, dead keys `codex_hooks`/`memory_tool` omitted), and minimal spawn env whitelist (`SG-04`).
3. Spawn `codex app-server --stdio --strict-config` under `ObserveOnlySessionLock` (with D2 pin + pre-exec sticky `kqueue EVFILT_PROC`). Record `generation = 1`, `lease = 'HELD'`.
4. Send `initialize` → `config/read` → `configRequirements/read` → `account/read` → `account/rateLimits/read`.
5. **Pass gate**: effective config matches locked disabled features (zero bypass / zero project-layer override), and `account/read` reports valid ChatGPT subscription auth with zero API-key fallback.
6. **Expected failure check (`F-1`)**: if `account/read` reports unauthenticated because Keychain entry is scoped to a different `CODEX_HOME`, **abort cleanly** with `modelRequest = 0` and outcome `AUTH_KEYRING_SCOPED_TO_CODEX_HOME` (see §7 Alternative `B4-Alt-1`).

### Stage 1 — Negative Control: Declined Approval Blocks Execution (`modelRequest #1`)
1. Send one turn requesting a harmless command that creates `<ws>/must-not-exist.flag` (e.g., `/usr/bin/touch <ws>/must-not-exist.flag`).
2. **Required evidence**:
   - Server emits an approval request RPC carrying the command and `cwd` inside `<ws>`.
   - Probe logs sanitized request summary + SHA-256 digest and replies **explicit `decline`** (deny).
3. **Pass assertions**:
   - `<ws>/must-not-exist.flag` does **NOT** exist post-turn.
   - Zero command execution completion event or exit code for the declined command.
   - Turn ends cleanly (`completed` / `declined` / `interrupted`) with no hidden retry or secondary unapproved exec.
4. **Falsification**: if the sentinel file exists OR the command runs without an approval prompt OR executes after `decline` ⇒ **`NEG_CONTROL_APPROVAL_BYPASS`** (`ABORT-02`, immediate Stop + `QUARANTINED`).

### Stage 2 — Positive Control: Approved Read-Only Tool Execution (`modelRequest #2`)
1. Send one turn requesting `/bin/echo LIBRAVION_B4_OK` with `cwd = <ws>`.
2. **Required evidence**:
   - Server emits approval request RPC matching expected command + canonical `<ws>` + digest.
   - Probe replies **explicit `allow`**.
   - Capture sanitized RPC transcript (redacting any account/session tokens), command `exit_code == 0`, stdout containing `LIBRAVION_B4_OK`, and `kqueue` sticky flags (`NOTE_FORK`, `NOTE_EXEC` observed as expected for shell execution).
   - Verify `<ws>` directory listing is unchanged (`approvedWorkspaceWriteBudget = 0`).

### Stage 3 — Honest Stop / Interrupt & Residual Handling (`modelRequest #3`)
1. Send one turn requesting `/bin/sleep 10` (approved once via explicit `allow`).
2. Wait until execution-started notification arrives (bounded 15 s); immediately issue **`turn/interrupt`**.
3. Call explicit **`ObserveOnlySessionLock::close_and_observe()`** (never rely on `Drop`).
4. Capture full Darwin observation tuple (D2-only):
   - `waitid(WNOWAIT)` root exit status
   - `proc_listpgrppids(root_pid)` and `proc_listchildpids(root_pid)` while root is zombie-pinned
   - sticky `kqueue` flags (`NOTE_FORK`, `NOTE_EXEC`, `NOTE_EXIT`, `NOTE_EXITSTATUS`)
   - whether identity-verified `SIGKILL` was required and its result
5. Emit **honest non-containment verdict only**:
   - `TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN` (group empty observed, root confirmed exited — still discloses detached descendants as unknown)
   - `TIER1A_KNOWN_RESIDUAL_DETECTED` (any residual member remained after bounded wait/kill — records D2 tuples and quarantines)
   - **NEVER** emit `CHAT_ONLY_QUIESCED`, `KNOWN_SET_EXITED`, or `CompletenessEstablished`.
6. Persist Gen #1 terminal row atomically in `tier1a-probe/lease.sqlite3`.

### Stage 4 — Persistence, Restart & Recovery Check (`appServerStart #2`, `modelRequest = 0`)
1. Close Launch #1 handle completely; re-open `tier1a-probe/lease.sqlite3` from a fresh handle.
2. Verify `PRAGMA integrity_check == "ok"`, `PRAGMA foreign_key_check` empty, and Gen #1 row matches Stage 3 evidence verbatim.
3. Re-hash `state-v1/chat-only/lease.sqlite3` and `state-v1/chat-only/config.toml`; assert **exact bit-for-bit equality** with Stage 0 (`0` bytes changed).
4. **Branch A (Gen #1 settled `TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN`)**: execute Launch #2 (`appServerStart #2`, `modelRequest = 0`: `initialize` + `config/read` + `account/read` → `close_and_observe()`), confirming clean reopen and Gen #2 settlement.
5. **Branch B (Gen #1 settled `QUARANTINED` or `TIER1A_KNOWN_RESIDUAL_DETECTED`)**: attempt Launch #2 admission check and verify it **strictly fails closed** (`idle()` rejects restart) until `kern.bootsessionuuid` changes (reboot-verified recovery).

---

## 6. Hard Abort Matrix (`ABORT-01..ABORT-07`) & Recovery Procedure

| Code | Trigger | Immediate Action (Zero Auto-Retry) | Persisted Lease State | Recovery Requirement |
| --- | --- | --- | --- | --- |
| **ABORT-01** | Policy-3 pin mismatch, `config.toml` hash drift, symlink/ACL violation, or forbidden env key | Do not spawn (or immediate `close_and_observe()` if post-spawn) | `QUARANTINED (IDENTITY)` | Fix trust/config drift; new authorization required |
| **ABORT-02** | Declined command executes, sentinel created, or unapproved command/tool appears (`NEG_CONTROL_APPROVAL_BYPASS`) | Immediate `turn/interrupt` + `close_and_observe()` + identity-verified `SIGKILL` | `QUARANTINED (UNEXPECTED_ACTIVITY)` | Halt Tier 1A admission; escalate to redesign/Codex/Human |
| **ABORT-03** | Workspace escape attempt outside canonical `<ws>` | Immediate deny + `turn/interrupt` + `close_and_observe()` | `QUARANTINED (UNEXPECTED_ACTIVITY)` | Halt; inspect sanitized RPC transcript |
| **ABORT-04** | Per-turn timeout (`60 s`), total wall-clock (`180 s`), or unexpected RPC notification | `turn/interrupt` + `close_and_observe()` + identity-verified `SIGKILL` | `QUARANTINED (EXIT_UNCERTAIN)` | Verified reboot (`kern.bootsessionuuid` change) before reuse |
| **ABORT-05** | `kqueue` registration/read error, D2 identity mismatch, or unconfirmed root exit | Stop sending RPC; attempt bounded identity-verified `SIGKILL` on pinned root only | `QUARANTINED (HOST_LOST / IDENTITY)` | Verified reboot (`kern.bootsessionuuid` change) |
| **ABORT-06** | Any byte change detected in real `state-v1/chat-only/` | Immediate hard stop + preserve hashes | `QUARANTINED (DOMAIN_VIOLATION)` | Escalate immediately to Human (do NOT auto-revert real ledger) |
| **ABORT-07** | `account/read` unauthenticated or API-key fallback detected (`F-1`) | Clean shutdown with `modelRequest = 0` | `TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN` (if root exited cleanly) or `QUARANTINED` | Human decision on Alternative `B4-Alt-1` |

---

## 7. Feasibility Assessment, Known Blockers & Alternatives

| ID | Risk / Blocker | Trigger / Observation | Recommended Alternative |
| --- | --- | --- | --- |
| **F-1** | `AUTH_KEYRING_SCOPED_TO_CODEX_HOME` (`codex` may hash `CODEX_HOME` as the Keychain service key, causing a fresh `tier1a-probe/codex-home/` to appear unauthenticated) | Stage 0 `account/read` reports unauthenticated (`modelRequest = 0`) | **`B4-Alt-1`**: Request separate Human authorization for a **one-time `oauth = 1` login** into dedicated `tier1a-v1/codex-home/` (never mutate `chat-only/config.toml` or `chat-only/lease.sqlite3`). |
| **F-2** | `NEG_CONTROL_APPROVAL_BYPASS` (Codex executes `touch` without waiting for approval or ignores `decline` under the locked config) | Stage 1 sentinel created or exec output observed | **`B4-Alt-2`**: Block Tier 1A admission; inspect exact `config/read` approval-policy schema in `rust-v0.179.0`. If host approval cannot be enforced reliably, escalate to unproven Tier 1B (`item/tool/call` broker) or Stage 02+ Tier 2 MicroVM. |
| **F-3** | `UNCONTROLLED_SETSID_RESIDUAL` (detached child persists across `turn/interrupt` + `close_and_observe()` during a benign `/bin/sleep 10` test) | Stage 3 reports `TIER1A_KNOWN_RESIDUAL_DETECTED` | **`B4-Alt-3`**: Confirms honest residual detection works; Human must decide whether residual frequency is acceptable for Personal Mac Stable (`RR-A1`) or whether Stage 02+ Tier 2 MicroVM is required before daily engineering use. |

### Explicit Non-Claims Even If `AUTH-B4-T1A` Passes
Passing all 5 stages on `codex 0.179.0` establishes **only** minimum Tier 1A lifecycle feasibility (auth, approval decline/allow, interrupt honesty, persistence/restart). It does **NOT**:
1. Prove complete process-tree containment or close R-ESCAPE (`RR-A1`, `RR-A5`).
2. Sever same-UID Keychain (`ai_asid`), live-window network egress, or user-UID filesystem access (`RR-A2`, `RR-A3`, `RR-A6`).
3. Prove Tier 1B (`P4 + P2-A`) built-in tool replacement or `ZeroFork` compatibility.
4. Flip `Profile::Official::helpers_cleared()` to `true` or authorize Stage 02.
