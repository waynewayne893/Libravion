# MVP-1 · Native Preview 三 Agent 通用工作台（Human 手动实验路径）

Task: [waynewayne893/Libravion#23](https://github.com/waynewayne893/Libravion/issues/23) · stage=implementation · attempt=1
Branch: `dsh/mvp-triple-agent-001` · fixed input `634ebd8bc03fd62938bff0bd932ec0d6891a514a`

本轮交付的是 **Human 手动操作的本地 Native Preview**：Codex 沿用既有 Native Runtime；
DeepSeek Harness 与 Antigravity 复用共享的 ACP 传输/会话客户端（`agent_adapter::dsh_acp`），
补上各自官方 CLI 的固定启动、动态配置、流式事件、取消、显式恢复与最小只读额度。
它不是生产准入，不接 M4/M5 调度，不声明 OS 沙箱或完整停止证明。

## 硬边界（保持原样）

- #22 的 `APPROVED_MANIFEST_SHA256 = None`、`dsh_live` Host / Gate / Ledger、#21 的 DSH Native
  协议与 `dsh_native` fixture 均未修改；Production Admission / Engineering Write 仍为 BLOCKED。
- Native Preview 不调用 M4/M5、不注册调度、不写 SQLite v7 / ownership / reservation / quota ledger。
- 不自动启动任何进程：只在 Human 点击「连接 …」后建立一条 ACP stdio 连接；默认没有连接，没有发送。
- WebView 只能提交带 `deny_unknown_fields` 的 `Request`：没有任意命令、可执行路径、cwd、环境变量。
  启动命令/参数/工作目录/环境由 Rust 宿主固定。
- 所有权限请求由客户端回复 `outcome: cancelled`（不自动批准、不自动继续）；任何 tool / subagent /
  未知 sessionUpdate 都会让该轮协议失败并进入 UNKNOWN 锁。这只是客户端的文本意图约束，
  **不是 OS 沙箱，也不证明 provider 侧没有 hooks/MCP/自动放行的动作**：`effectiveIsolationProven=false`、
  `providerExecutionStopConfirmed=false`。真实账户、真实工具边界的验证留给 Human 后续单独授权。
- 不保存/转发私有思考：既有 `StdioAcpTransport` 在非 live 读路径直接丢弃 `agent_thought_chunk`；
  synthetic 测试用 marker 验证 snapshot 与磁盘文件均不含它。
- 不自动重发：UNKNOWN 锁随 JSON 持久化；重启、重连、list 都不会清锁或补发。只有「只读核对并解除本地锁」
  在 `session/list` 仍包含该会话、且新连接没有未决轮次时才允许；它不代表原轮次成功或停止。
- 无新增付费 API 或凭据；只复用现有安装与现有账户文件/登录态。

## Native Preview 后端

模块：`src/native_preview/mod.rs`（测试 `src/native_preview/tests.rs`，合成对端 `tests/native-preview-peer.mjs`）。
Tauri 命令：`native_preview_request(request, events)`。状态文件：`<exe>/workspace-v1/native-preview/preview.json`
（schema 1，原子写）。

### 固定启动规格（参考 Orca 固定版本）

来源：`stablyai/orca@5f8f45dfdefc76b3ee165eac29b1ff744afe6b5a`（MIT，Copyright (c) 2026 Lovecast Inc.），
重点阅读 `src/main/dsh/dsh-acp-launch-spec.ts`、`src/main/acp/acp-dialects/dsh-dialect.ts`、
`src/main/acp/launch/acp-launch-registry.ts`、`src/main/antigravity/antigravity-acp-launch-spec.ts`、
`src/main/rate-limits/providers/antigravity/antigravity-usage-response.ts`。仅参考协议/启动事实，未复制其源码。

| Agent | 固定命令 | 固定参数 | 固定 cwd | 环境（仅宿主 allowlist） |
| --- | --- | --- | --- | --- |
| DSH | 只读探测到的 `DeepSeek Harness.exe` | `--expose-internals <app.asar/.../dsh-desktop-host/lib/cli.js> --profile acp`（等价官方 `dsh --profile acp`） | `<workspace-v1>/native-preview/workspaces/dsh` | allowlist；`ELECTRON_RUN_AS_NODE=1`；不继承 `DSH_PERMISSION_MODE`、`ORCA_*`、API key/token |
| Antigravity | `%LOCALAPPDATA%\agy\bin\agy.exe` | `acp --stdio --disable-telemetry`（AGY 1.5.32 专项手工实测过的参数） | `<workspace-v1>/native-preview/workspaces/antigravity` | allowlist；`AGY_CLI_DISABLE_AUTO_UPDATE=true`；不继承 `ORCA_*`、API key/token |

- 环境 allowlist 见 `preview_env`：系统/用户目录、Windows 基础运行变量、代理/证书变量、`DSH_HOME`、
  `DSH_AGENTS_HOME`、`GEMINI_HOME` 等；不接受 WebView 输入。既有登录目录由这些变量/用户目录沿用。
- 进程生命周期：`ProcessTree::spawn`（Windows Job，KILL_ON_JOB_CLOSE）→ `StdioAcpTransport::attach`。
  断开时先 `client.shutdown()` 再 `TerminateJobObject` 并等待 `ActiveProcesses == 0`；无法证明则保留所有权并返回错误。
  窗口关闭前会先尝试关闭 Preview 连接（若正在发送则阻止关闭）。
- 连接初始化要求 ACP `protocolVersion=1` 且声明 `session/list` + `session/resume`；不满足则关闭进程并拒绝。
- 每个 Agent 一条连接、若干独立会话；同一连接同时只有一个活动 prompt（由 `Host` 串行），
  cancel 通过独立 mailbox 不等待发送锁。

### 操作

`status` / `connect` / `disconnect` / `new` / `list` / `resume` / `select` / `send` / `cancel` /
`reconcile` / `quota`。每个操作返回新的 snapshot（含两个 Agent 的连接状态、hello、jobActive、next，以及
持久化会话的 history/config/locked/open/present）。

- **动态模型与思考强度**：模型/强度只来自该会话 ACP 返回的 `configOptions`，`select` 只接受当前目录中
  声明的值，并核对回执。DSH 使用既有严格 `set_config_option`；Antigravity 使用新增的
  `set_config_option_relaxed`：必须确认所选 selector 且模型目录不变，允许模型切换后依赖的
  `thought_level` 目录/当前值刷新（AGY 手工实测行为）。`mode` 等其他 selector 不暴露。
- **resume**：显式人工动作；先 `session/list` 且 cwd 必须匹配，再 `session/resume`。Antigravity 的
  `session/resume` 可能只 ACK 不带 `configOptions`，此时回退绑定本地已持久化的已验证 catalog
  （新增 `resume_session_with_catalog`）；若没有已存 catalog 则失败，不臆造配置。
- **流式事件**：在既有 `prompt_streaming` 的 50ms tick / 每帧观察器上，只发布已校验文本的增量、
  usage 快照和状态事件（registered / delta / usage / terminal / committed / cancelRegistered /
  unknown / notSent）。不是 raw token stream，不保留私有思考。前端按 agent/runtime/transport/session/
  request/sequence 过滤迟到/外来事件。
- **取消**：`cancel` 只登记 mailbox（`{queued:true, stopConfirmed:false}`），在下一 tick 调既有
  `session/cancel` 通知；`stopReason=cancelled` 与 `stopConfirmed=false` 分开。取消不解除 UNKNOWN。
- **UNKNOWN 与重启恢复**：发送前把 pending 轮次原子写盘（含请求身份），进程/应用崩溃后载入时一律变
  `unknown` 并 locked。协议错误/断线/超时同样 locked，且该连接被阻塞；UI 要求断开重连。
  重连后可 `reconcile`（只读 list 确认会话存在）解除本地锁，然后仍需显式 `resume` 才能发送。
- **最小额度**：DSH 始终 UNKNOWN（没有已核验接口）。Antigravity 仅在用户点击后运行固定
  `agy usage --json` 并解析 `status=SUCCESS / command.name=usage / command.data.groups[].buckets[]`
  的 `remaining_fraction` / `window` / `reset_time`（disabled 跳过；`num_turns>0` 拒收）；
  只读历史快照，非账单。Codex 不改既有连接：发送前继续使用既有 `account/rateLimits/read` 的
  `ordinaryUsageAllowed` 门禁；Preview 不新增 Codex 额度读取。
- **拒绝任意注入**：`Request` 的未知字段（如 exe/cwd/env）反序列化失败，前端只发送 `op/agent/id/key/value/request/text`。

## 前端

- `src/NativePreview.tsx`：顶层导航新增 **Native Preview**（Workspace / Control Center / DSH Native 保留）。
  三个 Agent 标签：Codex（既有 Native 连接的摘要与「前往 Codex 原生会话」入口）、
  DeepSeek Harness · ACP Preview、Antigravity · ACP Preview。
- 每个 ACP Agent 标签有独立会话列表（本地 id + 状态：已打开 / 待恢复 / UNKNOWN 锁 / 未在原生清单）、
  连接/断开、新建、核对清单、恢复、只读核对解除本地锁、动态模型/强度、消息流、取消本轮、
  额度区与人工边界/UNKNOWN 告警。草稿按会话保存，发送成功后仅清空实际发送的草稿。
- `src/nativePreviewModel.ts`：纯类型与标签/守卫（`previewSendGuard` 等）；stream 事件做前缀/身份/
  序号过滤，迟到与外来事件不显示。
- 样式在 `src/desktop.css` 的 Native Preview 段；不改变既有页面设计语言。

## 验证（合成对端，零真实推理）

新增测试覆盖：默认不启动/不自动发送、无任意启动/环境字段；DSH 动态模型/强度与流式持久化；
AGY 模型切换刷新 effort、`thought_level`、resume 无 configOptions 回退；会话隔离与重启后显式恢复；
crash → UNKNOWN → 重连 → list 核对 → 显式 resume；tool/subagent 事件不冒充成功；权限请求一律
`cancelled`；发送中取消只登记不回执停止证明；额度解析及 DSH UNKNOWN；环境 allowlist 与私有思考不落盘。

命令（在 `apps/desktop` 与 `apps/desktop/src-tauri` 执行的完整记录见 `reports/mvp-triple-agent-001/`）：

- `npm run build`（tsc --noEmit + vite build）
- `node --test --test-concurrency=1 test/*.test.mjs src-tauri/tests/desktop.test.mjs`
- `cargo test --release --locked --offline -- --test-threads=1`
- `python -B apps/desktop/src-tauri/tests/safety_sql.py`
- `cargo build --release --locked --offline`

**未验证 / 限制**：未启动真实 DSH 或 AGY 进程、未使用真实账户、未发真实 prompt、未验证真实 ACP
rc.3/1.5.32 线上的 Preview 行为；合成对端只验证代码路径。无 OS 沙箱/严格 Medium IL 证明，
无完整进程树停止确认；Antigravity 的 hooks/MCP/自动策略和 DSH 既有全局配置未纳入本轮验证。
真实三 Agent 连通以 Human 后续单独授权的实机 smoke 证据为准。

## 复用与许可

- 既有 Libravion #21 `src/agent_adapter/dsh_acp.rs` 的 `AcpClient` / `StdioAcpTransport` /
  `AcpConfigCatalog` / `AcpPromptProgress` 等：本轮只增补 `set_config_option_relaxed` 与
  `resume_session_with_catalog` 两个 Preview 专用方法，未改变 DSH Live 严格路径。
- Orca 固定参考：MIT License，Copyright (c) 2026 Lovecast Inc.；
  `https://github.com/stablyai/orca/tree/5f8f45dfdefc76b3ee165eac29b1ff744afe6b5a`。借鉴的是启动参数、
  环境清洗、配置目录语义、resume 偏好与 AGY usage 输出形状；Rust 实现为本仓库原创。
- AGY Native Integration Lab 移交（`LIBRAVION-AGY-NATIVE-POC-HANDOFF.zip`，本地专项）：CLI 1.5.32
  真实手工探针结果与 `agy-local-acp-reference-v0.1`（独立 Node stdlib 参考）中的 ACP 事件/错误语义。
  参考原型未复制进产品；本轮未重跑任何真实 AGY/DSH 探针。
