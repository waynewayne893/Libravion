# ORCA-CODEX-INTEGRATION · Orca 的 Codex 原生适配实现分析

> LIBRAVION-REUSE-001 · R02 · 阶段 RESEARCH ONLY
> 固定源码：`stablyai/orca@793dd75aa78902f328be633ec0dff17550b74cb3`（tag `v1.4.308`）
> 配套：[架构地图](ORCA-ARCHITECTURE-MAP.md) · [复用矩阵](ORCA-REUSE-MATRIX.md) · [集成建议](LIBRAVION-INTEGRATION-PROPOSAL.md)

## 0. 口径

本文件只回答一个问题：**Orca 在源码层面究竟怎么调用 Codex，哪些零件可以搬进 Libravion。**

与 ZCode 报告的关系：ZCode 报告（分支 `research/libravion-arch-001-r01-codex` @ `c000ba120ccb0804d70a4b5b97026ffd79b55777` 的 `docs/research/codex/CODEX-ADAPTER-RESEARCH.md`；该提交按任务要求仅作只读参考，**未并入本任务分支**）研究的是 **Codex 官方侧**（openai/codex `rust-v0.175.0` 的 app-server 接口面、协议、认证、成熟度）。本文件研究的是 **Orca 侧**（一个真实的第三方客户端如何消费 Codex App Server）。两者互补：ZCode 给出「接口是什么」，本文件给出「别人怎么用、用了哪些坑」。

**本轮未做**：未安装 Codex CLI，未启动 app-server，未发起任何 turn，未使用任何账户凭据，未读取任何 `~/.codex` 内容。所有运行时行为均标注 E0。

## 1. 结论速览

1. **Orca 走的是 Codex App Server 的 JSON-RPC over stdio**，且**默认开启实验面**：握手请求里显式写 `capabilities: { experimentalApi: true }`（`src/main/codex/app-server/codex-app-server-handshake.ts:16-24`）。这意味着它依赖的是「稳定面 + 实验面」的并集，版本耦合风险高于只依赖稳定面的客户端。
2. **Codex 在 Orca 里不是「一个 CLI」，而是一等公民的会话提供方**：有独立的 `CODEX_HOME` 管理、独立的账号体系、独立的 hook 信任账本、独立的模型目录、独立的用量统计。
3. **Orca 与 Codex 的身份映射是「Orca 会话 id ↔ Codex thread id」**，通过 `AgentSessionProviderHandle` 完成；Orca 自己的 id **不是** provider id，这一点在源码里有显式禁止条款。
4. **审批处理是「Orca 不自己批准 provider 侧审批」**：Codex 的 `approvalEnforcement: 'provider'`，即审批与沙箱策略随线程走、由 app-server 执行；Orca 只负责把请求渲染成持久化 prompt。
5. **额度读取有三条完全不同的链路**，不能混为一谈：
   - `account/rateLimits/*` 走 Codex 协议（真额度）；
   - `codex-backend-usage-client.ts` 走 ChatGPT 后端 HTTP（真额度，但依赖 Orca 私有后端知识）；
   - `codex-usage/codex-usage-cost-estimate.ts` 用**本地价格表估算费用**（**估算值，不是额度**）。
6. **Orca 明确不接 Codex Cloud**：全仓库检索 `--cloud` / `codex cloud` 只命中 CLI 交互命令分类器（`src/cli/terminals/codex-command-classification.ts`），没有云端执行路径。
7. **可复用判定**：
   - **EXTRACT 候选**：传输层（`codex-app-server-connection.ts` 的超时/drain/退出证明部分）、握手、请求分发器、额度读取的协议侧。
   - **ADAPT 候选**：会话句柄编码、启动参数白名单、审批 disposition 表。
   - **REJECT（作为直接复用）**：Codex 信任/hook 账本（`src/main/codex/trust/`，约 40 文件，强绑定 Orca 的 `~/.orca` 布局与凭据体系）。

## 2. App Server 启动方式

### 2.1 启动入口

`src/main/codex/app-server/codex-app-server-connection.ts` 暴露三个入口：

| 导出 | 语义 |
| --- | --- |
| `spawnCodexAppServerConnection(launch, handlers, spawnImpl)` | 建立连接但**不**握手（`initialize: false`）。用途：调用方要先记录进程身份再握手。 |
| `spawnRelayedCodexAppServerConnection(launch, handlers)` | 同上，但进程跑在终端守护进程下（可存活过 GUI 重启）。 |
| `openCodexAppServerConnection(launch, handlers, spawnImpl)` | 建立连接并**完成握手**。 |

`launch` 的类型是 `ProviderProcessLaunch`（`src/main/provider-process/provider-process-launch.ts`）—— 与 ACP、Claude 共用同一套进程启动描述。

### 2.2 进程托管

连接层不直接 `spawn`，而是走 `spawnManagedProviderProcess(launch, { spawnImpl, site: 'codex-app-server-teardown' })`，并配合 `createClaudeChildTreeReaper(child, { site: 'codex-app-server-child-close', ... })` 做进程树收割。这一层提供：

- `managed.rootVerdict`：根进程是否已退出（`'exited'` 或未证明）。
- `managed.close(tree)`：关闭并返回 `{ root, tree, killDelivered }`。
- `managed.lastCloseResult`：最后一次关闭结果。

**这条「root 退出 ≠ tree 退出」的区分是 WF5 STOP_UNKNOWN 语义在实现层的具体形态**，值得单独借鉴（见 §9）。

### 2.3 共享 server 与独占 server

`src/main/codex/structured/acquisition/codex-structured-connection-opener.ts`（约 190 行）决定一个会话用**共享 app-server**还是**自己的 app-server**：

```ts
const ineligibleReason = (): CodexServerFallbackReason | undefined => {
  if (platform === 'win32') return 'windows'
  if (launch.customCommand) return 'custom_command'
  if (providerRelayFrontPinned(sessionId)) return 'tool_front'
  return undefined
}
```

- Windows **永不共享**。源码注释给了理由：**「Windows can't tell one chat's processes from another's under a shared server, so its Stop couldn't prove the chat's commands ended.」** —— 这与 WF5-INV-008「停止核验覆盖绑定实例及其下游活动」完全同构。
- 自定义命令不共享（无法保证参数一致）。
- 工具绑定到本 app 的（app-bound grants）或 ephemeral 线程不共享。
- 共享 server 由 `sharedCodexServerPool`（`src/main/codex/app-server/shared-servers/`）管理，通过 `codexSharedServerPool.open(connectionLaunch, handlers, { sessionId, skillRoots, codexVersion, keepable })` 租用线程。

**「Windows 不共享」这一条对 Libravion 直接有指导意义**：如果 Libravion 要在 Windows 上做多会话并发执行，不能假设能靠进程归属推断停止，必须自己维护「会话 → 进程」的显式映射。

### 2.4 启动参数白名单

`src/main/codex/structured/launch/codex-structured-launch-args.ts` 定义了 Orca 允许透传给 Codex 的 CLI 参数：

- **丢弃带值项**：`-a/--ask-for-approval`、`-s/--sandbox`、`-p/--profile`、`-C/--cd`、`--add-dir`、`-i/--image`、`--remote`、`--remote-auth-token-env`。
  注释：**「Terminal-only: a chat runs its own app-server over stdio.」**
- **丢弃开关**：`--dangerously-bypass-approvals-and-sandbox`、`--yolo`、`--approve-for-me`、`--not-so-yolo`、`--dangerously-bypass-hook-trust`、`--worktree`、`--strict-config`、`--help/-h`、`--version/-V`。
- **透传**：`--search`、`--oss`、`--no-alt-screen`、`--no-daemon`。
- **权限类 config 被过滤**：若 `-c/--config` 的键属于 `CODEX_PERMISSION_CONFIG_ROOTS`，整条丢弃。注释：**「Orca sets permissions on the thread RPC.」**

**这一节的价值**：它是一份「客户端不得把终端语义带入结构化会话」的清单。Libravion 若做 Codex 适配，应有等价物，否则会出现「终端模式下生效的沙箱开关在结构化模式下被忽略」这类偏差。

## 3. 通信协议及传输层

### 3.1 线路格式

JSON-RPC over stdio，**每行一个 JSON 对象**。读取侧用 `createCodexRecordReader({ stdout, onRecord, onRejected, onFatal })`：

- `onRecord(parsed, line)`：解析成功。
- `onRejected({ kind: 'invalid-json' | 'oversized', ... })`：非法 JSON → 记 `'frame:invalid-json'` 诊断；超长 → `dispatcher.rejectOversized(rejected)`。
- `onFatal(error)`：分帧器本身失败 → `failTransport(error, 'protocol')`。

写入侧统一走 `sendLine(payload)`：`child.stdin.write(`${JSON.stringify(payload)}\n`)`。

### 3.2 请求/响应/通知

- **请求**：`{ method, id, params? }`，`id` 单调递增。
- **通知**：`{ method, params? }`，无 `id`。`notify()` 在 `managed.rootVerdict === 'exited'` 或已有 terminalError 时直接返回（fire-and-forget）。
- **响应**：`{ id, result }` 或 `{ id, error: { code, message } }`。`writeResponse(payload)` 在管道已闭时返回 `false`（调用方可据此判定「已断」）。
- **服务端发起请求**：由 `createCodexAppServerRecordDispatcher` 分发到 `handlers`（见 §5）。

### 3.3 超时与结算

- `DEFAULT_CODEX_REQUEST_TIMEOUT_MS = 30_000`；调用方可传 `null` 表示「由调用方自己约束」。
- 超时：`dispatcher.timeOutPending(id)` + `reject(withProviderRequestTimeout(new CodexAppServerTimeoutError(...), { method, timeoutMs }))`。
- `timeoutMs: null` 的请求**不设计时器**，计时由调用方负责（注释：「Null requests are bounded by their caller; timed requests belong to this call.」）。

### 3.4 断线与异常处理（关键设计）

`handleUnexpectedEnd(cause?, trigger?)`：

1. 只保留**第一个** terminalError（「Several listeners can report one failure; preserve its first, specific cause.」）。
2. `endedBy` 只在非正常结束（未 closing 且 root 未退出）时置为 `trigger`。
3. 协议级失败 → 立即 `dispatcher.failPending(error)`。
4. 进程级失败 → **先 `afterProviderOutputDrains(child.stdout, ...)` 排空 stdout，再结算 pending**。
   注释：**「Pending calls fail once output drained, so an answer written just before exit still settles its call; the owner is notified only once root exit is proven.」**
5. `onExit` 只在 `managed.rootVerdict === 'exited'` 且无 in-flight close 时触发一次。

**对 Libravion 的意义**：WF5 共享契约要求「启动响应丢失时冻结后续启动操作，先以原 `dispatch_id` 对账」。Orca 的「drain-before-fail」是同一类工程纪律的具体实现 —— **不能用「进程没了」直接推断「没有答案」**。

### 3.5 Reattach 的请求 ID 连续性

relay/reattach 场景下，新 app 的请求 ID 从 `relayed.child.attachResult?.maxClientRequestId + 1` 起算，注释：**「A reattached agent already saw the last app's requests; new ids start above them.」** 且 `keptInitialize !== null` 时，`initialize` 直接返回旧结果、`initialized` 通知直接跳过。

**这是「同一进程跨应用重启」的 ID 空间管理**，Libravion 若做会话跨进程接管会遇到同类问题，值得照抄。

## 4. 请求、响应与事件解析

### 4.1 分发器

`src/main/codex/app-server/codex-app-server-record-dispatch.ts` 提供 `createCodexAppServerRecordDispatcher({ handlers, writeResponse, previousAppRequestsThrough, onProtocolFailure })`：

- `previousAppRequestsThrough`：reattach 场景下，旧 app 的请求 ID 范围内的响应不再交给当前 app（注释：**「Answers to this app's own requests pass a reattach's hold; everything else waits for the chat.」**）。
- `onProtocolFailure`：触发 `failTransport(error, 'protocol')`。

### 4.2 事件 → 日志

`src/main/codex/structured/journal/` 下 40+ 文件负责把 Codex 的 `item/*`、`turn/*`、`thread/*` 通知翻译成 Orca 的 journal 行：

- `codex-structured-journal-translation.ts`（翻译主入口）
- `codex-structured-journal-translation-turns.ts` / `-turn-boundaries.ts` / `-turn-state.ts` / `-values.ts` / `-writers.ts`
- `codex-structured-journal-thread-item-routing.ts`（thread item 路由）
- `codex-structured-journal-compactions.ts`（压缩事件）
- `codex-structured-journal-goals.ts` + `codex-goal-journal-identity.ts` + `codex-goal-journal-rows.ts`（thread goal）
- `codex-context-usage.ts`（上下文用量）
- `codex-turn-ordinals.ts`（轮次序号）
- `codex-structured-journal-limits.ts`（日志限额）

### 4.3 帧合并

`src/main/codex/app-server/codex-agent-message-delta-merging.ts` 的 `createCodexRecordReader` 同时负责**把 Codex 的 delta 帧合并成完整条目**。这是「流式事件 → 持久化行」的中枢。

### 4.4 能力协商与缓存

- `codex-app-server-capability-signal.ts` + `codex-app-server-capability-cache.ts`：缓存 app-server 报告的能力，避免每会话重复探测。
- `codex-app-server-notification-schema.ts`：通知的 schema 校验。
- `codex-structured-notification-retry.ts`：通知重试。

## 5. 原生认证流程的使用方式

### 5.1 握手即能力协商

`src/main/codex/app-server/codex-app-server-handshake.ts`（全文 23 行）：

```ts
await connection.request('initialize', {
  clientInfo: { name: 'orca_desktop', title: 'Orca', version: '0.0.0' },
  capabilities: {
    experimentalApi: true,
    requestAttestation: false,
    mcpServerOpenaiFormElicitation: false,
    extensions: { 'openai/standard-form-input': {} }
  }
}, { timeoutMs })
connection.notify('initialized')
```

要点：

1. `experimentalApi: true` —— **Orca 明确使用实验面**。这与 ZCode 记录的「CLI 帮助标 experimental、MCP 迁移页写不支持生产负载」是同一事实的两面（ZCode C/E2，Orca E2）。**对 Libravion 的直接含义**：若 Libravion 也开实验面，就必须接受上游接口变更风险；若只走稳定面，就要放弃 Orca 用到的那部分功能。
2. `requestAttestation: false` —— 不做证明。
3. `extensions: { 'openai/standard-form-input': {} }` —— 注释：**「Lets a user thread in Full Access show an MCP server's form instead of Codex declining it.」**
4. 握手超时 15,000ms（`initializeCodexAppServerConnection(connection, 15_000)`）。
5. 握手失败但 close 成功 → 抛原始错误；握手失败且 close 未证明退出 → 抛 `CodexAppServerHandshakeExitUnprovenError`。

### 5.2 认证由 Codex 自己管理

Orca **不实现 ChatGPT 登录流程**。它做的是：

- `src/main/codex-accounts/`（含 `login/`、`credentials/`、`managed-homes/`、`runtime-home/`、`account-management/`、`reset-credits/`）管理**多账号**与 `CODEX_HOME`。
- 登录链接通过 IPC 广播：`src/shared/agent-accounts/codex/codex-auth-errors.ts:3` —— `CODEX_PENDING_LOGIN_URL_CHANGED_CHANNEL = 'codexAccounts:pendingLoginUrlChanged'`，注释：「Carries the sign-in link of an in-flight `codex login` from main to every window.」
- 认证失败的识别在 `src/main/codex/structured/session-lifecycle/codex-authentication-failure.ts`：只认两种证据 —— 协议错误 `unauthorized`，或 HTTP 401 且错误类型属于 `httpConnectionFailed | responseStreamConnectionFailed | responseStreamDisconnected | responseTooManyFailedAttempts`。注释：**「Only the protocol's unauthorized variant or an HTTP error carrying 401 proves sign-out.」**
- 认证错误模式库：`src/shared/agent-accounts/codex/codex-auth-errors.ts` 的 `CODEX_AUTH_ERROR_PATTERNS`（13 条正则），含 `/chatgpt authentication required to read rate limits/i`（**API Key 账号无法读取 ChatGPT 额度**）等。

**可复用判定**：`.orca` 账号体系与 hook 信任账本 → **REJECT（直接复用）**；「哪些错误证明登出」的判定逻辑 → **REFERENCE**。

## 6. 会话创建、发现、恢复及隔离

### 6.1 线程打开

`src/main/codex/structured/threads/codex-structured-thread-open.ts` 处理 `thread/resume` 的三类错误：

| 错误 | 判定 | 语义 |
| --- | --- | --- |
| `no rollout found for thread id <id>` | `isCodexNoRolloutError` | 该线程无历史 |
| `<session\|thread> <id> is archived` | `isCodexArchivedThreadError` | 线程已归档（需先 unarchive） |
| `thread <id> already has an active writer` | `isCodexActiveWriterError` | 已有活跃写入者 |

返回结构 `CodexOpenedThread` 含 `threadId`、`reportedPermissionMode`、`supersededThreadId`、`historyMode: 'legacy' | 'paginated'`、`model`、`effort`、`serviceTier`、`sandbox`、`ephemeral`。

**`historyMode` 是重要发现**：Codex 存在「legacy 未分页历史」与「分页历史」两种。Orca 的能力声明里写明：**「A thread with legacy, unpaginated history narrows this to unsupported once it runs.」**（`codex-structured-agent-definition.ts`）—— 即**运行期能力可以收窄**。

### 6.2 会话隔离

- 每个会话独立 `CODEX_HOME`（`accountHomeVariable: 'CODEX_HOME'`，`src/main/codex/structured/launch/codex-structured-agent-definition.ts`）。
- `src/shared/settings/global-settings-types.ts` 有 `codexShareHistoryAcrossAccounts`（默认开；关闭后「Orca links no sessions between accounts or into ~/.codex, and removes nothing already linked」）、`codexSessionSourceHome`（只影响历史发现，不改变账号/配置/hooks）。
- 账号切换：`src/main/codex-accounts/runtime-home/`、`managed-homes/`。

### 6.3 恢复链

`AgentSessionProviderHandle` 的「resume 延长链、fork 换根」模型（§见架构地图 §6.1）。Codex 侧 `resumeCursor` 不使用（Codex 用 thread id 本身）。

### 6.4 会话与运行实例的身份映射

三层：

| 层 | 标识 | 位置 |
| --- | --- | --- |
| Orca 会话 | `OrcaSessionId`（UUID，格式 `^[A-Za-z0-9_-]{8,128}$`） | `src/shared/agent-session/identity/agent-session-id.ts` |
| Codex 会话 | thread id（`nativeId`） | `codexProviderHandle(threadId)` |
| 编排 Task / Dispatch | `task_...` / dispatch id | `src/main/runtime/orchestration/db/` |

**映射规则**（源码原文）：Orca 会话 id **never** provider identity；执行位置从记录解析；**「PTYs have no id today; never use pane keys because later agents inherit panes.」**

**WF5 对照**：WF5 要求 `runtime_id` / `session_id` / `execution_instance_id` 三者分离记录。Orca 有 Orca 会话 id 与 provider 会话 id，但**没有第三层「执行实例 id」的显式概念**（其等价物是 provider 进程 pid + `processTreeUnproven` 标志）。**这是 Libravion 需要自建的一层。**

## 7. 模型选择

### 7.1 模型目录

`src/main/codex/structured/catalog/codex-structured-model-catalog.ts`：

- `MODEL_PAGE_LIMIT = 100`，`MAX_MODEL_PAGES = 20` —— 分页拉取模型目录。
- `effortChoice(value)` 读 `reasoningEffort` + `description`，标签映射：`xhigh` → 「Extra high」、`minimal` → 「Minimal」、其余首字母大写。
- 服务等级：`codex-structured-service-tier.ts`（`CODEX_DEFAULT_SERVICE_TIER`、`codexFastModeOfServiceTier`、`codexFastModeSupport`、`readCodexServiceTiers`）。
- 生效设置：`codex-structured-applied-settings.ts`。

### 7.2 模型与 effort 的归属

Codex 的能力声明：

```ts
restingOptions: {
  acceptsKey: isCodexTurnOptionKey,
  fallbackModels: () => null,      // 没有内置列表
  effortDefaultsToModel: false     // 运行中的子进程只回答线程报告过的 effort
}
```

对比 ACP 系：`fallbackModels: () => null` 也一样，但 `effortDefaultsToModel: false` 与之相同；差异在 `listedSelection`/`switchedEffort` 由各 dialect 提供。

### 7.3 静默期选项与「模型即选项键」

`src/main/codex/structured/turns/codex-turn-option-keys.ts` 提供 `isCodexTurnOptionKey`。Libravion 若做统一「会话选项」抽象，需要区分「模型是独立维度」还是「模型只是一个选项键」——Orca 用 `restingOptions.acceptsKey` 表达这个差异。

## 8. 工具审批

### 8.1 Orca 不自己批准 provider 审批

Codex 的能力声明是 `approvalEnforcement: 'provider'`。源码注释（能力契约文件）：**「provider enforces its launch permission setting; orca answers emitted requests by the session setting. Provider settings still control when requests are emitted, so this is not sandboxing.」**

即：**Orca 回答 Codex 发出的审批请求，但请求何时发出由 Codex 的策略决定**。这不是沙箱。

### 8.2 请求处置表

`src/main/codex/structured/prompts/codex-server-request-disposition.ts` 的 `disposeCodexServerRequest(registry, connection, request, readOnly)` —— **这是本文件中最可复用的一张表**：

| 方法 | 常量 | Orca 的处置 |
| --- | --- | --- |
| `item/commandExecution/requestApproval` | `CODEX_COMMAND_APPROVAL_METHOD` | 注册为持久 prompt |
| `item/fileChange/requestApproval` | `CODEX_FILE_CHANGE_APPROVAL_METHOD` | 注册为持久 prompt |
| `item/tool/requestUserInput` | `CODEX_USER_INPUT_METHOD` | 注册为持久 prompt |
| `mcpServer/elicitation/request` | `CODEX_MCP_ELICITATION_METHOD` | `{ action: 'decline', content: null, _meta: null }` |
| `item/permissions/requestApproval` | `CODEX_PERMISSIONS_APPROVAL_METHOD` | `{ permissions: {}, scope: 'turn', strictAutoReview: true }` |
| `item/tool/call` | `CODEX_DYNAMIC_TOOL_CALL_METHOD` | `{ contentItems: [], success: false }` |
| `applyPatchApproval`（旧） | `CODEX_LEGACY_APPLY_PATCH_APPROVAL_METHOD` | `{ decision: 'abort' }` |
| `execCommandApproval`（旧） | `CODEX_LEGACY_EXEC_APPROVAL_METHOD` | `{ decision: 'abort' }` |
| `account/chatgptAuthTokens/refresh` | `CODEX_AUTH_TOKEN_REFRESH_METHOD` | 错误 `-32001`：「Orca cannot refresh app-server auth tokens」 |
| `attestation/generate` | `CODEX_ATTESTATION_METHOD` | 错误 `-32001`：「Orca did not negotiate attestation」 |
| 未知 | — | 错误 `-32000`：「Orca rejected unrecognized blocking request」 |

**两个关键设计**：

1. **每个请求要么变成持久 prompt，要么收到安全回复** —— 注释原文：「Every app-server request either becomes a durable prompt or receives a safe reply.」这保证 provider 不会因为请求悬空而挂起。
2. **只读会话的请求不生成 prompt**：`codexReadOnlyAnswer(request, readOnly)` 直接给安全答案。注释：「A read-only session's asks never become prompts: nobody is watching to answer them.」

**对 Libravion 的价值**：这是「未知请求必须 fail-closed」的一个具体清单。Libravion 应有等价的处置表，且**默认拒绝而不是默认放行**。

### 8.3 审批的持久化

`src/main/codex/structured/prompts/codex-prompt-registry.ts`（+ `codex-prompt-registry-bounds.ts`）把审批请求登记为可持久化的 prompt；`codex-structured-prompt-items.ts`、`codex-structured-prompt-ownership.ts`、`codex-structured-prompt-replies.ts`、`codex-file-change-approval-detail.ts`、`codex-mcp-tool-approval.ts`、`codex-mcp-form-elicitation.ts` 负责载荷与回复。

### 8.4 Hook 信任（Codex 特有，**不可直接复用**）

`src/main/codex/trust/` 约 40 个文件，实现了 Codex `hooks.json` + `config.toml` 的信任派生、哈希台账、项目信任、用户钩子镜像、审批优先写入等。`codex-hook-trust-derivation.ts`、`codex-hook-hash-lookup.ts`、`codex-trust-grant-ledger.ts`、`codex-hook-trust-grant.ts`、`codex-managed-trust-reconciliation.ts`、`codex-project-trust-transaction.ts`。

**判定：REJECT（直接复用）**。理由：强绑定 Orca 自己的 `~/.orca` 目录布局、凭据体系与 UI 设置语义；且 Codex 官方文档侧对 hook 信任有独立要求（ZCode O10 记为 stable 但需人工审查并信任）。Libravion 若要支持 Codex hooks，应从 Codex 官方侧（ZCode 的 E1/E2 证据）自行实现，而不是搬 Orca 的实现。

## 9. 额度信息读取（三条链路，必须分开）

### 9.1 链路 A：Codex 协议

`src/main/codex/structured/catalog/codex-usage-limits.ts`：

- 监听 `notification:account/rateLimits/updated`。
- 解析错误文本里的重置时间：`TRY_AGAIN_AT = /\btry again at (?:([a-z]{3}) (\d{1,2})(?:st|nd|rd|th), (\d{4}) )?(\d{1,2}):(\d{2}) ([ap]m)\./i`。
  - 解析后必须落在**未来**，否则返回 undefined（注释：「The text drops seconds; the end of its minute is never before the real reset.」）。
  - 拒绝解析不在本机时区的时间（构造函数注释：「Codex's text names a time in its own zone: read it only when that zone is this machine's.」）。
- `CodexUsageLimits` 类维护 `CodexAccountRateLimits` 快照，字段含 `rateLimitReachedType`、`planType`。

**这是「厂商上报的真额度」**。

### 9.2 链路 B：ChatGPT 后端 HTTP

`src/main/rate-limits/providers/codex/` 下的：

- `codex-app-server-spawn.ts` —— **为读取额度而另起一个只读 app-server 进程**（`CODEX_SHORT_LIVED_PROBE_APP_SERVER_ARGS`，见 `src/main/codex-cli/codex-read-only-app-server-args.ts`），用 `spawnProcessOnWorkerThread` 跑在 worker thread 上（避免阻塞主进程）。
- `codex-backend-auth.ts` + `codex-backend-usage-client.ts` —— 带认证地请求 ChatGPT 后端。
- `codex-rpc-proxy-env.ts` —— 处理 `isManagedHostCodexHome`。
- `codex-usage-retry-guard.ts` —— 「Automatic GETs stop resending a bearer the endpoint keeps refusing; the user's reset POST is never held.」
- `codex-reset-credit-client.ts` —— 补充 reset credit。
- `codex-rate-limit-window-classification.ts` / `-mapper.ts` —— 窗口分类。

**注意**：`requestCodexBackend(url, init)` 显式 `credentials: 'omit'`，注释：「Keep account authentication explicit; the desktop session may hold unrelated cookies.」—— 这是个好实践。

### 9.3 链路 C：本地费用估算（**不是额度**）

`src/main/codex-usage/`：

- `codex-usage-cost-estimate.ts` 的 `estimateCostUsd(model, tokens)` 用 `MODEL_PRICING`（`codex-model-pricing.ts`）**本地价格表**估算。
- `codex-billable-tokens.ts` 类似（Claude 侧）。
- 数据来源是**扫描本地 transcript/rollout 文件**（`codex-session-file-discovery.ts`、`codex-rollout-file-parse.ts`），不是厂商上报。

**结论（对应任务书「不得把估算值描述为官方额度」）**：Orca 自己在源码层面就把两者分成了不同目录（`rate-limits/` vs `codex-usage/`、`claude-usage/`）。Libravion 复用时必须保持这一分离，并在回执字段上区分「厂商额度」与「本地估算」。

### 9.4 配额来源汇总

`src/main/rate-limits/providers/` 下的厂商目录（源码枚举）：
`antigravity`、`claude`、`codex`、`copilot`、`cursor`、`deepseek`、`gemini`、`grok`、`kimi`、`minimax`、`muse`、`opencode-go`、`zcode`。

## 10. 断线与异常处理（汇总）

| 场景 | Orca 的处理 | 源码位置 |
| --- | --- | --- |
| 协议级失败（分帧器 fatal） | `failTransport(error, 'protocol')`，立即结算 pending | `codex-app-server-connection.ts` |
| stdin 断（broken pipe） | `failTransport(error, 'stdin')`；closing 中则只结算 pending | 同上 |
| 进程退出 | 先 drain stdout，再结算 pending；`onExit` 只报一次 | 同上 |
| 请求超时 | `CodexAppServerTimeoutError` + `withProviderRequestTimeout` | 同上 |
| 握手失败且退出未证明 | `CodexAppServerHandshakeExitUnprovenError` | `codex-app-server-handshake-exit-proof.ts` |
| 帧过大 | `dispatcher.rejectOversized` | `codex-app-server-record-dispatch.ts` |
| 非法 JSON | 记诊断，不崩 | `codex-agent-message-delta-merging.ts` |
| 认证失效 | 仅 `unauthorized` 或 401 判定 | `codex-authentication-failure.ts` |
| 线程已归档 / 无历史 / 已有写入者 | 三种错误各自判定 | `codex-structured-thread-open.ts` |
| 额度读取反复 401 | `sendGuardedCodexGet` 停止重发 bearer（但用户主动的 reset POST 不受限制） | `codex-usage-retry-guard.ts` |

## 11. 会话与运行实例的身份映射（汇总表）

| 概念 | Orca 的表示 | WF5 对应 |
| --- | --- | --- |
| 宿主运行时 | 无显式 id；由执行主机 + 记录解析 | `runtime_id` |
| 模型会话 | `AgentSessionProviderHandle{ transport: 'codex-app-server', agent: 'codex', nativeId: threadId }` | `session_id` |
| 受控执行实例 | provider 进程 pid + `processTreeUnproven` | `execution_instance_id`（**Orca 无等价显式对象**） |
| 认领 | Task 级 `claimTaskForStart`（SQLite 事务内） | `Global Ownership Key`（**键不同：Orca 无跨 Stage 全局键**） |
| 派发 | Dispatch（一次 attempt） | `Attempt Key` + `dispatch_id` |
| 停止 | `interruptAcpTurn` 之外，Codex 侧靠 `turn/interrupt` + `managed.close(tree)` | `Stop Observation` |

## 12. 可复用判定（Codex 部分）

| 候选 | 分类 | 理由 |
| --- | --- | --- |
| `codex-app-server-connection.ts` 的传输层骨架（NDJSON 分帧、请求 ID、超时、drain-before-fail、退出证明接口） | **EXTRACT** | 纯 Node stream，无 Electron/React 依赖；需剥离 `provider-process`/`provider-relay` 依赖 |
| `codex-app-server-handshake.ts` | **ADAPT** | 极小；`experimentalApi: true` 的取舍需按 Libravion 策略重定 |
| `codex-server-request-disposition.ts` 的处置表 | **ADAPT** | 处置逻辑通用；错误文案与 `-32000` 语义需对齐 WF5 |
| `codex-structured-launch-args.ts` 的参数白名单 | **ADAPT** | 清单本身通用；需按 Libravion 的权限模型重写丢弃规则 |
| `codex-usage-limits.ts` 的重置时间解析 | **ADAPT** | 纯函数；时区假设需重述 |
| `provider-handle-encoding.ts` 的会话句柄编码 | **ADAPT** | 编码格式可用，但字段命名空间需对齐 WF5 的 `provider_id`/`adapter_id` |
| `src/main/codex/trust/`（hook 信任） | **REJECT** | 强绑定 Orca 私有目录与设置语义 |
| `src/main/codex-accounts/`（账号/CODEX_HOME 体系） | **REJECT** | 强绑定 Orca 凭据体系与 UI |
| `src/main/codex/trust/toml/`（config.toml 变更队列） | **REFERENCE** | 思路可读，实现与 Orca 配置耦合 |
| `codex-usage/`（本地 token 扫描与费用估算） | **REFERENCE** | 可借鉴「估算与额度分离」的做法，但代价模型是 Orca 的价格表 |

## 13. 本模块未完成与未验证项

| 项 | 状态 |
| --- | --- |
| 未安装 Codex CLI、未启动 app-server | **未做**（超出授权：不得安装运行依赖） |
| 握手是否在当前 Codex 版本成功 | **E0**。Orca 的握手包含 `experimentalApi: true`，说明它依赖的 Codex 版本有实验面；**具体版本约束未在本轮核对** |
| `account/rateLimits/*` 的实际返回形状 | **E0**。ZCode 的 L05 已记录 schema 生成结果（稳定面 333 个文件），但**本轮未复现** |
| ChatGPT 后端 URL 与请求形状 | **E0**。源码只见函数名与认证流程，未见硬编码端点常量（可能在配置或远端） |
| Orca 使用的 Codex 版本约束 | **部分**。`managedAgentCli('codex').available()` 与 `codexVersion` 字段表明有版本管理；具体最低版本未在本轮定位 |
| `src/main/codex/history/`（state db 回填） | **未研究** |
| `src/main/codex/trust/` 的完整流程 | **部分**，仅读到入口与文件清单 |
| Codex Cloud | **明确未实现**（负向检索） |

## 14. 证据索引

| 编号 | 路径 | 支撑结论 |
| --- | --- | --- |
| C01 | `src/main/codex/app-server/codex-app-server-connection.ts` | 传输层、超时、drain 结算、退出证明、reattach ID 连续性 |
| C02 | `src/main/codex/app-server/codex-app-server-handshake.ts` | 握手与能力协商 |
| C03 | `src/main/codex/app-server/codex-app-server-record-dispatch.ts` | 请求分发与 reattach 隔离 |
| C04 | `src/main/codex/app-server/codex-agent-message-delta-merging.ts` | 分帧与 delta 合并 |
| C05 | `src/main/codex/app-server/codex-app-server-relay.ts` | relay 工作标记与 ack floor |
| C06 | `src/main/codex/structured/acquisition/codex-structured-connection-opener.ts` | 共享 vs 独占决策、Windows 例外 |
| C07 | `src/main/codex/structured/launch/codex-structured-launch-args.ts` | 参数白名单与权限 config 过滤 |
| C08 | `src/main/codex/structured/launch/codex-structured-agent-definition.ts` | Codex 能力声明 |
| C09 | `src/main/codex/structured/prompts/codex-server-request-disposition.ts` | 请求处置表 |
| C10 | `src/main/codex/structured/prompts/codex-prompt-registry.ts` | 审批持久化注册表 |
| C11 | `src/main/codex/structured/threads/codex-structured-thread-open.ts` | resume 三类错误与 `historyMode` |
| C12 | `src/main/codex/structured/catalog/codex-usage-limits.ts` | 额度快照与重置时间解析 |
| C13 | `src/main/codex/structured/catalog/codex-structured-model-catalog.ts` | 模型目录分页与 effort |
| C14 | `src/main/codex/structured/session-lifecycle/codex-authentication-failure.ts` | 登出判定 |
| C15 | `src/shared/agent-accounts/codex/codex-auth-errors.ts` | 认证错误模式库与登录链接广播 |
| C16 | `src/main/rate-limits/providers/codex/codex-app-server-spawn.ts` | 只读探针 app-server |
| C17 | `src/main/rate-limits/providers/codex/codex-usage-retry-guard.ts` | 停止重发 bearer |
| C18 | `src/main/codex-usage/codex-usage-cost-estimate.ts` | 本地费用估算（**非额度**） |
| C19 | `src/shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle.ts` | 会话句柄契约 |
| C20 | `src/shared/agent-session/identity/orca-session-address.ts` | Orca id 与 provider 身份分离 |
| C21 | `src/main/codex/trust/` | hook 信任（REJECT 判定依据） |
| C22 | `src/main/codex-cli/codex-read-only-app-server-args.ts` | 只读 app-server 参数 |
| C23 | `src/shared/agent-session/capabilities/agent-session-capabilities.ts` | `approvalEnforcement` 语义 |
| C24 | `src/main/codex/structured/journal/` | 事件→日志翻译层 |
| C25 | `src/cli/terminals/codex-command-classification.ts` | 「Bare codex cloud is interactive」（负向证据） |
| C26 | ZCode `docs/research/codex/CODEX-ADAPTER-RESEARCH.md` §3.4（分支 `research/libravion-arch-001-r01-codex` @ `c000ba12`，只读参考） | App Server 接口面与成熟度（E1/E2，来自 openai/codex） |

---
状态：**READY FOR HUMAN REVIEW**
