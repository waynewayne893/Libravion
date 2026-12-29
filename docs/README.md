# Libravion 文档

[产品与安装](../README.md) · [Personal Stable 01 目标](GOAL.md) · [架构](architecture/personal-stable.md) · [协作边界](../AGENTS.md) · [开发交接](../HANDOFF.md) · [开源致谢](../ACKNOWLEDGEMENTS.md) · [复用地图](open-source/REUSE-MAP.md) · [资产登记](open-source/INTEGRATION-REGISTER.md) · [三类致谢名单](open-source/OPEN-SOURCE-ACKNOWLEDGEMENTS-REGISTRY.md) · [PR #71/#72 冲突与集成方案](open-source/PR71-PR72-CONFLICT-AND-INTEGRATION-PLAN.md) · [SBOM](open-source/sbom.cdx.json)

当前执行入口为 [Issue #49](https://github.com/waynewayne893/Libravion/issues/49)。旧文档中的版本、授权和验收结论只适用于记录中的范围。

## 历史设计与交付

保留 [Build 288 时的首页](https://github.com/waynewayne893/Libravion/blob/88862ff7b2355dc6c1990566943965e002ce18ad/README.md)、[治理规则](https://github.com/waynewayne893/Libravion/blob/88862ff7b2355dc6c1990566943965e002ce18ad/AGENTS.md)、[开发交接](https://github.com/waynewayne893/Libravion/blob/88862ff7b2355dc6c1990566943965e002ce18ad/HANDOFF.md)和[文档索引](https://github.com/waynewayne893/Libravion/blob/88862ff7b2355dc6c1990566943965e002ce18ad/docs/README.md)。[Windows 与 macOS 历史对照](delivery/macos-workbench/WINDOWS-MACOS-FEATURE-PARITY.md)可用于追溯功能来源。

| 历史入口 | 记录范围 |
| --- | --- |
| [设计归档](design/README.md) | v0.2 Complete、品牌母版、版本优先级与本地归档校验。 |
| [Master Blueprint](architecture/master-blueprint.md) | BP-001 至 BP-010，技术蓝图候选。 |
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
