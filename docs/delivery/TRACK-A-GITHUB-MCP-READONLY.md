# TRACK A · 项目级 GitHub MCP 只读入口（本地验证切片）

状态：**READY FOR INDEPENDENT REVIEW**。以下为执行者自述；不是独立复核，也不是人工验收。
`review=pending`，`acceptance=pending`。分支与候选 SHA 见执行回执；未合并 main、未推送。

## 固定身份

- 仓库：`waynewayne893/Libravion`。
- 实际输入基线：`276850f474d61ec1c2fefadad5260d5586a37f04`（`dot/alpha2-dual-acp-validation` 的 tip，即 Track A 已复测基线）。
- 只读核对 GitHub `main` HEAD：`6a430f45b7171ed02cf0af7e71e48113d4ce8418`。基线与 main 已分叉；本任务以 276850f4 为起点，不回合并 main、不改 main。
- 任务分支：`dsh/track-a-github-mcp-readonly`；独立 worktree：`.agents/worktrees/track-a-github-mcp-readonly/Libravion`。
- 授权范围：R1/R2，本地代码、测试与提交。未推送、未创建 PR 或 Issue、未读取或修改现有凭据、未启动真实 GitHub MCP 会话、未新增依赖。
- 范围外：不触碰 Astra 的 DSH 发送、结果核对、停止与并行逻辑；不触碰 Asuka 的底栏或文件输入；不做通用插件市场、跨项目共享、写入或自动派工。

## 官方接口与鉴权边界（2026-12-19 核对）

- 官方服务端：[`github/github-mcp-server`](https://github.com/github/github-mcp-server)，核对时 `main` = `d1b59730fbb38f0cc81be3f811afe882b23e8e55`。
- 官方远程只读 Issues 工具集：`https://api.githubcopilot.com/mcp/x/issues/readonly`；传输为 MCP Streamable HTTP，JSON-RPC 2.0 `tools/call`。
- 首版唯一允许工具：`list_issues`（`issues` toolset，官方源码 `ReadOnlyHint: true`）；必填 `owner`/`repo`，可选 `state`（`OPEN`/`CLOSED`）、`perPage`（1–100）、`after` 游标；请求显式带 `fields: [number,title,state,user,labels,updated_at]` 以限制返回字段。依据：[`docs/remote-server.md`](https://github.com/github/github-mcp-server/blob/d1b59730fbb38f0cc81be3f811afe882b23e8e55/docs/remote-server.md) 与 [`pkg/github/issues.go`](https://github.com/github/github-mcp-server/blob/d1b59730fbb38f0cc81be3f811afe882b23e8e55/pkg/github/issues.go)。
- 官方服务端只读/工具边界：`/readonly` 路径，或 `X-MCP-Readonly: true`、`X-MCP-Toolsets: issues`、`X-MCP-Tools: list_issues` 头部。这些是服务端工具暴露控制，不能替代本地授权检查，也不能替代 token 权限。
- 鉴权边界：官方远程 server 需要 OAuth 或 PAT（`Authorization: Bearer ...`）；实际可访问范围仍由 token 的 GitHub 权限模型与组织策略决定（应使用最小权限、仅覆盖所选仓库所需 Issues 读取的凭据）。仓库绑定与本地只读开关都不是 GitHub 授权。
- **真实接入停止点（待验）**：尚缺 Human 对实际认证方式的明确授权、OAuth App 注册与回调（或受控 PAT 的凭据存储方案）、HTTP/SSE transport 与 MCP `initialize` 握手、网络出站与真实 `list_issues` 验证。本切片**没有实现或调用这些路径**，也没有读取、复制或修改现有凭据。

## 本地闭环（已实现）

1. **项目级存储（SQLite v9）**：`github_mcp_v9.sql` 新增 `project_github_mcp(project_id PRIMARY KEY, repository, read_only_enabled DEFAULT 0, updated_at_ms)`。每个项目独立；新绑定默认关闭；更换仓库会把该项目的 `read_only_enabled` 归零；保存同一仓库不会清除已手动开启的状态。迁移入口在 `store.rs`。
2. **项目页入口**：`ProjectGithubMcpCard.tsx` 位于项目页（`Desktop.tsx`），在「本地文件夹」卡之后。手动输入/保存 `owner/repo`（也接受 github.com 地址并规范化），再手动点击「开启只读」；未保存新仓库时旧开关不可用，避免拿旧仓库的勾选状态覆盖新输入。只有已开启且输入与已保存仓库一致时，「查看 Issue 列表（本地样例）」才可点击。关闭开关、修改输入或切换项目会清除本地列表。
3. **调用前授权门**：`github_mcp.rs::authorize_call` 在 transport **之前**依次核对：项目存在 → 请求项目等于宿主当前选择的项目（`selection.project`）→ 项目有仓库绑定 → 请求仓库等于绑定仓库 → 已手动开启只读 → 工具严格等于 `list_issues` → arguments 为对象且仅含 `owner`/`repo`/`state`/`perPage`/`after` → arguments 的 `owner`、`repo` 等于绑定仓库。无绑定、未启用、切换项目、仓库不匹配、写工具、其他只读工具和越界参数都返回错误且不调用 transport。
4. **官方调用信封**：通过授权后才构造 `{"jsonrpc":"2.0","id":"libravion-issue-list","method":"tools/call","params":{"name":"list_issues","arguments":{"owner":...,"repo":...,"perPage":10,"fields":[...]}}}`，目标常量为官方 `issues/readonly` 端点。`state` 可选（规范化为 `OPEN`/`CLOSED`），`after` 透传受长度限制。
5. **本地 transport**：当前唯一实现是 `local_fixture`（`call_local_fixture_list_issues`）：返回 MCP `result.content`（text）与 `structuredContent` 的合成 `issues/totalCount/pageInfo`，响应显式标注 `source=local_fixture`、`live=false` 与中文提示「本地合成样例，不是 GitHub 实时数据；未连接 GitHub，也未读取任何凭据」。未实现 HTTP 请求、OAuth/PAT 或真实会话。

### 改动文件

- 新增：`apps/desktop/src-tauri/src/github_mcp.rs`（门禁、仓库规范化、v9 存取、`list_issues` 信封、fixture 解析、10 个 Rust 回归）；`apps/desktop/src-tauri/src/github_mcp_v9.sql`；`apps/desktop/src/ProjectGithubMcpCard.tsx`；`apps/desktop/test/project-github-mcp-card.test.mjs`。
- 变更：`apps/desktop/src-tauri/src/store.rs`（v9 迁移与版本上限）；`apps/desktop/src-tauri/src/main.rs`（4 个 IPC 命令及注册）；`apps/desktop/src/Desktop.tsx`（挂载项目页卡片）；`apps/desktop/src/alpha2.css`（卡片/列表样式）；`apps/desktop/src-tauri/README.md`、`HANDOFF.md`（范围与边界）；既有 3 处 schema 版本断言 `8 → 9`（`agent_adapter/governance_tests.rs`、`continuity/tests.rs`）。

### IPC 小抄

- `read_project_github_mcp { projectId }` → 绑定或 null。
- `set_project_github_repository { projectId, repository }` → 规范化为小写 `owner/repo`；首次/换仓库返回 `readOnlyEnabled=false`。
- `set_project_github_mcp_enabled { projectId, repository, enabled }` → 仅作用于该项目；仓库必须是已保存仓库。
- `github_mcp_call { request: { projectId, repository, tool, arguments } }` → 过授权门后返回本地合成 Issue 列表；当前只认 `tool="list_issues"`。

## 本地验证结果（执行者复现）

- `../../node_modules/.bin/tsc.cmd --noEmit`（`apps/desktop`）— 通过。
- `node --test "test/*.test.mjs"`（`apps/desktop`）— **133 passed / 0 failed**；基线 129 项，新增 4 个用例，覆盖：手动绑定默认关闭、显式开启、本地列表按需加载与关闭清空；编辑/更换仓库使旧开关失效；切换项目时旧请求晚到不污染新项目；授权门拒绝在 UI 中如实显示。
- Vite production build（`node --require ./scripts/viteWindowsGuard.cjs ../../node_modules/vite/bin/vite.js build --configLoader native`）— 通过（1723 modules；`index-DBFsWWcg.js` 1,255.03 kB gzip 243.39 kB；`index-D8SQIAno.css` 58.36 kB；HTML 0.56 kB）。
- Rust `cargo test --locked` — **240 passed / 0 failed / 1 ignored**（其中本模块 `github_mcp` 10 项：规范化、未绑定/未知项目、默认关闭与开启/关闭、仓库不匹配、跨项目/换仓库/选择项栅栏、写入与非白名单工具、非法参数、官方信封、本地 fixture 非实时与 state 过滤、v8→v9 迁移/持久化）。ignored 为既有本机 ASAR 探测项。
- `node --test apps/desktop/src-tauri/tests/desktop.test.mjs` — **3 passed / 0 failed**；`python -B apps/desktop/src-tauri/tests/safety_sql.py` — 102 statements prepared，11 tests OK；`git diff --check` — 通过。
- 授权门回归使用带调用计数的 transport 闭包：未绑定、未启用、仓库不匹配、切项目、写工具等均返回 `GateError` 且 **transport 调用计数保持 0**。

### 本机验证环境说明

本机桌面目录下的 `B\VC` MSVC 工具链带 `Low Mandatory Level`，`cargo test` 直接用 `link.exe`/`cl.exe` 会报 `LNK1104`/`C1083`（既有环境问题，非本改动）。本次把 MSVC bin 复制到临时目录（Medium IL），以 `RUSTFLAGS='-C linker=<rustup>/.../rust-lld.exe'` 并设置对应 `CC/CXX/INCLUDE/LIB/PATH` 后运行真实 `cargo test --locked`；仓库构建配置与系统 ACL 未改动。标准 CI（windows-latest）仍是正式复现入口。

### 本地验证通过 vs 真实接入待验

| 范围 | 状态 |
| --- | --- |
| SQLite v9 迁移/持久化、默认关闭、换仓库清零、跨项目隔离、当前项目核对 | **本地验证通过**（Rust） |
| 授权门前置拒绝（未绑定、未启用、仓库不匹配、切项目、写入/其他工具、参数越界） | **本地验证通过**（Rust：transport 调用数 0） |
| 官方 `list_issues` JSON-RPC `tools/call` 信封与只读端点常量 | **本地验证通过**（结构测试；未联网，未验证远程兼容性） |
| 项目页绑定/开启/关闭/本地样例 Issue 列表/错误提示/项目切换隔离 | **本地验证通过**（Node 组件测试） |
| OAuth/PAT 授权、凭据存储、HTTP/SSE MCP 会话握手、GitHub 真实 Issue 数据、token 权限/仓库范围、限流 | **真实接入待验，未实现** |
| 独立复核 / 人工验收 | **pending**（不自宣告） |

## 给复核者的重点

1. 先读 `github_mcp.rs::authorize_call` 的检查顺序，确认所有拒绝都发生在 `with_authorized_call` 调用 transport 之前，尤其 `arguments.owner/repo` 与 `selection.project` 栅栏；界面禁用不是最后防线。
2. 复查 v9 迁移只新增表、不改既有表；确认测试从 v8 工作区升级后 `project_github_mcp` 为空且新绑定默认关闭；复核既有 schema 版本断言更新是否完整。
3. UI 仅新增项目页卡片，未改 DSH 发送/核对/停止/并行、底栏或文件输入；`Desktop.tsx` 仅新增 import 与一行组件。
4. 真实接入前需 Human 明确授权认证方式与凭据边界，并另行实现/验证 transport；不要用现有 GitHub CLI/环境凭据代替授权。

