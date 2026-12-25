# PROVIDER-R2-CONTAINMENT-ARCHITECTURE-CANDIDATE.md

- **Task**: `LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · R-ESCAPE Containment, Attribution & Safe-Exit Engineering Candidate
- **Author / Execution Node**: Antigravity (AGY) — high-complexity Provider security engineering execution node (**no self-review**)
- **Authorization**: Issue #32 comment `8065984168` · Issue #31 comment `8065983426`
- **Frozen Inputs (immutable, unmodified)**:
  - B-2 candidate: `dcb601a58b6261f0df55eeb7c58b15e3e314b5b5`
  - B-3 R2 research: `7afb7f6e43cafcd74902b0cf73d37a69696cfbfb`
- **Branch**: `agy/macos-provider-r2-containment-001`
- **Implementation Module**: `apps/desktop/src-tauri/src/native/chat/containment.rs` (strictly `#[cfg(test)]` — absent from shipped release artifacts, not wired into `Profile::Official` or `Owner::start`/`close`)
- **Evidence Grading**: `[F]` Verified fact (SDK header / binary linkage / executable test) · `[H]` Hypothesis (not yet verified on real Provider) · `[U]` Unestablished

---

## 1. Executive Summary

Prior research (`7afb7f6e`) established that pure post-hoc metadata observation (`K1`/`K2`/direct-parent walk/pipes) cannot detect a reparented `setsid()` escapee that closes inherited file descriptors, and that Seatbelt cannot block `setsid()`.

This engineering candidate moves from survey to an **executable, kernel-enforced macOS/XNU prototype** (`#[cfg(test)]`):

1. **Prevention (`ZeroForkSessionLock`)**: places the child in its own session (`setsid()`) and applies an **irreversible `setrlimit(RLIMIT_NPROC, {0, 0})`** inside `pre_exec` behind a synchronized `rdy`/`go` pipe barrier *before* `execve()`. On Darwin 27.3.1, in-process threads (`pthread_create`) and GCD (`dispatch_semaphore_*`) continue to work, while `fork()`, `posix_spawn()`, `setsid()`, `setpgid()`, and raising `RLIMIT_NPROC` are all **kernel-denied** (`EAGAIN=35` / `EPERM=1`).
2. **Continuous Kernel Telemetry (`kqueue` `EVFILT_PROC`)**: registers `NOTE_FORK | NOTE_EXEC | NOTE_EXIT | NOTE_EXITSTATUS` *before* releasing the `go` barrier. Even in `ObserveOnlySessionLock` (without `RLIMIT_NPROC=0`), a reparented double-fork or `posix_spawn` escapee that closes all inherited fds and exits the process group still latches `fork_observed = true`, and a post-launch `execv()` latches `post_launch_exec_observed = true` — both forcing `Quarantined` (`UNEXPECTED_ACTIVITY`).
3. **D2-Compliant Identity Pinning (`PROC_PIDTBSDINFO`)**: captures `(pid, ppid, pgid, uid, (pbi_start_tvsec, pbi_start_tvusec))` only (zero env/argv/memory/fd/Keychain reads). Forced `SIGKILL` re-verifies the exact pinned identity first and never signals an unverified or recycled PID.
4. **Zombie-Pinned Residual Scan (`waitid(..., WNOWAIT)`)**: pins the exited root as an unreaped zombie while querying `proc_listpgrppids(pid)` and `proc_listchildpids(pid)`, eliminating the PID/PGID-reuse race before `waitpid` reaps the root and probes `kill(-pid, 0)`.

**Boundary preservation**: `Profile::Official::helpers_cleared()` remains `false`, `Profile::Official::approved_package()` and `command()` still fail closed, E4/E5 type separation (`CompletenessEstablished` uninhabited, `ObservationKind` private to `lifecycle.rs`) is untouched, `ledger.rs` SQL/schema is unchanged, frozen `scope` JSON / `LOCKED_DISABLED_FEATURES` / `configSha256` are unchanged, and `tests/stdio-fixture.mjs` is untouched.

---

## 2. Offline Darwin/XNU Kernel & Binary Facts (`[F]`)

### 2.1 Darwin 27.3.1 SDK & Verified Kernel Quirks

| Primitive / Header | Verified Fact (`[F]`) | Engineering Consequence |
| --- | --- | --- |
| `<sys/event.h>:357` | `NOTE_TRACK`, `NOTE_TRACKERR`, and `NOTE_CHILD` are **no longer supported as of macOS 10.5**. | `kqueue` cannot follow child PIDs across forks on Darwin. Do not design around `NOTE_TRACK`. |
| `<sys/event.h>:72,261-267` | `EVFILT_PROC` (`-5`) supports `NOTE_EXIT` (`0x80000000`), `NOTE_FORK` (`0x40000000`), `NOTE_EXEC` (`0x20000000`), `NOTE_EXITSTATUS` (`0x04000000`). | Registering on the root PID *before* releasing the pre-exec `go` barrier yields sticky, zero-miss lifecycle bits over the root's entire lifetime. |
| `<sys/resource.h>:455` | `RLIMIT_NPROC = 7`. Hard limit `0` is irreversible by unprivileged processes (`EPERM=1`). | Blocks `fork()` and `posix_spawn()` (`EAGAIN=35`) at the kernel while allowing `pthread_create` and GCD `dispatch_semaphore_*` in-process (verified in `r2_c1_*`). |
| `<sys/spawn.h>:60-62` | `POSIX_SPAWN_START_SUSPENDED`, `POSIX_SPAWN_SETSID`, `POSIX_SPAWN_CLOEXEC_DEFAULT`. | Available on Darwin; our `pre_exec` `rdy`/`go` barrier with `FD_CLOEXEC` additionally sets `RLIMIT_NPROC=(0,0)` atomically before `execve()`. |
| Cross-session `getsid(pid)` | Calling `getsid(pid)` from an unprivileged parent returns `-1` (`EPERM`) once the child enters a new session. | Session-leader check (`getpgid(0) == getpid() && getsid(0) == getpid()`) must execute **inside** the child before signalling `'R'`. |
| `std::process::Command::spawn().pre_exec()` barrier deadlock | Rust's internal `CLOEXEC` error-status pipe blocks the parent inside `spawn()` until `execve()` returns, deadlocking any `pre_exec` parent/child handshake. | `containment.rs` uses direct `fork()` + parent-preallocated `CString`/argv/envp + `execve()` (zero child heap allocation between `fork` and `execve`). |
| `proc_listpgrppids` / `proc_listchildpids` return unit | On Darwin/XNU, `proc_listpgrppids`, `proc_listchildpids`, and `proc_listallpids` return **PID element count** (unlike `proc_listpids` byte count). Dividing by `sizeof(i32)` silently truncates 1–3 residual PIDs to `0`. | `list_pids_pgrp()` and `list_pids_children()` truncate strictly by the returned PID count (clamped to buffer capacity). |
| `kill(-pid, 0)` on zombie root | Returns `-1` (`EPERM=1`) while the session-leader root is an unreaped zombie, and `ESRCH=3` after reaping when empty. | Cannot distinguish empty vs residual via `kill(-pid, 0)` while zombie is pinned; use `proc_listpgrppids`/`proc_listchildpids` during `WNOWAIT`, then `kill(-pid, 0)` after reap. |
| Security Audit Session | `getaudit_addr().ai_asid` is **preserved** across `setsid()` + `RLIMIT_NPROC=(0,0)`. | POSIX `setsid()` does **not** sever Darwin Security Audit / Keychain session context (`r2_c1_setsid_preserves_macos_security_audit_session`). |
| Darwin arm64 ABI sizes | `sizeof(kevent)=32`, `sizeof(proc_bsdinfo)=136`, `sizeof(siginfo_t)=104`, `sizeof(rlimit)=16`, `RLIMIT_NPROC=7`. | Locked by `r2_c1_darwin_abi_struct_layouts_match_sdk`. |

### 2.2 Offline Read-Only `codex 0.179.0` Linkage & Symbol Inspection (`[F]`)

Read-only `otool -L` and `nm -u` on `/Library/Application Support/Libravion/providers/codex/0.179.0/bin/codex` (never launched, no credential read):

- **In-process Security/Keychain & concurrency**: links `Security.framework` (`_SecItemCopyMatching`, `_SecItemDelete`, `_SecItemImport`, `_SecKeychainAddGenericPassword`, `_SecKeychainCopyDomainDefault`, `_SecKeychainFindGenericPassword`, `_SecKeychainItemDelete`, `_SecKeychainItemFreeContent`, `_SecKeychainItemGetTypeID`, `_SecKeychainItemModifyAttributesAndData`) and imports `_dispatch_semaphore_create/signal/wait`, `_dispatch_release`, `_dispatch_time`.
- **Process/resource symbols present**: `_fork`, `_execvp`, `_posix_spawn`, `_posix_spawnp`, `_posix_spawn_file_actions_addchdir_np`, `_posix_spawn_file_actions_adddup2`, `_posix_spawn_file_actions_addinherit_np`, `_posix_spawnattr_setpgroup`, `_setpgid`, `_setsid`, `_setrlimit`, `_kqueue`, `_pthread_atfork`.
- **Absence of direct launch/XPC symbols**: no `_xpc_*`, no `_LSOpen*`, no `_NSWorkspace*`, no `_sandbox_init*`, no `_vfork`, no `_system`, no `_popen`, no `_execve` imported directly.
- **Framework delegation caveat**: links `AppKit.framework`, `CoreServices.framework`, `Foundation.framework`, `CFNetwork.framework`, and `libobjc.A.dylib`. Objective-C dynamic messaging can reach Mach/XPC system daemons indirectly, so static symbol absence does **not** eliminate **RR-1** (in-process Mach/XPC delegation).

---

## 3. Seven-Alternative Enforceable Isolation Comparison

| Alternative | Blocks `fork`/`posix_spawn`? | Detects post-reparent escape? | Zero PID-reuse race on exit? | Preserves I-02 scope & OAuth-0? | Works without root/entitlement? | Status |
| --- | --- | --- | --- | --- | --- | --- |
| **A1 · `ZeroForkSessionLock`** (`setsid` + `RLIMIT_NPROC=(0,0)` + sync barrier + `kqueue` + `WNOWAIT` + `proc_list*`) | **Yes (kernel `EAGAIN`)** | **Yes** (`NOTE_FORK` sticky bit) | **Yes** (`WNOWAIT` zombie pin) | **Yes** | **Yes** | **Recommended implementable candidate** (`[H]` real `codex` compat pending) |
| **A2 · `ObserveOnlySessionLock`** (same without `RLIMIT_NPROC=0`) | No | **Yes** (`NOTE_FORK` sticky bit) | **Yes** (`WNOWAIT` zombie pin) | **Yes** | **Yes** | **Detect-only fallback** (forces `QUARANTINED`, cannot prevent spawn) |
| **A3 · `kqueue(NOTE_TRACK)`** | No | **No** | No | Yes | Yes | **Disproven on Darwin** (`<sys/event.h>:357`, unsupported since macOS 10.5) |
| **A4 · Seatbelt `(deny process-fork)`** | Only if un-sandboxed | No | No | Yes | Fails inside sandbox (`exit 71`) | **Rejected** (`sandbox-exec`/`sandbox_init` deprecated, voluntary, non-nestable, does not block `setsid`) |
| **A5 · `launchd` job** | No (only tracks job) | Partial | Partial | Risk to lifecycle model | High complexity | **Excluded** (D4 strategic ruling) |
| **A6 · Apple App Sandbox / XPC** | Platform-managed | N/A | N/A | **No** (breaks external pinned CLI & Keychain reuse) | Signing/entitlement | **Incompatible** with pinned external binary model |
| **A7 · Endpoint Security / Dedicated UID / VM** | Yes (ES/VM) | Yes (ES/VM) | Yes (VM) | **No** (UID/VM breaks I-02 & OAuth-0) | **No** (root / Apple ES entitlement) | **Out of scope** for Stage 01 |

---

## 4. Mapping to Existing Contracts (No Relaxation)

`containment::containment_to_close_evidence` is pure and test-only:

- `anomaly = report.fork_observed || report.post_launch_exec_observed || report.kqueue_error.is_some()`
- `group = KnownResidual` if `!report.zombie_pgrp_members.is_empty() || !report.zombie_child_members.is_empty()`, else `report.post_reap_group`
- `exit_confirmed = report.exit_confirmed && report.kqueue_error.is_none()`
- `official` and `helpers_cleared` are passed through verbatim (`Profile::Official` ⇒ `official = true, helpers_cleared = false` ⇒ **always** `QUARANTINED` + `HELPER_SCOPE_UNCONFIRMED` + `descendants=UNKNOWN`).
- Existing `decision::decide_close`, `Ledger::commit_close` atomic transaction, and SQL security predicates are unchanged.
- No completeness proof (`CompletenessEstablished`) is constructed or implied.

---

## 5. Explicit Residual Risks (`RR-1..RR-7`)

| ID | Residual Risk | Class | Mitigation / Status |
| --- | --- | --- | --- |
| **RR-1** | **In-process Mach/XPC delegation** (links `AppKit`/`CoreServices`/`Foundation`/`libobjc`) | Structural | `RLIMIT_NPROC=0` blocks direct `fork`/`posix_spawn`, not IPC requests to existing system daemons. Requires B-4 risk ruling. |
| **RR-2** | **Live-window shared `codex-home` mutation** | Structural (I-02) | Per-generation `codex-home` would alter scope JSON (`I-02`). Unresolved without scope architecture decision. |
| **RR-3** | **Live-window auth & network egress** | Structural | In-process requests during active generation remain possible; not addressed by process containment alone. |
| **RR-4** | **`codex 0.179.0` runtime compatibility under `RLIMIT_NPROC=(0,0)`** (`[H]`) | Empirical gap | Untested against real binary (no Provider launch authorized). Requires minimal `AUTH-B3-CONTAINMENT-COMPAT`. |
| **RR-5** | **Host crash / `SIGKILL` of parent** (no Darwin `PR_SET_PDEATHSIG`) | Structural | Existing `Ledger::open` `HOST_LOST` quarantine + verified-reboot recovery remains required. |
| **RR-6** | **In-place `execve()` self-replacement** | Detected, not prevented | `kqueue(NOTE_EXEC)` after initial launch ack latches `post_launch_exec_observed=true` → `QUARANTINED`. |
| **RR-7** | **Two stale feature keys** (`codex_hooks`, `memory_tool`) | Defense-in-depth | Carried from B-3 R2 (`7afb7f6e`); production `LOCKED_DISABLED_FEATURES` left untouched per frozen scope. |
