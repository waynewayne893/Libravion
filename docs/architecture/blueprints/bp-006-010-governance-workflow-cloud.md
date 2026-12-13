# Master Blueprint 细化 · BP-006 至 BP-010（治理调度、工作流引擎、事件总线、编排构建与云端接续）

> 状态：**PROPOSED · READY FOR HUMAN REVIEW** · 配套文档：[Master Blueprint](../master-blueprint.md) · [技术选型方案](../tech-stack-selection.md) · [BP-001 至 BP-005](bp-001-005-workspace-runtime-storage.md)
> 凡涉及跨节点原子性、真实厂商事件消费或离机持续运行的能力均标为 **UNVERIFIED**，须按 G0–G4 门禁逐项实测并由 Human 批准准入。

---

## BP-006 · Governance & Resource Scheduler（治理门禁、协调者互斥与资源调度）

### 6.1 单项目唯一协调者两阶段原子交接（`Mutex = 1` · v0.2 #04）

同一受治理项目（`project_id`）在任意时刻最多存在 **1 个** 活动协调者（首选 Codex，备用 Antigravity，或按项目配置的其他经准入 Agent）。严禁静默双主：

```mermaid
stateDiagram-v2
    [*] --> ACTIVE : "Initial Coordinator bound"
    ACTIVE --> HANDOVER_PENDING : "Trigger failover or handover"
    HANDOVER_PENDING --> HUMAN_CONFIRMED : "Human approves handover + EVT audit"
    HANDOVER_PENDING --> ACTIVE : "Human rejects or timeout rollback"
    HUMAN_CONFIRMED --> SWITCHED : "Atomic SQLite tx deactivates old and activates new"
    SWITCHED --> ACTIVE : "New Coordinator resumes with fixed handoff SHA"
```

- **交接前硬检查**：核对旧协调者名下是否存在 `HELD / RELEASE_PENDING` 的未决工程写任务；若原任务仍在运行且停止状态为 `STOP_UNKNOWN`，可切换协调者视图与新任务规划权，但**绝不自动释放或接管原任务的全局所有权**（`WF5-INV-009`）。
- **审计绑定**：交接确认必须写入不可变 `EVT-*` 审计事件，Constellation 视图中的交接边必须绑定该 `event_id`（v0.2 #11）。

### 6.2 `Policy Guard`（DB-01 风险分级与数据策略门禁）

在任何读取、模型传输、启动、本地/远端写入或接续动作前，`Policy Guard` 执行确定性预检（任一条件缺失即 `BLOCKED`）：

1. **DB-01 风险分级裁决**：
   - `R1`（只读与本地核验）：核对读范围与环境后放行。
   - `R2`（独立工作区可逆变更 / 授权隔离远端运行）：核对明确的任务授权引用、目标仓库/环境与有效期；工作区编辑授权绝不自动延伸到远端推送或 PR 创建。
   - `R3`（写 `main`、合并、发布、新凭据、新增计费资源、持续调度、权限扩张）：一律硬阻断，进入 `Waiting Approval`，须 Human 针对具体动作单独批准。
2. **禁止厂商自动审批替代 Human 授权**：Codex `auto_review`、`guardian_subagent`、`--approve-for-me` 或 DSH `Auto Review` 均仅记为厂商侧信号，绝不能通过 Human 审批门禁（[CODEX-ADAPTER-PROPOSAL.md §7](../../research/codex/CODEX-ADAPTER-PROPOSAL.md#7-审批与-human-授权)、[风险登记](../../v5/risks.md)）。
3. **`Task Data Policy` 三维分检（`WF5-INV-014`）**：对 `PUBLIC / INTERNAL / RESTRICTED / SECRET` 分别独立校验「工作区读取权限」「模型服务处理资格（`allowed_providers`、`remote_processing_allowed`）」「对外传输权限（`external_transfer_allowed`）」。GitHub 仓库访问权不等于模型服务处理权；`SECRET` 严禁进入模型上下文、回执或提交。

### 6.3 `Resource Manager`（诚实未知额度与故障域隔离）

- **诚实呈现（v0.2 #08、`WF5-INV-013`）**：仅当存在经验证的官方接口（如 Codex App Server `account/rateLimits/read` 且 `ordinaryUsageAllowed` 非空，或实测公开余额 API）且未超过观测时限时，才显示原始用量字段、窗口与观测时间；否则一律渲染虚线 `Unknown / Unavailable`，具体数值保持空值，不得以 `resetsAt` 或 HTTP 429 推断恢复。
- **预算硬门禁**：凡带有额度或费用上限前置条件的任务，当对应账户 Resource Status 为 `UNKNOWN` 时必须阻断启动。
- **共享故障域标记**：`AccountEntity.faultDomainGroup` 显式标记潜在共享池（例如 ChatGPT 与 Codex 共享账户/平台故障域，[风险登记](../../v5/risks.md)）；缺少故障独立性证据时，不得把两者视为双活冗余。
- **UNVERIFIED 门禁**：跨主机并发限制、多节点资源对账与真实额度 API 均待实测。

---

## BP-007 · Workflow Engine（确定性状态机、排他认领与证据闭环）

### 7.1 UI 九态任务契约与 WF5 / DB-02 正交维度的精确映射（PROPOSED）

v0.2 桌面端呈现 9 态任务契约（v0.2 #03），底层引擎严格以 [WF5 共享契约](../../v5/shared-contract.md#executionstop-observation-与-ownership) 的三个独立维度（`Execution`、`Stop Observation`、`Ownership`）加 DB-02 三阶验证（`execution`、`review`、`acceptance`）驱动，杜绝状态混同与伪验收（v0.2 #02、`WF5-INV-007`、`WF5-INV-018`）：

| v0.2 UI 任务态 | 底层驱动条件（`Execution / Stop / Ownership / Review / Acceptance`） | UI 视觉与流转规则 |
| --- | --- | --- |
| `Draft` | 任务未锁定输入或未提交授权；`Ownership=UNCLAIMED` | 仅可编辑或丢弃，零执行 |
| `Ready` | 输入 SHA、依赖、数据政策与授权有效；`Ownership=UNCLAIMED`，`Execution=NOT_STARTED` | 允许发起 Claim & Intent |
| `Running` | `Ownership=HELD` 且 `Execution=RUNNING`（或 `NOT_STARTED` 但 Intent 已落盘且在提交中） | 展示活跃执行实例与原生运行引用 |
| `Waiting Approval` | 命中 DB-01 R2/R3 门禁或厂商服务端审批请求（如 Codex `requestApproval`） | 保持原所有权与底层事实，等待 Human 显式决定 |
| `Blocked` | 策略拒载、启动失联 `UNKNOWN`、释放前存在 `STOP_UNKNOWN`、冲突载荷、额度未知阻断或宿主风险门禁 | 保留底层 `Execution` 事实与阻断原因，严禁自动换实例或补投 |
| `Review` | `Execution=SUCCEEDED`（Agent 自报 PASS），但 `review ∈ {pending}` 或 `acceptance = pending` | **严禁使用绿色**，标为 `Agent Reported: PASS`，等待独立复核与 Human 验收 |
| `Completed` | `Execution=SUCCEEDED` **且** `review=passed` **且** `acceptance=accepted` **且** `Ownership=RELEASED` | 唯一允许展示已验收完成态的路径 |
| `Failed` | `Execution ∈ {FAILED, CANCELLED}` 且已完成对账（若 `Stop=STOP_UNKNOWN` 则仍叠加 `Blocked` 占用提示） | 保留失败证据、最后已知状态与接管人 |
| `Unknown` | 缺失可靠证据、版本不兼容、历史回执缺维度或无法判定状态（缺省回退） | 强制中性虚线灰 `functional.unknown` |

### 7.2 确定性执行与受控释放时序（`WF5-INV-001`–`018`）

```mermaid
sequenceDiagram
    participant H as "Human / Coordinator"
    participant PG as "Policy Guard"
    participant CP as "Core Control Plane (SQLite)"
    participant AD as "Provider Adapter"
    participant VR as "Independent Reviewer"

    H->>PG: "Submit task (fixed SHA + auth ref)"
    PG->>PG: "Verify R1/R2/R3, Data Policy, Quota"
    PG->>CP: "Claim Global Ownership Key (project_id, logical_task_id)"
    CP->>CP: "Atomic tx: grant HELD + persist durable DispatchIntent"
    CP->>AD: "start(task, dispatch_id, grant_version)"
    alt "Start response lost or crash"
        CP->>AD: "reconcile(dispatch_id)"
        AD-->>CP: "Matched run_id OR NOT_STARTED_CONFIRMED OR UNKNOWN"
    end
    AD-->>CP: "Stream events + Agent Reported receipt"
    CP->>AD: "verify_stop(execution_instance_id)"
    AD-->>CP: "STOP_CONFIRMED (with scope) OR STOP_UNKNOWN"
    CP->>CP: "Check unconfirmed_evidence empty + witness fresh -> RELEASED"
    CP->>VR: "Create separate Review Task (fixed candidate SHA)"
    VR-->>H: "Independent Review record (passed/failed)"
    H-->>CP: "Human Acceptance decision (accepted/rejected)"
```

### 7.3 吸收既定 WF5 工程实验的关键防线

1. **异常安全未决证据处置（源自 `WF5-CORE-G0-003-A FIX05` @ `57e070c`）**：从 Adapter 取得任何外部观测（启动返回、对账结果、取消观测、事件回执）后至 SQLite 事务确认完成之间，若发生任何异常，必须将该 `(grant, observation)` 原子记录为未决证据；只要存在未决证据或活跃观测事务，控制层一律禁止进入 `RELEASED`。
2. **释放见证新鲜度与原子准入（源自 `WF5-BR-B2-INTEGRATION-FIX02` @ `b8dbdf2`）**：
   - 在收集停止/对账证据与提交 `RELEASED` 之间，若 Journal 序号、Runtime 状态、Core 所有权版本或授权状态发生任何变化，旧释放见证立即失效，必须重检。
   - 在 Adapter/Runtime 原子接受点复核当前授权；受控补投资格一经消费即持久化消费事实，防止响应丢失引发二次并发启动（`WF5-INV-006`）。
3. **Core 权威 vs Bridge 本地投影边界（`WF5-INV-016`）**：本地执行组件仅消费 Core 授予的 `(global_ownership_key, stage_key, attempt, node, ownership_version)` 投影；本地状态变化无权私自授予或释放全局所有权。
- **UNVERIFIED 门禁**：跨主机多实例对同一 GitHub 任务的全局原子认领与真实分布式竞争（`WF5-INV-017` / G0-003）仍未验证。

---

## BP-008 · Event Bus（有来源事件总线与防乱序归并）

### 8.1 规范事件信封（`EventEnvelope` · PROPOSED）

所有内部状态迁移、Provider 回调/流事件及 GitHub 工程事件均归一为不可变信封，供 `Observability`、`Execution Journal` 与 `Constellation View` 共享消费：

```ts
interface EventEnvelope {
  eventId: string;                 // 全局唯一，格式 EVT-<ulid/uuid>
  schemaVersion: string;           // 如 "0.3.0-draft"
  eventType: string;               // 如 "task.claimed" | "turn.completed" | "coordinator.switched"
  sourceProvider: string;          // "libravion-core" | "codex" | "github" | "dsh" | ...
  sourceEventId: string | null;    // 厂商原始事件/交付 ID（用于幂等去重）
  observedAt: string;              // RFC 3339 UTC
  projectId: string | null;
  globalOwnershipKey: string | null;
  stageKey: string | null;
  attempt: number | null;
  ownershipVersion: number | null;
  dispatchId: string | null;
  executionInstanceId: string | null;
  githubAnchor: { repo?: string; issueNumber?: number; commitSha?: string; runId?: string } | null;
  payloadSha256: string;
  redacted: true;                  // 强制经脱敏管道后才允许入总线
  payload: Record<string, unknown>;
}
```

### 8.2 去重、迟到与防回退规则（`WF5-INV-005`、`WF5-INV-015`）

- **幂等归并**：按 `(sourceProvider, sourceEventId)` 或绑定身份去重；相同 `dispatch_id` 携带不同载荷哈希时立即记为冲突并进入 `BLOCKED`。
- **迟到事件只进历史**：来自旧 `attempt`、旧 `ownershipVersion` 或旧 `executionInstanceId` 的迟到事件，仅追加写入 `execution_journal` 历史轨迹，**严禁覆盖当前活动状态或回退已核验终态**。
- **TTL 不释放所有权**：事件去重缓存 TTL、厂商事件留存过期或会话断线均不得触发任何所有权释放或状态清除。
- **GitHub 锚点**：所有工程级关键状态迁移（任务认领、候选提交、Actions 核验、独立复核、Human 验收）保留对应 GitHub URL / SHA 锚点，作为跨端对账的外部权威参考。
- **UNVERIFIED 门禁**：真实厂商事件（如 Grok Build / GitHub App）的乱序、重复投递、丢失恢复与 Webhook 覆盖率均待实测（`E04-C` DEFERRED）。

---

## BP-009 · Workflow Builder（项目内通用声明式编排）

### 9.1 设计原则（反垂直膨胀 · v0.2 #13）

Workflow Builder 嵌入于任意 `Universal Project` 内部，不创建独立垂直产品形态。用户可将常见多步协作（如「调研 → 草案 → 独立审校 → Human 批准」或「需求拆分 → 编码实现 → 确定性测试 → 独立复核 → 验收」）保存为项目内可版本化的声明式定义（JSON/YAML）：

```yaml
schema_version: "0.3.0-draft"
workflow_id: "wf-generic-review-loop"
project_id: "PROJECT-001"
steps:
  - step_id: "draft"
    kind: "agent_task"             # agent_task | human_approval_gate | deterministic_check | independent_review | external_consult
    stage: "implementation"
    target_role: "executor"        # 绑定角色而非硬编码厂商名
    depends_on: []
    data_policy_ref: "INTERNAL"
    outputs: ["candidate_patch_or_doc"]
  - step_id: "verify"
    kind: "deterministic_check"
    stage: "verify"
    depends_on: ["draft"]
    outputs: ["verification_receipt"]
  - step_id: "review"
    kind: "independent_review"     # 强制独立关联任务与独立实例，隔离执行会话
    stage: "review"
    target_role: "reviewer"
    depends_on: ["verify"]
  - step_id: "accept"
    kind: "human_approval_gate"
    stage: "acceptance"
    risk_level: "R3"
    depends_on: ["review"]
```

### 9.2 关键约束

- **角色绑定而非厂商硬编码**：步骤绑定 `Role`（如 `executor` / `reviewer`）与所需能力要求，执行前由 `Policy Guard` 与 `Capability Registry` 动态核验实际绑定节点是否具备准入资格。
- **独立审查隔离**：`independent_review` 节点强制生成独立关联任务、固定候选输入 SHA 及独立执行实例，禁止复用原执行会话（[WF5 架构基线](../../v5/architecture.md)）。
- **契约升级校验**：定义文件带 `schema_version`，加载时按 Schema 严格校验；不兼容版本阻断运行并提示迁移，禁止静默丢弃字段。
- **UNVERIFIED 门禁**：可视化 DAG 编辑器与底层声明式定义双向同步一致性、跨版本契约迁移工具列为后续阶段验证项（P0 仅支持基础契约查看与手动演练）。

---

## BP-010 · Cloud Continuity（云端持续运行、检查点与离机接续）

### 10.1 云端优先 vs 本地按需连续性矩阵（PROPOSED）

| 执行位置 | 本机 Windows 关机/休眠后行为 | 恢复与接续机制 | 限制与未验证项（UNVERIFIED） |
| --- | --- | --- | --- |
| **Native Cloud**（如 Codex Cloud、Grok Build、Antigravity 云端） | 设计目标为在厂商云端继续运行 | 本机恢复在线后按持久化 `dispatch_id` / 云端线程 ID 重新附着或读回 GitHub 候选与证据 | Codex `--cloud` 离机续跑尚未实测（测试计划 T21）；VM 默认仅留存 7 天且无公开回调 API |
| **GitHub Actions**（确定性验证） | 在 GitHub 托管 Runner 持续运行并保留日志/产物 | 在线后通过 Run ID / 产物链接核验 SHA-256 并同步回执 | 受平台 Artifact 留存期限约束，关键证据需归档 |
| **Local**（本机 Codex AS / DSH / ConPTY） | 随本机关机中断（不要求关机后运行） | 开机重启后读回 SQLite `dispatch_intents` 与 `ownership_grants`，先对账并核验进程停止，禁止自动清空占用 | 断电/崩溃后子进程残留与本地滚动存储完整性待实测 |
| **External Hosted**（如 ChatGPT 网页） | 独立运行于外部平台 | 人工在外部继续后回填脱敏摘录 | 无自动状态同步 |

### 10.2 双检查点体系（`WF5-INV-010`）

1. **Runtime Checkpoint（同宿主恢复）**：记录原生会话 ID、回合引用与运行配置（如 Codex `thread/read` + 线程元数据）；跨厂商不可移植，且 Codex 文档已明确**不支持本地与云端之间直接会话交接**（[CODEX-ADAPTER-PROPOSAL.md §11](../../research/codex/CODEX-ADAPTER-PROPOSAL.md#11-当前不可实现或官方不支持的能力)）。
2. **Engineering Checkpoint（跨节点可移植交接）**：以固定 GitHub Commit SHA、不可变补丁/制品引用与 `sha256`、已完成步骤、验证证据及剩余验收条件构成。任何跨 Agent 接管必须由获准接收方用实际运行身份读回并重算 SHA-256；校验失败、无访问权或超出数据策略即拒绝接续。

### 10.3 重启对账与灾难恢复边界

- **重启对账铁律（`WF5-INV-004`、`005`）**：应用异常崩溃或本机重启后，启动阶段自动扫描所有 `HELD / RELEASE_PENDING` 与未闭环的 `dispatch_intents`，统一转入对账队列并调用 `reconcile(dispatch_id)`；对账未得出可靠 `NOT_STARTED_CONFIRMED` 或终态 + `STOP_CONFIRMED` 前，维持占用并在 UI 标为 `Blocked / Unknown`。
- **备份与灾难恢复**：本地 `D:\Libravion\db\`（经 SQLite Online Backup API 一致性快照）与 `D:\Libravion\evidence\` 可按独立授权任务同步至加密备份目标（如 Google Drive / 私有归档库）；不包含任何明文凭据。备份与可恢复性须作为独立任务分别实测验收（[AGENTS.md](../../../AGENTS.md#安全与资产)）。
