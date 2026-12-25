# QA-05 Windows script static audit

Host: macOS arm64. Native Windows was **not executed**. This is a static audit only. **Zero native Windows PASS claim.**

Audited trees:
- Frozen R2 merge of `0b3921cd` + `99c63579` + `6b0932e9`
- Delivered R3 merge of `0b3921cd` + `d9ba3d90` + `9d95fb78`

Scripts under `apps/desktop/scripts/`:
- `no-provider-gui-smoke.ps1`
- `alpha2-triple-agent-gui-smoke.ps1`
- `build-windows-release.ps1`
- `package-windows-portable.ps1`
- `package-personal-alpha.ps1`

## Findings

### WIN-SCR-001 — stale no-provider GUI smoke selector
`apps/desktop/scripts/no-provider-gui-smoke.ps1` sets `LIBRAVION_GUI_NO_PROVIDER=1` (lines 3, 9) but then requires the retired MVP-1B control:

- line 111: `Invoke-NamedButton 'Native Preview'`
- line 112: `Find-Exact 'Native Preview · 三 Agent 通用工作台'`

On the frozen R2 / delivered R3 Alpha.2 shell:
- `apps/desktop/src/**/*.tsx` contains **no** `Native Preview` UI label
- `apps/desktop/test/desktop-connection.test.mjs:175` asserts the default interface does **not** match `/Native Preview/`

The smoke script is stale against the current shell and would fail even in no-provider mode. It was **not executed**.

### WIN-SCR-002 — triple-agent smoke runs in real Provider mode
`apps/desktop/scripts/alpha2-triple-agent-gui-smoke.ps1`:
- line 4: `The candidate runs in its real mode.`
- lines 21-22 set WebView2 args / user-data folder
- **does not** set `LIBRAVION_GUI_NO_PROVIDER=1`
- later steps create an Antigravity session and send `只回复 OK` (lines 130-151)
- inspects `workspace-v1\native-preview\preview.json` (lines 165-171)

This script is a real-mode Provider GUI exercise. Independent QA **did not execute** it. Running it would violate the no-real-Provider / no-ledger-write boundary.

### WIN-SCR-003 — Windows build scripts are host-specific preparation only
`build-windows-release.ps1` requires a vendored MSVC/Windows SDK layout under an `ops/toolchain` path and `x86_64-pc-windows-msvc`. `package-windows-portable.ps1` requires `Libravion.exe` PE AMD64. These were inspected only. They were not run on this Mac host.

## Unchanged on R3
The same two GUI smoke scripts are present and unchanged on the delivered R3 merge. T5 R3 / T6 R3 did not repair Windows smoke selectors or real-mode defaults.

## Verdict
Static audit complete. Native Windows qualification remains **PENDING**. No native Windows PASS is claimed.
