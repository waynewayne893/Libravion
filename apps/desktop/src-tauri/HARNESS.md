# M3 · 本地执行控制和 Neon 接口

　　沿用 [Runtime Event v1](RUNTIME.md)。本阶段只接通聊天、真实请求拒绝、进程管理和主动取消入口。工程授权与读取只在 Windows 合成测试内运行。没有向 WebView 提供执行命令、配置工作目录、批准工程请求或选择夹具的入口。

## Neon 接入

1. 先调用 `invoke('harness_capabilities')`，读取 version 1 的 profiles 数组（profile、available）。只有 chatOnly 为真，engineeringReadOnly、controlledWorkspaceWrite、controlledToolExecution 均为假。nativeApproval、fileAccess、tools、engineeringDispatch、strictMediumVerified 为假。能力查询失败或版本未知时关闭入口。连接仍需通过原有原生门禁。
2. cancelActiveTurn 为真时，仅在当前连接收到 turn.started 后，允许 Human 明确点击取消。沿用这条事件的五个非空字段，调用一次 `invoke('cancel_turn', { binding: { runtimeId, sessionId, requestId, threadId, turnId } })`。sessionId 是整数，其余是字符串。过期、跨会话或重复请求被拒绝。返回成功只表示本地已登记，终态可能抢先到达。不得轮询重发。
3. 继续使用 connect 的 Channel，按 (runtimeId, seq) 去重。保留空关联和未知 kind，不把无关联的活动归给当前会话。审批用同一 runtimeId 下的 requestSeq 回指 approval.requested 的 seq。真实环境只展示拒绝原因，不显示同意按钮。不要用文本推断测试或工具执行。
4. turn.terminated 为原生终态，turn.completed 为本地成功入库。缺少完整回复仍会锁定为 turn.unknown，即使已确认停止。UI 应分别显示停止和结果状态。缺事件时刷新 workspace，只允许显式只读对账。不能根据超时、断开或重启放行同一任务。

| kind | 数据和语义 |
| --- | --- |
| process.started | 保留 pid。Windows 增加 contained、host 和 child。身份含 pid、created（十进制 FILETIME 字符串）、integrity、rid、elevated。令牌提升状态与完整性分别显示 |
| approval.requested / approval.resolved | 原生动作 command、write、permissions 或 unknown。available=false，结果 denied、reason=disabled。只表示本地决定，不表示对方收到 |
| tool.started / tool.ended | 仅来自匹配轮次的公开 item/started 或 item/completed，kind 为 command 或 fileChange，status 为公开白名单值或 null，changeCount 仅为条目数量。authorized=false，遇到越权活动立即中止，不能假定有结束事件。testStatus 仅在受信测试条目标识匹配时映射，线上为 null |
| cancel.requested / cancel.acknowledged | 本地收到明确请求，或收到与 turn/interrupt 同 RPC ID 的空结果。回执后可能仍有文本 |
| cancel.deferred / cancel.sent | 早停先登记，等本轮用户消息完成或助手消息开始，最多等待 2 秒。仍无匹配事件时发出一次中断。等待计入原有 5 秒上限，写入管道不代表已回执 |
| cancel.rejected / cancel.timeout | 对应 RPC 返回错误或等待终态超时。均不证明停止，不重发 |
| turn.terminated | 匹配 threadId 和 turnId 的 turn/completed，status 为 completed、failed 或 interrupted |
| process.exit / process.unknown | Windows 仅在根进程已退出且 Job 活动数为零时发 exit 并置 treeConfirmed=true。无法证明则保留连接所有权 |
| stop.confirmed / stop.unknown | 取消后需同时证明原生终态与本地树退出。confirmed 也可能是抢先完成。unknown 禁止重派、接管。后续取得缺失证明才可更新 |
| engineering.requested / file.read / evidence.linked | 仅合成读取路径。source=fixture，记录动作、实际字节数、requestSeq 与内容 SHA-256。无文件内容和原始路径 |

## 授权和工作区

　　[Guard](src/policy.rs) 在受信测试驱动中维护单次 Grant、撤销记录和单调时间。Human 身份来自夹具，Agent 和厂商报文不能签发授权。Scope 同时绑定请求、Runtime、Session、Thread、Turn、环境、执行配置、动作、目标和 Workspace。后者包含仓库声明、40 位输入 SHA、工作树标识、根目录卷号与文件索引、cwd 和允许及禁止列表。没有将声明当成真实仓库来源证明。

　　ApprovalRequest 将 Scope 与 grant、RPC ID、item、请求及到期时刻绑定。仅支持 item/permissions/requestApproval 单文件只读子集，拒绝额外参数。审批到期取授权截止与 startedAtMs 加 30 秒的较早值。相同 Runtime 内的 RPC、同轮次内的 item 和已占用授权均不可复用。ApprovalDecision 必须精确匹配请求和授权人，执行前复核时限、撤销及事件身份。允许只返回 turn 范围，拒绝、取消和超时不授予权限。原生连接对命令及文件修改返回 decline，权限请求返回空权限，其他请求拒绝并关闭连接。

　　[Workspace](src/workspace_guard.rs) 只接受本机盘符下的独立根，cwd 必须等于根。逐层以不跟随重解析点的句柄固定目录，校验最终路径、根身份、文件类型和链接数，拒绝越界、ADS、.git 和重解析点。持有句柄期间禁止共享删除和写入，实际读取同一个文件句柄，最多 64 KiB。此约束仅保护夹具读取，不隔离任意外部程序。授权账本未持久化，尚无真人认证、实际仓库来源核验或跨进程工程调度。

## Windows 与复核边界

　　[ProcessTree](src/process_host.rs) 创建匿名 Job，启用 KILL_ON_JOB_CLOSE。挂起创建、加入 Job、检查令牌并验证线程归属后才恢复。禁止按缓存 PID 重新打开进程执行停止。关闭输入后约 0.5 秒仍有进程则尝试终止 Job，约 1.5 秒仍缺退出证明时保留 Unknown。主动中断等待原生终态最多 5 秒，受已有轮次截止约束。Job 只管理本地进程树，不能证明远端停止，也不提供文件或网络隔离。

　　基于本机 codex-cli 0.178.0-alpha.5 离线 generate-ts 核对 ServerRequest、权限与审批响应和 TurnInterrupt。按 REUSE-001 `da1391efde98fd44105bcb7fba97370a28dc6e5d` 定向参考 stablyai/orca@`793dd75aa78902f328be633ec0dff17550b74cb3` 的 Process Host、App Server transport、request disposition、结构化启动与停止、Provider Handle 和 journal identity。Rust 独立实现，未移植第三方代码。windows-sys 和 sha2 复用既有锁定版本。

　　离线复查需 Windows、现有 Node 依赖和已缓存 Rust 工具链。仓库根执行以下命令，测试只使用临时 SQLite、Node stdio 夹具与合成文件。不要把生成的 EXE 放到含旧数据库的目录。

```powershell
npm.cmd run build
node --test apps/desktop/test/*.test.mjs apps/desktop/src-tauri/tests/desktop.test.mjs
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --release --locked --offline -- --nocapture
cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml --release --locked --offline
```

　　真实工程准入仍需 Runtime 安全复核、工程权限契约独立复核、Windows 环境确认、隔离仓库确认和 Human 专项授权。严格 Medium IL、真实 Provider 中断及原生工程审批均未验证。PID 重用测试用相同 PID 不同创建时间模拟。实际后代进程退出、junction 和硬链接已测，普通 symlink 创建受 Windows 1314 限制。
