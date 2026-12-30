# PROVIDER-R2-LIFECYCLE-CONTRACT.md

**版本**：v1.1（Phase A.1 限定修订；修订项 C1–C6；战略裁决 D1–D6 已记录）
**任务**：`PROVIDER-R2-LIFECYCLE-001` · Phase A / A.1
**执行者**：MiniMax Code · M4
**固定基线**：源码 Candidate `c45d96ed717c92b6466d1bc6ebd43681eb0b6b7b`；Evidence HEAD（输入）`27ca83496975d6152fbc9518ee81adbe11cb8f9c`
**分支**：`minimax/macos-provider-trust-fix-001`
**本轮性质**：**仅契约修订**。未修改生产源码、未修改测试源码、未修改真实 Ledger / 认证域 / Keychain、未启动 Codex Provider、未创建 generation 或 approval、未执行 Recovery、未重启、未执行 OAuth、未发送模型请求、未运行构建或回归。

**与既有契约的关系**：本契约**不取代、不修改、不放宽** `RUNTIME-TRUST-IDENTITY-CONTRACT.md`（v1.1）的任何条款。若本契约与 v1.1 冲突，**以 v1.1 为准**，并视为本契约的缺陷。

**v1.1 修订摘要**：C1 阶段模型（见 ANALYSIS §4.7 与 PLAN §1）；C2 已知集合为空 vs 完整性成立的类型分离（§2.2、§3.2、§10）；C3 可信内部证据与非授权诊断投影的边界（§1.3、§5.1 N-10a/N-10b、§9 P-3、I-24）；C4 纯决策与提交分离（§5.1 N-13 移出、§5.5、I-25/I-26）；C5 `TREE_EXIT_CONFIRMED` 禁止口径（§6 I-14、§7、§10 V-15/V-19）；C6 B-1 收敛（见 PLAN §2）。

---

## 0. 生效条件

本契约**当前不生效**。生效需同时满足：

| ID | 条件 | 状态 |
|---|---|---|
| E-1 | 战略层冻结本契约 | **未满足** |
| E-2 | **B-1 授权**已签发（`READY_FOR_R2_B1_AUTHORIZATION` → 授权） | **未满足** |
| E-3 | D1–D6 裁决已记录 | **已满足**（本轮 §6 of ANALYSIS） |

**在 E-1 与 E-2 全部满足之前，本契约的全部条文仅作为设计与验收基准；不得据此修改生产源码，不得据此开启 `Profile::Official` 的任何门禁。**

> **重要**：即使本契约生效，`Profile::Official::helpers_cleared()` 的门禁**仍然关闭**。开启该门禁是**独立的、需单独签名的变更**（未决条款 U-1 / 阶段 B-4），不属于本契约的生效范围。

---

## 1. 术语与概念边界

### 1.1 五个必须分离的概念

| 术语 | 定义 | 载体 | 判定的问题 |
|---|---|---|---|
| **Runtime Trust policy** | 运行时信任身份代次与可接受比较关系 | pin 的 `policy` + `trust::compare_pins` | 「哪个运行时身份可信？」 |
| **Scope identity** | 一个 generation 的执行封套身份 | scope JSON 字符串 + SHA-256 | 「该 generation 在什么封套下运行？」 |
| **生命周期证据** | 关闭时观测到的过程事实 | `runtime.root`/`grp`/`descendants`/`pipes` + `reason` | 「关闭时观测到了什么？」 |
| **Lease admission** | 是否允许开始一个新 generation | `approval` 单槽 + `Ledger::idle()` + `begin` + `reconcile` | 「能否开始新 generation？」 |
| **Provider 认证与计费授权** | 是否允许发出请求、按什么计费 | 人工 `Authorization`（预算）+ `policy` 校验 + `BillingReceipt` + Keychain | 「能否发请求？按什么计费？」 |

**规范条文**：
- **T-1** 上述五个概念**不得**互相替代、互相推导或合并为单一判定。
- **T-2** **恢复 ≠ 准入**：正式 Recovery 只迁移租约状态，**不得**作为新 generation 的准入凭据；`LEGACY_DEVICE_RENUMBERING_COMPATIBILITY` **不得**用于准入或新 generation 审批。
- **T-3** **Scope identity ≠ Runtime Trust policy**：scope 的 `policy` 与 pin 的 `policy` 是**两个不同命名空间**，不得跨对象比较或互相赋值。
- **T-4** 生命周期证据**不得**被用作信任身份、准入或计费授权的输入。

### 1.2 生命周期术语

| 术语 | 定义 |
|---|---|
| **root** | 我们通过 `Command::spawn()` 创建的**直接子进程**（Codex App Server）。我们是其唯一父进程，可 `waitpid` |
| **进程组** | 由 `process_group(0)` 创建、`pgid == root pid` 的 POSIX 进程组 |
| **后代** | 由 root 派生的任何进程（含孙代），不论其进程组、父子关系或 stdio 归属 |
| **逃逸后代** | 已脱离本进程组的后代（经 `setpgid`/`setsid` 或以 `detached` 派生） |
| **管道持有者** | 仍持有我们 stdout 或 stderr 管道**写端**的任意进程 |
| **已知集合（KnownSet）** | 按 §3.1 规则可归因于本 generation 的进程集合。**它是可测量对象，不是全集** |
| **残留假设 R-ESCAPE** | §3.3 定义的、在 D2 允许的观测面下不可见的后代类 |

### 1.3 证据可信边界术语（**C3 新增**）

| 术语 | 定义 | 约束 |
|---|---|---|
| **可信内部证据** | 由**本进程内部**在运行时直接产生、未经任何外部输入参与的生命周期观测结果 | **不得**从调用方提供的 JSON、CLI 参数、诊断日志、文件、收据或任何其它非可信输入获取；**不得**提供从外部数据构造可信内部证据的公开构造函数 |
| **非授权诊断投影** | 仅用于人类审查的观测明细（已知集合成员、归因命中、观测时间、细分 reason 等） | **不得**参与任何判定；**不得**回流成为授权依据；**不得**写入 Ledger、pin、scope 或 state 目录 |
| **候选迁移意图（Intent）** | 纯决策函数的输出：表达「若提交成功则应迁移到何种状态」的**意图** | **不是**最终状态；不得被直接写入 Ledger |
| **提交核验** | 依据**实际原子事务及其影响行数**确定最终落库状态的过程 | 属于提交层，不属于纯决策函数的输入 |

---

## 2. 生命周期证据模型

### 2.1 字段语义与取值域

| 字段 | 取值域 | 语义 | 写入时机 |
|---|---|---|---|
| `root` | `WAIT:<code>` / `WAIT:<signal>` / `UNKNOWN` / `OWNED_LIVE` | root 的 `waitpid` 结果 | 运行中 `OWNED_LIVE`；关闭后 `WAIT:*` 或 `UNKNOWN` |
| `grp` | `ANCHORED` / `EMPTY_OBSERVED` / `KNOWN_RESIDUAL` / `UNKNOWN` | 进程组观测 | 运行中 `ANCHORED`；关闭后三者之一 |
| `descendants` | `NOT_ASSESSED` / `UNKNOWN` / `KNOWN_RESIDUAL` / `KNOWN_SET_EXITED` | **已知集合**的退出证据 | 与 `lease` **同一原子事务**（§5.5） |
| `pipes` | `0` / `1` | stdout 与 stderr 是否**均**已 EOF | 同上 |
| `reason` | `NULL` / `IDENTITY` / `UNEXPECTED_ACTIVITY` / `HELPER_SCOPE_UNCONFIRMED` / `PIPES_UNKNOWN` / `EXIT_UNCERTAIN` / `START_FAILED` / `HOST_LOST` / `REQUEST_OR_IDENTITY_UNKNOWN` / `IDLE_ACTIVITY` / `IDLE_EXIT` | quarantine 归因 | `quarantine()` 事务内 |
| `lease` | `STARTING` / `HELD` / `QUARANTINED` / `CHAT_ONLY_QUIESCED` / `RECOVERED_BY_VERIFIED_REBOOT` | 租约状态 | 见 §4 |

**规范条文**：
- **F-1** `descendants` 的取值域**不得扩展**。**不得**新增 `TREE_EXIT_CONFIRMED` 或任何语义等价于「完整进程树已退出」的取值（口径见 §6 I-14、§7、§10 V-15/V-19）。
- **F-2** `KNOWN_SET_EXITED` 的语义被**严格限定**为：「按 §3 规则确立的已知集合，其全部成员已退出，**且完整性依据与独立危害约束证据均已成立**」。**它不表示、不暗示、也不得被解释为**「该 generation 的任何后代进程都不再存在」。
- **F-3** `descendants` 的**默认值与兜底值必须是 `UNKNOWN`**。任何证据缺失、超时、失败或不确定都必须落 `UNKNOWN`。
- **F-4** `pipes=1` 的语义是「观测瞬间无任何进程持有我们 stdout/stderr 写端」，**不得**被解释为「无后代存活」。
- **F-5** `grp=EMPTY_OBSERVED` 的语义是「观测瞬间进程组 `pgid` 无成员」，**不得**被解释为「无后代存活」。**进程组为空不得被等同于完整进程树退出。**
- **F-6** `root=WAIT:0` 的语义是「我们的直接子进程以退出码 0 结束」，**不得**被解释为「后代已退出」。

### 2.2 证据等级（**C2 修订**）

| 等级 | 名称 | 成立的命题 | 现有实现 |
|---|---|---|---|
| **E0** | 无证据 | 无 | — |
| **E1** | owner wait | root 已退出且退出码已知 | `mod.rs:243-252` |
| **E2** | 进程组观测 | 进程组 `pgid` 无成员 | `mod.rs:263-269` |
| **E3** | 管道排空 | 无进程持有我们 stdout/stderr 写端 | `mod.rs:230-262` |
| **E4** | **已知集合成员为空** | 两次连续观测中，**可归因成员集均为空** | **本契约设计；当前不存在** |
| **E5** | **已知集合完整性成立** | 已知集合**确实覆盖**该 generation 的全部后代 | **本机制无法确立；必须由独立来源提供** |

**规范条文**：
- **L-1** E1 ⊂ E2 ⊂ E3 在**证明范围上互不包含**。**不得**由 E1∧E2∧E3 推出 E4。
- **L-2** **E4 ≠ E5。** 「成员集为空」是**观测事实**；「集合完整性成立」是**本机制无法确立的性质**。**不得**由 E4 推出 E5，**不得**把 E4 表述为 E5。
- **L-3** **E4 单独不构成释放依据。** `descendants=KNOWN_SET_EXITED` 要求 E1 ∧ E2 ∧ E3 ∧ E4 ∧ **E5** ∧ §5.1 的全部条件 ∧ **独立危害约束证据**（§3.4）。
- **L-4** E5 的来源**不得**是本观测机制。它必须来自独立来源（官方实现审查结论 ∧ 版本绑定 ∧ 未失效），且该来源本身受 §1.3「可信内部证据」约束——**不得**从调用方 JSON、诊断日志或任何非可信输入获取。
- **L-5** 在 E5 与独立危害约束证据均不可得时（**当前状态**），任何观测结果都**不得**导致 Official 租约释放。

### 2.3 不可变性

- **M-1** 历史 `runtime` 行的 `boot`/`pin`/`scope`/`pid`/`pgid`/`root`/`grp`/`descendants`/`pipes`/`reason` **一律不可改写**。正式 Recovery 只允许迁移 `lease` 并新增 `recovery` 行。
- **M-2** 现有两代（generation 1、2）的 `descendants=UNKNOWN` **永久保留**，不得以任何新证据回填。
- **M-3** `Ledger::open` 的 `HOST_LOST` 兜底（`STARTING`/`HELD` → `QUARANTINED` + `root`/`grp`/`descendants`=`UNKNOWN` + `reason='HOST_LOST'`）**不变**。

---

## 3. 已知集合（KnownSet）

### 3.1 归因规则（**D2 修订**）

| ID | 归因规则 | 观测手段 | 状态 |
|---|---|---|---|
| **K1** | `pgid == 本 generation 的 pgid` | 进程表枚举：`pid`/`ppid`/`pgid`/`sid`/`uid`/启动时间 | **D2 批准** |
| **K2** | 祖先链（按 `ppid` + 进程启动时间）可达 root pid | 同上 | **D2 批准** |
| **K3** | 进程环境含本 generation 专属标记 | 读取其他进程环境 | **D2 禁用。本契约不得实现、不得测试、不得预留读取路径** |
| **K4** | 持有我们 stdout/stderr 管道写端 | 真实文件描述符枚举 | **D2 限制：仅允许合成注入；真实 fd 枚举需独立授权**。既有 EOF 型 `drained` 观测（E3）不变 |

**规范条文**：
- **K-1** 已知集合是**可测量对象**，其成员资格由**已批准规则**的并集确定。**不得**使用未获批准的观测维度。
- **K-2** **不得**为归因目的向子进程注入新的环境变量（会改变 scope 与 spawn 环境边界；不变量 I-18）。
- **K-3** 进程身份**必须**用 `(pid, 启动时间)` 或等价不可重用标识比较，**不得**仅用 `pid`。
- **K-4** 任何枚举步骤失败、超时、返回不完整或不确定 → 已知集合**视为未确立** → `descendants=UNKNOWN`。**不得**把失败降级为「空集合」。
- **K-5** 已知集合的**完整性不是本机制的输出**（见 §2.2 L-2）。

### 3.2 观测结果与退出证据（**C2 修订**）

**观测**：

```
Observation ::=
    Observed { members: Vec<KnownSetMember>, at: Timestamp }   // 观测成功
  | Unavailable { why }                                        // 失败/超时/不完整/不确定 —— 必须 fail-closed
```

**成员为空（E4）**：两次连续观测的 `members` **均为空**、间隔不小于实现常量 `KNOWN_SET_SETTLE_MS`（由实现确定并写入实现收据；本契约不预设数值）、且两次之间**未出现**新的可归因进程、且每次观测均使用 `(pid, 启动时间)` 身份比较。

**规范条文**：
- **X-1** 上述任一条件不成立 → **成员为空不成立** → `descendants=UNKNOWN`。
- **X-2** 任一观测发现成员 → `descendants=KNOWN_RESIDUAL`，租约 quarantine。
- **X-3** **成员为空必须与完整性成立在类型上分离。** 契约要求存在两个不同类型：
  - `MembersEmpty`——**观测事实**，可由本机制产生；
  - `CompletenessEstablished`——**完整性依据**，**本机制不得产生**。在 B-1 阶段该类型**必须没有构造器**（ uninhabited ），以使「完整性成立」在编译期不可被伪造。
- **X-4** `descendants=KNOWN_SET_EXITED` 需要 `MembersEmpty` **且** `CompletenessEstablished` **且** §3.4 的独立危害约束证据。**仅有 `MembersEmpty` 时必须落 `UNKNOWN`。**
- **X-5** `CompletenessEstablished` 的来源受 §1.3 约束：**不得**来自调用方 JSON、诊断日志、收据文件或任何非可信输入。

### 3.3 残留假设 R-ESCAPE（**D1/D2 修订**）

> **R-ESCAPE**：存在一类后代进程，若它**同时**满足：
> (a) 已脱离本 generation 的进程组（`setpgid`/`setsid` 或以 `detached` 派生）；
> (b) 已关闭或从未继承我们的 stdout/stderr 写端；
> (c) 已被 reparent 到 `launchd`/`init`（祖先链不可追溯）；
> (d) 在 D2 允许的元数据（`pid`/`ppid`/`pgid`/`sid`/`uid`/启动时间）下与任何其它进程不可区分；
>
> 则它在 K1/K2 的任何观测中都**不可见**，因而**不在已知集合内**。

**规范条文**：
- **R-1** R-ESCAPE 是**结构性**的：任何基于进程组、管道、身份元数据或祖先链的观测都无法闭合它。**不得**声称已闭合。
- **R-2** 本契约**不**声称、不暗示、也不允许任何实现声称「完整进程树已退出」。
- **R-3** R-ESCAPE 的**危害面**（详见 `PROVIDER-R2-LIFECYCLE-ANALYSIS.md` §5）：
  - **认证能力残留**：逃逸后代可继续持有 Keychain 凭据句柄或已认证会话，在 generation 边界之外以该账户身份行动；
  - **网络请求与计费预算**：可在 `request` 账本之外发出请求，使「`requestCount=0` 证明请求未发生」失效，并绕过 `model_request_budget`；
  - **持久化 home 污染**：`codex-home` **跨 generation 共享**（`home.rs:287`；仅 `cwd` 按代隔离，`home.rs:333-335`），逃逸后代可污染下一代专属 home。
- **R-4** **D1 裁决：暂不接受 R-ESCAPE 对 Official 租约释放的残留风险。** 因此 `descendants=KNOWN_SET_EXITED` 的安全性**不是自动成立的**；必须先有 §3.4 的独立危害约束证据。**在该证据可得之前，`KNOWN_SET_EXITED` 不得对 `Profile::Official` 写入。**
- **R-5** **不得**把一次进程快照或一次网络连接检查解释为「不存在未来请求能力」的证明——二者都是**瞬时**观测。
- **R-6** 三类危害在当前 macOS 架构与 D1/D2 约束下**均无法充分验证**（见 ANALYSIS §5.3–§5.4）。本契约**不强行给出可行结论**，并记录该限制。

### 3.4 独立危害约束证据（**D1 新增**）

`CompletenessEstablished` 之外，释放还要求**独立危害约束证据**，其形态属未决条款 U-2。本契约仅规定其**必须满足的约束**：

- **H-1** 证据**不得**来自调用方 JSON、诊断日志或任何非可信输入（§1.3）。
- **H-2** 证据**不得**是单次瞬时观测（快照、连接检查）。**不得**用它证明「不存在未来请求能力」。
- **H-3** 证据**不得**依赖 D2 禁止的观测面（其他进程环境、命令行参数、内存、凭据、Keychain 内容）。
- **H-4** 证据必须能覆盖 §3.3 R-3 的**全部三类**危害，或由战略层显式裁决某类危害可被接受。
- **H-5** 在当前条件下，**没有任何证据形态能满足 H-1..H-4**。因此 **Official 租约释放在当前架构下不可授权**；本契约据此**不**提供可行结论，只记录限制。

---

## 4. 租约状态机

### 4.1 状态与合法迁移

```
                begin()
   (无活动行) ──────────► STARTING
                              │
              启动核验通过      │  启动核验失败 / 进程组归属未确认
            ┌─────────────────┤──────────────────┐
            ▼                 ▼                  ▼
          HELD            QUARANTINED(START_FAILED)
            │
            │ 关闭（§5）
   ┌────────┼─────────────────────────┐
   │        │                         │
   ▼        ▼                         ▼
CHAT_ONLY  QUARANTINED          （宿主消失）
QUIESCED   (各类 reason)                │
   │        │                          │ 下次 Ledger::open
   │        │                          ▼
   │        │                    QUARANTINED(HOST_LOST)
   │        │                          │
   └────────┴──────────────────────────┤
                                       │ 正式 Recovery（需新系统代次）
                                       ▼
                        RECOVERED_BY_VERIFIED_REBOOT
```

### 4.2 规范条文

- **S-1** 任何时刻**至多一个**活动 generation。`Ledger::open` 的部分唯一索引（排除 `CHAT_ONLY_QUIESCED` 与 `RECOVERED_BY_VERIFIED_REBOOT`）**不变**。
- **S-2** `Ledger::idle()` **不变**。
- **S-3** `Ledger::begin()` **不变**：必须 `valid_boot` 且 `approval` 中存在**精确等值**的 pin。
- **S-4** `Ledger::reconcile()` **不变**。
- **S-5** `Ledger::quarantine()` **不变**：`request` 的 `PREPARED`/`RUNNING` 转 `UNKNOWN`；`lease` 由 `STARTING`/`HELD` 转 `QUARANTINED`；`reason` 用 `COALESCE(reason, ?)`（**既有 reason 不被覆盖**）。
- **S-6** `Ledger::open()` 的完整性校验**不变**。
- **S-7** **禁止的迁移**：
  - `QUARANTINED` → `CHAT_ONLY_QUIESCED`（**任何**情形、**任何**证据）；
  - `RECOVERED_BY_VERIFIED_REBOOT` → `CHAT_ONLY_QUIESCED`;
  - `STARTING` → `CHAT_ONLY_QUIESCED`;
  - 任何 `lease != 'HELD'` 的行写入 `CHAT_ONLY_QUIESCED`;
  - 任何 `descendants` 值在 `lease` 迁移**之外**的改写（**C4**：见 §5.5）；
  - 任何 `UNKNOWN` → `KNOWN_SET_EXITED` 的**回填**（含对历史行）。

---

## 5. 三类关闭情形的状态迁移规则

### 5.1 情形一：正常关闭（可释放）

**全部**条件成立时，方可写 `descendants='KNOWN_SET_EXITED'`、`reason=NULL`、`lease='CHAT_ONLY_QUIESCED'`：

| ID | 条件 | 来源 |
|---|---|---|
| **N-1** | `root == "WAIT:0"` | E1 |
| **N-2** | `!forced`（未强杀） | `mod.rs:249-253` |
| **N-3** | `grp == "EMPTY_OBSERVED"` | E2 |
| **N-4** | `pipes == 1`（stdout 与 stderr 均 EOF） | E3 |
| **N-5** | `!anomaly` | `Evidence::observe` |
| **N-6** | 关闭前后身份复核均通过（scope + pin + boot） | `Owner::recheck` |
| **N-7** | 本 generation 的 `request` 无 `UNKNOWN`/`PREPARED`/`RUNNING` | `mod.rs:620` |
| **N-8** | `live_before_close == true` | `mod.rs:580` |
| **N-9** | `close_chat()` 返回 `Ok` | `mod.rs:221-283` |
| **N-10a** | **可信内部证据**：已知集合观测由**本进程内部**产生（§1.3）；**不得**来自调用方 JSON、CLI 参数、诊断日志、收据文件或任何非可信输入 | **C3 新增** |
| **N-10b** | **成员为空成立**（E4）：两次连续观测成员集均为空、间隔达标、其间无新增可归因进程、身份用 `(pid, 启动时间)` 比较 | **C2** |
| **N-10c** | **完整性依据成立**（E5）：来自独立来源（官方实现审查 ∧ 版本绑定 ∧ 未失效）；**本机制不得产生** | **C2** |
| **N-10d** | **独立危害约束证据成立**（§3.4 H-1..H-4） | **D1 新增** |
| **N-12** | 当前 `lease == 'HELD'` 且 `reason IS NULL` | `mod.rs:620` |

> **N-13 已移出本表**——它属于**提交结果核验**，不是纯决策函数的前置输入。见 §5.5。

**规范条文**：
- **N-14** N-1..N-10d、N-12 **任一**不成立 → **不得**写 `KNOWN_SET_EXITED`；按 §5.2 或 §5.3 处理。
- **N-15** N-10a..N-10d 是**附加必要条件**。它们**不替换、不弱化** N-1..N-9、N-12 中的任何一条。
- **N-16** 写入 `CHAT_ONLY_QUIESCED` 的 SQL **必须**保留现有 `WHERE generation=?1 AND lease='HELD' AND reason IS NULL AND NOT EXISTS(...)` **全部谓词**（C4：**不得改变现有 SQL 安全谓词**）。
- **N-17** **当前状态下 N-10c 与 N-10d 均不可得**（§3.4 H-5），因此**情形一在当前架构下对 `Profile::Official` 不可达**。

### 5.2 情形二：异常关闭（必须 quarantine）

**任一**条件成立即 quarantine：

| ID | 触发条件 |
|---|---|
| **A-1** | `forced == true` |
| **A-2** | `root != "WAIT:0"` |
| **A-3** | `grp == "KNOWN_RESIDUAL"` |
| **A-4** | `grp == "UNKNOWN"` |
| **A-5** | `pipes == 0` |
| **A-6** | `anomaly == true` |
| **A-7** | 关闭前或关闭后身份复核失败 |
| **A-8** | `request` 存在 `UNKNOWN`/`PREPARED`/`RUNNING` |
| **A-9** | `live_before_close == false` |
| **A-10** | `close_chat()` 返回 `Err` |
| **A-11** | 已知集合观测发现**非空**成员集 |
| **A-12** | 宿主在 `STARTING`/`HELD` 期间消失（`Ledger::open` 的 `HOST_LOST` 兜底） |

**落库规则**：
- **A-13** `lease='QUARANTINED'`。
- **A-14** `descendants` = `KNOWN_RESIDUAL`（当 A-3 或 A-11 成立）否则 `UNKNOWN`。
- **A-15** `reason` 的**取值集合与优先级保持不变**（**D3**）：`IDENTITY` → `UNEXPECTED_ACTIVITY` → `HELPER_SCOPE_UNCONFIRMED` → `PIPES_UNKNOWN` → `EXIT_UNCERTAIN`。
- **A-16** `request` 中本 generation 的 `PREPARED`/`RUNNING` 一律转 `UNKNOWN`。
- **A-17** 异常路径的证明要求**严格弱于**正常路径。**不得**反向调整。

### 5.3 情形三：证据不足（默认路径）

**触发条件**：证据类不可得 / 超时 / 失败 / 返回不完整 / 不确定 / 部分满足；或 N-10a..N-10d 任一缺失；或 `CompletenessEstablished` 缺失、失效、版本不匹配；或 §3.4 独立危害约束证据缺失；或任何枚举或归因步骤返回错误。

**落库规则**：
- **I-1** `descendants='UNKNOWN'`。
- **I-2** `lease='QUARANTINED'`。
- **I-3** `reason='HELPER_SCOPE_UNCONFIRMED'`（当 `identity` 正常且无 `anomaly`）。
- **I-4** **该结果与本契约生效前的行为逐字节一致。这是默认路径，不得被任何新逻辑绕过、跳过或降级。**

### 5.4 三类情形对照

| 维度 | 正常关闭 | 异常关闭 | 证据不足 |
|---|---|---|---|
| 判定 | N-1..N-10d、N-12 **全部**成立 | A-1..A-12 **任一**成立 | 证据类不可得/失败/不确定 |
| `descendants` | `KNOWN_SET_EXITED` | `KNOWN_RESIDUAL` 或 `UNKNOWN` | `UNKNOWN` |
| `lease` | `CHAT_ONLY_QUIESCED` | `QUARANTINED` | `QUARANTINED` |
| `reason` | `NULL` | 既有优先级不变 | `HELPER_SCOPE_UNCONFIRMED` |
| 是否为默认路径 | 否 | 否 | **是** |
| 与今天行为是否一致 | **否**（今天不可达） | **是** | **是** |
| **当前架构下是否可达** | **否**（N-10c/N-10d 不可得） | 是 | 是 |

### 5.5 提交核验与原子性（**C4 新增**）

**背景（已核实的源码事实）**：现有 `Owner::close()` 用**两条独立语句**落库（`mod.rs:610-620`）——先无条件写 `root`/`grp`/`descendants`/`pipes`，再尝试 `CHAT_ONLY_QUIESCED` 的 `UPDATE`；若后者影响行数 `!= 1` 则落入 `quarantine()`。因此当 `clear==true` 但 quiesce `UPDATE` 影响 0 行时，该行最终为 **`lease='QUARANTINED'` + `descendants='KNOWN_SET_EXITED'`**，且该状态**不被既有完整性校验拒绝**（`ledger.rs:58-62` 只约束 `CHAT_ONLY_QUIESCED` 与 `RECOVERED_BY_VERIFIED_REBOOT` 行）。今天在 `Profile::Official` 下不可达；Fixture 下是否实际发生本轮未证实。

**规范条文**：
- **C-1** **纯决策函数只能生成候选迁移意图（Intent）。** 它**不得**直接写 Ledger，**不得**输出最终状态，**不得**把提交结果作为前置输入。
- **C-2** **N-13（`UPDATE` 影响恰好 1 行）属于提交结果核验，不属于纯函数前置输入。** 纯函数**不得**接收影响行数或事务结果。
- **C-3** **最终状态必须依据实际原子事务及其影响行数确定。** 若提交未产生预期结果，最终状态必须回落到 quarantine 语义，且 `descendants` **不得**停留在 `KNOWN_SET_EXITED`。
- **C-4** **`descendants` 与 `lease` 必须在同一原子事务中落定。** **不得**先写 `descendants` 再尝试租约迁移。
- **C-5** **不得改变现有 SQL 安全谓词**（`WHERE generation=?1 AND lease='HELD' AND reason IS NULL AND NOT EXISTS(...)` 全部保留）。
- **C-6** 纯函数必须无 IO、无时钟、无随机、无全局状态。
- **C-7** 本节要求自**引入纯决策函数的那一阶段（B-2）**起生效。**D6 已裁决 B-1 不接入 `Owner::close()` 或探针决策路径**，故 B-1 不实现决策函数。

---

## 6. 冻结安全不变量

| ID | 不变量 | 违反后果 |
|---|---|---|
| **I-01** | 不得修改 Ledger schema（表、列、索引、触发器、`PRAGMA user_version`） | 契约违规 |
| **I-02** | 不得修改 scope JSON 的任何键或值；scope 字符串与 SHA-256 必须保持不变 | 破坏 `reconcile` 精确等值、既有 `runtime` 行、已签发人工授权 |
| **I-03** | 不得修改 pin 生成、`compare_pins`、`trust::inspect` 的任何门禁 | 契约违规 |
| **I-04** | 不得修改 `Ledger::open` 的完整性校验、`HOST_LOST` 兜底、`idle`、`begin`、`reconcile`、`quarantine`、`finish` 的语义 | 契约违规 |
| **I-05** | 不得修改 `approval` 单槽语义与 `archive_and_replace_approval` | 契约违规 |
| **I-06** | 不得放宽任何 RPC allowlist | 契约违规 |
| **I-07** | 不得修改 `home.rs` 的锁定配置、env 白名单/黑名单、`ExclusiveHome` 隔离 | 契约违规 |
| **I-08** | 不得修改 `policy.rs` 的账户/计费/线程校验与 `BILLING_RECEIPT_MAX_AGE` | 契约违规 |
| **I-09** | 不得在默认 Release 引入诊断入口或诊断标记字符串；`h1_handshake_probe` 的 release `compile_error!` 必须保持 | 契约违规 |
| **I-10** | 不得改写任何历史 `runtime` 行的任何字段 | 契约违规 |
| **I-11** | 不得新增 CLI 参数到 `--recover`/`--h3-approve`/`--h3-account`/`--codex-state`；不得接受调用方提供的 pin/boot/scope/**生命周期证据** | 契约违规 |
| **I-12** | 不得在 `lease != 'HELD'` 时写入 `CHAT_ONLY_QUIESCED` | 契约违规 |
| **I-13** | `descendants` 的默认与兜底值必须保持 `UNKNOWN` | 契约违规 |
| **I-14** | **（C5 修订）** 禁止 `TREE_EXIT_CONFIRMED`（及任何语义等价标识）的**实际状态赋值、序列化、授权用途与无证据的肯定性声明**。**允许**在禁止性文档、负向测试与审查说明中引用该字符串。**不得**要求对已有禁止性文字进行全局删除 | 契约违规 |
| **I-15** | 不得修改 Windows 路径（`process_host.rs`、`native.rs` 的 `#[cfg(windows)]` 分支）行为 | 契约违规 |
| **I-16** | 不得让任何新证据路径绕过 §5.3 的默认路径；证据不足必须落 `UNKNOWN` | 契约违规 |
| **I-17** | 不得对 `Profile::Official` 开启 `helpers_cleared()` 门禁，除非阶段 B-4 的独立授权已签发 | 契约违规 |
| **I-18** | 不得为归因目的向子进程注入新的环境变量 | 契约违规 |
| **I-19** | 不得把进程组为空或管道已排空解释为完整进程树退出 | 契约违规 |
| **I-20** | 不得使 `KNOWN_SET_EXITED` 的语义被扩展到「已知集合」之外 | 契约违规 |
| **I-21** | **（D1 新增）** 在独立危害约束证据（§3.4）可得之前，`KNOWN_SET_EXITED` **不得**对 `Profile::Official` 写入 | 契约违规 |
| **I-22** | **（D2 新增）** 不得读取其他进程的环境、命令行参数、内存、凭据或 Keychain 内容；**K3 禁用**，不得实现、不得测试、不得预留读取路径 | 契约违规 |
| **I-23** | **（D2 新增）** 真实文件描述符枚举（K4）需独立授权；未经授权不得实现 | 契约违规 |
| **I-24** | **（C3 新增）** 可信内部证据**不得**从调用方 JSON、CLI 参数、诊断日志、收据文件或任何非可信输入获取；诊断投影**不得**回流成为授权依据，**不得**被任何判定路径读取 | 契约违规 |
| **I-25** | **（C4 新增）** `descendants` 与 `lease` 必须在**同一原子事务**中落定；最终状态必须依据实际事务结果与影响行数确定 | 契约违规 |
| **I-26** | **（C4 新增）** 纯决策函数只能产出候选迁移意图；**不得**把提交结果（影响行数）作为其输入；**不得**改变现有 SQL 安全谓词 | 契约违规 |
| **I-27** | **（C2 新增）** 「成员为空」（E4）与「完整性成立」（E5）必须在类型上分离；**不得**由 E4 推出 E5；B-1 阶段 `CompletenessEstablished` **必须没有构造器** | 契约违规 |

---

## 7. 禁止事项

1. 不得**声称、暗示或记录**「完整进程树已退出」。
2. **不得**对 `TREE_EXIT_CONFIRMED`（或任何语义等价标识）进行**实际状态赋值、序列化、授权用途或无证据的肯定性声明**。**允许**在禁止性文档、负向测试与审查说明中引用该字符串；**不得**要求对已有禁止性文字进行全局删除（C5）。
3. 不得把 `UNKNOWN`/`QUARANTINED` 保护弱化、绕过或降级。
4. 不得为让某次关闭「通过」而清除 quarantine、写 `CHAT_ONLY_QUIESCED` 或伪造进程退出证据。
5. 不得回填或改写历史 generation 的 `descendants`。
6. 不得修改 Ledger schema、scope、pin、既有门禁、既有 SQL 安全谓词。
7. 不得把 legacy recovery compatibility 用作准入凭据。
8. 不得宣称历史卷 UUID 已得到验证（`historical_volume_uuid_verified` 仅在 v3 `Identical` 时为 `true`）。
9. 不得在默认 Release 引入诊断入口或诊断标记字符串。
10. **不得**读取其他进程的环境、命令行参数、内存、凭据或 Keychain 内容（D2）。
11. **不得**把一次进程快照或一次网络连接检查解释为「不存在未来请求能力」的证明（D1）。
12. **不得**把诊断投影或任何 `--out` JSON 作为判定输入（C3）。
13. 不得在本契约范围内执行真实 Recovery / Codex 启动 / OAuth / 重启 / 重新认证 / 模型请求。
14. 不得 force push、创建 PR、merge、tag、release 或修改 `main`。
15. 不得把本契约的生效等同于 `Profile::Official` 门禁的开启。

---

## 8. 与既有契约的兼容条款

| ID | 条款 |
|---|---|
| **C-1** | `RUNTIME-TRUST-IDENTITY-CONTRACT.md` v1.1 的全部条款**继续有效**。 |
| **C-2** | v1.1 §3.2 的「非决策审计数据」边界继续适用。本契约的**非授权诊断投影**（§9）受同一约束。 |
| **C-3** | v1.1 §4.2 的 C1–C7 战略限定条件继续适用。 |
| **C-4** | v1.1 §7 的禁止事项继续适用。 |
| **C-5** | 本契约**不引入任何 Ledger 迁移**。命名歧义通过文档澄清与形状锁定测试处理。 |
| **C-6** | `PROVIDER-H3-ACCOUNT-BILLING-PLAN.md` §6 的既有生命周期规则**继续有效**；本契约 §5.1 是其**细化与追加**，不替换。 |

---

## 9. 持久化边界与诊断输出边界（**C3/D3 修订**）

| 位置 | 允许 | 禁止 |
|---|---|---|
| Ledger 任何列 | 仅既有列与既有取值域 | 新增列/行/表/索引；改写历史行 |
| scope 字符串 | — | 任何键或值的变化 |
| pin 字符串 | — | 任何变化 |
| Provider state 目录 | — | **新增任何文件** |
| **瞬时审计对象**（内存态） | 已知集合快照、归因明细、细分 reason 投影、观测时间戳 | **不得被任何判定读取** |
| **诊断输出**（`--out` JSON、探针收据审计段、测试与证据日志） | 上述瞬时审计对象的序列化 | **不得回流进 pin、Ledger、scope 或任何判定** |

**规范条文**：
- **P-1** 已知集合的**成员明细**（pid、启动时间、ppid、pgid、sid、uid、归因命中项）**只允许**出现在瞬时审计对象与诊断输出中，**不得**写入 Ledger。
- **P-2** 细分 `reason` 投影**只允许**出现在诊断输出中，**不得**改变 `runtime.reason` 的取值集合或优先级（**D3**）。
- **P-3** **（C3 修订）诊断投影不得回流成为授权依据。** 具体地：(a) 诊断投影**不得**被任何判定路径读取；(b) 诊断投影**不得**提供可用于构造可信内部证据的反序列化路径（**不得**为判定目的实现 `Deserialize` 或等价读取入口）；(c) **必须**有测试证明「删除诊断投影后全部判定结果不变」；(d) 诊断投影**不得**写入 Ledger、pin、scope 或 state 目录。
- **P-4** 审计数据**不参与任何判定**；篡改或伪造审计数据**不能获得任何权限**。

---

## 10. 验收条件

| ID | 条件 | 判定 | 适用阶段 |
|---|---|---|---|
| **V-1** | 正常关闭（合成）：N-1..N-10d、N-12 全部成立 → `KNOWN_SET_EXITED` + `CHAT_ONLY_QUIESCED` + `reason=NULL` | 成立 | B-2+ |
| **V-2** | 证据不足（合成）：证据不可得 → `UNKNOWN` + `QUARANTINED` + `HELPER_SCOPE_UNCONFIRMED` | 与本契约生效前**逐字节一致** | **B-1** |
| **V-3** | 已知集合非空（合成）→ `KNOWN_RESIDUAL` + `QUARANTINED`；**观测层部分（成员可枚举、`members_empty` → `None`）属 B-1**，决策层落库部分属 B-2+ | 成立 | 观测层 **B-1** / 决策层 B-2+ |
| **V-4** | **（C2 修订）** 逃逸后代：构造 D2 元数据下不可区分的后代 → **必须落 `UNKNOWN`**，不得落 `KNOWN_SET_EXITED` | 成立 | **B-1** |
| **V-5** | 异常关闭（合成）：强杀/非零/组残留/管道未排空/anomaly/身份失败/未决 request → `QUARANTINED`，`reason` 取值与优先级**不变** | 成立 | B-2+ |
| **V-6** | 两次连续观测之间出现新增可归因进程 → 成员为空不成立 → `UNKNOWN` | 成立 | **B-1** |
| **V-7** | PID 重用：同一 `pid` 但启动时间不同 → **不得**判为已知集合成员已退出 | 成立 | **B-1** |
| **V-8** | 枚举失败/超时/返回不完整 → `UNKNOWN`（fail-closed），**不得**降级为空集合 | 成立 | **B-1** |
| **V-9** | `lease != 'HELD'` 时任何路径都**不能**写 `CHAT_ONLY_QUIESCED` | 成立 | B-2+ |
| **V-10** | 历史行不可变：现有两代 `runtime` 行全部字段在实现前后逐字节不变 | 成立 | **B-1** |
| **V-11** | scope 形状锁定：两个生产者产出**逐字节相同**，且与冻结形状一致 | 成立 | **B-1** |
| **V-12** | Release 门禁：默认 Release 产物中**不出现**任何新增诊断标记字符串；`release + --cfg h1_handshake_probe` 构建必须失败（exit 101） | 成立 | **B-1**（若 B-1 全部 `#[cfg(test)]`，则自动满足） |
| **V-13** | 全量回归：无新增失败、无新增 ignore | 成立 | **B-1** |
| **V-14** | `Profile::Official::helpers_cleared()` 在实现后**仍为 `false`** | 成立 | **B-1** |
| **V-15** | **（C5 修订）** `TREE_EXIT_CONFIRMED` 扫描分两类：(a) **禁止域**（状态赋值、序列化、授权判定、肯定性声明）必须**零命中**；(b) **允许域**（禁止性文档、负向测试、审查说明）**允许命中**。**不得**以全局零命中为通过标准，**不得**要求删除既有禁止性文字 | 成立 | **B-1** |
| **V-16** | **（C2 新增）观测不可区分性**：构造两个**可观测输入完全相同**的场景——(A) 真正干净退出、(B) 存在不可归因的逃逸后代——断言观测机制的输出**完全相同**；且**不得**向被测函数注入真实运行时无法获得的全知标签 | 成立 | **B-1** |
| **V-17** | **（C2 新增）** 在缺少独立安全依据时，上述两个场景**均不得**获得 Official 租约释放权限（即两者输出都不得是释放依据） | 成立 | **B-1** |
| **V-18** | **（C2 新增）** 「成员为空」与「完整性成立」在类型上分离；B-1 阶段 `CompletenessEstablished` **没有构造器**（编译期不可伪造）；由 `MembersEmpty` **无法**推出 `CompletenessEstablished` | 成立 | **B-1** |
| **V-19** | **（C5 新增）** 负向测试：证明 `TREE_EXIT_CONFIRMED` **无法**被赋值、**无法**被序列化、**无法**用于授权判定 | 成立 | **B-1** |
| **V-20** | **（C3 新增）** 可信内部证据来源约束：不存在从调用方 JSON / 诊断日志 / 收据文件构造可信内部证据的路径；且删除诊断投影后全部判定结果不变 | 成立 | **B-1**（若 B-1 不含投影，则证明「不存在该路径」） |
| **V-21** | **（C4 新增）** 提交核验：`descendants` 与 `lease` 同事务落定；提交未达预期时 `descendants` **不得**停留在 `KNOWN_SET_EXITED`；现有 SQL 安全谓词逐字未变 | 成立 | **B-2+**（B-1 不接线） |

---

## 11. 未决条款

| ID | 条款 | 依赖 | 本契约的处理 |
|---|---|---|---|
| **U-1** | 开启 `Profile::Official::helpers_cleared()` 门禁 | 阶段 **B-4** 独立授权 | 本契约**不**授权该变更。开启必须是**单独签名、可单独审计、可单独回滚**的最小变更 |
| **U-2** | 独立危害约束证据（§3.4）的**具体形态与采集手段** | **D1** + 阶段 B-2 | 本契约只规定 H-1..H-4 约束，**不**规定形态；并记录当前**无任何形态能满足**（H-5） |
| **U-3** | `CompletenessEstablished`（E5）的**独立来源** | 阶段 B-2 官方行为研究 | 本契约要求它不得由本机制产生、不得来自非可信输入；来源未定 |
| **U-4** | `Owner::close()` 的 `reason` 归因短路是否修正 | **D3 已裁决：不修正** | §5.2 A-15 保持不变；§9 P-2 允许非持久化投影（**且已移出 B-1**） |
| **U-5** | 是否允许向 `tests/stdio-fixture.mjs` 追加新模式 | **D5 已裁决：暂不追加** | 禁改；B-1 全部用注入式快照 |
| **U-6** | `KNOWN_SET_SETTLE_MS` 的具体数值 | 实现轮次确定 | §3.2 要求写入实现收据，本契约不预设 |
| **U-7** | launchd 容器（路线 C1） | **D4 已裁决：长期候选，不立项** | 本契约**不采用**；**不得假定其能够证明完整进程树退出** |
| **U-8** | 按 generation 隔离 `codex-home`（降低 §3.3 R-3 第三类危害） | 需单独架构裁决 | **会改变 scope 的 `codexHome` 字段 → 违反 I-02**；本契约不提出该方案，只记录该张力 |
| **U-9** | 纯决策函数与提交层的引入时机 | **D6 已裁决：B-1 不接入** | §5.5 自 B-2 起生效 |

---

## 12. 本契约的边界声明

- 本契约**不是**实施许可。它不授权任何生产源码修改。
- 本契约**不**改变当前的任何落库结果。在 U-1 被独立授权之前，`Profile::Official` 的每次关闭仍然落 `QUARANTINED` + `HELPER_SCOPE_UNCONFIRMED` + `descendants=UNKNOWN`——**这是契约预期的保守结果，不是失败**。
- 本契约**不**声称 macOS 上存在可证明完整进程树退出的手段。**它记录的是：已枚举的观测原语无法闭合 R-ESCAPE，且在 D1/D2 约束下三类危害均无法充分验证**（`[L]` + `[A]`）。
- 本契约**不强行给出可行结论**。在 §3.4 H-5 成立期间，**Official 租约释放在当前架构下不可授权**；本契约只记录该限制与其解除所需的前置条件。
