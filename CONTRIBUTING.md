# Contributing to Libravion

Thank you for your interest in contributing to Libravion. This document explains how to propose changes, verify them locally, and meet our scope, governance, and licensing standards.

## Scope & Design Principles

Libravion prioritizes **verifiable state, human governance, and fail-closed safety** over unchecked autonomy:

- Do not silently relax production safety gates (`Profile::ChatOnly`, `REVIEWED_HUMAN_PTY`, updater signature verification, or `UNKNOWN` turn interlocks) without an explicit maintainer authorization issue.
- Do not bundle proprietary third-party Agent CLIs, credentials, or unverified binary payloads into the repository.
- Keep documentation honest: never describe experimental or branch-only features as shipped capabilities.
- Follow repository engineering conventions in [AGENTS.md](AGENTS.md) and decision boundaries in [GOVERNANCE.md](GOVERNANCE.md).

## Before You Start

1. Check open [Issues](https://github.com/waynewayne893/Libravion/issues) and active Draft PRs to avoid duplicating ongoing work.
2. For non-trivial changes, open an issue first to confirm scope and acceptance criteria (use `.github/ISSUE_TEMPLATE/engineering-task.md` for governed engineering tasks).
3. Branch from the appropriate base:
   - For documentation and governance changes prior to `0.2.0` convergence, branch from `main`.
   - For desktop application code changes prior to `0.2.0` convergence, coordinate on the active integration branch (once `main` converges to `0.2.0`, branch from `main`).

## Local Verification

Current `main` contains the public documentation baseline. Run the offline verification commands below against a published preview tag (such as `v0.2.0-preview.12`), the `0.2.0` release candidate branch (`integration/final-personal-release`), or `main` once converged — no live paid provider credentials are required:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm run build
npm test
node --test apps/desktop/src-tauri/tests/desktop.test.mjs
cd apps/desktop/src-tauri
cargo test --locked --bin Libravion -- --test-threads=1
```

If your PR adds, upgrades, or removes any npm or Cargo dependency, you must also update [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), `licenses/`, and the CycloneDX SBOM, and run:

```sh
python3 apps/desktop/scripts/generate-sbom.py
python3 apps/desktop/scripts/oss-compliance-check.py
python3 -m unittest apps/desktop/scripts/test-oss-compliance.py
```

## Licensing & Contribution Terms

- **Target repository license (not yet active):** The maintainer (`@waynewayne893`) has selected **Apache License, Version 2.0** as the target license for formal open-source release. Candidate texts are staged under [`docs/open-source/candidates/`](docs/open-source/candidates/README.md) and do not take effect until formally promoted to the repository root `LICENSE`.
- **Inbound = Outbound (effective upon formal `LICENSE` adoption):** By submitting a Pull Request to this repository, you confirm that you have the right to contribute the work and agree that your contribution will be licensed under the repository's primary open-source license (**Apache License, Version 2.0**).
- **Developer Certificate of Origin (DCO) recommended:** Contributors are encouraged to sign off commits (`git commit -s`) to record authorship clearly.
- **AI-assisted contributions:** AI coding tools may be used to assist implementation, testing, or documentation, provided a human contributor reviews, verifies, and takes responsibility for the submitted changes and licensing compliance.

## Security & Pull Request Checklist

- For suspected vulnerabilities, follow [SECURITY.md](SECURITY.md) instead of opening a public issue or PR.
- Complete the checklist in [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md), including exact commit/test evidence and explicit confirmation that no secrets, personal databases, or third-party proprietary assets are included.
