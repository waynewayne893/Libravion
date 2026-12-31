# Changelog

All notable changes to Libravion are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and release versions follow [Semantic Versioning](https://semver.org/).

## [0.2.0] (Build 561) — 2026-12-30 (Stable)

First formal personal-workbench Stable release: [v0.2.0](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0), built from commit `50ddda0ddee72a77efccccec7395ec73d34000ba` (tree `4988c757b8d816c31db967efb3522af67cc32731`) and merged into `main` at `928535b31c3e4f9cf2ee58b48b807e19af81d012`. The [dual-platform CI run 52703196792](https://github.com/waynewayne893/Libravion/actions/runs/52703196792) completed successfully on `macos-26` and `windows-2025`.

### Release and distribution

- Published the current official downloads: the macOS Apple Silicon (ARM64) [`Libravion-macOS-arm64.dmg`](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0/Libravion-macOS-arm64.dmg) and the Windows x64 [`Libravion-0.2.0-windows-x64-portable.zip`](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0/Libravion-0.2.0-windows-x64-portable.zip).
- The macOS DMG contains the `0.2.0` app (Build 561, ARM64), ad-hoc signed but not Apple Developer ID signed or notarized; Gatekeeper and SIP remain required. The Windows ZIP is a portable package without Authenticode signing and requires WebView2. Earlier Preview installers are historical and are not the current Stable download.
- The Release also carries `Libravion.app.tar.gz`, its `.sig`, `latest.json`, `SHA256SUMS.txt`, license/notice files and SBOMs. The macOS updater archive is for existing trusted Stable-channel installations, not first-install distribution.

### Added

- Consolidated the Build 530 reliability/signing baseline, Kody's engineering line, Meridian Atelier UI/UX work, and the verified read-only open-source subset described by the Release.
- Added Markdown/KaTeX reading surfaces, syntax highlighting, diff rendering, native session search, selected project context, and read-only workflow-inspection surfaces listed in the release metadata. These surfaces do not grant autonomous execution.
- Adopted the verbatim **[Apache License, Version 2.0](LICENSE)** and **[NOTICE](NOTICE)** at the repository root (`Copyright 2026 Brant Wayne (waynewayne893) and Libravion Contributors`), with the 653-component SBOM and reconciled third-party notices attached to the Release and bundled in platform artifacts.
- Added the public governance, contribution and build documentation, issue/PR templates and the Apache-2.0 contribution records tracked in [Issue #75](https://github.com/waynewayne893/Libravion/issues/75).

### Fixed

- Remediated major red-team reliability findings: single corrupt-workflow isolation in `Store::open`, strict separation of failed/interrupted/unconfirmed turns from confirmed replies, local stop targeting and late-reply blocking, cross-project moved-session and null-commit evidence rejection, macOS quit contention handling, and Build 440 legacy 9-entry rollback compatibility.

### Security and boundaries

- Kept `Profile::ChatOnly` and `REVIEWED_HUMAN_PTY = false` closed; excluded `portable-pty`, `@xterm/*` and `@codemirror/*` from `0.2.0`.
- `AUTH-B3` remains REJECTED and `AUTH-B4-T1A` remains HOLD. Advanced autonomous orchestration, recursive delegation, unattended large-project execution and cross-device scheduling remain HOLD.
- Universe 2.5D and the Mac Personal update channel are not part of Stable v0.2.0, and unaccepted Multi-Agent capabilities are not claimed as current Stable features.

## [0.2.0-preview.12] (Build 440) — 2026-12-28 (Pre-release)

- Public macOS Apple Silicon pre-release (`ab6aa0d5`) establishing the five-entry personal workbench UI, SQLite v14 ledger, billing guards, and Minisign-verified in-app update archive.

## [0.2.0-preview.4] — 2026-12-21 (Pre-release)

- Public Windows x64 NSIS installer pre-release (WebView2 required; Preview updater channel; Authenticode signing not provided). This historical installer is superseded by the Stable portable ZIP.

## [0.0.1-docs] — 2026-12-14

- Initial public documentation baseline on `main`: architecture master blueprint, v0.2 design preview assets, and Orca acknowledgements.
