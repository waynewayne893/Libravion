# MVP-1B · Native Preview 持久连接三 Agent 通用工作台（定向收敛）

Issue: [waynewayne893/Libravion#23](https://github.com/waynewayne893/Libravion/issues/23)
当前任务：LIBRAVION-MVP-1B-TRIPLE-AGENT-CONNECTION-001（单 Agent；承接上轮持久连接候选）。
固定输入：`0805dd82c2586378583bdd385b42045a8762b045`（上一实现 `a1b1bc6174fe3cf457f4588a6553de7efffd3c06`；上上输入 `1cbaeb049f16e04128a38bfd365a21008bbad009`）。
分支：`dsh/mvp-triple-agent-connection-001`。状态：**READY FOR INDEPENDENT REVIEW**（review / acceptance 仍 pending）。

MVP-1B 定向修复：关闭/connecting 并发、统一无 Provider GUI 测试开关、AGY 未证明时的独立阻断、
干净可复现标准构建，以及启动即退出/连接中退出/异常重连/UNKNOWN/手动断开/重复挂载回归。
生产准入门禁和真实账户边界保持不变。

独立验收 **REQUEST CHANGES** 两项小修（同分支）：no-provider 下 AGY「读取只读额度」的后端门禁前移到创建工作目录 / 启动 CLI 之前，前端同步禁用并说明原因；GUI 冒烟脚本改用稳定的 aria-label/id 定位控件，并且只在其余断言通过、窗口正常关闭且退出码 0 后才打印 PASS。

## 硬边界（保持原样）

- #22 的 `APPROVED_MANIFEST_SHA256 = None`、`dsh_live` Host / Gate / Ledger、#21 的 DSH Native
  协议与 `dsh_native` fixture 均未修改；Production Admission / Engineering Write 仍为 BLOCKED。
- Native Preview 不调用 M4/M5、不注册调度、不写 SQLite v7 / ownership / reservation / quota ledger。
- **自动初始化只建立连接，不自动发送 prompt、不自动创建会话、不自动恢复会话。**
  仅 Human 点击「发送消息」才提交文本；发送前仍需显式 `resume`（重连/重启后 `open=false`）。
- WebView 只能提交带 `deny_unknown_fields` 的 `Request`：没有任意命令、可执行路径、cwd、环境变量。
  启动命令/参数/工作目录/环境由 Rust 宿主固定。`LIBRAVION_GUI_NO_PROVIDER`
  与 `LIBRAVION_AGY_ISOLATION_PROVEN` 只由宿主环境读取，WebView 不可设置。
- 所有权限请求由客户端回复 `outcome: cancelled`（不自动批准、不自动继续）；任何 tool / subagent /
  未知 sessionUpdate 都会让该轮协议失败并进入 UNKNOWN 锁。这不是 OS 沙箱：`effectiveIsolationProven=false`、
  `providerExecutionStopConfirmed=false`。真实账户、真实工具边界仍需 Human 后续单独授权。
- 不保存/转发私有思考：既有 `StdioAcpTransport` 在非 live 读路径直接丢弃 `agent_thought_chunk`。
- 不自动重发：UNKNOWN 锁持久化；重启、重连、`list` 都不清锁或补发。只有「只读核对并解除本地锁」
  在 `session/list` 仍包含该会话且新连接没有未决轮次时允许；它不代表原轮次成功或停止。
- 无新增付费 API 或凭据；只复用现有安装与现有账户文件/登录态；未修改用户全局 hooks/plugins，未复制凭据。

## 持久连接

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
  - Antigravity：官方 CLI 存在、本仓库拥有的隔离 AGY home 通过只读审计，并且 **隔离已实机证明**
    （默认尚未证明 → 独立阻断，见下节）。

### 关闭工作台与 connecting（MVP-1B 修复）

- Host 新增 `closed` 闩锁与 `connecting` 覆盖（`Host::close`）：
  - 只要任一 Agent 处于 `connecting`，`close()` 返回 `false`，主窗口 `CloseRequested` 调用
    `api.prevent_close()`，**窗口不会在连接中退出**；连接落定后再次关闭会停止该连接并置 `closed=true`。
  - 关闭成功前不会置 `closed`，所以连接完成后第二次 close 仍能正常回收并 `stop_job` 确认进程退出。
  - 空连接状态下 `close()` 立即置 `closed`。之后 `autoStart` 是 no-op（不改变 `autoStartDone`），
    `connect` 返回错误，`status` 跳过死进程检测与自动重连；其余操作返回「工作台已关闭」。
  - 已排队但尚未开始的 `autoStart`/`connect` 看到 `closed` 直接返回/报错；`connect_agent` 在真正启动前
    再检查一次 `closed`；`open_connection` 成功但返回时发现 `closed` 会防御性 shutdown + `stop_job`，不注册。
  - 因此：退出期间不会在关闭后注册新连接、不会遗留子进程，`closed` 后也不会触发自动重连。
- 回归：`close_while_connecting_blocks_teardown_and_never_registers_after_close`（slow-init 对端）、
  `close_before_autostart_prevents_new_connections_after_exit`。

### 切换不释放 Runtime

- Codex 的 15 分钟空闲回收保持移除（`native::Registry::maintain` 只保留进程退出/传输故障/未授权请求检查）。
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
  新快照会丢弃迟到/过期的轮询回包。`closed` 或 `noProviderMode` 时前端不自动重连。
- 连接失败会在对应 Agent 的诊断文本与 `lastError` 中展示；人工恢复入口为「连接/重新连接 …」按钮，
  不会自动重试第二次。重复挂载 / React StrictMode 的 boot 用 generation 令牌丢弃第一次 effect；后端
  `autoStart` 又以 `auto_start_done` 锁保证幂等，重复挂载不会重复连接或重复启动 Provider。

## 统一无 Provider GUI 测试开关（MVP-1B）

- 宿主环境变量 **`LIBRAVION_GUI_NO_PROVIDER=1`**（operator/CI 开关，仅 Rust 宿主读取）：
  - `Desktop` 启动时调用新增 Tauri 命令 `gui_test_mode`；为 true 时不调用 Codex `connect`，
    显示「无 Provider GUI 测试模式：已禁止 Codex 自动初始化」，`连接 Codex` 按钮禁用。
    `connectCodex` 自身也有同一守卫（纵深防御）。
  - `native::Registry::connect` 在启动 Codex 子进程前拒绝连接并发出 `connection.failed`。
  - `native_preview::Host::autoStart` 对 DSH 与 AGY 都不启动，写入「无 Provider GUI 测试模式：已禁用自动初始化」；
    `connect_agent` 直接拒绝并记录 `lastError`；`connect` API 同样被拒。
  - `NativePreview` 快照新增 `noProviderMode`、`providerStarts`（`codex/dsh/antigravity`），
    每个 agent 增加 `startAttempts`；UI 显示横幅与三个 Provider 的启动次数，并禁用连接按钮。
  - `provider_stats.rs` 用进程级 `AtomicU64` 统计实际 spawn 前的启动尝试（Codex 在 `Registry::connect`
    守卫之后、`Server::open` 之前记录；DSH/AGY 在 `open_connection` 通过安全/safety/closed 检查
    后、`ProcessTree::spawn` 前记录）；另含 `agyUsage` 计数，仅在正常模式 `read_quota` 实际 spawn
    `agy usage --json` 前递增。
  - **AGY「读取只读额度」的后端门禁**：no-provider 时 `read_quota` 在访问 `agy_command_path`、
    `workspace(agent)` / `create_dir_all` 和 `Command::spawn` **之前**直接返回
    「无 Provider GUI 测试模式已禁用 AGY 只读额度查询…」；不创建工作目录、不更新 quota、不启动 CLI。
    前端 `NativePreview` 在 `noProviderMode` 下禁用「读取只读额度」按钮并显示原因
    「已禁用只读额度查询；后端在创建工作目录或启动 AGY usage CLI 前拒绝」。正常模式路径不变。
- 证据：Rust `no_provider_env_switch_proves_zero_provider_starts_in_a_fresh_process` 用隔离的子进程
  真实设置环境变量，断言首次快照 `providerStarts = {codex:0,dsh:0,antigravity:0}`、两 Agent
  `startAttempts=0`、无连接且 connect 被拒；并在子进程中调用 AGY quota，断言被拒且 `agyUsage=0`。
  `no_provider_quota_gate_rejects_agy_before_workspace_or_cli` 单独断言：请求返回错误、
  `workspaces/antigravity` 目录不存在、`agyUsage` 计数未变（启动入口未被调用）、quota 仍为 `notRead`。
  Node `desktop-no-provider.test.mjs` 用 `gui_test_mode=true` 断言 Codex `connect` 调用 0 次、
  Preview `connect` 调用 0 次、UI 显示 0/0/0 并禁用按钮；`native-preview.test.mjs` 的 no-provider UI 断言
  连接按钮用稳定 aria-label/id 且可禁用、AGY quota 按钮禁用、显示原因、`quota` 请求 0 次。
- 旧 `LIBRAVION_NATIVE_PREVIEW_AUTOSTART=0` 保留为兼容的 **仅 Preview** 开关（只禁止 DSH/AGY autoStart，
  不影响 Codex；新的统一开关优先）。两者都只禁自动初始化/启动，不写配置。
- REQUEST CHANGES 后按授权只跑一次无 Provider GUI 冒烟：普通沙箱窗口创建后因 WebView2 退出，
  标 **GUI BLOCKED**（未宣称 PASS）。脚本 `apps/desktop/scripts/no-provider-gui-smoke.ps1` 已改为
  用 `id`/`aria-label` 稳定定位连接与额度按钮并继续断言禁用；只有全部断言通过、正常关闭窗口且
  `ExitCode == 0` 才打印 NO-PROVIDER GUI SMOKE PASS。

## AGY 目录与 hooks 安全边界（MVP-1B 复核）

GrokBuild 复核实机阻断：用户 `~/.gemini/config/hooks.json`（Orca 安装的 Pre/PostInvocation、Stop、
PreToolUse/PostToolUse 命令钩子）以及插件 hooks 会在全局 config 下被 AGY 加载；仅回复 ACP permission
`cancelled` 不能阻止这些进程内 hooks。官方只读 `agy acp --help` 只有
`--gemini-dir` / `--app-data-dir`，没有发现单独的禁用 hooks 开关。

**AGY-NATIVE-002 结论：官方启动参数下的会话隔离已由进程打开追踪证明。额度读取仍然禁用。**
- 证明配置就是产品启动参数：`agy.exe acp --stdio --disable-telemetry --gemini-dir <owned> --app-data-dir antigravity-acp --include-default-customizations=false`。不设置 `GEMINI_HOME`。`LIBRAVION_AGY_ISOLATION_PROVEN` 不再被读取，也不能用来打开或关闭 AGY。
- 2026-12-18 在该参数下完成一次 `session/prompt`（回复 `OK`）。对子进程 `NtCreateFile` / `NtOpenFile` 的硬件断点先用本机打开用户 `hooks.json` 做了阳性对照，再观察 AGY。用户 `hooks.json`、`config.json`、`mcp_config.json`、plugins、skills、rules 与 `.orca` hook 脚本均为 0 次打开。追踪器能解析全部对象名（unresolved = 0）。
- 残余：同一次 prompt 打开了用户目录下的 `~\.gemini\antigravity\daemon`、`antigravity-ide\daemon`、`antigravity-backup\daemon` 目录对象，没有打开这些目录里的文件。这不是 hooks / plugins / MCP 加载。
- `agy usage --json` 没有上述隔离参数。同日追踪在读到额度结果之前就打开了用户 `~\.gemini\antigravity-cli\secplugins\config.json`，进程随即被终止。因此 `read_quota` 在创建工作目录和启动 CLI 之前拒绝，`isolation.quotaAllowed=false`，按钮保持禁用。
- `agy_safety_check` 仍然阻断隔离 home 里的非空 hooks、插件 hooks、用户插件条目、非空 mcp，以及工作目录祖先上的非空 `.agents/hooks.json`。官方 CLI 首次启动写入的唯一内置条目 `plugins.swarm.enabled=true` 不阻断；其他插件 id 或额外字段仍然阻断。
- 收到模型或权限模式变化后停止沿用原选择。只有支持回显的客户端在明确的 `session/set_config_option` 期间，才可接收同一会话的 `config_option_update`。若通知包含目录，必须与随后验证的 RPC 响应一致。发送后发生漂移会锁定原请求并标为 UNKNOWN，禁止自动重放。
- 按 [ACP v1 的计划通知](https://agentclientprotocol.com/protocol/v1/agent-plan) 展示当前请求的待办、进行中和完成数量。每次清单完整替换，空清单或无法核对的条目清除旧统计。最多核对 256 项。WS02 仅用空文本增量携带可选的 `planCounts`。不存储步骤文本、推理、工具参数或命令，不以完成数量作为执行或验收凭据。
- 会话标题和可用命令通知不改写工作台数据或权限。未获支持的工具执行、子 Agent 操作及异常帧仍按原协议拒绝或隔离。
- 不修改用户全局配置，不复制凭据。官方 CLI 会把钥匙串里的现有账户写进隔离 app-data 目录；该目录留在本机预览根下，不进入 Git。
- 若实机出现 hook 执行或未知工具事件，按 UNKNOWN 处理并停止，不点击解除本地锁，不宣称为 OS 沙箱。

## Native Preview 后端（既有 + 本轮变更）

模块：`src/native_preview/mod.rs`（测试 `src/native_preview/tests.rs`，合成对端 `tests/native-preview-peer.mjs`，
新增 `slow-init` 场景）。Tauri 命令：`native_preview_request(request, events)`（`op=autoStart`；
`status` 会在返回快照前检测已确认退出的本地 job 并触发有限重连）。新增 `gui_test_mode` 命令
（返回 `{noProvider, starts}`）与 `provider_stats` 模块。状态文件：`<exe>/workspace-v1/native-preview/preview.json`
（schema 1，原子写）。

固定启动规格（DSH 未改）：`DeepSeek Harness.exe --expose-internals <app.asar/.../dsh-desktop-host/lib/cli.js>
--profile acp`，`ELECTRON_RUN_AS_NODE=1`，allowlist env，cwd `workspaces/dsh`；
AGY（审计通过时）使用上述隔离 home 参数。环境 allowlist 在 `preview_env`，不设置也不继承
`GEMINI_HOME`、`DSH_PERMISSION_MODE`、`ORCA_*`、API key/token。

快照新增：顶层 `closed`、`noProviderMode`、`providerStarts`；agent 字段 `connecting`、`startAttempts`、
`lastError`、`safeToStart`、`autoReconnectUsed`、`manualDisconnect`；`mode=persistent-preview`，
并带 `autoStartDone`。其余操作语义（new/list/resume/select/send/cancel/reconcile/quota、UNKNOWN 持久化、
权限一律 cancelled、工具事件使轮次 UNKNOWN、AGY usage 只读解析、DSH UNKNOWN、Codex 沿用
`ordinaryUsageAllowed`）保持上一版。

### 复用与许可

- 既有 Libravion #21 `src/agent_adapter/dsh_acp.rs` 的 `AcpClient` / `StdioAcpTransport` /
  `AcpConfigCatalog` / `AcpPromptProgress` 等：此前版本的两个 Preview 专用方法
  （`set_config_option_relaxed`、`resume_session_with_catalog`）保持，未改变 DSH Live 严格路径。
- Orca 固定参考：`stablyai/orca@5f8f45dfdefc76b3ee165eac29b1ff744afe6b5a`（MIT, Copyright (c) 2026
  Lovecast Inc.）。参考 `antigravity-agy-orca-home.ts`、`antigravity-session-origin.ts`、
  `antigravity-host-acp.ts` 的官方隔离 home 用法；Rust 实现为本仓库原创，未复制第三方源码。
- AGY Native Integration Lab 移交：CLI 1.5.32。本轮在既有账户上跑了产品路径的最小真实会话，见 AGY-NATIVE-002 契约。

## 前端

- `src/NativePreview.tsx`：启动即 `status` → `autoStart`（每个挂载一次；StrictMode/重复挂载由 generation
  令牌去重，后端 auto_start_done 再保证幂等）；空闲时 2.5s 静默 `status` 触发 Host 的死进程检测；
  所有快照更新带序号防止过期轮询覆盖新操作结果。显示 `connecting`/`lastError`/`safeToStart` 诊断、
  AGY 隔离/proven 说明、`本宿启动次数` 与自动重连提示；`noProviderMode` 时显示 Provider 启动次数横幅并禁用连接。
- `src/Desktop.tsx`：自动连接 effect 等 `gui_test_mode`（缺失时按 false）；`noProviderMode=true` 时只显示
  诊断不连接；`connectCodex` guard 与按钮禁用；自动重连 effect 在 noProvider 模式不运行；
  其余持久连接/有限重连行为保留。`src/connectionLifecycle.ts` 纯条件函数未变。
- 新增 `src-tauri/src/provider_stats.rs`：统一开关解析 + 三 Provider 启动计数（仅宿主读写）。

## 干净、可复现的标准构建（MVP-1B）

上一轮的 Vite 构建/组件测试依赖未登记的 `node_modules` 临时修改（esbuild/Vite shim），本轮已全部撤销；
工作区 `node_modules` 恢复为与未改动的基线副本逐字节一致（esbuild main.js、Vite config chunk 哈希匹配）。
**标准 `npm run build` 现在在干净 node_modules 下可直接通过**：

- `apps/desktop/scripts/viteTsTransform.mjs`（仓库内、已登记）：使用已锁定的 TypeScript 依赖在进程内
  `transpileModule` TS/TSX（React automatic runtime），并提供 `nodeEnvDefine` 进程内替换
  `process.env.NODE_ENV`（React CJS 分支需要）；`vite.config.ts` 设置 `esbuild:false`、
  `environments.client.keepProcessEnv:true`、`build.minify:false`、`build.cssMinify:false`，
  从而不再触发 Vite esbuild 子进程（define 插件路径也被避免）。
- `apps/desktop/scripts/viteWindowsGuard.cjs`：tiny preload，**只在 win32** 跳过 Vite 首次 Windows
  realpath 查询里的可选 `exec("net use")`（本沙箱禁止 Node 子进程管道而直接抛 EPERM）；不改变其他任何命令。
- `apps/desktop/package.json`：`build` 改为 `tsc --noEmit && node --require ./scripts/viteWindowsGuard.cjs
  ../../node_modules/vite/bin/vite.js build --configLoader native`（`dev` 同步）；`--configLoader native`
  让 Node 直接加载 `vite.config.ts`，不经过 esbuild 打包配置。
- `test/componentHarness.mjs` 动态 `import('vite')` 前先 require 同一 guard，并复用
  `typescriptTransform` + `esbuild:false`；组件测试因此也在干净 node_modules 下工作。
- 标准构建产物（本地 dist）：`index.html`、`index-DyMKfV6v.js`（1,144,739 B，gzip 218.81 kB，**未压缩**）、
  `index-Br6Z0Zhf.css`（30,497 B）、`libravion-mark-dark-Fo34u6vZ.svg`（956 B）；无 node_modules 修改、未改 package-lock/依赖。
- 验证命令在普通机器上仍为标准命令；本沙箱因 `node --test` 的测试运行器会 spawn 子进程而改用
  “每个文件单独 `node <file>`”跑同一套测试（见下）。所有测试运行期间 node_modules 均为原样，无 shim。

## 验证（合成对端，零真实推理/零真实 DSH/AGY 进程）

- Rust：`cargo test --release --locked --offline -- --test-threads=1` → **207 passed / 0 failed / 1 ignored**
  （ignored 为既有本机 DSH ASAR 只读探测）。NativePreview 22 项（+6）：close during connecting、
  close before autoStart、no-provider 模式、AGY unproven 独立阻断、真实环境变量子进程零启动计数、
  no-provider AGY quota 后端门禁；`provider_stats` 开关解析 1 项；既有异常重连/UNKNOWN/手动断开保留。
- Node：**97 tests / 97 pass / 0 fail**（21 个测试文件；新增 `desktop-no-provider.test.mjs` 1 项；
  `native-preview.test.mjs` 4→7 项：StrictMode 重复挂载、boot 前卸载（启动即退出）、no-provider UI；
  no-provider UI 断言已加强：连接按钮稳定 aria-label/id、AGY quota 按钮禁用并显示原因、quota 调用 0 次；
  `desktop-connection.test.mjs` 保持 1 项并适配统一开关）。旧套件全部通过。
- `python -B apps/desktop/src-tauri/tests/safety_sql.py` → **102 statements prepared / OK**。
- `tsc --noEmit` 通过；**干净 node_modules 下 `npm run build` 通过**（Vite 7.3.8：1707 modules；
  dist index-DyMKfV6v.js 1,144,739 bytes / css 30,497 / svg 956 / index.html 558）。
- Windows Release：`cargo build --release --locked --offline` 生成候选 EXE；哈希与摘要见
  GitHub 交付评论 / `docs/delivery/MVP-1B-TRIPLE-AGENT-CONNECTION.md` 与本地
  `reports/mvp-1b-acceptance-followup-001/`（本地报告不入 Git）。
- 隔离 GUI 冒烟：**GUI BLOCKED**。按授权只运行一次：窗口创建成功（`Window: Libravion responding=True`），
  随后等待 UI 文案时应用退出；stderr 显示 Tauri setup 失败
  `failed to create webview: WebView2 error WindowsError(HRESULT 0x8000FFFF)`（panic 退出）。
  未再重试；**未宣称 GUI PASS**。具体错误/阻断与复跑步骤见 GitHub 证据文档。

**未验证 / 限制**：未启动真实 DSH 或 AGY 进程、未使用真实账户、未发真实 prompt、未实测真实 ACP
rc.3 / AGY 1.5.32 线上 Preview 行为（合成对端只验证代码路径）。AGY 官方隔离的实机 hooks 语义未证明，
因此默认独立阻断；未验证隔离 home 的登录方式与真实账户可用性。无 OS 沙箱/严格 Medium IL 证明，
无完整进程树停止确认；Antigravity hooks/MCP/自动策略与 DSH 既有全局配置未纳入本轮验证。
真实三 Agent 连通以 Human 后续单独授权的实机 smoke 证据为准。`review` / `acceptance` 仍 pending。
上一段是 MVP-1B 当时的限制。AGY-NATIVE-002 已用现有账户完成最小 AGY 会话，见上文结论与 `docs/delivery/AGY-NATIVE-002.md`。Codex / DSH 本轮只回归了 Native Preview 变更范围。
