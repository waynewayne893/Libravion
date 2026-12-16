# D04 · 前端架构与 Workbench Contract 提案（Frontend Architecture Proposal）

> 任务：`LIBRAVION-ENG-E0-002` · Attempt 2 · 执行者：DeepSeek Harness（DSH）
> 状态：**DSH Attempt 2 重建稿**（MiniMax Attempt 1 对应文件未恢复）
> 输入基线：`c204d52f457cfc73dd2395f5c820ae81cd96f84c`（`main`）
> 关联候选：[ARCH-002 技术选型](https://github.com/waynewayne893/Libravion/blob/79a095aa09ad148519923110eef1884136a94011/docs/architecture/tech-stack-selection.md)（未合并，`PROPOSED`）、[E0-001 基线报告](https://github.com/waynewayne893/Libravion/blob/9cc81d4139e404ce89687012a44060e7182aad1e/docs/engineering/LIBRAVION-ENG-E0-001-baseline-report.md)
> 生成日期：2026-12-13
> DB-02：`execution=succeeded`（架构候选）· `review=pending` · `acceptance=pending`

## 1. 目标与边界

为 E1 的 UI 实现建立**可替换、可 Mock、可独立验收**的前端架构：UI 只依赖 `WorkbenchProvider` 契约，不直接访问数据库、凭据、进程或真实厂商 API；Mock 与真实适配器实现同一契约。

**非目标**：本文件不创建 `apps/`、`packages/` 或依赖锁文件，不安装任何依赖，也不改变[技术选型](https://github.com/waynewayne893/Libravion/blob/79a095aa09ad148519923110eef1884136a94011/docs/architecture/tech-stack-selection.md)的待决状态。`D-TS-01`（Tauri/Electron）、`D-TS-02`（分发许可）、`D-TS-03`（宿主基线）仍需 Human 拍板。

## 2. 架构决策（PROPOSED）

| 决策 | 候选 | 理由 | 状态 |
| --- | --- | --- | --- |
| 桌面壳层 | **Tauri v2（Rust Host）+ WebView2**；Electron 备选 | Win32 Job Object/ConPTY/DPAPI 边界清晰；系统 WebView 更轻 | `PROPOSED`，待 `D-TS-01` |
| 前端 | **React 19 + TypeScript strict + Vite** | 生态、类型、与契约代码生成配合 | `PROPOSED` |
| 本地核心 | **TypeScript Local Core Sidecar**（Node） | 复用 TS 状态机/契约；与 Host 通过本机回环/stdio | `PROPOSED` |
| 持久化 | **SQLite WAL（Host/Sidecar 侧）** | 单机 ACID；跨主机原子性仍 `UNVERIFIED` | `PROPOSED` |
| 契约 | **JSON Schema 2020-12 → TS 类型** | 边界校验、版本漂移 fail-closed | `PROPOSED` |
| 状态 | **Zustand 单 Store + TanStack Query（只读投影）** | 双态共享同一底座，禁止双份状态 | `PROPOSED` |
| Mock | **Sidecar 内 Mock Provider**（`dataSource=mock`） | 零真实副作用；可确定性回放 | `PROPOSED` |

## 3. 进程与分层

```
┌──────────────────────────── Renderer (React 19 / WebView2) ────────────────────────────┐
│ Pages A–F (Workspace) · Pages 01–11 (Control Center) · shared UI (D03) · Zustand store  │
│           │ 只读投影/命令                                   │ IPC（allowlist，JSON Schema）  │
└───────────┼─────────────────────────────────────────────────┼──────────────────────────┘
            │                                                 │
┌───────────▼─────────────────────┐              ┌────────────▼───────────────────────────┐
│ Rust Host (Tauri)               │              │ TypeScript Local Core Sidecar          │
│ 窗口/40px 标题栏/DPI            │◄── stdio ───►│ WorkbenchProvider 实现                  │
│ ConPTY + Job Objects + verify_stop             │ Mock / Codex / DSH / External adapters  │
│ Windows Credential Manager(DPAPI)│              │ Policy Guard · Scheduler · Event Bus    │
│ 文件根目录白名单（D:\Libravion） │              │ SQLite WAL · Evidence · Redaction       │
└─────────────────────────────────┘              └────────────────────────────────────────┘
```

**硬边界**：

1. Renderer 不持有凭据、不直接打开 SQLite、不直接 `spawn` 子进程。
2. Host 只暴露窄接口（窗口、PTY、进程、凭据句柄、文件根校验），不做业务状态机。
3. Sidecar 是唯一业务事实源；所有 Provider 调用经 `Policy Guard`。
4. 双态（Workspace/Control Center）共享同一 Store 与同一 Provider；切换只换视图壳层。

## 4. Workbench Contract v0（草案）

> 契约文件建议位于 `packages/contracts/workbench/`，由 JSON Schema 生成 TS 类型；以下为语义草案，不是最终 Schema。

### 4.1 通用类型

```ts
export type DataSource = 'mock' | 'live';
export type Unknown<T> = { kind: 'unknown'; reason: string } | { kind: 'known'; value: T };
export type CapabilityDim = 'supported' | 'unsupported' | 'unknown';

export interface Capability {
  support: CapabilityDim;       // 协议是否支持
  evidence: CapabilityDim;      // 是否有可核验证据
  availability: CapabilityDim;  // 当前是否可用
  admission: CapabilityDim;     // 是否已获准入
}

export interface Page<T> { items: T[]; nextCursor: string | null; total: Unknown<number>; }
export interface Problem { code: string; message: string; retryable: boolean; evidenceId?: string; }
export interface ProviderResult<T> { ok: true; value: T } | { ok: false; problem: Problem };
```

### 4.2 实体（最小字段）

| 实体 | 关键字段 | 规则 |
| --- | --- | --- |
| `Agent` | id, name, vendor, capabilities | 不把 Role 硬编码进厂商名 |
| `Model` | id, agentId, label, midSessionSwitch: Capability | 不支持时 UI 锁定并说明 |
| `Account` | id, agentId, kind, quota: Unknown<Quota> | 无官方接口 → `unknown` |
| `Runtime` | id, kind: local/native-cloud/remote/external-hosted, location: Unknown<string> | `CLI ≠ Local` |
| `Role` | id, name, scope, assignments | 五实体独立 |
| `Session` | id, agentId, modelId?, surface, environment, status, resume, projectId? | 单标签单 Agent |
| `Project` | id, name, resources[], github?: { mode: 'metadata-only'\|'clone' } | 默认 metadata-only |
| `Resource` | id, type: local-dir/cloud-drive/github/cloud-workspace, uri, verified: boolean | 未验证虚线 |
| `Task` | id, projectId, state: 9 态, authorization, receipt, verification | Receipt 与 Verification 分离 |
| `Approval` | id, taskId, decision, reason, actor, at | 必须留痕 |
| `Evidence` | id, kind, sha256, size, uri, verifiedBy | 三阶验证 |
| `Event` | id, type, at, actor, payload, redacted | 必带事件身份 |
| `Workflow` | id, projectId, nodes[], edges[] | 仅项目内 |
| `Settings` | theme, language, localRoot, providers, density, ... | 根目录默认 `D:\Libravion` |

### 4.3 Provider 接口（语义）

```ts
export interface WorkbenchProvider {
  readonly dataSource: DataSource;
  readonly capabilities: Record<string, Capability>;

  listSessions(q: SessionQuery): Promise<Page<Session>>;
  getSession(id: string): Promise<ProviderResult<Session>>;
  createSession(input: CreateSessionInput): Promise<ProviderResult<Session>>;
  closeSession(id: string, mode: 'tab' | 'stop-local' | 'cancel-remote'): Promise<ProviderResult<Session>>;

  listProjects(): Promise<Page<Project>>;
  listResources(projectId: string): Promise<Page<Resource>>;

  listAgents(): Promise<Page<Agent>>;
  listModels(agentId: string): Promise<Page<Model>>;
  listAccounts(): Promise<Page<Account>>;
  listRuntimes(): Promise<Page<Runtime>>;

  listTasks(q: TaskQuery): Promise<Page<Task>>;
  transitionTask(id: string, action: TaskAction, ctx: AuthorizationContext): Promise<ProviderResult<Task>>;
  listApprovals(): Promise<Page<Approval>>;
  decideApproval(id: string, decision: 'approve' | 'reject', reason: string): Promise<ProviderResult<Approval>>;

  listEvidence(taskId?: string): Promise<Page<Evidence>>;
  verifyEvidence(id: string): Promise<ProviderResult<Evidence>>;

  listEvents(q: EventQuery): Promise<Page<Event>>;
  subscribeEvents(listener: (e: Event) => void): () => void;

  getSettings(): Promise<ProviderResult<Settings>>;
  updateSettings(patch: Partial<Settings>): Promise<ProviderResult<Settings>>;
}
```

### 4.4 契约硬规则

1. **Mock 标识**：`dataSource=mock` 必须在状态栏与实体上可见，禁止伪装为真实数据。
2. **未知优先**：无法从 Provider 取得的值一律 `Unknown`，UI 渲染虚线，不计算、不推断。
3. **能力四维**：任何 Provider 能力都必须同时给出 `support/evidence/availability/admission`；未给全则 UI 视为 `unknown`。
4. **状态机唯一**：9 态任务与 5 阶验证的合法迁移由 Sidecar 校验；UI 只能发命令，不能本地翻转状态。
5. **fail-closed**：契约版本不匹配、字段缺失或校验失败时拒绝启动/拒绝命令，并写证据。
6. **审计**：审批、交接、停止、验收必须产生 `Event` 与 `Evidence`，且不可被 UI 覆盖。

## 5. 前端应用结构（PROPOSED）

```
apps/desktop/src/
├─ app/                  # bootstrap, theme, error boundary, mock banner
├─ routes/               # workspace/*, control/*
├─ features/
│  ├─ workspace/         # Pages A–F
│  ├─ sessions/          # tab strip, new session, library, chat/pty/external
│  ├─ projects/          # universal project container
│  ├─ control/           # Pages 01–11
│  ├─ governance/        # tasks, approvals, evidence, decisions
│  └─ settings/
├─ stores/               # Zustand slices (single store)
├─ workbench/            # provider client + hooks + cache
└─ ui/                   # re-export packages/ui
```

### 5.1 路由映射

| 路由 | 页面 |
| --- | --- |
| `/workspace` | Page A |
| `/workspace/new` | Page B（模态可路由化） |
| `/workspace/library` | Page C |
| `/workspace/session/:id` | Page D（chat/terminal/external） |
| `/workspace/projects/:id` | Page E |
| `/control` | Page 01 |
| `/control/projects/:id` | Page 02 |
| `/control/tasks`、`/control/decisions`、`/control/constellation` | Pages 03–05 |
| `/control/agents`、`/compute`、`/storage`、`/evidence`、`/activity`、`/settings` | Pages 06–11 |

### 5.2 状态与双态保活

- 单一 Store：`sessions`、`tabs`、`projects`、`resources`、`tasks`、`decisions`、`events`、`settings`、`ui`。
- `ui.activeSurface` 只控制壳层；标签、草稿、PTY 句柄 ID 常驻 Store。
- PTY 实际句柄由 Host 持有；Renderer 只保存 `sessionId → ptyHandleId` 的映射，切换前后不销毁。
- TanStack Query 仅用于只读投影（列表/详情），写操作走命令并在成功后局部失效，避免双份状态。
- 禁止在组件内保存业务实体副本；禁止把 Provider 结果与 Store 同时作为事实源。

### 5.3 错误、空态与未知

- 统一 `Problem` → 错误组件（原因码 + 可重试 + 证据链接）。
- `Unknown` 用统一 `UnknownBadge`（虚线 + `[?]` + 原因），禁止显示 `0`、`N/A` 或伪造进度。
- 权限/环境不足时禁用入口并说明原因（不隐藏）。

## 6. 安全与凭据边界

| 边界 | 要求 |
| --- | --- |
| Renderer | `contextIsolation: true`、`sandbox: true`、无 Node integration、CSP 禁止远程脚本 |
| IPC | 通道 allowlist；所有请求/响应过 JSON Schema；拒绝未知字段（fail-closed） |
| 凭据 | 仅 Host 通过 DPAPI 存取句柄；Renderer/SQLite/日志均不落明文 |
| 脱敏 | Sidecar 统一 `RedactionPipeline`；日志/导出默认 `[REDACTED]` |
| 文件 | Host 校验根目录（默认 `D:\Libravion`），越界拒绝；本地写入前提示路径 |
| 进程 | Job Object + 进程树快照 + 退出码；无法确认时保持 `STOP_UNKNOWN` |
| 更新/网络 | 默认不自动 push、不自动合并；网络失败可重试但不伪造成功 |

## 7. 测试策略

1. **契约单测**：Schema 校验、版本漂移、未知字段拒绝。
2. **Provider 符合性**：Mock 与真实 Adapter 跑同一套 conformance 用例（结果可标记 `unknown`）。
3. **状态机**：9 态合法/非法迁移、三阶验证、Mutex=1、迟到/重复事件。
4. **UI 回归**：Pages A–F + 01–11 关键路径；Dark/Light；1920×1080 与 1366×768@150%。
5. **安全**：凭据脱敏、越界路径、禁用 Node、CSP。
6. **双态保活**：切换后标签与 PTY 不丢；共享底座数据一致。

## 8. E1 工作包映射（详见 D06）

| 工作包 | 依赖 | 产物 |
| --- | --- | --- |
| WP-01 Workbench Contract v0 | E0-002 | Schema + TS 类型 + 契约测试 |
| WP-02 Mock Provider | WP-01 | 可确定性回放的 Mock + fixtures |
| WP-03 Tokens/UI 基础 | E0-002 | design-tokens + 22 组件 |
| WP-04 AppShell/双态 | WP-02/WP-03 | 壳层、路由、保活 |
| WP-05 Pages A–E | WP-04 | 日常工作台 |
| WP-06 Pages 01–11 | WP-04 | 治理控制台 |
| WP-07 集成与验收 | WP-05/06 | 固定候选 + 独立复核 |

## 9. 开放决策与风险

1. `D-TS-01`：Tauri 与 Electron 二选一；影响 Host 实现与构建链。
2. `D-TS-03`：Windows 21H2 宿主与 G2 安全准入；P0 纯 Mock 可先行，真实工程写入需升级/隔离宿主。
3. Workbench Contract 是否先冻结再写 UI（建议先冻结 v0，允许 additive 扩展）。
4. 设计包无 `.fig`；页面细节依赖 Spec + 画板 + 原型走查。
5. 真实 Provider 适配（Codex/DSH/MiniMax/Antigravity）全部 `UNVERIFIED`；Mock 成功不代表真实集成成功。

## 10. DB-02 记录

| 维度 | 状态 | 说明 |
| --- | --- | --- |
| execution | `succeeded` | 架构与契约候选，无代码落地 |
| review | `pending` | 需独立复核边界、契约与安全假设 |
| acceptance | `pending` | Human 最终验收 |
