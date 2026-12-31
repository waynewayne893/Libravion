# Universe 2.5D · 桌面接线与独立体验

　　PR #87 的本地 Mac 候选从 `c43393a` 接续。传统工作台仍是默认视角。打开左栏「协作空间」，再点同一入口或「返回工作台」回到原视图。两种视角共享当前项目和会话，切换本身不创建、不切换会话。

　　先选项目并在工作台保存工作流，再进入协作空间新建空间。在详情里绑定工作流，添加对应 Agent 的实例，选择「关联工作流节点」。需要重新选择工作流时按 Esc 取消实例选择。点「刷新状态」重新读取宿主。只有当前项目里能唯一核对的会话，才可以从详情或指挥中心打开。无项目时可编辑独立布局。

## 1. 独立体验入口

模块自带一个只读的开发验证页，它挂载真实的组件，跑在合成数据上，不需要宿主、项目或账户。

```bash
cd apps/desktop
node --require ./scripts/viteWindowsGuard.cjs ../../node_modules/vite/bin/vite.js --configLoader native --port 5201 --strictPort
# 打开 http://127.0.0.1:5201/harness/universe.html
```

页面提供以下控件，用于核验不同的宿主条件：

| 开关 | 作用 | 对应的宿主能力 |
| --- | --- | --- |
| 主题 | 深色 / 浅色，写在 `document.documentElement.dataset.theme`，与外壳写主题的方式一致 | 系统的外观设置 |
| 减少动态效果 | 把 `reducedMotion` 传给 `UniverseView`，轨道与流动连线停止移动，状态不变 | 系统的「减少动态效果」偏好 |
| 窄窗 | 把 `narrow` 传给 `UniverseView`，详情面板改到画布下方 | 宿主把空间放进窄面板 |
| 规模 | 按 5 / 20 / 50 实例重新播种（也可用地址参数 `?scale=50` 直接打开） | 多实例场景的响应能力 |
| 重置演示数据 | 清掉本地布局与模板记录，重新写入样例 | — |

窄窗还有一个验证页：`apps/desktop/harness/universe-narrow.html` 把体验页放进 820px 宽的 frame，媒体查询在 frame 自己的视口上生效，用来核验 ≤900px 的窄窗布局。

页面顶部始终标注「演示数据：状态来自本地样例，不代表真实运行。」，这是演示适配器（`createFixtureAdapter`）的自我声明。

该页是开发用的：不在发布包内，不被 `index.html` 引用。

---

## 2. 模块对外接口

```ts
import { UniverseView } from './universe/Universe'
import { createHostWorkflowAdapter } from './universe/adapters/hostWorkflow'
import { browserStorage } from './universe/persistence'
```

　　组件从 `Universe.tsx` 直接导入。以下还列出 `index.ts` 汇总的工具。

| 导出 | 用途 |
| --- | --- |
| `UniverseView` | 协作空间的组合根（React 组件） |
| `createHostWorkflowAdapter()` | 真实适配器：只读宿主的工作流与共享上下文 |
| `createFixtureAdapter()` | 演示适配器：本地样例，界面会明确标注 |
| `createUniverseStore` / `reduce` / `activeSpace` | 纯 reducer 与可订阅 store |
| `loadUniverse` / `saveUniverse` / `browserStorage` | 带版本号的本地布局存储 |
| `loadConstellations` / `saveConstellations` | 星座模板的本地存储 |
| `constellationFromSpace` / `constellationToSpace` / `parseConstellation` | 星座形状的转换与导入 |
| `parseConstellationProposal` / `proposalToTemplate` | Agent 提出的方案：读取、校验，再由人确认成模板 |
| `builtinConstellations` | 七个内置星座（软件开发、双人复核、研究与落地、金融研究、数学研究、学术研究、内容创作） |
| `model` / `validation` 的全部类型与函数 | 空间、实例、连线、状态与校验规则 |

### `UniverseView` 的属性

| 属性 | 类型 | 说明 |
| --- | --- | --- |
| `projectId` | `number \| null` | 当前项目。没有项目时实例一律显示「未连接 / 状态未知」 |
| `projectName` | `string \| null` | 显示在底栏 |
| `adapter` | `UniverseAdapter` | 必填。桌面显式创建只读宿主适配器，独立验证页显式使用样例 |
| `storage` | `UniverseStorage \| null` | 本地布局存储。桌面按项目隔离，存储不可用时只在内存编辑 |
| `store` | `UniverseStore` | 宿主自带 store 时传入；此时由宿主掌管生命周期，本组件不落盘 |
| `document` | `UniverseDocument` | 初始布局，仅在本地存储为空时使用 |
| `reducedMotion` | `boolean` | 关闭轨道与流动连线的位移动画 |
| `narrow` | `boolean` | 窄面板布局：详情面板改到画布下方 |
| `sessionAction` | `(node: WorkflowNodeProjection) => (() => void) \| undefined` | 宿主核对会话后返回跳转函数，不可定位则禁用 |
| `onNotice` | `(message: string) => void` | 界面提示 |
| `onRequestAction` | `(planetId: string, action: string) => void` | 节点级人工干预。界面只列出宿主在 `allowed` 里放开的动作，并把请求交回宿主 |
| `onRequestControl` | `(control: string) => void` | 运行级控制（开始 / 暂停 / 继续 / 停止 / 删除）。动作由宿主执行 |
| `onProposeGoal` | `(agent: Agent, goal: string) => void` | 指挥中心里用自然语言提出的目标。没有它时按钮禁用并写明「不会被发送」 |

### 行为契约

1. **只读宿主**：适配器只调用 `workflow_request` 的 `list` 与 `read`，以及 `project_context_request` 的 `list`。不派发任务、不批准执行、不停止进程；全局 interlock 与会话锁仍在宿主手里。
2. **空间只保存布局**：落盘内容不含运行状态、额度或账户字段。运行状态一律由适配器投影，宿主没有报告时显示「未连接 / 状态未知」。
3. **状态来自宿主**：工作流节点的状态就是实例的状态；连线状态由它所送达的实例状态推导；共享上下文按宿主类目读取，读取失败只说明失败。
4. **不改共享入口**：本模块不修改 `Studio.tsx`、`main.rs`、现有工作流引擎与数据库迁移。
5. **干预只做转交**：`onRequestAction` / `onRequestControl` / `onProposeGoal` 只把请求交给宿主。模块自己不派发、不批准、不停止；宿主没有提供接口时按钮禁用并写明原因。
6. **连线有七种类型**：前置依赖、任务委派、上下文交接、成果传递、并行执行、条件分支、等待人工确认。只有前置依赖受环检测约束，也只有它能被映射成任务依赖；其余类型只是关系的描述。等待人工确认的连线在目标仍运行时显示为「已阻塞」。
7. **实例可以带模型**：`Planet.model` 是可选字段，只作为给读者看的备注，真正跑哪个模型由宿主决定。

---

## 3. 六处接线

| 位置 | 行为 |
| --- | --- |
| Alpha2App · View | 增加 universe，默认仍为 home |
| Alpha2App · 标题栏 | 显示「协作空间」和返回按钮 |
| Alpha2App · 内容区 | 延迟加载 DesktopUniverse，项目变化重新挂载，切换中和无效项目不加载 |
| Alpha2App · openNav | 收起 Studio 工具面板并保留来源视图 |
| Alpha2Sidebar · onWorkbench | 普通与紧凑侧栏共用入口 |
| WorkbenchEntry · WorkspaceNavigation | Orbit 图标、可读名称和当前页状态 |

　　同一挂载周期只创建一个适配器。工作流和共享上下文按项目核对，移动实例不重复读取。解绑或换绑清除旧节点和会话关联。会话导航按项目、Agent 和源标识匹配唯一未归档的 UnifiedSession，再经现有 openSession 和 selectUnifiedSession 复核。旧布局里的会话编号不参与跳转。

　　布局和模板的存储键分别追加 `.desktop.project.<id>` 或 `.desktop.independent`。开发验证页保留原键。切出前写回待保存的布局，不持久化宿主运行状态。

## 4. 交互边界

- **本地存储可能不可用**（锁定的配置目录、受限的 webview）。`browserStorage()` 在读不到时返回 `null`，界面照常可用，只是不落盘。
- **窄面板**用 `narrow` 属性；窗口宽度 ≤900px 时同样的规则由媒体查询生效。
- **减少动态效果**用 `reducedMotion` 属性；系统的 `prefers-reduced-motion` 由样式表处理。
- 星座模板的导入导出是文本框往返，没有接剪贴板与文件对话框，避免引入新的宿主依赖。
- **快捷键**：`⌘Z` / `⌘⇧Z` 撤销重做、`Delete` 删除选中、`Esc` 取消选中、`F` 聚焦、`/` 聚焦空间搜索框。输入框里不触发。
- **快捷菜单**：右键一个实例会出现「聚焦 / 复制实例 / 删除实例」。
- **编辑视图与运行视图**：运行视图去掉连线把手与添加、布局入口，顶部给出状态摘要，右侧默认切到指挥中心。宿主不需要额外的属性，视图切换在模块内部。

---

## 5. 联合回归

　　在仓库根目录执行以下命令。Mac 隐藏窗口使用临时测试宿主、生产前端和合成账本，走原生 IPC。仅在临时副本注入测试驱动，不改正式入口、数据库结构、工作流引擎或权限。

```sh
npm run typecheck
npm run build
npm test
(cd apps/desktop && node harness/studio-workspace-check.mjs)
(cd apps/desktop/src-tauri && cargo test --offline --locked --release --bin Libravion -- workflow:: session_lifecycle:: project_context::tests:: mac_desktop::tests:: --test-threads=2)
CARGO_TARGET_DIR="$PWD/apps/desktop/src-tauri/target" python3 -B apps/desktop/scripts/universe-macos-smoke.py
```
