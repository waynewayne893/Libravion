# E0-002 · ChatGPT 战略复核请求（Strategic Review Request）

> 任务：`LIBRAVION-ENG-E0-002` · Attempt 2 · 执行者：DeepSeek Harness（DSH）
> 请求对象：ChatGPT（外部战略顾问）
> 输入基线：`c204d52f457cfc73dd2395f5c820ae81cd96f84c`（`main`）
> 生成日期：2026-12-13
> 状态：**待复核**（`review=pending`；本文件不是验收结论）

## 0. 前置声明

1. MiniMax Attempt 1 的原始文档在本机**未恢复**，因此其 Q1–Q6、六处自我纠正、三处包级缺陷、四项不建议事项**无法逐字保留**。本文件中的 Q1–Q6 是 **DSH 重新提出**的 Attempt 2 问题，不代表 MiniMax 原文。
2. 本请求只征求**战略与工程判断**，不请求授权、不请求验收、不请求代替独立复核。
3. DSH 未回答本文件中的问题；请 ChatGPT 在回复中给出判断与理由。

## 1. 复核材料

| 材料 | 位置 | 说明 |
| --- | --- | --- |
| 设计索引 | [docs/design/README.md](../design/README.md) | v0.2 Complete、预期 SHA-256 与版本优先级 |
| D01 设计资产核验 | [D01](D01-DESIGN-ASSET-VERIFICATION.md) | 89/89 Manifest、52 页/52 画板、Tokens 同字节 |
| D02 页面/交互清单 | [D02](D02-PAGE-INTERACTION-INVENTORY.md) | Pages A–F、01–11、10 流程、22 组件、17 不变量 |
| D03 Design System | [D03](D03-DESIGN-SYSTEM-ENGINEERING.md) | Token 三层、组件工程、测试门禁 |
| D04 前端架构 | [D04](D04-FRONTEND-ARCHITECTURE-PROPOSAL.md) | 壳层/Contract/状态/安全边界 |
| D05 Mock 场景 | [D05](D05-MOCK-SCENARIO-REGISTER.md) | 16 场景 + 负面/安全场景 |
| D06 并行计划 | [D06](D06-PARALLEL-DEVELOPMENT-PLAN.md) | ENG-UI/ENG-Core、WP 依赖、节点分工 |
| D07 验收与阻碍 | [D07](D07-ACCEPTANCE-BLOCKER-REGISTER.md) | AC-01–AC-17、13 项自检、BL-01–BL-13 |
| 接管回执 | [接管回执](E0-002-DSH-TAKEOVER-RECEIPT.md) | Attempt 1 缺失证据与授权记录 |
| E0-001 基线报告 | [9cc81d4](https://github.com/waynewayne893/Libravion/blob/9cc81d4139e404ce89687012a44060e7182aad1e/docs/engineering/LIBRAVION-ENG-E0-001-baseline-report.md) | 工程基线、任务建议、风险 |
| ARCH-002 技术候选 | [79a095a](https://github.com/waynewayne893/Libravion/blob/79a095aa09ad148519923110eef1884136a94011/docs/architecture/tech-stack-selection.md) | Tauri/React/SQLite/契约候选（未合并） |
| 设计规范 | ZIP `specs/libravion-desktop-unified-spec-v0.2.md` | 唯一权威设计规范（本地归档） |

> 设计包 `assets/` 为本地归档，不入 Git；远端复核使用索引、D01 记录与 Human 授权副本。

## 2. 背景摘要

- 产品：Libravion Desktop，`Cloud-first Multi-Agent Workflow Infrastructure`；Windows 11 单用户；默认 `Workspace`，按需 `Control Center`。
- 设计输入已核验（D01 PASS）：52 页 PDF、52 张 1920×1080 画板、v0.2 Tokens、20 视图原型、17 条硬性不变量。
- 工程候选：Tauri v2 + React 19 + TS strict + Vite + SQLite WAL + JSON Schema 契约 + 显式 Mock。
- 当前限制：未开始编码；真实 Provider 能力/额度/取消全部 `UNVERIFIED`；DSH 工程写入门禁仅本任务文档范围；MiniMax 额度耗尽；Windows 21H2 低于 G2 基线。

## 3. 战略问题（DSH Attempt 2）

### Q1 · 范围与开工条件

**问题**：E0-002 的「设计输入核验 + D01–D07 工程准备」是否足以支持授权 E1-P0 编码？还是必须先补齐设计走查、组件级规格或 Human 对 8 项开放决策的拍板？

**请判断**：可以开工 / 需补哪些前置 / 不能开工。给出理由与最小补充集。

### Q2 · 契约先行

**问题**：是否应先把 Workbench Contract v0 冻结，再开始页面开发？P0 最小契约子集应包括哪些实体与命令（Session/Project/Task/Evidence/Approval 等）？

**请判断**：冻结粒度、允许的 additive 变更、若先写 UI 的风险。

### Q3 · 架构基线

**问题**：D04 的「Tauri v2（Rust Host）+ TS Sidecar + 单一 Store + 双态保活」是否适合作为 P0 基线？相对 Electron 全栈或多窗口方案，P0 阶段最大的技术风险是什么？

**请判断**：建议基线、必须提前验证的两项技术假设、可延后项。

### Q4 · 设计开放决策

**问题**：Unified Spec §12 的 8 项开放决策（40px 合并顶栏、Control Center 左栏 4 组顺序、表格默认密度、`Unverified` 是否允许二次确认放行、Constellation P0 形态、浅色终端底色、运行中标签关闭默认、独立会话保留策略），哪些必须在编码前锁定？推荐默认值是什么？

**请判断**：逐项给「必须锁定/可延后」与推荐值及影响。

### Q5 · 并行计划可行性

**问题**：D06 的 ENG-UI / ENG-Core 拆分、WP-00–WP-12 依赖与节点分工，在 MiniMax 额度未知、DSH 代码写入门禁未开、真实 Provider 未验证的条件下是否可行？应如何重排先后或调整 owner？

**请判断**：保留/调整的 WP、关键路径、单点故障与替代节点。

### Q6 · 验收与证据

**问题**：D07 的 AC-01–AC-17、四阶段验收门与 BL-01–BL-13 是否足以支撑独立复核与 Human 验收？还缺哪些证据或反例？

**请判断**：需要新增/删除的 AC、必须由独立节点复现的实验、不可接受的证据缺口。

## 4. 明确不建议 ChatGPT 执行的事项

1. **不要代替 Human 作授权或验收决定**：不得输出 `acceptance=accepted`，不得批准 R2/R3 动作。
2. **不要代替独立工程复核签署 `review=passed`**：可给顾问意见，但正式复核须由未参与实现的节点完成。
3. **不要假设或编造真实 Provider 能力**：Codex/DSH/MiniMax/Antigravity 的额度、取消、云端连续性均为 `UNVERIFIED`；不得把 Mock 成功写成集成成功。
4. **不要重新裁定已核验的设计包字节**：D01 已核验 SHA-256/Manifest/页数；也不要要求把 `assets/`（本地设计归档）推送入库。

## 5. 期望回复格式

对每个问题给出：

```
Qn:
- 结论：<可以/需补充/不可以；或具体方案>
- 理由：<3–5 条>
- 风险：<主要风险与触发条件>
- 需补证据：<最小证据集>
```

最后给出一段**总体建议**：是否建议进入 E1-P0、先做哪三件事、哪些必须等 Human 决策。

## 6. 边界

- 本请求不改变 DB-02 的 `review=pending` / `acceptance=pending`。
- ChatGPT 回复将作为外部顾问意见归档，不自动写入任务状态；是否采纳由 Human/协调者决定。
- 本文件不代表 DSH 对任何战略问题的回答。
