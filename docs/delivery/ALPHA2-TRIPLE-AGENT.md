# Alpha.2 三 Agent 统一工作台 · 集成交付

任务：LIBRAVION-UX-001 · Alpha.2 triple-Agent integration（承接 [Issue #23](https://github.com/waynewayne893/Libravion/issues/23)）

分支：`minimax/ux-001-triple-agent`　工作树：`worktrees/ux-001-triple-agent/Libravion`

状态：**READY FOR HUMAN HANDS-ON TEST — TRIPLE AGENT**。`review=pending`，`acceptance=pending`。
这是执行者交付，不是 Human 验收。

## 输入与基线

| 项 | 值 |
| --- | --- |
| Alpha.2 前端基线 | `minimax/ux-001-alpha2-p0` @ `4c4b00e1e` |
| AGY 原生能力来源 | `grokbuild/agy-native-002` @ `b0be321d`，cherry-pick 为 `7ccd2f744` |
| 交付提交 | `ef2681493` |
| 未改动的基线分支 | `dsh/mvp-triple-agent-connection-001` @ `3015dd735` |
| 评审入口 | Draft PR [#24](https://github.com/waynewayne893/Libravion/pull/24)（base `dsh/mvp-triple-agent-connection-001`） |

`main` 未合并、未改写，也没有新增计费资源、凭据或子 Agent。

## 本轮改了什么

### 1 · AGY 隔离证明绑定到已验证的 CLI 身份

宿主不再返回常量的 `true`：

- `agy_isolation_proven()` 现在等于 `agy_launch_args_is_traced(gemini_dir)`：启动参数必须与 2026-12-18 进程打开追踪记录的那一组完全一致（`acp --stdio --disable-telemetry --gemini-dir <自有目录> --app-data-dir antigravity-acp --include-default-customizations=false`，且不设置 `GEMINI_HOME`）。参数被改动，证明即失效。
- 连接阶段新增身份校验：ACP 握手的 `agentVersion` 必须等于 `1.5.32`（`AGY_VERIFIED_CLI_VERSION`）。其它版本在握手后立即拒绝连接，消息为「该 Antigravity CLI 版本（X）未经过隔离验证；未建立连接」。
- `LIBRAVION_AGY_ISOLATION_PROVEN` 仍然不被读取，环境变量既不能授予也不能撤销这个结果。
- 快照新增 `install.isolation.verifiedCliVersion`，只出现在开发者诊断页。

CLI 1.5.32 这一身份有三个独立出处：`apps/desktop/src-tauri/NATIVE_PREVIEW.md`（AGY Native Integration Lab 移交记录）、合成对端 `tests/native-preview-peer.mjs` 与既有 Rust 断言 `agents.antigravity.hello.agentVersion == "1.5.32"`。

### 2 · AGY 进入统一工作台（不新增页面，额度仍禁用）

- 一个列表：Codex、DeepSeek Harness 与 Antigravity 的会话在同一个侧栏列表混排（徽标 `CX` / `DS` / `AG`）。
- 一套模型与思考强度：AGY 的模型与强度来自会话目录，思考强度配置 id 为 `thought_level`，由 `modelsFromCatalog()` 与 DSH 共用同一条渲染路径。
- 同一套会话工作台、同一套流式输出、同一套后台活动抽屉与待确认事项。
- `buildAgyManifest()` 的可用性由宿主决定：`isolation.safe === true && connected === true` → `ready`；`safe` 但未连接 → `disconnected`（保留人工重连，不自动重发）；否则 `blocked_by_gate`，用户文案是固定句子。`quotaReporting` 在任何状态下都是 `disabled_by_gate`，宿主在创建工作目录与启动 CLI 之前就拒绝额度读取。

### 3 · 取消回执不再覆盖完整工作台快照

宿主对取消的回答是回执（`{"queued":true,"stopConfirmed":false}`），不是工作台快照。前端此前直接把这个回执提交为快照，会清空整个工作台。现在：

- `nativePreviewModel.ts` 新增 `isPreviewSnapshot()`：只有同时含 `agents` 与 `sessions` 的对象才是快照。
- `previewHost.ts` 的取消路径在收到回执后重新读取 `op:'status'`，只有真实快照才会提交；通用 `run()` 也加了同一道闸。
- 取消仍然只是登记：`cancelRegistered` 不是停止证明，未确认的轮次依旧不自动重发。

### 4 · 模型 / 思考强度设置失败即禁止发送，跨 Agent 切换正确

- 新增 `previewPolicy.ts`：`decidePreviewTurn()` 集中判断一次轮次能否开始（已连接、有请求身份、会话已打开、未上锁、目录可用、所选模型与强度可应用），`previewSelectionRequired()` 判断是否需要先应用选择。任何一条不满足都不发送。
- `applyPreviewSelection()` 返回布尔值：模型或强度应用失败即中止发送，输入保留，并给出固定用户文案。
- 统一列表里的会话切换会同时切换归属的宿主（`{agent, id}`），Codex 会话与宿主会话不会共用同一个视图；流式与取消状态也按宿主区分。

### 5 · 宿主原始原因只留在开发者诊断

- 默认界面只出现固定文案；宿主原文（DSH / AGY 原因、宿主最近错误）只在「设置 › 诊断（开发者）」。
- 新增回归断言：默认界面文案不得包含 `ACP`、`PID`、`Runtime ID`、`Medium IL`、`strictMediumVerified`、`policy=null`、`LIBRAVION_AGY_ISOLATION_PROVEN`、`fixture`、`SQLite`、`UNKNOWN`、`Pool`。

### 6 · 一处诚实性修正：零字节 CLI 不是已安装的 CLI

若 CLI 文件存在但长度为 0，它不是可运行的 CLI。宿主探测现在跟随符号链接读取目标长度并要求非空，否则报告「未找到可用的 Antigravity CLI」并保持 AGY 阻断。这条行为由 `a_zero_length_agy_cli_is_not_an_installed_cli` 覆盖。

本机的 `%LOCALAPPDATA%\agy\bin\agy.exe` 是一个**符号链接**，指向 `D:\金山毒霸搬家目录(勿删改)\大文件\安装包\agy_2.exe`（310,732,544 字节的真实可执行文件）。因此宿主如实报告「入口已发现」并尝试启动 Antigravity；它自己的连接结果（握手版本与拒绝原因）记录在开发者诊断页。

## 工程检查

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm run build`（前端生产构建） | 通过，1720 modules，`assets/index-qsrjqekC.js` 1,209.42 kB |
| `npm test`（桌面端全量回归） | **106 tests / 106 pass / 0 fail** |
| `cargo test`（本地宿主回归） | CI `windows-latest`：**218 passed / 0 failed / 1 ignored**。本机 MSVC 无法链接，只能在 CI 运行 |
| GitHub Actions Windows 构建 | 运行 `50454487893`，两个作业均 **success** |

本地无法运行 `cargo check` / `cargo test`：宿主策略拦截 `link.exe` 写入可执行文件（LNK1104），构建脚本本身也要链接。本机 Rust 验证因此全部交给 CI 的 `windows-latest`。

## 本轮新增的回归用例

- `agy_isolation_proof_is_bound_to_the_traced_argv_and_the_verified_cli_identity`：改动启动参数或换一个 CLI 版本都会撤销证明；宿主报告它核验过的版本。
- `agy_connect_refuses_a_cli_that_is_not_the_verified_identity`：合成对端报告 `1.5.31` 时连接被拒绝，快照显示未连接。
- `a_zero_length_agy_cli_is_not_an_installed_cli`：零字节文件不是已安装的 CLI。
- 前端：AGY 与 DSH 同列一个列表；AGY 清单随宿主门禁变化且额度始终禁用；取消回执不是快照，且取消通道只会提交真实快照（`resolveCancelReceipt`）；轮次策略拒绝无目录、无请求身份、上锁与会话未打开的情况；默认界面无工程标识；AGY 会话视图提供与 DSH 相同的恢复动作。

## 构建、部署与实机验收

### 构建

| 项 | 值 |
| --- | --- |
| CI 运行 | [`50457041526`](https://github.com/waynewayne893/Libravion/actions/runs/50457041526)，提交 `2b0de779a` |
| 作业 | `Desktop regression`（前端构建 + 106 个 Node 用例 + `cargo test`）与 `Windows release build`，均 success |
| 候选二进制 | `Libravion.exe`，13,868,032 bytes，SHA-256 `0350944f0cc100c70df54f7bdfb087bf152b78e04836c9eb5f0a099794bd2870` |

本机无法产出该二进制：宿主策略拦截 `link.exe`（LNK1104），构建脚本本身也要链接。原生宿主一律由 CI 的 `windows-latest` 产出。

### 部署

部署目录：`personal-alpha/v0.1.0-alpha.2/`（`frontend/`、`build/`、`Libravion.exe`、`SHA256SUMS.txt`、`ZIP-SHA256.txt`、`WINDOWS-PERSONAL-ALPHA.md`、便携压缩包）。`personal-alpha/v0.1.0-alpha.1/` 的全部文件在部署前后逐字节一致，修改时间未变。

打包过程中修掉了三处交付完整性问题：中文交付说明此前被 Windows PowerShell 5.1 按 ANSI 码页解码后写成乱码（脚本缺 UTF-8 BOM）；校验清单此前把会随运行变化的 `workspace-v1/` 与 `webview2-data/` 计入；便携压缩包此前把运行时状态一起打包。校验清单现在只覆盖交付内容。

### 实机验收（三 Agent）

脚本：`apps/desktop/scripts/alpha2-triple-agent-gui-smoke.ps1`（Windows UI Automation，驱动真实候选）。结果：**TRIPLE-AGENT GUI SMOKE PASS**，窗口正常关闭，退出码 0，退出后没有残留的 Antigravity 进程。

| 断言 | 结果 |
| --- | --- |
| 三个 Agent 在同一个界面 | 侧栏状态条同时暴露 Codex、DeepSeek Harness、Antigravity |
| 历史恢复 | 持久化的宿主会话被还原进同一个统一列表 |
| 统一选择 | Agent 选择器在同一个列表里给出 Antigravity |
| 默认界面无工程标识 | 不含 `ACP`、`PID`、`Runtime ID`、`Medium IL`、`strictMediumVerified`、`policy=null`、`LIBRAVION_AGY_ISOLATION_PROVEN`、`fixture`、`SQLite`、`UNKNOWN`、`Pool` |
| AGY 走同一条会话路径 | Antigravity 会话由同一个创建入口建立，并写入同一个宿主账本 |
| 诊断页 | 「AGY 隔离标志」显示 `隔离条件已满足 · 已核验 CLI 1.5.32`、入口已发现；宿主原始原因只在这里 |
| 额度 | `agyUsage=0`，额度读取在任何状态下都没有发生 |
| 收尾 | 窗口正常关闭（退出码 0），没有残留的 Antigravity 进程 |

宿主账本（`workspace-v1/native-preview/preview.json`）里的三个会话：

| 会话 | Agent | 原生会话 | 模型目录 | 思考强度 | 轮次 |
| --- | --- | --- | --- | --- | --- |
| `dsh-s1` | DeepSeek Harness | `b6e4e464-…` | 5 个模型 | `reasoning_effort`（4 档） | 历史轮次为 `unknown`（未确认，未自动重发） |
| `dsh-s2` | DeepSeek Harness | `80cac5f0-…` | 5 个模型 | `reasoning_effort`（4 档） | 无 |
| `antigravity-s1` | Antigravity | `132d2fd1-3c2e-437f-9c08-05e28160d999` | 8 个模型（`gemini-4-neon` 等） | `thought_level`（4 档） | `completed`，回复 `OK` |
| `antigravity-s2` | Antigravity | 另一次验收运行建立的会话 | 8 个模型 | `thought_level`（4 档） | 同一条统一路径 |

三个 Agent 的连接状态条读数：`Codex · 已连接`、`DeepSeek Harness · 已连接`、`Antigravity · 已连接`。

Antigravity 的 CLI 身份由宿主在握手时核对：本机这份 CLI 报告的版本被接受，因此连接成立；版本不符的 CLI 会在同一位置被拒绝，测试 `agy_connect_refuses_a_cli_that_is_not_the_verified_identity` 覆盖了这条拒绝路径。

### 本轮验收在本机留下的痕迹

- 实机验收向这台机器上的 Antigravity 账户发了一条 `只回复 OK`（真实调用，消耗该账户的额度），并在交付目录的 `workspace-v1/` 里留下一个会话与一轮记录（`antigravity-s1`）。该目录是运行时状态，不计入 `SHA256SUMS.txt`。
- 候选二进制由提交 `2b0de779a` 构建；其后的提交只补充验收脚本与交付记录（`git diff --stat` 只有 HANDOFF、验收脚本与本文档），不含任何运行时代码，因此二进制与分支头在运行行为上完全一致。

### 验证范围与限制

- 本机的 Antigravity CLI 是指向真实可执行文件的符号链接（见第 6 节）。本轮实机验收在本机跑通了 Antigravity 的连接、会话创建、模型目录与一轮真实回复；AGY 交接分支的实机记录（`D:\Libravion\agy-native-002-proof\candidate\Libravion.exe`，CLI 1.5.32）仍是对隔离边界的原始证据，见 `docs/delivery/AGY-NATIVE-002.md`。
- 本轮没有新增专用页面、额度读取、工程写入、自动派工或云端接力入口；这些仍按原门禁如实标注「尚未正式准入」。
- 取消只登记，不证明停止；本地进程退出仍表述为「已意外退出 / 执行已中断 / 无法自动续跑」。
