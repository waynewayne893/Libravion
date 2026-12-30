# Stage 01 Mac Foundation Freeze Integration Candidate (`STAGE01-MAC-FOUNDATION-FREEZE-001`)

- **Authorizations**: [Issue #36 comment 8069816346](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8069816346) · [Issue #31 comment 8069815783](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8069815783)
- **Independent Verification Handoff**: **ZCode** ([Issue #36 comment 8069863378](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8069863378))
- **Builder Node**: Antigravity (AGY) — **no self-review** (Codex high-level review and Human final acceptance remain separate)
- **Branch**: `agy/macos-foundation-freeze-001` (new isolated integration candidate branch; **NOT merged into `main` or `integration/stable-track-a`**)
- **Authorized Input Manifest**: `f6964edbd7ec3d866f5cc661defd590d4408a334` (`STAGE01-FINAL-MANIFEST-002.md`)
- **Independent Audit Reference**: Grok Build [Issue #36 comment 8069354566](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8069354566) (`qa/grok-build-s01-independent-qa` @ `13c4eeba3e3e2d2db5445f8645a9608e1ac842be`, local combo `a0a040c3124860f9d6f6bece1543fef79b9094ad`)
- **Integration Code SHA (7 `--no-ff` merges)**: `1653fb409a996f6d5384fbbd1e619ba156789164`
- **Integration Code Tree SHA**: `e4442725380ade87ea29c4d36c0e13961ee5150a`
- **Bit-for-Bit Parity Note**: Release binary SHA-256 `97b94bb9b2c364c75c3425997d954f90741306c4b77a912d63e2aadc6b2f1562` matches Grok Build's independently audited `evidence/freeze-002/native/sha256.txt` verbatim.

---

## 1. Exact Ordered Input SHAs & Ancestry

**Base branch head**: `0b3921cd94787d9fb70647e4f31efe06e8a96868` (`dsh/stable-s01-ws02-event-state`, descending from `95c5a41925644280a6f5ed557c225ca99e4df58d` and `89a630649308649efb13190694925d9b51aae56d`).

| Order | Merge Commit (first-parent) | Merged Head SHA | Branch / Item | Conflicts |
| --- | --- | --- | --- | --- |
| 1 | `1c50a41` | `d9ba3d90a0b9961bbc20da5a45cc9c2355a5a62c` | `agy/stable-s01-ws03a-persistence-r3` (T5 R3) | None |
| 2 | `6014485` | `9d95fb78d9553d3a587f04504dd214521bac1429` | `agy/stable-s01-ws03b-design-shell-r3` (T6 R3) | None |
| 3 | `9bbb9cf` | `4ccf743b51b36ea0857e3aabfd8b6d01327fd2db` | `minimax/macos-wk002-chip-sizing-001` (MAC-WK-002) | None |
| 4 | `7cb2aa2` | `7ecb13188661182faa5a93702bd8496d386dfd67` | `minimax/macos-perf-evidence-002` (PERF-RT-001 evidence) | None |
| 5 | `2a6be29` | `865a43f60959aeabf1ce823b42145aa57cf8db3e` | `minimax/macos-nav-platform-allowlist-001` (nav allowlist) | None |
| 6 | `98ecafa` | `8c8b4fa659a8e3536a787ba610506b3ce1c94bef` | `minimax/macos-persist-wording-001` (persistence wording) | Auto-merged (`main.rs`, disjoint regions) |
| 7 | `1653fb4` | `48f2bee98717e4b9bf4d486548480afd05fd37be` | `minimax/macos-win-qa-isolation-002` (Windows QA isolation) | None |

**Sub-ancestors verified present (`14/14` required ancestors)**: `95c5a419`, `89a63064`, `0b3921cd`, `d9ba3d90`, `9d95fb78`, `4ccf743b`, `a872bb71`, `30db910f`, `7ecb1318`, `865a43f6`, `e481f82f`, `8c8b4fa6`, `3d4e6f58`, `48f2bee9`.

**Total code diff (`0b3921cd..1653fb4`)**: `49 files changed, 8408 insertions(+), 303 deletions(-)`. Zero manual conflict resolutions; zero additional production edits.

---

## 2. Explicit Exclusion of Experimental Provider Branches

Verified via `git merge-base --is-ancestor` (all FALSE) and filesystem check:
- Excluded SHAs (not ancestors of `1653fb4`): `45f8146412e7fe9530387ae5ce80db77e69b9323`, `dcb601a58b6261f0df55eeb7c58b15e3e314b5b5`, `e9fb3841a87d173d2f02b5063d583fbbc8f60492`, `7afb7f6e43cafcd74902b0cf73d37a69696cfbfb`, `22b8b43e4d1df266ddaca3f061268a43f419e17e`, `2bf7e48508e543b1346dbbae30a6673ba3017406` (and `c8e25680b65ed0f30497d8f004ea2e1c73129f50` not present in source clone and excluded by design).
- `apps/desktop/src-tauri/src/native/chat/` does **NOT** exist on this branch.
- `AUTH-B3-CONTAINMENT-COMPAT` is formally **REJECTED**; `AUTH-B4-ENGINEERING-COMPAT` is **NOT authorized** and not present.

---

## 3. Full Combined Regression Results

| Check | Exact Result | Time |
| --- | --- | --- |
| `npm run typecheck` | `exit 0` | 3.25 s |
| `npm test` (Node) | **278 passed / 0 failed / 0 skipped** | 4.58 s |
| `npm run build` (Vite) | `exit 0` | 4.18 s |
| `node --expose-gc perf/perf-rt-001.mjs --repeat 3` | `exit 0` — frozen **5,435.412 ms** → optimized **37.996 ms** (**151.9×**); transient heap `50.745 → 22.888 MB`; retained heap **`0.682 → 1.166 MB`**; `allStatesIdentical: true`; `failures: []` | 56.81 s |
| `node scripts/windows-qa-scripts-audit.mjs` (static only) | `exit 0` — **54 checks / 0 failures** (no Windows binary / no real-mode PS1 executed) | 0.03 s |
| `cargo test --offline --locked -- --quiet` | `exit 0` — **351 passed; 0 failed; 3 ignored** (354 total) | 68.39 s (test exec 10.48 s) |

---

## 4. Mac ARM64 Release Build, Boundary Checks & No-Provider Smoke

### 4.1 Artifact Hashes

| Artifact | Bytes | SHA-256 |
| --- | --- | --- |
| `target/release/Libravion` (`Mach-O 64-bit executable arm64`) | `17033280` | `97b94bb9b2c364c75c3425997d954f90741306c4b77a912d63e2aadc6b2f1562` |
| `dist/index.html` | `558` | `5238d6ebbef4fbb94fa03cb34a9da4daf92fea5c8ee2ae84166f9a41f04593e9` |
| `dist/assets/index-COcHQO-g.js` | `1469260` | `d9c637abfcbf048b6a9b116ee0fe8140d13e8b7a233a40e1e55380559b6fcdf0` |
| `dist/assets/index-D_aJLeoY.css` | `100454` | `1ba4858bec48a961ad12bb18a647dcccd3e18551a914e10c29d32c82885dcd74` |
| `dist/assets/libravion-mark-dark-Fo34u6vZ.svg` | `956` | `7f63ab2bdb83c9de57c7d4dede59666d67e4f7d1d27008a5d3b7a476d2ab189f` |

### 4.2 Release Boundary Checks
- Byte-level scan over `target/release/Libravion`: **24 forbidden diagnostic / Provider-experiment tokens scanned**, **`TOTAL_VIOLATIONS=0`**.
- Platform-specific entry allowlist confirmed in `apps/desktop/src-tauri/src/main.rs:715-717`: `#[cfg(windows)]` `("https", "tauri.localhost")`, `#[cfg(not(windows))]` `("tauri", "localhost")`.

### 4.3 Unmodified Native Mac ARM64 Release Smoke (No Provider)
- Environment: isolated `LIBRAVION_DATA_ROOT` (`0700`, removed after test) and `LIBRAVION_GUI_NO_PROVIDER=1`.
- After 5 s: alive (`RSS=95056` KB), **`CANDIDATE_CHILDREN=0`**, **`STDERR_BYTES=0`**.
- CoreGraphics window check (filtered strictly to target owner PID): `onscreen=1 name="Libravion" bounds=1512x895@0,33` (`MATCHED_WINDOWS=6`).
- Clean shutdown: `SIGTERM` → exit `-15`, post-exit `ESRCH` confirmed.
- Isolated data root entries (6): `updater`, `webview2-data`, `workspace-v1`, `updater/state.json`, `workspace-v1/workspace.sqlite3`, `workspace-v1/workspace.sqlite3-journal`. Zero real user data or real ledger touched.
- Note: internal WKWebView DOM screenshot was `"not captured"` in this smoke run; refer to Grok Build's `13c4eeba` (`evidence/freeze-002/native/native-launch.png`) for the bit-for-bit identical Release SHA-256 `97b94bb9…562`.

---

## 5. Explicit Blockers, Limitations & ZCode Verification Checklist

- **Windows release blockers (Windows native PASS NOT claimed)**:
  - Native Windows remains unverified; no real-mode PowerShell script or Windows binary was run.
  - Post-check TOCTOU window remains in `windows-qa-isolation.ps1` (no directory handle held through `Start-Process`).
- **Stage 01 Provider blocker (NOT deferred to Stage 02)**:
  - Personal MVP Provider admission remains an open **Stage 01 blocker** tracked under Issue `#32`; `AUTH-B3-CONTAINMENT-COMPAT` is rejected; `AUTH-B4-ENGINEERING-COMPAT` is not authorized.
- **Nonblocking debt (carried from `13c4eeba`)**:
  - Native five-width WKWebView resize not remeasured this round; `cfg(not(windows))` does not special-case Android; manifest branch tip `3d687889` is a docs-only link fix outside authorized target `f6964edb`.
- **Governance boundaries**: This branch is a **freeze candidate only** — not Human acceptance, not a merge into `main` or `integration/stable-track-a`, not a formal release/tag, and not Stage 02.

**ZCode Independent Verification Checklist (`#36 8069863378`)**:
1. Confirm exact ancestry (`14/14` included, `0` excluded Provider SHAs, `native/chat` absent).
2. Re-run `typecheck`, `npm test` (278/278), `npm run build`, `perf-rt-001.mjs --repeat 3`, `windows-qa-scripts-audit.mjs` (54/0), `cargo test --offline --locked`.
3. Rebuild `target/release/Libravion` and compare SHA-256 (`97b94bb9…562`), re-run boundary scan (`0` violations) and unmodified native Mac ARM64 Release smoke with `LIBRAVION_GUI_NO_PROVIDER=1`.
4. Confirm `docs/delivery/evidence/stage01-mac-freeze-001/SHA256SUMS.txt` passes `shasum -a 256 -c` and post `PASS`/`HOLD` recommendation on `#36` and `#31`.
