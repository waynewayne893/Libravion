# D04 · FRONTEND-ARCHITECTURE-PROPOSAL

**Task ID：** LIBRAVION-ENG-E0-002
**执行者：** MiniMax · Attempt 1 · 2026-12-13
**授权级别：** 限定 R2（方案文档，**不含源码**）
**DB-02 状态：** execution = succeeded · review = pending · acceptance = pending

---

## 0. 定位与前提

**[P]** 本文件把 ARCH-002（`f5b0e04f`）的选型落成可直接派工的分层、接口与依赖规则。
**[V]** 相对首版的更正：① 页面层改为设计权威的 **17 页位 / 20 原型视图**（见 D02）；
② Token 层改为「消费权威 JSON 并自建生成脚本」，**不使用随包 CSS**（见 D03 §6）；
③ 新增 `Ctrl+N` 的**语境语义**与三层渐进式复杂度模型。

**[V] 三条仍待 Human 裁决的前提：**

| 决策 | 内容 | 是否阻断本文件 |
| --- | --- | --- |
| `D-TS-01` | 桌面壳层 A（Tauri v2 + TS Sidecar）/ B（Electron） | **否** —— §4.4 的 HostBridge 抽象把差异收敛到单一包 |
| `D-TS-02` | 分发与许可模式 | 否 |
| `D-TS-03` | `WF5-BR-R09` 宿主安全基线 | 否（P0 纯 UI + Mock 可在现役宿主推进；G2 真实执行前必须落地） |

---

## 1. 技术栈

| 层 | 选型 | 状态 |
| --- | --- | --- |
| UI | React 19 + TypeScript `strict` + Vite | **[X]** ARCH-002 §2 |
| Token | 消费 `libravion-design-tokens-v0.2.json`，**自建生成脚本**产出 CSS | **[V]** 规范 §11.2 + D03 §6 |
| 状态 | Zustand（单一 Store + 不可变 slice）+ TanStack Query（**仅只读外部异步投影**） | **[X]** ARCH-002 §2 |
| 样式 | CSS Custom Properties + CSS Modules | **[X]** |
| 终端 | xterm.js（Canvas/WebGL + Fit/Search） | **[X]** |
| 拓扑 | `@xyflow/react` + `elkjs` | **[X]** |
| 契约 | JSON Schema Draft 2020-12 → 生成 TS/Rust 类型；运行期 Ajv **fail-closed** | **[X]** ARCH-002 §4.1 |
| 存储 | SQLite WAL + `STRICT` + 单写入者串行事务 | **[X]** ARCH-002 §3 |

**[V]** `DB-00-R01` 冻结原则的落地：E1 **只**做 Mock Provider；真实 Adapter 属 E2 准入范围；
**零**新增计费资源；类型层即内置 `Unknown / Unavailable` 与三阶验证分离。

---

## 2. Monorepo 目录（目标布局，本轮**未创建**）

§§§text
apps/desktop/                 # Tauri v2（src-tauri/ Rust Host + src/ React 19 UI）
packages/
  workbench-contract/        # ★ 共享数据边界（TS 类型 + JSON Schema）
  design-tokens/              # ★ 消费权威 JSON → 生成 CSS/TS + 漂移与随包 CSS 对账
  ui/                         # ★ primitives / composites / features / layout
  core-engine/                # 确定性控制层（SQLite / Ownership / Journal / Policy / EventBus）
  adapters/mock/              # ★ E1 唯一数据来源
  adapters/{codex,dsh,external-session}/   # E2，准入后
  host-bridge/                # ★ 宿主抽象（Tauri / Electron 差异收敛处）
  evidence/                   # DB-02 JSON 生成、脱敏管道、SHA-256 校验
tools/design-tokens/          # Token 生成脚本
tools/verify/                 # 确定性核验脚本
e2e/visual/                   # 视觉回归（52 张权威基线）
docs/engineering/e0-002/      # ★ 本轮交付
§§§

---

## 3. 分层与依赖铁律

### 3.1 四层依赖

§§§text
apps/desktop/src/          App Layer：routes / layout / theme bootstrap / shortcuts
        │ 只读 selector + 派发 command（不直接改 Store）
packages/ui/features/      Feature Components（纯展示 + props，不订阅 Store）
        │
packages/ui/composite + primitives/   （只依赖 design-tokens）
        │
packages/design-tokens/    CSS Variables + TS constants

横切：packages/workbench-contract/  —— 唯一允许的类型来源
§§§

### 3.2 七条依赖铁律（可执行）

| # | 规则 | 强制手段 |
| --- | --- | --- |
| R1 | Primitive / Composite **禁止** import Store、Provider、Adapter | ESLint `import/no-restricted-paths` |
| R2 | Feature 组件**只**接受 props，**不**订阅 Store | ESLint + 评审 |
| R3 | 仅 App Layer 与 state 层可订阅 Store | 同上 |
| R4 | 全部业务类型来自 `packages/workbench-contract/` | ESLint + 架构测试 |
| R5 | 业务样式**禁止**字面量色值 | Stylelint + 自定义规则 |
| R6 | `core-engine/` 与非 mock Adapter **不得**被 UI 直接 import | ESLint |
| R7 | UI **不得** import `node:fs` / `node:child_process` / 任何凭据 API | ESLint |

**[P] 新增 R8：** UI **不得** import 随包 `libravion-tokens-v0.2.css`（G01-02 漂移，见 D03 §6）——
只允许 import 由权威 JSON 生成的产物。

---

## 4. Workbench Contract（共享数据边界）

### 4.1 定位

**[P]** Workbench Contract 是前端与数据来源的**唯一边界**。
类型来源：WF5 共享契约 `0.3.0-draft`（**[X] 未冻结**）+ 设计权威 `sessionTaxonomy` / `statusMapping`。

**[P] 关键设计：Contract 必须携带设计权威的枚举，而不只是内部结构。** 例如：

§§§typescript
// 来自 tokens/sessionTaxonomy.surfaceModes
type SurfaceMode = "structured-chat" | "terminal" | "external-session";
// 来自 tokens/sessionTaxonomy.executionEnvironments
type ExecutionEnvironment =
  | "local" | "native-cloud" | "remote-runtime" | "external-hosted" | "unverified";
// 来自 tokens/statusMapping.task
type TaskUiState =
  | "Draft" | "Ready" | "Running" | "Waiting Approval" | "Blocked"
  | "Review" | "Completed" | "Failed" | "Unknown";
// 来自 tokens/statusMapping.verification
type VerificationTier = -1 | 0 | 1 | 2 | 3;   // Blocked/Unverified/Reported/Verified/Accepted
§§§

**[P]** 这样「`Review` 态不得使用绿色」「`Completed` 须 tier 3」等不变量可以**在类型层与组件层同时强制**，
而不是靠评审记忆。

### 4.2 Provider 接口

**[P]** 三段式：Query（读）/ Command（写）/ Event（推）。完整签名见首版 D04 §4.3；
本版**新增**三类接口以覆盖设计权威新增的页位：

§§§typescript
// 治理与决策
listApprovals(projectId?: string): Promise<DecisionRequestView[]>;   // CC-04 Decision Center
decideDecision(requestId: string, action: DecisionAction,
               reason: string): Promise<void>;
// DecisionAction = "Approve" | "Reject" | "Request Evidence" | "Request Alternatives"
//                | "Explain" | "Defer" | "Export for Consultation"   （规范 §6 Page 04 的 7 项）
exportConsultation(requestId: string): Promise<RedactedExportView>;

// 算力与存储（规范 §6 Page 07/08）
listComputePools(): Promise<ComputePoolView[]>;       // 消费者订阅池 + API 余额/并发池
listStorageTiers(): Promise<StorageTierView[]>;        // 6 类存储分层
// 设置（规范 §6 Page 11 的 10 项二级导航）
getSettings(section: SettingsSection): Promise<SettingsView>;
§§§

**[V]** `DecisionAction` 的 7 个成员**直接来自规范 §6 Page 04**，不是本轮自拟。
**[V]** `ComputePoolView` **必须**区分「消费者订阅池」与「API 余额/并发池」，且**保留各自原币种 `USD / CNY`**，
**不强行拼凑单一假进度条** —— 这是契约层的硬要求，不只是 UI 要求。

### 4.3 事件

**[V]** `EventEnvelope` 沿用 BP-008 §8.1 的 20 字段结构。
**[V]** 设计权威补充：**每条拓扑动态连线必须绑定非空事件 ID**（不变量 #11），
故 `EventEnvelope.eventId` 在拓扑场景下为**必填**。

### 4.4 HostBridge 抽象

| 能力 | Tauri v2 | Electron |
| --- | --- | --- |
| `invoke(channel, payload)` | `@tauri-apps/api` `invoke` | preload 暴露的 `window.libravion.invoke` |
| `subscribe(topic, cb)` | Tauri event | IPC `on` |
| 窗口控制 | Rust 原生 | BrowserWindow |
| 凭据句柄 | Rust + **DPAPI** | 主进程 + safeStorage |
| 进程树停止核验 | Rust + **Windows Job Object** | 主进程 + job object 插件 |

**[P] 前端代码在两种 Host 下完全一致**，差异仅限 `packages/host-bridge/` 一个包。
**[P] 建议先实现 HostBridge 的进程内 Mock 形态**，`D-TS-01` 裁决后只替换实现。

---

## 5. Mock Provider

**[V]** 规范 §11.1 明确 P0 允许「显式 Mock」；§7 流程与 §11.3 自检清单要求**持久显示 `MOCK DATA`**。

**[P]** 三性质：① **确定性**（给定 `scenarioId` + `seed` 输出完全确定）；
② **零副作用**；③ **全量 Mock 标注**（状态栏 + 区块 + 逐条三档）。

**[P]** 位置 `packages/adapters/mock/`：`provider.ts` + `scenarios/`（D05 登记）+ `fixtures/` +
`engine/`（确定性状态机）+ `persistence.ts`（快照/重放，用于「重启恢复」场景）。

**[P]** 切换：`WorkbenchProvider.mode = "mock" | "local-core"`。**E1 期间恒为 mock。**

---

## 6. UI 硬禁止清单（12 条 + 2 条新增）

| # | 禁止 | 依据 |
| --- | --- | --- |
| 1 | 直接访问数据库 | ARCH-002 §1.2 |
| 2 | 读写真实凭据 | 不变量 #10 |
| 3 | 读取厂商私有凭据文件（如 `auth.json`） | ARCH-002 §5.1 |
| 4 | 启动 / 管理外部 Agent 进程 | 进程句柄属 Host |
| 5 | 调用生产调度接口 | E1 无生产执行器 |
| 6 | **自行推导任务终态** | 不变量 #02/#03 |
| 7 | **自行推导停止确认** | `STOP_CONFIRMED` 只能来自 `verify_stop` |
| 8 | **自行判定"已验收"** | 须 `verification tier = 3` 且 `countsAsAccepted` |
| 9 | **估算 / 推断额度与费用** | 不变量 #08；规范 §6 Page 07 |
| 10 | 硬编码厂商清单或能力 | 不变量 #05 |
| 11 | 硬编码色值 | Token 单一事实源 |
| 12 | 自行记录 / 覆盖审计事件 | `audit_events` 仅追加 |
| **13** | **在发送区放置 per-message Agent 切换器** | **不变量 #14** |
| **14** | **在 Terminal 中暗示本地执行** | **不变量 #15；`CLI ≠ Local`** |

**[P]** 第 6–9 条应通过**类型系统**保证：Provider 返回的 `TaskView` 应把 `uiState` 与
`execution / stop / ownership / verificationTier / acceptance` 作为**联合类型**暴露，
使「UI 自行把 `Agent Reported` 当 `Completed`」在类型上就不成立。

---

## 7. 双态保活与短路

**[V]** 不变量 #12 与规范 §5 Page F：切换时**已打开标签页与运行中 PTY 句柄原样存活**。
**[P]** 实现要点：
1. 会话注册表位于 AppShell 之上的**常驻层**；
2. PTY 句柄由 Host 持有，前端只持有订阅句柄，重附着时回放缓冲；
3. 草稿文本入 Store（`sessionDrafts`）；
4. 滚动位置入 Store（`surfaceScrollPositions`）；
5. 切换**不触发** Provider 重取。

**[V] 4 种无损切换入口**（规范 §5 Page F）：① 顶栏切换器 / `Ctrl+Shift+M`；② 左栏底部入口；
③ **上下文精准下钻**（§待处理→Decision§、§算力状态→Compute§、§项目治理→携带 project_id§）；
④ `Control Center` 顶栏 `← Workspace`。

**[P]** 上下文下钻需在 Contract 中支持**跨表面定位载荷**：
`{ projectId?, decisionId?, computeFocus?, returnSurface }` —— 其中 `returnSurface` 用于一键原路返回。

---

## 8. 快捷键实现清单（规范 §2.3）

| 键 | 行为 | 作用域 |
| --- | --- | --- |
| `Ctrl+Shift+M` | 切表面（保活） | 全局 |
| `Ctrl+K` | Command Palette | 全局 |
| `Ctrl+N` | **按语境**：Workspace→New Session；Control Center→New Task | 全局 · **语境分支** |
| `Ctrl+P` | 项目切换 | Control Center |
| `[` / `]` | 折叠左 / 右面板 | 全局 |
| `Ctrl+,` | Settings | 全局 |
| `Esc` | 关闭弹窗 / 抽屉 | 全局 |
| `Alt+1`–`Alt+9` / `Alt+0` | 跳 CC Page 01–10 | 视图内 |
| `J` / `K` / `Enter` | 表格行操作 | 视图内 |
| §1§ / §2§ / §3§ / §0§ | Constellation 三模式 / 视口重置 | 视图内 |
| `Ctrl+Enter` | 发送结构化消息 | 视图内 |

**[P] `Ctrl+N` 的语境分支**是本版新增的实现约束：同一个键在不同表面绑定不同 command，
由 AppShell 按当前 surface 解析，**不得**在 Workspace 里创建工程任务，反之亦然。

---

## 9. 错误与降级

**[V]** fail-closed：契约版本不匹配 / 字段漂移 → **拒绝启动**并记录证据。
**[P]** 降级原则：**宁可显示"不知道"，不可显示"看起来知道"。**
| 情形 | 行为 |
| --- | --- |
| Provider 不可用 | 页面级 `Unavailable`，不白屏、不显示假数据 |
| 能力 `Availability=UNKNOWN` | 显示 `Unknown`，不推断 |
| 额度来源缺失 | 虚线 `Unknown`，数值留空（**不显示 0、不显示占位符**） |
| 事件载荷校验失败 | 丢弃并记冲突，**不部分应用** |
| `verification tier < 3` | 不得渲染 `Completed` |

---

## 10. 测试策略

| 类型 | 范围 | 工具 |
| --- | --- | --- |
| 契约测试 | **同一套用例**跑 Mock 与未来真实 Provider | Vitest |
| 组件测试 | Primitive / Composite / Feature 渲染与状态分支 | Vitest + Testing Library |
| 视觉回归 | **20 原型视图 × 2 主题 × 4 档 DPI**，基线 = `screens/` 52 张权威 PNG | Playwright |
| 架构测试 | R1–R8 依赖铁律 + 6 条机器可读不变量 | ESLint + 自定义检查 |

---

## 11. D04 结论

1. **[P]** 四层分层 + **8 条**依赖铁律（新增 R8：禁用随包 CSS），每条配**可执行**强制手段。
2. **[P]** Provider 接口**新增** Decision（7 项动作）、Compute（双池 + 双币种）、Storage（6 类分层）、
   Settings（10 项导航）四组，与设计权威新增页位对齐。
3. **[V]** 契约层直接承载设计权威枚举（表面 3 / 环境 5 / 9 态 / tier −1..3），
   使不变量 #02、#03、#08、#14、#15 可在类型层强制。
4. **[P]** UI 禁止清单扩至 **14 条**，新增 #13（禁 per-message 切换器）、#14（禁暗示本地执行）。
5. **[V]** `Ctrl+N` 的**语境语义**已纳入实现清单。
6. **[X]** 本轮**未创建源码、未安装依赖、未渲染界面**；全部为方案而非实测。

| DB-02 维度 | 值 |
| --- | --- |
| execution | succeeded |
| review | pending |
| acceptance | pending |

