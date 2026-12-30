# Preview.4 · 核心运行时及工程工作台离线交接

## 输入与范围

- 专项为 `LIBRAVION-PREVIEW-004-WP03`。本轮由 Codex 负责本地实现与接口协调，关联 [#23](https://github.com/waynewayne893/Libravion/issues/23) 和 [#29](https://github.com/waynewayne893/Libravion/pull/29)。未新建或认领远端 Issue。
- 输入为 `dot/track-a-unified-review-ci` 的 `6d18b5983056eb03bdf0c0831168482942e0112d`，相对 Preview.3 `b6290d848846244ffb8ab24207cd94cce3c5c760` 仅有升级演练工作流差异。沿用 `codex/preview-004-wp03-core-runtime` 独立工作树。
- 复用工程核心 `56a24d11dbdefd7732cb42d1471425e10966bc37`、人工终端 `24ef17c8a6176f993e9adba80af599e89646bf26`，原交付头 `e17a527f2d44bea3ce2075c554d2a1ec7b9c5b4e`。保留原来的工程、DSH Live 和更新门禁。
- Human 在会话中授权本机实现及离线回归。本轮未修改发布版本号，未提交或远端写入。候选按本地补丁摘要识别。执行检查、独立复核和人工验收分别记录。

## 核心行为与接口

| 范围 | 实现与接续接口 | 限制 |
| --- | --- | --- |
| C01–C03 | 保留 `agent_auth_request`。Codex 登录复用既有 App Server 或同一 Registry 选定的原生 EXE，独占协议流。宿主验证 HTTPS 授权域、回环回调及 loginId，处理取消、过期、账户回读与旧模型目录失效。认证状态增加递增 revision 与脱敏 codexReadback。 | 不解析 PATH 上的同名脚本。登录成功后旧连接关闭，需重新连接并读取新模型目录。模拟对端不能证明用户原错误的直接触发点，也未证明卸载桌面客户端后独立运行。 |
| C04 | 本机 DSH 0.3.0.0 的 ACP 静态检查显示 authMethods 为空，authenticate 未执行登录。保留明确的外部官方登录说明及手动重连。 | 内部原生登录仍受厂商接口限制。由 AGY 核实受支持的入口。禁止拿运行时连接或历史聊天代替当前认证证据。 |
| C05 | Native Preview 模型切换后，只允许厂商重算有证据的关联强度选项。模型列表、来源组、选中模型必须匹配。前端以 null 表示只改模型，以厂商显式提供的空字符串恢复默认。 | 保持 DSH Live 严格校验。未向真实厂商发送配置或消息。 |
| C06 | 新目录绑定沿用现有项目表中的卷号和目录 ID。工作台用项目、会话、绑定版本和固定目录句柄再次核验，IPC 不接受用户指定的 cwd。 | 旧绑定缺失目录身份时拒绝工程执行，需要重新选择。聊天仍用隔离目录。ACP 工程目录没有开放。 |
| C07–C08 | 迁入 #29 工作台、独立线程、工具、逐项审批和人工 PTY。签发的审批摘要绑定运行时、项目、目录版本、请求、线程、轮次、工具、原生审批及动作。决定须原样回传 digest。拒绝缺审批的完成、过期和重复决定。 | digest 用于匹配动作，不能证明实际审批者身份。原生完成不证明文件落盘。文件效果待独立核对时保留 unknown。正式宿主保持 Chat Only。 |
| C09 | 工程操作共用更新操作锁。停止目标按原请求定位。持久化未决记录阻止更新、新工程派发和原项目重绑。原生历史缺失或只有工具完成时不能解除。 | 进程退出、文件效果或审批记录无法核实时需人工接续。没有自动重发，没有新增并发权限。 |
| C10 | `agentReadiness` 聚合连接、授权、登录流程、模型、额度、能力和原因。账户读取关联 catalogEpoch，拒绝迟到的旧认证快照。仅展示前置检查结论，最终发送仍由宿主校验。 | 该投影只供界面使用，不授予权限。未知额度保持未知。 |

## C11 · 三方集成顺序

1. 先以本地补丁复核宿主、原生协议、工作区身份、审批与更新门禁。合入前重新确认统一输入提交，避免重放 #29 的旧版 Cargo 和入口文件。
2. AGY 维护认证入口及厂商探测，复用现有 Host 的预约、取消、更新互锁和脱敏快照。保留 WP03 的 Codex 协议分派，禁止恢复独立的同名 CLI 登录进程。DSH 认证入口只有取得受支持的接口证据才接入。
3. DSH 维护界面，消费状态投影、模型选择和审批接口。保留模型切换与显式默认值的差别，审批回传当前快照的 request、item、digest、allow。不得将 blocked 或 unknown 映射为成功。
4. 统一集成者处理共享文件 `agent_auth.rs`、`main.rs`、`Desktop.tsx`、`Alpha2App.tsx`、账户模型、`previewPolicy.ts` 和锁文件。每次合入在新 SHA 上重做离线验证。未在本轮派发任务或修改其他工作树。

## 验证记录

| 执行项 | 结果 |
| --- | --- |
| Rust 离线测试 | 335 通过，0 失败。3 项忽略，另显式过滤 1 项 AGY 实机会话。 |
| Node 前端回归 | 222 通过，0 失败。测试用 Vite SSR 不启用文件监听或热更新，避免与 MSVC 链接中的文件冲突。 |
| TypeScript、Vite、桌面静态检查 | 类型检查和生产前端构建通过，构建后静态检查 3 项通过。 |
| SQL 内存数据库 | 11 项通过，预编译 102 条语句。 |
| Windows 宿主 | 非测试配置的 debug 构建通过，编译器有 6 条未使用项警告。未启动桌面程序，没有生成发布包。 |

复现时在独立工作树使用锁文件一致的本地依赖。Node 和 Cargo 的测试临时目录置于独立可写位置。显式清除真实厂商测试环境开关，保留忽略项。

```powershell
node node_modules/typescript/bin/tsc --noEmit -p apps/desktop
Push-Location apps/desktop
node --test --test-concurrency=3 "test/*.test.mjs"
node --require ./scripts/viteWindowsGuard.cjs ../../node_modules/vite/bin/vite.js build --configLoader native
Pop-Location
node apps/desktop/src-tauri/tests/desktop.test.mjs
python -B apps/desktop/src-tauri/tests/safety_sql.py
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --offline -j 6 -- --test-threads=5 --skip agy_live_native_session_when_authorized
cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --offline -j 3
```

重点反例包括异步认证快照乱序、错误登录 ID、取消后到达成功回执、DSH 模型切换与默认强度、绑定目录身份缺失或被替换、无审批收到完成事件、摘要错误、重复决定、审批过期、停止后迟到批准，以及未决工程记录对更新和目录重绑的阻断。所有厂商对端均为离线替身。

## 尚需独立决策

- [ ] 由非作者复核 Windows 目录替换、原生沙箱权限上限、工具审批与撤销、故障恢复，以及版本更新互锁。当前实现未证明操作系统级读写隔离或实际文件效果。
- [ ] 真实登录仅在单独授权后验证，包括独立 CLI、浏览器回调、取消和回读。账户或计费来源不确定时停止，不自动切换渠道。
- [ ] 真实聊天及双向停止需要单独批准 Provider、模型、计费范围与次数。真实工程、文件、命令和人工终端另需隔离目录、允许动作与回滚证据。本地测试结果不能替代该阶段。
- [ ] 远端交付、版本号调整、签名与发布均未在本轮执行。Preview.3 的正式发布记录与本机版本对账继续保留为 Backlog。
