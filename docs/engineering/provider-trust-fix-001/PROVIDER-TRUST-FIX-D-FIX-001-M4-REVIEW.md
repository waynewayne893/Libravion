# PROVIDER-TRUST-FIX-D-FIX-001-M4-REVIEW.md

**任务**：`LIBRAVION-ENG-MAC-001-PROVIDER-TRUST-FIX-001`（Phase D-FIX-001 · 限定修复差异安全复审）
**执行者**：MiniMax Code · M4
**性质**：只读复审；不修改生产源码、测试或冻结契约
**审查基线（Phase D 证据 HEAD）**：`12d1fea171154ad2055b0dd78955588d286b2fac`
**最终状态**：**`SECURITY_REVIEW_FIX_REQUIRED`**

| 项 | 值 |
|---|---|
| Repository | `waynewayne893/Libravion` |
| Branch | `minimax/macos-provider-trust-fix-001` |
| Previous Source Candidate | `b997cfa792d1200b3315bcb3d43e969de39bb02b` |
| 审查基线（Phase D 证据） | `12d1fea171154ad2055b0dd78955588d286b2fac` |
| **Fix Source Candidate** | `7893b2f23a03aafec8e89db88ec2fc51ab4a4399` |
| **Evidence Commit（复审对象 HEAD）** | `a1de82ecf792c59bdbedd5eda78173e243f3fd57` |
| 复审时远端分支 HEAD | `a1de82ecf792c59bdbedd5eda78173e243f3fd57`（Ahead 0 / Behind 0） |
| 复审时 `origin/main` | `264eb751261572f1065780100e576ccc5cc116b0`（未变） |
| 复审时工作树 | clean（0 行改动） |
| 本报告提交 | 仅含本报告的公开脱敏副本与公开清单更新；SHA 由交付记录给出 |

---

## 1. 结论

| 维度 | 结论 |
|---|---|
| **D3-1** 重复 JSON 键拒绝 | **关闭**（含「接受条件不变」的独立证明） |
| **D4-1** TOCTOU 实际拒绝路径 | **关闭**（附 2 项信息级观察） |
| **D4-2** 锁竞争处理 | **未实质关闭** → 新发现 **D-FIX-R1**（低 · 仅测试 · fail-closed） |
| **D4-4** T-29 定义一致性 | **关闭** |
| 回归证据 | 充分；未重复完整构建，仅执行定向复验 |

**判定理由**：D3-1 / D4-1 / D4-4 的安全要求全部满足且证据充分。D4-2 的两项具名要求（锁竞争处理仅限测试、重试边界明确）亦满足，但其**重试匹配条件经独立实测证明永不成立**，因此「由既有有界重试吸收并行 `flock` 瞬时竞争」这一处置**实际无效**：Phase D 记录的 D4-2 抖动缺陷仍处于开放状态，且本轮收据 §5.1、§9 剩余风险行与测试结果 §4 的相应声明与事实不符。该问题**不涉及任何生产源码、冻结契约或安全判定**，且方向为 fail-closed（永不重试 → 结构上不可能掩盖任何失败），但仍需一轮**仅限测试源码与文档**的限定修正，因此不授予 `SECURITY_REVIEW_PASS_READY_FOR_PHASE_E`。

---

## 2. 固定审查对象核验

| 检查 | 方法 | 结果 |
|---|---|---|
| 本地 HEAD | `git rev-parse HEAD` | `a1de82ecf792c59bdbedd5eda78173e243f3fd57` |
| 远端分支 HEAD | `git ls-remote origin refs/heads/minimax/macos-provider-trust-fix-001` | `a1de82e…3fd57`（与本地一致） |
| Ahead / Behind | `git rev-list --left-right --count origin/<branch>...HEAD` | `0 / 0` |
| 工作树 | `git status --porcelain` | 空 |
| `origin/main` | `git rev-parse origin/main` | `264eb75…116b0`（未变） |
| 源码差异范围 | `git diff --name-status 12d1fea a1de82e -- apps/desktop/src-tauri/src` | 仅 `trust.rs`、`tests.rs`（M） |
| 修复提交范围 | `git show --stat 7893b2f` | 仅 `trust.rs`、`tests.rs`（+610 / −35） |
| 证据提交范围 | `git show --stat a1de82e` | 仅 `docs/engineering/provider-trust-fix-001/` 下 8 文件 |
| 证据提交未改源码 | `git diff 7893b2f a1de82e -- apps/desktop/src-tauri/src` | **空（0 行）** |
| 冻结契约 | `git diff --name-only 12d1fea a1de82e -- …/RUNTIME-TRUST-IDENTITY-CONTRACT.md` | **空（v1.1 未修改）** |
| 第三方依赖 | `git diff --name-only 12d1fea a1de82e -- '*Cargo.toml' '*Cargo.lock'` | **空（未新增依赖）** |
| 修复方向 | 逐行审读 `trust.rs` / `tests.rs` 完整 diff | 仅新增拒绝与测试；未见任何放宽、删除断言或扩大 ignore |

**范围结论**：本轮修改严格落在授权范围内；未触及 `ledger.rs`、`recovery.rs`、Ledger Schema、CLI、冻结契约与生产锁语义。

---

## 3. D3-1 —— 重复 JSON 键拒绝

### 3.1 逐项复审

| 复审问题 | 结论 | 依据（固定 SHA `a1de82e`） |
|---|---|---|
| 重复键是否在 Map 折叠**之前**被拒绝 | **是** | `StrictObject::visit_map`（`trust.rs:663-712`）在 `MapAccess` 上逐键读取，用 `BTreeSet<String>` 记录**解码后**键，`!seen.insert(key)` 即置 `repeated_key`；`pin_object`（`trust.rs:574-605`）在任何长度/键集/比较之前先判 `repeated_key` → `pin 键集不符`。因此「折叠后唯一键恰为 9」的重复键 Pin 同样被拒。 |
| 等价转义键是否被识别 | **是** | 键由 serde_json 解码为 `String` 后才入集，`"policy"` 与 `"pol\u0069cy"` 归一为同一键；`trust_compare_rejects_an_escape_equivalent_repeated_key`（`tests.rs:2330`）双向断言 `is_err()`。 |
| 相同值与不同值的重复键是否均被拒绝 | **是** | 判定只看键是否重复，与值无关；`…_with_equal_values`（`:2307`，同值）与 `…_with_different_values`（`:2317`，前置 `"policy":3` 构造「先读 3 / 后读 2」的双重解释）均断言拒绝。 |
| 非法嵌套结构是否被拒绝 | **是** | `StrictValue::visit_map`（`trust.rs:714-861`）消费条目后置 `nested_object` → `pin 结构无效`；数组内对象经 `visit_seq` 归并同样置位；`pin_object` 在键集校验前拒绝。 |
| 正常 legacy 与 v3 精确等值语义是否保持 | **是** | `compare_pins`（`trust.rs:854`）与 `compare_legacy_pins`（`trust.rs:879`）**未出现在 diff 中任何一行**；`trust_compare_still_accepts_a_valid_legacy_pair`（`:2341`）断言 `LegacyDeviceRenumbered{stored_dev, volume_uuid}` 精确等于审计值；`trust_compare_still_accepts_an_identical_v3_pair`（`:2359`）断言 `Identical`。 |
| 合成 Recovery 拒绝后是否确实无事务副作用 | **是** | `recovery_rejects_a_repeated_key_pin_without_side_effects`（`tests.rs:2367`）断言 `Err("目标 ledger 运行时身份不匹配")` + ledger 快照逐字段不变 + 账本文件 SHA 不变。源码层：`recover_with_trusted_values`（`recovery.rs:170`）在 `compare_pins`（`:216`）之前只有读取与 `ExclusiveHome::prepare` / `build_scope`，唯一写入 `ledger.reconcile(...)`（`:234`）位于 pin 门禁之后。 |

### 3.2 「接受条件不变」的独立论证

`validate_pin_shape`（`trust.rs:607-661`）是本轮唯一新增的接受侧约束。复审不依赖测试，而是直接从既有比较层反推：

- **(2,3) legacy 路径**：`compare_legacy_pins` 要求 stored 与 current 在除 `policy`/`files` 外的 7 个根级字段**逐位相等**（current 侧由 `inspect()` 构造，必为字符串）；`policy` 两侧均经 `as_i64()`（必为整数）；行形状必须为 2 或 3 且两侧等长、行首逐位相等（current 行首为路径字符串）；identity 长度必须为 11、槽 1..10 两侧均经 `as_i64()`（必为整数）；槽 0 stored 侧经 `as_u64()`、current 侧为规范 UUID 字符串；摘要在两侧均存在时逐位相等（current 摘要由 `hex()` 生成，必为 64 位小写十六进制）。
- **(3,3) 路径**：仍为 `stored == current` 的精确等值，未放宽；能通过该判定的 stored 侧必然与 current 侧同形。

因此 `validate_pin_shape` 的每一条新约束，都是「原先即可被接受的 Pin 必然满足」的属性；它只可能拒绝原先即被比较层拒绝的输入，**不改变任何接受条件，也不放宽 v3 精确等值门禁**。

### 3.3 补充核验（防止绕过严格读取）

| 路径 | 判定方式 | 结论 |
|---|---|---|
| `pin_object` 调用点 | 全模块检索 | 仅 `compare_pins`（`trust.rs:855-856`） |
| 准入 `Ledger::begin` | `ledger.rs:82-94`：`SELECT 1 FROM approval WHERE pin=?` 字符串等值 | 含重复键的存储 Pin 不可能匹配当轮新算 Pin |
| `Ledger::reconcile` | `ledger.rs:124-129`：SQL `pin=?` 等值 | 同上 |
| 恢复前置一致性 | `recovery.rs:209-211`：`approval_pin != state_before.pin` 字符串比较 | 重复键 Pin 在比较前即被拒 |
| 探针中的宽松解析 | `h1_probe.rs:328` / `h2_auth_probe.rs:557`：`serde_json::from_str` | 仅用于生成展示用 `pinSummary`；输入为**当轮新算 Pin**，不参与任何判定 |
| 深度嵌套 DoS | serde_json 递归上限 | 超限即解析错误 → `pin 不是有效 JSON` |

**D3-1 判定：关闭。**

---

## 4. D4-1 —— TOCTOU 实际拒绝路径

### 4.1 逐项复审

| 复审问题 | 结论 | 依据 |
|---|---|---|
| R7-4 是否实际覆盖生产 `checked` / `manifest` 安全判定路径 | **是** | `manifest()` 尾判定改为 `entry_unchanged(&f, path, &m)?`（`trust.rs:319`），与基线内联表达式**德摩根等价**（`descriptor != snapshot || path_meta != snapshot` ≡ `!(descriptor == snapshot && path_meta == snapshot)`）。测试 `timing_probe`（`trust.rs:349`）调用**真实** `checked` 与**真实** `entry_unchanged`（即 `manifest` 所用同一函数）；`checked_probe`（`:357`）调用真实 `checked_with`。 |
| dev/inode 异常与检查期间文件变化是否触发拒绝 | **是** | `trust_timing_rejects_a_replaced_entry`（`tests.rs:2401`，`fs::rename` 原子换 inode）→ `检查期间文件变化`；`trust_timing_rejects_a_metadata_change`（`:2417`，`set_permissions`）→ `检查期间文件变化`；`trust_checked_rejects_an_entry_replaced_before_the_open`（`:2442`，开前换 inode）→ 生产门禁文案 `所有权或权限不可信`；`trust_timing_rejects_a_synthetic_device_change`（`:2459`）对**同一条生产规则** `metadata_unchanged` 注入 dev / ino / 路径身份变化 → 全部拒绝，未变化通过。 |
| 测试是否确定性执行 | **是** | 全部注入点位于固定调用位置；使用 `fs::rename` 与 `set_permissions`，无 sleep、无随机、无概率竞争。设备号变化在单卷沙箱内无法真实构造，已在测试注释与交付文档中**明确标注为合成注入**，未冒充实测。 |
| 测试注入入口是否仅存在于 `cfg(test)` | **是** | `timing_probe` / `checked_probe` / `timing_probe_synthetic` 均带 `#[cfg(test)]`（`trust.rs:348`、`:356`、`:361`）。本次对 Release 产物（SHA-256 `5e7ce72cccb528e4db82902eb223709f371d84b105dee80112a42e29998197e4`，Mach-O arm64）补做字节级扫描：`timing_probe`、`checked_probe`、`timing_probe_synthetic` **全部 ABSENT**（原扫描清单遗漏后两项，本次补齐）。 |
| 是否引入新的生产绕过路径 | **否** | `checked_with`（`trust.rs:154`）为模块私有函数，仅被 `checked`（生产传空闭包 `&mut (|| {})`，`trust.rs:148`）与 `cfg(test)` 探针调用；生产门禁体（符号链接/特殊文件、`O_NOFOLLOW_ANY`、uid/euid/gid、mode、ACL、`fstatfs` 本地卷、`raw_meta(&m) != raw_meta(&before)`）**一字未改**；生产注入点为空操作，不产生可调用的绕过入口。 |

### 4.2 信息级观察（不需修复）

- **O-1**：R7-4 的注入点位于**单条目层**（`checked` / `entry_unchanged`），未在整树 `manifest()` 递归内部注入。因规则函数共享且 `manifest` 直接调用 `entry_unchanged`，判定逻辑不存在分歧风险；但「整树遍历中途发生变化」的端到端断言并不存在。
- **O-2**：`entry_unchanged` 现在先取 `path.symlink_metadata()` 再比较（原实现对描述符不等的情形会短路）。若路径在检查期间被删除，错误文案由 `检查期间文件变化` 变为底层 io 错误。两者**均为拒绝**，接受条件不变。

**D4-1 判定：关闭。**

---

## 5. D4-2 —— 锁竞争处理（含新发现 D-FIX-R1）

### 5.1 具名要求复审

| 复审问题 | 结论 | 依据 |
|---|---|---|
| 锁竞争处理是否仅限测试 | **是** | `trust_retry_lock`（`tests.rs:1651`）、`recover_retry` / `recover_retry_with_audit`（`tests.rs:1668-1683`）全部位于 `#[cfg(test)] mod tests`（`mod.rs:22-23`）；本轮 diff 未触及 `ledger.rs` 与 `recovery.rs`，生产锁语义未改。 |
| 重试是否有明确边界 | **是（形式上）** | 200 次 × 10ms = 2s 上界；仅在匹配条件成立时重试，其它错误原样返回；超限返回显式错误 `账本锁持续被占用`（**失败而非通过**），不可能把持续性锁回归伪装成通过。 |

### 5.2 D-FIX-R1（低）：重试匹配条件永不成立，吸收机制实际无效

**缺陷描述**：`tests.rs:1655` 的重试条件为

```rust
Err(err) if err.to_string() == "WouldBlock" => { std::thread::sleep(...); }
```

即以 **Display** 文本比对。而账本锁竞争的真实错误来自 `ledger.rs:27` 的 `owner.try_lock()?` → `std::fs::TryLockError::WouldBlock`，经 `?` 装入 `crate::Result`（`Box<dyn Error + Send + Sync>`）。本机实测（`rustc 1.100.1`）：

```text
display=[lock acquisition failed because the operation would block]
debug=[WouldBlock]
boxed_display=[lock acquisition failed because the operation would block]
boxed_display_eq_WouldBlock=false
boxed_debug=["WouldBlock"]
```

**证据链**：

1. `boxed.to_string() == "WouldBlock"` 为 **false** → 重试条件对真实账本锁竞争**永不成立**。
2. `format!("{:?}", boxed)` 为 `"WouldBlock"`（**带引号**），与 Phase C 失败日志 `phase-c-full-rust-test-run2.log:1299` / `run3.log:1299` 的 `Error: "WouldBlock"` **逐字一致** —— 说明历史日志中的字符串是 **Debug** 形式，条件按 Debug 形式书写，故与 Display 永不相等。
3. **就地验证**：`recovery_current_resource_conflict_is_rejected`（`tests.rs:1551`）全程持有 `chat-only` 锁；若重试生效，该用例必然耗尽 2s 并返回 `账本锁持续被占用`。本次定向复跑实测 **0.61s 通过（1 passed）**，证明重试未介入。
4. **同仓库反例**：`provider_storage.rs:439-453` 的 `retry_lock` 使用 `error.to_string().to_ascii_lowercase().contains("would block")`，**可以**正确匹配真实 Display；`trust_retry_lock` 与该既有正确实现不一致。

**影响评估**：

- **安全影响：无。** 该机制仅存在于测试模块；因永不重试，它**结构上不可能掩盖任何失败**（返回首个错误原样），方向为 fail-closed。
- **缺陷影响**：Phase D 记录的 D4-2（并行 `flock` 抖动）**仍开放**；本轮 416 / 0 / 3 的通过**不可归因**于该机制（竞争在该轮未复现）；收据 §5.1「已收敛」、§9 剩余风险行「已由有界重试收敛为确定性等待」与测试结果 §4 的相应表述**与事实不符**。

**建议修复（仅测试源码 + 文档，不涉及生产源码与契约）**：

1. 将匹配条件改为与真实 Display 一致（例如 `err.to_string().to_ascii_lowercase().contains("would block")`，与 `provider_storage.rs:445` 同形），或改为对 `std::fs::TryLockError` / `io::ErrorKind::WouldBlock` 做类型化判定。
2. **不要**把故意持锁的互锁断言包入重试（如 `recovery_current_resource_conflict_is_rejected`），否则会把「即时冲突拒绝」降级为「2s 耗尽失败」，削弱断言针对性；`provider_storage.rs:436-438` 已有同样约定（「intentional interlock assertions below never retry」）。
3. 更正收据 §5.1 / §9 与测试结果 §4 的声明，使其如实描述机制与证据。
4. 修正后重跑全量回归：若竞争复现并被吸收，记录为证据；若未复现，如实记录「本轮未复现」。

**D4-2 判定：未实质关闭（需限定修正）。**

---

## 6. D4-4 —— T-29 定义一致性

| 项 | 内容 |
|---|---|
| 实施计划 v1.2 §4.5 | 「既有生产门禁测试（如 `p5_12_official_profile_fails_closed_without_synthetic_bypass`）**且** 诊断 probe（debug）编译 exit 0」；通过条件「两项同时通过」 |
| 测试矩阵 §7 | 与计划**逐字一致**；两处均保留变更记录（计划 §8、矩阵 §9） |
| 冻结契约 | `RUNTIME-TRUST-IDENTITY-CONTRACT.md` v1.1 **未修改**（diff 为空） |
| 实际断言（门禁测试） | `p5_12_official_profile_fails_closed_without_synthetic_bypass` 存在于 `tests.rs:801`；全量回归日志第 1122 行 `... ok`；本次定向复跑 `1 passed`（exit 0） |
| 实际断言（probe 编译） | `RUSTFLAGS='--cfg h1_handshake_probe' cargo check` → `Finished dev profile`（exit 0） |

**D4-4 判定：关闭**（定义、实际断言与执行结果三者一致）。

---

## 7. 回归证据核验

| 证据 | 核验方式 | 结果 |
|---|---|---|
| 新增 13 项测试 | 全量日志逐项检索 + **本次在固定 SHA 上定向重跑** | 8 项 T-11 + 5 项 R7-4 全部 ok；本次重跑 `trust_compare_rejects_a_repeated_key`（4）、`…_escape_equivalent…`（1）、`trust_compare_still_accepts`（2）、`recovery_rejects_a_repeated_key_pin_without_side_effects`（1）、`trust_timing_`（4）、`trust_checked_rejects_an_entry_replaced_before_the_open`（1）—— 全部 exit 0 |
| 完整 Rust 回归 | 复用 `logs/phase-dfix-001-full-rust-test.log`（未重复完整构建） | `416 passed; 0 failed; 3 ignored`，exit 0 |
| ARM64 Release 构建 | 复用日志 + **本次复算产物摘要与架构** | `Finished release profile`；SHA-256 `5e7ce72cccb528e4db82902eb223709f371d84b105dee80112a42e29998197e4`（与记录一致）；`Mach-O 64-bit executable arm64` |
| Release 诊断隔离 | 复用扫描 + **本次补扫 11 个符号** | 10 项诊断入口标记全部 ABSENT；补扫 `timing_probe` / `checked_probe` / `timing_probe_synthetic` / `checked_with` / `entry_unchanged` / `trust_pin_with_repeated_key` / `StrictObject` / `StrictValue` / `validate_pin_shape` / `recover_retry` / `trust_retry_lock` **全部 ABSENT** |
| Release + probe 门禁 | 复用 `phase-dfix-001-release-probe-guard.log` | 命中既有 `compile_error!`（exit 101） |
| debug probe 编译 | 复用 `phase-dfix-001-probe-debug-check.log` | `Finished dev profile`（exit 0） |
| 抖动敏感用例 | **本次定向复跑** | `recovery_transaction_failure_rolls_back_at_both_writes` 1 passed（1.23s）；`legacy_pin_is_not_an_admission_credential` 1 passed；`recovery_current_resource_conflict_is_rejected` 1 passed（**0.61s**，见 §5.2 证据 3） |
| 真实 Ledger 完整性 | **本次只读复算** | SHA-256 与本轮记录**一致（未变）**；`chat-only/` 仍仅含 `lease.sqlite3` |
| 本地证据清单 | `shasum -a 256 -c logs/SHA256SUMS-PHASE-D-FIX-001.txt` | 19 项全部 **OK** |
| 公开脱敏副本 | `shasum -a 256 -c SHA256SUMS-PUBLIC.txt` + 敏感模式扫描 | 14 项全部 **OK**；个人路径 / 真实 Ledger 摘要 / 真实 Pin 摘要 / 卷 UUID / 启动代次 UUID / scope 与 config 摘要 **零命中** |
| 真实存储 v2 Pin 形状 | 复用 `logs/phase-dfix-001-real-pin-shape.json` | `strict_shape_problems=[]`、`strict_shape_ok=true`、policy 2、51 行 |

**未执行**（按授权边界）：真实 Recovery、Codex Provider、OAuth、模型请求、重启、Keychain 读写、H3 / R2 / H4 / Wave 2 / Track B、force push、PR、merge、tag、release。

---

## 8. 缺陷与观察清单

| ID | 等级 | 范围 | 描述 | 处置 |
|---|---|---|---|---|
| **D-FIX-R1** | 低 | 仅测试源码 + 文档 | `trust_retry_lock` 以 Display 文本 `"WouldBlock"` 匹配，而真实账本锁错误的 Display 为 `lock acquisition failed because the operation would block`（Debug 才是 `"WouldBlock"`）；重试永不生效，D4-2 抖动缺陷仍开放，且交付文档声明与事实不符 | **需限定修正**（见 §5.2 建议） |
| O-1 | 信息 | 测试覆盖 | R7-4 注入点位于单条目层，无整树 `manifest()` 遍历中途变化的端到端断言 | 记录，不需修复 |
| O-2 | 信息 | 生产错误文案 | `entry_unchanged` 取值顺序变化，路径被删除时文案由 `检查期间文件变化` 变为底层 io 错误；均为拒绝 | 记录，不需修复 |
| O-3 | 信息 | 生产错误文案 | `pin_object` 对「合法 JSON 但非对象」的文案由 `pin 不是对象` 合并为 `pin 不是有效 JSON`；全仓检索无任何断言或调用点依赖原文案；恢复路径统一映射为 `目标 ledger 运行时身份不匹配` | 记录，不需修复 |

**无中/高等级缺陷**；本轮修复未引入任何新的生产绕过路径，未放宽任何门禁，未改变任何接受条件。

---

## 9. 剩余风险与未实测事项

| ID | 事项 | 状态 |
|---|---|---|
| R2 | 卷 UUID 锚跨**真实重启**稳定性 | **仍未实测**（禁止重启）；失败模式 fail-closed |
| — | 真实 Recovery | **未执行**；本轮全部恢复结论均为合成夹具结论，**不得**表述为真实 Recovery 已通过 |
| — | 真实跨卷 / 跨设备条目的端到端 `inspect` 拒绝 | 未实测；I1/I2 拒绝分支仍为单元级 + 合成注入验证 |
| — | 设备号变化拒绝 | **合成注入**（单卷沙箱无法真实构造），已在测试注释与文档标注 |
| D4-3 | Phase C 首轮编译错误日志 | **缺失且不可补造**；如实保留为证据缺口 |
| G-R7-1 | R7-1「改审计 dev 后重新序列化 pin 不变」 | 仍为间接覆盖（pin 构造不含审计），本轮未新增字面断言 |
| **D-FIX-R1** | 并行 `flock` 抖动 | **仍开放**（重试机制无效）；本轮 416/0/3 的稳定性不可归因于该机制 |
| — | 严格读取器的可达构建 | `recovery` 模块受 `cfg(any(test, h1_handshake_probe))` 门控（`mod.rs:10-16`），默认 Release 产物中该路径整体不存在；`release + probe` 仍被既有 `compile_error!` 拒绝 |

---

## 10. 远端链接

- 分支：<https://github.com/waynewayne893/Libravion/tree/minimax/macos-provider-trust-fix-001>
- 审查基线（Phase D 证据）：<https://github.com/waynewayne893/Libravion/commit/12d1fea171154ad2055b0dd78955588d286b2fac>
- Fix Source Candidate：<https://github.com/waynewayne893/Libravion/commit/7893b2f23a03aafec8e89db88ec2fc51ab4a4399>
- Evidence Commit（复审对象 HEAD）：<https://github.com/waynewayne893/Libravion/commit/a1de82ecf792c59bdbedd5eda78173e243f3fd57>
- 本报告提交：仅含本报告的公开脱敏副本与 `SHA256SUMS-PUBLIC.txt` 更新；SHA 由交付记录给出

---

## 11. 本次复审执行的定向复验（可复现）

| # | 复验 | 目的 | 结果 |
|---|---|---|---|
| 1 | 固定对象核验（HEAD / 远端 / 工作树 / diff 范围 / 契约 / 依赖） | 确认审查对象与授权范围 | 全部符合 |
| 2 | `trust.rs` / `tests.rs` 完整 diff 逐行审读 | 确认仅新增拒绝与测试 | 符合 |
| 3 | 定向重跑 13 项新增测试 + 3 项门禁/抖动相关用例 | 独立确认断言在固定 SHA 上真实执行并通过 | 全部 exit 0 |
| 4 | Release 产物摘要复算 + 架构 + 11 符号字节级补扫 | 补齐原扫描遗漏的两个测试入口 | 摘要一致；全部 ABSENT |
| 5 | 真实 Ledger 只读摘要复算 | 确认真实环境未被触碰 | 未变 |
| 6 | 本地 19 项 + 公开 14 项 SHA256 清单校验、公开敏感模式扫描 | 证据完整性与脱敏边界 | 全部 OK；零命中 |
| 7 | `std::fs::File::try_lock` 冲突错误的 Display / Debug 实测（独立小程序，产物已清理） | 判定 D4-2 重试条件是否成立 | **不成立**（D-FIX-R1） |

**本轮复审产物**（本地受限证据目录，未上传）：`PROVIDER-TRUST-FIX-D-FIX-001-M4-REVIEW.md`（本报告完整版）、`logs/m4-dfix-review-*.log`（定向复跑原始日志）、`logs/SHA256SUMS-M4-D-FIX-001-REVIEW.txt`（上述产物的 SHA-256 清单）。

**未重复执行**：完整 Rust 回归、完整 Release 构建、probe 门禁与 debug probe 编译（证据充分，按授权不重复完整构建）。
