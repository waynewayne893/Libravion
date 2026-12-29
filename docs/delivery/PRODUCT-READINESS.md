# 个人工作台需求与验收矩阵

## 个人工程候选 · #49

　　基线为 #62 Build 429，已包含 #55 与 #57。以下按候选实际验证范围更新。历史测试数与旧权限记录不累加。

| 范围 | 当前结果 | 证据与剩余条件 |
|---|---|---|
| 原版更新链 | [√] 原包复核 | 本机程序与归档内主程序摘要一致，公钥匹配，原包验签通过，篡改与版本不符拒绝。新版本升级待验 |
| Antigravity | [√] 本机用量读取及离线额度校验 | 官方 CLI 1.6.4 分组读数，省略的 disabled 与类型错误分开处理。连接绑定、刷新和过期展示已实现。订阅身份、实际发送和停止单独验收 |
| Cursor 与 Grok Build | [√] 驱动与界面范围对齐 | macOS 支持授权后的 Cursor 握手，未核验计费时不宣称可对话。Grok Build 仍无独立核准运行时 |
| Codex、DSH、MiniMax | [ ] 候选真实验收 | 继承原接入，不从安装或连接推定可发送 |
| 工作流、工程、工具、终端 | [ ] 实际交付 | 原门禁保留，未执行真实写入、付费调用或外部工具 |
| 回归 | [√] 本机全量 + CI 核验 | `f36a56e5` 本机 macOS 前端 672/672、桌面配置 3/3、原生 Rust `838 passed; 0 failed; 10 ignored`（`648.01s`）、Release 与 `check-release-boundary.py` 通过；PR #63 双平台 CI 运行结果见 PR 页与最终回执 |
| 主工作台桥接与沙箱加固 | [√] 隔离与定向验证 | `098fe273` 对齐 macOS 个人 Antigravity `Connect`、`send_workflow` 门禁/严格 `notSent` 判定与 `quotaReporting: 'known'`；`f36a56e5` 加固 `engineering/personal_sandbox.rs`（硬链接拒绝、快照隔离、预映像/审批绑定、两阶段保护用户编辑回滚），保持 `AUTH-B4-T1A HOLD` |

### 真实双 Provider 工作流原生验证（2026-12-28，脱敏摘要）

证据分类：**真实 Provider 调用 + 合成测试输入 + 原生集成测试**（`workflow::tests::personal_subscription_relay`，`#[cfg(test)]` + `#[ignore]` + 精确 stdin 确认；Release 不包含此入口）。

- 环境：macOS ARM64，隔离临时项目目录，应用专属 Codex 登录独占核验通过，本机 Antigravity `1.6.4` CLI 摘要与 Google 签名复核通过。
- 调用链与实测结果：Codex（`gpt-6.3-astra`，发现 9 个模型，`subscriptionConfirmed=true`）经 `workflow::preview` → `Admission` → `send_admitted` 对合成输入 `sum([17,24])` 返回 `41`（`text.delta count=1`）；经直接依赖传递至 Antigravity（`gemini-4-neon`）独立复核并返回 `PASS`（`deltas=1 committed=true turns=2 approval="waiting"`）；断开、重连、`Resume` 与关闭重开隔离 SQLite 后结果与待人工审批状态保留（`76.56s`，`1 passed; 0 failed`）。
- 未覆盖范围：正式发行候选通过完整 GUI 工作流操作、真实工程代码修改、真实命令执行、真实终端准入、完整应用退出/重启后的工作流恢复、真实更新安装/自动重启/回滚、Human 最终审批与独立审计。

## #55 历史接续记录

工程集成 **HOLD**，日常使用 **BLOCKED**。以 [#55](https://github.com/waynewayne893/Libravion/pull/55) 固定提交和 [#49](https://github.com/waynewayne893/Libravion/issues/49) 复核为准。此页是接续表，随可审查增量维护。各行只陈述已测范围。主机运行窗口、合成协议、真实登录与真实工程验收分别记录。

## 依据和复核锚点

- [原计划 v0.2](https://github.com/waynewayne893/Libravion/blob/3741ee8cccd3ef680b5fca32dd9b692409d94b54/docs/planning/LIBRAVION-STABLE-TRANSITION-PLAN.md) 的 02–05 为表中编号来源。[个人版目标](../GOAL.md)、[Windows 历史交付](WINDOWS-PERSONAL-ALPHA.md)、[使用反馈](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8117456598) 和 Human 提供的 Ultimate Product Delivery & Autonomous Engineering Goal（原件 SHA-256 `5c9d7aa07870fdc565ff78ae2082e74e5f1e31dfce2a9b7f657ae5c65eaae237`）补充统一工作流与工程要求。阶段号本身不授权外发。
- 308 · `540dc55c93e97a6433e84b9193b9c453b3ba6cc7`，#52 合入 `a96aa91b6ac25ba6c38860958d84385b6aa65582`。[独立回执](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8123995641) 前端 503/503，配置 3/3，F-03/F-04 延迟测试 5/5，SQLite v12 约束与回滚通过。沿用该范围，不外推。
- 314 · `809783f15af5045ecc999fb765ffebc02f9c2617`。[独立增量核验](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8126378742) CONDITIONAL_PASS 仅限三项 P1。[原生 CI](https://github.com/waynewayne893/Libravion/actions/runs/52140632106) Mac 720 通过、7 忽略，Windows 428 通过、3 忽略。
- 318 · `1f0def67a4bcb18a814612e4665c9c057e0e041d`。[CI](https://github.com/waynewayne893/Libravion/actions/runs/52152122364) Windows 原生 441 通过、3 忽略，Mac 托管运行器未获分配，作业取消，整体失败。见[固定回执](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8135535646)。[316 的两项回归](https://github.com/waynewayne893/Libravion/actions/runs/52151424183) 涉及迁移版号和工作流折叠时输入框挂载，`2a018f7eaefc2151ec113a97cbe0f09c8dbb9125` 保留切换断言并增加 v13 表校验。本地专项 53/53，前端 541/541，相关 Rust 172 通过、2 忽略。ARM64 DMG 0.2.0-preview.4 摘要 `350a48b2b57479f205938d73148a068e623d0531028be532e80bfce0fe9b969c`。本机隔离启动和从 288、314 的合成库升级均通过。
- [318 独立增量复验](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8135663700) 在 Linux 完成 96 项前端回归与 v13 SQL 层检查，提出 P1-04。工程 HOLD，日用 BLOCKED。
- 320 · `809119f54be969c062ff0468ef1bc8d3052a5e39` 的 [CI](https://github.com/waynewayne893/Libravion/actions/runs/52203683668) 失败。[回执](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8136124209) 记录 Windows 451 通过、3 忽略，Mac 759 通过、12 失败、7 忽略。使用 `TMPDIR=/tmp` 复现 Darwin 临时根别名被禁止跟随符号链接的检查拒绝。仅修复合成测试的临时父目录，`8e94753cd80a4a3201e54f977e450eb845f16d4f` 同一条件下 14 项通过，包括拒绝路径别名的反测。未更改生产路径检查。
- 322 · `0681658314d6dc57b0c92d75a299cfb44f1ae642`。[P1-04 固定回执](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8136483122) 当时待 Asuka 复验。[CI](https://github.com/waynewayne893/Libravion/actions/runs/52206446265) Windows 458 通过、3 忽略，Mac 托管运行器容量不足，作业取消。全局结果失败。本机原生专项 173 通过、前端相关 64 通过、桌面配置 3 通过。ARM64 DMG SHA-256 `0c11fb6db69094dd92d3511757586b17b89fd413d9d45cd184699f44cda680f3`。全新隔离根与 288、314 合成库升级通过。318 的第二次启动遇到 AppKit 菜单阻塞退出，正常关闭、核对完整性，`f721c4dd` 将合成启动设为隐藏，318 与 v11 升级重启复测通过。正式安装路径未执行。
- [Asuka 对 322、324 的增量复验](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8136826092) 固定 `94a5d2a004a9047d3b6890368471726ca23f6976`，P1-04 源码方向 CONDITIONAL_PASS，工程 HOLD，当时待原生复核。独立 Linux 前端 68/68、桌面配置 3/3、合成 v13→v14 的保留、约束与回滚通过。接续卡未获真实异地验证。
- [AGY 对 #56 的独立审计](https://github.com/waynewayne893/Libravion/blob/4f778605f4aea42c3cb950f01cdbb2c644c8c72c/research/agent-system/audit/Agent-System-Independent-Audit.md) 对应研究稿 `365b6fb7`。其 14 项发现属于研究包，其中 D-04 在 #55 也有独立复现。研究包接入 HOLD。未引入原型代码、第二个调度器或额外计费账本。未获准核查研究资料中的私人项目。
- 324 · [固定回执](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8137113828) 和 [Actions 双平台成功](https://github.com/waynewayne893/Libravion/actions/runs/52209052711)。macOS 前端 551/551、桌面配置 3/3、原生 788 通过、7 忽略，Windows 配置 3/3、原生 467 通过、3 忽略。包含 7 项 ACP 工作流恢复、14 项 Mac Antigravity 合成测试。不能替代独立验收。
- 325 · `c36b784fef0b5562799285c5ea2e5e7866a3e5c2`。326 · `d1b0edce68c35bab8620671e9add3e75225eb2cc`。以下本机结果以 326 为准。本机原生 221、前端相关 127、配置 3 通过。[此版 CI](https://github.com/waynewayne893/Libravion/actions/runs/52212101836) 单列。ARM64 DMG SHA-256 `28992980292e72bab684e747835d3fc03fac02f99871a290e8145987b889806c`，在合成目录验证 288、314、318 和重建 v11 的备份、升级、重启及待核对保留，未验证正式安装。
- [#56 脱敏 Task Relay](https://github.com/waynewayne893/Libravion/blob/f79b1dc2ad4564d3fde26ad33ab6e1c3db74393c/research/agent-system/task-relay/SKILL.md) 已取得。对照 [工程反馈](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8133200501) 和 [Asuka 离线复核](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8133237471) 采用有限建议、同一输入独立复算、未知保留占用和人工接续原则。未安装 Skill，未合入研究分支或重跑其 Python 实验。来源仓库根未见独立再分发许可，使用原生自有实现。
- 327 · `5804f6eeccf589204d1947e28fce23b25d783e46`，接续停止凭据回归本机原生 92 通过、2 个在线测试忽略，前端相关 107、配置 3 通过。保留已完成旧版历史，未结算的文字核对须补证。
- 328 · 只用已开放的 GitHub 列表。相关离线测试本机原生 120 通过、2 个在线测试忽略，前端 129、配置 3 通过。命令与对应远端 CI 按 [#55](https://github.com/waynewayne893/Libravion/pull/55) 的 Build 分开记录。
- [Human 范围澄清](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8137279999) 优先本机真实接入、可操作的工作流、工程工作台和安装验收。保留已有功能，封存 #56 研究，不继续扩展动态团队、分布式调度或其他非必要基础设施。独立视觉候选 #54 保留原分支和审计边界。
- [326 双平台固定回执](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8137688743) 已核。Mac 原生 798 通过、7 忽略，前端 557 通过，Windows 原生 477 通过、3 忽略。两端桌面配置各 3 通过。[327 CI](https://github.com/waynewayne893/Libravion/actions/runs/52215687931) 单列。
- 328 · `ffed7247eacb12f74fa3ad7a51bde892cc023279`，仓库内引用核对。329 · 会话资源选择。本机相关原生 165 通过、2 个在线测试忽略，前端 160 与桌面配置 3 通过。类型、构建及 Windows gnullvm 交叉检查通过。
- [Asuka 复核至 327](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8137786051) 确认 P1-04 离线回归及 D-04 规划层通过。L04 当时仅源码与前端有条件通过，待核原生结果。真实路径与后续增量不在该结论内。
- 329 · `733dd6ef5ced65cb63b4e59abd240c8e080cc9bd`。330 · 核验期间的额度通知先在两条合成路径复现误发（exit 101）。修复后本机原生 139 通过、1 项真实探针忽略，前端 185 与配置 3 通过，类型、构建和 Windows gnullvm 交叉检查通过。
- [327 双端 CI 与回执](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8138290600) 已回读。Mac 前端 559、原生 801 通过、7 忽略，Windows 原生 480 通过、3 忽略，两端配置各 3 通过。[Asuka 复核两端原生日志](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8138435566) 确认 L04 的旧版兼容、读取和未决领取三个测试通过。只覆盖合成场景与人工凭据，真实进程退出仍需证据。
- 330 · `105c56da1c88caf34c6aa34c14daa792958c7b60`。331 · 只读映像入口与 Build 显示。离线相关原生 88 通过、1 项本机元数据读取忽略，前端 178 与配置 3 通过。Swift 类型检查、打包入口检查、前端构建和 Windows 交叉编译通过。固定镜像与启动结果单列在 #49。
- 331 · `c5115c7ba3abb28eb6af4d0e4ebc2c17dc282f5a`。本机完整回归前端 570、配置 3、原生 815 通过，原生 7 忽略，2 个真实探针排除。ARM64 临时签名映像、挂载后两次离线启动与清理、独立根重启、288、314、318 及 v11 合成库升级检查均通过。包含后续测试与矩阵的最终 DMG 按新的固定 head 另算摘要，见 #49。
- 缺口 · 已取得 [308 审计的 37 项公开对照](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8138435566)，未收到私人审计全文及上一份 Complete Personal Product & Workflow Goal。R2-A、R2-B 原文与细项归属仍未核对，保留未确认状态。
- 代码路径相对 `apps/desktop/src` 和 `apps/desktop/src-tauri/src`，JS 测试相对 `apps/desktop/test`。历史真实记录仅说明当时版本。Windows 以单 Agent 回归为限，保留 Job Object，未在 Windows GUI 运行本轮候选。

## Build 308 独立审计逐项追踪

按 [Asuka 补发的原始行号及剩余判据](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8138435566) 对照 [308 摘要](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8123995641)。相邻编号保留公开分组。此表为实现方对照，独立结论仅适用于回执明确核过的版本和范围。各项的模块与测试入口见下方平台和 Agent 表。

| 原编号 | 可复用的证据 | 仍须核实或不适用的范围 |
| --- | --- | --- |
| 1、36 | ARM64 应用、临时签名、镜像摘要及隔离启动。331 加入只读卷预览 | **P0** 最终同一份 DMG 由 Human 安装、推出，使用 Finder 或 Spotlight 启动并进入设置。映像内预览不能证明已安装 |
| 2–4 | 主题、窄窗、设置和组合输入的合成事件 | Human 真机中文 IME、菜单和账户。视觉分支 #54 暂停 |
| 5、34 | 固定 CLI 身份校验、环境和数据目录诊断 | 目标机官方安装、受信版本更新、代理和正常授权 |
| 6–9 | 会话、项目、重命名、搜索、移动、归档和恢复 | 最终安装版上切换项目、重启，核对未决状态依然受保护 |
| 10 | N/A | 永久删除不在本次范围 |
| 11–13 | v11 至 v14 合成升级，备份、设置草稿、历史及未决互锁 | **P0** 正式库备份与重启持久性。另验服务端原生续接 |
| 14–17 | 0.179.0 静态身份、合成订阅、额度失效与停止路径 | **P0** Codex 首用、独立登录、选模、真实两轮、精确停止与重开 |
| 18–21 | DSH、AGY、MiniMax、Cursor、Grok Build 的协议与发现边界见下表 | **P0** 至少一家独立第二厂商通过准入，完成真实项目交接。其余扩展留待后续版本 |
| 22 | Google 与各 Provider 的账户标识分离 | 真实授权回调与切换待验 |
| 23–26 | 公开流、摘要、工具、审批和活动投影 | 供应商实际返回的事件、并行任务停止及工程权限待验 |
| 27–28 | 314 工作树部分发布的恢复已独立复核 | 临时项目的系统目录选择、实际隔离及恢复待目标机验证 |
| 29–30 | 工程权限和 Human PTY 的离线策略与协议 | 未开放真实工程写入、文件操作和交互终端 |
| 31–33 | 328 绑定仓库的只读引用核对，329 选择 Skill 片段或 MCP 声明 | 未执行 Skill、连接真实 MCP 或授予任意插件权限 |
| 35、37 | 更新互锁、Windows 原生 CI | 未验证线上签名更新、Windows 图形界面及当前版本真实 Agent |

[314 独立回执](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8126378742) 已关闭 308 的 P1-01 至 P1-03 离线范围。**308 P1-04** 为固定 Codex 的受信安装和升级路径，仍未闭环。**308 P1-05** 涵盖正式库、更新签名、换号及真实工程、PTY、MCP 和 Skill 限制。**318 P1-04** 才是下文的 ACP 中断恢复。P2 视觉和输入细节待真机体验，未列为独立聊天阻塞。

## 日常工作与平台对齐

| 来源与通过条件 | Windows / macOS 实现 | 验证依据与当前状态 | 依赖及下一步 |
| --- | --- | --- | --- |
| 02.1–2 独立会话和项目可切换，新建后准确定位 | 共用 Desktop、unifiedSession 与 session_lifecycle | 308、318 · stage02-project-session-tree、desktop-form-context 离线验证 | Human 需在连接后切换两种会话 |
| 02.3 仅展示公开增量、计划、工具与审批 | 共用 executionVisibilityModel、events、native_preview，按真实协议返回 | 318 · stage02-exec-visibility 离线验证 | 检查不同服务不支持或中断时的展示，不推断隐藏推理 |
| 02.4 后台活动可定位、停止、核对 | 共用活动视图，Windows 进程控制与 Mac 进程组各自结算 | 318 · stage02-global-activity-model、stage02-workbench-activity 离线验证 | 并行长跑、断网和进程离组仍待验证 |
| 02.5–6 实际身份、订阅和模型一致 | 见下表，产品 Google 身份与供应商授权独立 | 314、318 · agent-account、quota、provider-driver 离线验证 | 登录、换号、余额与计费待 Human 验收 |
| 02.7–8 搜索、移动、归档、恢复、输入和设置 | 共用生命周期与交互，独立设置窗口受限 | 318 · stage02-session-search、桌面与设置回归离线验证 | 与 MiniMax [#54](https://github.com/waynewayne893/Libravion/pull/54) 独立，待联合视觉复核 |
| 02.9、05 实际日用、稳定准入 | 两端均保留开发候选，未发布 | 318 · 阻塞 | 真实设备、独立审计、Human 验收 |
| 03.1、03.5 项目只读 GitHub 与 MCP 回传 | 共用 github_mcp/evidence、ProjectGithubMcpCard、ProjectGithubEvidence，Mac 逐次核准。绑定库 Issue 与 PR 按编号匹配首页、提交按完整 SHA 匹配，分支可复制完整提交引用 | 328 · project-github-mcp-card、github_mcp 离线验证。宿主检查返回条数、重复标识与可用的归属地址，隐藏疑似凭据和内部消息。界面检查切换、撤权、迟到响应与未命中 | [官方字段定义](https://github.com/github/github-mcp-server/blob/abadc771cdadacb4de16dc59dd8faf748ee82ab6/pkg/github/minimal_types.go) 仅供协议对照。未实连。列表未命中不能判定不存在，关闭不能判定合并。评论、CI 与分支可达性仍需外部核对。任意 MCP 进程与凭据导入未开放 |
| 03.2、03.8–9 目录和工作区权限、真实改写与命令 | project_folder、engineering，Mac 独立目录绑定，Windows 原路径保留 | 318 · 目录与拒绝路径离线验证，Agent 工程写入阻塞 | 逐项复核、撤权、真实项目验收需独立授权 |
| 03.3 Git 状态、差异及工作树中断恢复 | Mac project_git、ProjectGitPanel，Windows 不使用 Mac 写路径 | 314 · project-git、project_git::，P1-03 独立增量通过 | 验证外部竞争与掉电。提交、推送不继承工作树许可 |
| 03.4、04.3 Human 终端隔离与清理 | Mac human_terminal、darwin_pty 与独立账本。Windows 保留 Job Object | 318 · human-terminal、human_terminal::，无进程 PTY 离线验证 | Human PTY 启动关闭。进程组空不能证明全部后代已退出 |
| 03.6–7、04.5 本地 Skill 与资产选择 | Mac local_resources/handoff、project_context、ProjectSessionResources。项目收藏与一次性会话选择分开，绑定文件版本。Windows 保留原能力 | 329 · project-context、project_context::tests::resources、mac_b1_resources_across_two_synthetic_transports 离线通过。两个合成端点分别收到指定的 Skill 正文和 MCP 声明，不含未选内容、禁用工具和配置字段 | 只交付引用资料，不代表安装、执行 Skill 或启动外部 MCP。真实 Agent 收取、原生插件许可与授权的只读调用待验 |
| 04.1–2 ARM64 构建、独立启动和退出 | Mac DMG 与 Windows 原生 CI 分开。mac_desktop/image、SoftwareUpdate、check-macos-launch | 318–326 · 本机隔离窗口真实验证。331 · 新增只读卷自动隔离，未替换 Applications | 临时签名仅作完整性核验，无 Developer ID、公证或分发承诺 |
| 04.4 迁移前备份、异常回滚、重启恢复 | 共用 store、app_data；v11→12→13→14 | 318 · 真实应用配合成数据，备份保持、未决为 UNKNOWN、quick_check 通过 | 正式库未打开。降版须用匹配旧版本的可核验独立备份 |
| 04.6–7 重新授权、更新、签名与兼容 | agent_auth、updates、software-update，双平台各自检查 | 314、318 · 互锁离线验证，签名更新阻塞 | 不复制账户。待批准可信签名和目标版本后验证升级及中止 |

## Agent 与安全

| 对象与通过条件 | 可核查实现与来源 | 当前证据和限制 |
| --- | --- | --- |
| Codex · 原生持续对话，订阅与账户一致 | [App Server](https://developers.openai.com/codex/app-server/)，Mac 审核版 0.179.0，Windows 保留原生宿主 | 314、318 · native/chat、agent_account。历史 Windows 实机证据不外推至当前 Mac。新版本须重新审核组件与签名 |
| Antigravity · 第二条独立 ACP 路径 | [官方接口](https://antigravity.google/docs/ide/extensions/acp/)、[固定发行索引](https://github.com/agentclientprotocol/registry/blob/main/antigravity-acp/agent.json)，mac_environment/antigravity、native_preview/mac_antigravity | 318 · 1.6.2 官方 ARM64 包、摘要与 Google 签名静态核验。未安装或运行。真实身份、隔离、订阅与退出阻塞 |
| DeepSeek Harness · 验证会话和资产 | [官方项目](https://github.com/deepseek-ai/deepseek-harness)，dsh_acp、dsh_live | 318 · Windows 有历史证据，Mac 合成 ACP。未引入第三方代码或自动启用插件 |
| MiniMax Code · 授权和事件 | [官方项目](https://github.com/MiniMax-AI/minimax-code)，native_preview | 318 · 仅沿用受限协议。Mac 无已验收的程序信任、认证和计费路径 |
| Cursor、Grok Build · 分别从独立入口接入 | 历史 cursor-agent 记录保留，[Grok CLI](https://docs.grok.com/build/cli/headless-scripting) | 318 · 混合历史不能证明产品身份。新派发不使用历史别名，独立准入未完成 |
| P1-01 更新互锁 | native_preview、provider_driver、updates | 314 · 状态观察不启动进程，单次重连须重新准入；318 复跑相关路径 |
| P1-02 消费上限 | agent_account、runtime、native/chat、native/quota、agentAccountStore、QuotaCenter | 314 · 双端拒绝工作区不符、任一上限或不明确订阅。330 · 额度滚动变化使发送许可失效，旧的查询和登录结果不能恢复额度。离线验证，未做付费实验 |
| 安全边界 | [AGENTS](../../AGENTS.md)，[ACP 身份说明](https://agentclientprotocol.com/protocol/v1/authentication) | AUTH-B3 REJECTED，AUTH-B4-T1A HOLD。展示名不能证明计费身份。没有自动续期或新增真实请求预算 |

## 智能工作流与协作

| 目标与验收口径 | 实现、专项和锚点 | 状态及后续依赖 |
| --- | --- | --- |
| 创建、编辑、复用、任务依赖、人工审批和纠偏 | WorkflowPanel、workflow/engine、validation，workflow-panel 与 workflow::，318 | 离线验证，待独立审计。暂停只关闭新派发 |
| 真实状态、证据和同项目跨 Agent 交接 | workflow/dispatch、receipt、provider_driver、native_preview/workflow_access。318 的 mac_b1_workflow_across_two_synthetic_transports | 合成 App Server → ACP 端到端，真实双 Provider 阻塞。须验证分配、工程执行、审批、停止和重启 |
| 规划、角色、队列与路由可解释可复核 | workflow/planner、agent_adapter/registry、workflow/routing 与 workflow/estimate，v14 | 离线验证。草稿支持明确清单、分工与资源估算，按项目回执和当前会话建议。费用未知不作免费处理。未证明真实模型规划或可计费路由。 |
| D-04 · 复核者与同伴、全部上游的主选及备用分离 | workflow/model、routing、ledger、dispatch，workflow-panel 与 workflow::tests::governance | 326 · 前端、Rust 保存同源备用分别复现 exit 1、101。新增规划校验与共用输入提示，Asuka 独立复核规划层通过。既有在途请求仍可停止、核对与结算。 |
| 有限委派、故障转移和紧急停止 | workflow/engine、workflow_attempts、workflow/interlock，v14 | 离线验证。人工接收一项建议、备用改派和整改均不增加预算。全局暂停关闭工作流派发，只对匹配的请求登记取消，UNKNOWN 阻止解除。未验证真实进程停止。 |
| 上下文与记忆按来源、版本、项目控制 | project_context/node_inputs、workflow/dispatch、workflow/ProjectNotes，workflow::tests::project_notes 和 workflow-panel | 325 · 节点按版本选择全文或首句、变更撤回和合成双端投递离线验证。真实跨账户投递、跨设备记忆待验收，未引入 PowerContext 或未经核验的 Skill |
| 任务领取、租约、证据交付与对账 | [任务接续卡与项目队列](TASK-RELAY.md)，workflow/relay、queue，workflow::tests::relay 与 workflow-panel | 324 · 三份独立合成库离线验证。待独立审计和真实异地接续，身份、唯一领取和外部副作用须人工核对，无常驻监听 |
| [AGY L04](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8136884139) · 接续停止依据 | workflow/relay/stop、protocol、legacy_tests、StopReview 和 workflow-panel | 327 · 旧版文字“仍未知”复现 exit 101。新增与领取编号绑定的人工核对、来源及独立评论，旧版待补证保留占用。[双端原生离线复验通过](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8138435566)，未认证外部进程。 |
| Venture Engine 通用项目 | workflow/templates、planner，318 | 工程、研究、内容与通用交付草稿离线验证。实际项目验收受限，不含支付、推广或 SaaS 部署 |

### 318 P1-04 · ACP 请求中断和隔离

| 位置 | 验收判据 | 增量验证与限制 |
| --- | --- | --- |
| `workflow/dispatch.rs`、`native_preview/workflow_barrier.rs` | 提交前的完整原账本和未消耗的登记摘要一致，或仅追加了同一预登记，才能结清未发送 | 本机离线。合成 ACP 记录 10 个时点的 SQLite 与文件现场。保留、临时文件同步、替换、目录同步、registered 共 5 处明确未发送，许可消耗至回复落盘前 3 处 UNKNOWN，终态落盘及通知后 2 处核对同一结果。每次重开两次，未触发重发 |
| `native_preview/workflow_recovery_tests.rs` | 损坏、缺失、原生身份或内容漂移、孤立 notSent 不作否定证明。旧请求只接纳核对通过的终态 | 合成测试覆盖写入和目录同步故障、原子更新失败、账户所属项目和请求身份变化、登记与提交之间撤权。现场回放和错误注入不能代替物理断电或实际 Provider 测试 |
| `workflow/ledger.rs`、`updates.rs`、`NodeDetail.tsx` | 手动隔离记录原因与证据，阻止本流程后续派发。未结清前原会话和更新仍被拦截 | 即使原生账本缺轮次也不能复用。回执写入成功但 SQLite 提交失败可再次核对。没有强制开锁、退款或替代执行。[截至 327 的离线复核通过](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8137786051)，真实路径待验 |

复验可在 `apps/desktop/src-tauri` 运行 `cargo test --offline --locked --bin Libravion -- --test-threads=1 workflow_recovery::`。只使用仓库内合成 stdio 对端。若当前文件与完整预登记不符，请在工作流中选择“无法核对，记录并隔离”，记录不含隐私的原因和证据，核对保留的原始来源。不得删除账本、手工清除占用或恢复单边快照来重试。

### Codex 额度变更复验

[0.179.0 完整回执](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/app-server-protocol/schema/typescript/v2/GetAccountRateLimitsResponse.ts) 才可证明普通额度可用。[滚动通知](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/app-server-protocol/schema/typescript/v2/AccountRateLimitsUpdatedNotification.ts) 不提供新的发送许可。每次发送都核验完整回执。核验中发生变化，或已解码的变更仍在队列中，宿主拒绝继续。写入本地原生轮次前的拒绝返回未发送，登记后不确定的结果保留待核。工作流的尝试次数与服务实际计费分别记录，禁止自动退款或重试。

在 `apps/desktop/src-tauri` 复验 `cargo test --offline --locked --bin Libravion -- --test-threads=1 native::quota:: subscription_gate_refuses_conflicting_receipts_before_a_turn mac_b1_checked_send_uses_isolated_cwd_and_preserves_receipts`。核对消费上限、空通知、读取期间切换、排队、在途回复和下一轮完整重读。普通在途更新只保留有读取时间的历史数字。收到限制时清空失效数字，显示“额度已变化”。IPC 的错误详情仅保留已知固定说明或错误码，不输出任意服务消息。未测试真实网络通知时序。

### v14 变更与回退

- 旧的 v13 工作流默认不允许接收追加任务。首次打开新版本前备份。新表记录全局暂停，并为项目接续卡保留独立记录和历史。未完成流程重启后不续发。勿把包含新字段的快照交给旧版。校验备份后，仅在另一独立目录由 Human 选择匹配旧版恢复。
- 在工作流草稿中选取 Agent 节点，点“引用项目资料”再查找。每个节点至多 8 条，选首句或展开确认全文。24 KiB 资料预算计入 32 KiB 消息上限。只保存项目内版本和指纹，保存、启动、预览、登记和原生预检结束时核对。资料变更时保留旧流程和既有尝试，核清后复制草稿重新选择。已发送的内容不能从对方历史撤回。会话摘录保留原交接流程。Git 与 Markdown 是已保存的快照，重新校验目录绑定，不代表工作区现状。
- 在 Mac 本地资源中预览并选入项目，回到这个项目的新会话，写好任务，在“项目上下文”点“选择项目 Skill 或 MCP”。查看公开信息后可选 Skill 说明、正文或指定的 MCP 服务声明。系统提示只读取这次选择的内容，预览完整首条消息后仍须确认、手动发送。附加最多 4 项、24 KiB，总消息 32 KiB。超限不截断，可改为仅说明。项目切换、文件替换、移出项目后重新预览。发送后的文本会进入本机会话和所选服务，撤销收藏不能收回这些内容。
- 工作流普通复核会读前置结果。独立复算使用两个输入相同的节点、全新会话与不同 Provider，两个执行者都完成后才能汇合。草稿和实际派发均检查历史贡献者，拒绝重派造成的自我复核。复算前还须逐轮核对共用输入、前置材料、外部文件是否含有另一方答案，确认仅对当前预览有效。共用上游 Agent 的结论只算一份证据，即使中途经过人工节点。约束限于应用内传递，无法证明共享文件、外部工具、云端记忆及人员真正独立。
- [#54 的键盘建议](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8132708184) 仅在 Kody 负责的工作流、终端和 Git 面板声明焦点顺序。采纳[终端措辞建议](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8131828649)，保持退出不明提示。未切换、合入或发布视觉候选。
- 专项入口为 `workflow/tests/governance.rs`、`workflow/interlock.rs`、`test/workflow-panel.test.mjs`、`test/workflow-safety.test.mjs`。固定 SHA、日志摘要和重现命令随 [#49](https://github.com/waynewayne893/Libravion/issues/49) 增量更新。

### Mac 本机查看与安装

1. 在 #49 找到对应 Build、提交和镜像 SHA-256。核对摘要后先退出旧应用。保持 Gatekeeper 开启，遇拦截即停。只读磁盘映像里的应用使用本机临时签名，未做 Apple 公证。无需为本地预览购买开发者会员。
2. 只查看时双击映像内的 Libravion。确认主窗有“离线预览”并在软件更新中核对版本和 Build。只用示例文字建项目、会话和工作流。不会打开个人工作区、连接 Provider、关联目录或检查更新。退出后重新打开为空白工作区。异常退出、目录身份改变或检测到外部文件时，临时数据可能留在本机。不要输入敏感资料。
3. 准备使用个人版时，先关闭应用并备份整个个人数据目录和旧版应用。勿移动或重建原数据目录。仅由 Human 决定将应用拖入 Applications、推出磁盘、打开已安装版本并在系统提示核对升级。旧库升级可取消。备份失败时保留现场，切勿让旧版打开 v14。
4. 仅由 Human 点击“Agent 与账户”核对 Codex 版本、登录归属、模型、订阅与额度。确认费用边界后，用无敏感信息的新会话验证两轮、停止、重开与历史。不要重复安装已核验的组件。第二家服务、工程执行和终端仍须另行准入，只登录不能解锁这些功能。

### Mac 离线复现人工工作流

在 Apple Silicon 的干净工作树安装锁定依赖，准备本地 Rust 依赖缓存。在仓库根依次运行 `npm run build`、`node --check apps/desktop/scripts/stage02-macos-ui.js`、`python3 -B apps/desktop/scripts/stage02-macos-smoke.py`。测试只向临时副本注入界面驱动，使用独立数据根与合成记录。五轮都须退出 0，七项启动计数均为 0。

- 前三轮覆盖组合输入事件、会话移动与归档、恢复、重命名、窄窗设置、账户隔离、项目资料和重启。
- 第四轮在窄窗建立“通用交付”，保存、启动、提交成果和引用、拒绝、重试、继续、批准。第五轮从新进程打开同一项目核验完成状态。两次退出后只读核对交付、拒绝和批准的顺序与唯一性、证据引用、零 Agent 轮次、无派发记录及数据库完整性。
- 这是本机隐藏 WebView、原生宿主和 SQLite 的联合测试。临时副本与 DMG 内程序的启动验证分开记录。真实输入法、人工操作体验和跨厂商执行需单独核验。

### 复验最短路径

1. 从 PR 选择同一固定 head，核对 tree、[CI 工作流](../../.github/workflows/personal-stable.yml) 和 [#49](https://github.com/waynewayne893/Libravion/issues/49) 的命令、退出码与镜像摘要。同一批测试不叠加计数。
2. 用独立数据根和测试项目打开候选。创建独立会话、项目会话、通用交付，人工提交证据、拒绝、纠正、再审批。重启检查历史、权限、状态。未知请求先核对，切勿重发。
3. 仅在满足身份、隔离、工具和预算条件且 Human 单独授权后，验证两个真实服务及新会话、换号、恢复、异常取消与跨设备回执。正式安装、用户数据、合并和发布另行决定。Gatekeeper 拦截即停。
