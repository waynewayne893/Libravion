# Libravion Master Blueprint（v0.3-draft 候选）

> 工作编号：`LIBRAVION-ARCH-002`（本地工作参考，GitHub 尚无对应 Issue） · 状态：**PROPOSED · READY FOR HUMAN REVIEW**
> 输入基线：`c000ba120ccb0804d70a4b5b97026ffd79b55777`（基于 `124d7174ed75d59067b65b96c4fc150d5670d526` 及 `origin/main` `ed637c00109c206803b13dba512c190bf22c820f`）
> 当前阶段为 **Product Design 收尾与 Master Blueprint 细化**。本文及配套文档中的全部架构设计和技术选型均标为 **PROPOSED**，全部依赖运行期或外部厂商的能力均标为 **UNVERIFIED**（`Availability: UNKNOWN`，`Admission: PENDING`）。实施授权、技术栈拍板、依赖安装与部署由 Human 另行批准。

- **技术选型方案**：[tech-stack-selection.md](tech-stack-selection.md)（桌面壳层、前端 Token 与保活、SQLite WAL、契约与 Adapter、Windows 安全约束与待决项 `D-TS-01`–`D-TS-04`）
- **细化蓝图 · 上半部（工作台、会话、适配器与存储）**：[bp-001-005-workspace-runtime-storage.md](blueprints/bp-001-005-workspace-runtime-storage.md)
- **细化蓝图 · 下半部（治理、工作流引擎、事件总线、编排构建与云端接续）**：[bp-006-010-governance-workflow-cloud.md](blueprints/bp-006-010-governance-workflow-cloud.md)
- **上位约束**：[AGENTS.md](../../AGENTS.md)（DB-01 / DB-02） · [v0.2 Complete 设计索引](../design/README.md)（17 条硬性不变量） · [WF5 共享契约 `0.3.0-draft`](../v5/shared-contract.md)（18 条协议不变量） · [Codex 候选架构](../research/codex/CODEX-ADAPTER-PROPOSAL.md)

---

## 1. 系统分层架构总览（PROPOSED）

```mermaid
flowchart TD
    subgraph UI["Desktop Dual-Surface UI (React 19 + TS + v0.2 Tokens)"]
        WS["Workspace (Layer 1-2: Pages A-F)"]
        CC["Control Center (Layer 3: Pages 01-11)"]
        STORE["Unified Client Store (Single Source of Truth)"]
        WS <--> STORE
        CC <--> STORE
    end

    subgraph HOST["Native Host Shell (Tauri v2 Rust / Alt: Electron)"]
        WIN["40px Windows Chrome + High-DPI"]
        PTY["ConPTY Session Pool (Survives Mode Switch)"]
        JOB["Windows Job Objects (verify_stop)"]
        DPAPI["Windows Credential Manager (DPAPI)"]
    end

    subgraph CORE["Deterministic Local Core Sidecar (TypeScript)"]
        PG["Policy Guard (DB-01 R1-R3 + Data Policy)"]
        WF["Workflow Engine (Ownership + Intent + Journal)"]
        RM["Resource Manager (Honest Unknown Quota)"]
        EB["Event Bus (EVT-* Idempotent Envelope)"]
        WB["Workflow Builder (Generic In-Project DAG)"]
        MCP["Embedded Local MCP Server"]
        SQL["SQLite WAL + Content-Addressed Evidence Store"]
        PG --> WF
        RM --> WF
        WB --> WF
        WF <--> SQL
        WF <--> EB
        MCP <--> PG
    end

    subgraph ADAPTERS["Provider Adapters (11-Method Contract + 4D Capability)"]
        A_CDX["Codex Adapter (App Server / exec / cloud)"]
        A_DSH["DSH / OpenCode Adapter (Concurrency=1, Write BLOCKED)"]
        A_EXT["Antigravity / Grok Build / MiniMax (UNVERIFIED Slots)"]
        A_GPT["ChatGPT External Session (Read-only + Redacted Excerpt)"]
    end

    subgraph CLOUD["External Anchors & Native Cloud"]
        GH["GitHub-first Anchor (Issues / Fixed SHA / PR / Actions)"]
        NC["Vendor Native Cloud Runtimes (Cloud Continuity)"]
    end

    STORE <--> HOST
    HOST <--> CORE
    CORE <--> ADAPTERS
    ADAPTERS <--> NC
    CORE <--> GH
```

---

## 2. BP-001 至 BP-010 细化总表

| 编号 | 蓝图模块 | 核心细化方案（PROPOSED） | 关键未验证门禁（UNVERIFIED） | 详细规格 |
| --- | --- | --- | --- | --- |
| **BP-001** | Product Principles | Cloud-first、Local-optional、Provider-independent；软件工程 GitHub-first，通用 Workspace 零门槛独立使用；明确非目标与反目标；初期零新增计费基础设施，扩展走 DB-01 R3 | 既有账户真实配额、资格边界、计费口径与可移植性 | [BP-001](blueprints/bp-001-005-workspace-runtime-storage.md) |
| **BP-002** | Universal Workspace | 默认落地 `Workspace`（Pages A–F），`Control Center`（Pages 01–11）按 `Ctrl+Shift+M` 无损切换；共享单一 Store 与 Rust PTY 池；Universal Project 多态挂载资源，GitHub 默认 `Metadata-only` | 高并发标签/PTY 双态切换保活、GitHub Device Flow 私有库写入与 PR 同步 | [BP-002](blueprints/bp-001-005-workspace-runtime-storage.md) |
| **BP-003** | Session Manager | 单标签单 Agent（无 per-message 切换器）；`InteractionMode × ExecutionLocation` 正交矩阵（`CLI ≠ Local`）；接续 6 态状态机；模型切换诚实化；5 类终止/分离动作映射至 Stop/Ownership 语义 | 多客户端同线程并发锁定（`canAcceptDirectInput`）、独立 `CODEX_HOME` 发现与云端取消生效性 | [BP-003](blueprints/bp-001-005-workspace-runtime-storage.md) |
| **BP-004** | Agent Adapter & Runtime | `Agent / Model / Account / Runtime / RoleBinding` 五实体严格解耦；统一 11 项逻辑接口与四维能力清单；启动 `VersionProbe` 漂移拒载；每账户独立运行目录隔离；内置本地 MCP Server 桥接跨 Agent 协作 | Codex P0–P4 实测、DSH SDK 兼容与 `P1-DSH-APPROVAL`、Antigravity/Grok Build/MiniMax 协议级调研与准入 | [BP-004](blueprints/bp-001-005-workspace-runtime-storage.md) |
| **BP-005** | Storage & Artifact | 本地根目录默认 `D:\Libravion`（可配置）；SQLite WAL + `STRICT` + 串行事务队列承载状态、单机唯一占用与 Execution Journal；`evidence/` 内容寻址 + SHA-256；强制 `RedactionPipeline` 脱敏落盘 | 跨主机全局原子性（`WF5-INV-017`）、跨位置制品访问控制与平台留存期外归档恢复 | [BP-005](blueprints/bp-001-005-workspace-runtime-storage.md) |
| **BP-006** | Governance & Resource Scheduler | 单项目唯一协调者 `Mutex = 1` 两阶段原子交接 + `EVT-*` 审计；`Policy Guard` 执行 R1/R2/R3 门禁、拒绝厂商自动审批替代 Human、`Task Data Policy` 三维分检；`Resource Manager` 诚实未知额度与故障域标记 | 跨主机并发配额对账、公开余额 API 实测与 ChatGPT/Codex 故障域独立性核验 | [BP-006](blueprints/bp-006-010-governance-workflow-cloud.md) |
| **BP-007** | Workflow Engine | v0.2 九态任务契约与 WF5（Execution / Stop / Ownership）+ DB-02（execution / review / acceptance）精确双向映射；吸收 `G0-003-A FIX05` 异常安全未决证据与 `B2 FIX02` 释放见证新鲜度防线 | 跨平台真实原子认领、真实响应丢失补投与多节点接管端到端验证 | [BP-007](blueprints/bp-006-010-governance-workflow-cloud.md) |
| **BP-008** | Event Bus | 规范不可变 `EventEnvelope`（`EVT-*`、来源、版本、载荷哈希、脱敏标记）；幂等归并；旧 Attempt/版本迟到事件仅入历史不回退终态；TTL 不释放占用；GitHub 事件锚定与 Constellation 动态边绑定 | 真实厂商事件（Grok Build / GitHub App）乱序、重复投递、丢失恢复（`E04-C` DEFERRED） | [BP-008](blueprints/bp-006-010-governance-workflow-cloud.md) |
| **BP-009** | Workflow Builder | 通用项目内嵌声明式工作流（JSON/YAML），按角色而非硬编码厂商绑定步骤，内置独立审查与 Human 审批门禁节点，严格 `schema_version` 兼容性检查 | 可视化 DAG 编辑器双向同步与跨版本契约迁移工具 | [BP-009](blueprints/bp-006-010-governance-workflow-cloud.md) |
| **BP-010** | Cloud Continuity | 明确区分本机关机后继续运行的云端节点与暂停的本地节点；区分同宿主 `Runtime Checkpoint` 与跨节点 `Engineering Checkpoint`（固定 GitHub SHA + 接收方重算 SHA-256）；崩溃重启强制先 `reconcile(dispatch_id)` | Codex `--cloud` 离机续跑（T21）、7 天 VM 留存约束与加密备份/灾难恢复实测 | [BP-010](blueprints/bp-006-010-governance-workflow-cloud.md) |

---

## 3. 候选角色和协作路径

- **Human**：掌握最终目标决策、DB-01 R1/R2/R3 具体授权、费用批准、协调者切换确认与最终验收。
- **Codex（首选工程协调者）与 Antigravity（备用协调者）**：按受治理项目配置，满足单项目 `Mutex = 1` 互斥；切换遵循 [BP-006 两阶段原子交接](blueprints/bp-006-010-governance-workflow-cloud.md) 与 [AGENTS.md](../../AGENTS.md)。
- **MiniMax 与 DeepSeek Harness（DSH）**：严格等权的同级候选执行节点，按经核验的能力四维与授权派工（无固定主/辅视觉或架构偏置）；支持动态插拔其他符合 Adapter 契约的 Agent。
- **ChatGPT**：按需外部战略/审查顾问，仅以 `External Session` 接入，**绝不阻塞审批状态机或主干指挥连线**。
- **协作路径**：跨 Agent 工程协作采用统一任务契约、事件驱动、GitHub 固定 SHA 交付与独立审查（独立关联任务与独立实例）。所有节点的真实可用性、接管及权限均标为 **UNVERIFIED**。

---

## 4. 横切硬性不变量对齐矩阵

确保 v0.2 UI/UX 的 **17 条硬性不变量（`#01–#17`）** 与 WF5 共享契约的 **18 条协议不变量（`WF5-INV-001`–`018`）** 在蓝图各层无遗漏落地：

| 约束域 | 对应不变量 | 负责蓝图模块 | 确定性验证方式（计划） |
| --- | --- | --- | --- |
| 视觉、Token 与 Windows 桌面底线 | v0.2 `#01`、`#11` | [技术选型 §2](tech-stack-selection.md)、BP-002 | Token 漂移 CI 检查、禁用硬编码色值扫描、无 macOS 圆点 UI 自检 |
| 双态无损、通用容器与零门槛 | v0.2 `#09`、`#12`、`#13` | BP-001、BP-002、BP-005、BP-009 | 默认落地 Workspace、GitHub 默认 `Metadata-only`、`Ctrl+Shift+M` 保活测试 |
| 单标签单 Agent、`CLI ≠ Local` 与终止分离 | v0.2 `#14`、`#15`、`#16`、`#17` | BP-003、BP-004 | 正交矩阵渲染校验、5 类动作对 Stop/Ownership 影响单测 |
| 五实体解耦、等权执行与非阻断顾问 | v0.2 `#04`、`#05`、`#06`、`#07` | BP-004、BP-006 | SQLite `Mutex = 1` 部分唯一索引测试、两阶段交接 + `EVT-*` 审计测试 |
| 严禁伪验收、完整九态与诚实未知 | v0.2 `#02`、`#03`、`#08`；`WF5-INV-012`、`013`、`018` | BP-004、BP-006、BP-007 | `Agent Reported: PASS` 不可转 `Completed` 与非绿色断言；`UNKNOWN` 阻断预算启动 |
| 全局排他、持久 Intent、对账与受控释放 | `WF5-INV-001`–`011`、`015`、`016`、`017` | BP-005、BP-007、BP-008、BP-010 | 承接 `G0-003-A FIX05` 与 `B2 FIX02` 回归集；跨主机原子性由 G0-003 另验 |
| 凭据隔离、脱敏与数据策略三维分检 | v0.2 `#10`；`WF5-INV-014` | [技术选型 §5](tech-stack-selection.md)、BP-005、BP-006 | `RedactionPipeline` 负向用例、DPAPI 句柄存储检查、`SECRET` 零入模校验 |

---

## 5. 分阶段实施路线（对齐 v0.2 §11 与 WF5 G0–G4）

各阶段启动前均须由 Human 在正式 GitHub Issue 中单独授予对应级别权限（R1/R2/R3），上一阶段文档候选不自动授予下一阶段编码或运行权限：

| 阶段 | 对齐门禁 | 核心交付物 | 前置退出条件 / 准入门禁 |
| --- | --- | --- | --- |
| **Phase 0（当前）** | G0 架构收敛 | 技术选型方案 + Master Blueprint（BP-001–010）+ Codex 静态调研；补建对应 GitHub Issue | Human 拍板 `D-TS-01`–`D-TS-04`，独立复核通过并冻结 `0.3.0` 契约 |
| **Phase 1（P0 壳层与显式 Mock）** | G0 → G1 准备 | Monorepo 脚手架、`design-tokens` 消费层、双态 AppShell + Unified Store、Layer 1–3 页面与显式 `MOCK DATA`、单机 SQLite WAL 核心引擎 + 回归套件 | 通过 v0.2 13 项自检清单与核心不变量自动化测试；零真实凭据或模型消费 |
| **Phase 2（受控 Adapter 实测与最小桥接）** | G1 | 执行 [Codex 实测计划 P0–P2](../research/codex/CODEX-FEASIBILITY-TEST-PLAN.md) 最小路径；接入 Codex Adapter；完成 Antigravity / Grok Build / MiniMax 同等级协议调研 | 隔离目录实测证据（DB-02 JSON + SHA-256）、独立复核与 Human 验收 |
| **Phase 3（安全准入与多节点协作）** | G2 | 解决 `WF5-BR-R09`（受支持 OS / 隔离宿主）与 `P1-DSH-APPROVAL`；落地 Windows Job Object `verify_stop`、DPAPI 凭据绑定、DSH/OpenCode 受控接入与本地 MCP Server | 允许与拒绝路径双侧独立证据、脱敏审计验证、Human 准入批准 |
| **Phase 4（多项目弹性接续与云端联验）** | G3 → G4 | 跨主机原子认领验证（G0-003 / `E04-C`）、真实 GitHub 事件消费、Workflow Builder 可视化编辑、云端离机续跑与灾难恢复演练 | 多项目多节点端到端证据、可靠资源观测记录与 Human 最终验收 |

---

## 6. 待 Human 决策汇总

进入 Phase 1（P0 代码脚手架）或 Phase 2（实测执行）前，需要 Human 明确裁决以下事项：

1. **技术选型决策 `D-TS-01`–`D-TS-04`**：详见 [tech-stack-selection.md §7](tech-stack-selection.md#7-待-human-拍板的选型决策清单)（Tauri v2+TS Sidecar vs Electron、分发许可模式与 Codex 认证边界、`WF5-BR-R09` 宿主安全基线升级/迁移方案、v0.2 Spec §12 的 8 项交互默认值）。
2. **在途候选分支收口顺序**：确认 `chore/libravion-project-baseline-v0.2`、`research/libravion-arch-001-r01-codex` 与当前 `docs/libravion-arch-002-blueprint-tech-stack` 的评审、补建 GitHub Issue 及合并顺序。
3. **下一优先实测授权**：是否按 [CODEX-FEASIBILITY-TEST-PLAN.md §1](../research/codex/CODEX-FEASIBILITY-TEST-PLAN.md#1-授权门禁) 先授权 **P0 零推理测试（R1，零费用）** 以验证本机 Codex App Server 接口与额度字段实际形态。
