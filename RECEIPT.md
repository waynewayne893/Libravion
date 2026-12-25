# Stage 01 Independent QA Receipt (Grok Build)

- Role: third-party independent QA only
- Authorization: [#31 8064466121](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8064466121), [#36 8064466658](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8064466658)
- Claim: [#31 8064530906](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8064530906), [#36 8064531815](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8064531815)
- Not a substitute for AGY/MiniMax cross-review or Codex audit
- Human acceptance: **not claimed**
- Integration / merge / Stage 02: **not performed**

## Environment

- Host: macOS 27.3.1 (26C91), arm64
- WebKit.framework: 22626.1.17.11.7
- Chrome: 159.0.8154.113
- Node: v24.24.0
- rustc/cargo: 1.100.1
- Isolation: disposable clone under `/private/tmp`, synthetic fixtures, `LIBRAVION_GUI_NO_PROVIDER=1`, isolated `HOME`/`TMPDIR`/`LIBRAVION_DATA_ROOT`
- Real Provider operations: none
- Real ledger writes: none
- Credential access: none
- Safety-gate changes: none

## Frozen inputs (read-back)

| Component | SHA |
| --- | --- |
| WS-02 `#33` | `0b3921cd94787d9fb70647e4f31efe06e8a96868` |
| T5 R2 `#34` | `99c63579eb62e89c60892caf2ef4d11925821f43` |
| T6 R2 `#35` | `6b0932e9ed6d716ab7ee3c1856b12747b2c78124` |
| Ephemeral R2 merge (local only, not pushed) | `1b8d690b0c426ca36cea59dacf26559ac541367e` |

Delivered fixed heads retested:

| Component | SHA |
| --- | --- |
| T5 R3 | `d9ba3d90a0b9961bbc20da5a45cc9c2355a5a62c` |
| T6 R3 | `9d95fb78d9553d3a587f04504dd214521bac1429` |
| Ephemeral R3 merge (local only, not pushed) | `fb8fcb5e5f4798a8bf7da63cb633625bd96acb7a` |
| MAC-WK-001 MiniMax repair candidate | **not delivered** at receipt time |

Protected refs remained unchanged: `main` `264eb751`, `integration/stable-track-a` `95c5a419`, WS-02 `0b3921cd`, frozen R2 `99c63579` / `6b0932e9`.

## QA-01 — native macOS blank WKWebView

**Result: DEFECT REPRODUCED (`MAC-WK-001`). Chromium was not substituted.**

Unmodified debug binary built from the ephemeral R2 merge:

- Mach-O 64-bit arm64
- SHA-256 `a79cc5a8b7a102e3014dc017c522bef109005865b920e1b8acfcbeab50ca3772`

LaunchServices isolated launch produced an on-screen window titled `Libravion` (`1512×892`). Window capture shows a blank white content area. Pixel sample: `white_ratio=0.9221`, center `(255,255,255)`. Evidence: `evidence/qa01/native-r2-blank-window.png`.

Static navigation policy on the same unmodified source:

- `.use_https_scheme(true)` and `.on_navigation(is_entry)`
- `is_entry` allows only `https://tauri.localhost/` and `https://tauri.localhost/index.html`
- `tauri://localhost/` is not in the allowlist
- existing unit tests `embedded_entry_is_allowed` and `no_server_external_page_or_file_navigation` passed; they do not cover the macOS custom scheme

Limitations:
- In-process WKWebView URL/`about:blank` introspection was not added, because that would modify the unmodified candidate
- Display-wide `screencapture` failed under TCC; window-id capture succeeded
- `osascript` accessibility access was denied
- Direct exec without LaunchServices kept the process alive but created no CGWindow; GUI evidence is from the LaunchServices run
- First isolated launch using `/tmp/...` data root failed closed because `/tmp` is a symlink; `/private/tmp` was required
- MiniMax MAC-WK-001 repair head was not on remote, so post-fix native retest was not possible

Backend isolated start still wrote only under the synthetic data root (`workspace.sqlite3`, updater state). No Provider child processes.

## QA-02 — T5 post-rename directory-sync failure

**R2 result: DEFECT REPRODUCED (`T5-R2-F1`).**

Independent disposable probe with distinct prior/next bytes:

```
QA02_R2_HELPER err="sync preview state directory: injected dir sync failure" file_changed=true prior_has_aaa=true disk_has_bbb=true tmp_exists=false
QA02_R2_CALLER memory_title=PRIOR-BYTES-AAA memory_turns=0 disk_title=NEXT-BYTES-BBB disk_state=unknown disk_locked=true
QA02_R2_ATOMIC err="替换状态文件后同步目录失败：injected atomic dir sync failure" file_changed=true after={"marker":"NEXT-ATOMIC-BBB"}
```

Interpretation:
- `persist_book_with` returns `Err` after rename already replaced the file
- restart `load_book` sees the new book; pending is downgraded to locked `unknown`
- simulated R2 `send()` caller (`native_preview/mod.rs:2840-2842`) pops the in-memory turn on any `Err`, so memory and disk diverge
- `write_atomic_with` has the same post-rename error contract

R2 `Host::send` itself is not injectable; caller memory rollback is reconstructed from the frozen source plus helper-level disk/restart evidence.

**R3 result: FIX OBSERVED for the probed persist/send path.**

```
QA02_R3_HELPER phase=PostRenameDirSync file_changed=true disk_has_bbb=true
QA02_R3_HOST err="...目录同步未确认..." events=0 file_changed=true memory_turns=1 memory_state=unknown restart_state=unknown restart_locked=true
```

R3 distinguishes `PersistError::PostRenameDirSync`, keeps the persisted turn, marks it unknown/locked, emits no prompt events, and restart matches memory. This QA retest is **not** a MiniMax review verdict.

Windows NTFS / `sync_parent_dir` no-op remains unverified.

## QA-03 — T6 AgentPicker portal keyboard

**R2 result: DEFECT REPRODUCED (`T6-R2-F1`)** in real Chrome `159.0.8154.113` over the offline harness.

- listbox parent `BODY`
- `optionsInsideRoot=0`, portal selectable options `2`, locked items `3` (`DIV`, `role=null`)
- after ArrowDown / second ArrowDown, focus remained on trigger `#home-agent` (`role=null`)
- locked items were not focused because navigation never entered the portal list

**R3 result: FIX OBSERVED** in the same real-browser conditions.

- portal still used (`optionsInsideRoot=0`)
- ArrowDown focused selectable `role=option` `CXCodex已连接`
- second ArrowDown focused `DSDeepSeek Harness已连接`
- locked items skipped
- ArrowDown with composer textarea focused stayed on `TEXTAREA`

This is Chromium evidence only. Native WKWebView remains blocked by QA-01. Windows WebView2 was not executed.

The repository R3 harness `ws03b-visual-audit.mjs` was also rerun independently: `WS03B_AUDIT_PASS screenshots=5 consoleErrors=0 kbOptions=2`.

## QA-04 — full regression

Pre-fix frozen R2:

| Target | Result |
| --- | --- |
| R2 merge `npm run typecheck` | exit 0 |
| R2 merge `npm test` | **271 passed / 0 failed** |
| R2 merge `npm run build` | exit 0 |
| R2 merge `cargo test --offline --locked` | **343 passed / 0 failed / 3 ignored** |
| T5 R2 frontend | **262 / 0** |
| T5 R2 cargo | **343 / 0 / 3** |
| T6 R2 frontend | **271 / 0** |

Post-fix delivered heads:

| Target | Result |
| --- | --- |
| R3 merge frontend | **272 passed / 0 failed**, typecheck/build exit 0 |
| R3 merge cargo | **346 passed / 0 failed / 3 ignored** |
| T6 R3 frontend | **272 / 0** |
| T5 R3 cargo with 2 disposable QA probes | **348 / 0 / 3** (= 346 candidate tests + 2 QA probes) |

These green unit/regression counts do **not** close QA-01. Native GUI evidence above is from the unmodified R2 merge. T5 R3 and T6 R3 do not change `main.rs` `is_entry`; a MiniMax navigation candidate was not available for native retest.

## QA-05 — Windows script static audit

See `evidence/qa05/windows-script-audit.md`.

- `no-provider-gui-smoke.ps1:111-112` still clicks retired `Native Preview`
- `alpha2-triple-agent-gui-smoke.ps1` still runs in real Provider mode and was **not executed**
- Native Windows: **PENDING**, zero PASS claim

## Boundaries honored

- No production edits on candidate branches
- Test tools/evidence only on this QA branch
- No persistent integration branch, merge, tag, release, or `main` push
- No Stage 02
- Existing AGY/MiniMax assignments unchanged
- Partial environment blockers recorded rather than substituted

## Remaining blockers

1. `MAC-WK-001` remains open until a MiniMax navigation candidate is delivered and independently retested on unmodified native launch
2. Native Windows / WebView2 / NTFS qualification remains pending
3. MiniMax independent review of T5 R3 / T6 R3 remains their assignment; this QA receipt does not replace it
4. Human acceptance remains deferred
