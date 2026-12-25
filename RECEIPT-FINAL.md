# Stage 01 Independent Final Audit Receipt (Grok Build)

- Role: independent audit, reproduction and regression only
- Authorization: [#36 8065984944](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8065984944), [#31 8065983426](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8065983426)
- Claim: [#36 8066021945](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8066021945), [#31 8066023164](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8066023164)
- Manifest: `5982fe237c67065bb9bdd250f8324f0235682a39`
- Prior evidence preserved: `e00d45620be2f4d1e147b3a7771239fd1e3fccbd`
- Not AGY review, not Codex security review, not Human acceptance

## Environment

macOS arm64 · Node v24.24.0 · Chrome 159.0.8154.113 · isolated `/private/tmp` checkouts · `LIBRAVION_GUI_NO_PROVIDER=1` · synthetic data roots only.

No production edits, real Provider, ledger, credentials, formal merge, or Stage 02.

## Fixed SHAs

| Item | SHA |
| --- | --- |
| Manifest | `5982fe237c67065bb9bdd250f8324f0235682a39` |
| Layout | `4ccf743b51b36ea0857e3aabfd8b6d01327fd2db` |
| PERF | `30db910fa5cf0c972f18dbc482238650433791db` |
| Persistence | `e481f82f61a663559d49610f544b866f72d9799e` |
| Windows scripts | `3d4e6f5809cbea232b1624c1f14db00a0eb87c6a` |
| Nav/perf frozen input | `a872bb71daf411166b252d9b535fe128a4a070ba` |
| Disposable local combo | `77be26c71463f79f1f99d1969f49dbbc2f060040` (not pushed) |

## Verdict matrix

| Item | Verdict | Notes |
| --- | --- | --- |
| 1. SHA, boundary, combined regression | **PASS** | typecheck exit 0 · Node 278/278 · Vite build · cargo 350/0/3 |
| 2. Unmodified native Release launch | **PASS at 1512×892** | hydrated UI, five dock icons, no blank window |
| 2b. Native five-width WKWebView | **UNVERIFIED** for 800/1024/1280/1440 | Accessibility resize denied (`AX -25211`, osascript `-1719`) |
| 2c. Chromium five-width supplement | **PASS, not native** | overflow 0, five 38×38 chips inside viewport |
| 3. PERF-RT-001 | **PASS WITH OBSERVATIONS** | differential 6/6, late duplicates, purity, Record surface, post-GC heap |
| 4. `clear_pending` | **PASS WITH OBSERVATIONS** | independent filesystem fault, restart, caller propagation |
| 5. Windows QA scripts | **ISOLATION CLAIM NOT ACCEPTED** | static audit only; reparse/alias gaps; native Windows unverified |
| 6. Navigation allowlist | **PASS WITH OBSERVATIONS** | exact origins/paths hold; both platform origins trusted on every build |

No independently reproduced macOS product blocking defect was found on the disposable combination. Windows native remains unverified. No Windows PASS is claimed.

## 1. SHA, change boundary, combined regression

All manifest SHAs resolved exactly. Topic-branch file sets:

- layout vs T6 R3: only `apps/desktop/src/alpha2.css`
- perf vs `a872bb71`: runtime/seenEventKeys/fixture/differential/harness/docs
- persistence vs T5 R3: `updates.rs`, `main.rs` caller, docs
- Windows vs WS02: two `.ps1` scripts, audit script, docs

Overlaps that required combination:

- `perf ∩ nav`: `apps/desktop/perf/perf-rt-001.mjs` (perf is a descendant of `a872bb71`)
- `persist ∩ nav`: `apps/desktop/src-tauri/src/main.rs` (auto-merged; nav allowlist and clear-pending caller are in different regions)

Disposable combo regression on `77be26c`:

- `npm run typecheck` exit 0
- `npm test` 278 pass / 0 fail
- `npm run build` exit 0
- `cargo test --locked --offline` 350 passed / 0 failed / 3 ignored

MiniMax combined counts match these independent reruns. Executor receipts were not used as a substitute.

## 2. Unmodified native Release

Release binary SHA-256 `7cc2f6c7af3bb32853ce0009625f5952d5b30ee7ab5f1a080c20833a06f8a30a`, Mach-O arm64, built from the unmodified combo after `npm run build`.

LaunchServices isolated launch:

- on-screen window `Libravion` 1512×892
- hydrated sidebar, composer, AgentPicker, five dock icons
- 0 candidate child processes
- isolated data root contained only workspace/updater/webview files
- screenshot: `evidence/final/native/native-1512-launch.png`

Five-width native resize was attempted and blocked by missing Accessibility permission. Chromium five-width on the same combo is recorded separately and is not treated as native WKWebView evidence.

## 3. PERF-RT-001

Frozen fixture body matches `a872bb71` `runtime.ts` after the fixture header and import-path rewrite.

Independent results:

- candidate differential test 6/6
- late duplicate forced through the reducer as `accepted` left both reducers unchanged
- reducer returned a new state; previous seen-key membership stayed intact
- `Object.keys`, `in`, index access and object spread worked on the seen-key view
- official harness, three repeats, 9,100 unique frames, states identical every time:

| Run | frozen ms | optimized ms | speedup |
| --- | --- | --- | --- |
| 1 | 5016.857 | 33.288 | 150.7 |
| 2 | 4786.175 | 33.691 | 142.1 |
| 3 | 4793.748 | 33.336 | 143.8 |

Post-GC retained heap on the same 9,100-key workload: frozen `+0.885 MB`, optimized `+1.302 MB`.

Reported-number discrepancy:

- `#31` receipt: 9,716 → 69 ms, 140.7×
- `#36` receipt / optimized JSON: 11,679.7 → 65.6 ms; JSON speedup field is 178.1 while the text says 140.7
- combined-regression.json: 9715.922 → 69.033, 140.7×
- this node: ~4.8–5.0 s → ~33 ms

Absolute times are machine-dependent. The independent reruns confirm the optimized reducer is far cheaper and observationally identical. They do not reproduce MiniMax's absolute millisecond figures, and MiniMax's own receipts disagree with each other.

Harness `heapDeltaMb` still samples after the reducer without a post-run GC. That remains an evidence-hygiene observation.

## 4. `clear_pending`

Candidate tests `ws03a_r3b_clear_pending_*` passed in the combined cargo run.

Independent disposable tests, later removed from the combo tree:

- real pre-rename filesystem fault (`chmod 0555` on the updater directory): error returned, memory marker kept, disk bytes unchanged, restart still pending
- post-rename directory-sync fault with distinct bytes: memory followed disk, warning recorded, restart agreed that pending was gone
- success path cleared memory and disk together and survived restart

The only production caller is `download_and_launch` in `main.rs`, which now appends the clear error.

Non-blocking observation: a post-rename directory-sync failure already clears disk and memory, but the caller still prefixes `清除待处理更新标记失败`. Consistency is preserved; the message overstates the failure.

## 5. Windows QA scripts

Candidate static audit: 47 checks / 0 failures. That checker is MiniMax's own tool and was rerun, not treated as sufficient.

Independent static findings:

- retired Native Preview selectors are gone
- isolation preflight runs before `Start-Process`
- default Alpha.2 path is synthetic; real mode needs `-AllowRealProviderMode` and an explicit `-DataRoot`
- real-mode script was **not executed**
- both scripts use `GetFullPath` only; they do not resolve reparse points, junctions, or final paths
- the `LOCALAPPDATA` prefix check is case-sensitive
- Alpha.2 still sets `WEBVIEW2_USER_DATA_FOLDER` under the candidate directory

These gaps mean the fail-closed isolation claim is not accepted. Native Windows was not run. No Windows PASS is claimed.

## 6. Navigation allowlist

Unmodified candidate tests passed: `embedded_entry_is_allowed`, `a_default_port_is_the_same_origin_and_stays_allowed`, `the_macos_custom_protocol_entry_is_not_denied`, `no_server_external_page_or_file_navigation`.

Independent `url 2.5.9` probe: 0 violations. Allowed entries are the exact `tauri://localhost` and `https://tauri.localhost` documents. Lookalike hosts, ports, userinfo, query, fragment, `javascript:`, `about:blank`, and `file:` stay denied. Paths that the URL parser canonicalizes onto `/index.html` are allowed.

AGY finding confirmed: `TRUSTED_ENTRY_ORIGINS` trusts both platform origins on every build. This is a non-blocking hardening item for macOS Stage 01 and should be platform-gated before a Windows release.

## Blocking / non-blocking / unverified

**Blocking for the Windows QA isolation claim**

- reparse/path-alias and case-alias bypass of the data-root checks

**Not a macOS product blocker on this evidence**

- no blank native window at the launched Release size
- combined regression green
- PERF semantics preserved
- `clear_pending` disk/memory consistency held under independent faults

**Non-blocking observations**

- MiniMax PERF absolute times and speedup fields disagree across receipts
- harness heap metric is not post-GC
- post-rename clear-pending caller wording
- platform-origin allowlist widening
- Alpha.2 WebView2 profile still written beside the candidate

**Unverified**

- native WKWebView at 800 / 1024 / 1280 / 1440
- any native Windows run
- real-provider Windows script path (intentionally not executed)

## Boundaries

Protected refs unchanged at audit time: `main` `264eb751`, `integration/stable-track-a` `95c5a419`. Topic heads unchanged. Evidence-only branch. Human acceptance remains deferred.
