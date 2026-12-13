# ORCA-ARCHITECTURE-MAP · Orca 总体工程架构地图

> LIBRAVION-REUSE-001 · R01 · 阶段 RESEARCH ONLY
> 配套文件：[Codex 集成](ORCA-CODEX-INTEGRATION.md) · [DSH/ACP 集成](ORCA-DSH-ACP-INTEGRATION.md) · [Agent 支持矩阵](ORCA-AGENT-SUPPORT-MATRIX.md) · [核心基础设施](ORCA-CORE-INFRASTRUCTURE.md) · [复用矩阵](ORCA-REUSE-MATRIX.md) · [许可证与依赖](ORCA-LICENSE-DEPENDENCY-REVIEW.md) · [集成建议](LIBRAVION-INTEGRATION-PROPOSAL.md) · [验证计划](ORCA-REUSE-VALIDATION-PLAN.md) · [执行回执](REUSE-001-EXECUTION-RECEIPT.md)

## 0. 本文件的范围与证据口径

| 项 | 值 |
| --- | --- |
| Orca 仓库 | `https://github.com/stablyai/orca`（GitHub repo id `1183888342`，创建于 2026-03-17，默认分支 `main`） |
| 固定源码 SHA | `793dd75aa78902f328be633ec0dff17550b74cb3`（对应 tag `v1.4.308`，tag 对象 `f232782805dccfebbb5bf3cf5e47166b8608818b`，发布于 2026-12-12） |
| 固定 HEAD（对照） | `fdf48d440030142d68790bcad86b5cbeb48b7b3c`（`main` HEAD，commit 标题 `fix(usage): pluralize Codex credit balance across all locales (#66459)`） |
| 获取方式 | `codeload.github.com` tarball（只读下载），未执行其代码、未安装其依赖、未运行其构建 |
| 主许可证 | MIT，Copyright (c) 2026 Lovecast Inc.（`LICENSE`，21 行） |
| 证据等级 | 本文件全部结论为 **E2（官方源码及明确接口定义）**；涉及运行行为的表述一律标注 E0（未在本轮验证） |

**本轮未做**：未克隆并构建 Orca，未运行任何 Orca 二进制，未启动任何 Agent CLI，未使用任何账户凭据，未发起任何模型推理。因此本文件描述的是「源码里存在什么」，不是「已实测可用」。

### 0.1 证据等级映射

本轮统一采用任务书第 12 节的 E0–E5 定义。ZCode 的 Codex 报告（分支 `research/libravion-arch-001-r01-codex` @ `c000ba120ccb0804d70a4b5b97026ffd79b55777` 的 `docs/research/codex/`；按任务要求该提交仅作只读参考，**未并入本任务分支**）使用了自己的编号（O/S/C/L/P），映射如下：

| ZCode 编号 | 含义 | 本轮等级 |
| --- | --- | --- |
| O / S | 官方文档原文 | E1 |
| C | 官方源码（openai/codex `rust-v0.175.0`） | E2 |
| L | 本机只读观测（版本号、help、schema 生成） | E2（限定范围） |
| P | 项目内文档 | E0（内部既有结论，不作为外部事实来源） |

ZCode 原始报告未被修改；其编号在引用处同时保留。

## 1. 结论速览

1. **Orca 是一个 Electron + TypeScript 的多 Agent IDE/编排器，不是库。** 顶层 `electron.vite.config.ts` 定义 main/preload/renderer 三段构建；`src/main/index.ts` 是 Electron 主进程入口。源码规模约 37,406 个 `.ts/.tsx` 文件、181,600 行，分布在 `src/main`、`src/shared`、`src/renderer`、`src/cli`、`src/preload`、`src/mobile`、`native`（Rust 绑定）七个顶层目录。
2. **核心资产是「一套统一的结构化会话抽象 + 两个协议适配器 + 一套编排/运行时基础设施」**，而不是任何单一 Agent 的集成。这套抽象本身是可读的、可移植性中等、可复用的。
3. **Agent 适配有三类路径**：
   - **原生协议适配**（每家一套）：`codex`（Codex App Server，JSON-RPC over stdio）、`claude`（Claude Agent SDK）、`amp` 等。
   - **ACP 通用适配**（一套多厂商）：`src/main/acp/` 下 21 个 `AcpLaunchSpec` 覆盖 Grok、OpenCode、Antigravity、DSH、Cursor、Kimi、Gemini、Devin 等。
   - 其余 Agent 走 **终端嵌入**（PTY 里跑 CLI，靠标题/进程名识别状态）。
4. **Agent 注册采用「能力声明 + 适配器实现」双轨制**（`src/main/native-chat/agent-session-wire/providers/structured-agent-registry.ts:33-52`）：注册时校验「声明的能力必须有对应适配器方法」，否则构造期直接抛错。这是本次研究中最值得 Libravion 借鉴的工程模式之一。
5. **远程执行是「运行位置」维度，不是「厂商云端」维度。** Orca 的四种运行模式（本地桌面 / SSH 目标 / Remote Orca Server / 每工作区云 VM）全部是「用户自己拥有的机器或自己账号下的云主机」；文档明确写「Orca does **not** sell managed VPS hosting」。**未发现任何厂商原生托管 Agent 执行路径**（Codex Cloud 等）的实现。
6. **编排层（Orchestration）是一个「Run/Task/Dispatch/Message/Decision Gate」模型**，与 Libravion WF5 共享契约在概念上高度重叠，但**缺少 WF5 要求的全局所有权键、原子认领、UNKNOWN 保留占用等治理语义**。
7. **「计算额度监控」是双轨的**：厂商上报的额度（rate limit）与本地扫描出来的 token 用量估算（cost estimate）。源码中明确区分二者（`codex-usage-cost-estimate.ts` 的 `estimateCostUsd` 用本地价格表估算，与 `rate-limits/providers/*` 的厂商额度读取是两条完全不同的链路）。

## 2. 顶层目录与模块地图

### 2.1 进程分层

| 目录 | 角色 | 证据 |
| --- | --- | --- |
| `src/main` | Electron 主进程。承载所有 provider 进程管理、PTY、持久化、编排、远程、网络。约 190 个一级子目录。 | `src/main/index.ts:1-60` 的启动序列 |
| `src/preload` | 渲染进程桥。`src/preload/api-types.ts` 汇总各域 API 类型（accounts、hooks、usage、filesystem、git、mobile 等）。 | `src/preload/api-types.ts:1-40` |
| `src/renderer` | React 渲染层。含 `src/renderer/src`、`index.html`、`web-index.html`、`space.html`、`popout.html`（多窗口形态）。 | `ls src/renderer` |
| `src/shared` | 主/渲染/CLI/移动端共享的纯类型与纯函数。约 330 个一级条目。**这是可移植性最高的层**。 | `ls src/shared` |
| `src/cli` | `orca` CLI（`src/cli/cli-main.ts`）。含 `agents`、`orchestration`、`runtime`、`terminals`、`workspaces`、`skills` 等子命令族。 | `src/cli/cli-main.ts` |
| `src/mobile` | React Native 移动端，含 `rpc-foundation`、`modules`、`packages`。 | `ls src/mobile` |
| `src/packages/process-host` | 唯一的内部 workspace 包（`@orca/process-host`，`private: true`），负责子进程 spawn、取消、进程树终止。**独立可抽离**。 | `src/packages/process-host/package.json` |
| `native/*` | 22 个 Rust 原生绑定目录（`orca-sidecar`、`orca-terminal-host`、`provider-exec`、`windows-agent-hook` 等），其中 4 个带 `Cargo.toml`。 | `find native -maxdepth 2 -name Cargo.toml` |

### 2.2 关键技术栈（`package.json`）

运行时依赖仅 13 个（`dependencies`），其余 137 个在 `devDependencies`：

| 依赖 | 版本 | 用途（依据） |
| --- | --- | --- |
| `node-pty` | ^1.1.0 | 终端嵌入 |
| `ssh2` | ^1.17.0 | SSH 主机 |
| `ws` | ^8.23.1 | WebSocket 传输 |
| `tweetnacl` | ^1.0.3 | 远程运行时 E2EE |
| `zod` | ~4.6.7 | 全代码库的 Schema 校验（`lazyZodSchema` 包装） |
| `smol-toml` | 1.9.1 | Codex `config.toml` 解析 |
| `yaml` | ^2.9.1 | 插件/配置 |
| `@anthropic-ai/claude-agent-sdk` | 0.3.330 | Claude 原生适配 |
| `i18next` | ^26.7.2 | 多语言 |
| `@parcel/watcher` | ^2.5.6 | 文件监听 |
| `serve-sim` | 0.1.47 | 本地服务模拟 |
| `jsonc-parser` | ^3.3.1 | JSONC |
| `@orca/process-host` | workspace:* | 内部进程宿主 |

devDependencies 关键项：`electron` 45.6.1、`react` ~19.2.9、`typescript` ^7.0.2、`vite` ^8.4.2、`vitest` 5.1.0。

**结论**：Orca 的核心运行时依赖极薄，绝大多数重量来自 devDependencies（Electron/React/Vite/测试工具）。这对「抽离底层模块」是好消息 —— 抽离 `@orca/process-host` + `zod` + `node-pty` 不必继承 Electron。

## 3. 主进程 / 渲染进程 / 进程间通信

### 3.1 IPC 分层

`src/main/ipc/` 下约 40 个子目录（`accounts`、`pty`、`filesystem`、`plugins`、`hooks`、`skills`、`runtime-transfers`、`runtime-environments`、`developer-permissions`、`preflight` 等），顶层还有 `app.ts`、`automations.ts`、`diagnostics.ts`、`export.ts` 等注册文件。

渲染进程不直接碰 Electron API，而是通过 `src/preload/api/**` 暴露的类型化 API 面（`src/preload/api-types.ts` 汇总约 40 个域）。`src/main/ipc/register-core-handlers/` 与 `lazy-*-handlers.ts`（如 `lazy-native-chat-handlers.ts`、`lazy-rate-limits-handlers.ts`）表明 IPC handler 采用**按域懒加载**注册。

### 3.2 内部 RPC（渲染/CLI ↔ 运行时）

除 Electron IPC 外，Orca 有一套独立的运行时 RPC 层：`src/main/runtime/rpc/`（含 `core.ts`、`dispatcher.ts`、`transport.ts`、`transports/`、`methods/`、`orchestration/`、`terminal/`、`mobile/`）。这层同时服务 CLI（`orca orchestration …`）、移动端和远程客户端 —— `src/shared/rpc-contract/` 下有分域的参数契约（`rpc-params-catalog.generated.ts` 等）。

**UI 耦合程度评估**：`src/shared/rpc-contract/**` 与 `src/main/runtime/rpc/core.ts` 基本不含 UI 概念，是**低耦合、可移植**的一层。`src/renderer/**` 则是**完全耦合**的一层（React 组件、状态、设计 token）。

### 3.3 编排 RPC 契约（跨进程多 Agent 协作的关键）

`src/shared/orchestration/orchestration-rpc-contract.ts` 定义了 mutation 方法集合与只读判定：

```
orchestration.runCreate / runUse / send / reply / taskCreate / taskUpdate /
dispatch / workerStart / workerStop / workerDockStop / workerDockAcknowledge /
workerAbandon / workerRelease / workerRetain / approvalAnswer / ask /
gateCreate / gateResolve / reset / federationAttachStart / federationAck /
federationImport / federationStop / federationRelease / federationRetain /
peerRunCancel
```

并定义 `isOrchestrationMutation`、`isDurableMutation`、`isTerminalPromptMutation`，以及退役方法 `orchestration.run` / `orchestration.runStop`。

**这是本轮最有价值的可移植资产之一**：一个把「多 Agent 协作」表达为**方法级 + 持久化等级**的契约。Libravion WF5 共享契约的 Adapter 逻辑接口（`capabilities/health/quota/start/status/cancel/checkpoint/resume/receipt/reconcile/verify_stop`）与之语义相近但粒度更细。

## 4. Agent 注册与能力定义

### 4.1 能力契约

`src/shared/agent-session/capabilities/agent-session-capabilities.ts`（31 行）定义 `AgentSessionCapabilities`：

| 字段 | 类型 | 语义（源码注释） |
| --- | --- | --- |
| `rewind` | boolean | 回滚到某一轮之前 |
| `portableRewind` | `true` | rewind 靠「新建会话 + 交接历史」实现，而非 Agent 自身回滚 |
| `fork` | `'checkpoint' \| 'tip' \| 'portable'` | 复制会话的能力级别 |
| `portableFork` | `true` | 同上，可移植 |
| `compact` / `compactInstructions` / `compactBesideBackgroundTasks` | boolean | 上下文压缩及其语义 |
| `mcpServers` | boolean | `/mcp` 打开 Orca 面板 |
| `threadGoal` | boolean | 可在会话上设置/变更目标 |
| `contextUsage` | boolean | 回合报告上下文窗口占用 |
| `imagePrompts` | boolean | 支持图片提示 |
| `steering` | `'inject' \| 'queue'` | 运行中消息是立刻注入还是排队 |
| `approvalEnforcement` | `'provider' \| 'orca'` | 审批由 provider 执行还是 Orca 回答（注释明确：**这不是沙箱**） |

文件头注释确立了一条重要原则：**「按声明的能力分支，不按 agent 名字分支。Session 可以收窄能力，永远不能放宽。」**

### 4.2 注册表

`src/main/native-chat/agent-session-wire/providers/structured-agent-registry.ts`：

- `StructuredAgentRegistry` 构造时对每个注册项做两项校验（`:33-52`）：
  1. 同一 `agent` 不得重复注册；
  2. **声明的能力必须有对应适配器方法** —— `requiredAdapterMethods()` 根据 `capabilities.fork/compact/threadGoal/rewind` 推出必须存在的方法名（`copyConversation` / `compact` / `changeThreadGoal` / `rewind`+`recoverRewind`），缺失即抛错。
- 查询 API：`registration()` / `registrations()` / `definition()` / `definitions()` / `capabilities()`。
- 注释：`Live sessions may narrow declared capabilities, never widen them.`（`:70`）

### 4.3 能力 → 实现的两个具体样例

**Codex**（`src/main/codex/structured/launch/codex-structured-agent-definition.ts`，34 行）：

```ts
export const CODEX_STRUCTURED_AGENT: DirectoryAccountAgentDefinition = {
  agent: 'codex',
  handleTransport: 'codex-app-server',
  accountHomeVariable: 'CODEX_HOME',
  managedRuntime: () => managedAgentCli('codex').available(),
  instructionsEachStart: false,
  capabilities: {
    rewind: true, fork: 'checkpoint', compact: true, mcpServers: true,
    threadGoal: true, contextUsage: true, imagePrompts: true,
    steering: 'inject',
    approvalEnforcement: 'provider'   // 审批与沙箱策略随线程走，app-server 执行
  },
  restingOptions: { acceptsKey: isCodexTurnOptionKey, fallbackModels: () => null, effortDefaultsToModel: false }
}
```

**ACP 系**（`src/main/acp/session/acp-structured-agent-definitions.ts`，`acpStructuredAgentDefinition`）：ACP 没有稳定的 rewind/goal 方法，因此统一声明 `rewind: true, portableRewind: true, threadGoal: false, approvalEnforcement: 'orca'`；`fork` 默认 `'portable'`，但只有 `omp`/`opencode`/`opencode2` 因有 transcript 导入器才升级为 `'tip'`。

**可复用性判断**：能力契约 + 注册校验 + 「声明不得虚报」的模式，是**纯逻辑、无 UI 依赖、可直接移植**的（REFERENCE/REUSE 级）。

## 5. 原生协议通信层

### 5.1 两套传输实现

| 传输 | 目录 | 协议 | 承载 Agent |
| --- | --- | --- | --- |
| Codex App Server | `src/main/codex/app-server/`（21 个文件 + `shared-servers/`） | JSON-RPC over stdio（每行一个 JSON） | Codex |
| ACP | `src/main/acp/transport/` + `src/main/acp/protocol/` | NDJSON JSON-RPC over stdio | 21 个 ACP Agent |
| Claude | `src/main/claude/sdk-transport/`、`claude-stream-json-connection.ts` | Claude Agent SDK / stream-json | Claude |

### 5.2 ACP 协议生成（供应链可验证的范例）

`src/main/acp/generated/acp-protocol.generated.ts`（1625 行）头部写明：

```
// ACP schema-v1.21.0, legacy model API v0.11.6; SPDX-License-Identifier: Apache-2.0.
// Inputs sha256: schema 7f77702b… , legacy b3cf8687… , license f250d08c…
// Body sha256: 1cf58f60ca6320e2f48e848e86fbdab9f60df6e673f0f2125ee15899fc0b3a08
```

生成器 `config/scripts/acp/generate-protocol.mjs` 从 `https://github.com/agentclientprotocol/agent-client-protocol` 的固定 release 下载 schema/legacy/license，逐个校验 sha256；`--check` 模式**离线**校验生成物头部与 body 哈希；`--check-online` 才会联网逐字节比对。`package.json` 有 `generate:acp-protocol` / `verify:acp-protocol` 两个脚本。

**可复用性判断**：这套「固定上游版本 + 输入哈希 + 生成物自校验」的机制，是 Libravion 引入任何外部协议 schema 时应直接照抄的**流程**（REFERENCE），代码本身为 Apache-2.0 生成物，不构成复用障碍。

### 5.3 JSON-RPC 传输层要点

`src/main/acp/transport/acp-json-rpc-peer.ts`（`AcpJsonRpcPeer`）：

- 增量 NDJSON 分帧（`createIncrementalNdjsonFramer`）。
- 写队列有上限（`AcpWriteQueue`，`maxQueuedWriteBytes`），超限即终止。
- 单行超长（`acp-oversized-lines.ts`）走 `settleOversizedAcpLine`，按前缀回错误而不是崩溃。
- 未支持方法回 `-32601`；中止的处理函数回 `-32800`；连接关闭时未回应的请求全部结算。
- 到达请求上限由 `AcpIncomingRequests` 的 `maxIncomingRequests` 控制。

对应 Codex 侧 `src/main/codex/app-server/codex-app-server-connection.ts`（334 行）实现了同构的机制，且额外具备：

- `request(method, params, {timeoutMs})` 默认 30,000ms（`DEFAULT_CODEX_REQUEST_TIMEOUT_MS`）。
- 请求 ID 单调递增，relay 场景下从 `maxClientRequestId` 之上起算（reattach 时不与旧 app 的请求 ID 冲突）。
- 传输失效分级：`failTransport(error, 'protocol' | 'stdin')`；退出时**先 drain stdout 再结算 pending**，保证「退出前刚写入的答案仍能结算其调用」。
- `processTreeUnproven` 属性：根进程已退出但进程树未证明退出时显式暴露（`closeResult.tree !== 'exited'`）——这一点与 WF5 的 `STOP_UNKNOWN` 语义高度一致。

## 6. Session 管理层

### 6.1 身份模型

`src/shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle.ts` 定义 `AgentSessionProviderHandle`：

```
{ transport: 'claude-sdk' | 'codex-app-server' | (string & {}),
  agent: AgentType,
  nativeId: string,        // provider 自己的会话 id（Codex 的 thread id）
  resumeCursor?: string }  // 适配器私有的恢复游标，共享代码不解析
```

关键约束（文件头注释）：

- 「Handles expose transport, agent and conversation ID; **adapters alone read resumeCursor**（encoding lives separately）」——适配器边界清晰。
- 「Resumes extend a chain; forks change its root.」
- 内建命名空间只有两个：`claude-sdk`/`claude` 与 `codex-app-server`/`codex`（`agent-session-provider-handle-encoding.ts:13-24`）；其他 agent 使用中性形式，旧读者拒绝。
- 编码长度有界：`MAX_HANDLE_FIELD_LENGTH = 512`、`MAX_NEUTRAL_HANDLE_KEY_LENGTH = 8192`、`MAX_RESUME_CURSOR_LENGTH = 4096`。

Orca 自身的会话 id 与 provider 身份**严格分离**：`src/shared/agent-session/identity/orca-session-address.ts` 明确「Orca-minted structured session identity (record id/ORCA_AGENT_SESSION_ID), **never provider identity**」，并规定「Resolve execution location from records. **PTYs have no id today; never use pane keys because later agents inherit panes.**」

### 6.2 会话记录与目录

`src/shared/agent-session/` 下按关注点拆成 16 个子目录：`journal`（对话日志）、`lifecycle`（records/leases/accounts/launch/resume/rewind/stopping/provider-switch/operations）、`failures`、`options`、`requests`、`view`、`conversation-naming`、`conversation-context`、`background-tasks`、`thread-goals`、`agent-discovery`、`identity`、`capabilities`、`chat-deletion`。

`src/main/native-chat/agent-session-wire/` 则是「运行时侧」：host（会话宿主）、providers（适配器）、acquisition（获取）、delivery（投递）、publication（发布）、journal-ingress（日志入口）、observations、recovery、rewind、operations、startup、termination、options、command-details。

### 6.3 停止与恢复

- `src/shared/agent-session/lifecycle/stopping/agent-session-stop-capabilities.ts`：停止能力按 session 判定。
- `src/shared/agent-session/lifecycle/leases/`：`agent-session-lease-adjudication.ts`、`agent-session-next-fence.ts`、`claimed-agent-pty-owner.ts` —— **租约 + fence（栅栏号）模型**，用于跨进程判定「谁拥有这个会话」。
- 恢复：`src/shared/agent-session/lifecycle/resume/` 与 `src/main/runtime/agent-session/` 下的 `records`、`ownership`。

**与 WF5 共享契约的对应关系**：WF5 的 `Attempt Key`、`Ownership`（UNCLAIMED/HELD/RELEASE_PENDING/RELEASED）、`Stop Observation`（NOT_REQUESTED/CANCEL_REQUESTED/STOP_CONFIRMED/STOP_UNKNOWN）在 Orca 侧能找到**功能等价的构件**（dispatch context + worker state + claim + release-pending + stop verdict），但**没有全局单一所有权键**，也没有 WF5-INV-017 要求的原子条件更新证明。

## 7. 终端与运行环境管理

### 7.1 PTY 层

`src/main/pty/`：`rust-pty-host/`（Rust 原生 PTY 宿主）、`process-retirement/`（26+ 文件，含 `pty-exit-proof.ts`、`pty-descendant-termination.ts`、`posix-pty-process-groups.ts`、`idle-pty-teardown-refusal.ts`）、`scrollback/`、`history/`、`environment/`、`shell-startup/`。

关键文件语义：

- `pty-exit-proof.ts` —— 证明 PTY 及其后代是否真的退出。
- `pty-descendant-termination.ts` —— 后代进程终止。
- `idle-pty-teardown-refusal.ts` —— **拒绝**在空闲时随意拆掉 PTY（避免误杀）。

### 7.2 Provider 进程层

`src/main/provider-process/`（40+ 文件）是 Codex/ACP/Claude 这类 provider 进程的统一生命周期层：

| 关注点 | 文件 |
| --- | --- |
| 进程所有权日志 | `provider-ownership-journal.ts` |
| 启动证明 | `provider-ownership-launch-proof.ts` |
| 启动/引导状态 | `provider-bootstrap-status.ts` |
| 输出排空 | `provider-exit-output-drain.ts`、`provider-output-end.ts` |
| 进程组清理 | `direct-provider-group-reap.ts`、`provider-group-orphan-guard.ts` |
| 故障归属 | `provider-fault-ownership.ts` |
| 停止 | `direct-provider-stop.ts` |

底层实现集中在 `src/packages/process-host/src/`：`spawn-process.ts`、`process-tree-termination.ts`、`windows-tree-kill.ts`、`posix-group-termination.ts`、`cancel-process-acquisition.ts`、`close-process-registry.ts`、`bounded-output-sink.ts`、`retryable-process-exit-proof.ts`。

### 7.3 Provider Relay（跨进程存活）

`src/main/provider-relay/`（30+ 文件）实现「provider 进程跑在终端守护进程下，因此能比 GUI 更长久活」。关键概念：

- `provider-relay-attach-retry.ts`、`provider-relay-detach-policy-for.ts`、`provider-relay-ack-batch.ts`。
- `provider-relay-unrouted-gate.ts` —— `refuseUnprovenUnroutedRun()`：**无法证明路由已建立时拒绝运行**。这与 WF5 的「可靠对账」思想一致。
- `provider-relay-ended-tree-proof.ts` —— 结束时的进程树证明。

### 7.4 Terminal Daemon

`src/main/daemon/` 自带一份 `AGENTS.md`，其中记载的 socket 端点所有权协议（私有名 `.p<hex>` → 独占 `link` → 证明占用者已死 → 复查目录项未易手 → 一次 `rename` → 验证）是一个**可直接借鉴的分布式端点所有权实现范式**，与 WF5-INV-017「全局唯一认领需要经验证的原子条件更新和旧写入者隔离」高度同构。

## 8. 数据持久化

| 层 | 位置 | 说明 |
| --- | --- | --- |
| 编排数据 | `src/main/runtime/orchestration/db/` | SQLite。核心表 `runs`、`messages`、`deliveries`、`tasks`、`dispatch_context`、`worker_dispatch`、`decision_gates` 等。有完整迁移链（`schema/migrate-v2-v12.ts`）。 |
| 数据库工具 | `src/main/sqlite/` | `sync-database.ts`（同步 DB 抽象）、`node-sqlite-reader-api.ts`、`row-cache/`、`harden-database-files.ts`、`sqlite-schema-write-floor.ts`、`versioned-cache-database.ts`。 |
| 原子写 | `src/main/persistence/atomic-snapshot-writer.ts` | 快照式原子写。 |
| 配置/偏好 | `src/main/persistence/preferences/`、`profile-state/`、`profile-save-domains.ts` | 配置文件域划分。 |
| 编排记录写入 | `src/main/runtime/orchestration/db/lifecycle-write-transaction-runner.ts` | 生命周期写事务执行器。 |
| 权限 | `src/main/runtime/orchestration/db/database-file-permissions.ts` | 数据库文件权限收紧。 |

**与 WF5 的差距**：WF5 要求「按 Global Ownership Key 的全局唯一认领需要经验证的原子条件更新和旧写入者隔离」（WF5-INV-017），并明确「Journal 自身不具备原子锁语义」。Orca 的编排写入走 SQLite 事务（`lifecycle-write-transaction-runner.ts`），**事务是原子的，但 Orca 的认领键是 Task 维度的，没有跨 Stage 的全局所有权键**。

## 9. 工作流编排（Orchestration）

### 9.1 数据模型

`src/main/runtime/orchestration/db/create-core-tables-sql.ts` 中 `runs` 表含 `coordinator_handle`、`coordinator_pane_key`、`coordinator_orca_session_id`、`coordinator_orca_session_id_generation`、`consumer_generation`、`legacy` 字段；`messages` 表有 `delivery_contract`（`legacy_direct` / `current_delivery` / `audit_only`）、`from_handle`、`to_handle`、`thread_id`、`pointer_process_incarnation` 等。

`messages.type` 枚举：`status`、`dispatch`、`worker_done`、`merge_ready`、`escalation`、`handoff`、`decision_gate`、`question`、`heartbeat`。

### 9.2 认领与重复领单防护

`src/main/runtime/orchestration/db/tasks/task-start-claim.ts`（121 行）—— `claimTaskForStart(db, task, start)`：

- 在调用方写事务内执行「一次认领」（注释：**"The one claim every start of a Task passes, inside its caller's write transaction"**）。
- 若远端 placement 处于 `reserved`，直接 `taskNotStartableError` —— **远端占位期间本地不得再起**。
- 重试链校验：必须指向同一 Task 的**最新**一次已结算 attempt；`circuit_broken` 的 Task **不再重试**（失败计数达阈值后拒绝）。
- 状态必须落在 `failed`/`blocked`/`ready` 之一，否则拒绝。

`src/shared/orchestration/orchestration-dispatch-refusal-contract.ts` 定义了结构化的拒绝回执：`DispatchRefusalReceipt { code: 'task_not_found' | 'task_not_startable' | 'inject_rejected', message, data: { nextSteps } }`，并为每种 code 生成可执行的 `nextSteps`。这与 WF5 的「拒绝必须保留证据并给出下一步」高度一致。

### 9.3 审批与人工边界

- `src/main/runtime/orchestration/workers/approvals/`（20+ 文件）：`terminal-worker-approval-book.ts`、`terminal-worker-approval-holds.ts`、`antigravity-terminal-approval-holds.ts`（**Antigravity 特有**）、`chat-worker-approval-prompt.ts`、`worker-approval-report.ts`。
- `src/shared/orchestration/approvals/`：`worker-approval-payload.ts`、`worker-approval-record.ts`、`worker-approval-time-left.ts`。
- 决策门：`src/main/runtime/orchestration/db/decision-gates/decision-gate-store.ts` —— `decision_gates` 表含 `run_id`、`task_id`、`question`、`options`、`status`（pending/resolved/timeout）、`resolution`、`resolved_at`。
- 文档侧（`docs/site/content/docs/cli/orchestration.mdx`）明确：**「When a worker stops at a permission prompt, the escalation names the prompt. Only a person can allow it」**；并把「协调者可否代批」做成显式开关（默认关闭），且「The user still sees Allow and Deny, and the first answer wins」。

**与 WF5 共享契约的兼容性评估**：Orca 的「审批只有人能做」「协调者代批是显式开关且用户仍可见」「first answer wins」这三条，与 WF5 的「人工审批边界」「Auto Review 不能充当 Human 授权来源」（`docs/v5/risks.md` P1-DSH-APPROVAL）方向一致。

### 9.4 联邦与远程 worker

`src/main/runtime/orchestration/federation/`（含 `remote-owned/`）实现跨机器 worker。`src/shared/orchestration/remote-owned-wire.ts`、`src/shared/orchestration/orchestration-federation-error-codes.ts`、`orchestration-runtime-capabilities.ts` 定义能力协商。

`src/shared/orchestration/orchestration-runtime-capabilities.ts` 是一份**能力协商清单**（约 40+ 条），例如：

```
orchestration.federation.v1
orchestration.worker-stop-verdict.v1
orchestration.worker-stop-helpers.v1
orchestration.worker-auto-release.v1
orchestration.worker-turn-stop-reports.v1
orchestration.paired-worker-approvals.v1
orchestration.person-approvals.v1
orchestration.replay-only-retry.v1
```

其中 `orchestration.replay-only-retry.v1` 的注释值得单独记录：

> 「Contract 1 admitted only as a replay or join of an existing receipt, for a `worker_done` retry after a timeout that may have been delivered. Reserved: a future contract must not reuse this number.」

这是 **WF5-INV-006「同 Dispatch ID 不自动授予补投资格」** 的一个具体实现形态。

### 9.5 编排的成熟度

`docs/site/content/docs/cli/orchestration.mdx` 顶部标注 **Experimental**：「Enable orchestration under Settings → Experimental before using these commands. The experimental Orchestration panel and its switch are temporarily unavailable.」

**这是评估可复用性的关键事实**：编排层在 Orca 自身都还是实验特性，UI 面板临时下线，其稳定性承诺弱于主体功能。

## 10. 远程执行机制

### 10.1 四种运行模式（文档级事实，E1）

`docs/site/content/docs/ways-to-run.mdx` 给出官方对照表：

| 模式 | 文件与 Agent 所在 | 机器归属 | 适用 |
| --- | --- | --- | --- |
| Local | 你的桌面 | 你 | 日常开发 |
| SSH target | SSH 远端主机 | 你/你的团队 | 开发机、GPU 主机、常开 VPS |
| Remote Orca Server | 运行 Orca 桌面版或 `orca serve` 的机器 | 你/你的团队 | 常驻共享运行时、移动端、自动化 |
| Cloud VM / per-workspace environment | 每工作区一次性 VM/沙箱 | 你的云账号（自带） | 隔离的一次性 Agent 计算 |

同一文档明写：**「Orca does not sell managed VPS hosting. Remote modes always use machines and cloud accounts you control.」**

### 10.2 主机种类分类

`src/shared/remote-runtime/host-catalog/runtime-environment-host-kind.ts`：

```ts
export type RuntimeEnvironmentHost<T> =
  | { kind: 'network'; environment: T }
  | { kind: 'ssh'; environment: T }
  | { kind: 'wsl'; environment: T; deployment: OrcadWslDeploymentLink }
```

三种主机种类：**network（直连）/ ssh（SSH 隧道）/ wsl（本机 wsl.exe 桥）**。**没有第四种「厂商托管」**。

### 10.3 orcad：自托管服务端

`src/main/orcad/` 是 `orca serve` 的服务端实现：`main.ts`、`serve-startup/`、`host-runtime/`、`runtime-launch/`、`host-lifecycle/`、`account-launch/`、`credentials/`、`artifact-slots/`、`migration/`、`native-runtime/`、`profile-state/`。

`src/shared/remote-runtime/orcad-distribution/` 定义分发物与版本（`ORCAD_VERSION`、`ORCAD_VERSION_FILENAME`）；`src/shared/remote-runtime/orcad-lifecycle/` 定义启停契约（含 `windows-breakaway-launch.ts`、`orca-stale-lock-reclaim.ts`）。

### 10.4 E2EE 与中继

`src/shared/remote-runtime/e2ee/`、`relay/`（含 `relay-frame-decoder.ts`、`relay-credential-hash.ts`）、`mobile-relay-phone-protocol.ts`。手机端与桌面端之间走加密中继。

**重要区分（对应任务书 R05 第 4 项）**：

| 任务书分类 | Orca 是否有对应实现 |
| --- | --- |
| ① 本地 Harness + 云端模型 | **有**。这是主路径：本地跑 Codex/Claude/DSH 等 CLI，模型在厂商云端。 |
| ② 远程主机 Harness + 云端模型 | **有**。SSH 目标 / Remote Orca Server 上跑同样的 CLI。 |
| ③ 厂商原生托管 Agent | **未发现**。源码中除 `src/cli/terminals/codex-command-classification.ts` 提到「Bare `codex cloud` is interactive」（仅分类交互式命令）外，**没有任何厂商云端 Agent 的执行路径**。 |
| ④ 本机关闭后的持续执行 | **部分有**。Remote Orca Server 与 `orca serve` 明确支持「agents keep running after your laptop sleeps」；Provider Relay 让 provider 进程活过 GUI 退出。但这是**用户自有机器**上的持续执行，不是厂商托管。 |

## 11. UI 耦合程度分级

| 层 | 耦合 | 依据 |
| --- | --- | --- |
| `src/shared/agent-session/capabilities/**`、`src/shared/agent-session/lifecycle/provider-handles/**` | **极低** | 纯类型 + 纯函数，无 React、无 Electron、无 IO |
| `src/shared/orchestration/orchestration-rpc-contract.ts`、`orchestration-runtime-capabilities.ts`、`orchestration-dispatch-refusal-contract.ts` | **低** | 纯契约，无 IO |
| `src/shared/rpc-contract/**` | **低** | 参数契约，绑定 IPC 通道名但不绑定 UI |
| `src/main/acp/transport/**`、`src/main/acp/protocol/**` | **中** | 依赖 Node stream、zod、Orca 内部错误类型；不依赖 UI |
| `src/main/acp/launch/acp-launch-contract.ts` | **中偏高** | 类型里引用 `GlobalSettings`、`ManagedRuntime`、账户 home 等 Orca 内部概念 |
| `src/main/codex/app-server/**` | **中** | 依赖 `provider-process`、`provider-relay`、`@orca/process-host` |
| `src/main/runtime/orchestration/db/**` | **中** | SQLite + Orca 的 run/task/dispatch 语义 |
| `src/main/native-chat/agent-session-wire/**` | **高** | 与 native-chat 会话模型深度绑定 |
| `src/renderer/**` | **最高** | React 组件与状态 |

## 12. 与 Libravion 蓝图的对应

| Libravion BP | Orca 对应物 | 成熟度（源码事实） |
| --- | --- | --- |
| BP-001 Product Principles | Cloud-first / Local-optional / Provider-independent 实际做到了 | 主体成熟 |
| BP-002 Universal Workspace | worktree + workspace 模型（`src/main/runtime/workspaces/`） | 成熟 |
| BP-003 Session Manager | `src/shared/agent-session/**` + `src/main/runtime/session-tabs/**` | 成熟，且有 provider handle / lease / fence |
| BP-004 Agent Adapter & Runtime | `structured-agent-registry` + 两类传输 + `provider-process` | 成熟 |
| BP-005 Storage & Artifact | SQLite + `src/shared/artifacts/**` | 成熟 |
| BP-006 Governance & Resource Scheduler | `src/main/runtime/orchestration/db/tasks/task-start-claim.ts` 等 | **实验特性** |
| BP-007 Workflow Engine | Orchestration Run/Task/Dispatch | **实验特性** |
| BP-008 Event Bus | `src/shared/orchestration/remote-owned-wire.ts`、journal、connector 事件 | 部分 |
| BP-009 Workflow Builder | 未发现等价物 | **NOT FOUND** |
| BP-010 Cloud Continuity | Remote Orca Server / orcad / Provider Relay | 成熟，但仅限用户自有机器 |

## 13. 本模块未完成与未验证项

| 项 | 状态 |
| --- | --- |
| Orca 的构建与测试未运行 | **未做**（超出本轮 RESEARCH ONLY 授权：不得安装或更新运行依赖） |
| Orca 的运行时行为（哪些能力实际可用） | **E0**，本轮只做源码静态阅读 |
| `orca serve` / orcad 的端到端行为 | **E0** |
| Orchestration 在真实多 Agent 场景下的正确性 | **E0**，且上游自标 Experimental |
| 移动端与桌面端的 RPC 覆盖面 | **部分**，本轮未逐项核对 |
| `src/renderer` 内部结构 | **未深入**，本轮只确认了目录边界 |
| Orca 私有服务依赖（遥测、PostHog、云端账号等） | **部分识别**，见许可证与依赖文件 |
| `src/mobile` 的原生模块与商店分发约束 | **未研究** |

## 14. 证据索引（本文件）

所有路径均相对 `stablyai/orca@793dd75aa78902f328be633ec0dff17550b74cb3`。

| 编号 | 路径 | 支撑的结论 |
| --- | --- | --- |
| O01 | `LICENSE` | MIT，Copyright (c) 2026 Lovecast Inc. |
| O02 | `package.json` | 13 个运行时依赖、devDeps 版本、脚本清单 |
| O03 | `electron.vite.config.ts` | Electron 三段构建 |
| O04 | `src/main/index.ts` | 主进程启动序列 |
| O05 | `src/main/native-chat/agent-session-wire/providers/structured-agent-registry.ts` | 注册校验、能力不得虚报 |
| O06 | `src/shared/agent-session/capabilities/agent-session-capabilities.ts` | 能力契约字段与语义 |
| O07 | `src/main/codex/structured/launch/codex-structured-agent-definition.ts` | Codex 能力声明实例 |
| O08 | `src/main/acp/session/acp-structured-agent-definitions.ts` | ACP 能力声明实例 |
| O09 | `src/main/acp/launch/acp-launch-contract.ts` | ACP launch spec 契约（432 行） |
| O10 | `src/main/acp/launch/acp-launch-registry.ts` | 21 个 ACP launch spec 清单 |
| O11 | `src/main/acp/generated/acp-protocol.generated.ts` | ACP schema 版本、Apache-2.0、输入/输出哈希 |
| O12 | `config/scripts/acp/generate-protocol.mjs` | 生成与离线校验机制 |
| O13 | `src/main/acp/transport/acp-json-rpc-peer.ts` | ACP 传输层限额与错误语义 |
| O14 | `src/main/codex/app-server/codex-app-server-connection.ts` | Codex 传输层、超时、drain 结算、processTreeUnproven |
| O15 | `src/main/codex/app-server/codex-app-server-handshake.ts` | `initialize` 能力协商（`experimentalApi: true`） |
| O16 | `src/shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle.ts` | provider handle 契约与适配器边界 |
| O17 | `src/shared/agent-session/identity/orca-session-address.ts` | Orca 会话 id 与 provider 身份分离、禁用 pane key |
| O18 | `src/main/pty/process-retirement/` | PTY 退出证明与后代终止 |
| O19 | `src/main/provider-process/` | provider 进程生命周期与所有权证明 |
| O20 | `src/main/provider-relay/provider-relay-unrouted-gate.ts` | 无法证明路由即拒绝运行 |
| O21 | `src/main/daemon/AGENTS.md` | 端点所有权协议范式 |
| O22 | `src/main/runtime/orchestration/db/create-core-tables-sql.ts` | 编排核心表结构 |
| O23 | `src/main/runtime/orchestration/db/tasks/task-start-claim.ts` | 单点认领、重试链校验 |
| O24 | `src/shared/orchestration/orchestration-dispatch-refusal-contract.ts` | 拒绝回执与 nextSteps |
| O25 | `src/shared/orchestration/orchestration-runtime-capabilities.ts` | 能力协商清单、replay-only 契约 |
| O26 | `src/main/runtime/orchestration/db/decision-gates/decision-gate-store.ts` | 决策门 |
| O27 | `src/main/runtime/orchestration/workers/approvals/` | 审批与人工边界 |
| O28 | `src/shared/remote-runtime/host-catalog/runtime-environment-host-kind.ts` | 三种主机种类，无厂商托管 |
| O29 | `src/main/orcad/main.ts` | 自托管服务端入口 |
| O30 | `docs/site/content/docs/ways-to-run.mdx` | 四种运行模式官方对照 |
| O31 | `docs/site/content/docs/cli/orchestration.mdx` | 编排实验状态、人工审批边界 |
| O32 | `docs/site/content/docs/agents/supported.mdx` | 各 Agent 支持深度对照（E1 文档级） |
| O33 | `src/packages/process-host/package.json` | 独立内部包，可抽离 |
| O34 | `src/main/sqlite/` | SQLite 抽象层 |
| O35 | `src/main/rate-limits/providers/` | 额度监控厂商覆盖面 |
| O36 | `src/main/codex-usage/codex-usage-cost-estimate.ts` | 费用为本地估算而非厂商额度 |

---
状态：**READY FOR HUMAN REVIEW**（本文件为研究阶段产物，不构成任何适配验收）
