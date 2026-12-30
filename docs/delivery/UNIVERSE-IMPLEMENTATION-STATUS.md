# Universe 2.5D 实施状态

面向接续者：本文件记录实施进度、已验证证据、失败测试与剩余事项。依据本文件、Git 提交与失败测试即可接续，无需重读历史。

## 固定基线

| 项 | 值 |
| --- | --- |
| 仓库 | `waynewayne893/Libravion` |
| 基线 Build | 585 |
| 基线 SHA | `9ea8141dd46d2af4993a8947f2235934cce7f749` |
| 独立分支 | `feat/universe-2.5d` |
| 独立 worktree | `/Users/brantwayne/Desktop/Libravion/universe-2.5d` |

实施路径由 Human 在《固定实施路径》中确定，按 Step 1 → Step 9 顺序执行。

## 步骤进度

| Step | 内容 | 状态 | 证据 |
| --- | --- | --- | --- |
| 0 | 基线、worktree、复用登记、状态文档 | 完成 | 本文件 |
| 1 | model / validation / store + 数据结构测试 | 完成 | `apps/desktop/test/universe-model.test.mjs` 12/12 通过；`tsc --noEmit` 通过 |
| 2 | 自由画布（React Flow）+ Planet/Route 交互 | 进行中 | |
| 3 | 2.5D 视觉层（CSS/SVG 球体、曲线路由、主题） | 未开始 | |
| 4 | Space 管理与带版本本地持久化 | 未开始 | |
| 5 | Agent 详情与 Command Center | 未开始 | |
| 6 | 真实工作流 / 会话 / fixture 适配层 | 未开始 | |
| 7 | Constellation 模板 | 未开始 | |
| 8 | 独立体验入口与主线接线说明 | 未开始 | |
| 9 | 测试、界面验证与性能记录 | 未开始 | |

## Step 1 交付内容

- `src/universe/model.ts`：Space / Planet / Route / Viewport / WorkflowBinding 与实例级 ID 生成。Planet 承载身份与位置，不承载运行状态。
- `src/universe/validation.ts`：路由引用校验、自环拒绝、依赖环检测、存储文档恢复（损坏记录被报告并丢弃，未知高版本被拒绝）。
- `src/universe/store.ts`：纯 reducer + 可订阅 store，含撤销/重做、空间增删改复制归档、实例增删改移、连线增删。
- `src/universe/index.ts`：模块公开出口。

已验证行为：同一 Provider 可创建多个互不影响的实例；删除实例时相关连线一并清理；无效引用、自环、重复连线被拒绝；依赖连线不得形成环（handoff/reference 允许成环）；不同空间数据互相隔离；复制空间生成新的实例与连线 ID；撤销与重做可复原文档；损坏存储可恢复并逐条报告。

## 边界

- 不修改 `Studio.tsx`、`main.rs`、现有工作流引擎与其它共享入口；接线以独立说明与最小补丁建议交付。
- 不修改数据库迁移结构。
- 不自动派发任务、批准执行或停止真实进程。
- 不合并主线、不覆盖稳定版、不正式发布。
