# Master Blueprint 细化 · BP-001 至 BP-005（产品边界、工作台、会话、适配器与存储）

> 状态：**PROPOSED · READY FOR HUMAN REVIEW** · 配套文档：[Master Blueprint](../master-blueprint.md) · [技术选型方案](../tech-stack-selection.md) · [BP-006 至 BP-010](bp-006-010-governance-workflow-cloud.md)
> 凡涉及运行期行为、外部接口可用性或跨宿主一致性的断言均标为 **UNVERIFIED**，须待对应实测与 Human 准入批准后方可转入生产。

---

## BP-001 · Product Principles（产品原则与边界）

### 1.1 目标、非目标与反目标（PROPOSED）

| 类别 | 约束内容 | 对应不变量 |
| --- | --- | --- |
| **核心目标** | 提供 Cloud-first、Local-optional、Provider-independent 的多智能体协作基础设施；日常使用零门槛进入 `Workspace`，受治理工程项目按需切入 `Control Center` 并以 GitHub 为权威事实源 | v0.2 #12、#13 |
| **明确非目标（Non-Goals）** | 不为论文写作、生图、视频剪辑或办公文档分别搭建垂直工作台；不强迫日常会话绑定 GitHub 或创建项目；不强制用户迁移掉已有订阅而改付 API 费用 | v0.2 #09、#13 |
| **严格反目标（Anti-Goals）** | 即使技术上“能跑通”也判失败的情形：① 将 `Agent Reported: PASS` 伪装为绿色完成态；② 在无官方接口时虚构额度或估算剩余时间；③ 以终端形态暗示本地执行；④ 绕过 Human 授权或私自引入新增计费云服务 | v0.2 #02、#08、#15；`WF5-INV-013`、`WF5-INV-018` |

### 1.2 资源与成本门禁

- 初期严格复用既有个人订阅（按合规边界）、本机资源与免费/已有 GitHub 能力；任何新增付费服务器、托管数据库、持续调度或独立 API 消费均属 DB-01 **R3**，须 Human 单独批准（[AGENTS.md](../../../AGENTS.md#db-01--权限与任务接续)）。
- **UNVERIFIED 门禁**：既有运行环境的真实配额、账户资格、费用口径与可移植性均待实测，缺失可靠来源一律记 `UNKNOWN`。

---

## BP-002 · Universal Workspace（双态通用工作台与共享底座）

### 2.1 三层渐进式界面与单一共享数据底座（PROPOSED）

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    AppShell (40px Windows Chrome)                       │
│   [Workspace (Layer 1-2: Pages A-F)]  ◄─ Ctrl+Shift+M ─► [Control Center (Layer 3: Pages 01-11)]
├─────────────────────────────────────────────────────────────────────────┤
│                    Unified Store (Single Source of Truth)               │
│  Sessions & Presets │ Universal Projects │ Attached Resources │ Tasks   │
│  Agents/Models/Accounts/Runtimes/Roles   │ Decisions & Audit Logs       │
├─────────────────────────────────────────────────────────────────────────┤
│            IPC Bridge (JSON-RPC + Ephemeral Per-Launch Token)           │
│     Rust Host (ConPTY / Job Objects / DPAPI)  ◄──►  TS Local Core       │
└─────────────────────────────────────────────────────────────────────────┘
```

- **默认入口**：应用启动始终落地 `Workspace`（Page A），不强制建项目、不强制绑 GitHub（v0.2 #12、#13）。
- **无损双态切换协议**：
  1. 触发方式：顶栏切换器、`Ctrl+Shift+M`、左栏底部入口、上下文下钻（携带 `{ projectId?, decisionId?, computeFocus?, returnSurface }`）、`Control Center` 顶栏 `← Workspace` 一键返回。
  2. **保活契约**：切换表面时，AppShell 严禁卸载底层会话注册表或关闭 ConPTY；已打开标签的滚动位置、草稿文本与运行中终端缓冲由全局 Store + Rust PTY 缓冲池保持，切回原表面后零丢失恢复（**UNVERIFIED**，列为 P0 必测项）。
- **响应式与高 DPI 保护**：主基准 `1920×1080`，紧凑基准 `1366×768`，`100%–200%` DPI 缩放；右侧详情面板（资料、附件、交付物、权限与执行详情）统一可折叠（快捷键 `]`）。

### 2.2 通用项目容器与异构资源挂载（PROPOSED）

`Universal Project` 是单一通用容器（v0.2 Page E），以多态 `AttachedResource` 适配研究报告、软件研发等任意项目，拒绝行业模板分化：

```ts
type AttachedResource =
  | { kind: "local_dir"; path: string; readOnly: boolean; existsVerifiedAt: string | null }
  | { kind: "github_repo"; owner: string; repo: string; mode: "metadata_only" | "local_clone"; localPath?: string; defaultBranch?: string }
  | { kind: "cloud_workspace"; providerId: string; externalId: string; status: "linked" | "unknown" }
  | { kind: "external_link"; label: string; url: string }
  | { kind: "file_ref"; path: string; sha256?: string };
```

- 添加 GitHub 仓库**默认锁定 `mode: "metadata_only"`**；用户显式取消该选项执行 `git clone` 至 `D:\Libravion\repos\` 前，必须弹窗确认目标路径与磁盘余量（v0.2 #09）。
- **UNVERIFIED 门禁**：双态切换高并发 PTY 重附着性能、GitHub OAuth Device Flow 私有库写入与双向 PR 同步待后续实测。

---

## BP-003 · Session Manager（多会话、正交矩阵与生命周期）

### 3.1 单标签单 Agent 与正交矩阵（PROPOSED）

每个标签页绑定一条不可变主归属记录：

```ts
interface SessionBinding {
  sessionId: string;
  projectId: string | null;          // 允许为 null（独立日常会话）
  agentId: string;                   // 创建时锁定，输入框无 per-message 切换器
  runtimeId: string;
  accountId: string;
  modelId: string | null;
  modelSwitchable: boolean;          // 严格来自 Adapter 能力声明，false 时显式锁图标与原因
  interactionMode: "structured_chat" | "terminal" | "external_session";
  executionLocation: "local" | "native_cloud" | "remote_runtime" | "external_hosted";
  resumptionState:
    | "resumable_exec"
    | "continuable_chat"
    | "read_only_history"
    | "unsupported"
    | "opened_externally"
    | "archived";
  providerSessionRef: string | null; // 如 Codex Thread ID / 外部 URL
}
```

**`CLI ≠ Local` 正交矩阵约束（v0.2 #15）**：

| 表现形式 \ 执行位置 | `Local` | `Native Cloud` | `Remote Runtime` | `External Hosted` |
| --- | --- | --- | --- | --- |
| `Structured Chat` | 本地结构化协议（如 Codex App Server） | 厂商原生云结构化入口（如 `codex exec --cloud` 受限） | 远程 App Server（`UNVERIFIED`） | 若无公开协议则虚线标 `Unavailable` |
| `Terminal` | 本机 ConPTY | 云端/容器 CLI 桥（顶栏强制显示 `Native Cloud` 芯片，明确非本地） | SSH / 远端终端桥 | `Unsupported` |
| `External Session` | 其他官方客户端本地线程只读观测 | 厂商网页/客户端云端线程只读关联 | 只读关联 | 如 ChatGPT 网页端脱敏摘录回填 |

### 3.2 接续六态流转（PROPOSED）

```mermaid
stateDiagram-v2
    [*] --> continuable_chat : "New session active"
    continuable_chat --> resumable_exec : "Idle or tab closed"
    continuable_exec --> continuable_chat : "Resume succeeds"
    resumable_exec --> read_only_history : "Provider mismatch or policy deny"
    continuable_chat --> opened_externally : "External client holds direct input"
    opened_externally --> resumable_exec : "External lock released"
    resumable_exec --> unsupported : "Ephemeral or cloud approval block"
    continuable_chat --> unsupported : "System error or runtime gone"
    resumable_exec --> archived : "User archives session"
    read_only_history --> archived : "User archives session"
    unsupported --> archived : "User archives session"
```

### 3.3 五类生命周期与终止动作映射（v0.2 #17、`WF5-INV-008`）

| UI 动作 | 适用范围 | 底层执行动作 | 对 Stop Observation / Ownership 的影响 |
| --- | --- | --- | --- |
| **仅关闭标签页（Close Tab）** | 全部 | 从可见标签栏移除；如为 Codex AS 发 `thread/unsubscribe`；运行中弹出 3 向确认 | **不终止后台**，不产生停止证据，不释放所有权 |
| **分离终端（Detach PTY）** | Terminal 全环境 | 断开前端视图订阅，Rust Host 保留 PTY 句柄供重附着 | **不终止后台**，不改变任务状态 |
| **停止本地执行（Stop Local）** | 仅 `Local` | 先发协议中断（如 `turn/interrupt`），再由 Rust Host 终止 Job Object 并执行 `verify_stop` | 记 `CANCEL_REQUESTED`，仅在进程树核验通过后记 `STOP_CONFIRMED` |
| **取消云端 / 远端任务** | 仅 `Native Cloud` / `Remote` | 二次确认后下发厂商取消指令（如 `--cloud` 中断信号），随后须另行核验 | 核验前强制维持 `STOP_UNKNOWN` 与所有权占用 |
| **取消外部关联（Unlink）** | 仅 `External Session` | 解除本地引用记录 | 不影响外部客户端/网页原会话 |

- **删除会话**（如 `thread/delete`）独立于以上五项，属不可逆操作，必须单独二次确认并记审计事件。
- **UNVERIFIED 门禁**：多客户端并发打开同一本地线程（如 Codex `canAcceptDirectInput`）、跨 `CODEX_HOME`（如 Orca）会话发现及云端取消生效性均待实测（[CODEX-FEASIBILITY-TEST-PLAN.md §3–§5](../../research/codex/CODEX-FEASIBILITY-TEST-PLAN.md)）。

---

## BP-004 · Agent Adapter & Runtime（五实体解耦与统一适配层）

### 4.1 五实体严格解耦模型（v0.2 #05）

禁止将角色、账户、模型或运行时硬编码扁平化到厂商名下：

```ts
interface AgentEntity      { agentId: string; vendor: string; adapterId: string; adapterVersion: string; }
interface ModelEntity      { modelId: string; agentId: string; capabilities: { supportsMidSessionSwitch: boolean | "unknown"; structuredOutput: boolean | "unknown" }; }
interface AccountEntity    { accountId: string; provider: string; authMode: "native_cli" | "oauth_device" | "siwc" | "api_key" | "external"; credentialHandleRef: string | null; faultDomainGroup: string; }
interface RuntimeEntity    { runtimeId: string; location: "local" | "native_cloud" | "remote_runtime" | "external_hosted"; hostFingerprint: string; maxConcurrency: number; sandboxClass: "mxc" | "legacy_fallback" | "cloud_vm" | "none" | "unknown"; }
interface RoleBinding      { bindingId: string; projectId: string; role: "coordinator" | "standby_coordinator" | "executor" | "reviewer" | "external_advisor"; agentId: string; accountId: string; runtimeId: string; active: boolean; }
```

### 4.2 统一 11 项 Adapter 接口与四维能力清单（对齐 [WF5 共享契约](../../v5/shared-contract.md#adapter-逻辑接口)）

所有 Provider Adapter 必须实现统一逻辑接口：`capabilities()`、`health()`、`quota()`、`start(task)`、`status(run_id)`、`cancel(run_id)`、`checkpoint(run_id)`、`resume(task, checkpoint)`、`receipt(run_id)`、`reconcile(dispatch_id)`、`verify_stop(execution_instance_id)`。

- **能力四维约束（`WF5-INV-012`）**：每条能力必须显式声明 `Support (NATIVE | CONFIG | PLUGIN | CUSTOM | UNSUPPORTED | UNKNOWN)`、`Evidence (DOCUMENTED | STATIC_VERIFIED | RUNTIME_VERIFIED | UNVERIFIED)`、`Availability (AVAILABLE | UNAVAILABLE | UNKNOWN)`、`Admission (ALLOWED | RESTRICTED | BLOCKED | PENDING)`。`Support=NATIVE` 或 `Evidence=STATIC_VERIFIED` 绝不自动推导 `Admission=ALLOWED`。
- **启动版本探针（`VersionProbe`）与漂移拒载**：本地 CLI/SDK Adapter 启动时必须探测版本与 Schema（例如 Codex 执行 `codex --version`、`features list`、`generate-json-schema` 与固定基线比对）；核心方法缺失或签名漂移时拒绝启用受影响能力，禁止静默降级（[CODEX-ADAPTER-PROPOSAL.md §13](../../research/codex/CODEX-ADAPTER-PROPOSAL.md#13-版本耦合与升级策略)）。
- **每账户独立隔离上下文**：每个 `AccountEntity` 绑定独立的运行时状态目录（如独立 `CODEX_HOME`）和进程实例，防止跨账户历史泄露或串账。

### 4.3 候选 Provider 接入现状总表

| Provider | Adapter 状态 | 候选传输通道 | 已知硬边界 | 准入状态 |
| --- | --- | --- | --- | --- |
| **Codex** | 静态调研完成（`ARCH-001-R01`） | 首选 `app-server` stdio JSON-RPC；后备 `exec --json`；云端 `exec --cloud` | 稳定面优先，实验面逐项开关；云端无查询/回调 API；不读 `auth.json` | `Availability: UNKNOWN`, `Admission: PENDING` |
| **DSH** | Mock 集成完成（B2 FIX02） | 优先 DSH Full SDK（并发=1）；替代 OpenCode | 缺独立 Session Cancel RPC；`P1-DSH-APPROVAL` OPEN；写入 `BLOCKED` | `Availability: UNKNOWN`, `Admission: BLOCKED`（工程写入） |
| **Antigravity** | 仅 V4 限定证据 | 待 `ARCH-001-R02` 专项研究 | 接口与停止证据未做协议级盘点 | `UNVERIFIED`, `Admission: PENDING` |
| **Grok Build** | 仅 V4 迁移前限定研究 | 待迁移后专项核验（`@Build` / Cloud Agents API） | 隐式建 PR 副作用与计费口径未核验 | `UNVERIFIED`, `Admission: PENDING` |
| **MiniMax** | 槽位预留 | 待专项研究 | 协议、切换与余额 API 未核验 | `UNVERIFIED`, `Admission: PENDING` |
| **ChatGPT** | 仅 `External Session` | 只读外链 + 脱敏导出/摘录回填 | 非阻断外部顾问，不参与自动调度 | 仅受控只读模式 |

---

## BP-005 · Storage & Artifact（本地拓扑、SQLite WAL 与证据寻址）

### 5.1 本地目录拓扑（默认 `D:\Libravion`，可配置；v0.2 #09）

```text
D:\Libravion\
├─ db\
│  └─ libravion.sqlite          # SQLite WAL 主状态库（严禁保存明文凭据）
├─ evidence\
│  └─ <project_id>\<task_id>\   # 不可变 DB-02 UTF-8 JSON、脱敏日志与 SHA256SUMS
├─ presets\                     # 本地会话预设与导出模板（JSON）
├─ repos\                       # 仅当用户显式取消 Metadata-only 并确认后才克隆仓库
├─ logs\                        # 经 RedactionPipeline 脱敏后的应用运行日志
└─ cache\                       # 可随时重建的非权威缓存（如 GitHub Metadata 缓存）
```

### 5.2 SQLite WAL 核心数据表纲要（PROPOSED）

全部表开启 `STRICT` 模式与外键约束，通过单写入者串行事务队列（`BEGIN IMMEDIATE`）避免并发写冲突：

| 表名 | 核心主键 / 唯一约束 | 职责与不变量落点 |
| --- | --- | --- |
| `projects` | `PK(project_id)` | Universal Project 元数据与本地配置 |
| `attached_resources` | `PK(resource_id)`, `FK(project_id)` | 异构挂载资源（GitHub 默认 `metadata_only`） |
| `sessions` | `PK(session_id)` | 单标签单 Agent 绑定、正交矩阵、接续六态与标签打开状态 |
| `entities_registry` | `PK(entity_type, entity_id)` | 五实体独立存储；对 `role_bindings` 加部分唯一索引 `UNIQUE(project_id) WHERE role='coordinator' AND active=1` 强保 **Mutex = 1** |
| `tasks` | `PK(project_id, logical_task_id)` | 规范逻辑任务定义、数据策略（`data_policy`）与关联 `issue_refs`（`WF5-INV-001`） |
| `ownership_grants` | `UNIQUE(project_id, logical_task_id) WHERE state IN ('HELD','RELEASE_PENDING')` | 单机级全局排他占用、所有权版本 `ownership_version` 与释放见证（`WF5-INV-002`） |
| `dispatch_intents` | `PK(dispatch_id)`, `UNIQUE(stage_key, attempt, dispatch_id)` | 启动前先耐久写入的意图、请求载荷 SHA-256 与绑定授权引用（`WF5-INV-003`、`006`） |
| `execution_journal` | `PK(journal_seq)`（仅追加） | 运行事件、对账记录、未决证据处置与停止核验流水 |
| `evidence_records` | `PK(evidence_id)` | 指向 `evidence/` 不可变文件或 GitHub 固定 SHA 的记录与 `sha256` 校验值（DB-02） |
| `audit_events` | `PK(event_id)`（`EVT-*`，仅追加） | 协调者交接、R1/R2/R3 授权审批、异常阻断与外部脱敏导出审计 |

### 5.3 证据完整性与跨位置边界

- **内容寻址与哈希校验**：所有工程交付物在 DB-02 证据中必须记录固定 GitHub Commit SHA（或补丁 SHA-256）、`url` 与 `sha256`，接收方接续或复核前独立重算哈希，不一致即阻断（`WF5-INV-010`）。
- **脱敏落盘**：写入 `evidence\` 或 `logs\` 前强制经过 `RedactionPipeline`，确保 `SECRET` 级数据零落盘、零进上下文（`WF5-INV-014`）。
- **UNVERIFIED 门禁**：跨位置制品访问控制、平台留存期过期后的备份归档与灾难恢复流程需按独立任务验证。
