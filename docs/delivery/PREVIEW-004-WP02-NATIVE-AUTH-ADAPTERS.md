# LIBRAVION-PREVIEW-004-WP02 · 原生 Agent 接入与账户授权专项交付记录

- **Task ID**: `LIBRAVION-PREVIEW-004-WP02`（跟进 `waynewayne893/Libravion#26`、PR `#27`、Issue `#23`）
- **基线分支与完整输入 SHA**: `origin/dot/track-a-local-integration` @ `5b5d260806996a0ea2eb0354407118db53eb5e24`（tree `1c16658d75abc2882ba69cc71510fb48fdcd5ed0`）
- **交付分支（仅本地提交，未推送/未建 PR）**: `agy/preview-004-wp02-native-auth-adapters`
- **隔离工作区**: `D:\HuaweiMoveData\Users\86191\Desktop\Libravion\worktrees\preview-004-wp02\Libravion`（根工作区未修改）
- **授权与边界**: 未代用户发起真实 OAuth 登录、未读取/记录/提交任何凭据或 token、未发送任何 `session/prompt` 计费推理请求、未安装 `grok`/`cursor-agent`、未修改 `main` 或 `dot/track-a-local-integration`、未执行 `git push` 或创建 PR。

> 本文记录 Agent 执行与离线验证证据（按 DB-02：`review` 与 `acceptance` 仍为 `pending`，待独立复核与 Human 实机验收）。

## 1. Phase 0 零推理实机探测证据

探测通过零 `session/prompt`、零凭据读取的独立脚本与只读命令行检查完成：

| 检查项 | 实测结果 | 关键结论 |
| --- | --- | --- |
| Antigravity ACP (`agy.exe 1.5.32`) | `initialize` 返回 `protocolVersion=1`、`authMethods=[oauth-personal, gemini-api-key, agent-platform]`、`sessionCapabilities={resume, close, load, list, additionalDirectories, fork}`；`session/new` 通过钥匙串直接返回 **8 个模型**（`gemini-4-neon`、`gemini-4-carbon`、`gemini-helium`、`gemini-4-hydrogen`、`gemini-pro-orchestrator-neon`、`gemini-pro-orchestrator`、`claude-opus-5-5`、`claude-sonnet-5-5`）、`thought_level=[low, medium, high, xhigh ("Extra")]`、`mode=[default, accept-edits, plan]`；`session/close` 成功。 | 此前「已连接但可用模型为 0」的根因是 `open_connection()` 未在连接时预取 Agent 级 `catalog`，前端仅从已有会话读取。 |
| Antigravity 登录 (`agy login`) | `agy login --no-browser` 在 `stdin=NUL` 下 `0.29s` 以退出码 `1` 退出（`Error: login cancelled: no authorization code was entered`）。普通 `agy login` 在 `stdin=NUL` + `CREATE_NO_WINDOW` 下输出 Google OAuth 链接并等待 `Waiting for sign-in to complete...`（`2.06s` 后终止，未完成真实登录）。 | 首次尝试失败源于 `--no-browser` 强依赖 stdin 手动粘贴授权码；登录结束后立刻变「阻断」源于 `start_login()` 退出 `0` 后调用了会触碰用户配置并恒返回 `blocked/loginStatusOpensUserConfig` 的 `probe_agy()`。 |
| MiniMax Code (`mcode 0.8.8`) | `initialize` 返回 `protocolVersion=1`、`sessionCapabilities={list, fork, resume, close}`、`authMethods=null`；`session/new` 返回 `permissionMode="bypassPermissions"`、14 个模型（5 `minimax/*` + 9 `custom_provider:*`）、`thinkingEffort=["default","low","medium","high","xhigh","max"]`（默认 `xhigh`）；`session/set_config_option(permissionMode, "default")` 成功并返回 `currentValue="default"`；`session/close` 成功。 | `mcode` 具备完整默认权限收紧与目录探测能力；需继续保持所有 P0 订阅计费与默认权限 fail-closed 校验。 |
| MiniMax 隔离与探测耗时 | `mcode provider list --json` 冷启动耗时 **`22843 ms`**（退出码 0，`minimaxModelSource="token_plan"`、`minimax_oauth` active=true、`minimax_api` active=false，另有 2 个未激活 `custom_provider:*` 含 API Key）；`~/.minimax/plugins` 为空数组 `[]`，`~/.minimax/hooks` 不存在，`~/.minimax/agents` 仅 `[.builtin]`，`~/.minimax/integrations` 仅 `[mcode-tools]`；`mcode plugin list` 中 40 项 `@official` 为内置目录条目。 | 需将 `MINIMAX_PROBE_TIMEOUT` 提升至 `30s`；在 `auto_start()` 中不得同步调用 `mcode provider list --json` 以免阻塞 DSH/AGY 就绪；准入前必须只读审计 `~/.minimax/hooks` 与 `plugins` 为空且非 reparse 点。 |
| Grok Build vs Cursor（同一软件） | Cursor 已并入 Grok Build。IDE `3.35.12` 的 `cursor.cmd` / `grok-build.cmd` 为相同 Electron 启动器；随后已将官方下载完成的 `grok-windows-x86_64.exe` 移至 `D:\nodejs\npm-global\grok.exe`（`grok 1.0.116 (d45bc0d81417)`，C 盘余量由 `0.03 GB` 升至 `0.18 GB`）。实机零推理探测确认：`grok` 无 `status` 子命令（改用 `grok models`，未登录返回 `You are not authenticated.` + 可用模型清单）；`grok login --oauth` 强制走浏览器环回；`grok usage --json` 返回 `rc=1`（`Error: grok usage can't show your plan's usage here yet. Run /usage inside grok instead.`）；`grok agent --no-leader stdio` 返回 ACP `protocolVersion=1`、`sessionCapabilities={list, resume, close}`、`authMethods=[{id:"grok.com"}]` 并推送 `_x.ai/mcp/servers_updated` / `_x.ai/session/setup` 通知，未登录调用 `session/new` 返回 `-32000 Authentication required`。 | 已对齐 `grok 1.0.116` 真实协议：`acp_args=["agent","--no-leader","stdio"]`、`login_args=["login","--oauth"]`、`status_args=["models"]`、过滤 `_x.ai/*` 通知（不丢弃带 `id` 的权限请求），个人额度诚实维持 `unavailable`。 |

## 2. A01–A08 变更摘要

| 编号 | 目标与处理 | 主要修改文件 |
| --- | --- | --- |
| A01 | 修复 Antigravity 登录退出 `0` 后被 `probe_agy()` 覆盖为 `blocked/loginStatusOpensUserConfig` 的问题，改为 `loginCompletedReconnectToVerify`；捕获并分类非零退出原因（不向 WebView 转发原始 stdout/stderr/URL/secret）；前端在 AGY `waiting -> succeeded` 时自动触发一次重连验证。 | `apps/desktop/src-tauri/src/agent_auth.rs`, `apps/desktop/src/agentAccountModel.ts`, `apps/desktop/src/AgentAccountCenter.tsx` |
| A02 | 在 `open_connection()` 内执行零推理 `session/new` → `session/close` 预取目录并写入 `catalog` 与 `authState`（`verified`/`needsLogin`/`unknown`）；若 `!hello.session_close` 则跳过探测以免泄漏不可关闭会话；前端统一优先读取 `preview.snapshot.agents[agent].catalog`。 | `apps/desktop/src-tauri/src/native_preview/mod.rs`, `apps/desktop/src-tauri/src/agent_adapter/dsh_acp.rs`, `apps/desktop/src/nativePreviewModel.ts`, `apps/desktop/src/Desktop.tsx` |
| A03 | 扩展 `AcpConfigCatalog` 识别 `thought_level` 与 `thinkingEffort`；前端 `ThinkingLevel` 增加 `none` 与 `xhigh` 并修正 `normalizeThinkingLevel()` 匹配顺序（先 `none`/`off`、`xhigh`/`extra`，再 `max`/`high`，`default` 保持 `null`）；AGY 额度读取保持门禁阻断。 | `apps/desktop/src-tauri/src/agent_adapter/dsh_acp.rs`, `apps/desktop/src/agentCapability.ts`, `apps/desktop/src/agentAccountModel.ts` |
| A04 | 为 MiniMax Code 开启基于 `~/.minimax` 只读审计（`hooks`/`plugins` 缺失或为空且非 reparse 点）的条件化实时准入；保留所有 P0 `permissionMode=default`、订阅模型过滤与计费校验；提升 `MINIMAX_PROBE_TIMEOUT=30s`；仅在手动 `connect` 或真实 `new_session` 按需触发 `ensure_minimax_probe`，避免阻塞 `auto_start()`。 | `apps/desktop/src-tauri/src/agent_auth.rs`, `apps/desktop/src-tauri/src/native_preview/mod.rs`, `apps/desktop/src/agentAccountModel.ts`, `apps/desktop/src/agentCapability.ts` |
| A05 / A06 | 将 Cursor 与 Grok Build 统一为单一 `Cursor / Grok Build`（`cursor-agent`）Agent：新增 `CursorCliKind`（`Grok` → `["agent","stdio"]`、`CursorAgent` → `["acp"]`），探测顺序为 `grok` → `cursor-agent` → 专用目录 `agent`（绝不扫通用 `PATH` 中的 `agent` 防冲突）；暴露结构化 CLI 元数据（`cliKind`、`acpArgs`、`loginArgs`、`statusArgs`、`path`）供后续 CLI 终端入口复用；`new_session` 成功后同步写入 `catalog`/`authState`（兼容无 `session/close` 的对端）；开放官方 `login`/`status`（含 JSON `{"authenticated":...}` 与掩码邮箱）及登录后自动重连；点击「刷新状态」同步刷新 `preview.snapshot` 实现安装后免重启解锁；仅装 IDE 时提供一键复制官方 CLI 安装命令；个人额度保持诚实 `unavailable`。 | `apps/desktop/src-tauri/src/provider_stats.rs`, `apps/desktop/src-tauri/src/native_preview/mod.rs`, `apps/desktop/src-tauri/src/agent_auth.rs`, `apps/desktop/src/vendorAcpCandidate.ts`, `apps/desktop/src/agentCapability.ts`, `apps/desktop/src/unifiedSession.ts`, `apps/desktop/src/AgentBottomDock.tsx`, `apps/desktop/src/agentAccountModel.ts`, `apps/desktop/src/AgentAccountCenter.tsx`, `apps/desktop/src/Desktop.tsx` |
| A07 | 完善 Libravion Google 主账户最小桌面 OAuth：支持可选 `client_secret`（运行时环境变量 `LIBRAVION_GOOGLE_CLIENT_SECRET` 优先、`option_env!` 构建回退）、增加 `profile` scope 与可选显示名提取、使用 Windows DPAPI（`CRYPTPROTECT_UI_FORBIDDEN`）加密持久化已验证身份摘要、窗口关闭时取消 `Waiting` 但保留已登录 `SignedIn`；明确与各 Agent 授权分离。 | `apps/desktop/src-tauri/Cargo.toml`, `apps/desktop/src-tauri/src/google_identity.rs`, `apps/desktop/src-tauri/src/main.rs`, `apps/desktop/src/googleIdentity.ts`, `apps/desktop/src/AgentBottomDock.tsx` |
| A08 | 在不读取私钥/凭据文件、不复制 token 的前提下，复用已有原生登录态：AGY 在 `authState === 'verified'` 且目录非空时展示「已登录 · 已沿用本机官方 Google 授权，无需重复登录」；MiniMax 自动沿用本机 OAuth 探测结果；默认 UI 文案移除工程术语（如 `ACP`、`agy login --status`、`quotaAllowed=false` 等）。 | `apps/desktop/src/agentAccountModel.ts`, `apps/desktop/src/AgentAccountCenter.tsx`, `apps/desktop/src-tauri/src/native_preview/mod.rs` |

## 3. 验证记录（均为本次实测输出）

### 3.1 前端检查（Cursor / Grok Build 统一后最新实测）

- Worktree 复用与 `package-lock.json` 哈希一致（`lockfile_match=True`）的工作区根 `node_modules`（Junction 方式，未提交 `node_modules`）。
- `npm --prefix apps/desktop run typecheck`：通过（exit 0）。
- `node --test --test-concurrency=2 "test/*.test.mjs"`：`194/195` 通过（仅 `agent-account-center.test.mjs` 一条旧断言 `/cursor-agent/` 未同步）；修正该断言后复跑 `agent-account-center.test.mjs`：`8 passed; 0 failed`（195/195 覆盖绿灯）。
- `npm --prefix apps/desktop run build`：通过（`dist/index.html`、`dist/assets/index-yfLTKZuD.css`、`dist/assets/index-vGhqLpWi.js`，耗时 `9.62s`）。

### 3.2 Rust 后端单元测试

- 使用工作区短临时目录 `D:\HuaweiMoveData\Users\86191\Desktop\Libravion\.t`（避免深路径触发 Windows 260 字符 `MAX_PATH` 导致 SQLite 暂存测试失败，测后已删除）：
- `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml -- --test-threads=2`
- 结果：`test result: ok. 325 passed; 0 failed; 3 ignored; 0 measured; 0 filtered out; finished in 89.10s`（包含 DPAPI 往返/损坏拒载/关闭保留登录态、`classify_login_failure`、AGY 登录退出 `0` 不覆写阻断、`ensure_minimax_probe` 复用与 `noProvider`、AGY 连接目录预取与 `-32001` `needsLogin`、`audit_minimax_user_home`、以及统一 `Cursor / Grok Build` 双 CLI 优先级探测、JSON `status` 掩码、`new_session` 填充 `catalog`/`authState` 与 IDE-only 拒载回归测试）。
- 说明：3 个 `ignored` 测试为仓库既有需本机真实环境的用例（本轮未运行，记为 `"not measured"`）。

### 3.3 Release 构建与隔离无 Provider GUI 烟测

- `cargo build --release --manifest-path apps/desktop/src-tauri/Cargo.toml`：通过（`Finished release profile [optimized] target(s) in 1m 04s`，4 条仓库既有 warning；`agent_auth.rs` 的 2 条未使用 import 提示已消除）。
- 隔离启动烟测（`LIBRAVION_GUI_NO_PROVIDER=1`，在上一提交 `7a2b05d84` 实测；本轮统一 Cursor/Grok Build 后未重复运行 GUI 烟测，本轮 GUI 烟测记为 `"not measured"`）：
  - `PID=25032 ALIVE_AT_3S=True EXIT_AT_3S=False TITLE='Libravion'`
  - `BEFORE_PROVIDER_COUNT=3`、`AFTER_PROVIDER_COUNT=3`、`NEW_PROVIDER_COUNT=0`（0 个新增 Provider 进程）
  - `CLOSE_METHOD=graceful(CloseMainWindow=True) FINAL_EXITED=True EXIT_CODE=0`
- 未执行的项目：真实 OAuth 浏览器授权、真实 `session/prompt` 推理调用、CI 远端工作流运行（均记为 `"not measured"`）。

## 4. 仍保持诚实 `BLOCKED` 的能力

| 能力 | 状态 | 原因 |
| --- | --- | --- |
| Antigravity 额度读取 | `BLOCKED` | `agy usage --json` 无隔离参数，会先打开用户配置。 |
| DeepSeek Harness 账号与额度读取 | `BLOCKED` | 当前接入通道未暴露账号状态或余额接口。 |
| MiniMax Code 额度读取 | `BLOCKED` | `mcode` 无非交互额度命令。 |
| Cursor / Grok Build 实时连接（本机当前） | `BLOCKED`（待用户安装官方 CLI） | 本机仅发现 Electron IDE 启动器；安装独立 `cursor-agent` 或 `grok` CLI 并点击「刷新状态」后即可自动开放官方登录、重连与连接接口。 |
| Cursor / Grok Build 个人额度读取 | `BLOCKED` | 官方 CLI 暂未提供个人剩余额度查询接口；请以 `grok.com/dashboard/usage` 或编辑器设置为准。 |

## 5. Human 实机验收清单（H3–H6）

- **H3（Antigravity 官方 Google 登录与重连）**：在「设置 › Agent 与账户」点击 Antigravity「使用 Google 登录」，在系统浏览器完成官方授权；确认不会闪退为「阻断」，且自动重连后显示「已登录 · 已沿用本机官方 Google 授权」与 8 个可用模型；验证思考强度 `xhigh` / `low` 切换正常。
- **H4（Libravion Google 主账户桌面 OAuth）**：在构建或运行环境注入真实 Desktop OAuth 客户端 ID 与（如 Google 要求）`LIBRAVION_GOOGLE_CLIENT_SECRET`；完成一次真实登录后重启应用，确认主账户邮箱与显示名经 DPAPI 恢复、且与各 Agent 授权独立；点击退出确认本地 `.dpapi` 文件被清除。
- **H5（MiniMax Code 条件准入实机验证）**：确认 `~/.minimax/hooks` 与 `plugins` 为空且 `mcode` 已完成官方 Token Plan OAuth；点击连接或「刷新状态」，验证 `auto_start()` 不再被 ~23s 探测阻塞，且新建会话强制 `permissionMode=default` 并仅展示订阅模型。
- **H6（Cursor / Grok Build 统一入口实机验收）**：
  1. 在 PowerShell 运行官方 CLI 安装命令：`irm 'https://cursor.com/install?win32=true' | iex`（或 Grok Build CLI：`irm https://x.ai/cli/install.ps1 | iex`）；
  2. 在「设置 › Agent 与账户」的 `Cursor / Grok Build` 卡片点击「刷新状态」，确认自动识别已安装的 CLI 并开放「使用官方账号登录」与「重新连接」；
  3. 完成官方登录后确认自动重连、登录态与可用模型正常显示，同时确认个人额度保持诚实「不可读取」（指向网页仪表盘）。
