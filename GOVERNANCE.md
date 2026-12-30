# Project Governance

Libravion is currently maintained as a **maintainer-led project** preparing for formal Apache-2.0 open-source release, with explicit human approval gates for high-impact decisions.

## Roles

- **Primary Maintainer (`@waynewayne893`):** Holds final authority over project direction, repository license adoption, release publication, signing keys, security admission gates, brand/trademark stewardship, and merge approvals.
- **Core / Engineering Contributors (e.g., `@kody1126`):** Contribute features, reliability fixes, tests, and code reviews via Pull Requests.
- **Community Contributors:** Report bugs, propose improvements, verify builds, and submit Pull Requests subject to review.
- **AI-Assisted Engineering & Review Agents:** Tools such as Codex, Antigravity (AGY), DeepSeek Harness (DSH), MiniMax Code, and Gemini may assist with research, coding, testing, documentation, and red-team auditing. AI systems are **not** legal authors, maintainers, or decision authorities; every release, merge, and policy decision requires human review and approval.

## Decisions Requiring Explicit Maintainer (Human) Approval

The following actions are never automated and always require explicit Human approval:

1. Activating, promoting, or changing the repository's open-source license or `NOTICE` (Apache-2.0 is selected as the target license; candidate texts are staged under [`docs/open-source/candidates/`](docs/open-source/candidates/README.md) and are not yet active).
2. Merging into `main` or publishing a public GitHub Release / Tag.
3. Invoking signing keys (`mac-preview-signing` environment) or switching production update channels.
4. Admitting new execution privileges (e.g., enabling `ControlledWorkspaceWrite`, `ControlledToolExecution`, or `REVIEWED_HUMAN_PTY`).
5. Modifying repository permissions, branch protection rules, or submitting external program applications.

## Brand & Trademark Stewardship

The original Libravion icons, logos, and design assets are maintainer-confirmed original assets. Under Section 6 of the target Apache License, Version 2.0, open-source code licensing does **not** grant permission to use the "Libravion" name, icons, logos, or brand marks as trademarks or to imply official endorsement. See [`docs/open-source/candidates/NOTICE.candidate`](docs/open-source/candidates/NOTICE.candidate) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Transparency & Evidence Standard

Major architectural changes, security fixes, and release candidates are tracked via fixed Commit SHAs, reproducible test logs, and checksums rather than informal claims.
