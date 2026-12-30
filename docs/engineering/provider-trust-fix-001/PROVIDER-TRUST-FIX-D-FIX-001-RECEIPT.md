# PROVIDER-TRUST-FIX-D-FIX-001-RECEIPT.md

**任务**：`LIBRAVION-ENG-MAC-001-PROVIDER-TRUST-FIX-001`（Phase D-FIX-001 · 限定范围安全缺陷修复）
**执行者**：MiniMax Code · M3.1 Flash
**战略状态（进入本轮）**：`SECURITY_FIX_REQUIRED`
**最终状态**：**`READY_FOR_M4_TARGETED_REVIEW`**
**记录时间**：2026-12-23（America/Los_Angeles）

| 项 | 值 |
|---|---|
| Repository | `waynewayne893/Libravion` |
| Branch | `minimax/macos-provider-trust-fix-001` |
| Previous Source Candidate | `b997cfa792d1200b3315bcb3d43e969de39bb02b` |
| Previous Evidence HEAD | `12d1fea171154ad2055b0dd78955588d286b2fac` |
| **Fix Source Candidate** | **`7893b2f23a03aafec8e89db88ec2fc51ab4a4399`** |
| 提交方式 | 从 `12d1fea` fast-forward 追加；未重写历史、未丢弃已有审查证据 |
| 本轮修改文件 | 仅 `trust.rs`（生产源码）与 `tests.rs`（测试源码） |
| 本轮性质 | 限定范围修复；未新增安全决策；未改 Ledger Schema；未新增 CLI 参数；未改生产锁语义；未放宽任何门禁 |

---

## 1. 结论

- **D3-1 已修复**：决策 Pin 改由严格读取器解析，重复键（含转义后等价的重复键）在任何比较发生之前被拒绝；嵌套对象同样被拒绝。键集、字段类型、policy、条目、身份槽与摘要的既有语义全部保留；**legacy 接受条件与 v3 精确等值门禁均未改变**。
- **D4-1 已修复**：即时变化检测现在是一条生产规则（`entry_unchanged` / `metadata_unchanged`），`manifest()` 使用它，测试通过**确定性注入点**驱动同一条规则；并新增 `checked()` 的开前/开后身份比较拒绝测试。无法在单卷沙箱内真实构造的设备号变化，已**明确标注为合成注入**。
- **D4-2（已由 Phase D-FIX-002 更正）**：本轮原声明「并行 `flock` 瞬时竞争统一由既有**有界**测试重试吸收」**不成立**——该重试的匹配条件写成了错误的显示形式，分支从未进入，D4-2 在本轮结束时**仍然开放**。详见 §5.1 更正块与 `PROVIDER-TRUST-FIX-D-FIX-002-RECEIPT.md`。
- **D4-4 已对齐**：T-29 在计划、测试矩阵与实际执行中的定义统一，并保留变更记录。
- **D4-3 已记录**：首轮编译错误日志缺失的事实被如实记录，**未补造任何历史日志**。
- 全量桌面 Rust 回归：**416 passed / 0 failed / 3 ignored**，exit **0**（上一轮 403 / 0 / 3，本轮新增 13 项契约测试）。
- 默认 ARM64 Release 构建 exit 0；诊断入口标记扫描 10 项全部 **ABSENT**；`release + h1_handshake_probe` 仍被既有 `compile_error!` 拒绝（exit 101）；debug probe 编译 exit 0。
- 真实 Ledger 前后 SHA-256 均为 `<LEDGER_SHA_PREFIX_REDACTED>…14fec`；`chat-only/` 仍仅含 `lease.sqlite3`；未执行真实 Recovery / Codex / OAuth / 重启。

---

## 2. 前置核验（开始前）

| 项 | 结果 |
|---|---|
| 本地 HEAD | `12d1fea171154ad2055b0dd78955588d286b2fac` |
| 远端分支 HEAD | `12d1fea…2fac`（与本地一致） |
| 分支 | `minimax/macos-provider-trust-fix-001` |
| 工作树 | clean（0 行改动） |
| 原 Source Candidate 源码一致性 | `git diff b997cfa HEAD -- apps/desktop/src-tauri/src` → **空** ✅ |
| 必读文档 | 已读取 `docs/engineering/provider-trust-fix-001/` 下的契约、计划、M4 审查报告与测试矩阵 |

---

## 3. FIX-A — D3-1 重复 JSON 键拒绝

### 3.1 修复前后差异

**修复前**（`trust.rs:519-535` / Candidate）：

```rust
fn pin_object(pin: &str) -> Result<serde_json::Map<String, Value>> {
    let value: Value =
        serde_json::from_str(pin).map_err(|_| "pin 不是有效 JSON".to_string())?;
    let object = value.as_object().ok_or_else(|| "pin 不是对象".to_string())?;
    if object.len() != PIN_KEYS.len() { return Err("pin 键集不符".into()); }
    for key in PIN_KEYS { if !object.contains_key(key) { return Err("pin 键集不符".into()); } }
    Ok(object.clone())
}
```
→ 普通 JSON Map 在解析阶段即把重复键折叠（后者胜），`object.len()` 只统计**唯一键**，因此「唯一键恰为 9 且含重复键」的 Pin 可通过键集校验。

**修复后**（`trust.rs:574-661`）：

```rust
fn pin_object(pin: &str) -> Result<serde_json::Map<String, Value>> {
    let mut deserializer = serde_json::Deserializer::from_str(pin);
    let parsed: StrictObject = serde::Deserialize::deserialize(&mut deserializer)
        .map_err(|_| "pin 不是有效 JSON".to_string())?;
    deserializer.end().map_err(|_| "pin 不是有效 JSON".to_string())?;
    if parsed.repeated_key { return Err("pin 键集不符".into()); }   // 重复键
    if parsed.nested_object { return Err("pin 结构无效".into()); }  // 非法嵌套对象
    let object = parsed.object;
    if object.len() != PIN_KEYS.len() { return Err("pin 键集不符".into()); }
    for key in PIN_KEYS { if !object.contains_key(key) { return Err("pin 键集不符".into()); } }
    validate_pin_shape(&object)?;
    Ok(object)
}
```

严格读取器（`trust.rs:663-712` / `714-861`）：

```rust
// A decision pin is read by a strict reader. A generic JSON map would
// collapse a repeated key before the key set could be checked, so the reader
// remembers every decoded key it has seen. Keys that decode to the same
// string are the same key, including the escaped spellings of a key.
impl<'de> serde::Deserialize<'de> for StrictObject {
    fn visit_map<A>(self, mut access: A) -> ... {
        let mut seen: BTreeSet<String> = BTreeSet::new();
        let mut repeated_key = false;
        while let Some(key) = access.next_key::<String>()? {
            if !seen.insert(key.clone()) { repeated_key = true; }
            let value: StrictValue = access.next_value()?;
            object.insert(key, value.value);
        }
        ...
    }
}
```

- 键由 serde_json **解码后**才交给读取器，因此 `"policy"` 与 `"pol\u0069cy"` 被识别为**同一个键** ✅（等价转义形式）。
- `StrictValue`（`trust.rs:714-861`）只接受字符串/数字/布尔/null/数组；遇到**嵌套对象**即置位拒绝（`pin 结构无效`），确保任何值都不携带第二种解释。
- `validate_pin_shape`（`trust.rs:607-661`）按契约 I3/I4/L5/L6 校验：7 个根级字段为字符串、`policy` 为整数、`files` 为数组、行形状 2 或 3、行首为路径字符串、identity 长度 11、槽 1..10 为整数、摘要为 64 位小写十六进制。

### 3.2 接受条件未改变的论证

- **键集合**：仍由 `PIN_KEYS`（9 键）与「多/少任一键即拒绝」决定，未放宽。
- **legacy 接受条件（L1–L10）**：`compare_legacy_pins`（`trust.rs:879+`）**一行未改**。新增的结构校验只要求「已通过比较的 Pin 必然满足」的属性：L3 使根级字段与 current 逐位相等（故必为字符串/整数），L4/L5 使行首为路径字符串、行形状 2/3、摘要与 current 逐位相等（故为字符串），L6/L7 使 identity 长度 11、槽 1..10 为整数、槽 0 为整数，L8 使 current 槽 0 为规范 UUID 字符串。因此**任何原先被 legacy 接受的 pair 仍然被接受**，且只有结构非法的 Pin 被新增拒绝。
- **v3→v3 精确等值**：`(3,3)` 仍只比较原始字符串（`stored == current`），未放宽；严格解析只增加了拒绝。
- **无第三方依赖**：仅使用既有 `serde`（derive 已在 `Cargo.toml:16`）与 `serde_json`（`:17`），`Cargo.toml` / `Cargo.lock` **零改动**。
- **错误文案**：重复键归入既有 `pin 键集不符` 语义；新增 `pin 结构无效`、`pin 根级字段类型无效`、`pin 内容摘要无效` 三条细分原因，仅用于单测断言；恢复路径仍统一映射为 `目标 ledger 运行时身份不匹配`（`recovery.rs:216-217` 未改）。

### 3.3 证据

| 证据 | 位置 |
|---|---|
| 严格读取器 | `trust.rs:663-712`（`StrictObject`）、`trust.rs:714-861`（`StrictValue`） |
| 解析入口 | `trust.rs:574-605`（`pin_object`） |
| 结构校验 | `trust.rs:607-661`（`validate_pin_shape`） |
| 既有比较逻辑未改 | `trust.rs:854-1010`（`compare_pins` / `compare_legacy_pins`） |
| 真实存储 v2 Pin 通过新校验 | `logs/phase-dfix-001-real-pin-shape.json`：`strict_shape_problems=[]`、`strict_shape_ok=true`、51 行、policy 2、Ledger 前后 SHA 一致 |

---

## 4. FIX-B — D4-1 TOCTOU 实际拒绝路径

### 4.1 修复前后差异

**修复前**（`trust.rs:310-314`）：判定表达式内联在 `manifest()` 中，`checked()` 为模块私有函数，测试无法从 `chat::tests` 触达该分支。

**修复后**：

```rust
// trust.rs:147-152
fn checked(path: &Path) -> Result<File> {
    checked_with(path, &mut (|| {}))
}

// trust.rs:154-181  — between 在路径快照与 open 之间运行；生产为空操作
fn checked_with<F: FnMut() + ?Sized>(path: &Path, between: &mut F) -> Result<File> { ... }

// trust.rs:327-339
fn entry_unchanged(f: &File, path: &Path, snapshot: &Metadata) -> Result<()> {
    let snapshot = raw_meta(snapshot);
    if !metadata_unchanged(&raw_meta(&f.metadata()?), &raw_meta(&path.symlink_metadata()?), &snapshot) {
        return Err("检查期间文件变化".into());
    }
    Ok(())
}

// trust.rs:341-343  — 规则本体：dev/ino 在快照内
fn metadata_unchanged(descriptor: &Value, path_meta: &Value, snapshot: &Value) -> bool {
    descriptor == snapshot && path_meta == snapshot
}
```

- `manifest()` 尾判定改为调用 `entry_unchanged(&f, path, &m)?`（`trust.rs:318`），**表达式与基线逐项等价**（dev + ino + 其余 9 项元数据全量比较），语义未变。
- `checked()` 的门禁体一字未改（符号链接/特殊文件、O_NOFOLLOW_ANY、uid/euid/gid、mode、ACL、fstatfs 本地卷、`raw_meta(&m) != raw_meta(&before)`），仅多出一个**生产为空操作**的注入点。
- 三个测试入口均为 `#[cfg(test)]`，**在生产构建中不存在**：
  - `trust.rs:348-354` `timing_probe(path, between)`：生产 `checked` → 快照 → 注入 → 生产 `entry_unchanged`。
  - `trust.rs:356-359` `checked_probe(path, between)`：生产 `checked_with`。
  - `trust.rs:361-371` `timing_probe_synthetic(descriptor, path_meta, snapshot)`：对**同一条**生产规则注入合成元数据。

### 4.2 确定性说明

- 全部注入点都在**确定的调用位置**执行（无 sleep、无随机、无概率竞争）：替换用 `fs::rename` 原子换 inode，属性改动用 `fs::set_permissions`。
- 「设备号变化」在单卷沙箱内**无法真实构造**，因此该项由 `timing_probe_synthetic` 以**合成注入**验证，并在测试注释与本报告中明确标注为**合成注入**，不冒充真实跨卷或重启实测。

---

## 5. FIX-C — 低等级问题收尾

### 5.1 D4-2（瞬时锁竞争）

> **更正（Phase D-FIX-002，依据 M4 复审发现 D-FIX-R1）**
>
> 本节原声明「有界重试吸收并行 `flock` 瞬时竞争」**不成立**。原条件 `err.to_string() == "WouldBlock"`
> 比对的是**显示形式**，而真实账本锁竞争（`ledger.rs` 的 `owner.try_lock()?` → `std::fs::TryLockError::WouldBlock`）
> 的 Display 为 `lock acquisition failed because the operation would block`，`WouldBlock` 只是它的 **Debug** 形式；
> 因此该重试分支**从未进入**，D4-2 记录的抖动缺陷在本轮结束时**仍然开放**，本轮全量回归的通过也不可归因于该机制。
> Phase D-FIX-002 已改为按错误**类型**判定（`TryLockError::WouldBlock` / `io::ErrorKind::WouldBlock`，沿 `source()` 链），
> 并补齐 5 项确定性专项测试；详见 `PROVIDER-TRUST-FIX-D-FIX-002-RECEIPT.md` 与 `PROVIDER-TRUST-FIX-D-FIX-001-M4-REVIEW.md`。
> 本段为如实更正；历史日志与既有结论未被改写，也未补造。

- 进入本轮前的首轮全量回归在 `recovery_transaction_failure_rolls_back_at_both_writes` 出现 `WouldBlock`（`logs/phase-dfix-001-full-rust-test.log` 首次运行记录）；该用例**隔离运行通过**，确认为既有并行 `flock` 瞬时竞争类（与 Phase C run2/run3 记录的现象同类）。
- 处置（**未修改生产锁语义**）：
  - `tests.rs:1330`：共享夹具 `RecoveryFixture::new` 的账本打开改用既有 `trust_retry_lock`（D4-2 首选的「独立测试夹具」路径）。
  - `tests.rs:1590/2076/2125/2374`：夹具账本打开改用 `trust_retry_lock`。
  - `tests.rs:1668-1683`：新增 `recover_retry` / `recover_retry_with_audit`，把恢复调用统一包进**既有**有界重试（200 次 × 10ms = 2s 上界；仅吸收 `WouldBlock`；其它错误原样返回；超限返回显式错误 `账本锁持续被占用`）。**更正：该重试在本轮中从未吸收任何锁竞争（匹配条件使用了错误的显示形式），已由 Phase D-FIX-002 修复。**
  - `tests.rs:2165/2174/2180/2187`：`legacy_pin_is_not_an_admission_credential`（D4-2 指定用例）的四次账本打开改用 `trust_retry_lock`。
- **未降低断言、未删除用例、未扩大 ignore 范围**：重试只在 `WouldBlock` 上生效，且无法把持续性锁回归伪装成通过。

### 5.2 D4-4（T-29 定义统一）

- 统一后的定义：**既有生产门禁测试继续通过（如 `p5_12_official_profile_fails_closed_without_synthetic_bypass`）且 诊断 probe（debug）编译 exit 0**。
- 已在 `PROVIDER-TRUST-FIX-IMPLEMENTATION-PLAN.md`（§4.5 与新增 §8 变更记录）、`PROVIDER-TRUST-FIX-TEST-MATRIX-RESULTS.md`（§7 与变更记录）与本轮测试结果文档中同步。
- 两项在 Phase C 与本轮均**实际执行并通过**（`p5_12…` 在最终回归日志中 ok；probe debug check exit 0）。

### 5.3 D4-3（编译日志缺失）

- 事实记录：Phase C 首轮的两处编译错误（`c_ulong` 未导入、`current_anchor` 移动语义）**未保留错误日志**，`logs/phase-b-cargo-check.log` 仅有修复后的检查日志。
- 本轮**未补造任何历史日志**；该项作为**证据缺口**如实记录在案，供 M4 复核时知悉。

### 5.4 D1-1 / D1-2

已获战略层限定追认，本轮**未重新修改任何生产逻辑**。

---

## 6. 测试与构建证据

| 项 | 命令 | 退出码 | 结果 |
|---|---|---|---|
| 全量桌面 Rust 回归 | `cargo test --offline --locked` | **0** | **416 passed / 0 failed / 3 ignored**（419 个测试；上一轮 403 + 13） |
| 默认 ARM64 Release | `env -u RUSTFLAGS cargo build --release --bin Libravion` | **0** | Mach-O 64-bit arm64；SHA-256 `5e7ce72cccb528e4db82902eb223709f371d84b105dee80112a42e29998197e4`（与上一轮不同，因源码已变更） |
| Release 诊断标记扫描 | `scripts/phase_c_marker_scan.py` | 0 | 10 项诊断入口标记全部 **ABSENT**；新增的 `pin 结构无效` / `pin 根级字段类型无效` / `pin 内容摘要无效` / `pin 键集不符` / `compare_pins` / `StrictObject` / `timing_probe` / `metadata_unchanged` 在默认 Release 中亦全部 **ABSENT**（死代码消除） |
| Release + probe 门禁 | `RUSTFLAGS='--cfg h1_handshake_probe' cargo check --release` | **101** | 命中既有 `The H1 handshake diagnostic probe is forbidden in release builds` |
| debug probe 编译 | `RUSTFLAGS='--cfg h1_handshake_probe' cargo check` | **0** | `Finished dev profile` |
| 真实存储 v2 Pin 严格结构校验（只读） | `scripts/phase_dfix_001_real_pin_shape.py` | 0 | `strict_shape_problems=[]` ✅ |

> 本轮 Release 构建的 460 条 warning 中，新增 3 条均为与既有同类的「never used」死代码告警（`validate_pin_shape` / `StrictObject` / `StrictValue`，因默认 Release 中恢复路径被 cfg 门控而整体消除），已由字节级扫描确认未落入产物。

**逐项测试结果见 `PROVIDER-TRUST-FIX-D-FIX-001-TEST-RESULTS.md`。**

---

## 7. 真实环境保护（只读核验）

| 项 | 之前 | 之后 |
|---|---|---|
| `chat-only/lease.sqlite3` SHA-256 | `<LEDGER_SHA_PREFIX_REDACTED>1efc81598191df77b5f3a749546e2007c37e9d0cbdbe94e672914fec` | **相同** |
| `chat-only/` 目录清单 | 仅 `lease.sqlite3`（0600） | **相同，未新增文件** |
| 认证域 / 凭据 / Keychain | — | **0 次读写**；未启动 Codex、未执行 OAuth / 重新认证 / 模型请求 |

**未执行**：真实 `--recover`、Codex Provider、OAuth、模型请求、重新认证、重启、H3 / R2 / H4 / Wave 2 / Track B、force push、PR、merge、tag、release。

---

## 8. GitHub 归档

| 项 | 值 |
|---|---|
| Previous Source Candidate | `b997cfa792d1200b3315bcb3d43e969de39bb02b` |
| **Fix Source Candidate** | **`7893b2f23a03aafec8e89db88ec2fc51ab4a4399`** |
| Evidence Commit SHA | 见 §10（随本轮证据提交落盘后由最终交付记录） |
| Remote Branch HEAD SHA | 见 §10 |
| 修复提交链接 | <https://github.com/waynewayne893/Libravion/commit/7893b2f23a03aafec8e89db88ec2fc51ab4a4399> |
| 分支链接 | <https://github.com/waynewayne893/Libravion/tree/minimax/macos-provider-trust-fix-001> |

- 修复提交仅含 `trust.rs` 与 `tests.rs`；证据提交仅含 `docs/engineering/provider-trust-fix-001/` 下的文档与脱敏证据。
- 证据提交**不改变**修复后的源码与测试（提交后以 `git diff 7893b2f HEAD -- apps/desktop/src-tauri/src` 复核为空）。

---

## 9. 剩余风险与未实测事项

| ID | 事项 | 状态 |
|---|---|---|
| R2 | 卷 UUID 锚跨**真实重启**稳定性 | **仍未实测**（本轮禁止重启）。本次 legacy 恢复不依赖 R2；后续 v3→v3 恢复依赖 R2；失败模式为 **fail-closed** |
| — | 真实 Recovery | **未执行**；本轮全部恢复结论均为合成夹具结论 |
| — | 真实跨卷/跨设备条目的端到端 `inspect` 拒绝 | **未实测**；I1/I2 的拒绝分支仍为单元级 + 合成注入验证（同 M4 审查的 G1/G2 记录） |
| — | Phase C 首轮编译错误日志 | **缺失**，未补造（D4-3） |
| G-R7-1 | R7-1 的字面「改审计 dev 后重新序列化 pin 不变」 | 仍为间接覆盖（pin 构造不含审计，语义已满足）；本轮未新增字面断言 |
| — | 并行 `flock` 抖动 | **已更正**：本轮的有界重试因匹配形式错误而**从未生效**，D4-2 在本轮结束时仍开放；已由 Phase D-FIX-002 的类型化判定与 5 项确定性专项测试修复（见 `PROVIDER-TRUST-FIX-D-FIX-002-RECEIPT.md`） |

---

## 10. 交付清单

| 文件 | 内容 |
|---|---|
| `PROVIDER-TRUST-FIX-D-FIX-001-RECEIPT.md` | 本收据 |
| `PROVIDER-TRUST-FIX-D-FIX-001-TEST-RESULTS.md` | 新增测试逐项断言与结果、契约↔测试映射、全量与门禁结果 |
| `PROVIDER-TRUST-FIX-IMPLEMENTATION-PLAN.md` | T-29 定义统一 + §8 变更记录 |
| `PROVIDER-TRUST-FIX-TEST-MATRIX-RESULTS.md` | T-29 定义统一 + 变更记录（指向本轮结果文档） |
| `logs/phase-dfix-001-*.log` | 编译、全量回归、Release、门禁、probe、标记扫描等原始日志 |
| `logs/phase-dfix-001-real-pin-shape.json` | 真实存储 v2 Pin 的只读严格结构校验 |
| `scripts/phase_dfix_001_real_pin_shape.py` | 上述只读校验脚本（可复现） |
| `logs/SHA256SUMS-PHASE-D-FIX-001.txt` | 本轮交付物 SHA-256 清单 |
| `SHA256SUMS-PUBLIC.txt`（分支内） | 公开证据清单（已随本轮更新） |
