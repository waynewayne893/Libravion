# Libravion Mac 个人使用门禁重审与最小权限授权方案

对应 [#49](https://github.com/waynewayne893/Libravion/issues/49)。本文件严格区分永久拒绝门禁、受控个人运行替代方案及需 Human 集中签署的授权项；未擅自解除任何现有安全门禁。

## 1. 门禁状态总览

| 门禁 | 当前代码位置 | 现状 | 本轮方案 |
| --- | --- | --- | --- |
| **`AUTH-B3`** | 历史审计决策 | **REJECTED（永久）** | 维持拒绝，不再复用或申请恢复。 |
| **`MAC_PREVIEW_CLOSED`** | `native_preview/mod.rs:68,1663` | 既有路径默认关闭 | **不删除既有门禁**；新增独立的 `native_preview/mac_personal_acp.rs`（`MacPersonalAcpHost`），仅在用户通过原生确认弹窗**逐个显式授权**后，复用 `MacObservedAcp`（Darwin `ObserveOnlySession`）与实时额度保护运行。 |
| **`AUTH-B4-T1A`** | `harness.rs:14`, `engineering/mod.rs:16` | **HOLD** | 维持默认关闭；以下 §2 给出最小权限个人受控工程审批规格，待 Human 签署后方可按项目启用。 |
| **`REVIEWED_HUMAN_PTY`** | `human_terminal/policy.rs:21` | `false`（关闭） | 维持默认关闭；以下 §3 给出仅限 Human 操作的原生终端审批规格，待 Human 签署。 |

## 2. 个人使用最小权限方案（已实现部分 + 待审批部分）

### A. 本机 Agent 个人 ACP 运行（`mac_personal_acp.rs`）
- **逐 Agent 显式授权账本**：`<data_root>/.mac-personal-acp-opt-in.json`（权限 `0o600`、`O_NOFOLLOW_ANY`、原子写入 + 父目录 `fsync`），记录 `mode`（`isolated` / `personal`）与核验后的程序指纹。程序升级或摘要变更立即拒绝启动。
- **实时消费保护（Antigravity）**：每次 `session/prompt` 前执行 `agy usage --json` 分组校验；模型所属分组 `remaining_fraction <= 0.0` 或 `disabled == true` 或无法识别时**硬拦截**，防止静默动用额外 AI credits。
- **工具权限与进程边界**：聊天模式不传 `--dangerously-skip-permissions`，默认自动拒绝工具/文件/命令授权请求；复用 Darwin `ObserveOnlySession` 预执行身份屏障、独立进程组及持久化退出标记 `.mac-acp-active-<agent>`；接入 `updates.begin_agent_operation()` 防止更新中断运行。
- **集中待批项**：
  1. **Antigravity (`1.6.4`)**：已实测复用现有 Google 登录可在 `gemini-4-*`（周 84% / 5h 93%）完成 ACP 建连、切模型、流式返回、关闭与恢复。请 Human 在「Agent 与账户」确认启用个人模式（仅限 Gemini 分组）。
  2. **DeepSeek Harness (`0.3.0-rc.4`)**：已实测隔离 ACP 完整周期；若需真实对话，须批准使用个人 `~/.dsh` 及明确的 API 计费预算上限。
  3. **MiniMax Code (`0.9.2`)**：已实测 `--profile libravion-iso` 完全隔离不碰 `~/.minimax`；如需个人账号登录，请批准 `mcode --profile libravion-iso login` 或授权 `~/.minimax` 数据库迁移。
  4. **Cursor (`2026.12.15-99da7c2`)**：当前未登录，请 Human 先在终端执行 `cursor-agent login` 并确认订阅/按量边界；ACP v1 仅声明 `list/loadSession`，无 `resume/close`。
  5. **Grok Build**：`Grok Build.app` 为 Cursor 封装，`grok-build` 委托 `cursor-agent`，无独立官方运行接口；明确标记限制，不阻塞其他 Agent。

### B. `AUTH-B4-T1A` 个人受控工程（待 Human 签署）
- **最小权限边界**：仅限 Codex `0.179.0`；仅限项目已绑定的 Darwin `(volume_uuid, inode)` 目录；补丁上限 `32 KiB`，拒绝路径越界、`movePath`、截断审批；**逐项 SHA-256 摘要审批**（禁止自动放行）；崩溃后账本保留 `unknown` 并阻断目录重绑与更新。
- **实机前置已验证**：macOS `engineering` 目录核验、补丁解析、崩溃账本及 `updates` 互锁均已纳入 Rust 回归（通过）。

### C. `REVIEWED_HUMAN_PTY` 仅限 Human 的项目终端（待 Human 签署）
- **最小权限边界**：仅允许 Apple 签名 `/bin/bash`；绑定项目目录；每次打开须原生弹窗确认；无 Agent 接入、无命令注入 IPC、无自动重启；退出未确认时阻断目录重绑与应用更新。
- **实机前置已验证**：macOS `human_terminal` 10/10 单测通过。

### D. Skill 与 MCP 从「发现」到「授权使用」
- **Skill / MCP 显式附加（已实现）**：`local_resources/handoff.rs` 现已接入 `mac_personal_acp_request`（Codex + 全部 4 个 macOS ACP Agent 共享），最多 4 项 / 24 KiB，每次发送前弹窗确认并二次校验修订号。
- **MCP 只读握手探测（已实现）**：`local_resources/mcp_inspect.rs` 新增 `inspect_local_mcp`，仅允许对 `~/.codex/config.toml` 已声明的绝对路径 stdio MCP 在清空环境变量与原生弹窗确认后执行 `initialize` + `tools/list`（绝不调用 `tools/call`），完成后立即清理进程组。实机注记：本机 `codebase-memory-mcp 0.13.0` 已有活跃账号 daemon（`pid 78795`），隔离 `TMPDIR/HOME` 启动时会因 `CBM_CACHE_DIR` 不一致而安全拒绝（不侵入现有 daemon）。

## 3. Human 集中审批清单

- [ ] **审批 A**：将 `v0.2.0-preview.8`（含本轮 macOS 个人 ACP 运行与 MCP 只读探测）转为公开 Pre-release，以便直接从 Build 424 应用内升级（无需再下载 DMG）。
- [ ] **审批 B**：在 Build 423 → 424 验收完成后，决定是否开启 **个人受控工程（`AUTH-B4-T1A` 窄范围审批：仅限 Codex + 绑定项目目录 + 逐项摘要审批）**。
- [ ] **审批 C**：决定是否将 `REVIEWED_HUMAN_PTY` 置为 `true` 开启 **仅限 Human 的项目终端**。
- [ ] **审批 D（按需逐项）**：Cursor `cursor-agent login`；DSH `~/.dsh` API 预算上限；MiniMax `--profile libravion-iso login` 或 `~/.minimax` 迁移授权。
