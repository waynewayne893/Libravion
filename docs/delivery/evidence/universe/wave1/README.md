# Universe 2.5D · Wave 1 交付证据

分支 `feat/universe-ux-wave1`（从 `local/pr87-personal-universe` Build 669 `56c1f56` 切出）。

## 改动的文件

| 文件 | 改动 |
| --- | --- |
| `apps/desktop/src/universe/routing.ts`（新增） | 四向锚点的智能选边与「选中即高亮」的关联计算，纯函数 |
| `apps/desktop/src/universe/Planet.tsx` | 四个锚点：Top / Left / Right 在球体边缘，Bottom 挂在外层容器最底部（文字与状态胶囊之下）；运行态也保持挂载，只隐藏手柄外观 |
| `apps/desktop/src/universe/Route.tsx` | 边带上 `sourceHandle` / `targetHandle` 与 `is-dimmed` |
| `apps/desktop/src/universe/SpaceCanvas.tsx` | 按两实例的相对位置选锚点；无关的实例与连线降透明（纯视图，不入 store） |
| `apps/desktop/src/universe/Universe.tsx` | 顶栏压成 44px 单行；画布底部的悬浮操作岛；右侧面板改成可折叠抽屉 |
| `apps/desktop/src/universe/SpaceManager.tsx` | 空间切换器：当前空间名 + 实例/连线数，点开是空间列表、搜索、改名、复制、归档、删除 |
| `apps/desktop/src/universe/universe.css` | 单行顶栏、分段开关、状态胶囊、悬浮岛与菜单、抽屉、降透明、窄窗下抽屉退到画布下方 |
| `apps/desktop/test/universe-routing.test.mjs`（新增） | 四向选边与链路高亮的单元测试 |
| `apps/desktop/harness/universe-wave1-check.mjs`（新增） | 这四张截图的门禁 |

## 新增的测试项

- `test/universe-routing.test.mjs`：向右 / 向下 / 向上 / 向左四种相对位置各选出哪一对锚点；两个并排但高低错开的实例仍算并排；选中一个实例时它的直接上下游与相关连线保持全亮、无关的降透明；选中一条连线时两端保持全亮；没有选中时不降透明。
- `harness/universe-wave1-check.mjs`：顶栏高度 ≤ 46px（单行）；悬浮岛在画布正中且离底 16px；编辑态下抽屉默认收起；每个实例的 Bottom 锚点中心在文字与状态胶囊之下；选中后抽屉展开且无关实例降透明；运行态顶栏仍单行、状态是胶囊、指挥中心打开；窄窗（820px）浅色主题下顶栏仍单行且悬浮岛不压在抽屉上；控制台零报错零警告。

## 四张截图

　　这四张截图在 Track C 当前构建上重拍：画面是当前的 2.5D 空间舱，不是 Wave 1 当时的球体；下表仍记录 Wave 1 当时的交付内容。

| 文件 | 内容 |
| --- | --- |
| `01-wave1-edit-dark-1280x720.png` | 编辑态：顶栏严格一行、底部悬浮岛清晰、右侧抽屉默认收起、上下节点的连线从文字下方走 |
| `02-wave1-edit-selected-chain-1280x720.png` | 选中「实现执行」后抽屉展开，上下游链路保持全亮，无关的实例与连线降透明 |
| `03-wave1-run-dark-1280x720.png` | 运行态：单行顶栏 + 状态胶囊、底部切换为空间运行控制条、右侧指挥中心 |
| `04-wave1-edit-light-and-narrow.png` | 浅色主题 + 820px 窄窗：顶栏仍是一行，悬浮岛与抽屉互不遮挡 |

`universe-wave1-report.json` 是门禁的读数。

## 已知限制

- 锚点是四个位置，每个位置同时是起点与终点（React Flow 的连接方向需要两个角色），所以 DOM 里是八个 `<Handle>`；可见的是四个点，终点那一侧平时不显示，只在画线时亮出来。
- 「运行控制」按钮是占位：运行控制归工作流引擎，宇宙面只能刷新状态，它不会假装自己能发起运行。
- 抽屉的收起会同时清掉当前选中，所以「关掉抽屉」和「取消选中」是同一个动作；Esc 同样如此。
- 仓库把 `@xyflow/react` 的类型钉在 `src/types/xyflow-react.d.ts` 上，那份声明里没有边上的 `sourceHandle` / `targetHandle`。本轮没有动这份共享声明，而是在 `src/universe/Route.tsx` 里就地扩展了边的类型。
