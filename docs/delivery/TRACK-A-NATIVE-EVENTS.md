# Track A 原生执行事件审计

审计基线为 [3b8861e8db74a033f08736ed2f81f872a9880a4a](https://github.com/waynewayne893/Libravion/commit/3b8861e8db74a033f08736ed2f81f872a9880a4a)。以下定位固定在该提交。范围为 Alpha.2 桌面聊天链路，配套见[工程目录权限审计](TRACK-A-WORKSPACE-AUTHORITY.md)。本次仅核查源码、仓内测试和既有记录，未调用供应商、运行工程命令或改动界面。

**结论**　三条链路都能报告聊天轮次的进展。没有一条提供“已授权且成功执行某项工程操作”的完整证据。尤其要防止把 Codex 的未授权工具通知、ACP 的权限取消回包和聊天完成记录计作工程成功。

| 标记 | 可用范围 |
|---|---|
| **已有证据** | 有明确的代码路径、合成断言或注明版本的历史记录。只支持该项事实。 |
| **未观测到** | 在所查链路没有找到对应的执行或结果证据。不能据此断言进程从未访问文件或运行工具。 |
| **待 Windows 实机** | 需要核对当前二进制、真实协议顺序或系统侧进程、文件观察记录。本文未作此类验收。 |

## 证据判定

| 阶段 | 最低可采信信息 | 常见误判 |
|---|---|---|
| 收到请求 | 方向、方法、同一连接内的请求标识和会话归属。通知与需要回复的 RPC 分开记录。 | 工具目录、模型自述、`registered` 只说明可用项、文本或本地登记。 |
| 获批 | 可核验的授权人、有效范围和本次请求一致的允许决定。 | 本地 `denied`、`decline`、空权限、`cancelled` 以及拒绝包已写出均不能证明获批。 |
| 真正执行 | 受信执行方确认操作开始，能与授权和具体对象对齐。 | 对端自行报告开始或完成、宿主进程已启动、模拟消息均不足。 |
| 得到结果 | 同一操作的可信终态和结果，例如读取字节与摘要、写前后差异、命令退出状态或测试报告。 | 回答非空、聊天落账、取消回执、进程退出各自有独立含义。 |

## 逐 Agent 对照

下面每格先说明可定位的事件，再说明证据缺口。三列的真实工程动作均属 **待 Windows 实机**。不得为取得证据绕过现有门禁。

| 事件 | Codex | Antigravity | DeepSeek Harness |
|---|---|---|---|
| 文件读取 | **已有证据** C1、C2。权限请求可被拒绝。`file.read` 只在离线策略中产生。**未观测到** 真实文件内容读取回执。 | **已有证据** P1。ACP 客户端关闭 `fs.readTextFile`。**未观测到** 工程文件读取结果。隔离目录访问追踪见 A1。 | **已有证据** P1。相同的客户端能力声明。**未观测到** 返回工程文件内容、字节数或摘要的事件。 |
| 文件修改 | **已有证据** C1、C3。`fileChange` 审批被拒绝，通知最多保留状态和变更条数。**未观测到** 实际落盘差异。 | **已有证据** P1、P2。`fs.writeTextFile` 关闭，工具更新不在允许集合。**未观测到** 写入结果。 | **已有证据** P1、P2。无写文件处理器。**未观测到** 写入、补丁应用或回滚结果。 |
| 工具调用 | **已有证据** C1、C3。`item/tool/call` 走未知请求拒绝，非文本项会中断。**未观测到** 通用工具执行器的成功回包。 | **已有证据** A1、P2。`tool_call` 不在 AGY 元数据过滤表，进入不支持更新分支。**未观测到** 工具结果。 | **已有证据** D1。合成 `tool_call` 使已提交轮次进入 `unknown` 并阻断连接。**未观测到** 工具成功。 |
| 命令 | **已有证据** C1、C3。`commandExecution` 请求被拒绝，通知标记 `authorized=false`。**未观测到** 受信命令进程和退出码。 | **已有证据** A1、P1。`available_commands_update` 被过滤，`terminal=false`。**未观测到** 命令启动及退出。 | **已有证据** P1、P2。`terminal=false`，无终端执行处理器。**未观测到** 命令输出或退出码。 |
| 测试 | **已有证据** C3。公开路径传 `test_item=None`，`testStatus` 为空。只有合成绑定覆盖该字段。**未观测到** 真实测试运行。 | **未观测到** 测试专用事件、用例标识或报告。P2 仅接收有限更新。 | **未观测到** 测试专用事件、用例标识或报告。P2 的文本和用量不能替代测试报告。 |
| 审批 | **已有证据** C1。`approval.requested → approval.resolved` 为本地拒绝链。**未观测到** 生产允许决定。 | **已有证据** P1。共享客户端对 `session/request_permission` 回 `cancelled`。**未观测到** AGY 本轮实机审批样本或获批记录。 | **已有证据** P1、D1。拒绝后仍可得到 `permissionRequested=true` 的完成轮次。**未观测到** 获批记录。 |
| 终态 | **已有证据** C4。原生轮次终止、本地完成或未知、进程树停止分别记录。**待 Windows 实机** 核对中断与退出顺序。 | **已有证据** P3、A1。历史记录有文本与排队取消。**待 Windows 实机** 复核当前版本终态和进程退出。 | **已有证据** P3、D1。聊天可以 `completed` 且业务结果为 `cancelled`。**待 Windows 实机** 复核当前双运行时落账及退出。 |

## 源码与协议定位

### Codex

- **C1　请求和决定。** [连接与发送 IPC](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/main.rs#L163-L207) 通过连接的 Channel 传递 [Runtime Event v1](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/events.rs#L16-L74)。[等待期间](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native.rs#L649-L654) 收到带 `id` 和 `method` 的服务器请求，先调用 [reject_native](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/harness.rs#L38-L58) 记本地决定，再尝试写拒绝并返回错误。`item/commandExecution/requestApproval` 和 `item/fileChange/requestApproval` 回 `decline`，`item/permissions/requestApproval` 回 `permissions={}` 且 `scope=turn`，其他方法或不合规 ID 回 `-32601`。决定事件不能证明对端收到拒绝。[空闲清理](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native.rs#L162-L184) 也拒绝意外请求并关闭连接。缺少活动请求归属时，前端可能不接收该记录。
- **C2　读取的来源。** [私有策略入口](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/harness.rs#L60-L68) 和 [合成读取](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/policy.rs#L181-L260) 才产生 `engineering.requested`、`file.read`、`evidence.linked`。`source=fixture`，只描述夹具动作。前端 [接收这些类型](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src/runtime.ts#L1052-L1123) 不代表桌面端存在相应生产发射器。
- **C3　工具和测试。** [turn/start 早期通知](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native.rs#L672-L690) 有限缓存。[submit](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native.rs#L974-L1066) 检查线程、轮次和项类型。仅 `agentMessage`、`userMessage`、`reasoning`、`plan` 在允许集合。其中 `provider.activity` 仅记录消息项的开始或完成，带项 ID。允许集合外的项交给 [public_activity](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/harness.rs#L66-L95) 后中断。只映射 `item/started`、`item/completed` 中的 `commandExecution`、`fileChange` 为 `tool.started`、`tool.ended`，其余类型可能只有错误。首个违规项即中断，不能假设成对出现。摘要不含原生工具项 ID、命令、路径或结果正文，`changeCount` 仅是数组长度。[合成断言](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/harness.rs#L116-L155) 单独传入测试项 ID，不解析命令字符串。
- **C4　终态。** [原生事件解析](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native.rs#L1208-L1236) 将文本增量与最终消息分开。`turn/completed` 对应 `turn.terminated`，失败或中断还可出现 `turn.failed`。[Core::execute](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/runtime.rs#L31-L110) 在成功落账后发 `turn.completed`，提交后不确定则尝试写未知并发 `turn.unknown`，预检失败可发 `request.rejected`。[取消控制](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/stop.rs#L5-L66) 精确核对 runtime、session、request、thread、turn。`cancel.acknowledged` 后仍可能有增量。[shutdown](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native.rs#L253-L299) 在 Windows 核对进程和 Job，结合原生终止才有 `stop.confirmed`，否则为 `stop.unknown`。见 [停止顺序测试](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/runtime_tests.rs#L275-L322)，不以停止证明推断任务成功。

### Antigravity 与 DeepSeek Harness

- **P1　请求方向。** 两者经 [native_preview_request](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/main.rs#L263-L271) 进入共享 ACP 客户端。[initialize](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/agent_adapter/dsh_acp.rs#L1222-L1229) 声明客户端文件读写和终端均关闭。[带 ID 的请求](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/agent_adapter/dsh_acp.rs#L1544-L1571) 进入 [拒绝处理器](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/agent_adapter/dsh_acp.rs#L1113-L1123)。权限请求计数加一并回 `result.outcome.outcome=cancelled`，其他方法如 `fs/read_text_file`、`fs/write_text_file`、`terminal/create` 落入通用 `-32601`，这些方法名仅为协议示例。无逐项审批 Channel。`permissionRequested` 来自轮次内计数变化，缺少逐工具、逐授权的决定关联。
- **P2　通知方向。** [apply_update](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/agent_adapter/dsh_acp.rs#L856-L903) 核对 `sessionId`，拼接同一消息的文本，忽略思考内容，去重用量快照。`tool_call`、`tool_call_update` 等不支持的无 ID 更新会出错。[PreviewTransport](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native_preview/mod.rs#L437-L504) 未覆盖 [默认 live=false](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/agent_adapter/dsh_acp.rs#L490-L503)，且 [连接初始化](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native_preview/mod.rs#L947-L977) 使用 `attach(child, false)`。因此不能引用仅在 `live()` 下执行的额外信封、权限请求归属或发送前静默检查来证明 Preview 已验证这些条件。带 ID 的请求被拒绝后仍可能继续等待文本。
- **P3　登记与完成。** [do_send](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native_preview/mod.rs#L1494-L1621) 先持久化 `pending` 并发出 `registered`。[写入队列](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/agent_adapter/dsh_acp.rs#L630-L649) 接管后 `submitted=true`，仍不证明工具执行。流中有 `delta`、`usage`、`cancelRegistered`。成功持久化后才发 `terminal(stopReason)` 和 `committed(businessResult)`。[结果转换](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/agent_adapter/dsh_acp.rs#L906-L939) 区分 `end_turn → text/empty`、`max_tokens/max_turn_requests → truncated`、`refusal → refused`、`cancelled → cancelled`，`stopConfirmed=false`。提交前失败可为 `notSent`，提交后歧义或结果保存失败为 `unknown`。[取消](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native_preview/mod.rs#L799-L809) 的 `queued` 只是登记。[核对](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native_preview/mod.rs#L1381-L1417) 只更新核对标志，不补造执行结果。
- **A1　AGY 特例。** [过滤表](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native_preview/mod.rs#L456-L500) 在解析前丢弃无 ID 的命令目录、模式、用户消息、配置、会话信息和计划更新。`plan` 没有执行含义。[历史 AGY 记录](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/docs/delivery/AGY-NATIVE-002.md#L35-L51) 涵盖旧候选的隔离目录访问、文本与取消登记。不能外推为本提交的工程文件读写证明。[合成对端](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/tests/native-preview-peer.mjs#L55-L65) 可产生命令目录更新。
- **D1　DSH 特例。** Preview 使用 `Plain` 传输。[工具与审批拒绝测试](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native_preview/tests.rs#L383-L408)、[取消测试](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/native_preview/tests.rs#L410-L451) 使用 Node 替身。测试名含 subagent，但前者实际只发送 `tool` 和 `permission`。另有 [dsh_native_fixture_*](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/main.rs#L293-L324) 和 [dsh_live_request 的独立账本](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/dsh_live/mod.rs#L398-L527)。后者的 [批准清单常量](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/dsh_live/gate.rs#L12-L16) 为 `None`，[生产入口](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/dsh_live/gate.rs#L192-L208) 拒绝。两者均不能作为 Preview 实机观测。

## 脱敏样例与回归判据

以下是按源码裁剪的**合成片段**，每行单独判读。标识均为别名，省略原始路径、文本、命令、凭据和 RPC ID。不同样例没有共同时间线。

```jsonl
{"agent":"codex","runtimeId":"R1","seq":7,"kind":"approval.requested","data":{"action":"command","available":false}}
{"agent":"codex","runtimeId":"R1","seq":8,"kind":"approval.resolved","data":{"requestSeq":7,"decision":"denied","reason":"disabled"}}
{"agent":"codex","kind":"tool.ended","data":{"source":"provider","kind":"fileChange","status":"declined","changeCount":1,"testStatus":null,"authorized":false}}
{"agent":"codex","kind":"file.read","data":{"source":"fixture","bytes":12}}
{"agent":"antigravity","method":"session/update","params":{"sessionId":"S2","update":{"sessionUpdate":"available_commands_update"}}}
{"agent":"dsh","method":"session/update","params":{"sessionId":"S3","update":{"sessionUpdate":"tool_call","toolCallId":"T3"}}}
{"agent":"dsh","state":"completed","outcome":{"permissionRequested":true,"businessResult":"text","stopConfirmed":false}}
```

`agent` 为审计标签，Codex 事件和 ACP 原始帧均未必自带此字段。前两行在同一 runtime 内用决定的 `requestSeq` 对应请求的 `seq`，关联本地拒绝。第三、四行分别是未授权通知及离线读取。第五行被丢弃。第六行对应 D1 的未知结果，第七行来自另一个拒绝权限后仍有文本的用例。

**待 Windows 实机**　保留当前门禁，仅在获准的观察范围内核对以下项目。若没有自然产生的执行证据，继续标注“未观测到”。

1. Codex 用 [连接序号与请求归属](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src/Desktop.tsx#L1080-L1125) 和 [轮次校验](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src/runtime.ts#L683-L720) 对齐 runtime、session、request、thread、turn。区分宿主收到、拒绝写回、前端接收和数据库落账。检查旧请求和迟到的 `turn.started` 不能重挂停止目标。
2. AGY、DSH 分别记录版本和 [流归属](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src/previewHost.ts#L132-L205) 的 agent、runtime、transport、本地与原生 session、request、sequence。原始 `session/update` 缺少每轮请求号时，不能单靠宿主补上的标签证明同一会话内所有迟到帧的来源。
3. 用既有 [双向 IPC 用例](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/test/desktop-connection.test.mjs#L288-L440) 和 [Windows 双替身用例](https://github.com/waynewayne893/Libravion/blob/3b8861e8db74a033f08736ed2f81f872a9880a4a/apps/desktop/src-tauri/src/runtime_tests.rs#L367-L444) 分别复核前端归属及进程停止。后者只覆盖停 Codex、DSH 继续。真实双向并行、进程树与任何工程操作均未在本轮实机验收。
