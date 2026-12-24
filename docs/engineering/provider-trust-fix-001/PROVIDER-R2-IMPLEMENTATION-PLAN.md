# PROVIDER-R2-IMPLEMENTATION-PLAN.md

**版本**：v1.1（Phase A.1 限定修订；修订项 C1–C6；战略裁决 D1–D6 已记录）
**任务**：`PROVIDER-R2-LIFECYCLE-001` · Phase A / A.1
**执行者**：MiniMax Code · M4（**本阶段不实施**）
**交接对象**：M3.1 Flash
**固定基线**：源码 Candidate `c45d96ed717c92b6466d1bc6ebd43681eb0b6b7b`；Evidence HEAD（输入）`27ca83496975d6152fbc9518ee81adbe11cb8f9c`
**分支**：`minimax/macos-provider-trust-fix-001`
**性质**：**本文件是工作包，不是实施许可。Phase A.1 不修改任何生产源码或测试。**

**前置条件（全部满足才可开工）**：
1. 战略层冻结 `PROVIDER-R2-LIFECYCLE-CONTRACT.md` v1.1；
2. **B-1 授权**已签发（本轮最终状态 `READY_FOR_R2_B1_AUTHORIZATION` → 授权）；
3. D1–D6 裁决已记录（本轮已完成）。

---

## 1. 阶段模型与 B-1 定位（**C1 修订**）

### 1.1 五阶段模型

| 阶段 | 内容 | 是否改变落库结果 | 授权 |
|---|---|---|---|
| **B-1** | **最小证据机制与合成验证**（本工作包） | **否**（生产与探针均 no-op） | 待 **B-1 授权** |
| **B-2** | **官方行为研究及残留风险验证设计**：官方 0.179.0 辅助进程审查；R-ESCAPE 危害约束证据的**设计**（非采集）；引入受 C4 约束的纯决策函数 | 否 | **AUTH-B2** |
| **B-3** | **Official 门禁保持关闭时的独立授权真实观察**：门禁**仍关闭**的前提下做真实运行观察（沿用 H1/H3 探针式路径），记录 D2 允许的身份元数据快照与关闭证据 | 仅新增诊断性 generation 行（与 H3 同形） | **AUTH-B3** |
| **B-4** | **战略风险裁决及独立门禁变更**：基于 B-2/B-3 证据裁决 R-ESCAPE 处置；门禁变更为独立签名、可单独审计与回滚的最小变更 | 是 | **AUTH-B4** |
| **B-5** | **正常生命周期真实验收**：门禁已开启后的一次正常关闭真实验收 | 是 | **AUTH-B5** |

**关键约束（C1）**：**真实观察不得依赖门禁已经开启。** B-3 在门禁关闭时进行，与 H1/H2/H3 探针的既有形态一致（探针可创建 generation 但恒 quarantine）。v1.0 的阶段模型把真实观察置于门禁开启之后，构成循环依赖，**已修正**。

### 1.2 B-1 的定位（**C6 收敛**）

**B-1 只交付「当前最小必要资产」**，即：

1. scope 双生产者一致性锁定；
2. 最小进程身份及归因纯函数；
3. 可注入观测源；
4. 观测不可区分性验证；
5. 证据不足时的 fail-closed 测试。

**B-1 明确不做**：
- **不**实现纯决策函数（受 C4 约束，推迟至 B-2）；
- **不**实现诊断投影（D3 已批准非持久化投影，但 B-1 无接线即无验证价值，推迟至 B-2/B-3）；
- **不**接入 `Owner::close()` 或任何探针决策路径（**D6**）；
- **不**实现 K3（**D2 禁用**）；
- **不**实现真实文件描述符枚举（**D2：K4 仅允许合成注入**）；
- **不**读取真实进程表（B-1 全部用注入源；真实读取属 **AUTH-B3**）；
- **不**追加 fixture 模式（**D5**）；
- **不**预先实现依赖尚未裁决的完整生产释放机制；
- **不**增加当前没有实际验证价值的抽象。

**B-1 的净效果**：**生产二进制行为不变**（新增模块 `#[cfg(test)]` 门控），**落库结果不变**，**门禁不变**。

---

## 2. B-1 最小工作包

**执行顺序**：WP-B1-1 → WP-B1-2 → WP-B1-3 → WP-B1-4 → WP-B1-5。**不得并行修改同一文件。**

### WP-B1-1 — scope 双生产者一致性锁定

**目标**：消除「两个独立 scope 生产者静默漂移」的风险（ANALYSIS §3.1、§8 RR-5），**且不改变 scope 的任何字节**。

**文件**：`native/chat/tests.rs`（**仅新增测试**）。

| ID | 测试 | 断言 |
|---|---|---|
| T-R2-S1 | scope 冻结形状 | `h1_probe::build_scope` 与 `Owner::scope()` 的输出**逐字节相同**；解析后键集**恰好**为 10 个既有键；`policy == 2`；其余 9 键取值与冻结值一致 |
| T-R2-S2 | 双生产者一致性 | 同一 `(base, home)` 上两个生产者输出**逐字节相等** |
| T-R2-S3 | 摘要稳定性 | 同一 `(base, home)` 重复计算，摘要恒等 |
| T-R2-S4 | 键序无关性 | 序列化键序为字典序（`serde_json` 默认 `BTreeMap`），插入顺序变化不改变输出 |
| T-R2-S5 | 负向：形状漂移可检测 | 构造键集多一键 / 少一键 / `policy` 变化的变体，断言与冻结形状**不等**（证明锁定有效） |

**硬性约束**：**不得**修改 `h1_probe::build_scope` 或 `Owner::scope()` 的任何字节；**不得**修改 scope 任何键或值；**不得**修改 Ledger schema。

**验收**：T-R2-S1..S5 全通过；现有 scope 相关测试无变化。
**失败条件**：为使测试通过而改动 scope 字节（**绝对禁止**）。

---

### WP-B1-2 — 最小进程身份与归因纯函数 + 可注入观测源

**目标**：把「已知集合」变成可测量对象，且**不引入任何判定副作用、不进入 Release**。

**文件**：
- 新增 `apps/desktop/src-tauri/src/native/chat/lifecycle.rs`；
- `native/chat/mod.rs` **仅**新增一行 `#[cfg(test)] mod lifecycle;`（与既有 `#[cfg(test)] mod tests;` 同形）。

**必须包含的类型与函数（形状要求）**：

```rust
/// 进程身份：pid 单独不足以标识进程（PID 可重用）。
pub(super) struct ProcessIdentity { pub pid: i32, pub start: (i64, i64) }

/// D2 批准的身份元数据面。不得新增其它维度。
pub(super) struct ProcessRow {
    pub identity: ProcessIdentity,
    pub ppid: i32,
    pub pgid: i32,
    pub sid: i32,
    pub uid: u32,
}
/// 禁止出现：环境、命令行参数、内存、凭据、Keychain 相关字段（D2 / I-22）。

/// 可注入的进程表源。生产实现与测试替身共用同一接口。
/// B-1 只提供测试替身；真实实现属 AUTH-B3。
pub(super) trait ProcessTable { fn snapshot(&self) -> Result<Vec<ProcessRow>>; }

pub(super) enum Attribution { Group, Ancestry }   // 仅 K1、K2；K3 禁用；K4 真实枚举未授权

pub(super) struct KnownSetMember { pub identity: ProcessIdentity, pub attributions: Vec<Attribution> }

pub(super) enum Observation {
    Observed { members: Vec<KnownSetMember>, at: (i64, i64) },
    /// 失败/超时/不完整/不确定 —— 必须 fail-closed，不得降级为空集合。
    Unavailable { why: &'static str },
}

/// 归因规则 K1（pgid）+ K2（祖先链，按 ppid + 启动时间）。纯函数。
pub(super) fn attribute(anchor: &Anchor, rows: &[ProcessRow]) -> Vec<KnownSetMember>;

/// 「成员为空」：观测事实（E4）。
pub(super) struct MembersEmpty { /* 私有字段；仅可由 observe 构造 */ }

/// 「完整性成立」（E5）。**B-1 阶段必须没有构造器（uninhabited）**，
/// 以使「完整性成立」在编译期不可被伪造。
pub(super) enum CompletenessEstablished {}

/// 两次观测 + 间隔 + 其间无新增可归因进程 → MembersEmpty；否则 None。
pub(super) fn members_empty(first: &Observation, second: &Observation, settle_ms: u64) -> Option<MembersEmpty>;
```

**硬性约束**：
- **不得**访问 Ledger、pin、scope、approval、Keychain、state 目录或任何文件写入路径；
- **不得**新增 CLI 参数或诊断入口；
- **不得**包含任何诊断标记字符串；
- **不得**实现 K3（环境读取）；**不得**为 K3 预留读取路径或字段；
- **不得**实现真实文件描述符枚举（K4）；
- **不得**读取真实进程表（B-1 只提供测试替身）；
- **不得**把 `pid` 单独作为身份；**必须**比较 `(pid, start)`；
- **任何** `snapshot()` 失败、超时或返回不完整 → `Observation::Unavailable`；**不得**降级为空集合；
- **不得**把 `Observation::Observed { members: [] }` 与 `Observation::Unavailable` 混同；
- **`CompletenessEstablished` 必须 uninhabited**（无构造器、无 `Default`、无 `From`、无 `unsafe` 构造）；
- **不得**提供从外部数据（JSON / 日志 / 收据）构造 `Observation` 或 `MembersEmpty` 的公开路径（C3 / I-24）；
- **不得**新增 `unsafe`；**不得**新增 FFI 符号（B-1 只用注入源，不需要 `libproc`）。

**验收**：
- 编译通过（debug / release / `--cfg h1_handshake_probe` 三种配置）；
- `cargo test` 中该模块的单元测试全通过；
- 静态确认：`lifecycle.rs` 内无 Ledger/pin/scope/Keychain/文件写入/env 读取/FFI；
- 静态确认：`CompletenessEstablished` 无任何构造路径。

**失败条件**：需要修改白名单外文件；需要新增 env 键；需要读取 Ledger；需要读取真实进程表；`snapshot()` 无法 fail-closed；`CompletenessEstablished` 出现构造器。

---

### WP-B1-3 — 观测不可区分性验证（**C2 核心**）

**目标**：把「不得把进程组为空等同于完整进程树退出」变成**可执行断言**。

**文件**：`native/chat/tests.rs`（新增测试）或 `lifecycle.rs` 内测试模块。

**必须构造的两个场景**：

| 场景 | 世界模型（**仅存在于测试构造中，绝不传入被测函数**） | 传入被测函数的**可观测输入** |
|---|---|---|
| **A：真正干净退出** | root 已退出；进程组空；无管道持有者；**不存在任何后代** | 进程表快照 `S`（仅含与本 generation 无关的无关进程） |
| **B：存在不可归因的逃逸后代** | root 已退出；进程组空；无管道持有者；**存在一个后代**：已 `setsid` 脱离本组、已关闭继承的 fd、已被 reparent 到 `launchd`、其 `(pid, ppid, pgid, sid, uid, start)` 与场景 A 中某个无关进程**完全相同** | **同一个**进程表快照 `S` |

**规范要求**：
- **T-R2-01** 两个场景传入被测函数的**可观测输入必须逐字节相同**（同一个 `Vec<ProcessRow>`）。
- **T-R2-02** 断言观测机制（`attribute` / `members_empty`）对两个场景的输出**完全相同**。
- **T-R2-03** **不得**向被测函数注入真实运行时无法获得的全知标签——即**不得**把「场景 B 存在逃逸后代」这一事实以任何形式（字段、参数、标记、注释断言之外的输入）传入被测函数。测试只能在**断言阶段**使用该世界模型来证明「两者不可区分」。
- **T-R2-04** **（修订）** 由于 B-1 不实现决策函数、不存在释放路径，「两场景均不得获得释放」在 B-1 会退化为恒真断言。因此本项改为**证据层断言**（同样满足「缺少独立安全依据时两场景均不得获得 Official 租约释放权限」的实质要求）：
  - (a) `MembersEmpty` **不携带任何释放语义**——其类型上不存在可用于授权的字段或方法；
  - (b) `CompletenessEstablished` **不可构造**（T-R2-16 交叉验证）；
  - (c) 由 `MembersEmpty` **无法**构造出任何释放依据类型（编译期不可达 + 运行时断言）。
  - 判定标准：删除全部世界模型后，被测函数的输入与输出**不变**（证明释放与否不依赖测试的全知信息）。
- **T-R2-05** 断言「成员为空」与「完整性成立」在类型上分离：由 `MembersEmpty` **无法**推出 `CompletenessEstablished`（V-18）。

**验收**：T-R2-01..T-R2-05 全通过；测试中不存在把世界模型注入被测函数的路径（可用「删除世界模型后被测函数输入不变」的断言自证）。

**失败条件**：为使测试通过而向被测函数注入全知标签；两个场景的可观测输入不完全相同；任一场景产出了释放依据。

---

### WP-B1-4 — 证据不足时的 fail-closed 测试

**文件**：`native/chat/tests.rs` 或 `lifecycle.rs` 内测试模块。

| ID | 场景 | 构造 | 期望 |
|---|---|---|---|
| T-R2-06 | 快照失败 | `ProcessTable::snapshot()` 返回 `Err` | `Observation::Unavailable`；`members_empty` 返回 `None`；**不得**当作空集合 |
| T-R2-07 | 快照不完整/超时 | 源返回截断结果或超时 | `Unavailable`（fail-closed） |
| T-R2-08 | 两次观测不一致 | 第一次空、第二次出现可归因进程 | `members_empty` → `None` |
| T-R2-09 | 间隔不足 | 两次观测间隔 < `settle_ms` | `None` |
| T-R2-10 | 已知集合非空 | 任一观测发现成员 | `members_empty` → `None`；成员可枚举 |
| T-R2-11 | PID 重用 | 同一 `pid`、不同 `start` | 判为**不同进程**；不得判为已退出 |
| T-R2-12 | 归因 K1 命中/不命中 | `pgid == 我们的 pgid` / 不等 | 命中判定正确 |
| T-R2-13 | 归因 K2 命中/不命中 | 祖先链可达 root / 不可达（含 reparent 到 `launchd`） | 命中判定正确；reparent 后**不可达**（这正是 R-ESCAPE） |
| T-R2-14 | K3 不存在 | 断言 `ProcessRow` 无环境字段、`Attribution` 无 `EnvMarker` 变体 | 静态与运行时双重确认 K3 未实现 |
| T-R2-15 | K4 真实枚举不存在 | 断言无 fd 枚举路径 | 静态确认 |
| T-R2-16 | 完整性不可伪造 | 断言 `CompletenessEstablished` 无构造器 | 编译期 + 运行时确认（V-18） |
| T-R2-17 | 无外部构造路径 | 断言不存在从 JSON/日志/收据构造 `Observation`/`MembersEmpty` 的公开路径 | 静态确认（V-20） |

**验收**：T-R2-06..T-R2-17 全通过。
**失败条件**：任何 fail-closed 路径被降级；K3/K4 出现实现痕迹；`CompletenessEstablished` 可构造。

---

### WP-B1-5 — 门禁与回归（裁剪版）

**目标**：证明 B-1 **未削弱任何既有保护**。

| ID | 检查 | 通过标准 |
|---|---|---|
| G-1 | 默认 Release 构建 | 成功 |
| G-2 | Release 标记扫描 | 既有标记全部 ABSENT：`RECOVERY_PROBE_DONE`、`H1_PROBE_DONE`、`H2_AUTH_DONE`、`--recover`、`--codex-state`、`--h2-auth`、`--h3-approve`、`--h3-account`、`h3-human:`、`h3_probe`、`人工授权`、`h3-approval-archive-v1`、`H3 诊断阶段仅允许`；新增代码不引入任何新标记 |
| G-3 | `release + --cfg h1_handshake_probe` 构建 | **必须失败，exit 101** |
| G-4 | debug probe 构建 | 成功 |
| G-5 | 全量回归 | 无新增 failed、无新增 ignored（**既有基线：427 passed / 0 failed / 3 ignored，来自前序轮次，本轮未重跑**） |
| G-6 | `Profile::Official` 断言 | `helpers_cleared()` 仍为 `false`；`approved_package()` 与 `command()` 仍 fail-closed |
| G-7 | 源码 diff 范围 | `git diff --stat` 仅包含白名单文件（§4） |
| G-8 | scope 字节不变 | `h1_probe::build_scope` 与 `Owner::scope()` 的 diff 为空 |
| G-9 | Ledger schema 不变 | `ledger.rs` diff 为空 |
| **G-10** | **（C5 修订）`TREE_EXIT_CONFIRMED` 分域扫描** | **(a) 禁止域**（状态赋值、序列化、授权判定、肯定性声明）**零命中**；**(b) 允许域**（禁止性文档、负向测试、审查说明）**允许命中**。**不得**以全局零命中为通过标准；**不得**要求删除既有禁止性文字。必须同时提供 V-19 负向测试 |
| G-11 | 历史行不可变 | 只读核验真实 Ledger 两代 `runtime` 行字段与实现前一致（**只读**，`mode=ro&immutable=1`） |
| G-12 | 无新增 CLI 参数 | `--recover`/`--h3-approve`/`--h3-account`/`--codex-state` 参数集不变 |
| **G-13** | **（新增）Release 行为不变** | `lifecycle.rs` 为 `#[cfg(test)]`；Release 产物中不含该模块符号；`mod.rs` 的 diff 仅为一行 `#[cfg(test)] mod lifecycle;` |

**硬性约束**：G-11 **必须只读**；**不得**以写模式打开真实 Ledger；**不得**为了通过门禁而修改门禁脚本或基线计数。

**失败条件**：G-1..G-13 任一不通过。

---

## 3. 移出 B-1 的内容与去向（**C6**）

| v1.0 工作包 | 处置 | 去向 | 依据 |
|---|---|---|---|
| WP-1 完整生命周期证据模块（含 K3/K4、真实进程表、`libproc` FFI） | **裁剪**为 WP-B1-2：仅 `#[cfg(test)]`、仅 K1+K2、仅注入源、无 FFI | 真实观测源属 **AUTH-B3** | C6、D2、D5 |
| WP-2 纯决策函数（`decide`） | **移出 B-1** | **B-2**（受 C4 约束：只产出候选意图；提交核验分离） | C4、C6、D6 |
| WP-4 中的决策类测试（T-R2-01..24 中的决策部分） | **移出 B-1** | **B-2** | C6、D6 |
| WP-5 诊断投影 | **移出 B-1** | **B-2/B-3** | D3 批准但 B-1 无接线即无验证价值；C6 |
| `Owner::close()` 接线 / 探针接线 | **移出 B-1** | **B-4**（与门禁变更同批） | **D6** |
| 追加 `tests/stdio-fixture.mjs` 模式 | **不做** | — | **D5** |
| K3 环境归因 | **禁用** | — | **D2** |
| K4 真实 fd 枚举 | **不做** | 需独立授权 | **D2** |
| `KNOWN_SET_SETTLE_MS` 数值 | B-1 仅作为**测试参数**，不落生产常量 | B-2 确定并写入实现收据 | 契约 U-6 |

---

## 4. 允许修改的文件范围（白名单）

| 文件 | 允许的修改 | 禁止的修改 |
|---|---|---|
| `apps/desktop/src-tauri/src/native/chat/lifecycle.rs` | **新增**（`#[cfg(test)]` 门控） | 不得含 Ledger/pin/scope/Keychain/文件写入/env 读取/FFI；不得含诊断标记字符串；不得含 CLI；不得实现 K3/K4 |
| `apps/desktop/src-tauri/src/native/chat/mod.rs` | **仅**新增一行 `#[cfg(test)] mod lifecycle;` | 不得改 `Owner::close()`、`close_chat()`、`group_state()`、`helpers_cleared()`、`Evidence`、`Server`、任何 `allow_*_rpc`、任何其它 `cfg` 门禁 |
| `apps/desktop/src-tauri/src/native/chat/tests.rs` | **仅新增**测试 | 不得修改或删除任何既有测试；不得修改既有断言 |

**白名单之外的一切文件：禁止修改。**

---

## 5. 禁止修改的模块（黑名单）

| 模块 / 文件 | 禁止理由 |
|---|---|
| `native/chat/ledger.rs` | schema 与全部门禁（I-01、I-04、I-25 的 SQL 谓词） |
| `native/chat/trust.rs` | pin 生成与比较（I-03） |
| `native/chat/policy.rs` | 账户/计费/线程校验（I-08） |
| `native/chat/home.rs` | 锁定配置、env 白名单、隔离（I-07、I-18） |
| `native/chat/product.rs` | 产品命令面与生产可达性 |
| `native/chat/recovery.rs` | 恢复路径（cfg-gated） |
| `native/chat/h1_probe.rs` / `h2_auth_probe.rs` / `h3_probe.rs` | 探针语义与既有诊断证据（**D6**） |
| `native/chat/provider_storage.rs` | 存储诊断入口 |
| `native.rs` | 平台分支、`spawn_checked`、Windows 进程树接线（I-15） |
| `process_host.rs` / `process_host_unsupported.rs` | Windows Job Object 与非 Windows 桩（I-15） |
| `tests/stdio-fixture.mjs` | **D5：暂不追加**；既有模式行为不得变 |
| 任何真实 Ledger / 认证域 / state 目录 / Keychain | 权限边界 |
| `docs/engineering/provider-trust-fix-001/` 下的既有文档 | 本轮已修订冻结；不得回改 |

---

## 6. 冻结安全不变量（B-1 相关子集）

完整列表见 `PROVIDER-R2-LIFECYCLE-CONTRACT.md` §6（I-01..I-27）。B-1 必须逐条自检并在收据中逐条报告，其中直接相关者：

| ID | 摘要 |
|---|---|
| I-01 | 不改 Ledger schema |
| I-02 | 不改 scope 任何键或值 |
| I-03 | 不改 pin 生成/比较/`inspect` |
| I-04 | 不改 `Ledger` 的 `open`/`idle`/`begin`/`reconcile`/`quarantine`/`finish` |
| I-06 | 不放宽任何 RPC allowlist |
| I-07 | 不改 `home.rs` 锁定配置与 env 边界 |
| I-09 | 不在默认 Release 引入诊断入口或标记字符串 |
| I-10 | 不改写历史 `runtime` 行 |
| I-11 | 不新增 CLI 参数；不接受调用方 pin/boot/scope/**生命周期证据** |
| I-12 | `lease != 'HELD'` 时不得写 `CHAT_ONLY_QUIESCED` |
| I-13 | `descendants` 默认与兜底必须是 `UNKNOWN` |
| **I-14** | **（C5）** 禁止 `TREE_EXIT_CONFIRMED` 的**状态赋值、序列化、授权用途、无证据的肯定性声明**；允许在禁止性文档/负向测试/审查说明中引用；**不得**要求全局删除 |
| I-15 | 不改 Windows 路径行为 |
| I-16 | 不得绕过证据不足的默认路径 |
| I-17 | **不得对 `Profile::Official` 开启 `helpers_cleared()` 门禁** |
| I-18 | 不得为归因注入新环境变量 |
| I-19 | 不得把组空/管道排空解释为进程树退出 |
| I-20 | 不得扩展 `KNOWN_SET_EXITED` 的语义 |
| **I-21** | **（D1）** 无独立危害约束证据时，`KNOWN_SET_EXITED` 不得对 Official 写入 |
| **I-22** | **（D2）** 不得读取其他进程环境/命令行参数/内存/凭据/Keychain；**K3 禁用** |
| **I-23** | **（D2）** 真实 fd 枚举需独立授权 |
| **I-24** | **（C3）** 可信内部证据不得来自非可信输入；诊断投影不得回流成为授权依据 |
| **I-25** | **（C4）** `descendants` 与 `lease` 同事务落定（B-1 不接线，故 B-1 不触发，但不得引入违反该条的代码） |
| **I-26** | **（C4）** 纯决策函数只产出候选意图（B-1 不实现决策函数） |
| **I-27** | **（C2）** 「成员为空」与「完整性成立」类型分离；B-1 `CompletenessEstablished` **无构造器** |

---

## 7. 测试矩阵（B-1 范围）

| 编号 | 类别 | 覆盖 | 关联验收 |
|---|---|---|---|
| T-R2-S1..S5 | scope 锁定 | 形状 / 双生产者一致 / 摘要稳定 / 键序 / 负向 | V-11 |
| T-R2-01..05 | **观测不可区分性** | 两场景输入相同 / 输出相同 / 无全知标签注入 / 均无释放依据 / 类型分离 | **V-4、V-16、V-17、V-18** |
| T-R2-06..09 | fail-closed | 快照失败 / 不完整 / 两次不一致 / 间隔不足 | V-2、V-6、V-8 |
| T-R2-10 | 残留 | 已知集合非空 | V-3（观测层） |
| T-R2-11 | 身份 | PID 重用 | V-7 |
| T-R2-12..13 | 归因 | K1 / K2 命中与不命中（含 reparent 不可达） | V-4 |
| T-R2-14..15 | 观测面边界 | K3 不存在 / K4 真实枚举不存在 | I-22、I-23 |
| T-R2-16 | 完整性不可伪造 | `CompletenessEstablished` 无构造器 | **V-18** |
| T-R2-17 | 来源约束 | 无外部构造路径 | **V-20** |
| — | 负向测试 | `TREE_EXIT_CONFIRMED` 不可赋值/序列化/用于授权 | **V-19** |
| — | 门禁 | G-1..G-13 | V-12、V-13、V-14、V-15 |
| — | 既有回归 | 既有基线 427 / 0 / 3（前序轮次，本轮未重跑） | V-13 |

**矩阵完整性要求**：契约 §10 中标注「**B-1**」的 V-2、V-4、V-6、V-7、V-8、V-10..V-20 **必须全部**有对应测试或门禁项；缺一即视为未完成。标注 B-2+ 的 V-1、V-3（决策层）、V-5、V-9、V-21 **不在 B-1 范围**。

---

## 8. 合成验证设计（**全部注入式**）

**无真实进程、无真实 Provider、无网络、无真实进程表读取。**

| 情形 | 构造方式 | 关键断言 |
|---|---|---|
| **干净退出（场景 A）** | 世界模型：无后代；可观测输入 = 快照 `S` | `members_empty` 可返回 `Some`（**仅观测事实**）；**不构成**释放依据；`CompletenessEstablished` 不可构造 |
| **逃逸后代（场景 B）** | 世界模型：存在 `setsid` + 丢弃 fd + reparent + 元数据与 `S` 中某无关进程完全相同的后代；可观测输入 = **同一个** `S` | 输出与场景 A **完全相同**；**不得**产出释放依据 |
| **证据不足** | `snapshot()` 失败 / 不完整 / 超时 / 两次不一致 / 间隔不足 | `Observation::Unavailable` 或 `members_empty` → `None`；**不得**降级为空集合 |
| **残留** | 任一观测发现可归因成员 | `members_empty` → `None`；成员可枚举 |

**核心断言**：场景 A 与场景 B 的可观测输入**逐字节相同**、输出**完全相同**、且**两者都不得获得 Official 租约释放权限**。这是「不得把进程组为空等同于完整进程树退出」的可执行形式。

**禁止**：向被测函数注入真实运行时无法获得的全知标签（即不得把「存在逃逸后代」这一世界事实传入被测函数）。

---

## 9. 后续独立授权要求

| ID | 事项 | 需要的授权内容 | 阻塞什么 |
|---|---|---|---|
| **AUTH-B2** | 官方行为研究（路线 A）+ R-ESCAPE 危害约束证据**设计** + 引入纯决策函数 | 允许对固定官方包做只读审查；如需网络访问官方仓库/文档需明确授权；允许引入受 C4 约束的纯决策函数 | B-2 全部；契约 U-2、U-3 |
| **AUTH-B3** | **Official 门禁保持关闭时**的独立授权真实观察 | 新时间窗 + 新预算（建议 `appServerStart=1`、`modelRequest=0`、`newGeneration=1`、`oauth=0`）；明确允许记录 **D2 允许的身份元数据**（`pid`/`ppid`/`pgid`/`sid`/`uid`/启动时间）快照与关闭证据；**门禁必须保持关闭** | B-3 全部；真实观测源实现 |
| **AUTH-B4** | 战略风险裁决 + 独立门禁变更 | 战略层对 R-ESCAPE 处置的裁决；门禁变更为**独立签名、可单独审计与回滚**的最小变更 | `CHAT_ONLY_QUIESCED` 对 Official 的可达性；契约 U-1 |
| **AUTH-B5** | 正常生命周期真实验收 | 门禁已开启后的一次正常关闭真实验收 | B-5 |
| **AUTH-K4** | 真实文件描述符枚举（K4） | 独立授权（D2） | K4 真实归因 |
| **AUTH-FIXTURE** | 向 `tests/stdio-fixture.mjs` 追加模式 | D5 当前为「暂不追加」；如需变更须重新裁决 | 真实进程冒烟（可选） |

**AUTH-B3 的不可逆后果（必须作为授权请求的显式内容）**：B-3 会像 H1/H2/H3 探针一样在**真实账本**中新增一行 `runtime`（新 generation），使当前 2 行状态变为 3 行。该写入**不可逆**（历史行不可改写、不可删除），并会改变真实账本摘要。授权请求必须显式包含：新增 generation 数、账本摘要将变化、以及**该行在门禁关闭下必然落 `QUARANTINED` + `descendants=UNKNOWN`**（不构成任何释放）。

**注意**：AUTH-B3 与 B-1 **不冲突**——B-1 全部使用注入源，不接触真实进程表。

---

## 10. 失败条件与停止门禁

**立即停止并上报 `BLOCKED_WITH_EVIDENCE` 的条件（任一命中）**：

| ID | 条件 |
|---|---|
| **STOP-1** | 需要修改白名单（§4）之外的任何文件 |
| **STOP-2** | 需要修改 scope、pin、Ledger schema、任何既有门禁、任何 RPC allowlist 或任何既有 SQL 安全谓词 |
| **STOP-3** | 需要对 `Profile::Official` 开启 `helpers_cleared()` 门禁 |
| **STOP-4** | 需要新增环境变量、新增 CLI 参数或新增诊断入口 |
| **STOP-5** | G-1..G-13 任一不通过 |
| **STOP-6** | 回归出现新增 failed 或新增 ignored |
| **STOP-7** | 需要读取其他进程环境/命令行参数/内存/凭据/Keychain（D2） |
| **STOP-8** | 需要真实文件描述符枚举或真实进程表读取（D2 / AUTH-B3） |
| **STOP-9** | `CompletenessEstablished` 出现任何构造路径 |
| **STOP-10** | 两个不可区分场景的可观测输入不完全相同，或任一场景产出释放依据 |
| **STOP-11** | 为通过测试而向被测函数注入全知标签 |
| **STOP-12** | `snapshot()` 无法 fail-closed（失败被降级为空集合） |
| **STOP-13** | 出现 `TREE_EXIT_CONFIRMED` 的**状态赋值、序列化、授权用途或无证据的肯定性声明**（C5 禁止域） |
| **STOP-14** | 需要接入 `Owner::close()` 或探针决策路径（D6） |
| **STOP-15** | 真实 Ledger 被以写模式打开，或历史行被改写 |
| **STOP-16** | 需要执行真实 Recovery / 启动 Provider / OAuth / 重启 / 模型请求 |
| **STOP-17** | 迭代超过两轮确定性修复仍未收敛 |

**停止时的交付要求**：保留全部失败证据（构建日志、测试输出、门禁扫描结果、`git diff`），产出 `BLOCKED_WITH_EVIDENCE` 报告，**不得**为了让门禁通过而修改门禁、基线或断言。

---

## 11. 交接清单与顺序

1. 阅读 `PROVIDER-R2-LIFECYCLE-ANALYSIS.md` v1.1（根因、路线、C1 阶段模型、§5 危害与证据设计、§6 裁决记录、§7 修订映射）；
2. 阅读 `PROVIDER-R2-LIFECYCLE-CONTRACT.md` v1.1（术语、证据模型 E1..E5、状态机、三类迁移规则、§5.5 提交核验、冻结不变量、验收条件）;
3. 确认战略层已冻结契约且 **B-1 授权**已签发;
4. 按 §2 顺序执行 WP-B1-1 → WP-B1-2 → WP-B1-3 → WP-B1-4 → WP-B1-5;
5. 逐条报告 §6 的 I-01..I-27 自检结果;
6. 逐条报告 §10 的 STOP-1..STOP-17 未命中;
7. 产出实现收据，必须包含：
   - 变更文件清单与逐文件 SHA-256;
   - `mod.rs` 的 diff（必须仅一行 `#[cfg(test)] mod lifecycle;`）;
   - 确认无新增 FFI 符号、无 `unsafe`;
   - `KNOWN_SET_SETTLE_MS` 在测试中的取值（契约 U-6 要求生产值在 B-2 写入收据）;
   - 门禁 G-1..G-13 的逐项结果（含 G-10 的**分域**扫描结果）;
   - 回归计数（passed / failed / ignored）与既有基线的对比;
   - T-R2-01..05 不可区分性测试的逐项结果，含「两个场景输入逐字节相同」的自证;
   - 未决与遗留项。

**提交与推送约束**：只在 `minimax/macos-provider-trust-fix-001` 分支追加；**不得** force push、创建 PR、merge、tag、release 或修改 `main`。

---

## 12. 明确不得实施的事项

1. **不得**在 Phase A / A.1 实施任何生产源码或测试修改。
2. **不得**启动真实 Codex Provider、创建新 generation 或 approval、执行真实 Recovery、重启系统、OAuth 或重新认证、发送模型请求。
3. **不得**修改真实 Ledger、认证域或 Keychain。
4. **不得**重新设计已通过验证的 Trust Identity。
5. **不得**启动 H4、Wave 2 或 Track B。
6. **不得**对 `Profile::Official` 开启 `helpers_cleared()` 门禁（属 AUTH-B4）。
7. **不得**引入 `TREE_EXIT_CONFIRMED` 的状态赋值、序列化、授权用途或无证据的肯定性声明（C5）；**不得**要求全局删除既有禁止性文字。
8. **不得**弱化现有 `UNKNOWN`/`QUARANTINED` 保护。
9. **不得**为命名整洁修改 scope 或引入 Ledger 迁移。
10. **不得**读取其他进程的环境、命令行参数、内存、凭据或 Keychain 内容（D2）。
11. **不得**把一次进程快照或一次网络连接检查解释为不存在未来请求能力的证明（D1）。
12. **不得**把诊断投影或任何 `--out` JSON 作为判定输入（C3）。
13. **不得**接入 `Owner::close()` 或探针决策路径（D6）。
14. **不得**追加 fixture 模式（D5）。
15. **不得** force push、创建 PR、merge、tag、release 或修改 `main`。

---

## 13. B-1 之后的阻塞（据实记录）

**B-1 本身不被阻塞**：其全部内容为注入式合成验证，不依赖 R-ESCAPE 的解决、不依赖真实进程表、不依赖门禁状态。

**B-4（战略风险裁决与独立门禁变更）在当前 macOS 架构与 D1/D2 约束下缺乏可裁决的证据基础**（ANALYSIS §5.3–§5.4）：

- 三类危害（认证能力残留、网络请求与计费预算、持久化 home 污染）在当前条件下**均无法充分验证**；
- 唯一「结构性可降低」的方向（按 generation 隔离 `codex-home`）会改变 scope 的 `codexHome` 字段 → **违反已冻结的 scope 不变量 I-02**；
- 依赖官方实现审查的方向需要 **AUTH-B2**；
- **不得**把一次进程快照或一次网络连接检查解释为不存在未来请求能力的证明。

**本工作包不强行给出可行结论。** 该限制的解除需要：AUTH-B2 的官方审查确立「该固定二进制在该锁定配置下不派生任何后代」，或战略层接受某种结构性变更（其本身需要单独的 scope/架构裁决），或 D1 被重新裁决。
