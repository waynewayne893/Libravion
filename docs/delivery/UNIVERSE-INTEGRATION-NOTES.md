# Universe 2.5D · 独立体验入口与主线接线说明

面向主线接线者：本文件给出独立体验入口的用法、模块对外接口，以及把协作空间接进现有外壳的**六个插入点**与最小补丁建议。

本分支**没有修改**任何共享入口（`Alpha2App.tsx`、`Alpha2Sidebar.tsx`、`WorkbenchEntry.tsx`、`Studio.tsx`、`main.rs`、现有工作流引擎）。下面的补丁只是建议，接线由主线在自己的分支上决定与执行。

---

## 1. 独立体验入口

模块自带一个只读的开发验证页，它挂载真实的组件，跑在合成数据上，不需要宿主、项目或账户。

```bash
cd apps/desktop
node --require ./scripts/viteWindowsGuard.cjs ../../node_modules/vite/bin/vite.js --configLoader native --port 5201 --strictPort
# 打开 http://127.0.0.1:5201/harness/universe.html
```

页面提供三个开关，用于核验不同的宿主条件：

| 开关 | 作用 | 对应的宿主能力 |
| --- | --- | --- |
| 减少动态效果 | 把 `reducedMotion` 传给 `UniverseView`，轨道与流动连线停止移动，状态不变 | 系统的「减少动态效果」偏好 |
| 窄窗 | 把 `narrow` 传给 `UniverseView`，详情面板改到画布下方 | 宿主把空间放进窄面板 |
| 重置演示数据 | 清掉本地布局与模板记录，重新写入样例 | — |

页面顶部始终标注「演示数据：状态来自本地样例，不代表真实运行。」，这是演示适配器（`createFixtureAdapter`）的自我声明。

该页是开发用的：不在发布包内，不被 `index.html` 引用。

---

## 2. 模块对外接口

```ts
import { UniverseView, createHostWorkflowAdapter, browserStorage } from './universe'
```

`src/universe/index.ts` 导出的东西：

| 导出 | 用途 |
| --- | --- |
| `UniverseView` | 协作空间的组合根（React 组件） |
| `createHostWorkflowAdapter()` | 真实适配器：只读宿主的工作流与共享上下文 |
| `createFixtureAdapter()` | 演示适配器：本地样例，界面会明确标注 |
| `createUniverseStore` / `reduce` / `activeSpace` | 纯 reducer 与可订阅 store |
| `loadUniverse` / `saveUniverse` / `browserStorage` | 带版本号的本地布局存储 |
| `loadConstellations` / `saveConstellations` | 星座模板的本地存储 |
| `constellationFromSpace` / `constellationToSpace` / `parseConstellation` | 星座形状的转换与导入 |
| `model` / `validation` 的全部类型与函数 | 空间、实例、连线、状态与校验规则 |

### `UniverseView` 的属性

| 属性 | 类型 | 说明 |
| --- | --- | --- |
| `projectId` | `number \| null` | 当前项目。没有项目时实例一律显示「未连接 / 状态未知」 |
| `projectName` | `string \| null` | 显示在底栏 |
| `adapter` | `UniverseAdapter` | 状态来源。默认是演示适配器；真实宿主请传 `createHostWorkflowAdapter()` |
| `storage` | `UniverseStorage \| null` | 本地布局存储。传 `browserStorage()` 即可；不传则不落盘 |
| `store` | `UniverseStore` | 宿主自带 store 时传入；此时由宿主掌管生命周期，本组件不落盘 |
| `document` | `UniverseDocument` | 初始布局，仅在本地存储为空时使用 |
| `reducedMotion` | `boolean` | 关闭轨道与流动连线的位移动画 |
| `narrow` | `boolean` | 窄面板布局：详情面板改到画布下方 |
| `onOpenSession` | `(sessionId: string) => void` | 打开会话。组件只提供入口，动作由宿主执行 |
| `onNotice` | `(message: string) => void` | 界面提示 |

### 行为契约

1. **只读宿主**：适配器只调用 `workflow_request` 的 `list` 与 `read`，以及 `project_context_request` 的 `list`。不派发任务、不批准执行、不停止进程；全局 interlock 与会话锁仍在宿主手里。
2. **空间只保存布局**：落盘内容不含运行状态、额度或账户字段。运行状态一律由适配器投影，宿主没有报告时显示「未连接 / 状态未知」。
3. **状态来自宿主**：工作流节点的状态就是实例的状态；连线状态由它所送达的实例状态推导；共享上下文按宿主类目读取，读取失败只说明失败。
4. **不改共享入口**：本模块不修改 `Studio.tsx`、`main.rs`、现有工作流引擎与数据库迁移。

---

## 3. 主线接线：六个插入点

以下行号对应基线 `9ea8141`（Build 585）。每一处都是**加法**：新增一个分支，不改现有行为。

### ① `Alpha2App.tsx:178` · 视图联合类型

```diff
-type View = 'home' | 'session' | 'project' | 'settings' | 'agents' | 'resources' | 'identity' | 'updates' | 'diagnostics'
+type View = 'home' | 'session' | 'project' | 'settings' | 'agents' | 'resources' | 'identity' | 'updates' | 'diagnostics' | 'universe'
```

### ② `Alpha2App.tsx:703-715` · 标题链

```diff
       const title =
         view === 'home'
           ? '新会话'
           : view === 'settings'
             ? '设置'
+            : view === 'universe'
+              ? '协作空间'
             : view === 'agents' ? 'Agent 与账户'
```

### ③ `Alpha2App.tsx:1036-1043` · 渲染分支

与 `view === 'agents'` 等分支并列：

```diff
             {view === 'agents' && <section className="workbench-page workbench-agents">{props.agentAccountPanel}</section>}
+            {view === 'universe' && (
+              <section className="workbench-page workbench-universe">
+                <UniverseView
+                  projectId={props.activeProjectId ?? null}
+                  projectName={props.projectName ?? null}
+                  adapter={createHostWorkflowAdapter()}
+                  storage={browserStorage()}
+                  reducedMotion={prefersReducedMotion()}
+                  onOpenSession={(sessionId) => openSession(sessionId)}
+                />
+              </section>
+            )}
```

`UniverseView` 需要一个确定的高度：`workbench-page` 已是满高容器，若宿主的样式不同，给这一节加 `height: 100%`。

### ④ `Alpha2App.tsx:386` · 导航函数

`navigate(next: View)` 已经接受 `View`，加上 `'universe'` 后即可直接使用：

```ts
navigate('universe')
```

### ⑤ `Alpha2Sidebar.tsx:41` · 侧栏工作台回调

```diff
-  onWorkbench?: (view: 'agents' | 'resources' | 'quota') => void
+  onWorkbench?: (view: 'agents' | 'resources' | 'quota' | 'universe') => void
```

### ⑥ `WorkbenchEntry.tsx` · 工作台导航条目

`WorkspaceNavigation` 的 `onOpen` 类型与条目数组：

```diff
 export function WorkspaceNavigation({ compact, active, onOpen }: {
   compact: boolean; active: string
-  onOpen: (view: 'agents' | 'resources' | 'quota') => void
+  onOpen: (view: 'agents' | 'resources' | 'quota' | 'universe') => void
 }) {
   return <nav className={'workbench-links' + (compact ? ' compact' : '')} aria-label="工作台">
-    {([['agents', 'Agent 与账户', PlugZap], ['quota', '额度中心', Gauge], ['resources', '本机资源', NotebookTabs]] as const)
+    {([['agents', 'Agent 与账户', PlugZap], ['quota', '额度中心', Gauge], ['resources', '本机资源', NotebookTabs], ['universe', '协作空间', Orbit]] as const)
```

图标从 `lucide-react` 取（`Orbit` 或 `Waypoints`）。条目变多时窄栏会折叠成图标，位置由宿主决定。

---

## 4. 接线时要注意的

- **默认适配器是演示适配器**。真实宿主必须显式传 `adapter={createHostWorkflowAdapter()}`，否则界面会显示演示数据的声明。
- **没有宿主证据时是「未连接 / 状态未知」**，不是「空闲」。这是设计要求，不是缺陷。
- **`onOpenSession` 只负责把会话标识交回宿主**。组件不自己导航会话，也不假设会话已经存在。
- **本地存储可能不可用**（锁定的配置目录、受限的 webview）。`browserStorage()` 在读不到时返回 `null`，界面照常可用，只是不落盘。
- **窄面板**用 `narrow` 属性；窗口宽度 ≤900px 时同样的规则由媒体查询生效。
- **减少动态效果**用 `reducedMotion` 属性；系统的 `prefers-reduced-motion` 由样式表处理。
- 星座模板的导入导出是文本框往返，没有接剪贴板与文件对话框，避免引入新的宿主依赖。

---

## 5. 本分支没有做的事

- 没有修改 `Alpha2App.tsx`、`Alpha2Sidebar.tsx`、`WorkbenchEntry.tsx`、`Studio.tsx`、`main.rs`。
- 没有修改数据库迁移结构；第一阶段用带版本号的本地布局存储（键 `libravion.universe.layout`）与独立的模板存储（键 `libravion.universe.constellations`）。
- 没有新建调度引擎，没有引入 Three.js / R3F / WebGL。
- 没有在真实账户、真实流程或真实项目上运行过；真实适配器的 IPC 路径只在桌面端接上宿主后才能验证。
