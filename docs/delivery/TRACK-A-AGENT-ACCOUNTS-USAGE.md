# Track A · 五 Agent 账号授权、计费来源与只读额度

任务：本会话 `/goal` 指令（2026-12-19）——打通 Codex、DeepSeek Harness、Antigravity、MiniMax Code、Cursor 的账号授权、计费识别与额度显示。

- 分支：`zcode/track-a-agent-accounts-usage`（自 `minimax/ux-001-triple-agent` @ `754294a62267f1b74d379f3a5949d9c862782e5e`）
- 工作树：`worktrees/track-a-agent-accounts-usage/Libravion`
- 远端核对：`origin/main` = `6a430f45b7171ed02cf0af7e71e48113d4ce8418`（2026-12-14，仅文档变更）；`origin/minimax/ux-001-triple-agent` = `754294a62…`。已按 Human 后续明确授权推送任务分支 `origin/zcode/track-a-agent-accounts-usage` 并创建 Draft PR [#25](https://github.com/waynewayne893/Libravion/pull/25)（base `minimax/ux-001-triple-agent`）。未合并 `main`。
- 状态：**OFFLINE VERIFIED — REAL-ACCOUNT VERIFICATION PENDING**。`execution=succeeded`（离线验证完成），`review=pending`，`acceptance=pending`。这是执行者交付，不是 Human 验收。

## 输入与候选

| 项 | 值 |
| --- | --- |
| 输入基线 | `minimax/ux-001-triple-agent` @ `754294a62267f1b74d379f3a5949d9c862782e5e` |
| 代码提交（候选来源） | `b853456c712ae2e8bce6984e33feffa335312dca` |
| Windows 候选 | `reports/track-a-agent-accounts-usage/Libravion.exe`，13,954,048 bytes，SHA-256 `8b01f70e009b0ea6d7dce86f05f33def9fb6af41f3df2351075fad46f3b971bc` |
| 候选范围 | 由上述提交的源码构建：前端 1724 modules，`dist/assets/index-BUc7Wqcu.js` 与 `index-DMv44Gou.css` 已嵌入 EXE，IPC 命令名 `agent_account_request` 在二进制中可见 |
| 验证环境 | Windows 10（win32 10.0.22000 x64），Node 测试与 Vite 生产构建、Rust release 测试与构建均在本机完成 |

`reports/` 被 `.gitignore` 忽略，候选二进制只在本机工作树，不随提交入库。

授权与边界：本会话 `/goal`（R2）授权独立分支与独立工作树内的编辑、构建与离线测试；随后 Human 明确授权推送任务分支并创建 Draft PR（`zcode/track-a-agent-accounts-usage` → `origin`，PR #25，base `minimax/ux-001-triple-agent`）。未合并 `main`；未读取或复制 Token / Cookie / 登录目录；未登录、未付费、未改系统权限；未启动子 Agent；未新增计费资源或凭据；未抓取非公开接口；未新增页面。

## 五 Agent 验收表

| Agent | 实际登录方式 | 确认过的计费来源 | 能读的额度字段 | 测试证据 | 真实账号是否实测 | 剩余阻断 |
| --- | --- | --- | --- | --- | --- | --- |
| Codex | 复用本机 Codex CLI 原生登录（`codex login`，浏览器登录 ChatGPT 账号）；宿主只在连接已建立时调用 `account/read {"refreshToken":false}`；界面只提供「复制官方登录命令」，不代为登录 | 仅由 `account/read` 的 `account.type` 判定：`chatgpt` → 订阅套餐；`apiKey` → 按量付费 API；`amazonBedrock` / `gcp` / 其他 / 未读取 → 未知。额度耗尽不会自动切换计费 | `account/rateLimits/read`：`ordinaryUsageAllowed`、`resetCreditsAvailable`（仅次数）、每个限额桶的 `limitId` / `planType` / `limitReached` / `spendControlReached` / `primary`、`secondary`（`usedPercent`、`remainingPercent`、`windowMinutes`、`resetsAt`）/ `credits{hasCredits, unlimited, balance}`；`account/usage/read`：`lifetimeTokens`、`peakDailyTokens`、`longestRunningTurnSec`、`currentStreakDays`、`longestStreakDays`；显示读取时间与本地时钟，超过 15 分钟标「过期」；各桶分列、不求和 | Rust `agent_account::tests` 12/12（合成对端 10 种模式：chatgpt / apiKey / signedOut / accountError / limitsError / limitsCrash / legacy / sparse / usageUnsupported / silent）；Node 模型 11/11 + 组件 7/7；全量 Rust 230 passed / 0 failed / 1 ignored；全量 Node 124/124；typecheck 与 Vite build 通过 | **否**（本轮未读取任何真实账号；等待批准执行下方的只读读取与对账） | 需一次经批准的真实读取，并与同账号原生面板（Codex CLI `/status` 或 `chatgpt.com/codex/settings/usage`）逐项对账；若本机未登录，需用户自己在终端运行 `codex login` |
| DeepSeek Harness | 官方入口：在 DeepSeek Harness 应用内登录 DeepSeek 账号（系统浏览器授权）。Libravion 的接入通道不返回登录态（连接时不提供登录方式），界面固定「未确认登录」；本地若有已完成文本轮次的账号分组会话，只作为历史证据句，不当作确认 | 由厂商模型目录的 `group` 判定：`deepseek-account`（DeepSeek Account）→ 账号钱包（充值钱包 + 赠送钱包，按量扣减）；`deepseek-official`（DeepSeek API）→ 按量付费 API；无会话或分组缺失 → 未知。宿主 `AcpConfigCatalog::live_options` 只保留 `deepseek-account` 分组 | 无。接入通道不提供账号或额度接口；官方 `account.getBalance`（充值钱包 / 赠送钱包余额）只在 DSH 自身界面可用。界面显示「不可读取」及原因 | Node 模型：分组两态 + 无会话/分组缺失 → 未知、登录始终未确认、额度不可读取；组件：无宿主调用、随工作台快照更新；全量套件同上 | **否** | 官方无额度读取接口（能力上限，不是待接入）；登录态只能由用户在 DSH 应用内自行确认；真实计费分组需经批准启动一次真实 DSH 会话查看 |
| Antigravity | 官方 `agy login`（终端运行，登录保存在系统钥匙串）；`agy login --status` 可查询（退出码 0 表示已登录）。Libravion 的接入通道不返回账号状态 → 固定「未确认登录」，只提供「复制官方登录命令」 | 未知（不读取用户的套餐或 API Key 设置）。厂商文档列出的可能来源：Google AI 套餐额度；自带 Gemini API Key（按 API 价格）；AI credits 属套餐外用量，只有用户自行开启「Use AI Credits」才会使用（默认关闭） | 官方有只读命令 `agy usage --json`（对应 `/usage` 文档页），但实机追踪显示它没有隔离参数、会先打开用户目录的插件配置，现有隔离门禁因此保持 `quotaAllowed=false`，界面显示「阻断」及固定原因；本轮未读到任何字段 | Node 模型：门禁 `install.isolation.quotaAllowed=false` → 阻断、`true` → 仅「未读取」不伪装已读、计费始终未知；组件：随快照显示阻断；全量套件同上 | **否** | 隔离门禁阻断额度读取（要解除需先证明隔离读取路径，属安全边界，另行审批）；登录状态由用户自行运行 `agy login --status` 核对 |
| MiniMax Code | 运行时尚未接入 Libravion。官方入口：在终端运行 `mcode login`（`--no-browser` 只打印授权链接）；`mcode provider list --json` 可只读查看凭证来源。界面只提供「复制官方登录命令」 | 未知（未接入）。厂商文档列出的可能来源：Token Plan / M Plan 订阅（本机只读盘点 `mcode provider list --json` 看到 `minimaxModelSource=token_plan`、活跃 provider `minimax_oauth`，仅用于能力调研，不写入产品）、M Plan API 密钥（`sk-cp-…`，套餐专用，与按量付费密钥分开）、MiniMax API Key 或自定义 Provider（按量付费 API） | 无（未接入）。官方没有 `mcode` 非交互额度命令；额度在 MiniMax Code 设置「用量与模型」页与 CLI `/status` 查看；M Plan 另有 `mmx quota` 与文档化接口，但都需要 M Plan API 密钥 | Node 模型：未接入行 login=未接入、billing=未知、quota=未接入、lines 为空、文案不含升级/充值/购买；组件：五张卡、`mcode login` 复制按钮；全量套件同上 | **否** | 阻断于运行时尚未接入（依赖 Astra 的 Agent 接入 / 会话 / 停止层）；如需官方额度接口，先要配置 M Plan API 密钥（新凭据，需 Human 明确授权） |
| Cursor（2026-11-30 起为 Grok Build） | 运行时尚未接入 Libravion。官方入口：在终端运行 `grok login`（旧 CLI 为 `cursor-agent login`）。界面只提供「复制官方登录命令」 | 未知（未接入）。厂商文档列出的可能来源：X Subscription 与旧套餐的含额度用量池；预付 credits / 按需用量 / 自带 API Key（个人套餐的按需用量需手动开启，Teams 默认开启） | 无。官方未提供个人额度的 CLI 或 API（仅 `grok.com/dashboard/usage` 与编辑器设置可看）；Admin / Analytics API 只面向企业团队 | Node 模型 + 组件：未接入行、`grok login` 复制按钮、无工程标识；全量套件同上 | **否** | 阻断于运行时尚未接入；本机 PATH 无该 CLI；官方无个人额度接口 |

## 产品里接了什么

只复用既有「设置 › Agent 与账户」标签页，不新增页面：

- `Desktop.tsx` 中写死的「DeepSeek 账户与授权」面板（含硬编码「额度 未知」）替换为 `<AgentAccountCenter previewSnapshot={preview.snapshot} noProviderMode={noProviderMode} />`。
- `SettingsView.tsx` 删除 Agent 卡片上与其它 Track A 分支逐字节一致的硬编码「额度 未知」行，便于合并。
- 五张卡各显示三项：账号授权 / 计费来源 / 额度与用量；底部一行说明「厂商文档列出的计费来源，不是检测值」。不汇总五家额度，没有任何登录、切换计费、购买、升级或重置入口。
- **显式点击才读取**：打开标签页不发任何 IPC。唯一动作按钮「读取 Codex 账号与额度」调用 `agent_account_request`（`{"op":"read"}`）；Rust 请求枚举 `deny_unknown_fields` 且只有 `read` 一个变体。无 Provider GUI 测试模式下按钮禁用并说明原因。
- **宿主只读投影**（`agent_account.rs`）：只通过工作台已持有的 Codex 连接，按顺序发三个文档化只读方法：
  1. `account/read {"refreshToken": false}`（`refreshToken:false` 保证不写入登录态）
  2. 仅当 `account` 非 null（已登录）才发 `account/rateLimits/read {}`
  3. 同样仅在已登录时发 `account/usage/read {}`
  未连接 / 注册表忙 / 有未决轮次或停止 / 无 Provider 模式 → 返回未读取的 idle 视图，不发任何 RPC、不启动任何进程、不推测任何值。
- **隐私边界**：投影从不含原始邮箱（仅 `u***@domain` 掩码）、`accountId`、`rateLimitUpsell` 横幅、reset-credit 明细、`dailyUsageBuckets`、上游错误原文（只留 `kind` 与数字 JSON-RPC 码）。WebView 只拿到 `agent_account.rs` 构造的投影。
- **状态语义**：进程已启动 ≠ 已登录；只有 `account/read` 返回受支持账号才显示「已登录」，`account: null` 显示「未登录」，其它一律「未确认登录」。失败 / 未连接 / 忙的应答不覆盖上一次成功读取，保留旧数据与时间戳并在上方说明原因。
- **计费语义**：`chatgpt` → 订阅套餐，`apiKey` → 按量付费 API，其余（`amazonBedrock`、`gcp`）→ 未知，不根据产品名猜；界面明文写着「不会把任何 Agent 切换到按量付费」，代码中不存在切换路径。
- **默认界面无工程标识**：新增的默认界面文案已改为用户语言；回归测试断言账号中心渲染文本与模型文案不含 `ACP`、`PID`、`Runtime ID`、`Medium IL`、`strictMediumVerified`、`policy=null`、`LIBRAVION_AGY_ISOLATION_PROVEN`、`fixture`、`SQLite`、`UNKNOWN`、`Pool`。

## 改动文件

- 宿主（Rust）：`apps/desktop/src-tauri/src/agent_account.rs`（新增，只读投影 + 12 个单元测试）；`apps/desktop/src-tauri/tests/account-fixture.mjs`（新增，合成 Codex 对端，收到任何非文档化方法即抛错，并断言 `refreshToken:false`、未登录时不请求额度/用量）；`native.rs`（`Registry::read_account_at`、`Server::read_account_at`、`pub(crate) fn spawn` 供测试）；`main.rs`（`mod agent_account`、`agent_account_request` 命令与注册）。
- 前端（TS）：`apps/desktop/src/agentAccountModel.ts`（新增）、`AgentAccountCenter.tsx`（新增）、`agentAccountStore.ts`（新增，仅内存、重启即未读取）、`agentAccount.css`（新增，只用既有主题变量）；`Desktop.tsx` 与 `SettingsView.tsx` 仅上述最小改动。
- 测试（Node）：`apps/desktop/test/agent-account-model.test.mjs`（新增 11 项）、`apps/desktop/test/agent-account-center.test.mjs`（新增 7 项）。

## 工程检查（2026-12-19，本机）

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript | `npm run typecheck` | 通过 |
| 前端生产构建 | `npm run build` | 通过，1724 modules；`dist/assets/index-BUc7Wqcu.js`、`index-DMv44Gou.css` |
| Node 全量 | `npm test` | **124 tests / 124 pass / 0 fail**（基线 106 + 新增 18） |
| Rust 新增用例 | `cargo test --release --locked --offline agent_account` | **12 passed / 0 failed**（合成对端；无真实运行时、账号或网络） |
| Rust 全量 | `cargo test --release --locked --offline -- --test-threads=1` | **230 passed / 0 failed / 1 ignored**（基线 218 + 新增 12；1 ignored 为既有用例） |
| Release 构建 | `cargo build --release --locked --offline` | 成功；`Libravion.exe` 13,954,048 bytes，SHA-256 `8b01f70e009b0ea6d7dce86f05f33def9fb6af41f3df2351075fad46f3b971bc` |

本机环境绕过（不写入仓库）：全局 npm 的 pacote 缺文件导致 `npm ci` 失败，`node_modules` 以目录联接复用 lockfile 相同的 `worktrees/ux-001-alpha2-p0/Libravion/node_modules`；MSVC `link.exe` 写 `%TEMP%` 报 LNK1104，构建时把 `TMP`/`TEMP` 指向 `apps/desktop/src-tauri/target/tmp`；`cargo fetch --locked` 后全离线运行，`Cargo.lock` 未改。

本轮**未做**候选 EXE 的窗口冒烟或任何真实账号读取；上面的 EXE 只经过构建与嵌入资产核对。

## 真实账号验证步骤（待 Human 批准，本轮未执行）

以下每一步都可能接触真实账号或产生一次真实调用，需 Human 针对具体动作批准后另行执行：

1. **Codex 只读读取与原生面板对账**（R2 只读，复用本机已有登录态，不读取凭据文件）
   - 启动 `reports/track-a-agent-accounts-usage/Libravion.exe`，按现有工作台流程连接 Codex，进入「设置 › Agent 与账户」，点击「读取 Codex 账号与额度」一次。
   - 记录：掩码邮箱与套餐类型、计费来源、各限额桶的窗口剩余百分比与重置时间、Token 用量、读取时间。
   - 同账号原生面板对账：Codex CLI 会话内 `/status`，或浏览器 `chatgpt.com/codex/settings/usage`。两边数值与时间填入验收记录，差异按实记录。
   - 若本机 Codex 尚未登录：由用户自己在终端运行 `codex login`（不要加 `--with-api-key`，那会把计费改为按量付费 API）。Libravion 不代为登录。
2. **DeepSeek Harness**：登录态需用户自己在 DSH 应用内确认；要核实真实账号的计费分组，需批准启动一次真实 DSH 会话（会产生真实调用，消耗该账号钱包额度）。额度字段官方不提供，无需再测。
3. **Antigravity**：登录状态由用户在终端运行 `agy login --status` 自行核对；额度读取被隔离门禁阻断，若需解开，须先由 Human 决定是否批准一条隔离的额度读取方案（不属于本轮）。
4. **MiniMax Code**：先由 Astra 的运行时接入就绪；若要接官方额度接口，需先配置 M Plan API 密钥（新凭据，需 Human 明确授权）。本轮只在终端做过 `mcode provider list --json` 只读盘点，未写入产品代码。
5. **Cursor / Grok Build**：本机 PATH 无该 CLI、运行时未接入；厂商无个人额度接口。若要接入，需先安装并由用户自己运行 `grok login`。

## DB-02 证据

```json
{
  "schema_version": 1,
  "task_id": "zcode/track-a-agent-accounts-usage",
  "stage": "deliver",
  "attempt": 1,
  "input_commit_sha": "754294a62267f1b74d379f3a5949d9c862782e5e",
  "candidate_commit_sha": "b853456c712ae2e8bce6984e33feffa335312dca",
  "run_inputs": {"branch": "zcode/track-a-agent-accounts-usage", "offline": true, "codex_fixture": "apps/desktop/src-tauri/tests/account-fixture.mjs"},
  "executor": "ZCode local (Windows)",
  "authorization": {
    "level": "R2",
    "scope": "独立分支与独立工作树内编辑、构建、离线测试；随后经 Human 明确授权推送任务分支并创建 Draft PR #25（base minimax/ux-001-triple-agent）；不合并 main、不读取或复制凭据、不登录/付费/改系统权限",
    "ref": "本会话用户 /goal 指令（2026-12-19）；本会话用户后续授权：“对，都做一下，这里建立新的”"
  },
  "criteria_ref": "本会话用户 /goal 指令：五家逐项核对、只读额度、不做汇总、一次性交付",
  "runs": [],
  "artifacts": [
    {
      "url": "file:reports/track-a-agent-accounts-usage/Libravion.exe",
      "sha256": "8b01f70e009b0ea6d7dce86f05f33def9fb6af41f3df2351075fad46f3b971bc",
      "note": "本地受限访问；位于被 .gitignore 忽略的 reports/ 目录"
    }
  ],
  "status": {"execution": "succeeded", "review": "pending", "acceptance": "pending"},
  "review_ref": null,
  "acceptance_ref": null,
  "failure": null
}
```

## 官方来源（核对日期 2026-12-19）

- **Codex**：App Server 文档 <https://learn.chatgpt.com/docs/app-server.md>（`account/read`、`account/rateLimits/read`、`account/usage/read` 与各字段）；认证 <https://learn.chatgpt.com/docs/auth.md>；定价与计费 <https://learn.chatgpt.com/docs/pricing.md>；Slash 命令 <https://learn.chatgpt.com/docs/developer-commands.md?surface=cli>。
- **DeepSeek Harness**：官方仓库 <https://github.com/deepseek-ai/deepseek-harness>（`docs/subsystems/account.zh.md`、`docs/cli-help.zh.md`、`packages/account/deepseek-account/README.md`）。
- **Antigravity**：CLI 命令参考 <https://antigravity.google/docs/cli/reference/>（含 `agy login`、`agy login --status`）；`/usage` <https://antigravity.google/docs/cli/commands/usage/>；AI credits <https://antigravity.google/docs/cli/credits/>；套餐 <https://antigravity.google/docs/plans/>。
- **MiniMax Code**：官方文档索引 <https://agent.minimaxi.com/docs/llms.txt>；命令参考 <https://agent.minimax.io/docs/cli/reference.md>；配置与模型 <https://agent.minimax.io/docs/cli/configuration.md>；快速开始 <https://agent.minimax.io/docs/cli/quick-start.md>；用量与模型 <https://agent.minimax.io/docs/code/account/usage.md>；MiniMax API 密钥 <https://agent.minimax.io/docs/code/account/minimax-api.md>；自定义模型 / BYOK <https://agent.minimax.io/docs/code/account/byok.md>；M Plan CLI 与 `mmx quota` <https://platform.minimax.io/docs/m-plan/minimax-cli>；M Plan FAQ <https://platform.minimax.io/docs/m-plan/faq>。
- **Cursor / Grok Build**：更名公告 <https://grok.com/news/cursor-is-now-grok-build>；CLI 参考 <https://docs.grok.com/build/cli/reference.md>；定价与套餐 <https://docs.grok.com/build/agents-window/help/account-and-billing/pricing.md>；用量与限制 <https://docs.grok.com/build/agents-window/help/models-and-usage/usage-limits.md>；按需用量 <https://docs.grok.com/build/agents-window/help/account-and-billing/overages.md>；自带 API Key <https://docs.grok.com/build/agents-window/help/models-and-usage/api-keys.md>；Admin API <https://docs.grok.com/build/agents-window/account/teams/admin-api.md>。
