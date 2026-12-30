# Track A · 原生 Agent 接入与统一账户授权扩展（Issue #26）

- **Task ID**: `waynewayne893/Libravion#26`（接续 `#23` / PR `#25`；PR `#27` 复核阻断修复 Attempt 2）
- **Stage / Attempt**: `implement / verify` · `attempt=2`
- **Executor**: Antigravity (AGY)
- **Input Baseline**: `dot/track-a-local-integration` @ `29b933f1b5197d8e6978d892e8f756da6f0f034a`
- **Attempt 1 Input SHA**: `79d8ca787fa7732b8be51704ea3558fca7f431ea`（只读对照 Asuka `82aa2f624b4b8332cd56909a213376e3ddfc670e`，未合入统一分支、`#28` 或 `#29`）
- **Branch**: `agy/track-a-native-account-integration`（独立 worktree）
- **DB-02 状态**: `execution=succeeded`（Attempt 2 离线修复、合成回归、TypeScript/前端全量/Vite 构建/Windows Rust 全量回归已通过；MiniMax 与 Cursor/Grok Build 真实启动门禁保持关闭；未做真实登录、Provider 调用或付费验证）；`review=pending`；`acceptance=pending`。

## Attempt 2 复核阻断修复摘要（PR #27）

### P0｜MiniMax 权限模式、实际模型与计费来源 fail-closed 核验
1. 保留 Asuka `82aa2f624` 两项目录修正：`filter_minimax_subscription_catalog` 移除 `!has_sub` 旁路与 `models.first()` 替换回退，纯 `custom_provider:*` 目录与未确认当前模型一律阻断。
2. 保持 `MiniMaxCode` 与 `CursorAgent` 真实启动门禁关闭（`agent_safe_to_start` 无 `test_peer` 时返回 `Err`）；前端 `agentCapability.ts` / `agentAccountModel.ts` 对 `safeToStart === false` 显式保持 `blocked_by_gate` 与 `integrated: false`。
3. 修复 RFC 6901 JSON Pointer 转义缺陷：`dsh_acp.rs` 与 `native_preview/mod.rs` 原先使用 `"/_meta/minimax-code/model"`，无法读取含斜杠键名 `"minimax-code/model"` 的 `providerId` / `billingSource`；现统一修正为 `"/_meta/minimax-code~1model"`（由新增回归 `mcode-meta-payg-billing` 捕获并验证通过）。
4. 新增 `PermissionEvidence`、`MiniMaxSessionProof` 与 `verify_minimax_billing_source`，在 **新建 (`new_session`)、恢复 (`resume`，禁用缓存 fallback)、配置变更 (`select` / `recheck_config`) 及发送前 (`send`)** 四个阶段全部强制核验：
   - `permissionMode` 必须存在且唯一确认为 `"default"`（缺失、重复、未知、非 `default` 或恢复/变更后漂移均 fail-closed 并阻断连接）；
   - 实际模型必须在 `minimax/*` 订阅目录中且与预期一致，`_meta["minimax-code/model"]` 中的 `providerId`（若有）为 `"minimax"` 且 `billingSource`（若有）为 `"subscription"`；
   - `agent_auth::Host` 必须提供未过期的 `signedIn` + `billing_source == "subscription"` 证据（`payg_api`、`unknown`、`signedOut`、缺失或过期均拒绝）；
   - 发送前通过 `StdioAcpTransport::drain_unsolicited_frames()` 检查未读管道帧，若收到异步 `config_option_update` / `current_mode_update` / `session/request_permission` 则立即失效证据并阻断发送；
   - 阻止发送时返回 `notSent` 回执与原因，前端保留草稿并映射为不含工程标识词的用户提示（`previewNotSentUserCopy`），零 `session/prompt`、不自动重发/回退模型/切到付费 API。

### P1｜登录生命周期、退出确认、关窗容错与更新互锁
1. `agent_auth.rs` 使用 `ActiveLogin::{Starting, Running, CancelPending}`：发起登录时在检查后、构建命令与 `spawn` 前先占位，杜绝同一 Agent 并发点击拉起两份子进程；`Starting` 阶段收到取消或关窗时，在子进程返回后立即终止并核验进程树退出。
2. `cancel_login` 与 `close` 只有在 `ProcessTree::active() == Ok(0)` 确认对应进程树已退出后才标记 `cancelled`；未确认退出则保持 `CancelPending`（前端显示「正在确认退出」并保留可重试的「取消登录」按钮、继续轮询、阻止重复发起登录与 `ClearFlow`）。
3. `main.rs` 抽出 `coordinate_window_close`，仅在 `dsh_live`、`native_preview`、`core.registry` 全部确认关闭后才调用 `auth_host.close()`；任何运行时拒绝关窗时，账户 Host 均保持可用。`auth_host.close()` 本身在锁争用、`Starting` 或存在未确认退出的进程树时返回 `false` 且不锁死 `closed = true`。
4. 保留并验证更新互锁（`acquire_update_hold` / `request_blocked_during_update`）：更新期间阻止新的 `StartLogin` 与 `Probe`，`Status`、`CancelLogin` 与 `ClearFlow` 仍可用。

### Attempt 2 离线验证结果
| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript 检查 | `npm --prefix apps/desktop run typecheck` | PASS（0 错误） |
| 前端 Node 全量测试 | `npm --prefix apps/desktop test` | **199 passed / 0 failed / 0 skipped**（`41.03s`） |
| Vite 生产构建 | `npm --prefix apps/desktop run build` | PASS（`1734 modules`，`dist/assets/index-gRNruPqQ.js` 1,369.12 kB，`index-BsCS9ebc.css` 73.96 kB） |
| Windows Rust 全量测试 | `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml -- --test-threads=2` | **292 passed / 0 failed / 3 ignored**（`91.67s`；`TEMP`/`TMP` 指向 `target/tmp-link` 规避瞬时 `LNK1104`） |

> 备注：以上均为离线与合成对端回归结果，不代表 MiniMax Code / Cursor / Grok Build 实机验收已通过。以下为 Attempt 1 历史记录保留。

---

## Attempt 1 变更范围（历史）

### Rust 宿主 (`apps/desktop/src-tauri/src/`)
1. **`provider_stats.rs`**：新增 `minimaxCode`、`cursorAgent`、`authFlow` 启动计数，保留原有 `codex`、`dsh`、`antigravity`、`agyUsage`。
2. **`agent_adapter/dsh_acp.rs`**：
   - 在 `AcpConfigCatalog::from_config_options` 中支持从 `_meta["minimax-code/model"]` 提取 `providerId` / `providerName` 分组，区分 MiniMax 订阅模型与 `custom_provider:*` 按量 API 模型。
   - 新增 `new_session_raw`、`set_raw_config_option`、`replace_session_catalog`、`set_config_option_for_preview_filtered` 与 `recheck_preview_config_filtered`，用于在不削弱 `SelectionDrift` 校验的前提下收紧 MiniMax 权限姿态并过滤自定义 API 模型。
3. **`native_preview/mod.rs`**：
   - 将 `PreviewAgent` 扩展为 `dsh`、`antigravity`、`minimax-code`、`cursor-agent`。
   - `PreviewTransport::Filtered` 统一过滤无害元数据帧与 `mcode/session/*` 通知；绝不丢弃 `tool_call`、`tool_call_update` 或 `session/request_permission`。
   - **Antigravity 1.5.32**：保持 `AGY_VERIFIED_CLI_VERSION = "1.5.32"`、`agy_args_are_traced()`、`quotaAllowed = false` 不变；新增 `<root>/antigravity-home/agy-host.lock` 独占锁与 `jetski_state.pbtxt` 占用检测（不修改文件内容），并在 `agy_isolation_view()` 暴露 `stateFileContention` / `stateFileNote`。
   - **MiniMax Code 0.8.8**：探测 `%LOCALAPPDATA%\MiniMaxCode\cli\node_modules\@minimax-ai\code\cli.js`（拒绝缺失或 0 字节文件），以白名单环境启动 `mcode acp`；新建及恢复会话时强制将默认 `permissionMode` 由 `bypassPermissions` 切换并校验为 `default`（失败即 fail-closed 阻断）；当存在 `minimax/*` 模型时过滤 `custom_provider:*` 模型。
   - **Cursor / Grok Build**：新增 `CursorInstallProbe`，严格区分 IDE 启动器（`grok-build.cmd` / `cursor.cmd`）与独立 ACP CLI（`cursor-agent` / `grok`）。本机仅检测到 IDE 3.35.12，无独立 ACP CLI，因此 fail-closed 阻断且不逆向私有守护进程；同时为独立 CLI 保留完整 ACP 路径（兼容 `session_resume == false`），由合成对端验证。
   - 在 `list_native` 中增加 Windows 路径大小写与分隔符归一化（目录不同仍严格拒绝）。
4. **`agent_auth.rs` & `main.rs`**：
   - 新增统一原生授权与只读状态核查命令 `agent_auth_request`（`status` / `probe` / `startLogin` / `cancelLogin` / `clearFlow`），全部受 `only_main_window`、`noProvider` 开关、最小环境变量白名单与 Windows Job (`ProcessTree`) 约束，并在 `CloseRequested` 清理活动登录子进程。
   - `probe` 对 `antigravity` 保持 fail-closed（`loginStatusOpensUserConfig`），对 `minimax-code` 解析 `mcode provider list --json` 并剥离 `maskedApiKey` 与自定义 provider，对 `cursor-agent` 在缺少独立 CLI 时返回 `blocked`（`standaloneCliMissing`）。
   - `startLogin` 仅在用户显式点击后拉起官方登录命令（`codex login` / `agy login` / `mcode login` / `<standalone_cli> login`），支持 180 秒超时过期、随时取消及退出码 0 后的诚实回查。
5. **测试与合成对端**：更新 `tests/native-preview-peer.mjs` 支持 `minimax-code` 与 `cursor-agent`，并在 `native_preview/tests.rs` 与 `agent_auth.rs` 中新增单元测试。

### 前端工作台与账户中心 (`apps/desktop/src/`)
- 更新 `nativePreviewModel.ts`、`agentCapability.ts`、`unifiedSession.ts`、`Alpha2App.tsx`、`AgentBottomDock.tsx`、`Desktop.tsx`，将五个 Agent 纳入同一套能力清单、底部快捷栏、统一会话列表、流式回复、后台活动、停止及恢复模型；并在开发者诊断区补充 MiniMax Code / Cursor 错误与 AGY 状态文件争用观测。
- 更新 `agentAccountStore.ts`、`agentAccountModel.ts`、`AgentAccountCenter.tsx`，在保持「打开标签页零请求」与 Codex 原有 `读取 Codex 账号与额度` 不变的前提下，为各 Agent 提供显式的「刷新授权状态」「使用官方浏览器登录」「取消登录」「重新连接运行时」「复制官方登录命令」按钮；默认界面文案不含被禁用的工程标识词。
- 更新并新增 `vendor-acp-candidate.test.mjs`、`agent-account-model.test.mjs`、`agent-account-center.test.mjs`、`alpha2-unified-workspace.test.mjs` 测试用例。

## 官方接口与实机只读探测证据（2026-12-20）

| Provider | 本机实测版本 / 路径 | 官方协议 / 登录证据 | 关键发现与阻断 |
| --- | --- | --- | --- |
| Antigravity | `agy.exe 1.5.32`（`%LOCALAPPDATA%\agy\bin\agy.exe`） | `agy acp --stdio --disable-telemetry --gemini-dir <dir> --app-data-dir antigravity-acp --include-default-customizations=false`：`protocolVersion=1`，`sessionCapabilities.{list,resume,close,load}`，`authMethods=[oauth-personal, gemini-api-key, agent-platform]`；`agy login` / `--no-browser` / `--status` | 1. 隔离 `acp` 初始化追踪（`agy_isolation_trace.py`）：`blockedPaths=[]`，`user-customization=0`，`user-profile-other=0`，`jetski_state.pbtxt` 创建于隔离目录 `antigravity-acp\` 内，已加独占锁防争用。<br>2. **`agy login --status` 追踪命中 `c:\users\86191\.gemini\config\config.json`（无隔离参数）**，故自动状态核查保持 fail-closed 阻断。<br>3. `agy usage --json` 无隔离参数，继续保持 `quotaAllowed=false`。 |
| MiniMax Code | `mcode 0.8.8`（`%LOCALAPPDATA%\MiniMaxCode\cli\node_modules\@minimax-ai\code\cli.js`） | `mcode acp`：`protocolVersion=1`，`sessionCapabilities.{list,resume,close,fork}`；`configOptions` 含 `permissionMode`、`model`、`thinkingEffort`、`contextWindow`；`mcode provider list --json` 返回 `minimaxModelSource=token_plan` 与 `minimax_oauth.active=true`；官方登录 `mcode login` | **实测 `permissionMode` 默认值为 `bypassPermissions`**，且 `session/set_config_option` 会发 `session/update` 通知。宿主已强制切至 `default` 并做确认校验（失败即阻断），并过滤 `custom_provider:*` 按量模型；不读取/转发 `maskedApiKey`。 |
| Cursor / Grok Build | `D:\cursor\resources\app\bin\grok-build.cmd` / `cursor.cmd`（IDE `3.35.12`，commit `b194fe8090f74d822d40f22d61e7243c2895ab90`） | `grok-build.cmd agent --help` 仅输出 IDE 根帮助信息，非 ACP 服务端；`%USERPROFILE%\.grok\agent-host-daemon` 为私有守护进程，禁止逆向 | **BLOCKED（本机缺少独立 `cursor-agent` / `grok` ACP CLI）**。不冒充 Cursor、不逆向私有守护进程、不读取其凭据存储；独立 CLI 的 ACP 与授权路径已实现并通过合成对端测试。 |

## 五 Agent 支持矩阵

| Agent | 进程托管 | 授权状态 / 登录 | 计费来源识别 | 模型 / 思考强度 | 流式 / 后台 / 停止 / 恢复 | 只读额度 | 实测级别 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Codex | 既有 Native 宿主 | 既有 `account/read` + 显式 `codex login` 入口 | `chatgpt`→订阅套餐；`apiKey`→按量 API；其他→未知 | 既有动态目录 | 既有完整路径（本轮回归通过） | 既有 `rateLimits/read` + `usage/read` | 离线测试通过（既有真实连接见 #23） |
| DeepSeek Harness | `native_preview` (`dsh`) | 通道无查询 API → 固定「未确认登录」；应用内登录 | 按模型目录分组：`deepseek-account`→账号钱包；`deepseek-official`→按量 API | 既有动态目录 | 既有完整路径（本轮回归通过） | 不可读取（官方通道无接口） | 离线测试通过（既有真实连接见 #23） |
| Antigravity | `native_preview` (`antigravity`) + `agy-host.lock` | `agy login --status` 自动探测已阻断（打开用户配置）；支持显式浏览器 `agy login` / 取消 / 过期 | 未知（CLI 不报告套餐档位） | 动态目录（`model` / `thought_level`） | 流式 / 后台 / 取消登记 / resume（含争用检测） | 阻断（`quotaAllowed=false`） | 隔离追踪 + 合成对端通过 |
| MiniMax Code | `native_preview` (`minimax-code`) | `mcode provider list --json` 只读探测 + 显式 `mcode login` / 取消 / 过期 / 回查 | `token_plan`+`minimax_oauth`→订阅套餐；`minimax_api_key`→按量 API | 动态目录（已过滤 `custom_provider:*`；`thinkingEffort`） | 强制 `permissionMode=default`；流式 / 后台 / 取消登记 / resume | 不可读取（官方无非交互额度命令） | 实机 initialize/new/config + 合成对端全链路通过 |
| Cursor / Grok Build | 探测已接入；本机 **BLOCKED**（仅 IDE） | 缺少独立 CLI → **BLOCKED**；独立 CLI 到位后走 `status` / `login` | 未知 | 合成对端动态目录 | 合成对端流式 / 取消；无 `resume` 时明确降级报错 | 不可读取（官方无个人 CLI 额度接口） | 本机诚实阻断 + 合成对端通过 |

## 验证记录

| 检查项 | 命令 / 范围 | 结果 |
| --- | --- | --- |
| TypeScript 检查 | `npm --prefix apps/desktop run typecheck` | PASS（0 错误） |
| 前端 Node 全量测试 | `npm --prefix apps/desktop test` | **197 passed / 0 failed / 0 skipped**（含新增多 Agent 授权交互测试） |
| Vite 生产构建 | `npm --prefix apps/desktop run build` | PASS（`1734 modules`，`dist/assets/index-CRdPSnwx.js` 1,366.38 kB，`index-BsCS9ebc.css` 73.96 kB） |
| Rust 全量测试 | `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml -- --test-threads=2` | **280 passed / 0 failed / 3 ignored**（`75.02s`） |
| Release 构建 | `cargo build --release --manifest-path apps/desktop/src-tauri/Cargo.toml` | PASS（`2m 56s`，2 条既有 `github_mcp.rs` dead_code warning） |
| Windows 候选 EXE | `reports/track-a-native-account-integration/Libravion.exe`（`.gitignore` 忽略，不入库） | `17,651,200` bytes · SHA-256 `328d83a147cd756c56efb563748b3ea3b0b3262c9a8a99cdfb3a77616b499436` |
| 隔离无 Provider UIA 冒烟 | `LIBRAVION_GUI_NO_PROVIDER=1`，独立临时目录运行 | 主窗口正常响应（`responding:True`）；UIA 暴露全部 5 个 Agent 快捷栏与「账户与设置」；运行期与退出后新增 Provider 进程数为 **0**；`CloseMainWindow()` 10 秒内正常退出 |

> 备注：本轮**未执行**任何真实模型推理调用（zero paid inference turns），**未读取/复制**任何凭据或私有数据库，也**未代替 Human 登录**。

## 遗留阻断与人工验收步骤

1. **Antigravity**：
   - `agy login --status` 无隔离参数且会访问用户目录 `config.json`，`agy usage --json` 无隔离参数且会访问用户插件配置；两者继续保持诚实阻断。
   - **人工步骤**：在启动候选 EXE 后进入「设置 › Agent 与账户」，确认 `Antigravity` 卡片显示合理说明；如需更新授权，由 Human 点击「使用官方浏览器登录」并亲自完成 Google 授权（可测试取消流程），随后点击「重新连接运行时」确认状态。
2. **MiniMax Code**：
   - **人工步骤**：进入「设置 › Agent 与账户」，点击「刷新授权状态（MiniMax Code）」，核对是否如实识别为 `已登录 / 订阅套餐` 且不显示任何密钥片段；如需真实对话 smoke，须由 Human 另行确认后再发一条短文本消息核对 `permissionMode=default`、流式输出与取消行为。
3. **Cursor / Grok Build**：
   - **阻断**：本机当前仅安装 Grok Build / Cursor IDE 3.35.12，缺少官方独立 `cursor-agent` / `grok` ACP CLI。
   - **人工步骤**：若后续决定接入，请先安装官方独立 CLI 并由 Human 亲自运行 `grok login` / `cursor-agent login`，再重启工作台验证探测、登录与会话；当前阶段保持诚实 `BLOCKED`。
4. **与 Asuka 统一版本集成**：
   - 本候选基于 `dot/track-a-local-integration` @ `29b933f1b5197d8e6978d892e8f756da6f0f034a`，未覆盖任何既有分支或 `main`。Draft PR 指向 `dot/track-a-local-integration`，请 Asuka 复核后决定是否合入统一候选。

## DB-02 证据

```json
{
  "schema_version": 1,
  "task_id": "waynewayne893/Libravion#26",
  "stage": "verify",
  "attempt": 1,
  "input_commit_sha": "29b933f1b5197d8e6978d892e8f756da6f0f034a",
  "candidate_commit_sha": "see-pr-head",
  "run_inputs": {
    "branch": "agy/track-a-native-account-integration",
    "base_branch": "dot/track-a-local-integration",
    "no_provider_smoke": true,
    "live_inference_turns": 0
  },
  "executor": "Antigravity (AGY)",
  "authorization": {
    "level": "R2",
    "scope": "独立 worktree 实现、合成测试、release 构建、隔离无 Provider GUI 冒烟、非强制推送任务分支、创建指向 dot/track-a-local-integration 的 Draft PR 并向 Issue #26 回传证据；不登录、不付费、不合并 main",
    "ref": "https://github.com/waynewayne893/Libravion/issues/26"
  },
  "criteria_ref": "https://github.com/waynewayne893/Libravion/issues/26",
  "runs": [],
  "artifacts": [
    {
      "url": "file:reports/track-a-native-account-integration/Libravion.exe",
      "sha256": "328d83a147cd756c56efb563748b3ea3b0b3262c9a8a99cdfb3a77616b499436",
      "note": "本地受限访问，17,651,200 bytes；被 .gitignore 忽略，不入库"
    }
  ],
  "status": {
    "execution": "succeeded",
    "review": "pending",
    "acceptance": "pending"
  },
  "review_ref": null,
  "acceptance_ref": null,
  "failure": null
}
```
