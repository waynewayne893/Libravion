# Libravion Stage 02 日常工作台交付候选

**READY_FOR_STAGE02_FINAL_ACCEPTANCE** · 2026-12-26 · [#48](https://github.com/waynewayne893/Libravion/pull/48) · `0.2.0-preview.4` 开发版本

[Asuka 上轮复核](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8092609935) 仅留 A2 归档身份一项。本次已完成实施者回归，待 Asuka 核对该项和新组合树，Human 保留最终验收权。未申请合并、跨阶段接线、真实运行或发布。

| 交付定位 | 固定值 |
| --- | --- |
| 工程任务 | [#38 总矩阵](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090267175) · [WP-022 与 WP-027 移交](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090361331) · [v0.2 原计划 02.1–02.9](https://github.com/waynewayne893/Libravion/blob/3741ee8cccd3ef680b5fca32dd9b692409d94b54/docs/planning/LIBRAVION-STABLE-TRANSITION-PLAN.md#L73-L87) |
| 研发输入与比较目标 | `waynewayne893:integration/stable-stage02` · `8ae6c3433dce643f282cd8650707f000cc1a183e` |
| 组合分支 | `kody1126:collab/stage02-wp029-candidate-001` |
| **固定代码候选** | [`1c156cddae1cb76d64dbeb5e49641c56ae0e75e4`](https://github.com/kody1126/Libravion/commit/1c156cddae1cb76d64dbeb5e49641c56ae0e75e4) |
| 代码树 | `ca79e534c5a01a25d3cf7f29a2427654de1d6ea9` |
| 本地自测记录 | [第三轮 A2 证据](evidence/STAGE02-A2-FINAL-002.json) · SHA-256 `83ff58e7f898134e78d4aec329bf4f7f9c968e61e93d2db4ebdcc25e6d516fa1` |
| 审阅方式 | [上一交付至当前代码](https://github.com/kody1126/Libravion/compare/5b5a48ee310b65816f7d2449be5a820880518948...1c156cddae1cb76d64dbeb5e49641c56ae0e75e4) 仅 1 文件，+150/−33。[相对基线](https://github.com/kody1126/Libravion/compare/8ae6c3433dce643f282cd8650707f000cc1a183e...1c156cddae1cb76d64dbeb5e49641c56ae0e75e4) 70 文件，+7187/−954。代码之后仅追加证据并更新本文及 HANDOFF，最终 Head 见 [#38](https://github.com/waynewayne893/Libravion/issues/38)。 |

## 最终增量 · A2 归档身份

[已结算恢复判定](https://github.com/kody1126/Libravion/blob/1c156cddae1cb76d64dbeb5e49641c56ae0e75e4/apps/desktop/src-tauri/src/updates.rs#L1634-L1676) 中，保存的归档名必须与当前标记逐字相等。缺少身份时，只有未带迁移信息且已结算库版本小于 10 的历史记录能继续核对时间。旧版的结果类型、来源与目标版本、状态、标记阶段和正式库只读校验仍然生效。没有调整存储格式、IPC 或权限。

- [同秒反例与合法归档](https://github.com/kody1126/Libravion/blob/1c156cddae1cb76d64dbeb5e49641c56ae0e75e4/apps/desktop/src-tauri/src/updates.rs#L2858-L2988) 将结算时间固定到标记的同一秒。旧代码加该反例退出 101。修复后同秒和更晚的缺失身份、空身份、近似名称等均拒绝。核对状态、标记、正式库、快照、归档各文件和历史目录。精确身份可清理标记，保留后写会话与消息。
- [旧格式夹具](https://github.com/kody1126/Libravion/blob/1c156cddae1cb76d64dbeb5e49641c56ae0e75e4/apps/desktop/src-tauri/src/updates.rs#L2990-L3068) 使用无 migration 字段的标记、无归档身份的旧结算和 SQLite 9。过期结算拒绝，合法结算归档后升级到 10。版本 10 缺失身份即使配旧标记也拒绝。[在途恢复](https://github.com/kody1126/Libravion/blob/1c156cddae1cb76d64dbeb5e49641c56ae0e75e4/apps/desktop/src-tauri/src/updates.rs#L3113-L3155) 另核对已有 pending 和标记字节保留。
- [命令、目录、退出码与合成断言](evidence/STAGE02-A2-FINAL-002.json) 均来自实施者本机。#45 与 #48 各在 `apps/desktop/src-tauri` 运行 `cargo test --offline --locked -- updates::tests:: session_lifecycle:: store::tests:: --test-threads=1`，各 58/58，过滤 316。#48 另单跑身份子集 4/4，包含在这 58 项内。两者 `cargo build --locked --offline --bin Libravion` 成功，#48 的 ARM64 文件含固定代码 SHA。
- #48 根目录 `npm run typecheck`、`npm run build`（1765 模块）、发布策略、离线模式和工作台外壳定向测试 21/21 均退出 0。原生目录 `python3 ../scripts/stage02-macos-smoke.py` 临时副本三轮隐藏冷启动与 SQLite 核验通过，每轮七项启动计数均为 0。前端、测试、脚本和锁文件未变，沿用上轮 Asuka 在 Linux 的 365/365。
- #45、#47、#48 各自上一 Head 到本轮代码的 `git diff --binary` 摘要均为 `c72f293e9e82cee57becb24d42f583374c43e310f40f0fdf479010f3dd1f27be`。两轮 B 相对 A、D 相对 B 与 C 试算组合的补丁分别完全相同，详见证据的 `scope_checks`。#46 未动。两条比较基线的 `git diff --check` 退出 0。

## 前轮整改及独立复核结论

[Asuka 原始整改](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090861728) · [WP-029 进度](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090931969) · [集中收尾](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091769409) · [首轮交付回执](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091687230) · [首轮自测记录](https://github.com/kody1126/Libravion/blob/1029989b7c9df69f24445e15dd1cfe34b59b9976/docs/delivery/evidence/STAGE02-DAILY-WORKBENCH.json)

[第二轮交付](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8092030219) 的[原始证据](https://github.com/kody1126/Libravion/blob/4e4c2234e1074bbdc07450bf697f3b307ec36f5e/docs/delivery/evidence/STAGE02-WP029-CLOSURE.json) 保持原字节。下表记录前轮问题和独立结论，最新 A2 增量以上节为准。

| 问题 | 复验入口与结果 | 独立状态 |
| --- | --- | --- |
| #45 A1 | [跨宿主选择测试](https://github.com/kody1126/Libravion/blob/765797c76cd2561e32154011f60e6d886085e4f2/apps/desktop/test/stage02-project-session-tree.test.mjs#L230)。保留六组顺序，增加同项目同本地编号的两个回执顺序，以及选择回执未返回时改选已有会话。检查原生目标、消息、写入顺序、焦点、重启位置与零重放。 | [Asuka 通过](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8092609935) |
| #45 A2 | [未结算标记与恢复故障注入](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091789225) 覆盖缺失、损坏和空状态以及多轮中断。 | [仅余结算身份](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8092609935)，本轮已修，待复验 |
| #45 A3 | [备份保护](https://github.com/kody1126/Libravion/blob/765797c76cd2561e32154011f60e6d886085e4f2/apps/desktop/src-tauri/src/session_lifecycle.rs#L44)。文件或父目录同步失败阻止迁移。单独升级与待安装更新两条路径均保留原数据。 | [Asuka 通过](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8092609935) |
| #45 A4 | 沿用预检和搜索回归。确认 SQLite 10、Preview 2、原生弹窗、中文状态、焦点、取消、组合输入及回车。 | [原范围通过](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091254750) |
| #46 C1 | [账号与快捷栏联合验证](https://github.com/kody1126/Libravion/blob/765797c76cd2561e32154011f60e6d886085e4f2/apps/desktop/test/stage02-accounts.test.mjs#L365)。Cursor/Grok 探测切换、旧账号、离线和连接身份不明均不得推断登录、计费或可用模型。Codex 检查连接版本和时效。 | [原范围通过](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091514376) |
| #46 C2 | [重连验证](https://github.com/kody1126/Libravion/blob/765797c76cd2561e32154011f60e6d886085e4f2/apps/desktop/test/stage02-accounts.test.mjs#L440)。断开被拒、未证明、超时、迟到回执与重复点击不得触发多余的连接。验证手动断开证明和新连接身份。 | [原范围通过](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091514376) |
| #47 依赖 | #45 是 #47 的祖先。#48 包含 #47 和未改动的 #46。 | [B、C、D 原范围通过](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8092609935) |

结算证据不足时保留现场并阻止打开空库。确认归档时不重放旧镜像，保护结算后新增的会话和消息。恢复验证使用合成数据。

## 评审顺序与重叠范围

[#45](https://github.com/waynewayne893/Libravion/pull/45) 与 [#46](https://github.com/waynewayne893/Libravion/pull/46) 分别从固定集成输入出发。[#47](https://github.com/waynewayne893/Libravion/pull/47) 在 [#45](https://github.com/waynewayne893/Libravion/pull/45) 上接入会话能力。[#48](https://github.com/waynewayne893/Libravion/pull/48) 保留三批提交与作者历史，并增加联调修复和原生验证脚本。合入顺序由 Human 决定。审阅 B 时以最新 A 为输入，审阅组合时注意已包含各批提交，避免重复应用补丁。未改动主仓分支、Tag、Release 或 Stage 01 候选。

| 批次 | 分支与范围 | 代码 SHA | 交付 Head 或证据 | 增量范围 |
| --- | --- | --- | --- | --- |
| [#45](https://github.com/waynewayne893/Libravion/pull/45) A | `collab/stage02-wp021-workbench-001` · 021/022/027 | `b2c2891eae9329ba09c37a5b16022964a3f52398` | [同代码提交](https://github.com/kody1126/Libravion/commit/b2c2891eae9329ba09c37a5b16022964a3f52398) | [31 文件，+3158/−400](https://github.com/kody1126/Libravion/compare/8ae6c3433dce643f282cd8650707f000cc1a183e...b2c2891eae9329ba09c37a5b16022964a3f52398) |
| [#47](https://github.com/waynewayne893/Libravion/pull/47) B | `collab/stage02-wp023-conversation-001` · 023/024/028 | `bbbc362e3db2a1ebd19b9da238d7586247e52099` | [同代码提交](https://github.com/kody1126/Libravion/commit/bbbc362e3db2a1ebd19b9da238d7586247e52099) | [22 文件，+1088/−211](https://github.com/kody1126/Libravion/compare/b2c2891eae9329ba09c37a5b16022964a3f52398...bbbc362e3db2a1ebd19b9da238d7586247e52099) |
| [#46](https://github.com/waynewayne893/Libravion/pull/46) C | `collab/stage02-wp025-accounts-001` · 025/026 | `20738f9720706c1150a6310fbc97630b56d3381e` | [`ddea570aa07b98ca3898bcf62bc838b222783fc1`](https://github.com/kody1126/Libravion/blob/ddea570aa07b98ca3898bcf62bc838b222783fc1/docs/delivery/STAGE02-WP025-026.md) | [16 files changed, 1335 insertions(+), 270 deletions(-)](https://github.com/kody1126/Libravion/compare/8ae6c3433dce643f282cd8650707f000cc1a183e...ddea570aa07b98ca3898bcf62bc838b222783fc1) |
| [#48](https://github.com/waynewayne893/Libravion/pull/48) D | `collab/stage02-wp029-candidate-001` · 029 | `1c156cddae1cb76d64dbeb5e49641c56ae0e75e4` | [本轮证据](evidence/STAGE02-A2-FINAL-002.json)，最终 Head 见 #38 | [组合差异](https://github.com/kody1126/Libravion/compare/8ae6c3433dce643f282cd8650707f000cc1a183e...1c156cddae1cb76d64dbeb5e49641c56ae0e75e4) |

首轮 K-0 至 K-3 的直接输入都是 `c191bea44265433313ee2bbe2c133a92e620b4c1`。已核对四个 PR 均合入 Stage 02。复用[既有独立验收](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090145360)的 314 项组合回归与 66 项探针，不重复计入本批。

| 已合并组件 | 原 PR Head | 证据 |
| --- | --- | --- |
| [#41](https://github.com/waynewayne893/Libravion/pull/41) K-0 搜索 | `3a0ce84ca6b9755c593f71fdea8bd714ea3566f0` | [原始记录](https://github.com/kody1126/Libravion/blob/8ae6c3433dce643f282cd8650707f000cc1a183e/docs/delivery/STAGE02-SESSION-SEARCH-001.md) |
| [#42](https://github.com/waynewayne893/Libravion/pull/42) K-1 快捷键 | `0e4341d576345b3885ba3f08154ec393cea496cb` | [原始记录](https://github.com/kody1126/Libravion/blob/8ae6c3433dce643f282cd8650707f000cc1a183e/docs/delivery/STAGE02-COMPOSER-SHORTCUTS-001.md) |
| [#43](https://github.com/waynewayne893/Libravion/pull/43) K-2 执行可视化 | `007148ae684ec6391da6a86adb07f0c45f7ec3ce` | [原始记录](https://github.com/kody1126/Libravion/blob/8ae6c3433dce643f282cd8650707f000cc1a183e/docs/delivery/STAGE02-EXEC-VISIBILITY-001.md) |
| [#44](https://github.com/waynewayne893/Libravion/pull/44) K-3 活动模型 | `4402838f03bbae6592045e145d85f2e685732666` | [原始记录](https://github.com/kody1126/Libravion/blob/8ae6c3433dce643f282cd8650707f000cc1a183e/docs/delivery/STAGE02-GLOBAL-ACTIVITY-MODEL-001.md) |

## 需求、入口和边界

下表由 kody1126 负责实施，Asuka 负责独立审计，Human 保留最终验收。范围按产品成熟度 Stage 02 划分。未启动自动编排、服务器、跨设备同步或 PowerContext。

| v0.2 / 工作包 | 产品入口和已实现行为 | 依赖、验证与剩余限制 |
| --- | --- | --- |
| 02.1 / WP-021 | 侧栏普通会话和项目共用一个编辑器。按 Agent、后端会话和项目定位。切换时保留未发送内容、消息与任务。 | A、D。SQLite 与 Preview 各自继续拥有原消息。草稿仅驻留内存，重启后只恢复已保存的位置和历史。 |
| 02.2 / WP-022 | 在首页或项目内选择会话目标，首次提交后按宿主创建回执进入新会话。项目可展开、折叠和定位，同名项目按稳定标识区分。 | A 依赖 021。Human 已移交原 MiniMax 范围。创建、选择及相关写入有序，九组顺序、返回首页及切换到已有会话的场景验证重启和不串发。 |
| 02.3 / WP-023 | 会话正文显示流式回复。在最近轮次展开「执行过程」查看实际事件、工具状态、变更数量、审批、错误与中断。 | B 复用 [#43](https://github.com/waynewayne893/Libravion/pull/43) 和 WS02。限宿主上报范围。未提供的公开思考摘要、计划与补丁正文均标明未报告或明细不可用。内部标记不进入展示，原文仍在原账本。 |
| 02.4 / WP-024 | 右上角全局 Agent 活动可定位后台会话。含运行、等待、审批、停止待确认、失败及未知状态。取消前复核目标和当前权限。 | B、D 复用 [#44](https://github.com/waynewayne893/Libravion/pull/44)。支持既有 Codex 与 Preview 并发，Preview 使用单个发送槽。仅代表已观察的任务。只读核对和恢复原会话沿用现有宿主能力，不自动重发、续跑或批准。 |
| 02.5 / WP-025 | 「账户与设置 → 设置 → Agent 与账户」，也可由底栏进入。分别查看安装、入口、连接、授权和运行条件。 | C、D。五个适配器覆盖六个产品名。重连持锁核实退出，未知和迟到回执均阻止后续连接。各平台限制见下表。 |
| 02.6 / WP-026 | Google 主账户与各 Agent 授权分开。设置和快捷栏复用同一证据，资源字段按来源和时效显示。 | C 依赖 025。无来源、已过期或连接版本不符时标记未知或历史信息。没有新增真实 OAuth、额度查询或跨设备同步服务。 |
| 02.7 / WP-027 | 左上角「搜索」按项目、标题及 Agent 定位，回车跳转。会话管理可移动、二次确认归档，在「已归档」恢复并打开。 | A、D 复用 [#41](https://github.com/waynewayne893/Libravion/pull/41)。Human 已移交原 DSH 范围。限制运行中、隔离、未决和受工程绑定的操作。验证消息、原生身份、所属项目和选择持久化。 |
| 02.8 / WP-028 | 首页和续聊共用快捷键提示。Enter 发送，Shift+Enter 换行，macOS 支持 Command+Enter，Windows 支持 Ctrl+Enter。模型与思考强度按可用目录显示。 | B、C、D 复用 [#42](https://github.com/waynewayne893/Libravion/pull/42)。限制空白、超长、组合输入、重复按键及禁用操作。验证窄窗、主题、滚动、搜索取消和焦点返回。系统级中文输入法仍须实机验证。 |
| 02.9 / WP-029 | 组合候选、差异、脚本、分平台验证、回滚说明和本清单。 | D 依赖 A/B/C。已具备独立审计输入。日常替代原生客户端和增量发布资格仍待 Human 决定。 |

## 连接和账号的判定

| 产品 | 用户可以核对的内容 | 保留条件 |
| --- | --- | --- |
| Google | 工作台主身份、登录进度、取消、重试和退出 | 不向任何 Agent 授权。真实登录需要单独配置和授权。 |
| Codex | 命令发现、连接、ChatGPT 身份、宿主上报的额度窗口及用量 | 要求账号快照与当前连接版本一致且未过期。发现可执行文件或持有 API Key 均不能替代授权。 |
| DeepSeek Harness | 安装、入口发现和手动重连，登录在原应用完成 | 只有已验证的模型目录分组可说明计费类型。历史回复无法证明当前授权或余额。 |
| Antigravity | 独立官方授权入口和手动重连 | 启动权限、隔离状态与新鲜回执分别检查。未触发读取用户配置的探测。 |
| MiniMax Code | 官方状态、登录与订阅来源 | 未确认订阅时不放行。无按量付费回退，不推算余额。 |
| Cursor 与 Grok Build | 共用一个 `cursor-agent` 适配器，展示当前发现的 `cliKind` | 当前宿主没有把连接身份绑定到产品。设置和快捷栏统一保留未知，拒绝以该目录选择模型或发送。解除限制需可信的运行时身份与时效证据。 |

重连期间锁住操作。只有收到明确的手动断开回执且没有运行实例、传输、作业或待接动作，才可继续尝试连接。离线、证据冲突、超时或取消时停止。15 秒超时只撤回后续操作许可，无法证明原生操作已终止。

## 接口、数据与安全

- **导航与历史**。现有 `workspace` 结果增加 `sessionDirectory`，只返回导航所需元数据。消息仍在原账本内。旧宿主缺少版本证明时禁用写操作。Codex 在 `workspace`、Preview 在 `native_preview_request` 处理 `sessionLifecycle`。Preview 通过 `newInProject` 创建指定归属的会话。移动与归档核对原归属、目标、身份、版本、轮数、活动和互锁条件。移动只变更工作台归属，不改变原生执行目录。
- **并发与回执**。创建、选择和更改持久化位置的操作按序写入。Preview 需要显式确认 SQLite 中的 Codex 选择已清空。旧回执不能覆盖新位置。丢失发送回执时，活动保留待核对状态。只有新证据匹配原请求才更新结果，清空输入还要求草稿版本吻合。历史载入和页面重挂载不自动重发。
- **执行与停止**。沿用 WS02 的运行时、会话、请求、线程和轮次证据。消息正文与执行摘要分开，已压缩事件不回填。仅为展示过滤内部提醒和协议标记，账本保持原文。绘制和点击停止按钮时都核验任务版本、所有权、宿主能力和审批状态。迟到、重复、隔离或证据不完整时拒绝操作。
- **持久化**。SQLite v9 → v10 使用 `session_lifecycle` 保存归档与版本，迁移前执行 SQLite 备份、完整性和外键检查、文件和父目录同步。失败须保留旧库并中断升级。Preview v1 首次写入前按原字节备份，账本升至 v2，WS02 快照仍为 v1。更新器持久化版本为 2。迁移和恢复都需要额外磁盘空间。
- **恢复**。保留原失败库。先在恢复归档内校验和迁移快照副本，原快照与迁移副本分别记录摘要。换入前、重试时和打开后结算前再次验证。合成用例覆盖六个中断点、旧 swapped 标记、四类证据冲突和备份目录同步失败。冲突时停止，不删除恢复现场。进程内注入未覆盖物理断电和 NTFS 持久性。
- **准入**。AUTH-B3 保持 REJECTED，AUTH-B4-T1A 保持 HOLD。未访问 Human 账本、凭据或真实账号，未运行真实 Provider、付费请求或登录流程。未改变签名与发布权限。

## 第二轮历史自测记录

[机器可读清单](https://github.com/kody1126/Libravion/blob/4e4c2234e1074bbdc07450bf697f3b307ec36f5e/docs/delivery/evidence/STAGE02-WP029-CLOSURE.json) 的 `code_paths` 记录每个代码差异文件，`local_runs` 给出精确命令、工作目录、源码版本、退出码和结果，`prior_diagnostics` 保留早期失败，`native_smoke` 列出三轮断言及计数器。该文件 SHA-256 为 `125f2eb4525a0eaabe1667420f23dd9f75dda6c55d48e1e9c47fa1e1793047f5`。以下都是实施者本机结果，无 GitHub CI 结论。各行有重叠，不能相加。

| 范围 | 实际命令或记录 ID | 退出码 | 结果 |
| --- | --- | --- | --- |
| 前端构建，仓库根目录 | `npm run typecheck`、`npm run build` | 均 0 | 复用未变锁文件和依赖，TypeScript 通过，Vite 1765 模块 |
| 前端组合 | `npm test` | 0 | 365/365，跳过 0。含会话、账户、审批、发布策略、焦点与输入回归 |
| UI 与 IPC | D-ipc · `node --test` 五个测试文件 | 0 | 上述用例的 59/59。真实 React 组件和合成 IPC，覆盖双通道、晚到事件、离线及拒绝控制 |
| Rust 定向组合 | D-rust · `cargo test --offline --locked` 加清单中的逐项过滤器 | 0 | 122/122，另有 251 项被过滤。覆盖存储、迁移、恢复、生命周期、权限与原生门禁 |
| A2/A3 恢复与备份 | A-rust · `cargo test --offline --locked -- updates::tests:: session_lifecycle:: store::tests:: --test-threads=1` | 0 | [#45 的 57/57](https://github.com/kody1126/Libravion/blob/8ff28b668607dc2430c9002a7c4bebd035a886f0/docs/delivery/STAGE02-A-WORKBENCH.md)，含恢复和备份专项 8/8。组合原生树与 A 一致，D-rust 也覆盖这些用例 |
| macOS arm64 | `cargo build --locked --offline --bin Libravion` | 0 | Mach-O 调试构建，21 条警告 |
| Tauri 与 SQLite | `python3 ../scripts/stage02-macos-smoke.py` | 0 | 隐藏窗口冷启动 3/3、退出后持久化检查 3/3 |
| Windows 交叉检查 | `cargo check --offline --locked --target x86_64-pc-windows-gnu --tests` | 0 | 测试目标编译检查，1 条警告。未运行 |
| Windows 交叉构建 | `cargo build --locked --offline --target x86_64-pc-windows-gnullvm --bin Libravion` | 0 | LLVM-MinGW UCRT，PE32+ x86-64 调试构建，4 条警告。未运行 |
| 源码和依赖 | D-integrity · `git diff --check`、`git diff --quiet`、`git merge-base --is-ancestor` | 均 0 | 验证 A → B → D 和 C → D 历史、原生目录一致、D 前端源码未变、独立账号文件未变 |

原生命令在 `apps/desktop/src-tauri` 下运行。环境和交叉编译器参数见清单。上表的 D 组合验证全部在本次固定代码上执行。前端产物与第一轮摘要相同。两份调试构建均重新链接，嵌入本次代码 SHA，未上传二进制文件。首次隐藏测试在普通沙箱内等待 75 秒超时，脚本退出 1。获准使用原生桌面测试环境后，按相同命令隔离重跑三轮，均退出 0。

首轮组合测试曾为 340/341，更新已变更的版本和交互断言后通过。丢失回执探针也曾暴露过期待核对状态，已修复。合成宿主编译错误已修正。非测试构建曾因引用测试依赖退出 101，已在 [#45 修复并同步 B、D](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091504721)。Windows MSVC 缺少 SDK 头文件，传统 GNU 链接缺少 `libgcc` 与 `libgcc_eh`，均退出 101。改用 gnullvm 验证链接，不据此推论 MSVC、WebView2 或安装包可用。

### macOS ARM64 实际交互范围

[测试宿主](https://github.com/kody1126/Libravion/blob/765797c76cd2561e32154011f60e6d886085e4f2/apps/desktop/scripts/stage02-macos-smoke.py) 将原生工程复制到临时目录，注入合成 SQLite 夹具与[交互脚本](https://github.com/kody1126/Libravion/blob/765797c76cd2561e32154011f60e6d886085e4f2/apps/desktop/scripts/stage02-macos-ui.js)。使用生产前端构建、原有 Tauri IPC 和隐藏的非激活隐私 WKWebView。指定独立数据路径和 `LIBRAVION_GUI_NO_PROVIDER=1`，每轮退出时检查七个 Provider 与授权启动计数器，结果均为 0。键盘事件由脚本生成。

| 冷启动 | 窗口 | 实际操作和判定 |
| --- | --- | --- |
| 1 | 1280 × 800 | 打开历史、过滤内部提醒、离线保留草稿、搜索弹窗取消与焦点、输入法组合回车保护、回车跳转、活动定位、移动归属和确认归档。 |
| 2 | 800 × 560 | 归档列表恢复、定位原会话、确认草稿未写入磁盘、切换明暗主题、展开活动和三栏、Esc 收起、检查五张账号卡与离线门禁。 |
| 3 | 1280 × 800 | 验证重启后仍打开已恢复会话，位置、内容与布局正确。 |

每轮结束后检查 SQLite 完整性、外键、所属项目、原线程、请求、消息和归档版本。未验证签名安装包、物理键盘、系统中文输入法或真实账号。

## 独立验收与下一步

- [Asuka 首轮记录](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090861728) 覆盖 A1–A4 与 C1–C2。实施者已在原 PR [提交定向修复](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091430991)，其后[修正应用构建](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091504721)。
- [A4 独立复验](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091254750) 通过 #45 的 16/16 和 #47 的 6/6。[C1/C2 独立复验](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091514376) 通过 #46 的 331/331 和 32/32 额外探针。Asuka 的合并建议只覆盖 #46 的独立范围。
- [Asuka 最新意见](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8092609935) 已收敛到 A2。请仅增量检查修复、原生正反例和最终组合树。若今后获 Human 合并授权，建议只引入一次 #48，保留三批提交历史。
- Stage 01 单独推进。Asuka 报告与 `2057d692` 的只读比较涉及 `HANDOFF.md`、`main.rs`、`updates.rs` 冲突。恢复与互锁次序待另行授权，本轮未处理。

## 版本说明和回滚

本批沿用开发版本，新增统一的会话树、跨项目搜索与生命周期管理、对话内执行信息、全局任务定位、连接及账号管理。使用新存储结构后，旧二进制不能直接打开已升级数据。当前交付为待审源码及证据，不具备正式升级、签名安装和发布资格。

1. 未动数据时，保留候选分支和证据，切回已授权基线构建。不得重写共享分支或将叠加 PR 重复回退。
2. 已打开新版时，先停止工作台进程和写入。隔离保全当前完整数据目录，包含 SQLite 主文件、WAL/SHM（若存在）、Preview 账本、更新状态、快照和 `updater/recovery` 中的失败库、迁移副本及恢复标记。不要删除冲突标记，也不要就地降级。
3. 在独立副本核实对应版本的 `<库名>.pre-stage02-v<版本>-<时间>.bak` 和 `native-preview/preview.v1-<旧文件摘要前24位>.bak`。两者按需产生，不能假定来自同一时刻。对照记录验证来源和字节内容。缺件、冲突或升级后有新增数据时，先保留并对账，停止覆盖操作。
4. 在隔离目录用匹配版本复核 `PRAGMA integrity_check`、`PRAGMA foreign_key_check`、项目归属、会话及消息数量、请求和原生身份、归档状态及重启选择。由 Human 确认数据完整性、可接受的恢复点和版本后再决定是否恢复。未对用户真实数据执行回滚。

## Human 验收清单

- [ ] 核对 #48 固定交付 SHA、证据和 Asuka 复验结论。通过后用新数据根做 NO_PROVIDER 源码预览。跨阶段集成、合并与发布分别另行决定。
- [ ] 在隔离工作区打开主界面，创建普通与项目会话，输入不同草稿并快速切换。用 ⌘/Ctrl+K 定位同名项，移动、归档、重启、恢复并核对历史。
- [ ] 在真实 macOS 输入法及 Windows WebView2 上检查中文候选上屏、换行、平台快捷键、长消息、重复按键、窄窗、缩放、主题和焦点。检查离线时禁用操作与错误提示。
- [ ] 用授权的合成副本验证旧版升级、启动中断、恢复互锁及回滚，检查 NTFS 耐久性和安装程序。正式签名或分发需另行决定。
- [ ] 仅在另行批准账号、运行范围与费用后，核对 Google 和各 Agent 的登录、退出、授权、资源来源、连接切换与真实消息。确认未知信息不会放行。
- [ ] 获准后以两个可运行的原生 Agent 验证并发、流式回复、公开执行信息、审批、停止及只读核对。切换项目不误停、不重发，断线后有证据才恢复状态。由 Human 评价是否可在日常使用中替代反复切换客户端。
