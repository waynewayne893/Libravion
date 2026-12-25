# Stage 01 Independent QA R2 Receipt (Grok Build)

- Role: third-party independent QA only
- Authorization: [#31 8065177674](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8065177674), [#36 8065179998](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8065179998)
- Claim: [#31 8065268798](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8065268798), [#36 8065269942](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8065269942)
- Prior evidence preserved: `cb05362e1f46ca5fbc0081485df2cc3239fb6961`
- Not AGY/MiniMax cross-review, not Codex audit, not Human acceptance

## Environment

macOS 27.3.1 arm64 · WebKit 22626.1.17.11.7 · Chrome 159.0.8154.113 · Node v24.24.0 · rustc 1.100.1

Isolated `/private/tmp` checkouts, synthetic data, `LIBRAVION_GUI_NO_PROVIDER=1`. No real Provider, ledger, credentials, merge, or Stage 02.

## Fixed SHAs

| Item | SHA | QA state |
| --- | --- | --- |
| Navigation/perf candidate | `a872bb71daf411166b252d9b535fe128a4a070ba` | tested unmodified release |
| Layout candidate | `4ccf743b51b36ea0857e3aabfd8b6d01327fd2db` | tested; MiniMax delivery receipt not yet posted |
| T6 R3 base | `9d95fb78d9553d3a587f04504dd214521bac1429` | Chromium/native baseline |
| PERF-RT-001 reducer optimization | not on remote | **PENDING** |
| T5 `clear_pending` persistence fix | not on remote | **PENDING** |
| Windows safe QA scripts | not on remote | **PENDING** |

## 1. Unmodified native macOS release launch vs prior blank window

**Result: MAC-WK-001 blank window does not reproduce on the unmodified candidate release.**

Prior round evidence (`cb05362`): unmodified R2 debug window was blank white (`white_ratio=0.9221`, center `255,255,255`).

This round: unmodified release binary built from detached `a872bb71`:

- Mach-O arm64
- SHA-256 `7a68cc685b4c2f3fbddac269e094128ad9bdb5b56e8c41a0e25896a91c044664`
- Isolated LaunchServices launch, 0 provider children
- On-screen window `Libravion` hydrated: sidebar, composer, AgentPicker, dock visible
- `white_ratio=0.0`, center `(26,26,26)`
- Screenshot: `evidence/r2/nav-release/native-candidate-release-window.png`

Candidate `is_entry` now allows exact `tauri://localhost` and `https://tauri.localhost` entry paths. Independent cargo run: **333 passed / 0 failed / 3 ignored**, including `the_macos_custom_protocol_entry_is_not_denied` and the negative navigation suite.

Frontend on `a872bb71`: **262 / 0**.

The same hydrated native window still shows the dock clipped at the right edge. That is MAC-WK-002, not a WK-001 regression.

Limitation: unmodified candidate was not instrumented for in-process `href` readout. Visual hydration plus the prior blank-window contrast is the native evidence.

## 2. Layout candidate `4ccf743`

Diff vs T6 R3 is `apps/desktop/src/alpha2.css` only: chip `min-width` equals the 38px base size.

Chromium 800/1024/1280/1440/1512, both T6 R3 and `4ccf743`:

- `overflowX=0`, strip width `214`, chip width `38`, last chip not clipped

Chromium therefore cannot observe MAC-WK-002, matching the earlier engine-difference diagnosis.

Native WKWebView, disposable combination only:

- Pre: T6 R3 + nav `a872bb71` (local merge `d3c5a252`, not pushed) — dock icons clipped at the right edge
- Post: T6 R3 + nav + `4ccf743` (local merge `82c555ce`, not pushed) — all five dock icons visible

Screenshots: `evidence/r2/layout/native-pre-t6r3-nav.png`, `evidence/r2/layout/native-post-wk002.png`

AgentPicker keyboard on `4ccf743` Chromium: portal options, ArrowDown moved across selectable options, locked items skipped, textarea kept arrows.

Frontend: T6 R3 / layout / combo all **272 / 0**. Combo cargo **333 / 0 / 3** because this disposable tree does not include T5 R3.

Limitation: native measurement was at the launched maximized window (~1512 px). A five-width native resize matrix was not available without accessibility control. No in-process `scrollWidth` probe was added to the unmodified candidate.

## 3. PERF-RT-001

The delivered harness on `a872bb71` was rerun independently. Production reducer is unchanged.

Independent 9,100 unique-frame headline:

- `reduceMs=40377.676`
- heap `+62.989 MB`
- invariants `0`
- scaling `msPerUniqueFrame`: 910 → 0.06476; 1820 → 0.27679; 4550 → 1.02608; 9100 → 4.43711

This reproduces the quadratic unoptimized reducer. Absolute milliseconds differ from MiniMax/AGY runs; the scaling shape is the comparable result.

The later PERF-RT-001 **optimization candidate is PENDING**.

## 4. Persistence and Windows scripts

- T5 `clear_pending` fix: **PENDING**, no remote head
- Windows safe QA scripts: **PENDING**, no remote head
- Native Windows: still unverified; zero PASS claim

## Boundaries

Prior evidence commit `cb05362` remains in history. Candidate branches were not modified. Disposable merges were local only and not pushed. No production edits on this QA branch.
