# PROVIDER-TRUST-FIX-M4-SECURITY-REVIEW.md

**任务**：`LIBRAVION-ENG-MAC-001-PROVIDER-TRUST-FIX-001`（Phase D · 独立源码、安全契约与测试证据审查）
**执行者**：MiniMax Code · M4
**性质**：只读审查。未修改生产源码、测试源码或冻结契约；未提交新的工程 Candidate；未修改真实 Ledger 或认证环境；未执行真实 Recovery / Codex / OAuth / 模型请求 / 重新认证 / 重启；未启动 H3 / R2 / H4 / Wave 2 / Track B；未 push / merge / tag / release（Phase D 主体）。GitHub 归档依补充授权单独记录于 §12。
**审查时间**：2026-12-23（America/Los_Angeles）
**证据目录**：`<HOME>/Desktop/Libravion/macos-development/PROVIDER-TRUST-FIX-001/`

---

## 0. 审查对象与最终状态

| 项 | 值 | 核验方式（本审查独立执行） |
|---|---|---|
| Baseline | `7f6535831a610735833023c5a978149e1082c14f` | `git merge-base --is-ancestor` = 是 |
| **Candidate（固定）** | **`b997cfa792d1200b3315bcb3d43e969de39bb02b`** | `git rev-parse HEAD` |
| 分支 | `minimax/macos-provider-trust-fix-001` | `git rev-parse --abbrev-ref HEAD` |
| 工作树 | clean（`git status --porcelain` 0 行） | 本审查开始与结束各一次 |
| 实际 diff | 7 files changed, 1036 insertions(+), 26 deletions(-)；**全仓库范围**与 `apps/desktop/src-tauri/src` 范围一致（无仓外改动） | `git diff --stat` / `--name-status` |
| 提交数 | Baseline..Candidate = 1 个提交 | `git log --oneline` |
| 交付物 SHA256 清单 | `logs/SHA256SUMS-ALL.txt` 23 项 `shasum -c` **全部 OK** | 本审查重新执行 |
| 真实 Ledger | 读取前后 SHA-256 均为 `<LEDGER_SHA_PREFIX_REDACTED>…14fec` | 本审查只读（`mode=ro&immutable=1`） |

**最终状态**：**`SECURITY_REVIEW_FIX_REQUIRED`**

理由（详见 §7）：存在 **2 项中等级缺陷**——(D3-1) 冻结契约 §4.4 与实施计划 T-11 明确要求拒绝的**重复 JSON 键未被实现也未被测试**，在 legacy 比较路径上造成解析歧义；(D4-1) 契约 R7-4 明确要求**以测试证明**的「即时 TOCTOU 识别 dev/inode 异常变化」**无端到端拒绝测试**。其余 D1–D5 维度通过，另有 3 项低等级流程/证据事项需战略层追认。

**关键判断**：真实 Recovery 将走 **legacy（stored policy 2 → current policy 3）** 路径（§6），而 legacy 正是重复键歧义**唯一**可生效的路径。因此建议**先修复再执行 Phase E**，而不是带缺陷执行真实恢复。

---

## 1. 审查方法与独立复验范围

本审查**未**依据 Flash 交接摘要作出判断。所有结论均来自本审查实际读取的文件与实际执行的只读命令：

| 类别 | 实际读取 / 执行 |
|---|---|
| 冻结文档 | `RUNTIME-TRUST-IDENTITY-CONTRACT.md`（v1.1，324 行）、`PROVIDER-TRUST-FIX-IMPLEMENTATION-PLAN.md`（v1.1）、`PROVIDER-TRUST-FIX-MODEL-HANDOFF.md`（v1.1） |
| Phase B–C 交付 | `PROVIDER-TRUST-FIX-IMPLEMENTATION-RECEIPT.md`、`PROVIDER-TRUST-FIX-TEST-MATRIX-RESULTS.md`、`PROVIDER-TRUST-FIX-M4-REVIEW-HANDOFF.md` |
| 源码（候选） | `trust.rs`（642 行全文）、`recovery.rs`（465 行全文）、`ledger.rs`（全文）、`tests.rs`（新增 624 行 diff 全文）、`mod.rs` / `h1_probe.rs` / `h2_auth_probe.rs` / `provider_storage.rs` diff 全文 |
| 源码（基线） | `git show 7f65358:…/trust.rs` 全文，用于逐行对比 `checked()` / `meta()` / `manifest()` / `inspect()` |
| 原始日志 | `phase-b-cargo-check.log`、`phase-c-full-rust-test-run1..4.log`、`phase-c-audit-test-isolated.log`、`phase-c-full-rust-test-final.log`、`phase-c-release-build.log`、`phase-c-release-marker-scan.txt`、`phase-c-release-probe-guard.log`、`phase-c-probe-debug-check.log`、`t0-preflight-and-closing.txt` |
| 依赖语义 | `serde_json 1.0.157` 源码（`src/value/de.rs`、`src/map.rs`）、`Cargo.toml` / `Cargo.lock`（`preserve_order` 未启用） |
| 真实环境（只读） | 真实 Ledger 结构与键集、真实 `config.toml` 摘要、真实 scope 重建比对、当前 boot 代次、状态目录占用（`lsof`）、认证域目录元数据 |
| 历史原文还原 | 会话快照中 Phase A.1 原始文档文本（只读），用于判定「8 键 → 9 键」改动范围 |

**本轮新增的定向复验**（均只读，脚本与输出见 §11）：
1. `scripts/phase_d_ledger_readonly.py` → `logs/phase-d-ledger-readonly.json`（真实 Ledger 键集/形状/一致性）
2. `scripts/phase_d_scope_readonly.py` → `logs/phase-d-scope-readonly.json`（锁定配置与 scope 的只读重建比对）
3. 冻结文档原文还原与逐行比对（§2.2）
4. `serde_json` 重复键语义源码核证（§4.2）
5. 环境只读核验（boot / 锁占用 / 目录结构）

---

## 2. D1 — 契约一致性审查

### 2.1 真实 v2 Pin 键集合 / 冻结契约枚举 / Candidate `PIN_KEYS` 三方比对

| 来源 | 键集合 | 证据 |
|---|---|---|
| **真实 v2 Pin（Ledger `approval.pin`）** | `arch, archiveSha256, files, path, policy, provider, root, source, version` — **9 键** | `logs/phase-d-ledger-readonly.json`：`key_count=9`、`policy=2`、`files_rows=51`、行形状 `{2,3}`、42 行带摘要、identity 长度恒为 11、槽 0 全为整数且 uniform、`approval_equals_runtime_pin=true` |
| **Phase A.1 冻结契约枚举** | `archiveSha256, arch, files, path, policy, provider, root, source, version` — **9 个键名** | 契约 §3.1 |
| **Candidate `PIN_KEYS`** | `[&str; 9]`，同上 9 键，顺序一致 | `trust.rs:507-517` |

**结论**：三方**完全一致**，键集合未发生任何变化。

### 2.2 「8 键 → 9 键」是否确属文字笔误

**判定：确属文字笔误，键集合未变；但改动方式构成流程偏差（D1-1）。**

独立证据（会话快照中 Phase A.1 原始文档文本，只读还原）：

- 契约 §3.1 原文：`- **键集与 v2 完全相同（8 键）**：`archiveSha256, arch, files, path, policy, provider, root, source, version`。` —— **写「8 键」却枚举了 9 个键名**。
- 交接文档原文：`| **pin 键集（v2 与 v3 相同，8 键）** | `archiveSha256, arch, files, path, policy, provider, root, source, version` |`
- 契约 I3 原文：`键集必须恰为 8 键`；L1/L2 原文：`键集**恰好**为 8 键契约键集`。
- 实施计划 T-01 原文：`键集**恰为 8 键**`；验收标准原文：`键集恰为 8 键`。
- Flash 当轮推理记录（快照）：*"the actual ledger: keys are archiveSha256, arch, files, path, policy, provider, root, source, version → 9 keys. Yes. … So: contract says "键集恰为 8 键" in multiple places → change to "9 键"."*

因此：**计数为笔误、枚举为准**，实现采用 9 键与真实 v2 Pin 及枚举清单一致，**不构成未经授权的契约变化**。

**D1-1（低 · 流程偏差）**：三份 Phase A 冻结文档在 Phase B–C 期间被**就地修改**（文件 mtime 均为 2026-12-23 20:46，晚于 Phase A 完成时间 19:22–19:29）。Phase B–C 授权要求「以 Phase A.1 冻结契约为准」，未授权修改冻结契约文档；发现契约与实现冲突时应停止并升级，而非自行更正。

- 佐证「仅计数替换」：三份文档当前字节数（24577 / 15570 / 13926）与 Flash 在 Phase B 前置核验时记录的大小**完全一致**；`8 键`→`9 键` 为等长替换，字节数不变。
- 该改动已在收据 §6、测试矩阵 §8、交接 §7 中**如实披露**，未隐瞒。
- **建议**：战略层追认该笔误更正；本报告 §2.2 保留原始文本证据以便追溯。**不构成源码缺陷，无需修复轮次。**

### 2.3 7 个修改文件是否均在授权范围内

| 文件 | 类别 | 实际改动（逐行核对） | 授权判定 |
|---|---|---|---|
| `trust.rs` | 契约内生产源码 | FFI `fgetattrlist`、`AttrList`、`parse_anchor`、`is_canonical_uuid`、`volume_anchor`、`check_uniform`、`raw_meta`/`identity` 拆分、`DeviceAudit`、`manifest` 一致性校验、`inspect` 三元返回 + policy 3、`PinMatch`/`PIN_KEYS`/`pin_object`/`compare_pins`/`compare_legacy_pins` | ✅ 契约 §3/§4/§6 指定实现点 |
| `recovery.rs` | 契约内生产源码 | 门禁两步化、`reconcile` 传存储 pin、outcome 审计字段、`recover_for_test_with_audit` | ✅ 契约 §5 |
| `tests.rs` | 测试 | +624，27 项新测试 + `RecoveryFixture.audit` + `trust_retry_lock` | ✅ 授权 |
| `mod.rs:358` | 机械适配 | `trust::inspect(install).map(|(exe, pin, _audit)| (exe, pin))` | ✅ 纯解构，丢弃非决策审计；准入比较对象未变 |
| `h1_probe.rs:127,146` | 机械适配 | `is_ok_and(|(_, p, _audit)| p == expected_pin)`、`let (exe, pin, _audit)` | ✅ 纯解构；`recheck_runtime` 仍为同次运行内精确等值 |
| `h2_auth_probe.rs:356` | 机械适配 | `let (exe, pin, _audit)` | ✅ 纯解构 |
| `provider_storage.rs:673` | 测试夹具 | 合成 pin 字面量由 `"storage-recovery-pin"` 改为契约 9 键 policy-3 串 | ⚠️ 见 D1-2 |

**D1-2（低 · 范围）**：`provider_storage.rs` 的改动**不是**由 `inspect` 返回值变化引起（该文件不调用 `inspect`），而是由**新 pin 门禁要求契约形状**引起。Phase B–C 授权的额外文件条款字面仅覆盖「inspect 返回值变化导致的调用点适配」。该改动：

- 位于 `#[cfg(test)] mod tests` 内（diff hunk 头为 `@@ -667,7 +667,10 @@ mod tests {`），**不触及生产路径**；
- **保留原测试语义**：仅替换 pin 字面量，恢复语义（QUARANTINED → RECOVERED_BY_VERIFIED_REBOOT）与全部断言未变；原测试以「字面量精确等值」通过，新测试以 `compare_pins(v3,v3) == Identical` 通过，**判定结果等价，未降低任何断言**；
- 已在收据 §4.3 与交接 §2 中逐项记录。

**建议**：战略层追认该适配为「新门禁的必要最小适配」。**无需修复轮次。**

### 2.4 未发现未经授权的契约变化

- `ledger.rs`、`home.rs`、`policy.rs`、`product.rs`、`main.rs`、`build.rs`、`Cargo.toml`、任何 `.sql`：**diff 为空**（`git diff --name-status` 仅 7 个文件，全部在 `native/chat/`）。
- 测试矩阵称 T-08 / T-17 / T-18 在 v1.1 中已废止：**经原始文档还原核实**，Phase A.1 的 v1.1 计划 §4.1/§4.3 的 ID 清单中即已不存在 T-08/T-17/T-18（原始 T-01 行同时含「恰为 8 键」笔误，可证其为 Phase A.1 原文），**非 Phase C 期间删除**，不构成未授权削弱。

**D1 结论：通过**（含 2 项低等级需追认事项）。

---

## 3. D2 — Runtime Trust Identity 安全审查

### 3.1 `fgetattrlist` ABI / 缓冲区 / 长度 / UUID 表示 / 错误处理

| 核验点 | 实现 | 判定 |
|---|---|---|
| 函数签名 | `trust.rs:23-30`：`fgetattrlist(fd: i32, attr_list: *mut c_void, attr_buf: *mut c_void, attr_buf_size: usize, options: c_ulong) -> i32` | ✅ 与 Darwin `unistd.h` 声明一致（`size_t` / `unsigned long` 映射正确） |
| `attrlist` 布局 | `trust.rs:52-61`：`#[repr(C)] { bitmapcount: u16, reserved: u16, commonattr: u32, volattr: u32, dirattr: u32, fileattr: u32, forkattr: u32 }` = 24 字节 | ✅ 与 `struct attrlist` 一致 |
| 位图计数 | `trust.rs:48`：`ATTR_BIT_MAP_COUNT = 5` | ✅ |
| 卷 UUID 位 | `trust.rs:47`：`ATTR_VOL_UUID = 0x0004_0000` | ✅ 与 `sys/attr.h` 一致 |
| 缓冲区 | `trust.rs:107`：`let mut buf = [0u8; 64]`（≥ 20） | ✅ 有界栈缓冲，无指针逃逸 |
| 长度字段 | `trust.rs:64-84` `parse_anchor`：`buf.len() < 20` → 拒绝；`length != 20` → 拒绝 | ✅ 契约 I6 |
| UUID 表示 | `trust.rs:74-79`：按 `index ∈ {4,6,8,10}` 插入 `-`，`{byte:02X}` 大写 → `8-4-4-4-12`；破折号落在字符串位置 8/13/18/23 | ✅ 与 `is_canonical_uuid`（`trust.rs:86-96`）自洽 |
| 全零拒绝 | `trust.rs:80-82`：全 `-`/`0` → 拒绝 | ✅ |
| 返回码 | `trust.rs:120-122`：`rc != 0` → `Err("无法确认卷标识")` | ✅ |
| 二次规范校验 | `trust.rs:123-126`：解析后再过 `is_canonical_uuid` | ✅ 纵深防御 |
| 无静默 fallback | 任何失败路径均返回 `Err`，**不存在**回退到 `st_dev` 或空锚的分支 | ✅ 契约 I6 / 禁止事项 2 |

### 3.2 锚来自已验证 fd；锚与 manifest 条目绑定

`trust.rs:251-300` `manifest()`：`let mut f = checked(path)?;` → `let m = f.metadata()?;` → `let anchor = volume_anchor(&f)?;` → 行内容 `identity(&m, &anchor)` → 文件内容哈希读取**同一个 `f`**。

- 锚由**已通过 `checked()` 的文件描述符**读取（`volume_anchor` 使用 `f.as_raw_fd()`，`trust.rs:112`）。
- 同一 fd 同时提供元数据、锚与内容摘要 → **锚与该 manifest 条目强绑定**，不存在「锚取自 A、元数据取自 B」的窗口。
- 契约 I1/I2 由 `check_uniform`（`trust.rs:131-145`）在 `depth > 0` 强制：`设备号不一致` / `卷标识不一致`。**基线无此检查**（基线 `manifest` 无任何设备一致性校验），属**新增更严格门禁**，非削弱。

### 3.3 policy 3 的确定性序列化

- `trust.rs:413-424`：`json!({ "policy": 3, provider, arch, root, path, source, version, archiveSha256, files })` → `pin.to_string()`（紧凑）。
- 键序：`serde_json = "1"`（`Cargo.toml:17`），锁版本 `1.0.157`；`Cargo.toml` 与 `Cargo.lock` 中**均无 `preserve_order`**，且 `serde_json` 的依赖列表为 `itoa, memchr, serde, serde_core, zmij`（**无 `indexmap`**）→ `Map` 为 `BTreeMap`，**键按字典序**，序列化确定且与契约 §1 描述一致。
- `trust_pin_is_byte_stable_between_inspections` 实测两次 `inspect` 的 pin 逐字节相同。

### 3.4 `st_dev` / `DeviceAudit` 不进入持久化决策身份

- `identity()`（`trust.rs:216-231`）槽 0 = 锚字符串，**不含 `m.dev()`**；槽 1..10 与基线 `meta()` 完全相同。
- `DeviceAudit`（`trust.rs:235-243`）为内存对象，仅由 `manifest` 收集（`trust.rs:262-269`、`trust.rs:277`），由 `inspect` 第三返回值返回（`trust.rs:372/425`），仅用于 `recovery.rs` 的 `--out` 诊断字段（`recovery.rs:310-366`）。
- **未进入**：pin 字符串、Ledger 任何列、state 目录新文件（真实 `chat-only/` 目录本审查复核仍仅有 `lease.sqlite3`）。
- 契约 I3（pin 中不得出现 `device` 键 / 不得出现等于 `st_dev` 的整数 / 键集恰为 9 键）**由构造保证**，并由 `trust_pin_v3_shape_is_frozen`（T-01）与 `trust_pin_never_carries_device_audit`（T-05）断言。

**D2-1（信息）**：I3 无生成期运行期自检（如 `debug_assert` / 序列化后回读校验）。当前由构造保证 + 测试覆盖，**不构成缺陷**；若战略层希望 fail-closed 自检，可在修复轮顺带加入（可选）。

### 3.5 `raw_meta` 保留 dev/inode；即时变化检测未削弱

逐行对比基线（`git show 7f65358:…/trust.rs`）：

| 基线 | 候选 | 判定 |
|---|---|---|
| `fn meta(m)` = `[dev, ino, size, ctime, ctime_nsec, mtime, mtime_nsec, uid, gid, mode, nlink]` | `fn raw_meta(m)`（`trust.rs:198-214`）**内容逐字段相同** | ✅ 未变 |
| `checked()`：`meta(&m) != meta(&before)` | `checked()`：`raw_meta(&m) != raw_meta(&before)`（`trust.rs:157`） | ✅ 语义等价 |
| `manifest()` 尾部：`meta(&f.metadata()?) != identity || meta(&path.symlink_metadata()?) != identity`（`identity` 即 `meta(&m)`） | `manifest()` 尾部（`trust.rs:310-314`）：`raw_meta(&f.metadata()?) != raw_meta(&m) || raw_meta(&path.symlink_metadata()?) != raw_meta(&m)` | ✅ **语义完全等价**，仍含 dev + ino + 全部 11 项 |
| 无设备一致性校验 | 新增 `check_uniform` | ✅ 更严格 |

**结论**：TOCTOU 判定**未被削弱**，且仍以含 dev/inode 的 `raw_meta` 为准；决策 `identity` 仅用于构造 pin 行，未参与任何即时比较。

### 3.6 官方发行门禁未削弱

`checked()`（`trust.rs:146-181`）除 `meta` → `raw_meta` 改名外**零改动**：符号链接/特殊文件拒绝、`O_NOFOLLOW_ANY|O_NONBLOCK`、uid/euid/gid/egid、`mode & 0o6022`、ACL（`acl_get_fd_np` + `ENOENT` 判定）、`fstatfs` 本地卷（`flags & 0x1000`）。

`inspect()`（`trust.rs:372-425`）官方分支：ancestors `checked()`、`codex-package.json` 版本、主程序 SHA-256、包清单 SHA-256、codesign team + leaf —— 与基线**逐行一致**（diff 中该段无删除行）。非官方来源仍限制为 `cfg!(any(test, b1_ui_fixture))` 且必须位于 `/private/tmp`，否则 `不支持此来源`。

### 3.7 v3→v3 精确等值

`compare_pins`（`trust.rs:539-562`）：`(3,3)` 仅 `stored == current`（**原始字符串逐字节**）→ `Identical`，否则 `Err("pin 身份不一致")`；`(2,3)` → `compare_legacy_pins`；**其它所有组合**（含 `(2,2)`、`(3,2)`、非整数 policy）→ `Err("pin 代次组合不允许")`。**无投影比较、无忽略字段、无宽松匹配。**

### 3.8 契约 I1–I9 / R7-1…R7-7 → 源码位置

| 条款 | 源码位置 | 结论 |
|---|---|---|
| I1 设备号一致 | `trust.rs:131-145`（`check_uniform`）、`trust.rs:270-276` | ✅ |
| I2 卷标识一致 | `trust.rs:131-145`、`trust.rs:270-276` | ✅ |
| I3 pin 边界 | `trust.rs:216-231`（identity 无 dev）、`trust.rs:413-424`（9 键）、`trust.rs:507-517`（`PIN_KEYS`） | ✅（构造保证；见 D2-1） |
| I4 行形状 | `trust.rs:287`（目录行 2 元素）、`trust.rs:305`（文件行 3 元素）、`trust.rs:566-570`（legacy 侧校验） | ✅ |
| I5 TOCTOU 用 raw_meta | `trust.rs:157`、`trust.rs:310-314` | ✅ |
| I6 锚失败拒绝 | `trust.rs:64-84`、`trust.rs:99-129` | ✅ |
| I7 官方门禁不放宽 | `trust.rs:146-181`、`trust.rs:394-411` | ✅ |
| I8 inspect 唯一 pin 生产者、无新 CLI 参数、不接受调用方 pin/boot/dev/UUID | `trust.rs:372`；`recovery.rs:375-425`（`parse_cli_args` 仅 `--base/--expected-generation/--expected-scope-sha256/--expected-ledger-sha256/--out`，未知参数拒绝）；`recovery.rs:138-143`（生产入口无 pin/boot 参数） | ✅ |
| I9 审计只写允许位置 | `trust.rs:235-243`、`recovery.rs:45-53/310-366`；真实 `chat-only/` 无新文件 | ✅ |
| R7-1 v3 仅 st_dev 变化时身份不变 | `trust.rs:216-231` + T-02/T-05/R7-6 | ✅（间接覆盖，见 §5.3 G-R7-1） |
| R7-2 卷 UUID 变化拒绝 | `trust.rs:546-552`（v3 字节等值）+ `trust_compare_rejects_v3_volume_uuid_change` | ✅ |
| R7-3 其它受保护字段变化拒绝 | `trust.rs:546-552` + `trust_compare_rejects_v3_protected_field_change` | ✅ |
| R7-4 即时 TOCTOU 识别 dev/inode | 实现 `trust.rs:310-314` ✅；**测试仅覆盖字段构成，缺端到端拒绝测试** | ⚠️ 见 D4-1 |
| R7-5 合法 v3 恢复不依赖 legacy | `recovery.rs:216-217` + `recovery_v3_recovery_uses_the_identical_path` | ✅ |
| R7-6 审计不进入决策 | `recovery.rs:216`（判定不读 audit）+ `recovery_audit_fields_do_not_change_the_decision` | ✅ |
| R7-7 准入精确等值仍可用 | `ledger.rs:87`（未改）+ `ledger_begin_accepts_v3_pin_after_device_renumbering` | ✅ |

**D2 结论：通过**（1 项信息项、1 项与 D4-1 相关的测试缺口）。

---

## 4. D3 — Legacy Compatibility 与恢复事务审查

### 4.1 L1–L10 落实

| ID | 实现位置（`compare_legacy_pins`，`trust.rs:564-637`） | 判定 |
|---|---|---|
| L1 stored 恰 9 键且 policy==2 | `pin_object`（`trust.rs:519-535`：`len == 9` + 逐键存在）+ `compare_pins` `(2,3)` 分支 | ✅ |
| L2 current 恰 9 键且 policy==3 | 同上 | ✅ |
| L3 根级字段除 policy 外全等 | `trust.rs:566-573`（遍历 `PIN_KEYS` 排除 `policy`/`files`，`Value` 相等） | ✅ |
| L4 files 长度相等、顺序相同、路径逐位相等 | `trust.rs:578-583`（长度比较）+ `trust.rs:591-593`（`s_row[0] != c_row[0]`） | ✅ |
| L5 行形状一致、文件行摘要相等 | `trust.rs:587-590`（长度 2 或 3 且两侧相同）+ `trust.rs:629-633` | ✅ |
| L6 槽 1..10 逐位相等且同为整数 | `trust.rs:600-611`（两侧 `as_i64()`，任一非整数即拒绝） | ✅ |
| L7 stored 槽 0 全为整数且全等 | `trust.rs:612-618`（`as_u64()` + uniform 校验） | ✅ |
| L8 current 槽 0 全为规范大写 UUID 且全等 | `trust.rs:619-629`（`is_canonical_uuid` + uniform） | ✅ |
| L9 两侧不得出现 `device` 或契约外键 | `pin_object` 键集长度与逐键校验（`trust.rs:524-531`） | ✅ |
| L10 仅 (2,3) 允许 legacy | `trust.rs:545-553` | ✅ |

### 4.2 拒绝歧义逐项核验

| 歧义源 | 是否被拒绝 | 依据 |
|---|---|---|
| 异常类型（浮点/字符串/null/布尔） | ✅ | `as_i64`/`as_u64`/`as_str` 类型门（`trust.rs:600-629`）+ T-15 |
| 非法数字（浮点、超范围整数） | ✅ | `as_i64()` 对 `f64` 与超 `i64` 值返回 `None` |
| 未知字段 / `device` 键 | ✅ | `pin_object` 键集校验 + T-10 |
| 非法 UUID（小写、非法字符、长度不符） | ✅ | `is_canonical_uuid`（`trust.rs:86-96`）+ T-16 |
| 重复路径 | ✅ | 当前 pin 由真实目录遍历产生，不可能含重复路径；stored 含重复路径则 `s_row[0] != c_row[0]` 拒绝 |
| 错误顺序 | ✅ | 逐行 `zip` + 路径相等校验 + T-12（交换顺序） |
| 混合设备身份 | ✅ | L7 uniform + L8 uniform + T-16 |
| **重复 JSON 键** | ❌ **未被拒绝** | **见 D3-1** |

#### D3-1（中 · 契约符合性缺陷）：重复 JSON 键未被拒绝

**证据（`serde_json 1.0.157` 源码，本审查只读核证）**：

```rust
// src/value/de.rs  — ValueVisitor::visit_map
Some(KeyClass::Map(first_key)) => {
    let mut values = Map::new();
    values.insert(first_key, tri!(visitor.next_value()));
    while let Some((key, value)) = tri!(visitor.next_entry()) {
        values.insert(key, value);          // 重复键：后者覆盖前者
    }
    Ok(Value::Object(values))
}
```

```rust
// src/map.rs — Map::insert
/// If the map did have this key present, the value is updated, and the old
/// value is returned.
pub fn insert(&mut self, k: String, v: Value) -> Option<Value> { self.map.insert(k, v) }
```

`grep -rn "duplicate" src` 在该 crate 源码中**无任何命中** → 无重复键检测。

**实现侧**：`pin_object`（`trust.rs:519-535`）以 `serde_json::from_str::<Value>` 解析，随后仅以 `object.len() != PIN_KEYS.len()` 与逐键存在性校验。重复键在解析阶段被**静默折叠**（后出现者胜），`len` 只统计**唯一键**，因此 `{"policy":2,"policy":3,…9 个唯一键…}` 可通过键集校验。

**契约与计划要求**：契约 §4.4 明确将「重复键」列为拒绝条件；实施计划 T-11 明确要求测试「JSON 语法错误 / 顶层为数组 / **重复键**」。二者均**未实现、亦无测试**（现有 `trust_compare_rejects_malformed_pins` 仅覆盖 `{`、`[]`、`null`、`""`、`{}`）。

**影响评估**：

- **v3→v3 路径不受影响**：该路径比较**原始字符串**（`stored == current`），任何重复键都会破坏字节等值 → 拒绝。
- **legacy（2,3）路径受影响**：判定基于折叠后的解析值。构造含重复键的存储 pin（例如两个 `policy`、两个 `files`、或 `"pol\u0069cy"` 转义等价键）可使**代码读取的值与人工审计/其它解析器读取的值不一致** —— 这正是 D3 要求排除的「接受歧义」。
- **未证明可提权**：存储 pin 来自受保护 Ledger（`chat-only/` 0600、属主私有），且 `QUARANTINED` 分支在**任何事务之前**校验 `ledger_sha_before == expected_ledger_sha256`（`recovery.rs:222-224`）。能够写入该行者本就具备写入合规 pin 的能力。**因此本缺陷为契约符合性与审计歧义缺陷，非可利用的权限提升。**
- **与 Phase E 的耦合**：真实 Ledger 当前存储 **policy 2** pin（`logs/phase-d-ledger-readonly.json`），真实 Recovery 必走 legacy 路径 —— 即本缺陷**唯一**可生效的路径。

**最小修复建议**（不改变任何接受条件，仅增加拒绝）：

1. `trust.rs` `pin_object`：改为使用**拒绝重复键**的解析方式（例如自定义 `Deserialize`/`Visitor` 在 `visit_map` 中检测已存在键并返回 `Err`，或先以 `serde_json::Deserializer` + 自定义 `MapAccess` 包装做重复检测），错误统一归入既有 `pin 键集不符` 语义；**不得**改变 `Identical` 与 legacy 的任何接受条件。
2. `tests.rs`：为 T-11 补齐重复键断言，至少覆盖：`policy` 重复（两侧）、`files` 重复、转义等价键（`"pol\u0069cy"`）、重复键 + 合法 legacy 形状（必须 `Err`）。
3. 复跑全量回归与 Release 三项门禁，确认 `403 + 新增断言数`、`0 failed`、`3 ignored`、标记扫描全 ABSENT。

**推荐执行模型**：**M3.1 Flash**（确定性、单文件 + 测试改动、无安全决策变更）。**不需要** M4 再次设计，也**不**涉及契约变更。

### 4.3 恢复事务与门禁

| 核验点 | 位置 | 判定 |
|---|---|---|
| 当前官方运行时由本次 `trust::inspect` 重新验证 | `recovery.rs:138-143`（`recover_after_verified_reboot` 先 `boot()` 再 `trust::inspect(INSTALL)`） | ✅ C2 |
| 历史 Pin 来自受保护 Ledger，不接受调用方历史身份 | `recovery.rs:209`（`read_approval_pin`）+ 生产入口无 pin/boot 参数；`recover_for_test*` 为 `#[cfg(test)]` | ✅ |
| `approval.pin` 与 `runtime.pin` 一致性 | `recovery.rs:209-212`（精确字符串相等，错误文案 `目标 ledger 运行时身份不匹配`） | ✅ + T-22 |
| 门禁位置与顺序 | `recovery.rs:216-217`（scope 之后、QUARANTINED 分支与 `reconcile` 之前） | ✅ 与基线位置一致 |
| 错误文案统一 | `recovery.rs:217`（`map_err(|_| "目标 ledger 运行时身份不匹配")`），细分原因不入 stderr/ledger/`--out` | ✅ 契约 §4.5 |
| boot / generation / scope SHA / ledger SHA / 锁 / recovery 行 / 事务 | `recovery.rs:171-207`、`222-227`；`ledger.rs` **零改动** | ✅ |
| `reconcile` 传存储 pin 不绕过 SQL 守卫 | `recovery.rs:234` 传 `&approval_pin`；`ledger.rs:129` SQL：`WHERE lease='QUARANTINED' AND pin=? AND scope=? AND pin=(SELECT pin FROM approval WHERE id=1)` | ✅ 守卫原样生效（精确等值） |
| 历史 Pin 不被重写 | `recovery.rs:236-250` 事务后断言 `state_after.pin == state_before.pin` 等 8 项历史字段 | ✅ + T-20 |
| legacy 不进入一般准入/新 generation 审批/更新 | `compare_pins` 全仓调用点仅 `recovery.rs:216` 与 `tests.rs`；`ledger.rs:87`（`begin`）与 `Owner::approve`/`recheck`/`product.rs` 指纹**未改** | ✅ C5 + T-25 |
| `historical_volume_uuid_verified` 语义 | `recovery.rs:328-337`：`Identical` → `true`；`LegacyDeviceRenumbered` → **恒 `false`** | ✅ C7 |
| 输出扩展不泄露凭据 | `recovery.rs:45-53`：仅 pin **摘要**、设备号、卷 UUID、条目数、布尔；`--out` 以 0600 + `O_NOFOLLOW_ANY` 新建（`recovery.rs:440-448`） | ✅ 无 token/URL/Keychain 内容 |
| `--out` 已存在拒绝覆盖 | `recovery.rs:436-438` | ✅ |

### 4.4 「历史隔离状态恢复」与「新运行时授权」的区分（明确结论）

- **恢复（Recovery）** 只是把 `QUARANTINED` 代次迁移到 `RECOVERED_BY_VERIFIED_REBOOT` 并写入 `recovery(new_boot)` 行；**历史 pin 保持原值**（v2）。
- **新运行时授权（Admission）** 仍由 `Ledger::begin` 的 `SELECT 1 FROM approval WHERE pin=?`（`ledger.rs:87`）精确等值把关。由于历史 pin **不被重写**，恢复后以 **v3 pin** 发起新 generation 将得到 `缺少可信准入`，直到人工以 v3 pin 重新审批（契约 §9 R3 的预期行为）。
- 因此：**legacy 兼容仅恢复历史隔离状态，不构成任何新运行时授权**；二者在本实现中被严格分离（`compare_pins` 只在恢复路径被调用）。

**D3 结论：1 项中等级缺陷（D3-1），其余通过。**

---

## 5. D4 — 测试证据与预算审计

### 5.1 全量回归与构建证据（独立核对原始日志）

| 项 | 原始日志 | 独立核对结果 |
|---|---|---|
| 全量回归 | `logs/phase-c-full-rust-test-final.log:1296` | `test result: ok. 403 passed; 0 failed; 3 ignored`；`running 406 tests`（403+3=406 ✅）；单一测试二进制（`Running unittests src/main.rs`） |
| 基线对照 | 交接与收据声明 376/0/3 | 376 + 27 新增 = **403** ✅ 精确吻合 |
| ignore 范围 | `tests.rs` 中 `#[ignore]` 计数 | 基线 **0** / 候选 **0**；diff 中无 `ignore` 相关行 ✅ 未扩大 |
| 断言删除 | `git diff` 删除行 | 仅 **2 行**（`use` 行增加 `MetadataExt`；`let (_, pin) =` 改三元）✅ 未删除任何断言 |
| 默认 Release | `logs/phase-c-release-build.log` | `Finished release profile`；产物 `Mach-O 64-bit executable arm64`；SHA-256 `e865febb…82f0`（本审查 `shasum` 复算一致） |
| 诊断标记扫描 | `logs/phase-c-release-marker-scan.txt` | 10 项诊断入口标记全部 **ABSENT**；生产信任字符串 PRESENT；恢复/准入路径字符串在默认 Release 中 ABSENT（cfg 门控） |
| Release + probe 门禁 | `logs/phase-c-release-probe-guard.log:335-338` | `error: The H1 handshake diagnostic probe is forbidden in release builds`（既有 `compile_error!`），`could not compile … due to 1 previous error` ✅ |
| 诊断 probe 编译 | `logs/phase-c-probe-debug-check.log` | `Finished dev profile` ✅ |
| 交付物完整性 | `logs/SHA256SUMS-ALL.txt` | 23 项 `shasum -c` **全部 OK**（本审查重跑） |

### 5.2 契约要求 → 测试函数 → 实际断言 → 原始执行结果

| ID | 测试函数 | 实际断言（本审查阅读 `tests.rs` diff 原文） | 最终日志 |
|---|---|---|---|
| T-01 | `trust_pin_v3_shape_is_frozen` | `object.len()==9`、9 个键名存在、`policy==3`、无 `device` 键、每行 identity 长度 11、槽 0 为字符串且 `is_canonical_uuid`、文件行摘要 64 位十六进制、`files==audit.entries`、`audit.uniform`、`audit.volume_uuid==files[0][1][0]` | ok |
| T-02 | `trust_pin_is_byte_stable_between_inspections` | 两次 `inspect` 的 pin 逐字节相等、审计一致 | ok |
| T-03 | `trust_anchor_parser_fails_closed` | 合法缓冲 → `01020304-0506-0708-090A-0B0C0D0E0F10`；长度字段 24 / 0 拒绝；19 字节缓冲拒绝；全零 UUID 拒绝；小写与非法字符非规范 | ok |
| T-04 | `trust_uniformity_check_rejects_foreign_device_or_volume` | `check_uniform` 同 dev+同锚 Ok；异 dev 拒绝；异锚拒绝（**单元级**） | ok |
| T-05 | `trust_pin_never_carries_device_audit` | 无 `device` 键；identity 槽 1..10 与 7 个根级字段均 ≠ `audit.st_dev`；合成 legacy 含 dev+1 而 v3 pin 不含 | ok |
| T-06 | `trust_compare_accepts_identical_v3` | `compare_pins(v3,v3) == Identical` | ok |
| T-07 | `trust_compare_accepts_legacy_device_renumbering` | `LegacyDeviceRenumbered{stored_dev, volume_uuid}` 与审计一致 | ok |
| T-09 | `trust_compare_rejects_unknown_policy` | policy=1 / 4 / `"3"` / 缺失键 → `Err` | ok |
| T-10 | `trust_compare_rejects_foreign_key_sets` | 增 `device` 键（两侧）、删 `version` → `Err` | ok |
| T-11 | `trust_compare_rejects_malformed_pins` | `{`、`[]`、`null`、`""`、`{}` → `Err` | ok（**重复键未覆盖 → D3-1**） |
| T-12 | `trust_compare_rejects_manifest_shape_changes` | 改路径、交换条目顺序、删条目、目录/文件行形状互换 → `Err` | ok |
| T-13 | `trust_compare_rejects_content_changes` | 改任一文件摘要 → `Err` | ok |
| T-14 | `trust_compare_rejects_every_protected_identity_field` | 槽 1..10 逐槽变异，v3 与 legacy 两条路径共 20 个变异 → 全部 `Err` | ok |
| T-15 | `trust_compare_rejects_wrong_field_types` | 槽值改 `1.5` / `"123"` / `null` / `true` → `Err` | ok |
| T-16 | `trust_compare_rejects_non_uniform_or_invalid_anchors` | 历史 dev 非 uniform、槽 0 非 UUID 字符串、锚不统一 → `Err` | ok |
| T-19 | `trust_compare_rejects_other_policy_combinations` | `(2,2)`（同 dev 与异 dev）→ `Err` | ok |
| R7-2 | `trust_compare_rejects_v3_volume_uuid_change` | v3→v3 仅卷锚不同，双向 `Err` | ok |
| R7-3 | `trust_compare_rejects_v3_protected_field_change` | 槽 1..10 逐槽、路径、根级 `version` → `Err` | ok |
| R7-4 | `trust_toctou_metadata_keeps_device_and_inode` | `raw_meta` 长度 11、槽 0=dev、槽 1=ino；identity 槽 0 为字符串且 ≠ `raw_meta[0]`；槽 1..10 逐位相等 | ok（**仅字段构成，缺端到端拒绝 → D4-1**） |
| R7-5 | `recovery_v3_recovery_uses_the_identical_path` | `recovered`、`pin_match=="identical"`、`stored_device==None`、`historical_volume_uuid_verified==true`、`current_device`/`current_volume_uuid` 与审计一致、`stored_pin_sha256==pin_sha256`、ledger `pin` 未变、`recoveryCount==1`、lease 目标态 | ok |
| R7-6 | `recovery_audit_fields_do_not_change_the_decision` | 篡改审计（dev+7、entries+3）前后：`pin_match`/`pin_sha256`/`stored_pin_sha256`/`lease_after`/`recovery_new_boot`/`stored_device`/`historical_volume_uuid_verified` 全等，仅 `current_device` 不同 | ok |
| R7-7 | `ledger_begin_accepts_v3_pin_after_device_renumbering` | approval 存 v3 pin → `Ledger::begin` 成功；`audit.st_dev == fs::metadata(dev)` | ok |
| T-20 | `recovery_legacy_pin_is_accepted_without_rewrite` | `recovered`、`pin_match=="legacy-device-renumbering-compatibility"`、`stored_device==Some(<ST_DEV_OLD>)`、`historical_volume_uuid_verified==false`、`stored_pin_sha256` 等于历史 pin 摘要、ledger `pin` 未变、`recoveryCount==1`、integrity ok | ok |
| T-21 | `recovery_rejects_changed_identity_without_side_effects` | 错误文案**恰好** `目标 ledger 运行时身份不匹配`；ledger 快照与**文件 SHA** 完全不变 | ok |
| T-22 | `recovery_rejects_approval_runtime_pin_disagreement` | approval=legacy / runtime=v3 → 同一文案；ledger 不变 | ok |
| T-23 | `recovery_replay_keeps_the_identical_path` | `already_recovered`、`pin_match=="identical"`、`stored_device==None`、快照不变、`recoveryCount==1` | ok |
| T-24 | 既有 7 项恢复门禁回归（同 boot / 非法 boot 与伪造 `--boot` / 目标不匹配 / 资源冲突 / 事务失败回滚 / 重放幂等 / 新 boot 成功） | 全部 ok（最终日志逐项确认） | ok |
| T-25 | `legacy_pin_is_not_an_admission_credential` | approval 存 legacy → `begin` = `Err("缺少可信准入")`；改存 v3 → `begin` 成功 | ok |
| T-26 | 全量 `cargo test --offline --locked` | 403/0/3，exit 0 | ✅ |
| T-27 | 默认 Release + 字节级标记扫描 | 构建 exit 0；10 项诊断标记 ABSENT | ✅ |
| T-28 | `RUSTFLAGS='--cfg h1_handshake_probe'` + `--release` | exit 101，命中既有 `compile_error!` | ✅ |
| T-29 | 计划 §4.5 定义为「既有生产门禁测试继续通过」；测试矩阵文档定义为「诊断 probe（debug）编译检查」 | 两者**均已验证**：`p5_12_official_profile_fails_closed_without_synthetic_bypass` 在最终日志中 ok；probe debug check `Finished dev profile` | ✅（**定义不一致 → D4-4**） |
| 27 项新增测试计数 | diff 实际新增 `#[test]` 函数 | 19 项 `trust_*` + 8 项 `recovery_*`/`legacy_*`/`ledger_begin_*` = **27** ✅ 与声明一致 | 全部 ok |

### 5.3 覆盖缺口

| ID | 缺口 | 影响 | 判定 |
|---|---|---|---|
| **D4-1（中）** | **R7-4 缺端到端拒绝测试**：`tests.rs` 全文件检索 `检查期间文件变化` **零命中**（新增与既有测试均无）。现有 `trust_toctou_metadata_keeps_device_and_inode` 仅断言 `raw_meta`/`identity` 的**字段构成**，未构造「open 后替换条目（inode 变化）或元数据变化 → `检查期间文件变化` 拒绝」。契约 §8 R7-4 与 §3.3 明确要求「以测试证明」。 | 实现侧经逐行对比基线确认**未被削弱**（§3.5）；但**契约要求的证明缺失**，且 `checked()` 为模块私有函数（`trust.rs:146`），当前无法从 `chat::tests` 直接构造该场景 | ⚠️ 需补测 |
| G1 | `check_uniform` 拒绝分支仅单元级验证（T-04）。计划 T-04 已显式授权该折中（「沙箱不可构造时用单元级一致性函数注入」），但 I1/I2 未通过 `inspect()` 端到端构造跨设备/跨卷树 | 覆盖不完整，属**已授权**的折中 | 记录 |
| G2 | `volume_anchor()` 的 FFI 失败路径（`rc != 0`、卷无 UUID）无法在夹具构造；仅 `parse_anchor` 被测。成功路径由 `trust::inspect` 在真实夹具上间接覆盖（`audit.volume_uuid` 被断言为规范 UUID 且等于首行槽 0） | 覆盖不完整，fail-closed 语义由代码审查确认 | 记录 |
| G3 | T-05 的「审计不落入 Ledger 列 / state 目录新文件」无自动化断言；由代码审查（无写入路径）+ 真实环境只读核验（`chat-only/` 仅 `lease.sqlite3`）覆盖 | 覆盖不完整 | 记录 |
| G4 | 重复键（T-11）未实现且未测试 | 与 D3-1 同源 | ⚠️ 需修复 |
| G5 | 生产入口 `recover_after_verified_reboot`（调用真实 `INSTALL`）无自动化覆盖 | 受本轮禁止项限制，属**预期** | 记录 |
| G-R7-1 | R7-1 字面要求「改变审计 `st_dev` 后重新序列化 pin 不变」；实现以 T-02（两次 inspect 逐字节相同）+ T-05（pin 无任何 dev）+ R7-6（审计不影响判定）**间接**覆盖，无字面「改审计后重序列化」测试 | 语义已满足（pin 构造不含审计），但缺字面断言 | 记录（可选补测） |

**D4-1 最小修复建议**：在 `trust.rs` 为 `checked()` 增加 `#[cfg(test)] pub(super)` 测试入口（或等价 test-only 再导出，**生产行为零变化**），在 `tests.rs` 增加确定性测试：`checked` 打开文件后以 `rename` 替换为**不同 inode** 的新文件，断言 `raw_meta(&f.metadata()?) != raw_meta(&path.symlink_metadata()?)` 成立（即 `manifest` 使用的同一判定式），并断言 `raw_meta` 槽 0/槽 1（dev/ino）参与该判定；如可行再补一个并发替换的端到端 `inspect` 拒绝测试。**推荐执行模型：M3.1 Flash。**

### 5.4 `retry_lock` 边界

- `trust_retry_lock`（`tests.rs:1651-1664`）**仅存在于测试代码**，与既有 `provider_storage.rs:439` `retry_lock` 惯例一致。
- 重试边界明确：**200 次 × 10ms = 2 秒上界**；仅对 `WouldBlock` 重试，其它错误立即返回；耗尽后返回**显式错误** `账本锁持续被占用`，**不会**把真实锁回归伪装成通过。
- 仅 `recovery_audit_fields_do_not_change_the_decision` 使用该包装（`tests.rs:2199-2212`），未降低任何断言。

**D4-2（低 · 稳定性）**：原始日志显示 `legacy_pin_is_not_an_admission_credential` 在 **run2** 曾以 `WouldBlock` 失败（`phase-c-full-rust-test-run2.log:1298-1304`），但该测试**未**加入 `trust_retry_lock`，在 run3/run4 偶然通过。因此最终 403 通过结果对**并行 `flock` 抖动**仍具敏感性；`phase-c-audit-test-isolated.log` 证明该类失败在隔离运行下可通过。**不构成安全缺陷**，但复跑时可能出现间歇失败，建议在修复轮顺带为该测试加同款重试。

### 5.5 三次编译/夹具适配迭代（按原始日志独立核对）

| 轮次 | 原始日志 | 实际失败项 | 性质 |
|---|---|---|---|
| 实现轮 1 | `phase-b-cargo-check.log`（**无 error 行**，114 warnings，`Finished dev profile`） | 收据称 `c_ulong` 未导入 + `current_anchor` 移动语义两处编译错误 | **D4-3（低）**：该两处编译错误的**错误日志未保留**，logs/ 中仅有修复后的 check 日志，无法独立复核 |
| run1 | `phase-c-full-rust-test-run1.log:1313` | `400 passed; 3 failed`：① `provider_storage_state_works_with_verified_reboot_recovery` → `目标 ledger 运行时身份不匹配`（合成 pin 非契约形状）；②③ `ledger_begin_accepts_v3_pin_after_device_renumbering`、`legacy_pin_is_not_an_admission_credential` → `账本完整性未确认`（测试构造出「未决 request + CHAT_ONLY_QUIESCED」非法 ledger 状态，被 `Ledger::open` **正确拒绝**） | 夹具/测试构造问题，非安全逻辑 |
| run2 | `phase-c-full-rust-test-run2.log:1305` | `402 passed; 1 failed`：`legacy_pin_is_not_an_admission_credential` → `WouldBlock` | 并行锁抖动 |
| run3 | `phase-c-full-rust-test-run3.log:1305` | `402 passed; 1 failed`：`recovery_audit_fields_do_not_change_the_decision` → `WouldBlock` | 并行锁抖动 |
| 隔离复验 | `phase-c-audit-test-isolated.log:880` | `1 passed; 405 filtered out` | 证明为 harness 抖动 |
| run4 | `phase-c-full-rust-test-run4.log:1295` | `403 passed; 0 failed; 3 ignored` | — |
| final | `phase-c-full-rust-test-final.log:1296` | `403 passed; 0 failed; 3 ignored` | 交付采用 |

**结论**：收据所述「安全逻辑修复 0 轮」与原始日志**一致**——所有失败均发生在新增测试代码/夹具层面（pin 形状、非法 ledger 状态、锁抖动），判定与门禁逻辑未出现失败。**但收据将 `WouldBlock` 归纳为单次迭代（"测试迭代 B"），实际发生两次（run2 与 run3）**，属记录精度问题（低）。

### 5.6 修复预算独立核查

- Phase B–C 声明：安全逻辑修复 **0 轮**；编译/夹具适配 **3 次**；剩余预算 **1 轮**。
- 本审查独立核对日志后认为：**「0 轮安全逻辑修复」与「3 次编译/夹具迭代」的叙述与原始日志一致**（run1/run2/run3/run4 + 隔离复验）。
- **本审查不自行确认剩余修复预算**（依 Phase D 指令）。本报告给出的 D3-1 与 D4-1 两项修复建议，其轮次消耗由战略层判定。
- **提示**：D4-2 的并行锁抖动若在修复轮复现，可能额外消耗确定性修复轮次。

**D4 结论：2 项中等级缺陷（D3-1 关联的 T-11 缺口 + D4-1），3 项低等级记录问题，其余通过。**

---

## 6. D5 — 恢复准入风险评估（静态 + 只读）

### 6.1 只读前提核验（本审查实际执行）

| 前提 | 只读核验结果 | 对恢复门禁的意义 |
|---|---|---|
| 真实 boot 变化 | `sysctl -n kern.bootsessionuuid` = 当前 boot；其 SHA-256 前 16 位 = `<BOOT_HASH_PREFIX_REDACTED>7299e3b2`，与 Ledger `runtime.boot` 的 `<BOOT_HASH_PREFIX_REDACTED>bb9ac5f0`（= 旧 boot）**不同** | ✅ 满足「boot ≠ 旧 boot」与 `reconcile` 的 `old ≠ boot` 条件 |
| Ledger 状态 | `lease=QUARANTINED`、`generation=1`、`request=0`、`recovery=0`、`approval==runtime pin`、`policy=2`、9 键、51 行 | ✅ 满足 QUARANTINED 分支与「无 recovery 行」 |
| 锁占用 | `lsof +D state-v1` → **无任何打开句柄**；`chat-only/` 仅 `lease.sqlite3`（0600） | ✅ `owner.try_lock()` 可获得 |
| DSH 门禁 | `dsh_live::check_workspace(base)` 要求 `<base>/dsh-live` **不存在**；`state-v1` 下仅 `chat-only`、`codex-home`、`runtime-1` | ✅ 不阻塞 |
| 锁定配置 | 只读重建 `render_locked_config` → SHA-256 与真实 `config.toml` 摘要**一致** | ✅ `write_or_verify_config` 走**校验**分支，**不写入、不重建认证域** |
| scope 一致性 | 只读重建 `build_scope` → 与 Ledger `runtime.scope` **逐字节相等**（scope SHA `<SCOPE_SHA_PREFIX_REDACTED>…`，与 T1 记录一致） | ✅ 满足「scope SHA == expected」与「`state_before.scope == scope`」 |
| 认证域结构 | `codex-home/` 已有 `sqlite`、`log`、`tmp`、`config.toml`、`installation_id`、`auth.json.lock`、`auth.lock` | ✅ `ExclusiveHome::prepare` 不会新建目录；**不触碰凭据/Keychain** |
| 当前官方运行时 | T1 证据：51 条目、42 摘要、卷 UUID 与 `getattrlist`/`diskutil` 一致；主程序与包清单 SHA 固定 | ✅ `trust::inspect(INSTALL)` 预期通过（**本轮未执行**，禁止项） |

### 6.2 是否可在不重启 / 不重新认证 / 不重建认证域的前提下完成后续 Recovery

**结论：可以。**

- **不需要再次重启**：真实 boot 变化**已经存在**（当前 boot ≠ Ledger 记录 boot），QUARANTINED 分支与 `reconcile` 的 boot 门禁均可满足。
- **不需要重新认证**：恢复路径只读取 Ledger、校验 scope、执行 `reconcile`（`UPDATE runtime SET lease` + `INSERT INTO recovery`）；`ExclusiveHome::prepare` 仅校验既有 `config.toml`（摘要已一致），**不读写** `auth.json`、Keychain 或 OAuth；`build_scope` 仅做路径与摘要校验。
- **不需要重建认证域**：`ensure_private_dir` 对已存在目录为幂等；`sqlite`/`log`/`tmp` 已存在；`config.toml` 内容与锁定渲染一致 → 走校验分支。
- **本次将走 legacy 路径**：存储 pin 为 **policy 2**，当前 pin 为 **policy 3** → `compare_pins` 返回 `LegacyDeviceRenumbered` → `pin_match="legacy-device-renumbering-compatibility"`、`historical_volume_uuid_verified=false`（C7）。T1 已证明「除槽 0 外全部逐位未变」，L1–L10 预期全部成立。

### 6.3 必须保留与必须避免的事项

| 项 | 状态 |
|---|---|
| **R2：卷 UUID 跨真实重启稳定性未实测** | **保留**。本轮禁止重启，未实测。**注意**：本次 legacy 恢复**不依赖** R2（存储 v2 pin 不含卷锚，锚为本次新鲜读取）；但**后续 v3→v3 恢复依赖 R2**。若锚变化 → v3 精确等值失败 → **fail-closed 拒绝**（不静默削弱），但恢复会被阻塞 |
| 删除 identity 槽 0 / 备选信任方案 | **未建议、未实施**。本审查明确不建议该变体 |
| 把合成测试通过描述为真实 Recovery 已通过 | **未做**。本报告全部恢复相关结论均标注为「合成夹具」或「只读前提核验」；真实 Recovery **未执行** |
| 真实 Recovery 执行入口 | **D5-1（信息）**：`run_cli` 受 `#[cfg(h1_handshake_probe)]` 门控（`recovery.rs:428`），默认 Release 不可用（release+probe 触发 `compile_error!`）。Phase E 必须使用**非 Release 的 probe 构建**，**不得**使用默认 Release 产物 |
| 恢复后准入 | 恢复不重写历史 pin → 新 generation 仍需以 **v3 pin** 重新人工审批（R3）；legacy **不**构成授权（§4.4） |

**D5 结论：前提齐备（只读核验），可进入 Phase E；但建议先完成 §7 的两项中等级修复。**

---

## 7. 缺陷清单（严重程度 / 最小修复 / 推荐执行模型）

| ID | 严重程度 | 缺陷 | 证据 | 最小修复建议 | 推荐模型 |
|---|---|---|---|---|---|
| **D3-1** | **中** | 重复 JSON 键未被拒绝（契约 §4.4 / 计划 T-11 明确要求）；legacy 路径存在解析歧义 | `trust.rs:519-535`；`serde_json 1.0.157` `src/value/de.rs` `visit_map` 与 `src/map.rs` `insert`；`tests.rs` 无重复键断言 | `pin_object` 改为拒绝重复键的解析（自定义 visitor/MapAccess），错误归入既有 `pin 键集不符`；**不改变任何接受条件**；补 T-11 重复键断言（policy/files/转义等价键/合法 legacy 形状） | **M3.1 Flash** |
| **D4-1** | **中** | R7-4 要求的「即时 TOCTOU 识别 dev/inode 异常变化」无端到端拒绝测试（`tests.rs` 中 `检查期间文件变化` 零命中） | `tests.rs` 全文检索；`trust.rs:310-314` 实现未被削弱（对比基线） | 为 `checked()` 增加 `#[cfg(test)] pub(super)` 入口（生产零变化），新增确定性测试断言 `raw_meta` 的 dev/ino 参与 TOCTOU 判定式；如可行补并发替换的 `inspect` 拒绝测试 | **M3.1 Flash** |
| D1-1 | 低 | 三份冻结契约文档在 Phase B–C 期间被就地修改（仅 `8 键`→`9 键` 计数笔误，键集合未变，字节数未变） | 快照原文还原（§2.2）；文件 mtime 20:46；当前字节数与 Phase B 前置记录一致 | **无需代码修复**；请战略层**追认**该笔误更正 | 战略层 |
| D1-2 | 低 | `provider_storage.rs` 夹具改动非由 `inspect` 签名变化引起，超出授权条款字面范围（仅 `#[cfg(test)]`，语义保留） | `provider_storage.rs:673`；diff hunk 位于 `mod tests` | **无需代码修复**；请战略层**追认**为新门禁的必要最小适配 | 战略层 |
| D4-2 | 低 | `legacy_pin_is_not_an_admission_credential` 曾 `WouldBlock`（run2）但未加重试，最终通过存在偶然性 | `phase-c-full-rust-test-run2.log:1298-1304` | 修复轮顺带加同款 `trust_retry_lock`（200×10ms 上界，不降断言） | M3.1 Flash |
| D4-3 | 低 | 首轮两处编译错误的错误日志未保留（logs/ 仅有修复后 check 日志） | `phase-b-cargo-check.log` 无 error 行 | 后续轮次保留失败日志 | M3.1 Flash |
| D4-4 | 低 | 计划 v1.1 §4.5 的 T-29 定义与测试矩阵文档的 T-29 定义不一致（两者实际均已验证） | 计划 §4.5 vs 测试矩阵 §7 | 文档对齐（无需代码改动） | M3.1 Flash |
| D2-1 | 信息 | I3 无生成期运行期自检（由构造保证 + 测试断言） | `trust.rs:216-231/413-424` | 可选：加入 `debug_assert`/序列化后回读校验 | M3.1 Flash（可选） |
| D2-2 | 信息 | `DeviceAudit.uniform` 在成功路径恒为 `true`（任何不一致即 `Err`），字段信息量有限但语义正确 | `trust.rs:262-269`、`trust.rs:131-145` | 无需改动 | — |
| D5-1 | 信息 | `--recover` 仅在 `cfg(h1_handshake_probe)` 非 Release 构建可用 | `recovery.rs:428`；`phase-c-release-probe-guard.log` | Phase E 使用 probe 构建，**不得**用默认 Release | 战略层 / Phase E |

**无「高」等级缺陷；未发现可利用的权限提升路径；未发现安全门禁被放宽、断言被降低、ignore 被扩大或用例被删除。**

---

## 8. 尚未验证的事项

| ID | 事项 | 状态 |
|---|---|---|
| R2 | 卷 UUID 锚跨**真实重启**的稳定性 | **未实测**（本轮禁止重启）。fail-closed；本次 legacy 恢复不依赖，后续 v3→v3 恢复依赖 |
| — | 真实 Recovery（`--recover`） | **未执行**；本报告仅给出只读前提核验结论 |
| — | `volume_anchor()` FFI 失败路径（`rc != 0` / 卷无 UUID） | 未在真实/夹具环境触发；由代码审查确认 fail-closed |
| — | 跨卷/跨设备条目的端到端 `inspect` 拒绝 | 未构造（沙箱限制；计划 T-04 已授权单元级折中） |
| — | `recover_after_verified_reboot` 生产入口（真实 `INSTALL`） | 无自动化覆盖（受禁止项限制） |
| — | 恢复后以 v3 pin 重新审批的完整人工流程 | 未演练（属 R3 预期行为） |
| — | 修复轮次的预算 | **本审查不确认**（交战略层） |

---

## 9. 是否建议进入 Phase E

**建议：暂不直接进入 Phase E 的真实 Recovery；先完成一轮确定性修复（D3-1 + D4-1），复审通过后再执行。**

理由：

1. **D3-1 与 Phase E 直接耦合**：真实 Ledger 存储 **policy 2** pin，真实 Recovery 必走 legacy 路径，而 legacy 是重复键歧义**唯一**可生效的路径。先修复再执行，可在真实恢复前消除该歧义。
2. **D4-1 是契约明确要求的证明**：R7-4 要求「以测试证明」即时 TOCTOU 仍识别 dev/inode 变化；当前缺该证明。补测成本低、风险小。
3. **两项修复均为「只增加拒绝 / 只增加测试」**，不改变任何接受条件、不改 Ledger schema、不改 CLI、不放宽任何门禁；预计单轮可完成。
4. Phase E 的**只读前提已齐备**（§6.1）：boot 变化已存在、锁空闲、scope 与锁定配置逐字节一致、无 recovery 行、无需重新认证或重建认证域——**修复完成后即可执行，无需再次重启**。
5. 需战略层先行**追认** D1-1（冻结文档笔误更正）与 D1-2（provider_storage 夹具适配范围）。

若战略层判定接受 D3-1/D4-1 的风险并决定先行执行 Phase E，则必须显式记录：该次真实 Recovery 在 legacy 路径上运行于「重复键未被拒绝」的已知缺陷之下。

---

## 10. Phase D 定向复验日志与证据

| 文件 | 内容 | 生成方式 |
|---|---|---|
| `logs/phase-d-ledger-readonly.json` | 真实 Ledger 只读结构核验：9 键、policy 2、51 行、行形状、槽 0 uniform、approval==runtime、计数、读取前后 SHA 一致 | `scripts/phase_d_ledger_readonly.py` |
| `logs/phase-d-scope-readonly.json` | 锁定配置与 scope 的只读重建比对（配置摘要一致、scope 逐字节相等） | `scripts/phase_d_scope_readonly.py` |
| `logs/phase-d-serde-duplicate-key.txt` | `serde_json 1.0.157` 重复键覆盖语义源码摘录与检索结果 | 本审查只读摘录 |
| `logs/phase-d-frozen-doc-evidence.md` | 冻结文档「8 键」原始文本与替换范围证据 | 本审查只读还原 |
| `logs/phase-d-env-readonly.txt` | 当前 boot、状态目录占用（`lsof`）、认证域目录元数据 | 本审查只读命令 |
| `scripts/phase_d_ledger_readonly.py` / `scripts/phase_d_scope_readonly.py` | 上述两项只读核验脚本（可复现） | 本审查编写 |
| `logs/SHA256SUMS-PHASE-D.txt` | Phase D 交付物 SHA-256 清单 | `shasum -a 256` |

> 既有 Phase A–C 证据（`logs/SHA256SUMS-ALL.txt` 23 项）本审查已重新校验全部 OK，未修改。

---

## 11. 审查边界声明

- 本轮为**只读审查**：未修改生产源码、测试源码或冻结契约；未提交新的工程 Candidate；未修改真实 Ledger 或认证环境；未执行真实 Recovery、Codex、OAuth、模型请求、重新认证或重启；未启动 H3 / R2 / H4 / Wave 2 / Track B。
- 真实 Ledger 仅以 `mode=ro&immutable=1` 打开，读取前后 SHA-256 一致；真实 `config.toml` 仅计算摘要，未输出内容；未读取 `auth.json`、Keychain 或任何凭据。
- 所有「合成夹具」结论均不构成真实 Recovery 已通过；R2 保持未实测。
- GitHub 归档与推送依**补充授权**执行，记录于 `PROVIDER-TRUST-FIX-M4-GITHUB-ARCHIVE.md`（含 Source Candidate SHA / Evidence Commit SHA / Remote HEAD SHA / 敏感信息检查 / 未上传证据及原因）。

---

## 12. 最终状态

**`SECURITY_REVIEW_FIX_REQUIRED`**

- 通过维度：D1（键集合三方一致、8→9 确属笔误、7 文件在授权范围、调用点纯机械适配）、D2（ABI/锚绑定/确定性序列化/审计隔离/TOCTOU 未削弱/官方门禁零改动/v3 精确等值）、D3 除重复键外的全部 L/C 条款与恢复事务门禁、D5 只读前提。
- 需修复：D3-1（重复键拒绝 + T-11 断言）、D4-1（R7-4 端到端 TOCTOU 拒绝测试）。
- 需战略层追认：D1-1、D1-2。
- 需战略层判定：修复预算（本审查不自行确认）。
- 保留：R2（卷 UUID 跨真实重启稳定性未实测）。
