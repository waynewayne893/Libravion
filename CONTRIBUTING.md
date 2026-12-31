# Contributing to Libravion

Thank you for your interest in contributing to Libravion. This document explains how to propose changes, verify them locally, and meet our scope, governance, and licensing standards.

## Scope & Design Principles

Libravion prioritizes **verifiable state, human governance, and fail-closed safety** over unchecked autonomy:

- Do not silently relax production safety gates (`Profile::ChatOnly`, `REVIEWED_HUMAN_PTY`, updater signature verification, or `UNKNOWN` turn interlocks) without an explicit maintainer authorization issue.
- Do not bundle proprietary third-party Agent CLIs, credentials, or unverified binary payloads into the repository.
- Keep documentation honest: never describe experimental, branch-only, or unaccepted capabilities as shipped Stable features.
- Follow repository engineering conventions in [AGENTS.md](AGENTS.md) and decision boundaries in [GOVERNANCE.md](GOVERNANCE.md).

## Before You Start

1. Check open [Issues](https://github.com/waynewayne893/Libravion/issues) and active Draft PRs to avoid duplicating ongoing work.
2. For non-trivial changes, open an issue first to confirm scope and acceptance criteria (use [the engineering task template](.github/ISSUE_TEMPLATE/engineering-task.md) for governed engineering tasks).
3. Branch from **`main`** for documentation, governance, and application changes. `main` now contains the `0.2.0` desktop source converged from the Stable release; earlier Preview and pre-convergence integration branches are historical references, not bases for new work.
4. Keep the branch focused. Do not modify release tags, signing configuration, CI workflows, or dependency files as part of an unrelated documentation change. Do not push directly to `main`, publish releases, or merge your own PR; those remain maintainer-approved actions under [GOVERNANCE.md](GOVERNANCE.md).

## Local Verification

Run these commands from the repository root on current `main` or on the exact `v0.2.0` tag you are testing. Use Node.js 24.x/npm, a stable Rust toolchain and Python 3; no live paid-provider credentials are required:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm run build
npm test
node --test apps/desktop/src-tauri/tests/desktop.test.mjs

(
  cd apps/desktop/src-tauri
  cargo test --locked --bin Libravion -- --test-threads=1
  cargo build --locked --release --bin Libravion
)

cargo fetch --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
python3 -B apps/desktop/scripts/oss-compliance-check.py
python3 -B apps/desktop/scripts/test-oss-compliance.py
python3 -B apps/desktop/scripts/test-alpha-package.py
```

The platform prerequisites, checksum commands, and installation limits are detailed in [docs/BUILD-AND-INSTALL.md](docs/BUILD-AND-INSTALL.md).

If your PR adds, upgrades, or removes any npm or Cargo dependency, you must also update [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), `licenses/`, and the CycloneDX SBOM. Fetch the locked Cargo metadata first, then regenerate and verify:

```sh
cargo fetch --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
python3 -B apps/desktop/scripts/generate-sbom.py
python3 -B apps/desktop/scripts/oss-compliance-check.py
python3 -B apps/desktop/scripts/test-oss-compliance.py
```

## Licensing & Contribution Terms

- **Repository license (Apache-2.0):** Libravion is licensed under the **[Apache License, Version 2.0](LICENSE)** (`Copyright 2026 Brant Wayne (waynewayne893) and Libravion Contributors`; see [NOTICE](NOTICE)).
- **Inbound = Outbound:** By submitting a Pull Request to this repository, you confirm that you have the right to contribute the work and agree that your contribution is licensed under the **Apache License, Version 2.0**.
- **Developer Certificate of Origin (DCO) recommended:** Contributors are encouraged to sign off commits (`git commit -s`) to record authorship clearly.
- **AI-assisted contributions:** AI coding tools may be used to assist implementation, testing, or documentation, provided a human contributor reviews, verifies, and takes responsibility for the submitted changes and licensing compliance. AI systems are not legal authors or decision authorities.
- **Completed historical records:** [@kody1126's own authenticated comment](https://github.com/waynewayne893/Libravion/issues/75#issuecomment-8223549802) licenses their eligible historical contributions under Apache-2.0. The [maintainer's attribution record](https://github.com/waynewayne893/Libravion/issues/75#issuecomment-8216024639) confirms the four generic `Libravion Contributor` commits as maintainer-directed, locally AI-assisted work with Apache-2.0 licensing and no third-party human contributor. See [Acknowledgements](ACKNOWLEDGEMENTS.md) for the preserved contributor attribution.

## Security & Pull Request Checklist

- For suspected vulnerabilities, follow [SECURITY.md](SECURITY.md) instead of opening a public issue or PR.
- Complete the checklist in [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md), including exact commit/test evidence and explicit confirmation that no secrets, personal databases, or third-party proprietary assets are included.
- For public claims, attach the fixed commit/tag, command output, artifact hash or provenance. Label synthetic fixtures, historical mockups and packaged-app captures separately; do not present one as another.
