# ORCA-CORE-INFRASTRUCTURE · 通用基础设施分析

> LIBRAVION-REUSE-001 · R05 · 阶段 RESEARCH ONLY
> 固定源码：`stablyai/orca@793dd75aa78902f328be633ec0dff17550b74cb3`（tag `v1.4.308`）
> 配套：[架构地图](ORCA-ARCHITECTURE-MAP.md) · [复用矩阵](ORCA-REUSE-MATRIX.md) · [集成建议](LIBRAVION-INTEGRATION-PROPOSAL.md)

## 0. 本文件覆盖的六个模块与口径

任务书 R05 要求分析：Session Manager、Runtime Manager、Event System、Orchestration、Compute Monitor、Remote Runtime。

**本轮未做**：未运行任何 Orca 组件。所有结论为 E1（官方文档）或 E2（官方源码与明确接口定义）；运行时行为一律 E0。

**一条贯穿全文的判断**：Orca 的基础设施是**为「一个用户、多台自己的机器、多个 Agent」设计的**，不是为「一个受治理的多项目控制平面」设计的。因此它的**机制**多有可借鉴之处，但它的**治理模型**（谁可以认领、谁可以释放、跨项目如何排他）与 WF5 共享契约存在结构性差距。

## 1. Session Manager

### 1.1 会话身份

| 概念 | 表示 | 源码 |
| --- | --- | --- |
| Orca 会话 id | `OrcaSessionId`（UUID，`^[A-Za-z0-9_-]{8,128}$`） | `src/shared/agent-session/identity/agent-session-id.ts` |
| 会话地址 | `orca_session_id:<id>` | `src/shared/agent-session/identity/orca-session-address.ts` |
| Provider 会话 | `AgentSessionProviderHandle{ transport, agent, nativeId, resumeCursor? }` | `.../provider-handles/agent-session-provider-handle.ts` |
| 记录主键 | `sessionId` | `src/shared/agent-session/journal/agent-session-journal-identity.ts` |
| 执行位置 | `workspaceId`（**不是路径**）+ `hostId` | 同上 |

`AgentSessionJournalIdentity` 的定义（源码原文注释）：

> 「`sessionId`: Orca agent-session id — the journal's primary key.
> `workspaceId`: Execution-host workspace key. **Identical for a worktree, a folder workspace, a WSL distro, and an SSH host; never a path.**
> `hostId`: Execution host that owns the process, **so a client restart adjudicates nothing**.」

**「客户端重启不裁定任何事」这条极重要**：会话的归属判定在**执行主机**，不在客户端。Libravion 的 WF5 契约要求「Core 是全局认领及释放的权威来源」，Orca 的做法与之方向一致但实现层次不同（Orca 是「每台机器各自权威」，Libravion 是「全局单一权威」）。

### 1.2 条目身份（每个 provider 各一套）

`AgentJournalItemIdentity`：

```ts
| { provider: 'codex'; threadId: string; turnId: string; ordinal: number }
| { provider: 'claude'; sessionId: string; uuid: string }
| { provider: 'orca'; clientMessageId: string }
| { provider: 'legacy'; agent: AgentType; sessionId: string; recordId: string }
```

源码注释：**「Codex renumbers items on resume, so persisted item IDs are not identity; Claude preserves UUIDs on fork.」**

**这是一条极实用的经验**：**条目身份必须按 provider 的实际语义定义，不能假设「provider 给的 id 就是稳定 id」**。Codex 在 resume 时会重编号。

### 1.3 游标（epoch 限定）

```ts
export type AgentJournalCursor = { epoch: string; sequence: number }
```

注释：**「Epoch-qualified position in one journal. `sequence` 0 means "before the first row".」**

**epoch 限定**解决了「清空后重建的会话与旧会话的序号空间冲突」。这正是 WF5-INV-015「旧 Attempt、旧所有权版本或旧实例的迟到事件仅追加到其历史，禁止覆盖当前有效状态」所需要的机制。

### 1.4 历史发现、恢复、归档、多标签、跨进程状态

| 关注点 | Orca 的实现 | 成熟度 |
| --- | --- | --- |
| 历史发现 | `src/main/runtime/agent-session/records`、`src/main/native-chat/agent-session-journal/history-import/journal-codex-history.ts`（导入 Codex 本地历史） | 成熟 |
| 恢复 | `src/shared/agent-session/lifecycle/resume/`；Codex 走 `thread/resume`，ACP 走 `session/resume` | 成熟 |
| 归档 | `src/main/native-chat/chat-deletion/`、`src/shared/agent-session/chat-deletion/` | 成熟 |
| 多标签 | `src/main/runtime/session-tabs/`（chat / inventory / layout / person / publication / reopen / restoration / terminal-retirement） | 成熟 |
| 跨进程状态 | `src/shared/agent-session/lifecycle/leases/`（lease adjudication、next fence、claimed pty owner）+ `src/main/runtime/session-tabs/restoration/`（会话恢复与对账） | 成熟 |
| 快照/水合 | `src/main/runtime/session-tabs/restoration/mobile-session-hydration.ts`、`non-main-snapshot-keys.ts` | 成熟 |

**「PTYs have no id today; never use pane keys because later agents inherit panes.」** —— 这条警告对 Libravion 同样成立：**不能用「界面标签」当执行实例身份**。

### 1.5 与 WF5 的差距

| WF5 要求 | Orca 现状 |
| --- | --- |
| `runtime_id` / `session_id` / `execution_instance_id` 三层分离 | 有 session 与 provider 会话，**缺显式的执行实例对象** |
| Global Ownership Key 全局排他 | **无**。认领是 Task 维度、单机事务 |
| Ownership 四态（UNCLAIMED/HELD/RELEASE_PENDING/RELEASED） | 有等价构件（claim / release-pending / stop verdict），但**分散在多表，未统一** |
| Attempt Key 固定递增 | 有 Dispatch 的 `attempt` 概念与 `circuit_broken` 计数 |
| 回执规范（`receipt(run_id)`） | 有 `mutation-receipts/` 与 `orchestration-worker-stop-receipt.ts`，但**格式面向 Orca 内部**，非 DB-02 规范 |

## 2. Runtime Manager

### 2.1 PTY 层

`src/main/pty/`：

| 子目录 | 职责 |
| --- | --- |
| `rust-pty-host/` | Rust 原生 PTY 宿主（`rust-pty-binary-path.ts`） |
| `process-retirement/` | 退出证明、进程组、后代终止、node-pty master fd 退休 |
| `scrollback/` | 回滚缓冲 |
| `history/` | 历史 |
| `environment/` | 环境变量 |
| `shell-startup/` | shell 启动 |

**可移植性提示**：`rust-pty-host` 依赖 Rust 构建（`native/orca-terminal-host` 有 `Cargo.toml`）。**抽离 PTY 层时，Rust 原生件不可直接复用**（需要重新构建或退回 `node-pty`）。

### 2.2 Provider 进程层（最有价值的可移植部分）

`src/main/provider-process/`（40+ 文件）实现了 Orca 的「运行时管理器」核心。分层：

```
src/packages/process-host/src/        ← 纯进程原语（可抽离）
  spawn-process.ts / process-spec.ts / process-tree-termination.ts
  windows-tree-kill.ts / posix-group-termination.ts
  cancel-process-acquisition.ts / close-process-registry.ts
  bounded-output-sink.ts / growing-byte-buffer.ts
  retryable-process-exit-proof.ts / isolated-detached-spawn.ts
      ↑
src/main/provider-process/           ← 语义层（需适配）
  provider-ownership-journal.ts / provider-ownership-launch-proof.ts
  provider-bootstrap-status.ts / provider-exit-output-drain.ts
  direct-provider-group-reap.ts / provider-group-orphan-guard.ts
  provider-fault-ownership.ts / provider-output-end.ts
      ↑
src/main/provider-relay/             ← 跨进程存活（需适配）
  provider-relay-attach-retry.ts / provider-relay-unrouted-gate.ts
  provider-relay-ended-tree-proof.ts / provider-relay-ack-batch.ts
      ↑
src/main/codex/app-server/ + src/main/acp/ + src/main/claude/   ← 协议适配
```

**关键机制**：

| 机制 | 语义 | 与 WF5 的关系 |
| --- | --- | --- |
| `provider-ownership-journal.ts` | 进程所有权的持久日志 | 执行实例身份的持久化 → WF5 `execution_instance_id` 的实现基础 |
| `provider-ownership-launch-proof.ts` | 启动证明（进程确实起来了） | 对应 WF5 「启动对账」的「可靠 NOT_STARTED_CONFIRMED / 已启动」判定 |
| `provider-bootstrap-status.ts` + `PROVIDER_BOOTSTRAP_DEADLINE_MS` | 启动引导有截止时间 | 防止「无限等待启动」 |
| `provider-exit-output-drain.ts` | 退出前排空输出 | **防止「答案已写但被判失败」** |
| `provider-group-orphan-guard.ts` | 孤儿进程组防护 | 资源释放 |
| `provider-fault-ownership.ts` | 故障归属 | 失败回执的证据归属 |
| `provider-relay-unrouted-gate.ts` | `refuseUnprovenUnroutedRun()` | **「无法证明路由即拒绝运行」= WF5-INV-003/004 的具体形态** |
| `processTreeUnproven` | 根进程已退但树未证明 | **WF5 `STOP_UNKNOWN` 的实现形态** |

### 2.3 终端宿主与资源释放

`src/main/runtime/terminal/`：`lifecycle/`、`stop/`、`recovery/`、`records/`、`driver/`、`focus/`、`identity/`、`input/`、`output/`、`layout/`、`surface/`、`query/`、`adoption/`、`agent-teams/`、`artifacts/`。

`src/main/pty/process-retirement/idle-pty-teardown-refusal.ts` —— **拒绝在空闲时误拆 PTY**。

### 2.4 「本地运行」与「远程运行」的统一

Orca 用 `RuntimeEnvironmentHost` 三态（network / ssh / wsl）+ `RuntimeEnvironment` 抽象统一本地与远程。**provider 进程在远程时，spawn/terminate 逻辑不变，只是执行主机不同**。这是 Libravion BP-010「Cloud Continuity」值得借鉴的抽象。

## 3. Event System

### 3.1 三层事件

| 层 | 位置 | 语义 |
| --- | --- | --- |
| 协议事件 | `src/main/acp/protocol/acp-session-events.ts`、`src/main/codex/app-server/codex-app-server-notification-schema.ts` | provider 推送的通知 |
| 会话事件 | `src/main/native-chat/agent-session-wire/journal-ingress/`、`publication/` | 归一化为 Orca 会话事件 |
| 持久日志 | `src/shared/agent-session/journal/` | append-only 的 journal 行 |

### 3.2 Journal 的生产者归属

`src/shared/agent-session/journal/agent-session-journal-producer.ts`：

- `AgentJournalProducerLinkage = { agentId?, parentAgentId?, providerParentRef?, producerKind?, attempt? }`。
- `isRootAgentJournalItem` / `agentJournalItemSubagentId`：**「Check presence, not truthiness: unresolved child IDs must not become root.」**
- `namesAgentJournalProducer(linkage)`：**「Any linkage member marks attribution; revisions omitting all members retain the existing producer.」**
- `agentJournalLinkageFields`：**「Omit absent linkage members instead of setting undefined; spreading this carries future fields through every hop.」**

**三条规则合起来实现了 WF5-INV-015 的核心要求**：迟到或修订的事件不会覆盖已确认的归属。

### 3.3 事件流控

`src/main/acp/journal/`：`acp-lane-backpressure.ts`（背压）、`acp-lane-child-work-delivery.ts`、`acp-live-child-work.ts`、`acp-agent-turn-quiet.ts`、`acp-saved-prompt-turn.ts`、`acp-lane-turn-watchers.ts`。

下游：`src/main/native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink*.ts`（sink 队列 + 快照 + drain）。

### 3.4 错误传播

- `src/shared/agent-session/failures/`（30+ 文件）：`agent-session-failure.ts`（`agentSessionFailureFact`、`providerDiagnostic`）、`agent-session-availability.ts`、`agent-session-usage-limit.ts`、`agent-session-provider-retry-words.ts`。
- `src/shared/agent-hook-listener/`：hook 事件的归一化与限额（`listener-limits.ts`、`listener-state.ts`、`hook-envelope.ts`）。

### 3.5 外部事件触发

`src/shared/automation-event-triggers.ts`、`automation-github-triggers.ts`、`automation-google-triggers.ts`、`automation-trigger-filters.ts`、`automation-workflow-wait-recipe.ts`、`automation-once.ts`。

**GitHub 事件触发自动化**已有实现 —— 对应 Libravion BP-008「Event Bus · 工程事件以 GitHub 记录为锚点」。

### 3.6 与 WF5 的差距

| WF5 要求 | Orca 现状 |
| --- | --- |
| 事件按「来源 + 事件标识」归并 | 有 `AgentJournalItemIdentity` 按 provider 分类，**但归并键未统一到「事件 id」层** |
| 旧事件不得覆盖当前终态 | 有 epoch 限定游标 + producer 归属保留，**接近但未证明** |
| 事件去重 TTL、厂商 TTL、租约到期不得释放所有权 | **未见对应实现**（Orca 的认领在 Task 层） |
| 原始事件留存 | journal append-only，**有** |

## 4. Orchestration

### 4.1 核心模型

| 概念 | 定义 | 源码 |
| --- | --- | --- |
| Run | 持久命名空间 + 收件箱；**从不调度或放置 worker** | `orchestration.mdx` |
| Task | 工作项，含 spec、依赖、状态（`pending/ready/dispatched/completed/failed/blocked`） | 同上 |
| Dispatch | 一次 attempt；`worker_done` 的完成权威 | 同上 |
| Message | 收件箱邮件（8 种类型） | `create-core-tables-sql.ts` |
| Decision gate | 协调者拥有的问题，阻塞任务直到解决 | `decision-gate-store.ts` |

### 4.2 与 WF5 五项重点检查的逐项结论

任务书 R05 要求重点检查：任务身份、权限控制、重复领单防护、执行状态对账、人工审批边界。

#### ① 任务身份

| 项 | Orca | WF5 要求 |
| --- | --- | --- |
| 规范任务 id | `task_...`（`generateId('task')`） | `(project_id, logical_task_id)` |
| 跨项目隔离 | **无**。`runs` 是命名空间，`tasks.run_id` 必填且父子/依赖必须同 run（`createTask` 校验） | 跨项目也要能识别同一逻辑任务 |
| Issue 关联 | **无**。Orca 的 Task 不关联 GitHub Issue（编排 CLI 里没有 issue 概念） | `issue_refs` 可关联多仓库 Issue |
| Stage 概念 | **无**。Task 有 `parent_id` 与 `deps`，无「Stage 共享所有权键」 | `(project_id, logical_task_id, stage)` |
| Attempt 键 | Dispatch 即 attempt，有 `failure_count` 与 `circuit_broken` | `(stage_key, attempt)` 严格递增 |

**结论**：**Orca 的任务身份模型比 WF5 简单一级** —— 没有「跨 Stage 共享排他」，没有「Issue ↔ 规范任务映射」，没有「项目 id」。**这是路线 D（把 Orca 当外部执行后端）的核心治理缺口。**

#### ② 权限控制

| 项 | Orca | WF5 要求 |
| --- | --- | --- |
| 授权记录 | **无**。编排层没有「授权」概念；谁都能 `worker-start` | 每次启动须核验授权 |
| 节点准入 | 部分：`--agent` 接受「worker server 上已启用的 Agent ID」 | 校验获准节点 |
| 数据资格 | **无** | Task Data Policy 四级 + `allowed_providers` |
| 租约/所有权版本 | **无** | 校验所有权版本 |

**结论**：**Orca 编排层是「信任本地用户」的模型，不是「受治理的多主体」模型。** Libravion 的 WF5 契约要解决的正是 Orca 不解决的问题。

#### ③ 重复领单防护

**这一项 Orca 做得最好。**

`task-start-claim.ts` 的 `claimTaskForStart`：

1. 在**调用方写事务内**执行单点认领。
2. 远端 placement 处于 `reserved` 时拒绝本地启动。
3. 重试必须指向**同一 Task 的最新一次已结算 attempt**。
4. `circuit_broken`（失败次数达阈值）**不再重试**，并要求「Report the failure to the user instead of retrying」。
5. 状态必须是 `failed`/`blocked`/`ready`。

配套：`orchestration-dispatch-refusal-contract.ts` 的结构化拒绝回执（`code` + `message` + `data.nextSteps`）。

**与 WF5 的差距**：WF5 要求的是**跨 Stage、跨节点、跨 Agent 的全局排他**（WF5-INV-002），Orca 的排他范围是「一个 Run 内的一个 Task」。

#### ④ 执行状态对账

| 项 | Orca | WF5 要求 |
| --- | --- | --- |
| Dispatch 状态 | `worker_dispatch.state`（failed/stopped/abandoned/…） | Execution 六态 |
| 停止判定 | `orchestration.worker-stop-verdict.v1` 能力 + `worker-stop-receipt.ts` | Stop Observation 四态 |
| 未知启动 | `AmbiguousDispatchParentError`（注释：**「Unknown start/stop outcomes cannot prove exit; count them as parents」**） | 保留 UNKNOWN，禁止接管 |
| 幂等重投 | `orchestration.replay-only-retry.v1`（**只允许重放/合并既有回执，不允许新跑**） | WF5-INV-006 的具体实现 |

**「Unknown start/stop outcomes cannot prove exit」** 与 **replay-only 契约** 这两条，是 WF5-INV-009 与 WF5-INV-006 的直接对应物。

#### ⑤ 人工审批边界

| 项 | Orca | WF5 要求 |
| --- | --- | --- |
| 默认谁能批 | **只有人**（文档：「Only a person can allow it」） | Human 最终裁决 |
| 协调者代批 | 显式开关（默认关），且「The user still sees Allow and Deny, and the first answer wins」 | — |
| 决策门 | `decision_gates` 表，pending/resolved/timeout | 人工批准边界 |
| 审批来源可信度 | **由 Orca 自己实现**（`approvalEnforcement: 'orca'`） | **审批必须来自 Core/Human 的外部签名/租约**（Bridge D07 G1） |

**这是最重要的差距**：WF5 明确要求「审批必须来自 Core/Human 的外部签名/租约，模型文本仅作展示」（Bridge 威胁模型 G1，自审批循环）。Orca 的宿主审批解决的是「**谁能响应**」，不是「**谁授权宿主响应**」。

### 4.3 编排的成熟度（决定性事实）

`docs/site/content/docs/cli/orchestration.mdx` 顶部：

> **Experimental** — 「Enable orchestration under Settings → Experimental before using these commands. **The experimental Orchestration panel and its switch are temporarily unavailable.**」

同时：`orca orchestration run` / `run-stop` **已退役且无效果**（返回恢复文本指向 `orca skills get orchestration --full`）。

**判定**：**Orca 的编排层是实验特性且正在收缩**。它作为「成熟可复用模块」的证据强度不足；作为「设计参考」的价值高。

## 5. Compute Monitor

### 5.1 双轨结构（必须保持的分离）

| 轨 | 目录 | 数据来源 | 性质 |
| --- | --- | --- | --- |
| **额度轨** | `src/main/rate-limits/` | 厂商接口 / 官方接口 | **真额度** |
| **用量轨** | `src/main/codex-usage/`、`src/main/claude-usage/`、`src/main/usage/` | 本地 transcript / rollout 文件扫描 | **估算**（token 数 + 本地价格表） |

估算轨的关键函数 `estimateCostUsd(model, tokens)` 用 `MODEL_PRICING` 本地价格表计算，并处理长上下文分档（`pricing.longContext`）。

**这正是任务书要求的「不得把估算值描述为官方额度」在源码层面的落实方式：两个目录、两套类型、两条链路。**

### 5.2 额度轨的厂商覆盖

`src/main/rate-limits/providers/`（13 个）：

| 厂商 | 目录 | 数据来源（源码事实） |
| --- | --- | --- |
| DeepSeek | `deepseek/` | **官方 API** `https://api.deepseek.com/user/balance`（`DEEPSEEK_BALANCE_URL`），返回 `total_balance` / `granted_balance` / `topped_up_balance`，按币种去重 |
| Codex | `codex/` | Codex 协议 `account/rateLimits/*` + ChatGPT 后端 HTTP |
| Claude | `claude/` | OAuth 额度（设置项 `claudeOAuthUsageEnabled`） |
| Antigravity | `antigravity/` | agy 账号用量接口 + **回复文本推断**（见支持矩阵 §2.4） |
| MiniMax | `minimax/` | **控制台非公开接口**（海外/国内双端点），返回剩余百分比 |
| Copilot / Cursor / Gemini / Grok / Kimi / Muse / opencode-go / Zcode | 各自目录 | 各自接口 |

### 5.3 额度数据模型（可复用的形状）

`src/shared/agent-usage/rate-limits/rate-limit-types.ts`：

```ts
type RateLimitWindow = {
  usedPercent: number          // 0–100
  windowMinutes: number        // 300 (5h) 或 10080 (7d)
  resetsAt: number | null      // unix ms
  resetDescription: string | null
}
type ProviderRateLimitStatus = 'idle' | 'fetching' | 'ok' | 'error' | 'unavailable'
type UsageRateLimitSource = 'oauth' | 'cli' | 'web' | 'live-session'
type UsageRateLimitFailureKind = 'missing-credentials' | 'stale-token' | 'refreshable-credentials-without-token' | …
```

`RateLimitBucket` 额外有 `id`、`name`、`group`（命名配额池）、`windowName`。

`ExtraUsageBalance` 用**判别联合**区分「货币余额」与「点数余额」，注释：**「Discriminate currency/credit balances so consumers cannot invent inappropriate currency and spend-limit fields.」**

**这一条对 Libravion 很有价值**：WF5 的 Resource Status 要求「至少标明测量范围、单位、来源和观测时间；来源缺失、过期或不可靠时返回 UNKNOWN，具体量保持空值」。Orca 的 `ExtraUsageBalance` 用判别联合强制「货币 vs 点数」不可混淆，比让消费方自己猜要稳。

### 5.4 失败与不可用

`UsageRateLimitFailureKind` 的存在本身说明：**「取不到」是一个一等状态，不是「0」**。这与 WF5「来源缺失…时返回 UNKNOWN，具体量保持空值」一致。

### 5.5 调度与节流

`src/main/rate-limits/service/`（40+ 文件）：`service-poll-scheduler.ts`（`computeNextFailureRetryAt`、`failureRetryThrottleMs`）、`service-fetch-queue.ts`、`service-fetch-policy.ts`、`service-full-cycle-*.ts`（5 个）、`service-live-usage.ts`、`provider-usage-gate.ts`、`credential-change-fingerprint.ts`、`service-inactive-accounts.ts`。

`rate-limit-service.ts` 的 `refreshOnOwnerReturn()`：**主人回来时补一次刷新**，并有 `MIN_REFETCH_MS` 防抖（且对时钟回拨做了处理）。

### 5.6 与 WF5 的差距

| WF5 要求 | Orca 现状 |
| --- | --- |
| Resource Status 带测量范围/单位/来源/观测时间 | 部分（有 `source`、`status`、`failureKind`；**无显式观测时间字段**） |
| 缺可靠来源保持 UNKNOWN | **有**（`status: 'unavailable'` + `failureKind`） |
| 不得把估算当官方额度 | **源码层面已分离**（两套目录） |
| 依赖额度/费用的启动须阻断 | **无此门禁**（Orca 没有「按额度放行启动」的治理层） |

## 6. Remote Runtime

### 6.1 四种运行模式与三类「持续执行」的区分

这是任务书 R05 的核心要求。逐条对照：

| 任务书分类 | Orca 实现 | 证据 |
| --- | --- | --- |
| **① 本地 Harness + 云端模型** | **有**。主路径：本地跑 Codex/Claude/DSH CLI，模型在厂商云端 | 架构地图 §10 |
| **② 远程主机 Harness + 云端模型** | **有**。SSH 目标 / Remote Orca Server / orcad 上跑同样的 CLI | `runtime-environment-host-kind.ts` |
| **③ 厂商原生托管 Agent** | **NOT FOUND**。无任何厂商云端 Agent 执行路径 | 负向检索（架构地图 §10.4） |
| **④ 本机关闭后的持续执行及后续编排** | **部分有**。Remote Orca Server / `orca serve` 支持「agents keep running after your laptop sleeps」；Provider Relay 让 provider 进程活过 GUI 退出；编排可从 CLI/手机/自动化驱动 | `remote-servers.mdx`、`ways-to-run.mdx`、`src/main/provider-relay/` |

**结论**：Orca 的第 4 类能力**成立，但前提是「用户有一台常开机器」**。它**不能**替代「厂商原生托管 Agent」。

### 6.2 关键澄清（任务书明确要求）

**「不得将 SSH 或自托管远程服务器等同于消费者订阅提供的原生云端 Agent 服务。」**

Orca 的文档本身与这条要求一致：

> 「Orca does **not** sell managed VPS hosting. Remote modes always use machines and cloud accounts you control.」
> 「Install and authenticate Codex, Claude Code, OpenCode, `git`, and any provider CLIs on the **server computer**. A login on your laptop does not automatically carry over to the server.」

即：**远程模式需要用户自己在服务器上装好并登录各家 CLI**。这是自托管，不是厂商托管。

### 6.3 组件清单

| 组件 | 位置 | 职责 |
| --- | --- | --- |
| 主机目录 | `src/shared/remote-runtime/host-catalog/` | 主机清单、访问授权、部署链接、诊断 |
| 配对 | `src/shared/remote-runtime/pairing/` | 配对码、凭据 |
| E2EE | `src/shared/remote-runtime/e2ee/` | v2 帧、密钥调度、握手截止时间 |
| 中继 | `src/shared/remote-runtime/relay/` | 帧解码、凭据哈希 |
| RPC | `src/shared/remote-runtime/rpc/` | 远端 RPC 封装、调用队列、错误码、特征交互来源 |
| 会话图 | `src/shared/remote-runtime/session-graph/` | 远端标签投影、宿主快照权威 |
| 服务端 | `src/main/orcad/` | `orca serve` 实现 |
| 监督 | `src/shared/remote-runtime/serve-supervisor/` | systemd unit 目录与移除、supervised update handoff、**serve-supervised-terminal-durability.ts** |
| 一次性 VM | `src/shared/remote-runtime/ephemeral-vm-recipes/` | VM 配方（checkout、销毁、环境、诊断脱敏、超时） |
| SSH | `src/main/ssh/`（17 个子目录） | SSH 主机、文件传输、端口转发、远程执行、host keys |

### 6.4 「VM 唤醒」纪律（值得照抄）

`src/shared/remote-runtime/recipe-vm-wake.ts`：

> 「A recipe VM workspace runs on its VM's own Orca server, which is unreachable while the VM is suspended. **Only a request that opens the workspace wakes it: background traffic (status probes, listings, event streams) must never undo a sleep the user asked for.**」

实现：`RECIPE_VM_WAKE_METHODS = new Set(['worktree.activate'])`，其余方法返回 `'none'`。

**「后台流量不得唤醒用户要求休眠的资源」是一条通用的资源治理纪律**，Libravion 的「云端持续运行」设计应采纳。

### 6.5 预算与超时

`src/shared/remote-runtime/paired-request-budget.ts`、`remote-runtime-memory-limits.ts`、`ephemeral-vm-recipe-timeouts.ts`。

### 6.6 与 WF5 的差距

| WF5 要求 | Orca 现状 |
| --- | --- |
| 区分「本地/远程/厂商托管」 | **有**，且明确不含厂商托管 |
| 本机关机后的持续运行 | **有条件**（需自备常开主机） |
| 产物回传 | 有（`src/shared/artifacts/`、`src/main/orcad/artifact-slots/`） |
| 灾难恢复 | **未研究** |
| 远程运行的授权与数据资格校验 | **无**（信任本机用户） |

## 7. 综合可移植性判断

| 基础设施 | 机制可移植性 | 治理模型匹配度 | 建议 |
| --- | --- | --- | --- |
| Session Manager | **高**（纯类型 + 少量 IO） | 中（有 lease/fence/epoch，缺全局所有权键） | **EXTRACT 句柄与游标语义，ADAPT 治理** |
| Runtime Manager | **高**（`process-host` 是独立包） | 高（所有权证明、孤儿防护、drain-before-fail 直接可用） | **EXTRACT `@orca/process-host`，ADAPT provider 层** |
| Event System | **中高**（journal 语义清晰） | 中（归属保留做得好，去重/TTL 缺失） | **EXTRACT journal 身份与归属规则** |
| Orchestration | **中**（概念好，实现量大且实验性） | **低**（无授权、无全局排他、无数据资格） | **REFERENCE（设计参考），不作为可复用模块** |
| Compute Monitor | **中**（模型好，但厂商接口强绑定且多为非公开） | 中高（估算/额度分离、UNKNOWN 一等） | **EXTRACT 数据模型与失败语义，REJECT 厂商抓取实现** |
| Remote Runtime | **低中**（大量协议与部署耦合） | 中（区分清晰，但无授权层） | **REFERENCE** |

## 8. 本模块未完成与未验证项

| 项 | 状态 |
| --- | --- |
| 所有基础设施的运行时行为 | **E0** |
| Orchestration 的真实多 Agent 行为 | **E0**，且上游自标 Experimental |
| Compute Monitor 各厂商接口的稳定性与合规性 | **E0**，未做合规评估 |
| orcad 的端到端部署与升级交接 | **E0** |
| SSH 层的完整实现 | **未深入**（本轮只读了目录与关键分类） |
| 移动端 RPC 与桌面端的完整覆盖 | **部分** |
| ephemeral VM 配方与云厂商的具体实现 | **未深入** |
| 「服务监督」（systemd unit / supervised terminal durability） | **部分**，只读了目录与预算常量 |
| 与 WF5 的**逐字段**兼容矩阵 | **未做**（本轮是逐概念对照） |

## 9. 证据索引

| 编号 | 路径 | 支撑结论 |
| --- | --- | --- |
| I01 | `src/shared/agent-session/identity/agent-session-id.ts`、`orca-session-address.ts` | 会话身份与地址 |
| I02 | `src/shared/agent-session/journal/agent-session-journal-identity.ts` | 会话身份四元组、条目身份按 provider 分类、epoch 游标 |
| I03 | `src/shared/agent-session/journal/agent-session-journal-producer.ts` | 归属保留三规则 |
| I04 | `src/shared/agent-session/lifecycle/leases/` | 租约与 fence |
| I05 | `src/main/runtime/session-tabs/` | 多标签与恢复 |
| I06 | `src/packages/process-host/src/` | 进程原语 |
| I07 | `src/main/provider-process/` | provider 生命周期与所有权证明 |
| I08 | `src/main/provider-relay/provider-relay-unrouted-gate.ts` | 无法证明路由即拒绝 |
| I09 | `src/main/pty/process-retirement/` | 退出证明与后代终止 |
| I10 | `src/main/runtime/terminal/` | 终端生命周期 |
| I11 | `src/main/acp/journal/`、`src/main/native-chat/agent-session-wire/journal-ingress/` | 事件流控与下沉 |
| I12 | `src/shared/agent-session/failures/` | 失败与可用性语义 |
| I13 | `src/shared/automation-event-triggers.ts`、`automation-github-triggers.ts` | 外部事件触发 |
| I14 | `src/main/runtime/orchestration/db/create-core-tables-sql.ts` | 编排表结构 |
| I15 | `src/main/runtime/orchestration/db/tasks/task-start-claim.ts` | 单点认领 |
| I16 | `src/main/runtime/orchestration/db/dispatch-creator-evaluation.ts` | 未知状态按父级计 |
| I17 | `src/shared/orchestration/orchestration-dispatch-refusal-contract.ts` | 拒绝回执 |
| I18 | `src/shared/orchestration/orchestration-runtime-capabilities.ts` | 能力协商与 replay-only |
| I19 | `src/main/runtime/orchestration/db/decision-gates/decision-gate-store.ts` | 决策门 |
| I20 | `src/main/runtime/orchestration/workers/approvals/` | 审批 |
| I21 | `src/shared/agent-usage/rate-limits/rate-limit-types.ts` | 额度数据模型与判别联合 |
| I22 | `src/main/rate-limits/providers/deepseek/deepseek-fetcher.ts` | 官方额度接口范例 |
| I23 | `src/main/rate-limits/providers/minimax/` | 非公开额度接口 |
| I24 | `src/main/rate-limits/service/` | 轮询、节流、全周期 |
| I25 | `src/main/codex-usage/codex-usage-cost-estimate.ts` | 费用估算（**非额度**） |
| I26 | `src/shared/remote-runtime/` | 远程运行时组件清单 |
| I27 | `src/shared/remote-runtime/recipe-vm-wake.ts` | 后台流量不唤醒休眠资源 |
| I28 | `src/main/orcad/` | 自托管服务端 |
| I29 | `src/main/ssh/` | SSH 层 |
| I30 | `src/shared/remote-runtime/host-catalog/runtime-environment-host-kind.ts` | 三种主机种类 |
| I31 | `docs/site/content/docs/ways-to-run.mdx`、`remote-servers.mdx` | 四种运行模式与自托管定位 |
| I32 | `docs/site/content/docs/cli/orchestration.mdx` | 编排实验状态、人工审批边界、Antigravity SSH 限制 |

---
状态：**READY FOR HUMAN REVIEW**
