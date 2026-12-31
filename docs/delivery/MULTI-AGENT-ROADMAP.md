# Libravion 原生多 Agent 路线与复用矩阵

　　从 Build 686 的 `175eaa65962408956ac41db9e66d91c719ac8e9a` 独立演进。继承 ADR-01 至 ADR-05、[复用图](../open-source/REUSE-MAP.md)与[登记](../open-source/INTEGRATION-REGISTER.md)。沿用 Rust、Tauri、SQLite、React、TypeScript 与现有锁文件。无新增推理循环、云服务、浏览器驱动、调度进程或跨端同步。进度见[实施状态](MULTI-AGENT-IMPLEMENTATION-STATUS.md)，空间衔接见[前端契约](MULTI-AGENT-FRONTEND-CONTRACT.md)。

## Build 686 复用矩阵

| 能力 | 已有实现 | 需要补齐或限制 |
| --- | --- | --- |
| A · 原生执行 | provider_driver、agent_adapter、native_preview、runtime、stop 统一 App Server 与 ACP。Desktop.workflowDestinations 和 resolveDispatch 复查选定会话、目录版本、模型与运行时 | 五个产品身份不等于五个可发实例。Grok Build 经 cursor-agent，仅保留实际可用操作。Mac 上 DeepSeek、MiniMax、Grok 的消息计费门禁关闭。补齐实例及尝试观测，DeepSeek 限定账户 Flash |
| B · 流程 | workflow.rs 事务入口，engine、validation、queue、planner、editing、dependencies 负责 DAG、角色、等待、并发、重试、时限、主备、盲算、返工和单次建议委派 | 保留本地自动推进和逐次授权。添加受控摘录、人工选路。普通复核与相同输入独立复算分列 |
| B · 证据 | dispatch、ledger、receipt、interlock、native_preview/workflow_barrier 与原生账本核对，预览一次有效，UNKNOWN 占用不释放 | 原真实测试沿用旧验收步骤，需要恢复两个 submitted 断点。分开宿主登记与开始执行。停止后仍须核实在途请求 |
| C · 资料 | project_context 的版本、来源、撤销、Git 与文件引用、node_inputs 选材、transfer 兑换及 relay 人工接续卡 | 直接依赖默认进入预览。新增摘录节点限制共享范围，支持已验收成果的版本化复用与撤销，保留私有会话边界 |
| D · Energy | routing.catalog 按项目近 32 个已结请求和全部在途统计，native/quota/evidence 提供独立来源、时效和重置观测 | 回复数不能作验收率。补齐项目轮次预算、已核额度建议与人工接棒。额度信息不能生成付费授权 |
| E · 空间 | UniverseView、Spatial Pod、adapters、desktopBinding 已读工作流和项目资料，支持会话跳转 | DesktopUniverse 缺少三个写意图。目标状态不足以证明依赖。接入相同的 Editor、Run、useRun、Handoff 与实时回读，保留只读投影 |
| F · 星座 | universe/templates 的布局导入导出，workflow/templates 的四个草稿，现有 plan 校验 | 提供版本化、可审阅的协作结构，隔离项目文本、真实会话与授权，导入预算归零 |

## 持久化与恢复

　　保留 SQLite v14、事务锁、现有迁移前备份及签发约束。workflows 保存项目和 revision，workflow_events 追加决策依据，workflow_attempts 唯一绑定请求、尝试、会话和输入摘要。workflow_previews 只在本地短暂存在。执行身份和可选新功能采用独立命名的版本化扩展表，旧数据无对应行时显示未知。若要改变原表语义，需单独升级 schema 和安装器兼容策略，不能在本分支放宽旧版本门禁。

　　`workflow_execution_v1` 在派发登记的同一事务按需创建，外键绑定工作流、节点和尝试序号，读取时再匹配请求、项目、Agent 和会话。仅记录运行身份和首个进展标记。提交、验收、失败和未知状态仍由原账本裁决。

　　`workflow_publications_v1` 用独立序号和摘要绑定 v11 项目条目、版本、原始会话轮次与 v13 任务尝试。仅在完整流程通过后，由人工选定摘录并与事件同事务保存。按引用向前逐级核对原生回执、原始决策、项目、版本、摘要与会话归属。验收撤销、原文改变、会话归档或资料修订后，旧引用与派生摘要不能再发送。历史保留在本机，厂商已收到的内容无法撤回。

　　`workflow/follow_up.rs` 仅在首次人工审批前保留一次补查选择。原依赖不动，追加已核对的人工摘录与一项补查，沿用现有依赖、证据和审批字段。上游并行结果不自动取舍，独立复核排除全部上游主选、备用和实际参与者，人工补证不消耗 Agent 轮次。流程暂停、拦截、未知、过期、深度超限或权限不足时不能补查派发。

　　`workflow_project_limits_v1` 按修订追加本项目累计轮次和同时在途数上限。默认沿用每个工作流自己的限制。项目用量取全部已登记尝试，一次一条，失败不退，未知直到核对前仍在途。额度变更会作废同项目预览。派发登记事务核对项目与流程两项限制，写入传输前再检查设置版本。上限调低不能撤回已发送的请求。旧客户端不识别扩展表，预算仅在本开发线内生效。

　　`workflow_requirements_v1` 将复杂度、角色相关的模型偏好与项目、流程和节点绑定。保留旧版快照结构，修改草稿时同事务替换。建议复用已观察的会话、目录、原生额度和路由。模型规划与低成本执行由人标定，不推测价格。按相同请求最后一次人工决定核算验收率，独立显示回复与时长。

　　星座 v2 采用 `workflow/constellation.rs` 和 `workflow/collaboration.ts` 的封闭结构。复用工作流的依赖校验、独立复算、原生输入与验收核查。可从内置双 Agent 复核或本人批准的流程生成零轮次草稿。v1 继续布局复用，公共导入导出剔除自定义文字。接收项目保留自己的预算和权限。

　　`workflow_methods_v1` 记录来源项目对本机其他项目的逐项共享决定。只从经确认的流程结构选取固定检查步骤，发布时复核来源，兑换时核对封存摘要、接收项目、来源版本和完成状态，不读取其他项目文件或会话。主动撤回、来源版本变更或状态失效时拒绝继续使用。已发送文字不能远程撤回。

　　从进程中断恢复时清理预览，以原生持久化记录核销，不能证明未送达时仅允许对账或记录隔离。恢复不会自动继续。项目资料按条目 ID、版本、来源摘要和当前归属复查。模板不能承载权限，额度读数不能充当许可。

## 验证顺序

1. 固定输入，核查源码、基线构建及接口契约。
2. 以合成 App Server 和 ACP 跑两轮，校验原文、摘录、越权、重放与重启。隔离验证通过后单独申请一次 Codex 与 Antigravity 订阅联测。
3. 用桌面 React 组件、隔离命令管道和两种窗口检查目标、操作、项目切换、刷新、会话、错误和权限失效。运行入口为 `harness/universe-native-check.mjs`，仅使用测试二进制与脚本对端。
4. 测试来源变化、跨流程复用与撤销、人工分支、并发冲突、崩溃和启动恢复。
5. 测试时效、额度未知、不可用会话、项目预算、优先与备用排序及停止互锁。
6. 验证星座往返、拒绝敏感输入、导入无授权。跑全量离线测试、构建、平台检查、性能样本与许可证检查。远端仅发布本开发分支和 Draft PR。

　　交付前分别记录原生窗口与隔离双端结果。SQLite 负载用例在优化测试构建中限定同一份合成输入、50 次读取、逐字节结果核对与写计数不变。只作同机比较，保留异常样本，不以时延决定授权或成功。

　　发送前最后一次核对使用进程内登记票据，同时检查会话、运行时、模型、推理选项与目录版本。票据不可经 IPC 创建。展示时可选观测损坏只影响相应能力，不能掩盖未结请求或豁免占用。数据库保存既有状态枚举，队列和拓扑单独投影原生进度。
