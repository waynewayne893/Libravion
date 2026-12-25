# ZCode independent verification evidence: Mac foundation freeze candidate

Third-party verification only. Not Codex review, not Human acceptance.

- Authorization: Issue #36 comment 8069863378, Issue #31 comment 8069862746.
- Delivery verified: AGY receipt 8070087599 (authorization 8069816346).
- Candidate SHA: `c191bea44265433313ee2bbe2c133a92e620b4c1`; code SHA `1653fb409a996f6d5384fbbd1e619ba156789164`.

This branch contains **test tools and sanitised evidence only**. It has its own root commit and shares no history with any product branch. No production file, no credential, no ledger and no state directory is included.

Start with `RECEIPT.md`. It is the text of the receipt comment on Issue #36.

## Layout

| Path | Content |
|---|---|
| `evidence/SHA-MANIFEST.json` | byte count and SHA-256 of every file under `evidence/` |
| `evidence/inputs/` | frozen input list, fixed SHAs, branch inheritance: 171 checks |
| `evidence/candidate/` | candidate structure, merge replay, ancestry, gate files: 139 checks; fetch and reconstruction logs; final remote read-back |
| `evidence/dependencies/` | crate, npm and registry source integrity |
| `evidence/regression/` | step logs with exit codes and times: A isolated clean room (candidate SHA), B developer default environment (code SHA), C build only (code SHA, second checkout location), CTL WS02 base build |
| `evidence/binary/` | Release artifact reproducibility: three variants, section and instruction level comparisons, linker command, captured process environments, strip warning counts per build |
| `evidence/smoke/` | native smoke: process tree, open files, windows, captures, inventories, database check; smoke-A2 is the candidate with captures, smoke-CTL the WS02 base |
| `evidence/boundary/` | boundary token scan and navigation probe output |
| `evidence/tools/` | every script used, and the navigation probe with its lock file |

## Re-running

The tools take paths as arguments and write only into the directories they are given.

1. `verify_inputs.py`, then `verify_candidate.py`, then `verify_deps.py`: read-only checks against a checkout and the remote.
2. `isoenv.sh run_regression.sh <repo> <logs> net <label>` once to fill empty caches, then `offline`: the full regression.
3. `run_build_only.sh <repo> <logs> <label>`: the Release build and its identity.
4. `native_smoke.sh <binary> <run-dir> <out-dir> <windows-tool> <pixel-stats.py> [seconds]`: the smoke test; exit status is non-zero on any isolation violation. `windows.swift` builds the window tool (`swiftc -o windows windows.swift`).
5. `tools/nav-probe`: `cargo run --release --offline --locked`.

`binary-reproducibility.txt` names the environments of the three Release variants and the conditions under which each one appears.

## Sanitisation

Private paths are replaced: the workspace by `<ws>`, the home directory by `$HOME`, the per-user temp directory by `<tmp>`, user and host by `<user>` and `<host>`, the git identity by `<git identity>`. Process listings of the whole machine, build caches and all data roots were removed before publishing. The five PNG files are window captures of the application window only.
