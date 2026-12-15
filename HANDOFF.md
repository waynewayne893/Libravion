# 当前交接

## Libravion 技术选型与 Master Blueprint 细化候选

- [√] 核验输入为分支 `research/libravion-arch-001-r01-codex` 的 `c000ba120ccb0804d70a4b5b97026ffd79b55777`（基于 `chore/libravion-project-baseline-v0.2` @ `124d7174ed75d59067b65b96c4fc150d5670d526` 及 `origin/main` @ `ed637c00109c206803b13dba512c190bf22c820f`），并创建独立任务分支 `docs/libravion-arch-002-blueprint-tech-stack`。
- [√] 输出 [技术选型方案](docs/architecture/tech-stack-selection.md)（`PROPOSED`）：覆盖桌面壳层方案对比（Tauri v2 + TS Sidecar 首选 / Electron 备选）、前端 Token 与双态保活、SQLite WAL 与证据寻址、契约与 Adapter 接入栈、Windows 安全约束（含 `WF5-BR-R09`）及待决清单 `D-TS-01`–`D-TS-04`。
- [√] 完成 [Master Blueprint](docs/architecture/master-blueprint.md) 升级及两份细化蓝图（[BP-001–BP-005](docs/architecture/blueprints/bp-001-005-workspace-runtime-storage.md)、[BP-006–BP-010](docs/architecture/blueprints/bp-006-010-governance-workflow-cloud.md)），显式对齐 v0.2 的 17 条 UI/UX 硬性不变量与 WF5 共享契约的 18 条协议不变量。
- [√] 同步更新 [项目文档索引](docs/README.md) 并完成本地确定性链接、Mermaid 语法与仓库边界核查。
- [√] 合并最新 `origin/main`（`c204d52`，含 PR #6 / PR #7 公开展示与品牌资源）至本任务分支；`HANDOFF.md` 顶部交接冲突按双方条目并存解决，双方记录均保留，未覆盖任一方结论。任务记录 [Issue #8](https://github.com/waynewayne893/Libravion/issues/8)，评审入口 [Draft PR #9](https://github.com/waynewayne893/Libravion/pull/9)，候选提交 `2b52e77`（后续修订见分支 HEAD）。
- [ ] Human 补建 GitHub Issue 任务记录、审阅并拍板 `D-TS-01`–`D-TS-04` 与在途候选分支合并顺序。
- [ ] 独立复核（`review`）与 Human 验收（`acceptance`）；在另行授权前不启动代码脚手架、依赖安装或真实模型/云端实测。

> DB-02 口径：`execution=succeeded`（仅限 R2 文档候选与静态核查，零运行期实测、零凭据接触），`review=pending`，`acceptance=pending`。全部运行期能力保持 `UNVERIFIED` / `Availability: UNKNOWN` / `Admission: PENDING`。

## 公开展示候选

- [√] [PR #6](https://github.com/waynewayne893/Libravion/pull/6) 已合并，公开展示以 `b60006dcf2a1707c163c937dda942a0a7a0be1b2` 为输入。
- [√] [首页](README.md) 使用品牌母版 v1.0 的明暗标识和 v0.2 Workspace 会话区局部预览。界面使用模拟数据，厂商名称仅作示例。
- [ ] 等待独立复核与人工验收。分享封面另行审查，产品实现与部署仍需单独授权。

以下保留此前的交接快照，状态以各自记录形成时为准。

## Libravion v0.2 研发基线候选

- [√] 核验输入为 GitHub `main` 的 `ed637c00109c206803b13dba512c190bf22c820f`。
- [√] 索引 Human 归档的 [v0.2 Complete 设计候选](docs/design/README.md)，保留 v0.1 专业 Control Center 和原始原型。
- [√] 建立 [Master Blueprint](docs/architecture/master-blueprint.md) 候选索引，沿用 [DB-01 / DB-02 工程治理](AGENTS.md)。
- [ ] Human 复核候选分支及公开范围，并决定后续蓝图任务的授权和顺序。

[WF5-CORE-G0-001](https://github.com/waynewayne893/Libravion/issues/3) 已关闭，[PR #4](https://github.com/waynewayne893/Libravion/pull/4) 已合并至输入基线。其他研究见 [WF5 研究与历史](docs/README.md#wf5-研究与历史)。旧路线、旧仓库名与证据链接按记录形成时的语境保留。

以下为输入基线所载的历史交接快照，其阶段状态以记录形成时为准。历史文中的 DB-00-R01 选型证据可从[冻结内容所在的基线 README](https://github.com/waynewayne893/Libravion/blob/ed637c00109c206803b13dba512c190bf22c820f/README.md#r01-证据索引)查阅。

## V5.0 G0.3 候选交接

[WF5-CORE-G0-001](https://github.com/waynewayne893/ai-workflow/issues/3) 的正式输入为 `e137c9d17b0e1b6c1bf545aaf96758f7bbc8579c`，Sandbox 对照为 `bdd1dad076a6da610882965d87b9dd14e9e2cab2`。原候选 `b998865892bb257568cc058472cb30c7a3ec03ae` 获 REQUEST CHANGES。FIX01 固定候选 `3f9eed2f382907ff2aa5a5561b101f66a40c83f6` 的八项限定文档整改通过，联合复审发现跨 Stage 排他冲突。FIX02 沿用 `docs/wf5-g0-bootstrap`，待 ChatGPT 独立复审及 Human 验收。 [Draft PR #4](https://github.com/waynewayne893/ai-workflow/pull/4)

- [V4.0 阶段归档](docs/history/v4/archive.md)：整体 PARTIAL / SUPERSEDED 归档候选，保留各阶段限定验收、失败、证据和遗留风险。DB-00-R01 保持冻结。
- [WF5-Core 架构](docs/v5/architecture.md)及[决策登记](docs/v5/decisions.md)：D01–D07、DEC-002，确定性控制层及多项目协作。
- [双轨协作](docs/v5/tracks.md)及[共享契约](docs/v5/shared-contract.md)保留 `0.3.0-draft` 候选。FIX02 统一任务级全局排他、本地投影、[协议不变量登记](docs/v5/shared-contract.md#协议不变量登记)及 B2 候选用例。联合 G0 进行中，接口和宿主待审。 [FIX01 裁决](https://github.com/waynewayne893/ai-workflow/pull/4#issuecomment-7416392759) · [FIX02 裁决](https://github.com/waynewayne893/ai-workflow/pull/4#issuecomment-7417298661)
- [风险登记](docs/v5/risks.md)及[联合路线](docs/v5/roadmap.md)保留 P1-DSH-APPROVAL 与 WF5-BR-R09 `OPEN`，DSH Engineering Write 与 E05-D `BLOCKED`，E04-C `DEFERRED`。原 E06-A 仅准备，B2 Mock 仅登记计划并须另行授权。

以下为 V4.0 原交接快照，保留原证据和历史状态。

## 基线与既有结论

正式仓库为 `waynewayne893/ai-workflow`，本次状态同步依据的正式 main 为 `7e408e244b567d3a819252f8bf730ea6e8aee48e`，实验仓库 main 为 `bdd1dad076a6da610882965d87b9dd14e9e2cab2`。R05 历史验收基线 `ed7c043c275b8990a4e9a31b9cd562ff6669aa73` 保留。本次状态同步不改变 README 中 DB-00-R01 冻结决策。

下表验收结论来自战略层在 FIX01 的交接。仓库链接供复核相关工程事实，验收决定以该交接为来源。

| 记录 | 状态 | 验收范围与证据 |
| --- | --- | --- |
| DB-00-R01 | PASS | 限定静态技术选型。原生能力与七个候选的关键源码见 [README 的选型与证据索引](https://github.com/waynewayne893/Libravion/blob/ed637c00109c206803b13dba512c190bf22c820f/README.md#r01-证据索引)。账户权益、认证调用和端到端调度待实测。 |
| DB-00-R02 | PASS | 限定历史资产迁移预检。依据战略层交接，未取得独立远端验收记录，也未对全部历史资产完成安全审计。 |
| DB-00-R03 | PASS | 限定 GitHub 最小基线迁移。战略层独立核验了远端五个文件、合计 7,978 字节、初始 Commit SHA 和历史指南哈希。可从 [验收基线](https://github.com/waynewayne893/ai-workflow/tree/ed7c043c275b8990a4e9a31b9cd562ff6669aa73) 复核版本与文件树。 |
| DB-00-R04 | PASS | 限定 Codex Cloud 工程上下文恢复与基础执行。Cloud 读回指定提交和四份文档，四份哈希与战略层独立读取一致。Git、Python、Node 基础执行及 Docker 客户端和服务端查询可用。 |
| DB-00-R05 | PARTIAL | 战略层已静态通过核心架构、DB-01 职责与风险分级、DB-02 协议和首个 PoC 场景。[被审查提交](https://github.com/waynewayne893/ai-workflow/commit/63b05848ce978f3b9c2740dc372d88eabc0eff94) 为 FIX01 的整改起点，综合状态原记录为 PARTIAL；[PR #1](https://github.com/waynewayne893/ai-workflow/pull/1) 已合并至上述正式 main，但不据此推断全部独立验收已完成。 |

[V3 用户指南](docs/history/v3/PERSONAL-WORKFLOW-USER-GUIDE.md) SHA-256 为 `036524dca36be56c6fa0151ef8bd3905f02940f24cc499678aa7ad246677e25e`。V3 的受监督本地非生产能力、一次经授权的测试仓库写入试验和未开通自动接单的状态属于历史记录。先继承任务约束、证据校验和接管习惯，其余协议或脚本按实际需求和授权评估。

## 阶段路线

设计通过、工程执行、独立复核和用户验收分别记录。DB-03-03 首次 normal 运行已通过限定范围验收；DB-04 核心 PoC 已关闭；当前主线为 DB-05。

| 阶段 | 目标 | 设计与运行状态 |
| --- | --- | --- |
| DB-01 | 双大脑职责设计 | 职责与风险分级已通过静态审查，并用于 DB-03/04 及 GB-R02 受监督协作；自动权限执行尚未全验。 |
| DB-02 | 最小共享协作协议 | 最小协议已通过静态审查并用于实际任务、证据交付及人工接管；自动认领与跨平台原子幂等待验。 |
| DB-03 | Codex 工程大脑自主执行验证 | DB-03-03 首次 normal 运行限定范围验收通过：[用户验收](https://github.com/waynewayne893/ai-workflow-sandbox/issues/1#issuecomment-7320603658)，首次 normal run 46711680717。 |
| DB-04 | 跨厂商最小协作闭环 | 核心 PoC CLOSED：[DB-04-01 Antigravity 限定验收](https://github.com/waynewayne893/ai-workflow-sandbox/issues/1#issuecomment-7321196083)；[DB-04-02 与最终用户验收](https://github.com/waynewayne893/ai-workflow-sandbox/issues/1#issuecomment-7321428251)，正常、预期故障、人工接管恢复通过。非无人值守自动接管。 |
| DB-05 | Grok Build、Antigravity、DSH 等原生集成 | ACTIVE。Grok Build → GitHub → Codex 受监督交付与本地复现已获限定验收；DSH Headless Mock 有成功运行证据。真实事件自动接单、本地 DSH 协作与跨节点幂等待验。 |
| DB-06 | 跨模型接管与故障恢复 | 继承 DB-04 人工接管基础；真实跨模型接管和恢复待验。 |
| DB-07 | 资源效率与稳定性评估 | 已有部分 Run 耗时和尝试记录；实际 Token、Credits、费用与稳定性系统评估待完成。缺失数据记 UNKNOWN。 |
| DB-08 | 阶段验收与归档 | 待汇集各阶段运行证据、独立复核结果和人工验收决定。 |

## 网络与 Cursor 迁移

R05 确认当前 Codex Cloud 的受限网络策略生效，GitHub Git 只读路径可用。R01 测得从该云端环境直连 `api.github.com`、OpenAI、Cursor、Gemini 和 DeepSeek API 的代理返回 `CONNECT 403`。这些直连路径保留为 **BLOCKED（R01 实测）**。GitHub Git / raw 源码和另一路读取的官方文档已核验。未来从 Actions 或厂商运行环境分别核验网络和账户权限。

2026-11-30 厂商公告将 Cursor 品牌并入 Grok Build，部分文档已迁移。公告要求自 2026-12-07 起改用 `@Build`。首次接入前，核验现有套餐与配额、GitHub App 安装及仓库范围、事件来源和权限、API 端点及密钥类型、真实 Agent ID / run ID 和取消方式。验证自动创建分支或 PR 的行为符合授权，再启用原生事件。 [迁移公告](https://forum.cursor.com/t/cursor-is-now-grok-build/179623) · [Cloud Agents API](https://docs.grok.com/build/agents-window/cloud-agent/api/endpoints)

## DB-05 证据索引与限定验收

- DB-04-01 固定 [Antigravity 证据提交](https://github.com/waynewayne893/ai-workflow-sandbox/tree/423b91223dcb0d35d8562a7a88484d26bb8a29c9)：14/14 文本哈希一致，用户已接受限定范围；Google 平台原始运行日志、ZIP 二进制独立核验及官方 OCI 镜像复现有历史限制。
- DB-04-02 三次有序运行：[normal](https://github.com/waynewayne893/ai-workflow-sandbox/actions/runs/46711680717)、[预期 failure](https://github.com/waynewayne893/ai-workflow-sandbox/actions/runs/46716765360)、[恢复 normal](https://github.com/waynewayne893/ai-workflow-sandbox/actions/runs/46717260612)。原始 ZIP 已经用户授权归档至 [Sandbox 固定证据提交](https://github.com/waynewayne893/ai-workflow-sandbox/tree/8c4223fd21baeb1086ba77ba30d9bfa4d6b86e52/evidence/db-03-db-04-actions)，三份原始字节 SHA-256 与历史平台摘要一致、CRC 通过、远端读回复算一致。无需重跑历史任务。
- DSH：[R03-C 组件探测 BLOCKED 报告](https://github.com/waynewayne893/ai-workflow-sandbox/tree/cb657cd4ffb36b1c72e93ef9f57d5698a44a7f9b)、[R03-D2-A Gateway Probe](https://github.com/waynewayne893/ai-workflow-sandbox/actions/runs/46852951560)、[R03-D2-B Headless Mock Integration](https://github.com/waynewayne893/ai-workflow-sandbox/actions/runs/47020423324)；后两次 GitHub run 为 completed/success。R03-D2-B 共 6 次独立 workflow run（5 次未成功、最终 1 次成功，各 run_attempt=1），完整记录见 [Sandbox Actions 历史](https://github.com/waynewayne893/ai-workflow-sandbox/actions?query=branch%3Aexperiment%2Fdb-05-05-r03-d2-b)。继承已关闭的 R03 Mock 范围，不将 Mock 成功视为真实 Provider API、Windows 本地协作或自动调度验收。
- GB-R01/R02：[Grok Build 固定证据提交](https://github.com/waynewayne893/ai-workflow/tree/e1a20caf1be21087436d0382fb51e469435f0c46/evidence/grok-build/gb-r02)，21 个新增文件限于证据目录，清单 20/20 SHA-256 独立一致；[Codex 独立工程报告](https://github.com/waynewayne893/ai-workflow/blob/350684e259a75569ce82c5b4eab05c8969508b05/CODEX_R04_B2_INDEPENDENT_REVIEW.md)；[Codex 原始复现证据](https://github.com/waynewayne893/ai-workflow/tree/4a76b6bdd6b4f0300696b81768b6c9d5d419366b/evidence/codex/r04-b2-independent-review)，清单 3/3 SHA-256 一致，18/18 测试结果及汇总与 Grok 原始日志一致，19 条状态记录无预算不变量违反。此为本地 workerd 实验，不代表真实 Cloudflare、真实模型消费或跨 Agent 自动调度。
- 据 [用户限定验收批准记录（PR #2 原文转录）](https://github.com/waynewayne893/ai-workflow/pull/2#issuecomment-7371606932)，GB-R01/R02 研究成果限定范围 acceptance=accepted；该记录为经授权的战略层转录，非独立工程验收。工程结论以 [Codex 固定报告](https://github.com/waynewayne893/ai-workflow/blob/350684e259a75569ce82c5b4eab05c8969508b05/CODEX_R04_B2_INDEPENDENT_REVIEW.md) 为准：完整验收 BLOCKED、建议 CONDITIONAL。GB-R01 原始证据 PARTIAL，GB-R02 本地复现限定 PASS，完整工程/生产验收仍 BLOCKED。缺失 GB-R01 原始 Python/终端记录、历史官方文档快照、Codex 独立版本输出；新增动态反例未执行。Codex 静态报告的 1 P0、4 P1、3 P2 保留，尤其真实 Provider 消费绕过、UNKNOWN 释放及权限隔离。R04-B2 研究支线挂起归档（SUSPENDED / ARCHIVED），Cloudflare CONDITIONAL / NOT ADOPTED；DB-00-R01 保持冻结。
- 预算研究不作为 DB-05 主线强制前置。除非真实需求和证据证明原生能力不足，不引入额外数据库、Cloudflare 部署或自研 Orchestrator。采用已有人工授权、原生额度、确定性检查和受控接管；人工认领及 Actions concurrency 不提供跨平台原子保证。

## 下一阶段与未验证项

- 不重复已验收的 DB-03-03 首次 normal 及 DB-04 核心 PoC 或已关闭的 R03 Mock Integration。下一项实施建议为 Grok Build 原生事件闭环和 DSH 本地在线接入；仅在单独任务授权后执行。
- 四核心节点的完整互操作、真实 GitHub 事件消费、重复投递、跨平台失败接管和厂商运行证据尚待实测。Codex Action 的独立 API 认证、DeepSeek API 真实调用、DSH 本地 Harness 与会话日志配置、配额和费用分别验收。
- 用户新增混合执行要求：Cloud-first 不等于 Cloud-only。Codex Cloud、Cursor/Grok Build、Antigravity 为云端节点；DSH 作为 Windows 在线时的本地节点，不要求关机后运行；ZCode、AutoClaw 为后续扩展。DSH 仍须验收任务读取、独立工作区、受控分支、证据回传、离线恢复和并发防护。所有节点沿用 AGENTS.md 的任务、授权、SHA 和验收协议。
- Token Efficiency：双脑负责战略与关键工程决策、验收；普通工程按已核验能力分流；确定性检查优先脚本与 Actions；使用 Task ID、固定 SHA、证据链接及最小上下文。不得假定共享额度等于共享上下文，不宣称未测量的节省比例。记录可取得的用量、耗时、重试和人工干预。
- Google Drive 备份、灾难恢复和需要 Windows 的历史组件按独立任务验证。
