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
| 1 | model / validation / store + 数据结构测试 | 完成 | `universe-model.test.mjs` 12/12；`tsc --noEmit` 通过 |
| 2 | 自由画布（React Flow）+ Planet/Route 交互 | 完成 | `universe-layout.test.mjs` + `universe-store.test.mjs` 11/11；内置浏览器实测 |
| 3 | 2.5D 视觉层（CSS/SVG 球体、曲线路由、主题） | 进行中 | 球体、曲线路由与主题变量已就位，待做视觉打磨与浅色主题核验 |
| 4 | Space 管理与带版本本地持久化 | 未开始 | |
| 5 | Agent 详情与 Command Center | 未开始 | |
| 6 | 真实工作流 / 会话 / fixture 适配层 | 部分 | 适配层契约与演示适配器已就绪，真实工作流读取待接线 |
| 7 | Constellation 模板 | 未开始 | |
| 8 | 独立体验入口与主线接线说明 | 部分 | 已有 `harness/universe.html` 独立体验页 |
| 9 | 测试、界面验证与性能记录 | 未开始 | |

## 已交付内容

### Step 1 · 数据模型

- `src/universe/model.ts`：Space / Planet / Route / Viewport / 空间级工作流绑定与运行状态类型。Planet 承载身份与位置，不承载运行状态。
- `src/universe/validation.ts`：路由引用校验、自环拒绝、依赖环检测、存储文档恢复。
- `src/universe/store.ts`：纯 reducer + 可订阅 store，含撤销/重做、空间与实例生命周期、瞬时移动与手势检查点。
- `src/universe/index.ts`：模块出口。

### Step 2 · 自由画布

- `src/universe/SpaceCanvas.tsx`：复用 React Flow 的拖拽、平移、缩放、选择、连线与删除；每次变化都写回文档，拖拽为瞬时移动，起点记为一个撤销步骤。
- `src/universe/Planet.tsx` / `Route.tsx`：实例球体与贝塞尔连线渲染，状态环与类型区分。
- `src/universe/layout.ts`：Dagre 可选自动布局；没有依赖时按环形排列，异常图回退到环形。
- `src/universe/Universe.tsx`：模块组合根，负责 store、适配层投影与画布接线。
- `src/universe/SpaceManager.tsx` / `Inspector.tsx`：空间列表与选中详情。
- `src/universe/universe.css`：延续 Meridian 设计变量的空间样式。
- `src/types/xyflow-react.d.ts`：按需扩展 React Flow 类型适配层（新增 Changeset、useNodesState/useEdgesState、路径与边组件），保持严格类型检查，未使用 `skipLibCheck`。

## 验证记录

- 内置浏览器（`http://127.0.0.1:5201/harness/universe.html`，合成数据、无宿主、无账户）：渲染 4 实例 3 连线；选中实例后详情面板显示 Agent、角色、状态与会话绑定；自动布局后依赖链按左右排列；拖动实例位置持久化；从把手连线后连线数 3 → 4；删除实例后实例 4 → 3 且相关连线一并清理；控制台无错误。
- 界面表现为演示模式时，顶部明确标注“演示数据：状态来自本地样例，不代表真实运行”。

## 边界

- 不修改 `Studio.tsx`、`main.rs`、现有工作流引擎与其它共享入口；接线以独立说明与最小补丁建议交付。
- 不修改数据库迁移结构。
- 不自动派发任务、批准执行或停止真实进程。
- 不合并主线、不覆盖稳定版、不正式发布。
