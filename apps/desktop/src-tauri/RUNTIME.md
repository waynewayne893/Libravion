# Native Runtime v1 · Neon 接口

　　工作台打开后，在本地数据、adapter 与 harness 能力均已读取且满足启动条件时自动调用一次 connect({events})（不自动发送、不自动建会话）；用户也可手动重连。一次 connect 建立一个 Channel 和一个 runtimeId，返回 {runtimeId, epoch, models}。send_text({runtimeId, catalogEpoch, requestId, session, model, effort, prompt}) 仅在用户确认时调用一次，requestId 为每次确认生成的唯一 UUID。disconnect({runtimeId}) 由用户手动断开时释放。reconcile({runtimeId, session}) 只核对历史，不提交输入。忙时拒绝并发，不排队。

　　事件 v1 采用 {version, runtimeId, seq, kind, sessionId, requestId, threadId, turnId, data}。未知关联为 null，按 (runtimeId, seq) 排序去重。seq 从 1 开始，连接内递增。事件为即时通知，缺口需刷新 workspace，不能据此重发。会话记录来自 SQLite，只有 thread.resumed 表示本次原生接续通过检查。

## 事件和状态

| kind | 来源及 data |
| --- | --- |
| runtime.connecting / connection.failed | 连接要求及启动检查失败 |
| process.started / connection.initialized / initialization.failed | 子进程 pid、协议握手、握手或发现失败 |
| runtime.ready / session.checking | 目录已可用或回到空闲、开始检查指定会话 |
| account.checked / resource.checked / models.checked | 已登录 ChatGPT、普通额度允许、目录复验一致。对账只检查登录 |
| thread.started / thread.resumed / request.rejected | 新线程、原生 ID 和最新轮次核对成功、发送前检查失败 |
| turn.started / text.delta / provider.activity | 已取得并落库 Turn ID、{itemId,text}、{method,itemType,itemId}。活动只转发 userMessage 和 agentMessage 的开始与结束 |
| turn.completed / turn.failed / turn.unknown | 回复已提交 SQLite、原生失败或中断 {status}、本地无成功提交且需核对。失败后可同时出现本地未知状态 |
| reconciliation.started / reconciliation.completed / reconciliation.blocked | 人工触发，核对成功才回写。runtimeId 指观察进程，原请求进程仍在 SQLite |
| runtime.closing / process.exit / process.unknown / runtime.disconnected | {reason}、已确认 {pid,code,forced}、退出未确认、已释放。退出未确认时禁止新连接 |

　　Neon 在调用 connect 之前绑定 events.onmessage。使用 src/runtime.ts 的 eventCursor 按连接消费，隔离过期运行时并以 requestId 路由文本。不要按相同文本去重，协议增量没有偏移量。刷新 workspace 后使用已落库的完整回复替换暂存文本。总线不持久化原始通知、文本增量或推理内容。勿将包含提示与回复的工作区作为日志上传。

## 门禁和恢复

　　同一宿主仅一个发送者。发送前校验运行目录、访问状态、目录代次、模型能力、登录和普通额度，核对只读沙箱、网络关闭、禁止审批及线程空闲。已有线程经 thread/resume 和 thread/turns/list 核对最新已完成 ID，再以 thread/read 复查状态。外部客户端仍能在检查与提交之间改变线程，不能跨客户端原子互斥。

　　SQLite v3 添加 runtime_id 和唯一 request_id。原生提交前写 pending，收到确认立刻记录 native_id。异常留下 unknown，重启将 pending 转为 unknown。手动核对要求最新轮次已完成、完整消息且 ID 匹配。丢失回执时依赖原生 userMessage.clientId 与 requestId 一致。旧记录无请求键、冲突、无完整文本或失败轮次继续锁定，不提供强制解锁。断开不等于取消远端任务。连接保持至退出软件或手动断开（不因空闲、切换 Agent 或会话而释放）；maintain 继续每 2 秒确认进程退出/拒绝意外请求，但不再做空闲回收。异常断线仅在无未决轮次且旧进程退出已确认时允许一次有限重连（只连接，不重发消息）。运行中禁止关闭窗口或并发断开，写入、RPC 与流等待上限分别为 5、35、120 秒。

　　关闭宿主后备份整个旧工作区，在新目录验证副本。旧 EXE 不读取 v3 库。离线回归使用 npm run build、node --test apps/desktop/test/*.test.mjs apps/desktop/src-tauri/tests/desktop.test.mjs 和 cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --release --locked --offline。协议依据本机 0.175.0 与 0.177.4 生成类型。真实连接和推理须另行授权。
