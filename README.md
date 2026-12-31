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
  <a href="#downloads">Downloads</a> ·
  <a href="docs/README.md">简体中文</a> ·
  <a href="docs/BUILD-AND-INSTALL.md">Build &amp; Install</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="GOVERNANCE.md">Governance</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="ACKNOWLEDGEMENTS.md">Acknowledgements</a> ·
  <a href="THIRD_PARTY_NOTICES.md">Third-Party Notices</a> ·
  <a href="LICENSE">License</a> ·
  <a href="https://github.com/waynewayne893/Libravion/issues/49">Development status</a> ·
  <a href="docs/architecture/master-blueprint.md">Architecture</a>
</p>

> **Current Stable — v0.2.0 (Build 561), released 30 December 2026.** The official release is [v0.2.0](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0), built from source commit [`50ddda0d`](https://github.com/waynewayne893/Libravion/commit/50ddda0ddee72a77efccccec7395ec73d34000ba) and merged into `main` by [`928535b3`](https://github.com/waynewayne893/Libravion/commit/928535b31c3e4f9cf2ee58b48b807e19af81d012). Download the **macOS ARM64 DMG** or **Windows x64 portable ZIP** below. `main` now contains the 0.2.0 desktop source and the Apache-2.0 governance materials.

## What is Libravion?

Libravion is a desktop workbench for personal AI-assisted work across providers. It keeps conversations, projects, selected context, local resources and review records in one workspace while using each provider's supported native interfaces.

It is intended for research and writing, learning, economic and financial modelling, data analysis, business exploration, creative work and software development. A simple question can stay in a single conversation; provider accounts, model availability, billing and permissions remain with the respective provider.

Libravion is not a model, a subscription reseller or an unrestricted autonomous agent platform. Stable 0.2.0 establishes the personal-workbench foundation. The advanced capabilities listed under [Stable scope and maturity](#stable-scope-and-maturity) are explicitly outside this release unless stated otherwise.

## Downloads

**Current Stable:** [Libravion v0.2.0 · Build 561](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0).

| Platform | Official Stable artifact | Distribution and caveats |
| --- | --- | --- |
| macOS Apple Silicon (ARM64) | [Libravion-macOS-arm64.dmg](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0/Libravion-macOS-arm64.dmg) | First-install disk image. **Ad-hoc signed only; not Apple Developer ID signed or notarized.** Keep Gatekeeper and SIP enabled. |
| Windows x64 | [Libravion-0.2.0-windows-x64-portable.zip](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0/Libravion-0.2.0-windows-x64-portable.zip) | Portable ZIP; extract it to a new writable folder and run `Libravion.exe`. WebView2 Evergreen Runtime is required. **No Authenticode signature is provided.** |

The release also carries `Libravion.app.tar.gz`, `Libravion.app.tar.gz.sig` and `latest.json` for existing trusted macOS installations on the **Stable** update path. Those updater files are not a first-install DMG. New macOS installations should use the DMG above. Intel Mac and Linux are not published desktop targets for this release.

Verify each downloaded file against [SHA256SUMS.txt](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0/SHA256SUMS.txt) before opening it; the [Build & Install guide](docs/BUILD-AND-INSTALL.md) gives the exact commands and explains the manifest's internal `EXECUTABLE_SHA256` entry. Do not disable Gatekeeper, SIP, SmartScreen or other system protections to work around a signature warning. Do not use third-party mirrors.

Some published packages retain legacy wording such as “Portable Preview” or “local preview” in bundled notes. Their canonical release identity is the `v0.2.0` tag, Build 561, and this Release's assets and checksums; those legacy labels do not define a new Stable channel or artifact type.

## Release identity and public evidence

| Check | Verified record |
| --- | --- |
| Stable release | [v0.2.0](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0), published 30 December 2026; not a draft or pre-release |
| Tag and source | `v0.2.0` resolves to commit [`50ddda0ddee72a77efccccec7395ec73d34000ba`](https://github.com/waynewayne893/Libravion/commit/50ddda0ddee72a77efccccec7395ec73d34000ba), tree `4988c757b8d816c31db967efb3522af67cc32731` |
| Build | **561**; matches the release metadata, the macOS bundle's `CFBundleVersion`, and the history count of the release commit |
| Integration | The release commit is merged into `main` by [`928535b31c3e4f9cf2ee58b48b807e19af81d012`](https://github.com/waynewayne893/Libravion/commit/928535b31c3e4f9cf2ee58b48b807e19af81d012) |
| CI | [Personal desktop run 52703196792](https://github.com/waynewayne893/Libravion/actions/runs/52703196792) completed successfully on both `macos-26` and `windows-2025` |
| License and notices | [Apache License 2.0](LICENSE) and [NOTICE](NOTICE) are attached to the Release and included in the macOS DMG and Windows portable ZIP with the third-party notices |
| Artifact identity | The DMG contains Libravion `0.2.0` (Build 561), ARM64, ad-hoc signed. The Windows ZIP contains `BUILD-MANIFEST.json` with release version `0.2.0`, `sourceCommit` `50ddda0…`, and `distribution: portable` |

The release tag and its published assets are the source of truth for Stable. Later documentation or development commits on `main` do not silently change what was published as `v0.2.0`.

## Stable scope and maturity

Stable 0.2.0 is a personal workbench release, not a claim that every surface, provider or future workflow is generally available. Its published scope includes:

- **Personal workspace:** conversations and projects, local persistence, session search and Markdown/KaTeX reading surfaces, together with selected project context and read-only evidence views.
- **Provider account surface:** locally observed provider installation, sign-in, model, plan and quota information, with actions limited by the permissions actually verified for that provider and platform. No provider CLI, account or credential is bundled.
- **Reviewable output:** code and diff presentation, explicit handoff and review records, and artifact/SBOM transparency for the release itself. A visible review surface is not proof that an action or external connection is enabled.
- **Source and licensing:** the desktop source tree, locked dependencies, reproducible verification commands, Apache-2.0 licensing and bundled third-party notices are public.

**Not part of this Stable release:**

- Advanced autonomous orchestration, recursive delegation, unattended large-project execution and cross-device scheduling remain **HOLD**.
- `AUTH-B3` remains **REJECTED**, `AUTH-B4-T1A` remains **HOLD**, `REVIEWED_HUMAN_PTY` is `false`, and the declared capability permissions remain empty.
- **Universe 2.5D** is a separate development line and is not an implemented or accepted feature of v0.2.0.
- No **Mac Personal** update channel is part of Stable; the macOS download and update path documented here is Stable only.
- Unaccepted **Multi-Agent** capabilities, workflow prototypes and later development-line improvements are not advertised as current Stable functionality.

Provider availability remains conditional on the installed native client, platform, account, entitlement and verified permissions. An advertised product entry is not a promise of a live connection. The Windows portable ZIP's bundled README names Codex, DeepSeek Harness and Antigravity as eligible local clients for that package and states that MiniMax Code and Cursor/Grok Build are not included or production-enabled by that ZIP. Historical Alpha acceptance results do not override this Stable boundary.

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

The diagram describes the product's design direction, not the delivery status of every component.

- **Desktop-first:** one native workspace, with local or cloud execution chosen to fit the task. No dedicated Libravion server is required for the initial product.
- **Provider-independent:** use native interfaces and preserve actual capability, account and billing differences rather than introduce a model gateway.
- **Human-led:** share selected context, approve consequential actions, and review outcomes. Unknown results require reconciliation rather than automatic replay.
- **GitHub-first for engineering:** scoped changes, commits, PRs and evidence; everyday chats and personal projects do not require GitHub.

The implementation uses Tauri 2, Rust, React 19, TypeScript, Vite, SQLite/rusqlite and Lucide icons. Native provider protocols include Codex App Server and Agent Client Protocol (ACP); Model Context Protocol (MCP) is used for scoped integration work. Read the [architecture blueprint](docs/architecture/master-blueprint.md), [technology provenance](docs/architecture/technology-provenance.md) and [third-party notices](THIRD_PARTY_NOTICES.md).

## Build from source

Both the `v0.2.0` tag and the current `main` branch contain the desktop source. To reproduce the Stable source exactly, check out the release tag:

```sh
git clone --branch v0.2.0 https://github.com/waynewayne893/Libravion.git
cd Libravion
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm run build
npm test
cargo build --locked --release --bin Libravion --manifest-path apps/desktop/src-tauri/Cargo.toml
```

Use Node.js 24.x/npm, a stable Rust toolchain and the native platform toolchain: Apple Silicon with Xcode Command Line Tools on macOS, or MSVC x64, Windows SDK and WebView2 on Windows. Local builds are not signed public distributions. See [docs/BUILD-AND-INSTALL.md](docs/BUILD-AND-INSTALL.md) for the full Rust test, compliance, checksum and installation procedure.

## Visual evidence and screenshot provenance

This page no longer presents the earlier Alpha-line WKWebView fixture captures as Stable screenshots. Those files came from a synthetic visual-test host associated with the [Alpha integration evidence](docs/delivery/evidence/meridian-visual/alpha-integration.json) (label `libravion-alpha-final-visual-001`, Build 332, not Build 561), even though later web pages referenced copies of those files at commit `ab6aa0d`. They contain synthetic fixtures and historical implementation states, not a capture of the installed Stable package or proof of live provider execution.

The historical files remain in the repository for provenance review, including the [home fixture](docs/delivery/evidence/meridian-visual/alpha-final-native-home-1440x900-dark.png) and [workflow fixture](docs/delivery/evidence/meridian-visual/alpha-final-workflow-library-1440x900.png). The v0.2 design records under `docs/assets/preview/workspace-*.png` are mockups, not product screenshots. No packaged-app screenshot is claimed here until a privacy-reviewed Stable capture is available.

## Contributing & license

- Read [CONTRIBUTING.md](CONTRIBUTING.md), [GOVERNANCE.md](GOVERNANCE.md), [CHANGELOG.md](CHANGELOG.md), and [docs/BUILD-AND-INSTALL.md](docs/BUILD-AND-INSTALL.md) before opening a Pull Request. Branch from `main`; do not base new work on the retired preview or release-candidate instructions.
- Discuss proposals or reproducible issues in [Issues](https://github.com/waynewayne893/Libravion/issues) first; include OS, build/commit, expected and actual behavior, and sanitized evidence.
- Follow [engineering rules](AGENTS.md) and the appropriate [issue template](https://github.com/waynewayne893/Libravion/issues/new/choose) (including the internal [task template](.github/ISSUE_TEMPLATE/engineering-task.md)). Use a focused branch and PR with regression evidence. Do not expose credentials, private histories or personal data.
- Report security concerns privately following [SECURITY.md](SECURITY.md) before public disclosure; do not post exploit details in general issues.
- Libravion is licensed under the **[Apache License, Version 2.0](LICENSE)** (`Copyright 2026 Brant Wayne (waynewayne893) and Libravion Contributors`; see [NOTICE](NOTICE)).

**Historical contribution records (written and public in [Issue #75](https://github.com/waynewayne893/Libravion/issues/75)):**

- [`@kody1126`'s own confirmation](https://github.com/waynewayne893/Libravion/issues/75#issuecomment-8223549802), posted from their authenticated GitHub account on 30 December 2026, authorizes their contributions to Libravion — for which they have the necessary rights — to be licensed and distributed under Apache-2.0.
- [The maintainer's attribution record](https://github.com/waynewayne893/Libravion/issues/75#issuecomment-8216024639), also dated 30 December 2026, confirms that the four generic `Libravion Contributor` commits [`f3b0ebc`](https://github.com/waynewayne893/Libravion/commit/f3b0ebc2f941434b42ab4c01d8a7e4e998cfd990), [`14c1a29`](https://github.com/waynewayne893/Libravion/commit/14c1a298dda995436fd87c9bf46012ad1caf5cfd), [`b9df179`](https://github.com/waynewayne893/Libravion/commit/b9df17984244661440ef192404bb9733f16d0f37) and [`3b072d4`](https://github.com/waynewayne893/Libravion/commit/3b072d4062d9a00b3b5494138dd8b208f64146e2) were generated by his locally run AI-assisted coding agent under his authorization, pushed through his maintainer account, involve no third-party human contributor, and are licensed under Apache-2.0.

The opening post of Issue #75 is an earlier status snapshot; the links above are the later completed records. See [Acknowledgements](ACKNOWLEDGEMENTS.md) for contributor attribution and [Governance](GOVERNANCE.md) for how these records are handled.

- Original Libravion icons and brand marks are maintainer-confirmed original assets; trademark and brand use are outside Apache-2.0 (Section 6). Third-party components retain their respective original licenses; see [third-party notices](THIRD_PARTY_NOTICES.md) and [Acknowledgements](ACKNOWLEDGEMENTS.md).

## Acknowledgements / 开源致谢

Libravion gratefully acknowledges [Orca](https://github.com/stablyai/orca), developed by Lovecast Inc. and its open-source contributors, for valuable technical references. Original attribution and the bounded Orca-derived parser attribution are recorded in [Acknowledgements](ACKNOWLEDGEMENTS.md) and [Third-party notices](THIRD_PARTY_NOTICES.md).

Thanks to the project contributors, including [@kody1126](https://github.com/kody1126), and the Tauri, Rust, React, SQLite, Lucide/Feather, Codex, ACP and MCP communities. Attribution does not imply vendor endorsement or license clearance.

[中文文档与历史索引](docs/README.md) · [Design archive](docs/design/README.md) · [Technology provenance](docs/architecture/technology-provenance.md) · [Changelog](CHANGELOG.md)
