# Universe 2.5D · Wave 3A 交付证据

分支 \`feat/universe-ux-wave3\`（从 \`feat/universe-ux-wave2\` 的 \`4249349\` 切出）。未合并、未推送。

## 改动的文件

| 文件 | 改动 |
| --- | --- |
| \`src/universe/podView.ts\`（新增） | 三条纯规则：卡片信息行说什么（未绑定 → 目标；无事件 → 目标；事件与状态矛盾 → 不显示）、哪些实例需要人（awaiting / failed）、胶囊说什么；外加领导角色的角标 |
| \`src/universe/ConfirmAction.tsx\`（新增） | 内联二次确认条：点一次展开「确认 / 取消」，提交后短暂显示「已转交」；只在组件内，不落盘 |
| \`src/universe/spatial.ts\` | 卡片高度 130 → 112（紧凑）；新增 \`ghostStage()\`：虚影舞台的外边距从卡片中心量起，卡片永远完整 |
| \`src/universe/GhostPreview.tsx\` | 改用 \`ghostStage()\` 绘制，虚影卡片补 Agent 色点与角色副标题，SVG \`overflow: visible\` 且随容器缩放 |
| \`src/universe/Planet.tsx\` | 底部紧凑底栏（模型名 / 「默认模型」+ 会话绑定状态点）；选中时底栏换成微操作条；领导角色角标；信息行只说自己的事 |
| \`src/universe/SpaceCanvas.tsx\` | 信息行改走 \`podSummary()\`；画布在虚影预览时加 \`is-ghosting\`，底层舱体与连线轻度降透明 |
| \`src/universe/Universe.tsx\` | 顶部居中的异常焦点胶囊；点击后选中、聚焦并展开驾驶舱（运行态与编辑态都生效） |
| \`src/universe/Inspector.tsx\` | 节点人工干预动作、删除实例、删除连线、停止等高影响控制改为内联二次确认；宿主没给回调时保持禁用并说明原因 |
| \`src/universe/CommandCenter.tsx\` | 目标提交后给出短暂的「已转交给宿主」内联反馈，不再依赖顶栏横幅 |
| \`src/universe/adapters/fixture.ts\` | 样例节点按自己的状态说话：未连接不报事件，已完成 / 运行中 / 等待各有自己的事件文案，节点状态与实例状态一致 |
| \`src/universe/universe.css\` | 紧凑底栏与角色角标、领导角色更强的光带、运行节点的流光细线、虚影降透明、焦点胶囊、内联确认条 |
| \`harness/universe.tsx\` | 演示空间补 \`?attention=1\`（等待确认 + 失败两种状态）与宿主回调（人工干预 / 运行控制 / 目标提交） |
| \`test/universe-wave3.test.mjs\`（新增） | 异常焦点胶囊、卡片信息行状态匹配、虚影不裁切边界的单元测试 |
| \`harness/universe-wave3-check.mjs\`（新增） | 这四张截图的门禁 |
| \`harness/universe-wave2-check.mjs\` | 卡片高度改为区间断言；远景检查改看底栏（Wave 2 门禁在 Wave 3 分支上仍全绿） |

## 新增的测试项

- \`test/universe-wave3.test.mjs\`（14 项）：未绑定实例显示目标而不是别人的事件；没有目标就说「未绑定工作流节点」；运行中的实例显示自己的最后一条事件；与状态矛盾的事件不显示；样例空间里四个实例各说各的；底栏的会话状态以宿主观测到的会话为准（宿主知道而空间没存、空间还存着而宿主不再报告，两种分叉都有断言）；胶囊只指向 awaiting / failed 的实例；没有待办的胶囊不说话；胶囊说出等待数、失败数与「点击定位」，有失败时是更强的红色调；协调者与规划者有角标、其余角色没有；虚影舞台里每张卡片都完整落在画面内（含只有一张卡的极端情况）；虚影保留方案的连线；卡片是紧凑卡片（248 宽、112 高）。
- \`harness/universe-wave3-check.mjs\`：卡片 248 × 紧凑高度；底栏写明模型与会话绑定；四个实例的摘要互不相同且各归各位；两个领导角色有角标且光带更强；运行中的舱体有 \`uni-pod-thread\` 流光；虚影 3 舱 2 线 0 裁切、每舱有角色与色点；预览时底层舱体透明度约 0.38、放弃方案后立刻恢复；胶囊文案与色调正确；点击胶囊后驾驶舱打开并显示等待中的实例（运行态同样生效、指挥中心让位）；动作先展开「确认 / 取消」、确认后显示「已转交」且宿主收到请求；浅色主题画布为 \`rgb(245,247,251)\`；820px 窄窗顶栏仍单行、卡片保持 248 宽且不横向滚动；控制台零报错零警告。

## 四张截图

　　这四张截图在 Track C 当前构建上重拍：演示页顶部的标识已从「样例数据」改为「合成演示数据 · 非真实宿主」；下表仍记录 Wave 3A 当时的交付内容。

| 文件 | 内容 |
| --- | --- |
| \`01-wave3-polished-dark-1280x720.png\` | 暗色精修主画布：紧凑饱满的空间舱、各节点真实不同摘要、角色主次层次清晰 |
| \`02-wave3-ghost-unclipped-dark-1280x720.png\` | 提案虚影完整无裁切（带 Agent 色点与角色）+ 底层画布降透明衬托 |
| \`03-wave3-attention-pill-and-confirm-dark-1280x720.png\` | 顶部异常焦点胶囊 + 驾驶舱内联二次确认与「已转交」反馈 |
| \`04-wave3-polished-light-1280x720.png\` | 浅色精密图纸主题精修完整视图；820px 窄窗断言见 \`universe-wave3-report.json\` |

## 验收复核记录（本轮 Gemini 复核）

**说明**：仓库里没有一份以 Gemini 命名的 Universe 验收材料——`docs/` 与 `apps/desktop/src/` 里出现的 “Gemini” 全部是 Antigravity CLI 的 `--gemini-dir` 与 `gemini-4-*` 模型名。下面的记录是**这一轮新写的**，依据是本轮两轮复核实际提出的问题与处理方式，不是一份既有证据的搬运。

两轮复核提出的问题都在这一轮关掉，并各留了一条能判别的断言：

| 复核发现 | 处理 | 钉住它的检查 |
| --- | --- | --- |
| 虚影舞台外边距按固定值算，靠边的卡片被切掉一半 | 新增 `ghostStage()`，外边距从卡片中心量起 | `universe-wave3.test.mjs`「every card of the ghost stays whole inside the picture」；门禁断言裁切数为 0 |
| 底栏的「已连会话」读的是空间里存的绑定，不是宿主观测到的会话（真实宿主路径下会与「打开会话」矛盾） | 改为 `podSessionBound()`：宿主知道的会话优先 | 单测「the card follows the session the host observed」 |
| `is-reduced-motion` 那条路把运行中的流光细线整个藏住了 | 补上与 `prefers-reduced-motion` 相同的落点 | 门禁断言 `uni-pod-thread` 仍在动 |
| 交接落位按缩小 24px 的卡片判重叠，会压住旁边的舱体 | 改为整卡加间距判重叠 | 单测「a handover never lands on a card it would cover」 |
| 运行中的流光画出光带之外，在深空背景上拖出一条白线 | 光带自身做圆角裁切（`.uni-pod-rim` 加 `overflow: hidden`，卡片本身不裁切） | 门禁「nothing is painted outside the band」：同一块区域连拍三张必须完全一致；去掉裁切即失败 |

复核同时确认没有回归：角色角标仍露在卡片之上（卡片本身 `overflow: visible`）、交接菜单仍能向上弹出、领导角色的光晕不受裁切影响、远景与 reduced-motion 下流光的落点一致。

## 真实限制

- 内联二次确认只覆盖节点人工干预动作、删除实例 / 删除连线与「停止 / 删除」这类高影响运行控制；其余运行控制仍是一次点击。
- 「已转交」是前端反馈：它表示请求已经交给宿主，不代表宿主已经执行。
- 异常焦点胶囊指向第一个待办实例，多个待办时不会逐个轮转。
- 演示适配器仍按索引决定样例节点的状态；`?attention=1` 只存在于开发用的 harness 页面，不在产品路径上。
- 提案虚影只读不写：它不参与布局冲突检查，也不落盘。
- 焦点胶囊与驾驶舱的联动只在前端完成：没有服务端推送时，胶囊反映的是最近一次宿主投影。

## 后续 Wave 3B 接线说明

前端已经把接口留好，后端接上就能用，不需要再改前端结构：

1. **异常焦点胶囊**：前端读 `projectFlow` 投影出来的实例状态。宿主只要把「等待人工确认」的节点报成 `submitted`、失败的报成 `failed`，`planetStatusFromNodeState` 就会分别投影成 `awaiting` 与 `failed`，胶囊与驾驶舱自动生效。当前仓库里 awaiting / failed 只由开发用的 harness 适配器制造，产品路径还没有真实来源。
2. **写操作确认态**：`ConfirmAction` 只调用既有的 `onRequestAction(planetId, action)` / `onRequestControl(control)` / `onProposeGoal(agent, goal)`。宿主侧只要把这三个回调接到工作流契约的 `node.allowed` 与 `flow.controls` 上，确认条与「已转交」反馈无需改动；回调缺席时前端保持禁用并说明原因。
3. **会话绑定状态**：底栏的「已连会话 / 未连会话」以宿主观测到的 `run.sessionId` 为准（`podSessionBound`），宿主一旦上报会话，舱体与驾驶舱的「打开会话」同时可用。
4. **角色角标**：角标来自空间里节点的角色（`coordinator` / `planner`）；模板与工作流节点只要带上角色即可，无需后端改动。
5. **提案虚影**：纯前端读方案，不落盘、不入 store；Wave 3B 若要持久化提案，需另开存储位，不能借道现有的 `persistence.ts` 版本格式。

## 已知限制

- 内联二次确认只覆盖节点人工干预动作、删除实例 / 删除连线与「停止 / 删除」这类高影响运行控制；其余运行控制仍是一次点击。
- 「已转交」是前端反馈：它表示请求已经交给宿主，不代表宿主已经执行。
- 异常焦点胶囊指向第一个待办实例，多个待办时不会逐个轮转。
- 演示适配器仍按索引决定样例节点的状态；\`?attention=1\` 只存在于开发用的 harness 页面，不在产品路径上。