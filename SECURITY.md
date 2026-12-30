# Security Policy

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub Issues or Pull Requests.**

To report a suspected vulnerability in Libravion:

1. Use **GitHub Private Vulnerability Reporting** on `https://github.com/waynewayne893/Libravion/security/advisories/new` (once enabled by the maintainer), or
2. Contact the project maintainer directly via the public contact method listed on `@waynewayne893`'s GitHub profile.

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
