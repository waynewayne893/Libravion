# Libravion 工程实施文档（E0）

本目录收录 E0 阶段的工程规划与核验文档。当前批次为 **LIBRAVION-ENG-E0-002 · Attempt 2**（DeepSeek Harness 接管）。

> **状态**：`execution=succeeded`（仅 R2 文档与静态核验）· `review=pending` · `acceptance=pending`。
> **重要**：MiniMax Attempt 1 的 9 份原始文件未能在本机恢复（0/9），本目录为 DSH Attempt 2 重建稿，不冒充 MiniMax 原文。详见[接管回执](E0-002-DSH-TAKEOVER-RECEIPT.md)。
> **边界**：本批次不含代码脚手架、依赖安装、真实 Provider 调用或凭据接触；E1 编码须另行授权。

## 文档清单

| 文件 | 内容 | 状态 |
| --- | --- | --- |
| [D01 · 设计资产核验](D01-DESIGN-ASSET-VERIFICATION.md) | ZIP/Manifest/PDF/画板/Tokens 完整性 | PASS（R1 只读） |
| [D02 · 页面与交互清单](D02-PAGE-INTERACTION-INVENTORY.md) | Pages A–F、01–11、10 流程、22 组件、17 不变量 | 候选 |
| [D03 · Design System 工程方案](D03-DESIGN-SYSTEM-ENGINEERING.md) | Token 三层、组件、构建与测试门禁 | 候选 |
| [D04 · 前端架构与 Workbench Contract](D04-FRONTEND-ARCHITECTURE-PROPOSAL.md) | 壳层、Provider 契约、状态、安全边界 | 候选 |
| [D05 · Mock 场景登记](D05-MOCK-SCENARIO-REGISTER.md) | 16 个主场景 + 负面/安全场景 | 候选 |
| [D06 · 并行开发计划](D06-PARALLEL-DEVELOPMENT-PLAN.md) | ENG-UI/ENG-Core、WP-00–WP-12、节点分工 | 候选 |
| [D07 · 验收与阻碍登记](D07-ACCEPTANCE-BLOCKER-REGISTER.md) | AC-01–AC-17、13 项自检、BL-01–BL-13 | 候选 |
| [E0-002 · DSH 接管回执](E0-002-DSH-TAKEOVER-RECEIPT.md) | Attempt 1 恢复证据、Human 授权、产物清单 | 回执 |
| [E0-002 · 执行回执](E0-002-EXECUTION-RECEIPT.md) | Attempt 2 执行、文件哈希、DB-02 状态 | 回执 |
| [E0-002 · ChatGPT 战略复核请求](E0-002-CHATGPT-STRATEGIC-REVIEW-REQUEST.md) | Q1–Q6 与复核边界 | 待复核 |

## 输入基线

| 输入 | 固定值 |
| --- | --- |
| 仓库 | `waynewayne893/Libravion` |
| `main` 基线 | `c204d52f457cfc73dd2395f5c820ae81cd96f84c` |
| 设计包 | `libravion-desktop-complete-handoff-v0.2.zip`，SHA-256 `c243d0d5ab2335f5e765f2c7f9887f5b7da172f09bbad2e6ca1597cc377b2e5f`（本地归档，不入库） |
| E0-001 报告 | `9cc81d4139e404ce89687012a44060e7182aad1e` |
| ARCH-002 候选 | `79a095aa09ad148519923110eef1884136a94011`（未合并） |

## 复核入口

1. 先读[接管回执](E0-002-DSH-TAKEOVER-RECEIPT.md)，确认 Attempt 1 缺失事实与授权范围。
2. 按 [D01](D01-DESIGN-ASSET-VERIFICATION.md) 复核设计输入。
3. 按 D02–D07 检查范围、方案、场景、任务与验收是否自洽。
4. 将问题提交给 [ChatGPT 战略复核请求](E0-002-CHATGPT-STRATEGIC-REVIEW-REQUEST.md) 或 `waynewayne893/Libravion#10`。
5. 独立复核与 Human 验收分别记录，不以本目录自述替代。
