# ORCA-AGENT-SUPPORT-MATRIX · Agent 支持情况矩阵（Antigravity / MiniMax / 全量）

> LIBRAVION-REUSE-001 · R04 · 阶段 RESEARCH ONLY
> 固定源码：`stablyai/orca@793dd75aa78902f328be633ec0dff17550b74cb3`（tag `v1.4.308`）
> 配套：[架构地图](ORCA-ARCHITECTURE-MAP.md) · [DSH/ACP 集成](ORCA-DSH-ACP-INTEGRATION.md) · [许可证与依赖](ORCA-LICENSE-DEPENDENCY-REVIEW.md)

## 0. 口径与取证方法

任务书要求：**「若不存在对应的原生适配实现，标记为 NOT FOUND 或 UNKNOWN，不得虚构支持能力。」**

本文件的取证方法（全部为 E1/E2 静态证据）：

1. **类型层**：`src/shared/agent-launch/catalog/tui-agent.ts` 的 `TuiAgent` 联合类型 —— 决定「Orca 是否把它当作一等 Agent」。
2. **启动层**：`src/shared/agent-launch/catalog/tui-agent-config.ts` 的 `TUI_AGENT_CONFIG_SOURCE` —— 决定「怎么启动、怎么注入 prompt」。
3. **结构化层**：`src/main/acp/launch/acp-launch-registry.ts` 的 `ACP_LAUNCH_SPECS`（22 项）与 `src/main/codex/structured/launch/codex-structured-agent-definition.ts` —— 决定「是否有协议级会话」。
4. **额度层**：`src/main/rate-limits/providers/` 的厂商目录 —— 决定「是否能读额度」。
5. **文档层**：`docs/site/content/docs/agents/supported.mdx` 的支持表 —— 交叉验证（E1）。

**本轮未做**：未安装任何 Agent CLI，未登录任何账户，未发起任何推理，未读取任何凭据文件。

**支持强度的定义**（本文件自定，与任务书第 12 节证据等级并行）：

| 强度 | 含义 |
| --- | --- |
| **NATIVE-PROTOCOL** | 有协议级会话实现（结构化事件、可恢复、可审批） |
| **ACP** | 通过官方 ACP 接入（协议级会话 + 通用适配层） |
| **CLI-TERMINAL** | 仅终端嵌入（PTY 跑 CLI，无结构化事件） |
| **CLI-ONLY** | 仅有 CLI 启动配置，无额度/账号/结构化任何附加 |
| **NOT FOUND** | 在上述任何一层都未发现实现 |

## 1. 结论速览

1. **Antigravity 是 Orca 支持最深的一批 Agent 之一**：ACP 协议接入 + 原生账号体系（多登录、凭据编解码、账号切换、启动恢复）+ 额度读取 + hooks + transcript 对账 + 子会话观察 + 额度通知解析。**但它没有「厂商原生云端执行」**。
2. **MiniMax 是「CLI-TERMINAL + 额度读取」级支持**：有 TUI Agent 配置（`mcode` 启动、`minimax-code` 进程名、prompt 注入语法）、有独立的凭据存储（API Key / session cookie）、有额度抓取器（海外站 + 国内站）。**没有 ACP spec、没有结构化会话、没有原生协议适配。**
3. **Orca 的 ACP 适配层覆盖 22 个 Agent**（Grok、OpenCode、OpenCode2、OMP、Antigravity、Copilot、Kimi、Cursor、Hermes、Kiro、Goose、Auggie、Kilo、Mimo、Gemini、Droid、Qwen Code、Cline、Devin、CodeBuddy、DSH、Qoder CN —— 共 22 个），**Codex 与 Claude 走各自原生协议**。
4. **`TuiAgent` 共 47 个**：其中 20 个有 ACP spec（另 2 个 ACP spec 的 agent 名 `mimo` / `auggie` 不在 `TuiAgent` 联合类型内，故 ACP spec 合计 22 个），1 个（Codex）有原生 app-server，1 个（Claude）有 Claude Agent SDK。**其余 25 个是纯终端嵌入**（含 `minimax-code`、`mimo-code`、`zcode`、`muse`、`qoder` 等）。
5. **不存在厂商原生托管 Agent（如 Codex Cloud）的接入**。Antigravity、Codex、MiniMax 的模型推理都在厂商云端，但 **Agent 循环与工具执行始终在用户自己的机器上**。

## 2. Antigravity 专项

### 2.1 支持层次判定

| 层 | 证据 | 结论 |
| --- | --- | --- |
| 类型层 | `TuiAgent` 含 `'antigravity'` | 一等 Agent |
| 启动层 | `TUI_AGENT_CONFIG_SOURCE.antigravity` | 终端启动 + prompt 注入 |
| 协议层 | `ACP_LAUNCH_SPECS` 含 `ANTIGRAVITY_LAUNCH_SPEC`（`src/main/antigravity/antigravity-acp-launch-spec.ts`） | **ACP 协议接入** |
| 启动命令 | `ACP_CHAT_COMMAND_IGNORING_TERMINAL.antigravity = { command: 'agy', args: ['acp'] }` | 固定 `agy acp` |
| 账号层 | `src/main/antigravity/native-account-service.ts`（`AntigravityAccountService`）、`native-account-store.ts`、`native-credential-codec.ts`、`native-account-launch-restore.ts`、`native-account-selection-commit.ts` | **原生账号体系** |
| 额度层 | `src/main/rate-limits/providers/antigravity/`（12 个文件） | **额度读取** |
| hooks | `src/main/antigravity/hook-events.ts`、`hook-command.ts`、`hooks-json-bundle.ts`、`hooks-json-status.ts` | hooks 支持 |
| transcript | `antigravity-transcript-reconcile.ts`（+ 6 个变体）、`antigravity-transcript-turns.ts`、`antigravity-transcript-import.ts`、`antigravity-transcript-prompt-digests.ts` | **与外部 transcript 对账** |
| 子会话 | `antigravity-child-session-observer.ts`、`antigravity-child-state.ts`、`antigravity-subagent-metadata.ts` | 子会话观察 |
| 额度通知 | `src/main/acp/acp-dialects/antigravity-quota-notice.ts` | 从回复文本识别额度耗尽 |
| 模型 | `antigravity-model-listing.ts`、`agy-session-model-discovery.ts` | 模型目录 |
| 凭据 | `native-credential-codec.ts`、`native-linux-credentials.ts`、`native-wsl-credentials.ts`、`native-windows-token-decode.ts`、`native-file-credential-*.ts` | 多平台凭据 |
| 编排 | `antigravity-terminal-approval-holds.ts`、`antigravity-terminal-approval-security.test.ts` | Antigravity 特有的审批保持 |

### 2.2 「官方结构化协议」判定

Orca 对 Antigravity 使用的是 **ACP（Agent Client Protocol）**，不是 Google 的私有结构化协议。证据：

- `ANTIGRAVITY_ACP_DIALECT` / `ANTIGRAVITY_AGY_ORCA_HOME_DIALECT`（`src/main/acp/acp-dialects/antigravity-dialect.ts`）。
- `src/main/antigravity/antigravity-host-acp.test.ts`、`agy-acp-auth-state.ts`、`antigravity-acp-environment-sanitizer.ts`。

**因此「官方结构化协议」= ACP（跨厂商通用），Google 私有协议 = NOT FOUND。**

### 2.3 账号与登录路由

`src/main/antigravity/antigravity-chat-route.ts` 决定「这次聊天用哪个登录」：

- `antigravityChatRunsOnAgyHome`、`savedChatAuthIsPersonal`、`savedChatAuthOverridesAgyHost`、`savedChatAuthUsesAgyLogin`、`captureAntigravityAgyAuthSnapshot`、`onAntigravityAgyOrcaHomeChanged`。

`antigravity-acp-launch-spec.ts` 头部注释：

> 「Every Antigravity chat runs `agy acp`: on agy's own home and login for a Google account, or on a home Orca owns (`--gemini-dir`) for any other method, and for chats Orca's retired server started.」

即：**Google 账号走 agy 自己的 home 与登录；其他认证方式走 Orca 自己拥有的 home（`--gemini-dir`）**。

`scrubAgyHostEnvironment` 只在 Windows 上移除 `AGY_CLI_DISABLE_AUTO_UPDATE`（大小写变体），注释说明「A GEMINI_API_KEY is left alone: agy uses it only where its own settings pick a key provider.」

### 2.4 额度读取的真实形态

`src/main/acp/acp-dialects/antigravity-quota-notice.ts` 的 `QUOTA_NOTICE_LEAD` 正则匹配 agy 的告警行，例如：

> `<warning> Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h30m0s.`

`isAntigravityQuotaNotice(text)` 要求：长度 ≤ 2048、**单行**、匹配 lead 正则。注释：**「Only these leads are agy's: other warning prose naming quota is the model's.」**

`antigravityQuotaFailure(words, at)` 把额度耗尽映射为 `stopReason: 'rate_limit'` + `usageLimit.resetsAt`（由 `providerResetWaitMs(words)` 相对时间转绝对时间）。

**这是「从模型输出文本推断额度」的路径 —— 精度低于厂商 API 上报。** Libravion 若复用，必须在回执里标明该额度是**推断值**而非官方读数。

### 2.5 Antigravity 远程支持

编排文档明确：**「Orca prepares trust for a local Antigravity child worktree before starting its worker. Antigravity supervision over SSH is not supported by this trust setup.」**（`docs/site/content/docs/cli/orchestration.mdx`）

即 **Antigravity 的受监督 worker 只能在本地跑，SSH 远程不支持**。这是 E1 级文档事实。

### 2.6 Antigravity 判定汇总

| 能力类型 | 判定 |
| --- | --- |
| 官方结构化协议 | **ACP（官方通用协议）**；Google 私有协议 **NOT FOUND** |
| 原生 CLI | **有**（`agy`，`agy acp`） |
| 终端嵌入 | **有** |
| 自定义 Agent 配置 | **有**（`ANTIGRAVITY_LAUNCH_SPEC` 的 `userLaunchArgs`/`configuredModel`/`ownMcpServers`/`resolveProcessCwd` 等） |
| 远程运行 | **部分**：Antigravity 本身可在 SSH/远程主机上启动（终端模式），但**受监督编排不支持 SSH** |
| 厂商原生云端执行 | **NOT FOUND**。模型推理在 Google 云端，但 Agent 循环与工具执行在用户机器上 |

## 3. MiniMax 专项

### 3.1 支持层次判定

| 层 | 证据 | 结论 |
| --- | --- | --- |
| 类型层 | `TuiAgent` 含 `'minimax-code'`（注释「MiniMax Code」） | 一等 Agent |
| 启动层 | `TUI_AGENT_CONFIG_SOURCE['minimax-code']`：`detectCmd: 'mcode'`、`expectedProcess: 'minimax-code'`、`promptInjectionMode: 'argv'`、`argvPromptSeparator: '--'`、`argvReservedPrompts: MINIMAX_CODE_SUBCOMMANDS` | **CLI 启动 + argv 注入** |
| 协议层 | `ACP_LAUNCH_SPECS` **不含** MiniMax；`src/main/acp/**` 中 `minimax` 只出现在 `qoder-cn-dialect.test.ts`（**Qoder CN 的模型名里含 MiniMax-M4**，与 MiniMax Agent 无关） | **无 ACP 接入** |
| 原生协议 | `src/main/minimax/` 仅 3 个文件：`minimax-api-key-store.ts`、`minimax-cookie-store.ts`、`minimax-credential-commands.ts` —— **全部是凭据与额度辅助** | **无原生协议适配** |
| 额度层 | `src/main/rate-limits/providers/minimax/`（4 个文件）+ `src/main/ipc/accounts/minimax-credentials.ts` | **额度读取** |
| 凭据层 | `minimax-api-key-store.ts`（API Key）、`minimax-cookie-store.ts`（session cookie），均为信封加密存储（`COOKIE_ENVELOPE_PREFIX`、`getMiniMaxApiKeyProtection`） | 有 |
| 结构化会话 | `src/main/native-chat/**` 中检索 `minimax` **无命中** | **无结构化会话** |
| 文档 | `supported.mdx`：「MiniMax | Auto-setup, usage tracking, rate-limit tracking」 | 与源码一致 |

### 3.2 启动命令的语法特殊性

`src/shared/agent-status/process/minimax-code-non-interactive-command.ts` 处理 `mcode` 的一个真实坑：

> 「mcode 0.8.3 grammar. `init` and bare `provider`/`plugin`/`mcp` open the TUI; their child commands do not.」
> 「Why: mcode still dispatches a subcommand named right after `--` (`mcode -- logout` logs out).」

分类：

- **一次性子命令**（`ONE_SHOT_SUBCOMMANDS`）：`exec`、`acp`、`app-server`、`app`、`ppt`、`login`、`logout`、`update`、`help`。
- **TUI 或其子命令**（`TUI_OR_CHILD_SUBCOMMANDS`）：`provider`、`plugin`、`mcp`。
- `init` 单独归类。

**重要观察**：`mcode` **自身提供** `acp`、`app-server`、`exec` 子命令。也就是说 **MiniMax 的 CLI 有能力提供结构化协议，但 Orca 没有使用它** —— Orca 只把 mcode 当终端 Agent 跑。

**这是本轮对 Libravion 最有价值的一条 R04 发现**：如果 Libravion 的目标是 Provider-independent，MiniMax 侧可能存在一条**尚未被任何客户端利用的结构化接入路径**（`mcode acp` / `mcode app-server`）。但：
- 本轮**未验证**这些子命令的实际行为（E0）；
- Orca 选择不用，可能有原因（稳定性、协议差异、许可或账号体系）。

**建议列入验证计划的第一优先项**（见验证计划 V-07）。

### 3.3 额度读取的真实形态

`src/main/rate-limits/providers/minimax/`：

| 文件 | 作用 |
| --- | --- |
| `minimax-request-context.ts` | 端点与请求头。`MINIMAX_OVERSEAS_BASE = 'https://platform.minimax.io'`、`MINIMAX_CN_BASE = 'https://www.minimaxi.com'`；含 `Referer` 头构造、`redactMiniMaxSecret`。 |
| `minimax-fetcher.ts` | 三种传输：session cookie jar → 手动 Cookie 头回退 → API Key。15 秒超时。 |
| `minimax-fetcher-parse.ts` | 解析 `model_remains[]`，字段含 `current_interval_remaining_percent`、`start_time`、`end_time`、`remains_time`、`current_weekly_remaining_percent`、`weekly_remains_time`、`weekly_boost_permille`。**HTTP 200 + `status_code: 1004` = 凭据过期**。 |
| `minimax-fetcher-data.ts` | 数据结构与错误构造。 |

**这是厂商控制台的真实接口**（不是官方开放 API），抓取对象是**账号控制台上的剩余额度百分比**。

**风险提示（对 Libravion 的合规意义）**：这种抓取方式依赖非公开接口，稳定性与合规性均无保证。Libravion 若采用，必须：
- 明确标注数据来源为「非公开接口读取」；
- 具备失效时的降级（返回 UNKNOWN，不猜测）；
- 不在任何情况下把百分比当成「官方额度」上报给用户。

### 3.4 MiniMax 判定汇总

| 能力类型 | 判定 |
| --- | --- |
| 官方结构化协议 | **NOT FOUND**（Orca 未实现任何 MiniMax 协议适配；mcode 自身的 `acp`/`app-server` 子命令未被使用） |
| 原生 CLI | **有**（`mcode`） |
| 终端嵌入 | **有** |
| 自定义 Agent 配置 | **部分**：有 `detectCmd`/`expectedProcess`/prompt 注入语法/命令覆盖（`agentCmdOverrides`），**无 launch spec 级的模型/账号/权限配置** |
| 远程运行 | **有**（作为终端 Agent 可在 SSH/远程主机运行；无专属适配层） |
| 厂商原生云端执行 | **NOT FOUND** |
| 额度可见性 | **有**（非公开接口，海外/国内双端点） |

## 4. 全量 Agent 矩阵

图例：`P`=NATIVE-PROTOCOL、`A`=ACP、`T`=CLI-TERMINAL、`U`=额度读取、`Acc`=多账号体系、`H`=hooks、`S`=结构化会话。

| Agent | 协议层 | 额度 | 多账号 | hooks | 结构化会话 | 备注 |
| --- | --- | --- | --- | --- | --- | --- |
| Codex | **P**（App Server） | U | Acc | H | S | 本文件另见 Codex 专项 |
| Claude Code | **P**（Agent SDK） | U | Acc | H | S | `src/main/claude/sdk-transport/` |
| Antigravity | **A** | U | Acc | H | S | 额度含「文本推断」路径 |
| DeepSeek Harness | **A** | U | Acc（目录） | H | S | 另有 `dsh-tui` 终端路径 |
| Grok | **A** | U | Acc（`GROK_HOME`） | — | S | |
| OpenCode / OpenCode2 | **A** | U（`opencode-go`） | Acc | — | S | 1.x 与 2.x 模型发现方式不同 |
| OMP | **A** | — | Acc | — | S | `fork: 'tip'`（有 transcript 导入器） |
| Copilot | **A** | U | Acc | — | S | |
| Kimi | **A** | U | Acc | — | S | |
| Cursor | **A** | U | Acc | — | S | |
| Hermes | **A** | — | — | — | S | |
| Kiro | **A** | — | Acc | — | S | 固定 `kiro-cli acp --agent-engine v3 --auth-method cli` |
| Goose | **A** | — | — | — | S | |
| Auggie | **A** | — | — | — | S | |
| Kilocode | **A** | — | — | — | S | |
| Mimo | **A** | — | — | — | S | |
| Gemini | **A** | U | — | — | S | |
| Droid | **A** | — | Acc | — | S | 有 subagents 处理 |
| Qwen Code | **A** | — | — | — | S | |
| Cline | **A** | — | — | — | S | |
| Devin | **A** | — | Acc | — | S | 有 rate limit 处理 |
| CodeBuddy | **A** | — | — | H | S | |
| Qoder CN | **A** | — | — | — | S | 模型名含 MiniMax-M4 |
| Muse | T | U（`muse-usage`） | — | H | — | |
| ZCode | T | U | Acc（plan site） | H | — | 需带 TUI 的 CLI |
| MiniMax Code | T | U | Acc（凭据） | — | — | 见 §3 |
| Qoder（国际） | T | — | — | H | — | 有 workspace trust、session resume、受监督 worker |
| Aider / Autohand / Amp / Charm Crush / Codebuff / Freebuff / Command Code / Continue / Mistral Vibe / Rovo Dev / OpenClaw / Trae / Reasonix / Jcode / Ante / Prime Agent / Pi / MiMo Code | T | 部分 | 部分 | 部分 | 部分 | 见 `supported.mdx` |
| **厂商原生托管 Agent（Codex Cloud 等）** | — | — | — | — | — | **NOT FOUND** |

**表格的证据边界**：协议层、额度层、账号层、hooks 层来自源码枚举（E2）；「结构化会话」列以该 Agent 是否出现在 `ACP_LAUNCH_SPECS` 或有原生 adapter 为准（E2）。文档层的「Auto-setup / Deep integration」等描述只作交叉参考（E1）。**所有运行时行为均为 E0。**

## 5. 终端嵌入层的实现（CLI-TERMINAL 的通用机制）

即使不接协议，Orca 对终端 Agent 也做了大量工程，这部分对 Libravion 同样有参考价值：

### 5.1 启动配置

`src/shared/agent-launch/catalog/tui-agent-config.ts` 的 `TuiAgentConfigSource` 字段（从源码条目归纳）：

| 字段 | 语义 |
| --- | --- |
| `detectCmd` / `detectCmdAliases` | 检测命令 |
| `expectedProcess` | 期望的进程名（用于状态识别） |
| `promptInjectionMode` | `argv` / `flag-prompt` / `flag-prompt-interactive` |
| `argvPromptSeparator` | argv 注入的分隔符（如 `--`） |
| `argvReservedPrompts` | 保留子命令（防止把子命令当 prompt） |
| `draftPromptFlag` / `draftPromptEnvVar` | 草稿 prompt 的注入方式 |
| `draftPasteReadySignal` | 「可以粘贴了」的判定信号 |
| `preflightTrust` | 信任预检 |
| `ctrlEnterEncoding` / `windowsShiftEnterEncoding` | 终端按键编码 |
| `submitRetryBudgetMs` | 提交重试预算 |

**「终端 Agent 也有大量方言」这个事实本身**说明：即便走终端路径，通用适配层也不简单。Libravion 若要支持多家 CLI，同样需要「每家一个方言」的分层。

### 5.2 状态识别

`src/shared/agent-status/` 下有 `title/`（标题识别）、`process/`（进程识别）、`identity/`（agent kind）、`presentation/`（展示）。例如 `src/shared/agent-status/title/providers/mcode-terminal-title.ts` —— **MiniMax 的终端标题识别是独立实现的**。

### 5.3 权限默认值（重要）

`docs/site/content/docs/agents/supported.mdx`：

> 「For new launches, Orca pre-fills each supported CLI's permission-bypass flag — `--dangerously-skip-permissions` for Claude, `--dangerously-bypass-approvals-and-sandbox` for Codex, `--yolo` for Gemini / Cursor / Crush / Kimi / Muse / Rovo Dev / Hermes / GitHub Copilot / Command Code, `--mode yolo` for ZCode, plus the equivalent flag for every other agent that exposes one.」

并且同一页顶部的 Callout：

> 「The defaults below pass each agent's permission-bypass flag for new launches. **A worktree is an isolated checkout, not a security sandbox**: the agent can still access files and network resources available to its process. Choose **Manual** in Settings → Agents → Agent Permissions unless you intentionally trust the agent and the task.」

**这是本文件对 Libravion 治理最重要的一条负面证据**：**Orca 的默认权限姿态是「绕过审批」，且官方文档明确声明 worktree 不是沙箱。**

对照 WF5：Libravion 的默认是 deny-by-default（`docs/v5/shared-contract.md` 的 Task Data Policy 示例 `remote_processing_allowed: false`、`external_transfer_allowed: false`）。**两者默认姿态相反。** 这直接决定了「Orca 作为外部执行后端」这条路线的治理代价（见路线比较 R07）。

## 6. 对 Libravion 的三条判断

1. **Antigravity 与 MiniMax 的支持层级差异很大，不能合并评估。** Antigravity 已具备完整的 ACP 接入 + 原生账号 + 额度 + hooks + transcript 对账，是**协议级成熟集成**；MiniMax 只有终端 + 凭据 + 额度，是**CLI 级集成**。
2. **「厂商原生云端执行」在 Orca 里是彻底的 NOT FOUND。** 任务书 R05 第 4 点的三类区分中，第 3 类（厂商原生托管 Agent）在 Orca 无对应物，因此「以 Orca 为外部执行后端」这条路线**无法解决** Libravion 的「本机关机后的持续执行 + 厂商托管」诉求，除非另接厂商云端 API。
3. **MiniMax 侧可能存在一条未被利用的结构化路径**（`mcode acp` / `mcode app-server`）。这与 Libravion 的 Provider-independent 目标直接相关，但**未经验证**，应作为独立验证项而非结论。

## 7. 本模块未完成与未验证项

| 项 | 状态 |
| --- | --- |
| 所有 Agent 的实际运行行为 | **E0**（本轮全部为源码静态分析） |
| `mcode acp` / `mcode app-server` 的实际行为 | **E0**，**最高优先级待验证** |
| MiniMax 额度接口的稳定性与合规性 | **E0**，未做合规评估 |
| Antigravity `agy acp` 的实际会话能力 | **E0** |
| 24 个纯终端 Agent 的逐个启动语义 | **未逐个研究** |
| `supported.mdx` 声称的「Deep integration」与源码的逐项对应 | **部分**，本轮只核对了 Antigravity、MiniMax、DSH、Codex、Claude |
| Orca 私有服务（遥测、PostHog、Orca Cloud 账号）对这些能力的影响 | **部分识别**，见许可证与依赖文件 |

## 8. 证据索引

| 编号 | 路径 | 支撑结论 |
| --- | --- | --- |
| G01 | `src/shared/agent-launch/catalog/tui-agent.ts` | 47 个 TuiAgent |
| G02 | `src/shared/agent-launch/catalog/tui-agent-config.ts` | 终端启动方言 |
| G03 | `src/main/acp/launch/acp-launch-registry.ts` | 22 个 ACP spec 清单 |
| G04 | `src/main/antigravity/antigravity-acp-launch-spec.ts` | Antigravity ACP launch spec |
| G05 | `src/main/antigravity/antigravity-chat-route.ts` | 登录路由 |
| G06 | `src/main/antigravity/native-account-service.ts` 等 12 个 `native-*` 文件 | Antigravity 原生账号体系 |
| G07 | `src/main/acp/acp-dialects/antigravity-quota-notice.ts` | Antigravity 额度文本推断 |
| G08 | `src/main/rate-limits/providers/antigravity/` | Antigravity 额度读取 |
| G09 | `src/main/minimax/`（3 文件） | MiniMax 仅有凭据与额度辅助 |
| G10 | `src/main/rate-limits/providers/minimax/`（4 文件） | MiniMax 额度抓取实现 |
| G11 | `src/shared/agent-status/process/minimax-code-non-interactive-command.ts` | `mcode` 子命令语法与 `acp`/`app-server` 存在 |
| G12 | `src/main/rate-limits/providers/` 目录 | 13 个额度厂商 |
| G13 | `docs/site/content/docs/agents/supported.mdx` | 支持表、权限默认值、worktree 非沙箱声明 |
| G14 | `docs/site/content/docs/agents/antigravity.mdx` | Antigravity CLI 安装与发现 |
| G15 | `docs/site/content/docs/cli/orchestration.mdx` | Antigravity 受监督 worker 不支持 SSH |
| G16 | `src/main/rate-limits/providers/deepseek/deepseek-fetcher.ts` | DeepSeek 官方 `/user/balance` 额度 |
| G17 | `src/shared/agent-status/title/providers/mcode-terminal-title.ts` | MiniMax 终端标题识别 |
| G18 | `src/shared/agent-launch/catalog/acp-chat-command-display.ts` | 三个忽略终端设置的 ACP 目标 |

---
状态：**READY FOR HUMAN REVIEW**
