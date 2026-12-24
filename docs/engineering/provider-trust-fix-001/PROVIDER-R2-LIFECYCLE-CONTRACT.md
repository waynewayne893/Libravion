# PROVIDER-R2-LIFECYCLE-CONTRACT.md

**版本**：v1.0（**草案**；须经战略层冻结后方可生效）
**任务**：`PROVIDER-R2-LIFECYCLE-001` · Phase A（生命周期契约设计）
**执行者**：MiniMax Code · M4
**固定基线**：源码 Candidate `c45d96ed717c92b6466d1bc6ebd43681eb0b6b7b`；Evidence HEAD `675548a166cd61c24a98a79ce116aa55a7f87943`
**分支**：`minimax/macos-provider-trust-fix-001`
**本轮性质**：**仅契约设计**。未修改生产源码、未修改测试、未修改真实 Ledger 或认证域、未启动 Codex Provider、未创建 generation 或 approval、未执行 Recovery、未重启、未执行 OAuth、未发送模型请求。

**与既有契约的关系**：本契约**不取代、不修改、不放宽** `RUNTIME-TRUST-IDENTITY-CONTRACT.md`（v1.1）的任何条款。本契约在其之上**追加**运行时生命周期证据与租约状态迁移的规范条文。若本契约与 v1.1 冲突，**以 v1.1 为准**，并视为本契约的缺陷。

---

## 0. 生效条件

本契约**当前不生效**。生效需同时满足：

| ID | 条件 | 状态 |
|---|---|---|
| E-1 | 战略层冻结本契约（`READY_FOR_R2_CONTRACT_REVIEW` → 冻结） | **未满足** |
| E-2 | 决策点 D1（残留假设 R-ESCAPE 的接受方式）已裁决 | **未满足** |
| E-3 | 决策点 D2（路线 B 新观测面）已裁决 | **未满足** |
| E-4 | 决策点 D3（`reason` 归因）已裁决 | **未满足** |
| E-5 | 决策点 D5（fixture 追加）已裁决 | **未满足** |

**在 E-1..E-5 全部满足之前，本契约的全部条文仅作为设计与验收基准；不得据此修改生产源码，不得据此开启 `Profile::Official` 的任何门禁。**

> **重要**：即使本契约生效，`Profile::Official::helpers_cleared()` 的门禁**仍然关闭**。开启该门禁是**独立的、需单独签名的变更**（见 §11 未决条款 U-1），不属于本契约的生效范围。

---

## 1. 术语与概念边界

### 1.1 五个必须分离的概念

| 术语 | 定义 | 载体 | 判定的问题 |
|---|---|---|---|
| **Runtime Trust policy** | 运行时信任身份代次与可接受比较关系 | pin 的 `policy` 字段 + `trust::compare_pins` | 「哪个运行时身份可信？」 |
| **Scope identity** | 一个 generation 的执行封套身份 | scope JSON 字符串 + 其 SHA-256 | 「该 generation 在什么封套下运行？」 |
| **生命周期证据** | 关闭时观测到的过程事实 | `runtime.root` / `grp` / `descendants` / `pipes` + `reason` | 「关闭时观测到了什么？」 |
| **Lease admission** | 是否允许开始一个新 generation | `approval` 单槽 + `Ledger::idle()` + `Ledger::begin` + `Ledger::reconcile` | 「能否开始新 generation？」 |
| **Provider 认证与计费授权** | 是否允许发出请求、按什么计费 | 人工 `Authorization`（预算）+ `policy` 账户/额度校验 + `BillingReceipt` + Keychain | 「能否发请求？按什么计费？」 |

**规范条文**：
- **T-1** 上述五个概念**不得**互相替代、互相推导或合并为单一判定。
- **T-2** **恢复 ≠ 准入**：正式 Recovery 只迁移租约状态，**不得**作为新 generation 的准入凭据；`LEGACY_DEVICE_RENUMBERING_COMPATIBILITY` **不得**用于准入或新 generation 审批。
- **T-3** **Scope identity ≠ Runtime Trust policy**：scope 的 `policy` 字段与 pin 的 `policy` 字段是**两个不同命名空间**，不得跨对象比较，不得互相赋值。
- **T-4** 生命周期证据**不得**被用作信任身份、准入或计费授权的输入。

### 1.2 生命周期术语

| 术语 | 定义 |
|---|---|
| **root** | 我们通过 `Command::spawn()` 创建的**直接子进程**（Codex App Server）。我们是其唯一父进程，可 `waitpid` |
| **进程组** | 由 `process_group(0)` 创建、`pgid == root pid` 的 POSIX 进程组 |
| **后代** | 由 root 派生的任何进程（含孙代），不论其进程组、父子关系或 stdio 归属 |
| **逃逸后代** | 已脱离本进程组的后代（经 `setpgid`/`setsid` 或以 `detached` 派生） |
| **管道持有者** | 仍持有我们 stdout 或 stderr 管道**写端**的任意进程 |
| **已知集合（KnownSet）** | 按 §3 规则可归因于本 generation 的进程集合。**它是可测量对象，不是全集** |
| **残留假设 R-ESCAPE** | §3.3 定义的、在任何观测手段下均不可见的后代类 |

---

## 2. 生命周期证据模型

### 2.1 字段语义与取值域

| 字段 | 取值域 | 语义 | 写入时机 |
|---|---|---|---|
| `root` | `WAIT:<code>` / `WAIT:<signal>` / `UNKNOWN` / `OWNED_LIVE` | root 的 `waitpid` 结果。`OWNED_LIVE` 仅在运行中（`lease='HELD'`）使用 | 运行中：`OWNED_LIVE`；关闭后：`WAIT:*` 或 `UNKNOWN` |
| `grp` | `ANCHORED` / `EMPTY_OBSERVED` / `KNOWN_RESIDUAL` / `UNKNOWN` | 进程组观测。`ANCHORED` 仅在运行中使用 | 运行中：`ANCHORED`；关闭后：三者之一 |
| `descendants` | `NOT_ASSESSED` / `UNKNOWN` / `KNOWN_RESIDUAL` / `KNOWN_SET_EXITED` | **已知集合**的退出证据 | 关闭事务内 |
| `pipes` | `0` / `1` | stdout 与 stderr 是否**均**已 EOF | 关闭事务内 |
| `reason` | `NULL` / `IDENTITY` / `UNEXPECTED_ACTIVITY` / `HELPER_SCOPE_UNCONFIRMED` / `PIPES_UNKNOWN` / `EXIT_UNCERTAIN` / `START_FAILED` / `HOST_LOST` / `REQUEST_OR_IDENTITY_UNKNOWN` / `IDLE_ACTIVITY` / `IDLE_EXIT` | quarantine 归因 | `quarantine()` 事务内 |
| `lease` | `STARTING` / `HELD` / `QUARANTINED` / `CHAT_ONLY_QUIESCED` / `RECOVERED_BY_VERIFIED_REBOOT` | 租约状态 | 见 §4 |

**规范条文**：
- **F-1** `descendants` 的取值域**不得扩展**。**不得**新增 `TREE_EXIT_CONFIRMED` 或任何语义等价于「完整进程树已退出」的取值。
- **F-2** `KNOWN_SET_EXITED` 的语义被**严格限定**为：「按 §3 规则确立的已知集合，其全部成员已退出」。**它不表示、不暗示、也不得被解释为**「该 generation 的任何后代进程都不再存在」。
- **F-3** `descendants` 的**默认值与兜底值必须是 `UNKNOWN`**。任何证据缺失、超时、失败或不确定都必须落 `UNKNOWN`。
- **F-4** `pipes=1` 的语义是「观测瞬间无任何进程持有我们 stdout/stderr 写端」，**不得**被解释为「无后代存活」。
- **F-5** `grp=EMPTY_OBSERVED` 的语义是「观测瞬间进程组 `pgid` 无成员」，**不得**被解释为「无后代存活」。**进程组为空不得被等同于完整进程树退出。**
- **F-6** `root=WAIT:0` 的语义是「我们的直接子进程以退出码 0 结束」，**不得**被解释为「后代已退出」。

### 2.2 证据等级（本契约引入的评估框架）

| 等级 | 名称 | 成立的命题 | 现有实现 |
|---|---|---|---|
| **E0** | 无证据 | 无 | — |
| **E1** | owner wait | root 已退出且退出码已知 | `mod.rs:243-252` |
| **E2** | 进程组观测 | 进程组 `pgid` 无成员 | `mod.rs:263-269` |
| **E3** | 管道排空 | 无进程持有我们 stdout/stderr 写端 | `mod.rs:230-262` |
| **E4** | 已知集合核算 | 已知集合成员全部已退出 | **本契约设计；当前不存在** |

**规范条文**：
- **L-1** E1 ⊂ E2 ⊂ E3 在**证明范围上互不包含**：E1 只覆盖一个进程；E2 只覆盖组成员身份；E3 覆盖管道写端持有者集合。**不得**由 E1∧E2∧E3 推出 E4。
- **L-2** E4 是**独立**证据等级，必须由 §3 的规则独立确立。
- **L-3** `descendants=KNOWN_SET_EXITED` 要求 E1 ∧ E2 ∧ E3 ∧ E4 **全部**成立，且 §5.1 的全部条件成立。

### 2.3 不可变性

- **M-1** 历史 `runtime` 行的 `boot`/`pin`/`scope`/`pid`/`pgid`/`root`/`grp`/`descendants`/`pipes`/`reason` **一律不可改写**。正式 Recovery 只允许迁移 `lease` 并新增 `recovery` 行。
- **M-2** 现有两代（generation 1、2）的 `descendants=UNKNOWN` **永久保留**，不得以任何新证据回填。
- **M-3** `Ledger::open` 的 `HOST_LOST` 兜底（`STARTING`/`HELD` → `QUARANTINED` + `root`/`grp`/`descendants`=`UNKNOWN` + `reason='HOST_LOST'`）**不变**。

---

## 3. 已知集合（KnownSet）

### 3.1 定义

一个 generation 的**已知集合**是按下述归因规则可被归因于该 generation 的进程集合：

| ID | 归因规则 | 观测手段 | 状态 |
|---|---|---|---|
| **K1** | `pgid == 本 generation 的 pgid` | 进程表枚举 / `kill(-pgid,0)` | 现有（`kill` 仅给存在性） |
| **K2** | 祖先链（按 `ppid` + 进程启动时间）可达 root pid | 进程表枚举 | **待实现** |
| **K3** | 进程环境含本 generation 专属标记（现有 `CODEX_HOME=<专属目录>`） | 进程环境读取 | **待实现；需 D2 批准** |
| **K4** | 持有我们 stdout/stderr 管道写端 | 管道 EOF | 现有（`drained`） |

**规范条文**：
- **K-1** 已知集合是**可测量对象**，其成员资格由 K1..K4 的**并集**确定。
- **K-2** **不得**为归因目的向子进程注入新的环境变量（会改变 scope 与 spawn 环境边界）。
- **K-3** 进程身份**必须**用 `(pid, 启动时间)` 或等价不可重用标识比较，**不得**仅用 `pid`（消除 PID 重用导致的假残留）。
- **K-4** 任何枚举步骤失败、超时、返回不完整或不确定 → 已知集合**视为未确立** → `descendants=UNKNOWN`。
- **K-5** 已知集合的**完整性不是证明**。§3.3 的残留假设始终成立。

### 3.2 退出证据

已知集合的退出证据成立，当且仅当：

- **X-1** 在关闭完成后，对已知集合做**两次连续观测**，两次观测的成员集**均为空**；
- **X-2** 两次观测之间间隔不小于实现常量 `KNOWN_SET_SETTLE_MS`（**由实现确定并写入实现收据；本契约不预设数值**）；
- **X-3** 两次观测之间**未出现**任何新的可归因进程；
- **X-4** 每次观测均使用 `(pid, 启动时间)` 身份比较，不得复用任何已退出进程的 `pid` 判定；
- **X-5** 观测期间 root 已 reap、进程组已空、管道已排空（E1∧E2∧E3 已成立）。

**规范条文**：
- **X-6** X-1..X-5 任一不成立 → 退出证据**不成立** → `descendants=UNKNOWN`。
- **X-7** 已知集合**非空**（任一观测发现成员）→ `descendants=KNOWN_RESIDUAL`，租约 quarantine。

### 3.3 残留假设 R-ESCAPE（**必须书面化，不得省略**）

> **R-ESCAPE**：存在一类后代进程，若它**同时**满足：
> (a) 已脱离本 generation 的进程组（`setpgid`/`setsid` 或以 `detached` 派生）；
> (b) 已关闭或从未继承我们的 stdout/stderr 写端；
> (c) 已清洗我们的环境标记，或从未继承该标记；
> (d) 已被 reparent 到 `launchd`/`init`（因而祖先链不可追溯）；
>
> 则它在 K1..K4 的任何观测中都**不可见**，因而**不在已知集合内**。

**规范条文**：
- **R-1** R-ESCAPE 是**结构性**的：任何基于进程组、管道、环境或祖先链的观测都无法闭合它。**不得**声称已闭合。
- **R-2** 本契约**不**声称、不暗示、也不允许任何实现声称「完整进程树已退出」。
- **R-3** R-ESCAPE 的**危害面**必须被显式评估并记录：
  - 残留进程可能继续持有 `codex-home` 路径（`sqlite`/`log`/`tmp`），污染下一代专属 home；
  - 残留进程可能继续持有 Keychain 凭据句柄与已认证会话，**可能在 `request` 账本之外发出请求**，从而使「`requestCount=0` 证明请求未发生」这一不变量失效，并绕过计费/授权预算；
  - 残留进程可能保持到官方源（`chatgpt.com` 等）的网络连接。
- **R-4** 因此，`descendants=KNOWN_SET_EXITED` 的**安全性不是自动成立的**。其可接受性由决策点 **D1** 裁决（见 §11）。**在 D1 裁决为「接受」之前，`KNOWN_SET_EXITED` 不得对 `Profile::Official` 写入。**
- **R-5** 若 D1 裁决要求额外证据，则该证据必须能覆盖 R-3 的危害面（例如：残留类不持有凭据句柄、不持有到官方源的网络会话）。**该证据的形态与采集手段属未决条款 U-2。**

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
- **S-2** `Ledger::idle()` **不变**：存在 `lease NOT IN ('CHAT_ONLY_QUIESCED','RECOVERED_BY_VERIFIED_REBOOT')` 的行即拒绝。
- **S-3** `Ledger::begin()` **不变**：必须 `valid_boot` 且 `approval` 中存在**精确等值**的 pin。
- **S-4** `Ledger::reconcile()` **不变**：`WHERE lease='QUARANTINED' AND pin=? AND scope=? AND pin=(SELECT pin FROM approval WHERE id=1)`，且要求 boot 变化、无既有 `recovery` 行。
- **S-5** `Ledger::quarantine()` **不变**：`request` 的 `PREPARED`/`RUNNING` 转 `UNKNOWN`；`lease` 由 `STARTING`/`HELD` 转 `QUARANTINED`；`reason` 用 `COALESCE(reason, ?)`（**既有 reason 不被覆盖**）。
- **S-6** `Ledger::open()` 的完整性校验**不变**，包括 `CHAT_ONLY_QUIESCED` 的五条件不变量与 `RECOVERED_BY_VERIFIED_REBOOT` 的 `recovery` 行不变量。
- **S-7** **禁止的迁移**（本契约生效后仍禁止）：
  - `QUARANTINED` → `CHAT_ONLY_QUIESCED`（**任何**情形、**任何**证据）；
  - `RECOVERED_BY_VERIFIED_REBOOT` → `CHAT_ONLY_QUIESCED`;
  - `STARTING` → `CHAT_ONLY_QUIESCED`;
  - 任何 `lease != 'HELD'` 的行写入 `CHAT_ONLY_QUIESCED`;
  - 任何 `descendants` 值在 `lease` 迁移之外的改写;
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
| **N-5** | `!anomaly`（无非预期事件） | `Evidence::observe` |
| **N-6** | 关闭前后身份复核均通过（scope + pin + boot） | `Owner::recheck` |
| **N-7** | 本 generation 的 `request` 无 `UNKNOWN`/`PREPARED`/`RUNNING` | `mod.rs:620` |
| **N-8** | `live_before_close == true`（关闭前 root 仍存活） | `mod.rs:580` |
| **N-9** | `close_chat()` 返回 `Ok` | `mod.rs:221-283` |
| **N-10** | **已知集合退出证据成立**（§3.2 的 X-1..X-5 全部成立） | **E4（本契约新增）** |
| **N-11** | **已知集合上界的合理性依据有效**（路线 A 的审查结论 ∧ 版本绑定 ∧ 未失效） | **本契约新增** |
| **N-12** | 当前 `lease == 'HELD'` 且 `reason IS NULL` | `mod.rs:620` |
| **N-13** | `UPDATE ... SET lease='CHAT_ONLY_QUIESCED'` 影响**恰好 1 行** | `mod.rs:620` |

**规范条文**：
- **N-14** N-1..N-13 **任一**不成立 → **不得**写 `KNOWN_SET_EXITED`；按 §5.2 或 §5.3 处理。
- **N-15** N-10 与 N-11 是**附加必要条件**。它们**不替换、不弱化** N-1..N-9、N-12、N-13 中的任何一条。
- **N-16** 写入 `CHAT_ONLY_QUIESCED` 的 SQL **必须**保留现有 `WHERE generation=?1 AND lease='HELD' AND reason IS NULL AND NOT EXISTS(...)` 全部谓词。

### 5.2 情形二：异常关闭（必须 quarantine）

**任一**条件成立即 quarantine：

| ID | 触发条件 |
|---|---|
| **A-1** | `forced == true`（强杀） |
| **A-2** | `root != "WAIT:0"`（非零退出或被信号终止） |
| **A-3** | `grp == "KNOWN_RESIDUAL"`（进程组有残留） |
| **A-4** | `grp == "UNKNOWN"`（进程组观测不确定） |
| **A-5** | `pipes == 0`（管道未排空） |
| **A-6** | `anomaly == true`（非预期事件） |
| **A-7** | 关闭前或关闭后身份复核失败 |
| **A-8** | `request` 存在 `UNKNOWN`/`PREPARED`/`RUNNING` |
| **A-9** | `live_before_close == false` |
| **A-10** | `close_chat()` 返回 `Err`（含「根进程退出未确认」） |
| **A-11** | 已知集合观测发现**非空**成员集 |
| **A-12** | 宿主在 `STARTING`/`HELD` 期间消失（由 `Ledger::open` 的 `HOST_LOST` 兜底处理） |

**落库规则**：
- **A-13** `lease='QUARANTINED'`。
- **A-14** `descendants` = `KNOWN_RESIDUAL`（当 A-3 或 A-11 成立）否则 `UNKNOWN`。
- **A-15** `reason` 的**取值集合与优先级保持不变**：`IDENTITY` → `UNEXPECTED_ACTIVITY` → `HELPER_SCOPE_UNCONFIRMED` → `PIPES_UNKNOWN` → `EXIT_UNCERTAIN`。
- **A-16** `request` 中本 generation 的 `PREPARED`/`RUNNING` 一律转 `UNKNOWN`（`Ledger::quarantine` 既有行为）。
- **A-17** 异常路径的证明要求**严格弱于**正常路径：正常关闭需**全部**条件成立，异常关闭只需**任一**条件成立。**不得**反向调整。

### 5.3 情形三：证据不足（默认路径）

**触发条件**：已知集合证据类不可得 / 超时 / 失败 / 返回不完整 / 不确定 / 部分满足；或 N-11 的审查结论缺失、失效、版本不匹配；或任何枚举或归因步骤返回错误。

**落库规则**：
- **I-1** `descendants='UNKNOWN'`。
- **I-2** `lease='QUARANTINED'`。
- **I-3** `reason='HELPER_SCOPE_UNCONFIRMED'`（当 `identity` 正常且无 `anomaly`）。
- **I-4** **该结果与本契约生效前的行为逐字节一致。这是默认路径，不得被任何新逻辑绕过、跳过或降级。**

### 5.4 三类情形的对照

| 维度 | 正常关闭 | 异常关闭 | 证据不足 |
|---|---|---|---|
| 判定 | N-1..N-13 **全部**成立 | A-1..A-12 **任一**成立 | 证据类不可得/失败/不确定 |
| `descendants` | `KNOWN_SET_EXITED` | `KNOWN_RESIDUAL` 或 `UNKNOWN` | `UNKNOWN` |
| `lease` | `CHAT_ONLY_QUIESCED` | `QUARANTINED` | `QUARANTINED` |
| `reason` | `NULL` | 既有优先级不变 | `HELPER_SCOPE_UNCONFIRMED` |
| 是否为默认路径 | 否 | 否 | **是** |
| 与今天行为是否一致 | **否**（今天不可达） | **是** | **是** |

---

## 6. 冻结安全不变量

以下不变量在本契约生效后**永久冻结**。任何实现、任何后续轮次均不得违反。

| ID | 不变量 | 违反后果 |
|---|---|---|
| **I-01** | 不得修改 Ledger schema（表、列、索引、触发器、`PRAGMA user_version`） | 契约违规；`Ledger::open` 将拒绝 |
| **I-02** | 不得修改 scope JSON 的任何键或值；scope 字符串与 SHA-256 必须保持不变 | 破坏 `reconcile` 精确等值、既有 `runtime` 行、已签发人工授权 |
| **I-03** | 不得修改 pin 生成、`compare_pins`、`trust::inspect` 的任何门禁 | 契约违规 |
| **I-04** | 不得修改 `Ledger::open` 的完整性校验、`HOST_LOST` 兜底、`idle`、`begin`、`reconcile`、`quarantine`、`finish` 的语义 | 契约违规 |
| **I-05** | 不得修改 `approval` 单槽语义与 `archive_and_replace_approval` | 契约违规 |
| **I-06** | 不得放宽任何 RPC allowlist（`allow_rpc`/`allow_h1_rpc`/`allow_h2_auth_rpc`/`allow_h3_rpc`/`allow_oauth_rpc`） | 契约违规 |
| **I-07** | 不得修改 `home.rs` 的锁定配置、env 白名单/黑名单、`ExclusiveHome` 隔离 | 契约违规 |
| **I-08** | 不得修改 `policy.rs` 的账户/计费/线程校验与 `BILLING_RECEIPT_MAX_AGE` | 契约违规 |
| **I-09** | 不得在默认 Release 引入诊断入口或诊断标记字符串；`h1_handshake_probe` 的 release `compile_error!` 必须保持 | 契约违规 |
| **I-10** | 不得改写任何历史 `runtime` 行的任何字段 | 契约违规 |
| **I-11** | 不得新增 CLI 参数到 `--recover`/`--h3-approve`/`--h3-account`/`--codex-state`；不得接受调用方提供的 pin/boot/scope/证据 | 契约违规 |
| **I-12** | 不得在 `lease != 'HELD'` 时写入 `CHAT_ONLY_QUIESCED` | 契约违规 |
| **I-13** | `descendants` 的默认与兜底值必须保持 `UNKNOWN` | 契约违规 |
| **I-14** | 不得引入 `TREE_EXIT_CONFIRMED` 或任何等价于「完整进程树已退出」的字段、取值、文案或注释声明 | 契约违规 |
| **I-15** | 不得修改 Windows 路径（`process_host.rs`、`native.rs` 的 `#[cfg(windows)]` 分支）行为 | 契约违规 |
| **I-16** | 不得让任何新证据路径绕过 §5.3 的默认路径；证据不足必须落 `UNKNOWN` | 契约违规 |
| **I-17** | 不得对 `Profile::Official` 开启 `helpers_cleared()` 门禁，除非未决条款 U-1 的独立授权已签发 | 契约违规 |
| **I-18** | 不得为归因目的向子进程注入新的环境变量（§3.1 K-2） | 契约违规 |
| **I-19** | 不得把进程组为空或管道已排空解释为完整进程树退出（§2.1 F-4、F-5） | 契约违规 |
| **I-20** | 不得使 `KNOWN_SET_EXITED` 的语义被扩展到「已知集合」之外（§2.1 F-2） | 契约违规 |

---

## 7. 禁止事项

1. 不得声称、暗示或记录「完整进程树已退出」。
2. 不得虚构 `TREE_EXIT_CONFIRMED`。
3. 不得把 `UNKNOWN` / `QUARANTINED` 保护弱化、绕过或降级。
4. 不得为让某次关闭「通过」而清除 quarantine、写 `CHAT_ONLY_QUIESCED` 或伪造进程退出证据。
5. 不得回填或改写历史 generation 的 `descendants`。
6. 不得修改 Ledger schema、scope、pin、既有门禁。
7. 不得把 legacy recovery compatibility 用作准入凭据。
8. 不得宣称历史卷 UUID 已得到验证（`historical_volume_uuid_verified` 仅在 v3 `Identical` 时为 `true`）。
9. 不得在默认 Release 引入诊断入口或诊断标记字符串。
10. 不得在本契约范围内执行真实 Recovery / Codex 启动 / OAuth / 重启 / 重新认证 / 模型请求。
11. 不得 force push、创建 PR、merge、tag、release 或修改 `main`。
12. 不得把本契约的生效等同于 `Profile::Official` 门禁的开启。

---

## 8. 与既有契约的兼容条款

| ID | 条款 |
|---|---|
| **C-1** | `RUNTIME-TRUST-IDENTITY-CONTRACT.md` v1.1 的全部条款**继续有效**，本契约不修改其中任何一条。 |
| **C-2** | v1.1 §3.2 的「非决策审计数据」边界继续适用：审计数据只允许出现在瞬时审计对象与诊断输出中，**不得**进入 pin、Ledger 或 state 目录。本契约的**生命周期诊断投影**（§9）受同一约束。 |
| **C-3** | v1.1 §4.2 的 C1–C7 战略限定条件继续适用：`LEGACY_DEVICE_RENUMBERING_COMPATIBILITY` **仅**可用于正式 Recovery 路径。 |
| **C-4** | v1.1 §7 的禁止事项继续适用。 |
| **C-5** | 本契约**不引入任何 Ledger 迁移**。命名歧义（scope `policy` vs pin `policy`）通过文档澄清与形状锁定测试处理，**不通过改数据处理**。 |
| **C-6** | `PROVIDER-H3-ACCOUNT-BILLING-PLAN.md` §6 的既有生命周期规则（「仅当辅助进程已核验清空 + 管道排空 + 无异常 + 未强杀 + 身份复核通过时才可写 `KNOWN_SET_EXITED`；否则写 `UNKNOWN`」）**继续有效**；本契约 §5.1 是其**细化与追加**，不替换。 |

---

## 9. 持久化边界与诊断输出边界

| 位置 | 允许 | 禁止 |
|---|---|---|
| Ledger 任何列 | 仅既有列与既有取值域 | 新增列/行/表/索引；改写历史行 |
| scope 字符串 | — | 任何键或值的变化 |
| pin 字符串 | — | 任何变化 |
| Provider state 目录 | — | **新增任何文件** |
| **瞬时审计对象**（内存态） | 已知集合快照、归因明细、细分 reason 投影、观测时间戳 | 不得被任何判定读取 |
| **诊断输出**（`--out` JSON、探针收据审计段、测试与证据日志） | 上述瞬时审计对象的序列化 | 不得回流进 pin、Ledger 或 scope |

**规范条文**：
- **P-1** 已知集合的**成员明细**（pid、启动时间、ppid、pgid、归因规则命中项）**只允许**出现在瞬时审计对象与诊断输出中，**不得**写入 Ledger。
- **P-2** 细分 `reason` 投影（用于弥补 §2.1 之外的归因信息缺失）**只允许**出现在诊断输出中，**不得**改变 `runtime.reason` 的取值集合或优先级（除非 D3 裁决为修改）。
- **P-3** 审计数据**不参与任何判定**；篡改或伪造审计数据**不能获得任何权限**。

---

## 10. 验收条件

以下条件在实现轮次（Phase B）必须全部覆盖并通过。

| ID | 条件 | 判定 |
|---|---|---|
| **V-1** | 正常关闭（合成）：N-1..N-13 全部成立 → `descendants=KNOWN_SET_EXITED`、`reason=NULL`、`lease=CHAT_ONLY_QUIESCED` | 成立 |
| **V-2** | 证据不足（合成）：已知集合证据不可得 → `descendants=UNKNOWN`、`lease=QUARANTINED`、`reason=HELPER_SCOPE_UNCONFIRMED` | 与本契约生效前**逐字节一致** |
| **V-3** | 已知集合非空（合成）→ `descendants=KNOWN_RESIDUAL`、`lease=QUARANTINED` | 成立 |
| **V-4** | 逃逸后代（脱离组 + 丢弃管道 + 清洗环境 + reparent）→ 已知集合不可见 → **必须落 `UNKNOWN`**，不得落 `KNOWN_SET_EXITED` | 成立（这是 R-ESCAPE 的可测试投影） |
| **V-5** | 异常关闭（合成）：强杀 / 非零退出 / 组残留 / 管道未排空 / anomaly / 身份失败 / 未决 request → `QUARANTINED`，`reason` 取值与优先级**不变** | 成立 |
| **V-6** | 两次连续观测之间出现新增可归因进程 → 退出证据不成立 → `UNKNOWN` | 成立 |
| **V-7** | PID 重用：同一 `pid` 但启动时间不同 → **不得**判为已知集合成员已退出 | 成立 |
| **V-8** | 枚举失败 / 超时 / 返回不完整 → `UNKNOWN`（fail-closed） | 成立 |
| **V-9** | `lease != 'HELD'` 时任何路径都**不能**写 `CHAT_ONLY_QUIESCED` | 成立 |
| **V-10** | 历史行不可变：现有两代 `runtime` 行的全部字段在实现前后逐字节不变 | 成立 |
| **V-11** | scope 形状锁定：`h1_probe::build_scope` 与 `Owner::scope()` 产出**逐字节相同**，且与冻结形状一致 | 成立 |
| **V-12** | Release 门禁：默认 Release 产物中**不出现**任何新增诊断标记字符串；`release + --cfg h1_handshake_probe` 构建必须失败（exit 101） | 成立 |
| **V-13** | 全量回归：无新增失败、无新增 ignore | 成立 |
| **V-14** | `Profile::Official::helpers_cleared()` 在实现后**仍为 `false`**（Phase B-1 不翻转门禁） | 成立 |
| **V-15** | 不得出现 `TREE_EXIT_CONFIRMED` 或等价声明（源码、测试、文档、诊断输出全扫描） | 成立 |

---

## 11. 未决条款（依赖战略层裁决）

| ID | 条款 | 依赖 | 本契约的处理 |
|---|---|---|---|
| **U-1** | 开启 `Profile::Official::helpers_cleared()` 门禁 | 独立授权（不在本契约范围） | 本契约**不**授权该变更。开启必须是**单独签名、可单独审计、可单独回滚**的最小变更，且需同时满足：路线 A 审查证据有效、路线 B 运行时证据机制已验证、D1 已裁决接受 R-ESCAPE 的处置方式、一次受授权的真实 Provider 验证已完成 |
| **U-2** | 「残留类不持有凭据句柄、不持有到官方源的网络会话」的证据形态与采集手段 | D1 | 本契约仅记录危害面（§3.3 R-3），不规定证据形态 |
| **U-3** | 路线 B 的新观测面（是否允许读取同 uid 其他进程的环境） | D2 | §3.1 K3 标为**待实现且需 D2 批准**；K1/K2/K4 不读环境 |
| **U-4** | `Owner::close()` 的 `reason` 归因短路是否修正 | D3 | §5.2 A-15 **保持不变**；§9 P-2 允许在诊断输出增加细分投影 |
| **U-5** | 是否允许向 `tests/stdio-fixture.mjs` 追加新模式 | D5 | 不在本契约范围；属实现交接方案 |
| **U-6** | `KNOWN_SET_SETTLE_MS` 的具体数值 | 实现轮次确定 | §3.2 X-2 要求写入实现收据，本契约不预设 |
| **U-7** | launchd 容器（路线 C1）是否作为长期方向 | D4 | 本契约**不采用**；记录为战略层可选方向 |

---

## 12. 本契约的边界声明

- 本契约**不是**实施许可。它不授权任何生产源码修改。
- 本契约**不**改变当前的任何落库结果。在 U-1 被独立授权之前，`Profile::Official` 的每次关闭仍然落 `QUARANTINED` + `HELPER_SCOPE_UNCONFIRMED` + `descendants=UNKNOWN`——**这是契约预期的保守结果，不是失败**。
- 本契约**不**声称 macOS 上存在可证明完整进程树退出的手段。**它记录的是：在 macOS 上不存在该手段**（`[L]`），因此 `CHAT_ONLY_QUIESCED` 只能作为 scoped 状态存在，其可接受性取决于战略层对 R-ESCAPE 的裁决。
