# ORCA-REUSE-MATRIX · 模块可移植性与复用分类矩阵

> LIBRAVION-REUSE-001 · R06 · 阶段 RESEARCH ONLY
> 固定源码：`stablyai/orca@793dd75aa78902f328be633ec0dff17550b74cb3`（tag `v1.4.308`）
> 配套：[许可证与依赖](ORCA-LICENSE-DEPENDENCY-REVIEW.md) · [架构地图](ORCA-ARCHITECTURE-MAP.md) · [集成建议](LIBRAVION-INTEGRATION-PROPOSAL.md)

## 0. 分类定义与本轮边界

### 0.1 分类定义（任务书第 9 节原文口径）

| 分类 | 定义 |
| --- | --- |
| REUSE | 可直接复用 |
| EXTRACT | 需要从原工程抽离 |
| ADAPT | 需要适配 Libravion 契约 |
| REFERENCE | 仅参考实现原理 |
| REBUILD | 必须自主实现 |
| REJECT | 不符合架构、许可或权限要求 |

### 0.2 本轮边界（任务书第 9 节末句）

> **「本轮仅建立候选复用清单，不复制源码进入 Libravion，不引入依赖。」**

因此本文件**不含任何 Orca 源码**，只有：路径、符号、分类与理由。**Libravion 仓库本轮不新增任何依赖、不复制任何 Orca 文件。**

### 0.3 分类判据（本次研究确立的三道闸门）

一个候选模块要成为 **REUSE/EXTRACT**，必须同时通过：

1. **许可闸门**：主仓库 MIT 覆盖；传递依赖宽松；无 copyleft 传染。
2. **依赖闭包闸门**：**不引入 Orca 私有服务依赖**（见[许可证与依赖](ORCA-LICENSE-DEPENDENCY-REVIEW.md) §7）。
3. **契约闸门**：其数据模型与 WF5 共享契约**兼容或可低成本适配**（不要求 WF5 放弃既有不变量）。

任何一条不通过，降级为 ADAPT / REFERENCE / REBUILD / REJECT。

## 1. 汇总

| 分类 | 候选数 | 代表 |
| --- | --- | --- |
| **REUSE** | 4 | 能力契约、注册表校验、journal 归属规则、额度数据模型 |
| **EXTRACT** | 7 | `@orca/process-host`、ACP 传输层、Codex 传输层、会话句柄编码、ACP 协议生成流程、provider 所有权证明、拒绝回执 |
| **ADAPT** | 11 | Codex 启动参数白名单、Codex 请求处置表、DSH launch spec、dialect 抽象、取消+宽限期、探测隔离、ACP launch spec 契约、模型 id 映射层、额度失败语义、编排 DB 层、远程主机分类 |
| **REFERENCE** | 9 | 编排模型、daemon 端点所有权、provider relay、epoch 游标、VM 唤醒纪律、托管 CLI 版本管理、hook 信任的思路、Orca 的权限默认（反面）、事件去重方向 |
| **REBUILD** | 6 | 全局所有权键与原子认领、Execution Instance 模型、Engineering Checkpoint、Dispatch 对账、外部审批授权链、Provider-independent 模型目录 |
| **REJECT** | 6 | Codex hook 信任账本、Orca 账号/凭据体系、Orca Cloud / connectors / bots、品牌与 UI 资产、编排 UI 面板、厂商原生托管（NOT FOUND） |

## 2. 逐模块矩阵

### 2.1 底层运行时（Runtime）

| # | 候选模块 | 固定源码路径 | 关键符号 | 分类 | 依赖 / 平台 / UI 耦合 | 理由 | 后续验证方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R-01 | 进程宿主（spawn/终止/树清理/输出限流） | `src/packages/process-host/src/` | `spawnProcess`、`processTreeTermination`、`windowsTreeKill`、`posixGroupTermination`、`cancelProcessAcquisition`、`closeProcessRegistry`、`boundedOutputSink`、`retryableProcessExitProof` | **EXTRACT** | 直接依赖：无第三方；平台：Windows/posix 双分支；UI 耦合：无 | 独立内部包（`private: true`），仅依赖 Node 标准库；MIT 覆盖；无 Orca 私有服务依赖。**这是唯一一个「抽离后完全独立可用」的大块。** | 在 Libravion 建独立包，跑 Orca 的 `windows-tree-kill.test.ts` / `posix-group-termination.ts` 等价用例；Windows CI 上验证树终止 |
| R-02 | Provider 生命周期语义层 | `src/main/provider-process/` | `provider-ownership-journal`、`provider-ownership-launch-proof`、`provider-bootstrap-status`、`provider-exit-output-drain`、`provider-group-orphan-guard`、`provider-fault-ownership` | **EXTRACT** | 依赖：R-01；平台：跨平台；UI 耦合：无 | 「启动证明」「退出前排空」「孤儿组防护」「故障归属」四条机制直接对应 WF5-INV-003/004/007/008 | 构造「进程已写答案后退出」「孤儿进程组」「启动超时」三类用例，验证 pending 请求结算与树终止 |
| R-03 | 进程树退出证明 | `src/main/codex/app-server/codex-app-server-connection.ts`（`processTreeUnproven`）、`src/main/pty/process-retirement/pty-exit-proof.ts` | `processTreeUnproven`、`closeResult.tree`、`ptyExitProof` | **EXTRACT** | 依赖：R-01；平台：跨平台；UI 耦合：无 | **「根退出 ≠ 树退出」是 WF5 `STOP_UNKNOWN` 的实现形态**，价值高于代码量 | 构造「根进程已退但子进程存活」的用例，断言系统输出 `STOP_UNKNOWN` 而非 `STOP_CONFIRMED` |
| R-04 | Provider Relay（跨进程存活） | `src/main/provider-relay/` | `refuseUnprovenUnroutedRun`、`providerRelayEndedTreeProof`、`providerRelayAttachRetry`、`providerRelayAckBatch` | **REFERENCE** | 依赖：daemon 协议、Orca 进程模型；UI 耦合：中 | `refuseUnprovenUnroutedRun()` 的**原则**极有价值（无法证明路由即拒绝运行），但实现依赖 Orca 的 daemon 协议与 `~/.orca` 布局 | 只借鉴原则；Libravion 需自建「执行实例 ↔ 进程」映射 |
| R-05 | 终端守护进程端点所有权 | `src/main/daemon/AGENTS.md` + `src/main/daemon/endpoint/` | `daemon-endpoint-ownership.ts`（私有名 → 独占 link → 证明已死 → 复查 → 单次 rename → 验证） | **REFERENCE** | 依赖：POSIX 文件系统语义；UI 耦合：无 | **与 WF5-INV-017「原子条件更新和旧写入者隔离」高度同构**。Orca 的 `AGENTS.md` 记录了七轮评审、二十三个同类缺陷的教训 —— 这份教训记录本身比代码更有价值 | Libravion 若要实现全局认领，应先读这份 `AGENTS.md`，再对照 WF5-INV-017 做设计评审 |
| R-06 | PTY 层 | `src/main/pty/`（含 `rust-pty-host/`） | `rustPtyHost`、`ptyDescendantTermination`、`idlePtyTeardownRefusal` | **REBUILD**（Libravion 目前不需要通用 PTY） | 平台：**强依赖**（Rust 构建 + Windows/posix/WSL 三分支）；UI 耦合：低 | 抽离成本高（需重建 Rust 工具链），且 Libravion 的核心诉求是**结构化会话**而非通用终端 | 若 Libravion 将来需要「Terminal 交互方式」（BP-003），再单独立项 |
| R-07 | 托管 CLI 版本管理 | `src/main/managed-agent-cli/`、`src/main/node-runtime/managed-runtime-latest-release.ts` | `managedAgentCli`、`managedRuntime` | **ADAPT** | 依赖：Orca 的下载与 pin 机制；UI 耦合：中 | 「按版本 pin 托管 CLI，能力随版本降级」的机制有价值，但 Orca 的 pin 策略绑定自身构建 commit | 单独研究 Orca 的 pin/publish 流程后再定 |

### 2.2 协议适配层

| # | 候选模块 | 固定源码路径 | 关键符号 | 分类 | 依赖 / 平台 / UI 耦合 | 理由 | 后续验证方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P-01 | ACP JSON-RPC 传输层 | `src/main/acp/transport/acp-json-rpc-peer.ts`、`acp-oversized-lines.ts`、`acp-write-queue.ts`、`acp-peer-limits.ts`、`acp-pending-calls.ts` | `AcpJsonRpcPeer`、`AcpWriteQueue`、`AcpPendingCalls`、`settleOversizedAcpLine` | **EXTRACT** | 依赖：Node stream + zod + Orca 错误类型（需替换）；平台：跨平台；UI 耦合：无 | 纯流处理，无 Electron/React 依赖；MIT；**无 Orca 私有服务依赖**；限额与错误码语义完备（`-32601`/`-32800`/超长行/到达上限） | 移植 Orca 的 `acp-json-rpc-peer.test.ts` 等价用例；构造超长行、突发请求洪峰、写队列溢出三类用例 |
| P-02 | ACP 协议 schema 生成与校验流程 | `config/scripts/acp/generate-protocol.mjs` + `src/main/acp/generated/acp-protocol.generated.ts` | `generate-protocol.mjs`（固定 release + 三重 sha256 + 离线/在线校验）、`ACP_PROTOCOL_VERSION` | **EXTRACT（流程必抄）** | 依赖：Node crypto + fetch；平台：跨平台；UI 耦合：无 | 生成物为 **Apache-2.0**（比 MIT 严格：须保留声明 + **标注修改** + 保留 NOTICE）。**流程本身是本轮最值得原样引入的工程实践之一** | 在 Libravion 建立同构的 `generate:*-protocol` + `verify:*-protocol` 脚本，并在 CI 中跑离线校验 |
| P-03 | ACP launch spec 契约 | `src/main/acp/launch/acp-launch-contract.ts`（432 行）、`acp-launch-registry.ts` | `AcpLaunchSpec`、`ACP_LAUNCH_SPECS`、`acpLaunchSpecFor` | **ADAPT** | 依赖：类型引用 `GlobalSettings`/`ManagedRuntime`/`AgentSessionAccountHome`（Orca 内部）；平台：跨平台；UI 耦合：中偏高 | 契约形状优秀（把「启动一个 ACP Agent」需要的全部维度显式化），但类型绑定 Orca 内部概念。**逐字段重写，不整体搬** | 先在 Libravion 侧定义 `ProviderLaunchSpec`（对齐 WF5 的 Adapter 接口），再逐字段对照 |
| P-04 | ACP 方言（dialect）抽象 | `src/main/acp/acp-dialects/acp-dialect.ts`（+ 38 个厂商文件） | `AcpDialect`、`AcpModelVariantFamilies`、`dshListedModelSelection` | **ADAPT** | 依赖：无外部；平台：跨平台；UI 耦合：低 | 「一家一个 dialect」的收敛方式正确，避免了 if-else 分支蔓延。**但 Orca 没有跨厂商统一层**（这是 Libravion 需自建的部分） | 先抽象「通用 dialect 接口」，再用 DSH + Codex 两个实例验证抽象是否足够 |
| P-05 | ACP 会话运行时 | `src/main/acp/protocol/acp-session-runtime.ts`、`acp-session-setup.ts`、`acp-session-call.ts` | `AcpSessionRuntime`、`setupAcpSession`、`callAcpSession`、`acpSessionAuthOptions` | **ADAPT** | 依赖：P-01 + zod；平台：跨平台；UI 耦合：低 | 协议交互逻辑通用；但 `answered?.(true)` 的「登录成功」语义、`readOnly` 模式等需按 Libravion 的准入语义重写 | 用 ACP 官方 fixtures 跑 new/load/resume/authenticate 四条路径 |
| P-06 | ACP 权限请求解析 | `src/main/acp/protocol/acp-permission-requests.ts` | `readAcpPermissionRequest`（严格 → 宽松两段解析）、`cancelled` | **EXTRACT** | 依赖：zod；平台：跨平台；UI 耦合：无 | 「先严格解析、失败则宽松解析并记录被丢弃的字段」是**前向兼容的标准做法**，可直接抽离 | 构造畸形参数用例，断言「必填路由字段缺失则拒绝、可选字段畸形则降级并记录」 |
| P-07 | 取消 + 宽限期 + 树证明 | `src/main/acp/turns/acp-structured-stop.ts` + P-03 的 `processTreeUnproven` | `interruptAcpTurn`、`acpStopHasWork`、`awaitAcpTurnEnd`、`windDownAcpTurn` | **ADAPT** | 依赖：P-01、P-03；平台：跨平台；UI 耦合：低 | **直接对应 WF5 `CANCEL_REQUESTED ≠ STOP_CONFIRMED`**。但需重写为 WF5 的 Stop Observation 四态 | 用假 peer 断言「cancel 已发但回合未结束」→ 状态保持 `CANCEL_REQUESTED`，不前进到 `STOP_CONFIRMED` |
| P-08 | 探测会话的历史隔离 | `src/main/dsh/dsh-acp-launch-spec.ts` 的 `dshListingSessionFolderArgs` | `dshListingSessionFolderArgs` | **REUSE（照搬纪律）** | 依赖：Node fs；平台：跨平台；UI 耦合：无 | 「为列模型而起的探测会话必须重定向持久化到临时目录（0o700/0o600），不得触碰用户历史」——**这是可直接执行的工程纪律，不是代码** | 单元测试断言：探测后用户 `$DSH_HOME/sessions` 无新增文件 |
| P-09 | 宿主独占审批 + 环境清洗 | `src/main/dsh/dsh-acp-launch-spec.ts` 的 `scrubDshAcpEnvironment` | `scrubDshAcpEnvironment`、`DSH_PERMISSION_MODE_ENV` | **REFERENCE** | 依赖：无外部；平台：Windows/posix 分支；UI 耦合：无 | 方向正确（把审批判定权从 Agent 收回宿主），**但不解决「谁授权宿主」**（WF5 要求外部签名/租约）。**不足以关闭 P1-DSH-APPROVAL** | 只验证「DSH 权限模式变量确实被移除」，不据此关闭风险项 |
| P-10 | Codex App Server 传输层 | `src/main/codex/app-server/codex-app-server-connection.ts`（334 行）、`codex-app-server-record-dispatch.ts`、`codex-agent-message-delta-merging.ts` | `connectCodexAppServer`、`createCodexAppServerRecordDispatcher`、`createCodexRecordReader` | **EXTRACT** | 依赖：R-01、R-02 + Orca 错误类型（需替换）；平台：跨平台；UI 耦合：无 | 与 P-01 同构但多出「drain-before-fail」「reattach 请求 ID 连续性」「`processTreeUnproven`」三条关键机制 | 构造「退出前刚写答案」「reattach 后 ID 冲突」两类用例 |
| P-11 | Codex 握手 | `src/main/codex/app-server/codex-app-server-handshake.ts`（23 行） | `initializeCodexAppServerConnection` | **ADAPT** | 依赖：无外部；平台：跨平台；UI 耦合：无 | 极小，但 `experimentalApi: true` 的取舍必须由 Libravion 决策（依赖实验面 = 承担上游接口变更风险） | 决定是否开实验面后，用两版 Codex CLI 对比握手行为 |
| P-12 | Codex 请求处置表 | `src/main/codex/structured/prompts/codex-server-request-disposition.ts` | `disposeCodexServerRequest`、`CODEX_*_METHOD` 常量 | **ADAPT** | 依赖：P-05 的 prompt registry；平台：跨平台；UI 耦合：低 | **「每个请求要么变成持久 prompt，要么收到安全回复；未知请求 fail-closed」** —— 这张表是本轮最可复用的适配资产之一 | 逐个方法写断言；重点测「未知方法 → `-32000`」「readOnly 会话 → 不生成 prompt」 |
| P-13 | Codex 启动参数白名单 | `src/main/codex/structured/launch/codex-structured-launch-args.ts` | `codexStructuredLaunchArgs`、`DROPPED_VALUE_OPTIONS`、`DROPPED_SWITCHES` | **ADAPT** | 依赖：`smol-toml`；平台：跨平台；UI 耦合：无 | 「终端语义参数不得进入结构化会话」+「权限类 config 由 RPC 决定」两条规则通用，清单本身需按 Libravion 权限模型重写 | 单元测试：喂入每个危险参数，断言被丢弃 |
| P-14 | Codex 额度重置时间解析 | `src/main/codex/structured/catalog/codex-usage-limits.ts` | `codexUsageLimitResetFromText` | **ADAPT** | 依赖：无外部；平台：跨平台（时区假设） | 纯函数；但「只在文本时区等于本机时区时读取」的假设需按 Libravion 部署形态重述 | 单测：过去时间、跨月、错误时区、无效文案 |
| P-15 | Codex 信任 / hook 账本 | `src/main/codex/trust/`（约 40 文件） | `codexHookTrustDerivation`、`codexTrustGrantLedger`、`codexProjectTrustTransaction` | **REJECT** | 依赖：Orca `~/.orca` 目录与凭据体系；UI 耦合：高 | 强绑定 Orca 私有布局与设置语义；且 Codex 官方的 hook 信任要求应从官方侧（ZCode E1/E2）实现 | 不做。若 Libravion 需支持 Codex hooks，另立任务从官方文档实现 |
| P-16 | Orca 账号 / 凭据 / CODEX_HOME 体系 | `src/main/codex-accounts/`、`src/main/codex/` 下的 home 管理 | `runtime-home-service`、`managed-homes` | **REJECT** | 依赖：Orca 凭据存储、macOS keychain / Windows DPAPI / Linux secret-service；UI 耦合：高 | 强绑定 Orca 的凭据体系与 UI；Libravion 的 Task Data Policy 要求独立的 SECRET 分层 | 不做 |
| P-17 | MiniMax / Antigravity 额度抓取实现 | `src/main/rate-limits/providers/minimax/`、`antigravity/` | `fetchMiniMaxRateLimits`、`parseMiniMaxUsagePayload`、`isAntigravityQuotaNotice` | **REJECT（实现）/ REFERENCE（思路）** | 依赖：厂商非公开接口；平台：跨平台；UI 耦合：无 | MiniMax 走控制台非公开接口（合规与稳定性风险）；Antigravity 部分额度靠**回复文本推断**。**两者都不能作为 Libravion 的额度真相源** | 若必须支持，改为「UNKNOWN + 明确标注来源为非公开接口读取」 |
| P-18 | ACP 官方 registry 客户端 | `src/main/acp/registry/acp-registry-catalog.ts` | `acpRegistryAgent`、`acpRegistryTarget` | **ADAPT** | 依赖：HTTP + zod；平台：跨平台；UI 耦合：无 | 外部公共依赖（非 Orca 私有），每小时查一次、失败用上次已知值 —— 降级策略值得学 | 直接复用逻辑，改为 Libravion 自己的节流参数 |
| P-19 | MiniMax 结构化入口（mcode acp / app-server） | `src/shared/agent-status/process/minimax-code-non-interactive-command.ts` | `MINIMAX_CODE_SUBCOMMANDS`、`isMiniMaxCodeNonInteractiveCommand` | **REBUILD（自研）** | — | **Orca 只把 mcode 当终端 Agent**，其自带的 `acp`/`app-server` 子命令未被使用。这是一条**尚未被任何客户端利用**的结构化路径 | **验证计划 V-07**：在隔离环境确认 `mcode acp` 的协议与能力，再决定自研还是放弃 |

### 2.3 会话与事件

| # | 候选模块 | 固定源码路径 | 关键符号 | 分类 | 依赖 / 平台 / UI 耦合 | 理由 | 后续验证方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S-01 | 能力契约 | `src/shared/agent-session/capabilities/agent-session-capabilities.ts`（31 行） | `AgentSessionCapabilities` | **REUSE** | 依赖：无；平台：跨平台；UI 耦合：无 | 纯类型。**「按能力分支，不按名字分支；运行期只收窄不放宽」** 是 Libravion BP-004 Provider-independent 的直接实现 | 与 Libravion 的 Capability Manifest 对齐字段，产出映射表 |
| S-02 | 注册表校验 | `src/main/native-chat/agent-session-wire/providers/structured-agent-registry.ts`（74 行） | `StructuredAgentRegistry`、`requiredAdapterMethods` | **REUSE** | 依赖：S-01；平台：跨平台；UI 耦合：无 | 纯逻辑。**「声明的能力必须有对应实现，否则构造期抛错」** —— 这条自检把「虚报能力」挡在启动前 | 单测：声明 `compact: true` 但适配器无 `compact` → 构造抛错 |
| S-03 | 会话句柄编码 | `src/shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding.ts`、`agent-session-provider-handle.ts` | `AgentSessionProviderHandle`、`codexProviderHandle`、`agentSessionProviderHandleBelongsTo` | **EXTRACT** | 依赖：无；平台：跨平台；UI 耦合：无 | 纯类型 + 纯函数；「适配器独占 resumeCursor」「长度有界」「中性形式让旧读者拒绝」三条约束通用 | 单测：编码/解码往返、超长字段拒绝、命名空间不匹配拒绝恢复 |
| S-04 | Journal 身份与条目身份 | `src/shared/agent-session/journal/agent-session-journal-identity.ts` | `AgentSessionJournalIdentity`、`AgentJournalItemIdentity`、`AgentJournalCursor` | **EXTRACT** | 依赖：无；平台：跨平台；UI 耦合：无 | 纯类型。「条目身份按 provider 分类定义」「Codex resume 会重编号」是通用经验；epoch 游标直接支持 WF5-INV-015 | 单测：Codex/Claude/Orca/legacy 四类条目的身份稳定性与去重 |
| S-05 | Journal 归属规则 | `src/shared/agent-session/journal/agent-session-journal-producer.ts` | `agentJournalItemSubagentId`、`namesAgentJournalProducer`、`agentJournalLinkageFields` | **REUSE** | 依赖：无；平台：跨平台；UI 耦合：无 | 纯函数。三条规则（存在性而非真值、任一链接成员即标归属、缺省字段不写 undefined）**直接实现 WF5-INV-015** | 单测：修订事件省略链接成员 → 归属保留；未解析的 child id 不成为 root |
| S-06 | 事件流控 | `src/main/acp/journal/`、`src/main/native-chat/agent-session-wire/journal-ingress/` | `acp-lane-backpressure`、`structured-agent-session-event-sink-queue` | **ADAPT** | 依赖：Orca 会话模型；UI 耦合：中 | 背压与 sink 队列机制通用，但实现耦合 native-chat | 若 Libravion 走「事件总线」（BP-008），可抽其背压策略 |
| S-07 | 事件去重与 TTL | — | — | **REBUILD** | — | **Orca 无对应实现**。WF5-INV-005/015 要求的「按事件身份归并」「去重 TTL 不得释放所有权」必须自建 | 在 Libravion 的事件总线上实现并做负向测试 |
| S-08 | 外部事件触发（GitHub） | `src/shared/automation-event-triggers.ts`、`automation-github-triggers.ts`、`automation-google-triggers.ts` | `automation-github-triggers` | **REFERENCE** | 依赖：GitHub webhook/事件；UI 耦合：低 | 已有 GitHub 事件触发自动化的实现，对应 BP-008「工程事件以 GitHub 记录为锚点」 | 研究其事件过滤与去重策略 |
| S-09 | 执行实例模型 | — | — | **REBUILD** | — | **Orca 无显式的 `execution_instance_id`**。其等价物是 provider 进程 pid + `processTreeUnproven` 布尔位，不足以支撑 WF5 的六范围停止证明 | 在 Libravion 建「Dispatch → Instance → 进程树」的显式记录 |
| S-10 | 停止证明（六范围） | `src/main/codex/app-server/codex-app-server-process-tree-kill.ts`、`src/main/pty/process-retirement/` | `processTreeUnproven`、`ptyDescendantTermination` | **REBUILD（扩展）** | 依赖：R-01；平台：跨平台 | Orca 覆盖「实例 + 进程树」两项；**后台 Job、子 Agent、远端、其他写入者**四项在 Libravion 需要补齐 | 按 WF5-INV-008 设计六范围证据结构，逐范围造用例 |

### 2.4 编排

| # | 候选模块 | 固定源码路径 | 关键符号 | 分类 | 依赖 / 平台 / UI 耦合 | 理由 | 后续验证方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| O-01 | 编排模型（Run/Task/Dispatch/Message/Gate） | `src/main/runtime/orchestration/db/create-core-tables-sql.ts`、`src/main/runtime/orchestration/crew/` | `runs`/`messages`/`deliveries`/`tasks`/`decision_gates` 表 | **REFERENCE** | 依赖：SQLite；UI 耦合：低 | 概念模型清晰、消息类型枚举完整、决策门设计好。**但缺 Stage 共享排他、Issue 关联、授权与数据资格** —— 比 WF5 简单一级 | 逐字段对照 WF5 共享契约，产出「可借鉴 / 必须自建」两张表 |
| O-02 | 单点认领与重试链 | `src/main/runtime/orchestration/db/tasks/task-start-claim.ts` | `claimTaskForStart` | **REFERENCE** | 依赖：SQLite 事务；UI 耦合：无 | 「一个 Task 的每次启动都过同一次认领，且在调用方写事务内」「circuit_broken 后不再重试」是正确做法。**但排他范围是 Run 内 Task，不是全局所有权键** | 在 Libravion 用「全局所有权键 + 条件更新」重写，对照 WF5-INV-017 |
| O-03 | 结构化拒绝回执 | `src/shared/orchestration/orchestration-dispatch-refusal-contract.ts` | `DispatchRefusalReceipt`、`taskNotStartableRefusal`、`taskNotFoundRefusal` | **EXTRACT** | 依赖：无；平台：跨平台；UI 耦合：无 | **纯函数 + 纯数据**。每种拒绝码都带可执行的 `nextSteps` —— 与 WF5「拒绝必须保留证据并给出下一步」一致 | 移植原样，替换文案 |
| O-04 | 能力协商清单 | `src/shared/orchestration/orchestration-runtime-capabilities.ts` | `ORCHESTRATION_*_RUNTIME_CAPABILITY`（40+ 条） | **ADAPT** | 依赖：无；平台：跨平台；UI 耦合：无 | 能力协商是跨版本协作的正确做法。**但 Orca 的清单里没有授权、数据资格、所有权版本三类** | 在 Libravion 扩充：授权、数据资格、所有权版本、证据等级 |
| O-05 | Replay-only 契约 | `src/shared/orchestration/orchestration-runtime-capabilities.ts`（`orchestration.replay-only-retry.v1`） | `ORCHESTRATION_REPLAY_ONLY_CONTRACT_VERSION` | **ADAPT** | 依赖：无 | 「超时后重试只允许重放/合并既有回执，不允许新跑一次」= **WF5-INV-006 的具体实现** | 移植并接入 Libravion 的 Attempt Key |
| O-06 | 编排 DB 读写层 | `src/main/runtime/orchestration/db/`（SQLite + 迁移链） | `OrchestrationDb`、`lifecycle-write-transaction-runner` | **ADAPT** | 依赖：`src/main/sqlite/`；平台：跨平台；UI 耦合：无 | 表结构需按 WF5 的键（Global Ownership Key / Stage Key / Attempt Key / dispatch_id）重设计；读写层可参考 | 逐表映射到 WF5 键 |
| O-07 | 编排 UI / 面板 | `src/renderer/**` 相关编排组件 | — | **REJECT** | UI 耦合：最高 | 与 Libravion 自有品牌与 UI/UX（v0.2 Complete）**冲突**；且任务书禁止修改现有品牌与 UI/UX 资产 | 不做 |
| O-08 | Bots / Connectors / Orca Cloud | `src/main/bots/`、`src/main/external-conversations/`、`src/main/composio/`、`src/shared/connectors/` | `connector-*-contract.ts` | **REJECT** | 依赖：**Orca Cloud 账号**（强）；UI 耦合：高 | 抽离后仍需 Orca Cloud，等于没抽离；且与 Libravion 的治理模型（Human 唯一授权）冲突 | 不做 |

### 2.5 额度与用量

| # | 候选模块 | 固定源码路径 | 关键符号 | 分类 | 依赖 / 平台 / UI 耦合 | 理由 | 后续验证方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M-01 | 额度数据模型 | `src/shared/agent-usage/rate-limits/rate-limit-types.ts` | `RateLimitWindow`、`RateLimitBucket`、`ExtraUsageBalance`（货币/点数判别联合）、`ProviderRateLimitStatus`、`UsageRateLimitFailureKind` | **REUSE** | 依赖：无；平台：跨平台；UI 耦合：无 | 纯类型。**「区分货币与点数余额，使消费方无法发明不合适的字段」** 与 WF5 Resource Status 要求同向 | 与 WF5 Resource Status 字段对齐，补「观测时间」「测量范围」 |
| M-02 | 额度失败语义 | 同上（`UsageRateLimitFailureKind`） | `missing-credentials`、`stale-token`、`refreshable-credentials-without-token` 等 | **REUSE** | 依赖：无 | **「取不到」是一等状态而非 0** —— 与 WF5「来源缺失时返回 UNKNOWN，具体量保持空值」一致 | 单测：各类失败 → UNKNOWN + 空值 + 失败原因 |
| M-03 | 额度轮询与节流 | `src/main/rate-limits/service/service-poll-scheduler.ts`、`service-fetch-queue.ts`、`service-fetch-policy.ts` | `computeNextFailureRetryAt`、`failureRetryThrottleMs` | **ADAPT** | 依赖：Orca 的 service 结构；UI 耦合：中 | 失败退避与节流策略通用 | 移植策略，替换结构 |
| M-04 | DeepSeek 官方额度接口 | `src/main/rate-limits/providers/deepseek/deepseek-fetcher.ts` | `DEEPSEEK_BALANCE_URL`、`parseDeepSeekBalancePayload` | **REFERENCE** | 依赖：DeepSeek 官方 API + 用户 API Key；平台：跨平台 | **这是全仓库唯一使用厂商官方额度接口的实现**，是 Libravion 额度接入的正确范式 | 直接照此模式做其他厂商 |
| M-05 | Codex 额度读取 | `src/main/rate-limits/providers/codex/`（30 文件） | `fetchCodexRateLimitsViaBackend`、`sendGuardedCodexGet`、`codex-app-server-spawn` | **REFERENCE** | 依赖：Codex 协议 + ChatGPT 后端知识 | 「只读探针 app-server」「401 后停止重发 bearer 但用户的 reset POST 不受限制」是好实践；**ChatGPT 后端部分不可直接复用** | 只借鉴探针与重试守卫 |
| M-06 | 本地用量扫描与费用估算 | `src/main/codex-usage/`、`src/main/claude-usage/` | `estimateCostUsd`、`MODEL_PRICING` | **REFERENCE** | 依赖：本地 transcript 文件；平台：跨平台 | **必须与额度严格分离**。Orca 用两个目录 + 两套类型实现了这一分离，Libravion 应照抄 | 单测：断言估算值永不进入「额度」字段 |
| M-07 | Codex 额度重置文本解析 | `src/main/codex/structured/catalog/codex-usage-limits.ts` | `codexUsageLimitResetFromText` | **ADAPT** | 同 P-14 | 同 P-14 | 同 P-14 |

### 2.6 远程执行

| # | 候选模块 | 固定源码路径 | 关键符号 | 分类 | 依赖 / 平台 / UI 耦合 | 理由 | 后续验证方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| X-01 | 主机种类分类 | `src/shared/remote-runtime/host-catalog/runtime-environment-host-kind.ts` | `RuntimeEnvironmentHost`（network/ssh/wsl） | **ADAPT** | 依赖：无；平台：跨平台；UI 耦合：无 | 三态分类清晰。**Libravion 应加第四态：厂商托管（当前 NOT FOUND）**，以显式记录「我们没有这条路径」 | 作为 Libravion 执行主机枚举的起点 |
| X-02 | orcad 自托管服务端 | `src/main/orcad/` | `main.ts`、`serve-startup`、`host-lifecycle` | **REFERENCE** | 依赖：Orca 运行时整体；UI 耦合：中 | 是「用户自有机器上的持续执行」的实现，**不是厂商托管** | 只研究其「服务监督」「升级交接」机制 |
| X-03 | E2EE 配对与中继 | `src/shared/remote-runtime/e2ee/`、`relay/` | `paired-e2ee-v2-key-schedule`、`relay-frame-decoder` | **REFERENCE** | 依赖：`tweetnacl`（Public Domain）；平台：跨平台 | 密钥调度与帧格式值得参考 | 单独研究其握手与轮换 |
| X-04 | VM 唤醒纪律 | `src/shared/remote-runtime/recipe-vm-wake.ts` | `recipeVmWakeIntentFor`、`RECIPE_VM_WAKE_METHODS` | **REUSE（照搬纪律）** | 依赖：无 | **「后台流量不得唤醒用户要求休眠的资源」** —— 通用资源治理纪律 | 单测：状态探测/列表/事件流不产生 wake 意图 |
| X-05 | 厂商原生托管 Agent | — | — | **REJECT（NOT FOUND）** | — | **Orca 全仓库无此实现**。这意味着「以 Orca 为后端」**无法**满足 Libravion 的厂商托管诉求 | 记录为 Libravion 的能力缺口，需另找方案 |
| X-06 | 移动端 RPC | `mobile/rpc-foundation/`、`src/mobile/` | — | **REJECT（本轮）** | 依赖：React Native 全栈；UI 耦合：最高；分发：应用商店条款 | 与 Libravion 当前范围（桌面/CLI）不符，且商店分发条款未研究 | 不做 |

## 3. 分类统计与「可抽离闭包」

**真正的可抽离集合**（通过全部三道闸门，且相互依赖闭合）：

```
@orca/process-host                    （R-01，无第三方依赖）
  ↑
provider 生命周期语义                  （R-02）
  ↑                    ↑
ACP 传输层 (P-01)      Codex 传输层 (P-10)
  ↑                    ↑
ACP 会话运行时 (P-05)   Codex 处置表 (P-12)
  ↑                    ↑
能力契约 (S-01) ──────── 注册表校验 (S-02)
  ↑
会话句柄 (S-03) ──────── Journal 身份 (S-04) ──── 归属规则 (S-05)
```

**闭包之外**：

| 组件 | 依赖闭包外的东西 | 结论 |
| --- | --- | --- |
| 拒绝回执（O-03） | 无 | 可单独抽离 |
| 额度模型（M-01/M-02） | 无 | 可单独抽离 |
| ACP 协议生成流程（P-02） | Node crypto + fetch | 可单独抽离 |
| 探测隔离纪律（P-08） | 无 | 纪律，可照搬 |

**闭包内的总代码量级估计**：`process-host` 约 30 文件、ACP transport 约 8 文件、ACP protocol 约 11 文件、Codex app-server 约 21 文件、会话/日志纯类型约 40 文件 —— **约 110 个文件**，其中纯类型文件占多数。

## 4. 本轮不做、需后续授权的事

| # | 事项 | 原因 |
| --- | --- | --- |
| X1 | 复制任何 Orca 源码进 Libravion | 任务书明令禁止（本轮仅建立清单） |
| X2 | 引入任何 Orca 依赖 | 任务书明令禁止 |
| X3 | 抽离 `@orca/process-host` | 需先完成 R06 的依赖许可核对（L1）与独立评审 |
| X4 | 适配 ACP/Codex 传输层 | 需先冻结 Libravion 侧的 Provider 契约（对齐 WF5 Adapter 接口） |
| X5 | 逐包核对依赖 LICENSE | 需安装依赖，超出授权 |
| X6 | 建立分支提交 | 已在本任务分支内完成（研究文档），代码抽离需另立任务 |

## 5. 证据索引

本文件的每条分类都对应以下证据文件之一：

| 文件 | 覆盖的候选编号 |
| --- | --- |
| [架构地图](ORCA-ARCHITECTURE-MAP.md) §2–§12 | R-01…R-07、P-01…P-05、S-01…S-03、O-01、O-04、M-01、M-02、X-01 |
| [Codex 集成](ORCA-CODEX-INTEGRATION.md) §2–§12 | P-10…P-14、M-05、M-07、R-03 |
| [DSH/ACP 集成](ORCA-DSH-ACP-INTEGRATION.md) §3–§12 | P-03、P-06…P-09、P-05、R-07、M-06 |
| [Agent 支持矩阵](ORCA-AGENT-SUPPORT-MATRIX.md) §2–§6 | P-17、P-19、X-05 |
| [核心基础设施](ORCA-CORE-INFRASTRUCTURE.md) §1–§6 | S-04…S-10、O-02、O-03、O-05、O-06、M-03、M-04、R-04、R-05、X-02…X-04 |
| [许可证与依赖](ORCA-LICENSE-DEPENDENCY-REVIEW.md) §1–§5 | 全部候选的许可与依赖闸门 |

---
状态：**READY FOR HUMAN REVIEW**
