# Windows 安全 QA 脚本整改（WIN-SCR-001）

- Task: Issue #36 · 授权 [#36 comment 8065179998](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8065179998)
- 固定基线：WS02 `0b3921cd94787d9fb70647e4f31efe06e8a96868`（`apps/desktop/scripts/**` 不属于 T5/T6 文件集合）
- 分支：`minimax/macos-win-qa-scripts-001`

## 1 · 两个被报告的问题

| 脚本 | 问题 |
| --- | --- |
| `no-provider-gui-smoke.ps1` | **选择器已退役**：脚本点击 MVP-1B 的 `Native Preview` 按钮并断言 `Native Preview · 三 Agent 通用工作台`、`PERSISTENT PREVIEW`、`持久连接：自动初始化`、`auto send: OFF`、`Codex · 现有 Native`、`DeepSeek Harness · ACP Preview`、`Antigravity · ACP Preview` 等 —— 这些元素在 Alpha.2 外壳里**已不存在**（逐条对当前前端源码核对，18 条字面量中 16 条缺失）。 |
| `no-provider-gui-smoke.ps1` | **隔离不足**：只设置 `LIBRAVION_GUI_NO_PROVIDER=1`，没有设置 `LIBRAVION_DATA_ROOT` ⇒ 应用会落到 `%LOCALAPPDATA%\com.libravion.desktop`，即**操作者的真实数据目录**；`WEBVIEW2_USER_DATA_FOLDER` 指向候选目录；stdout/stderr 也写进候选目录（污染已发布校验和的目录）。 |
| `alpha2-triple-agent-gui-smoke.ps1` | **默认跑真实模式**：不设置无 Provider 开关 ⇒ 会**启动真实 Codex/DSH/AGY 进程**，且没有任何隔离。 |

## 2 · 整改

两个脚本都改为**先建立隔离、隔离不成立就在启动前 fail closed**（`Fail-Closed` ⇒ 打印 `ISOLATION CHECK FAILED` 并 `exit 3`，候选**从不被启动**）：

- `-DataRoot` 必须是绝对路径；默认取 `%TEMP%\libravion-*-smoke-<guid>`；
- 拒绝真实用户数据根 `%LOCALAPPDATA%\com.libravion.desktop`、拒绝 `LOCALAPPDATA` 之下的任何路径、拒绝候选目录本身；
- 强制设置 `LIBRAVION_DATA_ROOT` 与 `LIBRAVION_GUI_NO_PROVIDER=1`，并在启动前复核这两个环境变量确实到达进程环境；
- `WEBVIEW2_USER_DATA_FOLDER`、应用 stdout/stderr 与工作区断言全部改到隔离根内。

`alpha2-triple-agent-gui-smoke.ps1` 的**默认路径改为合成/无 Provider 安全路径**；真实 Provider 路径需要显式 `-AllowRealProviderMode` **且**必须显式给出 `-DataRoot`（否则 fail closed），并打印醒目告警；所有会启动真实 Provider 的断言（发送消息、Antigravity 会话落账、开发者诊断）都被关进 `$mode -eq 'Real'` 分支；合成路径改为断言「界面渲染、选择器列出 Antigravity、**零 Provider 进程**」。

`no-provider-gui-smoke.ps1` 的退役选择器替换为当前 Alpha.2 工作区的稳定钩子：`Agent 快捷栏`、`账户与设置`、`收件箱`、`无 Provider GUI 测试模式`；四个 `provider-starts-*` 计数断言（Codex/DSH/AGY/AGY Usage 全为 0）**原样保留**，它仍是这个 smoke 的安全断言。

## 3 · 验证（静态审计，不是原生 Windows 运行）

新增 `apps/desktop/scripts/windows-qa-scripts-audit.mjs`：在没有 Windows 主机、也没有候选二进制的前提下，机器可核对地检查「退役字面量全部消失」「preflight 在 `Start-Process` 之前」「无 Provider 开关与私有数据根始终设置」「WebView2 目录与日志留在隔离根内」「真实路径必须显式 opt-in 且真实断言被 gate」。

`node apps/desktop/scripts/windows-qa-scripts-audit.mjs` ⇒ **47 项检查 / 0 失败**。

**没有原生 Windows 运行，因此不宣称任何 Windows PASS**；脚本的真实执行仍需 Windows 主机与构建好的候选，由后续复核节点完成。

## 4 · 边界

- 只改 `apps/desktop/scripts/**`；未改任何前端、Rust、门禁或 schema。
- 未执行真实模式脚本；未运行任何 Windows 二进制；无真实 Provider、真实账本、凭据操作；未合并、未修改 main、未打标签、未发布、未进入 Stage 02。
