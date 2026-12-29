# Acknowledgements

Libravion is an independently developed, desktop-first personal AI workbench. We are grateful to the people and open-source communities whose tools, specifications and research have made this work possible.

This page recognizes contributions and technical influence. It is **not** a list of integrated services, a grant of license, or a claim of vendor endorsement. For the precise source and license boundaries see [Third-party notices](THIRD_PARTY_NOTICES.md) and [Technology provenance](docs/architecture/technology-provenance.md).

## Project contributors

- **[@waynewayne893](https://github.com/waynewayne893)** — project maintainer, product direction, original workflow and governance design, brand and acceptance decisions. See the [V4 archive](docs/history/v4/archive.md), [V5 shared contract](docs/v5/shared-contract.md) and [public project baseline](https://github.com/waynewayne893/Libravion/pull/6).
- **[@kody1126](https://github.com/kody1126)** — engineering contributor, credited by the actual PR authorship. Contributions include [session search](https://github.com/waynewayne893/Libravion/pull/41), [platform input and IME protection](https://github.com/waynewayne893/Libravion/pull/42), [execution event projection](https://github.com/waynewayne893/Libravion/pull/43), [activity model](https://github.com/waynewayne893/Libravion/pull/44), [project and account workbench](https://github.com/waynewayne893/Libravion/pull/45), [account boundaries](https://github.com/waynewayne893/Libravion/pull/46), [conversation integration](https://github.com/waynewayne893/Libravion/pull/47), [Stage 02 integration](https://github.com/waynewayne893/Libravion/pull/48), [macOS candidate](https://github.com/waynewayne893/Libravion/pull/52) and the current [Build 332 development work](https://github.com/waynewayne893/Libravion/pull/55).
- Other public commit contributors and reviewers: see the [public delivery issue](https://github.com/waynewayne893/Libravion/issues/49) and the fixed PR/issue receipts. Git author labels and agent names are not proof of distinct human identities.

### AI-assisted engineering contributions

The project also recognizes the assistance of Codex, Antigravity (AGY), DeepSeek Harness (DSH), MiniMax Code, Grok Build, ZCode and Asuka in research, implementation, testing, visual design, integration and independent review. These are execution/review roles recorded in project evidence, **not** vendor employees, maintainers of the upstream projects, or evidence that those products are all integrated into Libravion.

Examples: [continuous delivery work](https://github.com/waynewayne893/Libravion/pull/28), [Stage 01 integration history](https://github.com/waynewayne893/Libravion/issues/32), [MiniMax visual candidate](https://github.com/waynewayne893/Libravion/pull/54) (not integrated), [Codex Agent System research](https://github.com/waynewayne893/Libravion/pull/56) (separate research), and [independent review](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8140990678). This list is not an assignment of authorship or copyright ownership to an AI system.

## Orca

Libravion gratefully acknowledges [Orca](https://github.com/stablyai/orca), developed by Lovecast Inc. and its open-source contributors.

Orca's work on native AI agent integration, session management, process isolation, and remote development infrastructure has provided valuable technical references for the development of Libravion.

The [fixed Orca study](https://github.com/waynewayne893/Libravion/blob/da1391efde98fd44105bcb7fba97370a28dc6e5d/docs/research/orca/ORCA-REUSE-MATRIX.md) examined v1.4.308 at [`793dd75`](https://github.com/stablyai/orca/tree/793dd75aa78902f328be633ec0dff17550b74cb3). The study itself copied no Orca source into Libravion. A subsequent, retained Rust Antigravity quota parser explicitly refers to Orca's parser and adapts the observed response structure: [Libravion implementation](https://github.com/waynewayne893/Libravion/blob/4a24eaae6e218459596a4a4d55e158e845df6218/apps/desktop/src-tauri/src/native_preview/mod.rs#L3773) / [Orca reference](https://github.com/stablyai/orca/blob/793dd75aa78902f328be633ec0dff17550b74cb3/src/main/rate-limits/providers/antigravity/antigravity-usage-response.ts). The parser is test-only/inactive in the current product path. We conservatively retain Orca's original MIT notice in [Third-party notices](THIRD_PARTY_NOTICES.md).

We deeply appreciate the time, expertise, and effort that the Orca team and its contributors have invested in advancing the open-source AI developer ecosystem.

Libravion is an independently developed project with its own architecture, user experience, and human-governed workflow model. Any reused third-party components will be attributed and distributed in accordance with their respective licenses.

We believe that open-source innovation advances through shared knowledge, transparent attribution, and mutual respect.

## Open-source foundations and specifications

- **Tauri, Wry and Tao** (`tauri-apps/tauri`), the Rust ecosystem, **React, TypeScript and Vite**: the native desktop shell, frontend and build tooling. Their actual locked versions are recorded in [Third-party notices](THIRD_PARTY_NOTICES.md).
- **SQLite** (with FTS5) and **rusqlite**: embedded data store, full-text search capability and backup/restore infrastructure.
- **Lucide** and **Feather**: interface icons (ISC / Feather MIT).
- **unified, remark-parse, remark-gfm** (adapted with Libravion math/financial boundary guards), **KaTeX** (with bundled SIL OFL 1.1 fonts), **lowlight** and **highlight.js** (pure-JS token highlighting, BSD-3-Clause): AI conversation rendering.
- **xterm.js** (lazy read-only viewport wrapper), **portable-pty** (from **WezTerm**, geometry/capability probe only), **CodeMirror 6** (lazy editor/viewer), **diff2html** (parser-only wrapped in escaped React rendering) and **ripgrep** (`grep-searcher`, `grep-regex`, `grep-matcher` literal engine inside sandboxed snapshots): terminal, code, diff and source search.
- **React Flow (`@xyflow/react`)** and **dagre** (read-only DAG topology over Libravion's governance ledger), **MiniSearch** (hybrid BM25 + CJK bigram read-only session search), **serde-yaml-ng** (bounded `SKILL.md` frontmatter parser), **gitoxide (`gix-discover`)** (pure-Rust repo discovery), and **tracing** (secret-redacting diagnostics).
- **Agent Client Protocol** (ACP v1 schema adaptation; crate deferred to preserve canonical JSON key order), **Model Context Protocol**, **GitHub CLI (`gh`)** (read-only JSON projection), **GitHub MCP Server**, **OpenAI Codex**, **Google identity** and **openidconnect**: documented protocols and adapters. Use of a protocol is not a claim of vendor endorsement.
- **Microsoft Windows and Apple macOS system APIs**: platform-native lifecycle, file dialogs, WebView and identity mechanisms.

See [docs/open-source/REUSE-MAP.md](docs/open-source/REUSE-MAP.md), [docs/open-source/INTEGRATION-REGISTER.md](docs/open-source/INTEGRATION-REGISTER.md), and [docs/open-source/sbom.cdx.json](docs/open-source/sbom.cdx.json) for the complete asset inventory, modifications, and unadopted candidate evaluations.

## Design and research

The original Libravion mark and historical v0.2 concept belong to the project's design record. The separate [Meridian Atelier work](https://github.com/waynewayne893/Libravion/pull/54) builds on the project design system; it is not yet the combined Alpha. We thank the designers and contributors of the accessibility and interaction references used in that work. System and fallback font names are not an assertion that fonts are bundled.

The [Agent System research](https://github.com/waynewayne893/Libravion/tree/365b6fb7f9c2bf47ffad203d916f708c6f954ca2/research/agent-system) is an independent candidate, not an integrated product dependency. Its own [bibliography](https://github.com/waynewayne893/Libravion/blob/365b6fb7f9c2bf47ffad203d916f708c6f954ca2/research/agent-system/Agent-System-Research.md) credits research on task allocation, routing, multi-agent collaboration, context selection and evaluation. No attribution to a research project implies source inclusion, license clearance, or a live multi-agent result.

## Corrections

If an upstream component, contributor, source reference or applicable license is missing or incorrect, please report it through [Issues](https://github.com/waynewayne893/Libravion/issues). The project will preserve the original notice and record the exact source, version and use. See [the provenance register](docs/architecture/technology-provenance.md) for items pending review.
