# D06 · PARALLEL-DEVELOPMENT-PLAN

**Task ID：** LIBRAVION-ENG-E0-002
**执行者：** MiniMax · Attempt 1 · 2026-12-13
**授权级别：** 限定 R2（派工方案候选；**未创建源码分支、未派工**）
**DB-02 状态：** execution = succeeded · review = pending · acceptance = pending

---

## 0. 本版说明

**[V]** 相对首版的更正：
1. 页面范围改为设计权威的 **17 页位 / 20 原型视图**（v0.2 的 A–F + v0.1 的 01–11）；
2. **删除**首版的 `E1-WP-10 Workflow Builder` —— 设计权威中不存在该界面（D02 §7，须 Human 裁决）；
3. 新增 `Constellation` **三视图**（05a/05b/05c）作为独立范围；新增 `Decision Center`、`Compute Center`、
   `Storage Center`、`Activity & Logs` 四个 v0.1 保留页；
4. 实施顺序对齐规范 §11.2 的 **5 步 P0 推荐顺序**。

**[V] 本轮仍**未**执行：** 创建远端分支、推送、PR、源码、依赖安装、启动其他 Agent、接入真实模型。

---

## 1. 节点分工与派工约束

| 节点 | 定位 | 本版建议承担 | 门禁 |
| --- | --- | --- | --- |
| **Codex** | 工程协调、核心契约、关键模块、复杂审查 | Workbench Contract、Unified Store、架构门禁 CI、Evidence Center、Constellation | 可用 |
| **Antigravity** | 核心模块、系统集成、独立审计 | App Shell 双态、Command Center + Task Center、桌面宿主集成、HostBridge | 可用 |
| **MiniMax** | 同级主力开发节点、独立审计 | Token 管线、Primitive、Workspace 三页、Mock Provider 引擎；并对他方候选独立审计 | 可用 |
| **DeepSeek Harness** | 同级主力开发节点 | Compute Center + Storage Center（**条件派工**） | **[V]** `P1-DSH-APPROVAL` OPEN、`DSH Engineering Write / E05-D` **BLOCKED**、`WF5-BR-R09` OPEN |
| **ZCode** | 弹性节点，**不承担不可替代关键路径** | Composite、Session Library、Activity & Logs、Settings、视觉回归 | 按额度参与 |
| **ChatGPT** | 战略规划与综合裁决 | 不承担代码工作包 | — |
| **Human** | 授权与最终验收 | 授权 D-TS-01…04、`Workflow Builder` 裁决、验收 | — |

### 1.1 派工硬约束

| # | 约束 | 落实 |
| --- | --- | --- |
| C-1 | **不得**把全部常规开发集中给 Codex 或 Antigravity | 20 个 WP：Codex 4 / Antigravity 4 / MiniMax 5 / ZCode 5 / DSH 1（条件）+ 备份 1 |
| C-2 | **避免**多 Agent 同时修改相同公共组件或共享契约 | §3 所有权矩阵：每条路径**唯一 owner** |
| C-3 | ZCode 不承担不可替代关键路径 | ZCode 的 5 项**全部为 S/M**，且每项有第二执行人 |
| C-4 | DSH 实际编码须满足环境与权限门禁 | WP-09 标 **CONDITIONAL**，备援为 MiniMax，**不设计任何绕过门禁的路径** |
| C-5 | 审查者 ≠ 执行者 | §6 审查矩阵 |
| C-6 | 同一受治理项目最多一个有效协调者 | Codex 为 E1 唯一协调者 |

---

## 2. 关键路径与批次

**[V] 规范 §11.2 推荐的 P0 实现顺序（本方案对齐）：**

§§§text
1. Token 注入层          → WP-01
2. 双态共享状态层 + AppShell → WP-13 → WP-02 → WP-03
3. 共享原子与会话原语     → WP-04 → WP-05
4. Layer 1–2 日常工作台   → WP-06 → WP-07 → WP-08 → WP-10
5. Layer 3 专业控制台     → WP-11 → WP-14 → WP-15 → WP-16 → WP-17 → WP-18 → WP-19
§§§

**关键路径（最长链）：** WP-01（Token）→ WP-13（Contract）→ WP-03（Store）→ WP-02（Shell）→
WP-04（原语）→ WP-06…WP-10（Layer 1–2）→ WP-11…WP-19（Layer 3）→ WP-20（独立验收）。

| 批次 | 内容 | 并行度 | 门槛 |
| --- | --- | ---: | --- |
| **B0 契约与基座** | WP-01、WP-13、WP-16 | 3 | Human 授权 E1 编码 |
| **B1 组件与骨架** | WP-02、WP-03、WP-04、WP-05、WP-14 | 5 | B0 完成 |
| **B2 Layer 1–2** | WP-06、WP-07、WP-08、WP-10 | 4 | B1 完成 |
| **B3 Layer 3** | WP-11、WP-12、WP-15、WP-17、WP-18、WP-19、WP-09（条件） | 7 | B1 完成 |
| **B4 集成与验收** | WP-20、WP-21 | 2 | B2+B3 完成 |

---

## 3. 目录所有权矩阵（防冲突核心）

| 路径 | Owner | 只读消费者 |
| --- | --- | --- |
| `packages/workbench-contract/schemas/`、`src/` | **Codex** | 全部 |
| `packages/design-tokens/`、`tools/design-tokens/` | **MiniMax** | 全部 UI + CI |
| `packages/ui/primitives/` | **MiniMax** | 全部 UI |
| `packages/ui/composite/` | **ZCode** | 全部 UI |
| `packages/ui/features/shared/` | **Codex** | 全部 feature |
| `packages/ui/features/{workspace,project,governance,infrastructure,settings}/` | 按 WP 分片 | App Shell |
| `packages/ui/layout/`、`apps/desktop/src/routes/` | **Antigravity** | 全部页面 WP |
| `packages/ui/state/` | **Codex** | 全部 UI |
| `packages/adapters/mock/` | **MiniMax** | 全部 |
| `packages/host-bridge/` | **Antigravity** | App Shell |
| `packages/evidence/` | **Codex** | WP-17 |
| `packages/compute/`、`packages/storage/` | **DSH（条件）**，备援 MiniMax | WP-09 |
| `tools/verify/`、`.github/workflows/` | **Codex** | 全部 |
| `e2e/visual/` | **ZCode**（备援 DSH） | WP-21 |

**[P] 两条硬约束：**
1. **`packages/workbench-contract/` 由 Codex 独占。** 任何新字段走「变更请求 → Codex 评估 → Codex 提交」，
   **不得**双写 —— 契约是跨 Agent 事实源，双写必然版本分裂。
2. **跨页共享组件（`packages/ui/features/shared/`）由 Codex 独占。**
   例如 `TaskStateBadge`（9 态 + glyph）、`VerificationBadge`（tier −1..3）、`EnvironmentChip`（5 环境）、
   `ResumePill`（6 态）、`UnknownState` —— **不得**由页面 WP 各自实现，
   否则会出现 WS 与 CC 语义分叉。

---

## 4. 工作包汇总表

| WP-ID | 名称 | 覆盖页位/视图 | 执行 | 审查 | 前置 | 批次 | 复杂度 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **WP-01** | Token 注入层与生成脚本 | 全部 | MiniMax | Antigravity | 授权 | B0 | M |
| **WP-13** | Workbench Contract | 全部 | Codex | MiniMax | 授权 | B0 | M |
| **WP-16** | HostBridge 抽象 | 壳层 | Antigravity | MiniMax | WP-13 | B0 | M |
| **WP-03** | Unified Store 与事件归并 | 全部 | Codex | Antigravity | WP-13 | B1 | L |
| **WP-02** | App Shell 双态与路由 | A/F + 壳层 | Antigravity | Codex | WP-01, WP-13, WP-03 | B1 | L |
| **WP-04** | 22 项基础组件 + 5 项会话原语 | 全部 | MiniMax | ZCode | WP-01, WP-03 | B1 | L |
| **WP-05** | 共享原子组件（shared/） | 全部 | Codex | MiniMax | WP-13 | B1 | M |
| **WP-14** | Mock Provider 引擎与 20 场景 | 全部 | MiniMax | Antigravity | WP-13 | B1 | L |
| **WP-06** | Page A Workspace | A（`ws-home`） | MiniMax | Antigravity | WP-04, WP-14 | B2 | M |
| **WP-07** | Page B New Session + Page C Session Library | B / C（`ws-library`） | ZCode | MiniMax | WP-04, WP-14 | B2 | M |
| **WP-08** | Page D1–D4 Active Session | D（`ws-chat` / `ws-term` / `ws-ext`） | MiniMax | Antigravity | WP-04, WP-14 | B2 | L |
| **WP-10** | Page E1/E2 Project Workspace | E（`ws-proj-research` / `ws-proj-core`） | Antigravity | MiniMax | WP-04, WP-14 | B2 | L |
| **WP-11** | Page 01 Command Center | 01（`cc-command`） | Antigravity | MiniMax | WP-04, WP-14 | B3 | M |
| **WP-12** | Page 03 Task Center + Page 04 Decision Center | 03 / 04（`cc-task` / `cc-decision`） | Antigravity | MiniMax | WP-05, WP-14 | B3 | L |
| **WP-09** | Page 07 Compute + Page 08 Storage | 07 / 08（`cc-compute` / `cc-storage`） | **DSH（条件）** | Codex | WP-04 + **DSH 门禁** | B3 | M |
| **WP-15** | Page 02 Project Workspace（治理视图） | 02（`cc-project`） | Codex | Antigravity | WP-05, WP-14 | B3 | M |
| **WP-16b** | Page 05a/b/c Constellation 三视图 | 05a/b/c（3 视图） | Codex | Antigravity | WP-05, WP-14 | B3 | L |
| **WP-17** | Page 09 Evidence Center | 09（`cc-evidence`） | MiniMax | Antigravity | WP-05, WP-14 | B3 | M |
| **WP-18** | Page 10 Activity & Logs + Page 11 Settings | 10 / 11（`cc-logs` / `cc-settings`） | ZCode | MiniMax | WP-04 | B3 | M |
| **WP-19** | Page 06 Agent Center | 06（`cc-agent`） | ZCode | MiniMax | WP-04, WP-05 | B3 | M |
| **WP-20** | 桌面宿主集成 | 壳层 | Antigravity | Codex | WP-02, WP-16 | B4 | L |
| **WP-21** | 视觉回归与独立验收 | 全部 | 独立节点 | Human | 全部 | B4 | L |

**[P] 分布核对（C-1）：** Codex 4（WP-13/03/05/15 + WP-16b 并入）/ Antigravity 4–5 / MiniMax 5 /
ZCode 5（WP-07/18/19 + Composite + 视觉基线）/ DSH 1（条件）。**常规开发未集中于 Codex 或 Antigravity。**

**[P] 关键路径：** WP-01 → WP-13 → WP-03 → WP-02 → WP-04 → WP-06/07/08/10 → WP-11…WP-19 → WP-21。

---

## 5. 工作包详述（要点）

> 每包含 10 项要素：编号与范围 / 执行节点 / 候选目录 / 共享依赖 / 前置 / 可并行 / 验收 / 复杂度 / 审查 / 冲突风险。

### WP-01 · Token 注入层与生成脚本
- **范围**：消费权威 JSON → 生成 CSS 变量 + TS 常量；**对账随包 CSS 并报告差异**；6 条机器可读不变量断言；
  `data-theme` 双主题；`prefers-reduced-motion`。
- **目录**：`packages/design-tokens/`、`tools/design-tokens/`。**执行** MiniMax。**审查** Antigravity。
- **验收**：① 生成确定性（重跑零 diff）；② 每个语义别名在两主题**成对**有值；③ **禁用随包 CSS**（R8）；
④ 随包 CSS 差异报告可复现；⑤ `defaultTheme=dark` 生效。
- **复杂度** M。**冲突风险 高**：Token 一旦定稿，全部 UI 依赖其输出；缓解 = 命名/取值分离、组件只引用语义别名。

### WP-13 · Workbench Contract（关键路径起点）
- **范围**：JSON Schema Draft 2020-12；**必须承载设计权威枚举**（表面 3 / 环境 5 / 9 态 + glyph / tier −1..3 /
  6 态接续 / 5 项 termination 的 `killsExecution` / 5 项 defaults）；Ajv fail-closed；只增不改。
- **目录**：`packages/workbench-contract/`。**执行** Codex（独占）。**审查** MiniMax（须未参与撰写）。
- **验收**：① Schema 校验通过；② 生成 TS 无 `any`；③ 未知版本/字段漂移 **fail-closed 拒绝启动**；
④ `resumeCapabilities` **补齐 `archived`**（D01 §5.2 缺口）；⑤ 契约测试可被 Mock 与真实 Provider 共用。
- **复杂度** M。**冲突风险 最高**：全部 WP 依赖；缓解 = 最先启动 + 变更请求单一入口 + 与 WF5 未冻结解耦（投影类型）。

### WP-16 · HostBridge 抽象
- **范围**：抽象接口 + 进程内 Mock 形态 + Tauri / Electron 适配点 + 窗口与主题控制。
- **执行** Antigravity。**审查** MiniMax。**复杂度** M。
- **验收**：① 无真实宿主即可开发与测试 UI；② 切换 `D-TS-01` 结论时**前端代码零改动**；③ 抽象中无凭据明文接口。
- **冲突风险 低**（这是**降低**其他包返工风险的关键件，应**优先**做）。

### WP-03 · Unified Store 与事件归并
- **范围**：Zustand 切片（Sessions/Presets/Projects/Resources/Tasks/Decisions/Events）、selectors、
  事件 reducer（幂等归并、迟到只进历史、`Ownership` 释放**只**由显式命令驱动）、草稿与滚动位置持久化。
- **执行** Codex。**审查** Antigravity。**复杂度** L。
- **验收**：① Workspace 与 Control Center 订阅**同一** Store；② 任何事件**不得**使 `Ownership` 由
`HELD/RELEASE_PENDING` 变 `RELEASED`；③ 迟到事件只入历史；④ 切表面后草稿与滚动零丢失。
- **冲突风险 高**：状态层是公共依赖；缓解 = 独占所有权目录 + 架构测试断言"仅 state 目录可 import zustand"。

### WP-02 · App Shell 双态与路由
- **范围**：40px 一体化标题栏（`─ □ ×`）、双态切换器、`Ctrl+Shift+M` 保活、会话标签轨（36px）、
  左右侧栏（238/54 与 224/52）、右抽屉（332 / 340 / 400）、3 断点、`Ctrl+N` **语境分支**、
  `Ctrl+K` / `Ctrl+P` / `[`/`]` / `Ctrl+,` / `Esc`、20 视图路由表、上下文下钻载荷。
- **执行** Antigravity。**审查** Codex。**复杂度** L。
- **验收**：① 切换**不**卸载会话注册表、不关闭 PTY；② 40px 标题栏在 100%–200% DPI 正确；③ **无** macOS 三色圆点；
④ `Ctrl+N` 在 Workspace→New Session、CC→New Task；⑤ 路由与 D02 §3 一致；⑥ 最小窗口 `1120×680` 可用。
- **冲突风险 高**：所有页面的宿主；缓解 = 路由表**先冻结**，页面 WP **不得**改 `packages/ui/layout/`。

### WP-04 · 22 项基础组件 + 5 项会话原语
- **范围**：按规范 §9.1（22 项）与 §9.2（5 项原语）实现；**全部参数取自 Token `component`**。
- **执行** MiniMax。**审查** ZCode。**复杂度** L。
- **验收**：① 组件内**零**字面量色值；② 每组件双主题用例；③ Iconography 的 **7 项 bannedMotifs** 自动检测；
④ Badge **图形 + 文本**双重编码；⑤ 未知/未验证强制虚线；⑥ `[`/`]` 折叠态**必带快捷键 Tooltip**；
⑦ Error 态附**原因码与下一步**；⑧ Toast 堆叠 ≤3 且 **error 永不自动消失**。
- **冲突风险 中**：公共组件多方消费 → 交付后**冻结 API**，破坏性变更须回退协调。

### WP-05 · 共享原子组件（跨页语义单一实现）
- **范围**：`TaskStateBadge`（9 态 + glyph + borderStyle）、`VerificationBadge`（tier −1..3）、
`EnvironmentChip`（5 环境含虚线未验证）、`ResumePill`（6 态）、`ProtocolPill`（3 表面）、
`UnknownState`、`MockDisclosure`、`TerminatorPopover`（3 向）。
- **执行** Codex。**审查** MiniMax。**复杂度** M。
- **验收**：① WS 与 CC 呈现**逐像素同语义**；② `Review` 渲染为 **warning** 而非 success；
③ `Completed` 仅在 tier 3 + `RELEASED` 出现；④ `unknown` 虚线 + 中性灰；⑤ `verified` 与 `success` 视觉可区分。
- **冲突风险 中**（若被多个页面 WP 自行实现即产生双份语义）→ 独占 owner 是唯一解。

### WP-14 · Mock Provider 引擎与 20 场景
- **范围**：`packages/adapters/mock/`：provider、确定性引擎、20 场景 fixture、persistence 快照。
- **执行** MiniMax。**审查** Antigravity。**复杂度** L。
- **验收**：① 20 场景**全部**可独立执行且确定性；② **零副作用**；③ 状态栏**持久** `MOCK DATA`；
④ `MOCK-*` 前缀贯穿 run_id/thread_id；⑤ 无任何真实厂商数值；⑥ `processTreeUnproven` 语义与真实 Adapter 同形。
- **冲突风险 中**：与真实 Provider 接口漂移 → 契约测试**同一套**用例双跑。

### WP-06 … WP-19 · 页面包（要点节选）

| WP | 页位 | 关键验收 |
| --- | --- | --- |
| **WP-06** | A Workspace | 首启免项目免 GitHub 可发起会话；4 组预设；重型监控面板**默认隐藏** |
| **WP-07** | B New Session / C Session Library | 预设**不锁项目**；发送区**无** per-message 切换器；模型锁定给原因；§不支持接续§ **严禁**「继续」按钮；6 态筛选与恢复句柄抽屉 |
| **WP-08** | D1–D4 Active Session | 780px 阅读列；能力条含模型选择器；**底部锁死 Agent 提示**；Terminal **顶部非本地横幅**、**无** macOS 三色圆点、3 类终止按 `killsExecution` 分支；External 显示「按需顾问 · 非审批节点」、外发上下文 §0 凭据泄漏§、额度 Unknown **虚线** |
| **WP-10** | E1/E2 Project | **同一套布局**适配研究型与研发型（无行业模板）；GitHub 默认 Metadata-only；交付物 3 阶徽标 |
| **WP-11** | 01 Command Center | **Action-First Triage**：阻塞条 + 4 格态势条 + 待处理队列 + 项目表 + 协调者/Agent 可用矩阵；**无大型装饰图表或聊天框** |
| **WP-12** | 03 Task Center / 04 Decision Center | 9 态全枚举 + **Receipt / Verification 两列硬拆分**；Decision **7 项标准操作**齐全；`Explain` 分层 + 脱敏导出预览 |
| **WP-09** | 07 Compute / 08 Storage（**CONDITIONAL**） | 消费者订阅池无接口时**虚线 Unavailable/Unknown**；API 池**各保原币种 USD/CNY，不拼凑单一进度条**；存储 **6 类分层** + §Metadata-only（0 MB 仓库副本）§；克隆弹窗含路径与磁盘余量 |
| **WP-15** | 02 Project Workspace（治理） | 6 子 Tab（Overview/Tasks/GitHub/Decisions/Evidence/Role Config）；**与 Page E 读写同一项目记录**；协调者 `1/1` 互斥 |
| **WP-16b** | 05a/b/c Constellation | **严禁星空/星云/轨道/游戏发光**；每条动态边**必绑事件 ID**；05c 呈现 `Codex → Antigravity` 与 `Confirm Handover`；ChatGPT 旁侧**虚线**；MiniMax & DeepSeek **水平等高** |
| **WP-17** | 09 Evidence Center | **3 阶验收漏斗**筛选；9 类制品齐全；期望 vs 实测哈希比对；验收闸门锁 |
| **WP-18** | 10 Activity & Logs / 11 Settings | 审计时间线 + 交接/异常快捷筛选；JSON Payload **默认脱敏**（`[REDACTED]`、`wincred://…`）；Settings **10 项二级导航**；`Agent Providers` **零明文密钥**（仅 OAuth/`env:*`/DPAPI 句柄） |
| **WP-19** | 06 Agent Center | **5 类独立实体 Tab**（Agents/Models/Accounts/Runtimes/Role Bindings）；**禁止扁平化**；角色**不**永久绑定厂商名 |

**[P] 页面包统一前置：** WP-04（组件）+ WP-05（共享原子）+ WP-14（Mock）+ WP-02（壳层路由）。
**[P] 页面包统一审查约束：** 审查者不得是执行者；`Constellation` / `Task Center` 的审查需额外核对不变量 #02、#04、#11。

### WP-20 · 桌面宿主集成
- **范围**：Tauri v2 或 Electron 集成（依 `D-TS-01`）、窗口与标题栏、HostBridge 真实实现、
凭据句柄（DPAPI / safeStorage）、PTY 桥、主题引导、构建与打包。
- **执行** Antigravity。**审查** Codex。**复杂度** L。
- **验收**：① 干净环境可构建；② 凭据仅存 OS 凭据库，DB 与日志**零**明文；③ 停止本地执行产生
`verify_stop` 证据，否则 `STOP_UNKNOWN`；④ `D-TS-01` 两种选型下**前端代码零改动**。
- **冲突风险 中高**：改判只影响 `packages/host-bridge/` 一个包。

### WP-21 · 视觉回归与独立验收
- **范围**：Playwright 截图（**20 视图 × 2 主题 × 4 档 DPI**），基线 = `screens/` **52 张权威 PNG**；
全量契约测试、9 态、20 场景、双态保活、6 条机器可读不变量；**未参与候选实现**的独立节点出具复核记录。
- **执行** 独立节点。**审查** Human 验收（ChatGPT 战略复核）。**复杂度** L。
- **验收**：① 干净环境可构建并运行；② 全部测试通过；③ 52 张基线覆盖 20 视图；
④ 复核者与执行者独立，复核记录含复现方法与差异；⑤ DB-02 三状态分别记录；⑥ **Human 验收前不宣称完成**。
- **冲突风险 中**：`D-TS-03` 须在验收前重新核验。

---

## 6. 独立审查矩阵

| WP | 执行 | 独立审查 | 审查重点 |
| --- | --- | --- | --- |
| WP-01 | MiniMax | Antigravity | 别名成对性、禁用随包 CSS、品牌紫误用路径 |
| WP-02 | Antigravity | Codex | 保活契约、DPI、`Ctrl+N` 语境分支、路由冻结 |
| WP-03 | Codex | Antigravity | 单 Store、释放只由命令驱动、迟到处理 |
| WP-04 | MiniMax | ZCode | token 纯度、双主题、bannedMotifs 自动检测 |
| WP-05 | Codex | MiniMax | 9 态映射、tier 语义、WS/CC 逐像素一致 |
| WP-06 | MiniMax | Antigravity | 免项目免 GitHub、面板默认隐藏 |
| WP-07 | ZCode | MiniMax | 无 per-message 切换器、6 态、禁止伪造继续按钮 |
| WP-08 | MiniMax | Antigravity | `CLI ≠ Local`、3 类终止分支、无 macOS 三色圆点 |
| WP-09 | DSH / MiniMax | Codex 或 MiniMax | 诚实 Unknown、双币种不拼凑、克隆确认 |
| WP-10 | Antigravity | MiniMax | 同构布局无行业模板、Metadata-only |
| WP-11 | Antigravity | MiniMax | Action-First、无装饰图表 |
| WP-12 | Antigravity | MiniMax | 9 态两列拆分、7 项决策操作、脱敏导出 |
| WP-13 | Codex | MiniMax | fail-closed、只增不改、枚举完整性、契约测试共享 |
| WP-14 | MiniMax | Antigravity | 确定性、零副作用、Mock 标注持久 |
| WP-15 | Codex | Antigravity | 与 Page E 同记录、`1/1` 互斥 |
| WP-16b | Codex | Antigravity | 事件 ID 必绑、无星空禁形态、交接边品牌紫 |
| WP-17 | MiniMax | Antigravity | 3 阶漏斗、哈希比对、闸门锁 |
| WP-18 | ZCode | MiniMax | 脱敏、`wincred://` 句柄、10 项导航、零明文 |
| WP-19 | ZCode | MiniMax | 5 实体不扁平化、角色不绑厂商 |
| WP-20 | Antigravity | Codex | 凭据隔离、`verify_stop`、构建可复现 |
| WP-21 | 独立节点 | Human 验收 | 复现方法、差异、三状态分离 |

**[P] 协调者与审查者分离：** Codex 执行的 WP（03/05/13/15/16b）审查者分别为 Antigravity / MiniMax /
MiniMax / Antigravity / Antigravity —— **不得由 Codex 自审**。
**[P]** ChatGPT **不**承担代码审查，只做战略复核与综合裁决。

---

## 7. 冲突与返工风险登记

| ID | 风险 | 涉及 WP | 等级 | 缓解 |
| --- | --- | --- | --- | --- |
| R-01 | **Token 取值返工**（若 Human 后续提供新 Token） | WP-01 → 全部 | 高 | 组件只引用语义别名；命名/取值分离 |
| R-02 | **契约变更引发全线返工** | WP-13 → 全部 | 高 | 只增不改；变更请求单一入口；与 WF5 未冻结解耦 |
| R-03 | **双份状态** | WP-06/07/08/12/17 | 高 | 单一 Store；架构测试断言 |
| R-04 | **跨页组件双写** | WP-06/12/16b/17 | 高 | `features/shared/` 单一 owner（Codex） |
| R-05 | **DSH 门禁中途变化** | WP-09 | 高 | 先由 MiniMax 出只读基线；DSH 获准后只复核不重写 |
| R-06 | **`D-TS-01` 改判** | WP-16/20 | 中高 | HostBridge 收敛差异到单一包；前端零改动 |
| R-07 | **误用随包 CSS**（6 项尺寸漂移） | WP-01 → 全部 | 高 | R8 禁止直接 import；生成脚本产出唯一 CSS |
| R-08 | **`Resume` 6 态漏 §已归档§** | WP-05/07 | 中 | WP-13 契约补键并标注工程扩展 |
| R-09 | **`Workflow Builder` 预期落空** | — | 中 | **本轮已从 WP 表移除**，转 D07 §7.3 裁决项 |
| R-10 | **`STOP_UNKNOWN` 被渲染成"已停止"** | WP-08/12/20 | 高 | 断言机械化；WP-20 仅在核验后置位 |
| R-11 | **`Agent Reported` 呈绿色** | WP-05/12 | 高 | 防绿色断言 + tier 语义单一实现 |
| R-12 | **额度被估算或显示 0** | WP-09/14 | 高 | 额度数值位为空断言；Mock 不提供估算值 |
| R-13 | **算力双池被拼凑成单一进度条** | WP-09 | 中 | 双币种断言 |
| R-14 | **Constellation 退化为星空/星云** | WP-16b | 中 | bannedMotifs 自动检测 + `planet-orbit` 禁用 |
| R-15 | **`Ctrl+N` 语境分支错绑** | WP-02 | 中 | 双表面各自断言 |

---

## 8. 建议的首批编码任务

**[P]** 若 Human 批准启动 E1 编码，建议首批发 **3 个包**（首版为 4 个，因 `Workflow Builder` 已移出、
`Constellation` 拆为 WP-16b 而非独立首发）：

| 顺序 | WP | 执行 | 理由 |
| ---: | --- | --- | --- |
| 1 | **WP-13** Workbench Contract | Codex | 全局瓶颈，必须最先；且本包同时**补齐 `archived` 键** |
| 2 | **WP-01** Token 注入层 | MiniMax | 无上游依赖；且必须早于任何 UI 包；含随包 CSS 对账 |
| 3 | **WP-16** HostBridge 抽象 | Antigravity | 无上游依赖；显著降低 `D-TS-01` 裁决后的返工面 |

**[P]** 首批**不**包含 WP-09（DSH 门禁未清）；**首批不**含任何远端写入。

---

## 9. D06 结论

1. **[P]** 交付 **21 个工作包**，覆盖设计权威的 **17 页位 / 20 原型视图** + 桌面集成 + 验收，
   每包含任务书要求的 10 项要素。
2. **[V]** 实施顺序**对齐规范 §11.2 的 5 步 P0 推荐顺序**；批次 B0–B4 并行度 3/5/4/7/2。
3. **[P]** **目录所有权矩阵**给出 14 条路径的唯一 owner，从结构上消除多 Agent 同改公共组件与共享契约的风险。
4. **[V]** DSH 的 WP 标 **CONDITIONAL** 并给出不绕门禁的备援路径。
5. **[P]** 登记 **15 项**跨 WP 冲突与返工风险；给出 21 项独立审查安排（审查者 ≠ 执行者）。
6. **[V]** **`Workflow Builder` 已从工作包表移除** —— 设计权威无此界面，转为待裁决项（D07 §7.3）。

| DB-02 维度 | 值 |
| --- | --- |
| execution | succeeded（派工设计完成；**实际派工与编码属 E1，需单独授权**） |
| review | pending |
| acceptance | pending |

