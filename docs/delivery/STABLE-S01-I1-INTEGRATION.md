# LIBRAVION-STABLE-S01-I1 · Stage 01 Wave 1 Integration & Qualification

- **任务**：`LIBRAVION-STABLE-S01-I1`（Stage 01 · Wave 1 集成与验证）
- **最终状态**：`READY_FOR_HUMAN_ACCEPTANCE`（仅表示已具备人工验收条件；**不**代表 B1 正式验收通过，等待 Human 与 ChatGPT 战略层审阅）
- **集成目标分支**：`integration/stable-track-a`
- **独立集成工作树**：`D:\HuaweiMoveData\Users\86191\Desktop\Libravion\worktrees\stable-track-a`
- **未执行动作**：未合入 `main`、未创建/合并 PR、未创建 Release 或发布 Tag、未修改版本号/发布工作流/updater channel、未启动 Wave 2 或 Track B、未覆盖本机 Preview.4 或生产数据。

---

## A. 执行环境与实际模型

| 项 | 实际值 |
| --- | --- |
| 操作系统 | Windows（PowerShell 5.1） |
| 项目文档根目录 | `D:\HuaweiMoveData\Users\86191\Desktop\Libravion`（停留在 `docs/libravion-eng-e0-002-ui-engineering`，未进行源码集成） |
| 集成工作树 | `D:\HuaweiMoveData\Users\86191\Desktop\Libravion\worktrees\stable-track-a` |
| Node / npm | `v24.19.0` / 系统 `npm 11.17.0` |
| Rust / Cargo | `rustc 1.100.1 (20ddd0171 2026-11-25)` / `cargo 1.100.1 (3acc79c0c 2026-11-05)` |
| WebView2 / Harness | `msedgewebview2.exe 159.0.4402.72` / `Chrome/159.0.8154.113` |
| 实际执行模型 | Antigravity Orchestrator（Gemini Pro 规划 + 执行模型协同） |

### 既有本机环境限制与非侵入处理

1. **系统 `npm` 缺失 `pacote` 模块**：`npm ci` 报 `Cannot find module './util/cache-dir.js'`（与 S01-T2 报告 §6 #6 一致，未修改系统 `npm` 或 `package-lock.json`）。核验 T1、T2 与集成工作树的 `package-lock.json` SHA-256 完全一致（`4C966F16EF7A9E042D2234C1CE53D1E23A03335B0DBD813A13B1A03D8C56CF86`），通过 `robocopy` 复制 T1 的 `node_modules`（排除 `@libravion`）至集成工作树并重建 `@libravion\desktop` junction 指向集成工作树 `apps/desktop`。因此本地未重新执行 `npm ci`，且未能经 `npm exec` 下载 `@tauri-apps/cli` 运行 NSIS 安装包打包。
2. **MSVC 链接器完整性标签（Low Mandatory Level）**：`D:\HuaweiMoveData\Users\86191\Desktop\Libravion\B\VC\Tools\MSVC\14.44.35207\bin\HostX64\x64\link.exe` 继承工作区目录的 `Mandatory Label\Low Mandatory Level:(I)(NW)`，写入 Medium 完整性的 `C:\...` 临时目录时报 `LNK1104`。未降低任何进程完整性或修改 ACL，仅在运行 `cargo` 时将 `TEMP`/`TMP` 指向 gitignored 的 `apps/desktop/src-tauri/target/tmp` 完成全部编译与测试。

---

## B. 锁定输入、集成 Commit 与 Tree SHA

| 节点 | 分支 / 角色 | Commit SHA | Tree SHA |
| --- | --- | --- | --- |
| **B0** | `integration/stable-track-a` 初始基线（`v0.2.0-preview.4`） | `154531891f9315f202c07b4da9b678766adb4a6d` | `453855c536019fada3056365ead84a034f580d8c` |
| **S01-T1** | `dsh/stable-s01-t1-runtime` | `1f3693d6609d1b68fb60bbccaa76f315cce8d40e` | `4b9cf1918a2b615990255815917df0d0b516320a` |
| **S01-T2 FIX-001** | `minimax/stable-s01-t2-design-tokens` 内交互态 AA 修正 | `d74bf14d7d6dbb960f86655e8bf60c99e4df5723` | （已含于 T2 Head） |
| **S01-T2 Head** | `minimax/stable-s01-t2-design-tokens` | `356e54d8fcc75347e3ef69490af90be6a5cf82b0` | `a926b55aeb69e613609e2b28f946890caf4442cd` |
| **Merge 1 (T1)** | `--no-ff` 合入 T1 | `8987a1aa0d8d1720b93457ad8183de637b4a8338` | — |
| **S_CODE（构建源码 Commit）** | `--no-ff` 合入 T2 后的 B1 源码候选 | `9f03336ccc22a48d56df75cbf3e8963a752c9c5e` | `ca3aea91980e14961bd57fae3c190eb64ede8747` |
| **`S_CODE:apps` 子树** | `apps/` 源码树 SHA | — | `acaf3db9870a810049308cf268ff24e5befdcde5` |
| **S_DOC（最终文档 Commit）** | 在 `S_CODE` 上仅新增本报告 | 见本提交本身（推送后与 `origin/integration/stable-track-a` 一致） | `apps/` 子树仍为 `acaf3db9870a810049308cf268ff24e5befdcde5` |

> 说明：Windows 候选产物 `Libravion.exe` 严格由 **`S_CODE` (`9f03336ccc22a48d56df75cbf3e8963a752c9c5e`)** 构建，环境变量 `LIBRAVION_BUILD_SHA` 绑定该 Commit。最终文档提交 `S_DOC` 仅新增 `docs/delivery/STABLE-S01-I1-INTEGRATION.md`，不改变 `apps/` 任何字节。

---

## C. Git 祖先关系、集成方式、冲突与修正记录

- **基线核验**：B0、T1、T2 所在工作树在合并前均干净；`B0` 为 T1 与 T2 的共同祖先（`merge-base --is-ancestor` 退出码均为 `0`）。
- **合并策略**：在独立工作树 `worktrees/stable-track-a` 上依次执行两次 `git merge --no-ff`，完整保留 T1 与 T2 原始提交历史，未做 squash 或 rebase。
- **合并冲突**：**0 冲突**。T1 修改 9 个文件，T2 修改 9 个文件，**文件重叠为 0**。相对 B0 共变更 18 个文件：
  - T1（9）：`apps/desktop/src-tauri/src/agent_adapter/dsh_acp.rs`、`apps/desktop/src-tauri/src/native_preview/mod.rs`、`apps/desktop/src-tauri/src/native_preview/tests.rs`、`apps/desktop/src-tauri/tests/native-preview-peer.mjs`、`apps/desktop/src/Desktop.tsx`、`apps/desktop/src/previewHost.ts`、`apps/desktop/src/unifiedSession.ts`、`apps/desktop/test/stable-s01-t1-runtime.test.mjs`、`docs/delivery/STABLE-S01-T1-RUNTIME.md`。
  - T2（9）：`apps/desktop/harness/main.tsx`、`apps/desktop/harness/narrow-window.tsx`、`apps/desktop/src/alpha2.css`、`apps/desktop/src/design-tokens.css`、`apps/desktop/src/desktop.css`、`apps/desktop/src/main.tsx`、`apps/desktop/src/styles.css`、`apps/desktop/test/design-tokens.test.mjs`、`docs/delivery/STABLE-S01-T2-DESIGN-TOKENS.md`。
- **集成源码修正**：**无**（无需额外 patch）。合并后校验 `git diff 1f3693d66... HEAD -- <T1 files>` 与 `git diff 356e54d8f... HEAD -- <T2 files>` 均为空（100% blob 一致）。
- **祖先验证**：`B0`、`T1`、`FIX-001`、`T2` 均为 `S_CODE`（以及最终 `S_DOC`）的祖先。

---

## D. Runtime 关键风险与 T2 Design Tokens 复核

### D.1 S01-T1 Runtime 9 项关键复核

| # | 复核项 | 结果与源码依据 |
| --- | --- | --- |
| 1 | Stream 存在不再等同于任务运行中 | 通过：`unifiedSession.ts:27-32,236` 新增 `TERMINAL_ACTIVITY_STAGES`、`activityStageIsActive`、`previewStreamIsActive`；`Desktop.tsx:1351,1434,1457,1461` 仅在 Stream 活跃时标为 `streaming` / 暴露 `stopToken` / `cancelPending`。 |
| 2 | `committed` 事件按持久化结果映射终态 | 通过：`previewHost.ts:87` `committedStage(payload)` 将 `'text'` → `'completed'`、`'cancelled'` → `'cancelled'`，其余（`empty`/拒绝/未识别）→ `'incomplete'`，不再映射为 `'saving'`。 |
| 3 | `busyRef` 与发送槽按调用所有权释放 | 通过：`previewHost.ts:136,303` 使用每次调用唯一的 `Symbol`（`flightRef.current === flight`）判断释放所有权，避免快照 generation 变化导致唯一发送槽永久卡住。 |
| 4 | ACP 过滤传输使用绝对 deadline | 通过：`native_preview/mod.rs:1006` 在 `PreviewTransport::Filtered::recv` 中计算一次 `let deadline = Instant::now() + timeout`，丢弃无害元数据帧不会续期等待期限。 |
| 5 | 重复响应、迟到事件和 retired JSON-RPC ID 不污染后续轮次 | 通过：`dsh_acp.rs:1955,2186` 在结算后将 `json_rpc_id` 写入 `retired_response_ids`，已捕获终态后的重复响应或迟到 update 被忽略且不令已捕获结果失效。 |
| 6 | 清理旧通知不会误丢当前轮次合法事件 | 通过：`dsh_acp.rs:1272` `discard_stale_before_prompt` 仅在非 Live 模式且新 prompt 发送前非阻塞清空队列，并将仍属未决 `unknown_turn` 的 update 路由回原 owner；Live 模式保持 `ensure_quiet`。 |
| 7 | `UNKNOWN` 不伪造完成、不自动重发 | 通过：`native_preview/mod.rs:2744-2854` 在提交后失败/超时均持久化为 `unknown` 并保留原连接待核对，不伪造完成，不自动重发。 |
| 8 | 已完成会话能够继续发送 | 通过：Rust `s01t1_completed_minimax_session_can_send_again_without_reconnect`、Node `stable-s01-t1-runtime.test.mjs` 均通过；真实 WebView2 单轮完成后输入框恢复可编辑且输入文字后 `发送` 重新启用。 |
| 9 | 持久化失败、断连、取消与超时保持诚实状态 | 通过：`native_preview/mod.rs:2813-2854` 持久化失败/断连保留 `unknown` 与隔离策略；未提交失败标为 `notSent`；取消注册通过 `cancelRegistered` 事件诚实表达。 |

### D.2 MiniMax 630 秒等待期限专项核验

- **已验证源码事实**：
  1. 本机已安装 `@minimax-ai/code@0.8.8`（`C:\Users\86191\AppData\Local\MiniMaxCode\cli\node_modules\@minimax-ai\code\chunks\run-acp-command-5K2CPUXN.js`，偏移约 `413312–413821`）中确实存在 `var Iw=6e5,kw=1e3; async function jv(e){ ... i=t()+(e.settle.maxWaitMs??Iw); for(;!e.signal.aborted;){ ... if(t()>=i)return"end_turn"; await e.continuation.waitForEvent(e.signal,r) } return"cancelled" }`，即服务端默认的 post-turn settle 最长等待窗口确为 **600,000 ms（600 s）**、轮询间隔 1,000 ms。
  2. Rust 侧 `native_preview/mod.rs:23,28,1207` 定义 `MINIMAX_PROMPT_WAIT = 630s`、`PROMPT_WAIT = 120s`，`prompt_wait()` **仅**对 `PreviewAgent::MiniMaxCode` 返回 630 s，其余 Agent 保持 120 s。
  3. 取消及时性：`StdioAcpTransport::supports_ticks()` 返回 `true`（`dsh_acp.rs:651`），`prompt_streaming` 以 `50 ms` tick 调用 `observe`（`dsh_acp.rs:2046`），`PreviewTransport::Filtered::recv` 使用绝对 deadline（`native_preview/mod.rs:1006`）。因此在等待期间点击取消无需等满 630 s 即可发出 `cancelRegistered` 与 `session/cancel`。
- **源码推断（未实测）**：
  - 若 MiniMax 服务端在某次轮次中实际持住 `session/prompt` 进入超过 120 s 的 post-turn settle 窗口，旧客户端的 120 s 期限会提前转为 `UNKNOWN`；630 s 期限可覆盖该窗口。
  - 若远端对端完全忽略 `session/cancel` 且既不回复也不关闭流，MiniMax 侧外层超时落入 `UNKNOWN` 的等待时间仍为 630 s（而其余 Agent 为 120 s）。
- **未验证 / 边界**：
  - 未为测试超时而反复触发真实 Provider 请求，因此**未实测 >120 s 的真实 MiniMax settle**；原始 Preview.4 卡死症状此前未复现。

### D.3 S01-T2 Design Tokens 复核

- `apps/desktop/src/main.tsx`、`apps/desktop/harness/main.tsx`、`apps/desktop/harness/narrow-window.tsx` 均首行导入 `design-tokens.css`。
- `styles.css` 与 `alpha2.css` 语义变量全部映射至 `--lr-*` Token；T1 的 `Desktop.tsx`、`previewHost.ts`、`unifiedSession.ts` 未被覆盖。
- FIX-001 交互态 `secondary` 映射规则在 `styles.css:43-53` 保持生效，全局 `--lr-text-muted` 未被静默修改（由 `test/design-tokens.test.mjs` 12/12 断言）。
- 焦点环、浮层边界、窄窗与 `prefers-reduced-motion` 未退化（87/87 harness 状态通过）。
- 未引入 Token JSON 生成器、`tokens.lock.json`、硬编码颜色全面清理、侧栏/输入框/设置页提前重构。

---

## E. 统一工程回归结果与日志路径

日志根目录（工作树外，保持工作树干净）：`C:\Users\86191\.gemini\antigravity\brain\275d72fd-ee89-4bc8-96c7-dd0713365d7e\scratch\s01-i1-logs\`

| 套件 | 执行命令 | 退出码 | 结果 | 耗时 | 日志 |
| --- | --- | --- | --- | --- | --- |
| Rust 全量 | `cargo test --locked`（`TEMP/TMP=target\tmp`） | `0` | **349 passed; 0 failed; 3 ignored** | 61.71 s | `cargo-test-full.log` |
| Rust T1 专项 | `cargo test --locked s01t1_` | `0` | **7 passed; 0 failed** | 7.33 s | `cargo-test-s01t1.log` |
| Rust ACP 专项 | `cargo test --locked agent_adapter::dsh_acp::tests` | `0` | **49 passed; 0 failed; 1 ignored** | 0.24 s | `cargo-test-dsh-acp.log` |
| Rust Preview 专项 | `cargo test --locked native_preview::tests` | `0` | **52 passed; 0 failed** | 42.76 s | `cargo-test-native-preview.log` |
| Frontend 默认并行 | `npm test` | `0` | **255 passed; 0 failed** | 35.40 s | `node-test-parallel.log` |
| Frontend 串行 | `node --test --test-concurrency=1 "test/*.test.mjs"` | `0` | **255 passed; 0 failed** | 143.62 s | `node-test-serial.log` |
| Frontend T1 专项 | `node --test test/stable-s01-t1-runtime.test.mjs` | `0` | **6 passed; 0 failed** | 1.70 s | `node-test-t1-runtime.log` |
| Frontend T2 专项 | `node --test test/design-tokens.test.mjs` | `0` | **12 passed; 0 failed** | 0.18 s | `node-test-t2-tokens.log` |
| TypeScript | `npm run typecheck`（`tsc --noEmit`） | `0` | **通过** | — | `tsc-typecheck.log` |
| Vite 生产构建 | `npm run build` | `0` | **通过（1742 modules）** | 10.34 s | `vite-build.log` |
| UI Narrow-Window | `node harness/narrow-window-check.mjs --label s01-i1-integration --sizes 1440x900,1024x768,800x560` | `0` | **87/87 状态通过，0 失败** | ~79 s | `ui-narrow-window.log`、`narrow-window/results.json` |

- 说明：3 个 Rust `ignored` 用例均为需本机外部环境/网络的既有测试：`actual_windows_install_probe_uses_read_only_asar`、`live_github_mcp_list_issues_reads_bound_repository`、`live_github_mcp_reads_repository_pull_requests_branches_and_commits`。
- 本轮 Node 默认并行（`npm test`）和串行（`--test-concurrency=1`）均 **255/255 通过**（未复现此前 `release-policy.test.mjs` 的本机并行 `mkdtemp EPERM`，但仍在风险项中保留记录）。
- UI Narrow-Window 首次与 `cargo test` 并行运行时因 Vite watcher 监控到 `target/debug/.../Libravion-*.exe` 写入触发 `EBUSY`；待 `cargo test` 结束后单独重跑取得 **87/87 通过**。
- 已人工抽检 Chrome harness 截图：`1440x900_session_sb-expanded_dw-open_dark.png`、`1440x900_session_sb-expanded_dw-open_light.png`、`800x560_session_sb-collapsed_dw-open_dark.png`。

---

## F. Windows 桌面候选构建产物

| 项 | 值 |
| --- | --- |
| 关联源码 Commit（`LIBRAVION_BUILD_SHA`） | `9f03336ccc22a48d56df75cbf3e8963a752c9c5e` |
| 构建命令 | `cargo build --release --locked`（`apps/desktop/src-tauri`，`TEMP/TMP=target\tmp`） |
| 退出码 / 耗时 | `0` / `1m 53s`（4 条既有 `dead_code` warning） |
| 产物路径 | `apps/desktop/src-tauri/target/release/Libravion.exe` |
| 文件大小 | `19718656` 字节 |
| SHA-256 | `a8719ce46ca619ec87ac276da91753b03429878bb39cfd951d8c6e23ec624c05` |
| 隔离验证副本 | `C:\Users\86191\AppData\Local\Temp\libravion-s01-i1-candidate\Libravion.exe`（SHA-256 一致） |
| 构建日志 | `C:\Users\86191\.gemini\antigravity\brain\275d72fd-ee89-4bc8-96c7-dd0713365d7e\scratch\s01-i1-logs\cargo-build-release.log` |
| NSIS 安装包（`.exe`） | **未在本地打包**：因系统 `npm` 缺失 `pacote/lib/util/cache-dir.js` 且本地缓存 `@tauri-apps/cli@2.13.1` 目录为空，无法经 `npm exec` 获取 Tauri CLI。待后续在正常 CI 或修复 npm 的环境中打包。 |

### 本机 Preview.4 与生产数据零触碰证据

- 安装版 Preview.4：`C:\Users\86191\AppData\Local\Libravion\Libravion.exe`
  - 测试前/后字节数均为 `19682304`，修改时间均为 `2026-12-22T02:34:24.0000000Z`，SHA-256 均为 `ea086cdce0aeac7c5692f84c477051899a9a19e02f6c3188bac87ba8a4cafe34`。
- 生产数据目录 `C:\Users\86191\AppData\Local\com.libravion.desktop\workspace-v1\`：
  - `workspace.sqlite3`：`290816` 字节，`2026-12-22T03:04:58.3825631Z`（未被修改）。
  - `native-preview\preview.json`：`14404` 字节，`2026-12-22T03:04:01.0363645Z`（未被修改）。
- 验证结束后确认无残留 `Libravion.exe` 或隔离目录 `msedgewebview2.exe` 进程。

---

## G. 真实 Provider 与 WebView2 验证结果

### G.1 真实 WebView2 与真实 MiniMax 验证（已执行）

通过设置 `LIBRAVION_DATA_ROOT` 启动隔离候选 `Libravion.exe`，确认真实 `msedgewebview2.exe`（`159.0.4402.72`）正常渲染并在隔离目录创建 `workspace.sqlite3`。所有截图分辨率 `2542×1630`（DPI 感知 `PrintWindow`），保存于日志目录：

- **界面与主题**：
  - `webview2-dark.png`：石墨中性深色底色正常显示（非旧版偏海军蓝），对比清晰，无崩溃或白屏。
  - `webview2-light.png`：浅色主题切换正常，边框与文字层级清晰。
  - `webview2-picker.png`：Agent 选择器正常弹出，显示 Codex / DeepSeek Harness / Antigravity / MiniMax Code 已连接，Cursor / Grok Build 锁定并显示“暂不可用”。
  - `webview2-account-menu.png`、`webview2-settings.png`、`webview2-agents-settings.png`、`webview2-minimax-dock.png`：账户菜单、设置页面、Agent 与账户面板、MiniMax dock 浮层均正常显示。
- **真实 MiniMax 纯文本调用（严格总计 2 轮预算，提示词 `“只回复 OK，不执行任何操作。”`，现有订阅通道）**：
  1. **Turn 1（预算 1/2，数据目录 `libravion-s01-i1-data`）**：经真实 WebView2 GUI 发起，创建会话 `mvs_791b8c52e9ab47979c69e887b87bc0f7`（模型 `minimax/MiniMax-M4`，思考强度 `high`），UI 正确切至 `● 1 运行中`（见 `webview2-minimax-turn1.png`）。因 UIA 检测脚本误匹配 Antigravity dock 按钮文案中的“阻断”，在 **3.26 s** 提前关闭窗口，导致 `preview.json` 停留于 `pending`。该次为测试脚本提前中断，不作为产品缺陷。
  2. **Turn 2（预算 2/2，数据目录 `libravion-s01-i1-data-t2`）**：经真实 WebView2 GUI 发起，创建会话 `mvs_5c4f88293950454dbae1d4176ddf4176`（模型 `minimax/MiniMax-M4`，思考强度 `high`），**9.42 s** 结算完成：
     - `preview.json`：`state="completed"`、`stopReason="end_turn"`、`businessResult="text"`、`text="OK"`、`textChunks=1`、`permissionRequested=false`、`usageUpdates=[{"used":32050,"size":400000}]`。
     - `webview2-minimax-settled.png`：正文显示 `OK`，侧栏圆点恢复静置，无停止按钮（`STOP_BTN_PRESENT=False`），输入框保持可用。
     - 输入框恢复校验：写入测试文本（未发送）后 `发送` 按钮重新变为启用（`AFTER_TYPE_SEND_ENABLED=True`），随后清空草稿。
     - `webview2-minimax-activity.png`：打开全局 Agent 活动面板显示 `运行中 · 0`、`需要你处理 · 0`、“最近可核对的活动”，与持久化终态一致。
     - 窗口正常关闭退出（`EXITED=True`）。

> 声明：原始 MiniMax 卡死症状此前未复现，因此本轮真实 WebView2 通过仅证明当前候选在该指定场景下正常结算、状态一致且输入框恢复可用，**不能**宣称已严格证明原始故障的唯一根因。

### G.2 自动化 / 模拟测试（不得替代真实 WebView2 验收）

- Rust `cargo test --locked`（349/349 + T1 专项 7/7 + ACP 49/49 + Preview 52/52）。
- Node 全量并行（255/255）与串行（255/255）、T1 专项（6/6）、T2 专项（12/12）。
- Chrome headless `narrow-window-check.mjs`（87/87）。

### G.3 未执行 / 留待 Human 验收事项

- **同一真实 WebView2 会话内连续第 2 轮发送**：因严格 2 轮纯文本预算已全部用于 Turn 1（脚本提前中断）和 Turn 2（正常结算），未再发第 3 轮；仅在输入框恢复校验中确认可编辑且 `发送` 按钮重新启用，连续多轮发送仅由自动化 Rust/Node 测试覆盖。
- **真实 >120 s MiniMax post-turn settle 等待及取消**：未为验证超时而反复发起真实 Provider 请求。
- **NSIS 安装包（`.exe`）本地打包与安装升级测试**：受本机系统 `npm` 缺失 `pacote` 阻塞。
- **石墨色主题实机视觉拍板**：等待 Human 目视确认。

---

## H. 已知缺陷、剩余风险与延期事项

1. **石墨色推导表面值待 Human 实机视觉确认**（来自 S01-T2，暂按批准方案接受）。
2. **Agent 选择器锁定项静置态对比度约 3.51:1**（`webview2-picker.png` 中 `Cursor / Grok Build` 锁定项）：已按战略决策留给 **S01-T6**，本轮未改。
3. **输入框操作行换行**：在 `1695×1087` 逻辑窗口截图（`webview2-dark.png` / `webview2-minimax-settled.png`）可见 `DeepSeek Harness · 对话模式 [发送 ↑]` 换行至第二行，属既有布局，留给 **S01-T6**，非本轮回归。
4. **系统 `npm` 损坏（缺 `pacote/lib/util/cache-dir.js`）**：阻止本机 `npm ci` 与本地 `@tauri-apps/cli` NSIS 打包，建议在后续环境维护或 CI 打包时处理。
5. **`release-policy.test.mjs` 历史并行 `mkdtemp EPERM`**：本轮默认并行已通过（255/255），仍作为本机环境波动风险记录。
6. **630 s 外层超时风险**：若远端对端无视 `session/cancel` 且持续不响应，MiniMax 会话在进入 `UNKNOWN` 前最长等待 630 s。
7. **原始 MiniMax 卡死未复现**：需 Human 在日常真实使用中继续观察确认。

---

## I. 远端集成分支状态与 `main` 未修改证据

- **推送前工作流触发核查**：对比 B0 与 `HEAD` 的 `.github/workflows` 差异为空（`wf_diff_empty=True`）。全部 6 个工作流仅匹配显式列举分支（`minimax/ux-001-*`、`dot/*`、`dsh/track-a-continuous-delivery`）或 `workflow_dispatch`，**不会**因推送 `integration/stable-track-a` 自动触发公开发布或打包。
- **`main` 未修改证据**：
  - 本地无 `refs/heads/main`。
  - 集成前与提交前执行 `git ls-remote origin refs/heads/main` 均为 **`264eb751261572f1065780100e576ccc5cc116b0`**（完全一致）。
- **远端同步范围**：仅非强制推送 `integration/stable-track-a`（未推送 T1/T2 任务分支，未创建/合并 PR，未创建 Release 或 Tag）。推送后核验 `git ls-remote origin refs/heads/integration/stable-track-a` 与本地 `S_DOC` HEAD 一致（见任务交付消息回填）。

---

## J. Human 验收操作说明

可在**不覆盖 Preview.4、不触碰生产数据**的前提下，运行以下 PowerShell 命令启动隔离候选进行目视及两轮同会话验收：

```powershell
$env:LIBRAVION_DATA_ROOT = "$env:TEMP\libravion-b1-human-acceptance"
New-Item -ItemType Directory -Force -Path $env:LIBRAVION_DATA_ROOT | Out-Null
Start-Process "D:\HuaweiMoveData\Users\86191\Desktop\Libravion\worktrees\stable-track-a\apps\desktop\src-tauri\target\release\Libravion.exe"
```

建议核验清单：

1. 启动后核对石墨深色底色与浅色主题切换视觉观感是否接受（对应 S01-T2 待复核项）。
2. 检查 Agent 选择器、设置页、账户菜单、MiniMax dock 浮层及 Activity 面板显示。
3. 选择 MiniMax Code，在同一会话内连续发送 2 轮纯文本（如“只回复 OK，不执行任何操作。”）：
   - 第 1 轮回复后 Activity 是否回到 `运行中 · 0`、停止按钮消失、输入框恢复可用。
   - 第 2 轮是否能在同一会话内正常发出并结算为 `completed`。
4. 验收后如需打包正式签名或未签名 NSIS 测试包，请在 GitHub Actions 或已修复 `npm` 的环境基于 `9f03336ccc22a48d56df75cbf3e8963a752c9c5e`（或其文档后继 `S_DOC`）执行。
5. 确认是否正式接受 B1 基线并授权启动后续波次（Wave 2 / S01-T6）。
