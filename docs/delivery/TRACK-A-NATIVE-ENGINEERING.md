# Track A · 原生工程工作台交接

Asuka 可将本分支作为 [#23](https://github.com/waynewayne893/Libravion/issues/23) 的离线候选复核。阶段为 track-a-native-engineering-workbench，attempt 1。Human 本轮仅授权独立分支研发、测试、构建、提交、非强推、Draft PR 和交接。独立复核与人工验收均待定。

| 内容 | Git 提交 |
|---|---|
| dot/track-a-local-integration 输入 | `29b933f1b5197d8e6978d892e8f756da6f0f034a` |
| 任务、工具、审批和会话 UI | `56a24d11dbdefd7732cb42d1471425e10966bc37` |
| 加入独立 Human PTY 子阶段后的代码候选 | `24ef17c8a6176f993e9adba80af599e89646bf26` |

## 接入位置与边界

1. 项目内选择 Codex 会话，从顶栏进入「工程」。[面板与 EngineeringPort](../../apps/desktop/src/EngineeringWorkbench.tsx) 支持项目、会话与能力校验。接入新厂商要独立提供快照、动作、准入和终态证据。当前仅注册 Codex，未更改 #26 的适配器、PR #25 账户面板或 DSH 生产门禁。
2. [宿主](../../apps/desktop/src-tauri/src/engineering/mod.rs) 只接收主窗口请求。工程、审批、终端输入同时受现有 Harness 工程策略约束。默认构建保留 Chat Only，工程入口可查看未准入状态，不能执行或批准。没有运行时解锁开关。不得仅更改能力布尔值来上线。
3. 工程任务与聊天共用 Codex 独占锁。每次工程任务使用独立进程、独立原生线程和项目目录。宿主查询 SQLite 当前选择、项目归属、绑定时间并固定目录句柄。切换会话不会重派，运行中禁止重绑。项目目录绑定本身不授予任何权限。
4. [原生协议](../../apps/desktop/src-tauri/src/native.rs) 在工程线程上要求 readOnly、禁网、untrusted 和 user 审批人回显。通过原生 commandExecution、commandActions.read、fileChange、outputDelta 和退出码投影状态。只读沙箱不能保证读取仅限项目，命令获批存在越过沙箱的风险。目录和命令回显不证明系统层隔离，工具完成不证明文件真的落盘。
5. [审批状态](../../apps/desktop/src-tauri/src/engineering/job.rs) 绑定任务、线程、轮次、工具和 RPC。仅接受匹配的一次性决定，30 秒后拒绝。拒绝附加权限、网络请求、扩大根目录、移动文件和截断审批。不会批准整个会话。输出和补丁仅供当前任务内存视图，可能含敏感文本，未写入诊断总线或本地任务表。
6. 宿主按请求记录状态和原生标识。异常保留 unknown 并锁定新工程任务。显式只读核对要求已记录进程树退出、相同线程与轮次、唯一匹配的用户请求、完整历史与工具终态。崩溃缺少证明、无轮次的 PTY 中断等情况仍需人工对账。仅保留最近任务的详细内存视图。
7. [Human PTY](../../apps/desktop/src-tauri/src/native/terminal.rs) 通过 command/exec 的 tty、write、resize 和 terminate 处理，固定 Windows 系统路径 cmd.exe /d /q，使用只读禁网沙箱和 5 分钟限时。支持行输入、Ctrl+C、尺寸调整和有界文本输出，未实现全屏终端仿真。无 Agent 自动输入。协议依据为本机 Codex CLI 0.175.0 离线生成的类型及 [App Server 官方文档](https://developers.openai.com/codex/app-server/)。

## 复核清单

- [√] Windows 本地 Rust 278 通过、0 失败、3 忽略（安装探测与两项 GitHub MCP 实网用例）。Node 199 通过，桌面静态检查 3 通过，SQL 11 通过、预编译 102 条。TypeScript 与 Vite 构建通过。Release 有两条既有 GitHub MCP 未使用函数警告。
- [√] [Rust 合成对端](../../apps/desktop/src-tauri/src/engineering/tests.rs) 和 [React 模拟 IPC](../../apps/desktop/test/engineering-workbench.test.mjs) 分别验证收发、审批、拒绝、过期、撤回、定向停止、迟到回复和归属。PTY 另有 stdio 替身。未在真实 WebView 与真实 Provider 间端到端执行。
- [√] Windows EXE 位于执行 worktree 下的 `apps/desktop/src-tauri/target/release/Libravion.exe`，SHA-256 为 `a2873f8ccedecd9faf6849e6ad934448ed16880996c257437c31b0e934ee1dbd`。二进制和日志仅本机可用。[结构化证据](TRACK-A-NATIVE-ENGINEERING.json) 的本地相对路径从 worktree 根解析。
- [ ] 无 Provider GUI 冒烟在启动前被自动审批拒绝，原因是缺少对启动 EXE、创建隔离数据库和操作窗口的专项授权。没有绕过。真实 Shell、读写、人工批准、PTY、实际隔离和计费均未验证。
- [ ] 真实产品实测前需 Human 指定测试目录及可读写文件、允许命令、审批范围、停止条件和次数。须先复核受信主体、目录身份、权限上限、敏感输出处理与原生沙箱实际约束，保留 #22 工程准入阻断。

## 可复跑步骤

锁定依赖后在仓库根运行 `npm run build`、`npm test`。本机 npm 缺失 pacote 文件，因此使用统一分支已有 node_modules 副本，两份 package-lock.json SHA-256 均为 `4c966f16ef7a9e042d2234c1ce53d1e23a03335b0dbd813a13b1a03d8c56cf86`，未独立重装依赖。直接调用工作区 tsc、Vite 和 Node 24.19.0 测试入口。第一次 Node 运行遇到并行链接临时文件 EBUSY，错开链接后全套通过。

在 apps/desktop/src-tauri 中使用独立、可写的 TEMP 和 TMP，依次执行以下命令。不要运行 ignored 实网项。

```powershell
node tests/desktop.test.mjs
python -B tests/safety_sql.py
cargo test --locked --offline -- --test-threads=4
cargo build --locked --offline --release
Get-FileHash target/release/Libravion.exe -Algorithm SHA256
```

合入前优先复核 Alpha2App 顶栏、main.rs 命令注册和原生进程启动参数。两次实现提交按表格顺序依赖。回退可按相反顺序撤销候选提交，保留既有任务记录和证据。
