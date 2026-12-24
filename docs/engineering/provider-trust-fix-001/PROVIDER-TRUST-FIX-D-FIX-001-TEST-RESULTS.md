# PROVIDER-TRUST-FIX-D-FIX-001-TEST-RESULTS.md

**任务**：`LIBRAVION-ENG-MAC-001-PROVIDER-TRUST-FIX-001`（Phase D-FIX-001 · 测试结果）
**执行者**：MiniMax Code · M3.1 Flash
**Fix Source Candidate**：`7893b2f23a03aafec8e89db88ec2fc51ab4a4399`（Previous：`b997cfa…02b`）
**契约**：`RUNTIME-TRUST-IDENTITY-CONTRACT.md` v1.1（**未修改**）；实施计划 v1.2（T-29 定义统一）
**回归日志**：`logs/phase-dfix-001-full-rust-test.log`（exit 0）

---

## 0. 汇总

| 指标 | 上一轮（Candidate `b997cfa`） | 本轮（Fix `7893b2f`） | 结果 |
|---|---|---|---|
| 全量 Rust 测试 | 403 passed / 0 failed / 3 ignored | **416 passed / 0 failed / 3 ignored** | exit **0** ✅ |
| 测试总数（主二进制） | 406 | **419** | +13 |
| 新增契约测试 | — | **13** | 全部 ok ✅ |
| 降低断言 / 删除用例 / 扩大 ignore | — | **0 / 0 / 0** | ✅ |
| ignore 计数 | 3 | **3** | 未变 ✅ |

新增 13 项 = **T-11 对抗性 7 项 + legacy/v3 正常路径回归 2 项 + 重复键恢复零副作用 1 项 + R7-4 端到端 5 项 − 归并**，明细见 §1。

---

## 1. 新增测试逐项（函数 / 实际断言 / 结果）

### 1.1 T-11 —— 重复 JSON 键拒绝（契约 §4.4；计划 T-11）

| # | 要求 | 测试函数（位置） | 实际断言 | 结果 |
|---|---|---|---|---|
| 1 | stored v2 Pin 重复键 | `trust_compare_rejects_a_repeated_key_in_the_stored_pin`（`tests.rs:2285`） | 构造 policy-2 stored pin，插入重复 `"provider":"codex"`；断言 `compare_pins(&repeated, &pin).is_err()` | ok |
| 2 | current v3 Pin 重复键 | `trust_compare_rejects_a_repeated_key_in_the_current_pin`（`:2296`） | current pin 插入重复 `"provider":"codex"`；断言**双向** `is_err()` | ok |
| 3 | 重复键**相同值** | `trust_compare_rejects_a_repeated_key_with_equal_values`（`:2307`） | 插入 `"policy":3`（与原值相同）；断言双向 `is_err()` | ok |
| 4 | 重复键**不同值** | `trust_compare_rejects_a_repeated_key_with_different_values`（`:2317`） | stored policy-2 pin 前置 `"policy":3`（先读 3 / 后读 2）；断言 `is_err()` | ok |
| 5 | **转义后等价**的重复键 | `trust_compare_rejects_an_escape_equivalent_repeated_key`（`:2330`） | 插入 `"pol\u0069cy":3`（解码后与 `"policy"` 同键）；断言双向 `is_err()` | ok |
| 6 | 正常 v2→v3 兼容仍通过 | `trust_compare_still_accepts_a_valid_legacy_pair`（`:2341`） | `compare_pins(&legacy, &pin)?` 必须返回 `LegacyDeviceRenumbered{stored_dev, volume_uuid}`，且两者分别等于审计 dev−1 与审计卷 UUID | ok |
| 7 | 正常 v3 精确等值仍通过 | `trust_compare_still_accepts_an_identical_v3_pair`（`:2359`） | `compare_pins(&pin, &pin)? == PinMatch::Identical` | ok |
| 8 | 含重复键的历史 Pin **无法通过合成 Recovery**，且**无事务副作用** | `recovery_rejects_a_repeated_key_pin_without_side_effects`（`:2367`） | 将 approval+runtime 的 pin 改为含重复键的 policy-2 串；恢复必须 `Err("目标 ledger 运行时身份不匹配")`；**ledger 快照逐字段不变**、**账本文件 SHA 不变** | ok |

> 构造辅助：`trust_pin_with_repeated_key`（`tests.rs:2259`）在**原始文本**中插入重复键对（可前置或后置），因为由解析值构造的 Map 已无法呈现重复。

### 1.2 R7-4 —— 即时变化检测的端到端拒绝（契约 §8 R7-4；计划 §4.1）

| # | 要求 | 测试函数（位置） | 实际断言 | 结果 |
|---|---|---|---|---|
| 1 | 文件身份发生变化时拒绝 | `trust_timing_rejects_a_replaced_entry`（`tests.rs:2401`） | 在 open 与复核之间用 `fs::rename` 把**不同 inode** 放到同一路径；断言 `Err("检查期间文件变化")` | ok |
| 2 | dev/inode 比较异常时拒绝（真实 inode 变化） | 同上 + `trust_checked_rejects_an_entry_replaced_before_the_open`（`:2442`） | 在 `checked()` 的路径快照与 open 之间换 inode；断言 `Err("所有权或权限不可信")`（生产门禁文案） | ok |
| 3 | 检查期间文件发生变化时拒绝 | `trust_timing_rejects_a_metadata_change`（`:2417`） | 复核前改动权限（mode 变更，同时改变 ctime/mtime）；断言 `Err("检查期间文件变化")` | ok |
| 4 | 正常未变化文件仍可通过 | `trust_timing_accepts_an_unchanged_entry`（`:2432`） | 空注入下 `timing_probe` 必须 Ok | ok |
| 5 | **设备号变化的合成注入**（单卷沙箱无法真实构造） | `trust_timing_rejects_a_synthetic_device_change`（`:2459`） | 对**同一条生产规则**注入合成元数据：dev 变化 → 拒绝；ino 变化 → 拒绝；路径身份变化 → 拒绝；未变化 → 通过。**明确标注为合成注入**，不冒充真实跨卷或重启实测 | ok |

> 既有 `trust_toctou_metadata_keeps_device_and_inode`（字段构成断言）保留不变，与本组端到端测试互补。

---

## 2. 契约要求 → 测试函数 → 实际断言 → 原始执行结果

| 契约条款 | 测试函数 | 实际断言 | 原始结果 |
|---|---|---|---|
| §4.4「重复键」 | §1.1 的 1–5、8 | 重复键（含转义等价）在比较前被拒绝 | ok |
| §4.4「键集多/少任何键」 | `trust_compare_rejects_foreign_key_sets`（既有） | 增删键 → `Err` | ok |
| §4.4「字段类型不符」 | `trust_compare_rejects_wrong_field_types`（既有） | 浮点/字符串/null/布尔 → `Err`（现由严格结构校验在解析期拒绝） | ok |
| §4.4「非法 UUID」 | `trust_compare_rejects_non_uniform_or_invalid_anchors`（既有） | 非规范锚/非 uniform → `Err` | ok |
| §3.4 I4（行形状与摘要格式） | `validate_pin_shape`（`trust.rs:607`） | 行 2/3、行首字符串、identity 11 槽、槽 1..10 整数、摘要 64 位小写十六进制 | 生效（结构非法即拒绝） |
| §3.4 I5（TOCTOU 用 raw_meta） | `trust_timing_*` / `trust_checked_*` | 生产规则比较含 dev+ino 的 `raw_meta` 全量快照 | ok |
| §3.5 v3→v3 仅精确等值 | `trust_compare_still_accepts_an_identical_v3_pair` + 既有 `trust_compare_rejects_v3_*` | 相同 → Identical；任一差异 → Err | ok |
| §4.3 L1–L10（legacy 接受条件） | `trust_compare_still_accepts_a_valid_legacy_pair` + 既有全部 legacy 用例 | 合法 legacy 仍被接受；`compare_legacy_pins` **一行未改** | ok |
| §5 门禁顺序与事务 | 既有 `recovery_*` 全组（本次仅包入有界重试） | 文案、快照、事务后断言保持 | ok |
| §3.2 审计不进入决策 | `recovery_audit_fields_do_not_change_the_decision`（既有） | 判定字段全等，仅审计字段不同 | ok |
| §8 R7-1…R7-3、R7-5…R7-7 | 既有全部 trust_/recovery_ 用例 | 未回退 | ok |

---

## 3. 全量回归与构建门禁（本轮原始执行结果）

| 项 | 退出码 | 结果 |
|---|---|---|
| `cargo test --offline --locked` | **0** | `running 419 tests` → `test result: ok. 416 passed; 0 failed; 3 ignored`（78.53s） |
| 默认 ARM64 Release | **0** | `Finished release profile`；Mach-O 64-bit arm64；SHA-256 `5e7ce72cccb528e4db82902eb223709f371d84b105dee80112a42e29998197e4` |
| Release 标记扫描 | 0 | 10 项诊断入口标记 **ABSENT**；新增生产字符串 `pin 结构无效` / `pin 根级字段类型无效` / `pin 内容摘要无效` / `pin 键集不符` / `compare_pins` / `StrictObject` / `timing_probe` / `metadata_unchanged` 亦 **ABSENT** |
| `release + h1_handshake_probe` | **101** | 命中既有 `compile_error!`：`The H1 handshake diagnostic probe is forbidden in release builds` |
| debug probe 编译 | **0** | `Finished dev profile` |
| 真实存储 v2 Pin 严格结构校验（只读） | 0 | `strict_shape_problems=[]`、`strict_shape_ok=true` |

---

## 4. 本轮迭代记录（真实执行）

| 轮次 | 执行 | 结果 |
|---|---|---|
| 1 | 编译检查 | 2 次编译错误（闭合括号遗漏；`dyn FnMut()` 未满足 `Sized`），同轮修正 |
| 2 | 定向测试 | `trust_` 31 passed；重复键 recovery 1 passed；准入用例 1 passed |
| 3 | **首轮全量回归** | **415 passed / 1 failed / 3 ignored** —— `recovery_transaction_failure_rolls_back_at_both_writes` 报 `WouldBlock`（既有并行 `flock` 瞬时竞争类，与 Phase C run2/run3 同现象）。**隔离运行通过**（`1 passed`），确认为瞬时竞争 |
| 4 | 处置后全量回归 | **416 passed / 0 failed / 3 ignored**，exit 0 ✅ |

处置内容即 D4-2：把恢复调用与夹具账本打开统一包入**既有**有界重试（200 × 10ms 上界，仅吸收 `WouldBlock`，其它错误原样返回，超限显式失败）。**未降低断言、未删除用例、未扩大 ignore 范围，未修改生产锁语义。**

> **更正（Phase D-FIX-002，依据 M4 复审发现 D-FIX-R1）**
>
> 本节原声明「有界重试吸收并行 `flock` 瞬时竞争」**不成立**。原条件 `err.to_string() == "WouldBlock"`
> 比对的是**显示形式**，而真实账本锁竞争（`ledger.rs` 的 `owner.try_lock()?` → `std::fs::TryLockError::WouldBlock`）
> 的 Display 为 `lock acquisition failed because the operation would block`，`WouldBlock` 只是它的 **Debug** 形式；
> 因此该重试分支**从未进入**，D4-2 记录的抖动缺陷在本轮结束时**仍然开放**，本轮全量回归的通过也不可归因于该机制。
> Phase D-FIX-002 已改为按错误**类型**判定（`TryLockError::WouldBlock` / `io::ErrorKind::WouldBlock`，沿 `source()` 链），
> 并补齐 5 项确定性专项测试；详见 `PROVIDER-TRUST-FIX-D-FIX-002-RECEIPT.md` 与 `PROVIDER-TRUST-FIX-D-FIX-001-M4-REVIEW.md`。
> 本段为如实更正；历史日志与既有结论未被改写，也未补造。

---

## 5. 未覆盖与未实测（明确声明）

1. **卷 UUID 锚跨真实重启稳定性未实测**（禁止重启）。R2 保留。
2. **真实 Recovery 未执行**：本轮所有恢复相关结论均在合成夹具内取得，不构成真实 Recovery 已通过。
3. **真实跨卷/跨设备条目的端到端 `inspect` 拒绝未实测**：I1/I2 的拒绝分支仍为单元级 + 合成注入验证（同 M4 审查 G1/G2）。
4. **设备号变化的拒绝为合成注入**：单卷沙箱无法真实构造，已在测试注释与收据中标注。
5. **Phase C 首轮编译错误日志缺失**，未补造（D4-3）。
6. **R7-1 的字面「改审计 dev 后重新序列化 pin 不变」仍为间接覆盖**（pin 构造不含审计），本轮未新增字面断言。
