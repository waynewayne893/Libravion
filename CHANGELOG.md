# Changelog

All notable changes to Libravion will be documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and release versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Governance & Open-Source Readiness (`docs/open-source-readiness`, draft preparation)
- Staged verbatim official **Apache License, Version 2.0** candidate text and candidate `NOTICE` under [`docs/open-source/candidates/`](docs/open-source/candidates/README.md) (selected by maintainer; **not yet promoted to root `LICENSE` or activated**).
- Added [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), [GOVERNANCE.md](GOVERNANCE.md), [CHANGELOG.md](CHANGELOG.md), [docs/BUILD-AND-INSTALL.md](docs/BUILD-AND-INSTALL.md), PR/Issue templates, and P2 release/convergence templates.
- Reconciled [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) with the `0.2.0` 653-component SBOM inventory while preserving PR #67 README content and existing provenance records.
- Removed unrelated `notes/ai-side-hustle-threads-summary.md` from the governance branch (history sensitivity check found no secrets or PII).
- Opened written Apache-2.0 contribution confirmation tracking in [Issue #75](https://github.com/waynewayne893/Libravion/issues/75).

### `0.2.0` Release Candidate (`integration/final-personal-release`, PR #74 at `94a86ce7`)
> *Status: Draft candidate in verification; not yet merged to `main` or published as a public Release.*

#### Added
- Read-only workflow DAG topology visualization (`@xyflow/react` + `@dagrejs/dagre`) integrated with Libravion's local governance ledger.
- Pure-JS syntax highlighting (`lowlight` + `highlight.js`), React-safe diff viewer (`diff2html`), local session search (`minisearch` with CJK bigram support), bounded ripgrep snapshot search (`grep-*`), `SKILL.md` frontmatter parser (`serde_yaml_ng`), and pure-Rust Git repository discovery (`gix-discover`).
- KaTeX math typesetting (`katex@0.19.4`) with 20 bundled `.woff2` fonts (SIL OFL 1.1) and full license archive bundling across macOS and Windows artifacts.
- CycloneDX SBOM (`docs/open-source/sbom.cdx.json`, 653 locked components) and automated offline OSS compliance checks.
- Hardened macOS preview/stable signing workflow trust chain (`sign-mac-preview.yml`, `verify-mac-signing-input.py`, locked `minisign-verify = 0.3.2`).

#### Fixed
- Remediated major red-team reliability findings: single corrupt workflow isolation in `Store::open`, strict separation of failed/interrupted/unconfirmed turns from confirmed replies, local stop targeting & late-reply blocking, cross-project moved-session & null-commit evidence rejection, macOS quit contention handling, and Build 440 legacy 9-entry rollback compatibility.

#### Security & Boundaries
- Kept `Profile::ChatOnly` and `REVIEWED_HUMAN_PTY = false` closed; excluded `portable-pty`, `@xterm/*`, and `@codemirror/*` from `0.2.0`.

## [0.2.0-preview.12] (Build 440) — 2026-12-28 (Pre-release)

- Public macOS Apple Silicon pre-release (`ab6aa0d5`) establishing the five-entry personal workbench UI, SQLite v14 ledger, billing guards, and Minisign-verified in-app update archive.

## [0.2.0-preview.4] — 2026-12-21 (Pre-release)

- Public Windows x64 NSIS installer pre-release (WebView2 required; Preview updater channel; Authenticode signing not provided).

## [0.0.1-docs] — 2026-12-14

- Initial public documentation baseline on `main`: architecture master blueprint, v0.2 design preview assets, and Orca acknowledgements.
