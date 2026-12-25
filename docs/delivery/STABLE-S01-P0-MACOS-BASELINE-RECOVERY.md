# LIBRAVION-STABLE-S01-P0 · macOS Common Development Baseline Recovery

- **Task**: `waynewayne893/Libravion` Issue #37 (`[Stage 01 · P0] macOS common development baseline recovery`)
- **Owner / Executor**: Antigravity Orchestrator (authorized by Human in Issue #37)
- **Branch**: `agy/macos-p0-baseline-recovery` (isolated worktree; no edits to `integration/stable-track-a`, `main`, or MAC-001)
- **State**: **`READY_FOR_INDEPENDENT_REVIEW`**
- **Review**: `pending`
- **Human acceptance**: `pending`
- **Integration**: `NOT_AUTHORIZED` (requires independent review and explicit Human integration approval)

---

## 1. Exact Source Commits & Tree SHAs

| Role | Commit SHA | Tree SHA | `apps/` Subtree SHA |
| --- | --- | --- | --- |
| Input stable baseline (`origin/integration/stable-track-a`) | `95c5a41925644280a6f5ed557c225ca99e4df58d` | — | `acaf3db9870a810049308cf268ff24e5befdcde5` |
| S01-I1 code ancestor (`S_CODE`, `9f03336`) | `9f03336ccc22a48d56df75cbf3e8963a752c9c5e` | `ca3aea91980e14961bd57fae3c190eb64ede8747` | `acaf3db9870a810049308cf268ff24e5befdcde5` |
| Portability checkpoint reference (`task/macos-b0-frozen`) | `752138ed3deec27c29eaae65363beca2fdcaf6d3` | — | matches `S_CODE_P0:apps` (0-byte diff) |
| MAC-001 reference (`minimax/macos-provider-trust-fix-001`, NOT merged) | `3867a8b1b78cd326f5f22d7fb986f5bea973bb0d` | `935460a0483e7c7919fc25810c741fb2ca80ad07` | — |
| `origin/main` (unchanged) | `264eb751261572f1065780100e576ccc5cc116b0` | — | — |
| **Commit 1 (`S_CODE_P0`, isolated portability candidate)** | **`c708c078435cd3c10d9b44152e58fc4e05d5086c`** | `1042a71ef15a50b96862734bb890e99883b804a1` | `f5a16921a1366d74f2d62be9e2f036b50b5e0dfb` |
| **Commit 2 (this evidence report)** | tip of `agy/macos-p0-baseline-recovery` | — | `f5a16921a1366d74f2d62be9e2f036b50b5e0dfb` (0-byte diff vs Commit 1) |

`merge-base(95c5a41925, 752138ed3d) == 9f03336ccc`, and `diff 9f03336..95c5a41` is exclusively `docs/delivery/STABLE-S01-I1-INTEGRATION.md` (+224 lines). Therefore `95c5a41` + the 12 Rust files from `752138e` yields exact byte parity with `752138e:apps/` while preserving `STABLE-S01-I1-INTEGRATION.md`.

---

## 2. Portability Dependency Closure Audit

### 2.1 Included (12 Rust files, 585 insertions / 47 deletions vs `95c5a41`)

All 12 files originate verbatim from `752138ed3deec27c29eaae65363beca2fdcaf6d3` (`git diff --cached 752138e -- apps/` = **0 bytes**):

| File | Status | Change | Ownership / Boundary Notes |
| --- | --- | --- | --- |
| `apps/desktop/src-tauri/src/main.rs` | `M` | +11 | `#[cfg(not(windows))]` module wiring for `dsh_live_unsupported.rs` and `process_host_unsupported.rs`; `Core::db()` workspace veto; non-Windows manages `updates.live.clone()`. |
| `apps/desktop/src-tauri/src/dsh_live_unsupported.rs` | `A` | +129 | Non-Windows fail-closed DSH Live stub: blocks shared workspace if `dsh-live` exists, is a symlink/alias/non-directory, or cannot be verified absent. Never opens SQLite or claims process exit. |
| `apps/desktop/src-tauri/src/process_host_unsupported.rs` | `A` | +90 | Non-Windows fail-closed `ProcessTree` stub. Production `spawn`/`active`/`terminate` always return `Err(Unsupported)`. Loads `process_fixture.rs` only under `#[cfg(test)]`. |
| `apps/desktop/src-tauri/src/process_fixture.rs` | `A` | +133 | Test-only single-process offline Node peer harness (allowlisted inline scripts or `tests/native-preview-peer.mjs` with fixed agent names, cleared env). Cannot prove descendant tree exit. |
| `apps/desktop/src-tauri/src/app_data.rs` | `M` | +57 / -16 | Non-Windows `dsh_live::check_workspace` gates around prepare/legacy-import; `#[cfg(test)] pub(crate) fn fixture_dir` (`/private/tmp` on macOS, `std::env::temp_dir()` elsewhere); non-Windows tests use `archive/dsh-live` for byte-preserving copy tests and assert real `dsh-live` is rejected. |
| `apps/desktop/src-tauri/src/updates.rs` | `M` | +104 / -17 | Non-Windows `live: crate::dsh_live::Host` + `check_workspace()` guard on load/update/snapshot/recovery/staging operations; no-op on Windows. Adds `sqlite_nofollow_rejects_symlinked_ancestor_and_leaf` (`#[cfg(target_os = "macos")]`), `disabled_live_unknown_vetoes_shared_operations_and_recovery` (`#[cfg(not(windows))]`), and `tampered_snapshot_cannot_replace_missing_database`. |
| `apps/desktop/src-tauri/src/native.rs` | `M` | +13 / -1 | Non-Windows `Server::spawn_checked` denies uncontained launch unless `cfg!(test) && fixture`. Adds `uncontained_launch_is_denied_even_in_test_binary`. |
| `apps/desktop/src-tauri/src/agent_adapter/dsh_acp.rs` | `M` | +16 / -3 | **Shared-file hunk isolation (Issue #33 §1.3)**: `#[cfg(all(not(windows), test))] use crate::process_host::Child;`, `NotADirectory` handling in `locate_install_source`, test-only `child.into()`, and `f01_nested_archive_path_walks_past_non_directory_components`. |
| `apps/desktop/src-tauri/src/agent_auth.rs` | `M` | +13 / -3 | `#[cfg(all(test, not(windows)))] use crate::process_host::Child;` and `spawn_login_peer` helper routing Windows to `ProcessTree::spawn` and non-Windows tests to `ProcessTree::spawn_fixture`. |
| `apps/desktop/src-tauri/src/native_preview/mod.rs` | `M` | +10 / -3 | **Shared-file hunk isolation (Issue #33 §1.3)**: `#[cfg(all(test, not(windows)))]` branch calling `ProcessTree::spawn_fixture` only when `is_test_peer`, failing closed otherwise; Windows unchanged. |
| `apps/desktop/src-tauri/src/native_preview/tests.rs` | `M` | +2 / -2 | **Shared-file hunk isolation (Issue #33 §1.3)**: `if cfg!(windows) { "node.exe" } else { "node" }` lookup. |
| `apps/desktop/src-tauri/src/runtime_tests.rs` | `M` | +7 / -2 | **Shared-file hunk isolation (Issue #33 §1.3)**: asserts `process.exit` `treeConfirmed == cfg!(windows)`, enforces `turn.terminated < process.exit` on both platforms, and gates `stop.confirmed` on `cfg!(windows) && terminal`. |

*(Total diff stat vs `95c5a41`: `12 files changed, 585 insertions(+), 47 deletions(-)`.)*

### 2.2 Excluded (Zero unaccepted MAC-001 Provider security work or stale handoff notes)

- Excluded `HANDOFF.md` from `752138e` (contains stale B0 status header; avoids colliding with later tracking records).
- Excluded **all** 24 non-doc files introduced in `752138e..3867a8b` (11,527 insertions / 23 deletions), including:
  - `apps/desktop/src-tauri/src/native/chat/**` (absent)
  - `apps/desktop/src-tauri/src/mac_chat.rs` (absent)
  - `apps/desktop/src-tauri/build.rs` probe cfgs (unchanged from `95c5a41`)
  - `apps/desktop/src-tauri/tests/chat-capture.m`, `chat-desktop.js`, `stdio-fixture.mjs` edits
  - `apps/desktop/src/MacChat.tsx`, `macChat.css`, `main.tsx` edits
  - `docs/engineering/provider-trust-fix-001/**`
- This directly resolves the macOS compile blocker documented in Issue #33 §1.4 without merging MAC-001 (`#32`). Downstream tasks (`#33` WS-02, `#34` WS-03A, `#35` WS-03B, `#36` S01-I2) remain blocked on their own prerequisites and explicit Human authorization.

---

## 3. macOS ARM64 Verification Results (Freshly Executed on `P0-BASELINE-src`)

Toolchain: `aarch64-apple-darwin`, `rustc 1.100.1 (20ddd0171 2026-11-25)`, `cargo 1.100.1 (3acc79c0c 2026-11-05)`, `Node v24.24.0`, `npm 11.21.3`.

| Check | Command | Exit | Result |
| --- | --- | --- | --- |
| Frontend typecheck | `npm run typecheck` | 0 | Pass (`tsc --noEmit`) |
| Frontend tests | `npm test` | 0 | **255 passed / 0 failed / 0 skipped** (2,156.91 ms) |
| Frontend build | `npm run build` | 0 | Pass (Vite v7.3.8, built in 912 ms) |
| Rust check | `cargo check --offline --locked --tests` | 0 | Pass (warnings only) |
| Rust dev build | `cargo build --offline --locked --bin Libravion` | 0 | `Mach-O 64-bit executable arm64` |
| Rust release build | `cargo build --release --offline --locked --bin Libravion` | 0 | `Mach-O 64-bit executable arm64`, sha256 `804c716ab9553ad31927d9356ca2290aeed865012c14ae7fb95a22f9e3bda68a` |
| Rust full regression | `cargo test --offline --locked` | 0 | **325 passed / 0 failed / 3 ignored** (9.97 s) |
| Binary isolation scan (debug + release) | Raw bytes + `nm` scan (15 tokens) | 0 | **0 byte hits, 0 `nm` hits** in both debug and release binaries |
| Diff hygiene | `git diff --cached --check` & parity vs `752138e:apps/` | 0 | 0 whitespace issues; **0-byte** diff vs `752138e:apps/` |

Exact 3 ignored Rust tests (pre-existing, unchanged):
1. `agent_adapter::dsh_acp::tests::actual_windows_install_probe_uses_read_only_asar`
2. `github_mcp::tests::live_github_mcp_list_issues_reads_bound_repository`
3. `github_mcp::tests::live_github_mcp_reads_repository_pull_requests_branches_and_commits`

Binary isolation tokens scanned (all **0 hits** in both `debug/Libravion` and `release/Libravion`): `process_fixture`, `FixtureChild`, `spawn_fixture`, `native::chat`, `mac_chat`, `h1_probe`, `h2_auth_probe`, `h3_probe`, `RECOVERY_PROBE_DONE`, `H1_PROBE_DONE`, `H2_AUTH_DONE`, `--recover`, `--h3-approve`, `--h3-account`, `TREE_EXIT_CONFIRMED`.

---

## 4. Windows Compatibility Static Audit

Verified statically across all 12 files (`WINDOWS_CFG_AUDIT=PASS`):
- `dsh_live_unsupported.rs` is referenced exclusively by `main.rs:14` under `#[cfg(not(windows))]`.
- `process_fixture.rs` is referenced exclusively by `process_host_unsupported.rs:6` under `#[cfg(test)]` (which itself is compiled only under `#[cfg(not(windows))]`).
- Windows continues to compile `process_host.rs`, `dsh_live/mod.rs`, `std::process::Child`, `ProcessTree::spawn`, `std::env::temp_dir()`, `node.exe`, original `dsh-live` legacy migration test paths, `stop.confirmed` tree-exit confirmation, and a no-op `updates::Service::check_workspace()`.

---

## 5. Unresolved Windows Native Validation (Required Before Baseline Adoption)

Installed Rust targets on this host: `aarch64-apple-darwin` only. **No native Windows compilation or test run was performed in this task.** Before adopting `agy/macos-p0-baseline-recovery` as the shared Track A baseline, run on a native Windows host:

```powershell
git rev-parse HEAD
git status --short
npm run typecheck
npm test
npm run build
cargo check --locked --offline --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo build --locked --offline --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo test --locked --offline --manifest-path apps/desktop/src-tauri/Cargo.toml
```

Confirm specifically on Windows:
- `process_host.rs` and `dsh_live/mod.rs` are selected (not `*_unsupported.rs` or `process_fixture.rs`).
- Windows Job Object identity, orphan-in-job, cancellation/stop-proof (`stop.confirmed`), missing-job-accounting, and dual-runtime stop tests pass.
- Windows DSH Live synthetic ledger tests, `app_data` `dsh-live` legacy copy paths, and `updates` recovery/tamper tests pass.
- Windows symlink/reparse-point validation remains covered separately (the added `sqlite_nofollow_rejects_symlinked_ancestor_and_leaf` test is `#[cfg(target_os = "macos")]`).

---

## 6. Historical Plan Recovery Note

Prior conversation notes identify the historical task mapping (`T3` runtime event classification, `T4` status contract/frontend decoupling, `T5` persistence/recovery, `T6` product shell, `T7` final acceptance). **The full text and exact exit criteria of the original Stable Transition Plan v0.2 remain unverified.** This task does **not** replace v0.2 and does **not** authorize WS-02 (`#33`), WS-03A (`#34`), WS-03B (`#35`), or S01-I2 (`#36`) implementation.

---

## 7. Boundaries Observed

- No whole MAC-001 merge; zero edits to MiniMax's active `PROVIDER-H1-src` worktree or `minimax/macos-provider-trust-fix-001` ref.
- No real Provider start, OAuth, model request, Recovery, credential/Keychain access, or write to the real provider ledger.
- No edits to `main`, `integration/stable-track-a`, tags, releases, or PRs.
- No integration merge — waiting for independent review and explicit Human integration approval.
