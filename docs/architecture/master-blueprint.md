# Libravion Master Blueprint

当前阶段为 Product Design 收尾与 Master Blueprint 启动。各项设计均标为 **PROPOSED**，需要运行或工程证据的能力标为 **UNVERIFIED**。设计界面以 [v0.2 Complete](../design/README.md) 为候选依据。具体技术选型、供应商能力、实施任务和部署由 Human 另行决策。

| 编号 | 蓝图 | PROPOSED | UNVERIFIED |
| --- | --- | --- | --- |
| BP-001 | Product Principles | Cloud-first、Local-optional、Provider-independent。软件工程采用 GitHub-first，保留通用 Workspace。初期复用现有资源，新增付费服务器或额外 API 支出须单独授权。 | 既有运行环境的配额、可用能力、费用和可移植性。 |
| BP-002 | Universal Workspace | 默认通用 Workspace。专业 Control Center 按需进入。日常会话可独立于受治理工程项目。 | 两个界面切换时的会话状态一致性和恢复。 |
| BP-003 | Session Manager | 每个 Agent Session 对应独立工作标签。分别记录交互方式、实际执行位置和存储位置，支持 Structured Chat、Terminal、External Session。 | 多会话隔离、断线恢复、外部会话状态及权限。 |
| BP-004 | Agent Adapter & Runtime | 为不同 Agent 统一描述能力、授权、执行位置和证据，按实际能力调用 Provider 的原生运行方式。 | 适配器兼容性、账户权益、取消行为及本地和云端隔离。 |
| BP-005 | Storage & Artifact | 记录产物来源、位置、访问范围、版本和内容哈希。工程交付引用固定 GitHub SHA 与可追溯证据。 | 跨位置读取、保留期限、恢复和访问控制。 |
| BP-006 | Governance & Resource Scheduler | Human 最终裁决。受治理项目只有一个有效协调者。先验证授权和资源状态，再分派或接管。 | 排他、并发限制、资源对账及未知状态下的接管。 |
| BP-007 | Workflow Engine | 用统一任务契约记录输入、授权、验收、执行及独立审查。优先由确定性程序负责状态管理、去重和证据核验。 | 任务排他、重放保护、异常恢复及跨节点状态一致性。 |
| BP-008 | Event Bus | 用有来源的事件传递状态和证据，工程事件以 GitHub 记录为锚点。按事件身份核验重复投递。 | Provider 事件覆盖、乱序、重复、丢失及原始事件留存。 |
| BP-009 | Workflow Builder | 在通用项目内编辑工作流，明确步骤依赖、人工批准、交付接口与审查要求。 | 工作流表示、编辑与执行的一致性、契约升级。 |
| BP-010 | Cloud Continuity | 优先使用现有云端能力维持会话与任务接续。对依赖本地的步骤记录可用性、恢复条件与交接证据。 | 本机关机时的持续运行、远程接续、产物回传及灾难恢复。 |

## 候选角色和协作路径

- Human 掌握最终决策、授权和验收。Codex 是首选工程协调者，Antigravity 是备用。协调者按项目配置，切换遵循[工程协作规则](../../AGENTS.md)。
- MiniMax 与 DeepSeek Harness 是同级候选执行节点，按经核验的能力与授权派工。ChatGPT 按需提供外部顾问意见。节点可用性、接管及权限均为 **UNVERIFIED**。
- 跨 Agent 工程协作采用统一任务契约、事件驱动、GitHub 交付和独立审查。继承 [WF5 共享契约](../v5/shared-contract.md)中的任务身份、授权与证据原则，具体协议适配另行审查。
