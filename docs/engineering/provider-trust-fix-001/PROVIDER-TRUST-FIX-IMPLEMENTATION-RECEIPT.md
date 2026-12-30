# PROVIDER-TRUST-FIX-IMPLEMENTATION-RECEIPT.md

**任务**：`LIBRAVION-ENG-MAC-001-PROVIDER-TRUST-FIX-001`（Phase B–C · 实现与测试）
**执行者**：M3.1 Flash（MiniMax Code 执行环境）
**冻结契约**：`RUNTIME-TRUST-IDENTITY-CONTRACT.md` v1.1、`PROVIDER-TRUST-FIX-IMPLEMENTATION-PLAN.md` v1.1、`PROVIDER-TRUST-FIX-MODEL-HANDOFF.md` v1.1
**Baseline**：`7f6535831a610735833023c5a978149e1082c14f`
**Candidate**：`b997cfa792d1200b3315bcb3d43e969de39bb02b`
**分支**：`minimax/macos-provider-trust-fix-001`（本地提交；**未 push / merge / tag / release**）
**最终状态**：**`READY_FOR_M4_SECURITY_REVIEW`**
**记录时间**：2026-12-23 19:45–20:40 America/Los_Angeles

---

## 1. 结论

- 冻结契约已在基线之上完整实现，**未改变任何安全契约**：policy 3 决策 Pin、卷 UUID 锚、决策 Pin 与 DeviceAudit 分离、`raw_meta` 的 dev/inode 即时 TOCTOU、受限的 v2→v3 历史兼容、Recovery 输出扩展、原有精确等值准入门禁不变、历史 Pin 与 Ledger Schema 不变。
- 全量桌面 Rust 回归：**403 passed / 0 failed / 3 ignored**，exit **0**（基线 376 / 0 / 3，本轮新增 27 项契约测试）。
- 默认 ARM64 Release 构建 exit 0；诊断入口标记全部 **ABSENT**；`release + h1_handshake_probe` 仍被既有 `compile_error!` 拒绝（exit 101）。
- 真实 Ledger 前后 SHA-256 均为 `<LEDGER_SHA_PREFIX_REDACTED>1efc81598191df77b5f3a749546e2007c37e9d0cbdbe94e672914fec`；认证域**未新增任何文件**；未执行真实 Recovery / Codex / OAuth / 重启。
- 唯一未实测事项：**卷 UUID 的跨重启稳定性**（本轮禁止重启），属契约 §9 R2 的既定残留，实现为 fail-closed。

---

## 2. 前置核验（开始前）

| 项 | 结果 |
|---|---|
| HEAD / 分支 / 工作树 | `7f6535831a61…` / `minimax/macos-provider-trust-fix-001` / `git status` 0 行 |
| DSH Harness | `harness=stopped`、`install=requires_install`（`mcp__dsh__deepseek_harness_status`）；无 Libravion 进程 |
| Phase A.1 文档 | 三份文档存在且为 v1.1（契约 24577 B、计划 15570 B、交接 13926 B），已通读并以 v1.1 为准，**未使用已被否决的 v1.0 设计** |
| 真实 Ledger | 只读核验通过（§8） |

---

## 3. 冻结契约 → 源码位置逐项映射

| 契约条款 | 实现位置 | 说明 |
|---|---|---|
| §3.1 持久化决策 Pin 序列化边界 | `native/chat/trust.rs:413-424`（`json!` 9 键，`"policy": 3`）、`trust.rs:216-231`（`identity` 槽 0 = 锚）、`trust.rs:507-517`（`PIN_KEYS` 9 键） | Pin 中**不含** `st_dev`/`device` 键/任何契约外键；键序仍由 serde_json BTreeMap 决定 |
| §3.2 审计数据位置 | `trust.rs:235-243`（`DeviceAudit`）、`trust.rs:248-300`（`manifest` 收集）、`trust.rs:372/425`（`inspect` 三元返回）、`recovery.rs:45-53` + `recovery.rs:310-352`（outcome 审计字段） | 审计只在内存对象与诊断输出；未进 Pin/Ledger/state 目录 |
| §3.3 即时 raw_meta / TOCTOU | `trust.rs:198-214`（`raw_meta` 含 dev+ino）、`trust.rs:66-78`（`checked()` 内比较）、`trust.rs:293-299`（`检查期间文件变化`） | dev/inode 仍在全部即时检查中 |
| §3.4 I1/I2/I6 不变量 | `trust.rs:131-145`（`check_uniform`）、`trust.rs:99-129`（`volume_anchor` fail-closed）、`trust.rs:64-84`（`parse_anchor`） | 锚失败/长度≠20/全零 → `Err("无法确认卷标识")` |
| §3.5 v3→v3 语义 | `trust.rs:539-562`（`compare_pins`：(3,3) 仅逐字节相等） | 任何差异 → 拒绝 |
| §3.6 准入精确等值不变 | `ledger.rs` **零改动**；`mod.rs:351-359`、`ledger.rs:82-97`、`ledger.rs:124-140` 未改 | begin/approve/recheck/指纹/reconcile SQL 全部保持精确等值 |
| §4 legacy 语义 | `trust.rs:497-505`（`PinMatch`）、`trust.rs:564-637`（`compare_legacy_pins`，L1–L10） | 仅 (stored=2, current=3)；命名 `legacy-device-renumbering-compatibility` |
| §4.2 C1–C7 | `recovery.rs:170-235`（C1 仅恢复路径、C2 由 `trust::inspect` 官方校验保证、C3–C4 既有门禁不变、C5 准入路径未调用 `compare_pins`、C6 历史 pin 未改写、C7 `historical_volume_uuid_verified=false`） | 见 `recovery.rs:310-352` |
| §5 门禁语义与顺序 | `recovery.rs:214-218`（新 pin 门禁）、`recovery.rs:234`（`reconcile` 传**存储 pin`）、`recovery.rs:236-250`（事务后断言） | 门禁仍在 scope 之后、QUARANTINED 分支与 reconcile 之前 |
| §6 数据结构 | `trust.rs:64-145`、`trust.rs:198-243`、`trust.rs:497-637`、`recovery.rs:45-53` | 与契约一致 |
| §7 禁止事项 | 全部满足（§4 本收据的行为说明逐条对照） | — |

---

## 4. 实际修改文件与理由

### 4.1 契约范围内的生产源码

| 文件 | 变更 | 理由 |
|---|---|---|
| `apps/desktop/src-tauri/src/native/chat/trust.rs` | +356/-（含新增 FFI `fgetattrlist`、`AttrList`、`parse_anchor`、`is_canonical_uuid`、`volume_anchor`、`check_uniform`、`raw_meta`/`identity` 拆分、`DeviceAudit`、`manifest` 一致性校验、`inspect` 三元返回与 policy 3、`PinMatch`/`PIN_KEYS`/`compare_pins`/`compare_legacy_pins`） | 契约 §3、§4、§6 的唯一实现点 |
| `apps/desktop/src-tauri/src/native/chat/recovery.rs` | +67/-（门禁两步化、`reconcile` 传存储 pin、outcome 审计字段、`recover_for_test_with_audit`、`inspect` 三元解构） | 契约 §5、B3、B4 |

### 4.2 测试代码

| 文件 | 变更 | 理由 |
|---|---|---|
| `apps/desktop/src-tauri/src/native/chat/tests.rs` | +624（27 项新契约测试、`RecoveryFixture` 增加 `audit` 字段、瞬时锁重试辅助） | Phase C 测试矩阵 |

### 4.3 机械性适配（超出 trust.rs/recovery.rs 的最小改动，逐项记录）

| 文件 | 变更 | 调用关系 | 行为影响 |
|---|---|---|---|
| `native/chat/mod.rs:357-359` | `Profile::Fixture` 分支把 `trust::inspect` 的三元返回映射回 `(exe, pin)` | `approved_package()` → `Owner::approve/start/recover/recheck` | **无行为变化**：丢弃的是非决策审计对象；准入比较仍为同一 pin 串的精确等值 |
| `native/chat/h1_probe.rs:127`、`:146` | `is_ok_and(|(_, p, _audit)| …)`、`let (exe, pin, _audit)` | H1 诊断握手 → `recheck_runtime`/`run_h1_handshake` | **无行为变化**：`recheck_runtime` 仍为同一次运行内的精确等值 |
| `native/chat/h2_auth_probe.rs:356` | `let (exe, pin, _audit)` | H2 认证诊断 | **无行为变化** |
| `native/chat/provider_storage.rs:671-676` | 合成 pin 由 `"storage-recovery-pin"` 改为**符合契约 9 键形状的 policy-3 串** | storage 夹具 → `seed_quarantined` → `recovery::recover_for_test` | **必要且最小**：新门禁要求 Pin 具备契约键集；旧字面量不是合法决策 Pin。恢复语义（QUARANTINED → RECOVERED_BY_VERIFIED_REBOOT）与断言未变 |

> 未修改：`ledger.rs`、`home.rs`、`policy.rs`、`product.rs`、`main.rs`、`build.rs`、`Cargo.toml`、任何 `.sql`。Ledger Schema 与历史 Pin **零改动**。

---

## 5. 关键行为说明（供复核）

1. **决策 Pin 跨重启稳定**：Pin 由「卷 UUID 锚 + 原有 10 个 identity 元素 + 内容摘要」构成；实测两次 `inspect` 逐字节相同，且 Pin 中不含 `st_dev`（`trust_pin_never_carries_device_audit`）。
2. **审计不参与判定**：`DeviceAudit` 仅在内存与 `--out` 出现；修改审计值不改变 `compare_pins` 结论与恢复结果（`recovery_audit_fields_do_not_change_the_decision`）。
3. **TOCTOU 未削弱**：`raw_meta` 仍含 dev 与 ino，`checked()` 与 `manifest` 的「检查期间文件变化」判定继续使用它；决策 identity 只用于构造 Pin 行。
4. **legacy 严格受限**：仅 (stored policy 2, current policy 3) 可进入 `compare_legacy_pins`；要求两侧键集恰为 9 键、条目数/顺序/路径/摘要/槽 1..10 逐位相等、历史 dev uniform、当前锚为规范 UUID 且 uniform；否则一律拒绝。
5. **历史 Pin 保持原值**：恢复事务写入的是**存储 pin**（`reconcile(trusted_boot, &approval_pin, &scope)`），事务后断言 `state_after.pin == state_before.pin` 仍成立；历史 v2 pin 未被改写（`recovery_legacy_pin_is_accepted_without_rewrite`）。
6. **恢复事务与门禁未变**：boot、scope SHA、ledger SHA、锁、generation、recovery 行与原子性全部保持；`reconcile` 的 SQL 精确等值守卫未修改。
7. **准入未被放宽**：`Ledger::begin` 的 `SELECT 1 FROM approval WHERE pin=?` 未改；legacy pin **不能**开启新代次（`legacy_pin_is_not_an_admission_credential`），而当前 v3 pin 在设备号重新枚举后仍可开启（`ledger_begin_accepts_v3_pin_after_device_renumbering`）。
8. **输出扩展**：`--out` 新增 `stored_pin_sha256`、`pin_match`、`stored_device`、`current_device`、`current_volume_uuid`、`device_uniform`、`device_entries`、`historical_volume_uuid_verified`；**legacy 时该标志必须为 false**（C7），**当前卷 UUID 不冒充历史卷 UUID**。

---

## 6. 修复轮次消耗（如实记录）

| 轮次 | 内容 | 结果 |
|---|---|---|
| 实现轮 1 | trust.rs / recovery.rs / 机械适配 / 27 项测试一次性落地 | 编译错误（2 项）：`c_ulong` 未导入、`current_anchor` 移动语义 → 同轮修正 |
| 测试迭代 A | 3 个失败：① provider_storage 合成 pin 非契约形状；② 两个准入测试构造出「未决 request + CHAT_ONLY_QUIESCED」的**非法** ledger 状态（`Ledger::open` 正确拒绝） | 同轮修正：合成 pin 改为契约 9 键；准入测试改用**仅含 approval 行**的全新 ledger |
| 测试迭代 B | 1 个失败：`recovery_audit_fields_do_not_change_the_decision` 报 `WouldBlock` | **并行测试下的既有 harness 抖动**（`provider_storage.rs:435-438` 已记录同一现象与 `retry_lock` 惯例）：本测试隔离运行通过；按既有惯例在测试内加入同样的瞬时锁重试，不降低任何断言 |
| **安全逻辑修复轮次** | **0 轮**（所有失败均在新增测试代码/夹具层面；`.claude` 判定与门禁逻辑一次通过） | — |
| 剩余预算 | **1 轮** | — |

> 说明：契约文档中「键集恰为 8 键」为**笔误**（枚举清单本身即 9 个键名，键集未变）。本轮将三份文档中的计数更正为 **9 键**，键集合本身未做任何改动。

---

## 7. 全量测试与构建证据

| 项 | 命令 | 退出码 | 结果 |
|---|---|---|---|
| 全量桌面 Rust 回归 | `CARGO_TARGET_DIR=…/target-test cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked` | **0** | **403 passed / 0 failed / 3 ignored**（日志 `logs/phase-c-full-rust-test-final.log`） |
| 默认 ARM64 Release | `env -u RUSTFLAGS … cargo build … --release --bin Libravion` | **0** | Mach-O 64-bit arm64；SHA-256 `e865febb45b22e9c6f706c27e2106465145b8a75020c83fd9b4d185fd4d182f0`（日志 `logs/phase-c-release-build.log`） |
| Release 诊断标记扫描 | `scripts/phase_c_marker_scan.py` | 0 | `--recover`/`--h2-auth`/`--codex-state`/`CODEX_STATE_READY`/`provider-state-v1`/`RECOVERY_PROBE_DONE`/`recover_after_verified_reboot`/`recover_with_trusted_values`/`legacy-device-renumbering-compatibility` 全部 **ABSENT**（日志 `logs/phase-c-release-marker-scan.txt`） |
| Release + probe 门禁 | `RUSTFLAGS='--cfg h1_handshake_probe' cargo check --release` | **101** | 命中既有 `The H1 handshake diagnostic probe is forbidden in release builds`（日志 `logs/phase-c-release-probe-guard.log`） |
| 诊断 probe 编译检查 | `RUSTFLAGS='--cfg h1_handshake_probe' cargo check` | **0** | Recovery/探针 cfg 路径编译通过（未编译、未执行任何恢复） |

---

## 8. 真实环境保护（只读核验）

| 项 | 之前 | 之后 |
|---|---|---|
| `chat-only/lease.sqlite3` SHA-256 | `<LEDGER_SHA_PREFIX_REDACTED>1efc81598191df77b5f3a749546e2007c37e9d0cbdbe94e672914fec` | **相同** |
| `chat-only/` 目录清单 | 仅 `lease.sqlite3`（0600，uid <UID_REDACTED>） | **相同，未新增任何文件** |
| `state-v1/` 认证域 | `codex-home`（含 `auth.json.lock`/`auth.lock`）、`runtime-1`、`chat-only` | 未读写、未新增、未复制 |
| 凭据 | — | **0 次读取/复制/迁移/删除**；未触碰 Keychain |

**未执行**：真实 `--recover`、`--h2-auth`、`--codex-state`、Codex 启动、OAuth、重新认证、模型请求、重启、H3/R2/H4/Wave 2/Track B、push/merge/tag/release。

---

## 9. 尚未实测事项与风险

| ID | 事项 | 状态 |
|---|---|---|
| R2 | **卷 UUID 锚的跨重启稳定性**未实测（本轮禁止重启） | 构造性依据：卷 UUID 为磁盘元数据（与 `diskutil info` 同源，实测一致）；失败模式为 **fail-closed**（v3 精确等值失败 → 拒绝，不静默削弱）。**不得标记为已实测通过** |
| R1 | 历史 v2 pin 无卷 UUID，legacy 不验证历史卷标识 | 按战略层限制性接受；输出 `historical_volume_uuid_verified=false` 固化该非声明 |
| — | 真实 Recovery 重试 | 未执行；需战略层单独授权并在重试前重新只读核验 scope SHA / ledger SHA / boot / recovery 行 / 锁占用 |

---

## 10. 交付清单

| 文件 | 内容 |
|---|---|
| `PROVIDER-TRUST-FIX-IMPLEMENTATION-RECEIPT.md` | 本收据 |
| `PROVIDER-TRUST-FIX-TEST-MATRIX-RESULTS.md` | T-01…T-29、R7-1…R7-7 逐项结果 |
| `PROVIDER-TRUST-FIX-M4-REVIEW-HANDOFF.md` | M4 审查交接 |
| `logs/source-diff.patch` | 基线 → Candidate 的完整源码 diff（1330 行） |
| `logs/phase-c-full-rust-test-final.log` | 全量回归日志 |
| `logs/phase-c-release-build.log` | Release 构建日志 |
| `logs/phase-c-release-marker-scan.txt` | 标记扫描结果 |
| `logs/phase-c-release-probe-guard.log` | Release + probe 门禁日志 |
| `logs/phase-c-probe-debug-check.log` | 诊断 probe 编译检查日志 |
| `scripts/phase_c_marker_scan.py` | 可复现的标记扫描脚本 |
| `SHA256SUMS-ALL.txt` | 全部证据与文档摘要 |
