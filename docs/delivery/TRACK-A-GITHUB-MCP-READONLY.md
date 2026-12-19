# TRACK A · 项目级 GitHub MCP 只读入口

状态：**READY FOR INDEPENDENT REVIEW — 真实只读接入已接通，后续工作区/会话能力继续**。以下为执行者自述，不是独立复核，也不是人工验收。`review=pending`，`acceptance=pending`。

## 固定身份

- 仓库：`waynewayne893/Libravion`。
- 实际输入基线：`276850f474d61ec1c2fefadad5260d5586a37f04`（`dot/alpha2-dual-acp-validation` 的 tip，即 Track A 已复测基线）。
- 只读核对 GitHub `main` HEAD：`6a430f45b7171ed02cf0af7e71e48113d4ce8418`。基线与 main 已分叉；本任务以 276850f4 为起点，不回合并 main、不改 main。
- 任务分支：`dsh/track-a-github-mcp-readonly`；独立 worktree：`.agents/worktrees/track-a-github-mcp-readonly/Libravion`（位于桌面 Libravion 主研发目录内）。
- 已推送的初版候选：`518d68d717b25a14e092598c5d1d2d832fd6b84e`（本地验证切片）。真实只读接入提交后的最新候选 SHA 以分支 HEAD / 执行回执为准；未合并 main，未创建 PR 或 Issue。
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
2. **项目页入口**：`ProjectGithubMcpCard.tsx` 位于项目页。手动保存 `owner/repo`（也接受 github.com 地址并规范化），再手动开启只读；输入与已保存仓库不一致时旧开关不可用。开关打开且输入与已保存仓库一致时，「查看 Issue 列表」才可用。实时结果标为「GitHub MCP · 实时只读」，离线 fixture 则标为「本地样例 · 非实时」。关闭开关、修改输入或切换项目会清除已显示列表。
3. **调用前授权门**：`github_mcp.rs::authorize_call` 在 transport 之前依次核对：项目存在 → 请求项目等于宿主当前选择的项目（`selection.project`）→ 项目已绑定 → 请求仓库等于绑定仓库 → 已开启只读 → 工具严格为 `list_issues` → arguments 只含白名单参数且 `owner`/`repo` 等于绑定仓库。写入工具、其他工具、未绑定、未启用、切换项目、仓库不匹配与参数越界均在 transport 之前拒绝；回归测试断言 transport 调用计数为 0。
4. **真实只读 transport**：`call_live_list_issues_authorized` 按官方 Streamable HTTP 顺序发送 `initialize → notifications/initialized → tools/call(list_issues)`，处理 `text/event-stream` 的 `data:` JSON-RPC 消息或 `application/json`，校验 JSON-RPC id/error 与工具 `isError`，返回 `source="github_mcp"`、`live=true`。使用 `reqwest 0.13.5`（blocking + json + native-tls，新增 18 个 Cargo.lock 传递依赖；免费开源）。`github_mcp_call` 现在先过授权门，释放数据库锁后再在 `spawn_blocking` 中进行网络读取；`github_mcp_fixture_call` 仍保留用于离线测试。
5. **离线 fixture**：`local_fixture` 仍是同一授权门后的合成数据路径（`source="local_fixture"`、`live=false`），仅用于离线回归与失败安全测试。
6. **凭据隔离**：token 仅存在单次读取的临时 String 中，不进入错误文本、日志、数据库、前端状态或仓库；错误仅返回通用网络/HTTP/登录提示。

### 改动文件（本轮追加）

- `apps/desktop/src-tauri/Cargo.toml` / `Cargo.lock`：新增 `reqwest`（blocking/json/native-tls）及锁文件依赖。
- `apps/desktop/src-tauri/src/github_mcp.rs`：真实 MCP HTTP transport、SSE/JSON 解析、`gh auth token` 读取、live 结果字段、SSE/RPC 单测、可选 live 集成测试；既有门禁与 fixture 保留。
- `apps/desktop/src-tauri/src/main.rs`：`github_mcp_call` 改为门禁后真实读取；新增 `github_mcp_fixture_call`。
- `apps/desktop/src/ProjectGithubMcpCard.tsx`、`apps/desktop/test/project-github-mcp-card.test.mjs`：切换到真实只读 URL 入口与实时结果徽标，保留 source 校验。
- `apps/desktop/src-tauri/README.md`、`HANDOFF.md`、`docs/README.md`：更新为真实只读状态。

### IPC 小抄

- `read_project_github_mcp { projectId }` → 绑定或 null。
- `set_project_github_repository { projectId, repository }` → 规范化为小写 `owner/repo`；首次/换仓库返回 `readOnlyEnabled=false`。
- `set_project_github_mcp_enabled { projectId, repository, enabled }` → 仅作用于该项目；仓库必须是已保存仓库。
- `github_mcp_call { request }` → 过授权门后真实读取官方 GitHub MCP 的 `list_issues`；返回 `source="github_mcp"`。
- `github_mcp_fixture_call { request }` → 同样过授权门，仅返回本地合成样例（离线）。

## 验证结果（执行者复现）

- `tsc --noEmit`（`apps/desktop`）— 通过。
- `node --test "test/*.test.mjs"`（`apps/desktop`）— **133 passed / 0 failed**（新增 4 个 GitHub MCP 用例；基线 129）。
- Vite production build — 通过（1723 modules；`index-BhH6sU_2.js` 1,255.37 kB gzip 243.50 kB；`index-D8SQIAno.css` 58.36 kB；HTML 0.56 kB）。
- Rust `cargo test --locked` — **241 passed / 0 failed / 2 ignored**（本模块 `github_mcp` 11 passed + 1 ignored；ignored 为既有 ASAR 探测与新增需要本机 gh 登录/网络的 live 测试）。
- Rust 可选实网集成测试：`cargo test --locked github_mcp::tests::live_github_mcp_list_issues_reads_bound_repository -- --ignored --nocapture` — **1 passed**（真实官方端点，读取 `waynewayne893/Libravion` Issue）。
- `node --test apps/desktop/src-tauri/tests/desktop.test.mjs` — **3 passed**；`python -B apps/desktop/src-tauri/tests/safety_sql.py` — 102 statements prepared，11 tests OK；`git diff --check` — 通过。
- 授权门回归仍使用带调用计数的 transport 闭包：未绑定、未启用、仓库不匹配、切项目、写工具等均返回 `GateError` 且 transport 调用计数保持 0。SSE/JSON/RPC 解析测试覆盖 `initialize` 响应与 JSON-RPC error 拒绝。
- 真实只读探测（Node 内存脚本，除脱敏汇总外不输出）覆盖仓库、Issue、PR、分支、提交五类读取，见上；没有调用写工具。

### 本机验证环境说明

本机桌面目录下的 `B\VC` MSVC 工具链带 `Low Mandatory Level`，直接 `cargo test` 用 `link.exe`/`cl.exe` 会报 `LNK1104`/`C1083`（既有环境问题，非本改动）。本次把 MSVC bin 复制到临时目录（Medium IL），以 `RUSTFLAGS='-C linker=<rustup>/.../rust-lld.exe'` 并设置对应 `CC/CXX/INCLUDE/LIB/PATH` 后运行真实 `cargo test --locked`；仓库构建配置与系统 ACL 未改动。标准 CI（windows-latest）仍是正式复现入口。

### 本地验证通过 / 真实接入状态

| 范围 | 状态 |
| --- | --- |
| SQLite v9 迁移/持久化、默认关闭、换仓库清零、跨项目隔离、当前项目核对 | **本地验证通过**（Rust） |
| 授权门前置拒绝（未绑定、未启用、仓库不匹配、切项目、写入/其他工具、参数越界） | **本地验证通过**（Rust：transport 调用数 0） |
| 官方 `list_issues` JSON-RPC 信封与只读端点常量 | **本地验证通过**（结构测试） |
| 官方远程 GitHub MCP `list_issues` 真实只读链路（`gh auth` 登录态，Rust `reqwest` transport） | **真实读取通过**（Rust ignored 实网测试 1 passed） |
| 真实仓库/PR/分支/提交读取（`/mcp/x/all/readonly` 官方只读工具） | **真实读取通过**（脱敏探测；产品 UI 尚未全部接入） |
| 项目页绑定/开启/关闭/实时 Issue 列表/错误提示/项目切换隔离 | **本地验证通过**（Node 组件测试） |
| 写入工具、跨项目共享、自动派工、OAuth 引导/应用专属凭据存储 | **未实现/不开放**（写入在门禁被拒） |
| 后续：本地工作区选择完善、会话/工作目录关联与恢复、三 Agent 工作区能力差异 | **继续推进中** |
| 独立复核 / 人工验收 | **pending**（不自宣告） |

## 给复核者的重点

1. 先读 `github_mcp.rs::authorize_call` 的检查顺序，确认所有拒绝都发生在 transport 之前，尤其 `arguments.owner/repo` 与 `selection.project` 栅栏；界面禁用不是最后防线。`github_mcp_call` 现在先授权再异步网络读取。
2. 检查 token 隔离：`github_cli_token()` 的返回值只在 `call_live_list_issues_authorized` 的请求头中使用；错误路径不包含 token，数据库/前端/仓库无凭据字段。不要运行会产生凭据日志的命令。
3. 复查 `github_mcp.rs` 的 MCP 协议步骤（initialize id=1 → notifications/initialized → tools/call id=2）、SSE/JSON 解析与 HTTP 状态处理；live 测试需要 `gh auth` 与网络，标为 ignored，不应在无授权环境运行。
4. 复查 v9 迁移只新增表；确认 v8→v9 后绑定为空且默认关闭；复核既有 schema 版本断言更新。
5. UI 只新增项目页卡片与 live 徽标，未触碰 Astra/Asuka 范围；ZCode 的 `alpha2.css`/`Alpha2App.tsx` 修改未合并进本分支，本轮未改 `alpha2.css`。
6. 产品层下一步仍是本地工作区选择、会话↔项目/工作目录关联、重启恢复及三 Agent 工作区能力差异；不要把本轮真实只读验证当作这些能力的验收。