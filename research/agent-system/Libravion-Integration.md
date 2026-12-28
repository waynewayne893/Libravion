# Libravion 最小集成 · 只提供建议

　　**建议接入点是现有工作流草稿的检查与比较。** 先由 Human 在原生工作台使用 [Task Relay](task-relay/SKILL.md)。只有在同类任务频繁遇到交接、遗漏和工期判断问题后，再考虑内嵌只读建议。无需新增会话库、工作流引擎、账号管理器、后台服务或自动派发。

**更新**　[Build 320 合同与实测](Agent-System-Engineering-Feedback.md) 已覆盖配对复算，当前 bridge 兼容普通旧图和新定义。以下保留 Build 318 的历史设计。

## 这次核到哪里

| 事实来源 | 可以依赖的范围 |
|---|---|
| 本机只读 HEAD `efaf2e1cfc79b86dc90578401bba05f5823ff3c2` 的 `docs/history/v4/archive.md` 与 `docs/v5/shared-contract.md` | V4 只提供历史经验。V5 草案给出唯一所有者、阶段尝试、启动意图、未知占用和独立验收。按这些原则防重复，不能据草案认定有跨端原子锁 |
| [#52](https://github.com/waynewayne893/Libravion/pull/52) 和[合入记录](https://github.com/waynewayne893/Libravion/commit/a96aa91b6ac25ba6c38860958d84385b6aa65582) | Build 308 为集成基线。旧版研究引用的候选已前移 |
| [#55](https://github.com/waynewayne893/Libravion/pull/55) 固定 `1f0def67a4bcb18a814612e4665c9c057e0e041d` 的 [Goal](https://github.com/kody1126/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/docs/GOAL.md)、[交接](https://github.com/kody1126/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/HANDOFF.md)、[架构](https://github.com/kody1126/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/docs/architecture/personal-stable.md) | 抽查时为新草稿。目标强调真实用量与跨项目上下文接续。早期 HANDOFF 仍有 SQLite v12 说明，PR 叙述写 v13。禁止据其任一版本直读或改库，只依赖公开类型轮廓。Antigravity 受限适配存在源码与静态说明，未证明真实两端交接 |
| [工作流类型](https://github.com/kody1126/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src/workflow/contract.ts)、[原有提案](https://github.com/kody1126/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src-tauri/src/workflow/planner.rs)、[校验](https://github.com/kody1126/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src-tauri/src/workflow/validation.rs) | 已有 Definition、NodeSpec、Policy、审批、修订号、事件与控制动作。模拟器的 depth 是委派深度，宿主 maxDepth 是 DAG 层数，必须分别计算 |
| [消息组装与准入](https://github.com/kody1126/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src-tauri/src/workflow/dispatch.rs)、[前端驱动](https://github.com/kody1126/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src/providers/driver.ts)、[宿主驱动](https://github.com/kody1126/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src-tauri/src/provider_driver.rs) | 直接依赖的结果、证据、来源和尝试会进入消息。发送前绑定工作流与预览，取消保留原生语义。以上均为静态检查，未运行 Kody 的程序 |

## 今天可以用的桥接检查

~~~bash
python3 -I -B bridge.py
# 有人工整理的脱敏 Definition 副本时，后面依次给盲审节点和一个或多个生产节点
python3 -I -B bridge.py sanitized-definition.json check produce
~~~

　　首条命令内置两个合成定义。第二条为接口示例，文件须为所列版本的纯 Definition，不能拿 Flow、产品库、真实对话或整个导出目录替代。可用 `bridge.demo(True)` 查看结构。核对 id、kind、dependsOn、agent 与轮次、深度及比对节点。输出只回节点编号、问题、层次和本地定义指纹，不回显正文。ID 也应先脱敏。桥接检查器没有校验全部文本、链接和权限，不是正式宿主校验器。

| 合成用例 | 观察 | 处理 |
|---|---|---|
| input → produce → check → compare | 两个 Agent 节点只给一轮，且检查者可直接读答案 | 缺口应提示，禁止为此自动加额度。若检查是看候选找缺陷，保留依赖并明确属于非盲审 |
| input → produce、input → check，两者再汇合到 compare | 给两轮后不再缺轮，原答案不经依赖直传，仍提示两个 UNASSIGNED | 只表示图满足指定条件。历史会话、共同摘要和同源工具仍可能泄露。需新隔离上下文和冻结输入 |

　　`dependency_layers` 只展示依赖层。实际允许并行的数量取宿主并发、共享额度、资源锁和许可的交集。`minimum_agent_turns` 只数 Agent 节点，重试和实际用量另计。输入与输出摘要不代替宿主 DispatchPreview.digest。

## 将来只加一个纯函数

1. **输入**　由宿主就地提供脱敏 Definition、projectId、flow.id 与 revision、显式选择的能力证据、剩余预算区间和审核意图。工作流为空或只有一项时不自动触发讨论。能力字段未知时只提示缺口。
2. **输出**　返还可忽略的警告、最小可行与最快两项对照、不可行原因、必要卡片 ID、证据缺口。现有 Proposal.reasons 可承载文本。任何修改先由 Human 在原编辑器接受，复用原校验。禁止合成请求号、额度或投递收据。
3. **失效**　修订、会话、账户、模型、工作区、授权范围、原始输入、余额窗口、Skill 或工具指纹一变，丢弃建议。送达依旧走宿主原生 preview、显式发送和回执。未知保留占用。Human 可在工作流查看、暂停、纠偏、停止，取消请求不代表实际完成。
4. **验收与退回**　先用合成副本测旧修订、超限、循环、错误接收者、输出泄露与未知退出。再在获准的两家真实客户端完成一次只读交接。任一未授权外发、重复动作或失效预览继续有效即停止，关闭建议入口，原工作流独立可用。

## 六个客户端的能力边界

　　契约列出的六个标识只是可选值。下表给出原生证据入口和首项核验，所有本轮可调度资格、订阅余量、可选模型和成功率均为**待实机核验**。安装、登录、同名命令、握手、可见模型、许可、调用和完成要逐项区分。

| 客户端 | 可能的路径 | 能进入候选集的证据 |
|---|---|---|
| Codex | [App Server](https://developers.openai.com/codex/app-server/)、[登录差异](https://developers.openai.com/codex/auth/) | 安装绑定、账户与工作区、订阅窗口、实际模型、原生停止与请求关联。拒绝静默切 API |
| Antigravity | [官方 ACP](https://antigravity.google/docs/ide/extensions/acp/) | #55 仍有限制。核对受信启动、稳定身份、费用和完整退出。与 AGY 正在执行的设计工作隔离 |
| DeepSeek Harness | [ACP 模块](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/acp/acp/README.md) | 确认实际包、profile、工具允许范围与扣费来源。协议允许不等于 Human 接受 |
| MiniMax Code | [官方项目](https://github.com/MiniMax-AI/minimax-code) | 确认 mcode 版本、是否隐式安装、订阅窗口、可用工具和终止。用量报告不能反推剩余额度 |
| Cursor | [原 CLI 入口](https://cursor.com/docs/cli/acp) | 原入口存在重定向风险。单独核对实际二进制、当前官方支持与身份，不与 Grok 合并 |
| Grok Build | [官方终端入口](https://docs.grok.com/build/overview) | 核实交互或无头运行、ACP 能力、审批和取消。不能从旧审阅经历推断当前 Mac 可用 |

　　[ACP](https://agentclientprotocol.com/protocol/v1/overview) 此处指 Agent Client Protocol，连接客户端与 Agent。Codex 可沿独立 App Server。[A2A](https://a2a-protocol.org/latest/specification/) 用于独立服务间任务和产物，现阶段无需常驻端点。[MCP](https://modelcontextprotocol.io/specification/latest/server/tools) 暴露工具，发现、许可和调用分别检查。三者均不提供跨供应商订阅互认。优先选 AI-Environment-Assets 中已有技能及配置声明，保留各客户端原生权限与认证。Task Relay 目录仅供独立选用，未安装，勿覆盖同名旧版。
