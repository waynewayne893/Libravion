Libravion macOS ARM64 personal preview 0.2.0-preview.13

- 固定输入 Kody #65 Build 457 ca6b4d665f7797cd1ed947288b9e694fe45a1815，完整继承 #64 和 #63；本提交只新增固定签名候选工作流范围、发布说明，无产品源码变化。
- 五产品入口、Grok Build 与 legacy cursor-agent 真实身份、项目归档及会话本地改名、本地 Skill/MCP 与 GitHub 只读授权、MCP 退出与证据恢复、更新包身份绑定、受限额度新会话和 AGY 分组额度核验。
- 独立 macOS ARM64 前端 705/705、类型检查/生产构建通过；本地 MCP/Darwin 14/14（含真实进程证据、关闭与异常恢复）；86 项不受主机权限限制的定向原生通过。完整双平台 CI 和签名校验仍需候选回执；不将合成测试视为真实 Provider 通过。
- B3 REJECTED、B4-T1A HOLD、Human PTY false。未公开发布，未合并 main，真实 GUI 双 Agent 以及正式升级待独立验收。原信任链不变。尚无 Apple 公证。
