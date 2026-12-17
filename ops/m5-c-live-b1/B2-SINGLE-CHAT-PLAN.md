# B-2 · 单次真实聊天验证方案（待 Human 单独授权）

前置：B-1 attempt 2 通过独立复核，且 Human 针对固定宿主/时间窗/预算另行书面授权。APPROVED_MANIFEST_SHA256 仍为 None，必须在新候选上重新固定并重编 EXE。

## 授权要素（缺一不可）

- 固定宿主版本与候选 SHA、起止时间窗、隔离目录绝对路径。
- 既有 DeepSeek Account 模式；不切换 API 模式、不购买额度、不接入 Desktop 私有 loopback Host。
- 至多 1 次短文本推理；活动取消若需第二次推理，必须单独列出次数与授权。
- 允许的只读元数据范围与 effective.yml 测量范围。

## 执行

1. 以固定 approval.json（预算、时间窗、凭据引用、report 全部字段）启动宿主。
2. initialize → session/new → 选择模型与思考强度 → 发送一条短文本。
3. 记录首个增量、usage、终态与落盘；确认 stopConfirmed 语义未被 ACK/close/end_turn 冒充。
4. 断开并确认 Job ActiveProcesses=0；新进程 session/resume 不重发，对账一致。
5. 异常即停，不重试。

## 证据

process.json、protocol.json、normalized.json、layout.json、原始日志与逐项 SHA-256；Provider 计量与账单若无独立来源，一律记 UNKNOWN。
