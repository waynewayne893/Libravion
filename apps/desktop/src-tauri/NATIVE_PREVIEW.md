# MVP-1 · Native Preview 持久连接三 Agent 通用工作台

Issue: [waynewayne893/Libravion#23](https://github.com/waynewayne893/Libravion/issues/23)
当前任务：LIBRAVION-MVP-TRIPLE-AGENT-CONNECTION-001（单 Agent、attempt 1）。
固定输入：`1cbaeb049f16e04128a38bfd365a21008bbad009`（此前实现 `19439a4ad811f3df149d7f1bae4c98845b148f32`）。
分支：`dsh/mvp-triple-agent-connection-001`。

本轮只做两件事：把三个 Agent 改为**随工作台存活的持久连接**（取消 Codex 15 分钟空闲回收、自动初始化、有限重连），
以及用 AGY 官方配置隔离解决 GrokBuild 指出的用户全局 hooks 实机阻断。生产准入边界保持不变。

## 硬边界（保持原样）

- #22 的 `APPROVED_MANIFEST_SHA256 = None`、`dsh_live` Host / Gate / Ledger、#21 的 DSH Native
  协议与 `dsh_native` fixture 均未修改；Production Admission / Engineering Write 仍为 BLOCKED。
- Native Preview 不调用 M4/M5、不注册调度、不写 SQLite v7 / ownership / reservation / quota ledger。
- **自动初始化只建立连接，不自动发送 prompt、不自动创建会话、不自动恢复会话。**
  仅 Human 点击「发送消息」才提交文本；发送前仍需显式 `resume`（重连/重启后 `open=false`）。
- WebView 只能提交带 `deny_unknown_fields` 的 `Request`：没有任意命令、可执行路径、cwd、环境变量。
  启动命令/参数/工作目录/环境由 Rust 宿主固定。
- 所有权限请求由客户端回复 `outcome: cancelled`（不自动批准、不自动继续）；任何 tool / subagent /
  未知 sessionUpdate 都会让该轮协议失败并进入 UNKNOWN 锁。这不是 OS 沙箱：`effectiveIsolationProven=false`、
  `providerExecutionStopConfirmed=false`。真实账户、真实工具边界仍需 Human 后续单独授权。
- 不保存/转发私有思考：既有 `StdioAcpTransport` 在非 live 读路径直接丢弃 `agent_thought_chunk`。
- 不自动重发：UNKNOWN 锁持久化；重启、重连、`list` 都不清锁或补发。只有「只读核对并解除本地锁」
  在 `session/list` 仍包含该会话且新连接没有未决轮次时允许；它不代表原轮次成功或停止。
- 无新增付费 API 或凭据；只复用现有安装与现有账户文件/登录态。

## 持久连接（本轮新增）

### 打开工作台即初始化

- `Desktop` 启动后，本地数据 / adapter / harness 能力都读取完成时，调用一次既有 `connect` 流程
  （同一 Channel、同一 `connectCodex` 代码路径）；每个宿主生命周期只自动尝试一次，不再循环重试。
  未满足条件时在界面显示「Codex 未自动初始化：<原因>」，现有「连接 Codex」按钮仍是人工恢复入口。
- `NativePreview` 组件从应用启动即挂载（在 Workspace / Control Center 时仅隐藏），
  boot 先 `status` 再 `autoStart`。`native_preview` Host 的 `autoStart` 每个 Host 生命周期只执行一次：
  对 **已配置且满足启动安全条件** 的 Agent 并行（`std::thread::scope` + 分阶段连接）初始化；一个失败只写该
  Agent 的 `lastError`，不影响另一个。`autoStart` 不创建会话、不发 prompt。
- `connect_agent` 在锁外完成进程启动/initialize/list（仅用锁标记 `connecting`），所以 DSH 与 AGY 的初始化
  互不阻塞，UI 也不会被连接过程阻塞。
- 启动安全条件：
  - DSH：只读探测到官方 `DeepSeek Harness.exe` + 应用内 ACP CLI（`dsh --profile acp`）。
  - Antigravity：官方 CLI 存在，且本仓库拥有的隔离 AGY home 通过只读审计（见下节）。
- Host 侧操作员/测试开关 `LIBRAVION_NATIVE_PREVIEW_AUTOSTART=0`：仅用于无 Provider 的隔离 GUI 冒烟，
  设置后 autoStart 不启动任何进程，只把诊断写入两个 Agent 的 `lastError`；WebView 无法设置环境变量。

### 切换不释放 Runtime

- Codex 的 15 分钟空闲回收已移除（`native::Registry::maintain` 只保留进程退出/传输故障/未授权请求检查）。
  连接保留到显式「断开 Codex」、窗口关闭、确认的进程退出或协议故障。
- 切换 Agent 标签、切换会话、切换 Workspace / Control Center / Native Preview 视图都不会调用
  `disconnect` 或关闭 ACP 连接；前端只在用户明确点击断开时断开。
- Preview 连接保存在 Host 的 `connections` 中；切换标签/会话不发送任何连接操作。

### 异常断线的有限重连

- Codex（前端生命周期纯函数 `connectionLifecycle.ts`）：只在 `phase === exited_abnormal`、
  `process.state === exited`、`process.treeConfirmed === true`、关闭原因 `exit`/`transport`、
  无未决轮次（`unresolved`、`sessionTurns` 无 running/unknown、无 activeTurnBinding）、无
  `unauthorizedToolDetected`/Stop Unknown、未用过自动重连时，执行 **一次** 自动 `connectCodex`。
  它只重连，不调用 `send_text`；`autoReconnectUsed` 在本次连接周期内置位，第二次异常退出需要人工恢复。
  人工点击「确认连接」才会重置该一次性预算。
- ACP（`native_preview::Host::status`）：只把 `job.active() == Ok(0)` 视为已确认旧进程退出；若存在
  UNKNOWN/pending 锁、活动 prompt 或已手动断开，则只清理死连接并记录 `lastError`，**不重连**。
  否则 `auto_reconnect_used` 置位后做一次 `connect_agent`。重连后的会话 `open=false`，仍需人工
  `resume`；历史不重放、不自动重发。前端每 2.5 秒静默 `status`（仅空闲时）让 Host 有机会发现死进程并重连；
  新快照会丢弃迟到/过期的轮询回包。
- 连接失败会在对应 Agent 的诊断文本与 `lastError` 中展示；人工恢复入口为「连接/重新连接 …」按钮，
  不会自动重试第二次。

## AGY 官方配置隔离（解决 GrokBuild 阻断）

GrokBuild 复核实机阻断：用户 `~/.gemini/config/hooks.json`（Orca 安装的 Pre/PostInvocation、Stop、
PreToolUse/PostToolUse 命令钩子）以及插件 hooks 会在全局 config 下被 AGY 加载；仅回复 ACP permission
`cancelled` 不能阻止这些进程内 hooks。

官方能力（只读核验 `agy acp --help`）：

- `--gemini-dir  Path where Gemini files are stored (default .gemini)`
- `--app-data-dir  Path where application data is stored (default antigravity-cli)`
- 没有发现单独的 `--disable-hooks` / `--no-hooks` 开关。

本轮采用**官方 `--gemini-dir` + `--app-data-dir` 隔离 home**，不修改用户全局配置、不复制凭据：

- 固定隔离目录：`<exe>/workspace-v1/native-preview/antigravity-home/gemini`，
  `--gemini-dir` 指向它，`--app-data-dir antigravity-acp`（沿用 Orca 的官方 app-data 目录名），
  同时设置子进程 `GEMINI_HOME` 为该隔离目录（父进程值被清除）。
- AGY 启动参数：`agy.exe acp --stdio --disable-telemetry --gemini-dir <owned> --app-data-dir antigravity-acp`。
  不传 `--dangerously-skip-permissions`。
- **只读审计**（`agy_safety_check`）：启动前检查隔离路径链不含 reparse/symlink；隔离 home 的
  `config/hooks.json` 若含非空 hooks、`config/plugins/**/hooks.json` 有非空 hooks、
  `config/config.json` 有非空 `plugins` 对象、`config/mcp_config.json` 非空，都会返回明确阻断原因，
  该 Agent 的 autoStart/显式连接都被拒绝（仅 AGY 被阻断，Codex/DSH 不受影响）。
- 只读诊断 `snapshot.agents.antigravity.install.isolation` 暴露 `mode=official-gemini-dir`、
  `geminiDir`、`appDataDir`、`safe`、`blockedReason`、`globalHooksPresent`、说明文字。
  本轮机器上用户全局 hooks 存在（`globalHooksPresent=true`），但不在隔离 home 的路径中，用户文件未改动。
- 局限：`--gemini-dir` 隔离的官方语义来自 AGY 自己的 acp help 与 Orca 固定参考
  (`antigravity-agy-orca-home.ts` 的 `agyOrcaHomeArgs` / `ANTIGRAVITY_ACP_HOME`)；**本轮未启动真实 AGY 进程
  验证全局 hooks 在实机上确实不被加载**。隔离 home 使用全新登录状态（不复制用户登录文件/凭据）；
  是否需要人工在隔离 home 登录由 Human 后续实机授权决定。若实机仍出现 hook 执行或未知工具事件，按
  UNKNOWN 处理并停止，不点击解除本地锁，不宣称为强隔离。
- 未修改用户 `~/.gemini` 任何文件；未移动/删除 hooks；未扩大 trustedWorkspaces。

## Native Preview 后端（既有 + 本轮变更）

模块：`src/native_preview/mod.rs`（测试 `src/native_preview/tests.rs`，合成对端 `tests/native-preview-peer.mjs`）。
Tauri 命令：`native_preview_request(request, events)`（新增 `op=autoStart`；`status` 会在返回快照前
检测已确认退出的本地 job 并触发有限重连）。状态文件：`<exe>/workspace-v1/native-preview/preview.json`
（schema 1，原子写）。

固定启动规格（DSH 未改）：`DeepSeek Harness.exe --expose-internals <app.asar/.../dsh-desktop-host/lib/cli.js>
--profile acp`，`ELECTRON_RUN_AS_NODE=1`，allowlist env，cwd `workspaces/dsh`；
AGY 使用上述隔离 home 参数。环境 allowlist 在 `preview_env`，不再继承 `GEMINI_HOME`（AGY 显式设置为隔离路径）、
`DSH_PERMISSION_MODE`、`ORCA_*`、API key/token。

快照新增 agent 字段：`connecting`、`lastError`、`safeToStart`、`autoReconnectUsed`、`manualDisconnect`；
`mode` 改为 `persistent-preview`，并带 `autoStartDone`。其余操作语义（new/list/resume/select/send/cancel/
reconcile/quota、UNKNOWN 持久化、权限一律 cancelled、工具事件使轮次 UNKNOWN、AGY usage 只读解析、
DSH UNKNOWN、Codex 沿用既有 ordinaryUsageAllowed）保持上一版。

### 复用与许可

- 既有 Libravion #21 `src/agent_adapter/dsh_acp.rs` 的 `AcpClient` / `StdioAcpTransport` /
  `AcpConfigCatalog` / `AcpPromptProgress` 等：此前版本的两个 Preview 专用方法
  （`set_config_option_relaxed`、`resume_session_with_catalog`）保持，未改变 DSH Live 严格路径。
- Orca 固定参考：`stablyai/orca@5f8f45dfdefc76b3ee165eac29b1ff744afe6b5a`（MIT, Copyright (c) 2026
  Lovecast Inc.）。本轮额外参考 `antigravity-agy-orca-home.ts`、`antigravity-session-origin.ts`、
  `antigravity-host-acp.ts` 的官方隔离 home 用法（`--gemini-dir` / `--app-data-dir` 与
  `antigravity-acp` 目录名）；Rust 实现为本仓库原创，未复制第三方源码。
- AGY Native Integration Lab 移交：CLI 1.5.32 手工实测；本轮以 `agy acp --help` 只读确认官方隔离参数。

## 前端

- `src/NativePreview.tsx`：启动即 `status` → `autoStart`（每个挂载一次）；空闲时 2.5s 静默 `status`
  触发 Host 的死进程检测；所有快照更新带序号防止过期轮询覆盖新操作结果。三个 Agent 标签保留；
  显示 `connecting`/`lastError`/`safeToStart` 诊断、隔离 home 说明与自动重连提示；
  手动「连接/重新连接」「断开」、恢复、只读核对、模型/强度选择、发送、取消、额度仍可用。
- 文案从「Human 手动操作」更新为「持久连接：自动初始化已配置且满足启动安全条件的 Agent · 保持连接至退出软件」；
  `PREVIEW_NOTICE` 明确：不自动发送/重发、不自动恢复会话、不继承生产准入、无 OS 沙箱、AGY 官方隔离 home。
- `src/connectionLifecycle.ts`：Codex 自动连接/有限重连的纯条件函数（`codexAutoConnectBlock`、
  `codexAutoReconnectBlock`），`Desktop.tsx` 的 effect 使用它们，无子 Agent/无调度。

## 验证（合成对端，零真实推理/零真实 DSH/AGY 进程）

- Rust：`cargo test --release --locked --offline -- --test-threads=1` → **200 passed / 0 failed / 1 ignored**
  （ignored 为既有本机 DSH ASAR 只读探测）。新增：autoStart 一次性与失败隔离、确认退出后单次有限重连
  不重发、确认退出不重连的未知轮次锁、手动断开不自动重连、AGY 官方隔离参数与不安全 home 阻断。
- Node：**93 tests / 93 pass / 0 fail**（20 个测试文件，含新增 `connection-lifecycle.test.mjs` 3 项、
  `desktop-connection.test.mjs` 1 项；既有 Native Preview 4 项更新为 autoStart 场景）。
- `python -B apps/desktop/src-tauri/tests/safety_sql.py` → 102 statements prepared / OK。
- `tsc --noEmit` 通过；Vite 生产构建通过（本轮本地沙箱因禁止 esbuild 子进程，用
  `vite build --configLoader native` + 本地 TypeScript 转译 shim 完成 transform；生产 JS 未压缩，
  产物大小约 2.4 MB；未改仓库源码依赖，仅本地 node_modules 测试适配）。
- Windows Release：`cargo build --release --locked --offline` 生成候选 EXE；
  产物、哈希与日志见本地 `reports/mvp-triple-agent-connection-001/`（不入 Git）。
- 隔离 GUI：本轮环境 WebView2 在非授权沙箱下无法创建（HRESULT 0x8000FFFF），且既有权限通道无响应，
  故未能重新完成 GUI 冒烟；`GUI 冒烟脚本` 已更新为无 Provider 的 AutoStart-off 版本，待 Human 在有桌面
  权限环境复跑。既有组件测试作为 UI 证据。

**未验证 / 限制**：未启动真实 DSH 或 AGY 进程、未使用真实账户、未发真实 prompt、未实测真实 ACP
rc.3 / AGY 1.5.32 线上 Preview 行为（合成对端只验证代码路径）。未实机确认 AGY `--gemini-dir`
隔离后全局 hooks 不加载、未验证隔离 home 的登录方式与真实账户可用性。无 OS 沙箱/严格 Medium IL 证明，
无完整进程树停止确认；Antigravity hooks/MCP/自动策略与 DSH 既有全局配置未纳入本轮验证。
真实三 Agent 连通以 Human 后续单独授权的实机 smoke 证据为准。
