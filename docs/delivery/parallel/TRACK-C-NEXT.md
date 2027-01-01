# Track C · Task Pack 1 登记（基线建树、真实契约接线、驾驶舱体验收口）

## 工作树、分支与基线

| 项 | 值 |
| --- | --- |
| 仓库 | `/Users/brantwayne/Desktop/Libravion` |
| 固定预集成基线 | PR #97 commit `0539ea59c7ca3730ca04a761eec207b1a8d830d6` |
| 工作树 | `/Users/brantwayne/Desktop/Libravion/universe-productivity-ux-030` |
| 分支 | `feat/universe-productivity-ux-030`（从基线直接建出，未合并任何其他开发中的功能分支） |
| 构建输出 | 本工作树独立的 `apps/desktop/dist` |
| 门禁端口 | 5201–5205（5205 是本任务包的新门禁） |

## 允许与禁止的边界

　　**允许改**：`src/universe/adapters/{workflow,workflowProjection,hostWorkflow}.ts`、`src/universe/{DesktopUniverse,Universe,Inspector,CommandCenter,EnergyCard,SharedContext,Planet,Route,ConfirmAction}.tsx`、`src/universe/universe.css`、`apps/desktop/test/universe-*.test.mjs`、`apps/desktop/harness/universe-*`、本文件与 `docs/delivery/evidence/universe/productivity-pack1/`。

　　**没碰**：`src-tauri/`、`src/workflow/contract.ts` 与 `src/workflow/` 的共享宿主类型、`Alpha2App.tsx`、`Desktop.tsx`、`main.rs`、其他节点的性能模块；零新增 npm 依赖。

## Step 1 的契约接线：真实来源、缺失表现、可用状态、写入权限

| # | 前端读取的位置 | 真实来源（核心线已提交的类型） | 缺失时的表现 | 可用状态 | 写入权限 |
| --- | --- | --- | --- | --- | --- |
| 1 | `node.publicationCount` | `NodeRun.publicationCount?: number` | 节点投影里没有这一位，摘录区不写「已发布 N 份」 | **已接线**：`WorkflowNodeProjection` 透传该字段 | 只读；发布与撤销仍走 `onRequestAction` |
| 2 | `node.followUp` | `NodeRun.followUp?: { sourceId: string; auditors: Agent[] }` | 没有这一位时不写「补查待办」 | **已接线**：投影透传，驾驶舱按契约写补查待办 | 只读；补查由宿主在任务面板里发起 |
| 3 | `node.routes` | `NodeRun.routes?: Route[]` | 没有这一位时不算路由统计 | **已接线**：投影透传 | 只读 |
| 4 | `node.requirement` | `NodeSpec.energy?: Requirement`（复杂度 / 模型偏好 / 手动标定的候选） | 没有这一位时不写「分配偏好」 | **已接线**：投影透传 `requirement` | 只读；偏好由人在任务面板里标定 |
| 5 | `NodeChoice.role / goal / acceptance` | `flow.definition.nodes` 的同名成员 | 没有这一位时下拉只写「标题 · 节点类型 · ID」 | **已接线**：`NodeChoice` 扩展这三个只读字段，仍从 `flow.definition.nodes` 读 | 只读 |
| 6 | `submitted` 与 `awaiting` 的区分 | `NodeRun.state`（契约里的 `NodeState`） | 宿主没有报告节点时写「状态未知」 | **已接线**：契约值不动，视图只在契约值被压平的那一格（`awaiting`）用节点态细分 | 只读 |
| 7 | `projection.projectBudget` | `Flow.projectBudget?: ProjectBudget`（轮次、并发、已用、在途、阻塞） | 没有预算时**胶囊隐藏**，不写任何数字 | **已接线**：`UniverseProjection` 增加可选字段，`hostWorkflow` 的 `view()` 透传 | 只读；预算由宿主改，前端只显示 |
| 8 | 顶栏提示里的两个 unavailable | `Flow.budgetUnavailable` / `Flow.requirementsUnavailable` | 两个都没报时不写提示 | **已接线**：`view()` 的 `note` 链补齐两条真实中文提示 | 只读 |
| 9 | `flows[].state` | `workflow/host` 的 `list()` 返回的运行状态 | 列表读不到时是空列表，不是猜的 | **已接线**：下拉分成「当前运行」（`active / stopping / paused / draft`）与「历史运行」两组 | 只读 |
| 10 | `panel.energy` → `<UniverseView energy>` | `workflow/energy.ts` 的 `EnergyFrame`（项目级一帧，五个产品槽位与额度窗口） | 没有这一帧时算力页签写「宿主没有报告算力证据」 | **已接线**：`DesktopUniverse` 只读透传，指挥中心的算力卡与驾驶舱的槽位都读它 | 只读；视图不自己发起额度读取 |
| 11 | `onRequestAction(planetId, action, scope, reason?)` | 契约里 `reason` 走第 4 位参数 | 没有原因时弹层只写「已定位…对应的任务」 | **已接线**：原因在弹层顶部状态提示里展示，`<Run>` 的写入路径不变 | 只转发意图；写入仍由宿主与 `<Run>` 决定 |

　　另修了一处漏翻的英文动作：`publish` 在 `nodeActionLabels` 里写「发布摘录」，不再把英文留在界面上。

## 向 Track B 提的两项接口需求

1. **共享成果的权限与撤回态**：`publicationCount` 已经能透传了，但**能不能撤回**与**谁能看**没有字段。核心线的 `Flow.publicationsUnavailable` 只能说「摘录记录无法核对」，说不出「这条摘录属于另一个项目 / 已撤回 / 权限不足」。前端需要一个只读的状态位（项目归属、撤回态、可见范围），否则界面只能写「宿主未报告」而不能写清楚为什么。
2. **画布内驳回原因直填接口**：驳回与撤销的原因现在只走到 `<WorkflowDialog><Run /></WorkflowDialog>` 的弹层顶部提示里，**画布内的实例卡片没有直填原因的入口**。核心线需要把「带原因的驳回」做成节点级动作（而不是只能从任务面板发起），画布上的实例才能在原地完成这一步。

## 验收

- `npm run typecheck`、`npm run build`、`npm test`：**1162 项，0 失败**（新增 `test/universe-productivity-pack1.test.mjs` 8 项：真实投影透传、宿主没报就不写、预算透传、两个 unavailable 的诚实降级、当前运行与历史运行分开、`publish` 中文化、项目帧的额度窗口、没有帧时的降级）。
- 既有门禁 `wave1`–`wave4`、`stage1`、`studio`、**`universe-native-check.mjs`（原生宿主）** 全过；新增门禁 `harness/universe-productivity-pack1-check.mjs`（4 张截图）。原生门禁第一次是在这一轮补跑的：它断言画布上的每个实例都在窗口内，而这一轮给画布加的左边距会把右侧的实例推出窗口 1px——已改回不再平移画布原点，只给抽屉侧留白。
- 证据：`docs/delivery/evidence/universe/productivity-pack1/`。

## 这一轮改了什么（体验收口）

- **驾驶舱分层**：第一屏按「状态头 + 打开会话 → 需要人处理的动作 → 成果输出与输入资料 → 最近运行事件」排列；`执行追溯`、`算力证据`、`节点配置` 改成单行摘要 + 折叠展开区（缺省一行「算力 · 暂无观测」）。
- **指挥中心三段切换**：`任务 | 算力 | 共享资料`，默认「任务」；顶部是真实预算胶囊；五个厂商的算力长表不再把任务列表挤出屏幕。
- **遮挡与截断**：底部 Dock 在 1280×720 与 1280×800 下距底 16px 完整可见（此前它的底边在视口下 5px，被裁掉）；右侧抽屉展开时画布右侧留出安全留白，最右的实例不再被抽屉压住，最左的实例不再贴屏幕左缘；额度槽位行与卡片副标题紧凑排版，不再横向溢出。

## 这一轮的两处边界

- **画布左缘**：实例贴着窗口左缘（基线就是这样，原生门禁也接受），要让它离左缘 12px 就得给画布加左边距，而那会把整块画布原点右移、右侧的实例反而越出窗口 1px（原生门禁会红）。取景逻辑在 `src/universe/SpaceCanvas.tsx`，不在本任务包的可改清单内，因此这一轮**没有**动左缘，只做了抽屉侧的留白。
- **既有波次的入库截图**：本任务包的可改清单只含 `docs/delivery/evidence/universe/productivity-pack1/`，因此 wave1–wave4 与 stage1–stage4 的入库截图**留在基线版本**；这六个门禁在本轮本地重跑全绿，新截图只在本任务包的目录里。合入时应当重拍那几组截图。

## 遗留与下一步

- `src/universe/podView.ts`、`model.ts`、`SpaceCanvas.tsx`、`src/workflow/` 不在本任务包的可改清单内：`podView.ts` 的纯规则与 `SpaceCanvas.tsx` 的取景逻辑本轮未动。
- 工作流绑定下拉的分组只做了「当前运行 / 历史运行」两类；核心线若给出更细的运行状态，再按它分。
- 等 Gemini 验收后再进 Task Pack 2（星座体验与 Mac WKWebView 原生验证）。
---

# Track C · Task Pack 2 登记（星座执行闭环、驾驶舱高阶交互、Mac WKWebView 原生终验）

## 工作树、分支与基线

| 项 | 值 |
| --- | --- |
| 工作树 | `/Users/brantwayne/Desktop/Libravion/universe-productivity-ux-030` |
| 分支 | `feat/universe-productivity-ux-030` |
| 起点 | `dfd55d8`（Task Pack 1 已通过验收） |
| 固定预集成基线 | `0539ea59c7ca3730ca04a761eec207b1a8d830d6`（PR #97） |
| 门禁端口 | 5201–5206（5206 是本任务包的新门禁） |

## 允许与禁止的边界

　　**允许改**：`src/universe/{Constellation,ConstellationMiniMap,GhostPreview,CollaborationCards,Universe,DesktopUniverse,SpaceCanvas,Inspector,Planet,Route,EnergyCard,SharedContext}.tsx`、`src/universe/{templates,spatial,podView}.ts`、`src/universe/universe.css`、`src/universe/ReplayScrubber.tsx`（新增）、`apps/desktop/test/universe-*.test.mjs`、`apps/desktop/harness/universe-*`、`docs/delivery/evidence/universe/productivity-pack2/`、`docs/delivery/evidence/universe/wkwebview/`、本文件。

　　**没碰**：`src-tauri/`、`src/workflow/contract.ts` 与 `src/workflow/` 的共享宿主类型、`Alpha2App.tsx`、`Desktop.tsx`、`main.rs`、其他节点的性能模块；零新增 npm 依赖。

## 四步进度

- [x] **T2-1（Step 3）** 星座可执行计划预览、角色/依赖微调与宿主移交闭环
- [x] **T2-2（Step 4 + Pack 1 遗留）** 时间轴回放、自动跟焦、画布取景与窄窗零遮挡
- [x] **T2-3（Step 4）** 算力透视层 Energy X-Ray 与跨 Agent 成果引用收口
- [x] **T2-4（Step 5）** 全矩阵视觉回归、Mac WKWebView 原生终验与边界审计

## 向 Track B 提的第三项接口需求

3. **布局提案交给宿主的入口**：核心线的 `host.proposeTemplate(projectId, template: CollaborationTemplate, goal)` 收的是**协作结构**——`{format, version, collaboration:{steps, policy}}`，每个 `Step` 是 `Task` + `dependsOn`——不是布局的 `planets/routes`。所以星座面板里「Agent 提出的方案」在确认之后**只能存成本机模板**，没有办法直接交给宿主执行。缺的是一条接受布局的入口（例如 `proposeLayout(projectId, {planets, routes, goal}, review)`），或者一条把布局映射成 `Step` 的规则：`Step.task` 有 `needs`（`plainText`/`freshText`）与 `purpose` 等语义，布局里的目标与验收标准并不一一对应，视图不能自行编造。**在核心线给出这条入口之前，视图不会把布局提案硬塞进 `proposeTemplate`，也不会伪造 `Step` 的语义。**

### T2-1 · 星座可执行计划预览、角色/依赖微调与宿主移交闭环

- **可执行预览**：读入的 Agent 方案先在画布上画成虚影（`GhostPreview`）。每个虚影卡写明实例名、角色与目标摘要，并把宿主对**验收标准、回退 Agent、能量声明**的原话写出来。宿主没声明的写「宿主未声明」，不补默认值：`acceptance` 缺失即未声明；`fallback: null` 是宿主明确说「无回退」，与「未声明」分开显示；`energy` 按 `Requirement` 逐字段校验，畸形记录读成「未声明」。
- **角色/依赖微调**：方案编辑器里可改实例的 Agent、名称、角色、模型与目标，也可**新增/移除依赖边**（依赖起点 → 依赖终点）。改动只作用在画布上的虚影，确认之前空间一个字节都不写。
- **人工门禁**：`kind === 'gate'` 的连线在虚影卡上标出「人工门禁」，并计入约束摘要。
- **约束摘要**：`ProposalConstraints` 折叠区写明实例数、人工门禁数，以及模型/验收/能量/回退四项声明各有多少。
- **宿主移交**：确认按钮是「确认并保存为模板」（本机模板）。「保存为可复用方法」走宿主的 `captureTemplate`，只在宿主在场（运行完成）时可用，否则按钮禁用并写明原因。
- **验收**：`npm run typecheck` 通过；`npm test` **1169 项，0 失败**（新增 `test/universe-constellation-execution.test.mjs` 7 项）；既有门禁 wave1–wave4 / stage1 / productivity-pack1 / studio 与原生门禁 `universe-native-check.mjs`（PASS 85 calls）全绿；证据截图 `docs/delivery/evidence/universe/productivity-pack2/05-pack2-ghost-preview-1280x720.png`。
### T2-2 · 时间轴回放、自动跟焦、画布取景与窄窗零遮挡

- **取景在画布里做**：左缘留白不再靠 CSS 平移原点（那会把右侧的实例推出窗口 1px），而是在 `SpaceCanvas.tsx` 里算：实例离画布四边至少 12px，胶囊与 Dock 占用的上下带也留空，缩放不越过 0.25–1.05。1280×720 / 1440×900 / 800×560 / 900×500 / 820×480 实测最左实例分别落在 132 / 212 / 60 / 181 / 164px，最右实例都在视口内退 12px 以上。
- **窄窗零遮挡**：画布可用高（扣掉胶囊与 Dock 的带）不足 340px 时切紧凑态——胶囊与 Dock 变小，取景额外留出上下安全带。800×560 实测：胶囊压节点标题 0、压节点卡片 0，Dock 压节点卡片 0、压节点主体 0。
- **时间轴回放**：默认 LIVE。画布顶部的时间轴把每个实例的事件合并成一条线（按宿主给出的时间排序，没有时间的事件留在行尾），拖动按序步进，横幅写「历史回放中 · #seq · 只读」，画布按那一步的状态显示；所有写入入口（添加星球、连线类型、自动布局、撤销、重做、任务与验收、指挥中心的提方案、卡片上的进会话与交接）全部锁定，「回到实时」恢复。事件缺时间戳时写「#seq · 时间未报告」，视图不补时间、不用 `Date.now()` 填。
- **自动跟焦**：默认关（Dock 里的「自动跟焦」）。打开后，新的 failed / submitted / awaiting 实例出现时画布平滑居中并保持读者当前的缩放；读者拖拽或缩放即暂停。
- **从真实会话切回 Universe**：选中的节点与缩放保留。选中项写进本机存储的**视图状态**（不是运行事实，也不进后端），回到空间时按空间与实例逐项核对后再恢复。
- **顶部非阻塞回执胶囊**：空间的每一次回执（保存、导入、布局确认）浮在画布顶部，不再把画布整体推下去；长任务在途时它一直可见。
- **端到端场景（pack2 门禁的第 7、8 条）**：harness 的演示状态可以随时弄坏一个实例，于是「自动跟焦」有了可触发的场景——打开跟焦、弄坏一个实例、刷新状态，断言画布**居中到那个需要人处理的节点**（与画布中心的偏差 ≤ 4px），注意力胶囊同时写出「1 个节点失败」。第 8 条：选一个实例、改一次视图（滚轮缩小），重新载入页面，断言**选中的实例与读者选的那个视图都还在**（视口的 transform 完全一致）。
- **聚焦的移动不算读者手势**：跟焦或「聚焦」把实例居中时，这一次移动单独标记——视图被保留并写回存储，但**不会把跟焦自己关掉**（它会继续跟着下一个新节点走），也不会被当成读者拖拽。
- **这条边界已经修掉**：控制带变高时，读者自己选过的视图**不被重新取景**，而是把实例整体平移出胶囊与 Dock 的带；只有完全落在画布里的实例才需要平移（跑出画布的实例本来就看不见，也压不到）。pack2 门禁第 9 条覆盖它：窄窗里先选实例、滚轮缩小改视图、再让一个实例失败（新胶囊出现），断言胶囊压标题 0、压卡片 0，Dock 压卡片主体 0。
- **这两条场景当场查出并修掉了三个真问题**：一是选中实例会让取景重算（视图在选中时跳动）——现在取景只看实例的**位置**，选中、改名、换标签都不再动视图；二是画布自己的取景会被当成「读者选的视图」写回存储，读者紧接着的缩放会被吞掉——现在用**视口比对**判断一次移动是不是画布自己的；三是读者上一轮留下的视图会被重新取景覆盖——现在只要存储里的视口不是「从没动过」，就不再重新取景。
- **跟焦暂停的轻提示**：读者自己拖拽或缩放画布时，跟焦立刻让位，并在顶部回执胶囊里写一句「已暂停跟焦：画布交给你了。」；跟焦本来就没开时，读者移动画布不会多出这句话。
- **事件不足两条时没有滑块**：时间轴上只有一条事件时不提供滑块，改为写「暂无可回放事件」，不编造时间点。
- **验收**：`npm run typecheck` 通过；`npm test` **1179 项，0 失败**（新增 `test/universe-replay-and-framing.test.mjs` 10 项：取景的四边留白与上下带、缩放上下限、事件合并成一条线、无时间戳的写法、横幅文案、某一步的状态、跟焦只认新出现的一个、短画布切紧凑态、时间轴控件、卡片的锁定标记）；既有门禁 wave1–wave4 / stage1 / productivity-pack1 / studio 与原生门禁 `universe-native-check.mjs` 全绿；证据截图 `docs/delivery/evidence/universe/productivity-pack2/03-pack2-replay-readonly-1280x720.png` 与 `02-pack2-narrow-light-800x560.png`。
### T2-3 · 算力透视层（Energy X-Ray）与跨 Agent 成果引用收口

- **算力透视层**：按住 E（输入框有焦点时不触发）或点顶栏「算力透视」，画布写上 `data-xray="energy"`，每个实例叠一条**只读**透视条：模型能力、窗口状态（宿主原话，不换算余额也不倒计时）、宿主推荐的接棒首位（注明「只读建议，不自动切换」）、项目级轮次预算占比（用宿主自己报的轮次数字，不编造百分比）。宿主没报的写「宿主未报告」。透视开着时卡片变高，取景跟着重算，卡片之间不压。`prefers-reduced-motion` 下瞬时显隐。
- **跨 Agent 成果引用收口**：摘录芯片（条目 / 版本 / 来源）可点，展开后写「来源节点 · X → 引用节点 · Y」；发布份数与节点状态做成徽章。来源节点按宿主给的 source 解析到空间里的实例，引用节点按宿主报的条目在实例的材料里查找，宿主没报就写「宿主未报告」。
- **验收**：`npm run typecheck` 通过；`npm test` **1184 项，0 失败**（新增 `test/universe-energy-xray.test.mjs` 5 项：宿主原话、缺失即「宿主未报告」、接棒首位、建议只是建议、预算占比用宿主数字）；既有门禁 wave1–wave4 / stage1 / productivity-pack1 / studio 与原生门禁 `universe-native-check.mjs` 全绿；证据截图 `docs/delivery/evidence/universe/productivity-pack2/04-pack2-energy-xray-1280x720.png` 与 `04-pack2-energy-xray-1280x720.png`。

### T2-4 · 全矩阵视觉回归、Mac WKWebView 原生终验与边界审计

- **Chromium 全矩阵门禁**：`npm run typecheck`、`npm run build`、`npm test` 全绿；既有门禁 wave1–wave4、stage1、productivity-pack1、studio、**css-cascade-probe** 全部重跑；新增 `apps/desktop/harness/universe-productivity-pack2-check.mjs`，六个画面、九条场景覆盖 1280×720、1440×900、窄窗 800×560、暗/亮双主题、reducedMotion、远景 `data-zoom="far"`、GhostPreview、Replay、Energy X-Ray。断言：控制台 0 error/0 warning、Dock 不裁切且离底 ≥12px、窄窗里胶囊与 Dock 压节点标题/卡片/卡片主体均为 0、画布最左实例 left ≥12px、最右实例不出视口且退 ≥12px、卡片互不重叠。证据 `docs/delivery/evidence/universe/productivity-pack2/01..06-*.png` 与同目录的 `universe-productivity-pack2-report.json`。
- **原生终验（两条，引擎分清）**：
  - **真实 WKWebView 窗口（硬门禁，Chromium 替代不了）**：`webkit-matrix.mjs` → `webkit-snapshot.swift` 在 macOS 的 WKWebView 里开真窗口（`takeSnapshot`）拍下 5 个状态（暗/亮、窄窗、算力透视、回放），**states=5 failed=0**，每条都满足 `overflowX=false`、滚动条 0、页面就绪、可见。截图与 `matrix/webkit-matrix.json` 在 `docs/delivery/evidence/universe/wkwebview/matrix/`。这一条的页面是 harness 页，没有真实宿主。
  - **真实宿主（Rust 工作流 + 两个隔离 stdio peer + 独立 SQLite）**：`universe-native-check.mjs --out …/wkwebview` 走完审阅 → 派发 → 交接 → 验收 → 复制草稿 → 停止 → 冷启动重开，**PASS 85 calls，0 个控制台错误**。**如实记录：这一条渲染在 Chromium**（WebView invoke 换成管道，窗口不是 WKWebView），所以它的截图不是原生引擎截图；原生引擎的证据是上面那一条。报告在 `docs/delivery/evidence/universe/wkwebview/wkwebview-report.json`。
- **边界审计**：`git diff --name-only 0539ea59 HEAD` 共 60 个文件；其中 `src-tauri/`、`src/workflow/`（共享宿主类型）、`Alpha2App.tsx`、`Desktop.tsx`、`main.rs`、`package.json`/`Cargo.toml`/锁文件的改动数为 **0**。零新增 npm 依赖，未合并任何其他 Track 分支。
- **完整清单**（`git diff --name-only 0539ea59 HEAD`）：

```
  - `apps/desktop/harness/universe-native-check.mjs`
  - `apps/desktop/harness/universe-native.tsx`
  - `apps/desktop/harness/universe-pack2-states.mjs`
  - `apps/desktop/harness/universe-productivity-pack1-check.mjs`
  - `apps/desktop/harness/universe-productivity-pack2-check.mjs`
  - `apps/desktop/harness/universe-stage1-check.mjs`
  - `apps/desktop/harness/universe-wave4-check.mjs`
  - `apps/desktop/harness/universe.html`
  - `apps/desktop/harness/universe.tsx`
  - `apps/desktop/src/universe/CommandCenter.tsx`
  - `apps/desktop/src/universe/Constellation.tsx`
  - `apps/desktop/src/universe/DesktopUniverse.tsx`
  - `apps/desktop/src/universe/EnergyCard.tsx`
  - `apps/desktop/src/universe/GhostPreview.tsx`
  - `apps/desktop/src/universe/Inspector.tsx`
  - `apps/desktop/src/universe/Planet.tsx`
  - `apps/desktop/src/universe/ReplayScrubber.tsx`
  - `apps/desktop/src/universe/SharedContext.tsx`
  - `apps/desktop/src/universe/SpaceCanvas.tsx`
  - `apps/desktop/src/universe/Universe.tsx`
  - `apps/desktop/src/universe/adapters/hostWorkflow.ts`
  - `apps/desktop/src/universe/adapters/workflow.ts`
  - `apps/desktop/src/universe/adapters/workflowProjection.ts`
  - `apps/desktop/src/universe/podView.ts`
  - `apps/desktop/src/universe/spatial.ts`
  - `apps/desktop/src/universe/templates.ts`
  - `apps/desktop/src/universe/universe.css`
  - `apps/desktop/test/universe-constellation-execution.test.mjs`
  - `apps/desktop/test/universe-contract-alignment.test.mjs`
  - `apps/desktop/test/universe-energy-xray.test.mjs`
  - `apps/desktop/test/universe-productivity-pack1.test.mjs`
  - `apps/desktop/test/universe-projection-read.test.mjs`
  - `apps/desktop/test/universe-replay-and-framing.test.mjs`
  - `docs/delivery/evidence/universe/productivity-pack1/01-pack1-cockpit-dark-1280x720.png`
  - `docs/delivery/evidence/universe/productivity-pack1/02-pack1-command-center-tabs-dark-1280x800.png`
  - `docs/delivery/evidence/universe/productivity-pack1/03-pack1-light-and-narrow-800x560.png`
  - `docs/delivery/evidence/universe/productivity-pack1/04-pack1-far-and-reduced-motion.png`
  - `docs/delivery/evidence/universe/productivity-pack1/universe-productivity-pack1-report.json`
  - `docs/delivery/evidence/universe/productivity-pack2/01-pack2-live-dark-1280x720.png`
  - `docs/delivery/evidence/universe/productivity-pack2/02-pack2-narrow-light-800x560.png`
  - `docs/delivery/evidence/universe/productivity-pack2/03-pack2-replay-readonly-1280x720.png`
  - `docs/delivery/evidence/universe/productivity-pack2/04-pack2-energy-xray-1280x720.png`
  - `docs/delivery/evidence/universe/productivity-pack2/04b-pack2-energy-xray-light-1280x720.png`
  - `docs/delivery/evidence/universe/productivity-pack2/05-pack2-ghost-preview-1280x720.png`
  - `docs/delivery/evidence/universe/productivity-pack2/06-pack2-far-and-reduced-motion-1440x900.png`
  - `docs/delivery/evidence/universe/productivity-pack2/universe-productivity-pack2-report.json`
  - `docs/delivery/evidence/universe/wkwebview/01-review.png`
  - `docs/delivery/evidence/universe/wkwebview/01b-project-budget.png`
  - `docs/delivery/evidence/universe/wkwebview/02-handoff.png`
  - `docs/delivery/evidence/universe/wkwebview/03-approved.png`
  - `docs/delivery/evidence/universe/wkwebview/04-compact.png`
  - `docs/delivery/evidence/universe/wkwebview/06-native-wkwebview.png`
  - `docs/delivery/evidence/universe/wkwebview/matrix/800x560_universe-dark-800x560.png`
  - `docs/delivery/evidence/universe/wkwebview/matrix/800x560_universe-light-800x560.png`
  - `docs/delivery/evidence/universe/wkwebview/matrix/800x560_universe-narrow-dark-800x560.png`
  - `docs/delivery/evidence/universe/wkwebview/matrix/800x560_universe-replay-dark-800x560.png`
  - `docs/delivery/evidence/universe/wkwebview/matrix/800x560_universe-xray-dark-800x560.png`
  - `docs/delivery/evidence/universe/wkwebview/matrix/webkit-matrix.json`
  - `docs/delivery/evidence/universe/wkwebview/wkwebview-report.json`
  - `docs/delivery/parallel/TRACK-C-NEXT.md`


- **顾问复核后补上的四条**：摘录芯片在 `SharedContext.tsx` 里也可点开，写「来源节点 · X → 引用节点」并给出发布计数、状态与「权限/撤回状态：宿主未报告」；缺权限/撤回字段时诚实占位。缺预算时透视条写「算力/预算：宿主未报告」，不写 0%。卡片未绑定会话时提示「未绑定会话」。算力透视另有浅色一张（`04b-pack2-energy-xray-light-1280x720.png`）。「卡片互不重叠」只对实时/窄窗/透视三态成立，远景缩放下实例重叠是设计使然。
- **原生 WKWebView 窗口连的是真实宿主**（这一轮补上的）：原生 harness 页现在用 HTTP 桥直接向真实 Rust 宿主要数（peers 与请求都走服务端转发，宿主在 WKWebView 里真的应答），探针在原生窗口里执行与镜像相同的一串操作（新建空间 → 指挥中心 → 审阅本地方案 → 保存草稿 → 按任务新建空间），因此 `wkwebview/06-native-wkwebview.png` 是**真实宿主**在 **macOS WKWebView** 窗口里的画面（详情面板里是宿主真实的工作流、目标与状态；测量 `overflowCount=0`、`consoleErrors=[]`）。
- **一处如实记录的缺陷**（**Phase 2 · T2-Fix 已修**）：那张原生画面里，实例被画在画布原点、左侧被裁掉——宿主的流程位置与空空间不同，而取景没有跟着重跑。Chromium 门禁的空间位置是受控的，覆盖不到这一条；根因与修法见下文 Phase 2 登记。
- **Pack 1 的两处笔误**：TRACK-C-NEXT.md 里 Pack 1 表格的表头乱码（缺失时的表现）与单测总数（1161 → 1162）一并修正。
---

# Track C · Phase 2 登记（星历铭牌 Ephemeris Marker）

基线：分支 `feat/universe-productivity-ux-030`，起点 HEAD `db45cc04`（Task Pack 2 已验收）。设计事实源：`design-refs/ephemeris-marker/EPHEMERIS-SPEC-AND-TASKS.md` 与同目录 `libravion-ephemeris-preview.html`。禁改路径不变（`src-tauri/`、Rust 引擎与 DB、Provider Driver、`main.rs`、`Alpha2App.tsx`、`Desktop.tsx`、`src/workflow/contract.ts` 及共享宿主类型、Track D 性能模块）；零新增 npm 依赖。

## 四步进度

- [x] **T2-Fix**：修 Pack 2 验收的 3 处遗留，建立干净检查点
- [x] **E-1**：单 Agent 节点重构为「星历铭牌 + 5 大专属天体核」
- [x] **E-2**：轨道转移弧、1B 深空微星尘背景、三级语义缩放、2B 星域总览
- [x] **E-3**：全矩阵视觉回归、Mac WKWebView 原生终验与边界审计

### T2-Fix · Pack 2 的三处遗留

- **真实宿主 WKWebView 节点裁切（根因修掉）**：画布上下控制带的测量 effect 之前只在挂载时跑一次，而原生窗口里空间是**后创建**的——那一刻 ref 还是空，取景从未触发，实例落在宿主的流程位置（左缘 −124px）被裁掉。现在测量会跟着空间的出现再跑一次；并且「实例落出可视区」就会重新取景（读者自己选过的视图不动）。原生窗口补断言：实例 left ≥ 12px、不被顶栏裁切、右缘不出窗口。
- **Replay 回放条孤字折行**：「历史回放中 · #seq · 只读」与「回到实时」按钮加 `white-space: nowrap; flex-shrink: 0`。
- **Energy X-Ray 底栏高度放开**：透视条的占位高度由 72px 放宽到 92px，长的一行不再把底栏裁掉。
- **验收（绿灯全记）**：`npm run typecheck` 通过；`npm test` 1187 项 0 失败；`npm run build` 通过；门禁 wave1 / wave2 / wave3 / wave4 / stage1 / pack1 / pack2 / studio / css-cascade-probe 全绿（css 探针唯一一条 console 记录是 favicon 404）；`universe-native-check.mjs` 全绿（PASS 85 calls，含新的原生窗口居中断言，实测读数 left=318、top=373 ≥ barBottom=76、right=578 ≤ 1280−12）；`webkit-matrix.mjs` 5 状态 0 失败。
- **门禁里读者手势的注入方式改了（不是削弱断言）**：Pack 2 第 9 场景原本用合成 `WheelEvent` 缩放，但画布此刻正停在**最小缩放 0.25**，d3-zoom 对「缩小后仍等于当前缩放」的滚轮**直接忽略**，手势从未落到画布上，跟焦也就没有理由让位。改成 CDP 真实鼠标按下—拖动—松开（落在画布空白处，拖动方向按左右余量选，保证卡片仍留在窗口内），断言「视图真的被读者拖动了」由恒真改为真检查；跟焦让位断言未动。

### E-1 · 星历铭牌与 5 大专属天体核

- **去卡片外框，核与铭牌解耦**：实例不再是一张磨砂玻璃卡片，而是「星核 + 引线 + 导轨 + 无框铭牌」。核心是 Ø40 径向平面核盘（暗 `#222B52 → #0E1324`，亮 `#FFFFFF → #F8FAFE` + 1px 墨线；未绑定会话时核盘描边改虚线），引线 `y40, x54→68`、竖直导轨 `x68`，铭牌挂在导轨右侧（底色 85%，无边框无阴影，圆角 2px）。基础包围盒仍是 248×112。
- **三层同心解耦**：内核 r=20（身份）、状态环 r=22（运行态）、刻度环 r=27.5（24 刻度 `stroke-dasharray="1 6.2"` + 角色主刻：规划 1 点 / 协调 3 等分 / 复核 4 刻 / 整合 6 点双刻 / 执行无主刻）。选中态另有 r=31 紫环 `#7460F5`。
- **5 大专属星核**（路径取自设计原型，不套 Logo 球）：Codex 测地脉冲星（`#66D9E8` / 亮 `#0B7285`）、Antigravity 悬浮逆重力星（`#E9ECEF` / `#343A40`）、DeepSeek 深渊引力井（`#38D9A9` / `#087F5B`）、MiniMax 双星共振系（`#F783AC` / `#A61E4D`）、Grok 日冕星爆核（`#C0EB75` / `#5C940D`），未编目恒星（虚线圆 + 细十字星芒）为兜底。核下星表编号 `CDX·01 · 协调者`（同 agent 内的序号由空间里的真实次序给出）。
- **6 种状态环**：`submitted` 金环 + 60×60 四角锁定括号（2.4s 呼吸）、`running` 独立 HTML 合成层旋转 90° 钴蓝弧（`will-change: transform`，旋转只作用在内层 SVG 上，层本身不长大）、`awaiting`（已派出）细钴蓝环 + 10:30 入射 V 箭头、`unknown` 3/4 灰虚环 + 星核 45% 透明、`failed` 3 点处断开 24px 红环 + `×`、`done` 闭合环 + 4:30 `✓`；其余安静状态走中性细环。
- **3C 三态铭牌**：默认静默（只有名字 + 状态词 + `▾` 展开微标）、悬停偷看（滑出摘要 + 会话绑定）、点击钉住（完整摘要 + 会话 + 阶段/尝试 + 轻动作，再点收起，钉住时 `z-index` 抬高压在邻近星之上）。选中时铭牌同样展开，Pack 1/Pack 2 的动作接线（进会话 / 交接成果 / 交接下一棒）一字未减。
- **编辑态连线锚点**：4 组 source/target 锚点从卡片四边移到核的外缘（r=32），悬停核心时另有可见的拖拽锚点，解决 0×0 中心 Handle 拖拽冲突。
- **诚实降级不变**：算力透视仍是宿主原话（模型能力 / 窗口状态 / 接棒建议 / 轮次预算，缺字段写「宿主未报告」）；本轮把透视条从「卡片底部」挪到铭牌之下，并给它淡左侧竖轨与低透明底板。
- **门禁跟着新骨架改读法（断言没有变弱）**：旧骨架的 `.uni-pod-rim`（顶边流光）、`.uni-pod-badge`（34px 徽标）、`.uni-pod-mark`（协/规角标）、`.uni-pod-dot`（状态点）在星历铭牌里不再存在，wave2/3/4、pack2、native 改读新骨架：星核颜色与 64px 核径、星表编号里的角色名、旋转弧的动画名与「弧不出核」、状态环的描边色；旧断言「光不越界」改成「弧不出核」，含义更严。实例的拾取点从卡片中心改为**星核**（卡片中心现在悬着一段轨道连线，落在它上面会选中连线而不是实例）。
- **三态铭牌有证据了**：Pack 2 门禁新增一段——铭牌默认收起（只有名字 + 状态词）→ 点一下钉住（摘要、会话与轻动作都出来，铭牌更高）→ 再点一下收起（回到静默）。证据截图 `productivity-pack2/01b-pack2-pinned-plate-1280x720.png`。铭牌的点击只开合自己，**不**顺手选中实例（选中是星核的事）；拖动不是点击（按下与抬起差 4px 以上就不算点）。
- **钉住时压过邻近的星**：React Flow 把深度写在节点的包装上，所以抬升写在 `.react-flow__node:has(.uni-planet[data-pinned='true'])`（1200，高于选中态的 1000）。
- **动效守约**：`prefers-reduced-motion`、`is-reduced-motion` 与远景（`data-zoom='far'`）下，旋转弧与四角括号都不再动；旋转只作用在内层 SVG 上，外层合成层不长大，所以「弧不出核」是几何上可查的（wave3 改为读弧路径的真实包围盒与层尺寸）。
- **验收**（绿灯全记）：`npm run typecheck` 通过；`npm run build` 通过；`npm test` 1187 项 0 失败；门禁 wave1 / wave2 / wave3 / wave4 / stage1 / pack1 / pack2 / studio 全绿；`universe-native-check.mjs` 全绿（PASS 85 calls）；`webkit-matrix.mjs` 5 状态 0 失败。

### E-2 · 轨道弧、深空星尘、三级语义缩放与星域总览

- **轨道转移弧**：连线不再用 React Flow 的三次贝塞尔，而是从两颗**核的圆心**（锚点在核的外缘 r=32，往里 32px 即圆心）出发的一条二次贝塞尔：弯曲量 `Math.min(0.18 * d, 72)`，**始终向顺时针**弯（法线方向固定），两端沿切线裁切 **26px**（远景 **47px**，因为远景的核放大到 1.8 倍）。方向箭头（仍是「形状说类型」的那支箭）改站在**曲线中点 t=0.5** 并顺着切线转向；关系名沿曲线挪到 t=0.72，免得压在箭头上。远景与减动效下，运行态连线不再流光。
- **1B 深空微星尘背景**：32px 点阵换成 **160px 经纬细线**（React Flow 的 Background lines）+ **1 条静态赤道弧** + **25 颗 1px 微星尘**（透明度 10%–25%，随拖动 **0.25×** 慢移；位移写在 React 之外，拖动时只改一行 transform，不重绘画板）+ 角落 **≤8% 深钴蓝径向暗晕**（预烘焙 CSS 渐变，不用模糊滤镜）。浅色主题是纯星历印刷图纸：**无暗晕、无星点**。星尘层被画布裁切，拖到边上也不会让窄窗横向滚动。
- **三级语义缩放**：`maxZoom` 由 2.2 收到 **1.6**；`data-zoom` 阈值改为 **far < 0.6 / mid 0.6–1.0 / near ≥ 1.0**；远景隐藏刻度环与角色主刻、核放大 **1.8×**、状态环线宽 ≥ **2.5px**，并只给**成果待验收**与**失败**留一枚分诊旗标（其余状态远景无旗）。
- **2B 轻量星域总览**：左上角空间切换器升级为星域浮层——每个空间一张**真实微缩星图**（复用 `ConstellationMiniMap`，画的是空间里实例的真实相对位置与连线）+ **状态光点**（宿主上报才有点；当前空间的实例按宿主状态点亮，其余空间没有光，因为宿主没报它们）+ 一行状态计数（「1 成果待验收 · 1 运行中 · 1 已完成」，宿主没报的空间写「运行状态：宿主未报告」）。点击即切换空间，零后端改动。
- **验收**（绿灯全记）：`npm run typecheck` 通过；`npm run build` 通过；`npm test` 1187 项 0 失败；门禁 wave1 / wave2 / wave3 / wave4 / stage1 / pack1 / pack2 / studio 全绿；`universe-native-check.mjs` 全绿；`webkit-matrix.mjs` 5 状态 0 失败。

### E-3 · 全矩阵回归、原生终验与边界审计

- **新增单测** `apps/desktop/test/universe-ephemeris.test.mjs`（10 项，0 失败）：5 大星核与未编目兜底、角色主刻、6 种状态环与安静状态、三态铭牌的 CSS 契约（默认静默 / 悬停偷看 / 点击钉住 / 拖动不算点击）、远景（刻度隐藏 / 核 1.8× / 环宽 ≥2.5px）、轨道弧的顺时针弯曲与 **72px 上限**与 **26px 裁切**、核圆心与锚点的固定距离、星域总览的状态行（宿主没报就写「运行状态：宿主未报告」）、算力透视的「宿主未报告」降级、深空背景的暗晕 8% 与纸面无星。
- **新增矩阵门禁** `apps/desktop/harness/universe-ephemeris-check.mjs`：7 张画面落在 `docs/delivery/evidence/universe/ephemeris/`——暗色略缩 Mid、悬停偷看 + 点击钉住、浅色星历印刷 Mid、Near + 算力透视、20 星 Far 分诊、星域总览浮层、窄窗 800×560。断言：控制台 0 error/warning、**核之间零重叠**、**铭牌不被窗口裁切**、**连线不遮字**（文字命中点不是连线）、远景只给「成果待验收 / 失败」留旗标、窄窗不横向滚动、每个核心都带星表编号与自己的星。
- **Mac WKWebView 原生终验**：`universe-native-check.mjs` 仍是 PASS 85 calls（真实宿主窗口里的实例 left=318 ≥ 12、top=373 ≥ 顶栏 76、right=578 ≤ 1280−12）；`webkit-matrix.mjs` 5 状态 0 失败（0 溢出、0 滚动条）。
- **星表编号改成两行**（终验复核后补的）：铭牌钉住展开后会向下长，而核下的星表编号原本是一行（`CDX·01 · 协调者`），它的字尾会伸进铭牌那一列（实测伸到 x≈84，而铭牌从 x=70 开始），于是**钉住的铭牌把自己的编号压住了**。现在编号与角色各占一行（`CDX·01` / `协调者`），住在核心正下方 64px 宽的一列里（铭牌从 70px 开始），**结构上就不会再被压住**；星历门禁新增两条断言兜住这件事（每个状态下「编号的列都不碰铭牌」，钉住态再单独量一次两者的相对位置）。
- **两处明确写下来的取舍**（顾问复核后补的，不藏）：① **远景赢过钉住**：远景是「远远读一眼」的静止画面，所以即使铭牌被钉住，远景里也只留核心与分诊旗标（钉住状态本身保留，读者走近时铭牌仍在）。这条规则写死在 CSS 里（`[data-zoom='far'] .uni-planet[data-pinned='true'] .uni-pod-body{display:none}`），不是特异性打平的意外。② **星域总览的状态光点只覆盖宿主已投影的当前空间**：其余空间宿主没有投影，就不编状态，写「运行状态：宿主未报告」（零后端改动下的诚实降级，已知限制）。
- **连线箭头换了位置**：E-2 把「形状说类型」的箭头从连线末端的 SVG marker 改到**曲线中点自绘**（同一批形状、同一套状态色），因此旧的 marker `<defs>` 无人引用，已删除；wave4 改为读每条连线中点那颗头的 class，并断言「每条连线恰有一颗头、且每颗头都带着自己的类型」。
- **边界审计（基线 `0539ea59` → `HEAD`，77 个文件）**：`git diff --name-only 0539ea59 HEAD` 的完整清单在下面；**0 个禁改文件被改**（`src-tauri/`、`*.rs`、`main.rs`、`Desktop.tsx`、`Alpha2App.tsx`、`src/workflow/contract.ts` 全未出现在清单里）。全部落在 `apps/desktop/src/universe/`、`apps/desktop/harness/universe-*`、`apps/desktop/test/universe-*`、`docs/delivery/evidence/universe/` 与本文件。零新增 npm 依赖。

```
  apps/desktop/harness/universe-ephemeris-check.mjs
  apps/desktop/harness/universe-native-check.mjs
  apps/desktop/harness/universe-native.tsx
  apps/desktop/harness/universe-pack2-states.mjs
  apps/desktop/harness/universe-productivity-pack1-check.mjs
  apps/desktop/harness/universe-productivity-pack2-check.mjs
  apps/desktop/harness/universe-stage1-check.mjs
  apps/desktop/harness/universe-wave2-check.mjs
  apps/desktop/harness/universe-wave3-check.mjs
  apps/desktop/harness/universe-wave4-check.mjs
  apps/desktop/harness/universe.html
  apps/desktop/harness/universe.tsx
  apps/desktop/src/universe/CommandCenter.tsx
  apps/desktop/src/universe/Constellation.tsx
  apps/desktop/src/universe/ConstellationMiniMap.tsx
  apps/desktop/src/universe/DesktopUniverse.tsx
  apps/desktop/src/universe/EnergyCard.tsx
  apps/desktop/src/universe/GhostPreview.tsx
  apps/desktop/src/universe/Inspector.tsx
  apps/desktop/src/universe/Planet.tsx
  apps/desktop/src/universe/ReplayScrubber.tsx
  apps/desktop/src/universe/Route.tsx
  apps/desktop/src/universe/SharedContext.tsx
  apps/desktop/src/universe/SpaceCanvas.tsx
  apps/desktop/src/universe/SpaceManager.tsx
  apps/desktop/src/universe/Universe.tsx
  apps/desktop/src/universe/adapters/hostWorkflow.ts
  apps/desktop/src/universe/adapters/workflow.ts
  apps/desktop/src/universe/adapters/workflowProjection.ts
  apps/desktop/src/universe/podView.ts
  apps/desktop/src/universe/spatial.ts
  apps/desktop/src/universe/templates.ts
  apps/desktop/src/universe/universe.css
  apps/desktop/test/universe-constellation-execution.test.mjs
  apps/desktop/test/universe-contract-alignment.test.mjs
  apps/desktop/test/universe-energy-xray.test.mjs
  apps/desktop/test/universe-ephemeris.test.mjs
  apps/desktop/test/universe-productivity-pack1.test.mjs
  apps/desktop/test/universe-projection-read.test.mjs
  apps/desktop/test/universe-replay-and-framing.test.mjs
  apps/desktop/test/universe-wave4.test.mjs
  docs/delivery/evidence/universe/ephemeris/01-ephemeris-mid-dark-1280x720.png
  docs/delivery/evidence/universe/ephemeris/02-ephemeris-pinned-dark-1280x720.png
  docs/delivery/evidence/universe/ephemeris/03-ephemeris-mid-light-1280x720.png
  docs/delivery/evidence/universe/ephemeris/04-ephemeris-xray-near-1280x720.png
  docs/delivery/evidence/universe/ephemeris/05-ephemeris-far-triage-1280x720.png
  docs/delivery/evidence/universe/ephemeris/06-ephemeris-galaxy-switcher-1280x720.png
  docs/delivery/evidence/universe/ephemeris/07-ephemeris-narrow-800x560.png
  docs/delivery/evidence/universe/ephemeris/universe-ephemeris-report.json
  docs/delivery/evidence/universe/productivity-pack1/01-pack1-cockpit-dark-1280x720.png
  docs/delivery/evidence/universe/productivity-pack1/02-pack1-command-center-tabs-dark-1280x800.png
  docs/delivery/evidence/universe/productivity-pack1/03-pack1-light-and-narrow-800x560.png
  docs/delivery/evidence/universe/productivity-pack1/04-pack1-far-and-reduced-motion.png
  docs/delivery/evidence/universe/productivity-pack1/universe-productivity-pack1-report.json
  docs/delivery/evidence/universe/productivity-pack2/01-pack2-live-dark-1280x720.png
  docs/delivery/evidence/universe/productivity-pack2/01b-pack2-pinned-plate-1280x720.png
  docs/delivery/evidence/universe/productivity-pack2/02-pack2-narrow-light-800x560.png
  docs/delivery/evidence/universe/productivity-pack2/03-pack2-replay-readonly-1280x720.png
  docs/delivery/evidence/universe/productivity-pack2/04-pack2-energy-xray-1280x720.png
  docs/delivery/evidence/universe/productivity-pack2/04b-pack2-energy-xray-light-1280x720.png
  docs/delivery/evidence/universe/productivity-pack2/05-pack2-ghost-preview-1280x720.png
  docs/delivery/evidence/universe/productivity-pack2/06-pack2-far-and-reduced-motion-1440x900.png
  docs/delivery/evidence/universe/productivity-pack2/universe-productivity-pack2-report.json
  docs/delivery/evidence/universe/wkwebview/01-review.png
  docs/delivery/evidence/universe/wkwebview/01b-project-budget.png
  docs/delivery/evidence/universe/wkwebview/02-handoff.png
  docs/delivery/evidence/universe/wkwebview/03-approved.png
  docs/delivery/evidence/universe/wkwebview/04-compact.png
  docs/delivery/evidence/universe/wkwebview/06-native-wkwebview.png
  docs/delivery/evidence/universe/wkwebview/matrix/800x560_universe-dark-800x560.png
  docs/delivery/evidence/universe/wkwebview/matrix/800x560_universe-light-800x560.png
  docs/delivery/evidence/universe/wkwebview/matrix/800x560_universe-narrow-dark-800x560.png
  docs/delivery/evidence/universe/wkwebview/matrix/800x560_universe-replay-dark-800x560.png
  docs/delivery/evidence/universe/wkwebview/matrix/800x560_universe-xray-dark-800x560.png
  docs/delivery/evidence/universe/wkwebview/matrix/webkit-matrix.json
  docs/delivery/evidence/universe/wkwebview/wkwebview-report.json
  docs/delivery/parallel/TRACK-C-NEXT.md
```
