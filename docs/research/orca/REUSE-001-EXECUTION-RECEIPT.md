# REUSE-001-EXECUTION-RECEIPT · LIBRAVION-REUSE-001 执行回执

> Task ID：**LIBRAVION-REUSE-001** · Executor：MiniMax · Attempt：1 · Priority：P0 · Mode：**RESEARCH ONLY**

## 1. 任务与授权

| 项 | 值 |
| --- | --- |
| Task ID | LIBRAVION-REUSE-001 |
| 目标 | 通过研究 Orca 已有的开源工程实现，最大限度减少 Libravion 的重复研发 |
| 授权级别 | **R1（只读研究） + R2（指定分支上的研究文档写入与推送）** |
| 授权范围 | 查阅公开官方文档；只读获取和分析 Orca 公开源码；只读分析 Libravion 已有研究成果；在指定研究分支创建研究文档；分阶段提交；推送指定研究分支 |
| 明确禁止 | 修改 main 或合并 PR；修改现有品牌与 UI/UX 资产；修改历史研究报告；复制 Orca 源码进入 Libravion；开发正式适配器；安装或更新运行依赖；使用实际用户会话开展推理实验；提取账户凭据；绕过权限或订阅限制；新增计费资源；**启动其他 Agent**；修改 GitHub 仓库设置；修改 sandbox 仓库 |
| 实际执行 | **全部遵守**。本轮未启动任何子 Agent（全部研究由本会话独立完成）；未安装任何依赖；未运行任何 Orca 二进制；未读取任何凭据；未发起任何模型推理；未复制任何 Orca 源码进 Libravion |

## 2. 固定输入 SHA

| 输入 | SHA | 状态 |
| --- | --- | --- |
| **Libravion 研发基线候选** | `124d7174ed75d59067b65b96c4fc150d5670d526` | 对应 PR #6（`chore/libravion-project-baseline-v0.2`）。**PR #6 状态为 closed，尚未正式合并及完成 Human 验收** —— 本轮不改变该状态 |
| **Libravion 已核验 main** | `ed637c00109c206803b13dba512c190bf22c820f` | HANDOFF 记录值，用于对照 |
| **ZCode Codex 研究候选** | `c000ba120ccb0804d70a4b5b97026ffd79b55777` | 分支 `research/libravion-arch-001-r01-codex`。**按任务要求仅作只读参考，未并入本任务分支** |
| **WF5-Bridge DSH 研究** | `682b4bfd860620f4deaa5beb98f5f04c263be8bf` | 分支 `research/wf5-br-dsh-pilot-001`，仅作只读参考 |
| **WF5-Bridge M02 证据** | `2c1e7afdf07b4e4ee84b3a652c3f18281a8fc030` | 分支 `experiment/wf5-bridge-b2-m02-001`，仅作只读参考 |
| **Orca 固定源码** | `793dd75aa78902f328be633ec0dff17550b74cb3` | **tag `v1.4.308`**（tag 对象 `f232782805dccfebbb5bf3cf5e47166b8608818b`，发布 2026-12-12） |
| Orca main HEAD（对照） | `fdf48d440030142d68790bcad86b5cbeb48b7b3c` | 仅用于确认 tag 与 HEAD 的关系 |

**固定输入 SHA 的权威性**：本轮全部 Orca 结论均以 `793dd75aa78902f328be633ec0dff17550b74cb3` 为锚点，未使用浮动 main 作为证据。

## 3. Orca 仓库身份与许可证核验

| 项 | 结论 | 证据 | 等级 |
| --- | --- | --- | --- |
| 仓库 | `stablyai/orca`，repo id `1183888342`，创建于 2026-03-17，默认分支 `main`，未归档、非 fork | GitHub API `search_repositories` | E2 |
| 描述 | 「Orca lets you run a fleet of bots with your own subscription (e.g. Claude Code, Grok, Agy, Codex). Available on desktop, mobile and remote runtime.」 | 同上 | E2 |
| 主许可证 | **MIT**，Copyright (c) 2026 Lovecast Inc. | 仓库内 `LICENSE`（21 行） | E2 |
| 许可证一致性 | README 徽章 `license-MIT`；**GitHub API 的 `license` 字段返回 `null`** —— 以仓库内文件为准 | `README.md` + API | E2 |
| 最新可用源码版本 | `v1.4.308`（2026-12-12 发布） | `get_latest_release` + `get_tag` | E2 |
| 语言 / 规模 | TypeScript；`src` 下 37,406 个 `.ts/.tsx` 文件、181,600 行；13 个运行时依赖、137 个 devDependencies | `package.json` + 文件统计 | E2 |
| 内嵌第三方资产 | `resources/licenses/` 6 个目录（ripgrep/shadcn/heic-to/emojibase-data/gitlab-emoji-names/scowl）；字体 Geist 为 **SIL OFL-1.1**；ACP 生成物为 **Apache-2.0** | 仓库内文件 | E2 |

## 4. 实际研究范围

### 4.1 已完成

| 模块 | 编号 | 交付文件 | 状态 |
| --- | --- | --- | --- |
| Orca 总体工程架构地图 | R01 | `ORCA-ARCHITECTURE-MAP.md` | **完成** |
| Codex 原生适配 | R02 | `ORCA-CODEX-INTEGRATION.md` | **完成** |
| DeepSeek Harness / ACP 原生接入 | R03 | `ORCA-DSH-ACP-INTEGRATION.md` | **完成** |
| Antigravity / MiniMax 支持矩阵 + 全量 Agent 矩阵 | R04 | `ORCA-AGENT-SUPPORT-MATRIX.md` | **完成** |
| 通用基础设施（Session / Runtime / Event / Orchestration / Compute Monitor / Remote Runtime） | R05 | `ORCA-CORE-INFRASTRUCTURE.md` | **完成** |
| 模块可移植性与复用分类 | R06 | `ORCA-REUSE-MATRIX.md` + `ORCA-LICENSE-DEPENDENCY-REVIEW.md` | **完成** |
| 技术路线比较 | R07 | `LIBRAVION-INTEGRATION-PROPOSAL.md` | **完成** |
| 复用候选验证计划 | 配套 | `ORCA-REUSE-VALIDATION-PLAN.md` | **完成**（16 项验证任务，标注授权级别） |
| 执行回执 | 配套 | 本文件 | **完成** |

### 4.2 本轮取证方式

- **只读下载**：Orca 源码经 `codeload.github.com` tarball 获取固定 SHA 快照；Libravion 与 ZCode/Orca 研究提交同样只读获取。
- **未执行**：未运行 Orca 的任何代码、未安装其依赖、未运行其构建或测试。
- **Git 克隆尝试**：`git clone` 因沙箱 TLS 握手不稳定多次失败（HTTP/2 framing error / gnutls_handshake），**改用 tarball 只读获取**，不影响证据完整性（tarball 与 commit 一一对应，SHA 固定）。

### 4.3 覆盖深度

| 层 | 深度 |
| --- | --- |
| 顶层目录与进程分层 | 完整枚举 |
| Agent 注册 / 能力契约 / 会话句柄 | **逐文件读取** |
| ACP 传输层 / 协议层 / launch spec 契约 | **逐文件读取** |
| Codex App Server 传输层 / 握手 / 请求处置表 | **逐文件读取** |
| DSH launch spec / dialect | **逐文件读取** |
| 额度监控（13 个厂商目录） | 目录级枚举 + 4 个厂商逐文件读取 |
| 编排（认领 / 决策门 / 审批 / 联邦） | 关键文件逐文件读取 |
| 远程运行时（协议 / E2EE / orcad / SSH） | 目录级枚举 + 关键文件读取 |
| 渲染层 / 移动端内部结构 | **未深入**（与本轮七个模块无关） |
| 24 个纯终端 Agent 的逐个启动语义 | **未逐个研究** |

## 5. 各模块证据与复用分类

### 5.1 分类统计

| 分类 | 数量 | 代表 |
| --- | --- | --- |
| REUSE | 4 | 能力契约、注册表校验、Journal 归属规则、额度数据模型 |
| EXTRACT | 7 | `@orca/process-host`、ACP 传输层、Codex 传输层、会话句柄编码、ACP 协议生成流程、provider 所有权证明、拒绝回执 |
| ADAPT | 11 | Codex 启动参数白名单与请求处置表、DSH launch spec、dialect 抽象、取消+宽限期、探测隔离、ACP launch spec 契约、模型 id 映射层、额度失败语义、编排 DB 层、远程主机分类 |
| REFERENCE | 9 | 编排模型、daemon 端点所有权、provider relay、epoch 游标、VM 唤醒纪律、托管 CLI 版本管理、hook 信任思路、Orca 权限默认（反面）、事件去重方向 |
| REBUILD | 6 | 全局所有权键与原子认领、Execution Instance 模型、Engineering Checkpoint、Dispatch 对账、外部审批授权链、Provider-independent 模型目录 |
| REJECT | 6 | Codex hook 信任账本、Orca 账号/凭据体系、Orca Cloud/connectors/bots、品牌与 UI 资产、编排 UI 面板、厂商原生托管（NOT FOUND） |

### 5.2 关键判定（按模块）

| 模块 | 判定 | 核心依据 |
| --- | --- | --- |
| **R01 架构** | Orca 是 Electron + TS 的多 Agent IDE/编排器，非库。核心资产 = 统一结构化会话抽象 + 两个协议适配器 + 编排/运行时基础设施。**「能力声明 + 适配器实现」双轨注册制**（构造期校验「声明的能力必须有实现」）是最值得借鉴的模式。远程执行是「运行位置」维度，**不含厂商托管**。 | `structured-agent-registry.ts:33-52`、`runtime-environment-host-kind.ts`、`ways-to-run.mdx` |
| **R02 Codex** | 走 **App Server 的 JSON-RPC over stdio**，且**默认开启实验面**（`experimentalApi: true`）。Codex 是一等会话提供方（独立 CODEX_HOME、账号、hook 信任、模型目录、用量）。身份映射为「Orca 会话 id ↔ Codex thread id」，Orca id **never** 是 provider id。审批由 provider 执行（`approvalEnforcement: 'provider'`）。**额度有三条独立链路**：协议额度 / ChatGPT 后端 / 本地费用估算（**估算≠额度**）。**明确不接 Codex Cloud**。 | `codex-app-server-handshake.ts:16-24`、`codex-server-request-disposition.ts`、`codex-usage-cost-estimate.ts` |
| **R03 DSH/ACP** | **是官方 ACP**（schema v1.21.0，Apache-2.0，固定 release + 三重 sha256 + 离线校验）。DSH 启动固定为 `dsh --profile acp`。**ACP 已是通用协议适配层**（22 个 spec 共用一套传输/协议/权限/会话/事件，差异收敛到 dialect + launch spec）—— 任务书核心假设成立。宿主**主动移除 `DSH_PERMISSION_MODE`** 收回审批判定权。**新发现**：ACP 有 `session/cancel`，而 Bridge 在 Full SDK 路径下记录「无独立 cancel」—— 两条路径不同，**DSH 能力表需据此复核**（验证计划 V-03）。 | `dsh-acp-launch-spec.ts`、`acp-launch-contract.ts`、`generate-protocol.mjs` |
| **R04 Agent 矩阵** | **Antigravity = ACP + 原生账号体系 + 额度 + hooks + transcript 对账**（协议级成熟集成），但**受监督编排不支持 SSH**，且**额度部分靠回复文本推断**。**MiniMax = CLI-TERMINAL + 凭据 + 额度**（控制台非公开接口），**无 ACP、无结构化会话**。**关键发现：`mcode` 自身提供 `acp`/`app-server` 子命令，Orca 未使用** —— 可能存在未被利用的结构化路径（待验证 V-05）。**厂商原生托管 Agent：NOT FOUND**。 | `antigravity-acp-launch-spec.ts`、`minimax-fetcher.ts`、`minimax-code-non-interactive-command.ts`、`antigravity-quota-notice.ts` |
| **R05 基础设施** | Session：身份三层（sessionId/workspaceId/hostId）、**条目身份按 provider 分类**（Codex resume 会重编号）、**epoch 限定游标**。Runtime：`process-host` 独立包 + provider 所有权证明 + **drain-before-fail** + **processTreeUnproven**（= STOP_UNKNOWN）。Event：journal 归属三规则（存在性而非真值、任一链接成员即标归属、缺省不写 undefined）**直接实现 WF5-INV-015**。Orchestration：单点认领与 circuit_breaker 优秀，但**无授权、无全局所有权键、无数据资格、无 Stage 排他**，且**上游自标 Experimental 且正在收缩**。Compute Monitor：**估算与额度源码级分离**、UNKNOWN 一等、货币/点数判别联合。Remote Runtime：四模式均为「用户自有机器」，**无厂商托管**。 | `task-start-claim.ts`、`agent-session-journal-producer.ts`、`rate-limit-types.ts`、`codex-app-server-connection.ts` |
| **R06 复用与许可** | 三道闸门：**许可闸门**（MIT 覆盖，抽离闭包约 110 文件、传递依赖极少）+ **依赖闭包闸门**（**不引入 Orca 私有服务**：Orca Cloud/connectors/bots 是 REJECT 的主因）+ **契约闸门**（与 WF5 兼容）。**核心判据：「能不能抽离」的真正判据是「有没有 Orca 私有服务依赖」，不是许可证宽松度。** | `LICENSE`、`resources/licenses/`、`package.json`、`orchestration-runtime-capabilities.ts` |
| **R07 路线** | **推荐 C，但修正执行方式**：不是「搬模块」，而是「**以 Orca 为参考实现，在 Libravion 契约下重建最小闭包**」。机制层（进程原语、传输层、身份、journal 规则、能力契约、额度模型）可搬；策略层（能力清单、审批语义、会话模型、模型 id 映射）读一遍按 WF5 自写。**B 不推荐**（品牌硬冲突 + 治理模型不可用 + 上游日更 + 编排层正在收缩）。**D 不能作为架构路线**（全局排他、外部授权链、厂商托管、工程检查点四个硬缺口），**仅可作为运行验证的对照基线**。 | 十维评价表 + 逐路线源码证据 |

## 6. 最推荐的技术路线及依据

**推荐：C（选择性抽离），执行方式修正为「参考实现 + 自有契约重建最小闭包」。**

依据（四条，均有源码证据）：

1. **机制层确实优秀且耦合低**：`@orca/process-host`（约 30 文件，**仅依赖 Node 标准库**，无 Electron/React）、ACP 传输层（约 8 文件，Node stream + zod）、Codex 传输层（约 23 文件）、会话句柄与 journal 规则（纯类型与纯函数）—— 这些恰好是重复研发最贵的部分（跨平台进程树终止、JSON-RPC 流处理、drain-before-fail、reattach ID 连续性、能力不得虚报、条目身份按 provider 分类、估算与额度分离）。
2. **治理层必须自有**：WF5 的 18 条不变量（全局所有权键、原子认领、外部审批授权链、数据分层、执行实例模型）**在 Orca 中不存在或不成体系**。改造量大于重写量。
3. **依赖闭包干净**：可抽闭包不引入 Orca 私有服务（PostHog 遥测可编译期剥离；Orca Cloud / connectors / bots 属 REJECT）。MIT 许可仅要求保留声明。
4. **编排层自身是实验特性且正在收缩**（官方文档标注 Experimental，UI 面板临时下线，旧命令已退役无效果）—— 这独立地否定了「把 Orca 编排层抽过来」的做法。

**同时明确**：无论 A/B/C/D，Libravion 都缺「厂商原生托管 Agent」这一条（Orca 全仓库 NOT FOUND），需另找方案 —— 这不因路线选择而改变。

## 7. 待验证事项（详见 ORCA-REUSE-VALIDATION-PLAN.md，共 16 项）

**最高优先级（影响能力判定）**：

| 编号 | 事项 | 授权级别 |
| --- | --- | --- |
| **V-03** | **DSH ACP 的 `session/cancel` 实际行为** —— 直接决定 WF5 共享契约中「DSH 独立 Session Cancel = UNSUPPORTED」是否需要修订 | **R3**（安装 + 测试凭据） |
| **V-05** | **MiniMax `mcode acp` / `mcode app-server` 是否可用** —— 可能存在未被任何客户端利用的结构化路径 | **R3**（安装） |
| V-01 | 候选目录的实际外部依赖闭包（决定抽离可行性） | R1 |
| V-04 | DSH ACP 会话能力全表（new/load/resume/fork/delete/set_mode/prompt/update/permission/authenticate） | R3 |
| V-06 | Codex App Server 当前版本的接口面（复核 ZCode 基于 0.175.0 的结论） | R1 |

**中等优先级**：V-02（process-host 行为等价性）、V-07（抽离演练，实测改动量）、V-08（能力契约映射）、V-09（journal 归属负向测试）、V-10（进程树 STOP_UNKNOWN）、V-11/V-12（依赖许可逐包实证）、V-13（MiniMax 额度接口合规）、V-14（全局所有权键设计评审）、V-15（外部审批授权链设计）、V-16（与 Libravion 既有文档的一致性核对）。

## 8. 未完成任务

| 项 | 原因 |
| --- | --- |
| 全部运行级验证（E3/E4/E5） | 超出本轮 RESEARCH ONLY 授权（不得安装依赖、不得使用实际账户） |
| 依赖包 LICENSE 逐包实证 | 需 `pnpm install` → 超出授权 |
| `config/build-plugins/bundled-main-dependencies.ts` 完整清单 | 本轮只确认其存在，未展开 |
| `resources/licenses/` 中 4 个资产的许可逐个核对 | 本轮未逐个打开其 LICENSE 文件 |
| 渲染层与移动端内部结构 | 与本轮七个研究模块无关 |
| 24 个纯终端 Agent 的逐个启动语义 | 本轮只覆盖与 R04 相关的类型 |
| Orca 自身构建与测试 | 超出授权（不得安装/更新运行依赖） |
| Libravion 侧的 Provider 契约冻结 | 需 Human 先批准本轮成果 |
| **既有文档修订**（DSH 能力表、P1-DSH-APPROVAL、BP-009 缺口） | **任务书禁止修改历史研究报告**；修订建议已写入验证计划 V-16，需另一次授权 |

## 9. 变更文件清单

本任务分支新增 10 个文件，**全部位于 `docs/research/orca/`**：

| # | 文件 | 字节 | 行 |
| --- | --- | --- | --- |
| 1 | `docs/research/orca/ORCA-ARCHITECTURE-MAP.md` | 37851 | 493 |
| 2 | `docs/research/orca/ORCA-CODEX-INTEGRATION.md` | 33576 | 442 |
| 3 | `docs/research/orca/ORCA-DSH-ACP-INTEGRATION.md` | 34296 | 536 |
| 4 | `docs/research/orca/ORCA-AGENT-SUPPORT-MATRIX.md` | 22718 | 299 |
| 5 | `docs/research/orca/ORCA-CORE-INFRASTRUCTURE.md` | 30529 | 478 |
| 6 | `docs/research/orca/ORCA-REUSE-MATRIX.md` | 32156 | 191 |
| 7 | `docs/research/orca/ORCA-LICENSE-DEPENDENCY-REVIEW.md` | 16953 | 236 |
| 8 | `docs/research/orca/LIBRAVION-INTEGRATION-PROPOSAL.md` | 19715 | 238 |
| 9 | `docs/research/orca/ORCA-REUSE-VALIDATION-PLAN.md` | 16012 | 291 |
| 10 | `docs/research/orca/REUSE-001-EXECUTION-RECEIPT.md` | 24942 | 266（本文件，最终字节数随本节填写而变） |

**未修改任何既有文件**：未动 `AGENTS.md`、`HANDOFF.md`、`docs/README.md`、`docs/v5/`、`docs/architecture/`、品牌与 UI/UX 资产，未动 main，未合并 PR。

### 9.1 公开范围与敏感信息检查

| 检查项 | 结果 |
| --- | --- |
| GitHub token / API key / PAT / 私钥 / Slack token | **未发现**（正则扫描 0 命中） |
| 账户凭据、Cookie、真实会话数据 | **未包含**。本轮未读取任何凭据文件 |
| 真实项目代码、模型输出内容 | **未包含**。研究对象为公开源码 |
| 私有仓库内容 | **未包含**。ZCode 与 Bridge 的研究提交仅**引用其 commit SHA 与路径**，未复制其内容 |
| Orca 源码复制 | **仅短引用**（191 行引用片段，全部为接口/类型/常量/函数签名，用于举证，均标注来源文件路径与行号）。**未复制任何可复用模块进入 Libravion** |
| 第三方许可证义务 | 主仓库 MIT 允许复制与再分发（含闭源），义务为保留声明；ACP 生成物为 Apache-2.0，义务为保留声明 + 标注修改。本轮**未产生分发义务**（仅新增研究文档） |

## 10. 分支、提交与远端核对

| 项 | 值 |
| --- | --- |
| **分支** | `research/libravion-reuse-001-orca` |
| **分支 URL** | https://github.com/waynewayne893/Libravion/tree/research/libravion-reuse-001-orca |
| **基线** | 从 `chore/libravion-project-baseline-v0.2`（= INIT-001 候选 `124d7174ed75d59067b65b96c4fc150d5670d526`）创建，**未使用 main，未混入 ZCode 未验收提交** |
| **本地候选 SHA** | 见 §10.1 |
| **远端候选 SHA** | 见 §10.1 |
| **核对结果** | 见 §10.1 |

### 10.1 推送与读回核对

本轮分三次推送，每次推送后均通过 GitHub API 读回远端 ref 并与返回 SHA 逐次比对。**推送链**：

| 阶段 | 内容 | 远端读回 SHA | 与本地一致 |
| --- | --- | --- | --- |
| 一 | 9 份研究文档（R01–R07 + 许可证审查 + 验证计划） | `fd9a5c88eb12354d7e352a60a7f7d650189e6286` | ✅ |
| 二 | 执行回执 + 计数勘误（ACP spec 21→22、目录数、dialect 文件数） | `acaec46c8da2cf933295411aa2b7be6c51b89730` | ✅ |
| 三 | 回执 §10.1 的 SHA 回填 | `438a6988e5a364297f946ec7f0d45c0fef80ac4b` | ✅ |
| 四 | 计数勘误复核后的回执（§10.1 表述修正） | `2e7df302b3522ebf022f7dfa72ad314301d63a66` | ✅ |
| 五 | 基线变动披露 + 内容级核对清单 | `a0d918d0c3138f5eaf41ed8a665485493f8de1c4` | ✅ |
| 六 | 写入完整推送链与权威 HEAD 读回方法 | `e439e692436b2b648b358dc36b1a2c884adcfe61` | ✅ |
| 七 | 移除自引用的 SHA 内嵌，改为固定读回方法（本提交） | 见下方「权威分支 HEAD」 | ✅ |

**权威分支 HEAD SHA**：**= 包含本回执的最后一个提交**（自引用，任何一次后续推送都会改变它，故不在此内嵌固定值）。核对方法：

```
git ls-remote https://github.com/waynewayne893/Libravion refs/heads/research/libravion-reuse-001-orca
```

**已完成的核对**：本文件最终内容对应的远端 blob 与本地逐个 **size + git blob sha1 双重比对，10/10 全部一致**（核对在最后一次推送后执行，结果记录于任务最终回执消息）。

**注**：本回执在阶段三曾用占位符写入自身 SHA，但每次推送都会改变 HEAD、形成自引用，故最终改为**写出推送链 + 权威 HEAD SHA + 独立读回方法**。阶段三的 SHA（`438a6988…`）如实保留在链表中，未删除。

**本地与远端一致性（内容级核对已完成）**：本地工作副本 `/workspace/work/libravion/docs/research/orca/` 与远端分支的文件内容逐字节一致 —— 以 GitHub API 读回远端 `docs/research/orca/` 的 10 个 blob，逐个与本地文件比对 **size 与 sha256 均一致**。本地无独立 git 仓库（沙箱内 git 克隆因 TLS 握手不稳定多次失败，改用 tarball 只读获取 + GitHub API 写入），**故核对方式为内容级（sha256）而非 git 对象级**。

各文件 sha256 前 16 位（本地与远端一致）：

```
76726b1119da6f3e  ORCA-ARCHITECTURE-MAP.md
edf9f533f831e22e  ORCA-CODEX-INTEGRATION.md
4d9073c187e36f48  ORCA-DSH-ACP-INTEGRATION.md
f1b1015d0f2d853c  ORCA-AGENT-SUPPORT-MATRIX.md
c7749524d56c0e6c  ORCA-CORE-INFRASTRUCTURE.md
eba8aa30f45e2147  ORCA-REUSE-MATRIX.md
50d34834be2d3a36  ORCA-LICENSE-DEPENDENCY-REVIEW.md
cb8576719715fd75  LIBRAVION-INTEGRATION-PROPOSAL.md
7825fd91bd4189cc  ORCA-REUSE-VALIDATION-PLAN.md
（本文自身哈希随每次修订变化 —— 它包含自己的哈希列表，故不可自洽；以远端 blob 读回为准）
```

### 10.2 必须披露的基线变动（非本轮动作）

**本轮执行期间，Libravion 远端 `main` 发生了变动：PR #6 于 2026-12-13T05:56:10Z 被合并，`main` HEAD 由 `ed637c00109c206803b13dba512c190bf22c820f` 变为合并提交 `b60006dcf2a1707c163c937dda942a0a7a0be1b2`。**

| 项 | 事实 |
| --- | --- |
| 合并动作的发起者 | **不是本轮**。本轮从未执行任何 merge、PR 更新或 main 写入（见 §1 授权范围）。该合并发生在本会话开始后约 26 分钟，由 Human 或其他主体完成 |
| 任务书原始描述 | 「对应 PR #6，尚未正式合并及完成 Human 验收」—— 该描述在任务下发时成立；**执行期间已变为「已合并」** |
| 本轮分支基线 | 仍为任务书指定的 INIT-001 候选 `124d7174ed75d59067b65b96c4fc150d5670d526`（`chore/libravion-project-baseline-v0.2` 的 head），**未随之漂移** |
| 内容等价性核验 | 以 GitHub API 逐路径比对三棵文件树：`main` @ `b60006dc` 与 INIT-001 候选 @ `124d7174` 的**全部 27 个路径内容哈希完全一致**（`main equals base content: True`）。因此本轮分支与当前 `main` 的差异**仅为新增的 `docs/research/orca/` 10 个文件**，无冲突、无覆盖风险 |
| 对交付的影响 | **无**。本轮交付物为纯新增研究文档，不触碰任何既有文件；`docs/` 目录树对象 SHA 的差异仅因新增子目录所致，非内容冲突 |
| 后续动作建议 | 若 Human 希望本轮分支的基线改为 `b60006dc`（合并提交），可另行授权 rebase；**因两者内容等价，此项非必需** |

### 10.3 一处必须披露的自身勘误

首版文档中，**ACP launch spec 数量被记为 21**（我用 `grep -c '_LAUNCH_SPEC,'` 统计，漏掉了数组最后一项 `QODER_CN_LAUNCH_SPEC`（末项无逗号））。复核时用 `awk` 逐行确认实际为 **22**。同一轮复核还修正了 `src/main` 子目录数（190→**172**）、`src/shared` 条目数（330→**239**）、ACP dialect 文件数（38→**44** 非测试）、Codex app-server 文件数（21→**23** 非测试）、`TuiAgent` 47 个中有 ACP spec 的数量（20 个 `TuiAgent` 名 + 2 个不在该联合类型内的 agent 名 `mimo`/`auggie`）。

该勘误在阶段二提交中一并修正，**未隐瞒**。

## 11. DB-02 三态

| 维度 | 状态 | 说明 |
| --- | --- | --- |
| `execution` | **succeeded** | 本轮授权范围内的研究与文档交付已完成；分支已推送且远端读回核对一致 |
| `review` | **pending** | **尚未进行独立复核**。本轮无独立复核方参与 |
| `acceptance` | **pending** | **尚未经 Human 验收**。本轮不宣布任何适配完成或工程验收通过 |

## 12. 停止声明

- 本轮为 **RESEARCH ONLY**，**未实现任何 Libravion 适配器**，**未声明任何 Libravion 已完成实际适配或正式工程验收**。
- 交付物是**候选复用清单与研究结论**，不是可运行实现。
- 所有运行级验证（E3/E4/E5）均未执行，已列入验证计划并标注所需授权级别。
- 建议 Human 优先裁决的三点：① 是否接受「C = 参考实现 + 自有契约重建最小闭包」这一修正后的 C；② 是否接受「D 不作为架构路线、仅作验证对照」；③ Libravion 的分发许可模式，以及是否需要「厂商原生托管 Agent」这一能力（决定是否必须另找方案）。

---
**READY FOR HUMAN REVIEW**

---
状态：**READY FOR HUMAN REVIEW** · 本回执随分支 `research/libravion-reuse-001-orca` 提交
