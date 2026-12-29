# 个人工作台 · Preview.14 交接与验收

[Issue #49](https://github.com/waynewayne893/Libravion/issues/49) · [Draft PR #65](https://github.com/waynewayne893/Libravion/pull/65) · [产品目标](../GOAL.md) · [历史验收矩阵](PRODUCT-READINESS.md)

本分支供独立复核。真实双 Agent 桌面接续仍为 **HOLD**。请保留已安装应用、当前进程和数据。未经授权不要重试连接、删除退出记录、手工覆盖安装或发布。项目整体处于 **PARTIAL**。

## 从哪里接手

- 提交源为 `kody1126:collab/ultimate-workbench-49`，比较目标为 `waynewayne893:integration/personal-mvp-s01-s02`。目标起点 `a96aa91b6ac25ba6c38860958d84385b6aa65582` 用于比较。直接开发输入为 [#64](https://github.com/waynewayne893/Libravion/pull/64) Build 440，`ab6aa0d5ef16d78880b8f60f3798a8ebc6aa1e5c`，树 `e8ecda7076ce18158b4ff9c745077851c9df3d60`。
- 用 `git merge-base --is-ancestor` 核对了 #54 `eae6c77a`、#55 `4a24eaae`、#57 `ecfb0b1a`、#58 `99e06f77`、#59 `0b2151c3`、#60 `c0d3183d`、#61 `3b072d40`、#62 `6da0dc18`、#63 `de16e46b` 和 #64，均返回 0。#56 `365b6fb7` 返回 1，保留为研究参考。祖先关系不代表这些 PR 已合入主库。
- [#66](https://github.com/waynewayne893/Libravion/pull/66) 从 #65 较早的 `ca6b4d66` 分出，`abb095ab` 为独立 Preview.13 交付候选。不要按 Build 数字推断同一份源码，不要复用签名。本线未改签名工作流或发布权限。
- 以 #65 与 #49 的同一 **完整提交、Git 树和产物摘要** 为准。核对父链可运行 `git diff --name-status ab6aa0d5..HEAD` 和 `git rev-list --count HEAD`。请勿把整个跨仓库比较中的既有变更重复应用到 #64。

## 最新阻塞与复验

[Asuka 的实机记录](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8179789045)与 [#65 复核](https://github.com/waynewayne893/Libravion/pull/65#issuecomment-8179791695)指出，440 连接 Antigravity 后出现活进程与零字节记录，界面却再次允许启用。没有实际握手错误原文，无法从现场推定故障发生在协议、版本、账户或会话列表哪一步。未在此轮访问或处理该进程。

- `e94d39e`、`a773700` 和 `8fc806b` 保留原进程观察器。执行前锁定并写入身份，初始化及会话列表失败分别投影脱敏原因。连接失效会撤销可用会话、模型和额度证据。退出未确认时禁止启动、改授权和更新。Mac 个人运行时需要显式连接。
- 状态查询不会启动、停止或回收进程，也不会写入系统重启见证。原宿主可请求断开。确认主进程退出、进程组清空及已观察到的残留消失后，仍须由原宿主完成结算。Darwin 进程组观察不能证明所有脱离进程组的后代都已退出。
- 没有原宿主时，磁盘记录不能用来控制 PID。旧版空文件只可先记录当前现场，再由 Human 保存工作并另行安排系统重启。经系统启动代次变化、相同目录、相同文件和相同见证复核后，用户可明确归档。仅重开应用、同秒时间、文件替换、锁冲突、损坏记录及过期请求均不构成放行证据。其他协议的记录仍由各自宿主管理。
- `d8bc1c6` 和 `13bc508` 将恢复操作接到账户页及临时原生窗口测试。未恢复前不发消息，不重放任务，不消耗重连次数。会话结果 UNKNOWN 另行核对，即使进程已退也不能假定消息未送达。
- **授权与进程分开核对**。在 Build 470 上补测时发现，原进程仍活着、授权缺失时，账户页已显示「进程仍在运行」，兼容接口 `mac_agent_runtime_status` 却可能报告已连接。470 暂停交付。修复后两个入口共同核对该进程启动时的 Agent、模式、程序摘要和授权时间。核验期间发生变化也不能继承原连接。保存的偏好与当前连接的授权分别表达，未知的偏好格式无法启用运行时。退出未结算时只能核对并由原宿主断开，调用方不会取得旧运行时、会话或模型信息。
- **旧版本升级限制**。如果 440 的退出记录已经阻止应用内更新，440 自身没有新增的核对入口。请由维护者和 Human 另行批准受信的恢复引导，先验证完整备份及签名。不能通过删文件、更改正式状态、结束陌生进程或关闭 Gatekeeper 进入候选。

## 证据分级与五个 Agent

E1 为源码，E2 为离线自动化，E3 为指定的原生运行时，E4 为已安装应用的实际操作。下表单列旧版实测。隔离的真实 Tauri 窗口可证明界面、IPC 和本机进程路径。合成对端无法证明供应商在线能力。

| 产品 | 身份、模型和额度 | 会话、停止与工程 | 当前判定 |
| --- | --- | --- | --- |
| Codex | 继承 app-server，账户、模型目录及读取与当前运行时绑定。普通额度耗尽需手动接续 | 440 上 Asuka 完成一个真实低成本轮次。候选仍须核对两轮、停止、重开、目录及身份。写入和命令未开放 | PARTIAL · 历史 E4，候选 E2 |
| Antigravity | 个人 ACP。按当前运行时、选中模型组和有效读数核对，零额度、受限、未知或过期不得转用 AI Credits | 继承 [#63 的原生接续](PRODUCT-READINESS.md#真实双-provider-工作流原生验证2026-12-28脱敏摘要)。440 实机连接未结算。当前复验为本地合成故障，未发送 AGY 消息 | BLOCKED · 历史 E3 与 E4 故障，候选 E2 与隔离窗口 E3 |
| DeepSeek Harness | 复用官方 ACP，隔离配置。缺少可信订阅或额度时不以认证替代计费证明 | 仅在协议明确提供时使用目录、会话及恢复。真实登录、发送、停止、工程和收费路径待批 | PARTIAL · E2，付费发送 BLOCKED |
| MiniMax Code | 官方 CLI 隔离 profile，登录、权限模式、模型和订阅需分别核对 | 默认不迁移个人库。个人模式的发送、停止与工程仍须独立验证 | PARTIAL · E2，个人迁移与付费发送 BLOCKED |
| Grok Build | 产品只保留这一项。底层 `cursor-agent` 保留原账户和使用量来源，不把 IDE 发现当成登录 | 历史别名只读解析。可核对允许的握手及历史归属。独立计费、发送、远端恢复与关闭没有准入证据 | PARTIAL · E2，独立远端会话操作 NOT SUPPORTED |

## 需求追溯

编号沿用 [Build 308 的公开逐项对照](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8138435566) 和 [Stable Transition Plan v0.2](https://github.com/waynewayne893/Libravion/blob/3741ee8cccd3ef680b5fca32dd9b692409d94b54/docs/planning/LIBRAVION-STABLE-TRANSITION-PLAN.md)。仅使用公开判据，未取得私人报告、日志或旧 R2 原文。[旧矩阵](PRODUCT-READINESS.md#build-308-独立审计逐项追踪)保留历史结论。以下以本轮五个产品和现有授权为准。实现位置相对 `apps/desktop`。

| 原编号 | 当前实现和可复核的边界 | 证据与待验事项 |
| --- | --- | --- |
| 1、36 | ARM64 应用、只读映像、安装和签名，见 `scripts/package-alpha-app-only.py` | PARTIAL · 440 升级 E4，当前包需独立签名、安装与启动核对 |
| 2–4 | Meridian Atelier、组合输入、窄窗及设置。原生 WebView 800、1024、1280 和独立设置窗口 | PARTIAL · E2、隔离 E3。真人输入法、焦点、显示器与正式账户待验 |
| 5、34 | 本机发现及固定版本、路径、签名和目录边界。保留既有 Codex 0.179.0 校验 | PARTIAL · E2。官方版本更替、系统代理和目标设备首次使用待审 |
| 6–9 | `91ccd06` ACP 历史改名，`07d59a5` 项目归档恢复。搜索、移动、选择、归档保留会话及原账户归属 | PARTIAL · E2、隔离 E3。正式项目重启、未决保护和原生接续待验 |
| 10 | 不增加永久删除 | NOT SUPPORTED · 保留既有范围 |
| 11–13 | `store`、`updates`、`project_context`。v11 至 v14 迁移与同结构重开分开验证。保留未知请求和暂停工作流 | PARTIAL · E2、隔离 E3。个人正式数据及真实远端会话恢复待验 |
| 14–17 | Codex 发现、连接、身份、模型、消息和精确停止，见上表及 `native/chat` | PARTIAL · 旧版真实单轮不覆盖当前版多轮与停止 |
| 18–21 | 其他四个 Agent 见上表。`1903254` 统一产品和历史归属，`d1dd473`、`f7c8beb` 限制额度和接续，`1c8556d` 统一退出提示 | BLOCKED · 真实第二厂商桌面接续与最终清理待验 |
| 22 | Google 产品身份与各供应商授权分离 | PARTIAL · E2。真实回调、切换和凭据存储待批 |
| 23–26 | 按已有事件投影流式内容、公开摘要、命令、审批和活动。未返回的信息保持未知 | PARTIAL · E2。真实并发、取消、权限及审阅证据待验 |
| 27–28 | `project_git` 的工作树、只读搜索、版本化差异意见和原文摘录。`e234427`、`75f6a6a`、`b6bc4e7` 绑定目录和快照 | PARTIAL · E2、隔离 E3。审阅意见不应用补丁，保存摘录不自动发送 |
| 29–30 | `engineering`、`human_terminal`。保留目录、快照、停止和审批互锁 | BLOCKED · E1/E2。无真实 Agent 工程写入、命令或交互 PTY 许可 |
| 31–33 | `ae8435d`、`7b3c102` 限制资源范围与版本。`3b45121` 限制已绑定 GitHub MCP 只读发现及请求。`d53523b`、`1e28f1d` 本地 MCP 检查与独立退出证据 | PARTIAL · E2、合成本地对端 E3。文本交接、工具枚举、获批执行分开记录。真实 Skill、GitHub MCP 和外部工具待批 |
| 35、37 | `d410475` 绑定更新审批，`e53697b` 核对验签后归档内部版本、构建号、提交及信任公钥。Windows 维持既有单 Agent 部署范围 | PARTIAL · [429 到 440 的 E4](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8178266440) 当时没有非空会话。当前签名升级、自动重启及失败回退待验。Windows 原生 CI 和交叉构建分列 |
| 工作流与 GitHub | `workflow` 的任务、依赖、所有者、预算、TTL、纠偏和独立审阅。手工接单与真实派发分开。`4beb1e1` 绑定同仓 Actions 和 Release 引用 | PARTIAL · 历史原生合成题接续 E3。真实同项目双 Agent 开发、审阅与中断恢复待验。手工链接不等于 CI 验收 |
| 本轮交接 | [#49](https://github.com/waynewayne893/Libravion/issues/49) → 任务分支 → [#65](https://github.com/waynewayne893/Libravion/pull/65)。[461 双平台 CI](https://github.com/waynewayne893/Libravion/actions/runs/52484779719) 仅覆盖旧头。Asuka 的 [MCP 增量结论](https://github.com/waynewayne893/Libravion/pull/65#issuecomment-8179569935) 仅至 457 | HUMAN REVIEW REQUIRED · 请以新头对应 Actions、Asuka 独立结论和 Human 决定为准 |

## 最短离线复验

在完整历史和已核验的依赖缓存中使用隔离 HOME、临时目录及无凭据的测试环境。保持真实会话开关关闭。下列命令从仓库根执行。窗口脚本只在 Apple Silicon 和既有依赖环境下使用临时副本。不要把临时测试副本作为安装包交付。

```sh
npm run typecheck
npm run build
npm test
node --test apps/desktop/src-tauri/tests/desktop.test.mjs
node apps/desktop/scripts/release-check.mjs --channel preview --version 0.2.0-preview.14 --local
cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --bin Libravion -- --test-threads=1 --skip agy_live_native_session_when_authorized --skip minimax_live_native_terminal_settles_through_the_host
python3 -B apps/desktop/scripts/check-macos-account-panel.py --acp-exit
python3 -B apps/desktop/scripts/check-macos-account-panel.py
python3 -B apps/desktop/scripts/stage02-macos-smoke.py
git diff --check ab6aa0d5..HEAD
```

- 在代码提交 `1c8556d7832480746423a79de42bffda683df705` 上，类型检查、构建、前端 717 项、桌面配置 3 项、本地版本预检和差异检查返回 0。466 的 Mac Rust 全量为 887 通过、10 忽略、2 个实机测试排除。467 调整短暂锁竞争后，相关原生 131 项通过、2 项忽略。不同范围不相加。
- `--acp-exit` 的 1024 窗口用合成握手拒绝及延迟退出验证过早断开被拒、状态只读、稍后确认。1280 窗口用未获授权的存活本机模拟进程验证可断开。从真实快捷栏进入账户页，两个窗口退出码均为 0，启动计数均为零。此夹具只加入临时编译副本。常规设置脚本另以 800 宽模拟旧空记录，验证写入见证仍不解锁。系统启动代次变化只在 Rust 测试中模拟。
- 补测 `--acp-exit` 会在断开前后交叉读取主窗口的 `mac_agent_runtime_status` 与 `updater_status`。1024 宽在拒绝过早断开后、观察到进程组已空但尚未确认时都应保留更新限制。1280 宽验证无授权的活进程保留断开入口。两者都要求明确确认后才解除该进程引起的更新限制。脚本不检查或安装网络更新。
- Build 470 的工作台首次运行在第 2 次启动超时。临时副本增加步骤和退出诊断后 5 次启动通过，原脚本保持 150 秒上限复跑 5 次也通过。未能唯一确定首轮原因，后续复验仍保留超时和拒绝退出检查。
- 首轮设置窗口 1024 宽在最后关闭项目上下文时超时。增加弹窗关闭断言和退出诊断后，三个宽度通过。独立复现短暂状态锁会拒绝退出，修复保留连接中、持续占用和未确认退出时的拒绝。首轮超时未能唯一归因。

## Human 验收顺序

1. 请 Asuka 在新固定 SHA 上复核两组退出路径、不同宿主隔离及更新互锁。若真实 440 现场仍存在，先保留原应用和数据，禁止对旧 PID 发停止指令。现场恢复和签名引导先由 Human 选择并批准。
2. 本机交付目标为备选 DMG 和待签归档，具体产物以固定版本回执为准。由已授权的主库签名节点核对同一固定源、版本和构建号，沿用 Key ID `92BEA8DBFCF8719A`，公钥文本 152 字节，SHA-256 `30f25f24992516dcdd8e6ba9f488820b811a9a9467bd91263547f41ccd59bd90`。使用既有签名流程生成匹配归档的 `.sig`，验签、篡改拒绝后才生成 `latest.json` 和对应校验清单。若另行重建，需重新核对其真实 SHA、构建号和产物摘要，不能混用。
3. 发布须单独批准。先在隔离数据根演练带非空历史的升级和回退。再由 Human 备份原应用及完整数据，确认无未决任务后，按「设置 → 软件更新 → 检查更新」核对目标。检查重启、版本、pending、lastGoodVersion、项目、会话、未决任务及配置。失败时保留现场，按受信的原版本及配套备份恢复，不手改状态或用旧程序打开新库。Gatekeeper 保持开启，遇拦截即停。
4. Human 自行登录和验收。若另行许可，先仅做一次 Antigravity 连接、查看状态、断开和检查更新互锁。此项无提示词、无 AI Credits、无付费 API 预算。异常时记录脱敏阶段并停止，不重试。确认可用后再分别批准多轮、取消和同项目双 Agent 工作流，预先限定订阅、模型、轮次与可共享文本。
5. 真实工程、Human 终端、第三方 Skill 或 MCP 分别限定临时仓库、目录、命令或工具、可见数据、费用上限和回滚点。无授权时外部调用和新增付费预算均为零。保留 `AUTH-B3 REJECTED`、`AUTH-B4-T1A HOLD`、`REVIEWED_HUMAN_PTY=false`。不得自动派发、跨分支合并、上传私人数据或发布。

## UI/UX 增量 · 视觉验收门禁修复与新用户入口覆盖（2026-12-29）

**基线**：Kody 工程基线 `kody1126:collab/ultimate-workbench-49` `4ec248588bbcb8d4d446b32c563939fdf4b1e8eb`（Draft PR #65 当前头，Build 471，tree `7991ec7d169a5c047a530ca88eaddae05710dc7e`）。本轮全部改动基于该 SHA，未改动、未强推 Kody 分支。

**设计分支**：`minimax/personal-workbench-ux-49`。交付走独立 Draft PR；#65 仍是主交付 PR。

**边界**：471 交付仍暂停。本轮未签名、未安装、未发布、未合并，未接触真实 Provider 与付费路径。

### 继承的在途工作（不是本轮新写）

上一个会话停在 dev harness 的修改上：`harness/stub.js` 把 provider transport 改为默认，并新增 `?agents=blocked`、`?host=mac` 两个夹具状态；`harness/visual-matrix.mjs` 新增 `--state`。本轮先验证必要性，再补完：

- 在 HEAD 上 `ws03b-visual-audit` 直接失败：`App did not hydrate #home-agent`。应用只说 provider transport，夹具仍只答旧命令名，五个 Agent 全读作 `blocked_by_gate`，首页 composer 不可达，整片视觉证据失效。
- 修正后 `ws03b` 恢复通过，首页、选择器、设置三张截图恢复可用。

### 本轮修掉的三处「假绿」门禁

**一、`topbar.noHorizontalOverflow` 量错了对象。** 窄窗矩阵 87 个状态里 45 个红，全部是侧栏展开的状态。横向测量用的是祖先裁剪区，纵向孪生用的是元素自身盒；顶栏不裁剪子节点，壳从窗口左缘开始，于是「栏与壳的距离」被读成「栏内溢出」，侧栏越宽报得越大（260px）。DOM 复核：顶栏自身 `scrollWidth == clientWidth`，左右两组都在栏内，没有任何子节点越界，产品布局没有问题。横向改为与纵向一致、用元素自身盒后，45 红 → 87/87 绿。产品 CSS 未动：`src/alpha2-narrow-window.css` 已以更高优先级解决同一问题（标题先截断、Agent 芯片只让模型名让位），本轮不重复实现。

**二、浅色主题从未被真正测量过。** `agentPickerContrastLight` 与 `agentPickerContrastDark` 的数值完全相同（9.32 / 9.32）。审计的 `setTheme` 点的是旧明暗按钮，而顶栏现在承载外观下拉（`select[aria-label="外观主题"]`），按钮不存在，切换静默失败，浅色一栏实际仍是深色。`setTheme` 改为驱动外观下拉，并在每次切换后断言 `document.documentElement.dataset.theme`；视觉矩阵同样断言截图主题与请求主题一致。审计现在产出真实的浅色截图，深浅两套对比度各自独立测量。

**三、新用户入口状态没有门禁。** 新增 `?agents=blocked` 夹具进入 ws03b 审计：入口态显示引导、不显示 composer、三张卡片文案固定、主操作可达、无内部术语泄漏。证据为截图 06/07，断言 `composerPresent=false`、`primaryText=连接 Agent`、卡片为「创建项目 / 查找会话 / 额度中心」。

### 前端回归

- `npm test` 719 项全过。此前 717 项里有 1 项红：`harness-provider-transport` 仍按旧契约断言「provider transport 是可选的」。该测试已按新契约重写——默认即 provider transport，`?transport=legacy` 保留旧命令路径，入口状态无可用 Agent，mac 主机报告 `/usr/local/bin/codex`。
- `npm run typecheck` 通过。
- `scroll-container-audit` 14 个状态，0 不可达、0 卸载。

### 门禁自证（故障注入）

改过的门禁必须能自己响，否则「87/87 绿」只是把尺子换短了：

- 向 `src/alpha2-narrow-window.css` 注入 `.alpha2 .alpha2-topbar-title { min-width: 900px }`（同优先级、后置，可覆盖），窄窗矩阵随即 `topbar.noHorizontalOverflow` **60/87 状态红**；撤掉注入后回到 **0/87 绿**。横向测量报的确实是栏内越界。
- 主题断言同样自证：修复前 `agentPickerContrastLight` 与 `agentPickerContrastDark` 数值完全相同（9.32 / 9.32），修复后浅色为 **8.24**、深色为 **9.32**，两套对比度各自独立测出。
- 注入与恢复都在本地工作树内完成，已确认工作树干净，未进入提交。

### 证据位置

本轮截图与报告落在 `Libravion-UX-Evidence-471-UI/`（工作区根目录）：`ws03b/`（7 张截图 + `audit-report.json`）、`visual-matrix/`（首页、入口态、长对话）、`narrow-window/`（`results.json` + 关键窄窗截图）。仓库内可追溯的部分在 `docs/delivery/ULTIMATE-WORKBENCH-49.md` 与提交 `2856908`。

### 本轮实际读过的界面（Chromium 引擎）

入口引导（深/浅）、首页（1695 / 1440 / 800）、Agent 选择器五入口、设置页、14 轮长对话、窄窗矩阵 87 状态。发送按钮位于输入区右下；五个入口无独立 Cursor 项；入口态无 composer。

### 仍未验证与阻塞

- 原生 WKWebView 与已安装应用本轮未复验：471 交付暂停，签名、安装与发布均未授权。
- 真实 Provider 发送、Antigravity 连接与计费未授权，仍为 BLOCKED。
- 浅色主题此前从未被本审计真正测量，本轮首次；首页、设置与会话面的浅色覆盖仍依赖视觉矩阵。

### 原生引擎复验与探针修正（续）

原生 WKWebView 探针只依赖 Xcode 命令行工具，不需要安装、签名或屏幕录制，因此它此前被 471 暂停挡住并不成立。本轮实跑：

- `webkit-matrix` 原 17 个状态全过：dpr=2、无横向溢出、滚动条占位 0、rail / conversation / activity 三个面板键盘可达、字体栈为系统栈。
- **探针从未真正写入主题偏好。** Swift 多行字符串里的 `+ jsonLiteral(theme) +` 是纯文本，页面存进去的偏好就是这段文字。此前原生矩阵的状态全部指向 fixture，主题从 URL 取，这条写入一直没有人依赖，所以它坏了也没人发现；入口状态是第一个依赖偏好的原生状态，六个状态里连声称浅色的三个都渲染成深色（`git log -S "path: '/harness"` 只命中本轮提交，此前没有任何原生状态指向真实 shell）。已改为 Swift 插值，探针回报读到的偏好，矩阵新增「截图主题必须等于请求主题」的判据；把坏写法放回去，该判据在浅色入口状态上让整轮变红。另以 `expect: '.workbench-entry'` 指向没有引导的首页做反向验证，整轮同样变红。
- 入口状态进入原生矩阵：`/harness/index.html?agents=blocked`，深浅各三档宽度，共 23 个状态全过。

界面另在内置后台浏览器复验（不占用前台窗口）：入口态显示引导、无 composer、三张卡片、主操作可达、无内部术语；首页无横向溢出，发送按钮右边缘与控制条右边缘重合；Agent 选择器为五个入口（Codex、DeepSeek Harness、Antigravity、MiniMax Code、Grok Build），三个锁定项各带真实原因，无独立 Cursor 项。

### 阅读对比度（浅色与深色）

浅色主题此前没有任何对比度测量。审计现按窄窗检查同一套方法（文字颜色合成到身后第一层不透明背景上）扫过三块阅读面：首页、会话流、设置正文，深浅各一次，共六组；会话面取 14 轮长对话，列表与多段文字都在里面。

- 六组全部通过：正文最差一项为浅色设置 4.79:1、浅色会话 5.21:1、浅色首页 5.29:1，深色最低 4.94:1；长对话一组测到 72 段文字，无一低于 4.5:1。输入框占位文字单独测（文字节点扫不到它）：深色 4.94:1、浅色 5.47:1。**产品无需改色**，这一轮没有为了改而改。
- fixture 侧另加一条判据：对话里渲染出来的段落、列表、代码块与表格单元格（浅色下 5.29 至 16.19）逐个测对比度，87 个状态全过。
- 判据自证：把设置说明文字改成浅灰（1.47:1）后，`contrastSettingsLight` 让整轮变红；撤销后恢复。
- 范围说明：扫的是阅读面。列表行内与禁用态的弱化文字不在其中 —— 仓库自己的注释已记下 `--lr-text-muted` 在悬停行上为 4.44:1、选中行上为 4.06:1，那一条由拥有该表面的检查负责。所以这是阅读面的 AA，不是整站 AA。
- 新增截图：05b 设置浅色、08 首页浅色、09 会话浅色。

### 工作台各面的对比度（续）

对比度扫描现覆盖工作台全部可读的界面：收件箱、额度中心、本机资源、Agent 与账户、工程面板，加首页、会话流、设置正文，深浅各一次共十六组。

- 十六组全部通过，最差一项 4.79:1（浅色设置与浅色账户页），最高 9.09:1。**产品无需改色。**
- 扫描自己先量错过一次：主题切换后颜色有 120 毫秒的过渡，而无头浏览器不产帧时过渡不前进，扫描读到的是旧主题的颜色 —— 浅色的 Agent 与账户页因此一度被判成 1.99:1。是测量时机错了，不是产品错了；内置浏览器与逐帧采样都显示该页在浅色下是 #4A443A / #2541B2。现在切换主题后先要两帧再读数，每次读数也报出它所属的主题与令牌。
- 判据自证：把账户说明文字改成浅灰后，`contrastAgentsLight` 让整轮变红（五处低于 4.5:1）；撤销后恢复。

### 工作流面板与读数时机（续）

多 Agent 协作的工作流面板此前不在扫描范围内。现在它进入扫描：进入项目、展开面板，深浅各一次；另加一档 32 节点的上限夹具。

- 面板展开后测到 26 段文字，最差 5.17:1（浅色）、6.99:1（深色），全部达标。
- 判据自证：把面板标题改成浅灰后，`contrastWorkflowLight` 让整轮变红（1.47:1）；撤销后恢复。
- 扫描现在把过渡冻住再读数。此前读数可能落在主题切换的过渡里：无头页面不产帧时过渡不前进，卡片的底色停在旧主题，而卡片里的文字直接跟到新主题，于是浅色面板一度被判成 1.01:1。冻结过渡后每次读到的都是人眼看到的静止状态 —— 这一条也把之前「浅色账户页不可读」的误判一并消掉了。
- 证据截图里的 `harness: 未实现的命令 tier1a_host_status` 是夹具没有实现该命令，原生侧另有实现，不是产品文案。

### 浅色警告色与上限档的工作流（续）

上限档现在测的是工作流的**运行视图**而不是列表：先展开面板，再打开「通用交付」，于是产品允许的最大规模（32 个节点）真的在页面上 —— 这一档测到 176 段文字。

- **浅色主题的警告色要深一档。** `--lr-status-warning-fg`（#B45309，amber-700）在选中行（#E8EEFC）上只有 4.32:1，差一点点到不了 4.5:1。改为同族下一档 #92400E（amber-800）：在该底色上 6.10:1，在警告自身的底色上 6.84:1。深色主题未动（#FBBF24 原本就够）。这是本轮唯一一处产品配色改动。
- 十个界面 × 深浅共二十组全部通过，最差 4.79:1。
- 判据自证：把面板标题改成浅灰后整轮变红（1.47:1）；表格、账户、设置、额度各面同样验过。
- 审计现在把过渡冻住再读数，因此读到的永远是静止状态。代价是审计看不见「卡住的过渡」这类问题 —— 那要看真实应用或原生矩阵。

### 剩下的三个界面（续）

扫描现已覆盖工作台全部可读的界面，十三个界面 × 深浅共二十六组：设置、首页、会话、收件箱、额度中心、本机资源、Agent 与账户、活动抽屉、会话搜索、会话整理、工作流、工作流上限档（32 节点）、工程面板。

- 二十六组全部通过，最差 4.79:1。
- 新覆盖的三个界面：活动抽屉 17 段文字最差 5.05:1，会话搜索 21 段最差 8.24:1，会话整理 4 段最差 8.05:1。

### 下一步

- 把 `--state firstrun|mac` 纳入常规视觉矩阵运行，并把窄窗矩阵与 ws03b 的主题断言收进同一条命令。
- 补测会话面与设置面的浅色对比度。
- 待 Kody 恢复 471 交付后，在原生 WKWebView 与已安装应用复验同一批状态。
