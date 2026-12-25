# PROVIDER-R2-TIER1A-IMPL-001-TEST-RESULTS.md

- **Task**: `LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Tier 1A Bounded Implementation & Reuse Convergence
- **Authorization**: [Issue #32 comment 8072494775](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8072494775)
- **Prior Base**: `agy/macos-provider-tier1a-decision-001` @ `5ca946c046f84c60e8dea4d47e65453391d9304e`
- **Branch**: `agy/macos-provider-tier1a-impl-001`
- **Code SHA**: `ae1eedc94023183012be0399345a3dd138a259f2`
- **Toolchain / Host**: `rustc 1.100.1 (20ddd0171 2026-11-25)` · `Darwin 27.3.0 arm64` (`xnu-13432.61.2~6/RELEASE_ARM64_T8152`)
- **Mode**: **Synthetic offline tests only.** Zero real `codex` launch, zero model requests, zero OAuth, zero real ledger writes, zero host Keychain reads. **`AUTH-B4-T1A` remains `HOLD`.**

---

## 1. Summary Matrix

| Gate / Suite | Command | Result | Time / Metric |
| --- | --- | --- | --- |
| **Scoped Tier 1A + Containment + Arch + Mac Chat** | `cargo test --offline -- darwin_session tier1a_ b4_probe r2_c1_ r2_arch_ mac_chat` | **`PASS`** | **`39 passed; 0 failed; 0 ignored`** (`2.52s`) |
| **Full Default Rust Regression** | `cargo test --offline` | **`PASS`** | **`509 passed; 0 failed; 3 ignored`** (`114.17s`) |
| **Debug `--cfg b4_tier1a_probe` Build** | `RUSTFLAGS="--cfg b4_tier1a_probe" cargo build --offline` | **`PASS`** | `exit 0` (`3.15s`) |
| **Debug `--cfg b4_tier1a_probe` Tests** | `RUSTFLAGS="--cfg b4_tier1a_probe" cargo test --offline -- b4_probe` | **`PASS`** | **`7 passed; 0 failed; 0 ignored`** (`0.43s`) |
| **Probe Mutual Exclusion (`h1` + `b4`)** | `RUSTFLAGS="--cfg h1_handshake_probe --cfg b4_tier1a_probe" cargo check --offline` | **`PASS`** | **`exit 101`** (`compile_error!`) |
| **Release G-1 (Default Build)** | `cargo build --release --offline` *(temporary placeholder `dist/index.html`, removed before commit; `apps/desktop/src/` `0` bytes diff)* | **`PASS`** | **`11,329,616` B** · SHA-256 `bbab5680fcbd21e6bf54cbad10d6a3b6cbe21b5e0a15302f7772252baa1cbc4a` |
| **Release G-2 (45-Token Forbidden Scan)** | Byte scan on `target/release/Libravion` (34 prior + 11 new Tier 1A/B4 tokens) | **`PASS`** | **`TOKENS_SCANNED=45`, `TOTAL_VIOLATIONS=0`** |
| **Release G-3a (`h1_handshake_probe` Blocked)** | `RUSTFLAGS="--cfg h1_handshake_probe" cargo build --release --offline` | **`PASS`** | **`exit 101`** (`compile_error!`) |
| **Release G-3b (`b4_tier1a_probe` Blocked)** | `RUSTFLAGS="--cfg b4_tier1a_probe" cargo build --release --offline` | **`PASS`** | **`exit 101`** (`compile_error!`) |
| **Frozen Files G-4 Immutability** | `git diff 5ca946c046f84c60e8dea4d47e65453391d9304e -- <15 frozen paths>` | **`PASS`** | **`0` bytes diff** on all 15 frozen paths/dirs |

---

## 2. New Synthetic Tests Covered (Code SHA `ae1eedc9`)

- **`darwin_session.rs` (5 tests)**: `boot_session_uuid` validity, honest non-containment verdicts never emitting `CHAT_ONLY_QUIESCED`/`KNOWN_SET_EXITED`, clean exit → `PgrpConfirmedResidualsUnknown`, stubborn child re-verified `SIGKILL`, and residual group classification → `KnownResidualDetected`.
- **`tier1a_runtime.rs` (2 tests)**: workspace escape & canonical approval digest determinism; `Tier1aLedger` rejection of `chat-only/` domain, `risk_acceptance` version drift, `HOST_LOST` quarantine on reopen, verified-reboot recovery, and `current_product_admission_status() == DisabledPendingAuthB4`.
- **`tier1a_codex.rs` (3 tests)**: `shell_tool=true` + `approval_policy="untrusted"` + dead-key removal (`codex_hooks`, `memory_tool`), isolated `Tier1aCodexHome` + spawn env whitelist + drift rejection, effective config validator rejecting project layer / `hooks=true` / `account/login/start`.
- **`b4_probe.rs` (6 tests)**: full 5-stage synthetic pass with `chat-only/` immutability & exact budgets (`starts=2, gens=2, model_requests=3, approved_workspace_writes=0, declined_sentinel_attempts=1`), Stage 0 unauthenticated abort (`model_requests=0`, `Abort07`), Stage 1 approval bypass sentinel creation (`Abort02`), Stage 1 workspace escape (`Abort03`), Stage 3 real residual detection & Stage 4 restart blocked, and genuine mid-run `chat-only/` mutation (`Abort06ChatOnlyMutated`, `!chat_only_immutable`) + pre-flight mismatch (`Abort01TrustOrConfig`).
- **MiniMax placeholder stubs (2 tests)**: `b4_probe_matrix_placeholder_smoke` and `tier1a_host_contract_placeholder_smoke`.

---

## 3. Notes on Environment & Non-Claims

- Release G-1 used a minimal temporary `apps/desktop/dist/index.html` placeholder solely so `tauri::generate_context!()` could compile without running npm frontend build; `apps/desktop/src/` is **`0` bytes changed** vs `5ca946c0`, and the placeholder directory was removed before committing.
- Per ZCode finding (`#36 8072449006`), Release binary hash depends on build environment (`rustc 1.100.1 (20ddd0171 2026-11-25)`, `Darwin 27.3.0 arm64`, cargo cache location).
- Real `codex 0.179.0` engineering runtime behavior, `AUTH-B4-T1A` execution, Mac `NSOpenPanel`/IPC live wiring, and Stage 01 Personal Mac Stable acceptance remain **`"not measured"` / pending separate authorization**.
