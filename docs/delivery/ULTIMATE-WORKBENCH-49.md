# 个人工作台 · Preview.14 交接与验收

[Issue #49](https://github.com/waynewayne893/Libravion/issues/49) · [Draft PR #65](https://github.com/waynewayne893/Libravion/pull/65) · [产品目标](../GOAL.md) · [历史验收矩阵](PRODUCT-READINESS.md)

本分支供独立复核。真实双 Agent 桌面接续仍为 **HOLD**。请保留已安装应用、当前进程和数据。未经授权不要重试连接、删除退出记录、手工覆盖安装或发布。项目整体处于 **PARTIAL**。

## 从哪里接手

- 提交源为 `kody1126:collab/ultimate-workbench-49`，比较目标为 `waynewayne893:integration/personal-mvp-s01-s02`。目标起点 `a96aa91b6ac25ba6c38860958d84385b6aa65582` 用于比较。直接开发输入为 [#64](https://github.com/waynewayne893/Libravion/pull/64) Build 440，`ab6aa0d5ef16d78880b8f60f3798a8ebc6aa1e5c`，树 `e8ecda7076ce18158b4ff9c745077851c9df3d60`。
- 用 `git merge-base --is-ancestor` 核对了 #54 `eae6c77a`、#55 `4a24eaae`、#57 `ecfb0b1a`、#58 `99e06f77`、#59 `0b2151c3`、#60 `c0d3183d`、#61 `3b072d40`、#62 `6da0dc18`、#63 `de16e46b` 和 #64，均返回 0。#56 `365b6fb7` 返回 1，保留为研究参考。祖先关系不代表这些 PR 已合入主库。
- [#66](https://github.com/waynewayne893/Libravion/pull/66) 从 #65 较早的 `ca6b4d66` 分出，`abb095ab` 为独立 Preview.13 交付候选。不要按 Build 数字推断同一份源码，不要复用签名。本线未改签名工作流或发布权限。
- 以 #65 与 #49 的同一 **完整提交、Git 树和产物摘要** 为准。核对父链可运行 `git diff --name-status ab6aa0d5..HEAD` 和 `git rev-list --count HEAD`。请勿把整个跨仓库比较中的既有变更重复应用到 #64。

## 个人工作台可靠性复验

执行 [#49 的范围决策](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8181888411) 和 [#65 的验收口径](https://github.com/waynewayne893/Libravion/pull/65#issuecomment-8181878708)。以通用个人工作、直接对话和 Human 选择的同项目接续为主。研究、写作、学习等工作不要求创建软件工程工作流。长期目标与原有资源继续保留。

**固定复验输入**为 `7dfc137cc2297fd4b48b6b02dad0647a4ad4c391`，树 `3ed4397eaa3d7896be6459807f84a3f6544716dc`。产品代码固定在 `5edca3df2c6353c698b2f0f12286e8d4e209dedd`，后两笔只改隔离验证。`1709607` 检查迁移期间的独占与退出后释放，`7dfc137` 检查重启前后的摘录资格和来源。下表只覆盖可公开复核的七组问题。两份独立反方报告原文未见于公开交付，无法将未公开的条目逐一销项。历史 37 项另列在下方。待有脱敏原文时按条目、固定 SHA 和反例补对，不推定未见的问题均已解决。

**必须修复**的下列反例在修复前的不同提交上复现，各行列出回归入口和剩余验证。修复均待独立复验。原生路径相对于 `apps/desktop/src-tauri/src`，界面测试相对于 `apps/desktop`。

| 共享路径 | 已修复的行为和提交 | 最小复验与限制 |
| --- | --- | --- |
| 数据库和恢复 | `4adbc68`、`9f57327`、`5edca3d` 从打开、迁移、恢复到关库持续持有工作区锁。核对数据库路径、打开的文件、更新状态及归档身份。锁竞争、普通打开失败、未知版本不触发覆盖。阻止在已知工作区悄悄新建空库。 | `updates/tests/ownership.rs` 覆盖并行写进程、换库、旧 pending、空库和暂存冲突。写入事务内生成同版本投影。进程间租约约束使用此协议的宿主，仍须关闭旧应用，不能允许其他程序同时改写数据。 |
| 未决轮次 | `c513465`、`775258f` 仅以原连接、会话、请求、线程及轮次和退出证据结算失败或中断。已有库继续读原始记录，单独保存新证据。重开会话核对时校验项目、模型、原文和已知身份，冲突回执不能展示为成功或清掉新草稿。 | `runtime_tests.rs`、`store/turn_outcome.rs`、`test/desktop-connection.test.mjs`。不确定时保留 UNKNOWN，允许检查原会话或在其他会话工作。缺少可信终态时不重发、不解除原锁、不推断成功。 |
| 局部坏记录 | `1d907e1`、`1538c46`、`a09d452` 隔离无法解码的工作流、交接卡片与本地坏行。会话选择不跨项目，底层 SQL 故障不被当作空列表。ACP 文件有坏行时只展示归属明确的历史，保留原文件和暂存文件。 | `store/projection.rs`、`workflow/tests/reliability.rs`、`native_preview/book_tests.rs`。损坏工作流保留锁和预算，禁止从坏行发起动作。ACP 共享文件异常时停止该宿主写入和升级，独立 Codex 仍可工作。文件结构或身份不可信时不猜测恢复。 |
| 停止、失联和退出 | `24287b2` 绑定工作流的原请求，在已写入、未收到确认时仍可登记停止。工作流全停时保留普通对话。旧 ACP 连接失去授权后仍保留断开所需的原宿主，拒绝退出后可继续核对。 | `workflow_halt_between_turn_write_and_acknowledgement_reaches_only_that_turn` 和下方退出窗口测试覆盖合成消息和本机进程。停止请求没有终态或完整退出证据仍未决。macOS 进程组不等同于 Windows Job。 |
| 退出与更新互锁 | `a6719ba`、`9f57327` 将退出、升级、活动操作和数据库写入互斥。后续宿主拒绝关闭时恢复可用入口，不重启连接。更新和回退在写入 pending 前复查已落盘的 SQLite、配置和 ACP 副本。 | `updates/closing.rs`、`shutdown_is_atomic_with_admission_and_reversible_on_refusal` 和 `launch_requires_the_published_database_and_same_non_sqlite_payload`。修改、截断或丢失的快照不准继续。应用内签名安装、真实重启及回退仍须单独验证。 |
| 账户与项目边界 | `5c29a26`、`a09d452` 将一次性交接绑定至目标运行时、模型目录代次和思考强度。兑换后至提交前仍可撤销，项目、来源或授权变化会使旧票失效。ACP 写入时核对原始字节，登记后在入队前再次核对。 | `project_context/dispatch_tests.rs`、`native_preview/book_tests.rs`、双合成传输测试。过期、换宿主、移动来源、异常暂存、重名或失配均不能借用旧授权。只有声明和文本注入证据时，不声称已调用 Skill 或 MCP。 |
| 手工交付和依赖 | `c54dde5`、`e447971` 核对交付、依赖事件和最新原始记录，要求确认当前输入。撤销保留历史与已消耗额度，阻止后续派发。空白、拒答、占位、失效证据和失败不得推进依赖。 | `workflow/tests/{dependencies,reliability,relay}.rs`、`test/workflow-panel.test.mjs`。人工填写的 GitHub 链接只校验范围与格式，内容须独立核实。文本筛查无法判断成果质量。撤销不会抹去已提交的操作。 |

**当前必须验证**的项目包括真实退出、单 Agent 日常对话、同项目双 Agent 人工交接与独立复核、升级和数据回退。隔离窗口、合成对端、历史签名回放与 CI 各自单列。尚未取得新包的真实登录、付费、正式数据、终端或发布授权。

**HOLD** 范围包括复杂自主编队、递归委派、动态重规划、跨项目自动记忆、长驻调度、无人值守工程与自动合并。未来须由 Human 另定授权范围、预算与退出恢复验收。现有普通对话不依赖这些能力。

**待证据** 的项目须区分版本。[Asuka 对 471 的复核](https://github.com/waynewayne893/Libravion/pull/65#issuecomment-8184109879)记录了 15 个不同 ACP/签名身份用例分批通过。此结论只属于 471 的合成子集。471 的数据库反例已在本轮整改，旧包继续停用。[471 CI](https://github.com/waynewayne893/Libravion/actions/runs/52498816050) 的 Windows 作业通过，Mac 作业因托管容量取消且没有运行测试。新候选的远端结果、签名状态和产物以 [#49 固定回执](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8181528943) 为准。#66、#68 由各自所有者维护，不借用其他分支的界面或实机结论。


## ACP 现场和历史复验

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

### 此轮自测记录

以下测试使用临时目录和合成数据。用 `git diff --exit-code 5edca3d..HEAD -- apps/desktop/src apps/desktop/src-tauri` 检查本轮回执提交与固定产品代码的差别。只在同一产品树上复用这些结果。最终打包提交的 SHA、Git 树、CI 和产物校验值请从 [#65](https://github.com/waynewayne893/Libravion/pull/65) 和 [#49](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8181528943) 取得。

- 基线 `4ec2485` 的五组工作区反例返回 101。修复后再测发现切换已打开的数据库文件、篡改已发布快照和旧 ACP 文件副本仍能影响写入。这些反例也已纳入回归。完整前端回归首轮有 14 项失败。更新旧回执和路由夹具时，追加错配测试发现执行面板仍会显示旧成功，已统一投影并保留草稿。
- 常规窗口构建还发现迁移摘要核对误限于测试编译，以及更新暂存名依赖测试专用库，`5edca3d` 已修复。未更换锁文件或升级信任链。定向更新回归 70 项通过，退出码 0。Windows GNU LLVM 交叉构建只能证明编译和链接，实际 Windows 执行以独立作业为准。
- `5edca3d` 的类型检查、生产构建、前端 727 项、桌面配置 3 项、版本预检、`python3 -B apps/desktop/scripts/test-alpha-package.py` 和相对 #64 的差异检查均返回 0。Mac Rust 全量回归通过 947 项，失败 0 项，忽略 10 项，另排除 2 项实机用例，退出码 0。
- 隔离设置窗口 800、1024 和 1280 宽均退出 0。两项退出场景 1024 和 1280 宽也通过。包括撤销授权后运行状态与更新限制的一致性、过早确认被拒、实际断开及旧空文件见证。七项外部启动计数均为 0。工作台脚本首次在第 2 轮超时。旧样本的回复含内部标记且缺少运行时身份，没有可摘录来源。分开保留这两个反例并添加身份完整的公开样本后，在原有 150 秒单轮上限内完成 5 次启动，退出码 0。仅公开样本可选，摘录、摘要、会话归属和数据库完整性检查通过。
- `scripts/check-macos-launch.swift` 的 `migration` 和 `continuity` 在第二次启动后用另一进程尝试非阻塞获取临时目录锁。运行时应拒绝，正常退出后应可取得。检查仅适用于脚本自建的临时目录和已固定身份的数据库。该启动检查和 SQLite 还原演练均未执行应用内签名安装。

- `git diff --check 4ec2485..HEAD` 和 `git diff --check ab6aa0d5..HEAD` 返回 0。若从 `a96aa91b...HEAD` 检查整个 PR，返回 2。六处行尾空格在 #64 已有的 `docs/delivery/evidence/meridian-visual/workflow-native-states.patch` 和 `workflow-plain-copy.patch` 中。本分支对这两份历史证据文件无改动。

### 历史复验范围


- 在代码提交 `1c8556d7832480746423a79de42bffda683df705` 上，类型检查、构建、前端 717 项、桌面配置 3 项、本地版本预检和差异检查返回 0。466 的 Mac Rust 全量为 887 通过、10 忽略、2 个实机测试排除。467 调整短暂锁竞争后，相关原生 131 项通过、2 项忽略。不同范围不相加。
- `--acp-exit` 的 1024 窗口用合成握手拒绝及延迟退出验证过早断开被拒、状态只读、稍后确认。1280 窗口用未获授权的存活本机模拟进程验证可断开。从真实快捷栏进入账户页，两个窗口退出码均为 0，启动计数均为零。此夹具只加入临时编译副本。常规设置脚本另以 800 宽模拟旧空记录，验证写入见证仍不解锁。系统启动代次变化只在 Rust 测试中模拟。
- 补测 `--acp-exit` 会在断开前后交叉读取主窗口的 `mac_agent_runtime_status` 与 `updater_status`。1024 宽在拒绝过早断开后、观察到进程组已空但尚未确认时都应保留更新限制。1280 宽验证无授权的活进程保留断开入口。两者都要求明确确认后才解除该进程引起的更新限制。脚本不检查或安装网络更新。
- Build 470 的工作台首次运行在第 2 次启动超时。临时副本增加步骤和退出诊断后 5 次启动通过，原脚本保持 150 秒上限复跑 5 次也通过。未能唯一确定首轮原因，后续复验仍保留超时和拒绝退出检查。
- 首轮设置窗口 1024 宽在最后关闭项目上下文时超时。增加弹窗关闭断言和退出诊断后，三个宽度通过。独立复现短暂状态锁会拒绝退出，修复保留连接中、持续占用和未确认退出时的拒绝。首轮超时未能唯一归因。

## Human 验收顺序

1. 请 Asuka 先从 471 到新固定 SHA 增量复验上述七组问题。重点检查工作区争用、旧副本、撤销及拒绝关闭后的重试。已完成的 471 合成退出子集仅复测变更路径。若真实 440 现场仍存在，先保留原应用和数据，禁止对旧 PID 发停止指令。现场恢复和签名引导先由 Human 选择并批准。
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
- **探针从未真正写入主题偏好。** Swift 多行字符串里的 `+ jsonLiteral(theme) +` 是纯文本，页面存进去的偏好就是这段文字，于是所有真实 shell 的原生截图都是系统外观。fixture 状态从 URL 取主题，所以一直没暴露；新加的入口状态第一个依赖偏好，六个状态里连声称浅色的三个都渲染成深色。已改为 Swift 插值，探针回报读到的偏好，矩阵新增「截图主题必须等于请求主题」的判据；把坏写法放回去，该判据在浅色入口状态上让整轮变红。
- 入口状态进入原生矩阵：`/harness/index.html?agents=blocked`，深浅各三档宽度，共 23 个状态全过。

界面另在内置后台浏览器复验（不占用前台窗口）：入口态显示引导、无 composer、三张卡片、主操作可达、无内部术语；首页无横向溢出，发送按钮右边缘与控制条右边缘重合；Agent 选择器为五个入口（Codex、DeepSeek Harness、Antigravity、MiniMax Code、Grok Build），三个锁定项各带真实原因，无独立 Cursor 项。

### 下一步

- 把 `--state firstrun|mac` 纳入常规视觉矩阵运行，并把窄窗矩阵与 ws03b 的主题断言收进同一条命令。
- 补测会话面与设置面的浅色对比度。
- 待 Kody 恢复 471 交付后，在原生 WKWebView 与已安装应用复验同一批状态。
