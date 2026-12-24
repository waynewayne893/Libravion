# D06 · 并行开发计划（Parallel Development Plan）

> 任务：`LIBRAVION-ENG-E0-002` · Attempt 2 · 执行者：DeepSeek Harness（DSH）
> 状态：**DSH Attempt 2 重建稿**（MiniMax Attempt 1 对应文件未恢复）
> 输入基线：`c204d52f457cfc73dd2395f5c820ae81cd96f84c`（`main`）
> 生成日期：2026-12-13
> DB-02：`execution=succeeded`（计划候选）· `review=pending` · `acceptance=pending`

## 1. 原则

1. **先契约、后并行**：Workbench Contract 与 Token 基线先行；页面开发以契约与 Mock 为输入。
2. **每条工作包可独立验收**：固定输入 SHA、固定分支、明确验收条件与证据。
3. **执行者与复核者分离**：同一人/节点不得既实现又给出独立复核结论。
4. **不混合交付**：`docs/libravion-arch-002-*` 等在途分支不承载 E0-002/E1；新任务从经核验的 `main` 起分支。
5. **能力诚实**：节点可用性、额度、取消、云端连续性未验证前，只能按 `UNKNOWN` 规划。

## 2. 轨道与职责

| 轨道 | 范围 | 典型产物 |
| --- | --- | --- |
| **ENG-UI** | 设计系统、双态壳层、Pages A–F、Pages 01–11、交互回归 | `apps/desktop`（UI）、`packages/ui`、`packages/design-tokens` |
| **ENG-Core** | 契约、Mock Provider、状态机、证据、持久化、Host/Sidecar、Adapter | `packages/contracts`、`packages/adapters/mock`、`packages/core-engine` |

**共享边界**：ENG-UI 只经 `WorkbenchProvider` 消费数据；ENG-Core 不定义视觉；两边共同遵守 17 条不变量与 WF5 任务/证据语义。

## 3. 工作包（WP）

| WP | 名称 | 轨道 | 输入 | 产物 | 依赖 | 验收门 |
| --- | --- | --- | --- | --- | --- | --- |
| WP-00 | E0-002 工程基线 | 共享 | 本文档集 | D01–D07、回执、复核请求 | — | 本任务 Issue |
| WP-01 | Workbench Contract v0 | ENG-Core | D04、D02、WF5 契约 | JSON Schema + TS 类型 + 契约测试 | WP-00 | Schema 校验、未知字段拒绝 |
| WP-02 | Mock Provider | ENG-Core | WP-01、D05 | `packages/adapters/mock` + fixtures | WP-01 | 16+ 场景可回放 |
| WP-03 | Design Tokens 管线 | ENG-UI | D03、Tokens JSON | `packages/design-tokens` + 漂移检查 | WP-00 | lock 哈希、生成可复现 |
| WP-04 | 22 组件 + 5 会话原语 | ENG-UI | WP-03、D03 | `packages/ui` + 状态矩阵 | WP-03 | 组件测试 + axe |
| WP-05 | AppShell 与双态保活 | ENG-UI | WP-01/02/04 | 路由、壳层、Store、`Ctrl+Shift+M` | WP-04 | 双态保活回归 |
| WP-06 | Pages A–E | ENG-UI | WP-02/05、D02 | Workspace 页面 | WP-05 | 场景 MS-01/02/13 |
| WP-07 | Pages 01–11 | ENG-UI | WP-02/05、D02 | Control Center 页面 | WP-05 | 场景 MS-03–12/14 |
| WP-08 | 证据与审计链 | ENG-Core | WP-01/02、WF5 | Evidence/Event/审批 | WP-01 | MS-03/05/07/15 |
| WP-09 | Host/Sidecar 骨架 | ENG-Core | D04、`D-TS-01` | Tauri/Electron 壳 + IPC + SQLite WAL | WP-01 | 安全边界测试 |
| WP-10 | 集成与构建 | 共享 | WP-06/07/08/09 | 可构建候选 + CI（获授权后） | 上述 | 固定候选 |
| WP-11 | 独立复核 | 独立节点 | WP-10 | 复核报告 + 差异清单 | WP-10 | review |
| WP-12 | Human 验收 | Human | WP-11 | 验收决定 | WP-11 | acceptance |

## 4. 依赖图

```
WP-00 ─┬─ WP-01 ── WP-02 ─┬─ WP-05 ─┬─ WP-06 ─┐
       │                  │         └─ WP-07 ─┤
       ├─ WP-03 ── WP-04 ─┘                  ├─ WP-10 ── WP-11 ── WP-12
       │                                       │
       └─ WP-09 ───────────────────────────────┘
WP-08 ──────────────────────────────────────────┘  (与 WP-05/06/07 并行，供证据/UAT)
```

可并行窗口：

- **窗口 A（契约/Token）**：WP-01、WP-03 可并行；由同一协调者保证命名与版本一致。
- **窗口 B（Mock/组件）**：WP-02、WP-04 在 A 完成后并行；WP-08 可与 WP-02 并行。
- **窗口 C（页面）**：WP-05 完成后，WP-06 与 WP-07 可并行；两边只共享 `ui` 与 Provider client。
- **窗口 D（整合）**：WP-10 前必须完成 WP-06/07/08/09；不允许边集成边改契约。

## 5. 节点分工（候选，能力待核验）

| 节点 | 候选职责 | 当前约束 |
| --- | --- | --- |
| **Human** | 授权、最终验收、R3 决策 | — |
| **ChatGPT** | 外部战略顾问（按需） | 不进审批链；不代替 Human 验收 |
| **Codex** | 首选工程协调者；契约/核心候选 | 额度/并发/协议能力 `UNVERIFIED` |
| **Antigravity** | 备用协调者 / 独立复核候选 | 原生会话与停止证据 `UNVERIFIED` |
| **MiniMax** | 同级执行（UI/页面候选） | 本任务期间额度耗尽；恢复状态未知 |
| **DSH** | 同级执行（本任务执行者） | Engineering Write 仅在本任务授权范围；代码写入需另立任务 |
| **ZCode / 其他** | 弹性节点 | 不列为关键路径 |

**分工原则**：WP-06/07 可由不同执行节点并行；WP-11 必须由未参与实现的节点完成；同一工作包只允许一个 owner。

## 6. 分支、提交与集成

| 项 | 规则 |
| --- | --- |
| 基线 | 从 `main` 的固定 SHA 创建任务分支；开工前 `git ls-remote` 核验 |
| 分支命名 | `feat/libravion-e1-<wp>-<slug>`、`docs/libravion-eng-e0-002-*` |
| 一个 WP 一个 Issue | 使用 `.github/ISSUE_TEMPLATE/engineering-task.md`，写 Task ID、输入 SHA、授权、验收 |
| 提交 | 单向小步；禁止把凭据、`assets/`、运行状态、压缩包提交 |
| 集成 | 契约冻结后按 WP 顺序合并到候选分支；冲突须回到契约层解决，不得各自改语义 |
| 完成定义 | 代码 + 测试 + 证据 + 文档 + 独立复核（review 之外） |
| 回滚 | 每个 WP 独立可 revert；契约变更需版本号与迁移说明 |

## 7. Definition of Ready / Done

**Ready**：

- Issue 已按模板建立，输入 SHA 固定；
- 授权范围明确（R1/R2/R3）；
- 依赖工作包已通过其验收门；
- 验收条件与 Mock 场景已列出。

**Done**：

- 固定候选 SHA 可构建；
- 约定测试通过（类型、单元、契约、UI 场景）；
- 证据 JSON 与截图哈希落盘；
- 文档更新（README/HANDOFF/本目录）；
- 独立复核完成（或明确 `pending` 且不宣称通过）。

## 8. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 契约未冻结即开页 | 返工/状态不一致 | WP-01 先行；additive 变更需版本 |
| 设计细节缺口 | 视觉偏差 | 三件套走查（Spec/画板/原型）+ Human 目视 |
| MiniMax 不可用 | UI 并行度下降 | DSH/Antigravity/Codex 重排；不假设额度 |
| DSH 工程写入门禁 | 代码任务无法执行 | 另立授权任务；本任务只交付文档 |
| 宿主 Windows 21H2 | G2 安全准入阻塞 | P0 纯 Mock 先行；G2 前升级/隔离 |
| 真实 Provider 未验 | 误把 Mock 当集成 | 能力四维 + `UNKNOWN` 标签；单独验证任务 |

## 9. 后续需建立的 Issue（建议）

1. E1-B01 Workbench Contract v0
2. E1-B02 Mock Provider + 场景回放
3. E1-A02 Design Tokens 管线
4. E1-A03 22 组件 + 会话原语
5. E1-A04 AppShell 双态保活
6. E1-A05 Pages A–E
7. E1-A06 Pages 01–11
8. E1-B03 证据/事件/审批链
9. E1-A13 集成与独立复核

> 以上为规划标识，正式任务须按仓库规则建立 GitHub Issue 并固定输入 SHA；本任务不创建这些 Issue。

## 10. DB-02 记录

| 维度 | 状态 | 说明 |
| --- | --- | --- |
| execution | `succeeded` | 计划候选，无代码/依赖落地 |
| review | `pending` | 需独立复核依赖、分工与门禁 |
| acceptance | `pending` | Human 最终验收 |
