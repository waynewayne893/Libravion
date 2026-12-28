<p align="center">
  <br>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/libravion-mark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/brand/libravion-mark-light.svg">
    <img src="docs/assets/brand/libravion-mark-light.svg" width="88" height="88" alt="Libravion">
  </picture>
</p>

<h1 align="center">Libravion</h1>

<p align="center"><strong>A desktop workspace for human-governed AI collaboration.</strong></p>

<p align="center">
  <em>Your next creation starts here.</em><br>
  你的下一个创造，从这里开始。
</p>

<p align="center">
  <a href="https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0-preview.4">Windows Preview</a> ·
  <a href="https://github.com/waynewayne893/Libravion/issues/49">Development status</a> ·
  <a href="docs/README.md">中文文档</a> ·
  <a href="docs/design/README.md">Design</a> ·
  <a href="docs/architecture/master-blueprint.md">Architecture</a>
</p>

> **Development status: Alpha / Preview.** Libravion is no longer just a design concept. Desktop builds exist, but the unified macOS and Windows experience is still being validated. There is no stable release yet.

## What is Libravion?

Libravion is a personal AI desktop workbench that brings independent conversations, projects, coding agents, local resources and human-reviewed engineering workflows into one interface.

Start a conversation without a project, or bind a workspace when a task needs local files and Git. Choose an agent and model, follow execution events, review changes and hand off selected context. The goal is to preserve each provider's native capabilities while giving people a consistent way to work across them.

The workbench is built around native provider interfaces, rather than a new model gateway. In governed projects, the workflow ties selected context and scoped permissions to task identity, execution, independent evidence review and human acceptance. The current development candidate implements bounded workflow planning, human approval, local task state and explicit handoff; live cross-provider execution and installed-app acceptance remain to be verified.

Libravion is not a new AI model or a replacement for provider accounts. It is an independent workspace built around their supported interfaces and explicit permissions.

**中文简介：** Libravion 是面向个人日常研发的多 Agent 通用工作台。它将对话、工程项目、Agent 管理、执行活动及人工审批集中在一个桌面客户端中。当前处于 Alpha 阶段，优先完成真实安装、账户接入、核心对话和工程体验，再逐步扩展更多 Agent 与协作能力。

## Downloads & Development Channels

| Channel | Availability |
| --- | --- |
| Windows | [v0.2.0-preview.4](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0-preview.4) public pre-release for testing. Not a stable release. |
| macOS ARM64 (Apple Silicon) | [Build 332 development candidate](https://github.com/waynewayne893/Libravion/pull/55). Local DMG produced and reviewed offline; public macOS distribution, notarization and installed-app acceptance remain pending. |
| Source | [Current integration branch](https://github.com/waynewayne893/Libravion/tree/integration/personal-mvp-s01-s02); [active development PR](https://github.com/waynewayne893/Libravion/pull/55). The default branch provides project documentation. |

Use the [Releases page](https://github.com/waynewayne893/Libravion/releases) for publicly distributed files. A local development build is not a public release or evidence of production readiness.

## Current Workbench

The following summarizes implemented or offline-tested areas of the current development candidate. It does not imply that every feature is available in the published Windows preview or has passed live provider acceptance.

| Area | Development progress |
| --- | --- |
| Conversations & projects | Independent project and general sessions, session organization, search, history and local persistence. |
| Agent & account center | Provider discovery, model and effort selection, identity and quota reporting where supported. Account authorization and live usage still require per-provider validation. |
| Execution & activity | Streaming/event projections, global activity, stop and recovery handling; native live behavior remains to be verified. |
| Engineering workspace | Local folder binding, Git status/diff, worktree and recovery controls. Real engineering writes and terminal execution remain gated. |
| Context & resources | Project context, selected Skill/MCP declarations and read-only GitHub evidence lookup. Live third-party tool execution is not implied. |
| Human-reviewed workflows | Task planning, approvals, explicit handoff, evidence and uncertain-state recovery. True cross-provider execution remains an acceptance milestone. |
| Installation & updates | Windows preview installation/update path; native Apple Silicon candidate, isolated DMG preview and data migration tests. Final installation and signed release/update validation remain pending. |

## Provider Integrations

Libravion keeps provider identity, authentication, billing, model availability and runtime capability separate. A detected executable, visible model list or synthetic protocol test does not establish a usable live connection.

| Provider | Current development scope |
| --- | --- |
| Codex | Primary integration path through the native App Server; account, quota and session controls under validation. |
| Antigravity | ACP adapter and macOS admission work; real connection and usage validation pending. |
| DeepSeek Harness | Native/ACP adapter work; macOS end-to-end acceptance pending. |
| MiniMax Code | Adapter and protocol work; macOS account/runtime acceptance pending. |
| Cursor / Grok Build | Related but distinct runtime identities; discovery and integration work, not a completed live integration. |

Additional providers can be considered after the Alpha foundation is usable. No affiliation or endorsement by these vendors is implied.

## Development Snapshot

**As of 2026-12-28:** the active candidate is [Build 332, `4a24eaa`](https://github.com/kody1126/Libravion/commit/4a24eaae6e218459596a4a4d55e158e845df6218), in [PR #55](https://github.com/waynewayne893/Libravion/pull/55).

- [macOS and Windows native CI](https://github.com/waynewayne893/Libravion/actions/runs/52223330580) passed for the candidate: 570 frontend tests, 817 Mac Rust tests (7 ignored), and 489 Windows Rust tests (3 ignored).
- [Independent incremental review](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8140319831): conditional offline pass. These tests do not establish real sign-in, model requests, billing, or live workflow behavior.
- The [Meridian Atelier visual candidate (#54)](https://github.com/waynewayne893/Libravion/pull/54) is separate. Final integration, conflict resolution and product acceptance remain pending.
- Follow the [product readiness matrix](https://github.com/kody1126/Libravion/blob/4a24eaae6e218459596a4a4d55e158e845df6218/docs/delivery/PRODUCT-READINESS.md) and [Issue #49](https://github.com/waynewayne893/Libravion/issues/49) for the exact scope and remaining verification.

<details>
<summary>Early v0.2 design concept (historical)</summary>

The images below are the original design concept with mock data, not screenshots of Build 332 or a released product.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/preview/workspace-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/preview/workspace-light.png">
  <img src="docs/assets/preview/workspace-light.png" alt="Historical v0.2 workspace design concept with mock agent cards">
</picture>

[Light preview](docs/assets/preview/workspace-light.png) · [Dark preview](docs/assets/preview/workspace-dark.png)

</details>

## Architecture & Principles

Libravion's desktop implementation uses Tauri, Rust, React/TypeScript and SQLite. The workspace separates the UI, provider runtime, local project permissions and evidence. Its engineering workflow is GitHub-first; ordinary conversations do not require GitHub.

```mermaid
flowchart TD
    H["Human · scope and approval"] --> L["Libravion desktop workspace"]
    L --> C["Conversations and projects"]
    C --> A["Provider adapters and native runtimes"]
    C --> W["Human-reviewed engineering workflows"]
    W --> G["GitHub and local Git evidence"]
    G --> R["Independent review"]
    R --> H
```

- **Desktop-first, cloud-first for suitable execution, local-optional.** Keep one desktop workspace while allowing local or cloud execution according to the task.
- **Provider-independent.** Respect native APIs/CLI protocols and verify actual capabilities.
- **GitHub-first engineering.** Track scoped changes, commits, pull requests and review evidence.
- **Human governance.** Permissions, consequential actions and acceptance remain explicit.
- **Evidence-first.** Distinguish implementation, offline tests and real-device acceptance. Unknown execution outcomes are not silently retried.

The [Master Blueprint](docs/architecture/master-blueprint.md) records the broader architecture and design history. The initial product does not require a dedicated Libravion server.

**Technical stack and provenance.** The integrated desktop uses Tauri 2, Rust, React 19, TypeScript, Vite, SQLite/rusqlite and Lucide icons. Native integrations use provider-specific protocols including Codex App Server and ACP; GitHub MCP is a scoped read-only client. These interfaces are not interchangeable account or billing channels. See [Technology provenance](docs/architecture/technology-provenance.md) for the fixed versions, source locations, original workflow lineage and distinction between packages, adapted code, protocols and research. [Third-party notices](THIRD_PARTY_NOTICES.md) records the verified package licenses and unresolved redistribution items.

## Roadmap

| Phase | Focus |
| --- | --- |
| Alpha (current) | Consolidate the existing desktop workbench and visual design; deliver one installable candidate, verify real account connection, conversation, history, execution and recovery on the target machine. |
| Beta (planned) | Expand provider support and improve cross-agent handoff, project tools and day-to-day experience based on actual usage. |
| Stable (future) | Establish reliable installation/update, security, recovery and sustained daily-use evidence before a stable release. |

Feature availability and release dates depend on the corresponding validation results.

## Documentation & Contributing

- [中文项目文档索引 / Chinese documentation](docs/README.md) · [Engineering handoff](HANDOFF.md)
- [Design and brand index](docs/design/README.md) · [Master Blueprint](docs/architecture/master-blueprint.md)
- [Technology provenance](docs/architecture/technology-provenance.md) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Acknowledgements](ACKNOWLEDGEMENTS.md)
- [WF5-Core architecture](docs/v5/architecture.md) · [WF5-Bridge tracks](docs/v5/tracks.md) · [Shared contract](docs/v5/shared-contract.md)
- [WF5 research and historical records](docs/README.md#wf5-研究与历史) · [V4 archive](docs/history/v4/archive.md) · [V4 frozen decision and evidence](https://github.com/waynewayne893/Libravion/blob/ed637c00109c206803b13dba512c190bf22c820f/README.md#r01-证据索引)

Discuss proposed changes in [GitHub Issues](https://github.com/waynewayne893/Libravion/issues) and follow the [engineering rules](AGENTS.md) and [task template](.github/ISSUE_TEMPLATE/engineering-task.md).

No repository-wide license has been specified. Licensing and contribution terms remain open for human review.

## Acknowledgements

Libravion gratefully acknowledges [Orca](https://github.com/stablyai/orca), developed by Lovecast Inc. and its open-source contributors, for valuable technical references. The original acknowledgement and the bounded Orca-derived parser attribution are preserved in [ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Thanks to project contributors, including [@kody1126](https://github.com/kody1126), and to the Tauri, Rust, React, SQLite, Lucide/Feather, Codex, ACP and MCP communities. Libravion is independent; attribution does not imply vendor endorsement, live integration, or a redistribution license.

The separate [Agent System research candidate](https://github.com/waynewayne893/Libravion/pull/56) is not integrated into the product. See the [detailed credits and contributor record](ACKNOWLEDGEMENTS.md).
