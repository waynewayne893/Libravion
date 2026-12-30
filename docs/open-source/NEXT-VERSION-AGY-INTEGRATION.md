# 下一版 · AGY 开源组件的评估与隔离验证

对象：[AGY PR #72](https://github.com/waynewayne893/Libravion/pull/72)（`feat/oss-asset-integration-49` @ `32cb8081`），
基础是 Kody 的下一版候选 `kody1126:collab/next-personal-workbench-49` @ `f7721963`（Build 539）。
本文件只写 MiniMax（UI/UX）这一侧读到的结论与证据，产品决定仍由 Kody、AGY、Asuka 与 Human 各按职责拍板。

## 1. 结论先说

- **AGY 的三个组件可以逐个评估，但 PR #72 整体不能并入。** 该分支基于 `509`，与 `#71` 的产品增量在 `markdownParser.ts`（610 行）、`unifiedSession.ts`、`sessionSearch.ts`、`workflow/*` 上重叠。#72 自己也写了 `PR71-PR72-CONFLICT-AND-INTEGRATION-PLAN.md`。
- **本轮只验证了 React Flow 工作流拓扑**，因为它是三者中唯一同时满足「只读」「不碰终端与文件写权限」「正是下一版要的东西」（#八 的节点与依赖关系展示）的那一个。
- **xterm.js 终端与 CodeMirror 编辑器本轮不接。** 终端要 PTY，`REVIEWED_HUMAN_PTY` 仍是 `false`；编辑器要文件写入路径。这两项都属于授权边界内的另外两条线，不能为了视觉效果打开。
- **正式集成前有一个必须先解决的条件：类型门禁。** `@xyflow/react@13.1.0` 的发布类型与本仓库的 `exactOptionalPropertyTypes: true` 不兼容，import 就在 `node_modules/@xyflow/react/dist/index.d.ts` 里报错。#72 的解法是给 `apps/desktop/tsconfig.json` 加 `skipLibCheck: true` —— 那会停掉**全仓库**的库类型检查。本轮没有采用它。
- **这道门禁的精确证据**（本轮用 `tsc -p` 单独把移植件放进类型检查范围复现）：7 条报错全部落在 `@xyflow/react/dist/index.d.ts` 自己的声明里，指向同一个原因 —— 库的 `NodeBase.origin` 是可选属性，`exactOptionalPropertyTypes` 下 `NodeType["origin"]` 是 `NodeOrigin | undefined`，不能赋给约束里要求的 `origin: NodeOrigin`。**不是我们的代码造成的，也不是我们的代码能修的**；npm 上 `@xyflow/react` 最新就是 13.1.0，没有更高版本可换。可选做法只有两个：给这个包的类型打补丁，或者用全局 `skipLibCheck` 换掉整仓的类型检查。
- **产品这一侧已经有工作流 DAG 了，所以这道门禁不在下一版的必经之路上。** #71 的 `src/workflow/` 带着完整的一套：`Editor`、`Governance`、`Handoff`、`NodeDetail`、`Parts`、`Queue`、`Relay`、`Run`、`Safety`、`StopReview`，加上 `src/WorkflowPanel.tsx` 与 `panel.css`，节点模型里本来就有 `dependsOn` 与拓扑分层 `layers()`。#八要的「节点与依赖关系展示」产品自己已经能画。因此本轮的结论是：**React Flow 保持在隔离区，不接进运行视图**；正式集成与否留给 Kody/AGY/Human 判断，但下一版不依赖它。

## 2. 组件接口（供正式集成使用）

```ts
// apps/desktop/harness/oss/TopologyGraph.tsx（自 AGY PR #72 移植，改了导入路径）
export type TopologyGraphProps = {
  nodes: readonly NodeSpec[]     // 来自 src/workflow/contract.ts
  runs?: readonly NodeRun[]      // 来自 src/workflow/contract.ts
  selected: string               // 当前选中的节点 id
  choose: (id: string) => void   // 只切换选中
}
export function buildWorkflowTopology(
  specs: readonly NodeSpec[],
  runs: readonly NodeRun[] | undefined,
  selectedId: string,
): TopologyGraphLayout          // 纯函数：节点坐标 + 依赖边，可用 node --test 直接测
```

- 布局由 `@dagrejs/dagre` 计算，左到右、确定性；缺失的运行记录与孤儿依赖都被容错处理。
- 节点状态复用产品自己的 `lr-status` 语义（`is-ready` / `is-danger` / `is-governance` / `is-running` / `is-unknown` / `is-neutral`），不另造一套状态色。
- 只读：`nodesDraggable={false}`、`nodesConnectable={false}`，点击节点只调用 `choose`；不派发、不审批、不改状态。
- 键盘路径独立存在：画布之外有一排 `.wf-topo-chip` 按钮（`aria-pressed` 标出选中），不依赖画布也能选节点。

## 3. 依赖关系

| 包 | 版本 | 许可 | 用在哪 |
| --- | --- | --- | --- |
| `@xyflow/react` | 13.1.0 | MIT | 拓扑画布 |
| `@dagrejs/dagre` | 3.1.5 | MIT | 依赖布局 |

两者都已登记进 `licenses/RUNTIME-FRONTEND-LICENSES.txt`。

与 #71 的接口兼容性已核对：`workflow/contract.ts` 只多了一个可选字段 `Proposal.parallelItems`，
`workflow/model.ts` 的 `agentName` 与 `executor` 两边一致 —— 移植组件不需要带入 #72 对这两个文件的改动
（#72 在 `model.ts` 里删掉了 `indirectInputs`，那是产品逻辑，不属于组件）。

## 4. Meridian Atelier 视觉适配

移植时把 React Flow 自身的外壳（背景点、缩放控件、连线、attribution）也收进设计体系 —— 它默认的样子在深浅两套主题里都是一块外来物：

- 画布：`--lr-surface-inset` 底、`--lr-border-subtle` 边、`--lr-radius-lg` 圆角。
- 缩放控件：`--lr-surface-panel` 底、`--lr-border-subtle` 分隔、`--lr-text-secondary` 图标，聚焦时 `--lr-border-focus` 描边。
- 连线：`--lr-border-default`，悬停或选中时 `--lr-border-focus`。
- 节点卡：沿用 AGY 的写法，已经在产品令牌里（`--lr-surface-panel` / `--lr-text-primary` / `--lr-border-default`），选中态用 `--lr-border-focus` 加 `--lr-color-brand-blue-soft-border` 的外圈。

**适配抓到一处真实对比度问题**：芯片下方的小字状态沿用了 muted 令牌，在这块底色上只有 **4.38:1**，
低于 4.5。改为 `--lr-text-secondary` 后，深色 7.14:1、浅色 8.29:1。

## 5. 隔离验证与证据

组件与预览页放在不参与产品打包的地方（`apps/desktop/harness/oss/` 与 `apps/desktop/harness/oss-topology.html`），
**没有接进任何产品界面**，也没有动 #71 的任何产品文件。

门禁在 `harness/ws03b-visual-audit.mjs` 里：

| 检查 | 结果 |
| --- | --- |
| 拓扑渲染（深/浅） | 各 14 段文字，低于 4.5 的 0 处 |
| 键盘路径 | 芯片可聚焦，Enter 后选中项改变 |
| 窄窗 800×560 | 无横向溢出 |
| 截图 | `12-oss-topology-dark-1440`、`12-oss-topology-light-1440`、`13-oss-topology-narrow-800` |

## 6. 另外两个组件：接口与为什么先不动

### 终端（@xterm/xterm 6.0.0 + @xterm/addon-fit 0.11.0）

```ts
// apps/desktop/src/components/TerminalViewport.tsx（PR #72）
export type TerminalViewportProps = {
  text: string                        // 已经有的一段输出
  cols?: number
  rows?: number
  follow?: boolean
  onFollowChange?: (follow: boolean) => void
  logRef?: React.RefObject<HTMLPreElement | null>
  ariaLabel?: string
}
```

它渲染的是**一段已有的输出**，不是活的 PTY：没有输入通道，也不持有进程。它本身不扩大权限 —— 真正要动的是它背后的宿主通道，而那是原生侧的事，`REVIEWED_HUMAN_PTY` 仍是 `false`。在授权之前，产品里只保留现有的受控终端入口，这个组件不接线。

### 编辑器（@codemirror/* 十一个包）

```ts
// apps/desktop/src/components/CodeEditorView.tsx（PR #72）
export type CodeEditorViewProps = {
  value: string
  language?: string
  readOnly?: boolean
  onChange?: (value: string) => void   // ← 写路径
  ariaLabel?: string
  className?: string
}
```

`onChange` 就是写路径。接上它之前必须先有原生侧的受控写入（绑定目录、身份复核、可回滚），否则前端等于开了一个不受控的写入口 —— 这正是「不得通过资源引用获得额外权限」与「不得扩大文件写入权限」两条要挡的。`readOnly` 的用法（只看与引用）可以先在隔离区评估。

## 7. 正式集成前要解决的事

1. **类型门禁**：报错全在 `@xyflow/react` 自己的声明里（见第 1 节的精确证据），要么给这个包的类型打补丁（范围可控，但要写进构建流程并对版本升级失败即报错），要么就 `skipLibCheck` 的取舍达成一致。MiniMax 的意见是不要用全局 `skipLibCheck` 换一块画布 —— 这一轮的隔离验证正是靠「把移植件放在类型检查范围之外」才没有削弱这道门禁。**同时也要说清楚：产品自带工作流 DAG（`src/workflow/`），这条不是下一版的前置条件。**
2. **接线位置**：#71 的 `workflow/Run.tsx` 里节点是列表，AGY 的做法是在运行视图里加一个「拓扑 / 列表」切换。接线时应当保留列表为默认，拓扑是可选视图 —— 列表在窄窗与读屏下都更稳。
3. **不要带入 #72 的其他改动**：`markdownParser.ts`、`unifiedSession.ts`、`sessionSearch.ts` 与 #71 的产品增量重叠，#71 的公式解析（金额与公式的区分）比 #72 的更严，按 #71 为准。
4. **终端与编辑器**：维持 HOLD，不因本次组件评估而改变 `REVIEWED_HUMAN_PTY=false` 与文件写入边界。
