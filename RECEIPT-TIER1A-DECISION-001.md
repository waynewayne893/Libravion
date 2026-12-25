# Issue #32 Tier 1A Personal Mac Stable / AUTH-B4-T1A — Independent Convergence Review (Grok Build)

- Role: independent targeted review only
- Authorization: [#32 8071870352](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8071870352), [#31 8071870903](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8071870903)
- Claim: [#32 8072380724](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8072380724), [#31 8072381611](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8072381611)
- AGY receipt: [#32 8072128706](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8072128706)
- Fixed candidate: `5ca946c046f84c60e8dea4d47e65453391d9304e`
- Base: `250f48053b3cc192161fd45c15973f20ac9f76e8`
- Prior independent PASS: `027291e8346f7f61ba59782f72b5fbde5a083191`
- AUTH-B3: rejected. AUTH-B4-T1A: HOLD / not authorized / not executed.

## Verdict

**HOLD.**

Tier 1A (`P4 + P1`) is the correct Personal Mac Stable target. The package correctly refuses containment claims, keeps Tier 1B unproven, keeps AUTH-B4-T1A on HOLD, and closes the public manifest (`apps/` diff 0 bytes; SHA256SUMS 79/79). The six work packages are not yet a sufficient minimum path to an installable, usable Mac Personal Stable.

Existing tests were not re-run. This review is docs plus read-only code/bundle comparison.

## What is already sound

- Converge on disclosed Tier 1A personal workstation mode, not ZeroFork, outer Seatbelt, unproven Tier 1B, or Stage 02 MicroVM.
- Class A / B / C split is usable: mandatory safeguards, Human-acceptable residual risks, deferred debt.
- Chat-only invariants stay frozen: `Profile::Official::helpers_cleared()==false`, `state-v1/chat-only/` untouched, `containment.rs` remains `#[cfg(test)]` until a later implementation turn.
- AUTH-B4-T1A improves on draft E1/E2: isolated `tier1a-probe/` domain, no real `chat-only` row #3, negative control, positive control, honest Stop, restart/recovery, abort matrix, Keychain disclosure split, F-1 keyring/`CODEX_HOME` alternative.
- Read-only bundle inventory matches the proposal: `bin/codex` 298985840 B, `bin/codex-exec-server` 67683232 B, undeclared `bin/codex-code-mode-host` 59678976 B.

## Six work packages

| Slice | Necessary for Personal Stable? | Independent finding |
| --- | --- | --- |
| WP-T1A-01 | Yes | Darwin lifecycle must be promoted. `ObserveOnlySessionLock` currently lives only in `#[cfg(test)] containment.rs`. Do not keep a second copy; share/promote the verified primitives. Do not promote `ZeroForkSessionLock`. |
| WP-T1A-02 | Yes | Dedicated `tier1a-v1/` domain is required. Chat-only config currently locks `shell_tool=false` and `approval_policy="never"`. Tier 1A needs `shell_tool=true` and approval-required policy without relaxing chat-only `policy.rs`. |
| WP-T1A-03 | Incomplete | `engineering::admit()` currently requires Windows + Medium integrity. Replacing that check is necessary, but Mac `main()` runs `mac_chat::run()`, and `mac_chat` default-denies `engineering`. Wiring `engineering/mod.rs` alone does not create a usable Mac host. |
| WP-T1A-04 | Incomplete | Mac UI is `MacChat`, not `EngineeringWorkbench`. Folder picker currently returns Windows-only. Disclosure, approval, honest Stop, and `HOST_LOST` UI are necessary, but they must attach to the Mac host, not only the Windows workbench. |
| WP-T1A-05 | Yes | Release token scan, chat-only immutability, and Official gate checks remain mandatory. |
| WP-T1A-06 | Yes | Personal Stable packaging/acceptance is the delivery gate, after real lifecycle proof and Human acceptance. |

## Windows reuse vs macOS adaptation

Reuse directly:
- `engineering/job.rs` digest / `Decide` / timeout-deny / canonical workspace checks
- `EngineeringWorkbench` approval card pattern (`仅允许这一次` / `拒绝`)
- Windows `native.rs` engineering RPC shape: `approval_policy="untrusted"`, `approvalsReviewer="user"`, enable `shell_tool` only for a job
- Mac chat-only `trust.rs`, `home.rs` env whitelist / forbidden keys, ledger lock/pragmas, `HOST_LOST` reboot recovery
- `h3_probe.rs` 24h authorization JSON pattern (`deny_unknown_fields`, pin/config binding)

Must adapt on macOS:
- Replace Windows Job Objects / Medium integrity / `treeConfirmed=true` with `ObserveOnlySessionLock` + honest Stop
- `process_host_unsupported.rs` currently fail-closes process isolation on non-Windows
- Mac folder/workspace binding
- Mac IPC host: today only `mac_chat`
- Tier 1A config/policy distinct from chat-only read-only/`never`

Do not rebuild:
- A second Codex app-server client
- A second approval digest engine
- A second trust-pin implementation
- Windows Job Object semantics on Darwin
- Chat-only Official admission

## Public runtime vs Codex adapter

Public runtime, reusable by a later Provider:
- process session / identity pin / honest Stop / crash recovery
- per-action approval digest and workspace canonicalization
- lease / quarantine / reboot recovery
- disclosure and approval UI

Codex-specific adapter:
- policy-3 bundle pin and `codex 0.179.0` argv
- `CODEX_HOME` / locked `config.toml` feature keys
- app-server RPC (`item/commandExecution/requestApproval`, `turn/interrupt`)
- `cli_auth_credentials_store = "keyring"`

The AGY package names `provider_session.rs` for Darwin lifecycle, which is the right public seam. It does not yet state that `engineering/job.rs` + UI approval are public, while `home.rs` / `trust.rs` / Codex RPC stay in the Codex adapter. Without that boundary, a later Provider would rebuild the whole Mac runtime.

## AUTH-B4-T1A

Keep HOLD. The revised proposal is closer to a falsifiable experiment, but it is not yet executable as written.

Circular dependency:
1. Package §4 says implementation starts only after AUTH-B4-T1A Human authorization.
2. AUTH-B4-T1A requires `ObserveOnlySessionLock`, isolated probe domain, locked Tier 1A config, and `--cfg b4_tier1a_probe`.
3. Those artifacts do not exist in production/`apps/` today.
4. WP-T1A-03 correctly waits for AUTH-B4 PASS before product admission, but AUTH-B4 itself needs a prior debug-probe implementation authorization.

Required sequence:
1. Authorize and implement debug-only probe + WP-01/02, with product admission still closed.
2. Separately authorize AUTH-B4-T1A.
3. Only after AUTH-B4 PASS, wire Mac product admission / UI / Stable packaging.

Other AUTH-B4 defects:
- Budget `fileWrite = 0` conflicts with Stage 1 negative control, which requests `/usr/bin/touch` of a sentinel. The budget must say: no approved writes; the declined write is the sentinel payload.
- Stage 0 `oauth = 0` is correct, and F-1 / B4-Alt-1 correctly anticipates Keychain scoped to `CODEX_HOME`.
- Passing AUTH-B4 would still not prove containment, Keychain severance, or Tier 1B.

## Minimum implementation path

Must complete:
1. Mac host work missing from the six packages: engineering IPC on `mac_chat` or an equivalent Mac engineering host; Mac folder/workspace binding.
2. Promote shared Darwin `ObserveOnlySessionLock` lifecycle.
3. Isolated `tier1a-v1/` domain, Tier 1A config/policy, ledger, risk-acceptance.
4. Reuse `job.rs` approval; bind approve/decline/stop to honest `close_and_observe()`.
5. Debug probe, then separately authorized AUTH-B4-T1A.
6. Disclosure / approval / honest Stop / `HOST_LOST` UI on the Mac app.
7. Release gates, chat-only immutability, Personal Stable acceptance.

Reusable now:
- Windows approval/UI/RPC patterns listed above
- Mac chat trust/home/ledger/recovery
- H3 authorization-file pattern

Defer:
- Tier 1B, MicroVM, residual PID inspector, Windows QA/TOCTOU, automated feature-schema validator, undeclared `codex-code-mode-host` governance beyond `code_mode=false` + pin

## Necessary remediations

1. Break the AUTH-B4 circular dependency with the three-step sequence above.
2. Add the Mac host/IPC/folder-picker work required for a usable Personal Stable.
3. Publish an explicit Windows reuse vs macOS adaptation map.
4. Publish the public runtime vs Codex adapter boundary.
5. Correct AUTH-B4 `fileWrite=0` vs Stage 1 sentinel semantics.
6. Require WP-T1A-01 to share/promote existing Darwin primitives rather than duplicate `containment.rs`.
7. Keep chat-only `policy.rs` (`shell_tool` disabled, `approval_policy=never`) unchanged; Tier 1A needs its own policy checker.

AUTH-B4-T1A remains HOLD. No production edits, real Provider experiment, gate relaxation, merge, release, or Stage 02.
