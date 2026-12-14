# D02 · 页面与交互清单（Page & Interaction Inventory）

> 任务：`LIBRAVION-ENG-E0-002` · Attempt 2 · 执行者：DeepSeek Harness（DSH）
> 状态：**DSH Attempt 2 重建稿**（MiniMax Attempt 1 对应文件未恢复）
> 输入基线：`c204d52f457cfc73dd2395f5c820ae81cd96f84c`（`main`）
> 设计依据：`libravion-desktop-complete-handoff-v0.2.zip`（SHA-256 `c243d0d5…e5f`，见 [D01](D01-DESIGN-ASSET-VERIFICATION.md)）
> 生成日期：2026-12-13
> DB-02：`execution=succeeded`（静态整理）· `review=pending` · `acceptance=pending`

## 1. 目的与范围

把 v0.2 Complete 设计包中的 **页面、组件、交互与状态** 转成可执行的前端清单，作为 E1 P0 的实现与验收基线。本清单覆盖：

- 双态壳层：`Workspace`（Pages A–F）与 `Control Center`（Pages 01–11）。
- 单标签单 Agent 的会话模型（Structured Chat / Terminal / External Session × Local / Native Cloud / Remote / External Hosted）。
- 6 态接续、5 类生命周期终止动作、10 条治理流程、22 项组件、5 项 v0.2 会话原语、17 条硬性不变量。
- 52 页 PDF 与 52 张 `1920×1080` 画板索引。

本清单**不包含**像素级视觉规格、真实 Provider 协议或代码实现；这些分别在 [D03](D03-DESIGN-SYSTEM-ENGINEERING.md)、[D04](D04-FRONTEND-ARCHITECTURE-PROPOSAL.md) 与后续 E1 任务中处理。

## 2. 信息架构（三层渐进）

| 层级 | 入口 | 典型场景 | 强制前置 |
| --- | --- | --- | --- |
| L1 日常层 | `Workspace` Pages A/B/D | 问答、读文档、写稿、跑脚本、外部咨询 | 无（免建项目、免绑 GitHub、免多 Agent） |
| L2 组织层 | Page C `Session Library`、Page E `Project Workspace` | 跨会话检索、接续、按项目归集资源/任务/交付物 | 无；项目与资源为可选关联 |
| L3 治理层 | `Control Center` Pages 01–11 | 协调者 1/1、9 态任务、三阶验证、证据、算力与审计 | 通过双态切换器或 `Ctrl+Shift+M` 进入 |

**共享底座（唯一事实源）**：`Sessions & Presets`、`Universal Projects`、`Attached Resources`、`Tasks & Deliverables`、`Agents / Models / Accounts / Runtimes / Roles`、`Decisions & Audit Logs`。双态共享同一 Store，禁止双份状态。

## 3. 页面清单

### 3.1 Workspace（v0.2 · Pages A–F）

| 页面 | PDF（Dark/Light） | 目标 | 关键交互 | 关键状态 |
| --- | --- | --- | --- | --- |
| **A · Workspace** | p.04 / p.05 | 默认首页；直启输入卡 + 4 组预设 + 最近会话 + 可选项目卡 + `Ctrl+K` 搜索 + 精简待处理/算力 | 选 Agent/环境 → 秒开独立标签；打开最近会话；进入项目 | 空工作区、加载、离线、无项目 |
| **B · New Session** | p.06 / p.16 | 新建/接续会话模态向导（4 步） | Agent → 环境 → 模型/交互形式 → 项目与资源；保存预设 | 步骤校验、不可用环境禁用、锁定的模型 |
| **C · Session Library** | p.07 / p.17 | 统一检索本地 CLI 记录、云端/本地协议会话、外部关联 | 环境/模式/关键词/项目/归档筛选；抽屉查看恢复句柄 | 6 态（可恢复/可继续/仅读历史/不支持/外部打开/已归档） |
| **D1/D4 · Structured Chat** | p.08 / p.11 | 日常结构化对话；780px 阅读列；附件/交付物 | 发送、停止、3 向关闭弹窗、模型选择（能力驱动） | 空闲/运行/等待/失败；`Agent Reported` ≠ 采纳 |
| **D2 · Terminal** | p.09 / p.18 | 嵌入式原生 CLI / PTY；显式 `CLI ≠ Local` | 发送 Ctrl+C、复制脱敏日志、分离 PTY、停止本地/取消云端 | 非本地警告条、PTY 存活、`STOP_UNKNOWN` |
| **D3 · External Session** | p.10 / p.19 | 外部顾问（如 ChatGPT）只读引用与回填 | 打开外部、脱敏外发、手动回填结论 | 外部额度 `Unknown`；非审批节点 |
| **E · Project Workspace** | p.12 / p.13 | 通用项目容器（研发/非研发同构） | 挂载本地/云盘/GitHub Metadata-only/云工作区；查看任务/交付物/资料 | 无项目、异构资源、项目维度切换 |
| **F · Mode Switch** | p.14 | 双态无损切换与共享底座示意 | 顶栏/左栏/上下文下钻/返回入口 | 标签与 PTY 保活；数据同源 |

### 3.2 Control Center（v0.1 保留 · Pages 01–11）

| 页面 | PDF（Dark/Light） | 目标 | 关键交互 |
| --- | --- | --- | --- |
| **01 Command Center** | p.22 / p.35 | 治理入口：阻塞告警、4 格态势、待办队列、活跃项目、运行任务、Agent/算力矩阵、活动流 | 下钻待办/项目/任务；`Ctrl+N` 新建任务 |
| **02 Project Workspace（治理）** | p.23 / p.36 | 单仓库治理视图：Overview/Tasks/GitHub/Decisions/Evidence/Role Config | Issue/Branch/Commit/PR 关联；协调者 1/1 互斥配置 |
| **03 Task Center** | p.24 / p.37 | 9 态任务；Receipt 与 Verification 双列 | 筛选、批量、详情、依赖、授权边界、回执历史 |
| **04 Decision Center** | p.25 / p.38 | 待决/历史、方案对比、证据清单、7 项标准操作 | Approve/Reject/Request Evidence/Request Alternatives/Explain/Defer/Export |
| **05 Constellation** | p.26–28 / p.39–41 | 05a 组织、05b 任务流 DAG、05c 资源与 Failover | 3 模式切换、节点/边主题、手动 `Codex → Antigravity` 交接确认 |
| **06 Agent Center** | p.29 / p.42 | Agents/Models/Accounts/Runtimes/Role Bindings 五实体 Tab | 增删改、绑定/解绑、能力四维展示 |
| **07 Compute Center** | p.30 / p.43 | 订阅池 + API 余额/并发池，保持原币种 | 刷新、`Unknown/Unavailable`、调度建议 |
| **08 Storage Center** | p.31 / p.44 | 本地根目录、6 类存储、项目映射 | 配置根目录、克隆/移除、空间校验 |
| **09 Evidence Center** | p.32 / p.45 | 三阶验收漏斗与证据清单 | 哈希比对、验收闸门锁、阻塞查看 |
| **10 Activity & Logs** | p.33 / p.46 | 统一审计时间线、交接/异常筛选 | 结构化 Payload、复制脱敏日志 |
| **11 Settings** | p.34 / p.47 | 10 项二级导航 | 主题、语言、GitHub、Providers、存储、权限、计费策略、通知、关于 |

## 4. 会话模型与生命周期

### 4.1 单标签单 Agent

- 一个会话 = 一个独立标签/工作区，创建时锁定 **Agent、运行环境、交互形式**。
- 发送区**禁止** per-message Agent 切换器（不变量 #14）。
- 模型中途切换按厂商协议能力：支持则渲染选择器；不支持则锁定并显示原因（不变量 #16）。

### 4.2 交互形式 × 执行环境

| 形式 | Local | Native Cloud | Remote Runtime | External Hosted |
| --- | --- | --- | --- | --- |
| Structured Chat | 支持 | 支持（默认主力） | 支持（需网关已验证） | 不适用 |
| Terminal | 支持 | 支持（云端容器，显式非本地） | 支持（虚线条） | 不适用 |
| External Session | 支持（唤起客户端） | 支持（跳转网页） | 未知 | 只读引用 + 脱敏回填 |

### 4.3 接续 6 态（Session Library）

`可恢复执行` / `可继续对话` / `仅读历史` / `不支持接续（虚线）` / `外部打开` / `已归档`。UI 必须按真实能力渲染，禁止伪造「继续」按钮。

### 4.4 终止动作（不变量 #17）

| 动作 | 环境 | 是否终止执行 | 确认 |
| --- | --- | --- | --- |
| 仅关闭标签页（Close Tab） | 全部 | 否 | 运行中弹 3 向菜单 |
| 分离终端（Detach PTY） | Terminal | 否 | 单击 + 状态提示 |
| 停止本地执行（Stop Local） | 仅 Local | 是 | 确认（SIGINT → 终止） |
| 取消云端/远端任务 | Cloud/Remote | 是 | 二次确认（不可撤销） |
| 取消外部关联（Unlink） | External | 否 | 轻确认 |

## 5. 画板清单（52 页）

| 分组 | 文件范围（`screens/`） | 数量 |
| --- | --- | ---: |
| Master Cover | `00_master_cover_v0.2.png` | 1 |
| Part I · v0.2 Core | `part1_rev02_core/01_*.png` … `14_lifecycle_roles_handoff_v02.png` | 14 |
| Part II · v0.2 Light | `part2_rev02_light/05b_*.png`、`06b_*.png`、`08b_*.png`、`09b_*.png` | 4 |
| Part III · v0.1 Dark | `part3_v01_overview_and_dark/01_*.png` … `15_page11_settings_dark.png` | 15 |
| Part IV · v0.1 Light & System | `part4_v01_light_and_specs/16_*.png` … `33_p0_scope_and_handoff.png` | 18 |

逐页映射见 Unified Spec §1.2 或 ZIP `manifest.json`；52 张均为 `1920×1080`。

## 6. 组件清单

### 6.1 22 项核心组件（v0.1 保留）

| # | 组件/域 | 关键约束 |
| ---: | --- | --- |
| 1–5 | Foundations（Color/Type/Spacing/Radius/Elevation） | 4px 栅格；12 级字阶；圆角 3/4/6/8/12px；正文 AA ≥ 4.5:1 |
| 6 | Iconography | 16/20px、1.5px 等线、方端；禁机器人/法槌/天秤/AI 大脑/星芒/星空 |
| 7 | Button | 26/32/36px；5 变体 + Loading/Disabled |
| 8–9 | Input & Select | 28/32/36px；Focus/Error/Readonly/Chip |
| 10 | Tabs | Underlined 36 / Segmented 28；2px 蓝激活条 |
| 11 | Table | 表头 32px 吸顶；行高 34/40/48；`J/K` 导航 |
| 12–13 | Badge & Status | 20px 高；图形+文本双编码；未知虚线 |
| 14–16 | Modal/Drawer/Sidebar | 440/580/760（Page B 920）；Drawer 332/340/400 |
| 17–18 | Toast & Tooltip | Toast 340 宽、≤3 堆叠；Tooltip ≤240/300ms |
| 19–22 | Empty/Loading/Error/Disabled | 骨架屏、错误原因码、禁用原因 |

### 6.2 v0.2 新增会话原语

1. Independent Agent Tab Strip（36px，Agent 徽标 + 协议微图标 + 状态点 + 关闭）
2. Dual-Surface Mode Switcher（`Workspace ｜ Control Center`）
3. Surface / Env / Resume Pill Set（协议芯片、4 色环境、6 态接续）
4. 3-Way Close / Termination Popover
5. Embedded PTY Frame（非本地警告条、发送 Ctrl+C、复制脱敏日志）

## 7. 快捷键与响应式

- 全局：`Ctrl+Shift+M` 双态、`Ctrl+K` 命令面板、`Ctrl+N` 新建会话/任务（按视图语境）、`Ctrl+P` 切项目、`[`/`]` 折叠面板、`Ctrl+,` 设置、`Esc` 关闭。
- 视图内：`Alt+1..9/0` 跳 Control Center 页、`J/K/Enter` 表格、`1/2/3/0` 拓扑、`Ctrl+Enter` 发送。
- 断点：`<=1440px` 左栏图标轨 + 右栏 Overlay；`1441–1679px` 左栏展开 + Overlay；`>=1680px` 左栏展开 + Docked Push。最小窗口 `1120×680`。

## 8. 交互验收映射（与 D07 对接）

| 不变量 | 交互验收点 |
| --- | --- |
| #01 品牌色分离 | 紫色仅 `A-02`/Coordinator/交接边 |
| #02 三阶验证 | `Agent Reported` 非绿色；不自动 `Completed` |
| #03 9 态任务 | 9 态齐备、未知回退 |
| #04 协调者 1/1 | 两阶段交接 + Human 确认 + 事件审计 |
| #05 五实体解耦 | 独立 Tab/渲染 |
| #06 节点同级 | MiniMax/DSH 无主辅视觉 |
| #07 外部顾问非阻断 | ChatGPT 不进审批链 |
| #08 不虚构额度 | `Unknown/Unavailable` 虚线 + `MOCK DATA` |
| #09 GitHub-first | 默认 Metadata-only |
| #10 零明文凭据 | `[REDACTED]`、句柄引用 |
| #11 Windows 视觉底线 | `─ □ ×`、几何图标、事件边 |
| #12 默认 Workspace | 首启落地 A 页 |
| #13 零强制前置 | 免项目/免 GitHub 可开会话 |
| #14 单标签单 Agent | 发送区无切换器 |
| #15 `CLI ≠ Local` | 终端非本地警告 |
| #16 模型切换诚实 | 锁定原因可见 |
| #17 终止语义 | 三种终止动作分离 |

## 9. 缺口与待确认项

1. 设计包不含 `.fig/.sketch` 源文件；组件级交互细节以 Spec + 画板 + 原型为准，需实现时逐页走查。
2. 10 条治理流程的异常分支需要 Mock 场景覆盖（见 [D05](D05-MOCK-SCENARIO-REGISTER.md)）。
3. Spec §12 的 8 项开放决策（40px 顶栏、左栏分组顺序、表格密度、Unverified 放行、Constellation P0 形态、浅色终端底色、运行中标签关闭默认、独立会话保留策略）需 Human 拍板后才能锁定验收（见 [D07](D07-ACCEPTANCE-BLOCKER-REGISTER.md)）。
4. 本清单不替代视觉评审；设计还原度由独立设计走查确认。

## 10. DB-02 记录

| 维度 | 状态 | 说明 |
| --- | --- | --- |
| execution | `succeeded` | 静态整理，源自已验证设计输入 |
| review | `pending` | 需独立复核页面/交互映射是否遗漏 |
| acceptance | `pending` | Human 最终验收 |
