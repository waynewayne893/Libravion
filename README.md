<p align="center">
  <br>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/libravion-mark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/brand/libravion-mark-light.svg">
    <img src="docs/assets/brand/libravion-mark-light.svg" width="88" height="88" alt="Libravion">
  </picture>
</p>

<h1 align="center">Libravion</h1>

<p align="center"><strong>One personal AI workspace, across providers.</strong></p>

<p align="center">
  <em>Your next creation starts here.</em><br>
  你的下一个创造，从这里开始。
</p>

<p align="center">
  <a href="https://github.com/waynewayne893/Libravion/releases">Downloads</a> ·
  <a href="docs/README.md">简体中文</a> ·
  <a href="docs/BUILD-AND-INSTALL.md">Build &amp; Install</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="GOVERNANCE.md">Governance</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="THIRD_PARTY_NOTICES.md">Third-Party Notices</a> ·
  <a href="https://github.com/waynewayne893/Libravion/issues/49">Development status</a> ·
  <a href="docs/architecture/master-blueprint.md">Architecture</a>
</p>

> **Alpha / Preview.** Public desktop previews are available. The full five-agent daily-use experience is still under development. No Stable release has been published.

## What is Libravion?

Libravion is a provider-independent desktop workbench for personal AI-assisted work. Instead of switching between separate agent applications, keep conversations, projects, selected context, local resources and reviews in one workspace while using each provider's supported native interfaces.

It is designed for research and writing, learning, economic and financial modelling, data analysis, business exploration, creative work and software development. A simple question should need only a single conversation. A larger task can bring in another agent to continue or independently review the work, with the user choosing what context to share and when to approve the result.

Libravion is not a model, a subscription reseller or an unrestricted autonomous agent platform. It is an independent client; provider accounts, model availability and billing remain with their respective providers.

## Downloads

| Platform | Latest public preview | Distribution |
| --- | --- | --- |
| macOS (Apple Silicon / ARM64) | [0.2.0-preview.12 · Build 440](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0-preview.12) | Signed [in-app update archive](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0-preview.12/Libravion.app.tar.gz) for existing trusted Mac previews |
| Windows (x64) | [0.2.0-preview.4](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0-preview.4) | [Download Windows installer](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0-preview.4/Libravion_0.2.0-preview.4_x64-setup.exe) (NSIS; WebView2 required) |

**Windows:** run the setup executable and open Libravion. The signed updater uses the Preview channel; Windows Authenticode signing is not provided by this preview.

**macOS:** existing trusted installations can use Settings → Software Update → Check for updates → Update and restart. An actual update from Preview.10 to Preview.12 has been [verified](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8178266440). Preview.12 distributes an updater archive, **not a public first-install DMG**. A first-time installer and Developer ID notarization remain outstanding. Do not bypass Gatekeeper or manually replace an active installation. Intel Mac and Linux are not currently published desktop targets.

See the release pages for checksums, signatures and version-specific constraints. Updaters are designed to verify the package and protect active work; unresolved runtime state can block an update. Recovery and preservation of nonempty histories still need broader live verification. The two platforms do not yet have feature or release parity.

## Workbench preview

The Meridian Atelier interface brings together a conversation composer, projects, activity, accounts and review tools.

<p align="center">
  <img src="https://raw.githubusercontent.com/waynewayne893/Libravion/ab6aa0d5ef16d78880b8f60f3798a8ebc6aa1e5c/docs/delivery/evidence/meridian-visual/alpha-final-native-home-1440x900-dark.png" alt="Libravion's rendered home and conversation composer in the macOS WebKit visual test host" width="100%">
</p>

*Product UI captured from the combined Alpha's WKWebView visual test host with synthetic data. These are screenshots of implemented interface components, not design mockups, live agent executions or screenshots of the installed Build 440.*

<details>
<summary>Project workspace and workflow interface</summary>

<img src="https://raw.githubusercontent.com/waynewayne893/Libravion/ab6aa0d5ef16d78880b8f60f3798a8ebc6aa1e5c/docs/delivery/evidence/meridian-visual/alpha-final-workflow-library-1440x900.png" alt="Project workspace and workflow library rendered in the macOS WebKit test host" width="100%">

*Visual test fixture, not a completed live workflow. [Screenshot provenance](https://github.com/waynewayne893/Libravion/blob/ab6aa0d5ef16d78880b8f60f3798a8ebc6aa1e5c/docs/delivery/evidence/meridian-visual/alpha-integration.json). Installed-app screenshots will be added after a privacy-reviewed product capture.*

</details>

## Agent integrations

There are five product entries in the public Mac preview. Their capabilities differ by provider, platform, login and verified permissions; an installed CLI or visible model catalog is not proof that a conversation can be sent.

| Agent | Current Mac preview evidence |
| --- | --- |
| Codex | Native App Server; account and quota read, model selection and one actual GUI conversation validated in Build 440. Broader multi-turn, reconnect and recovery validation continues. |
| Antigravity | ACP, official CLI discovery and usage reporting exercised. A controlled native Codex → Antigravity test completed; the installed-app connection attempt failed and left an unresolved runtime state; safe recovery and real GUI handoff remain on hold. |
| DeepSeek Harness | Adapter and account/runtime routes exist. Mac live chat and billing verification remain pending. |
| MiniMax Code | Adapter and local runtime discovery; Mac live chat, account/billing admission and recovery remain pending. |
| Grok Build | One unified product entry backed by the verified legacy `cursor-agent` runtime where supported. Actual authentication remains with that backend; no separate Cursor product entry or independently verified Grok subscription is claimed. Live sending remains gated. |

See the [actual GUI acceptance record](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8179789045) and [product readiness matrix](https://github.com/waynewayne893/Libravion/blob/ab6aa0d5ef16d78880b8f60f3798a8ebc6aa1e5c/docs/delivery/PRODUCT-READINESS.md) for scope and evidence. Earlier provider-specific records reflect their own build and platform. No separate Cursor entry is intended in the current product.

## Capabilities and maturity

| Area | What exists, and what is still being validated |
| --- | --- |
| Conversations & projects | Preview workbench with independent and project sessions, history, search, local persistence and folder binding. Full history restoration and cross-platform parity remain under validation. |
| Agent & account center | Unified provider selection, native discovery, model/effort, account and quota reporting where supported. Native login and entitlement are provider-specific. Unknown values are not treated as available. |
| Activity & execution | Streaming response and execution-event projections, background activity, cancellation and recovery controls. Live reliability across providers is still an acceptance priority. |
| Project resources | Selected project context, local Skill discovery and MCP declarations; scoped Git/GitHub references. Live Skill invocation and arbitrary MCP tool execution are not generally available or validated. |
| Human-led collaboration | Workflow planning, task ownership, explicit context handoff, approvals and evidence views are implemented in the Alpha line. A native two-provider test is evidence for the integration path, not a full GUI acceptance. |
| Engineering tools | Git status/diff, worktree and controlled engineering infrastructure exist in development. General file writes, command execution and Human terminal (PTY) remain restricted; opening a folder is not permission to modify it. |
| Installation & recovery | Public previews with signed updater packages for both platforms, a real Mac in-app update and tested migration/recovery paths. First-install macOS distribution and broader real-device recovery are still pending. |

Libravion aims to keep ordinary conversations straightforward while making consequential operations explicit. It does not imply that every visible control can perform a live action yet.

## Architecture

```mermaid
flowchart TD
    H["User · scope and approval"] --> L["Libravion desktop"]
    L --> C["Conversations and projects"]
    C --> A["Provider adapters · native CLI / App Server / ACP"]
    C --> S["Local workspace · SQLite and selected resources"]
    C --> W["Human-led handoff and review"]
    W --> G["Git / GitHub evidence"]
    G --> H
```

- **Desktop-first:** one native workspace, with local or cloud execution chosen to fit the task. No dedicated Libravion server is required for the initial product.
- **Provider-independent:** use native interfaces and preserve actual capability, account and billing differences rather than introduce a model gateway.
- **Human-led:** share selected context, approve consequential actions, and review outcomes. Unknown results require reconciliation rather than automatic replay.
- **GitHub-first for engineering:** scoped changes, commits, PRs and evidence; everyday chats and personal projects do not require GitHub.

The implementation uses Tauri 2, Rust, React 19, TypeScript, Vite, SQLite/rusqlite and Lucide icons. Native provider protocols include Codex App Server and Agent Client Protocol (ACP); Model Context Protocol (MCP) is used for scoped integration work. Read the [architecture blueprint](docs/architecture/master-blueprint.md), [technology provenance](docs/architecture/technology-provenance.md) and [third-party notices](THIRD_PARTY_NOTICES.md).

## Roadmap

- **Alpha (current):** make the five-entry personal workbench reliable for daily use: native connections, conversations, projects, selected resources, human-led handoff and review, persistence, cancellation, recovery and signed updates. Fix shared reliability issues before expanding scope.
- **Beta (planned):** broaden supported providers and improve the daily-use collaboration and resource experience based on real use.
- **Longer term:** explore richer autonomous coordination, task delegation and distributed execution. These are not current release requirements; the separate [Agent System research](https://github.com/waynewayne893/Libravion/pull/56) is not integrated into the product.
- **Stable:** sustained real-device use, trustworthy installation/update and recovery, and explicit product acceptance. No release date is promised.

### Engineering status (2026-12-29)

The default branch is the public documentation baseline. The latest public Mac build (440) came from [PR #64](https://github.com/waynewayne893/Libravion/pull/64); [native macOS and Windows CI](https://github.com/waynewayne893/Libravion/actions/runs/52454349251) and [signed build](https://github.com/waynewayne893/Libravion/actions/runs/52454312125) passed. [Preview.13 / Build 458](https://github.com/waynewayne893/Libravion/pull/66) is an unpublished candidate.

Active engineering is in [PR #65](https://github.com/waynewayne893/Libravion/pull/65). The current snapshot is [Build 487 / Preview.14](https://github.com/kody1126/Libravion/commit/d8f3e97739aed6a9f29bdf98ada973b628f67e59), an unmerged and unpublished candidate. Builds 470 and 471 remain withdrawn from delivery. [Native macOS and Windows CI](https://github.com/waynewayne893/Libravion/actions/runs/52519388612) and [54 distinct targeted native checks](https://github.com/waynewayne893/Libravion/pull/65#issuecomment-8185579367) passed; they do not establish full product acceptance. [Independent review](https://github.com/waynewayne893/Libravion/pull/65#issuecomment-8187133641) still holds delivery for a workflow result-acceptance defect, trusted signing and Human live acceptance; combined visual validation has since passed in an isolated temporary integration check. [PR #68](https://github.com/waynewayne893/Libravion/pull/68) contributes visual test improvements; the isolated combination of the two fixed candidates passed an independent visual recheck (729 frontend tests, 87 Chromium narrow-window states and 23 native WKWebView states). These are temporary integration checks, not an accepted installation or merged product. Build 487 is not a download recommendation. Follow [Issue #49](https://github.com/waynewayne893/Libravion/issues/49) for current scope and status. CI and synthetic tests do not establish live provider or daily-use acceptance. Current `0.2.0` personal workbench consolidation continues in draft [PR #74](https://github.com/waynewayne893/Libravion/pull/74) (unmerged and unpublished) alongside open-source governance preparation.

<details>
<summary>Historical v0.2 design concept</summary>

These are early mockups, kept for design history rather than used as screenshots of the product.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/preview/workspace-dark.png">
  <img src="docs/assets/preview/workspace-light.png" alt="Historical v0.2 workspace concept (mock data)">
</picture>

[Light concept](docs/assets/preview/workspace-light.png) · [Dark concept](docs/assets/preview/workspace-dark.png)

</details>

## Build from source

The public default branch contains documentation, not the desktop source checkout. To reproduce the published Mac preview, check out its exact release tag:

```sh
git clone --branch v0.2.0-preview.12 https://github.com/waynewayne893/Libravion.git
cd Libravion
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
npm run build
cargo build --release --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
```

Use Node.js 24/npm and Rust, with the native platform toolchain: Apple Silicon and Xcode command-line tools on Mac; MSVC x64, Windows SDK and WebView2 on Windows. For the currently published Windows installer source, check out `v0.2.0-preview.4` instead. See the fixed [desktop build notes](https://github.com/waynewayne893/Libravion/blob/ab6aa0d5ef16d78880b8f60f3798a8ebc6aa1e5c/apps/desktop/README.md) and [native host notes](https://github.com/waynewayne893/Libravion/blob/ab6aa0d5ef16d78880b8f60f3798a8ebc6aa1e5c/apps/desktop/src-tauri/README.md) (the latter includes historical Windows-specific details). Local builds are not signed public updates. Prefer CI's version-specific packaging workflow for distributable artifacts.

## Contributing & license

- Read [CONTRIBUTING.md](CONTRIBUTING.md), [GOVERNANCE.md](GOVERNANCE.md), [CHANGELOG.md](CHANGELOG.md), and [docs/BUILD-AND-INSTALL.md](docs/BUILD-AND-INSTALL.md) before opening a Pull Request.
- Discuss proposals or reproducible issues in [Issues](https://github.com/waynewayne893/Libravion/issues) first; include OS, build/commit, expected and actual behavior, and sanitized evidence.
- Follow [engineering rules](AGENTS.md) and the appropriate [issue template](https://github.com/waynewayne893/Libravion/issues/new/choose) (including the internal [task template](.github/ISSUE_TEMPLATE/engineering-task.md)). Use a focused branch and PR with regression evidence. Do not expose credentials, private histories or personal data.
- Report security concerns privately following [SECURITY.md](SECURITY.md) before public disclosure; do not post exploit details in general issues.
- The repository is publicly visible, but **no repository-wide license is active yet**. Public visibility does not grant open-source redistribution rights. The maintainer (`@waynewayne893`) has selected **Apache License, Version 2.0** as the target license for formal open-source release; the verbatim official candidate text and candidate `NOTICE` are staged for review under [`docs/open-source/candidates/`](docs/open-source/candidates/README.md) and will take effect only after written contributor confirmation ([Issue #75](https://github.com/waynewayne893/Libravion/issues/75)) and explicit maintainer promotion to repository root `LICENSE`.
- Original Libravion icons and brand marks are maintainer-confirmed original assets; trademark and brand use are outside Apache-2.0 (Section 6). Third-party components retain their respective original licenses; see [third-party notices](THIRD_PARTY_NOTICES.md) and [Acknowledgements](ACKNOWLEDGEMENTS.md).

## Acknowledgements

Libravion gratefully acknowledges [Orca](https://github.com/stablyai/orca), developed by Lovecast Inc. and its open-source contributors, for valuable technical references. Original attribution and the bounded Orca-derived parser attribution are recorded in [Acknowledgements](ACKNOWLEDGEMENTS.md) and [Third-party notices](THIRD_PARTY_NOTICES.md).

Thanks to the project contributors, including [@kody1126](https://github.com/kody1126), and the Tauri, Rust, React, SQLite, Lucide/Feather, Codex, ACP and MCP communities. Attribution does not imply vendor endorsement or license clearance.

[中文文档与历史索引](docs/README.md) · [Design archive](docs/design/README.md) · [Engineering handoff](HANDOFF.md) · [Technology provenance](docs/architecture/technology-provenance.md)
