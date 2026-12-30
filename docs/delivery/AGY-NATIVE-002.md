# AGY-NATIVE-002 · Alpha.2 集成契约

Antigravity 使用与 Codex、DeepSeek Harness 相同的 Native Preview 宿主和既有 ACP Client。本分支不新增 AGY 专用工作台。Alpha.2 统一界面继续由 `minimax/ux-001-alpha2-p0` 接续，本文件只说明要改的判定。

## 宿主快照

`snapshot.agents.antigravity.install.isolation`：

| 字段 | 会话可用时 | 含义 |
| --- | --- | --- |
| `proven` | `true` | 启动参数已由 2026-12-18 的进程打开追踪证明。与 `LIBRAVION_AGY_ISOLATION_PROVEN` 无关，宿主不读这个变量。 |
| `safe` | `true` | 已找到官方 CLI，且隔离 home / 工作目录祖先审计通过。 |
| `blockedReason` | `null` | 非空时只阻断 AGY。文案可能是缺少 CLI，或隔离 home / 祖先 hooks 审计失败。 |
| `quotaAllowed` | `false` | `agy usage` 没有隔离参数，实机会打开用户插件配置。保持禁用。 |
| `geminiDir` | 预览根下的 `antigravity-home/gemini` | 官方 `--gemini-dir`。 |
| `appDataDir` | `antigravity-acp` | 相对 gemini 目录的官方 `--app-data-dir`。 |
| `includeDefaultCustomizations` | `false` | 对应 `--include-default-customizations=false`。 |
| `geminiHomeSet` | `false` | 产品不设置 `GEMINI_HOME`。 |

同一 Agent 状态上的 `connected`、`connecting`、`lastError`、`safeToStart`、`manualDisconnect`、`jobActive` 与会话 `config.models` / `config.efforts` / `history` 就是连接、模型目录和会话数据。思考强度的配置 id 是 `thought_level`。

## Alpha.2 最小修改

只改 `apps/desktop/src/agentCapability.ts` 的 `buildAgyManifest`。现在它固定返回 `availability: 'blocked_by_gate'` 和空模型列表。

- `isolation.safe === true` 且 `connected === true`：`availability = 'ready'`，`plainTextChat = true`。模型取当前会话目录，形状与 DeepSeek Harness 相同。
- `isolation.safe === true` 且未连接：`availability = 'disconnected'`，保留人工重连，不自动重发。
- `isolation.safe !== true`：维持 `blocked_by_gate`。用户文案仍用现有固定句子，不把宿主原文或环境变量名显示到默认界面。
- `quotaReporting` 保持 `disabled_by_gate`。不要因为会话可用就发出额度请求。
- 不新增页面，不新增 AGY 专用工作台。首页现有 Agent 入口读取上面的 manifest 即可。

## 已验证的启动边界

阳性对照能记录对本机 `~\.gemini\config\hooks.json` 的打开。随后一次官方参数下的 `session/prompt` 完成并回复 `OK`，用户 hooks、plugins、MCP、skills、rules、`config.json` 的打开次数为 0。

同一次追踪打开了用户 `~\.gemini\antigravity\daemon`、`antigravity-ide\daemon`、`antigravity-backup\daemon` 目录对象，没有打开其中的文件。这是已知残余，不是 hooks / plugins / MCP 加载。

`agy usage --json` 在读到额度结果前打开用户 `antigravity-cli\secplugins\config.json`。额度因此继续禁用，不阻塞会话。

## 产品实机会话

`LIBRAVION_AGY_LIVE=1` 下 `agy_live_native_session_when_authorized` 通过（2026-12-18，约 26 秒，现有订阅，两次短 prompt）：

- 已有账户经钥匙串自动连接，未复制凭据文件。
- `session/new` 给出至少两个模型，`effortConfigId` 为 `thought_level`，选择 `low` 后生效。
- “Reply with exactly OK” 观察到流式 delta，保存文本含 OK。`stopConfirmed` 仍为 false。
- 关闭宿主后，命令行含该隔离目录的 `agy.exe` 为 0。新宿主能读到历史并 resume。
- 隔离 home 写入 hooks 后连接失败且文案含 hooks；删除该文件后可再次连接并 resume。
- 第二次 prompt 在登记取消后 `queued=true`、`stopConfirmed=false`，关闭后进程为 0。

AGY 传输丢掉目录、命令、计划和会话信息类更新，不把它们写成助手文本。`tool_call` 仍使轮次 UNKNOWN。官方 CLI 写入的唯一内置 `plugins.swarm.enabled=true` 允许再次启动；其他插件条目继续阻断。

Windows 候选：`D:\Libravion\agy-native-002-proof\candidate\Libravion.exe`，13,837,824 bytes，SHA-256 `B6C097F6E37AF0600F4216A2EA5112CB8A57AB76C7C6C690CA56F3CFB44F6541`。前端 `tsc` 与 Vite 生产构建通过（1707 modules）。该 exe 未做窗口冒烟。

仍无 OS 沙箱。取消只登记，不证明生成已停止。daemon 目录对象残余保持。额度保持禁用。
