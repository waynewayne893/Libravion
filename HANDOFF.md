# 原生多 Agent 开发线

## 生产力引擎 · 本分支

　　从 [#97](https://github.com/waynewayne893/Libravion/pull/97) 的 `0539ea59c7ca3730ca04a761eec207b1a8d830d6` 接续到 `feat/native-productivity-engine`。先看[本线登记与跨线请求](docs/delivery/parallel/TRACK-B.md)、[当前进度](docs/delivery/MULTI-AGENT-IMPLEMENTATION-STATUS.md)及[前端契约](docs/delivery/MULTI-AGENT-FRONTEND-CONTRACT.md)。[Draft PR #100](https://github.com/waynewayne893/Libravion/pull/100) 以 #97 为审阅目标。单项四轮，清单五至七轮。核对交接接收方和引文来源。C 的布局转草稿可接 `host.proposeLayout`，待正式画布接线。本分支只做隔离验证。Human 暂停了所有真实双订阅试验，旧批准不自动恢复。

## #91 历史交接

　　从 [#90 的 Build 686](https://github.com/waynewayne893/Libravion/pull/90) 接续至 `feat/native-multi-agent-core`。按[实施状态](docs/delivery/MULTI-AGENT-IMPLEMENTATION-STATUS.md)第一项未完成工作继续，先读[复用矩阵](docs/delivery/MULTI-AGENT-ROADMAP.md)与[MiniMax 契约](docs/delivery/MULTI-AGENT-FRONTEND-CONTRACT.md)。本线只使用独立工作树和合成工程。真实订阅验证需要专项许可，保留现有原生安全门禁。历史验收线独立，以下记录只供追溯。

　　[Draft PR #91](https://github.com/waynewayne893/Libravion/pull/91) 只审阅相对 #90 的增量。工作台已有“双 Agent 交接与复核”，运行 `workflow` 过滤的 Rust 用例可复验隔离工程。真实联测入口默认忽略，不可批量启用。本轮专项检查在连接前停止，未发送。新版本授权须走原生交互，后续接手者不得继承一次性许可。空间已接入同一个工作流宿主。用 `apps/desktop/harness/universe-native-check.mjs` 复核跨视图链路，命令和覆盖范围见实施状态。流程完成后可将 Agent 成果的连续摘录存入项目资料。引用者仍须逐轮核对，来源失效时重新选材。审批前的「需要补查」可用 `--follow-up` 重跑。并行中断按节点对账，收到回执后仍需手动继续。工作流列表和运行页均可查看项目累计预算。旧客户端不执行新增的项目限制。分配建议只使用已有读数，按当前会话逐项核对。模型价格由本人确认，填入候选不会触发改派或发送。

　　在协作空间的「星座」中输入新目标，审阅内置或已保存的协作草稿。v2 模板默认无指派、0 轮。原流程完成并经最终人工审批后可选择「提取已验收结构」。使用 `--template --follow-up` 复验。导入不授予任何项目权限。

　　完成并审批后用「选择可复用方法」共享固定核对步骤。接收项目主动选择「查找脱敏方法」，逐项核对后才可在工作流中使用。来源项目在列表的「管理已共享方法」中撤回。不会复制原项目名称、原始成果或会话。

　　Windows GNU 交叉检查覆盖主程序与测试目标。复验时保留 `--locked`，`tempfile` 在两端的测试使用相同锁定版本。Windows 实机、MSVC 和 WebView2 另验。

　　若分配建议为空，先核对原生模型目录、项目剩余轮次和未决请求。已隔离的未知请求仍占并发。额度不完整或来源有冲突时不能认作可用。

　　四线并行时本工作树为 [Track B](docs/delivery/parallel/TRACK-B.md)。先核对登记的输入、共享入口与未决事项。C 接管 Universe 视觉，D 接管原生账户，A 接管 Personal 交付。核心契约由 B 维护。新增跨界写入须先协调。

　　离线验收代码为 `b06ee3b9a6062ad5951debf8a918f3931e93984f`，后续只更新本线交接文档。Mac 本机的 `results/track-b-b06ee3b9/INDEX.md` 提供复验命令、来源、截图和校验清单。原生、浏览器和 Windows 交叉构建分列。真实联测按最新指令暂停，两端均未发送。未完成事项见 [B 线登记](docs/delivery/parallel/TRACK-B.md#可验收状态)。

　　若某会话可以查看但不能预览，请检查 `SessionChoice.target` 与原生目录。仅设置 `available` 无法恢复发送。缺少可核实的运行时、模型或目录信息时应由接入线恢复当前会话，不能用旧预览或演示目标补全。

　　`workflow::tests::durability` 只在空临时库中运行。退出码 73 由父测试核验，代表合成子进程在未提交事务中主动退出。恢复时核对在途与未知数、预览清除、原请求标识和人工继续，不要重发。

　　运行时、模型或推理选项与原生回执不符时，不得交接、验收或再发。核对后按原流程手动对账。新登记的范围摘要复用既有事件字段，不能作为权限凭据。

　　性能复验用 `cargo test --release --locked --offline --bin Libravion workflow::tests::performance::synthetic_projection_is_stable_and_read_only -- --exact --nocapture --test-threads=1`，记录优化测试程序的哈希及同机多轮样本。预算、队列、图形界面和厂商时延分开看。

　　看到“执行身份无法核对”时保留原请求，停止或核对后再处理，不补写执行记录。进度以 `execution.phase` 为准。可选摘录计数损坏不会遮盖原始验收结果。

　　`--profile` 可附在上述双端脚本，记录管道读取和点击到界面变化的样本。真实 WKWebView 仅在合成库中用 `python3 -B apps/desktop/scripts/universe-macos-smoke.py --multi-agent`，先构建本工作树前端并指定独立 `CARGO_TARGET_DIR`。双启动不得出现厂商进程或新增任务派发。 超时先看 `Last observed step` 和合成库检查，核实前一个项目、节点或工作流选择是否已生效。该流程只验证隔离工程，厂商启动计数必须保持为零。

# Personal Stable 01 接续

## 0.3.0 · Build 686 联合候选

　　[集成范围与验收清单](docs/delivery/UNIFIED-WORKSPACE-030.md)接续 #87、#89 和本地 Personal。以同一提交随附的本机摘要和只读预览回执为准。正式切换保留 Human 专项审批。

## Mac Personal First · 当前接续

　　[操作、演练及待审批事项](docs/delivery/MAC-PERSONAL-FIRST.md)接续 PR #87 的 669。670 → 671 本机签名升级、671 → 670 回滚、故障恢复和 561 合成工作区引导均通过。671 为离线测试包。下一步由 Human 确认个人签发来源和首次切换窗口，实际操作按专项授权执行。Windows 保留公开 Beta 路径。

## PR #87 · 个人工作台与协作空间

　　从 `c43393a` 接续的[桌面入口和联合回归](docs/delivery/UNIVERSE-IMPLEMENTATION-STATUS.md)已在独立工作树完成。只读映像内离线试用，保留稳定安装。下列历史授权不沿用。本轮无真实 Provider、远端写入或正式发布。

## 0.3.0 Unified Workspace · Mac 集成候选

从 [试用入口、复用清单与验证状态](docs/delivery/UNIFIED-WORKSPACE-030.md) 接续。以本地候选目录的提交号和校验值为准。仅本轮获准 Mac 终端逐次原生确认和有限原生账户验证。Codex 一次测试已用，不重复发送。没有授权替换稳定版、解除旧限制、合并、签发或发布。

## #49 下一版个人工作台 · Kody 的 Draft #71

[固定源码、公开缺陷核销、五个 Agent 和九个日用场景](docs/delivery/NEXT-PERSONAL-WORKBENCH.md) 对照 #69 的 530 与 #71 的产品源码 536。最新候选的完整 SHA、树、双平台结果和本机映像摘要以 [#71](https://github.com/waynewayne893/Libravion/pull/71) 和 [#49](https://github.com/waynewayne893/Libravion/issues/49) 的同一固定回执为准。请 AGY Neon 定向复验，Asuka 评估净增量并保留当前版本的签发保护。当前未授权合并、发布、真实账号或正式数据操作。

## #49 个人工作台 · Kody 的 Draft #65

从 [Preview.14 验收矩阵与恢复说明](docs/delivery/ULTIMATE-WORKBENCH-49.md) 接手。独立输入为 #64 Build 440 `ab6aa0d5`。本线使用 `kody1126:collab/ultimate-workbench-49`，评审目标为 `waynewayne893:integration/personal-mvp-s01-s02`。请从 [#65](https://github.com/waynewayne893/Libravion/pull/65) 和 [#49](https://github.com/waynewayne893/Libravion/issues/49) 回读同一候选的 SHA、CI 与产物摘要。

按 [#49 战略范围](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8181888411) 和 [#65 复验要求](https://github.com/waynewayne893/Libravion/pull/65#issuecomment-8181878708)，先验个人日常工作台。复杂自主执行继续 HOLD，日常路径的可靠性必须复验。470、471 已暂停交付。固定产品源码 `5edca3df2c6353c698b2f0f12286e8d4e209dedd`，隔离测试输入 `7dfc137cc2297fd4b48b6b02dad0647a4ad4c391`。七组公开反例、回归入口与未公开材料缺口见[个人工作台可靠性复验](docs/delivery/ULTIMATE-WORKBENCH-49.md#个人工作台可靠性复验)。请 Asuka 按固定提交增量验收。

440 的真实 Antigravity 连接未确认退出。保留旧进程、应用和数据。停止重复连接，等待明确授权的现场处理。当前增量仅有离线与隔离窗口证据。签名、真实登录和聊天、安装、合并与发布均需各自授权。#66 的 Preview.13 独立保留。

## 既有候选记录

Asuka 独立实机交付候选 `asuka/personal-434-delivery`（继承 #63 Build 434 `de16e46b`）：[核验证据与剩余门槛](docs/delivery/ASUKA-434-UNIFIED-DELIVERY.md)。Preview.12 仅签名候选，尚未发布或进行真实应用内升级；其他任务分支保持原样。

　　当前任务分支为 `codex/personal-engineering-49`（Draft [PR #63](https://github.com/waynewayne893/Libravion/pull/63) → `integration/personal-mvp-s01-s02`），从 #62 的 Build 429 `6da0dc18d746017f81e204cd9ddd737d3c139118` 接续，正在收口 `0.2.0-preview.11` 唯一签名候选工件。复核本分支的 PR 和[最新矩阵](docs/delivery/PRODUCT-READINESS.md)。下列 Kody 和 AGY 记录只用于追溯，保留原分支。

执行入口为 [#49](https://github.com/waynewayne893/Libravion/issues/49)。阅读[目标](docs/GOAL.md)、[架构](docs/architecture/personal-stable.md)与[协作边界](AGENTS.md)。Kody 负责候选开发。以最新 PR 的 head 和实际检查结果为准。

## 工作分支

- Fork 为 `kody1126:collab/macos-personal-delivery-001`，目标为 `waynewayne893:integration/personal-mvp-s01-s02`。
- [#52](https://github.com/waynewayne893/Libravion/pull/52) 的 `540dc55c93e97a6433e84b9193b9c453b3ba6cc7` 已合入。后续修复从[集成回执](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8124066205)的 `a96aa91b6ac25ba6c38860958d84385b6aa65582` 开始，保留原历史。
- [#55](https://github.com/waynewayne893/Libravion/pull/55) 已包含 [Asuka 复核的三项 P1](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8126378742)，按 Human 授权继续提交个人工作台增量。参见[需求与验收矩阵](docs/delivery/PRODUCT-READINESS.md)。保持视觉候选独立。推送前核对远端 head 和工作区，只做快进。

## 当前决策

- Mac 只读映像提供一次性离线预览，不采用个人数据或保存的授权。软件更新页标明由固定源码提交计数得到的 Build。验证方法见[本机查看与安装](docs/delivery/PRODUCT-READINESS.md#mac-本机查看与安装)。
- Mac 安装版沿用个人数据根。SQLite v12 增加受信 CLI 绑定和项目资源选择，v13 增加工作流和终端记录，v14 增加全局派发限制和接续记录。升级先确认、校验备份再迁移，旧应用不能降级读取新库。
- 桌面经 ProviderDriver 调用 App Server 和 ACP。Codex 只接受已审核发行配置。支持本机独立版选择，使用应用专属登录。账户变化使额度和发送许可失效。
- ACP 状态轮询只观察退出。单次重连由宿主选定目标并单独申请更新准入。Codex 发送前核对订阅账户、工作区及所有返回的消费上限。
- 工作树创建中断后，打开项目文件夹卡片中的“查看改动与工作树”。核对锁、分支、目录和登记，按系统确认框补全缺失步骤或仅清理应用记录。若现场改变，先在 Git 客户端只读核对，勿直接重试或删除。
- 活动面板可暂停所有项目工作流的派发。先核对关联会话，再解除全局限制，并逐个手动继续。切换备用服务或接收任务建议不会自动发送。
- 本地 Markdown、Git 工作树和资源选择按项目生效。Mac Human 终端已有独立 PTY 宿主，真实启动关闭。旧诊断宿主留在测试目标。保留 Windows Job Object。

## 剩余验证与阻塞

- 本轮采用离线验证。真实账号、计费和聊天由 Human 执行。先核实登录、模型和额度，再测多轮、停止、重连与账号变化。
- Antigravity 已有 Mac 静态绑定和协议路径，尚缺完整的可信安装、认证、会话和退出验证。须由两个可用 Provider 完成项目交接并在重启后核对历史。
- 真实工程执行、Human PTY、外部 MCP、Skill 投递、正式数据切换与安装须遵守相应授权。AUTH-B3 REJECTED，AUTH-B4-T1A HOLD。
- 以 PR 内原生 Windows 检查和目标 Mac 实际使用为准。未完成真实闭环前保持 BLOCKED。合并、Tag、Release 由 Human 决定。

[上一版完整交接](https://github.com/waynewayne893/Libravion/blob/a96aa91b6ac25ba6c38860958d84385b6aa65582/HANDOFF.md) · [历史资料](docs/README.md)

## Mac 个人运行时与签名更新

　　从 Build 418 接续的独立任务见[实机范围与恢复说明](docs/delivery/MAC-PERSONAL-RUNTIME.md)。Build 429 已完成本机双 Provider 原生工作流接续验证（Codex `gpt-6.3-astra` → Antigravity `gemini-4-neon`，脱敏结果见[最新矩阵](docs/delivery/PRODUCT-READINESS.md)），尚未完成完整 GUI 工作流、真实工程写入与正式发行候选验收。构建、跨版本安装和人工验收以 #49 最新回执为准。
