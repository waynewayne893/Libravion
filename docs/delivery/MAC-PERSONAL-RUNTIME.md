# Mac 个人预览版使用与核对

　　对应 [#49](https://github.com/waynewayne893/Libravion/issues/49)。本分支 `agy/mac-personal-delivery-49` 从 Codex [PR #61](https://github.com/waynewayne893/Libravion/pull/61)（`3b072d4062d9a00b3b5494138dd8b208f64146e2`）接续，已完整继承 Build 418 (`7e7b8716`)、Kody #55 (`4a24eaae`)、MiniMax #57 (`ecfb0b1a`)、统一 Alpha #58 (`99e06f77`)、本机接入 #59 (`0b2151c3`) 与 ACP 生命周期 #60 (`c0d3183d`)。

## 六个本机 Agent 实机核对矩阵（macOS ARM64）

| 客户端 | 本机安装与核验 | 协议与认证探测结果 | 工作台对话 / 工程 | 限制与技术依据 |
| --- | --- | --- | --- | --- |
| Codex | 独立版 `0.179.0`（`/Library/Application Support/Libravion/providers/codex/0.179.0/bin/codex`） | 已有 app-server 路线；Codex `live4.log` 实测收到订阅账号、9 模型、额度、流式输出、停止及线程复用 | 对话已实现；工程受限 | 强化 `workspaceRoutingReady` 跨 `model/list` 阶段的身份核对（`native/chat/mod.rs`）。`AUTH-B3` 拒绝、`AUTH-B4-T1A` 暂停。 |
| Antigravity | `~/.local/bin/agy` `1.6.4`，Google LLC (`EQHXZ8M8AV`)，SHA-256 `13582618…f926` 匹配 | Build 426 主工作台 `native_preview::Host` 实机通过：`Quota`（Gemini 周 75% / 5h 58%，Claude/GPT 周 0%）、`gemini-4-neon` 流式回复 `OK`（`used: 27246 / size: 1048576`）、`claude-opus-5-5` 硬拦截 `notSent`、断开重连与 `Resume` 恢复（8 模型） | 主工作台已桥接（需用户显式授权启用） | `auth/status` 返回 `-32601`；发送前强制校验 `agy usage --json`，`0%`/`disabled` 分组硬拦截以免动用 AI Credits；工具权限默认拒绝。 |
| DeepSeek Harness | `/Applications/DeepSeek Harness.app` `0.3.0-rc.4`，Apple 签名 `com.deepseek.dsh` / `NAN929V4UM` | Build 426 主工作台 `native_preview::Host`（隔离 `DSH_HOME`）实机通过：`Connect` → `New` → `Disconnect` → `Connect` → `Resume ok=true` → `Disconnect` | 主工作台已桥接（默认隔离模式，需用户显式授权） | 用户目录 `~/.dsh/.credentials.yaml` 存在但未读取；`deepseek-official` 属 API 计费，未经授权不发付费请求。 |
| MiniMax Code | `~/.minimax-code/releases/0.9.2`（树 SHA-256 `3b97f498…d88f`）+ fnm Node `v24.24.0`（`83f766c7…9c37`） | Build 426 主工作台 `native_preview::Host`（隔离 `--profile libravion-iso`）实机通过：`connected=true authState="needsLogin" sessionList=true sessionResume=true`，断开后标记清理 | 主工作台已桥接（隔离 `--profile libravion-iso`，待终端登录） | 隔离模式不触碰也不迁移 `~/.minimax`；未登录时 `session/list` 返回 `-32000` 并诚实标记 `needsLogin`。 |
| Cursor | `~/.local/share/cursor-agent/versions/2026.12.15-99da7c2`（树 SHA-256 `e827e8b2…50d9`） | Build 426 主工作台 `native_preview::Host` 实机通过：`connected=true authState="needsLogin" protocol=1 list=true resume=false`；运行期跳过顶层 `.running/` 临时锁目录保留代码树校验 | 主工作台已桥接（`verifiedProduct="cursor-agent"`，待 `cursor-agent login`） | ACP v1 无 `resume/close`；须由用户先执行 `cursor-agent login`，且订阅/按量计费边界待确认。 |
| Grok Build | `/Applications/Grok Build.app`（Bundle ID `com.todesktop.230313mzl4w4u92`，可执行文件 `Cursor`） | `grok-build` 启动器直接委托 `~/.local/bin/cursor-agent`；`~/.grok/agent-host-daemon` 为签名内部桌面 worker | 无独立运行时 | 严格禁止将 Cursor 账号或内部 daemon 冒充为独立 Grok Build 运行时。 |

## 本机配置与资源复用

- **Skill 共享库**：`local_resources.rs` 已覆盖 `~/.agents/skills`（185 项）、`~/.codex/skills`（31 项）、`~/.dsh/skills`（12 项），并按项目只读发现、显式预览公开字段。`~/.cursor/skills-cursor`（31 项）与 `~/.minimax/.builtin-skills` 为内置目录，默认不混入用户项目选择。
- **MCP 配置**：`~/.codex/config.toml`（4997 bytes）含 `mcp_servers` 表 `node_repl` 与 `codebase-memory-mcp`，由 `local_resources/preview/mcp.rs` 仅投影公开元数据，不读密钥、不自动启动外部服务。
- **项目目录与 Git 工作树**：`project_folder_git_mac.rs` 通过 Darwin 卷 UUID + inode 绑定目录并只读核对分支与 worktree 注册（`7/7` 单测通过）。
- **Human Terminal**：`REVIEWED_HUMAN_PTY` 维持 `false`（`10/10` 单测通过），等待单独审批。

## 更新信任链、私钥轮换与 Build 418 迁移

- **Build 418 核验结论**：当前 `/Applications/Libravion.app`（`0.2.0` Build `418` / `7e7b8716`）二进制内**未嵌入** `LIBRAVION_UPDATER_PUBKEY`（`configured_pubkey() == ""`，fail-closed）。无论使用旧密钥还是新密钥，Build 418 都**无法**校验任何在线更新签名，必须执行**最后一次人工引导安装**进入签名更新信任链。
- **签名私钥口令策略（已获 Human 授权）**：原私钥 `TAURI_SIGNING_PRIVATE_KEY` 加密口令无法恢复（仓库无 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`，本机无 `~/.tauri`）。已重新生成**无非空口令**的 Minisign 密钥对并写入 GitHub Actions Secret/Variable（私钥签发验证后已立即从本机临时目录删除）：
  - 公钥 ID：`92BEA8DBFCF8719A`
  - 公钥 SHA-256：`30f25f24992516dcdd8e6ba9f488820b811a9a9467bd91263547f41ccd59bd90`
  - 保留 `requireSignedVersion: true`、Minisign 签名校验、版本绑定、篡改拒绝与 SHA-256 完整性检查。
- **Windows 兼容提示**：已公开发布的 Windows `v0.2.0-preview.4` 使用旧公钥 `0DD1B292737CB118`；后续 Windows 新版本发布时需同样基于新公钥完成一次引导更新或同步说明。

## 安装、更新、回滚与数据保护

1. **最后一次人工引导安装**：在 Libravion 空闲并完全退出后，备份 `/Applications/Libravion.app` 与 `~/Library/Application Support/com.libravion.desktop.personal`（保留 `.codex-b1-opt-in`、`updater/`、`workspace-v1/`），安装引导版 `0.2.0-preview.6`（Build `423`）并保持原标识和数据目录。若 macOS 拦截，立即停止。
2. **后续应用内更新**：打开「软件更新」（仅保留「检查更新」作为主要入口），发现新版本（如 `0.2.0-preview.7` Build `424`）后确认下载、校验签名与 SHA-256、创建数据库快照、原子替换并自动重启；保留原有账号、会话、项目、Skill、MCP 及偏好。
3. **失败恢复与回滚**：安装或新版本启动数据库校验失败时，保留现场快照与故障副本，退出后恢复备份应用与匹配的数据库快照。未确认退出的任务与 `AUTH-B3` / `AUTH-B4-T1A` 门禁会阻止更新覆盖正在运行的会话。

## Build 427（`0.2.0-preview.10`）最终候选收口与受控工程准备

- **主工作台桥接与日常收口**：
  - `apps/desktop/src-tauri/src/native_preview/mod.rs` 新增 `OwnedProcess` 与 `PreviewTransport::MacPersonal`，仅在用户通过 `.mac-personal-acp-opt-in.json` 显式授权且二进制/目录摘要匹配时开放连接；未授权/离线/测试路径仍严格返回 `MAC_PREVIEW_CLOSED`。
  - `apps/desktop/src/Desktop.tsx`、`apps/desktop/src/agentCapability.ts`、`apps/desktop/src/AgentAccountCenter.tsx`、`apps/desktop/src/quotaModel.ts` 与 `apps/desktop/src/nativePreviewModel.ts` 完成「授权启用本机运行 → 连接运行时 → 断开连接 / 停用运行」、AGY 实时额度分组展示与耗尽拦截提示、Cursor 已核验连接与重连、MiniMax 隔离登录命令一键复制。
  - AGY 连接成功后在锁外异步预取 `agy usage --json` 额度视图至 `inner.quota`，打开额度中心即可直接查看分组保护状态。
- **`AUTH-B4-T1A` 窄范围个人工程准备**：
  - 新增 `apps/desktop/src-tauri/src/engineering/personal_sandbox.rs`（路径越界/符号链接逃逸/敏感文件/CI 工作流拦截、`32 KiB` diff 上限、SHA-256 绑定、恢复快照与校验回滚、JSONL 审计记录），`3/3` 单测通过；`engineering::admit()` 与 `AUTH-B4-T1A` 维持 **HOLD**，`REVIEWED_HUMAN_PTY` 维持 `false`。
  - 方案详见 `docs/delivery/CODEX-CONTROLLED-ENGINEERING-TEST-PLAN.md`。

## 与 Kody 后续成果的增量集成

- 当前基线已包含 Kody PR #55 (`4a24eaae6e218459596a4a4d55e158e845df6218`)，远端核对 Kody 分支 `collab/macos-personal-delivery-001` 仍停留在 `4a24eaae`。
- 后续 Kody 提交新增量时，在独立临时工作树执行 `git merge-tree` 预检，重点核对 `native/chat/mod.rs`、`native_preview/mac_antigravity.rs`、`mac_environment/*`、`updates.rs` 与 `.github/workflows/*`，重新运行双平台回归后合入。

## 人工验收清单

- [ ] 核验 `0.2.0-preview.6`（Build `423`）引导包并在备份后完成最后一次人工引导安装。
- [ ] 在应用内「软件更新」点击「检查更新」，确认检出 `0.2.0-preview.7`（Build `424`）、校验签名并完成自动重启升级。
- [ ] 重新核对 Codex 登录与额度，完成真实对话、流式输出、停止与恢复。
- [ ] 在「Agent 与账户」核对其他五个客户端的状态与限制（如需 Cursor 登录，请先在终端运行 `cursor-agent login`）。
- [ ] 核对现有项目、会话、Skill/MCP 声明与偏好在升级后完整保留。
