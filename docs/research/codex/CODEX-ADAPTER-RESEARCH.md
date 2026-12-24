# CODEX-ADAPTER-RESEARCH · Codex 官方接入路线与技术调查

> LIBRAVION-ARCH-001-R01 · Codex Native Integration & Adapter Feasibility Research · 阶段 RESEARCH ONLY
> 配套文件：[能力矩阵](CODEX-CAPABILITY-MATRIX.md) · [候选架构](CODEX-ADAPTER-PROPOSAL.md) · [实测计划](CODEX-FEASIBILITY-TEST-PLAN.md)

## 0. 口径与前提

| 项 | 值 |
| --- | --- |
| Task ID | `LIBRAVION-ARCH-001-R01` |
| 查询日期 | 2026-12-12（所有在线文档均按此日期引用） |
| 本地输入基线 | 工作树分支 `chore/libravion-project-baseline-v0.2`，HEAD `124d7174ed75d59067b65b96c4fc150d5670d526`，工作树干净。HANDOFF 记录的已核验输入为 `main` @ `ed637c00109c206803b13dba512c190bf22c820f` |
| 任务记录核对 | 当前基线文档与 GitHub 仓库均未检索到 `ARCH-001` 的 Issue（`gh issue list --search ARCH-001` 返回空）。任务授权与验收条件以会话内任务说明为准，输入 SHA 未能在任务记录中核对 |
| 适用软件版本 | 官方文档在线版（页面无日期元数据，按查询日期记录）；本机 Codex CLI `0.175.0`（changelog 记 2026-12-09 发布）；官方源码 tag `rust-v0.175.0`；官方 changelog 最新 `0.177.3`（2026-12-11） |
| 执行环境 | Windows 11 build 22000（21H2），Git Bash |
| 本轮实际动作 | 查阅官方文档；只读下载并分析官方源码与接口定义；本机只读运行 `codex --version`、各 `--help`、`codex app-server generate-json-schema`、`codex features list`（后两项在隔离的空 `CODEX_HOME` 下运行）。未发起模型推理或云端任务，未安装软件，未读取任何凭据文件，未改动仓库既有文件 |
| 状态 | READY FOR HUMAN REVIEW |

### 0.1 证据等级（工作定义，待 Human 确认）

任务要求标注 E0–E2，但任务说明与当前基线文档都没有给出定义。本报告采用以下工作定义，并与 [共享契约](../../v5/shared-contract.md) 的 Evidence 维度对应：

| 等级 | 工作定义 | 对应契约 Evidence |
| --- | --- | --- |
| E0 | 官方文档原文陈述 | DOCUMENTED |
| E1 | 官方源码、本机二进制生成的接口定义、本机 CLI 帮助或功能清单所证实 | STATIC_VERIFIED |
| E2 | 授权范围内直接观察到的运行事实。本轮只做不触发推理的只读观测（版本号、帮助输出、schema 生成、隔离目录下的功能清单、目录名） | RUNTIME_VERIFIED（仅限注明的观测范围） |

E1、E2 只说明接口或机制存在，不说明当前账户可用或已获准（[WF5-INV-012](../../v5/shared-contract.md#协议不变量登记)）。

### 0.2 三层不混同

| 层 | 含义 | 本报告中的对应物 |
| --- | --- | --- |
| 本地 Harness 调用 | Agent 循环、工具执行、审批、会话存储在本机进程 | Codex CLI、`codex exec`、SDK、App Server |
| 云端模型推理 | 模型请求发往厂商模型服务 | 上述 Harness 内部的模型调用；SIWC 令牌直连 Responses API；API Key 直连 |
| 厂商原生云端执行 | Agent 循环与工具执行在厂商托管的虚拟机内 | Codex Cloud（网页、桌面、移动端、Slack、Linear、`codex exec --cloud`） |

### 0.3 证据编号

`O` 官方文档，`S` Sign in with ChatGPT 文档，`C` 官方源码，`L` 本机只读观测，`P` 项目内文档。编号在本目录四份文件中通用，登记表见 §2。

## 1. 结论速览

1. **原生会话与程序化控制最完整的官方入口是 Codex App Server。** 稳定接口面覆盖线程的列出、读取、创建、恢复、分叉、归档，回合的提交、流式事件、中断、追加指令，审批请求，结构化输出，以及额度读取与推送。但命令本身在 CLI 帮助中标 `experimental`，MCP server 迁移页写明「不支持生产负载」，而 App Server 文档自身又区分稳定面与实验面。这是一个需要 Human 知悉的成熟度分歧（§7-2）。
2. **`codex exec --json` 是最简单的后备路线。** 事件与退出码确定，支持结构化输出和按 ID 恢复。它不提供审批交互，收到审批请求会立即拒绝，也没有额度接口。
3. **SDK 不提供额外能力。** TypeScript SDK 是 `codex exec --experimental-json` 的进程包装；Python SDK 是本地 App Server 的 JSON-RPC 客户端。
4. **Codex Cloud 只能使用 ChatGPT 登录，程序化入口只有 `codex exec --cloud` 与 `--cloud resume <UUID>`。** 未发现公开的云端任务 REST API、任务列表接口或出站回调。接口定义中没有任何 Cloud 方法，云端连接走私有传输。
5. **消费者订阅可用于全部官方 Harness 入口。** 第三方应用使用 ChatGPT 登录的官方路径是 Sign in with ChatGPT，其套餐共享资格限定为开源项目、本地运行的个人项目和入选的私有应用；付费或远程托管应用须加入等候名单。App Server 内置登录「从未允许用于商业或托管服务」。
6. **跨 Agent 协作可行的方向是 Codex 作为调用方。** Codex 可作为 MCP 客户端、可配置生命周期钩子、可接收客户端提供的动态工具（实验面）、可按 JSON Schema 输出。反方向已被关闭：`codex mcp-server` 于 2026-09-05 移除。未发现 ACP 的官方支持。
7. **额度可见性取决于路线。** App Server 提供 `account/rateLimits/read` 与 `account/rateLimits/updated`；`codex exec` 与 SIWC 路线没有额度读取接口，SIWC 文档明确要求不得仅凭 429 错误码推断额度耗尽或重置时间。
8. **版本耦合是现实风险。** 本机 CLI 为 0.175.0，该版本已把 `-c`、`--config` 标为弃用，而 TypeScript SDK、SIWC 官方示例仍在使用这两个参数。
9. **本机沙箱条件不足。** 本机为 Windows 11 build 22000，低于官方 MXC 沙箱要求的 24H2（build 26100.9278），只能走旧版回退方案。
10. **本轮没有验证任何账户的实际可用性。** 全部结论为 E0、E1 与零推理的 E2 观测。

## 2. 证据来源登记

### 2.1 官方文档（O）

查询日期均为 2026-12-12。未注明域名者前缀为 `https://learn.chatgpt.com/docs/`。

| 编号 | 页面 | URL |
| --- | --- | --- |
| O01 | Codex App Server | `app-server` |
| O02 | Authentication | `auth` |
| O03 | Codex Cloud | `cloud` |
| O04 | Cloud environments | `environments/cloud-environments` |
| O05 | Codex Cloud (Legacy) | `environments/cloud-environment` |
| O06 | Codex SDK | `codex-sdk` |
| O07 | Non-interactive mode | `non-interactive-mode` |
| O08 | Codex MCP server removal | `mcp-server` |
| O09 | Model Context Protocol | `extend/mcp` |
| O10 | Hooks | `hooks` |
| O11 | Pricing | `pricing` |
| O12 | Remote connections | `remote-connections` |
| O13 | Feature maturity | `feature-maturity` |
| O14 | Open source | `open-source` |
| O15 | CLI 命令参考 | `developer-commands?surface=cli` |
| O16 | Access tokens | `enterprise/access-tokens` |
| O17 | Service accounts | `enterprise/service-accounts` |
| O18 | Analytics API | `enterprise/analytics-api` |
| O19 | Compliance API | `enterprise/compliance-api` |
| O20 | Workspace analytics | `enterprise/workspace-analytics` |
| O21 | Review GitHub pull requests | `third-party/github` |
| O22 | Linear | `third-party/linear` |
| O23 | Slack | `third-party/slack` |
| O24 | Windows sandbox | `windows/windows-sandbox` |
| O25 | WSL | `windows/wsl` |
| O26 | Advanced config（`notify`） | `config-file/config-advanced` |
| O28 | Changelog | `changelog` |
| O34 | Codex GitHub Action | `github-action` |
| O35 | CI/CD auth | `auth/ci-cd-auth` |
| O36 | Scheduled tasks | `automations` |
| O38 | 文档索引 | `https://learn.chatgpt.com/llms.txt` |

另有已下载、仅作背景核对未单独引用的页面：`agent-approvals-security`、`permissions`、`sandboxing`、`sandboxing/auto-review`、`agent-configuration/subagents`、`config-file/config-reference`、`enterprise/usage-limits`、`environments/modes`。上表编号的不连续处对应这些页面。

### 2.2 Sign in with ChatGPT 文档（S）

| 编号 | 页面 | URL |
| --- | --- | --- |
| S01 | 总览 | https://developers.openai.com/siwc |
| S02 | 用户页：合作伙伴与套餐资格 | https://learn.chatgpt.com/docs/sign-in-with-chatgpt |
| S03 | 实现手册 | https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt |
| S04 | Quickstart | https://developers.openai.com/siwc/quickstart |
| S05 | 申请 Client ID | https://developers.openai.com/siwc/request-client-id |
| S06 | 网站接入、UI/UX 指南 | https://developers.openai.com/siwc/website ，https://developers.openai.com/siwc/ui-ux-guidelines |
| S07 | Token sharing 开源总览 | https://developers.openai.com/siwc/token-sharing-open-source |
| S08 | 注册与登录 | `…/token-sharing-open-source/sign-in` |
| S09 | 模型与推理 | `…/token-sharing-open-source/models-and-inference` |
| S10 | 预览限制 | `…/token-sharing-open-source/preview-limitations` |
| S11 | 错误与恢复 | `…/token-sharing-open-source/errors-and-recovery` |
| S12 | 套餐配置与会话 | `…/token-sharing-open-source/profiles-and-sessions` |
| S13 | 自托管 VM | `…/token-sharing-open-source/self-hosted-vms` |
| S14 | 令牌参考 | `…/token-sharing-open-source/token-reference` |
| S15 | Codex app-server 与 Token sharing | https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server |

### 2.3 官方源码（C）

仓库 `openai/codex`，固定于 tag `rust-v0.175.0`。路径前缀 `https://github.com/openai/codex/blob/rust-v0.175.0/`。

| 编号 | 路径 | 本轮读取到的内容 |
| --- | --- | --- |
| C01 | `codex-rs/exec/src/cli.rs` | exec 参数定义 |
| C02 | `codex-rs/exec/src/exec_events.rs` | JSONL 事件与条目类型 |
| C03 | `codex-rs/exec/src/approval_warning.rs` | exec 对审批请求的处理 |
| C04 | `codex-rs/exec/src/lib.rs` | 退出码、Ctrl+C、云端等待审批时的报错 |
| C05 | `codex-rs/exec/src/remote.rs` | `--remote` 与 `--cloud` 的校验及运行路径 |
| C06 | `codex-rs/utils/cli/src/cloud_options.rs` | `--cloud`、`--env` 的参数约束 |
| C07 | `codex-rs/app-server-client/src/cloud_backend/auth.rs` | 云端连接的认证检查与后端地址 |
| C08 | `codex-rs/app-server-client/src/cloud.rs` | 云端环境选择不进入 App Server 线协议 |
| C09 | `codex-rs/app-server/README.md` | 按账户的本地历史、项目信任、线程移除、模型提供方准入等说明 |
| C10 | `codex-rs/rollout/src/lib.rs` | `sessions`、`archived_sessions` 子目录名 |
| C11 | `sdk/typescript/src/exec.ts` | TypeScript SDK 的进程参数 |
| C12 | `sdk/python/README.md` | Python SDK 的登录与线程接口 |

### 2.4 本机只读观测（L）

| 编号 | 观测 | 结果 |
| --- | --- | --- |
| L01 | `codex --version` | `codex-cli 0.175.0`，路径 `D:\nodejs\npm-global\codex` |
| L02 | `codex --help` | 子命令含 `exec`、`review`、`login`、`logout`、`mcp`、`plugin`、`app-server [experimental]`、`remote-control [experimental]`、`app`、`doctor`、`resume`、`queue`、`archive`、`delete`、`unarchive`、`fork`、`exec-server [EXPERIMENTAL]`、`features` 等；不含 `mcp-server`、`cloud`、`apply` |
| L03 | `codex exec --help`、`codex exec resume --help` | 含 `--cloud`、`--env <ENV_ID>`、`--remote <ADDR>`、`--json`、`--output-schema <FILE>`、`-o`、`resume`、`fork`、`review`、`-c/--config`（标注 Deprecated） |
| L04 | `codex app-server --help`、`codex resume --help`、`codex login --help`、`codex queue --help` | app-server 子命令 `daemon`、`proxy`、`generate-ts`、`generate-json-schema`；`--listen` 取值 `stdio://`、`unix://`、`unix://PATH`、`ws://IP:PORT`、`off` |
| L05 | `codex app-server generate-json-schema` | 稳定面 333 个文件，实验面 488 个文件。实验面清单：ClientRequest 191 个方法，ServerRequest 10 个，ServerNotification 88 个，ClientNotification 1 个；稳定面 ClientRequest 110 个方法 |
| L06 | `codex features list` | 237 个功能标志：stable 75，under development 100，removed 52，experimental 6，deprecated 4 |
| L07 | `~/.codex` 的目录与文件名 | `sessions/YYYY/MM/DD/rollout-<时间戳>-<UUID>.jsonl` 及 `.jsonl.zst`、`archived_sessions`、`session_index.jsonl`、`state_5.sqlite`、`thread_history_1.sqlite`、`hooks.json`、`config.toml`、`app-server-daemon`、`thread-writer-locks`。只列文件名，未读取任何文件内容 |
| L08 | 操作系统 | Windows 10.0.22000 |
| L09 | 所引官方 URL 可达性 | 本报告引用的 SIWC 与 learn.chatgpt.com 页面返回 HTTP 200 |

两次隔离运行前后 `CODEX_HOME` 目录均为空，证实生成 schema 与功能清单不会写入真实 `~/.codex`。

### 2.5 项目内文档（P）

| 编号 | 文档 | 本轮引用的内容 |
| --- | --- | --- |
| P01 | `AGENTS.md` | DB-01、DB-02 |
| P02 | `docs/architecture/master-blueprint.md` | BP-003、BP-004、BP-010；Codex 为首选工程协调者 |
| P03 | `docs/v5/architecture.md` | 云端候选执行节点；Capability Registry；Provider Adapter 职责 |
| P04 | `docs/v5/shared-contract.md` | Adapter 逻辑接口；能力四维；Execution、Stop Observation、Ownership；Task Data Policy |
| P05 | `docs/v5/risks.md` | ChatGPT 与 Codex 共享故障域；原生入口隐式创建 PR；Auto Review 不能充当 Human 授权；WF5-BR-R09 |
| P06 | `docs/v5/roadmap.md` | G0-002：只读核查云端节点原生入口 |
| P07 | `docs/v5/tracks.md` | B1 静态研究的证据表述方式 |
| P08 | `HANDOFF.md` | DB-00-R04、R05 的历史运行记录；混合执行要求 |
| P09 | 冻结基线 README（`ed637c0`）§技术选型决策 | DB-00-R01、R05 冻结路线；ACP 保留为适配标准；Codex Action 留作后续路线 |
| P10 | `docs/poc/first-cloud-handoff.md` | 首个云端接续 PoC 的交付物定义 |
| P11 | `assets/design/v0.1/libravion_engineering_handoff.md` | 额度 Unknown 规则；零明文凭据 |
| P12 | `assets/design/v0.2/libravion-desktop-complete-handoff-v0.2.zip` 内的 `specs/libravion-desktop-unified-spec-v0.2.md` | `CLI ≠ Local` 矩阵；接续六态；终止语义；协调者角色表 |

P08 中的历史运行结论由其他节点在 2026-11 形成，本轮未复核，只作线索，不作关键证据。

## 3. 逐路线调查

### 3.1 Codex CLI（交互式）

| 维度 | 结论 | 证据 |
| --- | --- | --- |
| 功能 | 本地终端 Agent。子命令覆盖会话恢复、分叉、归档、删除、代码审查、向线程排队消息、远程控制、MCP 与插件管理 | E2 L02；E0 O15 |
| 认证方式 | ChatGPT 登录（浏览器或设备码，设备码为 beta）；API Key；Codex access token | E0 O02、O16 |
| 执行环境 | 本机。模型推理在云端 | E0 O02 |
| 计费机制 | ChatGPT 订阅额度，或 API Key 按量计费 | E0 O11 |
| 限制 | 面向人工交互，没有结构化事件输出。`-a/--ask-for-approval` 本机帮助只列 `on-request`、`never` | E2 L02 |
| 适用场景 | Libravion 的 Terminal 交互方式：由 Libravion 嵌入终端运行，会话经 App Server 或线程存储旁路观测 | 判断 |

功能清单中 `tui_app_server` 标为 removed 且默认启用（E2 L06），名称表明 TUI 已默认构建在 App Server 之上。这只是名称线索，未读源码确认。

### 3.2 Codex Exec（非交互）

| 维度 | 结论 | 证据 |
| --- | --- | --- |
| 功能 | 非交互执行单个任务。`--json` 输出 JSONL；`-o` 写出最后一条消息；`--output-schema` 约束最终输出；子命令 `resume`、`fork`、`review`；`--ephemeral` 不落盘 | E2 L03；E0 O07 |
| 事件 | `thread.started`、`turn.started`、`turn.completed`、`turn.failed`、`item.started`、`item.updated`、`item.completed`、`error`。条目类型含 `agent_message`、`reasoning`、`command_execution`、`file_change`、`mcp_tool_call`、`collab_tool_call`、`web_search`、`todo_list`、`error` | E1 C02；E0 O07 |
| 认证方式 | 同 CLI。`CODEX_API_KEY` 仅 exec 可用 | E0 O07；E1 C11 |
| 执行环境 | 本机 | E1 C01 |
| 计费机制 | 订阅额度或 API 按量 | E0 O11 |
| 限制 | 没有审批事件；收到审批请求立即拒绝。出错时退出码为 1。要求在 Git 仓库内运行，除非加 `--skip-git-repo-check` | E1 C03、C04；E0 O07 |
| 适用场景 | 一次性任务、CI、不需要人工审批的自动化；App Server 不可用时的后备 | 判断 |

`--remote <ADDR>` 可让 exec 连接外部 App Server，只开放提示词、按 UUID 恢复、模型、推理强度与输出选项，其余设置须在服务端配置（E1 C05，E2 L03）。`--cloud` 见 §3.6。

### 3.3 Codex SDK

| 维度 | TypeScript `@openai/codex-sdk` | Python `openai-codex` |
| --- | --- | --- |
| 机制 | 启动 `codex exec --experimental-json` 子进程 | 控制本地 App Server，JSON-RPC |
| 版本声明 | 文档未单独标注成熟度 | 文档称 stable release，依赖固定版本的 Codex CLI 运行时 |
| 线程接口 | `startThread`、`resumeThread` | `thread_resume`、`thread_fork`、`thread.read` |
| 审批处理 | v0.175.0 源码的参数构造中没有审批处理，也没有 `--cloud` | 继承 App Server，未逐项核对 |
| 取消 | AbortSignal 终止子进程 | 未核对 |
| 证据 | E0 O06；E1 C11 | E0 O06；E1 C12 |

SDK 的价值在于语言绑定，不在于能力扩展。Python SDK 被文档称为稳定版本，而它所依赖的 `app-server` 命令在 CLI 帮助中标为 experimental（§7-2）。

### 3.4 Codex App Server

| 维度 | 结论 | 证据 |
| --- | --- | --- |
| 定位 | 文档称其为 Codex 驱动富客户端的接口（如 VS Code 扩展），适合在自有产品内做深度集成：认证、会话历史、审批、流式事件。文档同时建议自动化作业或 CI 使用 SDK | E0 O01、O06 |
| 传输 | stdio 为默认。WebSocket 标 experimental and unsupported。另有 unix socket。请求队列满时返回 `-32001` | E0 O01；E2 L04 |
| 成熟度 | CLI 帮助标 `experimental`。MCP server 迁移页写明「app-server command is experimental and isn't supported for production workloads」。App Server 文档自身区分稳定 API 面与实验 API 面，未开启 `capabilities.experimentalApi` 时服务端拒绝实验方法 | E2 L02；E0 O08、O01 |
| 版本绑定 | `generate-ts`、`generate-json-schema` 的输出与所运行的 Codex 版本一一对应 | E0 O01；E2 L05 |

**接口面（E1 L05，E0 O01）**

| 类别 | 内容 |
| --- | --- |
| 基本原语 | Thread（会话）、Turn（一次工作回合）、Item（消息、命令执行、文件变更、MCP 调用、动态工具调用等） |
| 线程方法 | `thread/start`、`resume`、`fork`、`read`、`list`、`turns/list`、`items/list`、`loaded/list`、`name/set`、`metadata/update`、`archive`、`delete`、`unarchive`、`unsubscribe`、`compact/start`、`revert`、`inject_items`、`shellCommand` |
| 回合方法 | `turn/start`、`turn/steer`、`turn/interrupt`；`review/start` |
| `thread/list` 过滤 | `cwd`（精确匹配，可为数组）、`sourceKinds`（`cli`、`vscode`、`exec`、`appServer`、子 Agent 等）、`archived`、`searchTerm`、`currentAccountOnly`、`includedThreadIds`、`excludedThreadIds`、`projectId`、`parentThreadId` 等。默认 `sourceKinds` 为交互式来源，需显式传入才能列出 exec 与 appServer 创建的线程。`originators` 仅托管后端支持，本地服务端拒绝非空列表 |
| 状态 | 线程 `notLoaded`、`idle`、`systemError`、`active`。回合 `inProgress`、`completed`、`interrupted`、`failed` |
| 服务端发起的请求 | `item/commandExecution/requestApproval`、`item/fileChange/requestApproval`、`item/permissions/requestApproval`、`item/tool/requestUserInput`、`mcpServer/elicitation/request`、`item/tool/call`、`account/chatgptAuthTokens/refresh`，以及旧式的 `applyPatchApproval`、`execCommandApproval` |
| 审批决定 | `accept`、`acceptForSession`、`decline`、`cancel`、`acceptWithExecpolicyAmendment`。审批人 `approvalsReviewer` 可为 `user`、`auto_review`、`guardian_subagent` |
| 关键通知 | `turn/started`、`turn/completed`、`item/started`、`item/completed`、各类 `item/*/delta`、`thread/status/changed`、`thread/closed`、`thread/tokenUsage/updated`、`error`（含 `willRetry`）、`warning`、`configWarning`、`serverRequest/resolved`、`account/updated`、`account/rateLimits/updated` |
| 结构化输出 | `turn/start` 的 `outputSchema` |
| 外部结果注入 | `turn/start` 的 `toolOutput`；`thread/inject_items`；动态工具调用的响应 |
| 账户 | `account/read`、`account/login/start`、`account/login/cancel`、`account/logout`、`account/rateLimits/read`、`account/usage/read`、`account/rateLimitResetCredit/consume`。登录方式 `apiKey`、`chatgpt`（浏览器或设备码）、`chatgptAuthTokens`（实验）、Bedrock。`account/updated` 的 `authMode` 另含 `agentIdentity`、`personalAccessToken` |
| 其他 | `hooks/list`、`skills/list`、`mcpServerStatus/list`、`mcpServer/oauth/login`、`config/read`、`configRequirements/read`、`externalAgentConfig/detect`、`externalAgentConfig/import`、`windowsSandbox/readiness`、`windowsSandbox/setupStart`、`command/exec`、`fs/*` |

仅在实验面的方法（E1 L05，稳定面清单中不存在）：`thread/queue/*`、`thread/search*`、`thread/settings/update`、`turn/settings/update`、`environment/*`、`remoteControl/*`、`project/*`、`accountSession/*`、`process/*`、`thread/backgroundTerminals/*`、`thread/guardianReview`、`thread/memory/*`、`thread/timeline/list`、`userVerification/*`、`rollout/compress`。

**错误类型（E1 L05）** `CodexErrorInfo` 含 `usageLimitExceeded`、`apiKeySpendLimitExceeded`、`projectSpendLimitExceeded`、`organizationSpendLimitExceeded`、`rateLimitExceeded`、`unauthorized`、`contextWindowExceeded`、`sessionBudgetExceeded`、`tooManyDenials`、`sandboxError`。恢复会话时若模型提供方不同会报提供方不匹配，此时只能用 `thread/read` 读历史（E0 O01，E1 C09）。

**账户与历史（E1 C09）** `thread/list` 的 `currentAccountOnly` 只对 ChatGPT 登录生效，API Key 登录可见全部本地历史，按线程 ID 直接访问不受限。

### 3.5 Sign in with ChatGPT

| 维度 | 结论 | 证据 |
| --- | --- | --- |
| 功能 | 第三方应用以 ChatGPT 账号登录。身份登录与套餐用量共享是两项独立授权 | E0 S02 |
| 用户资格 | 用户页列 Go、Plus、Pro、Business 订阅者；Quickstart 称「符合条件的 Plus 与 Pro 用户」 | E0 S02、S04 |
| 应用资格 | 套餐用量共享面向开源项目、本地运行的个人项目和入选的私有应用。纯身份集成目前只向部分商业伙伴开放。付费或远程托管应用须先加入等候名单 | E0 S03 |
| 已接入的伙伴 | 含 Amp Code、Conductor、Devin、Kilo Code、Warp、Notion、Vercel 等；开源集成有 OpenClaw、OpenCode、Pi、T3 | E0 S02 |
| 技术形态 | OAuth 动态注册，环回地址回调。可直连 `POST /v1/responses`，或把访问令牌交给 Codex app-server 的自定义模型提供方 `openai_chatgpt_plan`，此时无需单独登录 Codex | E0 S09、S15 |
| 执行环境 | 应用自己的 Harness，或 Codex Harness（自定义提供方模式） | E0 S09、S15 |
| 计费机制 | 计入用户既有套餐，不新增额度。Plus 用户的 5 小时窗口在所有使用其套餐的应用间共享。应用不得静默切换到其他计费路径 | E0 S02、S11、S12 |
| 限制 | 预览阶段不支持 `background`、`temperature`、`metadata` 等字段，不支持图像生成、文件搜索、Code Interpreter、托管 MCP 与连接器。会产生 `tool_search` 的配置将失败。令牌续期需重启 app-server 并 `thread/resume`。用户断开连接时 OpenAI 不通知应用。自托管 VM 场景的按主机用量归因与单独撤销尚未提供 | E0 S10、S15、S13 |
| 适用场景 | Libravion 若以开源或本地个人项目形态分发，可用用户订阅承担推理费用。不提供 Codex Cloud | 判断 |

额度可见性：本路线没有额度读取接口，文档只给出指向 `https://chatgpt.com/settings/usage` 的链接。`subscription_sharing_usage_limit_exceeded`（429）的文档说明明确要求不得据此推断整个套餐已耗尽或重置时间（E0 S11、S12）。

### 3.6 Codex Cloud

| 维度 | 结论 | 证据 |
| --- | --- | --- |
| 功能 | 在 OpenAI 托管的虚拟机内执行编码任务，可从网页、桌面、移动端继续 | E0 O03、O04 |
| 入口 | 网页与桌面端的 Work in > Cloud；移动端；Slack 与 Teams 的 `@ChatGPT`（企业工作区开启 Cloud delegation）；Linear 指派或 `@Codex` 提及；GitHub PR 评论 `@codex review`（仅代码审查，属 Legacy）；定时任务；CLI 的 `--cloud` | E0 O04、O23、O22、O21、O36；E2 L03 |
| 程序化入口 | `codex exec --cloud [--env <ENV_ID>] [--json]`、`codex exec --cloud resume <UUID>`、`codex --cloud`、`codex resume --cloud`。`codex --cloud` 与 `codex resume --cloud` 记于 0.174.0，`codex exec --cloud` 记于 0.175.0，同一版本移除了 `codex cloud` 与 `codex apply` | E0 O28；E2 L02、L03；E1 C05、C06 |
| 认证方式 | 必须 ChatGPT 登录。云端连接不读取 API Key 环境变量 | E0 O02、O11；E1 C07 |
| 执行环境 | 厂商托管 VM。默认规格 Plus 为 2 vCPU、8 GiB 内存、8 GiB 磁盘；Pro、Business、Enterprise 为 4 vCPU、16 GiB、32 GiB | E0 O04 |
| 计费机制 | 订阅额度。文档称云端任务可能比本地消息消耗更多额度 | E0 O11 |
| 仓库关联 | 可检出已连接 GitHub 或 GitLab 账号可访问的仓库。不支持自托管 GitHub Enterprise Server。未指定环境时按本地工作目录推导项目 | E0 O03、O04；E1 C05 |
| 状态保留 | 任务保存的 VM 状态默认在最后一次回合或恢复后最多保留 7 天。文档提醒保存的状态不替代版本控制 | E0 O04 |
| 交付物 | 审查变更后由用户决定提交或开 PR | E0 O03 |

**`--cloud` 的源码级约束（E1 C05、C06）**

- 不支持 `--output-schema`、`fork`、`review`，不支持 `--trust`、`--ephemeral`、`--ignore-rules`、`--thread-source`，不接受图片以外的本地沙箱、审批、worktree 参数。
- 不能与 `--remote` 同用。恢复时沿用线程保存的环境与模型，不得再指定。
- 云端线程等待审批或用户输入时，exec 报错退出并提示到交互式客户端继续。
- 对非 ChatGPT 认证、FedRAMP 账户、工作负载身份、非生产 ChatGPT 后端直接报错。源码注释称该连接为内部 Cloud 预览。
- 云端环境选择经由私有传输，不进入 App Server 线协议（E1 C08）。

**未在官方文档中发现的能力**：云端任务的公开 REST API、任务列表查询接口、出站 webhook 或回调。定价页的功能矩阵把 Codex Cloud、cloud chats、cloud environments 标为 API Key 不可用（E0 O11，O38 索引页无相关条目）。

**出站网络**：云端环境可开启全部公网访问，或仅放行包管理器预设与额外域名；网络密钥由代理在允许的目标上替换真实值（E0 O04）。P08 记录 2026-11 的实测中该环境直连若干厂商 API 返回 `CONNECT 403`，本轮未复核。

### 3.7 其他官方接口

| 接口 | 结论 | 证据 |
| --- | --- | --- |
| Codex access token | 面向 ChatGPT Business 与 Enterprise 工作区的程序化凭据，经 `CODEX_ACCESS_TOKEN` 或 `codex login --with-access-token` 使用，app-server 可用同一凭据 | E0 O16 |
| Service account | 按量付费计划可用，经 Admin API 创建。定时任务中的团队任务以服务账户在云端运行 | E0 O17、O36 |
| GitHub Action `openai/codex-action` | 安装 CLI、在提供 API Key 时启动 Responses API 代理、执行 `codex exec`。建议在 Linux 或 macOS runner 运行，Windows 须设 `safety-strategy: unsafe`。P09 将其保留为独立 API 认证路线，固定版本 `v1.14` | E0 O34；P09 |
| Remote connections | 移动端或桌面端经安全中继控制已配对主机，或经 SSH 连接远程主机上的 App Server。不支持把会话交接给 Codex Cloud 环境。文档要求不得把 App Server 传输直接暴露在共享或公共网络 | E0 O12 |
| 托管守护进程与队列 | `codex app-server daemon`、`codex remote-control [experimental]`、`codex queue --thread <ID> --message <TEXT>`。协议层的 `thread/queue/*`、`remoteControl/*` 只在实验面 | E2 L02、L04；E1 L05 |
| Codex 作为 MCP 客户端 | 支持 stdio 与 streamable HTTP，支持 OAuth，可按工具设置审批模式 `auto`、`prompt`、`writes`、`approve`。ChatGPT 桌面端、CLI、IDE 扩展共享该配置 | E0 O09 |
| Hooks | 稳定。事件含 `SessionStart`、`PreToolUse`、`PermissionRequest`、`PostToolUse`、`UserPromptSubmit`、`Stop`、`SessionEnd` 等。运行前须人工审查并信任钩子定义。`transcript_path` 不是稳定接口。云端编排钩子仅企业版 | E0 O10；E2 L06 |
| `notify` | 配置外部程序接收 `agent-turn-complete` 事件，目前仅此一种事件 | E0 O26 |
| Codex 作为 MCP 服务端 | `codex mcp-server` 命令与独立二进制已于 2026-09-05 移除，官方要求改用 App Server，并说明 App Server 不是 MCP 服务端 | E0 O08、O28 |
| 定时任务 | CLI 与 IDE 扩展不提供管理界面，只能在 ChatGPT 网页或桌面端创建和管理 | E0 O36 |
| Analytics API、Compliance API | 企业版工作区级接口，需 Admin Key | E0 O18、O19、O20 |
| ACP（Agent Client Protocol） | 官方文档索引、已下载文档与 `codex-rs` 的 crate 清单中均未发现支持。P09 把 ACP 保留为适配标准 | 负面检索，E0 O38、E1 C13；P09 |

## 4. 认证与计费矩阵

| 路线 | 可用认证 | 计费归属 | Cloud 可用 | 额度读取接口 |
| --- | --- | --- | --- | --- |
| 本地 Harness（CLI、exec、SDK、App Server） | ChatGPT 登录；API Key；access token | 订阅额度，或 API 按量 | 否（Cloud 需单独入口） | ChatGPT 登录时有，`account/rateLimits/read`、`account/usage/read`；API Key 不支持 `account/usage/read` |
| Codex Cloud（`--cloud` 及官方客户端） | 仅 ChatGPT 登录 | 订阅额度 | 是 | 未发现面向云端任务的独立接口 |
| SIWC 套餐共享 | SIWC OAuth 访问令牌 | 用户既有套餐，不新增额度 | 否 | 无。仅错误码 |
| API Key 直连 | API Key | API 按量，与订阅分开 | 否 | 无。仅错误类型 |
| GitHub Action | `OPENAI_API_KEY`；或 ChatGPT 托管认证（进阶做法） | API 按量，或订阅 | 否 | 无 |

证据：E0 O02、O07、O11、O34、O35、S03、S11；E1 L05。

ChatGPT 登录下可用的功能多于 API Key。定价页把 Codex Cloud、cloud chats、cloud environments、连接器、移动端远程控制、GitHub 代码审查、Slack、Linear 标为 API Key `unavailable`；Codex CLI、SDK 与 `codex exec`、MCP、子 Agent、沙箱在 API Key 下可用（E0 O11）。

## 5. 账户与算力（研究问题 C）

| 问题 | 结论 | 证据与等级 |
| --- | --- | --- |
| 能否使用已有消费者订阅 | 能。官方 Harness 入口与 Codex Cloud 均以 ChatGPT 登录计入订阅额度 | E0 O02、O11 |
| 官方是否支持第三方客户端使用 ChatGPT 登录授权 | 支持，路径是 Sign in with ChatGPT，有应用资格限制（§3.5） | E0 S02、S03 |
| 是否需要额外 API Key | 不需要。订阅路线与 SIWC 路线都不用 API Key。API Key 只在按量计费路线或超出额度后继续本地对话时需要 | E0 O11 |
| 哪些调用方式会产生独立 API 费用 | 任何以 API Key 认证的调用；定价页明确 API Key 会话按 API 价格计费，不计入订阅 | E0 O11 |
| 是否存在应用注册、资格或协议限制 | 存在。SIWC 应用资格；access token 限 Business 与 Enterprise；Analytics 与 Compliance API 限企业版；Slack Cloud delegation 限企业工作区 | E0 S03、O16、O18、O23 |
| 能否经官方接口获取剩余额度、限流状态与重置时间 | App Server 的 `account/rateLimits/read` 返回主、次窗口的 `usedPercent`、`windowDurationMins`、`resetsAt`，以及 `rateLimitReachedType`、`rateLimitResetCredits`、`ordinaryUsageAllowed`；`account/rateLimits/updated` 推送变更。`ordinaryUsageAllowed` 为空表示不可用，客户端不得从百分比或重置时间推断恢复 | E0 O01；E1 L05 |
| 本机当前账户是否实际可用 | 未知，本轮未发起任何登录或推理 | 无 |

## 6. 策略与资格边界

以下两条是 Human 的决策，不由本报告裁定。

**6.1 App Server 内置认证的使用许可。** App Server 文档原文（O01，2026-12-12）：

> If you’ve built a local or open-source application using Codex app-server authentication, you can continue using it, though we recommend migrating to Sign in with ChatGPT so users have greater control over and visibility into their usage.

（原文此处为两句文档链接，分别指向 Sign in with ChatGPT 开发者文档与实现手册，省略。）

> App-server authentication has never been permitted for commercial or hosted services.

对个人在本机使用自己账号的场景，由官方 Codex 客户端持有凭据是文档记载的常规用法。Libravion 若作为本地或开源应用向他人分发并依赖 App Server 内置登录，属于文档所称「可以继续使用，但建议迁移」的情形；若作为商业或托管服务，则不被允许。Libravion 的分发与许可模式未在当前基线中定义。

**6.2 Sign in with ChatGPT 的应用资格。** 实现手册原文（S03，2026-12-12）：

> **At launch**, ChatGPT plan usage is available to open-source projects, personal projects that run locally, and selected private apps. Identity-only integration is currently offered to a select group of commercial partners.

以及：

> If you’re building a paid or remotely hosted app, join the waitlist to request access before offering it to users.

两条合并的后果：Libravion 对外商业分发时，可用的官方路线只剩 API Key 按量计费，或加入 SIWC 合作伙伴等候名单。

## 7. 文档矛盾与版本差异

| 编号 | 事项 | 说明 | 证据 |
| --- | --- | --- | --- |
| 1 | `codex cloud` 命令 | 打包手册 `codex-manual.md` 第 14 行的界面映射仍列有 `codex cloud`。changelog 记 0.175.0 已移除 `codex cloud` 与 `codex apply`，本机帮助也无此命令。手册快照滞后 | E0 手册；O28；E2 L02 |
| 2 | App Server 的成熟度 | CLI 帮助与 MCP server 迁移页称其为 experimental、不支持生产负载。App Server 文档提供「稳定 API 面」，Python SDK 称 stable release 并构建于其上，App Server 文档开头又推荐在自有产品内做深度集成。三处表述不一致 | E2 L02；E0 O08、O01、O06 |
| 3 | `-c`、`--config` 弃用 | 0.175.0 的 exec 帮助标为 Deprecated。TypeScript SDK 的参数构造、SIWC 的 app-server 示例命令仍在使用。按官方示例集成会在新旧版本间出现兼容风险 | E2 L03；E1 C11；E0 S15、O28 |
| 4 | Codex Cloud 的文档覆盖 | Cloud 页面只描述网页、桌面、移动端与 Slack 入口，未提 CLI 的 `--cloud`。该能力仅见于 changelog、本机帮助与源码，源码注释称其为内部预览，报错文案称其为 cloud conversation preview | E0 O03、O28；E1 C07 |
| 5 | Codex Cloud (Legacy) | 代码审查、Linear 与 GitHub 集成仍由 Legacy 承担，文档称计划弃用。弃用后这些入口是否保留未说明 | E0 O04 |
| 6 | 审批策略取值 | 接口定义含 `untrusted`、`on-request`、`never` 与细粒度对象；审批文档有「从已退役的 `untrusted` 策略迁移」一节；本机帮助只列后两者 | E1 L05；E0 `agent-approvals-security`；E2 L02 |
| 7 | SIWC 用户资格范围 | 用户页列 Go、Plus、Pro、Business；Quickstart 只提 Plus 与 Pro；实现手册按应用类型区分资格 | E0 S02、S04、S03 |
| 8 | SIWC 对 Plus 用户的窗口 | SIWC 文档称 Plus 用户的 5 小时窗口跨应用共享；定价页称 Pro 套餐目前没有 5 小时限制。两者不冲突，但意味着 Pro 以外套餐下的多应用并发会相互挤占 | E0 S12、O11 |
| 9 | 本机版本落后 | 本机 0.175.0，最新 0.177.3。接口清单取自 0.175.0；changelog 中 0.175.0 之后至 0.177.3 的条目未见对本报告所依赖接口面的移除或弃用声明，但条目文本经网页抓取工具读取，未与源码 diff 逐条比对 | E2 L01；E0 O28 |
| 10 | 多 Agent 功能标志 | `multi_agent` 为 deprecated 且默认启用，`multi_agent_v2` 为 stable 但默认关闭。接口中同时存在 `collabAgentToolCall` 与 `subAgentActivity` 条目 | E2 L06；E1 L05 |
| 11 | 工作目录在任务期间变化 | 本轮早先读取的根目录 `libravion_engineering_handoff.md` 与 `LIBRAVION-OPS-001-report.md` 不在当前基线中。前者对应 `assets/design/v0.1/libravion_engineering_handoff.md`；后者为其他 Agent 的报告，当时只作线索 | E2 文件系统 |

## 8. 研究范围与遗漏

| 项 | 状态 |
| --- | --- |
| 七类官方接入路线的文档与源码调查 | 已完成 |
| 本机 0.175.0 的接口定义生成与清单 | 已完成，未涉及推理与凭据 |
| 0.177.3 的接口定义 | 未取得。获取需要安装新版 CLI，超出本轮授权。实测前应重新生成并比对（见测试计划 T00） |
| App Server 源码逐文件审查 | 未做。只读了仓库内 README 的相关章节与协议定义 |
| Codex 桌面端与 ChatGPT 桌面应用 | 未单独调查。文档显示 Codex 已并入 ChatGPT 桌面应用（2026-07-09 changelog 条目，未在本轮重新核对），本机可见 `models_cache.codex_work_desktop.json` 等文件名（L07），其会话存储与来源标识待实测 |
| Orca 的独立 Codex 运行时 | 未调查，只依据其他 Agent 的报告得知其使用独立 `CODEX_HOME` |
| 企业版能力（access token、service account、Analytics、Compliance、Slack Cloud delegation） | 只读文档，本机账户不具备验证条件 |
| Windows 沙箱 | 只读文档，未检查本机就绪状态 |
| 第三方文章与其他 Agent 的报告 | 未作为任何结论的唯一关键证据 |
