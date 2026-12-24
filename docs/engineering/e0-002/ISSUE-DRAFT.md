# LIBRAVION-ENG-E0-002 · UI/UX 设计工程准备

> 任务入口。按 AGENTS.md，`owner/repo#<number>` 即 Task ID。

## 任务身份

| 项 | 值 |
| --- | --- |
| Task ID | `waynewayne893/Libravion#<number>`（以本 Issue 号为准） |
| 执行者 | MiniMax |
| Attempt | 2（首版因设计包不可得仅能登记缺失项，Attempt 2 已全面重写） |
| 优先级 | P0 |
| 目标状态 | READY FOR INDEPENDENT REVIEW |

## 输入基线（固定，不可移动）

| 分支 | SHA |
| --- | --- |
| `main§ | `c204d52f457cfc73dd2395f5c820ae81cd96f84c§ |
| `docs/libravion-eng-e0-001-baseline-report§ | `9cc81d4139e404ce89687012a44060e7182aad1e§ |
| `docs/libravion-arch-002-blueprint-tech-stack§ | `f5b0e04ff2dcc9d79ea1d856b2ac96a92397a890§ |

## 授权

| 项 | 值 |
| --- | --- |
| 级别 | **R2（限定）** |
| 范围 | 只读核验设计资产 + 在独立工作区生成 `docs/engineering/e0-002/` 下工程文档 |
| 远端写入 | 推送候选分支与创建 **Draft PR**，由 Human 授权后执行（见 `PUSH-HANDOFF.md`） |
| 明确不做 | 修改 `main`、修改原始设计/品牌资产、推送设计包、编写产品源码、安装依赖、启动子 Agent、接入真实模型、新增凭据或计费资源、解除历史安全门禁 |

## 范围

**交付：** 设计资产核验、页面与交互清单、Design System 工程方案、前端架构提案、Mock 场景登记、并行开发计划、验收与阻碍登记、执行回执。

**不交付：** 任何产品源码；任何技术选型的冻结决定（仍待 Human 裁决）。

## 验收条件

1. 四个授权包 SHA-256 与声明一致，CRC 全通过，Manifest 89 条逐条复核通过；
2. PDF 52 页 / 画板 52 张 1920×1080 / ICO 6 层 / 不变量 17 条 / 原型 20 视图 / 跨包字节声明 4 条 全部实测成立；
3. 品牌资产三源逐字节一致（24/24 + 2/2）；
4. 页面清单全部引自 Unified Specification 原文，无推断；
5. 17 条不变量逐条给出 E1 落实位置；
6. 工作包覆盖全部 17 页位 / 20 视图，每包含 10 项要素，节点分布不集中；
7. 验收矩阵含规范 §11.3 的 13 项自检；
8. `sha256sum -c SHA256SUMS` 全绿；
9. `main` 与任何既有文件零改动。

## 证据

| 项 | 位置 |
| --- | --- |
| 交付目录 | `docs/engineering/e0-002/` |
| 校验表 | `docs/engineering/e0-002/SHA256SUMS` |
| 执行回执 | `docs/engineering/e0-002/E0-002-EXECUTION-RECEIPT.md` |
| 推送交接 | `docs/engineering/e0-002/PUSH-HANDOFF.md` |

## 需 Human 裁决（4 项）

1. **Workflow Builder** 是否纳入 E1（设计权威中不存在；建议不纳入）；
2. 随包 CSS 漂移处置（建议以 JSON 为唯一权威 + 自建生成脚本）；
3. 规范 §12 的 5 项实质开放决策锁定（建议默认已列于 D07 §2）；
4. D-TS-01 / 02 / 03 技术路线裁决。

## DB-02 状态

| 维度 | 值 |
| --- | --- |
| execution | succeeded（限核验与规划文档） |
| review | **pending** |
| acceptance | **pending** |

> 按 DB-02，执行、独立复核、人工验收三者分离。本 Issue **不**自验收。

