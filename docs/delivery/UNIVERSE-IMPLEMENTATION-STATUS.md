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
| 3 | 2.5D 视觉层（CSS/SVG 球体、曲线路由、主题） | 完成 | 内置浏览器实测：暗/亮主题、语义缩放、减少动态效果、路线类型区分；Universe 定向测试 24/24 通过 |
| 4 | Space 管理与带版本本地持久化 | 完成 | `universe-persistence.test.mjs` 12 项；本地记录写入/恢复/归档实测通过 |
| 5 | Agent 详情与 Command Center | 完成 | `universe-command-center.test.mjs` 6 项；分组、定位、打开会话与共享上下文实测通过 |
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
- `src/types/xyflow-react.d.ts`：按需扩展 React Flow 类型适配层（新增 Changeset、useNodesState/useEdgesState、路径与边组件、useViewport），保持严格类型检查，未使用 `skipLibCheck`。

### Step 3 · 2.5D 视觉层

- `src/universe/Planet.tsx`：实例由受光球体、晨昏线、高光、大气辉光、地面投影与倾斜轨道环组成；轨道环颜色取自宿主投影的状态，运行态有一道沿轨移动的光弧；实例下方是状态胶囊（未连接/等待/运行中/等待确认/已完成/失败/已停止/状态未知），胶囊与目标行属于语义缩放的可读层级。
- `src/universe/Route.tsx`：连线是「形状＝类型、颜色＝状态」——依赖为实线加实心箭头、交接为虚线加折角箭头、引用为点线加圆点；颜色取自宿主投影的连线状态（计划中/等待上游/传递中/已完成/已阻塞/状态未知），活跃连线带辉光与流动虚线；18 个箭头标记按类型与状态组合生成，箭头永远与线同色同形。
- `src/universe/SpaceCanvas.tsx`：`useViewport` 读取缩放并写入画布的 `data-zoom`，语义缩放只切换样式、不触发实例重绘；`reducedMotion` 由真实运行时开关驱动，关闭轨道与连线的位移动画并让聚焦瞬时到位。
- `src/universe/universe.css`：延续 Meridian 设计变量，追加深度层（暗色渐晕、浅色纸面渐晕）、球体与轨道样式、路线类型与状态样式、语义缩放规则与减少动态效果规则。
- 演示数据（`adapters/fixture.ts`）现在与真实适配器同义：连线状态由它所送达的实例状态推导，样例依次呈现未连接、已完成、运行中、计划中四种状态与三种连线类型。

### Step 4 · 空间管理与带版本号的本地持久化

- `src/universe/persistence.ts`：本地布局存储。记录带两层版本——记录格式（`UNIVERSE_FORMAT`）与文档版本（`UNIVERSE_VERSION`）；未知格式、未知未来版本、无法解析的内容一律拒绝加载并说明原因，不做猜测；损坏的文档用模块既有的恢复逻辑修复并逐条报告；存储读不到时返回空集合并保持界面可用；存储写不进时返回中文错误而不是静默失败。
- 只保存布局：落盘内容不含任何运行状态、额度或账户字段，由测试断言守住这条线。
- `src/universe/Universe.tsx`：启动时读取一次本地记录（损坏则恢复并报告），改动后 250ms 合并写回，页面退出前再写一次；工具栏显示「已恢复本地布局 / 布局已保存 / 保存失败 / 尚未保存」，不把恢复说成保存。
- `src/universe/SpaceManager.tsx`：空间生命周期（新建、激活、改名、复制、归档、删除）保持不变；归档空间默认收起并可展开查看，归档状态随布局一起持久化。
- 新增 `narrow` 属性：宿主把空间放进窄面板时，详情面板改为画布下方，与窗口宽度 ≤900px 的媒体查询共用同一套规则。
- 开发页 `harness/universe.html`：演示数据首次写入本地存储，之后按真实流程恢复；提供「减少动态效果」「窄窗」「重置演示数据」三个开关。

### Step 5 · 指挥中心、共享上下文与详情

- `src/universe/commandCenterItems.ts`：指挥中心的读取逻辑（纯函数，可测）。状态顺序是「等待确认 → 失败 → 状态未知 → 运行中 → 等待中 → 已停止 → 已完成 → 未连接」；宿主没有报告的实例一律记为「状态未知」并归入需要人处理的一组，绝不当作空闲。
- `src/universe/CommandCenter.tsx`：右侧面板，按组列出实例、Agent、角色、工作流节点与会话绑定，提供「打开会话」与「定位」两个动作；这两个动作只调用宿主回调，不批准、不派发、不停止任何东西。需要人处理的一组顶部明确写着：确认、批准与停止由人和宿主决定。
- `src/universe/sharedContext.ts` 与 `SharedContext.tsx`：共享上下文的只读投影，按宿主类目顺序（目标与背景 → 已确认决策 → 进度 → 待办 → 文件与 Git 引用 → Agent 成果 → 已知问题 → 下一步 → 交接摘要）分组；宿主没有报告上下文时写明「未连接」，不做任何补写。
- `src/universe/Inspector.tsx`：补上工作流节点与空间级工作流绑定，实例的其余信息与编辑行为不变。
- `src/universe/Universe.tsx`：工具栏新增「详情 / 指挥中心」切换，指挥中心可把画布定位到指定实例；适配器投影新增共享上下文字段。
- 适配器契约（`adapters/workflow.ts`）新增可选的 `context` 字段；演示适配器给出三条明确标注为样例的上下文条目。

### Step 6 · 待开始


## 验证记录

- 内置浏览器（`http://127.0.0.1:5201/harness/universe.html`，合成数据、无宿主、无账户）：渲染 4 实例 3 连线；选中实例后详情面板显示 Agent、角色、状态与会话绑定；自动布局后依赖链按左右排列；拖动实例位置持久化；从把手连线后连线数 3 → 4；删除实例后实例 4 → 3 且相关连线一并清理；控制台无错误。
- 界面表现为演示模式时，顶部明确标注“演示数据：状态来自本地样例，不代表真实运行”。
- Step 3 视觉核验（后台内置浏览器，`http://127.0.0.1:5201/harness/universe.html`，合成数据、无宿主、无账户）：暗色主题下渲染 4 实例 3 连线，球体受光、大气辉光、地面投影与倾斜轨道环均可见；运行态实例轨道出现移动光弧，已完成实例轨道转为绿色；依赖线为实线实心箭头（已完成、绿色），交接线为虚线折角箭头（传递中、蓝色并带流动虚线），引用线为点线圆点箭头（计划中、灰色）；三种连线标签落在各自连线上。
- 浅色主题（`:root[data-theme='light']`）实测：纸面画布、球体阴影转为纸面投影、大气辉光减弱，状态胶囊与轨道颜色保持可读。
- 语义缩放实测：缩放 0.85 时状态胶囊与副标题可见、目标行隐藏；缩放 < 0.55（far）时副标题、状态胶囊与连线标签隐藏，仅保留实例名与轨道；缩放 ≥ 1（near）时目标行出现。
- 减少动态效果实测：画布带 `is-reduced-motion` 时轨道光弧与流动连线的 `animation-name` 由 `uni-orbit`/`uni-flow-12` 变为 `none`，状态颜色与文案不变；`prefers-reduced-motion: reduce` 媒体查询同样生效。
- 控制台无错误、无警告；`tsc --noEmit` 通过；桌面全量 node 测试 856/856 通过。
- 已修复的缺陷：连线标签缺少绝对定位，三条标签叠在画布左上角（已在浏览器截图中发现并修正）。
- Step 4 持久化实测（后台内置浏览器）：启动读取本地记录并显示「已恢复本地布局」；新建空间后指示变为「布局已保存」，磁盘记录为 `{format:1, version:1}` 且只含布局；重载后空间与名称原样恢复；归档后空间默认收起并出现「归档 1」，重载后仍为归档；减少动态效果开关经属性传递到画布（`.uni-canvas` 类名含 `is-reduced-motion`）；窄窗模式下 `.universe-main` 变为纵向、详情面板占满宽度并位于画布下方。
- 浅色主题近景：Agent 标识置于柔和白色托底之上，深色标识在深色球体上仍可读；窄窗布局与深色主题截图均无控制台错误。
- Step 4 修复的缺陷：演示页「重置演示数据」会被页面退出时的自动落盘覆盖，导致重置无效；重置请求改由会话标记携带，新页面接管后再清一次记录。
- Step 4 全量 node 测试 868/868 通过，`tsc --noEmit` 通过。
- Step 5 指挥中心实测（后台内置浏览器）：面板按组显示「运行中 1（设计复核，demo-session-3）」「已完成 1（实现执行，demo-session-2）」「未连接 2（架构规划、文档整合，均标为未连接）」；共享上下文按类目顺序显示目标与背景、已确认决策、下一步三条；点「定位」后画布选中对应实例（planet-3）；点「打开会话」后宿主回调收到 demo-session-3 并在页面回显；控制台无错误。
- Step 5 修复的缺陷：纯逻辑模块 `commandCenter.ts` 与组件 `CommandCenter.tsx` 仅大小写不同，在大小写不敏感的文件系统上会互相覆盖；纯逻辑模块改名为 `commandCenterItems.ts`。
- 全量 node 测试 874/874 通过，`tsc --noEmit` 通过。



## 边界

- 不修改 `Studio.tsx`、`main.rs`、现有工作流引擎与其它共享入口；接线以独立说明与最小补丁建议交付。
- 不修改数据库迁移结构。
- 不自动派发任务、批准执行或停止真实进程。
- 不合并主线、不覆盖稳定版、不正式发布。
