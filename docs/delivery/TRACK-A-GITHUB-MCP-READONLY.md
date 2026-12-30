# TRACK A · 项目级 GitHub MCP 只读入口

状态：**READY FOR INDEPENDENT REVIEW — 五类 GitHub 只读已接入产品并实网复核，本地工作区与会话上下文已补齐**。以下为执行者自述，不是独立复核，也不是人工验收。`review=pending`，`acceptance=pending`。

## 固定身份

- 仓库：`waynewayne893/Libravion`。
- 实际输入基线：`276850f474d61ec1c2fefadad5260d5586a37f04`（`dot/alpha2-dual-acp-validation` 的 tip，即 Track A 已复测基线）。
- 只读核对 GitHub `main` HEAD：`6a430f45b7171ed02cf0af7e71e48113d4ce8418`。基线与 main 已分叉；本任务以 276850f4 为起点，不回合并 main、不改 main。
- 任务分支：`dsh/track-a-github-mcp-readonly`；独立 worktree：`.agents/worktrees/track-a-github-mcp-readonly/Libravion`（位于桌面 Libravion 主研发目录内）。
- 已推送的初版候选：`518d68d717b25a14e092598c5d1d2d832fd6b84e`（本地验证切片）；上一轮真实只读接入候选：`1ba2f8e7be08dd813adc81f76cd6ac229dfc543d`。本轮实现候选：`65f10a07d5274e6a304b3cf3af1cd910a31285c2`（已推送，远端回读一致）；其后仅回填本文档，不改变代码与验证结论，最终分支 HEAD 以远端回执为准。未合并 main，未创建 PR 或 Issue。
- 授权与边界：本轮允许使用本机 GitHub CLI 的已登录会话做只读验证；token 只在宿主内存中使用，不写入日志、前端、数据库或仓库。写入工具仍不开放，写入请求在本地授权门被拒。未触碰 Astra 的 DSH 发送、结果核对、停止、并行逻辑与 Asuka 的底栏、文件输入；不做通用插件市场、跨项目共享、自动派工、Workflow Engine 或云端执行。

## 真实只读接入（2026-12-19）

### 官方接口与鉴权边界

- 官方服务端：[`github/github-mcp-server`](https://github.com/github/github-mcp-server)，文档核对时 `main` = `d1b59730fbb38f0cc81be3f811afe882b23e8e55`。
- 官方远程 issues 只读端点：`https://api.githubcopilot.com/mcp/x/issues/readonly`；Streamable HTTP + JSON-RPC 2.0，MCP protocol `2025-06-18`。本轮 initialize 返回的 server version 为 `github-mcp-server/remote-88045af6f5e33a90d20799ab369372eeb2c5b3b0`。
- 首版 Libravion 调用只允许 `list_issues`（官方 `issues` toolset，`ReadOnlyHint: true`）。必填 `owner`/`repo`；可带 `state`、`perPage`、`after`，并显式带 `fields: [number,title,state,user,labels,updated_at]`。
- 远程只读控制：`/readonly` 路径，或 `X-MCP-Readonly: true`、`X-MCP-Toolsets: issues`、`X-MCP-Tools: list_issues` 头部。这些服务端控制不替代本地授权门，也不替代 token 的 GitHub 权限模型。
- **鉴权方式**：本机 GitHub CLI 已登录（`gh auth status`：waynewayne893，keyring），宿主仅在内存执行 `gh auth token --hostname github.com`，把返回值作为 `Authorization: Bearer ...` 请求头发往官方远程端点。token 不落盘、不进入 SQLite、WebView、日志或仓库。未实现 OAuth App 注册/引导或应用专属凭据存储；没有 `gh auth login` 时读取失败并提示，不会发起未认证请求。
- 复用官方托管实现，不自建 GitHub API 代理/工具服务器。原生 Harness 的 `@deepseek-ai/dsh-mcp-client` 注册在 DSH agent runtime 内，而 Libravion 的 DSH Live 仍受既有 manifest/准入门禁阻断；本轮未改这些门禁，因此 Libravion 侧只实现连接官方远程 MCP 的最小只读 client。

### 真实读取实测（脱敏）

通过官方远程 MCP（`/mcp/x/issues/readonly` 与 `/mcp/x/all/readonly`），只读工具如下：

- **仓库**：`search_repositories`（query `repo:waynewayne893/Libravion`，perPage 5）→ 1 条，`full_name=waynewayne893/Libravion`，`default_branch=main`，`private=false`，`open_issues_count=17`。
- **Issue**：`/x/issues/readonly` 的 `list_issues`（perPage 3）→ `totalCount=16`，返回 #23、#22、#21；Libravion 的 Rust 真实 transport 测试 `live_github_mcp_list_issues_reads_bound_repository` 也通过（`live=true`，非空 Issue 列表）。
- **PR**：`list_pull_requests`（state `open`，perPage 3）→ #24、#11、#9（含标题、状态、更新时间）。
- **分支**：`list_branches`（perPage 100）→ 76 条；`main` = `6a430f45…`，`dsh/track-a-github-mcp-readonly` 可读（检查时为 `518d68d7…`）。
- **提交**：`list_commits`（`sha=main`，perPage 3）→ `6a430f45… Update README.md`、`bde6120c… Add acknowledgements for Orca contributions`、`c204d52f… Merge pull request #7 …`。

以上探测只调用官方只读端点与 `readOnlyHint: true` 的工具，没有发出写操作。验证脚本只把 token 保存在临时进程内存，输出未包含 token。

### 实现（本地门禁 + 真实 transport）

1. **项目级存储（SQLite v9）**：`project_github_mcp(project_id PRIMARY KEY, repository, read_only_enabled DEFAULT 0, updated_at_ms)`。每个项目独立；新绑定默认关闭；更换仓库会把该项目的只读开关归零；保存同一仓库保留手动开启状态。
2. **项目页入口**：`ProjectGithubMcpCard.tsx` 位于项目页。手动保存 `owner/repo`（也接受 github.com 地址并规范化），再手动开启只读；输入与已保存仓库不一致时旧开关不可用。开关打开且输入与已保存仓库一致时，五个官方只读按钮才可用。实时结果标为「GitHub MCP · 实时只读」。关闭开关、修改输入或切换项目会清除已显示结果。
3. **调用前授权门**：`github_mcp.rs::authorize_call` 在 transport 之前依次核对：项目存在 → 请求项目等于宿主当前选择的项目（`selection.project`）→ 项目已绑定 → 请求仓库等于绑定仓库 → 已开启只读 → 工具在五类只读白名单内 → arguments 只含该工具的白名单参数且 `owner`/`repo` 等于绑定仓库。写入工具、其他工具、未绑定、未启用、切换项目、仓库不匹配与参数越界均在 transport 之前拒绝；回归测试断言 transport 调用计数为 0。
4. **真实只读 transport**：`live_tool_result_payload` / `call_live_authorized` 按官方 Streamable HTTP 顺序发送 `initialize → notifications/initialized → tools/call`（按工具路由到 issues/pull_requests/repos 的只读端点），处理 `text/event-stream` 的 `data:` JSON-RPC 消息或 `application/json`，校验 JSON-RPC id/error 与工具 `isError`，返回 `source="github_mcp"`、`live=true`。使用 `reqwest 0.13.5`（blocking + json + native-tls，新增 18 个 Cargo.lock 传递依赖；免费开源）。`github_mcp_call` 现在先过授权门，释放数据库锁后再在 `spawn_blocking` 中进行网络读取；`github_mcp_fixture_call` 仍保留用于离线测试。
5. **离线 fixture**：`local_fixture` 仍是同一授权门后的合成数据路径（`source="local_fixture"`、`live=false`），仅用于离线回归与失败安全测试。
6. **凭据隔离**：token 仅存在单次读取的临时 String 中，不进入错误文本、日志、数据库、前端状态或仓库；错误仅返回通用网络/HTTP/登录提示。

### 上一轮改动文件（保留）

- `apps/desktop/src-tauri/Cargo.toml` / `Cargo.lock`：新增 `reqwest`（blocking/json/native-tls）及锁文件依赖。
- `apps/desktop/src-tauri/src/github_mcp.rs`：真实 MCP HTTP transport、SSE/JSON 解析、`gh auth token` 读取、live 结果字段、SSE/RPC 单测、可选 live 集成测试；既有门禁与 fixture 保留。
- `apps/desktop/src-tauri/src/main.rs`：`github_mcp_call` 改为门禁后真实读取；新增 `github_mcp_fixture_call`。
- `apps/desktop/src/ProjectGithubMcpCard.tsx`、`apps/desktop/test/project-github-mcp-card.test.mjs`：切换到真实只读 URL 入口与实时结果徽标，保留 source 校验。
- `apps/desktop/src-tauri/README.md`、`HANDOFF.md`、`docs/README.md`：更新为真实只读状态。

### IPC 小抄

- `read_project_github_mcp { projectId }` → 绑定或 null。
- `set_project_github_repository { projectId, repository }` → 规范化为小写 `owner/repo`；首次/换仓库返回 `readOnlyEnabled=false`。
- `set_project_github_mcp_enabled { projectId, repository, enabled }` → 仅作用于该项目；仓库必须是已保存仓库。
- `github_mcp_call { request }` → 过授权门后调用官方 GitHub MCP 的五类只读工具之一（`list_issues` / `list_pull_requests` / `list_branches` / `list_commits` / `search_repositories`），返回对应 `source="github_mcp"` 结果。
- `github_mcp_fixture_call { request }` → 同样过授权门，仅返回本地合成样例（离线）。

## 续作（2026-12-19，第二轮）：五类 GitHub 只读接入、本地工作区核对与会话上下文

### 固定输入与 GitHub 核对

- 开工固定输入为上一轮已推送候选 `1ba2f8e7be08dd813adc81f76cd6ac229dfc543d`；仍使用 `.agents/worktrees/track-a-github-mcp-readonly/Libravion` 与分支 `dsh/track-a-github-mcp-readonly`。
- 只读核对 `ls-remote origin`：`main = 6a430f45b7171ed02cf0af7e71e48113d4ce8418`、任务分支 `= 1ba2f8e7be08dd813adc81f76cd6ac229dfc543d`，与固定输入一致；未动 main。
- 本轮实现候选 `65f10a07d5274e6a304b3cf3af1cd910a31285c2` 包含下面所有代码、测试与文档改动；提交前工作区无其他未提交源码。推送后 `ls-remote` 回读任务分支与该 SHA 一致，main 仍为 `6a430f45…`。

### GitHub MCP 只读：五类真实读取接入产品

`github_mcp_call` 的同一个调用前授权门仍依次核对：项目存在 → 请求项目等于宿主当前选择 → 已绑定仓库 → 只读开关开启 → 请求仓库一致；随后按工具校验参数与仓库参数并选择官方只读端点。写入工具、未知工具与越界参数均在 transport 前拒绝。

| 工具 | 官方只读端点 | 允许的参数（经规范化） | 产品返回 |
| --- | --- | --- | --- |
| `list_issues`（保留） | `/mcp/x/issues/readonly` | `owner`、`repo`、`state`（OPEN/CLOSED）、`perPage`（1–100）、`after` | `issues`、`totalCount` |
| `list_pull_requests`（新增） | `/mcp/x/pull_requests/readonly` | `owner`、`repo`、`state`（open/closed/all，默认 open）、`perPage`（1–100）；固定 fields 为 number/title/state/draft/user/updated_at | `pullRequests` |
| `list_branches`（新增） | `/mcp/x/repos/readonly` | `owner`、`repo`、`perPage`（1–100） | `branches`（name/sha/protected） |
| `list_commits`（新增） | `/mcp/x/repos/readonly` | `owner`、`repo`、`sha`（可选、受控分支/标签/提交引用）、`perPage`（1–100）；固定 fields 为 sha/html_url/commit | `commits`（sha/message/authorName/authoredAt） |
| `search_repositories`（新增，仓库信息） | `/mcp/x/repos/readonly` | 只允许 `owner`、`repo`；服务端 query 固定为 `repo:<owner>/<repo>`，`perPage=1`、`minimal_output=true` | `repositoryInfo`（fullName/description/defaultBranch/private/archived/updatedAt/openIssuesCount）；必须精确匹配绑定仓库 |

- `authorize_call` 产出带 `tool` 的 `AuthorizedCall`；live 传输按 `tool` 选择已核验端点并解析对应响应（兼容 `text` JSON 与 `structuredContent`）。仓库搜索无匹配时返回 `repository_not_found`；所有返回条目校验必要字段与数据格式。
- 项目页 `ProjectGithubMcpCard` 现在有五个按需按钮：**查看仓库信息 / 查看 Issue 列表 / 查看 Pull Request / 查看分支 / 查看提交**。只有开关开启且输入仍是已保存仓库时可用；每次只调用一个工具，不自动轮询，不写 GitHub。切换仓库/输入/开关或切换项目会清除已显示结果；前端校验 `source=github_mcp`、`live=true`、`repository` 与对应官方端点，异常响应不渲染。
- 仓库、Issue、PR、分支、提交五类均已用官方只读端点完成真实读取（见下方实网测试）。UI 默认只取首屏，不提供翻页按钮；API 仍接受上表参数，GitHub 权限、速率限制与分页边界照旧。
- `github_mcp_fixture_call` 保留上一轮的离线 list_issues 合成路径，本轮不扩展为 fixture 全工具集。token 仍仅由宿主内存中的 `gh auth token --hostname github.com` 读取，不进入前端、日志、SQLite 或仓库。

### 本地工作区能力审计（只补缺口）

审核现有 `project_folder.rs`、`project_folder_git.rs`、`ProjectFolderCard.tsx` 与 SQLite v8 迁移后确认：原生 Windows 文件夹选择器（`IFileOpenDialog` + `FOS_PICKFOLDERS`，仅主窗口、单实例选择器、`spawn_blocking`、取消保留原绑定）、本地目录规范化与本地磁盘限制、`project_folders` 按项目绑定并持久化、UI 异步代次与项目切换隔离、Git 直接 `.git` 元数据识别与远端脱敏均已实现，无需重写。

本轮补的验证缺口（`project_folder.rs` 的 4 个新测试）：

- `validated_folder` 接受现存目录的规范路径，拒绝普通文件与不存在路径；
- 绑定按项目隔离、可解除、未知项目拒绝，并验证关闭重开后仍存在且 schema 保持 v9；
- 在真实临时目录构造 `.git/HEAD`、loose ref 与 origin URL，验证读取到分支/完整 SHA，远端凭据与 query 被剥离；
- `.git` 为文件的 linked-worktree 布局仍明确返回 `unsupported_gitdir`，不越过现有安全边界解析 gitfile。

现有 UI 回归仍覆盖点击后才打开选择器、取消保留原绑定、解除绑定、拒绝错误项目返回、异步 A→B→A 不污染。没有新增原生文件选择器的自动化 GUI 证据；测试不修改系统 ACL。

### 会话 ↔ 项目 ↔ 工作目录：真实现状与恢复

| Agent | 统一会话 `workspaceMode` | 宿主实际使用的工作目录 | 项目归属/恢复 | 真实能力边界 |
| --- | --- | --- | --- | --- |
| Codex | `host-isolated-empty-runtime` | 启动目录固定为 `workspace-v1/runtime`，连接与发送前要求为空；纯文本准入 | `sessions.project` 在 SQLite；当前项目会话与选择随快照/`selection` 恢复 | 不以项目文件夹为 cwd，不授予文件访问；统一模型 `cwd=null`（后端未报告路径） |
| DeepSeek Harness | `host-managed-preview-workspace` | Native Preview 连接固定 `workspace-v1/native-preview/workspaces/dsh` | `preview.json` 中 SessionRecord 持久化 `project_id` 与 `cwd`；重启后记录仍在，连接/打开仍需人工 `resume`，不自动重发 | `newInProject` 只写入项目归属，不改变 cwd；WebView 不能指定 cwd |
| Antigravity | `host-managed-preview-workspace` | 固定 `workspace-v1/native-preview/workspaces/antigravity`，并沿用隔离 AGY home | 同上，`project_id`、`cwd` 随 Preview 记录持久化 | 同上；隔离、hooks 与 quota 门禁未改 |

- `unifiedSession.ts` 新增 `cwd: string | null` 与 `workspaceMode`。Preview 会话透传后端实际报告的 `cwd`（缺省为 null）；Codex 明确为 `host-isolated-empty-runtime` 且 `cwd=null`，不再把项目关联推测成工作目录。
- 新增项目页组件 `ProjectWorkspaceContextCard`（在 `Desktop.tsx` 的项目面板挂载，不改 `Alpha2App.tsx`、`alpha2.css`、`AgentBottomDock.tsx` 或 Asuka 范围）：按当前项目显示 Codex/DSH/AGY 的会话数、DSH/AGY 实际 Preview cwd，并说明三 Agent 都不会把项目文件夹当作执行目录，以及重启恢复/需人工 resume 的边界。
- 新增 SQLite 恢复测试：项目→会话映射与当前选择在关闭重开后保留，跨项目显式选择被外键守卫拒绝。既有 `native_preview::tests::project_preview_creation_records_exact_owner_without_changing_provider_workspace` 已证明 DSH Preview 的 `projectId`/cwd 在重启后保留且不因项目元数据改变 provider cwd；两个 Preview Agent 共用同一 SessionRecord 路径。
- **明确未实现**：任意项目目录作为 Agent cwd、项目文件夹授权或文件读写、自动 resume/自动重连后的重发、持久化“上次激活的 Preview 会话”选择。本轮确认的能力边界如实保留，不伪造。

### 本轮（续作）改动文件

- `apps/desktop/src-tauri/src/github_mcp.rs` / `main.rs`：五类只读工具授权、端点/参数门禁、传输分发与严格解析、回归测试。
- `apps/desktop/src/ProjectGithubMcpCard.tsx` / `test/project-github-mcp-card.test.mjs`：五类按需读取 UI、严格信封校验与测试。
- `apps/desktop/src-tauri/src/project_folder.rs`：目录校验、绑定持久化、Git 识别与 gitfile 边界测试（4 个）。
- `apps/desktop/src-tauri/src/store.rs`：项目-会话-选择重启恢复测试（1 个）。
- `apps/desktop/src/unifiedSession.ts`、`apps/desktop/src/ProjectWorkspaceContextCard.tsx`、`apps/desktop/src/Desktop.tsx`：工作目录模式、实际 cwd 透传、项目页上下文卡片与挂载。
- `apps/desktop/test/project-workspace-context.test.mjs`：项目范围过滤、实际 cwd、Codex 无 cwd、能力/恢复文案测试（3 个）。
- 本文、`HANDOFF.md`、`apps/desktop/src-tauri/README.md`、`docs/README.md` 同步。

## 验证结果（执行者复现，最新一轮）

- `npm run typecheck` — 通过。
- `npm test`（`node --test "test/*.test.mjs"`，`apps/desktop`）— **138 passed / 0 failed**（上一轮 133；新增 2 个 GitHub 卡片用例与 3 个工作区上下文/会话模型用例）。
- `npm run build` — 通过（1724 modules；`index-BWOHVGLf.js` 1,272.69 kB gzip 246.42 kB；CSS `index-D8SQIAno.css` 58.36 kB 未变；HTML 0.56 kB）。
- Rust `cargo test --locked` — **249 passed / 0 failed / 3 ignored**（共 252 个测试；新增 4 个 project_folder、1 个 store、3 个 github_mcp 通过用例与 1 个 ignored live）；上一轮为 241 passed / 2 ignored。
- Rust 可选实网集成测试：`cargo test --locked live_github_mcp -- --ignored --nocapture --test-threads=1` — **2 passed**（`list_issues` 与仓库/PR/分支/提交四类一次通过；使用本机 `gh` 登录，官方只读端点，仓库为 `waynewayne893/Libravion`；分支测试请求 `perPage=100` 核对 `main` 存在）。
- `node --test apps/desktop/src-tauri/tests/desktop.test.mjs` — **3 passed**；`python -B apps/desktop/src-tauri/tests/safety_sql.py` — 102 statements prepared，11 tests OK；`git diff --check` — 通过。
- 授权门回归仍使用带调用计数的 transport 闭包：未绑定、未启用、仓库不匹配、切项目、写工具、未知工具、新增工具越界参数均返回 `GateError` 且 transport 调用计数保持 0。解析测试覆盖五类 JSON 载荷、text 信封与 SSE/JSON-RPC 错误拒绝。
- 真实只读探测（Node 内存脚本 + Rust ignored 实网测试）覆盖仓库、Issue、PR、分支、提交五类读取；没有调用写工具。

### 本机验证环境说明

本机桌面目录下的 `B\VC` MSVC 工具链带 `Low Mandatory Level`，低完整性宿主中 `reqwest/native-tls` 的 schannel 也会因 `SEC_E_NO_CREDENTIALS` 无法做 TLS；因此本轮在非受限 Medium IL 宿主复核实网测试，把 MSVC bin 复制到临时目录并设置 `PATH/INCLUDE/LIB/CC/CXX` 与 `RUSTFLAGS='-C linker=<rustup>/.../rust-lld.exe'`。本轮新增源码触发依赖重编译后，MSVC 在 `-Z7` 下对长 C 编译命令行报 `D8050`（调试记录失败），故本地验证命令另设 `CARGO_PROFILE_DEV_DEBUG=0` 与 `-C debuginfo=0`；测试的 `TEMP/TMP` 指向工作区内已忽略的 `reports/track-a-github-mcp-readonly/tmp` 以避开默认临时目录的 SQLite `CannotOpen`。仓库构建配置与系统 ACL 均未改。标准 CI（windows-latest）仍是正式复现入口。

### 本地验证通过 / 真实接入状态

| 范围 | 状态 |
| --- | --- |
| SQLite v9 迁移/持久化、默认关闭、换仓库清零、跨项目隔离、当前项目核对 | **本地验证通过**（Rust） |
| 授权门前置拒绝（未绑定、未启用、仓库不匹配、切项目、写入/其他工具、参数越界） | **本地验证通过**（Rust：transport 调用数 0） |
| 官方 `list_issues` JSON-RPC 信封与只读端点常量 | **本地验证通过**（结构测试） |
| 官方远程 GitHub MCP `list_issues` 真实只读链路（`gh auth` 登录态，Rust `reqwest` transport） | **真实读取通过**（随本轮实网测试 2 passed 一并复核） |
| 真实仓库/PR/分支/提交读取 | **真实读取通过**（官方只读端点，Rust ignored 实网 2 passed；UI 五类按钮已接入） |
| 项目页绑定/开启/关闭/实时五类读取/错误提示/项目切换隔离 | **本地验证通过**（Node 组件测试 6 个 + Rust 解析/门禁） |
| 写入工具、跨项目共享、自动派工、OAuth 引导/应用专属凭据存储 | **未实现/不开放**（写入在门禁被拒） |
| 本地工作区：目录校验/按项目绑定持久化/Git 直接 `.git` 识别与凭据脱敏 | **既有实现已审计 + 本轮补 4 个 Rust 测试通过**；gitfile/worktree 仍明确不支持 |
| 会话↔项目↔cwd：真实 cwd 透传、项目页上下文卡片、Codex/DSH/AGY 能力边界、重启记录恢复 | **本地验证通过**；不把项目文件夹当作 Agent cwd，不自动 resume |
| 独立复核 / 人工验收 | **pending**（不自宣告） |

## 给复核者的重点

1. 先读 `github_mcp.rs::authorize_call` 的检查顺序，确认所有拒绝都发生在 transport 之前，尤其 `arguments.owner/repo` 与 `selection.project` 栅栏；界面禁用不是最后防线。`github_mcp_call` 现在先授权再异步网络读取。
2. 检查 token 隔离：`github_cli_token()` 的返回值只在 `live_tool_result_payload` 的请求头中使用；错误路径不包含 token，数据库/前端/仓库无凭据字段。不要运行会产生凭据日志的命令。
3. 复查 `github_mcp.rs` 的 MCP 协议步骤（initialize id=1 → notifications/initialized → tools/call id=2）、SSE/JSON 解析与 HTTP 状态处理；live 测试需要 `gh auth` 与网络，标为 ignored，不应在无授权环境运行。
4. 复查 v9 迁移只新增表；确认 v8→v9 后绑定为空且默认关闭；复核既有 schema 版本断言更新。
5. UI 改动仅限项目页的 `ProjectGithubMcpCard` 与新增 `ProjectWorkspaceContextCard`（以及 `Desktop.tsx` 挂载），未触碰 Astra/Asuka 范围；ZCode 的 `alpha2.css`/`Alpha2App.tsx` 修改未合并进本分支，本轮未改 `alpha2.css`。
6. 检查五类工具的授权参数白名单与端点映射：`list_pull_requests` 只允许 owner/repo/state/perPage；`list_branches` 只允许 owner/repo/perPage；`list_commits` 的 sha 经受控引用检查；`search_repositories` 只接收 owner/repo 并构造固定 query，解析端仍要求精确 full_name 匹配。不要只依赖按钮禁用。
7. 检查 UI 对信封的校验：`source/live/repository/endpoint` 必须与当前绑定和工具一致；错误或 malformed 结果不保留旧列表；切项目/仓库/开关/输入清空结果。
8. 复核新增 `ProjectWorkspaceContextCard` 与 `unifiedSession.cwd/workspaceMode`：Codex 必须保持隔离空运行目录与 `cwd=null`，DSH/AGY 只显示宿主实际报告 cwd；不要把项目文件夹、`newInProject` 元数据或项目页卡片当作工作目录授权/切换。
9. 复查 `project_folder.rs` 新增测试与既有 `.git` 文件限制；本轮未声称完成原生选择器 GUI 自动化或任意目录授权。
10. 产品层下一步：仅在不扩大权限边界的前提下补全工作区/会话 UI 与人工验收；不要把本轮真实只读或执行者测试当作独立复核、人工验收或 Production Admission。
