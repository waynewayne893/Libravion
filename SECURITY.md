# Security Policy

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub Issues or Pull Requests.**

> **GitHub Private Vulnerability Reporting status:** Currently **disabled** on this repository (`enabled: false`). Do not rely on `/security/advisories/new` until enabled by the maintainer.

To report a suspected vulnerability privately today:

1. Contact the maintainer `@waynewayne893` privately via the public contact handle on [`https://github.com/waynewayne893`](https://github.com/waynewayne893) (X/Twitter: [`https://x.com/guo465947`](https://x.com/guo465947)) to establish a private channel before sharing any technical details.
2. If direct messaging is unavailable, open a **content-free** coordination request on [Issues](https://github.com/waynewayne893/Libravion/issues) titled `[Security Contact Request]` containing **no vulnerability details, PoC, logs, or affected code paths**, asking the maintainer to provide a private channel.
3. Once the maintainer enables GitHub Private Vulnerability Reporting, private advisories will be accepted directly through the repository's [Security tab](https://github.com/waynewayne893/Libravion/security).

Please include:
- Affected version / Build number / Commit SHA and OS (macOS ARM64 or Windows x64).
- Minimal reproduction steps or proof-of-concept using isolated/synthetic data.
- Potential impact (e.g., secret leakage, unauthorized command execution, updater bypass, cross-project data leakage).

We aim to acknowledge reports within **5 business days** and coordinate remediation before public disclosure. Libravion is an independent project and does not currently operate a paid bug bounty program.

## Supported Scope & Current Security Posture

- **In scope:** Libravion desktop host (`apps/desktop/src-tauri`), frontend renderer (`apps/desktop/src`), SQLite persistence & migration/recovery, project context & secret redaction (`project_context/safety.rs`), ACP/MCP client boundaries, and the Minisign update verification chain (`mac_update_bundle.rs`, `updates.rs`, `.github/workflows/sign-mac-preview.yml`).
- **Out of scope:** Vulnerabilities inside third-party external CLIs or hosted model providers (OpenAI Codex, Antigravity, DeepSeek Harness, MiniMax Code, Grok Build, GitHub MCP Server) — please report those directly to their respective vendors.
- **Current production boundaries (`0.2.0` candidate):**
  - Live execution is restricted to `Profile::ChatOnly`; autonomous workspace writes and tool execution are disabled.
  - Interactive Human PTY is disabled (`REVIEWED_HUMAN_PTY = false`).
  - macOS builds are currently ad-hoc signed without Apple Developer ID notarization; do **not** bypass macOS Gatekeeper or disable SIP to run untrusted binaries. Always verify published SHA-256 checksums and Minisign update signatures.
