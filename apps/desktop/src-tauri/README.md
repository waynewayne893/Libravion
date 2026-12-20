# Libravion Windows 宿主

　　桌面模式直接加载编译进 EXE 的 A01 静态资源。运行机需要 Windows x64 和 WebView2 Runtime。无需 Node.js、Rust、开发服务器或相邻的 dist 目录。官方更新安装版使用 Tauri 签名的 NSIS 安装器；本地开发/便携构建本身不构成正式发布，更新器没有构建公钥时 fail-closed。

## 构建与验证

　　在已配置 MSVC x64、Windows SDK、Rust stable MSVC、Node.js 24 和 npm 的 Windows 开发终端，从仓库根目录运行。建议使用干净工作树，避免把额外文件带入前端产物。

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm run build
Set-Location apps/desktop/src-tauri
cargo build --release --locked
cargo test --release --locked
```

　　默认产物为 `target/release/Libravion.exe`。设置了 `CARGO_TARGET_DIR` 时，在该目录的 `release` 子目录中取文件。每次更新前端都需先构建前端，再编译宿主。宿主静态检查可在仓库根目录运行 `node --test apps/desktop/src-tauri/tests/desktop.test.mjs`。Rust 测试中的合成子进程使用 Node，不连接真实账号。

## 本地工作区

　　安装版的持久数据在 `%LOCALAPPDATA%\com.libravion.desktop\`，不再跟随 EXE 所在目录：`workspace-v1/workspace.sqlite3` 保存明文项目、会话、笔记、资源、请求及生效的思考强度与原生线程映射（当前 `user_version=9`，支持从 v1、v2 向后兼容迁移）；`webview2-data/` 保存 WebView 配置；`updater/` 保存通道、更新状态、更新前快照与恢复记录。首次启动若该目录无数据库而 EXE 旁存在旧 `workspace-v1/workspace.sqlite3`，会把旧工作区与旧 `webview2-data` 复制导入（跳过一次性 `runtime/`），旧文件不删除；目标目录已有内容但没有数据库时拒绝启动，避免漏读或覆盖。`LIBRAVION_DATA_ROOT` 只供隔离测试/运维显式指定另一个独立数据目录。一次只打开一个实例。关闭程序后再备份或手动移动整个数据目录。不要上传数据库、运行目录和 `webview2-data`。

　　便携 EXE 仍要放在当前用户独享、可写的普通完整性级别目录（如 `D:\Libravion` 下的独立子目录）后打开。不要将 EXE 置于曾被 Windows 沙箱打上低完整性标签（`Low Mandatory Level`）的目录中，否则 Windows MIC 会使宿主及子进程 Codex 降级为低完整性并导致 `installation_id` 报 Windows 5。在新数据目录单独启动会看到新的工作区。

## 原位更新与恢复

　　更新只在 Settings → 通用 → 软件更新 中手动触发，使用 Tauri 官方 Updater 与 GitHub Releases，没有第二个更新服务器。Stable 只认无预发布后缀的 `X.Y.Z`，Preview 只认 `X.Y.Z-preview.N`；Release 列表按标签/ prerelease 标志与 SemVer 选择，安装清单、签名、签名版本、Commit SHA、SHA-256 与通道均在校验后才会下载。`tauri-plugin-updater` 固定为 2.14.1 并启用 `requireSignedVersion`；构建时由 `LIBRAVION_UPDATER_PUBKEY` 注入公钥，缺省空值会拒绝检查/安装，不能回退到未签名更新。

　　更新/回滚取得闸门时检查 Codex、DSH Live、Native Preview 的活动轮次、连接锁和 UNKNOWN 锁；新的 `connect` / 发送 / 核对 / 非只读 Preview 请求会在下载与安装期间被拒绝，取消与只读状态不拦截。真正启动安装器前会再次探测任务并做 SQLite 在线备份 + `workspace-v1` 其余持久文件快照；`updater/state.json` 的 pending 标记用于启动结算：成功记录上一可用版本，未生效记录 `install_not_applied`，数据库打不开时只恢复一次更新前快照并把失败库另存到 `updater/recovery/`，不删除。界面显示 `startup_recovered` / 未生效结果。回滚仅允许到记录的上一可用版本，并通过清单 `schemaVersion >= 当前数据库 user_version` 的兼容检查；不满足时拒绝而不是自动丢弃新数据。历史 Release 与更新前快照不自动删除；仅 `updater/tmp/staging-*` 中超过 24 小时的暂存目录在启动时清除。

　　新建项目或选择独立会话，再新建会话。项目资源仅保存文本或链接。笔记只保存在本机。浏览器预览及其模拟 Control Center 仍可通过 `npm run dev` 使用，与桌面数据隔离。

## 项目级 GitHub MCP 只读入口

　　项目页的 `ProjectGithubMcpCard` 可手动保存一个 GitHub 仓库（`owner/repo` 或 github.com 地址）并单独开启只读；新绑定和更换仓库后默认关闭。`project_github_mcp` 表（数据库 v9）按 `project_id` 保存仓库与开关，不跨项目共享。`github_mcp_call` 在调用 transport 前核对：项目存在、请求项目等于宿主当前选中项目、项目已绑定仓库、只读开关已手动开启、请求仓库与 arguments 中的 owner/repo 都等于绑定仓库；工具白名单为 `list_issues`、`list_pull_requests`、`list_branches`、`list_commits`、`search_repositories`，并按工具限制参数。未绑定、未启用、切换项目、仓库不匹配、写入工具、未知工具及越界参数均在 transport 前被拒绝（`src/github_mcp.rs` 及回归测试）。

　　`github_mcp_call` 通过授权门后，使用本机 GitHub CLI 已登录会话（`gh auth login`）在宿主进程内读取 token，通过官方 GitHub MCP 远程只读端点完成 MCP Streamable HTTP 读取：`initialize` → `notifications/initialized` → `tools/call`。`list_issues` 走 `/mcp/x/issues/readonly`，`list_pull_requests` 走 `/mcp/x/pull_requests/readonly`，`list_branches` / `list_commits` / `search_repositories` 走 `/mcp/x/repos/readonly`；结果带 `source=github_mcp`、`live=true` 并按工具解析为 Issue、PR、分支、提交或仓库信息。token 不写入数据库、前端、日志或仓库；没有 `gh` 登录时返回错误且不发起未认证请求。未实现 OAuth App 注册/引导或应用专属凭据 UI；`github_mcp_fixture_call` 保留本地 list_issues 合成样例用于离线验证。

　　当前 UI 提供五个按需只读按钮：仓库信息、Issue 列表、Pull Request、分支、提交；每次只调用一个工具，不自动轮询，不写入 GitHub。列表默认只取首屏，分页参数由 `github_mcp_call` 接受但没有完整翻页 UI；列表受 GitHub 权限、速率限制与分页边界约束。交付记录见 [TRACK-A-GITHUB-MCP-READONLY](../../../docs/delivery/TRACK-A-GITHUB-MCP-READONLY.md)。

　　`ProjectFolderCard` 通过原生 Windows 文件夹选择器绑定项目目录（SQLite v8）：取消保留原绑定，目标目录需存在且为本地磁盘目录；只读展示直接 `.git` 目录的分支/提交/脱敏远端。`.git` 为文件的 linked-worktree 布局返回 `unsupported_gitdir`，不会解析 gitfile。`ProjectWorkspaceContextCard` 显示各 Agent 实际能力：Codex 仍是宿主独立空运行目录且统一列表 `cwd=null`；DeepSeek Harness / Antigravity 显示宿主管辖的 Preview cwd，`projectId`/`cwd` 随 Preview 记录持久化，重启后连接与 `resume` 仍需人工操作。项目文件夹不会授权文件访问或切换任何 Agent 的工作目录。

## Agent Adapter Core

　　M5-A 的厂商无关身份、`AgentRegistry`、统一 Adapter 契约、Codex 兼容投影、DSH 扩展边界、M4 Core 观察关联与 Scheduler 输入位于 `src/agent_adapter/`，接口和离线测试见 [ADAPTERS.md](ADAPTERS.md)。它是后端离线核心；当前不新增 IPC 或 UI，不改变 M3 的实时发送路径，也不开放 DSH 或真实工程写入。

## Codex

　　仅在获得授权后连接。若启动进程显式提供 `LIBRAVION_CODEX_EXE`，只使用该绝对路径。否则优先使用桌面端提供的 CLI 路径或唯一的桌面安装版本，最后检查 PATH 中 npm 的 Windows x64 原生版本。确认程序来源与路径后通过 `model/list` 动态解析模型列表及 `supportedReasoningEfforts` / `defaultReasoningEffort`（区分支持、不支持与协议未知三态，不硬编码也不猜测）。每次发送前核验目录代次（`catalogEpoch`）、受支持的思考强度（不静默降级）、消息内容及普通用量，经 `thread/start` / `thread/resume` 的 `config.model_reasoning_effort` 与 `turn/start` 的 `effort` 传递并在协议返回 `reasoningEffort` 时核对一致性，正常完成后保留连接。可主动断开，空闲 15 分钟后自动回收。每次发送均需明确确认。仅支持已有 ChatGPT 登录，无法确认普通用量时停止。资源和笔记不会拼入请求。Codex 自身也会保存线程，其保留策略独立于本机 SQLite。

　　打开连接对话框时，宿主先探测当前 Windows 进程令牌完整性级别（未知或低完整性均不会静默放行，低完整性直接阻断启动），并检查 Codex 登录目录中已有的 `installation_id` 能否以读写方式打开并取得共享锁，随后立即释放。不读取内容、不创建文件、不修改权限。出现 Windows 错误 5 时先取消，勿放宽 `.codex` 目录权限。仅确认连接且访问未阻断时才启动子进程。继承 Codex 原有存储配置，不把历史索引重定向到工作区。模型工作目录 `workspace-v1/runtime` 应为空。

　　协议参考本机 CLI 0.175.0 与 0.177.4 生成的类型。使用 stdio 和实验性空 environments，关闭工具相关功能并拒绝客户端请求。只读设置不能替代进程级安全隔离。只在可信环境下运行。连接超时、未确认完成或程序异常退出后，先核对原生线程，程序不会自动重发。重新连接后可手动核对原生记录。仅匹配且已完成的完整文本轮次可以恢复。旧版请使用升级前的数据库副本，详见 [Runtime 接口](RUNTIME.md)。

　　图标由官方 Tauri CLI 2.13.1 从 `docs/assets/brand/libravion-mark-dark.svg` 生成。使用 `tauri icon` 输出到空的临时目录，仅取 `icon.ico` 和 `icon.png`。
