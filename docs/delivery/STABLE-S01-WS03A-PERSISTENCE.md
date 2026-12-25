# LIBRAVION-STABLE-S01-WS03A · T5 Persistence, Durability & Recovery Validation

- **Task**: `waynewayne893/Libravion` Issue #34 — `LIBRAVION-STABLE-S01-WS03A` (Stage 01 v0.3-R, T5)
- **Executor**: AGY
- **Authorization**: Stage 01 accelerated delegation [Issue #31 comment 8061405821](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8061405821); WS-02 T3/T4 independent review PASS & contract freeze candidate [Issue #33 comment 8061574828](https://github.com/waynewayne893/Libravion/issues/33#issuecomment-8061574828)
- **Fixed base**: `0b3921cd94787d9fb70647e4f31efe06e8a96868` (`dsh/stable-s01-ws02-event-state`; controlled Mac baseline `89a630649308649efb13190694925d9b51aae56d`)
- **Branch / isolated worktree**: `agy/stable-s01-ws03a-persistence` in `macos-development/WS03A-src`
- **Code commit**: `e1c0e26f82e0d2381deabd5a7bcfb228100076ef` (`feat(persistence): harden workspace/preview durability and validation (S01-WS03A T5)`)
- **State**: `READY_FOR_INDEPENDENT_REVIEW`; independent review pending (**AGY will not self-review**); Human acceptance pending; integration `NOT_AUTHORIZED`

---

## 1. Deliverables and Ownership Inventory (code commit `e1c0e26`)

| Path | Change |
| --- | --- |
| `apps/desktop/src-tauri/src/store.rs` | Added unconditional `PRAGMA integrity_check` and `pragma_foreign_key_check` before `COMMIT` inside `Store::open` (lines 143-148) so even non-migrated opens fail closed on corruption or foreign-key violations. Added 4 tests (lines 640-752): `ws03a_v1_to_v9_migration_preserves_data_and_integrity`, `ws03a_corrupt_and_future_schema_databases_fail_closed`, `ws03a_foreign_key_violation_fails_closed_on_open`, `ws03a_startup_converts_pending_turns_to_unknown_durably`. |
| `apps/desktop/src-tauri/src/native_preview/mod.rs` | Hardened `persist_book` to write via `File::create` + `write_all` + `sync_all()` before atomic `rename` (lines 182-197). Hardened `load_book` to reject empty/duplicate `turn.request` IDs and downgrade malformed `completed` turns (missing `outcome`, mismatched `outcome.request_id`, or mismatched `outcome.session_id`) to `unknown` with `reconciled = false` (lines 218-253). |
| `apps/desktop/src-tauri/src/native_preview/tests.rs` | Added 3 tests (lines 1907-2129): `ws03a_completed_turn_without_outcome_or_bad_identity_downgrades_and_locks`, `ws03a_load_book_rejects_corrupt_schema_bad_result_and_duplicate_requests`, `ws03a_valid_completed_and_notsent_turns_survive_atomic_roundtrip`. |
| `apps/desktop/src-tauri/src/updates.rs` | Tests-only addition (lines 2669-2693): `ws03a_rollback_schema_and_persistence_gates_enforce_monotonic_bounds` asserting monotonic workspace schema (`9`) and persistence format rollback gates plus `workspace-v1/` snapshot isolation away from Provider paths. |
| `docs/delivery/STABLE-S01-WS03A-PERSISTENCE.md` | This delivery evidence report and independent review request. |

**Unmodified / out-of-scope**: Zero frontend edits; zero SQLite schema/DDL version bumps (remains `WORKSPACE_SCHEMA_VERSION = 9`); zero new `cfg(windows)` or `cfg!(windows)` branches; zero edits to `native/chat/**`, `mac_chat.rs`, `MacChat.tsx`, `macChat.css`, Provider security gates, or any existing branch/worktree.

---

## 2. Persistence & Durability Invariants Enforced

1. **Workspace SQLite fail-closed integrity (`store.rs:143-148`)**:
   - Every `Store::open` now executes `PRAGMA integrity_check` (`== "ok"`) and `SELECT count(*) FROM pragma_foreign_key_check` (`== 0`) before converting `pending` turns to `unknown` and committing.
   - Corrupt bytes, future `user_version` (`999`), negative `user_version` (`-1`), and foreign-key violations fail closed without overwriting the database file.
   - Legacy `v1 -> v9` migration preserves `projects`, `sessions`, `selection`, and `completed` turns while converting in-flight `pending` turns to `unknown`.
2. **Preview state durability & validation (`native_preview/mod.rs:182-253`)**:
   - `persist_book` flushes file contents to stable storage (`sync_all()`) on the `.json.tmp` sibling before renaming into place; write/sync failures delete the temp file and propagate an error without clobbering the prior state.
   - `load_book` rejects empty or duplicate `turn.request` identifiers within a session.
   - Any persisted `completed` turn lacking `outcome` or carrying a non-empty `outcome.request_id` / `outcome.session_id` that mismatches the turn/session downgrades to `unknown` with `reconciled = false` (re-locking fail-closed via WS-02 `PreviewTurnState::locks_session`).
   - Valid `completed` and `notSent` turns survive atomic roundtrip intact.
3. **Rollback monotonic bounds & macOS Provider storage boundary (`updates.rs:2669-2693`)**:
   - `rollback_schema_allowed` rejects any target older than live schema `9`; `rollback_persistence_allowed` rejects any target older than `PERSISTENCE_FORMAT_VERSION`.
   - Read-only alignment boundary verified: workspace update snapshots remain scoped to `workspace-v1/` (containing `workspace.sqlite3`) and never include or reference `chat-only/lease.sqlite3` or `codex-home/`.

---

## 3. Verification Evidence (macOS arm64)

Executed on isolated worktree `macos-development/WS03A-src` (`rustc 1.100.1`, `cargo 1.100.1`, Vite 7.3.8, macOS arm64):

| Check | Exit | Result |
| --- | --- | --- |
| `npm run typecheck` | 0 | pass |
| `npm test` | 0 | **262 passed / 0 failed / 0 skipped** (2,219.57 ms) |
| `npm run build` | 0 | pass (Vite 7.3.8, built in 863 ms; `dist/assets/index-CX00V7GB.css` 96.31 kB, `index-jyWW3FQo.js` 1,458.79 kB) |
| `cargo test --offline --locked` | 0 | **339 passed / 0 failed / 3 ignored** (10.01 s; 331 WS-02 baseline + 8 new WS-03A tests) |
| `cargo build --offline --locked --bin Libravion` | 0 | pass, `Mach-O 64-bit executable arm64` |
| `cargo build --release --offline --locked --bin Libravion` | 0 | pass, `Mach-O 64-bit executable arm64`; sha256 `b4f8c1c5a90dfe8afa7ca2dd3dc1d7d7d3c75546f961e4c1d4d354a6ca433556` |
| 15-token binary isolation scan (`debug` + `release`) | 0 | **0 byte hits, 0 `nm` hits** |
| New `cfg(windows)` / `cfg!(windows)` audit | 0 | **0 new branches** |

Pre-existing ignored tests (unchanged):
- `agent_adapter::dsh_acp::tests::actual_windows_install_probe_uses_read_only_asar`
- `github_mcp::tests::live_github_mcp_list_issues_reads_bound_repository`
- `github_mcp::tests::live_github_mcp_reads_repository_pull_requests_branches_and_commits`

15 scanned isolation tokens: `process_fixture`, `FixtureChild`, `spawn_fixture`, `native::chat`, `mac_chat`, `h1_probe`, `h2_auth_probe`, `h3_probe`, `RECOVERY_PROBE_DONE`, `H1_PROBE_DONE`, `H2_AUTH_DONE`, `--recover`, `--h3-approve`, `--h3-account`, `TREE_EXIT_CONFIRMED`.

Note on test fix between first and second Rust runs: `ws03a_v1_to_v9_migration_preserves_data_and_integrity` initially omitted `UPDATE selection SET project=1, session=1 WHERE id=1;` in its v1 fixture setup (causing `Store::snapshot()` to return no selected session rows); adding that line at `store.rs:659` verified `selection` survival across `v1 -> v9` migration and cleared the full suite to `339/0/3`.

---

## 4. Limitations & Request for Independent Review

1. **Independent review required**: AGY authored this candidate and will not independently review it. Please assign DSH or another non-author reviewer against fixed code commit `e1c0e26f82e0d2381deabd5a7bcfb228100076ef` and base `0b3921cd94787d9fb70647e4f31efe06e8a96868`.
2. **Native Windows validation**: **PENDING** (macOS arm64 host only; `aarch64-apple-darwin` target installed).
3. **Real provider ledger**: Never opened in write mode or modified.
4. **No merge / no acceptance claim**: Integration into `integration/stable-track-a` or `main` remains `NOT_AUTHORIZED` pending independent review and Human acceptance.
