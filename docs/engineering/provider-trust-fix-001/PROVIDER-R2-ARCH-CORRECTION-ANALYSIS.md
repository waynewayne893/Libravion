# PROVIDER-R2-ARCH-CORRECTION-ANALYSIS.md

- **Task**: `LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Architecture Correction & Engineering Compatibility Assessment
- **Authorization**: Issue #32 comment `8068591149` · Issue #31 comment `8068590602`
- **Author / Execution Node**: Antigravity (AGY) — **no self-review** (independent audit/reproduction retained by **Grok Build**, high-level security review by **Codex**, acceptance by **Human**)
- **Branch**: `agy/macos-provider-r2-arch-correction-001`
- **Preserved Frozen Inputs (immutable, unmodified)**:
  - ZeroFork containment candidate: `agy/macos-provider-r2-containment-001` @ `22b8b43e4d1df266ddaca3f061268a43f419e17e` (code `dfa3b792494cdf1e863b62976b733f2fec52e2a6`)
  - Grok Build independent audit: `qa/grok-build-s01-independent-qa` @ `3ddf45c676d69181736e81c3a319f530e7928488` (`RECEIPT-R2-CONTAINMENT.md`, Issue #32 `8068341315`)
  - B-2 candidate: `dcb601a58b6261f0df55eeb7c58b15e3e314b5b5`
  - B-3 R2 research: `7afb7f6e43cafcd74902b0cf73d37a69696cfbfb`
- **Evidence Grading**: `[F]` Verified fact (offline source, SDK/binary read-only inspection, or executable synthetic test) · `[H]` Hypothesis (not yet runtime-verified on real Provider) · `[U]` Unestablished / `"not measured"`

---

## 1. Executive Summary (Architecture Correction)

1. **`ZeroForkSessionLock` is preserved as a valuable research control — NOT the final engineering architecture.** Both AGY's offline binary analysis and Grok Build's independent audit (`3ddf45c6`, Issue #32 `8068341315`) show that `RLIMIT_NPROC = (0, 0)` enforces hard kernel denial of `fork()`/`posix_spawn()` (`EAGAIN=35`) while leaving in-process threads alive. That **structurally conflicts with core Codex engineering** (shell execution, `git`, compilers, tests, MCP stdio helpers, and `/usr/bin/sandbox-exec`).
2. **Handshake-only `AUTH-B3-CONTAINMENT-COMPAT` is rejected as an engineering compatibility test.** Our synthetic test `r2_arch_falsify_zerofork_blocks_codex_style_shell_and_seatbelt_tool_exec` demonstrates that an in-process handshake (`initialize`, `config/read`, `configRequirements/read`) can succeed completely even while every subsequent `posix_spawn("/bin/sh")` and `posix_spawn("/usr/bin/sandbox-exec")` fails with `EAGAIN=35`.
3. **No unprivileged host-level macOS primitive provides complete containment of arbitrary shell/tool child processes.** Seatbelt is non-nestable (`exit 71`), deprecated, voluntary, and Codex's own embedded SBPL allows `(allow process-fork)`. POSIX `setsid()` + `close_inherited_fds` escapes `kill(-root_pgid, SIGKILL)` and defeats `proc_listpgrppids`/`proc_listchildpids` after reparenting. Darwin `getaudit_addr().ai_asid` stays identical across `setsid()` and stripped environments, so same-UID Keychain audit sessions are not severed without a separate OS boundary.
4. **Recommended implementable path**:
   - **Stage 01 foundation freeze (zero real experiment required)**: preserve `ChatOnly` closed (`Profile::Official::helpers_cleared() == false`, E4/E5 separated, `containment.rs` strictly `#[cfg(test)]`).
   - **Near-term engineering path**: **P4 (Explicitly Restricted, Honest Capability-Tiered Personal Mode) + P1 (Hardened Session/Pgrp/Kqueue/WNOWAIT/Identity-Pinned Lifecycle)** — accurate Stop contract (`PGRP_CONFIRMED_RESIDUALS_UNKNOWN`), zero fake completeness claims.
   - **Preferred medium-term host architecture**: **Staged P2-A (Control/Execution Split via `isolatedDynamicTools` / `item/tool/call` + Host Tool Broker)** — keeps the Provider control plane under `ZeroForkSessionLock` (preventing unbrokered Provider child spawns) while executing explicitly approved tools in a workspace-bounded execution plane with `CODEX_HOME` and secret env stripped.
   - **Optional Stage 02+ strong isolation**: **P2-A + P3-D (MicroVM / Linux guest via Virtualization.framework or container VM)** — the only boundary where destroying the VM genuinely guarantees tree termination, at high deployment cost and with Keychain/subscription bridge complexity.

---

## 2. Offline Evidence Grounding (`[F]`)

### 2.1 Libravion Existing Dual-Profile Architecture (`22b8b43e`)

| File | Verified Architecture Fact (`[F]`) |
| --- | --- |
| `apps/desktop/src-tauri/src/harness.rs` | Defines four profiles: `ChatOnly`, `EngineeringReadOnly`, `ControlledWorkspaceWrite`, `ControlledToolExecution`. Only `ChatOnly` returns `live() == true`; all engineering profiles fail closed. |
| `apps/desktop/src-tauri/src/engineering/mod.rs` | Engineering workbench already assumes a dedicated Codex process per task with `engineering_runs` side ledger (`phase`, `tree_exited`), **gated to Windows (`cfg!(windows)`)** via `admit()`. |
| `apps/desktop/src-tauri/src/engineering/job.rs` | Implements per-item tool approval (`commandExecution`, `fileChange`, digest binding, output caps, workspace-relative path validation, `needs_file_verification()`). |
| `apps/desktop/src-tauri/src/native/terminal.rs` | Uses `command/exec` (`write`, `resize`, `terminate`) for Human-only PTY sessions. |
| `apps/desktop/src-tauri/src/process_host.rs` vs `process_host_unsupported.rs` | Windows enforces `JobObject` (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) + `CREATE_SUSPENDED`; macOS intentionally **fails closed** (`Unsupported`) because Darwin has no kernel JobObject equivalent. |
| `apps/desktop/src-tauri/src/native/chat/{home.rs,policy.rs}` | `ChatOnly` renders locked `config.toml` (`cli_auth_credentials_store = "keyring"`, `sandbox_mode = "read-only"`, `approval_policy = "never"`, `mcp_servers = {}`, 30 disabled features) and sends `isolatedDynamicTools: true`, `dynamicTools: []`, `ephemeral: true`, `sandbox: "read-only"`. |
| `apps/desktop/src-tauri/src/native/chat/recovery.rs` & `ledger.rs` | `Ledger::open` quarantines unclosed `STARTING`/`HELD` generations as `HOST_LOST`; `recovery::recover_for_test` requires a strictly changed boot UUID to transition to `RECOVERED_BY_VERIFIED_REBOOT`. |

### 2.2 Pinned `codex 0.179.0` Read-Only Package & Binary Evidence (`[F]`, Never Executed)

Read-only inspection of the pinned macOS arm64 installation (`codex-package.json`, `bin/codex`, `bin/codex-exec-server`, `bin/codex-code-mode-host`):

- **Package layout** (`codex-package.json`): `layoutVersion: 1`, `version: "0.179.0"`, `target: "aarch64-apple-darwin"`, `entrypoint: "bin/codex"`, `execServer: "bin/codex-exec-server"`, `resourcesDir: "codex-resources"`, `pathDir: "codex-path"`.
- **Helper binaries present**:
  - `bin/codex` (`298,985,840` B): imports `_fork`, `_posix_spawn`, `_posix_spawnp`, `_execvp`, `_setrlimit`, `_setsid`, `_setpgid`, `_pthread_atfork`; links `Security.framework`, `AppKit`, `CoreServices`, `Foundation`, `CFNetwork`, `libobjc.A.dylib`.
  - `bin/codex-exec-server` (`67,683,232` B): declared `execServer`; contains `process/start`, `process/write`, `process/terminate`, `fs/read`, `fs/write`, `sandbox-exec`, `setsid`, `setpgid`, `websocket`, `stdio`.
  - `bin/codex-code-mode-host` (`59,678,976` B): **present in bundle but undeclared in `codex-package.json`**; V8/code-mode host (`v8: 35062` hits, `code_mode: 317` hits).
- **Embedded Seatbelt SBPL** (`bin/codex` @ `0xe8ce0b1`): starts `(version 1) (deny default)` and explicitly emits `(allow process-exec)` and **`(allow process-fork)`**, invoking `/usr/bin/sandbox-exec`.
- **Process detachment (`ProcessMode::NewSession`)**: pinned B-3 R2 source evidence (`codex-rs/utils/pty/src/process_group.rs`, `core/src/spawn.rs:114-132`) confirms `setsid()` + `close_inherited_fds_except(&[])` on macOS shell/PTY paths.
- **Control/execution split protocol primitives present**: `thread/start` supports `isolatedDynamicTools` + `dynamicTools` (`DynamicToolSpec`), emitting server request `item/tool/call` (`DynamicToolCall`). Approval methods present: `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/permissions/requestApproval`, `command/exec{,/write,/resize,/terminate}`.
- **Native subscription auth**: `cli_auth_credentials_store = "keyring"` (`Codex Auth` via `Security.framework`), plus `auth.json` fallback when configured `"file"`.
- **Note on real runtime**: all real `codex 0.179.0` execution behavior under any new containment mode remains **`"not measured"`** (`[U]`).

---

## 3. Reassessed Threat Model (Separation of Controls)

| Engineering Dimension | Primary Threat | **Prevention** (Hard Block) | **Detection** | **Attribution** | **Residual Risk Accepted / Open** |
| --- | --- | --- | --- | --- | --- |
| **Shell / tool execution** | Arbitrary commands, file writes, or unapproved tools | Explicit Human approval + canonical workspace check (P2-A/job.rs); `ZeroFork` on control plane (P2-A) | `item/started`, `item/tool/call`, `kqueue(NOTE_FORK/NOTE_EXEC)` | `request_id` + tool item digest + `PROC_PIDTBSDINFO` | Approved shell tools can run arbitrary user-UID code in host tiers |
| **Child processes & R-ESCAPE** | `setsid()` / double-fork / closed-fd orphans | Only **P3-D MicroVM** (or `ZeroFork` for fork-free `ChatOnly` / P2-A control plane) | Sticky `kqueue(NOTE_FORK)` + `WNOWAIT` `proc_listpgrppids`/`proc_listchildpids` | Root `(pid, ppid, pgid, uid, start)` + direct/pgrp members | Reparented double-fork orphans invisible to host scans (verified in `r2_arch_falsify_p1_*` and `r2_arch_falsify_p2a_*`) |
| **Stop / Cancel** | PID reuse race; false "all exited" claim | D2 identity re-check before `SIGKILL` | `waitid(WNOWAIT)` + `pipes_drained` + `kill(-pgid, 0)` | Pinned root identity | Honest non-VM verdict is `PGRP_CONFIRMED_RESIDUALS_UNKNOWN`, **never** complete tree exit |
| **Crash / Recovery** | Parent `SIGKILL` / host reboot (no Darwin `PR_SET_PDEATHSIG`) | None at kernel (Darwin limit) | `Ledger::open` marks unclosed `STARTING`/`HELD` as `QUARANTINED / HOST_LOST` | `kern.bootsessionuuid` + pinned scope/ledger digest | Orphans may survive until reboot (`recovery.rs` enforces changed boot UUID) |
| **Auth / Network / Shared Home** | Token theft, silent egress, `codex-home` mutation | `CODEX_HOME` / secret env stripped from P2-A Execution Plane; locked `config.toml` on Control Plane | `account/updated` dirty flag; config SHA-256 recheck | Single-owner ledger lock + generation row | Same-UID `ai_asid` persists across `setsid()` (`r2_arch_falsify_p2a_*`); Mach/XPC delegation (`RR-1`), live-window network/home (`RR-2`/`RR-3`) stay open without OS/VM isolation |

---

## 4. Five-Paradigm Comparison & Falsification Matrix

| Paradigm | Core Engineering (Shell/Git/Build) | Blocks R-ESCAPE? | Preserves Keychain / OAuth-0? | Deployment Cost | Key Falsification / Verdict |
| --- | --- | --- | --- | --- | --- |
| **Research Control: Monolithic `ZeroForkSessionLock`** (`22b8b43e`) | **Blocked (`EAGAIN=35`)** | Yes (direct `fork`/`posix_spawn`) | Yes (`ai_asid` kept) | Low | **Falsified for engineering** (`r2_arch_falsify_zerofork_*`); keep for `ChatOnly` & P2-A **control plane** only |
| **P1: Native pgrp/session + `kqueue` + `WNOWAIT` + Identity Pin** | **Yes** | **No** (detect/attribute root only) | **Yes** | Low | `setsid()` child survives `kill(-root_pgid, SIGKILL)` (`r2_arch_falsify_p1_*`); usable ONLY with honest Stop contract |
| **P2-A: Split Control/Execution (`isolatedDynamicTools` + Host Broker)** | **Yes (brokered)** | Control plane: **Yes (`ZeroFork`)** · Exec plane: **No (host)** | **Yes** (auth stays in control plane) | Medium | **Preferred host architecture**: strips `CODEX_HOME`/secrets from tools (`r2_arch_prototype_p2a_*`); host exec plane still has `ai_asid` + R-ESCAPE (`r2_arch_falsify_p2a_*`); real `codex` tool behavior **`"not measured"`** |
| **P2-B: Codex Native Approval + Embedded Seatbelt** | **Yes** | **No** (`(allow process-fork)`) | **Yes** | Low | Defense-in-depth UX only; cannot establish independent host containment or stop completeness |
| **P3-A: Outer Seatbelt (`sandbox-exec`)** | Degraded / fails nested | **No** (`setsid` allowed; non-nestable) | Unverified | Medium | **Rejected** (`exit 71` nested, `r2_arch_falsify_p3a_*`); deprecated & voluntary |
| **P3-B: Apple App Sandbox / XPC** | Severely restricted | Partial (XPC-managed) | **No** (breaks external CLI & Keychain reuse) | High | **Incompatible** with pinned external `codex` binary model |
| **P3-C: Dedicated macOS UID** | **Yes** | Partial (still needs stop/kill as UID) | **No** (breaks OAuth-0 Keychain reuse) | High (admin/sudo) | High operational friction + violates Keychain reuse constraint |
| **P3-D: MicroVM / Container VM (`Virtualization.framework`)** | **Yes (guest)** | **Yes (destroy VM boundary)** | **No / Complex** (needs host auth proxy) | **Very High** | **Only complete containment boundary**; defer to Stage 02+ optional Tier 2 |
| **P4: Explicitly Restricted Personal Mode** | **Yes (opt-in tiered)** | **No (disclosed)** | **Yes** | Low | Honest trust labeling + explicit residual-risk acceptance; **foundation for Tier 1A / 1B** |

---

## 5. Closure of Grok Build Technical Observations (`3ddf45c6`)

| Grok Build Observation | Status in This Correction | Evidence |
| --- | --- | --- |
| 1. Pre-exec barrier abort (`exit 117`) untested in candidate | **Closed** (`#[cfg(test)]`) | `r2_arch_verify_pre_exec_barrier_abort_cleanup_and_explicit_stop_vs_drop` explicitly closes `go[1]` without `'G'`, verifies `WIFEXITED && WEXITSTATUS == 117`, zero marker creation, clean `waitpid`. |
| 2. `Drop` skips zombie residual scan | **Documented & Tested** | Same test contrasts `Drop` (kills & reaps cleanly → `ESRCH`, no orphan process) vs explicit `close_and_observe()` (returns full `WNOWAIT` residual report). Production contract: normal/error closes MUST call `close_and_observe()`, never rely on `Drop`. |
| 3. `kqueue` coalescing requires sticky bits; `AUTH-B3` handshake-only is insufficient | **Adopted** | Sticky bits retained; `AUTH-B3-CONTAINMENT-COMPAT` formally marked rejected (`GD-A2`) and replaced by engineering-capable proposal **`AUTH-B4-ENGINEERING-COMPAT`** (proposal only, not executed). |

---

## 6. Recommended Implementable Path

1. **Immediate (Stage 01 Freeze Preparation)**: Keep `Official::helpers_cleared() == false`, E4/E5 separated, and `containment.rs`/`arch_eval.rs` strictly `#[cfg(test)]`. Zero real experiment is required to freeze Stage 01.
2. **Near-Term Implementable MVP (Tier 1A)**: **P4 + P1** — explicit personal engineering opt-in paired with `ObserveOnlySessionLock` (`setsid` + `kqueue` + `WNOWAIT` + D2 identity pinning) and honest Stop verdict (`PGRP_CONFIRMED_RESIDUALS_UNKNOWN`), reusing existing `engineering/job.rs` approval patterns and `HOST_LOST` reboot recovery.
3. **Recommended Host Target (Tier 1B)**: **P4 + P2-A** — keep `codex` control plane under `ZeroForkSessionLock` with `isolatedDynamicTools: true` and host-brokered `item/tool/call`, stripping `CODEX_HOME`/secrets from the Execution Plane (subject to future `GD-A3` `AUTH-B4-ENGINEERING-COMPAT` validation).
4. **Future Strong Isolation (Tier 2, Stage 02+)**: **P2-A + P3-D (MicroVM)** only when complete tree destruction and hard OS isolation justify VM deployment cost and an explicit auth-proxy design.
