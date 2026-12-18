# MVP-1B 定向收敛 · 脱敏验收证据与独立复核入口（#23）

状态：**READY FOR INDEPENDENT REVIEW** — execution 自述 succeeded，`review=pending`，`acceptance=pending`。
本文件只是执行者自述；不构成独立复核或最终验收。

## 固定身份

- Task：`waynewayne893/Libravion#23`，本轮 `LIBRAVION-MVP-1B-TRIPLE-AGENT-CONNECTION-001`（单 Agent，attempt 1）。
- 固定输入：`0805dd82c2586378583bdd385b42045a8762b045`（上一轮持久连接候选）。
- 候选实现提交：`8c85a2985c247d98e9baabed0c03c74773d1689c`；tree `1619a4e9d58e0e4d6080f23c491d14968ca786f8`。
- 分支：`dsh/mvp-triple-agent-connection-001`。本轮证据/回填提交为候选提交的后续 docs 提交；**交付 HEAD 以 GitHub 分支 ref 与 Issue #23 交付评论为准**。
- 前置链：`1cbaeb04` → 上轮实现 `a1b1bc61` → 上轮 HANDOFF `0805dd82`（本轮 fixed input）→ 本轮候选 `8c85a298`。
- 授权：本轮在任务分支进行定向修复、本地测试、构建、提交、非强制推送与 Issue #23 回填；未合并 main、未重写历史、未启动其他 Agent、未开启真实账户推理、未新增付费资源、未扩至 M4/M5。

## 本轮定向修复

1. **Native Preview connecting/退出并发**：`Host::close` 在 `connecting` 非空时返回 false（主窗口 `prevent_close`，不在连接中退出）；
   连接落定后再次 close 回收并 `stop_job`；成功关闭置 `closed` 闩锁，之后 `autoStart`/`connect`/status 重连均被拒绝。
   `open_connection` 在 spawn 前再查 `closed`；迟到成功结果防御性 shutdown + stop；不注册新连接。
   测试：`close_while_connecting_blocks_teardown_and_never_registers_after_close`（slow-init peer）、
   `close_before_autostart_prevents_new_connections_after_exit`。
2. **统一无 Provider GUI 开关**：`LIBRAVION_GUI_NO_PROVIDER=1`（只读宿主环境）同时禁止 Codex/DSH/AGY 自动初始化并拒绝真实启动。
   新增 Tauri `gui_test_mode`、`provider_stats` 计数器；快照 `providerStarts`、每 Agent `startAttempts`；
   UI 横幅 + 连接按钮禁用；Desktop 跳过 Codex auto-connect；`Registry::connect` 与 `connect_agent` 均有守卫。
   Rust 子进程环境变量测试断言 `providerStarts = {codex:0,dsh:0,antigravity:0}`；
   Node `desktop-no-provider.test.mjs` 断言 Codex/Preview `connect` 调用 0 次。
   旧 `LIBRAVION_NATIVE_PREVIEW_AUTOSTART=0` 仅为兼容（只影响 DSH/AGY）。
3. **AGY 隔离未证明 → 独立阻断**：`agy_isolation_proven()` 默认 false；未证明时 AGY autoStart/connect 被拒且
   `safeToStart=false`，只阻断 AGY，不影响 Codex/DSH。宿主 `LIBRAVION_AGY_ISOLATION_PROVEN=1` 仅是
   另行授权实机证明后的人工声明（本轮未设置）。保留官方 `--gemini-dir`/`--app-data-dir` 隔离路径与只读审计，
   并新增 workspace/祖先非空 `.agents/hooks.json` 阻断。未修改用户全局 hooks/plugins，未复制凭据。
4. **干净、可复现标准构建**：撤销上一轮对 node_modules 的本地修改并恢复原样（esbuild main.js 与 Vite config
   chunk 哈希与基线副本一致）；新增仓库内 `apps/desktop/scripts/viteTsTransform.mjs`、
   `scripts/viteWindowsGuard.cjs`；`vite.config.ts` 设 `esbuild:false` / `keepProcessEnv` / 无 minify；
   `npm run build` 使用 `--configLoader native` 并通过。未改 package-lock，未增依赖。
5. **回归测试**：见下；另补 Python 临时 peer `slow-init`、StrictMode 重复挂载、boot 前卸载测试。

## 测试结果（执行者自述；日志在本地、不入 Git）

| 项目 | 结果 | 备注 |
| --- | --- | --- |
| Rust `cargo test --release --locked --offline -- --test-threads=1` | **206 passed / 0 failed / 1 ignored** | ignored = 既有本机 ASAR 只读探测。NativePreview 21 项（16→21），provider_stats 1 项 |
| Node（21 个 `*.test.mjs`，含 src-tauri/tests/desktop.test.mjs） | **97/97 pass** | 沙箱中 `node --test` runner 不能 spawn，故逐文件 `node <file>` 运行；node_modules 原样。新文件 desktop-no-provider（1）；native-preview 4→7 |
| SQL `python -B apps/desktop/src-tauri/tests/safety_sql.py` | **102 statements prepared / OK** | 未改 SQL |
| TypeScript `tsc --noEmit -p apps/desktop/tsconfig.json` | 通过 | |
| 标准构建 `npm run build`（干净 node_modules） | 通过 | Vite 7.3.8，1707 modules；JS 1,144,229 B（gzip 218.70 kB，未压缩），CSS 30,497 B，SVG 956 B，HTML 558 B |
| Windows Release `cargo build --release --locked --offline` | 通过 | 候选 EXE 见下 |

### 关键新增/保留回归

- 启动即退出：`NativePreview unmounted before boot resolves performs no AutoStart and no late state update`；
  `close_before_autostart_prevents_new_connections_after_exit`.
- 连接中退出：`close_while_connecting_blocks_teardown_and_never_registers_after_close`.
- 异常重连：`confirmed_idle_exit_gets_one_limited_reconnect_and_no_resend`（既有）、
  `desktop-connection.test.mjs`（既有）、`connection-lifecycle.test.mjs`（既有）。
- UNKNOWN：`unknown_turn_blocks_auto_reconnect_until_manual_reconcile_resume`、
  `unknown_turn_locks_until_disconnect_reconcile_and_explicit_resume`（既有）。
- 手动断开：`manual_disconnect_stays_stopped_and_manual_connect_resets_recovery`（既有）。
- 重复挂载：`NativePreview duplicate mount (StrictMode) requests AutoStart once and never duplicates a connection`。
- 零启动证据：`no_provider_env_switch_proves_zero_provider_starts_in_a_fresh_process`、
  `no_provider_gui_mode_blocks_preview_autostart_and_connect_with_zero_starts`、
  `desktop-no-provider.test.mjs`。
- AGY 边界：`agy_isolation_unproven_blocks_only_agy_independently`、`agy_uses_official_isolated_home_and_blocks_unsafe_home`
  （新增 workspace/祖先 hooks 断言）。

## 产物哈希（SHA-256）

- 候选 EXE：`Libravion.exe`，**13,811,712 bytes**，`9BCD7C6628967FB7F43EB22B8EF9E9935C258764B8B1032B1C2987C0599DEB6B`。
  （本地路径：`reports/mvp-1b-triple-agent-convergence-001/Libravion.exe`，`reports/` 不入 Git。）
- 标准构建 dist：`index-ZpedaIjU.js` `7cc527169afc61345721ff6cf5449098719185a786b8dfc03847aa83832bfd8c`；
  `index-Br6Z0Zhf.css` `06d7d9cb32f5e756b104baa62f24bc442fc655440fba28ba9d7bb24a75723101`；
  `index.html` `6357d808125dfac55b733f834268f4881e20c77562e4697f2c89ef42b40b6487`；
  `libravion-mark-dark-Fo34u6vZ.svg` `7f63ab2bdb83c9de57c7d4dede59666d67e4f7d1d27008a5d3b7a476d2ab189f`.
- 测试/构建日志（本地，不入 Git）SHA-256：rust-full `055ede97f1f51feed3f3e2fc449a2a4c9963cb6d84f1c792bcb7273e80eeb91d`；
  node-all `79d8f9c0f3923c18680a141fc04398cd76dad7dd7558ed9a21b59b1ad6ddc87d`；sql `19ae6263b12fd3caef46899e50e73dcd62d474ee5b73016ac0b13d21a4b17604`；
  build `ac87a3fd99e13fbe7a83c5b868ab50b9a78df44732871490d168dbb1207d62a6`；
  release `57be9b0698600f44f445a819751a627d232da8477fedc670c600fed6a39cba7c`。
  完整日志留在本地 `reports/mvp-1b-triple-agent-convergence-001/`（不入 Git）；Issue 评论不复制完整日志。
- 无真实账户数据、无凭据、无原始 prompt/回复进入本文件或 GitHub。

## 已知限制 / 未验证

- **无 Provider GUI 冒烟本轮未完成，未宣称 GUI PASS。** 普通沙箱运行脚本时，候选窗口能创建（`Window: Libravion responding=True`），
  随后在等待 UI 文案时应用以 code 101 退出；stderr：`Failed to setup app: ... failed to create webview: WebView2 error:
  WindowsError(HRESULT(0x8000FFFF))`。请求 desktop 权限升级的审批超时（工具调用 130s 超时，未派发脚本）；上一轮 CUA
  应用授权也超时。脚本已提交，复跑步骤见下。
- 未启动真实 DSH / AGY / Codex 进程、未使用真实账户、未发真实 prompt、未做真实 ACP rc.3 / AGY 1.5.32 在线验证。
- AGY 的 `--gemini-dir` 隔离是否在实机阻止全局 hooks **仍未证明**，因此默认独立阻断；不要据此设置
  `LIBRAVION_AGY_ISOLATION_PROVEN=1`。隔离 home 的登录方式/真实可用性未验证。
- 未证明 OS 沙箱/严格 Medium IL，无完整进程树停止证明；`effectiveIsolationProven=false`、`providerExecutionStopConfirmed=false`。
- 生产准入 `APPROVED_MANIFEST_SHA256=None`，Engineering Admission / Live 仍 BLOCKED；未改 dsh_live / M4/M5。
- 标准构建 JS 未压缩（1.14 MB）；这是为保证无 esbuild 子进程的干净构建，未改变运行时行为。
- 本轮 Node 结果来自逐文件 `node <file>`，不是单次 `node --test` 聚合 runner；正常桌面环境可用聚合命令复核。

## main vs 候选：只读核对（未合并、未重写历史）

- 实测 `origin/main` = `6a430f45b7171ed02cf0af7e71e48113d4ce8418`（已通过插件凭据 fetch）。
- merge-base = `c204d52f457cfc73dd2395f5c820ae81cd96f84c`；`git rev-list --left-right --count origin/main...HEAD` = `2 39`
  （main 领先 2 个提交，候选分支领先 39 个提交）。
- main 的新增提交（`bde6120cc` Orca acknowledgements、`6a430f45b` README）只修改 `README.md` 末尾
  Acknowledgments；候选分支只改 README 前部 Candidate 行，并在 `README.md` 与 main 有同名文件重叠。
- `git merge-tree --write-tree --name-only origin/main HEAD` 在候选 HEAD `8c85a298` 上 **exit 0**，
  结果 tree `ea2f9759aacc4040929c72b9018a3e43708b98f1`；**无文本冲突**。候选相对 merge-base 的 136 个新增文件
  （desktop/MVP 基线）与 main 无其他重叠；仍请集成者复核 README 语义（Acknowledgements + 候选状态句应并存）。
- 未执行 merge/rebase/cherry-pick/push main；未改历史。

## 复核步骤（供独立 Agent / Human 直接接续）

1. 在 GitHub 取 `dsh/mvp-triple-agent-connection-001` 当前 HEAD（Issue 评论有完整 SHA）；核对候选 `8c85a298…`。
   `git diff 0805dd82..8c85a298 --stat` 应见 22 files / +977 −103（实现 + 文档）；本证据文档与 HANDOFF 回填是后续 docs 提交。
2. 干净安装：仓库根 `npm ci`（Node 24 本机；无新依赖）。`npm run typecheck`、`npm run build` 应通过
   （build 脚本已不使用 esbuild；会生成未压缩 JS）。如果本机正常，直接用标准 `npm run build`。
3. 组件/单元测试：正常环境 `node --test apps/desktop/test/*.test.mjs apps/desktop/src-tauri/tests/desktop.test.mjs`；
   在禁止 Node subprocess 的沙箱，按文件逐个 `node <file>`（21 文件，97 项）即等价。无需任何 node_modules 补丁。
4. Rust：在 `apps/desktop/src-tauri` 用已锁定工具链
   `cargo test --release --locked --offline -- --test-threads=1`（TEMP 指向可写目录）→ 期望 206 passed / 1 ignored。
5. SQL：`python -B apps/desktop/src-tauri/tests/safety_sql.py` → 102 statements OK。
6. Release：`cargo build --release --locked --offline`；候选 EXE 哈希见上（环境/工具链不同哈希可能不同）。
7. GUI（需可用的桌面权限 / 授权）：把候选 EXE 复制到可写空目录，运行
   `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File apps/desktop/scripts/no-provider-gui-smoke.ps1 -Exe <copy>\Libravion.exe`。
   脚本只在进程内设 `LIBRAVION_GUI_NO_PROVIDER=1`；期望看到 Editor/Workspace no-provider Note、
   NativePreview 三个 Provider 启动次数 0、DPH/AGY 连接按钮禁用、无 provider-like 新进程。将日志附到 Issue。
8. 若 GUI 权限仍不足，记录具体阻断，勿宣称 GUI PASS；其余检查可继续。复核结论记 `review=passed/failed`；
   `acceptance` 仍由 Human 决定。
9. 下一步的真实账户 smoke 必须由 Human 另行单独授权；在 AGY 隔离被实机证明前保持 AGY 独立阻断，
   不设 `LIBRAVION_AGY_ISOLATION_PROVEN=1`、不改全局 hooks、不复制凭据。之后才讨论合并与实机验收。

## 下一执行者建议

- 独立复核优先：离线复跑测试 + 阅读 `Host::close`/`closed`、`provider_stats`、`gui_test_mode`、AGY proven gate 与
  `scripts/viteTsTransform.mjs` 的改动；检查 README/ main 集成语义。
- 若可运行 GUI，先跑 no-provider smoke 脚本记录 PASS；若失败，按 stderr/事件日志定位环境 vs 产品问题。
- 仅 Human 授权后才做真实账户 smoke；AGY 证明成功之前不要放行 AGY autoStart/connect；不要扩大信任或复制凭据。
- 未获分别授权前：不合并 main、不启动 M4/M5、不新增付费资源。
