Apple 芯片 Mac 个人工程候选版（0.2.0-preview.12）

- 直接继承已签名 Build 434（`de16e46b8c7f26afe65d4faa3bfcb8d29da43bce`），保留原 PR #63 及其他执行者的独立分支。
- 五个产品入口：Codex、Antigravity、DeepSeek Harness、MiniMax Code、Grok Build。Grok Build 复用已核验的 `cursor-agent` 运行时；保留历史 Cursor / grok-build 身份与会话，不虚构认证或重复额度。
- 修复 Mac Personal ACP 根进程退出但进程组仍存在时错误释放 marker、直接关闭/断开状态锁重入。未确认退出继续阻止重连及更新；不将进程组退出等同于全部后代退出。
- Mac Personal ACP 的 DSH、MiniMax Code、Grok Build 连接和会话准备保留；订阅计费未证实前两条发送路径均拒绝，不启用付费 API。AGY 既有订阅/实时额度检查保留。
- 移除未使用的第二生产 ACP 调度入口；历史独立 marker 阻止主工作台重连及更新，不自动解锁。
- 本机前端 675/675、类型检查和生产构建通过；桌面配置 3/3；本人 ARM64 ACP 专项 12/12，2 项真实 Provider 测试未执行。完整 Mac/Windows CI 及签名构建待候选回执。
- 保持 AUTH-B3 REJECTED、AUTH-B4-T1A HOLD、REVIEWED_HUMAN_PTY = false。
- 本版本仅生成签名更新候选，不创建或发布 Release，不更换签名密钥。真实应用内更新、GUI 双 Agent 接续、持续性及最终验收待 Human 单独批准后执行。
