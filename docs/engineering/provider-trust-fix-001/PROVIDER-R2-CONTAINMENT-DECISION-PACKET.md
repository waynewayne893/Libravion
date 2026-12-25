# PROVIDER-R2-CONTAINMENT-DECISION-PACKET.md

- **Task**: `LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001`
- **Purpose**: Concise decision packet for **Grok Build independent reproduction**, **Codex high-level security review**, and **Human decision gates**
- **Status**: Candidate delivered (`#[cfg(test)]`, offline synthetic only); **no self-review; no real experiment authorized or executed**

---

## 1. What This Candidate Closes vs What Remains Open

| Dimension | Before (`dcb601a5` / `7afb7f6e`) | With `containment.rs` Candidate (`#[cfg(test)]`) |
| --- | --- | --- |
| Post-launch `fork()` / `posix_spawn()` / double-fork escape | Config-closure intent only (`[H]`); undetected if triggered | **Prevented** at kernel in `ZeroForkSessionLock` (`RLIMIT_NPROC=(0,0)`) and **detected** in `ObserveOnlySessionLock` (`kqueue` sticky `NOTE_FORK`) |
| Session/pgrp escape (`setsid` / `setpgid`) | Possible if triggered | **Kernel-denied** (`EPERM`) once child is session leader with `RLIMIT_NPROC=(0,0)` |
| Post-launch `execv()` self-replacement | Undetected | **Detected** via `kqueue` sticky `NOTE_EXEC` after initial launch acknowledgement |
| PID/PGID reuse race during exit check | `kill(-pid, 0)` after exit/reap | **Eliminated** via `waitid(WNOWAIT)` zombie pinning + `proc_listpgrppids`/`proc_listchildpids` before `waitpid` |
| Unverified forced `SIGKILL` | Relied on `getpgid(pid) == pid` | Re-verifies full D2 pinned identity `(pid, ppid, pgid, uid, start)` before signalling |
| `codex 0.179.0` runtime `RLIMIT_NPROC=(0,0)` compat | N/A | **Open `[H]`** — requires separate `AUTH-B3-CONTAINMENT-COMPAT` |
| Mach/XPC delegation (`RR-1`), live-window home/auth/network (`RR-2`/`RR-3`), host crash (`RR-5`) | Open | **Still structurally open** — requires B-4 strategic ruling |
| `Profile::Official::helpers_cleared()` | `false` | **Unchanged (`false`)** |

---

## 2. Explicit Human Decision Gates

| Gate | Question | Prerequisites | Status |
| --- | --- | --- | --- |
| **GD-1** | Accept `containment.rs` prototype and architecture analysis as valid engineering candidate | Grok Build independent reproduction + Codex high-level security review | **Pending** |
| **GD-2** | Authorize minimal real-compatibility experiment **`AUTH-B3-CONTAINMENT-COMPAT`** (§3) | Explicit Human signature accepting irreversible 3rd ledger row | **NOT authorized / NOT executed** |
| **GD-3** | B-4 strategic ruling on residual risks `RR-1`, `RR-2`, `RR-3`, `RR-5` and whether Official admission gate may ever change | GD-1 + GD-2 result + independent risk acceptance | **Deferred (out of Stage 01)** |

---

## 3. Minimal Separate Real-Experiment Authorization Proposal (`AUTH-B3-CONTAINMENT-COMPAT`)

> **WARNING**: This section is a **proposal only**. It grants **zero** authorization and was **not** executed.

- **Question answered (single, falsifiable)**: Does unmodified pinned `codex 0.179.0` (`app-server --stdio --strict-config` with existing locked `config.toml`) complete `initialize`, `config/read`, and `configRequirements/read`, and shut down cleanly within timeout under `ZeroForkSessionLock` (`setsid` + `RLIMIT_NPROC=(0,0)` + `kqueue` + `WNOWAIT`)?
- **Exact minimal budget**:
  - `appServerStart = 1`
  - `newGeneration = 1`
  - `modelRequest = 0`
  - `oauth = 0`
  - `accountRead = 0` (`h1_only_rpc` allowlist only: `initialize`, `config/read`, `configRequirements/read`)
  - Keychain/credential content read: **0** (none requested)
- **Isolation & gate requirements**:
  - Separate `--cfg h1_handshake_probe` debug build only (never default Release).
  - `Profile::Official::helpers_cleared()` remains `false`; `Owner` / `Profile` / `Ledger` predicates untouched.
  - Pre-registered **STOP** conditions: any `NOTE_FORK`, post-launch `NOTE_EXEC`, `kqueue_error`, zombie-pinned residual PID, identity mismatch, or unexpected notification ⇒ immediate quarantine and stop (no automatic retry).
- **Irreversible ledger disclosure (must be acknowledged before signing)**:
  - Executing this probe appends **row #3** to `chat-only/lease.sqlite3` (`runtime` 2 → 3), permanently changing the ledger digest. Under the closed gate, row #3 must settle to `QUARANTINED` (`descendants` ∈ `{UNKNOWN, KNOWN_RESIDUAL}`, never `KNOWN_SET_EXITED`). Historical rows 1 and 2 remain untouched.
- **Pre-registered outcomes**:
  - **COMPAT_PASS**: all 3 RPCs succeed, `fork_observed=false`, `post_launch_exec_observed=false`, `zombie_*` empty, `root=ExitedZero`, `pipes_drained=true`, row #3 quarantined per gate.
  - **COMPAT_FAIL_NPROC**: `codex` fails startup/RPC due to `RLIMIT_NPROC=(0,0)` (e.g., if an internal helper requires `fork`/`posix_spawn`) ⇒ `ZeroForkSessionLock` is incompatible without upstream/scope change; fall back to `ObserveOnlySessionLock` + B-4 decision.
  - **ESCAPED_ACTIVITY_OBSERVED**: `fork_observed=true` or `post_launch_exec_observed=true` ⇒ disproves the hypothesis that locked config suppresses all child creation.
