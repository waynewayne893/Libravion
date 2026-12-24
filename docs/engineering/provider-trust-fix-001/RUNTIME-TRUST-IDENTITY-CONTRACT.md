# RUNTIME-TRUST-IDENTITY-CONTRACT.md

**版本**：v1.1（Phase A.1 补充；取代 v1.0 的 §3.2 / §4 / §6 中关于 `device` 审计块的位置规定）
**任务**：`PROVIDER-TRUST-FIX-001`（Phase A / A.1 · 信任契约）
**执行者**：MiniMax Code · M4
**固定基线**：`7f6535831a610735833023c5a978149e1082c14f`
**分支**：`minimax/macos-provider-trust-fix-001`（已在基线上检出，clean；未推送/未合并/未发布）
**本轮性质**：只补充契约。**未**修改生产源码、**未**修改真实 Ledger、**未**触碰认证凭据、**未**启动 Codex、**未**执行 OAuth/Recovery、**未**重启、**未**重复 T1 根因研究。
**证据目录**：`<HOME>/Desktop/Libravion/macos-development/PROVIDER-TRUST-FIX-001/`

---

## 0. Phase A.1 结论摘要

1. **战略层提出的问题成立，Phase A v1.0 存在真实缺陷**（已确认并修正）：
   v1.0 把 `st_dev` 保留在 **pin 顶层 `device` 审计块**，而 pin 字符串正是 **持久化决策对象**（`approval.pin` / `runtime.pin`）。设备号重新枚举后 pin 仍会变化，导致：
   - (a) `Ledger::begin` / `Owner::approve` / `Owner::recheck` / `product.rs` 指纹 / `h1_probe::recheck_runtime` 等**精确等值门禁在重启后必然误拒**；
   - (b) 与 v1.0 自身「v3 仅允许 `Identical`」的规则**自相矛盾**——合法 v3 重启会被拒绝。
2. **修正原则（按战略裁决）**：**持久化决策 Pin 本身必须跨重启稳定**；不通过普遍放宽精确等值门禁来解决问题。
3. **修正结果**：
   - **持久化决策 Pin = 纯决策身份**，**不含任何设备号数据**；键集与 v2 **完全相同**（9 键），仅 `policy` 值与 identity 槽 0 的语义/类型不同（槽 0 = 卷 UUID 锚）。
   - **非决策审计数据（`st_dev`、uniform、条目数）不进入 pin、不进入 Ledger、不新增状态文件**；仅作为**瞬时审计对象**由 `trust::inspect` 一并返回，并只在**诊断输出**（`--out`、探针收据审计段、日志）中落盘。
   - **即时 `raw_meta` / TOCTOU 继续使用 dev + inode**（不变）。
   - **v3→v3 跨重启 = 精确等值（`Identical`）**，**不依赖 legacy 兼容路径**。
   - **既有准入精确等值门禁全部原样保持**，且在重启后不再因设备号变化而误拒。
4. **历史兼容语义正式命名**：`LEGACY_DEVICE_RENUMBERING_COMPATIBILITY`，仅限正式 Recovery 路径、仅限 policy-2 存储 pin、且必须满足 §4.2 的战略限定条件；**历史 Pin 保持原值**；**不得宣称历史卷 UUID 已得到验证**。
5. **新增 R7 验收条件**（§8），含 v3→v3 稳定性、卷 UUID 变化拒绝、其它字段变化拒绝、TOCTOU 仍识别 dev/inode、合法 v3 恢复不依赖 legacy、审计字段不进入决策比较。

---

## 1. 现状事实（源码定位，基线 HEAD；未改动）

| 事实 | 位置 |
|---|---|
| identity = `[dev, ino, size, ctime, ctime_nsec, mtime, mtime_nsec, uid, gid, mode, nlink]` | `native/chat/trust.rs:88` `fn meta(&Metadata)` |
| 清单行：目录 `[path, identity]`；文件 `[path, identity, sha256hex]`（**row[2] 必须是摘要**） | `trust.rs::manifest()` |
| pin = `{policy:2, provider, arch, root, path, source, version, archiveSha256, files}`；`serde_json` 默认 BTreeMap → **键字典序**、紧凑序列化 | `trust.rs::inspect()` |
| `inspect` 现状签名 `Result<(PathBuf, String)>`；调用点：`mod.rs:357`、`h1_probe.rs:127/146`、`h2_auth_probe.rs:356`、`recovery.rs:132`、`tests.rs:1327` | 同左 |
| 官方包门禁：main SHA-256、包清单 SHA-256、codesign team + leaf、ancestors `checked()`、本地卷、ACL、所有权、权限 | `trust.rs::checked()` / `inspect()` / `verify_codesign()` |
| Ledger **存储完整 pin JSON 字符串**（非哈希） | `mod.rs:422`、`ledger.rs:39-45/82-97` |
| 恢复门禁（整串精确等值） | `recovery.rs:187` |
| 门禁顺序：pin（:187）→ QUARANTINED 分支（:192）→ `Ledger::reconcile`（:203） | `recovery.rs` |
| `reconcile` SQL 精确等值 | `ledger.rs:129` |
| `begin` SQL 精确等值 `SELECT 1 FROM approval WHERE pin=?` | `ledger.rs:87` |
| 其它**精确等值**比较点（必须保持）：`Owner::approve`（`reviewed == pin`）、`Owner::recheck`、`product.rs:171/176`、`h1_probe::recheck_runtime`（:127）、`h2_auth_probe` 同类 | `mod.rs:416-423/463-468`、`product.rs`、探针 |
| 生产准入 fail-closed：`Profile::Official::approved_package()` 返回 `BLOCKED：…` | `mod.rs:351-358` |
| 诊断入口 cfg 门禁与 release `compile_error!` | `mod.rs:6-17`、`main.rs:736-745` |

---

## 2. T1 根因（Phase A 已完成；本轮**未**重复研究，仅引用）

- macOS 重启后 APFS 数据卷 `st_dev` 由 `<ST_DEV_OLD>` 变为 `<ST_DEV_NEW>`，**51/51 条目一致**；identity 槽 1..10 与 42 个内容摘要、根级字段**逐位未变**。
- 独立复算当前 pin `<CURRENT_PIN_SHA_PREFIX_REDACTED>110691ff46a9208ec683c2efe6c9bf171b0c804541454c4ab757d616`；Ledger 存储 pin `<STORED_PIN_SHA_PREFIX_REDACTED>7eb0a925b0f4c8d167149b71e4e055b12b4990c95106feb223644763`；用存储 dev 回填后**逐字节等于**存储 pin。
- 真实 Ledger 只读核验：SHA-256 `<LEDGER_SHA_PREFIX_REDACTED>…14fec` 读取前后未变；`runtime=1, approval=1, request=0, recovery=0`；generation 1 `QUARANTINED` / `HELPER_SCOPE_UNCONFIRMED` / `WAIT:0` / `EMPTY_OBSERVED` / `UNKNOWN` / pipes=1。

### 2.1 本轮新增引用：决策 Pin 跨重启稳定性的**实测依据**

T1 证据中已计算两种「去掉设备号影响」的投影，两侧（存储 vs 当前）**完全相等**：

| 投影 | 存储侧 | 当前侧 | 相等 |
|---|---|---|---|
| 去掉 identity 槽 0（`dropSlot0`） | `<PROJECTION_SHA_PREFIX_REDACTED>ad718cf9944f565575ce4fc915669e79206ed44e61fa9abcd6fc2915` | 同左 | **是** |
| 槽 0 替换为卷 UUID 锚（`uuidAnchor`） | `<PROJECTION_SHA_PREFIX_REDACTED>46ce768f208ac0a141ad8a08293bfe2c579c7ef8b33d28d4f17da256` | 同左 | **是** |

**含义**：除槽 0（dev）外，pin 的全部内容在这次真实重启中**逐字节未变**。因此**任何只依赖这些字段 + 稳定卷锚的 pin 形状，跨该次重启都是逐字节稳定的**。这就是「持久化决策 Pin 本身跨重启稳定」的实测基础。

> 诚实边界：卷 UUID 锚的跨重启稳定性在本轮**未实测**（禁止重启）。它依据的是构造性事实（卷 UUID 存于磁盘元数据，与 `diskutil info` 同源；`st_dev` 为挂载期分配）。若锚发生变化，v3 门禁**fail-closed**（拒绝），不会静默削弱——见 §9 R2。

---

## 3. 稳定 Runtime Trust Identity 契约（pin policy 3）

### 3.1 持久化决策 Pin 的**序列化边界**（本轮澄清的核心）

**持久化决策 Pin = 纯决策身份字符串**，是 `approval.pin` / `runtime.pin` 中保存的**唯一**对象，也是所有精确等值门禁比较的对象。

- **键集与 v2 完全相同（9 键）**：`archiveSha256, arch, files, path, policy, provider, root, source, version`。
- `policy` = `3`（整数）。
- 每个条目的 identity 槽 0 = **卷 UUID 锚**（规范大写 `8-4-4-4-12` 字符串）；槽 1..10 与 row[2] 摘要**一字不改**。
- **pin 中不得出现任何设备号数据**：不得出现 `device` 键；不得出现任何等于 `st_dev` 的整数；不得出现任何非契约键。
- 因此：**pin 字符串跨重启逐字节稳定**（依据 §2.1），`Ledger::begin` / `Owner::approve` / `Owner::recheck` / `product.rs` 指纹 / `recheck_runtime` 的**精确等值门禁原样保持且不再误拒**。

```json
{"archiveSha256":"…","arch":"arm64","files":[[path,["<VOLUME_UUID_PREFIX_REDACTED>-…",ino,size,ctime,ctime_nsec,mtime,mtime_nsec,uid,gid,mode,nlink],sha256?],…],"path":"…","policy":3,"provider":"codex","root":"…","source":"official-standalone-candidate","version":"0.179.0"}
```

### 3.2 非决策审计数据的**存储与输出位置**

| 位置 | 允许 | 禁止 |
|---|---|---|
| pin 字符串 | — | **禁止**（不得含 dev / `device` 键 / 任何额外键） |
| Ledger 任何列 | — | **禁止**（schema 不变；不得新增列/行/表；不得改写历史 pin） |
| Provider state 目录新文件 | — | **禁止**（不扩大持久化面；不写入 `state-v1` 任何新文件） |
| **瞬时审计对象** `DeviceAudit`（`inspect` 的第三个返回值，内存态） | **允许** | 不得被任何判定读取 |
| **诊断输出**：`recovery --out` JSON、h1/h2 探针收据的 `deviceAudit` 段、测试与证据日志 | **允许** | 不得回流进 pin 或 Ledger |

```rust
pub struct DeviceAudit { pub st_dev: u64, pub uniform: bool, pub entries: usize, pub volume_uuid: String }
// inspect 返回值扩展为 (PathBuf, String /*pin*/, DeviceAudit)
```

- `st_dev` **没有被删除**：它仍然存在于瞬时审计对象与所有诊断输出中，**并且仍然参与所有即时 TOCTOU 比较**（§3.3）。
- 审计数据**不参与任何判定**；篡改或伪造审计数据**不能获得任何权限**。

### 3.3 即时 `raw_meta` / TOCTOU（不变）

- `raw_meta(&Metadata)` 保持现状，**含 `st_dev` 与 `ino`**。
- `checked()` 内部 open 前后比较、`manifest()` 的「检查期间文件变化」判定，**必须继续使用 `raw_meta`**（dev + inode + 全部元数据）。
- 决策 identity（`identity(m, anchor)`）**只用于构造 pin 行**，**不得**用于任何 TOCTOU 或运行期一致性比较。
- R7-4 要求以测试证明 dev/inode 异常变化仍被即时检查识别。

### 3.4 生成期不变量（否则 fail-closed）

| ID | 不变量 | 违反 |
|---|---|---|
| I1 | 所有条目 `st_dev` == 根条目 `st_dev` | 拒绝（设备号不一致） |
| I2 | 所有条目卷 UUID 锚 == 根条目锚 | 拒绝（卷标识不一致） |
| I3 | **序列化后的 pin 中不得出现 `device` 键、不得出现任何等于 `st_dev` 的整数、键集必须恰为 9 键** | 拒绝（pin 边界被污染） |
| I4 | 行形状：目录行恰好 2 元素、文件行恰好 3 元素；row[2] 为 64 位小写十六进制 | 拒绝 |
| I5 | TOCTOU 继续使用含 dev/ino 的 `raw_meta` | 违反即实现缺陷（测试必须覆盖） |
| I6 | 锚获取失败（`rc != 0` / 长度字段 ≠ 20 / 全零 UUID）→ 拒绝 | 拒绝（无法确认卷标识） |
| I7 | 官方包既有门禁**一律不得放宽** | 拒绝 |
| I8 | `trust::inspect` 仍是**唯一** pin 生产者；不得新增 CLI 参数；不得接受调用方 pin/boot/dev/UUID | 契约违规 |
| I9 | 审计对象只写入 §3.2 允许的位置；不得写入 pin / Ledger / state 目录 | 契约违规 |

### 3.5 v3→v3 跨重启比较与恢复语义

- v3 存储 pin 与 v3 当前 pin **只有一种可接受关系：逐字节相等（`Identical`）**。
- 因为 v3 pin 不含设备号，**合法重启后的 v3→v3 比较结果就是 `Identical`**，恢复**不依赖 legacy 兼容路径**（R7-5）。
- 任何 v3→v3 差异（卷锚、任一槽 1..10、任一摘要、路径、条目数/顺序、根级字段）→ **拒绝**（fail-closed）。
- 恢复的其余门禁（boot 变化、ledger SHA、scope、无 recovery 行、锁、`--out` 不存在）**全部不变**。

### 3.6 既有准入精确等值门禁保持（本轮明确回答）

| 门禁 | 是否保持精确等值 | 重启后行为 |
|---|---|---|
| `Ledger::begin`（`SELECT 1 FROM approval WHERE pin=?`） | **保持** | v3 pin 跨重启稳定 → **不再误拒**（R7-7） |
| `Owner::approve`（`reviewed == pin`） | **保持** | 人工复核对象稳定；pin 变化只可能来自真实身份变化 |
| `Owner::recheck` / `product.rs:171` | **保持** | 同上 |
| `product.rs:176` 指纹 | **保持**（v3 指纹与 v2 不同，属一次性变化） | 指纹只在真实身份变化时变化 |
| `h1_probe::recheck_runtime` / `h2_auth_probe` | **保持** | 同上 |
| `Ledger::reconcile` SQL | **保持**（恢复时传**存储 pin**） | 不变 |

**结论**：不需要、也不允许为解决设备号问题而放宽任何精确等值门禁。

### 3.7 安全论证（修订）

1. 决策集合**未丢失任何文件属性**：内容摘要、inode、大小、ctime/mtime（纳秒）、uid、gid、mode、nlink、路径、根级字段全部逐位比较。
2. 唯一被移出**持久化决策**的 `st_dev` 是**挂载期分配值**；卷绑定由**磁盘上持久的卷 UUID 锚**承担（更强且稳定）。
3. `st_dev` 仍保留在瞬时审计与**全部即时 TOCTOU** 中，「检查期间被替换」的检测能力不变。
4. v3 判定只有精确等值，**不存在任何被排除字段**——比 v1.0 的「投影比较」更严格。
5. 审计数据不进入判定，篡改它无法获得权限。
6. Ledger schema 不变；历史 pin 不被改写；`begin`/`reconcile` SQL 不变。

---

## 4. 历史兼容：`LEGACY_DEVICE_RENUMBERING_COMPATIBILITY`

### 4.1 语义与命名

- 正式名称：**`LEGACY_DEVICE_RENUMBERING_COMPATIBILITY`**。
- 含义：存储的 **policy-2** pin（含历史 `st_dev`）与当前 **policy-3** pin 之间，**仅允许 identity 槽 0 不同**（历史 dev vs 当前卷 UUID 锚），且其余全部字段逐位相等。
- **不得宣称历史卷 UUID 已得到验证**：policy-2 pin 不含卷 UUID，legacy 接受**只**证明「除设备号外一切未变」，**不**证明历史时刻的卷标识。Outcome 中以 `historical_volume_uuid_verified=false` 机器可读地固化这一非声明。

### 4.2 战略限定条件（**全部**必须成立，缺一即不得使用）

| ID | 条件 |
|---|---|
| C1 | **仅**在正式 Recovery 路径（`recover_after_verified_reboot` / `recover_with_trusted_values`）中使用 |
| C2 | 当前官方运行时必须由**本次** `trust::inspect(INSTALL)` 重新验证（main SHA、包清单 SHA、codesign team + leaf、ancestors、ACL、所有权、权限、本地卷） |
| C3 | 真实 boot 必须变化（既有门禁） |
| C4 | 全部既有恢复门禁必须满足（generation、scope SHA、ledger SHA、无 recovery 行、锁、`--out` 不存在） |
| C5 | **不得**用于一般运行时准入或新 generation 审批（`begin` / `approve` / `recheck` / `recheck_runtime` 一律不适用） |
| C6 | **历史 Pin 保持原值**（不重写、不迁移、不升级、不在事务中改写） |
| C7 | **不得**宣称历史卷 UUID 已验证（outcome 固化 `historical_volume_uuid_verified=false`） |

### 4.3 接受条件 L1–L10（修订版；全部成立才返回 `LegacyDeviceRenumbered`）

| ID | 条件 |
|---|---|
| L1 | `stored` 为 JSON 对象，键集**恰好**为 9 键契约键集，且 `policy == 2` |
| L2 | `current` 为 JSON 对象，键集**恰好**为 9 键契约键集，且 `policy == 3` |
| L3 | 根级字段除 `policy` 外**全部相等**（provider/arch/root/path/source/version/archiveSha256） |
| L4 | `files` 长度相等、顺序相同、每行 row[0] 路径逐位相等 |
| L5 | 每行形状一致（目录 2 / 文件 3），且每个文件行 row[2] 摘要相等 |
| L6 | 每行 identity 槽 **1..10 逐位相等**（ino、size、ctime、ctime_nsec、mtime、mtime_nsec、uid、gid、mode、nlink），且类型必须同为整数 |
| L7 | `stored` 槽 0 全部为整数且**全部相等**（历史 dev uniform） |
| L8 | `current` 槽 0 全部为规范大写 UUID 字符串且**全部相等** |
| L9 | **两侧都不得出现 `device` 键或任何契约外键**（防止手工构造的混合 pin） |
| L10 | 组合限制：**仅** (stored=2, current=3) 允许 legacy；v3/v3 仅 `Identical`；v2/v2 拒绝；其它 policy 拒绝 |

### 4.4 拒绝条件（任一命中即拒绝）

JSON 解析失败；顶层非对象；重复键；键集多/少任何键（含 `device`）；`policy` 非整数 2/3 或组合不允许；任何字段类型不符（浮点、字符串数字、null、布尔）；条目数/顺序/路径/摘要不同；槽 1..10 任一不同；`stored` 槽 0 非 uniform；`current` 槽 0 非 uniform 或非规范 UUID；任何「宽松匹配」（忽略顺序、忽略纳秒、只比摘要集合、容忍未知键）。

### 4.5 比较函数与结果

```rust
pub enum PinMatch {
    Identical,
    LegacyDeviceRenumbered { stored_dev: u64, volume_uuid: String },  // volume_uuid = 当前卷锚
}
pub fn compare_pins(stored: &str, current: &str) -> Result<PinMatch>;  // 纯字符串、零 IO、fail-closed
```

- `Identical`：两串逐字节相同（v3→v3 的唯一可接受关系）。
- 恢复路径把**所有 `Err` 统一映射为既有文案** `目标 ledger 运行时身份不匹配`（细分原因仅用于单测断言，不写入 stderr / ledger / `--out`）。

---

## 5. 门禁语义（恢复全路径，顺序不可调换）

1. `valid_boot(trusted_boot)` — 不变。
2. generation 与两个期望摘要格式校验 — 不变。
3. `home::validate_path`、ledger 文件 SHA、`Ledger::open`、`latest == expected_generation`、`read_state` — 不变。
4. `ExclusiveHome::prepare` + `build_scope`；`scope SHA == expected`；`state_before.scope == scope` — 不变。
5. **pin 门禁**（位置不变，仍在 scope 之后、QUARANTINED 分支与 `reconcile` 之前）：
   - (a) `approval_pin == state_before.pin`（**精确**，Ledger 内部一致性）；
   - (b) `compare_pins(&approval_pin, &current_pin)?` → `Identical` 或（仅当 §4.2 C1–C7 全部成立）`LegacyDeviceRenumbered`；
   - 任何 `Err` → 统一拒绝文案，**不进入**后续分支。
6. QUARANTINED 分支：boot ≠ 旧 boot、ledger SHA == expected、无 recovery 行 — 不变。
7. `ledger.reconcile(trusted_boot, &approval_pin, &scope)` — **必须传存储 pin 字符串**；`ledger.rs` 无需修改。
8. 事务后断言（lease、recovery 行、历史字段含 pin 未被修改）— 不变。
9. `already_recovered` 幂等分支 — 不变。
10. `recover_after_verified_reboot` 仍由 `boot()` + `trust::inspect(INSTALL)` 取值；**不接受**调用方 pin/boot；**不新增** CLI 参数。

### 5.1 `RecoveryOutcome` 字段（`--out` 证据）

| 字段 | 含义 |
|---|---|
| `pin_sha256` | **当前** pin 摘要（不变语义） |
| `stored_pin_sha256` | Ledger 存储 pin 摘要 |
| `pin_match` | `"identical"` 或 `"legacy-device-renumbering-compatibility"` |
| `stored_device` | 历史 dev（**仅** legacy 时有值；v3 Identical 时为 `null`） |
| `current_device` | 当前 `st_dev`（来自 `DeviceAudit`，**非决策**） |
| `current_volume_uuid` | 当前卷 UUID 锚（来自 `DeviceAudit`，**非决策**） |
| `device_uniform` / `device_entries` | 审计（**非决策**） |
| `historical_volume_uuid_verified` | **仅** v3 `Identical` 时为 `true`；legacy 时**必须为 `false`**（C7 的机器可读固化） |

> `--out` JSON 形状变化必须在实现收据中显式记录，并同步未来重试的期望键清单。

---

## 6. 数据结构定义（实现必须一致）

**pin v2（现状，已存储；保持原值）**
```json
{"archiveSha256":"…","arch":"arm64","files":[[path,[dev,ino,size,ctime,ctime_nsec,mtime,mtime_nsec,uid,gid,mode,nlink],sha256?],…],"path":"…","policy":2,"provider":"codex","root":"…","source":"official-standalone-candidate","version":"0.179.0"}
```

**pin v3（目标；键集与 v2 相同，无设备数据）**：见 §3.1。

**Rust 侧签名**
```rust
fn raw_meta(m: &Metadata) -> Value;                    // 不变（含 dev/ino），用于 checked() 与 TOCTOU
fn identity(m: &Metadata, anchor: &str) -> Value;      // 决策身份，槽 0 = 卷 UUID 锚
fn volume_anchor(f: &File) -> Result<String>;          // fgetattrlist(ATTR_VOL_UUID)，fail-closed
pub struct DeviceAudit { pub st_dev: u64, pub uniform: bool, pub entries: usize, pub volume_uuid: String }
pub fn inspect(root: &Path) -> Result<(PathBuf, String, DeviceAudit)>;   // 第三个返回值 = 非决策审计
pub enum PinMatch { Identical, LegacyDeviceRenumbered { stored_dev: u64, volume_uuid: String } }
pub fn compare_pins(stored: &str, current: &str) -> Result<PinMatch>;
```

---

## 7. 禁止事项（契约级）

1. **不得**在持久化 pin 中出现 `st_dev`、`device` 键或任何契约外键（§3.1 / I3）。
2. **不得**删除 `st_dev` 本身：它必须保留在 `DeviceAudit`、诊断输出与**全部即时 TOCTOU** 中。
3. **不得**绕过或弱化 pin mismatch 门禁；不得把门禁改成跳过比较。
4. **不得**放宽任何既有精确等值门禁（`begin`/`approve`/`recheck`/`recheck_runtime`/`product` 指纹/`reconcile` SQL）。
5. **不得**修改 Ledger schema；**不得**改写/迁移历史 pin；**不得**在 state 目录新增文件。
6. **不得**新增 CLI 参数；不得接受调用方 pin/boot/dev/UUID。
7. **不得**放宽官方包校验。
8. **不得**把 legacy 兼容用于准入或新 generation 审批（C5）。
9. **不得**宣称历史卷 UUID 已验证（C7）。
10. **不得**引入宽松匹配。
11. **不得**在默认 Release 引入诊断入口或诊断标记字符串。
12. **不得**在本修复中执行真实 Recovery / Codex / OAuth / 重启 / 重新认证。
13. **不得**推送、合并、发布。

---

## 8. R7 验收条件（新增，Phase B 必须全部覆盖）

| ID | 条件 | 判定 |
|---|---|---|
| R7-1 | v3→v3 仅 `st_dev` 变化时，**稳定决策身份不变** | pin 字符串与 `DeviceAudit.st_dev` 无关：改审计 dev 后 pin 逐字节不变；pin 中不出现 `device` 键、不出现等于 `st_dev` 的整数；两次 `inspect` 的 pin 逐字节相同 |
| R7-2 | v3→v3 **卷 UUID 变化** → 拒绝 | `compare_pins` 返回 `Err`；恢复无事务、ledger 不变、无 `--out` |
| R7-3 | v3→v3 **其它受保护身份字段变化** → 拒绝 | 逐槽（ino/size/ctime/ctime_nsec/mtime/mtime_nsec/uid/gid/mode/nlink）+ 摘要 + 路径 + 条目数/顺序 + 根级字段，**逐项**断言拒绝 |
| R7-4 | 即时 TOCTOU 仍能识别 **dev/inode** 异常变化 | open 后替换条目（inode 变化）或元数据变化 → `检查期间文件变化` 拒绝；并断言 TOCTOU 使用 `raw_meta`（含 dev/ino） |
| R7-5 | 合法 v3 跨重启恢复**不依赖** legacy 路径 | approval/runtime 存 v3 pin；新 boot 调用恢复 → `outcome=recovered`、`pin_match=="identical"`、`stored_device==null`、`historical_volume_uuid_verified==true`；legacy 分支未被触发 |
| R7-6 | 非决策审计字段**不会**进入持久化决策比较 | 任意修改 `DeviceAudit` 字段后：`compare_pins` 结果不变、`Ledger::begin` 判定不变、pin 字符串不变 |
| R7-7 | 既有准入精确等值门禁在重启后**仍然可用** | approval 存 v3 pin；模拟设备号重新枚举后 `Ledger::begin(current_v3_pin)` **成功**（证明不需要放宽门禁） |

---

## 9. 残留风险与决策点

| ID | 风险 / 决策点 | 状态 |
|---|---|---|
| R1 | 历史 v2 pin 不含卷 UUID，legacy 无法验证历史卷标识 | **战略层限制性接受**；已固化为 C1–C7 + `historical_volume_uuid_verified=false` |
| R2 | 卷 UUID 锚的跨重启稳定性本轮**未实测**（禁止重启） | 构造性依据 + §2.1 实测的「除槽 0 外全部未变」。若锚变化 → v3 精确等值失败 → **fail-closed**（不会静默削弱），但恢复会被阻塞。**若战略层不接受该残留**，存在唯一预授权变体：identity 去掉槽 0（10 槽），稳定性只依赖已实测字段，代价是决策中不再显式绑定卷标识（本地卷/ancestors/无符号链接仍由 `checked()` 强制）。**Flash 不得自行选择该变体**，须战略层裁决 |
| R3 | v3 指纹与 v2 不同 → 首次切换需人工重新核对指纹 | 预期；不得为省事放宽 `approve` |
| R4 | `--out` JSON 新增字段 | 必须在实现收据中记录并同步期望键清单 |
| R5 | 本轮不执行恢复；重试前必须重新只读核验 scope SHA、ledger SHA、boot、recovery 行、锁与进程占用 | 已声明「不等于已验证」 |
| R6 | 最多两轮确定性修复；第 2 轮仍失败 → `BLOCKED_WITH_EVIDENCE` | 不变 |
| R7 | 新增验收条件 | 见 §8，Phase B 必须全覆盖 |

---

## 10. 证据清单

| 文件 | 内容 |
|---|---|
| `scripts/t1_pin_recompute.py` | T1 独立复算脚本（只读；本轮未重跑） |
| `logs/t1-pin-recompute.json` | T1 证据（含 §2.1 两种投影的相等性） |
| `logs/t1-pin-recompute.log` | 运行摘要 |
| `logs/t0-preflight-and-closing.txt` | 前置/收尾只读核验 |
| `logs/SHA256SUMS-ALL.txt` | 全部证据与文档 SHA-256 |
| `PROVIDER-TRUST-FIX-IMPLEMENTATION-PLAN.md` | 修改范围、步骤、测试矩阵（含 R7）、验收 |
| `PROVIDER-TRUST-FIX-MODEL-HANDOFF.md` | M3.1 Flash 交接 |
