# ORCA-REUSE-VALIDATION-PLAN · 复用候选的验证计划

> LIBRAVION-REUSE-001 · 配套 R06/R07 · 阶段 RESEARCH ONLY
> 固定源码：`stablyai/orca@793dd75aa78902f326…`（完整 SHA：`793dd75aa78902f328be633ec0dff17550b74cb3`，tag `v1.4.308`）
> 配套：[复用矩阵](ORCA-REUSE-MATRIX.md) · [集成建议](LIBRAVION-INTEGRATION-PROPOSAL.md)

## 0. 本计划的目的

本轮只完成 E1/E2（文档与源码）。本计划把每个「需要运行才能确认」的判断落成**可执行的验证任务**，标注：前置条件、验证方法、通过判据、失败时的回退、证据产物、所需授权级别。

**本计划本身不构成执行授权。** 每项验证都需要单独授权（DB-01 R1/R2/R3 分级）。

### 0.1 证据等级与本计划的对应

| 等级 | 本计划中的达成方式 |
| --- | --- |
| E0 | 未知或尚无可靠证据 |
| E1 | 官方文档 |
| E2 | 官方源码及明确接口定义（**本轮已达成的最高等级**） |
| E3 | 实际环境运行证据（**本计划的主要目标**） |
| E4 | Libravion 集成实测 |
| E5 | 独立端到端验证 |

### 0.2 授权级别约定

沿用 Libravion `AGENTS.md` 的 DB-01：

| 级别 | 本计划中的含义 |
| --- | --- |
| **R1** | 只读：读文档、读源码、读固定提交、在隔离环境运行已审查的只读检查（如 `--help`、schema 生成） |
| **R2** | 可逆变更：在隔离工作区编辑、生成 diff、跑测试、提交工作分支 |
| **R3** | 高影响：安装/更新依赖、改仓库设置、启用调度、产生费用、使用真实账户 |

## 1. 验证任务清单（按优先级）

### P0 · 阻断性事实（影响路线判断）

#### V-01 · Orca 的实际可用版本与依赖闭包

| 项 | 内容 |
| --- | --- |
| 目的 | 确认「抽离最小闭包」在真实依赖图下可行 |
| 前置 | 授权 R1（只读安装目录与 lockfile 分析）；**如需 `pnpm install` 则升 R3** |
| 方法 | 读 `pnpm-lock.yaml` 的 `importers` 与 `packages`；统计 `src/packages/process-host`、`src/main/acp/transport`、`src/main/acp/protocol`、`src/main/codex/app-server`、`src/shared/agent-session/capabilities`、`src/shared/agent-session/journal`、`src/shared/agent-session/lifecycle/provider-handles`、`src/shared/orchestration` 的**实际外部 import 集合**（非相对路径 import） |
| 通过判据 | 每个候选目录的外部 import 集合 ≤ 3 个第三方包，且不含 Electron/React |
| 失败处理 | 若发现 Electron/React 依赖（如 `src/main/ipc` 类型渗透），把该模块从候选中降级 |
| 证据 | 一份「候选目录 × 外部依赖」矩阵，附 import 行号 |
| 授权 | R1 |

#### V-02 · `@orca/process-host` 的行为等价性

| 项 | 内容 |
| --- | --- |
| 目的 | 验证抽离后能保持「进程树终止」这一最关键的语义 |
| 前置 | 授权 R2（隔离工作区 + 测试）；需要 Node 环境 |
| 方法 | 在隔离目录重建该包的接口，按源码重写等价测试：① Windows 树终止（`windows-tree-kill.test.ts` 等价用例）② POSIX 进程组终止 ③ `retryable-process-exit-proof` 的重试语义 ④ `bounded-output-sink` 的背压 ⑤ `cancel-process-acquisition` 的并发取消 |
| 通过判据 | 五类用例全绿；Windows CI 与 Linux CI 均通过 |
| 失败处理 | 若 Windows 树终止用例无法在 CI 复现（环境差异），记录为环境限制而非实现失败 |
| 证据 | 测试报告 + 覆盖率；固定 commit SHA |
| 授权 | R2（新建隔离仓库/工作区） |

### P1 · 影响能力判定的关键事实

#### V-03 · DSH ACP 的 `session/cancel` 行为（**最高优先级**）

| 项 | 内容 |
| --- | --- |
| 目的 | 判定 WF5 共享契约中「DSH 独立 Session Cancel = UNSUPPORTED」是否需要修订 |
| 背景 | Bridge 在 **Full SDK** 路径下记录「无 per-session cancel RPC」（`WF5-BR-DSH-PILOT-001` D02/G4）；而 ACP 协议有 `session/cancel` 通知，Orca 的 ACP 运行时实现了它（`acp-session-runtime.ts:210-220`）。**两者是 DSH 的不同入口** |
| 前置 | 授权 R3（**安装 DSH、可能需要 DeepSeek 凭据**）；必须使用**测试账户**，不得使用用户实际账户 |
| 方法 | 隔离 `DSH_HOME`；启动 `dsh --profile acp`；发 `initialize` → `session/new` → `session/prompt`（长任务）→ `session/cancel`；观察：① agent 是否停止产出 ② `session/prompt` 的响应如何结束 ③ 之后能否 `session/resume` ④ 是否残留子进程 |
| 通过判据 | 明确记录「cancel 被接受 / 被忽略 / 被拒绝」三选一，并附协议原文与时间戳 |
| 失败处理 | 若 DSH 未安装或版本不满足（`minimumVersions: ['0.2.0']`），记录为 BLOCKED 并说明版本缺口 |
| 证据 | 脱敏后的 NDJSON 抓包（**不得含凭据或模型输出内容**）+ 进程树快照 |
| 授权 | **R3**（安装 + 凭据） |
| 关联 | 直接影响 `docs/v5/shared-contract.md` 的 DSH 能力表与 `docs/v5/risks.md` 的 P1-DSH-APPROVAL |

#### V-04 · DSH ACP 的会话能力全表

| 项 | 内容 |
| --- | --- |
| 目的 | 补全「DSH 通过 ACP 能做什么」的完整事实 |
| 前置 | 与 V-03 同批授权 |
| 方法 | 逐项验证：`session/new`、`session/load`、`session/resume`、`session/fork`、`session/delete`、`session/set_mode`、`session/prompt`、`session/update` 事件流、`session/request_permission`、`authenticate` |
| 通过判据 | 每项记录「支持 / 不支持 / 返回错误码」+ 原始响应 |
| 失败处理 | 不支持的项直接进入 Libravion 的 DSH 能力表 |
| 证据 | 逐项结果表 + 原始响应（脱敏） |
| 授权 | R3 |

#### V-05 · MiniMax `mcode acp` / `mcode app-server` 的存在性

| 项 | 内容 |
| --- | --- |
| 目的 | 判定 MiniMax 是否存在**未被任何客户端利用**的结构化接入路径（`src/shared/agent-status/process/minimax-code-non-interactive-command.ts` 显示 `mcode` 有这两个子命令，但 Orca 只把它当终端 Agent） |
| 前置 | 授权 R3（安装 `mcode`） |
| 方法 | 隔离环境运行 `mcode acp --help`、`mcode app-server --help`、`mcode exec --help`；若 `acp` 存在则做一次最小握手（仅 `initialize`，不发 prompt） |
| 通过判据 | 三种结论之一：① 是官方 ACP → 与 DSH 同路径 ② 是私有协议 → 记录协议形状 ③ 不存在/不可用 → 记 NOT FOUND |
| 失败处理 | 若 `mcode acp` 需要登录才能启动，记录为「需凭据，未验证」 |
| 证据 | help 输出原文 + 握手响应（脱敏） |
| 授权 | **R3** |

#### V-06 · Codex App Server 在当前版本的握手与稳定面

| 项 | 内容 |
| --- | --- |
| 目的 | 复核 ZCode 报告（基于 `rust-v0.175.0`）的接口面在当前版本是否仍成立，并判定 Libravion 是否需要开 `experimentalApi` |
| 前置 | 授权 R1（只读：`codex --version`、`codex app-server --help`、`codex app-server generate-json-schema` 在隔离空 `CODEX_HOME` 下） |
| 方法 | 对比 ZCode 记录的稳定面/实验面方法数与当前生成物；重点看 `thread/*`、`turn/*`、审批方法、`account/rateLimits/*` |
| 通过判据 | 产出一份「ZCode 记录 vs 当前版本」的方法级差异清单 |
| 失败处理 | 若当前版本差异大，ZCode 报告的接口面结论需标注「已过期」，并另立任务修订 |
| 证据 | 两份 schema 清单的 diff（方法名级别） |
| 授权 | R1 |
| 关联 | 与 ZCode `CODEX-FEASIBILITY-TEST-PLAN.md` 的 T00 对应 |

### P2 · 抽离候选的机械验证

#### V-07 · 抽离演练（最小闭包）

| 项 | 内容 |
| --- | --- |
| 目的 | 把「抽离成本是估计值」变成实测值 |
| 前置 | 授权 R2；**明确授权复制相应 Orca 源码到隔离仓库**（本轮禁止的是复制进 Libravion 主仓库） |
| 方法 | 在隔离仓库中：① 复制 `src/packages/process-host`（不带 Electron 依赖的部分）② 复制 `src/main/acp/transport` ③ 把 Orca 的错误类型替换为自有类型 ④ 让测试跑通 |
| 通过判据 | 记录：**实际改动行数**、**需要替换的 Orca 内部依赖个数**、**测试通过率**、**耗时** |
| 失败处理 | 若改动量超过原估值的 2 倍，把该模块降级为 REFERENCE |
| 证据 | 隔离仓库的 commit SHA + diff 统计 |
| 授权 | R2（隔离仓库）；**不得进入 Libravion 主仓库** |

#### V-08 · 能力契约的适配映射

| 项 | 内容 |
| --- | --- |
| 目的 | 确认 Orca 的 `AgentSessionCapabilities` 能无损映射到 WF5 的 Capability Manifest（Support/Evidence/Availability/Admission 四维） |
| 前置 | R1 |
| 方法 | 逐字段映射：Orca 的 11 个能力字段 ↔ WF5 的四维；标注哪些 Orca 能力在 WF5 里没有对应、哪些 WF5 维度 Orca 没有 |
| 通过判据 | 产出一张完整映射表 + 一份「Orca 有而 WF5 无」的能力清单（作为 Libravion 契约的补充建议） |
| 证据 | 映射表 |
| 授权 | R1 |

#### V-09 · Journal 归属与 epoch 规则的负向测试

| 项 | 内容 |
| --- | --- |
| 目的 | 验证 Orca 的三条归属规则确实满足 WF5-INV-015 |
| 前置 | R2 |
| 方法 | 构造：① 迟到事件（epoch 更旧）② 修订事件省略链接成员 ③ 未解析的 child id ④ 旧 Attempt 的事件 |
| 通过判据 | 四类均**只追加历史、不覆盖当前有效状态、不回退已核验终态** |
| 证据 | 测试报告 |
| 授权 | R2 |

#### V-10 · 进程树退出证明与 `STOP_UNKNOWN`

| 项 | 内容 |
| --- | --- |
| 目的 | 验证「根进程已退但子进程存活 → STOP_UNKNOWN 而非 STOP_CONFIRMED」 |
| 前置 | R2 |
| 方法 | 构造：父进程 spawn 一个长命子进程后立即退出；断言系统不报告停止已确认 |
| 通过判据 | 断言通过 |
| 证据 | 测试报告 |
| 授权 | R2 |

### P3 · 合规与依赖验证

#### V-11 · 依赖许可证逐包实证

| 项 | 内容 |
| --- | --- |
| 目的 | 关闭[许可证与依赖](ORCA-LICENSE-DEPENDENCY-REVIEW.md) §6 的 L1–L3 |
| 前置 | 授权 R3（安装依赖）或在已装环境只读核对 |
| 方法 | 对 13 个运行时依赖 + `BUNDLED_MAIN_DEPENDENCIES` 清单逐个读 LICENSE |
| 通过判据 | 每个依赖有明确的许可证结论与义务说明；无 copyleft、无 source-available 陷阱 |
| 证据 | 逐包清单 + LICENSE 原文哈希 |
| 授权 | R3 |

#### V-12 · `@anthropic-ai/claude-agent-sdk` 的分发条款

| 项 | 内容 |
| --- | --- |
| 目的 | 判定 Libravion 能否直接依赖 Claude 原生 SDK |
| 前置 | R1（读其 LICENSE/README/条款页） |
| 方法 | 读包内 LICENSE 与官方条款；对照 MIT/Apache 判定是否允许再分发 |
| 通过判据 | 明确结论：可依赖 / 不可依赖（须改为进程级调用）/ 需额外授权 |
| 证据 | 条款原文引用 |
| 授权 | R1 |

#### V-13 · MiniMax 额度接口的合规与稳定性

| 项 | 内容 |
| --- | --- |
| 目的 | 判定该非公开接口能否作为 Libravion 的额度来源 |
| 前置 | R1（只读）+ Human/法务判断 |
| 方法 | 记录接口形状、认证方式、返回字段；**不由本项决定合规结论**，只提供技术事实供 Human 判断 |
| 通过判据 | 技术事实记录完整；合规结论由 Human 给出 |
| 证据 | 接口规格记录（不含凭据） |
| 授权 | R1 + Human 决策 |

### P4 · 治理层自建的设计验证

#### V-14 · 全局所有权键的原子认领设计评审

| 项 | 内容 |
| --- | --- |
| 目的 | 验证 Libravion 自建的认领机制满足 WF5-INV-017 |
| 前置 | R1（设计评审） |
| 方法 | 读 Orca 的 `src/main/daemon/AGENTS.md`（端点所有权协议 + 七轮评审教训），对照 WF5-INV-017 设计 Libravion 的条件更新方案；做并发与旧写入者隔离的负向推演 |
| 通过判据 | 设计能覆盖：并发认领、旧写入者、时钟回拨、进程崩溃、TTL 过期 |
| 证据 | 设计评审记录 + 负向场景清单 |
| 授权 | R1（设计阶段） |

#### V-15 · 外部审批授权链的设计

| 项 | 内容 |
| --- | --- |
| 目的 | 补上 Orca 与 Bridge 都没有的一环（Bridge 威胁模型 G1） |
| 前置 | R1 |
| 方法 | 设计「Core/Human 签发的审批租约 → 适配器验签 → 提交给 provider」的链路；对照 P1-DSH-APPROVAL 的解除条件 |
| 通过判据 | 设计能回答：谁签发、如何验签、租约过期怎么办、撤销怎么生效、provider 侧如何被约束 |
| 证据 | 设计文档 |
| 授权 | R1（设计阶段） |

### P5 · 事实性核对（不需运行）

#### V-16 · Libravion 内部一致性核对

| 项 | 内容 |
| --- | --- |
| 目的 | 检查本轮研究结论是否与 Libravion 既有文档冲突 |
| 前置 | R1 |
| 方法 | 逐条比对本轮结论与 `docs/v5/shared-contract.md`、`docs/v5/risks.md`、`docs/v5/tracks.md`、`docs/architecture/master-blueprint.md`；特别是：① DSH 的 `独立 Session Cancel = UNSUPPORTED` ② P1-DSH-APPROVAL 的状态 ③ BP-009 的缺口 |
| 通过判据 | 产出「需修订的既有结论清单」，含建议措辞（**不直接修改历史文档** —— 那是另一次授权） |
| 证据 | 冲突清单 |
| 授权 | R1 |

## 2. 任务依赖关系

```
V-01 ──┬─→ V-07 ──→ (P1 阶段抽离决策)
       └─→ V-11, V-12

V-03 ──┬─→ (修订 DSH 能力表)
       └─→ V-04 ──→ (ACP 最小实现选型)

V-05 ──→ (MiniMax 路线判定)

V-06 ──→ (Codex 适配的接口面基线)

V-02, V-09, V-10 ──→ (机制层抽离的测试基线)

V-08, V-14, V-15 ──→ (契约冻结 P0)

V-13 ──→ (Human 合规决策)

V-16 ──→ (本轮成果与既有文档的一致性收尾)
```

## 3. 建议的授权批次

| 批次 | 任务 | 级别 | 理由 |
| --- | --- | --- | --- |
| **第一批** | V-01、V-08、V-16 | **R1** | 纯只读，无安装、无凭据、无远端写入。可立即执行 |
| **第二批** | V-02、V-09、V-10、V-07 | **R2** | 需要隔离工作区与测试环境；V-07 需明确授权复制到隔离仓库 |
| **第三批** | V-06 | **R1**（若需安装 Codex 则 R3） | ZCode 已做过同款观测，可对照 |
| **第四批** | V-03、V-04、V-05 | **R3** | **需安装各家 CLI、可能需测试账户凭据**；必须逐项授权 |
| **第五批** | V-11、V-12、V-13 | **R3 / R1 + Human 决策** | 许可与合规 |
| **第六批** | V-14、V-15 | **R1** | 设计评审，不写代码 |

**第一批可在本任务分支之外立即启动（若 Human 批准本轮成果）。**

## 4. 每项验证的通用规则

1. **固定输入**：所有验证必须记录固定 SHA（本轮：Orca `793dd75aa…`；Libravion `124d7174…`；ZCode `c000ba12…`）。
2. **凭据红线**：不得使用用户实际账户凭据；不得把凭据写入日志、回执或提交；测试凭据须可撤销。
3. **数据红线**：不得把模型输出内容、真实项目代码或私人数据写入证据；协议抓包须脱敏。
4. **授权留痕**：每项验证记录授权来源（Issue URL / 评论）、执行者、attempt、时间。
5. **DB-02 三态分离**：执行记录、独立复核、人工验收分开记录；Agent 自述 PASS 只作执行记录。
6. **失败即保留**：失败、超时、状态未知时保留错误与最后已知状态，不静默重试。
7. **停止点**：任一验证发现授权边界被突破，立即停止该分支并按 DB-01 记录。

## 5. 本计划未覆盖的范围

| 项 | 原因 |
| --- | --- |
| Orca 移动端（Rust Native / 应用商店） | 与 Libravion 当前范围无关 |
| Orca 浏览器自动化、编辑器、AI Vault | 与本轮七个研究模块无关 |
| Orca 渲染层 UI 组件 | Libravion 有自有品牌资产，明确不抽 |
| Libravion 自身的接口冻结 | 需 Human 先批准本轮成果 |
| 端到端独立验证（E5） | 需在集成完成后才有意义 |

---
状态：**READY FOR HUMAN REVIEW**（本计划是待授权的验证提案，尚未执行任何一项）
