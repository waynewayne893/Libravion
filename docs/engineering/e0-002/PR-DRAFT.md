# LIBRAVION-ENG-E0-002 · UI/UX 设计工程准备（D01–D07 + 执行回执）

> **Draft PR — 不得合并。** 合并与后续 E1 编码授权均需 Human 另行决定。

**Task ID：** LIBRAVION-ENG-E0-002
**执行者：** MiniMax · Attempt 2
**DB-02：** execution = succeeded（限核验与规划文档） · review = pending · acceptance = pending

---

## 摘要

把 Libravion 已完成的 v0.2 Complete UI/UX 设计，转化为**可直接派工的 E1 前端工程实施方案**。
本 PR 只含 **12 份 Markdown + 1 份校验表**，**零产品源码、零设计资产、零依赖变更**。

任务书的核心诉求是「优先提供可以直接用于 E1 工程派工的具体方案，而非泛泛的技术研究报告」——
本 PR 按此交付：17 页位清单与 20 原型视图逐页登记、权威 Token 全量取值、
Workbench Contract 接口、21 个工作包的派工与冲突矩阵、50 余条验收断言。

---

## 固定输入核验（全部与任务书一致，远端 main 未漂移）

| 输入 | SHA |
| --- | --- |
| `main§ | `c204d52f457cfc73dd2395f5c820ae81cd96f84c§ |
| `docs/libravion-eng-e0-001-baseline-report§ | `9cc81d4139e404ce89687012a44060e7182aad1e§ |
| `docs/libravion-arch-002-blueprint-tech-stack§ | `f5b0e04ff2dcc9d79ea1d856b2ac96a92397a890§ |

---

## 设计资产核验（全绿）

| 检查 | 结果 |
| --- | --- |
| 四个授权包 SHA-256 | **4/4 与 `docs/design/README.md` 声明逐字节一致** |
| 逐成员 CRC | **4/4 全通过**（文件数 90 / 25 / 20 / 25 全部吻合） |
| Complete 包 Manifest | **89/89 条**逐条复核通过（路径 + SHA-256 + 字节数），磁盘 90 = 89 + manifest 自身 |
| PDF | **52 页** |
| 设计画板 | **52 张，全部恰为 1920×1080** |
| Windows ICO | **6 层**（16/24/32/48/64/256） |
| 硬性不变量 | **17 条**（#01–#17） |
| 原型 | **20 视图**（Workspace 7 ↔ Control Center 13） |
| 跨包字节同源声明 | **4/4 成立** |
| 品牌资产 | **24/24 + 2/2 三源逐字节一致** |

> **结论：`docs/design/README.md` 的全部声明无一例外通过复核。**

---

## 三处需登记项（本轮新发现）

1. **随包 CSS 与权威 JSON 的 6 项壳层尺寸全部漂移**（CSS 头部仍引用 v0.1 文件名）。
   → 规范 §11.2 明示以 **JSON 为唯一权威**；前端必须自建生成脚本，**禁止**直接消费随包 CSS（已落为依赖铁律 R8）。
2. **Token `sessionTaxonomy.resumeCapabilities§ 缺 `已归档§ 态**（规范 §4.3 为 6 态）。
   → 契约补键，标注为工程扩展。
3. **随包附带的品牌展示图为 AI 生成近似渲染稿**（紫色约 `#8253F7§，权威 `#7460F5§ 精确命中 0 像素；
   版式与分区名均不同）。→ **不得**作为下游参考；已登记 BLK-A8（P3 沟通项）。

---

## 相对首版的实质性纠正

| 项 | 首版 | 本版 |
| --- | --- | --- |
| Pages 01–11 的归属 | 误当作 v0.2 Control Center 组成页 | **v0.1 的 Control Center**，v0.2 完整保留、按需切入 |
| v0.2 页位 | 自拟名称（WS-B 会话中心、WS-D 挂载资源、WS-F 项目内工作流…） | **规范原文**：A Workspace / B New Session / C Session Library / D1–D4 Active Session / E1–E2 Project / F 双态切换 |
| 遗漏页位 | 漏 4 个 | 补入 **Decision Center、Activity & Logs、Compute Center、Storage Center** |
| 17 条不变量 | 3 条内容未知 | **全部已知**（规范 §10 原文） |
| Token 数值 | 预览 PNG 像素反推 + 待校准 | **权威 JSON 全量取值** |
| 视觉回归基线 | 不可建立 | **基线已具备**（52 张 1920×1080 PNG） |
| Workflow Builder | 列为 E1 页面 | **不在设计权威中** → 转待裁决项 |

---

## 交付物

| 文件 | 内容 |
| --- | --- |
| `D01-DESIGN-ASSET-VERIFICATION.md` | 四包核验、Manifest 89 条、品牌三源字节一致、三处登记项 |
| `D02-PAGE-INTERACTION-INVENTORY.md` | 17 页位 / 20 视图逐页登记 + 跨页状态契约（9 态 / tier −1..3 / 6 态接续 / CLI≠Local 矩阵 / 5 类终止动作 / 快捷键） |
| `D03-DESIGN-SYSTEM-ENGINEERING.md` | 权威 Token 全量、双主题机制、22 组件 + 5 会话原语、品牌资产工程规格、6 条机器可读不变量 → CI 门禁 |
| `D04-FRONTEND-ARCHITECTURE-PROPOSAL.md` | 四层分层 + 8 条依赖铁律、Workbench Provider 接口、UI 14 条禁止、双态保活、HostBridge 抽象 |
| `D05-MOCK-SCENARIO-REGISTER.md§ | 20 个场景，逐条对齐规范 `7 的 10 条治理流程 |
| `D06-PARALLEL-DEVELOPMENT-PLAN.md` | 21 个工作包（Codex 4 / Antigravity 4–5 / MiniMax 5 / ZCode 5 / DSH 1 条件）、owner 矩阵、15 项冲突登记 |
| `D07-ACCEPTANCE-BLOCKER-REGISTER.md§ | 17 条不变量落实位置、验收矩阵（规范 `11.3 自检 13 项 + 8 组）、四类阻碍、可延后项 |
| `E0-002-EXECUTION-RECEIPT.md` | DB-02 证据链、授权边界执行情况、8 项偏差披露 |
| `SHA256SUMS` | 12 份交付物校验值（`sha256sum -c` 可独立复核） |
| `PUSH-HANDOFF.md` / `PR-DRAFT.md` / `ISSUE-DRAFT.md§` | 推送执行与评审入口 |

---

## 请评审者重点看

1. **D02 §2** 的页位口径（v0.1 与 v0.2 的归属）——这是首版最大的纠正。
2. **D07 §2** 的开放决策建议默认 —— 8 项中 3 项已被 Token 事实固化，实质待裁决收敛为 **5 项**。
3. **D07 §7.3** 的 Workflow Builder 三选项 —— 本方案建议 **E1 不实现**。
4. **D06 §3** 的 owner 矩阵 —— 是否足以避免多 Agent 同改公共组件与共享契约。

---

## 授权与边界

- 本 PR **只**新增 `docs/engineering/e0-002/` 下 13 个文件，**不**触碰 `main` 或任何既有文件。
- **未**推送任何设计包；**未**修改品牌资产；**未**创建产品源码目录；**未**安装依赖。
- 本轮**未**接入真实模型或生产执行器；**未**新增凭据或计费资源；**未**解除任何历史安全门禁。
- 审查者与执行者**保持独立**；本 PR **不**自验收。

**最终状态：READY FOR INDEPENDENT REVIEW**

