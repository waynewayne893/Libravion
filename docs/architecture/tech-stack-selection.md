# Libravion 技术选型方案（候选）

> 工作编号：`LIBRAVION-ARCH-002`（本地工作参考，GitHub 尚无对应 Issue） · 状态：**PROPOSED · READY FOR HUMAN REVIEW**
> DB-02 口径：本文件为 R2 文档候选，所有架构建议均为 `PROPOSED`，所有运行期能力与兼容断言均为 `UNVERIFIED`（`Availability: UNKNOWN`，`Admission: PENDING`，`review: pending`，`acceptance: pending`）。实施代码、依赖安装、远端写入或新增计费资源均须 Human 另行授权。

---

## 0. 口径、输入基线与约束对齐

| 项 | 值 |
| --- | --- |
| 仓库 | `waynewayne893/Libravion` |
| 本轮输入提交 SHA | `c000ba120ccb0804d70a4b5b97026ffd79b55777`（分支 `research/libravion-arch-001-r01-codex`） |
| 上游基线 SHA | `124d7174ed75d59067b65b96c4fc150d5670d526`（`chore/libravion-project-baseline-v0.2`） / `ed637c00109c206803b13dba512c190bf22c820f`（`origin/main`） |
| 关联蓝图文档 | [Master Blueprint](master-blueprint.md) · [BP-001–BP-005 细化](blueprints/bp-001-005-workspace-runtime-storage.md) · [BP-006–BP-010 细化](blueprints/bp-006-010-governance-workflow-cloud.md) |
| 关联设计规范 | [v0.2 Complete 设计索引](../design/README.md)（Unified UI/UX Spec v0.2 Complete，17 条硬性不变量） |
| 关联治理与契约 | [AGENTS.md](../../AGENTS.md)（DB-01 / DB-02） · [WF5 共享契约 `0.3.0-draft`](../v5/shared-contract.md)（18 条协议不变量） · [Codex 候选架构](../research/codex/CODEX-ADAPTER-PROPOSAL.md) |
| 任务记录说明 | 当前 GitHub 仓库未建立 `ARCH-002` 对应 Issue；本文由 Human 会话指令授权在独立任务分支产出文档候选并推送供评审，不代表技术选型已冻结 |

### 与 `DB-00-R01` 冻结选型原则的对齐

`DB-00-R01`（见[基线 README](https://github.com/waynewayne893/Libravion/blob/ed637c00109c206803b13dba512c190bf22c820f/README.md#技术选型决策--db-00-r01--r05)）确立的核心原则在 Libravion 中全部保留并映射到具体技术取舍：

1. **Cloud-first · Local-optional · GitHub-first**：正式软件工程状态、固定 SHA、任务记录、独立复核和确定性 CI 仍以 GitHub Issues / Commits / PRs / Actions 为锚点；桌面客户端提供默认通用 `Workspace` 与按需 `Control Center`，不依赖外部付费托管服务即可运行。
2. **Native Integration First · Minimal Custom Development**：优先通过厂商官方原生协议（如 Codex App Server、DSH Full SDK 等）接入，不在早期自建重型分布式编排集群、n8n 或自研云端数据库。
3. **Zero Unapproved Paid Infrastructure**：本选型首版不引入任何新增计费服务器、托管 PostgreSQL/Redis、Cloudflare 生产部署或额外 API 订阅；任何引入常驻云端服务或新计费项均按 DB-01 R3 单独审批。
4. **Evidence-first · Honest Unknown**：技术栈在类型系统、Schema 校验和 UI Token 层即内置 `Unknown / Unavailable` 与三阶验证分离（`Agent Reported ≠ Verified ≠ Accepted`），防止工程实现中出现伪验收或虚构额度。

---

## 1. 桌面壳层与本地运行时架构选型（`D-TS-01`）

目标平台为 **Windows 11 桌面端（个人单用户）**，主基准分辨率 `1920×1080`，紧凑基准 `1366×768`，支持 `100%–200%` DPI 缩放，要求 `40px` 一体化无边框 Windows 标题栏（右对齐 `─ □ ×`，严禁 macOS 三色圆点）、多标签 PTY 保活、进程树停止核验与零明文凭据存储。

### 1.1 三种候选方案对比

| 维度 | 方案 A（推荐首选）：Tauri v2（Rust Host） + TypeScript/Node.js Local Core Sidecar | 方案 B（务实备选）：Electron + TypeScript 全栈（含 Win32 N-API 插件） | 方案 C（v1 不作为主方案）：纯 Web UI + 本地 CLI Daemon |
| --- | --- | --- | --- |
| Windows 资源占用与包体 | 复用系统 WebView2，主进程为 Rust 原生二进制，内存与安装包体显著更轻量（具体数值未实测，记 `not measured`） | 自带 Chromium + Node 运行时，内存与包体偏重，但渲染一致性高 | 依赖外部浏览器，无法提供独立桌面壳层 |
| Win32 原生能力（ConPTY / Job Objects / DPAPI） | **极佳**：Rust 直接调用 `windows-rs` / `portable-pty` / Windows Job Objects (`AssignProcessToJobObject`) / Windows Credential Manager (DPAPI)，零 N-API ABI 漂移风险 | 可行，但依赖 `node-pty` 与自定义 N-API/PowerShell 桥接，Windows ABI/编译链维护成本较高 | 浏览器沙箱无法原生控制窗口壳层与本地系统托盘/DPI |
| 既有资产复用 | **极佳**：TypeScript Sidecar 可直接复用 `experiments/wf5-bridge-b2/` 的 TS 状态机、Schema 校验与测试资产，同时承接 MCP Server 与各 JS/TS 生态 Adapter | **极佳**：全栈单一 TypeScript 语言，前后端共享类型最直接，无需跨语言 IPC 维护 | 核心 Daemon 可复用 TS，但桌面交互体验达不到 v0.2 设计规范要求 |
| 安全边界与崩溃隔离 | **优**：Rust 壳层持有凭据句柄、进程树句柄与文件系统白名单；TS Sidecar 崩溃不影响桌面壳层与已挂载的 Job Object 清理，两者通过仅限本机回环/stdio 的一次性启动密钥（ephemeral token）通信 | 需严格配置 `contextIsolation`、`sandbox` 与 preload 白名单；主进程与原生插件在同一 Node 进程内 | 浏览器侧易受标签页生命周期、扩展和端口暴露影响 |
| 研发与维护复杂度 | 需维护 Rust（窄接口层）+ TypeScript（核心业务 + UI）双语言，构建链稍复杂 | 单一 TypeScript 语言，开发起步最快，但打包体积与原生插件升级成本较高 | 不满足 v0.2 `40px` 标题工具栏、`Ctrl+Shift+M` 原生快捷键与桌面整合要求 |

### 1.2 推荐结论与边界

- **推荐首选（PROPOSED）**：**方案 A — Tauri v2（Rust Host Shell + WebView2） + TypeScript/Node.js Local Core Sidecar**。
- **职责硬切割**：
  - **Rust Host 层（薄且稳定）**：窗口壳层（`40px` 无边框 + Windows `─ □ ×` + 高 DPI 适配）、ConPTY 伪终端托管、Windows Job Objects 生命周期与进程树核验（支撑 `verify_stop`）、Windows Credential Manager（DPAPI）凭据句柄读写、文件系统根目录（默认 `D:\Libravion`，可配置）边界校验。
  - **TypeScript Local Core Sidecar（核心业务层）**：共享契约状态机（BP-007）、SQLite WAL 存储与 Execution Journal（BP-005）、Policy Guard 与 Resource Manager（BP-006）、Event Bus（BP-008）、Agent Adapters（BP-004，如 Codex App Server / DSH SDK 桥接）与本地 MCP Server。
  - **UI ↔ Host ↔ Sidecar 严格解耦**：UI 不直接操作子进程、SQLite 或凭据，全部经结构化 JSON-RPC/IPC 契约通信；该分层亦保留未来接入轻量 Web Companion（方案 C 演进形态）的能力。
- **备选回退条件**：若 Human 明确优先「单一语言极速启动、暂不引入 Rust 工具链」，则切换至 **方案 B（Electron + TypeScript）**，并把 Win32 Job Object / DPAPI 封装为独立受控的原生辅助模块。该选择列为 **`D-TS-01`** 交由 Human 拍板。

---

## 2. 前端 UI、Design Token 与双态保活技术栈

严格对齐 [v0.2 Complete 设计索引](../design/README.md) 中的 17 条硬性不变量（`#01–#17`）：

| 层级 | 候选技术（PROPOSED） | 选型依据与不变量保障 | 状态 |
| --- | --- | --- | --- |
| UI 框架与语言 | **React 19 + TypeScript（`strict: true`） + Vite** | 组件生态成熟，与 React Flow、`xterm.js` 及 TS 契约类型无缝衔接 | PROPOSED |
| Design Tokens 消费 | **编译期脚本读取 `libravion-design-tokens-v0.2.json` → 生成 CSS Custom Properties + CSS Modules** | 单一事实源驱动 `data-theme="dark" | "light"` 与 `prefers-reduced-motion`；CI 静态检查禁止业务样式硬编码十六进制色值，守住不变量 #01（品牌紫 `#5F4CE6 / #7460F5` 仅限 `A-02`、Coordinator 标识与交接边） | PROPOSED |
| 统一共享状态层 | **Zustand（单一 Store + 不可变 Slice） + TanStack Query（仅用于只读外部异步投影）** | 对应 v0.2 六类共享数据底座：`Sessions & Presets`、`Universal Projects`、`Attached Resources`、`Tasks & Deliverables`、`Agents / Models / Accounts / Runtimes / Roles`、`Decisions & Audit Logs`。`Workspace`（Pages A–F）与 `Control Center`（Pages 01–11）直接订阅同一 Store，禁止双份状态 | PROPOSED |
| 双态无损保活（`Ctrl+Shift+M`） | **AppShell 持久会话注册表 + 终端实例缓冲池** | 切换 `Workspace ↔ Control Center` 时仅切换顶层视图壳层，已打开的会话标签元数据保存在全局 Store，运行中的 PTY 句柄由 Rust Host 持有、前端通过缓冲流瞬时重附着，保证标签与终端不丢态（不变量 #12） | PROPOSED / UNVERIFIED |
| 嵌入式终端 | **`xterm.js`（Canvas/WebGL 渲染 + Fit/Search 插件） + Rust ConPTY 桥** | 支持 Windows 原生 ANSI 渲染与浅色主题下默认 `#080C15` 深底高对比（可配置）；组件层禁止渲染 macOS 三色圆点，强制在终端顶栏展示 `ExecutionLocation` 语义芯片以贯彻 `CLI ≠ Local`（不变量 #11、#15） | PROPOSED / UNVERIFIED |
| 拓扑可视化（Constellation） | **`@xyflow/react`（React Flow） + `elkjs` 自动分层布局** | 覆盖 v0.2 的 3 模式拓扑与手动 `Codex → Antigravity` Failover 演练；数据结构强制每条动态边绑定非空 `event_id`（`EVT-*`，不变量 #11）。`>200` 节点 DAG 分层折叠维持 R&D Spike，不在 P0 过度设计 | PROPOSED / UNVERIFIED |
| 图标与品牌资产 | **内联封装 Brand Asset Kit v1.0 原始 SVG + 统一 `1.5px` 抽象几何图标集** | 严格复用 `A-02 Interlock` 原始 SVG（零渐变、零外发光、零拉伸，不变量 #11） | PROPOSED |

---

## 3. 确定性控制层、本地存储与原子状态策略

### 3.1 本地持久化方案对比

| 候选 | 原子性与崩溃恢复 | 查询与多项目索引 | 运维与费用 | 结论 |
| --- | --- | --- | --- | --- |
| **SQLite（WAL + `STRICT` 表 + 单写入者串行事务队列）** | 单机 ACID 事务，`BEGIN IMMEDIATE` 避免写锁竞态；可精确落地 `WF5-CORE-G0-003-A FIX05` 的证据持久化与异常未决保护模式 | 支持跨项目、跨会话、跨事件与 `Global Ownership Key` 唯一约束索引 | 零常驻服务、零额外费用、单文件可校验备份 | **推荐首选（PROPOSED）** |
| 纯 JSONL 追加文件 | 追加简单，但跨表一致性、唯一索引与复杂条件更新需手写锁和重放恢复 | 检索与筛选随历史增长退化 | 零费用 | 仅用于不可变证据导出/快照，不作为主状态存储 |
| 外部数据库（PostgreSQL / Cloudflare D1 / Redis） | 跨主机分布式原子能力强 | 强 | 引入常驻服务/云账户/潜在计费，违背 `DB-00-R01` 首版约束 | **暂缓（DEFERRED）**，仅当真实跨机并发证据证明单机 + GitHub 原生不足且获 R3 批准后再评估 |

### 3.2 三层存储职责切分（对齐 `WF5-INV-003`、`WF5-INV-017`）

1. **本地关系状态与 Execution Journal（SQLite WAL，`D:\Libravion\db\libravion.sqlite`）**：
   - 使用唯一约束锁定单机 `Global Ownership Key (project_id, logical_task_id)` 活动占用与单项目 Coordinator `Mutex = 1`。
   - 继承 `WF5-CORE-G0-003-A FIX05`（固定快照 `57e070c`）的异常安全教训：外部观察取得后至 SQLite 提交确认前的任意异常，必须将 `(grant, observation)` 原子转入内存/持久化未决集合（`unconfirmed_evidence`），在未完成对账处置前禁止释放所有权。
   - 继承 `WF5-BR-B2-INTEGRATION-FIX02`（固定快照 `b8dbdf2`）的释放一致性教训：释放见证（Release Witness）在最终提交前须复核 Journal、Runtime、Core 与授权版本号是否变化，防止旧快照清除反证。
2. **内容寻址证据库（`D:\Libravion\evidence\`）**：
   - 保存 DB-02 UTF-8 JSON 证据、脱敏事件流、Schema 差集与 `SHA256SUMS` 清单；所有写入先落临时文件校验 SHA-256 后原子重命名。
3. **GitHub 正式工程事实源（GitHub-first）**：
   - 工程项目的正式任务入口、固定输入 SHA、候选分支、独立复核记录与 Human 验收决定以 GitHub 为准。
   - **明确未验证边界（`WF5-INV-017`）**：本地 SQLite 只保证**单宿主内**的事务原子性；跨主机/云端多节点对同一 GitHub 任务的全局原子认领仍属 `UNVERIFIED`（`E04-C` 维持 `DEFERRED`），在完成 G0-003 真实跨平台原子性验证前，无人值守跨节点自动接单继续阻断。

---

## 4. 协议契约、Adapter 集成与跨 Agent 协作栈

### 4.1 契约单一事实源（Contract-First）

- 采用 **JSON Schema（Draft 2020-12）** 作为共享契约、能力清单、事件信封与 DB-02 证据的权威定义（位于 `packages/contracts/schemas/`），直接承接 `experiments/wf5-bridge-b2/interfaces/*.schema.json` 的演进经验。
- 编译期由 Schema 自动生成 TypeScript 类型（与 Rust 窄结构体），运行期在所有 IPC 与 Adapter 边界通过 `Ajv` 执行严格校验；遇到未知协议版本或字段漂移时按 `fail-closed` 拒绝启动并记录证据。

### 4.2 候选 Provider Adapter 接入策略

所有节点统一实现 [WF5 共享契约](../v5/shared-contract.md#adapter-逻辑接口) 的 11 项逻辑接口与四维能力清单（`Support × Evidence × Availability × Admission`），UI 严禁硬编码厂商清单或伪造未支持能力：

| 候选节点 | 候选接入路线（PROPOSED） | 既有静态证据基础 | 当前约束与未验证项（UNVERIFIED） |
| --- | --- | --- | --- |
| **Codex**（首选协调者 / 执行者） | 首选 `codex app-server`（stdio JSON-RPC）；后备 `codex exec --json`；原生云 `codex exec --cloud --json` / `--cloud resume`；启动时执行 `generate-json-schema` 版本漂移比对 | [LIBRAVION-ARCH-001-R01](../research/codex/CODEX-ADAPTER-PROPOSAL.md)（E0/E1 + 零推理 E2，基线 `0.175.0`） | App Server 存在官方成熟度表述分歧；`-c`/`--config` 已弃用；云端无公开查询/回调 API；P0–P4 实测计划未执行；认证路线受分发许可决策 `D-TS-02` 约束 |
| **DeepSeek Harness (DSH)**（同级执行者） | 优先研究 **DSH Full SDK**（单 Runtime 并发上限 = 1）；**OpenCode** 作为第一替代候选 | [双轨协作](../v5/tracks.md) B1-E01 / B1-R07、B2 Integration FIX02（Mock） | `P1-DSH-APPROVAL` OPEN、`DSH Engineering Write / E05-D` BLOCKED、`WF5-BR-R09` OPEN；固定版缺独立 Session Cancel RPC |
| **Antigravity**（备用协调者 / 独立云端节点） | 独立 Adapter 槽位；优先沿用原生云端/会话入口与 GitHub 固定 SHA 交接 | V4 DB-04-01 限定证据（非协议级全量调研） | 需另建同等级 `ARCH-001-R02` 接入研究，核查原生会话、取消、停止证据与额度接口；当前标为 `UNVERIFIED` |
| **Grok Build**（原 Cursor，云端工程节点） | 独立 Adapter 槽位；核验 `@Build` 与 Cloud Agents API、GitHub App 权限及防隐式 PR 策略后接入 | V4 GB-R01/R02 限定研究（[HANDOFF.md](../../HANDOFF.md#网络与-cursor-迁移)） | 2026-11-30 品牌并入 Grok Build 后的实际套餐、端点、取消与隐式建 PR 副作用均 `UNVERIFIED` |
| **MiniMax**（同级执行者） | 独立 Adapter 槽位；结构化对话 / 公开余额 API（如官方提供且经实测） | 无本仓完整静态/运行调研 | 协议能力、会话中途切换模型能力与真实额度 API 均为 `UNVERIFIED` |
| **ChatGPT**（按需外部顾问） | 仅以 `External Session` 接入（只读关联 + 脱敏上下文导出 + 摘录回填） | v0.2 规范不变量 #07 与 [风险登记](../v5/risks.md) | 严禁进入必经审批状态机；与 Codex 可能共享账户/平台故障域（不可默认视为独立冗余） |

### 4.3 跨 Agent 协作桥接

- **Libravion 嵌入式 MCP Server（首选协作通道）**：由于 `codex mcp-server` 已于 2026-09-05 移除，Codex 仅支持作为 MCP 客户端调用外部工具（[CODEX-ADAPTER-PROPOSAL.md §10](../research/codex/CODEX-ADAPTER-PROPOSAL.md#10-跨-agent-协作接入点)）。Libravion Core Sidecar 内置本地受控 MCP Server（stdio / 经鉴权回环），仅暴露经 Policy Guard 放行的受控工具（如只读上下文检索、提交结构化回执、发起待审子任务提案），由 Libravion 统一路由至其他 Agent，禁止 Agent 之间绕过治理私自互调。
- **ACP（Agent Client Protocol）定位**：Codex 未发现官方 ACP 支持（`CUSTOM`）；ACP 保留为 Libravion 内部 Adapter 抽象与未来支持 ACP 厂商的对齐参考，不作为 Codex 的强制前置。

---

## 5. 安全、凭据隔离与 Windows 11 宿主现实约束

1. **零明文凭据（不变量 #10、`WF5-INV-014`）**：
   - Libravion 禁止读取或复制厂商私有凭据文件（如 Codex `auth.json`），禁止把 PAT、API Key、OAuth Token 写入 SQLite、日志、Evidence JSON 或 Git 提交。
   - 本地必要令牌（如 GitHub OAuth Device Flow 或 SIWC 访问令牌）仅通过 Rust Host 写入 **Windows Credential Manager（DPAPI 加密）**，数据库仅保存凭据句柄引用；运行时按需通过环境变量最小范围注入目标子进程。
   - **强制脱敏管道（`RedactionPipeline`）**：所有日志、`Activity & Logs` 视图、外部顾问导出预览和 DB-02 产物落盘前必须经过统一脱敏层，屏蔽令牌、邮箱、`userId` 及匹配凭据特征的字符串为 `[REDACTED]`。
2. **进程树停止核验（`verify_stop`、`WF5-INV-008`）**：
   - Rust Host 为每个本地执行的 Agent 子进程创建独立 **Windows Job Object**（配置 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`），在 `Stop Local` 或取消操作时执行 Job 级终止 + OS 进程快照复核 + 退出码采集，产出带覆盖范围与时间戳的停止证据。
   - 对无法纳入本地 Job Object 的远端/云端运行或已脱离的子进程，严禁依据单次中断请求或主进程退出推导 `STOP_CONFIRMED`，必须维持 `STOP_UNKNOWN` 并保留所有权占用。
3. **当前 Windows 11 宿主限制（`WF5-BR-R09` OPEN）**：
   - 既有盘点记录本机为 **Windows 11 Home 21H2（Build 22000）**，该版本已于 2023-10-10 结束安全更新支持（[风险登记](../v5/risks.md)），且低于 Codex 官方 MXC 沙箱要求的 Windows 11 24H2（Build 26100.9278+，只能回退至需管理员权限的旧版沙箱，见 [CODEX-ADAPTER-PROPOSAL.md §11](../research/codex/CODEX-ADAPTER-PROPOSAL.md#11-当前不可实现或官方不支持的能力)）。
   - **阶段区分**：P0 阶段的纯文档、UI 壳层与显式 Mock 开发及隔离临时目录只读测试可在现有环境推进；**G2 真实本地工程写入安全准入**必须以升级至受支持的 Windows 11 24H2+ 或切换至合规隔离宿主为硬前提（见决策 `D-TS-03`）。

---

## 6. 候选 Monorepo 目录结构与确定性 CI 规划

本节为未来获准启动代码脚手架时的目标仓库布局（**PROPOSED，本轮不创建源码目录或工作流文件**）：

```text
Libravion/
├─ apps/
│  └─ desktop/                  # Tauri v2 (src-tauri/ Rust Host + src/ React 19 UI)
├─ packages/
│  ├─ contracts/                # JSON Schema 2020-12 权威契约 + 生成的 TS/Rust 类型
│  ├─ design-tokens/            # 消费 v0.2 JSON Token → CSS 变量 + 漂移检测脚本
│  ├─ core-engine/              # 确定性控制层 (BP-005..009: SQLite WAL / Ownership / Journal / Policy / EventBus)
│  ├─ adapters/                 # Provider Adapters (BP-004: codex / dsh / mock / external-session)
│  ├─ mcp-bridge/               # Libravion 受控本地 MCP Server
│  └─ evidence/                 # DB-02 UTF-8 JSON 生成、脱敏管道与 SHA-256 校验器
├─ tools/
│  └─ verify/                   # 本地与 CI 复用的确定性核验脚本
├─ docs/                        # 治理、架构蓝图、设计索引、研究报告与历史归档
└─ .github/
   ├─ ISSUE_TEMPLATE/
   └─ workflows/                # [待授权新增] schema/token/typecheck/invariants/evidence 确定性检查
```

规划的 `.github/workflows/` 确定性门禁（仅在对应代码落地且获 R2 授权后启用）：
- `docs-and-links`：Markdown 链接、锚点与脱敏扫描。
- `contracts-and-tokens`：JSON Schema 校验、`design-tokens` 与 v0.2 权威 JSON 字节/漂移比对、禁用硬编码品牌色检查。
- `core-invariants`：单机原子认领、Intent 持久化、释放一致性、迟到事件保护与 `Unknown` 降级回归套件（覆盖 `WF5-INV-001`–`018` 的可测子集）。
- `desktop-build-check`：TypeScript `tsc --noEmit`、Rust `cargo check` 与 UI 自检测试。

---

## 7. 待 Human 拍板的选型决策清单

在启动 P0 代码脚手架或真实环境集成前，需 Human 对以下决策明确拍板：

| 决策 ID | 议题 | 选项与影响 | 当前建议 |
| --- | --- | --- | --- |
| **`D-TS-01`** | 桌面壳层路线 | **A**：Tauri v2（Rust Host）+ TS Sidecar（更轻量、Win32 原生能力稳固，需双语言工具链）<br>**B**：Electron + TS 全栈（单语言起步快，内存/包体更大、Win32 原生插件维护重） | **建议 A**（兼顾 Windows 11 轻量壳层与 Job Object/ConPTY/DPAPI 可靠性） |
| **`D-TS-02`** | Libravion 分发与许可模式 | **个人本机自用 / 开源项目 / 商业或托管服务**。直接决定 Codex 认证合规边界（App Server 内置登录禁用于商业/托管服务；SIWC 套餐共享首批面向开源与本机个人项目，商业/托管须进等候名单；见 [CODEX-ADAPTER-RESEARCH.md §6](../research/codex/CODEX-ADAPTER-RESEARCH.md#6-策略与资格边界)） | **建议先明确定位为「个人本机优先 / 开源演进」**，待对外分发前再走 R3 商业合规评估 |
| **`D-TS-03`** | `WF5-BR-R09` 宿主安全基线 | 方案 1：将本机 Windows 11 21H2（Build 22000）升级至受支持的 24H2+（同时解锁 Codex MXC 沙箱）<br>方案 2：本机仅做 P0 UI/Mock 与只读研究，G2 真实执行迁至合规隔离宿主 | **P0 可先在本机推进；G2 前必须二选一落地** |
| **`D-TS-04`** | v0.2 UI/UX 开放决策确认 | v0.2 Unified Spec §12 列出的 8 项交互细节（`40px` 合并顶栏、Control Center 左栏 4 组顺序、表格默认密度 `40px`/`34px`、`Unverified` 是否允许二次确认例外放行、`Constellation` P0 模拟形态、Light 主题终端深底设置、运行中标签关闭默认行为、独立会话保留/自动归档策略） | 建议在 P0 编码任务建 Issue 时一次性勾选默认值并锁定 |
