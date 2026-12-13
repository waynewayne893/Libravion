# CODEX-FEASIBILITY-TEST-PLAN · Codex Adapter Windows 实测计划

> LIBRAVION-ARCH-001-R01 · RESEARCH ONLY · 编制日期 2026-12-12 · 状态 READY FOR HUMAN REVIEW
> 本计划**尚未执行**，也未获授权执行。每项测试都标了待定值、预期结果、计费风险与授权门禁。证据编号见 [技术调查 §2](CODEX-ADAPTER-RESEARCH.md#2-证据来源登记)。

## 0. 目标与原则

- **先零推理，后最小推理，最后云端。** 能在不发起模型请求的前提下回答的问题，一律不消耗额度。
- **一项测试只回答一个未定值。** 可以合并的观测合并到同一回合内。
- **全部写入限定在临时目录。** 默认为 `%TEMP%\codex-feasibility\` 下的新建空目录与一个临时 Git 仓库。不使用项目仓库，不写入项目工作树。
- **只使用现有登录态。** 不读取、不复制、不打印任何令牌或 `auth.json`。不新建 API Key。除 T33 外，测试 shell 的环境变量中不得存在 `CODEX_API_KEY` 或 `OPENAI_API_KEY`。
- **基线版本**：本机 Codex CLI 0.175.0。本计划不包含升级。若 Human 决定先升级，T00 的比对基线需相应更新。

## 1. 授权门禁

| 阶段 | 建议级别 | 须由 Human 明确授权的具体动作 | 计费风险 |
| --- | --- | --- | --- |
| P0 零推理 | R1 | 运行只读检查；读取本机线程元数据与回合摘要，不读正文；以现有登录态启动 App Server 并调用账户与会话方法 | 无 |
| P1 本地最小推理 | R2 | 在临时目录创建文件；发起至多 16 条本地消息，沙箱为 `read-only`；审批测试只执行 `echo`；为 T16 开发并运行一个最小 MCP 测试桩 | 约 14 条本地消息，计入订阅额度。Plus 用户的 5 小时窗口与官方客户端共享 |
| P2 原生云 | R2 | 发起至多 4 个云端任务与 3 次接续回合；使用默认环境；任务内只创建文本文件 | 云端任务可能比本地消息消耗更多额度，文档未给换算 |
| P2 · T23 关联仓库 | R3 | 使用 Human 指定的隔离测试仓库与已发布环境 | 同上，另有仓库写入风险 |
| P3 认证路线 | R3 | SIWC：完成一次 OAuth 授权并同意套餐共享；API Key：由 Human 注入既有 Key，不新建 | SIWC 计入订阅，3 次推理以内；API Key 按量计费，1 次推理 |
| P4 SDK | R2 | 在隔离环境安装 `@openai/codex-sdk` 与 `openai-codex` | 2 条消息；安装引入供应链依赖 |

P0 中的 T04 另需单独授权，因为它使用另一客户端的运行时目录。

## 2. 全局停止条件

出现以下任一情形即停止当前阶段，保留证据，交 Human 处理：

1. 任一回合返回 `usageLimitExceeded`、`rateLimitExceeded` 或 `subscription_sharing_usage_limit_exceeded`。
2. 以 T01 的读数为基线，5 小时窗口的 `usedPercent` 上升超过 20 个百分点。
3. 任何写入发生在 `%TEMP%\codex-feasibility\` 之外。
4. 任何凭据材料出现在日志、回执或终端输出中。
5. 进程连接了官方文档未记载的主机。
6. T00 的接口比对失败。此时只允许继续 P0。
7. 云端任务进入等待审批或用户输入。记录后交 Human 在官方客户端处理，不再发起。
8. 出现非预期的分支、提交、PR 或其他 GitHub 写入。
9. 某项测试的实际推理次数超过计划。

## 3. P0 · 零推理测试

| 编号 | 待定值 | 输入 | 预期结果 | 消耗 |
| --- | --- | --- | --- | --- |
| T00 | 当前版本的接口面与 0.175.0 是否一致 | 在隔离空 `CODEX_HOME` 下运行 `codex --version`、`codex features list`、`codex app-server generate-json-schema`（稳定面与实验面），与 0.175.0 清单做差集 | 方法集合一致，或得到新增、移除清单 | 0 |
| T01 | 握手、稳定面与额度字段的实际形态 | 未登录：空 `CODEX_HOME` 下 `initialize`、`account/read`。已登录：`initialize`、`account/read`（邮箱脱敏）、`model/list`、`account/rateLimits/read`、`account/usage/read`、`hooks/list`、`mcpServerStatus/list`、`configRequirements/read`、`windowsSandbox/readiness`，另发一个实验方法 `thread/queue/list` | 未登录返回 `account: null` 与 `requiresOpenaiAuth: true`。已登录时稳定面方法返回结果或明确错误，实验方法被拒并提示需要 `experimentalApi` | 0 |
| T02 | 不同客户端创建的会话是否在同一存储，来源标识的实际取值 | `thread/list`（`cwd` 为本仓库绝对路径，`sourceKinds` 为 `cli`、`vscode`、`exec`、`appServer`，每页 25）。对 CLI、桌面端、VS Code 各一线程调用 `thread/read` 与 `thread/turns/list`（`itemsView: summary`） | 返回 `cwd`、`source`、`originator`、`status`、`cliVersion`。桌面端线程是否可见得到确定 | 0 |
| T03 | 另一客户端已打开的会话能否被接管，其他官方客户端创建的会话能否恢复，多连接是否冲突 | 两个 App Server 进程对同一 `CODEX_HOME` 同时 `thread/read` 同一线程；对 CLI、桌面端、VS Code 各一线程调用 `thread/resume` | 成功，或明确的拒绝错误。记录 `canAcceptDirectInput` 的取值 | 0 |
| T04 | 独立 `CODEX_HOME` 下的会话能否被发现 | 经 Human 单独授权后，以 Orca 运行时目录作为 `CODEX_HOME` 启动 App Server，只调用 `thread/list` | 列出 Orca 创建的线程。不读取该目录下的凭据文件 | 0 |
| T05 | 未登录时的失败发生在哪一步，错误码是什么 | 确认环境变量中无 API Key，在空 `CODEX_HOME` 下 `thread/start`、`turn/start` | 在认证检查处失败，零推理 | 0 |
| T06 | Windows 沙箱在本机的就绪状态 | `windowsSandbox/readiness` | 返回就绪或 `updateRequired`。不调用 `setupStart` | 0 |

## 4. P1 · 本地最小推理测试

所有测试使用临时 Git 仓库，沙箱为 `read-only`。

| 编号 | 待定值 | 输入 | 预期结果 | 消耗 |
| --- | --- | --- | --- | --- |
| T10 | 完整事件序列；结构化输出；启动对账锚点 | `thread/start`（`approvalPolicy: never`）；`turn/start` 带固定 `clientUserMessageId` 与 `outputSchema`，提示词「只回复：收到」。完成后在 `thread/turns/list` 中按该 ID 查找，再重复提交一次同一 ID | `turn/completed` 状态 `completed`；最终消息符合 schema；收到 `thread/tokenUsage/updated`；回合后线程回到 `idle`；能否收到 `account/rateLimits/updated`；重复提交是去重还是再次执行 | 1，可选加 1 |
| T11 | 中断后能否继续 | 多步提示，收到首个 `item/agentMessage/delta` 后 `turn/interrupt`；随后同线程再发一条 | 第一次 `turn/completed` 状态 `interrupted`；第二次在同一线程成功 | 至多 2 |
| T12 | 审批回路 | `approvalPolicy: on-request`，提示「运行 `echo hi` 并转述输出」。第一回合回 `decline`，第二回合回 `accept` | 服务端请求 `item/commandExecution/requestApproval` 的参数形态；`decline` 后条目为 declined；`accept` 后命令在沙箱内执行；收到 `serverRequest/resolved` | 至多 2 |
| T13 | 后备路线的事件与退出码 | `codex exec --json -s read-only --skip-git-repo-check "只回复：收到"`；一个失败用例（不可满足的 `--output-schema`）；`codex exec resume <ID>` | 事件序列与矩阵 B2 一致；退出码分别为 0 与 1；恢复时线程 ID 一致 | 至多 3 |
| T14 | 动态工具的请求与响应形态 | `initialize` 开启 `experimentalApi`；`thread/start` 带 `dynamicTools`；提示调用该工具；回 `contentItems` 响应 | 收到 `item/tool/call`，含 `supportedResultFormat`；响应被接受；回合正常结束 | 至多 2 |
| T15 | 多会话并行 | 两个线程并行 `turn/start` | 两个 `turn/completed`；`thread/loaded/list` 含两者；事件可按 `threadId` 区分 | 2 |
| T16 | 钩子是否执行，信任审查如何影响；MCP 工具审批经哪种请求 | 隔离 `CODEX_HOME` 的 `hooks.json` 注册 `SessionStart`、`PreToolUse`、`Stop` 命令钩子，只把标准输入写入临时文件；配置最小 MCP stdio 测试桩，工具审批模式为 `prompt`；提示调用该工具 | 钩子执行或被信任审查拦截；MCP 工具审批的服务端请求类型得到确定 | 至多 2 |

P1 合计约 14 条，上限 16 条。

## 5. P2 · 原生云测试

| 编号 | 待定值 | 输入 | 预期结果 | 消耗 |
| --- | --- | --- | --- | --- |
| T20 | CLI 发起的云端任务是否可用，事件与交付物形态，能否接续 | 空目录下 `codex exec --cloud --json "新建 hello.txt，内容为 hi，然后回复 done"`。结束后用本地 `thread/read` 查该线程 ID，再执行 `codex exec --cloud resume <UUID> --json "hello.txt 的内容是什么？只回答内容"` | `thread.started`、`turn.completed`、退出码 0；接续回合返回 `hi`。记录可能的资格错误。本地存储是否含该线程得到确定 | 1 个云端任务，1 次接续 |
| T21 | 本机进程终止后云端任务是否继续 | 提示「等待 90 秒后创建 done.txt」。收到首个事件后强制结束本地进程，120 秒后 `codex exec --cloud resume <UUID> --json "done.txt 是否存在？只回答是或否"` | 回答「是」 | 1 个云端任务，1 次接续 |
| T22 | 云端任务能否取消 | 同 T21 的任务，改为发送 Ctrl+C 并等待进程退出，之后同样接续询问 | 回答「否」。回合状态为 `interrupted` | 1 个云端任务，1 次接续 |
| T23 | 仓库关联与副作用 | 使用 Human 指定的隔离测试仓库与已发布环境，`--env <ENV_ID>`，提示「读取 README 第一行并回复」 | 任务读取指定仓库。记录是否产生分支、提交或 PR | 1 个云端任务 |
| T24 | 等待审批时的行为 | 不主动设计触发。T20 至 T23 中若出现等待审批或用户输入，记录 exec 的报错与退出码 | 报错并提示到交互式客户端继续 | 0 |

T21、T22 以终止本地进程模拟本机关机。真实关机后的恢复不在本计划内。

## 6. P3 · 认证路线测试

| 编号 | 待定值 | 输入 | 预期结果 | 消耗 |
| --- | --- | --- | --- | --- |
| T30 | SIWC 令牌能否列出模型 | 经 Human 同意完成 OAuth 授权后 `GET /v1/models`。令牌只存内存或系统凭据库，不落日志 | HTTP 200 与模型清单 | 0 |
| T31 | SIWC 单次推理与预览限制的错误码 | `POST /v1/responses` 最小请求；再发一次带 `temperature` 的请求 | 第一次 `response.completed`；第二次 `subscription_sharing_unsupported_capability` | 1 |
| T32 | SIWC 与 App Server 组合时的账户、额度读取与恢复 | 按 S15 启动 App Server，并确认模型提供方配置能否不经已弃用的 `-c` 传入；`thread/start` 加一条 `turn/start`；调用 `account/read`、`account/rateLimits/read`；重启进程后 `thread/resume` | 回合成功；账户与额度方法的返回形态得到确定；重启后可恢复 | 至多 2 |
| T33 | API Key 路线的差异 | 由 Human 注入既有 Key 到 `CODEX_API_KEY`；`codex exec --json` 一条；`account/rateLimits/read`；`codex exec --cloud` | 本地任务成功；额度方法的返回形态；云端被拒 | 1，API 计费 |

## 7. P4 · SDK 测试（可选）

| 编号 | 待定值 | 输入 | 预期结果 | 消耗 |
| --- | --- | --- | --- | --- |
| T40 | TypeScript SDK 的事件与 exec 是否一致 | 隔离环境安装 `@openai/codex-sdk`，执行 `startThread` 加一条提示 | 事件序列与 T13 相同，或得到差异 | 1 |
| T41 | Python SDK 是否暴露审批与额度方法 | 隔离环境安装 `openai-codex`，执行同 T10 的一回合，并调用额度方法 | 与 App Server 行为一致；审批处理是否存在得到确定 | 1 |

## 8. 测试与矩阵单元格的对应

| 测试 | 回答的单元格 |
| --- | --- |
| T00 | 全部单元格的版本前提 |
| T01 | C7、C8、C9、C10、B14 |
| T02 | A1 至 A5、A8、A14 |
| T03 | A8、A15 |
| T04 | A9 |
| T05 | B11、B12 |
| T06 | B14 |
| T10 | B1、B2、B3、B10、B11、C8；提案 §3.5 的 `dispatch_id` 映射 |
| T11 | B6、B8 |
| T12 | B4 |
| T13 | B2、B10、B12、B13 |
| T14 | E3、E8 |
| T15 | A12 |
| T16 | E1、E2、E5、B13 |
| T20 | D1、D2、D3、D7、A10 |
| T21 | D8 |
| T22 | D4 |
| T23 | D6、D7 |
| T24 | D12 |
| T30 至 T32 | C2、C10 |
| T33 | C5、C10、D1 |
| T40、T41 | SDK 列的全部 `?` |

## 9. 决定首选路线的最小路径

| 目的 | 测试 | 消耗 |
| --- | --- | --- |
| 接口未漂移 | T00 | 0 |
| 登录态、稳定面、额度字段 | T01 | 0 |
| 事件、结构化输出、回合结束判定 | T10 | 1 |
| 审批 | T12 | 至多 2 |
| 后备路线 | T13 | 至多 3 |
| 云端可用性与接续 | T20 | 1 个云端任务，1 次接续 |

最小路径合计至多 6 条本地消息、1 个云端任务、1 次接续。通过后即可判断首选、后备与原生云三条路线在本机与本账户下是否成立。其余测试用于补齐矩阵中标为待测的单元格。

## 10. 证据记录

- 每项测试一份 UTF-8 JSON 证据，字段按 [DB-02](../../../AGENTS.md#db-02--证据与验收)：`task_id`、`stage`、`attempt`、`input_commit_sha`、`run_inputs`、`executor`、`authorization`、`criteria_ref`、`runs`、`artifacts`、`status`、`failure`。无候选提交时该字段置空。
- 产物：脱敏后的请求与响应样本、JSONL 事件、T00 的 schema 差集、进程退出码。每项附 SHA-256。
- 脱敏范围：邮箱、`userId`、线程名称、测试提示词之外的任何用户内容、任何令牌。
- 证据目录由 Human 在授权时指定，位于项目仓库之外。未经同意不写入仓库。
- Agent 自报的测试结论只记为 `execution`。`review` 与 `acceptance` 分别由独立复核与 Human 记录。

## 11. 本计划未覆盖

- 真实关机后的云端任务恢复，只用终止本地进程模拟。
- 云端任务 VM 状态的 7 天保留期。
- 云端任务运行中的追加指令，即 `turn/steer` 在 CLI 入口下是否生效。
- 云端任务内的自定义 MCP 服务器与外部工具。
- 本地与云端的会话交接。文档已明确不支持，不安排测试。
- Business、Enterprise 能力：access token、service account、Slack Cloud delegation、Analytics 与 Compliance API。
- 远程 App Server（`codex exec --remote`、SSH 主机）。
- 实验面的队列、远程控制与实时方法。
- 长时稳定性与性能。
- 新版 CLI 的升级与回归。
