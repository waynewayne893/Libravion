# `main` Convergence & Public Surface Readiness Plan

> **Coordination principle:** Coordinate with final `0.2.0` release integration. Do not merge outdated code into `main` prematurely, and do not disturb active product or UI/UX development branches.

## 1. Current `main` State & Recommended Convergence Order

Current `origin/main` (`65cab69`) includes the refreshed Alpha README (PR #67), technology provenance and third-party acknowledgements (`50f82bd`), and archived redacted planning records (PR #70), but still has two open items before formal open-source release:

1. `main` does not yet contain the `0.2.0` desktop application source code or an active root `LICENSE` / `NOTICE`.
2. Unrelated `notes/ai-side-hustle-threads-summary.md` remained on `main` (staged for removal on `docs/open-source-readiness` without rewriting Git history).

**Recommended convergence sequence (subject to maintainer approval):**

1. **Step 1 (Governance Draft PR — this branch):** Review `docs/open-source-readiness` containing staged verbatim official Apache-2.0 & `NOTICE` candidates, reconciled `README.md` / `THIRD_PARTY_NOTICES.md`, P1 governance docs and templates, P2 templates, and `notes/` cleanup.
2. **Step 2 (Contributor Written Authorization):** Complete `@kody1126`'s written Apache-2.0 reply and the 4-commit `Libravion Contributor` attribution record on [Issue #75](https://github.com/waynewayne893/Libravion/issues/75).
3. **Step 3 (Final `0.2.0` Source Convergence & License Activation):** Once `0.2.0` (`integration/final-personal-release`, [PR #74](https://github.com/waynewayne893/Libravion/pull/74)) passes final CI, compliance checks (including upstream license notices for `objc2-app-kit`, `objc2-foundation`, and `webview2-com`), and Human acceptance:
   - Converge the accepted `0.2.0` source tree and governance documents onto `main`.
   - Promote [`docs/open-source/candidates/LICENSE.APACHE-2.0.candidate`](candidates/LICENSE.APACHE-2.0.candidate) → root `LICENSE` and [`NOTICE.candidate`](candidates/NOTICE.candidate) → root `NOTICE`.
   - Sync `license` metadata in `package.json`, `apps/desktop/package.json`, and `apps/desktop/src-tauri/Cargo.toml` to `"Apache-2.0"`.
   - Tag and publish the verified `v0.2.0` GitHub Release with `SHA256SUMS.txt` and bundled `Notices/`.

## 2. Recommended Repository Metadata (GitHub Settings)

- **Description (<=160 chars):**
  `Desktop-first personal AI workbench for human-governed multi-agent handoff, local project context, and verifiable workflow review (Tauri + Rust + React).`
- **Topics (10):**
  `ai-workbench`, `multi-agent`, `tauri`, `rust`, `react`, `macos`, `developer-tools`, `local-first`, `mcp`, `acp`

## 3. Status Badges (Enable After `main` Convergence & `LICENSE` Activation)

```markdown
[![Personal Desktop CI](https://github.com/waynewayne893/Libravion/actions/workflows/personal-stable.yml/badge.svg?branch=main)](https://github.com/waynewayne893/Libravion/actions/workflows/personal-stable.yml)
[![License](https://img.shields.io/github/license/waynewayne893/Libravion)](LICENSE)
[![Latest Release](https://img.shields.io/github/v/release/waynewayne893/Libravion?include_prereleases)](https://github.com/waynewayne893/Libravion/releases)
```

## 4. Real-App Screenshot Checklist (Before `v0.2.0` Release)

Capture sanitized screenshots from the actual packaged `Libravion.app` using an isolated test workspace (no personal data or credentials):

1. **Workspace home (light & dark):** project context card, session list, and KaTeX / syntax-highlighted rendering.
2. **Explicit handoff preview:** selecting project decisions / Git summary with preview-before-send confirmation.
3. **Read-only workflow DAG topology:** node dependencies and human approval gates.
4. **Agent & account status panel:** transparent local discovery, quota display, and `ChatOnly` boundaries.
5. **Optional 45–60s silent demo clip:** organizing project notes → previewing handoff → switching Agent → inspecting topology.

## 5. Honest Download & Community Feedback Tracking

- **Downloads:** Record only GitHub Releases API `assets[].download_count` snapshots by version; exclude CI internal fetches.
- **Community feedback:** Enable GitHub Discussions (`Q&A`, `Show and tell`, `Feedback`) and tag external human user issues with `community-reported`, kept distinct from internal engineering task tracking (`.github/ISSUE_TEMPLATE/engineering-task.md`).
