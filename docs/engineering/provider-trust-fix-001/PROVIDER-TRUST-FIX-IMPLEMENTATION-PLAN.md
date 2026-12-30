# PROVIDER-TRUST-FIX-IMPLEMENTATION-PLAN.md

**版本**：v1.2（Phase D-FIX-001 变更记录见 §8；v1.1 为 Phase A.1 补充，取代 v1.0 中关于 `device` 审计块与比较矩阵的部分）
**任务**：`PROVIDER-TRUST-FIX-001`（Phase A / A.1 · 实施计划，**本轮不实施**）
**执行者**：MiniMax Code · M4
**固定基线**：`7f6535831a610735833023c5a978149e1082c14f`
**分支**：`minimax/macos-provider-trust-fix-001`（已检出，clean）
**契约依据**：`RUNTIME-TRUST-IDENTITY-CONTRACT.md` v1.1（下称「契约」，§ 为其章节）
**本轮未做**：未修改任何生产源码、未修改真实 Ledger、未执行 Recovery/Codex/OAuth/重启、未推送/合并/发布、未重复 T1 研究。

---

## 1. 范围

### 1.1 覆盖
实现契约 §3（决策 pin 边界 + 瞬时审计 + TOCTOU 不变）、§4（`LEGACY_DEVICE_RENUMBERING_COMPATIBILITY`）、§5（门禁语义）、§6（数据结构）、§8（R7 验收）。

### 1.2 明确不在范围内
不执行真实 `--recover`；不启动 Codex；不 OAuth；不重启；不重新认证；不读/写真实 Ledger 与凭据；不改 schema；不改写历史 pin；不新增 CLI 参数；不把 legacy 用于准入；不 push/merge/publish。

---

## 2. 修改范围（文件 → 函数/结构 → 变更 → 风险）

### 2.1 `apps/desktop/src-tauri/src/native/chat/trust.rs`（**高风险，M4 复核**）

| 目标 | 变更要点 |
|---|---|
| `extern "C"` | 新增 `fgetattrlist(fd: i32, attrlist: *mut c_void, buf: *mut c_void, size: usize, options: c_ulong) -> i32` |
| 新增 `#[repr(C)] struct AttrList` | `bitmapcount: u16 = 5`、`reserved: u16 = 0`、五个 `u32` 属性组；`volattr = 0x00040000`（`ATTR_VOL_UUID`） |
| 新增 `fn volume_anchor(f: &File) -> Result<String>` | 对**已通过 `checked()` 的 fd** 调用；缓冲 `[u8; 64]`；必须校验 `rc == 0`、返回长度字段 `== 20`、UUID 非全零；规范大写 `8-4-4-4-12`；失败 → `Err("无法确认卷标识")` |
| `fn meta(&Metadata)` 拆分 | `raw_meta(m)`：**保持现状**（含 dev + ino），用于 `checked()` 内部比较与 `manifest` TOCTOU；`identity(m, anchor)`：槽 0 = 锚，槽 1..10 不变 |
| `fn manifest(...)` | TOCTOU 判定继续用 `raw_meta`（契约 I5）；行内容用 `identity`；新增：所有条目 `st_dev` == 根（I1）、所有锚 == 根锚（I2）；row[2] 位置不变（I4）；**同时收集 `DeviceAudit`（根 dev、uniform、entries）** |
| `pub fn inspect(root)` | **签名扩展为 `Result<(PathBuf, String, DeviceAudit)>`**；`policy = 3`；**pin 中不得出现 `device` 键或任何 dev 整数**（I3）；官方包既有校验一字不改（I7） |
| 新增 `pub struct DeviceAudit` | `{ st_dev: u64, uniform: bool, entries: usize, volume_uuid: String }`；**非决策**，仅用于诊断输出 |
| 新增 `pub enum PinMatch` + `pub fn compare_pins(stored, current) -> Result<PinMatch>` | 纯字符串、零 IO、fail-closed；v3→v3 仅 `Identical`；仅 (stored=2, current=3) 可返回 `LegacyDeviceRenumbered{stored_dev, volume_uuid}`；两侧键集必须恰为 9 键且**不得含 `device`**（L1/L2/L9） |
| `canonical_package_digest` / `installations` / `verify_codesign` / `private_dir` / `hex` | **不改** |

**`inspect` 调用点必须同步更新（只改解构，不改语义）**：`mod.rs:357`、`h1_probe.rs:127`（`|(_, p)|` → `|(_, p, _)|`）、`h1_probe.rs:146`、`h2_auth_probe.rs:356`、`recovery.rs:132`、`tests.rs:1327`。

### 2.2 `apps/desktop/src-tauri/src/native/chat/recovery.rs`（**高风险，M4 复核**）

| 目标 | 变更要点 |
|---|---|
| pin 门禁（现 `:187`） | (a) `approval_pin == state_before.pin`（精确）；(b) `trust::compare_pins(&approval_pin, &pin)?`；任何 `Err` 统一映射为既有文案 `目标 ledger 运行时身份不匹配`。**门禁位置不变** |
| `recover_after_verified_reboot` | 接收 `inspect` 的第三个返回值 `DeviceAudit`，**仅用于 outcome 审计字段**，不得参与任何判定 |
| `ledger.reconcile(...)` | **传 `&approval_pin`（存储 pin）**；`ledger.rs` 无需修改 |
| `RecoveryOutcome` / `outcome()` | 新增：`stored_pin_sha256`、`pin_match`（`"identical"` / `"legacy-device-renumbering-compatibility"`）、`stored_device`（legacy 才有，否则 `null`）、`current_device`、`current_volume_uuid`、`device_uniform`、`device_entries`、`historical_volume_uuid_verified`（**仅 v3 Identical 为 true；legacy 必须 false**） |
| `recover_for_test` / `parse_cli_args` / `run_cli` | `recover_for_test` 需能注入审计对象（测试用）；CLI 参数集合与 `--out` 语义**不变** |

### 2.3 `apps/desktop/src-tauri/src/native/chat/tests.rs`（中风险）
新增/修订契约测试（§4），并新增 **test-only helper**：`legacy_pin_from(v3_pin, dev) -> String`（`policy`→2、槽 0→合成整数 dev），以及 `mutate_pin(pin, 变异点) -> String` 用于拒绝矩阵。

### 2.4 明确**不修改**（实施时必须复核 diff 为空）
`ledger.rs`、`mod.rs`（除 `inspect` 解构）、`product.rs`、`h1_probe.rs`（除解构）、`h2_auth_probe.rs`（除解构）、`home.rs`、`provider_storage.rs`、`policy.rs`、`main.rs`、`build.rs`、`Cargo.toml`、任何 `.sql`。

> 必须验证：`h1_probe.rs:328-352`、`h2_auth_probe.rs:557-605` 的 `pinSummary` 仍读 `policy/provider/arch/source/version/files`（v3 键集不变 → 无需改）；`product.rs:176` 指纹变化属预期。

---

## 3. 实施步骤（确定性，单向）

| 步 | 动作 | 判定 |
|---|---|---|
| S0 | 只读复核：HEAD == 基线、分支正确、工作树 clean、无 DSH/Libravion 进程 | 不满足 → `BLOCKED_WITH_EVIDENCE` |
| S1 | 先写**失败测试**（§4 全量，含 R7-1…R7-7），确认在基线上按预期失败 | 测试先红 |
| S2 | `trust.rs`：锚 + `raw_meta`/`identity` 拆分 + 一致性校验 + `policy 3` + `DeviceAudit` + `inspect` 三元返回 + 调用点解构 | 官方包门禁零改动；pin 中无 dev |
| S3 | `trust.rs`：`compare_pins`（v3 仅 Identical；legacy 仅 2→3） | 拒绝矩阵全绿 |
| S4 | `recovery.rs`：门禁两步化 + 传存储 pin + outcome 审计字段（含 `historical_volume_uuid_verified`） | 恢复测试转绿；既有 `recovery_*` 不回归 |
| S5 | 全量回归（§5.1） | `failed == 0`、`passed == 376 + 新增数` |
| S6 | Release 三项（§5.2–5.4） | 全绿 |
| S7 | 证据落盘 + 实现收据（写明 `--out` 新字段与 `pinSummary` 键不变） | `READY_FOR_RECOVERY_RETRY_REVIEW` 或 `BLOCKED_WITH_EVIDENCE` |
| S8 | 本地提交（允许）；**禁止** push / merge / publish | 提交信息含任务号 |

每步失败即停，不得叠加修改。

---

## 4. 测试矩阵（输入 / 预期结果 / 拒绝条件）

> 通用约束：只用既有 `Sandbox`/fixture；**禁止**访问真实安装目录、真实 `state-v1`、真实 Ledger、Keychain；禁止网络；禁止启动 Codex。

### 4.1 决策 pin 边界与审计隔离（契约 §3.1/§3.2/§8）

| ID | 输入 | 预期 | 拒绝条件 |
|---|---|---|---|
| T-01 | fixture 安装树 `inspect` | `policy == 3`；键集**恰为 9 键**；每行槽 0 为规范大写 UUID；row[2] 仍为摘要 | 出现 `device` 键或任何契约外键 → 失败 |
| T-02 | 同一 fixture 连续两次 `inspect` | 两次 pin **逐字节相同**；`DeviceAudit` 相同 | 任何不稳定因素 → 失败 |
| **R7-1** | 取得 pin 与 `DeviceAudit` 后，**改变审计 `st_dev`**（模拟设备号重新枚举）并重新序列化 | pin **逐字节不变**；pin 中**不出现**等于 `st_dev` 的整数、**不出现** `device` 键；`compare_pins(pin, pin) == Identical` | pin 随审计变化 → 失败（**这是 v1.0 缺陷的回归测试**） |
| T-03 | 注入锚失败 / 长度字段 ≠ 20 / 全零 UUID | `Err("无法确认卷标识")`，`inspect` 整体失败 | 不得回退到 dev、不得空锚、不得 panic |
| T-04 | 条目 `st_dev` 或锚与根不一致（沙箱不可构造时用单元级一致性函数注入） | 拒绝（设备号不一致 / 卷标识不一致） | 只记录不拒绝 → 失败 |
| **R7-4** | open 与读取之间替换条目（inode 变化）或改动元数据 | `检查期间文件变化` 拒绝；并断言 TOCTOU 使用 `raw_meta`（含 dev + ino） | 若 TOCTOU 改用 `identity`（丢失 dev/ino）→ 失败 |
| **R7-6** | 任意修改 `DeviceAudit` 各字段 | `compare_pins` 结果不变、`Ledger::begin` 判定不变、pin 字符串不变 | 审计进入判定 → 失败 |
| T-05 | 审计数据落盘检查 | 审计只出现在 `--out` / 探针收据审计段 / 日志 | 出现在 pin、Ledger 列或 state 目录新文件 → 失败 |

### 4.2 `compare_pins` 接受路径

| ID | 输入 | 预期 | 备注 |
|---|---|---|---|
| T-06 | `compare_pins(v3pin, v3pin)` | `Identical` | v3 唯一可接受关系 |
| T-07 | stored = v2（dev `<ST_DEV_OLD>`、policy 2）、current = 同一运行时 v3（槽 0 = UUID） | `LegacyDeviceRenumbered{stored_dev:<ST_DEV_OLD>, volume_uuid:<当前锚>}` | 仅在 §4.2 C1–C7 语境下由恢复路径使用 |
| **R7-5** | approval/runtime 存 **v3** pin；新 boot 调用 `recover_for_test` | `outcome=recovered`、`pin_match=="identical"`、`stored_device==null`、`historical_volume_uuid_verified==true`；**legacy 分支未被触发** | 证明合法 v3 重启不依赖 legacy |
| **R7-7** | approval 存 v3 pin；模拟设备号重新枚举后调用 `Ledger::begin(current_v3_pin, scope)` | **成功**（精确等值门禁保持且不误拒） | 若失败 → 说明 pin 仍含设备数据 → 失败 |

### 4.3 `compare_pins` 拒绝矩阵（每项独立断言，全部必须 `Err`）

| ID | 变异 | 原因 |
|---|---|---|
| T-09 | stored `policy` = 1 / 4 / 字符串 / 缺失 | 非法 policy |
| T-10 | 任一侧多一个键 / 少一个键 / 出现 `device` 键 | 键集不符（L1/L2/L9） |
| T-11 | JSON 语法错误 / 顶层为数组 / 重复键 | 解析或结构无效 |
| T-12 | 路径不同 / 顺序颠倒 / 条目数不同 / 目录行与文件行互换 | 清单结构不同 |
| T-13 | 任一文件行 row[2] 摘要改动 1 字符 | 内容不同 |
| T-14 | 槽 1..10 **逐槽**改动（ino、size、ctime、ctime_nsec、mtime、mtime_nsec、uid、gid、mode、nlink 各一个断言） | 身份属性不同（纳秒不得忽略） |
| T-15 | 类型变异：整数→浮点 / 整数→字符串 / null / 布尔 | 类型不符 |
| T-16 | stored 槽 0 出现两个不同 dev；current 槽 0 出现两个不同 UUID 或非规范 UUID | 非 uniform / 非规范锚 |
| **R7-2** | v3→v3 **卷 UUID 锚变化**（其余全等） | **必须拒绝**（fail-closed） |
| **R7-3** | v3→v3 其它受保护字段变化（槽 1..10、摘要、路径、条目数/顺序、根级字段，**逐项**） | **必须拒绝** |
| T-19 | stored = v2、current = v2；或 stored = v3、current = v3 但仅 `policy` 不同 | 组合不允许（L10） |

### 4.4 恢复门禁

| ID | 输入 | 预期 | 拒绝条件 |
|---|---|---|---|
| T-20 | approval+runtime 存 **v2** pin，代次 QUARANTINED（`HELPER_SCOPE_UNCONFIRMED`/`WAIT:0`/`EMPTY_OBSERVED`/`UNKNOWN`/pipes=1），`recover_for_test(request, new_boot, current_v3_pin)` | `recovered`、`pin_match=="legacy-device-renumbering-compatibility"`、`stored_device=<ST_DEV_OLD>`、`historical_volume_uuid_verified==false`；ledger：`recovery=1`、lease=`RECOVERED_BY_VERIFIED_REBOOT`、**pin/scope/boot/reason/root/grp/descendants/pipes 全部未变**（历史 pin 保持原值） | 历史字段被改写 / `reconcile` 未调用或调用两次 → 失败 |
| T-21 | 同 T-20，但 current pin 任一槽 1..10 或摘要被改动 | `Err`，文案**恰好** `目标 ledger 运行时身份不匹配`；ledger 快照**完全不变**（`recovery=0`、lease 仍 QUARANTINED）、无 `--out` | 出现事务 / 第二种文案 / `--out` → 失败 |
| T-22 | approval.pin 与 runtime.pin 不同 | `Err`（同一文案）；ledger 不变 | — |
| T-23 | T-20 成功后同 boot 重放 | `already_recovered`、`recovery` 仍为 1 | 追加第二行 → 失败 |
| T-24 | 既有门禁回归：同 boot、错误 generation、错误 scope SHA、错误 ledger SHA、ledger 被加锁、`--out` 已存在 | 既有拒绝语义与文案不变 | 语义/文案漂移 → 失败 |
| T-25 | **准入不受 legacy 影响**：approval 存 v2 pin，`Ledger::begin(boot, current_v3_pin, scope)` | `Err("缺少可信准入")` | legacy 扩展到准入 → 失败（C5） |

### 4.5 回归与门禁

| ID | 检查 | 预期 |
|---|---|---|
| T-26 | 全量 `cargo test` | `failed == 0`；`passed == 376 + 新增数`；`ignored == 3` |
| T-27 | 默认 Release + 诊断标记扫描 | exit 0；`--recover`/`CODEX_STATE_READY`/`provider-state-v1`/`RECOVERY_PROBE_DONE`/H1/H2 入口字符串 **ABSENT** |
| T-28 | `RUSTFLAGS='--cfg h1_handshake_probe'` + `--release` | exit 101，命中既有 `compile_error!` |
| T-29 | 既有生产门禁测试（如 `p5_12_official_profile_fails_closed_without_synthetic_bypass`）**且** 诊断 probe（debug）编译 exit 0 | 两项同时通过 |

---

## 5. 构建与验证命令

```bash
# 5.1 全量回归
CARGO_TARGET_DIR=<evidence>/target-test \
  cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked

# 5.2 默认 ARM64 Release（必须清空 RUSTFLAGS）
env -u RUSTFLAGS -u CARGO_ENCODED_RUSTFLAGS CARGO_TARGET_DIR=<evidence>/target-release \
  cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked --release --bin Libravion

# 5.3 Release 诊断门禁（必须失败）
RUSTFLAGS='--cfg h1_handshake_probe' CARGO_TARGET_DIR=<evidence>/target-release-guard \
  cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked --release

# 5.4 诊断标记扫描（必须全部 ABSENT）
```

环境基线：macOS 27.3.1 arm64；`rustc/cargo 1.100.1`。**禁止**执行 `--recover`/`--h2-auth`/`--codex-state`、Codex 启动、OAuth、重启。

---

## 6. 验收标准

1. 持久化 pin **不含**任何设备数据；键集恰为 9 键；`policy == 3`；槽 0 = 卷 UUID 锚（契约 §3.1、I3）。
2. `DeviceAudit` 只出现在瞬时对象与诊断输出；未进入 pin / Ledger / state 目录（契约 §3.2、I9）。
3. TOCTOU 仍使用含 dev + ino 的 `raw_meta`（R7-4）。
4. v3→v3 仅 `Identical`；卷锚变化与其它字段变化全部拒绝（R7-2、R7-3）。
5. 合法 v3 重启恢复不依赖 legacy（R7-5）；准入精确等值在重启后仍可用（R7-7）。
6. legacy 仅在正式 Recovery、仅 (2→3)、满足 C1–C7；历史 pin 保持原值；`historical_volume_uuid_verified=false`（T-20）。
7. 既有精确等值门禁与 SQL 守卫**零放宽**；`ledger.rs` diff 为空；schema 未变。
8. 恢复门禁位置与错误文案不变；失败零副作用（T-21/T-24）。
9. 全量回归 `failed == 0`；Release 三项门禁全绿。
10. diff 仅限 §2 列出的文件与函数；无无关重构；无格式化噪音。
11. 证据齐全（含 `--out` 新字段说明、`pinSummary` 键不变说明）+ `SHA256SUMS-ALL.txt`。
12. 未推送/合并/发布；未执行真实 Recovery/Codex/OAuth/重启。

---

## 7. 预算与停止条件

- **最多两轮确定性修复**；第 1 轮按 S1–S8 一次做完，失败先回到根因分析，不得叠加修改。
- 第 2 轮仍失败 → `BLOCKED_WITH_EVIDENCE`。
- 任何超出 §2 范围或触碰契约禁止项（§7）需求 → 立即停止并上报（例如：需要改 schema、需要加 CLI 参数、需要放宽精确等值、需要把 legacy 用于准入、需要启用契约 §9 R2 的「去槽 0」变体）。
- 本轮（Phase A / A.1）不产生任何源码提交。

---

## 8. 变更记录

| 版本 | 变更 | 原因 | 授权 |
|---|---|---|---|
| v1.2（Phase D-FIX-001） | §4.5 的 **T-29** 定义统一为「既有生产门禁测试继续通过 **且** 诊断 probe（debug）编译 exit 0」；其余条款、测试 ID 与拒绝条件一字未改 | M4 安全审查 **D4-4**：实施计划与测试矩阵对 T-29 的定义不一致（两者实际均已验证） | Phase D-FIX-001 指令 FIX-C / D4-4 |

> 说明：本轮**未修改**冻结契约 `RUNTIME-TRUST-IDENTITY-CONTRACT.md`（v1.1）。契约 §4.4 早已将「重复键」列为拒绝条件，本轮为实现与测试补齐，契约本身无需变更。
