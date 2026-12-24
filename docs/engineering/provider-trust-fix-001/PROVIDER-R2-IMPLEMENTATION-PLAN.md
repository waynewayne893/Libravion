# PROVIDER-R2-IMPLEMENTATION-PLAN.md

**任务**：`PROVIDER-R2-LIFECYCLE-001` · Phase A（实现交接方案）
**执行者**：MiniMax Code · M4（**本阶段不实施**）
**交接对象**：M3.1 Flash
**固定基线**：源码 Candidate `c45d96ed717c92b6466d1bc6ebd43681eb0b6b7b`；Evidence HEAD `675548a166cd61c24a98a79ce116aa55a7f87943`
**分支**：`minimax/macos-provider-trust-fix-001`
**性质**：**本文件是工作包，不是实施许可。Phase A 不修改任何生产源码或测试。**

**前置条件（全部满足才可开工）**：
1. 战略层已冻结 `PROVIDER-R2-LIFECYCLE-CONTRACT.md`（v1.0 草案 → 冻结）；
2. 决策点 D1、D2、D3、D5 已裁决（见 `PROVIDER-R2-LIFECYCLE-ANALYSIS.md` §5）；
3. 本文件 §9 的授权边界已确认。

---

## 1. 推荐方案与选择依据

### 1.1 推荐

**路线 A ∧ 路线 B 的组合（R-A+B），分阶段落地；Phase B-1 只交付证据机制与验证，不翻转任何门禁。**

| 阶段 | 内容 | 是否改变任何落库结果 | 授权 |
|---|---|---|---|
| **B-1** | 实现已知集合核算机制（纯函数 + 可注入进程表源）+ scope 形状锁定测试 + 合成验证 + 诊断投影 | **否**（对 `Profile::Official` 与三个探针均为 no-op） | 本工作包 |
| **B-2** | 官方审查证据（路线 A）+ 战略层对 R-ESCAPE 的裁决 + **开启 `Profile::Official` 门禁的独立签名变更** | 是 | **AUTH-R2-3**（独立） |
| **B-3** | 一次受授权的真实 Provider 运行验证 | 是 | **AUTH-R2-2**（独立） |

### 1.2 选择依据

1. **单靠路线 A 不足**：结论依赖本阶段不可获得的官方审查；且官方资料抬高反先验（沙箱外网络代理、harness 使用 `setsid()`/`setpgid()`）。
2. **单靠路线 B 不足**：归因规则完整性有残留（R-ESCAPE），且新增观测面需战略层批准。
3. **A ∧ B**：A 给已知集合的**上界与合理性依据**，B 给**运行时实测证据**；二者是**附加必要条件**，任一不成立即退回 `UNKNOWN`。
4. **路线 C1（launchd 容器）不采用**：新增用户 launchd 持久面、改变信任模型、失败模式未知、成本与风险显著更高；列为战略层可选长期方向（D4）。
5. **机制与门禁解耦**：Phase B-1 把「证据机制」与「门禁开启」分开。机制可被合成验证完整覆盖而**不改变任何生产或探针行为**；门禁开启是一个可单独审计、单独授权、单独回滚的最小变更。

### 1.3 Phase B-1 的设计取向（关键）

**Phase B-1 不修改任何决策路径。** 具体地：

- **不修改** `Owner::close()` 的 `clear` 表达式；
- **不修改** `descendants` 的取值映射；
- **不修改** `reason` 的取值集合与优先级；
- **不修改** `Profile::Official::helpers_cleared()`（必须仍为 `false`）；
- **不修改** 三个探针的任何逻辑。

Phase B-1 交付的是：**一个自包含、纯函数化、可注入、可单测的证据模块**（`native/chat/lifecycle.rs`）+ **一个纯决策函数**（把契约 §5 的三类迁移规则编码为可单测的纯函数，**当前不被任何生产路径调用**）+ **scope 形状锁定测试** + **诊断投影**（只写内存态与诊断输出，不入 Ledger）。

> **为什么不做「顺手重构 `Owner::close()`」**：把 `clear`/`descendants`/`reason` 的判定提取为 `lifecycle::decide()` 并在 Phase B-1 就接入，虽然更「整洁」，但会改动生产关闭路径这一最敏感代码，且在门禁仍关闭时**没有任何行为收益**。风险/收益不成立。**决策函数在 B-1 交付并单测；接入留给 B-2 与门禁开启同批完成。** 若战略层偏好提前接入，见决策点 **D6**。

---

## 2. 工作包总览与执行顺序

| WP | 名称 | 依赖 | 产出 |
|---|---|---|---|
| **WP-1** | 生命周期证据模块（`lifecycle.rs`） | — | 纯函数 + 可注入进程表源 + 身份比较 |
| **WP-2** | 纯决策函数（契约 §5 三类规则） | WP-1 | `decide()` + 决策表；**不被生产路径调用** |
| **WP-3** | scope 形状锁定与双生产者一致性测试 | — | 测试（**不改 scope 字节**） |
| **WP-4** | 合成验证（正常 / 异常 / 证据不足 / 逃逸） | WP-1, WP-2 | 单元测试矩阵 |
| **WP-5** | 诊断投影（不入 Ledger） | WP-1 | 内存态结构 + 序列化；**无判定用途** |
| **WP-6** | 门禁与回归 | WP-1..WP-5 | Release 标记扫描、probe 构建、全量回归 |

**执行顺序**：WP-3 → WP-1 → WP-2 → WP-4 → WP-5 → WP-6。**不得并行修改同一文件。**

---

## 3. 工作包明细

### WP-1 — 生命周期证据模块

**目标**：把「已知集合」变成可测量对象，且**不引入任何判定副作用**。

**文件**：新增 `apps/desktop/src-tauri/src/native/chat/lifecycle.rs`；在 `native/chat/mod.rs` 增加**无条件** `mod lifecycle;`（**不得**置于 `#[cfg(any(test, h1_handshake_probe))]` 下——生产需要它）。

**必须包含的类型与函数（形状要求）**：

```rust
/// 进程身份：pid 单独不足以标识进程（PID 可重用）。
pub(super) struct ProcessIdentity { pub pid: i32, pub start: (i64, i64) }

/// 可注入的进程表源。生产实现与测试替身共用同一接口。
pub(super) trait ProcessTable {
    fn snapshot(&self) -> Result<Vec<ProcessRow>>;
}
pub(super) struct ProcessRow {
    pub identity: ProcessIdentity,
    pub ppid: i32,
    pub pgid: i32,
    pub sid: i32,
    pub uid: u32,
    /// 仅在 D2 批准 K3 时填充；否则恒为 None。
    pub env_marker: Option<String>,
}

pub(super) enum Attribution { Group, Ancestry, EnvMarker, PipeHolder }

pub(super) struct KnownSetMember { pub identity: ProcessIdentity, pub attributions: Vec<Attribution> }

pub(super) enum Observation {
    /// 观测成功；members 为已知集合成员。
    Observed { members: Vec<KnownSetMember>, at: (i64, i64) },
    /// 观测失败 / 超时 / 不完整 / 不确定。**必须 fail-closed。**
    Unavailable { why: &'static str },
}

/// 归因规则 K1/K2/K4（K3 仅在 D2 批准后启用）。
pub(super) fn attribute(anchor: &Anchor, rows: &[ProcessRow]) -> Vec<KnownSetMember>;

/// 已知集合退出证据（契约 §3.2 X-1..X-5）。
pub(super) fn exit_evidence(first: &Observation, second: &Observation, settle_ms: u64) -> ExitEvidence;

pub(super) enum ExitEvidence { Established, NotEstablished, Residual, Unavailable }
```

**硬性约束**：
- **不得**访问 Ledger、pin、scope、approval、Keychain 或任何文件写入路径；
- **不得**新增 CLI 参数或诊断入口；
- **不得**包含任何诊断标记字符串（见 WP-6 的标记清单）；
- **不得**在 `attribute` 中把 `pid` 单独作为身份；**必须**比较 `(pid, start)`；
- **任何** `ProcessTable::snapshot()` 失败、超时或返回不完整 → `Observation::Unavailable`；**不得**降级为「空集合」；
- **不得**把 `Observation::Observed { members: [] }` 与 `Observation::Unavailable` 混同。

**验收**：
- 编译通过（debug / release / `--cfg h1_handshake_probe` 三种配置）；
- 单元测试覆盖：K1/K2/K4 命中、身份比较、PID 重用、快照失败 fail-closed、两次观测与间隔、新增进程检测；
- 无 `unsafe` 新增（若必须使用 `libproc` FFI，则**必须**与 `mod.rs` 现有 `extern "C"` 风格一致，并在实现收据中列出全部新增 FFI 符号与 SAFETY 注释）。

**失败条件**：需要修改白名单外文件；需要新增 env 键；需要读取 Ledger；`snapshot()` 无法 fail-closed。

---

### WP-2 — 纯决策函数

**目标**：把契约 §5 的三类迁移规则编码为**可单测的纯函数**，**当前不被任何生产路径调用**。

**文件**：`lifecycle.rs`（同 WP-1）。

**形状要求**：

```rust
pub(super) struct CloseObservation {
    // 既有证据（与 Owner::close 现有字段一一对应）
    pub waited: bool,            // close_chat() Ok
    pub live_before_close: bool,
    pub identity_before: bool,
    pub identity_after: bool,
    pub anomaly: bool,
    pub forced: bool,
    pub drained: bool,
    pub root: RootStatus,        // WaitCode(i32) | WaitSignal(String) | Unknown
    pub group: GroupState,       // EmptyObserved | KnownResidual | Unknown
    pub helpers_cleared: bool,   // Profile::helpers_cleared()
    pub lease_is_held: bool,
    pub reason_is_null: bool,
    pub pending_requests: bool,  // UNKNOWN/PREPARED/RUNNING
    // 新增证据
    pub known_set: Option<ExitEvidence>,   // None = 未配置证据源
}

pub(super) struct Decision {
    pub descendants: Descendants,   // Unknown | KnownResidual | KnownSetExited
    pub lease: LeaseTarget,         // Quarantined | ChatOnlyQuiesced
    pub reason: Option<Reason>,     // 既有取值集合，不扩展
}

pub(super) fn decide(obs: &CloseObservation) -> Decision;
```

**硬性约束**：
- `decide` 必须是**纯函数**：无 IO、无时钟、无随机、无全局状态；
- `reason` 的取值集合与优先级**必须**为：`IDENTITY` → `UNEXPECTED_ACTIVITY` → `HELPER_SCOPE_UNCONFIRMED` → `PIPES_UNKNOWN` → `EXIT_UNCERTAIN`（**不得扩展、不得重排**）；
- `known_set == None` 时，`decide` 的输出**必须与今天 `Owner::close()` 的输出逐字段一致**（这是等价性要求）；
- `known_set == Some(Unavailable | NotEstablished)` → `descendants=UNKNOWN`、`lease=QUARANTINED`；
- `known_set == Some(Residual)` → `descendants=KNOWN_RESIDUAL`、`lease=QUARANTINED`；
- `known_set == Some(Established)` **且** N-1..N-9、N-12 全部成立 **且** `helpers_cleared` → `KNOWN_SET_EXITED` + `CHAT_ONLY_QUIESCED` + `reason=None`；
- **不得**输出任何 `TREE_EXIT_CONFIRMED` 或等价语义；
- `decide` **不得**被 `Owner::close()`、任何探针或任何生产路径调用（B-1 阶段）。

**验收**：
- 决策表单测覆盖契约 §10 的 V-1..V-9；
- **等价性测试**：对现有全部 fixture 模式对应的 `CloseObservation` 形状（`allow`/`persistent`/`chat-stderr`/`cancel-*`/`forbidden`/`chat-exit`/`crash`/`chat-background`/`chat-hang`/`chat-residual`/`chat-escape`/`chat-detached` 等），`decide(known_set=None)` 的输出与该模式今天写入 Ledger 的结果**逐字段一致**；
- `Profile::Official.helpers_cleared()` 仍为 `false` 的断言保持通过（`tests.rs:820`）。

**失败条件**：等价性测试出现任何不一致；`reason` 集合或优先级被改动；`decide` 被生产路径调用。

---

### WP-3 — scope 形状锁定与双生产者一致性

**目标**：消除「两个独立 scope 生产者静默漂移」的风险（`PROVIDER-R2-LIFECYCLE-ANALYSIS.md` §3.1、§6 RR-5），**且不改变 scope 的任何字节**。

**文件**：`native/chat/tests.rs`（**仅新增测试**）。

**必须新增的测试**：

| ID | 测试 | 断言 |
|---|---|---|
| T-R2-S1 | scope 冻结形状 | `h1_probe::build_scope` 与 `Owner::scope()` 的输出**逐字节相同**，且解析后键集**恰好**为 10 个既有键、`policy == 2`、其余 9 个键的取值与冻结值一致 |
| T-R2-S2 | 双生产者一致性 | 在同一 `(base, home)` 上，两个生产者输出**逐字节相等** |
| T-R2-S3 | scope 摘要稳定性 | 同一 `(base, home)` 重复计算，摘要恒等 |
| T-R2-S4 | 键序无关性 | 断言序列化键序为字典序（`serde_json` 默认 `BTreeMap`），即插入顺序变化不改变输出 |
| T-R2-S5 | 负向：形状漂移可检测 | 构造一个键集多一键 / 少一键 / `policy` 变化的变体，断言与冻结形状**不等**（证明锁定有效） |

**硬性约束**：
- **不得**修改 `h1_probe::build_scope` 或 `Owner::scope()` 的任何字节；
- **不得**修改 scope 的任何键或值；
- **不得**修改 Ledger schema。

**验收**：T-R2-S1..S5 全通过；现有 scope 相关测试无变化。

**失败条件**：为使测试通过而改动 scope 字节（**绝对禁止**）。

---

### WP-4 — 合成验证

**目标**：在不启动真实 Provider、不新增 fixture 模式的前提下，完整覆盖契约 §10 的 V-1..V-10。

**文件**：`native/chat/tests.rs`（**仅新增测试**）；必要时在 `lifecycle.rs` 内新增测试模块。

**主验证手段：注入式进程表快照（确定性、无竞态、无需真实进程）**

| ID | 场景 | 构造 | 期望 |
|---|---|---|---|
| T-R2-01 | 正常关闭 | N-1..N-9、N-12 全部成立；`known_set=Established`；`helpers_cleared=true` | `KNOWN_SET_EXITED` + `CHAT_ONLY_QUIESCED` + `reason=None` |
| T-R2-02 | 证据不足（源未配置） | 同上但 `known_set=None` 且 `helpers_cleared=false` | `UNKNOWN` + `QUARANTINED` + `HELPER_SCOPE_UNCONFIRMED` |
| T-R2-03 | 证据不可得 | `known_set=Unavailable` | `UNKNOWN` + `QUARANTINED` |
| T-R2-04 | 退出证据不成立 | `known_set=NotEstablished`（两次观测不一致 / 间隔不足 / 出现新增进程） | `UNKNOWN` + `QUARANTINED` |
| T-R2-05 | 已知集合非空 | `known_set=Residual` | `KNOWN_RESIDUAL` + `QUARANTINED` |
| T-R2-06 | **逃逸后代（R-ESCAPE 投影）** | 构造一个 `pgid` 不同、`ppid=1`、无 env 标记、不持有管道的后代行 | **必须不在已知集合内**；且 `decide` **必须落 `UNKNOWN`**（不得落 `KNOWN_SET_EXITED`） |
| T-R2-07 | PID 重用 | 同一 `pid`、不同 `start` | **不得**判为已退出；必须判为不同进程 |
| T-R2-08 | 两次观测间新增进程 | 第一次空、第二次出现新可归因进程 | `NotEstablished` → `UNKNOWN` |
| T-R2-09 | 强杀 | `forced=true` | `QUARANTINED`；`reason` 优先级不变 |
| T-R2-10 | 非零退出 | `root=WaitCode(7)` | `QUARANTINED` |
| T-R2-11 | 信号终止 | `root=WaitSignal(...)` | `QUARANTINED` |
| T-R2-12 | 组残留 | `group=KnownResidual` | `KNOWN_RESIDUAL` + `QUARANTINED` |
| T-R2-13 | 组观测不确定 | `group=Unknown` | `UNKNOWN` + `QUARANTINED` |
| T-R2-14 | 管道未排空 | `drained=false` | `QUARANTINED` |
| T-R2-15 | 非预期事件 | `anomaly=true` | `QUARANTINED` + `UNEXPECTED_ACTIVITY` |
| T-R2-16 | 身份复核失败 | `identity_before=false` 或 `identity_after=false` | `QUARANTINED` + `IDENTITY` |
| T-R2-17 | 未决请求 | `pending_requests=true` | `QUARANTINED`（即使其余全干净） |
| T-R2-18 | 关闭前已退出 | `live_before_close=false` | `QUARANTINED` |
| T-R2-19 | `close_chat` 失败 | `waited=false` | `QUARANTINED` |
| T-R2-20 | 租约非 HELD | `lease_is_held=false`（其余全干净） | **不得**写 `CHAT_ONLY_QUIESCED` |
| T-R2-21 | `reason` 非空 | `reason_is_null=false`（其余全干净） | **不得**写 `CHAT_ONLY_QUIESCED` |
| T-R2-22 | 快照失败 fail-closed | `ProcessTable::snapshot()` 返回 `Err` | `Observation::Unavailable` → `UNKNOWN`（**不得**当作空集合） |
| T-R2-23 | 归因规则命中 | K1（pgid）、K2（祖先链）、K4（管道持有者）各自命中与不命中 | 命中判定正确；K3 在 D2 未批准时恒不命中 |
| T-R2-24 | 历史行不可变 | 现有两代 `runtime` 行的全部字段 | 实现前后**逐字节不变** |

**可选（需 D5 授权，本工作包默认不含）**：向 `tests/stdio-fixture.mjs` **追加**新模式做真实进程冒烟。**硬性约束**：现有模式的分支与行为**必须逐字节不变**；`Host::create()`（`b1_ui_fixture`）的 `include_bytes!` 一致性检查与 `Sandbox::new` 的复制逻辑会随文件同步变化，需一并复核。

**验收**：T-R2-01..T-R2-24 全通过；`cargo test` 无新增失败、无新增 ignore。

**失败条件**：任何 T-R2-* 失败；为通过测试而放宽断言；修改现有 fixture 模式行为。

---

### WP-5 — 诊断投影

**目标**：在不改变任何持久化字节的前提下，弥补 `Owner::close()` 的 `reason` 归因信息缺失（`PROVIDER-R2-LIFECYCLE-ANALYSIS.md` §2.11）。

**文件**：`lifecycle.rs`（结构定义）；**不接线到 Ledger**。

**必须包含**：
- `LifecycleDiagnostic { known_set_members: Vec<...>, attribution_hits: ..., observation_times: ..., evidence_level: E0..E4, detailed_reason: ... }`；
- `Serialize` 实现（用于诊断输出）；
- **明确注释**：该结构**不参与任何判定**，**不得**写入 Ledger、pin、scope 或 state 目录。

**硬性约束**：
- **不得**写入 Ledger 任何列；
- **不得**写入 state 目录任何文件；
- **不得**改变 `runtime.reason` 的取值或优先级；
- **不得**包含诊断标记字符串；
- 若 D3 裁决为「不修正且不加投影」，则 **WP-5 整包取消**。

**验收**：结构存在且可序列化；静态扫描确认无 Ledger/state 写入路径；无判定用途（可用「删除该结构后所有测试仍通过」证明）。

**失败条件**：投影被用于任何判定；投影写入 Ledger 或 state 目录。

---

### WP-6 — 门禁与回归

**目标**：证明 Phase B-1 **未削弱任何既有保护**。

**必须执行的检查（全部通过才算完成）**：

| ID | 检查 | 通过标准 |
|---|---|---|
| G-1 | 默认 Release 构建 | 成功；产物中**不出现**任何既有或新增诊断标记字符串 |
| G-2 | Release 标记扫描 | 既有标记全部 ABSENT：`RECOVERY_PROBE_DONE`、`H1_PROBE_DONE`、`H2_AUTH_DONE`、`--recover`、`--codex-state`、`--h2-auth`、`--h3-approve`、`--h3-account`、`h3-human:`、`h3_probe`、`人工授权`、`h3-approval-archive-v1`、`H3 诊断阶段仅允许`；**且**新增代码不引入任何新标记 |
| G-3 | `release + --cfg h1_handshake_probe` 构建 | **必须失败，exit 101**（`compile_error!` 保持） |
| G-4 | debug probe 构建 | 成功 |
| G-5 | 全量回归 | 无新增 failed、无新增 ignored（基线：427 passed / 0 failed / 3 ignored） |
| G-6 | `Profile::Official` 断言 | `helpers_cleared()` 仍为 `false`；`approved_package()` 与 `command()` 仍 fail-closed |
| G-7 | 源码 diff 范围 | `git diff --stat` 仅包含白名单文件（§4） |
| G-8 | scope 字节不变 | `h1_probe::build_scope` 与 `Owner::scope()` 的 diff 为空 |
| G-9 | Ledger schema 不变 | `ledger.rs` diff 为空 |
| G-10 | `TREE_EXIT_CONFIRMED` 扫描 | 源码、测试、文档、诊断输出中**零命中** |
| G-11 | 历史行不可变 | 只读核验真实 Ledger 两代 `runtime` 行字段与实现前一致（**只读**，`mode=ro&immutable=1`） |
| G-12 | 无新增 CLI 参数 | `--recover`/`--h3-approve`/`--h3-account`/`--codex-state` 的参数集不变 |

**硬性约束**：
- G-11 **必须只读**；**不得**以写模式打开真实 Ledger；
- **不得**为了通过门禁而修改门禁脚本或基线计数。

**失败条件**：G-1..G-12 任一不通过。

---

## 4. 允许修改的文件范围（白名单）

| 文件 | 允许的修改 | 禁止的修改 |
|---|---|---|
| `apps/desktop/src-tauri/src/native/chat/lifecycle.rs` | **新增**（无条件编译） | 不得含 Ledger/pin/scope/Keychain 访问；不得含诊断标记字符串；不得含 CLI |
| `apps/desktop/src-tauri/src/native/chat/mod.rs` | **仅**新增 `mod lifecycle;` 一行 | 不得改 `Owner::close()`、`close_chat()`、`group_state()`、`helpers_cleared()`、`Evidence`、`Server`、任何 `allow_*_rpc`、任何 `cfg` 门禁 |
| `apps/desktop/src-tauri/src/native/chat/tests.rs` | **仅新增**测试 | 不得修改或删除任何既有测试；不得修改既有断言 |

**白名单之外的一切文件：禁止修改。**

---

## 5. 禁止修改的模块（黑名单）

| 模块 / 文件 | 禁止理由 |
|---|---|
| `native/chat/ledger.rs` | schema 与全部门禁（不变量 I-01、I-04） |
| `native/chat/trust.rs` | pin 生成与比较（I-03） |
| `native/chat/policy.rs` | 账户/计费/线程校验（I-08） |
| `native/chat/home.rs` | 锁定配置、env 白名单、隔离（I-07、I-18） |
| `native/chat/product.rs` | 产品命令面与生产可达性 |
| `native/chat/recovery.rs` | 恢复路径（cfg-gated；不得改） |
| `native/chat/h1_probe.rs` / `h2_auth_probe.rs` / `h3_probe.rs` | 探针语义与既有诊断证据（RR-9） |
| `native/chat/provider_storage.rs` | 存储诊断入口 |
| `native.rs` | 平台分支、`spawn_checked`、Windows 进程树接线（I-15） |
| `process_host.rs` / `process_host_unsupported.rs` | Windows Job Object 与非 Windows 桩（I-15） |
| `tests/stdio-fixture.mjs` | 既有 fixture 模式行为（**除非 D5 授权追加**，且现有模式必须逐字节不变） |
| 任何真实 Ledger / 认证域 / state 目录 | 权限边界 |
| `docs/engineering/provider-trust-fix-001/` 下的既有文档 | 本轮已冻结；不得回改 |

---

## 6. 冻结安全不变量（实现必须逐条遵守）

完整列表见 `PROVIDER-R2-LIFECYCLE-CONTRACT.md` §6（I-01..I-20）。实现轮次必须逐条自检并在收据中逐条报告，其中与本工作包直接相关的为：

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
| I-11 | 不新增 CLI 参数；不接受调用方 pin/boot/scope/证据 |
| I-12 | `lease != 'HELD'` 时不得写 `CHAT_ONLY_QUIESCED` |
| I-13 | `descendants` 默认与兜底必须是 `UNKNOWN` |
| I-14 | 不得引入 `TREE_EXIT_CONFIRMED` 或等价声明 |
| I-15 | 不改 Windows 路径行为 |
| I-16 | 不得绕过证据不足的默认路径 |
| I-17 | **不得对 `Profile::Official` 开启 `helpers_cleared()` 门禁** |
| I-18 | 不得为归因注入新环境变量 |
| I-19 | 不得把组空/管道排空解释为进程树退出 |
| I-20 | 不得扩展 `KNOWN_SET_EXITED` 的语义 |

---

## 7. 测试矩阵

| 编号 | 类别 | 覆盖 | 关联验收 |
|---|---|---|---|
| T-R2-01..08 | 生命周期决策（合成） | 正常 / 证据不足 / 证据不可得 / 退出证据不成立 / 残留 / 逃逸 / PID 重用 / 新增进程 | V-1..V-4, V-6, V-7 |
| T-R2-09..19 | 异常关闭（合成） | 强杀 / 非零 / 信号 / 组残留 / 组不确定 / 管道 / anomaly / 身份 / 未决请求 / 关闭前退出 / `close_chat` 失败 | V-5 |
| T-R2-20..21 | 状态机守卫 | `lease != HELD` / `reason` 非空 | V-9 |
| T-R2-22 | fail-closed | 快照失败 | V-8 |
| T-R2-23 | 归因规则 | K1 / K2 / K4 命中与不命中；K3 默认不命中 | V-4 |
| T-R2-24 | 历史不可变 | 真实 Ledger 两代字段（只读） | V-10 |
| T-R2-S1..S5 | scope 锁定 | 形状 / 双生产者一致 / 摘要稳定 / 键序 / 负向 | V-11 |
| — | 门禁 | G-1..G-12 | V-12, V-13, V-14, V-15 |
| — | 既有回归 | 427 passed / 0 failed / 3 ignored 基线 | V-13 |

**矩阵完整性要求**：契约 §10 的 V-1..V-15 **必须全部**有对应测试或门禁项；缺一即视为未完成。

---

## 8. 正常关闭与异常关闭的合成验证

**全部为注入式（无真实进程、无真实 Provider、无网络）**：

| 情形 | 构造方式 | 关键断言 |
|---|---|---|
| **正常关闭** | `CloseObservation` 全部干净 + `known_set=Established` + `helpers_cleared=true` + `lease_is_held` + `reason_is_null` + `pending_requests=false` | `descendants=KNOWN_SET_EXITED`、`lease=CHAT_ONLY_QUIESCED`、`reason=None` |
| **正常关闭（当前现实）** | 同上但 `helpers_cleared=false`（Official 现状） | `descendants=UNKNOWN`、`lease=QUARANTINED`、`reason=HELPER_SCOPE_UNCONFIRMED` —— **与今天逐字节一致** |
| **异常关闭** | 逐项注入 A-1..A-11 的每一个触发条件 | `lease=QUARANTINED`；`descendants` 为 `KNOWN_RESIDUAL` 或 `UNKNOWN`；`reason` 取值与优先级**不变** |
| **证据不足** | `known_set=None` / `Unavailable` / `NotEstablished` | `UNKNOWN` + `QUARANTINED` + `HELPER_SCOPE_UNCONFIRMED` |
| **逃逸后代（R-ESCAPE）** | 进程表含一个 `pgid` 不同、`ppid=1`、无 env 标记、不持管道的行 | 该行**不在**已知集合内；`decide` **必须**落 `UNKNOWN` |

**逃逸后代用例是本矩阵的核心**：它把「不得把进程组为空等同于完整进程树退出」变成一个**可执行断言**。

---

## 9. 后续独立授权要求

以下事项**不在本工作包范围**，必须由战略层单独签发授权：

| ID | 事项 | 需要的授权内容 | 阻塞什么 |
|---|---|---|---|
| **AUTH-R2-1** | 官方 0.179.0 辅助进程集合的静态审查（路线 A） | 允许对固定官方包做只读审查（含符号/配置解析路径分析）；如需网络访问官方仓库或文档，需明确授权 | N-11（已知集合上界的合理性依据） |
| **AUTH-R2-2** | 一次受授权的真实 Provider 运行验证（路线 B 的真机证据） | 新时间窗 + 新预算（建议 `appServerStart=1`、`modelRequest=0`、`newGeneration=1`、`oauth=0`），并明确允许记录运行期进程表快照 | Phase B-3 全部 |
| **AUTH-R2-3** | 开启 `Profile::Official::helpers_cleared()` 门禁 | **独立签名变更**；需同时满足：AUTH-R2-1 完成、D1 已裁决、路线 B 机制已验证、`decide()` 已接入 `Owner::close()` | `CHAT_ONLY_QUIESCED` 对 Official 的可达性 |
| **AUTH-R2-4** | 本机 `libproc` / `KERN_PROCARGS2` 同 uid 可读性的只读实测 | 允许读取本机进程表（本阶段**不在**允许清单内） | WP-1 生产实现的可用性确认（**不阻塞 B-1**：B-1 用注入源） |
| **AUTH-R2-5** | 读取同 uid 其他进程环境（归因规则 K3） | D2 裁决为批准 | K3 启用 |
| **AUTH-R2-6** | 向 `tests/stdio-fixture.mjs` 追加新模式 | D5 裁决为允许 | 真实进程冒烟（可选） |

**注意**：AUTH-R2-4 与 AUTH-R2-5 都**不阻塞** Phase B-1——B-1 使用注入式进程表源，不接触真实进程表。

---

## 10. 失败条件与停止门禁

**立即停止并上报 `BLOCKED_WITH_EVIDENCE` 的条件（任一命中）**：

| ID | 条件 |
|---|---|
| **STOP-1** | 需要修改白名单（§4）之外的任何文件 |
| **STOP-2** | 需要修改 scope、pin、Ledger schema、任何既有门禁或任何 RPC allowlist |
| **STOP-3** | 需要对 `Profile::Official` 开启 `helpers_cleared()` 门禁 |
| **STOP-4** | 需要新增环境变量、新增 CLI 参数或新增诊断入口 |
| **STOP-5** | G-1..G-12 任一不通过 |
| **STOP-6** | 回归出现新增 failed 或新增 ignored |
| **STOP-7** | 等价性测试（T-R2-WP2）出现任何不一致 |
| **STOP-8** | 出现 `TREE_EXIT_CONFIRMED` 或等价声明 |
| **STOP-9** | 真实 Ledger 被以写模式打开，或历史行被改写 |
| **STOP-10** | `snapshot()` 无法 fail-closed（失败被降级为空集合） |
| **STOP-11** | 需要执行真实 Recovery / 启动 Provider / OAuth / 重启 / 模型请求 |
| **STOP-12** | 迭代超过两轮确定性修复仍未收敛 |

**停止时的交付要求**：保留全部失败证据（构建日志、测试输出、门禁扫描结果、`git diff`），产出 `BLOCKED_WITH_EVIDENCE` 报告，**不得**为了让门禁通过而修改门禁、基线或断言。

---

## 11. 交接清单与顺序

1. 阅读 `PROVIDER-R2-LIFECYCLE-ANALYSIS.md`（根因、路线比较、决策点）；
2. 阅读 `PROVIDER-R2-LIFECYCLE-CONTRACT.md`（术语、证据模型、状态机、冻结不变量、验收条件）;
3. 确认战略层已冻结契约且 D1/D2/D3/D5 已裁决;
4. 按 §2 顺序执行 WP-3 → WP-1 → WP-2 → WP-4 → WP-5 → WP-6;
5. 逐条报告 §6 的 I-01..I-20 自检结果;
6. 逐条报告 §10 的 STOP-1..STOP-12 未命中;
7. 产出实现收据，必须包含：
   - 变更文件清单与逐文件 SHA-256;
   - 新增 FFI 符号清单与 SAFETY 注释（若有）;
   - `KNOWN_SET_SETTLE_MS` 的取值（契约 U-6 要求写入收据）;
   - 门禁 G-1..G-12 的逐项结果;
   - 回归计数（passed / failed / ignored）;
   - 等价性测试的逐模式结果;
   - 未决与遗留项。

**提交与推送约束**：只在 `minimax/macos-provider-trust-fix-001` 分支追加；**不得** force push、创建 PR、merge、tag、release 或修改 `main`。

---

## 12. 明确不得实施的事项

1. **不得**在本阶段（Phase A）实施任何生产源码或测试修改。
2. **不得**启动真实 Codex Provider、创建新 generation 或 approval、执行真实 Recovery、重启系统、OAuth 或重新认证、发送模型请求。
3. **不得**修改真实 Ledger 或认证域。
4. **不得**重新设计已通过验证的 Trust Identity。
5. **不得**启动 H4、Wave 2 或 Track B。
6. **不得**对 `Profile::Official` 开启 `helpers_cleared()` 门禁（属 AUTH-R2-3）。
7. **不得**引入 `TREE_EXIT_CONFIRMED` 或任何等价声明。
8. **不得**弱化现有 `UNKNOWN` / `QUARANTINED` 保护。
9. **不得**为命名整洁修改 scope 或引入 Ledger 迁移。
10. **不得** force push、创建 PR、merge、tag、release 或修改 `main`。
