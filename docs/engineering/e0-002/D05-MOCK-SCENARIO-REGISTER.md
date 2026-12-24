# D05 · MOCK-SCENARIO-REGISTER

**Task ID：** LIBRAVION-ENG-E0-002
**执行者：** MiniMax · Attempt 1 · 2026-12-13
**授权级别：** 限定 R2
**DB-02 状态：** execution = succeeded · review = pending · acceptance = pending

---

## 0. 目的与三条铁律

本登记定义 E1 显式 Mock Provider 的场景，使完整软件体验在**不接入真实模型、不调用真实 Provider、
不消耗额度**的前提下可被演示、测试与验收。

| # | 铁律 | 依据 |
| --- | --- | --- |
| **M-1** | **所有模拟状态必须标识为 Mock**；状态栏**持久**显示 `MOCK DATA` | 规范 §7 流程 04/§2.2 状态栏 / 不变量 #08 |
| **M-2** | 不出现真实厂商账户、真实额度数字、真实运行 ID、真实会话 URL | 零明文凭据 + BP-001 反目标 ② |
| **M-3** | Mock **不得**让用户误以为真实执行发生过：`Agent Reported` 不得绿色；`Completed` 不得出现在只有 Mock 证据的链路上 | 不变量 #02 |

**[V] Mock 标识的设计先例已确认：** 规范 §2.2 要求 Workspace 状态栏显示 `MOCK DATA · v0.2`、
Control Center 显示 `MOCK DATA`；规范 §11.3 自检清单第 11 条要求「**持久展示 `MOCK DATA`**」。

**[P] 三档强度：** 全局（状态栏，**强制**）· 区块（表格/详情顶栏）· 逐条（实体卡/事件行 `MOCK-` 前缀 + 虚线）。

---

## 1. 场景总表（20 个）

| ID | 场景 | 对应设计权威 | 覆盖契约点 | 复杂度 |
| --- | --- | --- | --- | --- |
| MS-01 | 空工作台 / 首次启动 | 规范 §5 Page A；§11.3 第 3 条 | 默认落地、免项目免 GitHub、Mock 标注 | S |
| MS-02 | 新建独立会话（4 步向导） | §5 Page B；§4.1 | 单标签单 Agent、发送区无切换器、预设不锁项目 | M |
| MS-03 | 项目会话 | §5 Page E | 通用容器、异构资源、`data_policy` | M |
| MS-04 | 多项目 / 多会话切换 | §5 Page F | 4 种无损切换、保活、上下文下钻 | L |
| MS-05 | 活跃会话 · Structured Chat | §5 Page D1/D4 | 780px 阅读列、能力条、模型锁定 | M |
| MS-06 | 活跃会话 · Terminal（Native Cloud） | §5 Page D2 | §CLI ≠ Local§、深色 PTY、3 类终止 | M |
| MS-07 | 活跃会话 · External Session | §5 Page D3 | 外部顾问非阻断、脱敏摘录、额度 Unknown | M |
| MS-08 | 会话库 6 态筛选 | §5 Page C；§4.3 | 接续六态、禁止伪造继续按钮 | M |
| MS-09 | Agent 三态与四维能力 | §6 Page 06 | §Support/Evidence/Availability/Admission§ | M |
| MS-10 | 额度已知 / 未知 / 不可用 | §6 Page 07 | 诚实 Unknown、**双币种不拼凑** | M |
| MS-11 | 九态任务全枚举 | §6 Page 03；`statusMapping.task` | 9 态 + glyph + borderStyle | M |
| MS-12 | 任务等待审批 | §7 流程 04/05 | `Waiting Approval`、保留所有权 | M |
| MS-13 | 审批拒绝 | §7 流程 05 | 理由必填、审计只追加、不自动重投 | S |
| MS-14 | Agent 自报成功未复核 | §7 流程 04；tier 1 | **严禁绿色**、不自动转 Completed | M |
| MS-15 | 独立复核失败 | tier 2 失败路径 | 双维度分开展示 | M |
| MS-16 | Human 最终验收 | tier 3；§7 流程 05 | `Completed` 唯一路径 | M |
| MS-17 | 取消请求 / 停止状态未知 | §4.4；§statusMapping | §STOP_UNKNOWN§ 保留占用 | L |
| MS-18 | 协调者交接与 Failover | §6 Page 05c；§7 流程 08 | Mutex=1、两阶段、Human 确认、`EVT-*` | L |
| MS-19 | 存储 6 层与克隆确认 | §6 Page 08；§7 流程 01 | Metadata-only、克隆弹窗、0 MB 副本 | M |
| MS-20 | 重启恢复 / 迟到重复事件 | §7 流程 10；WF5-INV-004/005/015 | 对账、占用保留、迟到只进历史 | L |

**[V] 与设计权威 §7 的 10 条治理流程对照：** 流程 01 → MS-19；02 → MS-11/MS-12；
03 → MS-09；04 → MS-14/MS-15；05 → MS-13/MS-16；06 → MS-10（Explain 无写入）；
07 → 脱敏导出预览（并入 MS-10）；08 → MS-18；09 → 同级节点等权（并入 MS-09）；
10 → MS-20（Cloud/Local 徽标、TTL、`dirty/clean`、路径锁）。

---

## 2. 场景详述（要点节选）

### MS-01 · 空工作台 / 首次启动
- **入口**：应用首启，**无**项目、**无** GitHub 绑定、无历史会话。
- **初始**：`sessions=[]`、`projects=[]`、`attachedResources=[]`、`tasks=[]`。
- **期望 UI**：Page A —— 居中直启输入卡（选 Agent / 环境后秒开独立标签）、**4 组常用预设**、
  最近会话（**含未关联项目的独立会话**）、可选通用项目卡片、`Ctrl+K` 搜索、精简待处理事项、简要算力状态；
  **默认隐藏重型工程监控面板**。
- **Mock 标注**：状态栏 `MOCK DATA · v0.2`（强制）。
- **断言**：① 首启无项目无 GitHub 即可发起会话；② 4 组预设标签正确；③ 空态不留白；
④ 重型监控面板默认隐藏；⑤ 深浅双主题一致。

### MS-02 · 新建独立会话（4 步向导）
- **规范**：`Page B` 模态 **920px** 宽双栏；左「常用会话预设」（**仅存 Agent / 环境 / 交互形式 / 模型偏好**）；
  顶「新建独立会话 / 接续已有会话」切换；右 4 步：Agent → 可用运行环境 → 按需模型配置与交互形式 → 可选项目与工作资源；
  支持「保存为常用预设」。
- **断言**：① 预设**不锁项目**；② 发送区**无** per-message Agent 切换器（不变量 #14）；
③ 模型不可切换时显示**锁图标 + 原因**（不变量 #16）；④ 预设只存 4 类字段。

### MS-06 · Terminal（Native Cloud）
- **规范**：`DeepSeek Harness · Native Cloud`；**顶部蓝色横幅声明不读写 `D:\Libravion`**；
  §发送 Ctrl+C§、§复制脱敏日志§；**禁用 macOS 三色圆点**；右侧 3 类终止动作。
- **浅色**：外壳用 Light Token，**PTY 保留深色 inkwell `#080C15` + `#334155` 边框**。
- **断言**：① 终端**不**暗示本地执行（不变量 #15）；② 终止动作严格按 `killsExecution` 分支：
非 Local 时「停止本地执行」**置灰**；③ 取消云端任务为**危险态**且需二次确认；④ 内部无 macOS 三色圆点。

### MS-08 · 会话库 6 态
- **6 态**：可恢复执行 / 可继续对话 / 仅读历史 / **不支持接续（虚线）** / 外部打开 / 已归档。
- **断言**：① §不支持接续§ **严禁**出现「继续」按钮；② 筛选维度齐备（环境 / 模式 / 关键词 / 项目 / 归档）；
③ 右侧抽屉展示**恢复句柄**与**脱敏输出摘录**；④ §已归档§ 可经「含已归档」筛选找回。

### MS-10 · 额度与算力（§6 Page 07）
- **规范**：**消费者订阅池**（无官方接口时显式 `Unavailable / Unknown` 虚线）与
  **API 余额/并发池**（**保持各自原币种 `USD / CNY`，不强行拼凑单一假进度条**）。
- **断言**：① 消费者订阅池无官方接口时**不显示任何数字**，虚线 `Unavailable / Unknown`；
② 两池**各自保留原币种**，**不得**合并为单一进度条；③ `Unknown` 状态下依赖额度的启动**必须阻断**；
④ 页面**不出现**由 `resetsAt` 或 HTTP 429 推断的恢复时间。

### MS-11 · 九态任务全枚举
- **规范**：Task Center **硬性拆分 §Receipt（Agent 回执）§ 与 §Verification（验证/验收态）§ 两列**。
- **断言**：① 9 态各自的 semantic + glyph + borderStyle 与 `statusMapping.task` 一致；
② `Unknown` 为**虚线**（`question-dashed`）；③ `Review` 用 **warning** 色而**非** success；
④ 两列**分开展示**。

### MS-14 / MS-15 / MS-16 · 三阶验证
- **规范**：`statusMapping.verification` 的 tier **−1 / 0 / 1 / 2 / 3**；
`Completed` 的 `$note` 为「Requires Human Accepted or policy-exempt verified gate」。
- **断言**：① `Agent Reported`（tier 1）**非绿色**、`countsAsAccepted=false`；
② `Evidence Verified`（tier 2）视觉上**可区分**于 `Human Accepted`（tier 3）；
③ `Completed` 仅在 tier **3** 且 `Ownership=RELEASED` 时出现；
④ `Unverified`（tier 0）虚线；`Blocked / Mismatch`（tier −1）危险色。

### MS-18 · 协调者交接与 Failover
- **规范 §7 流程 08**：`Codex` 额度低于阈值（如 `<= 15%`）、限流或手动触发 → Failover 抽屉 →
  预览移交契约 → **先降级冻结 `Codex`，再激活 `Antigravity (1/1)`** → 写 `EVT-*` 审计。
  异常态 `Antigravity` 同样不可用或快照不全 → 中止回滚或进 `Paused · No Active Coordinator`。
  **必须经 Human 显式点击 `Confirm Coordinator Handover` 二次确认。**
- **断言**：① 同一项目**始终**只有 1 个活动协调者（`maxPerProject = 1`）；
② 交接边为**品牌紫**（`coordinator.Active.semantic = brand.violet`）且**必须**绑定 `event_id`；
③ 交接须 Human 显式确认，**厂商信号不得替代**；
④ `Failover Pending` 必须显示 `requiresConfirmation` 语义。

### MS-19 · 存储 6 层与克隆确认
- **规范**：6 类分层卡片；项目映射表默认标注 §Metadata-only（0 MB 仓库副本）§；
`Token defaults.cloneOnAddProject = false`；`localWorkspaceRoot = D:\Libravion`。
- **断言**：① 添加 GitHub 仓库**默认不克隆**，显示 §Metadata-only（0 MB 仓库副本）§；
② 显式取消该选项时弹窗确认**目标路径与磁盘余量**；③ `repos / cache / evidence / exports / config` 子目录可见。

### MS-20 · 重启恢复与迟到事件
- **规范 §7 流程 10**：云端 `Provision / Cleanup`、本地 `Path Lock / Diff` 阶段；
`Artifact Expired`、`Blocked · Local Lock` 异常态。
- **断言**：① 重启后 `Ownership` **未被**清空；② 未得出可靠 `NOT_STARTED_CONFIRMED` 或终态 +
`STOP_CONFIRMED` 前**保持占用**；③ 迟到事件只进历史，**不回退**已核验终态；
④ 相同 `dispatch_id` 不同载荷 → 冲突并 `BLOCKED`。

---

## 3. Mock 数据基线

**[P]** 全部为虚构，不指向任何真实厂商实例：

| 实体 | Mock 标识 | 关键字段 |
| --- | --- | --- |
| Agent | `agent-minimax` / `agent-deepseek` / `agent-codex` / `agent-antigravity` / `agent-chatgpt` | vendor（示例名）、adapterId、adapterVersion |
| Model | `model-mock-a` / `model-mock-b` | `supportsMidSessionSwitch: "unknown"`（未知即未知） |
| Account | `acct-mock-1..3` | authMode `external`、`credentialHandleRef: null`、`faultDomainGroup: "mock-shared-pool"` |
| Runtime | `rt-mock-local` / `rt-mock-cloud` / `rt-mock-remote` / `rt-mock-external` | location、`sandboxClass: "unknown"` |
| Project | `PROJECT-001` / `PROJECT-002` | — |
| Task | `TASK-001`… | `globalOwnershipKey = (project_id, logical_task_id)` |
| Event | `EVT-MOCK-0001`… | `sourceProvider: "libravion-core"`、`redacted: true` |
| Evidence | `ev-mock-001`… | sha256 为**对固定 Mock 内容计算的真实哈希** |

**[P]** `run_id` / `thread_id` 一律 `MOCK-*` 前缀；Mock 的 `sha256` **必须是真实计算值**，
使哈希校验与阻断逻辑**真实可测**，又不误导为真实厂商记录。

---

## 4. 断言类型

| 类型 | 示例 |
| --- | --- |
| 状态断言 | `task.uiState === "Waiting Approval"` |
| 占用断言 | `task.ownership === "HELD"` 且 `task.stop === "CANCEL_REQUESTED"` |
| **防绿色断言** | `Review` 态的计算样式中绿色通道**不得**高于绿色阈值（`reported` 色相断言） |
| **诚实性断言** | 额度 tile 数值文本节点**为空字符串**（不是 0、不是占位符） |
| **双币种断言** | 两个算力池的币种标识**各自独立**，无合并进度条节点 |
| 标注断言 | 状态栏存在 `MOCK DATA` 节点；`dataSource === "mock"` |

**[P]** 「防绿色断言」与「双币种断言」是本版新增：二者都把设计权威的**硬约束**变成自动化检查，
分别守护不变量 #02 与规范 §6 Page 07。

---

## 5. 与外部研究的接口

**[D]** LIBRAVION-REUSE-001 的 Orca 研究（`ORCA-CORE-INFRASTRUCTURE.md` §2）记录
`processTreeUnproven`（根进程已退但树未证明）被标注为「**WF5 `STOP_UNKNOWN` 的实现形态**」。
**[P]** MS-17 的 Mock 引擎直接复用该语义：`reconcile` 在"根进程退出但树未证明"时返回
`STOP_UNKNOWN` 而非 `STOP_CONFIRMED`，与未来真实 Adapter 同形。

---

## 6. D05 结论

1. **[P]** 登记 **20 个场景**，全部锚定到设计权威的**具体页位 / 流程 / Token 键**，
   并与规范 §7 的 **10 条治理流程**逐条对照。
2. **[V]** 三条 Mock 铁律均有设计权威出处（`MOCK DATA` 持久显示为不变量 #08 与 §11.3 第 11 条）。
3. **[P]** 场景为**确定性引擎**而非静态回放，多步流程（审批 → 复核 → 验收）可被 UI 真实驱动。
4. **[P]** 新增 2 条自动化断言（防绿色、双币种），把设计硬约束从人工审查变为可执行检查。
5. **[X]** 本轮**未编写 Mock 代码、未运行任何场景**；本文件为登记与设计。

| DB-02 维度 | 值 |
| --- | --- |
| execution | succeeded |
| review | pending |
| acceptance | pending |

