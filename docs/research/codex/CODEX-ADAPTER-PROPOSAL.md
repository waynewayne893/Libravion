# CODEX-ADAPTER-PROPOSAL · Libravion 候选 Codex Adapter 架构

> LIBRAVION-ARCH-001-R01 · RESEARCH ONLY · 查询日期 2026-12-12 · 状态 READY FOR HUMAN REVIEW
> 本文件是**候选架构**，不冻结任何接口契约。所有方法名、状态名与映射都是候选值，待 [实测计划](CODEX-FEASIBILITY-TEST-PLAN.md) 取得证据后另行审查。证据编号见 [技术调查 §2](CODEX-ADAPTER-RESEARCH.md#2-证据来源登记)，逐项能力见 [能力矩阵](CODEX-CAPABILITY-MATRIX.md)。

## 0. 定位与约束来源

| 来源 | 对本架构的约束 |
| --- | --- |
| [Master Blueprint](../../architecture/master-blueprint.md) BP-004 | 按实际能力调用 Provider 的原生运行方式，为不同 Agent 统一描述能力、授权、执行位置和证据 |
| [共享契约](../../v5/shared-contract.md) `0.3.0-draft` | Adapter 逻辑接口；能力四维；Execution、Stop Observation、Ownership 分离；缺可靠来源的额度保持 UNKNOWN |
| [冻结选型](https://github.com/waynewayne893/Libravion/blob/ed637c00109c206803b13dba512c190bf22c820f/README.md#技术选型决策--db-00-r01--r05) DB-00-R01 | Native Integration First、Minimal Custom Development；ACP 保留为适配标准；Codex Action 保留为独立 API 认证路线 |
| [风险登记](../../v5/risks.md) | Auto Review 不能充当 Human 授权；原生入口可能隐式创建 PR；ChatGPT 与 Codex 共享故障域 |
| v0.2 统一设计规范 | `CLI ≠ Local` 正交矩阵；接续六态；三种终止语义；额度渲染 `Unknown/Unavailable`；零明文凭据 |
| 本任务边界 | 只评估接口可行性，不设计或实现调度器，不冻结接口 |

## 1. 路线选择

| 顺位 | 路线 | 覆盖的交互方式 × 执行位置 | 依据 | 主要代价 |
| --- | --- | --- | --- | --- |
| 首选 | Codex App Server（stdio） | Structured Chat × Local；External Session × Local 的观测 | 官方文档把它定位为富客户端集成接口；稳定面覆盖全部线程与回合操作；是唯一同时支持审批、额度读取、外部结果注入的官方路线 | 命令级 experimental；须锁定版本并在启动时比对接口定义；多进程、多连接行为未实测 |
| 后备 | `codex exec --json` | Structured Chat × Local（不需要人工审批的任务） | 事件与退出码确定；实现最薄；TypeScript SDK 即其包装 | 无审批交互、无额度接口、无运行中追加指令；会话结束即进程退出 |
| 原生云 | `codex exec --cloud --json`、`--cloud resume <UUID>` | Structured Chat × Native Cloud（受限） | 唯一的官方程序化云端入口；文档陈述任务在本机关机后继续 | 无查询与回调；无结构化输出；审批须转到交互式客户端；源码称内部预览 |
| 终端 | 交互式 CLI 嵌入 Libravion 终端 | Terminal × Local | 人工交互与审批的现成界面 | 只能经 AS 旁路观测 |
| 条件启用 | Sign in with ChatGPT | 云端模型推理 | 官方的第三方授权路径 | 应用资格未定；预览限制；无额度接口 |
| 条件启用 | API Key | Structured Chat × Local（CI 与自动化） | 独立计费，文档推荐的 CI 认证方式 | 不含云端能力；产生 API 费用 |
| 不采用 | 把 Codex 当 MCP 服务端；逆向私有后端；已移除的 `codex cloud`、`codex apply` | 无 | 已移除，或非公开接口 | 无 |

SDK 不单列为路线。TypeScript SDK 是后备路线的语言绑定，Python SDK 是首选路线的语言绑定，选择取决于 Libravion 的实现语言，目前未定。

**选择首选路线的依据**：研究问题 A、B 的全部子项中，只有 App Server 能在同一接口内完成会话发现、历史读取、审批请求、流式事件、回合结束与失败的区分、额度读取。后备路线只覆盖其中一半。两者的差距集中在 B4、C7、B7、B10 四项（矩阵）。

**首选路线的风险**：成熟度表述不一致（技术调查 §7-2）；`-c`、`--config` 已弃用而部分官方示例仍在使用（§7-3）。缓解见 §13。

## 2. 候选组件视图

```
Libravion Session Manager / Dispatcher（不在本任务范围）
   │ 候选逻辑接口（共享契约）：capabilities · health · quota · start · status
   │ cancel · checkpoint · resume · receipt · reconcile · verify_stop
   ▼
Codex Adapter（每个账户上下文一个实例）
├─ VersionProbe         启动时：codex --version · features list · generate-json-schema 比对
├─ AppServerTransport   首选：stdio ──► codex app-server（每个账户上下文一个进程）
├─ ExecTransport        后备：子进程 ──► codex exec --json [resume <ID>]
├─ CloudTransport       原生云：子进程 ──► codex exec --cloud --json / --cloud resume <UUID>
├─ TerminalObserver     终端：只读 ──► thread/list · thread/read（不接管 TUI）
└─ EvidenceWriter       DB-02 证据，脱敏后落盘
```

各 Transport 只与官方二进制交互。Adapter 不读取 `auth.json`，不接触任何令牌，不直接解析 rollout 文件。

## 3. 与 Libravion 概念的映射

### 3.1 五实体解耦

| 实体 | 候选来源 |
| --- | --- |
| Agent | 固定为 Codex，附 `cliVersion` |
| Model | `Thread.model`、推理强度；可选值来自 `model/list` |
| Account | `account/read` 的 `authMode`、`planType`、`userId`。邮箱不写入日志与回执 |
| Runtime | 本机进程、WSL、远程 App Server、云端环境。线程字段 `environments` |
| Role | 协调者或执行者由 Libravion 配置，不由 Codex 推断 |

### 3.2 `CLI ≠ Local` 矩阵

| 交互方式 | Local | Native Cloud | Remote Runtime | External Hosted |
| --- | --- | --- | --- | --- |
| Structured Chat | 首选、后备路线 | `codex exec --cloud`，受限 | `codex exec --remote` 连接远程 App Server，未验证 | 无官方支持 |
| Terminal | 嵌入终端运行 `codex` | 无。官方客户端的网页与桌面端 | SSH 主机上的 `codex`，经桌面应用配置，非程序化 | 无 |
| External Session | 其他官方客户端或 Orca 创建的本地线程，只读观测或接续（矩阵 A8、A9 待测） | 官方客户端创建的云端线程，经 `--cloud resume` 接续（A10） | ? | ? |

### 3.3 接续六态

| Libravion 状态 | 候选判定依据 | 状态 |
| --- | --- | --- |
| 可恢复执行 | `thread/read` 返回 `notLoaded` 或 `idle`，且 `thread/resume` 成功 | 候选 |
| 可继续对话 | 线程 `active`，经 `turn/steer` 追加；或实验面的队列方法 | 候选 |
| 仅读历史 | `thread/resume` 因提供方不匹配或策略冲突被拒，`thread/read` 仍成功 | 候选 |
| 不支持接续 | 云端线程等待审批而 CLI 入口报错；`ephemeral` 线程；线程 `systemError` | 候选 |
| 外部打开 | 线程由其他客户端加载，且 `canAcceptDirectInput` 为 false。字段存在，语义未验证 | 候选，待测 A15 |
| 已归档 | `thread/list` 返回 `archived: true` | 候选 |

### 3.4 终止语义

| Libravion 动作 | 候选映射 | 对契约维度的影响 |
| --- | --- | --- |
| 关闭标签 | `thread/unsubscribe`。若为最后一个订阅者，服务端在空闲宽限后卸载线程并发出 `thread/closed`。线程与存储保留 | 不产生停止证据 |
| 停止本地 | `turn/interrupt`，随后终止 App Server 进程并核验进程树 | `CANCEL_REQUESTED` 之后需要进程级证据才能记 `STOP_CONFIRMED` |
| 取消云端任务 | 对云端连接发送 `turn/interrupt`，即 exec 的 Ctrl+C 路径。之后须另起回合核验任务确已停止 | 核验前保持 `STOP_UNKNOWN`，保留占用 |

三种动作都不等于删除会话。删除是独立的 `thread/delete`，属不可逆操作，须单独授权。

### 3.5 身份映射

| 契约字段 | 候选来源 | 备注 |
| --- | --- | --- |
| `runtime_id` | `CODEX_HOME` 路径、主机标识、进程 PID | |
| `session_id` | Thread ID | UUID 形态 |
| `execution_instance_id` | App Server 进程实例加连接 | |
| `run_id` | Turn ID | 云端任务的 Turn ID 只能在附着事件流时取得 |
| `dispatch_id` | `turn/start` 的 `clientUserMessageId` | 字段存在（E1 L05）；是否被服务端用作幂等键未验证。源码在提交结果不确定时提示按线程 ID 与消息 ID 核对后再重试 |

## 4. 候选能力清单

Support 与 Evidence 取 [矩阵 §8](CODEX-CAPABILITY-MATRIX.md#8-与能力四维的对应)。Availability 一律 UNKNOWN，Admission 一律 PENDING。任何能力的 Admission 改变都须有 [实测计划](CODEX-FEASIBILITY-TEST-PLAN.md) 的运行证据与 Human 批准。

## 5. Adapter 逻辑接口逐项可行性

| 操作 | 候选原生映射 | 缺口 |
| --- | --- | --- |
| `capabilities()` | `codex --version`、`features list`、`initialize` 响应、`model/list`、`configRequirements/read` | 能力随版本变化，须每次启动探测 |
| `health()` | 进程存活、`initialize` 握手、`thread/loaded/list` | 无专门的健康方法。`server/diagnostics` 在实验面 |
| `quota()` | `account/rateLimits/read`、`account/usage/read`、`ordinaryUsageAllowed` | 仅 ChatGPT 登录。SIWC 与 API Key 路线应返回 UNSUPPORTED |
| `start(task)` | `thread/start` 加 `turn/start`；云端为 `codex exec --cloud` | 云端没有进程内方法。启动响应丢失时按 `clientUserMessageId` 对账，语义待验证 |
| `status(run_id)` | `thread/read`、`thread/turns/list` | 云端只能附着读取事件流 |
| `cancel(run_id)` | `turn/interrupt`；对 exec 子进程发送信号 | 请求受理与停止证据分别记录 |
| `checkpoint(run_id)` | `thread/read` 全量历史、线程 `path` 字段（标注 UNSTABLE）、GitHub SHA | 线程存储不是稳定接口。工程检查点应以 GitHub SHA 为准 |
| `resume(task, checkpoint)` | `thread/resume`、`thread/fork`；云端 `--cloud resume` | 提供方不匹配即拒绝。跨机器接续需要同一 `CODEX_HOME` 内容，未验证 |
| `receipt(run_id)` | `turn/completed`、`thread/tokenUsage/updated`、线程 Git 元数据 | 有 token 用量字段，无计费金额 |
| `reconcile(dispatch_id)` | 按 `clientUserMessageId` 在 `thread/turns/list` 中查找 | 语义未验证。查无结果记 UNKNOWN，不得补投 |
| `verify_stop(execution_instance_id)` | 进程退出码、`thread/loaded/list`、后台终端清单（实验面）；云端以新回合核验 | 子 Agent 与后台进程的覆盖范围未验证 |

## 6. 事件与回执

| Codex 信号 | 候选映射 | 说明 |
| --- | --- | --- |
| `turn/started` | Execution `RUNNING` | |
| `turn/completed`，状态 `completed` | Execution `SUCCEEDED`，Codex 自报 | 不改变 review 与 acceptance |
| `turn/completed`，状态 `interrupted` | Execution `CANCELLED` | 停止证据另行核验 |
| `turn/completed`，状态 `failed` | Execution `FAILED`，附 `CodexErrorInfo` | |
| `error`，`willRetry: true` | 不改变状态 | 记入证据 |
| `thread/status/changed` | 会话状态，不等于任务状态 | |
| `thread/closed` | 会话结束，不等于回合结束或失败 | |
| 服务端审批请求 | 等待 Human | 任务进入 `blocked` 直至决定 |
| `warning`、`configWarning`、`deprecationNotice` | 仅记证据 | |

Codex 的全部自报状态都是 Agent Reported。`verificationStatus` 只能来自 GitHub 固定 SHA、Actions 结果与独立复核（DB-02）。

## 7. 审批与 Human 授权

- 只有 `approvalsReviewer` 为 `user` 且由 Human 作出的决定才记为 Human 授权。`auto_review`、`guardian_subagent`、`--approve-for-me` 是厂商侧自动审查，不得用来满足 Human 授权门禁。
- Adapter 不预设 `acceptForSession`，默认逐次请求。
- 云端线程的审批无法在 CLI 入口处理。出现该情形时任务记 `blocked`，交 Human 在官方客户端处理。
- 未通过信任审查的钩子不会运行。Adapter 不绕过信任审查。

## 8. 额度显示

| 情形 | 渲染 |
| --- | --- |
| `account/rateLimits/read` 成功且 `ordinaryUsageAllowed` 非空 | 显示 `usedPercent`、窗口时长、`resetsAt` 原值与观测时间 |
| 方法报错、`ordinaryUsageAllowed` 为空、观测超过设定时限 | `Unknown` |
| API Key 路线、SIWC 路线、Codex Cloud | `Unavailable`，附原因 |

`resetsAt` 只原样展示，不用于推断恢复。SIWC 的 429 错误码只作为事件记录，不映射为额度数值。

## 9. 凭据与隔离

- 登录只经官方流程：使用已保存的登录，或 `account/login/start` 发起的浏览器、设备码流程。Adapter 不接触令牌。
- 日志脱敏范围：邮箱、`userId`、任何 `chatgptAuthTokens` 内容。
- SIWC 令牌由 Libravion 自己的 OAuth 流程取得，必须存入操作系统凭据库，只以环境变量传给 App Server 子进程，与 S15 的做法一致。
- 每个账户上下文使用独立的 `CODEX_HOME`，避免跨账户历史泄露。可行性待测 A9。
- 派发到 Codex Cloud 前检查 Task Data Policy 的 `remote_processing_allowed` 与 `allowed_providers`。云端执行会把仓库内容送到 OpenAI 托管的虚拟机。

## 10. 跨 Agent 协作接入点

| 方向 | 机制 | 状态 |
| --- | --- | --- |
| Libravion 向 Codex 派发 | 首选、后备、原生云三条路线 | 见 §1 |
| Codex 调用 Libravion，再由 Libravion 转交其他 Agent | Libravion 作为 MCP 服务端向 Codex 暴露工具，按工具设置审批模式；或实验面的动态工具；或 Hooks 拦截 | 机制可行（E0、E1）。Libravion 侧的 MCP 服务端属后续开发，不在本任务范围 |
| 其他 Agent 直接调用 Codex | 无官方机制。只能经 Libravion 转调 | 不可实现 |
| 结构化结果回传 | `outputSchema`；动态工具响应的 `structuredContent`；MCP 工具结果 | `outputSchema` 在稳定面，动态工具在实验面 |
| 事件回执 | App Server 通知；Hooks；`notify`；exec 事件与退出码 | 见 §6 |
| GitHub 衔接 | 本地：Libravion 以固定 SHA 准备工作区，候选 SHA 由 Libravion 记录。云端：已连接仓库，线程内 diff 为交付物，PR 由用户或集成创建（待测 D7）。CI：GitHub Action | |

本任务只确认机制存在。调度器、路由与回执聚合不在本任务范围。

## 11. 当前不可实现或官方不支持的能力

| 能力 | 原因 | 证据 |
| --- | --- | --- |
| 把 Codex 作为 MCP 服务端供其他 Agent 调用 | `codex mcp-server` 已于 2026-09-05 移除 | E0 O08 |
| 云端任务的结构化查询、列表与出站回调 | 未发现公开接口。协议无 Cloud 方法，云端连接走私有传输 | E0 O03、O38；E1 L05、C08 |
| 在 `codex exec` 内处理审批 | exec 自动拒绝审批请求，含云端线程 | E1 C03、C04 |
| 云端任务的结构化输出、分叉、审查 | `--cloud` 明确拒绝 | E1 C05 |
| 本地会话直接交接云端 | 文档明确不支持 | E0 O12 |
| SIWC 或 API Key 路线上的额度读取 | 无接口 | E0 S11、S12、O01 |
| SIWC 路线上的托管工具与部分请求字段 | 预览限制 | E0 S10 |
| 经 ACP 直接接入 Codex | 未发现官方支持。只能由 Libravion 自行在 App Server 之上做映射，属 CUSTOM | E0 O38；E1 C13 |
| Windows 上使用 MXC 沙箱 | 本机 build 22000 低于要求的 24H2 | E0 O24；E2 L08 |
| 商业或托管服务中使用 App Server 内置登录 | 策略不允许 | E0 O01 |

## 12. 风险与未决问题

| 编号 | 风险或问题 | 关联 |
| --- | --- | --- |
| R1 | App Server 成熟度表述不一致。若 OpenAI 收紧对 experimental 的支持承诺，首选路线需整体退到后备路线 | 技术调查 §7-2 |
| R2 | `-c`、`--config` 弃用会连带影响 SIWC 自定义提供方与 TS SDK 的示例用法 | §7-3 |
| R3 | Codex Cloud 的 CLI 入口被源码称为内部预览，接口与行为可能变化 | §7-4 |
| R4 | Libravion 的分发与许可模式未定，决定认证路线（技术调查 §6） | Human 决策 |
| R5 | ChatGPT 与 Codex 共享账户与平台，故障域可能相关。同时依赖两者不构成冗余 | P05 |
| R6 | 云端任务可能隐式创建 PR 或分支 | P05；待测 D7 |
| R7 | 本机沙箱只能走旧版回退，需要管理员权限，隔离强度低于 MXC | E0 O24 |
| R8 | 多 Agent 功能标志处于切换期，子 Agent 行为可能随版本变化 | §7-10 |
| R9 | Orca 使用独立 `CODEX_HOME`，其会话默认不可见 | 线索，未验证 |
| R10 | 任务记录未在 GitHub 找到，输入 SHA 未经任务记录核对 | 技术调查 §0 |

## 13. 版本耦合与升级策略

- Adapter 启动时运行 `generate-json-schema`，与本任务取得的 0.175.0 清单比对。方法缺失或字段变化时拒绝启用受影响的能力，而不是静默降级。
- 默认只使用稳定 API 面。实验面的方法逐项列出、逐项开启，并在能力清单中标注。
- 不依赖 `transcript_path`，不直接解析 rollout 文件，不依赖已弃用的 `-c`、`--config`。SIWC 自定义提供方的配置改用何种方式传入，待实测确认。
- 每次升级 Codex 版本都作为一次独立的 Attempt，重新生成证据。
