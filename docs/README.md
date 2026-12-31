# Libravion 中文文档

[English README](../README.md) · [下载与安装](#下载与安装) · [源代码构建](#从源码构建) · [研发进度](https://github.com/waynewayne893/Libravion/issues/49)

> **当前稳定版：v0.2.0（Build 561），2026-12-30 发布。** 正式发布页为 [v0.2.0](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0)，源码标签指向提交 [`50ddda0d`](https://github.com/waynewayne893/Libravion/commit/50ddda0ddee72a77efccccec7395ec73d34000ba)，并已通过 [`928535b3`](https://github.com/waynewayne893/Libravion/commit/928535b31c3e4f9cf2ee58b48b807e19af81d012) 并入 `main`。当前 `main` 已包含 0.2.0 桌面源码及 Apache-2.0 治理材料。

## 产品定位

Libravion 是面向个人 AI 辅助工作的跨 Provider 桌面工作台，将对话、项目、选定上下文、本地资源和复核记录集中在一个工作区，并通过各 Provider 支持的本地原生接口工作。

它面向研究写作、学习、经济与金融建模、数据分析、商业探索、创作和软件开发。简单问题可留在单一会话中；Provider 账户、模型可用性、计费与权限仍归各自服务方。Libravion 不是模型、订阅转售商或不受限制的自主 Agent 平台；Stable 0.2.0 只声明其个人工作台基础与下文列出的已发布范围。

## 下载与安装

**当前稳定版：** [Libravion v0.2.0 · Build 561](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0)。

| 平台 | 正式 Stable 工件 | 分发与限制 |
| --- | --- | --- |
| macOS Apple Silicon（ARM64） | [Libravion-macOS-arm64.dmg](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0/Libravion-macOS-arm64.dmg) | 首次安装镜像。**仅 ad-hoc 签名，未获 Apple Developer ID 签名或公证。**请保持 Gatekeeper 与 SIP 开启。 |
| Windows x64 | [Libravion-0.2.0-windows-x64-portable.zip](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0/Libravion-0.2.0-windows-x64-portable.zip) | 便携 ZIP：解压到新的可写本地文件夹后运行 `Libravion.exe`。需要 WebView2 Evergreen Runtime，**不提供 Authenticode 签名**。 |

Release 还包含供已有可信 macOS 安装使用 **Stable** 通道更新所需的 `Libravion.app.tar.gz`、`Libravion.app.tar.gz.sig` 与 `latest.json`。这些更新文件不是首次安装 DMG；新安装请使用上表 DMG。当前发布不支持 Intel Mac 或 Linux 桌面目标。

下载后请使用 [SHA256SUMS.txt](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0/SHA256SUMS.txt) 校验文件，具体命令见 [构建、验证与安装指南](BUILD-AND-INSTALL.md)。不要绕过 Gatekeeper、SIP、SmartScreen 或其他系统保护，也不要使用第三方镜像。部分已发布安装包内仍保留“Portable Preview”“本地预览”等旧文案，其正式身份以 `v0.2.0` 标签、Build 561 及 Release 资产与校验清单为准，并不代表新的 Stable 通道或工件类型。

## 发布身份与公共证据

- **正式版本：** [v0.2.0](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0)，2026-12-30 发布，非 Draft、非预发布，是 GitHub Release 的当前最新发布。
- **源码身份：** 标签提交 `50ddda0ddee72a77efccccec7395ec73d34000ba`，tree `4988c757b8d816c31db967efb3522af67cc32731`；该提交已由 `928535b31c3e4f9cf2ee58b48b807e19af81d012` 合并入 `main`。
- **Build：** **561**，与 Release 元数据、macOS 应用包 `CFBundleVersion` 及发布提交的历史计数一致。
- **CI：** [Personal desktop 运行 52703196792](https://github.com/waynewayne893/Libravion/actions/runs/52703196792) 在 `macos-26` 与 `windows-2025` 两端均成功。
- **工件：** DMG 内为 `0.2.0`（Build 561）ARM64 应用，ad-hoc 签名但未公证；Windows ZIP 内 `BUILD-MANIFEST.json` 记录 `releaseVersion: 0.2.0`、`sourceCommit: 50ddda0d…`、`distribution: portable`。许可证、声明和 SBOM 随 Release 发布，许可文件也打入两个平台工件。

发布标签及该 Release 的资产是 Stable 的事实来源；后续文档或开发提交不会悄悄改变已经发布的 `v0.2.0`。

## 稳定版范围与成熟度

Stable 0.2.0 是首个正式个人工作台发行版，不代表所有界面、Provider 或未来工作流均已普遍可用。本次 Stable 已发布范围包括：

- **个人工作区：** 会话与项目、本地持久化、会话搜索、Markdown/KaTeX 阅读界面，以及选定项目上下文与只读证据视图。
- **Provider 账户信息：** 只按本机实际观察展示安装、登录、模型、套餐或额度事实，并受该 Provider 与平台实际核验的权限限制；不捆绑任何 Provider CLI、账户或凭据。
- **可复核输出：** 代码与 diff 展示、人工复核记录，以及 Release 自身的许可证、声明、SBOM 和校验和透明度。界面存在不等于相应操作或外部连接已开放。
- **源码与许可：** 桌面源码、锁定依赖、离线验证命令、Apache-2.0 许可与第三方声明均已公开。

**以下不属于本次 Stable，或仍保持 HOLD：**

- 高级自主编排、递归委派、无人值守大型工程及跨设备调度保持 **HOLD**。
- `AUTH-B3` 保持 **REJECTED**，`AUTH-B4-T1A` 保持 **HOLD**，`REVIEWED_HUMAN_PTY` 为 `false`，声明的能力权限保持为空。
- **Universe 2.5D** 是独立研发线，不是 v0.2.0 已实现或已验收的功能。
- **Mac Personal** 不是 Stable 的下载或更新通道；本文档记录的 macOS 正式路径仅为 Stable。
- 尚未验收的 **Multi-Agent** 能力、工作流原型及后续研发线增强，不得宣传为当前 Stable 已实现功能。

Provider 是否可用取决于本机客户端、平台、登录、权益和实际核验的权限；一个可见产品入口不等于真实发送已通过验收。Windows 便携 ZIP 内附说明把 Codex、DeepSeek Harness、Antigravity 列为该包可用本地客户端，并明确声明 MiniMax Code 与 Cursor/Grok Build 未包含、未在该 ZIP 中生产启用。历史 Alpha 验收结论不能覆盖此 Stable 边界。

架构与来源继续参见 [Master Blueprint](architecture/master-blueprint.md)、[个人 Stable 架构](architecture/personal-stable.md) 和 [技术来源](architecture/technology-provenance.md)。

## 从源码构建

`v0.2.0` 标签与当前 `main` 都包含桌面源码。要精确复现 Stable 源码，请检出发布标签：

```sh
git clone --branch v0.2.0 https://github.com/waynewayne893/Libravion.git
cd Libravion
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm run build
npm test
cargo build --locked --release --bin Libravion --manifest-path apps/desktop/src-tauri/Cargo.toml
```

使用 Node.js 24.x/npm、稳定 Rust 工具链及平台原生工具链；本地构建不是已签名的公开发行包。完整的 Rust 回归、合规检查、校验和与安装说明见 [构建、验证与安装指南](BUILD-AND-INSTALL.md)。

## 截图来源说明

新版首页不再把早期 Alpha 研发线的 WKWebView 合成夹具截图呈现为 Stable 截图。原图来自 [Alpha 集成证据](delivery/evidence/meridian-visual/alpha-integration.json)（标签 `libravion-alpha-final-visual-001`、Build 332，而非 Build 561）；虽然后来页面曾引用提交 `ab6aa0d` 中的副本，但图中是合成夹具和历史实现状态，不是已安装 Stable 应用的截图，也不证明实时 Provider 执行。相关文件仍保留在仓库中用于来源复核；`docs/assets/preview/workspace-*.png` 则是设计概念图，不是产品截图。在完成隐私审查的 Stable 实机截图发布前，本项目不声称首页展示了 Stable 安装包画面。

## 构建、贡献与许可

通过 [Issues](https://github.com/waynewayne893/Libravion/issues) 提交问题或建议，说明平台、版本、工件 SHA-256、复现步骤及脱敏证据；遵循 [工程规范](../AGENTS.md) 和 [贡献指南](../CONTRIBUTING.md)。新工作从 `main` 建立聚焦分支；旧 Preview 和收敛前的集成分支仅作历史记录，不再作为当前构建或下载依据。安全漏洞请通过 [安全政策](../SECURITY.md) 所述私密渠道报告。

项目采用 **[Apache License, Version 2.0](../LICENSE)**（版权署名：`Brant Wayne (waynewayne893) and Libravion Contributors`，见 [NOTICE](../NOTICE)）。历史贡献的书面授权与归属已完成记录：

- [@kody1126 本人经认证 GitHub 账号的确认](https://github.com/waynewayne893/Libravion/issues/75#issuecomment-8223549802)（2026-12-30）：对其拥有必要权利的 Libravion 贡献，同意按 Apache License 2.0 授权和分发。
- [维护者对四笔通用身份提交的归属确认](https://github.com/waynewayne893/Libravion/issues/75#issuecomment-8216024639)（2026-12-30）：`f3b0ebc`、`14c1a29`、`b9df179`、`3b072d4` 由其本机 AI 辅助编码代理在直接授权下生成、经维护者账号推送，不涉及第三方人类贡献者，按 Apache-2.0 授权。

Issue #75 的正文是较早的状态快照；以上后发的账户本人评论与维护者记录才是完成版本。详见[致谢](../ACKNOWLEDGEMENTS.md)与[治理](../GOVERNANCE.md)。第三方组件适用各自原始许可，见[第三方声明](../THIRD_PARTY_NOTICES.md)。

| 文档 | 内容 |
| --- | --- |
| [产品概览](../README.md) | 英文首页、正式下载、发布证据、范围边界、构建与贡献。 |
| [构建、验证与安装指南](BUILD-AND-INSTALL.md) | 正式工件校验、平台安装限制和可复现验证命令。 |
| [设计归档](design/README.md) | 品牌及历史概念设计，不含 Stable 实机截图声明。 |
| [研发交接](../HANDOFF.md) | 历史基线与交付记录。 |
| [Master Blueprint](architecture/master-blueprint.md) · [个人 Stable 架构](architecture/personal-stable.md) | 技术蓝图与架构边界。 |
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
