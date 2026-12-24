# CODEX-CAPABILITY-MATRIX · Codex 接入路线能力对比矩阵

> LIBRAVION-ARCH-001-R01 · RESEARCH ONLY · 查询日期 2026-12-12 · 状态 READY FOR HUMAN REVIEW
> 证据编号与来源登记见 [技术调查 §2](CODEX-ADAPTER-RESEARCH.md#2-证据来源登记)。本文件只给结论与证据编号。

## 1. 图例与阅读须知

| 符号 | 含义 |
| --- | --- |
| ✓ | 支持 |
| ◐ | 有限支持。限制写在单元格内或证据列 |
| ✗ | 不支持，或官方未提供 |
| ? | 未知。文档与接口定义未说明，或本轮无法验证 |

| 列 | 接入路线 | 执行层 |
| --- | --- | --- |
| AS | Codex App Server（stdio，JSON-RPC） | 本地 Harness 调用 |
| EX | `codex exec --json` | 本地 Harness 调用 |
| SDK | TypeScript SDK（包装 EX）与 Python SDK（包装 AS） | 本地 Harness 调用 |
| CLI | 交互式 `codex` | 本地 Harness 调用 |
| CLOUD | Codex Cloud，程序化入口为 `codex exec --cloud` 与 `--cloud resume` | 厂商原生云端执行 |
| SIWC | Sign in with ChatGPT 令牌直连 Responses API，不带 Codex Harness | 云端模型推理 |

阅读须知：

- 单元格描述的是接口面是否存在，证据等级为 E0 或 E1。任何路线的账户实际可用性都未验证，矩阵不表示准入。
- 适用版本：官方文档在线版、本机 CLI 0.175.0、官方源码 `rust-v0.175.0`。最新发布为 0.177.3，其接口面未取得。
- 「证据」列给出等级与编号。标「未测」的项没有任何运行证据。

## 2. A · 原生会话

| 编号 | 能力 | AS | EX | SDK | CLI | CLOUD | SIWC | 证据 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | 发现现有会话 | ✓ `thread/list` | ✗ 只能按 ID 或 `--last` 恢复 | ◐ TS ✗，PY 经 AS | ◐ resume 选择器，`--include-non-interactive` | ? 无列表接口 | ✗ | E0 O01；E2 L03、L04 |
| A2 | 按项目或工作目录筛选 | ✓ `cwd` 精确匹配，`projectId` | ✗ | ◐ 仅 PY | ◐ TUI 按目录分组 | ? | ✗ | E0 O01；E1 L05 |
| A3 | 按来源客户端筛选 | ✓ `sourceKinds`，默认只列交互式来源 | ✗ | ◐ 仅 PY | ◐ | ? | ✗ | E0 O01 |
| A4 | 按账户作用域筛选 | ✓ `currentAccountOnly` | ✗ | ◐ 仅 PY | ◐ 0.168.0 起 | ✗ | ✗ | E1 C09；E0 O28 |
| A5 | 读取历史 | ✓ `thread/read`、`thread/turns/list`、`thread/items/list` | ✗ | ◐ 仅 PY | ◐ TUI 查看 | ? | ◐ 自有存储，`store: false` 下可用 | E0 O01、S10 |
| A6 | 创建会话 | ✓ | ✓ | ✓ | ✓ | ✓ `--cloud` | ◐ 应用自建 | E1 L05；E0 O07 |
| A7 | 恢复并继续对话 | ✓ `thread/resume` | ✓ `exec resume` | ✓ | ✓ `codex resume` | ✓ `--cloud resume <UUID>`，沿用原环境与模型 | ◐ 仅自定义提供方模式 | E0 O01、O07；E1 C06 |
| A8 | 接续其他官方客户端创建的会话 | ◐ 同一 `CODEX_HOME`、同一账户，须显式 `sourceKinds`，提供方不同会被拒 | ◐ 按 ID 恢复 | ◐ | ◐ | ? | ? | E0 O01；E1 C09；E2 L07 |
| A9 | 接续独立 `CODEX_HOME`（如 Orca）创建的会话 | ? 可指定 `CODEX_HOME`，未验证 | ? | ? | ? | ✗ | ✗ | E1 C10 |
| A10 | 接续 Codex Cloud 会话 | ✗ 协议无 Cloud 方法 | ✓ `exec resume --cloud` | ✗ TS 无 `--cloud`，PY 无 Cloud 方法 | ✓ `codex resume --cloud` | ✓ | ✗ | E1 L05、C08；E2 L03、L04 |
| A11 | 分叉、归档、重命名、删除 | ✓ | ◐ 仅 `fork` | ◐ 仅 PY 的 `thread_fork` | ✓ `fork`、`archive`、`unarchive`、`delete` | ✗ 不支持 `fork` | ✗ | E1 L05、C05；E2 L02、L03 |
| A12 | 多个独立会话并行管理 | ✓ 线程彼此独立 | ✓ 多进程 | ✓ | ? | ✓ 每个任务独立工作区 | ✗ | E0 O01、O04 |
| A13 | 本地与云之间交接 | ✗ | ✗ | ✗ | ✗ 文档明确不支持 | ✗ | ✗ | E0 O12 |
| A14 | 直接读取本地存储文件 | ? 文件存在，格式非稳定接口，部分为 zst | ? | ? | ? | ✗ | ✗ | E2 L07；E0 O10；E1 C10 |
| A15 | 接管另一客户端已打开的会话 | ? 接口有 `canAcceptDirectInput`，行为未验证 | ? | ? | ? | ? | ? | E1 L05 |

## 3. B · 程序化控制

| 编号 | 能力 | AS | EX | SDK | CLI | CLOUD | SIWC | 证据 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B1 | 提交任务 | ✓ `turn/start` | ✓ | ✓ | ◐ 交互输入，或 `codex queue` 投递到线程 | ✓ `exec --cloud` | ◐ 只有模型推理，Agent 循环须自建 | E0 O01、O07、S09；E2 L02 |
| B2 | 流式执行事件 | ✓ 通知 | ✓ JSONL | ✓ | ◐ 仅界面 | ✓ 与 EX 相同的事件流 | ◐ Responses 流 | E0 O01、O07；E1 C02、C05 |
| B3 | 结构化执行结果 | ✓ `outputSchema` | ✓ `--output-schema`、`-o` | ✓ TS | ✗ | ✗ `--cloud` 不接受 `--output-schema` | ? 预览限制未列 `text.format` | E0 O01、O07、S10；E1 C05 |
| B4 | 工具审批交 Human 授权 | ✓ 服务端请求 | ✗ 自动拒绝 | ? TS 无处理，PY 未核对 | ✓ 交互提示 | ✗ CLI 入口下等待审批即报错 | ✗ | E1 C03、C04、L05；E0 O01 |
| B5 | 自动审批 | ✓ `auto_review`、`guardian_subagent`，不是 Human | ◐ `--approve-for-me` | ? | ◐ `--approve-for-me` | ? 云端按服务端策略 | ✗ | E1 L05；E2 L03；P05 |
| B6 | 中断当前回合 | ✓ `turn/interrupt` | ◐ Ctrl+C 转为中断请求 | ◐ AbortSignal 终止子进程 | ✓ 按键 | ◐ 同 EX，未验证云端是否停止 | ✗ | E0 O01；E1 C04、C11 |
| B7 | 运行中追加指令或排队 | ✓ `turn/steer`；队列只在实验面 | ✗ | ? | ✓ 交互输入 | ? | ✗ | E0 O01；E1 L05 |
| B8 | 恢复中断后的会话 | ✓ | ✓ | ✓ | ✓ | ✓ VM 状态保留 7 天 | ◐ | E0 O01、O04 |
| B9 | 归档、删除 | ✓ | ✗ | ◐ 仅 PY | ✓ | ? | ✗ | E1 L05；E2 L02 |
| B10 | 区分会话结束、回合结束、执行失败 | ✓ 三者各有事件 | ◐ 有回合事件与错误事件，会话结束即进程退出 | ◐ | ✗ | ◐ 同 EX | ◐ 只有 `response.completed` | E0 O01、S09；E1 C02 |
| B11 | 区分失败类型 | ✓ `CodexErrorInfo` | ◐ 错误消息，结构化程度未核对 | ◐ | ✗ | ◐ 另有提交前的 `-32602` 预检拒绝 | ✓ `subscription_sharing_*` 错误码 | E1 L05、C05；E0 S11 |
| B12 | 确定性失败信号 | ◐ JSON-RPC 错误码 | ✓ 退出码 1 | ◐ 抛异常 | ✓ 退出码 | ✓ 同 EX | ◐ HTTP 状态 | E1 C04；E0 S11 |
| B13 | 回合结束的外部通知 | ? 未说明对 App Server 回合是否生效 | ◐ hooks；`notify` 未说明对 exec 是否生效 | ? | ✓ `notify`、hooks | ✗ 未发现云端回调 | ✗ | E0 O26、O10 |
| B14 | Windows 沙箱就绪检查与安装 | ✓ `windowsSandbox/readiness`、`setupStart` | ◐ `codex sandbox` | ? | ◐ | ✗ 非本地 | ✗ | E0 O01、O24；E2 L02 |
| B15 | 图片输入 | ✓ | ✓ `-i` | ✓ | ✓ | ✓ 单次不超过 4 MiB | ? | E1 L05、C05；E2 L03 |

## 4. C · 账户与算力

| 编号 | 能力 | AS | EX | SDK | CLI | CLOUD | SIWC | 证据 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | 使用现有消费者订阅 | ✓ | ✓ | ✓ | ✓ | ✓ 必需 | ✓ 按资格 | E0 O02、O11、S02 |
| C2 | 第三方应用经官方路径使用 ChatGPT 登录 | ◐ 自定义提供方加 SIWC 令牌 | ◐ 同左，依赖已弃用的 `-c` | ? | ◐ | ✗ | ✓ | E0 S15、S03；E1 C11 |
| C3 | 第三方应用使用 App Server 内置登录 | ◐ 本地与开源应用可继续使用，商业或托管服务不允许 | ◐ 同左 | ◐ | 不适用，官方客户端 | 不适用 | 不适用 | E0 O01 |
| C4 | 需要额外 API Key | 否 | 否 | 否 | 否 | 否 | 否，需 OAuth 客户端注册 | E0 O02、S03 |
| C5 | 独立 API 计费路线 | ✓ `apikey` | ✓ | ✓ | ✓ | ✗ | ✗ | E0 O02、O11 |
| C6 | 企业程序化凭据 | ✓ access token | ✓ `CODEX_ACCESS_TOKEN` | ? | ✓ | ? | ✗ | E0 O16 |
| C7 | 读取额度、限流状态、重置时间 | ✓ `account/rateLimits/read` | ✗ | ? PY | ◐ TUI 的 `/status` | ? | ✗ | E0 O01、O11；E1 L05 |
| C8 | 额度变更推送 | ✓ `account/rateLimits/updated` | ✗ | ? | ✗ | ? | ✗ | E0 O01；E1 L05 |
| C9 | 用量读取 | ✓ `account/usage/read` | ✗ | ? | ◐ 用量面板链接 | ? | ◐ 仅链接 | E0 O01、S12 |
| C10 | 本机当前账户实际可用性 | ? | ? | ? | ? | ? | ? | 未测 |

## 5. D · 原生云端执行

| 编号 | 能力 | AS | EX | SDK | CLI | CLOUD | SIWC | 证据 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D1 | 程序化发起云端任务 | ✗ | ✗ 本地执行 | ✗ | ✓ 交互式 `codex --cloud` | ✓ `exec --cloud` | ✗ | E0 O28；E1 C05；E2 L03 |
| D2 | 查询云端任务状态 | ✗ | ✗ | ✗ | ? | ◐ 只能附着到线程读事件流，无查询接口 | ✗ | E1 C05、L05 |
| D3 | 接续云端任务 | ✗ | ✗ | ✗ | ✓ | ✓ `--cloud resume` | ✗ | E2 L03、L04；E1 C05 |
| D4 | 取消云端任务 | ✗ | ✗ | ✗ | ◐ | ◐ Ctrl+C 转中断，未验证 | ✗ | E1 C04、C05 |
| D5 | 列出云端任务 | ✗ | ✗ | ✗ | ✗ 文档仅列 macOS 与 Linux 的实验功能 | ✗ 程序化不可 | ✗ | E0 O15；E2 L06 |
| D6 | 关联 GitHub 或 GitLab 仓库 | 不适用 | 不适用 | 不适用 | 不适用 | ✓ 已连接账号的仓库 | ✗ | E0 O03、O04 |
| D7 | 获取云端任务交付物 | ✗ | ✗ | ✗ | ? | ◐ 事件流含文件变更，diff 与 PR 未在 CLI 路径验证 | ✗ | E1 C02、C05；E0 O03 |
| D8 | 本机关机后继续运行 | 不适用 | 不适用 | 不适用 | 不适用 | ◐ 文档有陈述，CLI 发起的任务未验证 | ✗ | E0 O03、O04 |
| D9 | 官方事件或回调触发后续工作流 | 不适用 | 不适用 | 不适用 | 不适用 | ✗ 未发现 | ✗ | E0 O03、O04、O38 |
| D10 | 外部系统触发云端任务 | ✗ | ✗ | ✗ | ✗ | ✓ Slack、Linear、GitHub 评论、定时任务，均无 API | ✗ | E0 O22、O23、O21、O36 |
| D11 | 云端环境访问外部 API | 不适用 | 不适用 | 不适用 | 不适用 | ◐ 取决于环境网络设置与密钥 | ✗ | E0 O04；P08 |
| D12 | 云端任务中的审批 | ✗ | ✗ | ✗ | ◐ | ◐ 只能在交互式客户端处理 | ✗ | E1 C04 |

## 6. E · 跨 Agent 协作

| 编号 | 能力 | AS | EX | SDK | CLI | CLOUD | SIWC | 证据 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| E1 | Codex 作为 MCP 客户端 | ✓ | ✓ | ✓ 经配置 | ✓ | ? 云端可用插件工具，自定义 MCP 未核对 | ✗ | E0 O09、O04 |
| E2 | 工具级审批模式 | ✓ | ✓ | ✓ | ✓ | ? | ✗ | E0 O09 |
| E3 | 客户端提供动态工具 | ◐ 实验面 | ✗ | ? | ✗ | ✗ | ✗ | E0 O01；E1 L05 |
| E4 | 结构化任务输出 | ✓ | ✓ | ✓ TS | ✗ | ✗ | ? | 同 B3 |
| E5 | 生命周期钩子 | ✓ | ✓ | ✓ 经配置 | ✓ | ◐ 仅企业版的云端编排钩子 | ✗ | E0 O10；E2 L06 |
| E6 | 钩子阻断操作或继续回合 | ✓ | ✓ | ✓ | ✓ | ? | ✗ | E0 O10 |
| E7 | 回合结束调用外部程序 | ? 同 B13 | ◐ 同 B13 | ? | ✓ `notify` | ✗ | ✗ | E0 O26 |
| E8 | 把外部结果注入模型上下文 | ✓ `toolOutput`、`thread/inject_items`、动态工具响应 | ◐ 只能作为下一轮提示文本 | ◐ 仅 PY | ◐ | ◐ 作为恢复时的提示文本 | ✓ 应用自行回填工具输出 | E0 O01、S09；E1 L05 |
| E9 | Codex 作为 MCP 服务端被其他 Agent 调用 | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | E0 O08 |
| E10 | ACP | ✗ 未发现官方支持 | ✗ | ✗ | ✗ | ✗ | ✗ | E0 O38；E1 C13 |
| E11 | Codex 原生子 Agent | ✓ | ✓ | ✓ | ✓ | ? | ✗ | E2 L06；E1 C02、L05；E0 O11 |
| E12 | GitHub 工程交付衔接 | ✓ 本地 git，可更新线程 Git 元数据，可发起审查 | ✓ | ✓ | ✓ | ✓ 已连接仓库，`@codex review`，GitHub Action | ✗ | E1 L05；E0 O21、O34 |
| E13 | 连接远程 App Server | ✓ 可被 `--remote` 连接 | ✓ `--remote` | ? | ✓ `--remote` | ✗ 不能与 `--cloud` 同用 | ✗ | E1 C05；E2 L03；E0 O12 |
| E14 | 守护进程、队列、远程控制 | ◐ daemon 子命令，队列与远程控制在实验面 | ✗ | ? | ✓ `codex queue`、`remote-control` | ✗ | ✗ | E2 L02、L04；E1 L05 |

## 7. 各路线小结

| 路线 | 能做到 | 做不到 | 证据强度 |
| --- | --- | --- | --- |
| AS | 全部会话操作、审批、流式、结构化输出、额度读取与推送、注入外部结果 | 云端任务的任何操作 | E0、E1；接口定义来自本机 0.175.0 |
| EX | 一次性任务、JSONL 事件、结构化输出、按 ID 恢复、云端任务的发起与接续 | 审批交互、额度读取、运行中追加指令 | E0、E1；帮助输出 E2 |
| SDK | 与所包装的路线相同 | 不增加能力 | E0、E1 |
| CLI | 人工交互、审批、会话管理、远程控制 | 程序化事件与结构化输出 | E2 帮助输出；E0 |
| CLOUD | 本机关机后继续（文档陈述）、独立工作区、仓库关联、外部系统触发 | 公开查询接口、回调、结构化输出、分叉、CLI 入口下的审批 | E0、E1；无运行证据 |
| SIWC | 用用户订阅承担模型推理费用 | 云端执行、额度读取、任何 Harness 能力 | E0 |

## 8. 与能力四维的对应

下表把关键能力映射到 [共享契约](../../v5/shared-contract.md#capability-manifest-与-resource-status) 的 Support 与 Evidence 两维。Availability 一律为 UNKNOWN，因为本轮没有运行证据；Admission 一律为 PENDING，由 Human 裁定。Support 为 UNSUPPORTED 的项，预期准入为 BLOCKED，仍以 Human 裁定为准。

| 能力 | 路线 | Support | Evidence | 说明 |
| --- | --- | --- | --- | --- |
| 线程列出、读取、创建、恢复 | AS | NATIVE | STATIC_VERIFIED | 方法在稳定面 |
| 线程队列、搜索、设置更新 | AS | NATIVE | STATIC_VERIFIED | 仅实验面 |
| 审批请求与决定 | AS | NATIVE | STATIC_VERIFIED | 方法在稳定面 |
| 动态工具 | AS | NATIVE | STATIC_VERIFIED | 仅实验面 |
| 结构化输出 | AS、EX | NATIVE | STATIC_VERIFIED | |
| 回合中断 | AS | NATIVE | STATIC_VERIFIED | |
| 额度读取与推送 | AS | NATIVE | STATIC_VERIFIED | 依赖 ChatGPT 登录 |
| JSONL 事件与退出码 | EX | NATIVE | STATIC_VERIFIED | 源码与文档一致 |
| 云端任务发起与接续 | EX（`--cloud`） | NATIVE | STATIC_VERIFIED | 源码称内部预览，文档只记于 changelog |
| 云端任务查询、列表、回调 | CLOUD | UNSUPPORTED | DOCUMENTED | 文档索引无相关页面，协议无相关方法 |
| 本地会话交接云端 | 全部 | UNSUPPORTED | DOCUMENTED | 文档明确不支持 |
| Codex 作为 MCP 服务端 | 全部 | UNSUPPORTED | DOCUMENTED | 2026-09-05 移除 |
| Codex 作为 MCP 客户端 | AS、EX、CLI | NATIVE | STATIC_VERIFIED | 本机 E2 观测仅限功能标志清单 |
| 生命周期钩子 | AS、EX、CLI | NATIVE | STATIC_VERIFIED | 本机功能标志 `hooks` 为 stable 且启用；未实测钩子执行 |
| SIWC 套餐共享 | SIWC、AS（自定义提供方） | NATIVE | DOCUMENTED | 应用资格未定 |
| GitHub Action | CI | NATIVE | DOCUMENTED | API Key 计费；Windows runner 须 `unsafe` |
| ACP | 全部 | CUSTOM | DOCUMENTED | 无官方支持，须由 Libravion 自行映射 |
| 独立 `CODEX_HOME` 的会话接续 | AS | CONFIG | UNVERIFIED | 机制存在，行为未测 |

## 9. 待实测才能定值的单元格

A8、A9、A15、B8（CLOUD 保留期）、C7 至 C10、D2、D4、D7、D8、D12。B7 与 E1 的 CLOUD 列本轮不安排测试。测试与单元格的对应见 [实测计划 §8](CODEX-FEASIBILITY-TEST-PLAN.md#8-测试与矩阵单元格的对应)。
