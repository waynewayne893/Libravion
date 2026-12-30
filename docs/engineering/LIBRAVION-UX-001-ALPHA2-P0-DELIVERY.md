# LIBRAVION-UX-001 · Alpha.2 Unified Workspace P0 前端重构 · 交付记录

| 项 | 值 |
| --- | --- |
| Task | LIBRAVION-UX-001 · Alpha.2 Unified Workspace（P0 闭环） |
| 输入基线 | `dsh/mvp-triple-agent-connection-001` @ `3015dd735` |
| 候选提交 | `minimax/ux-001-alpha2-p0`：`750de3797`（功能）、`730003f46`（本交付记录） |
| 远端任务分支 | 已推送至 `origin/minimax/ux-001-alpha2-p0`；分支头用 `git ls-remote --heads origin minimax/ux-001-alpha2-p0` 回填（功能候选 `750de3797`，本记录提交只追加证据） |
| Draft PR | [#24](https://github.com/waynewayne893/Libravion/pull/24) · Draft · base `dsh/mvp-triple-agent-connection-001` → head `minimax/ux-001-alpha2-p0`（评审面 22 文件） |
| 工作树 | `worktrees/ux-001-alpha2-p0/Libravion` |
| 权威输入 | `libravion-ux-001-engineering-handoff-spec.md`（主规范）、`libravion-ux-001-unified-workspace-prototype.html`（视觉与交互参考） |
| 范围 | 仅 P0 前端信息架构与状态呈现重组；未改后端、适配器协议、安全门禁与 DB-02 取证结构 |

## 1. 交付范围与落点

### 1.1 新增（前端层）

| 文件 | 职责 |
| --- | --- |
| `apps/desktop/src/agentCapability.ts` | `AgentCapabilityManifest` 能力驱动契约与三类 Agent 的清单构造 |
| `apps/desktop/src/previewHost.ts` | 持久多 Agent 宿主（`native_preview_request`）的客户端与 React 钩子 |
| `apps/desktop/src/unifiedSession.ts` | 跨厂商统一会话模型、分组与状态推导 |
| `apps/desktop/src/Alpha2App.tsx` | Alpha.2 外壳（视图状态：首页 / 会话 / 项目 / 设置） |
| `apps/desktop/src/Alpha2Sidebar.tsx` | 单一左侧栏：统一会话列表、项目区、Agent 状态条与快捷状态卡 |
| `apps/desktop/src/Alpha2Topbar.tsx` | 48px 极简顶栏与全局活动胶囊 |
| `apps/desktop/src/HomeComposer.tsx` | 默认首页 Composer 与能力控件 |
| `apps/desktop/src/UnifiedSessionView.tsx` | 跨厂商统一会话工作台与三类内联边界态 |
| `apps/desktop/src/AgentPicker.tsx` | Agent / 模型 / 思考强度选择器与 Agent 徽标 |
| `apps/desktop/src/GlobalActivityDrawer.tsx` | 全局 Agent 活动抽屉（320px） |
| `apps/desktop/src/SettingsView.tsx` | 设置四分栏 |
| `apps/desktop/src/clipboard.ts` | 诊断包复制（含非安全上下文回退） |
| `apps/desktop/src/alpha2.css` | `02 · Cobalt Anchor` 深浅色 Tokens 与 Alpha.2 布局 |
| `apps/desktop/harness/*` | dev-only 浏览器验收入口（桩化 Tauri IPC，不进生产包） |

### 1.2 迁移

| 来源 | 目标 |
| --- | --- |
| `DshNativePanel.tsx` 的 `DshLive` 部分 | `设置 › 诊断（开发者）`（账户授权与原生会话面板） |
| `DshNativePanel.tsx` 的 fixture 部分 | 重命名为 `DshFixtureDiagnostics`，迁入诊断页 |
| `NativePreview.tsx`（独立页面） | 删除；连接态与阻断原因进入 Agent 状态条与 `设置 › Agent 与账户`，只读观测进入诊断页 |
| `ControlCenterNative.tsx` | 保留组件，整体下沉 `设置 › 诊断（开发者）` |
| `ActivityPanel.tsx`（右侧 Codex 进程表） | 迁入诊断页；默认界面不再出现 |
| `Workspace` 右侧「工作区与资源」 | 迁入项目视图（侧栏项目行进入） |
| `Goals & Tasks`（ContinuityPanel） | 迁入项目视图，保留既有治理能力 |

### 1.3 移除

- 顶栏四模式切换（`Workspace | Control Center | DSH Native | Native Preview`）
- 顶栏 `PID` 徽章与「断开 Codex」按钮（连接管理转为自动静默连接 + 左下角 Agent 状态条）
- 底部 `SQLite · 本机 · rt …` 工程状态栏
- 空态引导「连接 Codex 前，可以先记录本地笔记」与 `+ 创建会话` 引导页
- 常驻黄色 `strictMediumVerified=false` 门禁横幅（详情移入 `设置 › 安全与权限` 与诊断页）
- 发送确认弹窗（改为 Enter 直接发送；等价信息迁入会话头部芯片与诊断页）
- `Ctrl+Shift+M` 模式切换快捷键

## 2. 工程检查

```
npm run typecheck   # tsc --noEmit — 通过，无错误
npm run build      # tsc --noEmit && vite build — 通过（1718 modules，dist/index.html + assets）
npm run test       # node --test test/mock.test.mjs — 3 pass / 0 fail
```

> 仓库不存在 lint 脚本，`package.json` 仅提供 `dev` / `typecheck` / `build` / `preview` / `test`。

## 3. P0 验收自检表（UX-01 ~ UX-10）

验收环境：`apps/desktop/harness/` dev-only 入口，浏览器内桩化 Tauri IPC，驱动真实 `Desktop.tsx` 与全部 Alpha.2 组件。

| 编号 | 验收项 | 结果 | 证据 |
| --- | --- | --- | --- |
| UX-01 | 冷启动直达对话 | 通过 | 冷启动落首页 Composer 且输入框已聚焦（`document.activeElement` = 消息输入框）；Agent 默认 `DeepSeek Harness`、模型 `DeepSeek-R1`、思考强度 `高` 就绪；**输入 + Enter 共 2 次操作**即发出首条消息，并进入统一会话工作台，侧栏新增该会话条目 |
| UX-02 | 能力驱动控件 | 通过 | Codex 切到 `gpt-5-codex`（`reasoningCapability=unsupported`）后思考控件整体从 DOM 移除，不是置灰；切回 `gpt-6.3-astra` 后 `低/高` 恢复；DSH 模型列表来自宿主目录 `DeepSeek-R1 / DeepSeek-V3` |
| UX-03 | 跨厂商统一体验 | 通过 | 左侧栏同一列表混排 `CX 梳理 Alpha.2 统一工作台边界`、`CX 审阅接口契约设计`、`DS DeepSeek Harness 跨厂商对话协议对比`，均带双字母徽标与状态点；两类会话共用 `<UnifiedSessionView />` 排版 |
| UX-04 | AGY 门禁诚实展示 | 通过 | Agent 选择器「暂不可用」区显示 `Antigravity · 安全隔离门禁阻断 · 查看原因`；状态条弹层显示「暂不可用 · 安全隔离门禁阻断」与固定人话原因；无绕过入口，未触发额度查询 |
| UX-05 | 零工程术语泄漏 | 通过 | 在首页、Agent 选择器、Agent 状态弹层、设置（通用 / Agent 与账户 / 安全与权限）四处扫描 `document.body.innerText`：`ACP`/`PID`/`Runtime ID`/`Medium IL`/`strictMediumVerified`/`Pool`/`policy=null`/`LIBRAVION_AGY_ISOLATION_PROVEN`/`fixture`/`SQLite`/`UNKNOWN` 全部为 `false` |
| UX-06 | 异常退出诚实表达 | 通过 | 模拟本地进程退出码 137：消息流内联红色错误卡「本地 Agent 进程已意外退出（退出码 137）… 当前执行已中断，无法自动续跑」，提供「重新连接 Codex」「查看诊断」；全文无「暂停 / 可恢复」 |
| UX-07 | 未准入能力不伪装 | 通过 | `设置 › 安全与权限` 逐条列出：纯文本对话「已准入」；工程写入 / 自动派工 / 云端接力「尚未正式准入」；Antigravity「安全门禁阻断」；无任何假开关 |
| UX-08 | 后台运行可见性 | 通过 | 两场不同 Agent 会话并行时，顶栏胶囊显示「2 运行中」；抽屉「运行中 · 2」列出 Codex 与 DeepSeek Harness 两条，各带「打开 / 停止」；侧栏状态点同步 |
| UX-09 | 诊断取证不断链 | 通过 | `设置 › 诊断（开发者）` 保留 Runtime ID、PID、IL、严格 Medium IL、Cancel/Ack、AGY 隔离标志、Provider 启动次数与 Control Center 7 项只读观测（Pools / Policy / Quota / Agents / Decision / Reservations / Usage）+ Inspect；「复制诊断包」点击后回执「诊断包已复制到剪贴板」 |
| UX-10 | 品牌视觉一致性 | 通过 | 深色与浅色两套 Token 取自 `02 · Cobalt Anchor`；浅色实测 `--bg #FFFFFF`、侧栏 `#F4F6FA`、正文 `#101218`、`--brand-primary #2541B2`；字体栈以 `Inter` 起始；标识复用仓库既有 A-02 · Balanced 双 L 资源；无发光 / 渐变 / 3D |

## 4. 已知遗留（仅 P1 / P2 计划内事项）

1. **DeepSeek Account 授权额度会话并入统一列表（P1）**：统一会话列表的 DSH 来源为持久多 Agent 宿主；`dsh_live`（DeepSeek Account，独立一次性授权额度）的会话仍保留在诊断页面板，尚未并入统一列表。
2. **完整收件箱审批流（P1）**：侧栏「收件箱」当前只展示真实存在的待确认事项与前往入口，审批 / 复核 / 验收的完整流转未实现。
3. **项目与任务工作流（P2）**：项目为通用容器（仓库与本地目录可选绑定），侧栏项目树、项目任务视图与三轴徽章仅保留扩展位。
4. **`Ctrl+K` 全局搜索（P1）**：当前实现为侧栏会话过滤面板，未做跨对象命令面板。
5. **会话接力（P1）**：「用其他 Agent 继续」分叉未实现，会话固定单 Agent。

## 5. 验证范围与限制

- 浏览器验收驱动的是真实 `Desktop.tsx` 与全部 Alpha.2 组件，但 **Tauri IPC 为桩实现**：真实 Rust 宿主（Codex / DSH 进程启动、Antigravity 隔离判定、SQLite 读回）未被实机驱动，本轮未产出真实 Provider 调用证据。
- `continuity` / `scheduler` 观测在桩环境恒为 `Not Loaded`，诊断页的观测**渲染路径**已验证，**数据内容**以真实后端为准。
- Codex 会话列表受后端 `store.rs` 契约限制：`workspace` 只返回当前项目下的会话与当前选中会话的 turns，因此统一列表中的 Codex 会话按项目过滤，`needs_human` 状态只归属于当前选中会话。
- 窄窗层级（<1024px 浮层侧栏 / 覆盖式抽屉）已写入 CSS 断点，未在本次浏览器环境中做视觉核验（浏览器窗口尺寸不可控）。
- 已按 Human 授权推送任务分支 `origin/minimax/ux-001-alpha2-p0` 并创建 Draft PR [#24](https://github.com/waynewayne893/Libravion/pull/24)。PR 的 base 为经核验输入基线 `dsh/mvp-triple-agent-connection-001`；以 `main` 为 base 会连带 48 个与 P0 无关的未合入提交，等同于把 dsh 谱系并入 `main`（R3），未获单独授权。独立复核与人工验收待另行发起。

## 6. Alpha.2 P0 收敛修复（第二轮，审查基线 `b8d67bc2`）

| # | 修复项 | 落点 | 证据 |
| --- | --- | --- | --- |
| 1 | DSH 新建会话失败必须停止发送，禁止回退旧会话；模型与思考强度作用于实际新建的会话 | `Desktop.tsx` `startDshSession` / `applyDshSelection(target)` | 宿主拒绝 `op:'new'` 时直接失败并提示「已停止发送，未向任何既有会话发送内容」，不再回退到 `dshSessions[0]`；模型/强度在发送前写入新会话 id |
| 2 | 运行中停止不得被普通 busy 门禁拦截；取消登记 ≠ 确认停止 | `previewHost.ts` 独立的 `cancel()` 通道，绕过 single-flight 门禁 | 停止按钮在轮次进行中可见可点；已登记后按钮显示「取消已登记，等待原生终态」并禁用 |
| 3 | 恢复 DSH 人工重连、历史会话恢复、UNKNOWN 只读核对与解锁 | `Desktop.tsx` `connectDsh` / `disconnectDsh` / `resumeDshSession` / `reconcileDshSession`，经 `UnifiedSessionView` 的 actions 槽呈现 | 会话视图同时提供「连接 DeepSeek Harness」「恢复原会话」「只读核对并解除本地锁」 |
| 4 | 发送按钮与 Enter 统一能力/连接/忙碌检查；失败保留输入；兼容中文输入法；禁止未就绪发送与重复发送 | `Alpha2App.tsx` `composerReady` + `sendingRef`；`HomeComposer.tsx` 与 `UnifiedSessionView.tsx` 的 `isComposing` 守卫 | IME 组合期间 Enter 不发送；失败保留输入且停留首页；未连接时按钮禁用且 Enter 不发送；成功只发送一次 |
| 5 | 跨 Agent 新会话切换、会话选中状态与后台消息显示 | `Desktop.tsx` `sessionOverride` / `streamingSessionId`；`unifiedSession.ts` 只把 turns 归属当前选中会话 | 切换会话时旧会话的消息不再串台；后台轮次的流式文本只出现在其所属会话 |

对应回归用例见 `apps/desktop/test/alpha2-unified-workspace.test.mjs` 与 `apps/desktop/test/desktop-connection.test.mjs`。

## 7. 完整桌面端回归测试

`npm test` 现运行**全部**桌面端用例（此前只跑 `mock.test.mjs`）：

```
npm test  ->  node --test "test/*.test.mjs"
tests 97   pass 97   fail 0   duration_ms 12388
```

旧页面用例的迁移去向：

| 旧用例 | 去向 |
| --- | --- |
| `native-preview.test.mjs`（已删除） | `alpha2-agent-gate.test.mjs`：宿主模型助手断言保留；Antigravity 门禁改在 Agent 选择器与能力清单中验证（用户文案不得出现后端门禁原文，且没有任何启用/跳过/绕过控件） |
| `dsh-native-ui.test.mjs` / `dsh-native-ui-async.test.mjs` | 改为渲染 `DshFixtureDiagnostics`（原 `DshNativePanel` 的离线 fixture 诊断部分，现位于诊断页） |
| `desktop-connection.test.mjs` / `desktop-no-provider.test.mjs` | 断言 Alpha.2 外壳：无四模式切换、无手动连接按钮、状态条显示连接状态、诊断页保留无 Provider 提示与 Provider 启动计数 |
| `desktop-form-context.test.mjs` | 先进入项目视图再操作 Goals & Tasks（该面板现位于项目视图） |
| `reasoning.test.mjs` / `runtime.test.mjs` / `scheduler.test.mjs` / `harness.test.mjs` | 源代码扫描断言改指新的落点（`AgentPicker.tsx` / `UnifiedSessionView.tsx` / `Alpha2App.tsx`），并新增「Alpha.2 不得回归四模式切换与常驻门禁横幅」的断言 |

## 8. Windows Release 构建与 Alpha.2 产物

### 8.1 原生宿主：本机策略阻断（未完成）

| 证据 | 结果 |
| --- | --- |
| `cl.exe -c -Fo<out>.o` | `fatal error C1083: 无法打开编译器生成的文件 … Permission denied`（在 `D:\lvbuild` 全新目录同样失败） |
| `link.exe /OUT:<exe>` | `LINK : fatal error LNK1104: 无法打开文件` |
| 在桌面终端（cmd.exe）内执行同一命令 | 同样失败 → 属宿主文件写入策略，不是 bash 沙箱限制 |
| `rustc --emit=obj` | 成功 → 仅 MSVC 编译器与链接器被拦截 |
| 缓存的 C 构建产物 | 各 `target` 树中的 `vswom-sys` 目录已被移除，`cargo build` 必须重新调用 `cl.exe` |

因此本机无法产出 `Libravion.exe`。完整构建步骤已固化在 `apps/desktop/scripts/build-windows-release.ps1`（离线 cargo、MSVC/SDK 环境、目标目录、前端构建），在允许写二进制产物的机器上执行即可补出宿主。

### 8.2 已产出的 Alpha.2 产物

`personal-alpha/v0.1.0-alpha.2/`：

| 内容 | 说明 |
| --- | --- |
| `frontend/` | Alpha.2 生产构建产物（`npm run build` 输出，与将嵌入宿主的同一份前端） |
| `SHA256SUMS.txt` / `ZIP-SHA256.txt` | 校验文件，已抽样复核一致 |
| `build/` | 补出原生宿主的构建脚本与包清单 |
| `WINDOWS-PERSONAL-ALPHA.md` | 交付说明与原生宿主状态 |
| `Libravion-0.1.0-alpha.2-frontend-bundle.zip` | 便携压缩包 |

`personal-alpha/v0.1.0-alpha.1/` **未被覆盖或改动**（`Libravion.exe` 时间戳保持不变），其中的 `workspace-v1` 用户数据未触碰。

## 9. 本轮验证范围与限制

- 组件级回归 97 例全部通过，覆盖本轮全部修复项；它们渲染真实的 `Alpha2App` / `UnifiedSessionView` / `HomeComposer` / `AgentPicker` 与真实能力清单层，只桩化 Tauri IPC。
- **原生宿主未实机运行**：本机 MSVC 编译器与链接器被宿主策略拦截（见 8.1），无法产出 `Libravion.exe`，因此以真实账户驱动 Codex / DeepSeek Harness 的桌面端端到端验证**未完成**；已验证的是前端生产构建产物与上述组件级回归。
- 修复后的浏览器复检未重跑：Chrome 的 MiniMax Code 扩展在构建排障过程中断开连接，无法再驱动页面；同等的界面行为由组件级回归覆盖。
- `dsh_live`（DeepSeek Account 授权额度）路径仍保留在诊断页，其会话尚未并入统一会话列表（计划内 P1）。
