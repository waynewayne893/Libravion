# Issue #32 ZeroForkSessionLock Independent Audit Receipt (Grok Build)

- Role: independent audit and reproduction only
- Authorization: [#32 8068194473](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8068194473), [#31 8068192522](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8068192522)
- Claim: [#32 8068224191](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8068224191), [#31 8068225119](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8068225119)
- Fixed HEAD: `22b8b43e4d1df266ddaca3f061268a43f419e17e`
- Fixed code: `dfa3b792494cdf1e863b62976b733f2fec52e2a6`
- AGY receipt: [#32 8068059490](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8068059490)
- Not AGY self-review, not Codex high-level security review, not Human acceptance

## Environment

macOS arm64 · isolated `/private/tmp` worktree · synthetic C peers and independent C probes only. No real Provider launch, model request, OAuth, ledger mutation, credential/Keychain read, production edit, formal merge, or Stage 02.

Offline `otool`/`nm`/`strings` on the pinned `codex 0.179.0` binary was read-only. The binary was never executed.

## Verdict matrix

| Item | Verdict |
| --- | --- |
| Exact source / `#[cfg(test)]` boundary | **PASS** |
| 12 synthetic `r2_c1_*` tests | **PASS** 12/12 |
| Full Rust regression | **PASS** 480/0/3 |
| Mutations M-C1 / M-C2 | **PASS** both killed, restore 12/12 |
| Release exclusion G-1/G-2/G-3 | **PASS** SHA-256 matches AGY `c304c36f…af103`, `TOTAL_VIOLATIONS=0`, G-3 exit 101 |
| Kernel `RLIMIT_NPROC=(0,0)` enforcement | **PASS** independently reproduced |
| Process identity / residual scan | **PASS WITH OBSERVATIONS** |
| Pre-exec barrier failure cleanup | **PASS WITH OBSERVATIONS** |
| kqueue event completeness | **PASS WITH OBSERVATIONS** |
| RR-1..RR-7 | **OPEN**, correctly disclosed |
| Zero-fork vs Codex engineering | **CONFLICT INDICATED**, runtime **not measured** |
| AUTH-B3-CONTAINMENT-COMPAT plan | **INSUFFICIENT** for the engineering-capability question; not executed |

No independently reproduced failure of the synthetic kernel claims. Real Codex compatibility remains unmeasured. The proposed handshake-only experiment cannot answer whether Codex can still perform core tool execution under `ZeroForkSessionLock`.

## Independent reproduction

- `cargo test --offline --locked r2_c1_`: 12 passed / 0 failed
- `cargo test --offline --locked`: 480 passed / 0 failed / 3 ignored
- M-C1 disable `setrlimit(RLIMIT_NPROC)`: 3/3 `r2_c1_zero_fork_*` failed, exit 101
- M-C2 remove `NOTE_FORK`: 2/2 `r2_c1_observe_only_*` failed, exit 101
- Restored `r2_c1_*`: 12/12
- Release binary: Mach-O arm64, 11,610,320 B, SHA-256 `c304c36f37e4cadab7a17c4094e39f2baf599af83fa656e17e795f684ebaf103`
- `SHA256SUMS-PUBLIC.txt`: 67/67 OK
- `#[cfg(test)] mod containment;` is the only `mod.rs` wiring; production `Owner` paths do not reference the module
- `Profile::Official::helpers_cleared()` remains `false`

## Kernel restrictions

Independent C probe, not the candidate tests:

- Host already had ~653 processes for uid 501
- Child `setrlimit(RLIMIT_NPROC,{0,0})` succeeded; `getrlimit` returned `(0,0)`
- `pthread_create` succeeded
- `fork` failed `EAGAIN=35`; `posix_spawn` failed `35`
- Raising the limit failed `EPERM=1`
- Parent could still `fork` afterwards, so the lock was not uid-wide on this host

This matches the candidate invariant test.

## Process ownership and residual scan

- Identity pin uses `PROC_PIDTBSDINFO` `(pid, ppid, pgid, uid, start)` and refuses zero start times
- Forced `SIGKILL` re-verifies that pin
- Independent `proc_listchildpids` with two live children returned `2`, a PID count. `proc_listpids(PROC_PPID_ONLY)` returned `8`, a byte count. Dividing the Darwin `proc_list*` count by 4 would drop 1–3 PIDs. The candidate truncates by returned count.
- `collect_residuals` keeps a PID even if `proc_pidinfo` fails, with `start=(0,0)`
- Scan covers root pgrp and direct children only. A reparented `setsid` escapee is invisible to that scan and depends on sticky `NOTE_FORK`

## Exception cleanup

Candidate source: if the child never writes `R`, or identity/kqueue setup fails, the parent closes `go` without `G` and `waitpid`s. Independent barrier probe: child exits `117` after `go` is closed without `G`.

Observation: the 12 candidate tests do not exercise this abort path. `Drop` SIGKILLs and reaps but does not run the zombie residual scan.

## Event monitoring

Independent kqueue probes:

- Mid-life drain after 32 forks + `posix_spawn`: `NOTE_FORK` delivered
- Later drain after reap: `NOTE_EXIT|NOTE_EXITSTATUS` only; `NOTE_FORK` was consumed
- Drain only after exit: one coalesced event `0xc4000000` with `NOTE_FORK|NOTE_EXIT|NOTE_EXITSTATUS`

Darwin coalesces and consumes flags. The candidate's software sticky `fork_observed` / `post_launch_exec_observed` bits are therefore required. The candidate sets those bits on every drain. `NOTE_TRACK` is unused, matching Darwin.

Observation: kqueue watches only the root PID. Descendant forks after reparent are not separately attributed.

## Zero-fork vs Codex engineering

Offline read-only facts for pinned `codex 0.179.0`:

- Imports `_fork`, `_posix_spawn`, `_posix_spawnp`, `_execvp`, `_setrlimit`, `_setsid`, `_setpgid`, `_pthread_atfork`
- Contains `exec_command`, `unified_exec`, `shell_zsh_fork`, and `posix_spawn_file_actions_*` strings
- Links AppKit / CoreServices / Foundation / libobjc, so RR-1 remains open
- No direct `_system`, `_popen`, `_vfork`, `_execve`, `_xpc_*`, or `_sandbox_init` undefined symbols

Independent Darwin evidence shows `RLIMIT_NPROC=(0,0)` blocks `fork`/`posix_spawn` while leaving threads alive. Codex core engineering — shell, git, compilers, MCP stdio helpers — requires creating child processes. That is a structural conflict. It was not runtime-measured, because real Provider launch is forbidden.

Handshake, `config/read`, and in-process threads could still succeed even if later tool execution fails with `EAGAIN`.

## AUTH-B3-CONTAINMENT-COMPAT review

The proposal asks one handshake question: can unmodified Codex complete `initialize`, `config/read`, and `configRequirements/read` and shut down under `ZeroForkSessionLock`?

That question is narrower than the compatibility question that matters for Codex:

- It sets `modelRequest=0`, so no tool loop runs
- It does not invoke `exec_command` / `unified_exec` / shell
- `COMPAT_PASS` would not show that Codex can still do engineering work
- `COMPAT_FAIL_NPROC` would fire only if Codex forks during handshake
- The experiment also appends irreversible ledger row #3

The plan is therefore insufficient to answer the key compatibility/capability question. It was not executed.

## Residual risks

RR-1 Mach/XPC delegation, RR-2 shared `codex-home`, RR-3 live-window auth/network, RR-4 unmeasured real compatibility, RR-5 host crash, RR-6 detected-not-prevented self-exec, RR-7 stale feature keys: all remain open. Official gate and E4/E5 separation remain closed.

## Classification

- **No blocker** against the synthetic kernel, telemetry, mutation, and release-exclusion claims
- **Blocker for treating AUTH-B3 as a compatibility answer**: handshake-only scope cannot decide Codex tool-execution capability under zero-fork
- **Unverified**: any real `codex 0.179.0` runtime under `RLIMIT_NPROC=(0,0)`

Protected refs unchanged: `main` `264eb751`, `integration/stable-track-a` `95c5a419`. Human GD-1/GD-2 remain deferred.
