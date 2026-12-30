# M5-A · Unified Agent Adapter Core

> M5-C adds the DeepSeek Harness native ACP Chat-only implementation alongside the retained DSH placeholder. See [DSH_NATIVE_ACP.md](DSH_NATIVE_ACP.md). Current installed DSH 0.3.0-rc.3 differs from the verified rc.2 evidence; live admission remains blocked and only offline fixtures/synthetic peer tests run.

　　后续 M5 调度、资源预占和只读 IPC 见 [SCHEDULER.md](SCHEDULER.md)。下文保留 M5-A 基线范围。

　　[#17 定向修正](https://github.com/waynewayne893/Libravion/issues/17) 的固定输入为 `codex/m5-agent-adapter-core` @ `47517a287c3e387b67dd1b3e41982bfa6888220c`。下文描述修正后的进程内接口。

　　原 M5-A 固定输入：`codex/m4-persistent-goal` @ `2c5e265e21076ad02d646289e4f7a61715fc081e`。参考 Master Blueprint `79a095aa09ad148519923110eef1884136a94011` 的 BP-004、WF5-Core FIX05 `57e070cac766a24ba446337b7a143b416c5493cf`、WF5-Bridge Integration FIX02 `b8dbdf258557c71550dcb134600471b98c91dd7a`。

　　本模块是离线 Adapter Core，不新增真实 Provider 调用路径。M3 Codex 的聊天发送仍只经过原有 `guard()` / `Core::execute` / `stop` 路径；M4 `continuity::ledger` 仍是任务所有权的唯一来源。M5-A 不修改 UI、不启用 DSH、不放宽任何既有权衡门禁。

## 1. 源码地图

| 文件 | 内容 |
| --- | --- |
| `src/agent_adapter/model.rs` | 各类身份 ID、Provider/Agent/Adapter/Account/Model/Runtime/Session/Pool 实体、`ExecutionLocation`、四维 `OperationCapability` / `CapabilityDescriptor`、`AdapterOperation`、`CoreExecutionBinding`、`CoreEventFrame` 与状态枚举 |
| `src/agent_adapter/registry.rs` | `AgentRegistry`：实体注册、重复/引用/身份一致性校验、事件来源链校验 |
| `src/agent_adapter/contract.rs` | `UnifiedAdapter` trait、`AdapterRequest` / `AdapterResponse`、`AdapterEvent`、Checkpoint/Stop/Reconciliation 等结构 |
| `src/agent_adapter/hub.rs` | `AdapterHub`：注册实现、四维门禁、宿主准入、响应类型校验；唯一统一调用入口 `invoke` |
| `src/agent_adapter/codex.rs` | `CodexNativeAdapter`：M3 既有类型的最小投影 |
| `src/agent_adapter/dsh.rs` | `DshAdapter` 扩展接口与 `DshNotAdmitted` 诚实占位 |
| `src/agent_adapter/core_link.rs` | `CoreLink`：经身份校验的 M4 观察入口与只读回执/检查点关联 |
| `src/agent_adapter/scheduler.rs` | 最小 `SchedulerInput`、阻断原因、纯评估、M4 `Resource` 投影 |
| `src/agent_adapter/tests.rs` | M5 确定性测试与合成 DSH 夹具 |

## 2. Agent Registry

　　`AgentRegistry` 以独立类型和独立集合保存 `ProviderId`、`AdapterKey`（provider + adapter id + version）、`AgentId`、`AccountId`、`ModelId`、`RuntimeId`、`SessionId`、`PoolId`。

- 同一 Provider 可登记多个 Account 和多个 Runtime；Runtime 必须绑定既有 Agent、该 Agent 的 Adapter 版本、同 Provider 的 Account。资源池可缺省，缺省时无法通过调度评估。
- 先登记 Account 和 Pool，再调用 `bind_account_pool(account, pool)`，最后登记有池的 Runtime。指定 Provider 的池只接受同一 Provider 的账户。共享池可显式绑定多个账户，未指定 Provider 也须逐一绑定。账户可加入多个池，每个 Runtime 只使用自身登记的池。
- Model 有独立身份并绑定 Provider/Agent；`register_model` **不会**创建资源池，资源池只能由 `register_pool` 显式登记。
- `ExecutionLocation` 支持 `local`、`native_cloud`、`remote_runtime`、`external_hosted` 的结构表达。位置字段不构成可用性证明；云端和远端没有实现，不能由结构存在推导出可用。
- Session 绑定 Runtime、可选 Model，并校验位置一致性。
- `verify_identity` 检查四维 Adapter 身份；`verify_event_origin` 检查事件中的 Provider/Agent/Adapter/Account/Runtime/Session 链。

　　注册表目前是进程内对象，没有新增 SQLite 表、迁移或 UI 写入接口。这样不会改变 M4 数据库 `user_version=4` 和现有所有权表；持久化/恢复属于后续授权任务。

## 3. 统一 Adapter 契约

　　`UnifiedAdapter` 的调用路径固定为：`AdapterHub::invoke(identity, request)` → 验证 Descriptor 身份与结构 → `CapabilityDescriptor::gate(operation)` → 宿主检查该注册项的 `HostPolicy` → 返回已验证的描述符或调用获准的投影并验证响应域。

　　四维信息均为 Adapter 自述。普通 `register_adapter` 只允许读取已核对的描述符，不调用 `call`。宿主以 `register_codex_snapshot` 注册具体的 `CodexNativeAdapter` 后，另允许读取本地 Health 和 ModelDiscovery 快照。测试夹具 Events 的入口仅在 `cfg(test)` 下编译。自报相同身份、版本、`RuntimeVerified` 和 `Allowed` 均不能取得该政策。没有真实操作的放行分支。此检查约束 Hub 调用，仍以进程内实现可信、`capabilities()` 无副作用为前提，不提供第三方代码沙箱。

　　WF5-Bridge 的 11 个逻辑操作保持原名：`capabilities`、`health`、`quota`、`start`、`status`、`cancel`、`checkpoint`、`resume`、`receipt`、`reconcile`、`verify_stop`。为保留会话型 M3 Runtime，另外增加五个**追加**操作：`runtime_lifecycle`、`model_discovery`、`session_create`、`events`、`approval`。没有另设第二套 Adapter trait。

### 四维能力

- `Support`：`NATIVE | CONFIG | PLUGIN | CUSTOM | UNSUPPORTED | UNKNOWN`
- `Evidence`：`DOCUMENTED | STATIC_VERIFIED | RUNTIME_VERIFIED | UNVERIFIED`
- `Availability`：`AVAILABLE | UNAVAILABLE | UNKNOWN`
- `Admission`：`ALLOWED | RESTRICTED | BLOCKED | PENDING`

　　缺省查询不存在的操作返回 `Support::Unknown / Availability::Unknown / Admission::Pending`，调用在门禁处即被拒绝，不进入 Adapter 的 `call`。`ALLOWED` 要求非 Unknown/Unsupported 的支持、非 Unverified 的证据且 Available；`validate()` 强制该组合约束。其他三个维度不会互相推导。

## 4. Codex Native Adapter（最小投影）

　　`CodexNativeAdapter` 只包装/转换既有 M3 类型与状态，不重写 Runtime：

| 既有能力 | 投影方式 |
| --- | --- |
| Dynamic Model Discovery | `catalog: native::Catalog` / `ModelSpec` → `ModelDescriptor`；保留 `model`、`source_id`、`reasoning_capability`、支持的 effort 选项及默认 effort，不硬编码模型表 |
| Reasoning Effort | 原样保留 `reasoning_capability` 与 options；`to_runtime_request` 将 `requested_effort` 映射到 `runtime::Request.effort`，不自行猜默认值 |
| Persistent Runtime / Session Continuity | `from_runtime_request` / `to_runtime_request` 保留 `runtime_id`、`session`、`request_id`、`model`、`effort`、`prompt` 与 `catalog_epoch`；不启动连接、不提交请求 |
| Runtime Event v1 | `runtime_event_v1` 读取既有事件信封的 `version=1`、`runtimeId`、`seq`、`kind`、`sessionId`、`requestId`、`threadId`、`turnId`、`data`，不改变语义；不生成新的观测 |
| Policy Guard / 权限门禁 | Capability 不把 `start`、`cancel`、审批等标成自动 Allowed；`approval` 为 `Admission::Blocked`，说明仅观察/自动拒绝；现有 M3 `harness_capabilities` 与 `admit_live` 不改动 |
| Process Host / Cancellation / Unknown State | `execution_identity_from_events` 读取既有 `Events::binding()` 五元组；`stop_state` 复用 `Stop::verdict`，仅在既有终态与 tree exit 同时证明时返回 `STOP_CONFIRMED`。仅本地范围；不代替 M4 六项停止证明 |

　　构造时由宿主提供 `CodexSnapshot`（现有连接/access 状态 + 已捕获的 M3 `Catalog`）。`health` 与 `capabilities` 是只读投影。`start`、`cancel`、`reconcile`、`verify_stop`、`events`、`runtime_lifecycle` 等当前标为 `Admission::Restricted` 或 `Blocked`；本模块不主动调用它们，直接 `call` 也只会返回 `AdapterError::HostPathOnly`。Codex 的实际实时操作仍在原 M3 路径，未来接入必须先设计受信的调用绑定，不能通过修改描述符绕过门禁。

## 5. M4 Core 关联

　　`CoreLink::ingest(db, registry, event)` 只接受含 `core_claim` 的统一事件，并把既有 `Observation` 交给 `continuity::ledger::observe`。它不调用 claim、release、decide、checkpoint::save，不写 ownership 列，也不生成 Attempt。

　　进入 `ledger::observe` 前会核对：

1. Dispatch 的已验证 `Intent`（包括指纹与 contract digest）存在；`goal/task/stage/attempt/dispatch` 精确匹配。
2. 注册表来源链：Provider → Agent → Adapter 版本 → Account → Runtime（以及事件携带的 Session）。
3. 事件 Agent/Runtime 与 Intent 一致；Intent 已绑定的 session/thread/request/turn 若存在则必须一致。
4. 新键使用 `adapter:v2:`、按 Provider、Agent、Adapter、版本、Runtime 排列的 JSON 数组、分隔符 `:` 和原生事件 ID。不同 Runtime 可重用原生 ID，同一 Runtime 内重放仍由 M4 去重。若命中旧键，先核验原 Dispatch 的 Intent，仅同一 Agent 和 Runtime 复用旧键执行 M4 去重与冲突检查。历史行保留原字节，未更改数据库结构。

　　结果：

- 当前绑定观察：由 M4 状态机应用；未知启动保留 `UNKNOWN` 与 `HELD`。
- 不完整停止证明：返回 `IncompleteStopEvidence`，M4 仍冻结为 `STOP_UNKNOWN`/`blocked`。
- 仅有 `Terminal` 而无完整 `Reconciled` 证明：`STOP_UNKNOWN`、`RELEASE_PENDING`，既有 `ledger::release` 仍拒绝，不会变成 `RELEASED`。
- 重复事件：`DuplicateEvent`，不新增状态变化。
- 旧/迟到实例：M4 归入 `late` 历史并返回 `Archived`，当前执行事实与所有权不变；若构成同类当前矛盾则由 M4 持久化 conflict。
- 授权撤销：`Started` 仍受既有 `ledger::authorize` 复核，拒绝并保持 `NOT_STARTED`/`HELD`。

　　`CoreLink::binding_for_dispatch`、`checkpoint_for_dispatch`、`receipt` 为只读关联，检查点和回执仍来自 M4 的已验证记录和 `checkpoint::read` 重算。

　　已知限制：M4 `Intent` 没有 Account/Model 字段，因此 Account 由注册表 Runtime→Account 链验证；如果 `Intent.session` 等可选项原本为空，事件中的对应可选值不会被 Core 反向核对。M4 的 `Binding.seq` 仍由 Core 维护；Adapter 事件序列不能推进它。

## 6. DSH Adapter 实施交接

　　DSH 尚未获原生协议证据、独立复核与 Human 准入，M5-A 不定义任何 DSH 方法名、事件名、能力值或 SDK 版本。

1. 未来在独立模块实现 `dsh::DshAdapter`（它要求同时实现 `UnifiedAdapter`），提供真实的 `CapabilityDescriptor`、`AdapterEvent`、`AdapterRequest`/`AdapterResponse` 语义。不要修改 `AgentRegistry`、`AdapterHub`、`CoreLink` 的核心门禁来塞入 Provider 特例。
2. 先在 `AgentRegistry` 登记 DSH Provider/Adapter/Agent/Account/Runtime/Session；Adapter 版本进入 `AdapterIdentity`，旧版本不能替新版本确认。
3. 在拿到协议证据前使用 `DshNotAdmitted`。它的 `Capabilities` 是本地自述（`Support::Custom`），其余操作全部 `Support::Unknown`、`Evidence::Unverified`、`Availability::Unknown`、`Admission::Blocked`；`AdapterHub` 对未知能力默认拒绝。
4. `tests.rs` 的 `SyntheticDshAdapter` 是明确合成的测试夹具（Provider/Agent 名含 `synthetic`/`fixture`），只用于验证扩展接口与隔离；它不是 DSH 能力证据，不能注册为真实 DSH 身份。
5. 后续准入至少需要：固定版本的协议/Schema 与可复核证据；每项能力四维和版本/环境；启动、取消、停止、对账、检查点、事件关联的确定性/实测证据；独立复核；Human 针对具体动作的专项授权。准入门禁的变更必须在受控宿主代码中完成，不能仅由 Adapter 自报 `ALLOWED`。
6. 在获得授权前继续遵守：`P1-DSH-APPROVAL` 未关闭，DSH Engineering Write 保持 `BLOCKED`，不开启真实 DSH 调用，不解除 M3 `harness::admit_live` / `harness_capabilities` 的工程写入门禁。

## 7. Resource Scheduler 输入契约

　　`SchedulerInput` 明确包含：`agent_availability`、`capability_eligibility`、`resource_pool`、`resource_state`、`execution_profile`、`task_requirements`、`admission_state`、`blocker_reason`，以及 Agent、Runtime 和 Account 身份。`scheduler::evaluate(registry, input)` 是纯函数，返回 `eligible`、有序 `blockers` 和恒为 `false` 的 `automatic_dispatch`。

　　`from_m4_resource` 拒绝与 Runtime 绑定不一致的池。M4 Resource 没有独立的 Account 字段，账户从已登记的 Runtime 取得。评估时对照注册表再次检查 Agent、Runtime、Account 与 Pool，避免修改投影后借用额度。`admission_state` 仅记录 Adapter 声明。宿主只允许 `offline` 的资格预览，其余配置返回 `HostAdmissionDenied`。预览结果不授予执行权限。

　　`from_m4_resource` 可从现有 M4 `Resource` / `Task` 与 Adapter Descriptor 读取构建输入；未知额度、缺失池、准入未允许、能力未知/不支持、容量未知或不足都会产生确定性 blocker。没有优先级分数、模型排行榜、自动派工或新 Attempt。

## 8. 验证与边界

　　本轮已验证（Windows x64，锁定离线依赖）：

```powershell
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --release --locked --offline -j 4
# 73 passed; 0 failed（52 项 M3/M4 回归 + 15 项原 M5-A 测试 + 6 项定向测试）
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --release --locked --offline -j 4 targeted_
# 6 passed; 0 failed（已计入 73 项）
npm run build
node --test apps/desktop/test/*.test.mjs apps/desktop/src-tauri/tests/desktop.test.mjs
# 26 passed（与既有 M3/M4 行为一致）
```

　　定向测试覆盖多 Runtime 同 ID、旧键重放与冲突、同 Provider 错池、共享池与账户错配、跨 Provider 拒绝、非离线预览，以及自报全权限的合成 Adapter 在 15 项非描述操作中调用次数为零。

　　M5-A 测试覆盖：Registry 身份/多 Account/多 Runtime/Session、模型不生成资源池、未知能力默认拒绝、Supported 不自动 Allowed、显式 Unsupported、Codex 模型目录/effort/Request/Event v1 投影、DSH 未准入占位与合成扩展、M4 事件身份隔离、回执/检查点只读关联、未知启动、授权撤销、重复事件、旧实例归档、重复 Dispatch、不完整停止证明冻结、所有权不被 Adapter 修改、Scheduler 未知额度/准入阻断且不自动派工。

　　未验证边界：

- 没有新的真实模型调用；Codex 实时操作仍只在既有 M3 宿主路径，M5-A 的 `CodexNativeAdapter` 只提供兼容投影与能力描述。没有新增 IPC/UI；注册表是进程内对象，不是持久化注册库。
- 没有真实 DSH 协议、能力或 SDK 证据；没有真实云端/远端 Runtime 实现；`ExecutionLocation` 只是结构表达。
- 没有真人认证、真实授权源、真实多节点所有权、真实跨进程 Adapter 调度、真实外部事件源或新的凭证访问；M4 所有权唯一权威不变。
- 沿用上一轮 Windows Runtime R1：严格 Medium IL 未通过、普通 symlink 受 1314 限制；本轮没有重复或扩容该验证，也没有修改系统设置。
- M3 的既有离线测试、M4 的现有测试、前端 26 项均保持通过；这些仍不构成生产准入或独立复核。
