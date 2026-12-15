# D02 · PAGE-INTERACTION-INVENTORY

**Task ID:** LIBRAVION-ENG-E0-002
**执行者：** MiniMax · Attempt 1 · 2026-12-13
**授权级别：** 限定 R2
**DB-02 状态：** execution = succeeded · review = pending · acceptance = pending

---

## 0. 口径与本版说明

**[V]** 本版以 `specs/libravion-desktop-unified-spec-v0.2.md`（v0.2 Complete，46,966 字节）为**唯一权威来源**，
所有页位名称、布局尺寸、交互规则、状态枚举、快捷键均取自规范原文；无一处为推断。

**[V] 相对首版的关键更正：**
1. 首版把 Pages 01–11 当作 v0.2 Control Center 的组成页，**错误**。它们是 **v0.1 的 11 个页位**，
   v0.2 **完整保留**、按需切入（规范 §6 标题即「专业控制中心页面规格（v0.1 完整保留 · Pages 01–11）」）。
2. 首版自拟的页位名（WS-B 会话中心、WS-D 挂载资源、WS-F 项目内工作流等）**全部作废**，
   改为规范 `5/`6 的真实名称。
3. 首版遗漏的页位：**Decision Center**、**Activity & Logs**、**Compute Center**、**Storage Center**。
4. **`Workflow Builder` 在 v0.2 设计权威中不存在**（见 §7）。

---

## 1. 三层渐进式复杂度模型（规范 §2.1）

| 层 | 界面入口 | 典型场景 | 前置条件 |
| --- | --- | --- | --- |
| **Layer 1 · 默认日常层** | `Workspace`（Page A / B / D） | 问答、读文档、写稿、跑脚本、调研、外部咨询 | **无**（免建项目、免绑 GitHub、免多 Agent 编排） |
| **Layer 2 · 通用组织层** | `Session Library` 与 `Project Workspace`（Page C / E） | 跨会话检索、历史接续、按项目归集资料/任务/交付物 | 可选关联项目与任意异构资源 |
| **Layer 3 · 专业治理层** | `Control Center`（Pages 01–11） | 单协调者 1/1 Failover、全 9 态任务契约、证据哈希校验、算力与审计日志 | 通过 §Workspace ｜ Control Center§ 或 `Ctrl+Shift+M` 按需切入 |

**[V]** 规范硬性要求：两个界面层共享同一底层数据与适配器底座，**绝不建设两套割裂系统**；
切换时必须保持所有已打开会话标签页与运行中终端 PTY 句柄**原样存活**。

---

## 2. 壳层尺寸（规范 §2.2 + Token §layout§，**以 JSON 为权威**）

| 区域 | `Workspace` | `Control Center` |
| --- | --- | --- |
| 顶部一体化标题/工具栏 | **40px**：折叠键、双态切换器、`Ctrl+K` 搜索、待处理与简要算力胶囊、主题/抽屉切换、Windows 11 `─ □ ×` | **40px**：折叠键、`← Workspace` 返回胶囊、`Project Switcher (Ctrl+P)`、`Ctrl+K`、活跃协调者胶囊、`+ New Task`、主题/抽屉切换、`─ □ ×` |
| 标签栏 | **36px** 独立 Agent 会话标签轨（多标签并行 + `+` 新建） | 无（后台保活已打开标签） |
| 左侧可折叠导航栏 | **238px** 展开 / **54px** 折叠：§+ 新建会话§、主页、会话库、最近会话、可选项目列表、底部低打扰 `Control Center` 入口与设置 | **224px** 展开 / **52px** 折叠：4 认知分组（`CONTROL` / `EXECUTION & GOVERNANCE` / `INFRASTRUCTURE` / `TRUST & AUDIT`）+ 底部 `Settings` |
| 主工作区 | `flex: 1`，结构化对话阅读列上限 **780px**，低信息密度 | `flex: 1`（`min-width: 720px`），固定 **48px** 页头，高密度表格/拓扑画布 |
| 右侧可折叠上下文面板 | **332px**（资料 / 附件 / 交付物 / 权限与执行详情） | **340px** 常规 / **400px** 证据与 Explain 态 |
| 底部系统状态栏 | **25px**：`MOCK DATA · v0.2`、当前视图/会话上下文、本地根目录 `D:\Libravion` | **26px**：`MOCK DATA`、GitHub `Metadata-only` 同步态、协调者 `1/1 Active`、本地根目录与运行计数 |

**[V] 响应式断点（Token `layout.breakpoints` + 规范 §2.3）：**

| 逻辑宽度 | 典型场景 | 侧栏默认 | 右面板模式 | 最小窗口 |
| --- | --- | --- | --- | --- |
| `<= 1440px` | `1366×768 @ 100%` 或 `1920×1080 @ 150%` | 折叠为图标轨（Hover Tooltip） | `360px` Overlay 浮层抽屉 | `1120 × 680` |
| `1441–1679px` | `1920×1080 @ 125%` | 展开 | `360px` Overlay 浮层抽屉 | `1120 × 680` |
| `>= 1680px` | `1920×1080 @ 100%` 或 `2560×1440 @ 125%` | 展开 | Docked Push 停靠（340px，无选中则关闭） | `1120 × 680` |

**[V] DPI（Token `layout.dpiScaling`）：** 支持 `100% / 125% / 150% / 175% / 200%`；
单位策略「使用逻辑 CSS/DIP px，**不得**把窗口高度锁到 720 逻辑 px 以上」；
细线规则「1 逻辑 px 边框；**低于 28 物理 px 时切换到 optical-16 / optical-24 SVG 标识**」。

**[V] 断点默认值：** Token `$metadata.defaultTheme = "dark"` —— **默认深色主题**。

---

## 3. 全量页面清单（17 页位 / 20 原型视图）

| 页位 | 名称 | 规范位置 | 原型视图 id | 画板 PNG（`screens/`） |
| --- | --- | --- | --- | --- |
| **A** | Workspace（默认日常首页） | `p.04/05` | `ws-home` | `part1_rev02_core/03_page_a_workspace_dark.png`、`04_page_a_workspace_light.png` |
| **B** | New Session & Saved Presets（**模态向导**） | `p.06/16` | — （模态，非独立视图） | `part1_rev02_core/05_page_b_new_session.png`、`part2_rev02_light/05b_...png` |
| **C** | Session Library | `p.07/17` | `ws-library` | `part1_rev02_core/06_page_c_session_library.png`、`part2_rev02_light/06b_...png` |
| **D1** | Active Session · Structured Chat | `p.08` | `ws-chat` | `part1_rev02_core/07_page_d1_active_structured_chat.png` |
| **D2** | Active Session · Terminal（Native Cloud CLI） | `p.09/18` | `ws-term` | `part1_rev02_core/08_page_d2_...png`、`part2_rev02_light/08b_...png` |
| **D3** | Active Session · External Session | `p.10/19` | `ws-ext` | `part1_rev02_core/09_page_d3_...png`、`part2_rev02_light/09b_...png` |
| **D4** | Active Session · Structured Chat（抽屉折叠） | `p.11` | `ws-chat` | `part1_rev02_core/10_page_d4_active_chat_light_collapsed.png` |
| **E1** | Project Workspace（非研发：Q4 行业研究与汇报） | `p.12` | `ws-proj-research` | `part1_rev02_core/11_page_e1_project_research_dark.png` |
| **E2** | Project Workspace（研发：`libravion-core`） | `p.13` | `ws-proj-core` | `part1_rev02_core/12_page_e2_project_engineering_light.png` |
| **F** | Workspace ↔ Control Center 切换与共享底座（**说明页**） | `p.14` | — （说明页，非视图） | `part1_rev02_core/13_page_f_mode_switch_shared_fabric.png` |
| **01** | Command Center（CC 入口，**非默认落地页**） | `p.22/35` | `cc-command` | `part3_v01_overview_and_dark/03_...png`、`part4_v01_light_and_specs/16_...png` |
| **02** | Project Workspace（工程治理视图） | `p.23/36` | `cc-project` | `part3_.../04_...png`、`part4_.../17_...png` |
| **03** | Task Center | `p.24/37` | `cc-task` | `part3_.../05_...png`、`part4_.../18_...png` |
| **04** | Decision Center | `p.25/38` | `cc-decision` | `part3_.../06_...png`、`part4_.../19_...png` |
| **05a** | Constellation · Organization | `p.26/39` | `cc-constellation` | `part3_.../07_...png`、`part4_.../20_...png` |
| **05b** | Constellation · Task Flow | `p.27/40` | `cc-constellation-taskflow` | `part3_.../08_...png`、`part4_.../21_...png` |
| **05c** | Constellation · Resource & Failover | `p.28/41` | `cc-constellation-failover` | `part3_.../09_...png`、`part4_.../22_...png` |
| **06** | Agent Center | `p.29/42` | `cc-agent` | `part3_.../10_...png`、`part4_.../23_...png` |
| **07** | Compute Center | `p.30/43` | `cc-compute` | `part3_.../11_...png` | 
| **08** | Storage Center | `p.31/44` | `cc-storage` | `part3_.../12_...png` |
| **09** | Evidence Center | `p.32/45` | `cc-evidence` | `part3_.../13_...png` |
| **10** | Activity & Logs | `p.33/46` | `cc-logs` | `part3_.../14_...png` |
| **11** | Settings | `p.34/47` | `cc-settings` | `part3_.../15_...png`、`part4_.../28_...png` |

**[D] 数量口径（本版更正）：**
- **规范页位标识 = 17 个**：v0.2 的 **A / B / C / D / E / F**（6 个）+ v0.1 的 **01–11**（11 个）；
- **原型视图 = 20 个**：Workspace **7**（A、C、D1/D4 合用 ws-chat、D2、D3、E1、E2）+ Control Center **13**
  （11 页 + Constellation 拆 3 视图多出 2）；
- **PDF 页 = 52**：1 封面 + 14（v0.2 core）+ 4（v0.2 浅色补齐）+ 33（v0.1 全量）= 52 ✔；
- **PNG 画板 = 52**，与 PDF 页一一对应 ✔。
- **[V] Page B 是模态向导、Page F 是说明页，二者不占独立原型视图。**

**[P] 路由命名（工程提案）** 采用 `[surface]/[page]`：

| 路由 | 页位 | 路由 | 页位 |
| --- | --- | --- | --- |
| `/workspace` | A | `/control-center` | 01 |
| `/workspace/new-session`（模态） | B | `/control-center/projects` | 02 |
| `/workspace/sessions` | C | `/control-center/tasks` | 03 |
| `/workspace/sessions/:id` | D1–D4 | `/control-center/decisions` | 04 |
| `/workspace/projects/:id` | E1/E2 | `/control-center/constellation` | 05a/b/c |
| `/workspace/projects/:id/resources` | E 内资源 | `/control-center/agents` | 06 |
| — | F（说明页，非路由） | `/control-center/compute` | 07 |
| | | `/control-center/storage` | 08 |
| | | `/control-center/evidence` | 09 |
| | | `/control-center/activity` | 10 |
| | | `/control-center/settings` | 11 |

---

## 4. 逐页登记（规范 §5 / §6 原文要点）

### WS-A · Workspace（默认日常首页）

- **规范**：`p.04` Dark / `p.05` Light；居中直启输入卡支持选 Agent/环境后秒开独立标签；
  附 4 组常用预设、最近会话（**含未关联项目的独立会话**）、可选通用项目卡片、全局搜索（`Ctrl+K`）、
  精简待处理事项与简要算力状态；**默认隐藏重型工程监控面板**。
- **主题**：Dark / Light 双画板（`03_/04_` PNG）。
- **数据**：`agents`、`environments`、`presets`、`recentSessions`、`projects`、`pendingItems`、`computeSummary`。
- **验收**：**首次启动默认进入 Workspace，不创建项目、不绑定 GitHub 即可直接发起会话**（规范 §11.3 第 3 条）。

### WS-B · New Session & Saved Presets（模态向导）

- **规范**：左侧常驻「常用会话预设」（**仅保存 Agent、环境、交互形式与模型偏好，不锁定特定项目**）；
  顶部切换「新建独立会话 / 接续已有会话」；右侧 **4 步**极简选择
  （Agent → 可用运行环境 → 按需模型配置与交互形式 → 可选项目与工作资源）；支持「保存为常用预设」。
- **尺寸**：模态 **920px** 宽双栏向导（Token `component.modal.widths` 标准为 440/580/760，本页为特例）。
- **验收**：预设**不得**锁定项目；保存预设**只**存 4 类偏好。

### WS-C · Session Library

- **规范**：统一检索本地可发现 CLI 记录、云端/本地协议会话与外部关联会话；
  支持环境（§Local / Native Cloud / Remote / 外部会话§）、模式（`Chat / Terminal / External`）、关键词、项目与归档筛选；
  顶栏图例与操作列**严格区分 6 态**；右侧抽屉展示恢复句柄与脱敏输出摘录。
- **6 态（规范 §4.3 + Token §sessionTaxonomy.resumeCapabilities§）**：
  可恢复执行 / 可继续对话 / 仅读历史 / **不支持接续（虚线）** / 外部打开 / 已归档。
- **[D] Token 缺 `archived` 键**（见 D01 §5.2），工程侧补齐。
- **验收**：§不支持接续§ **严禁伪造「继续」按钮**（规范 §4.3）。

### WS-D1 / D4 · Active Session · Structured Chat

- **规范**：居中 **780px** 阅读列；页头能力条（协议 + 环境 + **能力驱动的模型选择器** + §关闭 / 停止§）；
  附件与交付物卡片（**显式区分 `Reported` 与采纳动作**）；**底部锁死 Agent 提示**。
- **D1**（`p.08` Dark）含 **3 向关闭弹窗**；**D4**（`p.11` Light）右侧抽屉折叠态。
- **不变量 #14**：发送区**禁止** per-message Agent 切换器。
- **不变量 #16**：模型切换严格按厂商能力声明，不支持时显示**锁图标与锁定原因**。

### WS-D2 · Active Session · Terminal（Native Cloud CLI）

- **规范**：以 `DeepSeek Harness · Native Cloud` 验证 §CLI ≠ 本地§；
  **顶部蓝色横幅声明不读写 `D:\Libravion`**；内置 §发送 Ctrl+C§、§复制脱敏日志§；**禁用 macOS 三色圆点**；
  右侧面板清晰区分 **3 类终止动作**。
- **浅色主题**（`p.18`）：外壳/标签栏/提示条/抽屉/状态栏用 Light Token，**PTY 区域保留深色 inkwell `#080C15` + `#334155` 边框**。
- **验收**：终端运行云端/远端容器时**必须显式提示非本地**，内部**无** macOS 三色圆点。

### WS-D3 · Active Session · External Session

- **规范**：以 `ChatGPT` 外部战略顾问呈现「**按需顾问 · 非审批节点**」；只读 URL 引用；
  左侧「最近外发上下文（已脱敏 · §0 凭据泄漏§）」；右侧「手动回填的关键结论（可检索）」；
  底部**虚线**生命周期说明（§外部额度：Unknown§）。
- **不变量 #07**：ChatGPT **绝不接入必经审批状态机**；Token `defaults.chatgptMandatoryApprovalGate = false`。
- **验收**：外发上下文中**所有凭据字段均为 `[REDACTED]`**。

### WS-E1 / E2 · Project Workspace（通用项目容器）

- **规范**：**单一通用项目容器**。E1 以 §Q4 行业研究与汇报§（挂载本地目录 + 云盘，**无 GitHub**）证明
  **同一套布局无需任何行业专属模板**；E2 以 `libravion-core`（GitHub `Metadata-only` + 云端临时工作区 +
  **虚线未验证远端容器**）证明研发同构。
- **内容**：聚合多 Agent 会话、可选资源、轻量任务、交付物（**3 阶验收徽标**）与核心资料。
- **不变量 #13**：禁止按论文/生图/视频/办公拆分独立工作台。

### WS-F · Workspace ↔ Control Center 切换与共享底座

- **规范**：**4 种无损切换入口**——① 顶栏双态切换器或 `Ctrl+Shift+M`、② 左栏底部常驻入口、
  ③ **上下文精准下钻**（§待处理 → Decision§、§算力状态 → Compute§、§项目治理 → 携带 project_id§）、
  ④ `Control Center` 顶栏固定 `← Workspace` 一键返回；附单一共享底座数据流图。

### CC-01 · Command Center

- **规范**：`Control Center` 入口首页（**不再是软件首次默认落地页**）；采用 **Action-First Triage**：
  阻塞告警条、**4 格态势条**、待 Human 处理队列、活跃项目表、运行中任务、协调者与 Agent 可用矩阵、
  算力概览与最近活动流；**不放大型装饰图表或聊天框**。

### CC-02 · Project Workspace（工程治理视图）

- **规范**：围绕**单一 GitHub 仓库**呈现 `Overview / Tasks / GitHub / Decisions / Evidence / Role Config` 子 Tab；
  关联 Issue / Branch / Commit / PR、里程碑、ADR 与项目专属协调者 `1/1` 互斥配置。
- **[V] 与 WS-E 读写同一项目记录。**

### CC-03 · Task Center

- **规范**：支持完整 **9 种任务状态**；**硬性拆分 §Receipt（Agent 回执）§ 与 §Verification（验证/验收态）§ 两列**；
  右侧 Detail 含依赖关系、指令与授权边界、执行环境与回执历史。

### CC-04 · Decision Center

- **规范**：左列待决/历史清单、中栏主裁决卡（方案对比表、直连 `EVD-*`/SHA 实证清单、授权范围）；
  底部 **7 项标准操作**：§Approve / Reject / Request Evidence / Request Alternatives / Explain / Defer /
  Export for Consultation§；右侧提供通俗分层 `Explain` 视图与**脱敏外部咨询导出预览**。
- **[V] 任务书候选中的「Approval Center」在本设计中对应 `Decision Center`，且能力更宽（7 项操作）。**

### CC-05a/b/c · Constellation（三视图正交拓扑）

- **规范**：**严禁星空、星云、行星轨道或游戏发光**；**每条动态连线绑定真实/模拟事件 ID**。
  - **05a Organization**：Human 顶层、ChatGPT **旁侧虚线**、Codex 主 / Antigravity 备、
    MiniMax & DeepSeek **水平等高同级**、GitHub 底座。
  - **05b Task Flow**：DAG 依赖 / 分派 / 回执 / 校验 / 决策门禁。
  - **05c Resource & Failover**：重点呈现 `Codex → Antigravity` 交接态与右侧 `Confirm Handover` 确认流。
- **快捷键**：§1§ / §2§ / §3§ 切三模式，§0§ 视口重置。

### CC-06 · Agent Center

- **规范**：硬性拆分 **`Agents / Models / Accounts / Runtimes / Role Bindings` 五类独立实体 Tab**；
  禁止扁平化或将角色永久绑定厂商名。

### CC-07 · Compute Center

- **规范**：按计量类型分区——**消费者订阅池**（无官方接口时显式 `Unavailable / Unknown` 虚线）与
  **API 余额/并发池**（保持各自原币种 `USD / CNY`，**不强行拼凑单一假进度条**）；附调度策略与非越权分配建议。

### CC-08 · Storage Center

- **规范**：顶部本地根目录配置（默认 `D:\Libravion`，含 `repos / cache / evidence / exports / config` 子目录）；
  **6 类存储分层卡片**（GitHub 远程事实、云端临时 TTL 工作区、本地研发目录、缓存、证据归档、可选云盘备份）；
  项目映射表默认标注 §Metadata-only（0 MB 仓库副本）§ 与安全克隆/移除。

### CC-09 · Evidence Center

- **规范**：顶部 **3 阶验收漏斗筛选**，涵盖 Commit / PR / Test Result / Build Artifact / SHA-256 /
  Agent Receipt / Review Report / Human Acceptance Record / Blocker；
  右侧展示**期望 vs 实测哈希比对**与验收闸门锁。

### CC-10 · Activity & Logs

- **规范**：统一审计时间线，支持**交接与异常快捷筛选**；右侧结构化 JSON Payload **默认脱敏**
  （`[REDACTED]` 与 `wincred://...` 安全引用句柄）；支持复制脱敏日志。

### CC-11 · Settings

- **规范**：**10 项二级导航**：§General / Appearance / Language / GitHub Integration / Agent Providers /
  Local Storage / Permissions / Billing Policy / Notification / About§。
- **[V] `Agent Providers` 仅保存外部会话状态、OAuth/Device Flow 引用、环境变量名（`env:*`）或
  Windows Credential Manager (DPAPI) 句柄，**绝不集中落盘明文密钥**。
- **快捷键**：`Ctrl+,` 打开。

---

## 5. 跨页面状态契约（Token 权威值）

### 5.1 九态任务契约（Token `statusMapping.task`，含 glyph 与 borderStyle）

| 状态 | semantic | glyph | border | 规范说明 |
| --- | --- | --- | --- | --- |
| `Draft` | neutral | circle-outline | solid | 未锁定输入或未提交授权 |
| `Ready` | neutral | circle-dot | solid | 输入/依赖/授权齐备，可认领 |
| `Running` | running | spinner-arc | solid | 活跃执行实例 |
| `Waiting Approval` | warning | pause-gate | solid | 保持原所有权与底层事实 |
| `Blocked` | danger | slash-octagon | solid | 保留底层 `Execution` 事实与阻断原因 |
| `Review` | **warning** | eye-frame | solid | **严禁绿色**；标 `Agent Reported: PASS` |
| `Completed` | success | check-square | solid | 须 `Human Accepted` 或策略豁免的已验证闸门 |
| `Failed` | danger | cross-square | solid | 保留失败证据与接管人 |
| `Unknown` | unknown | question-dashed | **dashed** | 缺省回退 |

**[V] 关键：** `Review` 的 semantic 是 **warning**，`Completed` 才是 **success**。
这是 `Completed` 唯一允许绿色路径的机器可读依据。

### 5.2 三阶验证（Token `statusMapping.verification`）

| 级别 | semantic | tier | countsAsAccepted | borderStyle |
| --- | --- | ---: | :-: | --- |
| `Blocked / Mismatch` | danger | **-1** | false | — |
| `Unverified` | unknown | **0** | false | **dashed** |
| `Agent Reported` | reported | 1 | false | — |
| `Evidence Verified` | verified | 2 | false | — |
| `Human Accepted` | success | 3 | **true** | — |

**[V]** `Completed` 的判定必须是 **tier 3 且 countsAsAccepted = true**；tier 1（Agent Reported）
**绝不**计入已验收。这是「Agent Reported ≠ Verified ≠ Accepted」不变量 #02 的可执行定义。

### 5.3 三正交维度（WF5 共享契约 §0.3.0-draft）

| 维度 | 枚举 |
| --- | --- |
| `Execution` | `NOT_STARTED` · `RUNNING` · `SUCCEEDED` · `FAILED` · `CANCELLED` · `UNKNOWN` |
| `Stop Observation` | `NOT_REQUESTED` · `CANCEL_REQUESTED` · `STOP_CONFIRMED` · `STOP_UNKNOWN` |
| `Ownership` | `UNCLAIMED` · `HELD` · `RELEASE_PENDING` · `RELEASED` |

### 5.4 会话分类（Token `sessionTaxonomy`）

- **表面模式 3 种**：`structured-chat`（协议对话）、`terminal`（原生 CLI，**不蕴含 Local 执行**）、
  `external-session`（外部会话）。
- **执行环境 5 种**：`local`、`native-cloud`、`remote-runtime`、`external-hosted`、
  `unverified`（**Unavailable / Unknown / Pending**，**虚线**）。
- **接续能力 6 态**：见 `WS-C`。
- **终止动作 5 种**（Token `terminationActions` 含 `killsExecution` 与 `appliesTo`）：

| 动作 | 终止后台 | 适用环境 |
| --- | :-: | --- |
| 仅关闭标签页 | **否** | 全部 4 种 |
| 分离终端（后台保持） | **否** | local / native-cloud / remote-runtime |
| 停止本地执行 | **是** | 仅 local |
| 取消云端 / 远端任务 | **是** | native-cloud / remote-runtime |
| 取消外部关联 | **否** | external-hosted |

### 5.5 协调者状态（Token `statusMapping.coordinator`）

`Active`（**semantic = brand.violet**，`maxPerProject = 1`）、`Standby`（neutral）、
`Degraded / Low Quota`（warning）、`Failover Pending`（warning + `requiresConfirmation`）、
`Handed Off`（neutral）、`Unavailable`（unknown + dashed）。
**[V]** 品牌紫出现在协调者标识上 —— 与不变量 #01「品牌紫仅限 Coordinator 标识与交接边」完全一致。

### 5.6 默认值（Token `defaults`）

| 键 | 值 | 对应不变量 |
| --- | --- | --- |
| `localWorkspaceRoot` | `D:\Libravion` | #09 |
| `cloneOnAddProject` | **false** | #09（默认 Metadata-only） |
| `singleActiveCoordinatorPerProject` | **true** | #04（Mutex = 1） |
| `chatgptMandatoryApprovalGate` | **false** | #07（外部顾问非阻断） |
| `plaintextCredentialVault` | **false** | #10（零明文凭据） |

---

## 6. 快捷键（规范 §2.3）

| 类别 | 快捷键 | 动作 |
| --- | --- | --- |
| 全局 | `Ctrl+Shift+M` | 切换 `Workspace ↔ Control Center` |
| 全局 | `Ctrl+K` | 全局 Command Palette |
| 全局 | `Ctrl+N` | **按语境**：Workspace → New Session；Control Center → New Task |
| 全局 | `Ctrl+P` | Control Center 内切换项目 |
| 全局 | `[` / `]` | 折叠左 / 右面板 |
| 全局 | `Ctrl+,` | 打开 Settings |
| 全局 | `Esc` | 关闭弹窗 / 抽屉 |
| 视图内 | `Alt+1`–`Alt+9` / `Alt+0` | 跳转 Control Center Page 01–10 |
| 视图内 | `J` / `K` / `Enter` | 操作表格行 |
| 视图内 | §1§ / §2§ / §3§ / §0§ | Constellation 三模式与视口重置 |
| 视图内 | `Ctrl+Enter` | 发送结构化对话消息 |

---

## 7. `Workflow Builder` 缺口（须 Human 裁决）

**[V]** 在规范正文、Tokens JSON、原型 HTML（768,671 字节）中检索 `workflow`：
- 规范：唯一命中为产品定位 `Multi-Agent Workflow Infrastructure`；
- Tokens：命中为 `$metadata.revision` 与 `positioning`；
- **原型：命中数 0**；20 个视图无任何 Workflow Builder 界面。

**[D] 结论：** `Workflow Builder` **不在 v0.2 UI 设计权威内**。它出自 ARCH-002 §4.2 与 BP-009 §9.1
（架构层的声明式编排），而 BP-009 自身也承认「P0 仅支持基础契约查看与手动演练」。

**[P] 处置建议（供 Human 裁决）：**
- **选项 A（推荐）**：E1 **不实现** Workflow Builder UI；声明式工作流仅作为 Core 契约与 `Control Center`
  未来扩展登记。理由：设计权威无对应页面，强行实现等于**新设计**，违反「不得擅自重新设计原始资产」。
- **选项 B**：把 Workflow Builder 纳入 E1，但须先由 Human 补一版设计（至少 1 张 1920×1080 画板 + 交互说明），
  并走一次设计变更评审。
- **选项 C**：作为 E1 的**纯 Mock 实验页**（无设计权威），明确标注为「工程实验，非原设计」，风险是
  视觉与原体系不一致。

**该缺口**不阻断 `Layer 1–2`（Workspace）与 `Control Center` 既有 16 个页位的实现。

---

## 8. D02 结论

1. **[V]** 页面清单**全部来自规范原文**，无一处推断。规范页位 **17**（v0.2 的 A–F 六项 + v0.1 的 01–11）、
   原型视图 **20**、PDF **52** 页、PNG **52** 张。
2. **[V]** 首版的 4 处页位误判（把 v0.1 的 01–11 当作 v0.2 组成、自拟页位名、漏 4 个页位、
   误设 Workflow Builder）**已全部更正**。
3. **[V]** 跨页契约全部取得机器可读权威值：9 态的 semantic + glyph + borderStyle、
   三阶验证的 tier 与 `countsAsAccepted`、协调者 6 态、5 项终止动作的 `killsExecution`、
   5 项 defaults 与 5 条不变量的机器可读键。
4. **[V]** 壳层尺寸、3 个断点、DPI 5 档、最小窗口 `1120×680` 全部取得权威值。
5. **[D]** 唯一遗留缺口是 `Workflow Builder`（设计权威中不存在），已给出 A/B/C 三个处置选项与推荐。

| DB-02 维度 | 值 |
| --- | --- |
| execution | succeeded |
| review | pending |
| acceptance | pending |

