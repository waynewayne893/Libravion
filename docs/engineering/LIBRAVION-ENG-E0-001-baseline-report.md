# LIBRAVION-ENG-E0-001

## Engineering Baseline Consolidation

**状态：READY FOR HUMAN REVIEW**  
**所属计划：** Libravion Engineering Master Plan v1.0  
**执行者：** Codex Engineering Brain  
**执行次数：** Attempt 1  
**执行日期：** 2026-12-13  
**原审查权限：** R1，只读  
**执行：** succeeded，限规划与审查  
**独立复核：** pending  
**人工验收：** pending  

> 本文件整理自 LIBRAVION-ENG-E0-001 对话中的工程审查报告。它是一份压缩整理稿，保留核心结论、固定证据、风险、任务与验收条件。对话中的完整原文包含更详细的逐项解释和任务分配。

## 执行摘要

Libravion 具备工程立项和技术决策的研究基础。建议以完整桌面可视化工作台作为 E1 产品目标，由显式 Mock Provider 驱动，核心基础设施并行建设。正式技术选型、分支收敛和编码启动均须另行授权。

关键发现：

1. 完整 v0.2 Complete 设计包本轮未取得，设计还原需要先核验原包。
2. Bridge Integration FIX02 两轮各 115 项测试通过，但独立复核发现三个 P1 阻断问题。
3. Core FIX05 两轮各 102 项测试通过为执行者自测，独立复核和人工验收待完成。
4. WF5 共享契约仍为 `0.3.0-draft / NOT FROZEN`。
5. 既有安全门禁继续有效，Mock 成功不代表真实 Provider 集成成功。

## 1. ENGINEERING-BASELINE-REPORT

### 输入基线

| 分支 | 固定完整 HEAD SHA |
| --- | --- |
| `main` | [c204d52f457cfc73dd2395f5c820ae81cd96f84c](https://github.com/waynewayne893/Libravion/tree/c204d52f457cfc73dd2395f5c820ae81cd96f84c) |
| `docs/libravion-arch-002-blueprint-tech-stack` | [f5b0e04ff2dcc9d79ea1d856b2ac96a92397a890](https://github.com/waynewayne893/Libravion/tree/f5b0e04ff2dcc9d79ea1d856b2ac96a92397a890) |
| `research/libravion-arch-001-r01-codex` | [c000ba120ccb0804d70a4b5b97026ffd79b55777](https://github.com/waynewayne893/Libravion/tree/c000ba120ccb0804d70a4b5b97026ffd79b55777) |
| `research/libravion-reuse-001-orca` | [da1391efde98fd44105bcb7fba97370a28dc6e5d](https://github.com/waynewayne893/Libravion/tree/da1391efde98fd44105bcb7fba97370a28dc6e5d) |

审查时 main 和 ARCH-002 与任务指定基线一致。工作区 `/workspace/ai-workflow` 位于较旧的 `ed637c00109c206803b13dba512c190bf22c820f`，后续工程任务应重新核验工作区。

main 包含工程治理、任务模板、设计索引、品牌及预览资产和研究记录。桌面应用、正式 Provider Adapter 和生产控制层尚未实现。项目许可证尚未指定。

ARCH-002 已包含 Codex 研究分支的四份文档。ARCH-002 与 Orca 分支均与 main 分叉，收敛时需要保留 main 的公开展示内容、两份新增交接记录及各研究来源。此处为文件内容冲突风险，本轮未执行合并模拟。

证据：[AGENTS.md](https://github.com/waynewayne893/Libravion/blob/c204d52f457cfc73dd2395f5c820ae81cd96f84c/AGENTS.md)、[HANDOFF.md](https://github.com/waynewayne893/Libravion/blob/c204d52f457cfc73dd2395f5c820ae81cd96f84c/HANDOFF.md)、[文档索引](https://github.com/waynewayne893/Libravion/blob/c204d52f457cfc73dd2395f5c820ae81cd96f84c/docs/README.md)、[分支比较](https://github.com/waynewayne893/Libravion/compare/c204d52f457cfc73dd2395f5c820ae81cd96f84c...f5b0e04ff2dcc9d79ea1d856b2ac96a92397a890)。

### 治理继承

保留 DB-00-R01 冻结路线、DB-01 分级授权、DB-02 执行与独立复核及人工验收分离、D01–D07 和 DEC-002。G0-001 文档成果已获得限定验收，G0 整体和共享协议仍未完成。

证据：[历史冻结决策](https://github.com/waynewayne893/Libravion/blob/ed637c00109c206803b13dba512c190bf22c820f/README.md#技术选型决策--db-00-r01--r05)、[G0-001 限定验收](https://github.com/waynewayne893/Libravion/pull/4#issuecomment-7417690953)。

## 2. ARCHITECTURE-DECISION-PROPOSAL

以下均为待 Human 裁决的建议。

| 议题 | 建议 | 主要取舍 |
| --- | --- | --- |
| 桌面壳层 | Tauri v2 + Rust Host，Electron 为备选 | 前者有原生宿主优势及双语言构建成本，后者 TypeScript 起步较快但需维护 Chromium 和原生模块 |
| 前端 | React + TypeScript strict + Vite | 组件生态与类型约束，具体版本及依赖待工程验证 |
| Sidecar | 分阶段引入 TypeScript Sidecar | E1 Mock 可独立运行，减少初期构建与联调依赖 |
| 本地存储 | SQLite WAL 作为单宿主候选 | 事务与索引便利，不能单独证明跨主机原子认领；须明确与 DB-00-R01 的关系 |
| 共享契约 | JSON Schema Draft 2020-12 候选 | 类型生成和边界校验需在实际工具链验证 |
| Orca | 选择性机制复用 | 许可、依赖闭包和契约适配均需核验 |

Tauri、WebView2 和 Electron 的性能、Windows 兼容性及隔离能力尚无本项目对照实测。建议使用相同 UI、Mock 数据和 Windows 环境比较启动、资源、安装包与构建成本。

本地 SQLite 不证明全局任务排他。WAL 数据库备份和恢复需要一致性验证。Host 的进程管理或 Job Object 也不能单独证明文件、网络、凭据及远程执行隔离。

ARCH-002 建议复核以下问题：完整 WF5 冻结是否应阻塞纯 UI 工程、UI 运行状态投影、Session 六态命名、Attempt 与 Dispatch ID 基数、ChatGPT 的战略职责，以及实验成果的验收状态。

证据：[技术选型候选](https://github.com/waynewayne893/Libravion/blob/f5b0e04ff2dcc9d79ea1d856b2ac96a92397a890/docs/architecture/tech-stack-selection.md)、[架构蓝图](https://github.com/waynewayne893/Libravion/tree/f5b0e04ff2dcc9d79ea1d856b2ac96a92397a890/docs/architecture)。

## 3. REUSABLE-ASSET-REGISTER

| 资产 | 状态 | 复用方式 |
| --- | --- | --- |
| 品牌资产及公开展示 | 已归档，部分进入 main | 核对版本后复用 |
| v0.2 Complete 设计包 | Human 本地归档，本轮未取得 | 获取授权副本后按哈希和 Manifest 验证 |
| DB-01、DB-02、WF5 契约 | 治理已建立，运行协议未冻结 | 继承身份、授权、证据和状态语义 |
| WF5-Core FIX05 | Mock 原型，执行者自测通过，独立复核待完成 | 借鉴事务、异常处理和回归用例 |
| WF5-Bridge FIX01 | 限定 Mock 独立回归 PASS WITH NOTES | 复用测试、Schema 和边界场景 |
| Bridge Integration FIX02 | 独立审查 REQUEST CHANGES | 保留隔离，整改 F01–F03 后独立复核 |
| M02/M03 | 静态研究与合成数据 | 复用事件、身份、迟到及冲突场景 |
| G0-004 P2 | 设计候选，部分外部文本追踪有限 | 用于协议联合审查 |
| Codex Adapter | 静态研究及有限零推理观测 | 核对版本、认证、审批和运行能力 |
| Orca | 固定版本静态研究 | 选择性研究进程、传输、会话和 Journal 机制 |
| DSH Pilot | 静态研究与历史受控实验 | 继承审批与宿主限制 |
| Grok Build | 有限本地复现，完整工程验收受阻 | 复用预算与权限风险教训 |

Core FIX05 为 [57e070cac766a24ba446337b7a143b416c5493cf](https://github.com/waynewayne893/Libravion/tree/57e070cac766a24ba446337b7a143b416c5493cf)。两轮原始日志均记录 102 项通过，回执明确 `review=pending`、`acceptance=pending`。内存未决证据不能覆盖进程崩溃前持久化缺口。

Bridge FIX02 为 [b8dbdf258557c71550dcb134600471b98c91dd7a](https://github.com/waynewayne893/Libravion/tree/b8dbdf258557c71550dcb134600471b98c91dd7a)。[AGY-003 独立审查](https://github.com/waynewayne893/Libravion/blob/ff7b5acbab0dd1af17084ab48eab2997fbc1b578/evidence/wf5-bridge/b2-001/integration-agy-003/D01-independent-fix02-review-decision.md)记录 F01 释放证据真实性、F02 重开后的授权状态、F03 运行事实与未启动判定三个 P1 阻断问题，完整 TypeScript 类型检查未完成。

Orca 上游固定为 [stablyai/orca@793dd75aa78902f328be633ec0dff17550b74cb3](https://github.com/stablyai/orca/tree/793dd75aa78902f328be633ec0dff17550b74cb3)。主许可证为 MIT，ACP 生成物标注 Apache-2.0，部分资产涉及 LGPL。进程包声明 private，不能假定可直接安装。直接导入代码前须完成依赖、许可证、维护和安全核查。

## 4. E1-IMPLEMENTATION-PLAN

### 设计输入

[设计索引](https://github.com/waynewayne893/Libravion/blob/c204d52f457cfc73dd2395f5c820ae81cd96f84c/docs/design/README.md)指定 `libravion-desktop-complete-handoff-v0.2.zip`，预期 SHA-256 为 `c243d0d5ab2335f5e765f2c7f9887f5b7da172f09bbad2e6ca1597cc377b2e5f`。

Unified Specification、Tokens JSON/CSS、HTML 原型、52 页 PDF、52 张画板和 Manifest 均未在本轮取得。不得根据公开局部截图重建完整设计规范。

### 产品范围

| 模块 | E1 建议范围 |
| --- | --- |
| App Shell | 桌面窗口、导航、Workspace 和 Control Center 切换及状态保留 |
| Design System | 依据原包实现 Tokens、深浅主题、组件及状态样式 |
| Workspace / Session | 独立会话、标签、草稿、项目归属及生命周期 |
| Project Manager | 通用项目、异构资源及 GitHub 元数据关联 |
| Control Center | 治理、决策、任务、证据和审计视图 |
| Agent / Resource | Agent、模型、账户、运行时、角色和未知额度 |
| Tasks / Approvals / Evidence | 模拟执行、审批、复核、人工验收与证据追踪 |
| Constellation | 角色拓扑、来源明确的事件及模拟交接 |
| Workflow Builder | 图形编辑、依赖校验及模拟运行 |
| Settings | 主题、工作区偏好和未接入能力提示 |

批次建议为设计核验与契约、基础壳层与组件、Workspace 与项目、治理与资源、Constellation 与 Workflow、桌面集成及独立验收。相关模块可依据共享接口并行。

验收包括深浅主题和 Windows DPI 检查、双态切换保留上下文、独立会话可用、任务与审批证据流贯通、未知状态诚实展示、明确标记 Mock、类型检查与关键交互回归、固定候选独立复核和 Human 验收。真实模型、工程写入和云端持续运行各有单独准入。

## 5. PARALLEL-DEVELOPMENT-DEPENDENCY-MAP

本计划使用 ENG-UI 与 ENG-Core 区分历史 WF5-Core / Bridge 的轨道名称。

| 轨道 | 负责范围 |
| --- | --- |
| Track A · ENG-UI | 产品界面、设计系统、组件、视图状态和桌面体验 |
| Track B · ENG-Core | 共享契约、Mock、证据、持久化、Host、治理和 Adapter |

UI 通过 Workbench Provider 使用共享数据，不直接访问数据库、凭据、进程或真实 Provider。Mock Provider 提供会话、项目、Agent、资源、任务、审批、证据、拓扑、工作流及设置接口，标注 `dataSource=mock`。

最小场景应覆盖空工作区、多项目多会话、审批等待和拒绝、执行成功待复核、复核失败、人工验收、未知额度、取消待停止、协调者交接、迟到及重复事件、离线和检查点缺失。

必须分别记录 DB-02 执行、独立复核、人工验收、运行执行、停止观察和所有权。能力记录 Support、Evidence、Availability、Admission 四维。取消受理不表示停止确认，未知停止保持原占用。Core 决定全局认领和释放，Bridge 仅验证并投影。

### 工程任务建议

所有编号为规划标识，正式任务应按仓库规则关联 GitHub Issue 和固定输入。

| 任务 | 建议执行节点 | 候选修改范围 | 前置与验收 |
| --- | --- | --- | --- |
| E0-002 设计原包核验 | Codex、Human | 只读原包与索引 | 授权副本，ZIP、Manifest 与规范版本一致 |
| E0-003 历史门禁核查 | Codex | 只读配置与证据 | 确认自动审查触发、费用及工程执行边界 |
| E0-004 架构与分支收敛 | Codex | `docs/architecture/`、`docs/research/`、索引及交接 | Human 决策及写入授权，保留研究来源 |
| E0-005 独立基线审计 | Antigravity 或合格独立节点 | 固定候选与审计记录 | E0-004，独立复核证据和风险 |
| E1-B01 Workbench Contract | Codex | `packages/contracts/workbench/` | 授权后完成 Schema、版本和状态映射审查 |
| E1-B02 Mock Provider | Antigravity 或 MiniMax | `packages/adapters/mock/`、fixtures | B01，场景可复现且无真实副作用 |
| E1-A01 Desktop Scaffold | Codex | `apps/desktop/` 与必要工程配置 | 技术决策及编码授权，干净环境构建 |
| E1-A02 Design System | MiniMax | `packages/design-tokens/`、`packages/ui/` | 设计原包及 A01，Token 与组件回归通过 |
| E1-A03 App Shell | Antigravity | 桌面 shell | A01、A02、B01，导航及双态状态保留 |
| E1-A04/A05 Workspace、Session | MiniMax、Codex 或合格节点 | 对应 feature 目录 | Mock 接口可用，独立会话及生命周期通过 |
| E1-A06 Project | DSH 准入后或其他合格节点 | 项目 feature | B02 与安全准入，资源关联可用 |
| E1-A07–A09 Control、Agent、治理 | Antigravity、MiniMax、Codex | 对应 feature 目录 | 共享状态一致，能力和证据语义正确 |
| E1-A10/A11 Constellation、Workflow | 合格主力节点 | 对应 feature 目录 | 可追溯模拟事件，图形编辑及校验通过 |
| E1-A12 Settings | MiniMax 或已准入 DSH | 设置 feature | 无真实凭据副作用 |
| E1-A13/A14 集成和独立验收 | Antigravity 集成，独立节点复核 | 集成入口及测试 | 固定候选构建、视觉与交互验证、Human 验收 |
| E1-B03 Core 独立复核 | 未参与候选实现的合格节点 | 原型和独立证据 | 专项授权，异常与历史测试有独立结论 |
| E1-B04 Bridge 整改 | Codex 或合格节点 | 隔离 Bridge 实验目录 | 三项 P1 关闭并独立复核 |
| E1-B05–B09 | Antigravity、Codex、MiniMax | 存储、Host、证据、研究和契约模块 | 各自专项授权、故障测试及独立审查 |
| E2 Provider 与 Cloud | 按能力、环境和授权分派 | 独立 Adapter 和云接续模块 | 真实账户、停止、费用、隔离及接管逐项准入 |

ChatGPT 负责战略规划和综合裁决。Codex 为工程协调者候选，Antigravity 为候补及独立审计候选。MiniMax 与 DeepSeek Harness 同为主力开发节点，DSH 当前工程写入受历史门禁限制。ZCode 为弹性节点，不作为不可替代的关键路径。每个受治理项目最多一个有效协调者，审查者与执行者保持独立。Human 负责授权和最终验收。

## 6. BLOCKER-AND-RISK-REGISTER

| 类别 | 阻碍或风险 | 状态与处置 |
| --- | --- | --- |
| UI | 完整设计包、Tokens、原型和画板未取得 | OPEN，视觉实现前核验原包与 SHA-256 |
| UI | 工程编码及设计交互决策 | PENDING，需分别授权和裁决 |
| Core | Bridge F01–F03 | OPEN，整改后独立复核 |
| Core | FIX05 独立验证、跨进程和跨宿主原子性 | PENDING / UNVERIFIED |
| Core | WF5 共享协议 | `0.3.0-draft / NOT FROZEN` |
| DSH | P1-DSH-APPROVAL | OPEN，审批来源、拒绝与独立控制待证 |
| DSH | Engineering Write / E05-D | BLOCKED |
| Windows | WF5-BR-R09 | OPEN，核验当前受支持宿主及隔离 |
| 运行 | B3 Real Runtime / Production | BLOCKED |
| 调度 | E04-C、CAP-C04 | DEFERRED |
| 研究 | G0-003-B | NOT AUTHORIZED |
| 历史执行 | 原 E06-A | PREPARATION ONLY |
| 云资源 | Cloudflare | CONDITIONAL / NOT ADOPTED |
| GitHub | 主分支规则和有效权限 | OPEN，实际 ruleset 待核查 |
| 自动审查 | WF5-G0-001-R3-DEVIATION-001 | OPEN，PR #4 机器人显示 Completed，但费用、其他活动及后续触发控制仍待核查 |
| 云端连续性 | 离机运行、对账、恢复、跨节点认领和费用 | UNVERIFIED / UNKNOWN，分别测试 |
| 许可 | 项目许可证、第三方闭包、MIT/Apache/LGPL、认证分发资格 | OPEN，逐项核验 |

DSH 固定 Full SDK 的独立 Session Cancel 历史结论与 Orca 对 ACP `session/cancel` 的静态发现适用于不同协议和版本。ACP 的实际停止行为仍未验证，既有门禁不变。

## Human 待裁决事项

1. 采用固定 main 作为工程起点，选择性收敛 ARCH-002、Codex 和 Orca 研究。
2. 决定桌面壳层、前端、Sidecar 与本地持久化路线。
3. 批准 ENG-UI / ENG-Core 边界及 E1 显式 Mock 目标。
4. 确定 Orca 复用边界、项目许可证及分发模式。
5. 提供经授权的 v0.2 Complete 设计输入。
6. 在历史门禁核查后分别授权分支收敛及 E1 编码。

## 审查边界和证据

本次未复跑历史实验，未独立核验设计原包，未实测桌面技术栈、真实 Provider、Windows 当前宿主、分布式原子性或云端持续运行，也未完成全部第三方依赖许可审计。历史结果以各固定证据和原始验收范围解释。

证据入口：[WF5 文档](https://github.com/waynewayne893/Libravion/tree/c204d52f457cfc73dd2395f5c820ae81cd96f84c/docs/v5)、[V4 归档](https://github.com/waynewayne893/Libravion/blob/c204d52f457cfc73dd2395f5c820ae81cd96f84c/docs/history/v4/archive.md)、[Codex 研究](https://github.com/waynewayne893/Libravion/tree/c000ba120ccb0804d70a4b5b97026ffd79b55777/docs/research/codex)、[Orca 研究](https://github.com/waynewayne893/Libravion/tree/da1391efde98fd44105bcb7fba97370a28dc6e5d/docs/research/orca)、[G0-004 P2](https://github.com/waynewayne893/Libravion/tree/eea671532ba64adf5fe6dd51ccebdc83ed416d4d/evidence/wf5-joint/g0-004-p2-design-001)。

**最终状态：READY FOR HUMAN REVIEW。**
