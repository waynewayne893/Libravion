# Libravion Open-Source Reuse Map (`REUSE-MAP.md`)

> **0.2.0 Release Scope Note**: This map retains the PR #72 evaluation inventory. Libravion 0.2.0 ships only the verified read-only subset (`@xyflow/react@13.1.0`, `@dagrejs/dagre@3.1.5`, `lowlight@3.3.0`, `highlight.js@11.13.0`, `diff2html@3.8.34`, `minisearch@7.3.0`, `grep-searcher`, `grep-regex`, `grep-matcher`, `serde_yaml_ng`, `gix-discover`, `tracing`). `portable-pty`, `@xterm/*`, `@codemirror/*`, and `unified`/`remark-*` are excluded from 0.2.0. The authoritative shipped inventory is [sbom.cdx.json](sbom.cdx.json).

**Baseline commit:** `e3fee04fbad67ad8e272814745d1c64b5c2ea7ec` (PR #69 Build 506+ remediation candidate, untouched).
**Integration branch:** `feat/oss-asset-integration-49` (isolated clone; Kody PR #71 `collab/next-personal-workbench-49` @ `94380979` untouched).
**Principle:** **复用优先，适配其次，必要时自主研发。** Strictly permissive licenses only (`MIT`, `Apache-2.0`, `ISC`, `BSD-2-Clause`, `BSD-3-Clause`, `Zlib`, `Unlicense`, `0BSD`, `CC0-1.0`, `Unicode-3.0`, `SIL OFL 1.1`). Zero `GPL`/`AGPL`/`SSPL`/`LGPL`-only dependencies.

For the complete 10-field per-project register see [INTEGRATION-REGISTER.md](INTEGRATION-REGISTER.md). For machine-readable locked dependencies see [sbom.cdx.json](sbom.cdx.json).

---

## 1. Reuse Matrix Across All 8 Engineering Domains

| Domain | Directly Integrated | Adapted / Wrapped | External Protocol / CLI | Retained Self-Developed Core | Evaluated & Not Adopted |
| --- | --- | --- | --- | --- | --- |
| **1. AI Conversation Workbench** | `react@19.3.1`, `react-dom@19.3.1`, `lucide-react@0.552.0`, `katex@0.19.4` (19 `.woff2` + 1 CSS-inlined `.woff2`) | `unified@11.0.5`, `remark-parse@11.0.0`, `remark-gfm@4.0.1` (`micromark` AST) wrapped with Libravion math/financial guards (`markdownParser.ts`); `lowlight@3.3.0` + `highlight.js@11.13.0` token renderer (`markdownHighlight.ts`) | Provider streaming events projected into unified session state | Financial currency range guards (`$5-$10`, `$5，另一本$6`, `US$100–US$200`), unclosed `$$` heading protection, `MAX_QUOTE_DEPTH = 32`, `http(s)`-only link allowlist, KaTeX `trust: false` / `maxSize: 10` / `maxExpand: 1000` | **Shiki** (`@shikijs/langs` 9.57 MB + `@shikijs/themes` 1.59 MB unpacked before bundling), **Open-WebUI** (Python web app stack, incompatible with desktop-first shell), **OpenCode** / **Cline** (standalone clients, would duplicate/conflict with Libravion governance) |
| **2. Agent Access & Runtime** | `openidconnect@4.0.1`, `reqwest@0.13.5` | `acp_schema.rs` (ACP v1 typed schema adaptation, Apache-2.0, zero `serde_json/preserve_order`); `parse_agy_usage` structure referenced from Orca v1.4.308 (`MIT`, test-only); `native/quota/agy_usage.rs` independently adapts Antigravity usage parsing/discovery from Orca v1.4.308 and CodexBar v0.88.3 (`MIT`, evidence-only; not an admission parser); Codex `0.179.0` feature keys & keyring account alignment | ACP v1 JSON-RPC, MCP `2025-06-18`, OpenAI Codex App Server stdio, Google desktop OAuth/OIDC, Antigravity/DSH/MiniMax/Cursor/Grok Build native CLIs | Provider-independent admission gates, trust identity verification, billing guards, `UNKNOWN` outcome interlock, `AUTH-B3: REJECTED`, `AUTH-B4-T1A: HOLD`, canonical sorted `serde_json::Map` digest invariant | **`agent-client-protocol-schema@1.26.1`** (deferred: unconditionally enables `serde_json/preserve_order`, breaking `r2_b1_scope_digest_stability_and_key_order`), **`rmcp@3.17.1`** (deferred: full async SDK pulls heavy runtime/TLS graph not needed by lean read-only client), **vercel-labs/agent-desktop** (unneeded separate automation stack) |
| **3. Terminal, Editor & Files** | `@xterm/xterm@6.0.0` + `@xterm/addon-fit@0.11.0`, `diff2html@3.8.34` (pure parser), `@codemirror/*` (11 packages) + `@lezer/highlight@1.2.5`, `grep-searcher@0.1.18` + `grep-regex@0.1.15` + `grep-matcher@0.1.10`, `portable-pty@0.9.0` | `TerminalViewport.tsx` (lazy dynamic import + inert `<pre>` fallback), `DiffViewer.tsx` (`diff2html.parse()` -> escaped React unified/split viewer, zero `dangerouslySetInnerHTML`), `CodeEditorView.tsx` (lazy dynamic import + fallback), `source_search.rs` (ripgrep fixed-string engine inside sandboxed `tracked_copy` handles), `pty_adapter.rs` (geometry/capability probe keeping `REVIEWED_HUMAN_PTY: false`) | Local `git` CLI | `humanTerminalProtocol.ts` single-owner serial input & exit-fact interlock, macOS POSIX/Windows Job Object process containment, `REVIEWED_HUMAN_PTY: false` gate | **Monaco Editor** (heavy web workers & CSP `unsafe-eval`/`blob:` conflicts), **WezTerm GUI** (full terminal app; only `portable-pty` crate reused) |
| **4. Workflow Visualization & Multi-Agent** | `@xyflow/react@13.1.0`, `@dagrejs/dagre@3.1.5` | `TopologyGraph.tsx` (read-only DAG layout projection over `NodeSpec`/`NodeRun` with keyboard fallback chips, toggled cleanly inside `workflow/Run.tsx`) | — | Workflow ledger, SQLite v14 receipts, human acceptance binding, dependency validation, global interlock, scope-drift invalidation | **AutoGen** & **LangGraph** (external Python/JS orchestration frameworks; would replace Libravion's human-governed ledger & approval chain) |
| **5. Skill, MCP & Context Management** | `serde_yaml_ng@0.10.0` (`skill_frontmatter.rs`), `toml@1.2.3` | Bounded `SKILL.md` frontmatter parser with secret-stripping (`sk-`, `ghp_`, `Bearer`, `api_key=`) and 16 KB cap | Local Skill dirs (`.agents/skills`, `.codex/skills`, etc.), MCP config declarations (`.codex/config.toml`, `.cursor/mcp.json`, etc.), GitHub MCP Server (`2025-06-18`) | Explicit human-previewed project context export/import (`.libravion/CONTEXT.md`), source-bound excerpts, cross-project isolation | **OceanBase PowerContext** (`Apache-2.0`, Python, HTTP/MCP server + Dream background extraction; evaluated below — deferred because desktop-first Alpha forbids extra background Python server) |
| **6. GitHub & Engineering Management** | `gix-discover@0.58.0` (`features = ["sha1"]`, pure-Rust repo discovery) | `github_cli.rs` (read-only `gh` CLI JSON projection parsers for PRs/Issues/Runs; zero writes, zero token reads) | `gh` CLI (`cli/cli`), GitHub remote read-only MCP, local `git` | Project-bound snapshot isolation, diff review stamps, interrupted worktree recovery journal | **`libgit2`** (C library build/OpenSSL/cross-compile burden; `gix-discover` is pure Rust), mutating GitHub Actions/PR write bots |
| **7. Updates, Packaging & Supply Chain** | `tauri-plugin-updater@2.14.1`, `semver@1.0.28`, `minisign-verify@0.3.2` (transitive) | `generate-sbom.py` (deterministic CycloneDX 1.5), `oss-compliance-check.py` (SPDX/register/notice/SBOM/attribution gate), `verify-mac-signing-input.py` | Minisign, macOS `codesign` / `notarytool` | Pinned 15-entry new-install & 9-entry legacy Build 440 rollback bundle verification (`mac_update_bundle.rs`), signing provenance binding | **Sigstore/Cosign**, **SLSA**, **`cargo-about`**, **ORT** (documented as CI-level future upgrades; stdlib Python generators run zero-install offline in both macOS & Windows CI) |
| **8. Desktop Infrastructure** | `tauri@2.13.1`, `@tauri-apps/api@2.13.0`, `wry@0.58.2`, `tao@0.38.0`, `rusqlite@0.37.0` (`bundled` SQLite 3.50.2 w/ FTS5 verified), `minisearch@7.3.0`, `tracing@0.1.44`, `serde@1.0.230`, `serde_json@1.0.157`, `sha2@0.11.3`, `subtle@2.6.1`, `base64@0.21.7`, `httparse@1.10.1`, `url@2.5.9`, `objc2-*`, `security-framework@3.7.0`, `system-configuration@0.8.0`, `windows@0.62.2`, `windows-sys@0.61.2`, `tempfile@3.27.0`, `plist@1.10.5`, `flate2`, `tar`, `libc`, `chrono` | `sessionSearch.ts` (MiniSearch BM25 + CJK bigram + exact/prefix ranking preserving privacy invariants); `diagnostics.rs` (`tracing` + secret redaction + FTS5 smoke test) | OS native WebKit (macOS), WebView2 (Windows), Keychain / Credential APIs | Tauri zero-plugin capability (`permissions: []`), strict CSP (`default-src 'none'`), SQLite migration/backup ownership lock | Extra Tauri JS plugins (`plugin-fs`, `plugin-shell`, `plugin-http`) — rejected because they would violate Libravion's `permissions: []` security invariant |

---

## 2. OceanBase PowerContext Evaluation

Inspected directly via GitHub API (`https://github.com/oceanbase/powercontext`, snapshot 2026-12-29):
- **License:** `Apache-2.0` (permissive, commercially compatible).
- **Primary language / runtime:** `Python` (`uv tool install "powercontext[cli,server]"`, HTTP/MCP/Web Dashboard server).
- **Activity:** Active (`3,102` stars, pushed `2026-12-29T17:03:59Z`, not archived).
- **Strengths:** Scope-isolated durable memory, traceable revisioned handoffs, token reduction (reported 25%–90% in gateway mode), Dream proposal review gates, Codex & Claude Code setup adapters.
- **Decision for Libravion Alpha:** **Not integrated directly (optional external MCP service / future architecture reference).**
  - Libravion Alpha is strictly **Desktop-first** with zero required background Python daemons, zero extra local HTTP servers, and zero unapproved gateway proxying of provider credentials.
  - Libravion retains its local SQLite v14 human-previewed `.libravion/CONTEXT.md` workflow and can connect to an external user-managed PowerContext instance over MCP later if the user explicitly opts in.

---

## 3. Shiki vs. `lowlight` / `highlight.js` Measured Comparison

| Option | License | Unpacked Registry Size | Runtime Model | Selection |
| --- | --- | --- | --- | --- |
| **Shiki** (`@shikijs/core` + `@shikijs/engine-javascript` + `@shikijs/langs` + `@shikijs/themes`) | `MIT` | `78.6 KB + 36.7 KB + 9,568.2 KB + 1,588.4 KB` (**~11.27 MB unpacked**) | Pure JS regex engine available (no WASM), but grammar payloads dominate offline bundle | Not adopted for Alpha (bundle budget) |
| **`lowlight@3.3.0` + `highlight.js@11.13.0`** | `MIT` + `BSD-3-Clause` | `59.6 KB` (`lowlight`) + tree-shaken selective grammars (16 languages) | Synchronous, pure JS, zero WASM, zero `unsafe-eval`, HAST -> React spans | **Adopted** (`markdownHighlight.ts`) |

---

## 4. PR #69 Delivery Priority & Kody PR #71 Overlap / File Conflict Inventory

**PR #69 status (untouched, snapshot 2026-12-29):**
- Fixed commit: `e3fee04fbad67ad8e272814745d1c64b5c2ea7ec` on `integration/personal-alpha-consolidation-49`.
- Contains all 3 Asuka Build 506 blocker remediations: `64f89c4` (legacy 9-entry rollback bundle compatibility), `6bb65c9` (verbatim SFNT Design Science / Khan Academy copyright & Reserved Font Names), and `e3fee04` (hardened signing provenance & real minisign verification).
- Live GitHub CI: `Native desktop on windows-2025` **SUCCESS**, `Native desktop on macos-26` **QUEUED**. Last Asuka audit comment covers Build 506 (`7ac66fa`); post-`e3fee04` independent re-verification remains pending.
- This OSS integration branch (`feat/oss-asset-integration-49`) branches strictly from `e3fee04` in an isolated clone and does **not** modify `consolidation-49` or PR #69.

**Kody PR #71 comparison (`kody1126:collab/next-personal-workbench-49` @ `661bc0f9cb79d3e540326f13630d71e9c93bda9f` vs `e3fee04`):**
- Git divergence vs Build 503 (`27160bf`): **17 commits ahead** (`4` cherry-picks of Build 503→508: `2b7feb5`, `8bc48c2`, `12a0e51`, `a4c1a01`; **`13` unique Kody commits**: `8dd6ba0`, `c4ed22d`, `619befc`, `1ed3727`, `1800c57`, `23e350f`, `9438097`, `7ac02e2`, `266a908`, `cda35e7`, `5168acb`, `073ca24`, `661bc0f`).
- Notable Kody hardenings beyond Build 509: `266a908` binds legacy 9-entry rollback entries in `mac_update_bundle.rs` to full `LEGACY_PUBLIC_KEY_SHA256` (`30f25f24...`); `5168acb` separates continuation/review/fresh analysis in single-use handoffs; `073ca24` imports selected MCP server references atomically without copying config or granting access; `661bc0f` keeps missing GitHub PR `draft` and branch `protected` flags as `Option<bool>` (mirrored in `github_cli.rs` `is_draft: Option<bool>`).
- **0 conflicts with Kody's 13 unique commits** (0 dependency edits in PR #71); the **7 overlapping files** (`THIRD_PARTY_NOTICES.md`, `licenses/RUNTIME-FRONTEND-LICENSES.txt`, `test-alpha-package.py`, `main.rs`, `Markdown.tsx`, `markdownParser.ts`, `markdown.test.mjs`) all originate strictly from Kody's PR #69 cherry-picks.
- Full matrix & 5-phase unified integration plan: [PR71-PR72-CONFLICT-AND-INTEGRATION-PLAN.md](PR71-PR72-CONFLICT-AND-INTEGRATION-PLAN.md). Complete 3-category attributions: [OPEN-SOURCE-ACKNOWLEDGEMENTS-REGISTRY.md](OPEN-SOURCE-ACKNOWLEDGEMENTS-REGISTRY.md).

All Phase 2/3 integrations were added via isolated new modules (`acp_schema.rs`, `pty_adapter.rs`, `skill_frontmatter.rs`, `github_cli.rs`, `diagnostics.rs`, `TopologyGraph.tsx`, `DiffViewer.tsx`, `TerminalViewport.tsx`, `CodeEditorView.tsx`, `markdownHighlight.ts`) or minimal surgical wiring (`Run.tsx`, `HumanTerminal.tsx`, `ProjectGitPanel.tsx`, `Markdown.tsx`, `sessionSearch.ts`, `source_search.rs`).

---

## 5. Before / After Bundle & Test Metrics (macOS ARM64)

| Metric | Baseline (`e3fee04`) | Integrated (`feat/oss-asset-integration-49`) | Delta |
| --- | --- | --- | --- |
| `apps/desktop/dist` total (uncompressed, `minify: false`) | `3,258,255 B` | `6,568,013 B` | `+3,309,758 B` (includes lazy chunks) |
| Main JS (`dist/assets/index-*.js`) raw / gzip | `2,773.47 kB` / `627.07 kB` | `4,214.00 kB` / `983.18 kB` | `+356.11 kB` gzip |
| CSS (`dist/assets/index-*.css`) raw / gzip | `227.10 kB` / `46.80 kB` | `257.47 kB` / `53.45 kB` | `+6.65 kB` gzip |
| Lazy-split terminal chunk (`xterm-*.js`) | — | `334.13 kB` / `84.22 kB` | code-split |
| KaTeX `.woff2` fonts (`.woff` / `.ttf` count) | `19` (`0` / `0`) | `19` (`0` / `0`) | unchanged |
| Locked npm packages (total / flagged copyleft) | `78` / `0` | `209` / `0` | `+131` (0 copyleft) |
| Locked Cargo packages (total / flagged copyleft) | `495` / `0` | `549` / `0` | `+54` (0 copyleft) |
| Frontend tests (`npm test`) | `742/742` | `752/752` | `+10` (0 fail) |
| Desktop CSP/config tests (`desktop.test.mjs`) | `3/3` | `3/3` | unchanged (`permissions: []`) |
