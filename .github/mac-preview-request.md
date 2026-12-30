Libravion 0.2.0 — 首个正式个人工作台发行版（macOS ARM64 / Windows x64）

- 冻结基线与完整集成：以 Build 530（PR #69）为可靠性冻结基线，直接整合 Kody 核心工程（PR #71）、MiniMax Meridian Atelier UI/UX（PR #73）及已验证的只读开源组件（PR #72 精选）。
- 统一个人 AI 工作台：完整接入 Codex、Antigravity、DeepSeek Harness、MiniMax、Grok Build 五个 Agent，按独立事实展示安装身份、本机许可、登录、模型、额度与对话限制；高级自主编排、递归委派、无人值守大型工程及跨设备分布式调度保持 HOLD。
- 可靠性与数据连续性：跨项目 ACP 会话隔离、未确认/中断/失败轮次区分、项目指纹与选定行摘录、MCP 项目引用、GitHub 只读证据、工作流提交与人工验收分离及完整退出互锁；保持 schemaVersion = 14 / persistenceVersion = 2 与 Build 440（0.2.0-preview.12）受控回滚兼容。
- 阅读与可视化体验：Markdown / KaTeX 数学公式 / 表格 / 长文本阅读位置记忆 / 一键复制带 LaTeX 源的回复；集成 lowlight + highlight.js 纯 JS 代码高亮、diff2html 纯解析差异视图、MiniSearch 中文双字分词会话搜索及只读 React Flow + dagre 工作流拓扑视图（Meridian Atelier 风格，列表视图默认）。
- 安全与信任边界：保持既有更新信任根（92BEA8DBFCF8719A）、capabilities.permissions = []、AUTH-B3 REJECTED、AUTH-B4-T1A HOLD、REVIEWED_HUMAN_PTY = false，以及 Gatekeeper 开启。不含 portable-pty、xterm、CodeMirror 写入或未审核的外部权限扩展。
- 分发说明：macOS ARM64 通过受控 Tauri Minisign 更新签名与 Build 440 既有更新通道分发；当前未附 Apple Developer ID 公证，升级前请确认冷备份已更新。
