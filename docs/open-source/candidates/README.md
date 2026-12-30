# Staged Open-Source License Candidates (Not Yet Active)

> **Status: Review candidates only — no repository-wide license has been activated.**
>
> Placing files in this directory does **not** grant open-source rights to the repository. Until the maintainer (`@waynewayne893`) explicitly approves promotion to the repository root `LICENSE` and `NOTICE`, all rights remain reserved outside third-party components' own licenses.

## Staged Files

| File | Description | Integrity |
| --- | --- | --- |
| [`LICENSE.APACHE-2.0.candidate`](LICENSE.APACHE-2.0.candidate) | Unmodified verbatim official text of the Apache License, Version 2.0 from `https://www.apache.org/licenses/LICENSE-2.0.txt` (202 lines, 11,358 bytes). | SHA-256: `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30` |
| [`NOTICE.candidate`](NOTICE.candidate) | Candidate `NOTICE` file using the confirmed attribution `Brant Wayne (waynewayne893) and Libravion Contributors`, explicit trademark exclusion (Section 6), and third-party boundary notice. | Review candidate |

## Prerequisites Before Promotion to Repository Root

1. **Written contributor confirmation:** Complete written confirmation from `@kody1126` on [Issue #75](https://github.com/waynewayne893/Libravion/issues/75).
2. **Anonymous commit attribution check:** Record actual human authorship/ownership in [Issue #75](https://github.com/waynewayne893/Libravion/issues/75) for the 4 commits authored under `Libravion Contributor <libravion@users.noreply.github.com>` (`f3b0ebc`, `14c1a29`, `b9df179`, `3b072d4`).
3. **Final maintainer promotion approval:** Upon approval during `0.2.0` `main` convergence:
   - Promote `LICENSE.APACHE-2.0.candidate` → `LICENSE`
   - Promote `NOTICE.candidate` → `NOTICE`
   - Synchronize `license` metadata fields in `package.json`, `apps/desktop/package.json`, and `apps/desktop/src-tauri/Cargo.toml` to `"Apache-2.0"`
   - Re-verify `THIRD_PARTY_NOTICES.md`, `licenses/` / `Notices/`, and the release-bound CycloneDX SBOM.
