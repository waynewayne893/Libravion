# MVP-1B 定向收敛 · 脱敏验收证据与独立复核入口（#23）

状态：**READY FOR INDEPENDENT REVIEW** — execution 自述 succeeded，`review=pending`，`acceptance=pending`。
本文件只是执行者自述；不构成独立复核或最终验收。

## 固定身份

- Task：`waynewayne893/Libravion#23`，`LIBRAVION-MVP-1B-TRIPLE-AGENT-CONNECTION-001`（单 Agent，attempt 1）。
- 固定输入：`0805dd82c2586378583bdd385b42045a8762b045`（上一轮持久连接候选）。
- 前一轮候选：`8c85a2985c247d98e9baabed0c03c74773d1689c`（tree `1619a4e9d58e0e4d6080f23c491d14968ca786f8`，已独立验收 REQUEST CHANGES）。
- **本轮小修候选**：`da2089165bb6e5cd0185a9cf14b586651b81db65`；tree `ba757b23c46004d59c7cf43d964d311cbb6ce835`（在 `b251a8b4` 之上，单分支小提交）。
- 分支：`dsh/mvp-triple-agent-connection-001`。本轮证据/HANDOFF 回填是候选后的 docs 提交；**最终 HEAD 以 GitHub 分支 ref 与 Issue #23 最终交付评论为准**。
- 授权：定向修复、本地测试、构建、小提交、非强制推送、Issue #23 回填。未合并 main、未重写历史、未启动其他 Agent、未启用真实账户推理、未新增付费资源、未改 M4/M5。

## 独立验收 REQUEST CHANGES · 本轮只修两项

### 1) 无 Provider 模式下 AGY「读取只读额度」的后端门禁

- `native_preview::Host::read_quota`：当 `agent == Antigravity` 且 `self.is_no_provider_mode()` 时，
  在访问 CLI 路径、`workspace(agent)` / `create_dir_all`、`Command::new/spawn` **之前**直接返回
  「无 Provider GUI 测试模式已禁用 AGY 只读额度查询（LIBRAVION_GUI_NO_PROVIDER=1）；未创建工作目录、未启动 CLI」。
  不创建 workspace 目录、不写入 quota、不启动 `agy usage --json`。正常模式路径不变（只增加一个 spawn 前计数）。
- `provider_stats.rs` 增加 `agyUsage` 计数（`start_counts().agyUsage` / 快照 `providerStarts.agyUsage`），
  仅在正常模式真正准备 spawn `agy usage --json` 之前递增。
- 前端 `NativePreview`：`snapshot.noProviderMode === true` 时禁用「读取只读额度」按钮，并显示
  「无 Provider GUI 测试模式：已禁用只读额度查询；后端在创建工作目录或启动 AGY usage CLI 前拒绝」。
  连接/额度按钮加稳定 `aria-label` 与 `id`（见下）。
- 合成回归（**不再仅凭 providerStarts=0**）：
  - `no_provider_quota_gate_rejects_agy_before_workspace_or_cli`：断言 quota 返回错误、`workspaces/antigravity`
    目录不存在（创建工作目录之前）、`agyUsage` 计数（启动入口）未变、quota 状态仍 `notRead`、DSH 本地静态 quota 行为不变。
  - `no_provider_env_switch_proves_zero_provider_starts_in_a_fresh_process`（真实子进程环境变量）：扩展断言
    AGY quota 被拒、workspace 不存在、`providerStarts.agyUsage == 0`。
  - Node `native-preview.test.mjs` no-provider UI：断言 AGY quota 按钮 `disabled === true`、说明原因、
    `quota` 请求调用 0 次；同时断言连接按钮 aria-label/id 稳定且禁用。

### 2) `apps/desktop/scripts/no-provider-gui-smoke.ps1`

- 新增稳定标识：连接按钮 `id=preview-connect-<agent>` + `aria-label="连接 <state.label>"`
  （可见文案在 connecting/lastError 时会变「正在连接…/重新连接…」，脚本不再用它定位）；
  额度按钮 `id=preview-quota-<agent>` + `aria-label="读取 <state.label> 只读额度"`。
- 脚本 `Find-StableButton` 先按 UIA **AutomationId**（来自 id）找，再按固定 aria-label 找；均只接受带 Invoke 模式的按钮。
  并继续断言 DSH/AGY 连接按钮禁用、AGY 额度按钮禁用及原因文案存在。
- **PASS 严格条件**：所有 UI/状态/进程断言通过后，先要求窗口尚未退出、`CloseMainWindow()` 成功、
  `WaitForExit` 成功、`ExitCode === 0`，才打印 `NO-PROVIDER GUI SMOKE PASS`；`finally` 只做清理且不打印 PASS。
  另把应用 stdout/stderr 重定向到 `gui-smoke-app-stderr.txt` / `gui-smoke-app-stdout.txt` 便于记录阻断。
- 未放宽任何既有断言（Provider-like 进程增量 0、启动次数 0/0/0、无 Preview/dsh-live state 等保留）。

## 前轮已评审 MVP-1B 内容（保留）

1. `Host::close` 覆盖 `connecting`：connecting 非空时 close=false（主窗口 prevent_close）；连接落定后再次 close 回收并 `stop_job`；
   成功置 `closed` 闩锁；`autoStart/connect/status` 重连、已排队/迟到连接全部被拒；`closed` 后不触发自动重连。
2. `LIBRAVION_GUI_NO_PROVIDER=1` 统一禁止 Codex/DSH/AGY 自动初始化并拒绝对应启动；
   `gui_test_mode` 命令、`provider_stats` 计数、UI 横幅/按钮禁用；旧 `LIBRAVION_NATIVE_PREVIEW_AUTOSTART=0` 仅兼容。
3. AGY 官方隔离未实机证明 → `agy_isolation_proven()` 默认 false，AGY 默认独立阻断（仅影响 AGY）；
   增加 workspace/祖先 `.agents/hooks.json` 审计；未改全局 hooks、未复制凭据、未设 proven。
4. 干净可复现构建：node_modules 与基线哈希一致；仓库内 `scripts/viteTsTransform.mjs` + `scripts/viteWindowsGuard.cjs`；
   `vite.config.ts` `esbuild:false` / `keepProcessEnv` / `minify:false`；`npm run build` 在干净 node_modules 下通过。
5. 启动即退出、连接中退出、异常重连、UNKNOWN、手动断开、重复挂载等回归均保留。

## 测试结果（执行者自述；日志在本地、不入 Git）

| 项目 | 结果 | 备注 |
| --- | --- | --- |
| Rust `cargo test --release --locked --offline -- --test-threads=1` | **207 passed / 0 failed / 1 ignored** | ignored = 既有本机 ASAR 只读探测；NativePreview 22 项、provider_stats 1 项 |
| Node（21 个 `*.test.mjs`，含 src-tauri/tests/desktop.test.mjs） | **97/97 pass** | 沙箱中 `node --test` runner 不能 spawn，逐文件 `node <file>`；node_modules 原样；native-preview 7 项断言已加强 |
| SQL `python -B apps/desktop/src-tauri/tests/safety_sql.py` | **102 statements prepared / OK** | 未改 SQL |
| TypeScript `tsc --noEmit -p apps/desktop/tsconfig.json` | 通过 | |
| 标准构建 `npm run build`（干净 node_modules） | 通过 | Vite 7.3.8，1707 modules；JS 1,144,739 B（gzip 218.81 kB，未压缩），CSS 30,497 B，SVG 956 B，HTML 558 B |
| Windows Release `cargo build --release --locked --offline` | 通过（无 warning） | 候选 EXE 见下 |

### 关键新增/保留回归（本轮相关）

- 本轮新增/加强：`no_provider_quota_gate_rejects_agy_before_workspace_or_cli`、环境子进程测试的 AGY quota 断言、
  Node no-provider UI 的 quota 禁用/0 调用/稳定 aria-label 断言。
- 前轮既有：启动即退出、连接中退出（slow-init）、异常重连、UNKNOWN、手动断开、StrictMode 重复挂载、boot 前卸载、
  零启动、AGY unproven 独立阻断、workspace/祖先 hooks 阻断。

## 产物哈希（SHA-256）

- 候选 EXE：`Libravion.exe`，**13,811,712 bytes**，
  `31CC5F79BF1FC1D9DF5D907B9FFF81D5ACAEEA2D4B9A6B81D019E91000E795FE`。
  （本地路径：`reports/mvp-1b-acceptance-followup-001/Libravion.exe`，`reports/` 不入 Git。）
- 标准构建 dist：
  - `index-DyMKfV6v.js` 1,144,739 B，`41f1c4d61feaf5657b4e4841c6b961f5aa7bd70333b8c62d934b8415f0c8d333`
  - `index-Br6Z0Zhf.css` `06d7d9cb32f5e756b104baa62f24bc442fc655440fba28ba9d7bb24a75723101`
  - `index.html` `de5858ab4e199cc2dc30c991e56c6f7c61b64985d2d95906f18bfac6ba470b2b`
  - `libravion-mark-dark-Fo34u6vZ.svg` `7f63ab2bdb83c9de57c7d4dede59666d67e4f7d1d27008a5d3b7a476d2ab189f`
- 本地日志（不入 Git）SHA-256：
  rust-full `2f0caf58372eada254220193c85d342e23570425a1eba3b643df4e703f0f939f`；
  node-all `15362c5194180ed3b103fd76aafabe04ff4814114c864f0b61673c0053b52da7`；
  sql `a683db533b4b5442fff8b03f77715616c258aae0ef292f167e4ef0f7fc788851`；
  build `735fe5c8d3c5c22a3092e914626dbc07990ced0de678143330ae21763e3ac924`；
  release `6ac75868d36885ba3c0adbe6c35e501bfac5fa6000cf34004445a11722d3606e`；
  tsc = 空日志 `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`。
  完整日志在本地 `reports/mvp-1b-acceptance-followup-001/`；Issue 评论不复制完整日志。
- 无真实账户数据、无凭据、无原始 prompt/回复进入本文件或 GitHub。

## 已知限制 / 未验证

- **GUI BLOCKED（不报 PASS）**：按授权只跑一次无 Provider GUI 冒烟。沙箱中窗口能创建
  （`Window: Libravion responding=True`），随后等待 UI 文案时应用退出；`gui-smoke-app-stderr.txt` 显示：
  `Failed to setup app: ... failed to create webview: WebView2 error: WindowsError(Error { code: HRESULT(0x8000FFFF) ... })`。
  应用 panic 日志说明是 WebView2 创建失败；PowerShell 等待消息的 exit code 字段为空（Start-Process 重定向时），
  不是 PASS。未再重试。桌面权限升级审批在本轮未尝试（前轮审批超时）。当前桌面不可用 → **GUI BLOCKED**。
- 未启动真实 DSH / AGY / Codex 进程、未使用真实账户、未发真实 prompt、未做真实 ACP / AGY 在线验证；
  **未调用真实额度查询**（正常模式既有路径未触发）。
- AGY `--gemini-dir` 隔离是否在实机阻止全局 hooks 仍未证明 → 默认独立阻断；不要设置
  `LIBRAVION_AGY_ISOLATION_PROVEN=1`。未改用户 hooks，未复制凭据。
- 未证明 OS 沙箱 / 严格 Medium IL，无完整进程树停止证明；`effectiveIsolationProven=false`、
  `providerExecutionStopConfirmed=false`。
- 生产准入 `APPROVED_MANIFEST_SHA256=None`，Engineering Admission / Live 仍 BLOCKED。
- 标准构建 JS 未压缩（1.14 MB）；Node 结果来自逐文件 `node <file>`（沙箱限制），不是聚合 runner。

## main vs 候选：只读核对（未合并、未重写历史）

- 实测 `origin/main` = `6a430f45b7171ed02cf0af7e71e48113d4ce8418`；merge-base = `c204d52f457cfc73dd2395f5c820ae81cd96f84c`。
- 前轮候选 `b251a8b4` 上 count = `2 39`；本轮候选 `da208916` 上 count = `2 41`。
- main 新提交只改 `README.md` 末尾 Acknowledgements；候选分支在 README Candidate 行有改动（不同位置）。
  `git merge-tree --write-tree --name-only origin/main HEAD` 在前轮候选（`ea2f9759…` / exit 0）及本轮候选
  `da208916`（tree `267c86b062f153ff6cd77aaddbd03dc9a68e7e46` / exit 0）均**无文本冲突**；
  仅 `README.md` 同名重叠，仍请集成者复核语义。
- 未执行 merge/rebase/cherry-pick/push main，未改历史。

## 复核步骤（供独立 Agent / Human 直接接续）

1. 取 `dsh/mvp-triple-agent-connection-001` 最终 HEAD（Issue 评论有完整 SHA）；对照候选 `da208916…` 与
   上一提交 `b251a8b4`。小修 diff 集中于 `native_preview/mod.rs`、`provider_stats.rs`、`native_preview/tests.rs`、
   `NativePreview.tsx`、`native-preview.test.mjs`、`no-provider-gui-smoke.ps1`、`NATIVE_PREVIEW.md`。
2. `npm ci` + `npm run typecheck` + `npm run build`（干净 node_modules；标准脚本）。正常桌面可用
   `node --test apps/desktop/test/*.test.mjs apps/desktop/src-tauri/tests/desktop.test.mjs`；沙箱中逐文件 `node <file>`（21 文件 97 项）。
3. Rust：`cargo test --release --locked --offline -- --test-threads=1`（TEMP 可写）→ 期望 207 passed / 1 ignored。
4. SQL：`python -B apps/desktop/src-tauri/tests/safety_sql.py` → 102 statements OK。
5. Release：`cargo build --release --locked --offline`；核对候选 EXE 哈希（环境不同哈希可能不同，以本次构建为准）。
6. GUI（需可用桌面）：把候选 EXE 复制到可写空目录，运行
   `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File apps/desktop/scripts/no-provider-gui-smoke.ps1 -Exe <copy>\Libravion.exe`。
   脚本只在进程内设 `LIBRAVION_GUI_NO_PROVIDER=1`。仅在输出含 `Closed normally with exit code 0.` 与
   `NO-PROVIDER GUI SMOKE PASS` 时算 GUI PASS；若失败，附 `gui-smoke-app-stderr.txt`。
7. 复核重点：`read_quota` 门禁是否在所有 workspace/CLI 访问之前；前端 quota 禁用与原因；`agyUsage` 计数确实未增；
   GUI 脚本未按可见 text 匹配连接按钮、仍断言 disabled，且 PASS 在 exit 0 之后。
8. 记录 `review=passed/failed`；`acceptance` 仍由 Human 决定。下一步真实账户 smoke 必须 Human 另行单独授权；
   AGY 隔离未证明前保持阻断，勿设 proven。未获授权不合并 main、不启动 M4/M5、不新增付费资源。

## 下一执行者建议

- 首要：独立复核本轮两项小修与 synth 回归；确认正常模式 quota 路径未被更改（只有计数新增）。
- 在可用桌面复跑一次 no-provider GUI smoke；若仍被 WebView2/权限阻断，记录 GUI BLOCKED，不报 PASS。
- Human 授权后才做真实账户 smoke；AGY 证明前不要放行 AGY；不要扩大信任或复制凭据。
- 完成独立复核后再讨论合并；merge 前重新 fetch main（本报告只读快照为 `6a430f45`）。
