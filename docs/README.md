# Libravion 中文文档

[English README](../README.md) · [下载预览版](https://github.com/waynewayne893/Libravion/releases) · [研发进度](https://github.com/waynewayne893/Libravion/issues/49)

> **v0.2.0 Stable（Build 561）已发布。** 首个正式个人工作台版本 [v0.2.0](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0)（Build 561，commit `50ddda0d`）已发布，`main` 分支已收敛 0.2.0 正式源码与 Apache-2.0 治理材料。高级自主编排、递归委派、无人值守大型工程、跨设备调度及 `AUTH-B3` / `AUTH-B4-T1A` / 交互式 PTY 继续保持 HOLD。

## 产品定位

Libravion 是统一、跨 Provider 的个人 AI 桌面工作台。面向学术研究、论文写作、经济与金融建模、数据分析、学习、商业探索、创作及软件开发。普通任务直接开启对话；需要多 Agent 协作时，由用户选择交接对象、审阅共享上下文并确认结果。不是模型网关，也不替代各厂商的账户、订阅或权限。

## 下载与安装

| 平台 | 最新公开预览 | 安装方式 |
| --- | --- | --- |
| macOS Apple Silicon (ARM64) | [Preview.12 / Build 440](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0-preview.12) | 面向已有可信预览安装的签名更新包；设置 → 软件更新 → 检查更新 → 更新并重启。首次安装 DMG 尚未公开，未获 Apple Developer ID 公证。 |
| Windows x64 | [Preview.4](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0-preview.4) | [Setup.exe 下载](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0-preview.4/Libravion_0.2.0-preview.4_x64-setup.exe)，需要 WebView2。更新包已签名，非 Authenticode 签名。 |

已验证 Mac Preview.10 → Preview.12 应用内更新及自动重启；更广泛的历史保留和异常恢复仍需实机验证。不要绕过系统安全机制。Mac 与 Windows 目前尚未实现发布版本与真实能力的完全对齐。

## 五 Agent 接入（Mac 公开版本口径）

| Agent | 已验证及剩余限制 |
| --- | --- |
| Codex | 原生 App Server，账户、额度、选模及一次真实 GUI 对话已验证；连续对话与完整恢复待进一步验收。 |
| Antigravity | ACP、CLI 发现及用量读取；原生双 Agent 测试有成功证据，已安装应用连接尝试失败，运行时状态仍未解决；安全恢复与真实 GUI 交接保持 HOLD。 |
| DeepSeek Harness | Adapter 与连接路径已有实现，真实 Mac 对话与计费待核验。 |
| MiniMax Code | Adapter 与运行时发现已实现，真实 Mac 对话、账户及计费待核验。 |
| Grok Build | 唯一产品入口，兼容已核验的 `cursor-agent` 后端。认证归属于实际后端，不意味着有独立 Grok 账户。真实发送仍受门禁限制，不再单设 Cursor 产品项。 |

独立会话、项目、搜索、历史、账户及活动面板已经进入预览。项目上下文、Skill 发现、MCP 声明、Git/GitHub 证据、人工接续与工作流在 Alpha 研发线逐步完善；真实 Skill/MCP 执行、通用工程写入与交互终端尚未普遍开放。原生测试与真实 GUI 验收分别记录。

查看[英文首页的产品界面截图](../README.md#workbench-preview)（实际产品组件的 WebKit 测试宿主截图，合成数据，不代表实时 Provider 运行）。

## 当前工程进展与路线

截至 2026-12-29，正式公开的 Mac 预览为 Build 440；[PR #66](https://github.com/waynewayne893/Libravion/pull/66) 的 Build 458 未发布，Build 470 和 471 已暂停交付。[Kody PR #65](https://github.com/waynewayne893/Libravion/pull/65) 的当前候选为 [Build 487 / Preview.14](https://github.com/kody1126/Libravion/commit/d8f3e97739aed6a9f29bdf98ada973b628f67e59)，尚未合并或发布。[Mac 与 Windows 原生 CI](https://github.com/waynewayne893/Libravion/actions/runs/52519388612) 通过，独立复验覆盖 54 个不同的原生定向用例；但[独立审查](https://github.com/waynewayne893/Libravion/pull/65#issuecomment-8187133641) 仍因工作流成果验收语义、可信签名和真实日用验收保持 HOLD；组合视觉随后已在临时集成中通过独立复验。[PR #68](https://github.com/waynewayne893/Libravion/pull/68) 的视觉测试增量已在两个固定候选的临时组合中通过独立视觉复验（前端 729 项、Chromium 窄窗 87 状态、原生 WKWebView 23 状态）。该验证不代表正式安装或合并，实际合入仍待审批。487 不是下载推荐。跟踪 [Issue #49](https://github.com/waynewayne893/Libravion/issues/49)，严格区分 CI、合成测试与真实日用验收。

Alpha 优先保障真实日用与基础可靠性：账户、项目、历史、人工跨 Agent 交接、停止、恢复和签名原位更新。Beta 再逐步扩充 Provider 和产品体验；复杂自主编队、递归委派、长期无人调度保持长期研究方向，不作为个人日用版交付条件。Stable 取决于实际使用与验收，不承诺日期。

## 构建与贡献

默认分支是公开文档基线，产品源码需检出固定发布 Tag 或经确认的研发分支。参见 [English README · Build from source](../README.md#build-from-source)。项目使用 Tauri 2、Rust、React/TypeScript、Vite 与 SQLite。按平台配置原生工具链，使用锁定依赖并保留回归证据。

通过 [Issues](https://github.com/waynewayne893/Libravion/issues) 提交问题或建议，说明平台、版本、复现及脱敏证据；遵循[工程规范](../AGENTS.md)和[任务模板](../.github/ISSUE_TEMPLATE/engineering-task.md)。安全漏洞请通过[安全政策](../SECURITY.md)所述私密渠道报告。本项目采用 **[Apache License, Version 2.0](../LICENSE)**（版权署名：`Brant Wayne (waynewayne893) and Libravion Contributors`，见 [NOTICE](../NOTICE)）；历史贡献书面留痕在 [Issue #75](https://github.com/waynewayne893/Libravion/issues/75) 并行推进。第三方组件适用各自原始许可，详见[第三方声明](../THIRD_PARTY_NOTICES.md)与[致谢](../ACKNOWLEDGEMENTS.md)。

| 文档 | 内容 |
| --- | --- |
| [产品概览](../README.md) | 英文首页、下载、功能状态、产品截图与构建。 |
| [研发交接](../HANDOFF.md) | 历史基线与交付记录。 |
| [设计归档](design/README.md) | 品牌及历史概念设计。 |
| [Master Blueprint](architecture/master-blueprint.md) | 技术蓝图与长期架构。 |
| [技术来源](architecture/technology-provenance.md) · [第三方声明](../THIRD_PARTY_NOTICES.md) · [致谢](../ACKNOWLEDGEMENTS.md) | 来源、许可、复用方式与贡献者。 |

## WF5 研究与历史

| 来源 | 接续入口 |
| --- | --- |
| WF5-Core | [架构](v5/architecture.md)、[决策](v5/decisions.md)、[风险](v5/risks.md)、[路线](v5/roadmap.md)及 [G0-003-A FIX05 固定快照](https://github.com/waynewayne893/Libravion/tree/57e070cac766a24ba446337b7a143b416c5493cf)。 |
| WF5-Bridge | [双轨分工](v5/tracks.md)、[共享契约](v5/shared-contract.md)、[B2 Mock](https://github.com/waynewayne893/Libravion/tree/c5ba2401d38fa6d07d80ed595b6de22bb701c595)、[B2 Integration FIX02](https://github.com/waynewayne893/Libravion/tree/b8dbdf258557c71550dcb134600471b98c91dd7a)及 [M03 研究](https://github.com/waynewayne893/Libravion/tree/4b8b92226e727385abc288f994b86e51ee0e4cef)。 |
| WF5 G0 文档基线 | [原任务](https://github.com/waynewayne893/Libravion/issues/3)、[合并记录](https://github.com/waynewayne893/Libravion/pull/4)及[固定输入](https://github.com/waynewayne893/Libravion/tree/ed637c00109c206803b13dba512c190bf22c820f)。 |
| V4 工程研究 | [V4 归档](history/v4/archive.md)、[首个云交接 PoC](poc/first-cloud-handoff.md)及 [DB-00-R01 冻结选型与来源](https://github.com/waynewayne893/Libravion/blob/ed637c00109c206803b13dba512c190bf22c820f/README.md)。 |
| V3 用户指南 | [历史原件](history/v3/PERSONAL-WORKFLOW-USER-GUIDE.md)。 |

这些研究按各自提交及验收记录解释。候选、Mock、限定验收和真实运行的范围沿用原记录。将研究资产纳入 Libravion 实现前，按工程规则核实许可、依赖、权限及可复用范围。
