# LIBRAVION-STABLE-S01-WS03A · T5 Persistence, Durability & Recovery Validation (R2 Remediation)

- **Task**: `waynewayne893/Libravion` Issue #34 — `LIBRAVION-STABLE-S01-WS03A` (Stage 01 v0.3-R, T5)
- **Executor**: AGY
- **Authorization**: Stage 01 delegation [Issue #31 comment 8061405821](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8061405821) & parallel dispatch [comment 8062015182](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8062015182)
- **Prior DSH Review**: [`CHANGES_REQUESTED` (comment 8062445631)](https://github.com/waynewayne893/Libravion/issues/34#issuecomment-8062445631) on R1 head `73b03b85cd7d93b6d872a34042c011c0b172d13f` (code `e1c0e26f82e0d2381deabd5a7bcfb228100076ef`)
- **Fixed base**: `0b3921cd94787d9fb70647e4f31efe06e8a96868` (`dsh/stable-s01-ws02-event-state`, Human-accepted at `8062013399`)
- **Branch / isolated worktree**: `agy/stable-s01-ws03a-persistence` in `macos-development/WS03A-src`
- **R2 Code commit**: `1fe29cba0b95a61176e068872570cf1bd6b2eda6` (`fix(persistence): add directory fsync, strict identity validation and fault tests (S01-WS03A R2)`)
- **State**: `READY_FOR_INDEPENDENT_REREVIEW`; independent re-review pending (**AGY will not self-review**); Human acceptance pending; integration `NOT_AUTHORIZED`

---

## 1. DSH Finding Closure Matrix (R1 `8062445631` -> R2 `1fe29cb`)

| Finding | Severity | Remediation Applied | Code & Test Evidence |
| --- | --- | --- | --- |
| **T5-F1** — Directory fsync / rename crash durability missing | High (blocking) | Added `pub(crate) fn sync_parent_dir(path: &Path)` (`#[cfg(unix)]` opens parent directory and calls `sync_all()`; non-Unix documents NTFS journal with native Windows verification still PENDING). Wired `sync_parent_dir` **after** `rename` with error propagation across: `native_preview::persist_book` (via `persist_book_with`), `updates::write_atomic` (via `write_atomic_with`), `updates::create_snapshot` directory rename, `updates` database restore rename, and `dsh_native::DshNativeHost::persist_store` (upgraded from `fs::write` to `File::create` + `write_all` + `file.sync_all()` + `rename` + `sync_parent_dir`). Added `PRAGMA synchronous=FULL;` in `Store::open`. | `native_preview/mod.rs:182-243`; `updates.rs:622-666, 1145-1149, 1439-1444`; `dsh_native.rs:221-244`; `store.rs:87` |
| **T5-F2** — Malformed `completed` outcome identity accepted as wildcard | High (blocking) | Removed empty-string and `None` wildcards in `native_preview::load_book`. Valid `completed` turns now require **non-empty** `runtime_id`, **non-empty** `request_id == turn.request`, and **non-empty** `session_id` with exact match `session.native_session_id.as_deref() == Some(outcome.session_id.as_str())`. Also hardened `pending` (clears `reconciled = false`), contradictory `notSent` (non-null `outcome` or `reconciled == true` downgrades to `unknown` + `reconciled = false`), and unrecognized states (clears `reconciled = false`). | `native_preview/mod.rs:271-306`; `native_preview/tests.rs` (`s-empty-runtime`, `s-empty-req`, `s-empty-sid`, `s-no-native`, `ws03a_pending_reconciled_and_contradictory_notsent_fail_closed`) |
| **T5-F3** — Crash/fault-injection coverage missing | Medium | Added deterministic ordering & fault-injection tests using `persist_book_with` and `write_atomic_with` verifying: exact `write_and_sync -> rename -> dir_sync` order, write/sync fault preserves prior bytes & deletes tmp & skips rename/dir_sync, rename fault preserves prior bytes & deletes tmp & skips dir_sync, dir-sync fault propagates error explicitly, real Unix `sync_parent_dir` succeeds on existing dir & errors on missing dir, and `Store::open` failed v1 migration rolls back without bumping `user_version`. Replaced hardcoded `9u32` in rollback test with `crate::store::WORKSPACE_SCHEMA_VERSION`. | `native_preview/tests.rs:2258-2436`; `updates.rs:2695-2790`; `store.rs:753-786` |

---

## 2. Deliverables & Ownership Inventory (`0b3921c..1fe29cb`)

| Path | Role |
| --- | --- |
| `apps/desktop/src-tauri/src/store.rs` | `PRAGMA synchronous=FULL;`, unconditional `PRAGMA integrity_check` + `pragma_foreign_key_check` before `COMMIT`, 5 tests (v1->v9 migration, corrupt/future/negative schema, FK fail-closed, startup `pending -> unknown`, `synchronous=FULL` & failed migration rollback). |
| `apps/desktop/src-tauri/src/native_preview/mod.rs` | `pub(crate) fn sync_parent_dir`, `persist_book_with` + `persist_book`, strict non-empty identity validation & abnormal-state fail-closed rules in `load_book`. |
| `apps/desktop/src-tauri/src/native_preview/tests.rs` | 5 WS-03A suites covering all T5-F1/F2/F3 cases including empty/null identity fields, pending+reconciled, contradictory notSent+outcome, exact sync/rename/dir-sync ordering, and injected faults. |
| `apps/desktop/src-tauri/src/updates.rs` | `write_atomic_with` + `sync_parent_dir` after rename in `write_atomic`, snapshot publish rename, and DB restore rename; rollback bounds using `WORKSPACE_SCHEMA_VERSION` + `write_atomic_with` fault test. |
| `apps/desktop/src-tauri/src/dsh_native.rs` | Upgraded `DshNativeHost::persist_store` to `File::create` + `write_all` + `file.sync_all()` + `rename` + `sync_parent_dir` (retaining `.with_extension("json.tmp")` for existing collision test). |
| `docs/delivery/STABLE-S01-WS03A-PERSISTENCE.md` | This R2 remediation report and independent re-review request. |

**Unmodified / out-of-scope**: Zero frontend edits; zero SQLite schema version bump (remains `WORKSPACE_SCHEMA_VERSION = 9`); zero new `cfg(windows)` or `cfg!(windows)` branches; zero edits to `native/chat/**`, `mac_chat.rs`, `MacChat.tsx`, `macChat.css`, Provider security gates, or any existing branch/worktree.

---

## 3. Cross-Platform Durability Semantics

- **Unix (macOS arm64 — measured)**: `sync_parent_dir` opens the parent directory and calls `sync_all()` (`fsync`) immediately after `rename`, ensuring the replaced directory entry is durable on crash/power loss. SQLite runs with `PRAGMA synchronous=FULL` (2) and exclusive locking.
- **Windows (NTFS — static audit only, native validation PENDING)**: `#[cfg(not(unix))]` returns `Ok(())` without introducing a `cfg(windows)` branch. Native Windows testing must still verify `preview.json` / `state.json` / snapshot replacement semantics under NTFS sharing rules and crash-consistency expectations.

---

## 4. Verification Evidence (R2, macOS arm64)

Executed on isolated worktree `macos-development/WS03A-src` (`rustc 1.100.1`, `cargo 1.100.1`, Node `v24.24.0`, Vite 7.3.8, macOS arm64):

| Check | Exit | Result |
| --- | --- | --- |
| `npm run typecheck` | 0 | pass |
| `npm test` | 0 | **262 passed / 0 failed / 0 skipped** (2,604.90 ms) |
| `npm run build` | 0 | pass (Vite 7.3.8, built in 1.03 s) |
| `cargo check --offline --locked --tests` | 0 | pass |
| `cargo test --offline --locked` | 0 | **343 passed / 0 failed / 3 ignored** (9.98 s; 331 WS-02 + 8 R1 + 4 R2 tests) |
| `cargo build --offline --locked --bin Libravion` | 0 | pass, `Mach-O 64-bit executable arm64` |
| `cargo build --release --offline --locked --bin Libravion` | 0 | pass, `Mach-O 64-bit executable arm64`; sha256 `6115398546ba92b595e787b3d83b90310306303e1cbed4a24fc635c0f33477e8` |
| 15-token binary isolation scan (`debug` + `release`) | 0 | **0 byte hits, 0 `nm` hits** |
| New `cfg(windows)` / `cfg!(windows)` audit | 0 | **0 new branches** |

Pre-existing ignored tests (unchanged): `agent_adapter::dsh_acp::tests::actual_windows_install_probe_uses_read_only_asar`, `github_mcp::tests::live_github_mcp_list_issues_reads_bound_repository`, `github_mcp::tests::live_github_mcp_reads_repository_pull_requests_branches_and_commits`.

---

## 5. Request for Independent Re-Review

Requesting **DSH** independent re-review of fixed R2 code commit `1fe29cba0b95a61176e068872570cf1bd6b2eda6` (and following docs commit HEAD) against base `0b3921cd94787d9fb70647e4f31efe06e8a96868` and prior findings `8062445631`. **AGY will not self-review.** Native Windows validation remains **PENDING**; real provider ledger untouched; integration remains `NOT_AUTHORIZED`.
