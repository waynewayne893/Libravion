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
