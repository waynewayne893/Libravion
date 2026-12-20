# Libravion 项目文档

| 当前入口 | 内容与状态 |
| --- | --- |
| [产品概览](../README.md) | 云端优先的通用多智能体工作流基础设施，处于 Product Design 收尾阶段。 |
| [研发交接](../HANDOFF.md) | 任务基线、候选状态和待人工复核事项。 |
| [设计归档](design/README.md) | v0.2 Complete、品牌母版、版本优先级与本地归档校验。 |
| [Master Blueprint](architecture/master-blueprint.md) | BP-001 至 BP-010，技术蓝图候选。 |
| [工程治理](../AGENTS.md) | DB-01 权限与接续，DB-02 证据与验收。新任务使用[工程任务模板](../.github/ISSUE_TEMPLATE/engineering-task.md)。 |
| [Native Preview 候选（#23）](../apps/desktop/src-tauri/NATIVE_PREVIEW.md) | 持久连接三 Agent ACP Preview 的边界、固定启动规格、合成验证与限制；AGY 隔离未证明时独立阻断，生产准入仍 BLOCKED。 |
| [MVP-1B 验收证据（#23）](delivery/MVP-1B-TRIPLE-AGENT-CONNECTION.md) | 固定输入/候选 SHA、测试结果、产物哈希、已知限制、main 差异与独立复核步骤。 |
| [Track A · GitHub MCP 只读入口](delivery/TRACK-A-GITHUB-MCP-READONLY.md) | 项目级仓库绑定、默认关闭只读开关；仓库/Issue/PR/分支/提交五类官方远程 MCP 只读已接入产品并实网复核；本地目录绑定、Git 识别与三 Agent 真实 cwd/项目归属边界已有测试与说明。review/acceptance pending。 |
| [Track A 发布与更新通道](operations/TRACK-A-RELEASE-AND-UPDATES.md) | Stable / Preview 版本命名、Tauri Updater 签名发布、Draft 流程、回滚与数据保留；Asuka 集成交接。 |

## WF5 研究与历史

| 来源 | 接续入口 |
| --- | --- |
| WF5-Core | [架构](v5/architecture.md)、[决策](v5/decisions.md)、[风险](v5/risks.md)、[路线](v5/roadmap.md)及 [G0-003-A FIX05 固定快照](https://github.com/waynewayne893/Libravion/tree/57e070cac766a24ba446337b7a143b416c5493cf)。 |
| WF5-Bridge | [双轨分工](v5/tracks.md)、[共享契约](v5/shared-contract.md)、[B2 Mock](https://github.com/waynewayne893/Libravion/tree/c5ba2401d38fa6d07d80ed595b6de22bb701c595)、[B2 Integration FIX02](https://github.com/waynewayne893/Libravion/tree/b8dbdf258557c71550dcb134600471b98c91dd7a)及 [M03 研究](https://github.com/waynewayne893/Libravion/tree/4b8b92226e727385abc288f994b86e51ee0e4cef)。 |
| WF5 G0 文档基线 | [原任务](https://github.com/waynewayne893/Libravion/issues/3)、[合并记录](https://github.com/waynewayne893/Libravion/pull/4)及[固定输入](https://github.com/waynewayne893/Libravion/tree/ed637c00109c206803b13dba512c190bf22c820f)。 |
| V4 工程研究 | [V4 归档](history/v4/archive.md)、[首个云交接 PoC](poc/first-cloud-handoff.md)及 [DB-00-R01 冻结选型与来源](https://github.com/waynewayne893/Libravion/blob/ed637c00109c206803b13dba512c190bf22c820f/README.md)。 |
| V3 用户指南 | [历史原件](history/v3/PERSONAL-WORKFLOW-USER-GUIDE.md)。 |

这些研究按各自提交及验收记录解释。候选、Mock、限定验收和真实运行的范围沿用原记录。将研究资产纳入 Libravion 实现前，按工程规则核实许可、依赖、权限及可复用范围。
