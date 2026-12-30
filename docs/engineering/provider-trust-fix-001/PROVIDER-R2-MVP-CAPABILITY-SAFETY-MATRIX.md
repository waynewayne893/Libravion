# PROVIDER-R2-MVP-CAPABILITY-SAFETY-MATRIX.md

- **Task**: `LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001`
- **Alignment**: Companion to `PROVIDER-R2-ARCH-CORRECTION-ANALYSIS.md` and `PROVIDER-R2-ARCH-CORRECTION-DECISION-PACKET.md`
- **Invariant**: `Profile::Official::helpers_cleared()` remains `false` in Stage 01; **no tier below claims complete containment on host macOS without a destroyed MicroVM boundary.**

---

## 1. Tiered MVP Capability & Safety Matrix

| Dimension | **Tier 0 · `ChatOnly`** (Current Foundation) | **Tier 1A · `EngineeringPersonal-HardenedP1`** (Near-Term MVP) | **Tier 1B · `EngineeringPersonal-SplitP2A`** (Preferred Host Target) | **Tier 2 · `StrongIsolated-VM`** (Optional Stage 02+) |
| --- | --- | --- | --- | --- |
| **Architecture** | Locked `config.toml` + `isolatedDynamicTools: true`, `dynamicTools: []` | P4 + P1 (`ObserveOnlySessionLock` + `job.rs` approval) | P4 + P2-A (Control: `ZeroFork`, Exec: Host Tool Broker) | P2-A + P3-D (`Virtualization.framework` / MicroVM) |
| **Core engineering (shell / git / build / test)** | No (chat-only) | **Yes** (approved `commandExecution` / `fileChange`) | **Yes** (brokered via `item/tool/call`) | **Yes** (inside guest VM) |
| **Control-plane child creation** | Blocked in `ZeroFork` (`[H]` real `codex` compat `"not measured"`) | Allowed (relies on Codex approval UX) | **Kernel-blocked** (`RLIMIT_NPROC=(0,0)`) | Confined to guest |
| **Tool `CODEX_HOME` / secret env exposure** | No tools run | Same process/env boundary as Codex shell tool | **Stripped** by `HostToolBroker` (`r2_arch_prototype_p2a_*`) | Isolated from host |
| **Darwin `ai_asid` / Keychain session** | Shared (in-process) | Shared (same UID) | Shared on host exec plane (`r2_arch_falsify_p2a_*`) | **Severed** (requires host auth proxy) |
| **Native subscription / OAuth-0 reuse** | Yes (`cli_auth_credentials_store="keyring"`) | **Yes** | **Yes** | Complex (needs brokered auth proxy) |
| **Stop contract** | `QUARANTINED / HELPER_SCOPE_UNCONFIRMED` (closed gate) | `PGRP_CONFIRMED_RESIDUALS_UNKNOWN` / `KNOWN_RESIDUAL_DETECTED` | Control: `ZeroFork` + honest verdict · Exec: `PGRP_CONFIRMED_RESIDUALS_UNKNOWN` | **`VM_BOUNDARY_DESTROYED`** |
| **Crash / host-loss recovery** | `HOST_LOST` + reboot UUID check | `HOST_LOST` + reboot UUID check (orphans possible until reboot) | `HOST_LOST` + reboot UUID check (exec orphans possible until reboot) | VM lifecycle destroy / reap |
| **Deployment cost** | Already built | **Low** | **Medium** | **Very High** |
| **R-ESCAPE closed?** | No (`RR-1..RR-7` open) | **No** (explicitly disclosed) | Control: direct fork blocked · Exec: **No** (explicitly disclosed) | **Yes** (at VM boundary) |
| **Stage 01 status** | **Closed gate (`#[cfg(test)]` prototypes only)** | **Design candidate** (not wired) | **Design candidate** (not wired; real `codex` `"not measured"`) | **Deferred (Stage 02+)** |

---

## 2. Claims Explicitly Forbidden Without Proof

1. **Forbidden**: Claiming `ZeroForkSessionLock` supports full Codex engineering (`shell`, `git`, compilers, MCP stdio) — falsified structurally and synthetically (`r2_arch_falsify_zerofork_*`).
2. **Forbidden**: Claiming handshake-only compatibility (`initialize`, `config/read`, `configRequirements/read`) proves engineering compatibility — falsified by `r2_arch_falsify_zerofork_*`.
3. **Forbidden**: Claiming `kill(-root_pgid, SIGKILL)`, `proc_listpgrppids`, `proc_listchildpids`, or Seatbelt (`sandbox-exec`) proves complete exit of arbitrary child processes on macOS — falsified by `r2_arch_falsify_p1_*`, `r2_arch_falsify_p2a_*`, and `r2_arch_falsify_p3a_*`.
4. **Forbidden**: Claiming `setsid()` or stripped environment severs Darwin same-UID Security Audit / Keychain access (`ai_asid`) — falsified by `r2_arch_falsify_p2a_*`.
5. **Forbidden**: Claiming `Profile::Official::helpers_cleared() == true` or constructing `CompletenessEstablished` for any non-VM macOS tier.
