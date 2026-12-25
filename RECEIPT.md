# ZCode receipt: independent verification of the Mac foundation freeze candidate

Node: **ZCode** (independent verification). Not Codex review, not Human acceptance.

- Authorization: Issue #36 comment 8069863378, Issue #31 comment 8069862746.
- Delivery verified: AGY receipt 8070087599 (authorization 8069816346), Grok evidence 13c4eeba3e3e2d2db5445f8645a9608e1ac842be.
- Candidate SHA: `c191bea44265433313ee2bbe2c133a92e620b4c1` (`agy/macos-foundation-freeze-001`)
- Code SHA: `1653fb409a996f6d5384fbbd1e619ba156789164` (the candidate is the code SHA plus 4 archived evidence files)
- Evidence: branch `qa/zcode-mac-foundation-freeze-001` (evidence only, separate root commit, no production file). Its commit SHA is given in the receipt comment on Issue #36.

## Verdict

**PASS** for the Mac foundation freeze candidate, on the evidence listed below, with four non-blocking findings.
This is not a release authorization and not acceptance. Human acceptance is separate.

## Results

| Area | Method | Result |
|---|---|---|
| Frozen inputs and refs | Remote read-back of every protected and frozen ref, tag, ordered input SHA, ancestry | **171 checks, 0 failed** |
| Candidate structure | 7 merges rebuilt with `git merge-tree --write-tree`, both merge orders, blob provenance, 3-way recomputation of `main.rs`, commit sets, required and excluded ancestors, gate files | **139 checks, 0 failed** |
| Tree parity | Candidate tree compared with my own reconstruction made before delivery | identical, `e4442725380ade87ea29c4d36c0e13961ee5150a` |
| Provider exclusion | 7 unapproved Provider SHAs absent; Provider identifiers only in 9 documentation files | clean |
| Gate files | `tauri.conf.json`, capabilities, CSP, navigation allowlist, Job Object source: byte-identical to their inputs | unchanged |
| Dependencies | SHA-256 of every `.crate` against `Cargo.lock`; installed npm versions against the lock | **495 / 495**; npm 26 installed, 0 problems |
| Dependency sources | Extracted registry sources compared with the `.crate` archives | 495 / 495 trees identical (developer cache: 348 / 348) |
| Regression A | Isolated clean-room: candidate SHA, empty caches filled once, then offline and locked | every step exit 0 |
| Regression B | Developer default environment: code SHA | every step exit 0 |
| `tsc --noEmit` | both runs | 0 errors |
| Node tests | both runs | **278 passed / 0 failed / 0 skipped** |
| Rust tests | both runs | **351 passed / 0 failed / 3 ignored** |
| Front-end build | both runs | exit 0; 4 dist SHA-256 equal to the AGY receipt |
| Windows scripts audit | both runs | **54 checks / 0 failures**, static only |
| `release-check` | both runs | ok, schemaVersion 9, persistenceVersion 1 |
| Perf harness | both runs | `allStatesIdentical: true`, failures `[]`, retained heap 0.672 -> 1.166 MB |
| Working tree | before and after every run | clean |
| Native smoke | unmodified Release binary, `LIBRAVION_GUI_NO_PROVIDER=1`, isolated data root, `env -i` | **0 isolation violations** |
| Window hydration | window captures plus WebKit origin records, against the WS02 base as negative control | candidate hydrated, control blank |
| Boundary tokens | 36 tokens in the binaries and symbol tables (A, B) | **0 hits** |
| Navigation gate | 160 adversarial URLs through the candidate's own `is_entry` | **0 violations** |
| Release artifact hash | Three builds under three documented environments | receipt hash `97b94bb9…` **reproduced**, see finding 1 |

The three ignored Rust tests are `agent_adapter::dsh_acp::tests::actual_windows_install_probe_uses_read_only_asar` and the two `github_mcp::tests::live_github_mcp_*` tests. None was executed.

Perf timings are load-dependent and are not used for the verdict: run A measured 11,600.968 ms frozen against 77.275 ms optimized, run B 5,946.966 ms against 37.683 ms, the AGY receipt 5,435.412 ms against 37.996 ms. Another QA node was building on this host during part of the verification.

## Native smoke, in detail

Binary: the artifact of regression A, SHA-256 `1e33778178269d07346a1ecf757cdb123db59de1dc6b52888a293a7e89ae47c3`, started exactly as built.

- Environment of the process: 8 variables (`HOME`, `CFFIXED_USER_HOME`, `TMPDIR`, `PATH`, `LANG`, `LC_ALL`, `LIBRAVION_DATA_ROOT`, `LIBRAVION_GUI_NO_PROVIDER=1`). `PATH` holds `/usr/bin:/bin:/usr/sbin:/sbin`; no Provider CLI and no Node runtime is reachable on it.
- Alive at 2 s, 7 s and 12 s. Child processes: 0 at every sample. Network sockets: 0 at every sample.
- Open files: 62 at every sample, all under the isolated roots or under system directories. Files outside the isolated roots: 0.
- One window. `SIGTERM` ends the process with status 143. No process survives it. 0 bytes on stdout and stderr.
- Written data stays in the private data root: `updater/state.json`, `webview2-data`, `workspace-v1/workspace.sqlite3` and its journal. Database opened read-only afterwards: integrity ok, user_version 9, 0 foreign key violations, 69 schema objects.
- Hydration: the window capture shows the complete dark interface (white pixel ratio 0.0, 259 to 387 distinct colours, status "not connected"). WebKit recorded one origin, `tauri localhost`, and one local storage key `libravion.theme`.
- Negative control: the WS02 base `0b3921cd` built and launched the same way shows a blank white window (white pixel ratio 0.9992) and 0 WebKit origin entries. Both runs report 0 isolation violations.

## Environment

macOS 27.3.1 (26C91), arm64, rustc 1.100.1 (20ddd0171 2026-11-25), cargo 1.100.1, LLVM 23.1.5, Node v24.24.0, npm 11.21.3, Apple clang 21.0.0 (clang-2100.5.3.3), Command Line Tools only (no Xcode).

Run A used a clean environment (`env -i`) with a private home, temp, npm cache and cargo home; `npm ci` and `cargo fetch --locked` ran once into the empty caches, every later step ran `--offline --locked`. Run B used the developer's default `PATH` and home. Full records: `evidence/regression/*/00-environment.txt`.

## Observed and not verified

Observed on this machine, natively: everything in the table above.

Not verified, and therefore not claimed:

- Native Windows. The 54 checks are static. The native Windows run and the TOCTOU finding in `windows-qa-isolation.ps1` remain Windows release blockers, as recorded by the earlier QA receipts.
- Android, iOS, signing, notarization, the installer, the updater over the network.
- The five-width WKWebView resize. I did not measure it; the AGY receipt reports it.
- Any real Provider, model request, OAuth, ledger or credential path. None was started.

## Findings (none blocks this candidate)

1. **The Release artifact hash depends on the build environment.** The receipt's `97b94bb9b2c364c75c3425997d954f90741306c4b77a912d63e2aadc6b2f1562` is genuine: I rebuilt it once and it equals the AGY receipt and the Grok evidence. Two more deterministic variants exist on the same machine for the same code, 17,066,304 bytes `7fbe020e441e3f491474160d29fe4760801ba6caeb9ab1d87d918a30d98cb13c` and 24,492,280 bytes `1e33778178269d07346a1ecf757cdb123db59de1dc6b52888a293a7e89ae47c3`. The causes are measured and are not in the code:
   - `strip = true` makes rustc run `rust-objcopy --strip-all` after linking and only warn when it fails. The toolchain's copy cannot load on this machine unless `DYLD_FALLBACK_LIBRARY_PATH` names the toolchain library directory, which the rustup proxies add and a clean `env -i` shell does not. A clean-room build therefore produces an unstripped binary and still exits 0 (2 warnings per build).
   - The binary embeds absolute source paths of registry dependencies: 583 strings with the builder's home directory. Their length follows the `CARGO_HOME` location, which is the whole difference between `97b94bb9…` and `7fbe020e…` (36,352 bytes of string data, 33,024 bytes net). Every one of the 51,033 differing instruction words differs in an address or offset immediate only; no opcode or register bit differs.
   - Consequences for the release pipeline: the receipt records no toolchain or environment next to the hash; the hash will differ on any other builder, including a CI runner; a shipped binary discloses the builder's home path. Recording the environment with every artifact hash belongs in the release evidence; remapping the path is a change outside this acceptance. Details: `evidence/binary/binary-reproducibility.txt`.
2. **The AGY smoke has no window capture** ("not captured" in the receipt). The capture and the negative control are supplied here.
3. `TRUSTED_ENTRY_ORIGINS` selects `tauri://localhost` for every non-Windows target, not only macOS. Informational while macOS is the only non-Windows target.
4. The window geometry samples of the smoke vary between samples (another node was using the same desktop). The isolation and hydration results do not depend on them.

## Blockers that remain, outside this candidate

- Windows: native run and the `windows-qa-isolation.ps1` TOCTOU finding.
- Provider admission for the Personal MVP on Issue #32: `AUTH-B3` rejected; `AUTH-B4` and the revised `AUTH-B4-T1A` are on HOLD (AGY decision package #31 8072300686; Grok independent review HOLD #32 8072417379, cross-link #31 8072421004). Stage 01 is not complete.
- Codex review and Human acceptance have not happened.

## Constraints

- No production file was edited. The tree was clean before and after every run. Before publishing, the 23 protected and frozen refs, both tags and the delivered candidate branch read back unchanged (`evidence/candidate/final-remote-readback.txt`).
- No real Provider, model request or OAuth. No ledger mutation: the smoke used a fresh private data root and the database was opened read-only. No credential access. No gate relaxation. No merge, no tag, no release, no Stage 02.
- Network use: `npm ci` and `cargo fetch --locked` into empty caches (run A), read-only `git fetch` from the origin, GitHub API reads, a download of two rustc 1.100.1 source files (the post-link strip step and the tool search path; read, not executed), the push of the evidence branch and these comments.
- The rebuild that reproduces `97b94bb9…` used the developer's cargo registry cache read-only (`--offline --locked`).
- The evidence branch contains tools and sanitised logs only. Private paths are replaced by `$HOME`, `<ws>`, `<tmp>`; no credential, ledger or raw state directory is included.

## Evidence index

- `evidence/inputs/input-verification.json`: 171 checks.
- `evidence/candidate/`: 139 checks, fetch and reconstruction logs.
- `evidence/dependencies/`: crate, npm and registry source integrity.
- `evidence/regression/A|B|C|CTL/`: every step log with exit codes and times. C is a build-only run of the code SHA in a second checkout location; CTL is the WS02 base build used as the negative control.
- `evidence/binary/`: the reproducibility note, section and instruction level comparisons, the linker command, the captured process environments and the per-build strip warning counts.
- `evidence/smoke/`: process tree, open files, windows, captures, inventories and the database check.
- `evidence/boundary/`: token scan and navigation probe output.
- `evidence/tools/`: every script used, including the navigation probe.
- `evidence/SHA-MANIFEST.json`: size and SHA-256 of every evidence file.
