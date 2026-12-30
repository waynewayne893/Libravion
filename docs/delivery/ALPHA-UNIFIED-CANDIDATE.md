# Libravion · First Alpha combined candidate

Status: **offline integration candidate; native build and Human live acceptance pending**. Not a release, not Ultimate Goal completion. [Issue #49](https://github.com/waynewayne893/Libravion/issues/49) remains the delivery center.

## Locked inputs and provenance

| Input | Commit |
| --- | --- |
| Existing integration | `a96aa91b6ac25ba6c38860958d84385b6aa65582` |
| Kody #55 Build 332 | `4a24eaae6e218459596a4a4d55e158e845df6218` |
| MiniMax #54 Meridian Atelier | `eae6c77ad88fba5e8ed4ea8b099b1d1ff651093d` |
| MiniMax #57 final adaptation | `ecfb0b1ac8444e3cc32b632fd9b21c04f05b5bfd` |
| Actual two-parent merge | `769e7d1418c58644bb31586125df45aae774f967` |
| Last product UI commit on #57 | `42cf28539531649c5ca1aaf2e024e0eda49882a8` |

The two input commits are ancestors of the final adaptation. This branch inherits the actual merge and subsequent corrections instead of repeating the merge. [MiniMax receipt](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8142364072) and [independent preflight](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8140990678) record all three content conflicts:

- `GlobalActivityDrawer.tsx`: keep `WorkflowSafety` together with keyboard-focusable labelled scroll region.
- `ProjectContextDialog.tsx`: keep resource-only handoff preview guard plus keyboard access.
- `ProjectGitPanel.tsx`: keep recovery/interruption copy and controls plus keyboard focus.

Three earlier findings have actual fixes in #57: quote nesting capped at 32 with plain-text fallback; focus checker import no longer mutates source; narrow-window activity fixture explicitly declares expected stop/open counts. The final visual branch's native Rust source and Cargo lock are unchanged relative to Kody. Only Mac bundle icon configuration/assets differ in the native subtree. The combination removes an accidentally tracked machine-specific `node_modules` symlink, normalizes trailing blank lines, and makes the native bundle builder use its configured Mac icon. App-only preview packaging does not bundle or authorize a vendor installer. No Provider or safety contract is changed. The three previously approved attribution/provenance documents are copied byte-for-byte from main `50f82bd1e74bf65439113affe60a1a3fbae580b3` (not a main merge); the personal DMG includes them. The notice inventory is partial and does not authorize public distribution.

## Tests and visual evidence

Independent Linux checkout of both input histories and #57: `npm ci --ignore-scripts --no-audit --no-fund` (fresh writable npm cache), `npm run typecheck`, production Vite build (1,830 modules, final bundle `index-zwN0GXd0.js` and `index-CH7eJLx2.css`), frontend **663/663**, desktop configuration **3/3**. The package configuration unit test runs without real Apple APIs. Independent narrow-window browser invocation failed before rendering: the Chromium launcher exists but its executable is absent. Do not count that as a product failure or as a pass. The full frontend and config checks were repeated after whitespace cleanup with identical counts. Native CI for the exact combined candidate must be checked separately; prior Kody CI is not a substitute.

Final-adaptation [native WKWebView screenshots](evidence/meridian-visual/alpha-final-native-home-1440x900-dark.png), [session](evidence/meridian-visual/alpha-final-native-session-1440x900-light.png), [workflow](evidence/meridian-visual/alpha-final-workflow-run-32-nodes-1440x900.png) and [measurements](evidence/meridian-visual/alpha-integration.json) are test-harness evidence from MiniMax, not screenshots of the full installed Tauri window and not live Provider data. The production frontend is built separately and cannot include the harness. True title bar, drag resize, system theme and own-Mac GUI will require Human or an authorized native session.

## DMG and acceptance

The Alpha PR's scoped macOS CI packaging step uses the exact head (tree equality checked against the tested merge ref), full commit history, official locked build inputs, local ad-hoc app signature, ARM64 and mounted-image checks; no release workflow, secrets, or vendor runtime package. GitHub Actions artifact (if successful) contains `Libravion-macOS-arm64.dmg`, `SHA256SUMS.txt`, `RELEASE-NOTES.md`, and native-smoke result. Do not claim an artifact until it exists. Existing approved Codex native package/standalone fixed-version selection remains the dependency route. Signatures are not Developer ID or notarized: do not bypass Gatekeeper. Installation and real runtime admission remain separate.

Human preview sequence: inspect the read-only image first (no personal data or login); if satisfied, backup the current app and personal data, drag app to Applications, eject image, open from Finder. Stop on Gatekeeper rejection. Check homepage/agent picker, separate sessions/history, projects, account/usage status, workbench/terminal and Skill/MCP/workflow views. Verify actual account identity and billing before any real messages; real requests, B2/PTY and Tier1A are not authorized by this combination. Do not restart, resend or migrate a real unresolved turn. Follow the [current readiness matrix](PRODUCT-READINESS.md); only explicitly tested offline functionality is proven.

## Later Kody increments

Keep `integration/alpha-unified-candidate` independent of both original work branches. The Kody incorporation checkpoint is exactly `4a24eaae6e218459596a4a4d55e158e845df6218`. For each new reviewed #55 head, fetch and pin it, verify it descends from the checkpoint, preview `git merge-tree --write-tree <alpha-head> <new-kody-head>`, then merge on the Alpha branch without overwriting whole components. Review semantic overlaps, run focused tests and required native CI, update the checkpoint and rebuild. If history diverges, stop for explicit selection; no force push, no changes to Kody/MiniMax, no #56 integration. Do not merge existing integration or main. This is a repeatable procedure, not an unattended development loop.

## Build 414 native result and one bounded layout correction

[Build 414 native CI](https://github.com/waynewayne893/Libravion/actions/runs/52247388149) completed on ARM64 macOS and Windows. Rust macOS 817 passed / 0 failed / 7 ignored; Windows 489 passed / 0 failed / 3 ignored; release boundary checks succeeded. The app-only artifact archive independently hashed to `38ae9ba9c460a59f4ba43d758b4e8d6676cfafa17519ea5df3f1e852d1246fa0`. DMG size 9,566,703 bytes, SHA-256 `ca0df02b081c6243dcb1b384009804acbe10aabf1da49e936a58d3e1bb3af741`; both manifest entries verified. Image integrity, ARM64, ad-hoc application seal and two mounted-image offline smoke launches passed. However, native fixture status was session 13/13, workflow 4/14. The ten workflow failures had empty element-overflow lists but document width exceeded client width by 14px and a classic 11px scrollbar appeared at the window level. Long content is supposed to scroll in its own pane. Treat this as a layout issue, not as a Provider or safety regression.

The bounded correction anchors and clips the shell itself (not its internal scroll panes), and the native workflow fixture additionally measures actual workspace/rail scroll-to-end and restoration. Existing root-width failure criteria remain unchanged. This is a candidate correction, not a claim that the native symptom is fixed: the rerun must confirm both the original document-overflow check and the added reachability contract. Build 414 is retained as evidence, not the new delivery identity.
