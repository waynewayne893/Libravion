# Libravion — Stable Transition Program

> 版本：v0.2 · Stage 00 CLOSED（2026-12-22 UTC）  
> 当前产品基线：Preview.4 — `v0.2.0-preview.4` / `154531891f9315f202c07b4da9b678766adb4a6d`  
> Stage 01 唯一候选开发基线：`154531891f9315f202c07b4da9b678766adb4a6d`（tree `453855c536019fada3056365ead84a034f580d8c`）  
> 状态：READY_FOR_STAGE_01 · 等待 Human 授权，Stage 01 尚未启动  
> 目标：Personal Stable 1.0  
> Track B：LOCKED

> 依据：Human 批准的 Stage 00.7 战略决策与本轮 `LIBRAVION-STABLE-S00-SYNC` 指令。  
> 收尾报告：[LIBRAVION-STABLE-S00-CLOSURE.md](LIBRAVION-STABLE-S00-CLOSURE.md) · 归档索引：[docx/archive/stage-00/INDEX.md](../archive/stage-00/INDEX.md)

## 0. Stage 00 最终决策（2026-12-22 UTC）

Stage 00.7 战略规划已获 Human 批准；本轮 `LIBRAVION-STABLE-S00-SYNC` 按以下决策完成 Stage 00 收尾：

1. 归档已有审计和研究成果，不重新执行完整 Stage 00。
2. 核验 Preview.4 发布基线；继续使用独立集成分支，暂不合入 `main`。
3. Stage 01.4 采用统一契约、渐进迁移方向，不提前锁定 Schema。
4. Stage 01 采用三波次安排；Wave 2 默认串行；最多两个写入 Agent。
5. Stage 01.1 允许有限 MiniMax 纯文本复现，不进行工程写入或额外付费 API 调用。
6. 纳入 **F16 Context Compaction** 需求。

以上为 Human 已批准决策的本地记录；Stage 00.7 独立报告未取得，见 [归档索引的缺失材料说明](../archive/stage-00/INDEX.md)。**Stage 01 尚未启动，等待 Human 授权。**

## 1. 目标与范围

从功能验证型 Preview 迈向可长期承载个人真实工作的统一 Agent 工作台。以实际使用、原生能力、可靠性及持续交付为验收依据，不以功能数量或 Agent 自报 PASS 代替证据。Personal Stable 不等于面向公众的 Stable。

保留九个需求领域：统一会话、Runtime 与执行可观测性、身份与资源、工程工作区、Terminal、MCP/Skill/Plugin、跨平台与迁移、稳定性与安全、产品设计与 UX。它们是需求分类，不是九项同时启动的工程任务。

原则：阶段式推进、有限并行、Native-first、Reuse-first、Provider-independent、GitHub-first、风险比例治理、持续可用交付。现阶段不建设独立服务器，不引入自动跨 Agent 编排。

## 2. 大阶段与小阶段

### Stage 00 — Baseline & Planning（现状审计与规划） · **CLOSED（2026-12-22 UTC）**

| 小阶段 | 内容 | 状态与可得证据 |
|---|---|---|
| 00.1 | 核验 Preview.4 发布版本、提交 SHA、仓库及工作区 | 完成（并入 00.1–00.2 报告）；静态核验，未运行测试/应用/Provider |
| 00.2 | 审计现有能力、代码结构、缺陷、技术债务 | 完成；[S00-01-02-AUDIT](../archive/stage-00/S00-01-02-AUDIT.md)；Human **有条件接受**（条件文本未取得） |
| 00.3 | 整理 Human 验收反馈与 AGY 设计评审 | 战略层完成需求归类；[S00-03-FEEDBACK-INVENTORY](../archive/stage-00/S00-03-FEEDBACK-INVENTORY.md)；原始反馈与评审原文缺失 |
| 00.4 | 核心架构、模块依赖及共享接口审计 | 完成；[S00-04-ARCHITECTURE-AUDIT](../archive/stage-00/S00-04-ARCHITECTURE-AUDIT.md)；Human **接受**（[记录](../archive/stage-00/S00-04-ACCEPTANCE.md)） |
| 00.5 | 定向开源研究：优先 ACP、会话、扩展接口 | 完成；[S00-05-OPEN-SOURCE-RESEARCH](../archive/stage-00/S00-05-OPEN-SOURCE-RESEARCH.md)；只读静态研究 |
| 00.6 | 工程路线、模块所有权、集成顺序 | **独立报告缺失**；已批准结论由本轮 Human 指令转述，见 [S00-07](../archive/stage-00/S00-07-APPROVED-DECISIONS.md) |
| 00.7 | 战略审阅与阶段确认 | **Human 已批准**（经本轮指令确认）；独立书面版与审批链接缺失 |

出口（已按批准决策完成收尾）：不重新执行完整 Stage 00。可取得的审计与研究成果已归档，缺失材料与证据限制已标明；Preview.4 发布基线、源码提交与当前工程工作树一致性已核验；形成 Stage 01 唯一候选开发基线。归档文件索引见 [docx/archive/stage-00/INDEX.md](../archive/stage-00/INDEX.md)，核验细节与限制见 [Stage 00 收尾报告](LIBRAVION-STABLE-S00-CLOSURE.md)。

### Stage 01 — Foundation Convergence（核心基础收敛） · **已批准方向，尚未启动**

| 小阶段 | 内容 |
|---|---|
| 01.1 | 排查并修复会话完成状态异常（包括 MiniMax 已回复仍运行的现象）。**允许有限 MiniMax 纯文本复现；不进行工程写入或额外付费 API 调用。** |
| 01.2 | 核验并收敛原生 Runtime 事件模型；治理系统消息误入正文 |
| 01.3 | 统一连接、认证、能力、任务状态契约，保留原生语义 |
| 01.4 | 会话及执行事件持久化与恢复。**采用统一契约、渐进迁移；不提前锁定 Schema。** |
| 01.5 | Deep Space Flight Deck 设计系统与应用外壳骨架 |
| 01.6 | 核心集成、回归验证与统一新基线 |

**已批准执行安排（2026-12-22 UTC）**

- Stage 01 采用三波次安排；**Wave 2 默认串行**；同时最多 **两个写入 Agent**。
- 继续使用独立集成分支；**暂不合入 `main`**。
- 唯一候选开发基线：`154531891f9315f202c07b4da9b678766adb4a6d`（Preview.4 发布标签 `v0.2.0-preview.4`）。
- **F16 · Context Compaction（上下文压缩）** 已由 Human 指令纳入 Stage 01 需求范围；本轮只登记需求，不改产品源码，不锁定 Schema；工作包归属与验收在 Stage 01 授权后细化。
- Stage 01 尚未获得启动授权；本轮未执行 Stage 01。

> 三波次的具体工作包拆分以已批准的 Stage 00.7 战略规划为准；本地未取得该独立书面版本，本文件只固化本轮 Human 指令中确认的约束。

出口：公共接口和状态可靠，后续开发无需反复重构核心层。已有实现足够时可跳过相应建设项；不提前建设分布式事件系统或工作流引擎。

### Stage 02 — Daily Workbench（日常工作台）

| 小阶段 | 内容 |
|---|---|
| 02.1 | 普通与项目对话统一 |
| 02.2 | 新建后自动跳转、项目会话树状组织 |
| 02.3 | 流式回复、公开思考摘要、计划、工具、Diff、审批等原生可见执行过程 |
| 02.4 | 全局活动中心、并行后台运行、切换不中断、停止与恢复 |
| 02.5 | Codex、DSH、AGY、MiniMax、Cursor、Grok Build 原生连接与认证完善 |
| 02.6 | Google 主账户、Provider 独立授权、真实可读额度及计费来源 |
| 02.7 | 会话搜索、移动、归档与恢复 |
| 02.8 | 输入框、侧栏、设置及整体 UX 收敛 |
| 02.9 | 实际使用验收与增量发布 |

出口：日常对话与后台任务管理可实际替代频繁切换原生客户端。不得伪造思维链、额度或连接状态；Google 身份不等于各 Provider 授权，也不自动实现跨设备数据同步。

### Stage 03 — Engineering Workbench（工程工作台）

| 小阶段 | 内容 |
|---|---|
| 03.1 | GitHub 与真实项目目录关联 |
| 03.2 | Agent 工作目录与权限绑定 |
| 03.3 | Branch / Worktree 管理 |
| 03.4 | Human 交互终端、Agent 原生工具活动、进程管理 |
| 03.5 | MCP 发现、Codex 配置导入与实际调用 |
| 03.6 | Shared Skill Library：本地发现、导入、管理与手动授权 |
| 03.7 | DSH 开源插件定向复用与兼容性验证 |
| 03.8 | 工程场景集成测试 |
| 03.9 | 使用 Libravion 完成真实开发任务 |

出口：Human 可手动选择 Agent、目录、Worktree、工具和扩展完成实际工程任务。不引入自动派工。03.7 的复用研究应在对应功能实现之前开展，而非等所有模块开发完毕。

### Stage 04 — Platform & Migration（跨平台与迁移）

| 小阶段 | 内容 |
|---|---|
| 04.1 | macOS 构建与启动 |
| 04.2 | 原生 Agent Runtime 适配 |
| 04.3 | Keychain、Terminal、系统权限 |
| 04.4 | 项目、会话与配置迁移 |
| 04.5 | MCP、Skill 与扩展资产迁移 |
| 04.6 | 主账户及 Provider 原生重新授权 |
| 04.7 | 双平台更新、签名与兼容性验证 |

出口：MacBook 可作为主要工作设备，Windows 保留测试用途。平台差异从 Stage 00 开始考虑；设备未到位不阻塞 Windows 的其他增量交付。凭据不得以明文或未经授权的方式迁移。

### Stage 05 — Stable Qualification（稳定版准入）

- 真实日常对话与软件开发任务验证。
- 多 Agent 并行、长时间运行、异常恢复、权限与数据完整性验证。
- 应用内签名更新、历史数据兼容性及双平台目标环境验证。
- 缺陷收敛，不再主动扩大重大功能范围。
- Human 确认能够作为主要工作入口，授权 Personal Stable 1.0。

出口：实际生产使用证据与 Human 最终验收；未通过则继续 RC 修复，不因计划完成而自动宣布 Stable。

## 3. 产品设计专项（贯穿 Stage 01–03）

采用候选 Deep Space Flight Deck 方向：石墨中性底色、克制蓝紫品牌、清晰语义色、专业工程工作台。参考 AGY / Claude Opus 5.5 的设计评审，但不机械照搬。

- 优先修复系统消息泄露、输入框布局、状态语义、信息重复及滚动问题。
- 统一设计 Token、侧栏、顶栏、账户入口、设置布局与消息流；保留 Activity Center 的任务操作能力。
- 统一模型选择器交互，不强制抹平 Provider 原生思考强度档位。
- Windows Ctrl 与 macOS Command 按平台显示；响应式布局及字号实机验证。
- 对比度按 WCAG AA 实测；支持键盘焦点与减少动态效果。HUD、动效、命令面板按实际价值逐步引入。
- 视觉整改不得掩盖 Runtime、认证或权限缺陷。

## 4. 开源复用策略

优先从 GitHub 搜索 DSH 插件、ACP 实现、Orca、MCP 与 Agent Skills 生态。候选方向包括执行事件、Codex 资产导入、Worktree、Terminal、会话归档和 Skill 发现。此前发现的项目尚未完成源码及许可证核验。

按当前小阶段记录仓库 URL、固定 SHA、许可证、功能证据、依赖、安全与平台兼容性；分类为 REUSE / ADAPT / REFERENCE / REJECT / PENDING。优先原生调用，其次独立模块复用，最后架构借鉴。禁止未经验证直接安装或引入高权限插件。

## 5. 组织与模型选择

| Agent | 模型候选 | 长期角色 |
|---|---|---|
| Human | — | 产品所有者、授权、最终验收 |
| ChatGPT | 高阶推理 | 战略、产品规划、阶段审阅 |
| Codex | GPT-6.3 Astra | 工程总协调、核心架构、复杂工程 |
| Codex | GPT-6.1 Terra | 常规实现、集成、缺陷修复 |
| Antigravity | Gemini Pro | 副协调、研究、架构审计 |
| Antigravity | Claude Opus 5.5 | 设计、UX、专项审查 |
| DeepSeek Harness | V4 Pro / Flash | 开源复用、工程实现、测试 |
| MiniMax Code | M4 | 工程实现、组件、测试 |
| Cursor | 按实际可用模型选择 | 专项工程 |
| Grok Build | 按实际可用模型选择 | 独立审计、集成 |

Codex 为首选协调者，额度不足时 AGY 接续；同一时刻仅一位主工程协调者。DSH 与 MiniMax 同级。具体任务与模型在对应小阶段按复杂度、能力、额度、环境及模块所有权决定，不预分配全部工作包，不固定算力比例。模型名称和可用性以实际客户端核验为准。

## 6. 执行治理：有限并行、风险比例

- 所有写入任务使用统一核验基线；明确模块所有权、共享接口和独立分支/工作区。
- 通用建议同时进行 1–3 个写入型任务；**Stage 01 按已批准决策收紧为三波次、Wave 2 默认串行、最多两个写入 Agent**。共享核心模块不得由多个 Agent 无协调地同时修改；独立只读研究可并行。
- 每轮集成验证后形成统一新基线，再启动依赖任务；不等全部功能完成才大合并。
- 任务完成、遇到重大范围变化、明确阻塞或同一失败连续两次时停止并报告；不得无限重试。
- 已授权的低风险任务无需逐文件审批；不因非关键缺陷阻塞整个阶段，不以 Mock 代替真实运行验证。

| 风险 | 典型事项 | 治理 |
|---|---|---|
| R0 | UI 样式、文案、只读研究 | 授权范围内直接执行 |
| R1 | 独立组件、普通 Bug、测试 | 分支开发与相关自动化验证 |
| R2 | Runtime、会话状态、数据结构、Terminal | 专项计划与集成验证 |
| R3 | 凭据、权限、数据迁移、外部写入 | 明确授权与针对性安全审查 |
| R4 | 正式发布、不可逆数据操作 | Human 最终授权 |

决策层级：Human/ChatGPT 决定大阶段目标与范围；Codex/AGY 决定小阶段工程拆分及集成；执行 Agent 在授权范围内自主实现。安全措施必须与实际风险相称，不永久关闭产品核心能力以追求形式上的安全。

## 7. 小阶段执行循环

1. 明确本轮目标、范围与验收证据。
2. 检查现有实现，优先修复及复用。
3. 选择 Agent、模型及模块所有权。
4. 有限执行，重大范围变化才升级决策。
5. 验证与集成，提交真实证据并更新基线。
6. 决定继续、修复、暂缓或进入下一小阶段。

版本按可用增量决定，不预先绑定 Preview 编号。继续应用内更新；保留签名验证、数据保护及安装失败恢复，不要求日常版本回退或维护多个并行安装包。

## 8. 当前状态与下一步（等待 Human 授权）

**Stage 00 已关闭。Stage 01 是唯一候选下一阶段，尚未授权启动。**

- 唯一候选开发基线：`154531891f9315f202c07b4da9b678766adb4a6d`（`v0.2.0-preview.4`，tree `453855c536019fada3056365ead84a034f580d8c`）。
- 正式工作路径：`worktrees/libra-int-001`。当前 `integration/track-a-int-001` HEAD 为 `d457af929ab018896fa6596ecce1b89f0e4765a5`，是发布提交的父提交，工作树干净；其 `apps` / `docs` 子树与发布提交一致，仅少一处签名准备工作流分支配置（核验见 [收尾报告](LIBRAVION-STABLE-S00-CLOSURE.md)）。
- 当前本地仓库尚未取得发布提交对象。获得 Stage 01 写入授权后先获取标签/提交并核对，再从 `1545318…` 建立或对齐独立任务分支；不修改 `main`，不合入 `main`，不发布。
- 已批准约束：三波次、Wave 2 默认串行、最多两个写入 Agent；Stage 01.4 统一契约、渐进迁移、不提前锁定 Schema；Stage 01.1 仅允许有限 MiniMax 纯文本复现，不做工程写入或额外付费 API 调用；纳入 F16 Context Compaction 需求。
- 本轮未执行 Stage 01。等待 Human 对具体任务的启动授权。

产出（Stage 01 授权后）：分波次的任务记录、候选提交、验证证据、独立复核与 Human 验收。

## 9. 冻结范围与不确定性

Track B 自动编排、自动派工、自动协调者切换、工作流共享记忆、完整云端编排、独立服务器、公共插件商城、Track C 与商业化均不属于本轮承诺。Cloud Runtime 仅保留研究。

本计划不是开工授权；Stage 01 及之后仍需 Human 对具体任务授权。Stage 00 收尾已核验 Preview.4 发布基线、发布提交与当前工作树的应用源码一致性，但不代表运行能力或验收通过。运行时实际行为、真实 Provider 与 Agent 能力、插件许可证细节、模型额度、macOS 兼容性和工程量仍需在相应阶段核验。阶段顺序允许依据证据调整或取消冗余事项；稳定版日期与版本数量不预先承诺。

## 10. 修订记录

- **v0.1**（2026-12-22 UTC 前）：初始暂定战略基线，Stage 00 待执行。
- **v0.2**（2026-12-22 UTC）：Stage 00 关闭。依据 Human 批准的 Stage 00.7 决策与本轮 `LIBRAVION-STABLE-S00-SYNC`，固化最终决策、Preview.4 已核验基线 `154531891…`、Stage 01 三波次与 F16 需求，并链接归档索引与收尾报告。产品源码未改，Stage 01 未启动，未提交、推送或发布。
