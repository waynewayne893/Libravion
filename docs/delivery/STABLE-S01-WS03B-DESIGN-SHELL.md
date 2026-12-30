# LIBRAVION-STABLE-S01-WS03B · T6 Product Shell, Component Tokens & Visual Verification (R2 Remediation)

- **Task**: `waynewayne893/Libravion` Issue #35 — `LIBRAVION-STABLE-S01-WS03B` (Stage 01 v0.3-R, T6)
- **Executor**: AGY
- **Authorization**: Stage 01 delegation [Issue #31 comment 8061405821](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8061405821) & parallel dispatch [comment 8062015182](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8062015182)
- **Prior DSH Review**: [`CHANGES_REQUESTED` (comment 8062446685)](https://github.com/waynewayne893/Libravion/issues/35#issuecomment-8062446685) on R1 head `ff9e7cdfe35f9e9cc815c251491cac02e9c8e793` (code `d6ea2531e9b87e29229cba5931c397781b658b74`)
- **Fixed base**: `0b3921cd94787d9fb70647e4f31efe06e8a96868` (`dsh/stable-s01-ws02-event-state`, Human-accepted at `8062013399`)
- **Branch / isolated worktree**: `agy/stable-s01-ws03b-design-shell` in `macos-development/WS03B-src`
- **State**: `READY_FOR_INDEPENDENT_REREVIEW`; independent re-review pending (**AGY will not self-review**); Human acceptance pending; integration `NOT_AUTHORIZED`

---

## 1. DSH Finding Closure Matrix (R1 `8062446685` -> R2)

| Finding | Severity | Remediation Applied | Evidence |
| --- | --- | --- | --- |
| **T6-F1** — v0.3-R T6 product-shell scope incomplete (CSS-only in R1) | High (blocking) | Added Layer 3 `component-tokens.css` (pure `--lr-*` aliases for buttons, composer, status banners, sidebar, topbar, drawer, dock, settings, popovers, dialogs, locked controls) imported by `alpha2.css`; eliminated both `color-mix()` rules and **all** raw numeric `z-index` literals across `alpha2.css`, `engineering.css`, `styles.css`. Updated 9 `.tsx` shell components (`GlobalActivityDrawer`, `Alpha2Sidebar`, `Alpha2Topbar`, `AgentPicker`, `AgentBottomDock`, `HomeComposer`, `UnifiedSessionView`, `SettingsView`, `Alpha2App`) to restore full T6 scope, contract wiring, shortcuts, accessibility, and wrapped Send-button right alignment. | See §2 Requirement Traceability Matrix |
| **T6-F2** — Required rendered visual evidence absent | High (blocking) | Executed real headless **Google Chrome `159.0.8154.113`** CDP verification across **5 viewport sizes (`1695×1087`, `1440×900`, `1280×800`, `1024×768`, `800×560`)**: `fixture` **145/145 states, 0 fail**; `shell` **5/5 states, 0 fail**; interactive audit **21 screenshots, 0 console errors**. Visually caught & fixed two real CSS defects during R2 (`alpha2.css` dangling comment header; uncontained `.sr-only` inside `.alpha2-session-row`). Committed sanitized summary JSON + 4 verified PNGs under `docs/delivery/evidence/`. | `docs/delivery/evidence/s01-ws03b-rendered-measurements.json`, `ws03b-*.png` |
| **T6-F3** — Static test coverage narrower than claims | Medium | Broadened color scan across **`.css`, `.tsx`, and `.ts`** outside `design-tokens.css` for `#hex`, `rgb()`, `rgba()`, `hsl()`, `hsla()`, `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()`, and `color-mix()` (**0 hits**). Verified `component-tokens.css` purity & zero raw numeric `z-index`. Added React TestRenderer component behavior suites across all 9 shell components AND real browser computed-style WCAG contrast measurement (`9.46:1` dark / `8.59:1` light, `opacity: 1`). | `apps/desktop/test/stable-s01-ws03b-design-shell.test.mjs` (**271/0/0** total FE pass) |

---

## 2. v0.3-R & UX-01..UX-10 Requirement-to-Change Traceability Matrix

| Requirement / Surface | Files Modified | Concrete Change & Verification |
| --- | --- | --- |
| **Layer 3 Component Tokens** | `component-tokens.css`, `alpha2.css`, `engineering.css`, `styles.css` | Pure `--lr-comp-*` aliases referencing frozen `design-tokens.css` only; removed both `color-mix()` usages and all 11 raw numeric `z-index` literals; updated stale `Cobalt Anchor` header comments. |
| **Session List & Sidebar** | `Alpha2Sidebar.tsx`, `alpha2.css` | Localized raw `title={session.status}` tooltips to Chinese (`运行中` / `待处理` / `空闲` / `异常`); added `<span className="sr-only">` status labels (with `position: relative` on `.alpha2-session-row` so scrolled rows never stretch document height); added Inbox button in collapsed rail preserving pending-count `aria-label`. |
| **Composer & Action-Row Wrapping** | `HomeComposer.tsx`, `UnifiedSessionView.tsx`, `alpha2.css` | Wrapped scope note + send/stop inside `.alpha2-controlbar-tail` (`margin-left: auto; flex: 0 0 auto;`), fixing the wrapped-row defect where `发送 ↑` sat left-center at `1440×900` (`DeepSeek Harness`). Verified **`sendRightDiff = 0px`** across `1695×1087`, `1440×900`, `800×560` (dark & light, home & session). |
| **Status & Contract Wiring** | `GlobalActivityDrawer.tsx`, `Alpha2Topbar.tsx` | Replaced hardcoded terminal-stage array in `GlobalActivityDrawer.tsx` with `activityStageIsActive` from `stateContract.ts`; updated `Alpha2Topbar.tsx` status dot to show `is-warning` when `pendingCount > 0` and `runningCount === 0`. |
| **AgentPicker & Locked Contrast** | `AgentPicker.tsx`, `alpha2.css` | Kept `is-locked` non-interactive (`div`, `onClick === undefined`, no bypass) with `opacity: 1` and `--lr-comp-locked-*` tokens; added `ArrowDown`/`ArrowUp`/`Home`/`End` keyboard navigation cycling over selectable `[role="option"]` items only. Rendered contrast: Dark **9.46:1**, Light **8.59:1**. |
| **Settings & Brand Copy** | `SettingsView.tsx`, `harness/stub.js` | Replaced stale `02 · Cobalt Anchor` copy with `Deep Space Flight Deck 深色与浅色语义令牌体系`; added `role="region"` + active tab `aria-label` on settings body; added offline `updater_status` mock in dev-only `stub.js` so rendered Settings screenshots show clean offline updater UI. |
| **Workbench Layout, Shortcuts & A11y** | `Alpha2App.tsx`, `AgentBottomDock.tsx` | Wired missing `libravion:open-search` listener (`Ctrl+K`/`Cmd+K`); added `Ctrl+N`/`Cmd+N` New Session shortcut matching `<kbd>^N</kbd>`; enabled `Cmd+,` on macOS (`ctrlKey \|\| metaKey`); added `Enter` select-first in Search; added `aria-modal="true"` + focus capture/restore on Search & Inbox dialogs; added `前往会话` jump-to-session button inside Inbox pending cards. |
| **Rendered Visual Evidence** | `docs/delivery/evidence/*` | Real headless Chrome 159 CDP verification across 5 sizes (`1695×1087`, `1440×900`, `1280×800`, `1024×768`, `800×560`), 145/145 fixture + 5/5 shell + 21 interactive screenshots, 0 console errors. |

**Unmodified / out-of-scope**: Zero Rust edits; zero edits to `design-tokens.css` frozen values, `stateContract.ts`, `unifiedSession.ts`, `previewHost.ts`, `runtime.ts`, `Desktop.tsx`, `MacChat.tsx`, `macChat.css`, `native/chat/**`, `mac_chat.rs`, Provider security gates, or any existing branch/worktree.

---

## 3. Verification Evidence (R2, macOS arm64)

### Unit & Production Build
- `npm run typecheck`: exit 0
- `npm test`: **271 passed / 0 failed / 0 skipped** (2,660.74 ms; 262 WS-02 baseline + 9 expanded WS-03B R2 suites)
- `npm run build`: exit 0 (Vite 7.3.8, 1,743 modules, 972 ms; `dist/assets/index-D7EiQb-a.css` 100.05 kB, `index-BOZZhPrx.js` 1,464.38 kB)

### Real Rendered Headless Chrome `159.0.8154.113` CDP Telemetry (Offline / Synthetic IPC)
- `narrow-window-check.mjs --page fixture` (`1695×1087`, `1440×900`, `1280×800`, `1024×768`, `800×560`): **145 / 145 states pass, 0 failures**
- `narrow-window-check.mjs --page shell` (5 sizes): **5 / 5 states pass, 0 failures**
- Interactive audit (`ws03b-visual-audit.mjs`): **21 screenshots, 0 console errors**
  - Send-button right-edge alignment (`|send.r - controlbar.r|`): **`0 px`** on `homeDark1695`, `homeDark1440`, `homeLight1440`, `homeDark800`, `homeLight800`, `sessionDark1440`, `sessionDark800`
  - Horizontal overflow (`overflowX`): **`false`** on all tested views & viewports
  - Rendered locked `AgentPicker` contrast: Dark **`9.46:1`** (`opacity: 1`), Light **`8.59:1`** (`opacity: 1`), `hasClickRole: false`
  - Dynamic model switching (`gpt-6.3-astra` -> `gpt-5-codex` -> `gpt-6.3-astra`): `.control-thinking` `true -> false -> true`
  - Keyboard shortcuts: `Ctrl+K`, `Cmd+K`, `Ctrl+N`, `Cmd+N`, `Ctrl+,`, `Cmd+,` -> **all `true`**
  - Engineering term leaks on default surfaces: **`0`**; raw status tooltips: **`[]`**; stale `Cobalt Anchor` copy: **`false`**
  - Search & Inbox `aria-modal`: **`"true"` / `"true"`**

Committed sanitized evidence:
- `docs/delivery/evidence/s01-ws03b-rendered-measurements.json`
- `docs/delivery/evidence/ws03b-home-dark-1695.png`
- `docs/delivery/evidence/ws03b-home-dark-1440.png`
- `docs/delivery/evidence/ws03b-agent-picker-dark-1440.png`
- `docs/delivery/evidence/ws03b-session-dark-800.png`

---

## 4. Platform Limitations & Request for Independent Re-Review

1. **Browser vs native WebView distinction**: Visual evidence above was captured in real headless **Google Chrome (Chromium)** on macOS arm64 driving the real `Desktop.tsx` / Alpha.2 React shell over offline synthetic IPC. Native **macOS WKWebView** window screenshot inspection (`not measured`) and **native Windows WebView2** qualification (**PENDING**) remain distinct.
2. **Deferred P1/P2 (outside Stage 01)**: `dsh_live` session-list unification, full Inbox approval workflow, cross-object command palette, session handoff/forking, `packages/design-tokens` JSON generator, and Stage 02+ items remain intentionally out of scope.
3. **Request for Independent Re-Review**: Requesting **DSH** independent re-review of the new R2 commits against base `0b3921cd94787d9fb70647e4f31efe06e8a96868` and prior findings `8062446685`. **AGY will not self-review.** Integration remains `NOT_AUTHORIZED`.

---

## 5. R3 Remediation (`T6-R2-F1`, `T6-F3`) — Portal-Aware, Widget-Scoped `AgentPicker` Keyboard Navigation

- **Authorization**: [Issue #35 comment 8063843285](https://github.com/waynewayne893/Libravion/issues/35#issuecomment-8063843285) (dual-node [Issue #31 comment 8063842038](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8063842038))
- **Prior DSH R2 Review**: [`CHANGES_REQUESTED` (`8063776899`)](https://github.com/waynewayne893/Libravion/issues/35#issuecomment-8063776899) — `T6-F1` scope & `T6-F2` Chromium evidence **CLOSED**; `T6-R2-F1` / `T6-F3` remediated below.
- **Frozen R2 Base (preserved immutable)**: `6b0932e9ed6d716ab7ee3c1856b12747b2c78124` (`agy/stable-s01-ws03b-design-shell`)
- **Isolated R3 Branch**: `agy/stable-s01-ws03b-design-shell-r3`

### 5.1 Fixes & Committed Reproducible Audit Harness

1. **`apps/desktop/src/AgentPicker.tsx`**:
   - Resolves the `FloatingPanel` portal listbox via `document.getElementById(listId)` (falling back to `root.current.querySelector('[role="listbox"]')`).
   - Scopes `keydown` (`Escape`, `ArrowDown`, `ArrowUp`, `Home`, `End`) strictly to this widget (checks `root.current.contains(...) || listbox.contains(...)` for `document.activeElement` / `event.target`) so arrows never hijack other controls.
   - Queries `button[role="option"]:not([disabled])` inside the portal listbox — locked `.is-locked` items and their `"查看原因"` link buttons are strictly skipped.
   - Restores focus to `triggerRef.current` on both `Escape` and option selection (`Enter` / click).
2. **`apps/desktop/harness/ws03b-visual-audit.mjs`** (committed, reproducible, zero personal paths):
   - Drives real headless Chromium CDP `Input.dispatchKeyEvent` against `/harness/index.html` (`hmr: false, watch: null`).
   - Asserts `optionsInsideRoot === 0` (proves detached portal), `ArrowDown` -> `ArrowDown` -> `ArrowUp` -> `End` -> `Home`, outside-widget `<textarea>` not hijacked, `Escape` closes & restores focus to `#home-agent`, `Enter` (`text: '\r'`) selects & closes & restores focus, locked dark/light contrast, `overflowX: false`, `sendRightDiff: 0`, and `consoleErrors: []`.
3. **`apps/desktop/test/stable-s01-ws03b-design-shell.test.mjs`**:
   - Added detached-portal DOM unit test exercising `ArrowDown`/`ArrowUp`/wrap/`Home`/`End`, skipping `.is-locked` & `"查看原因"`, ignoring outside-widget focus, and `Escape` restoring focus.

### 5.2 R3 Verification Evidence (`Chrome/159.0.8154.113`, macOS arm64)

- `npm run typecheck`: exit 0
- `npm test`: **272 passed / 0 failed / 0 skipped** (2,512.04 ms)
- `npm run build`: exit 0 (Vite 7.3.8, 957 ms)
- `node apps/desktop/harness/ws03b-visual-audit.mjs`: **PASS** (`screenshots=5`, `consoleErrors=0`, `agentPickerKeyboard.pass=true`, `optionsInsideRoot=0`, `portalOptions=2`, `lockedCount=3`, dark contrast `9.46:1`, light contrast `8.59:1`, `sendRightDiff=0`, `overflowX=false`)
- `narrow-window-check.mjs --page shell` (5 sizes): **0 / 5 failures**
- `narrow-window-check.mjs --page fixture` (5 sizes): **0 / 145 failures**
- Updated sanitized telemetry: `docs/delivery/evidence/s01-ws03b-rendered-measurements.json`

### 5.3 Platform Evidence Distinction

- **Headless Chromium (`Chrome/159.0.8154.113`)**: measured above (portal keyboard + layout + contrast + narrow-window).
- **Native macOS `WKWebView 22626`**: unmodified frozen-R2 binary has pre-existing `MAC-WK-001` (`main.rs:699-704` rejects `tauri://localhost/`) and diagnostic probe showed `MAC-WK-002` (`+93 px` horizontal overflow in real-IPC bottom dock). Both are intentionally out of T6 R3 scope and tracked on Issue #36.
- **Native Windows `WebView2`**: **PENDING** (not executed).
- Requesting **MiniMax** independent initial review on `agy/stable-s01-ws03b-design-shell-r3` (Codex high-level audit and Human acceptance retained). **AGY will not self-review.**
