<p align="center">
  <br>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/libravion-mark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/brand/libravion-mark-light.svg">
    <img src="docs/assets/brand/libravion-mark-light.svg" width="88" height="88" alt="Libravion">
  </picture>
</p>

<h1 align="center">Libravion</h1>

<p align="center"><strong>Libravion — Cloud-first infrastructure for human-governed AI collaboration.</strong></p>

<p align="center">
  <a href="docs/README.md">中文文档入口</a> ·
  <a href="docs/design/README.md">Design index</a> ·
  <a href="docs/architecture/master-blueprint.md">Master Blueprint</a> ·
  <a href="HANDOFF.md">Handoff</a>
</p>

## Project Overview

Libravion is a desktop workspace in design for people who work with multiple AI agents.
You could start an independent session for a research question, then bring a coding task
into a project where you decide what agents may change and what evidence to review.

For software engineering, the proposed workflow connects a GitHub issue to a fixed
commit, a proposed change, and an independent review. A person decides whether to
accept the result. **The project is in design. There is no released desktop app.**

## Workspace Design Preview

The [v0.2 concept](docs/design/README.md) opens in **Workspace**. The session composer
below shows how you could choose an agent and an environment without linking a project.
An optional **Control Center** would bring project permissions and evidence together.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/preview/workspace-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/preview/workspace-light.png">
  <img src="docs/assets/preview/workspace-light.png" alt="Workspace concept with a session composer and four example agent cards. Design concept · Mock data · Not a released product">
</picture>

**Design concept · Mock data · Not a released product**

[Light preview](docs/assets/preview/workspace-light.png) · [Dark preview](docs/assets/preview/workspace-dark.png)

## Core Principles

- **Cloud-first, local-optional.** Prefer available cloud environments. Allow local work when a task needs local files or tools.
- **GitHub-first for engineering.** Keep tasks, changes, and evidence on GitHub. Leave general sessions independent of GitHub.
- **Evidence-first.** Record the input version, the change, the checks, and their limits.
- **Human governance.** People set permissions, approve consequential actions, and make acceptance decisions.
- **Provider independence.** Describe the role, model, and runtime separately. Verify each provider’s capabilities before assigning work.

## System Architecture

The [Master Blueprint](docs/architecture/master-blueprint.md) proposes this workflow for
a governed engineering project. One coordinator manages the authorized scope. The
Harness would track tasks and their evidence through execution and review.

```mermaid
flowchart TD
    S["Optional strategic adviser"] -.-> H["Human sets scope"]
    H --> C["Project coordinator"]
    C --> L["Libravion Harness"]
    L --> W["Agent workers via adapters"]
    W --> G["GitHub changes and evidence"]
    G --> R["Independent review"]
    R --> A["Human acceptance decision"]
```

## Agent Ecosystem

A project could assign roles according to the task and the permissions available.
The [research record](HANDOFF.md) covers only specific experiments.

- **Codex** is a candidate engineering coordinator.
- **Antigravity** is a candidate independent reviewer or standby coordinator.
- **MiniMax** and **DeepSeek Harness** are candidate workers. The historical DeepSeek mock tested a simulated run.

Names in the design and research identify examples. They imply no vendor endorsement,
affiliation, or verified integration.

## Development Status

- **Implemented** — This repository contains [engineering rules](AGENTS.md), a [task template](.github/ISSUE_TEMPLATE/engineering-task.md), and [research records](docs/README.md#wf5-研究与历史).
- **Experimentally Verified** — Earlier supervised Codex and Antigravity trials have [limited acceptance records](HANDOFF.md). The results apply only to those trials.
- **In Design** — Workspace, Control Center, the Harness, and provider adapters.
- **Planned** — Define implementation tasks and acceptance criteria for human approval.
- **Not Yet Verified** — Cross-provider dispatch, session isolation, cancellation, recovery, and unattended operation.

## Roadmap

1. Review the desktop design and resolve open questions in the Master Blueprint.
2. Agree on the scope, permissions, and acceptance checks for each implementation task.
3. Test provider capabilities, isolation, evidence collection, and recovery in bounded trials.
4. Use the results to decide whether to proceed with implementation and deployment.

## Documentation

- [中文项目文档索引 / Chinese documentation](docs/README.md) · [Engineering handoff](HANDOFF.md)
- [Design and brand index](docs/design/README.md) · [Master Blueprint](docs/architecture/master-blueprint.md)
- [WF5-Core architecture](docs/v5/architecture.md) · [WF5-Bridge tracks](docs/v5/tracks.md) · [Shared contract](docs/v5/shared-contract.md)
- [WF5 research and historical records](docs/README.md#wf5-研究与历史) · [V4 archive](docs/history/v4/archive.md) · [V4 frozen decision and evidence](https://github.com/waynewayne893/Libravion/blob/ed637c00109c206803b13dba512c190bf22c820f/README.md#r01-证据索引)

- ## Acknowledgements

Libravion gratefully acknowledges [Orca](https://github.com/stablyai/orca), developed by Lovecast Inc. and its open-source contributors.

Orca's work on native AI agent integration, session management, process isolation, and remote development infrastructure has provided valuable technical references for the development of Libravion.

We deeply appreciate the time, expertise, and effort that the Orca team and its contributors have invested in advancing the open-source AI developer ecosystem.

Libravion is an independently developed project with its own architecture, user experience, and human-governed workflow model. Any reused third-party components will be attributed and distributed in accordance with their respective licenses.

We believe that open-source innovation advances through shared knowledge, transparent attribution, and mutual respect.

## Contributing & License

Please discuss proposed changes in [GitHub Issues](https://github.com/waynewayne893/Libravion/issues)
before starting work. Follow the [engineering rules](AGENTS.md) and [task template](.github/ISSUE_TEMPLATE/engineering-task.md).

No repository license has been specified. Licensing and contribution terms remain open for human review.
