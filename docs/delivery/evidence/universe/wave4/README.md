# Universe 2.5D · Wave 4 交付证据

分支 `feat/universe-multi-agent-ui`，从 Astra 的契约提交 `ebab1e7`（`feat/native-multi-agent-core`）切出，
独立 worktree `/Users/brantwayne/Desktop/Libravion/universe-multi-agent-ui`。未合并 main；已推送到
`origin/feat/universe-multi-agent-ui`，Draft PR #95（base `integration/mac-personal-030-acceptance`）。

契约依据：`native-multi-agent-core/docs/delivery/MULTI-AGENT-FRONTEND-CONTRACT.md` 与 `MULTI-AGENT-ROADMAP.md`。
**没有修改 `native-multi-agent-core` 目录的任何文件。**

## 改动的文件

| 文件 | 改动 |
| --- | --- |
| `src/universe/podView.ts` | 契约要求的新状态（`submitted` / `stopping` / `pending` / `blocked`）、执行身份的措辞（已派发等待响应 / 执行中 / 在途）、执行追溯字段、事件排序、注意力优先级、真实路线与布局线的判定、星座结构标签、算力证据的形状 |
| `src/universe/EnergyCard.tsx`（新增） | 纯视图的算力证据卡：模型与运行能力、额度原文/来源/时效/重置、轮次预算与统计、只读的接棒建议 |
| `src/universe/Planet.tsx` | 状态胶囊按执行身份说话（`dispatched` 不再写成「运行中」）；`submitted` 舱体的琥珀→青金高亮描边 |
| `src/universe/Route.tsx` | 连线分成真实路线（`is-runtime`）与布局示意线（`is-layout`）：布局线保持低饱和虚线，悬停说明「仅布局示意，非执行依赖」 |
| `src/universe/SpaceCanvas.tsx` | 判定一条线是否真实 DAG 依赖（两端同属一个工作流且都已绑定）；把执行阶段下发到舱体 |
| `src/universe/Inspector.tsx` | 「执行追溯」行、成果验收工作区（摘录 + 证据芯片 + 接受/驳回/返工）、驳回原因输入、待对账入口、算力证据卡、事件按 seq 排序并带时间戳与回执标签 |
| `src/universe/CommandCenter.tsx` | 新状态的措辞、空间级算力证据卡 |
| `src/universe/ConfirmAction.tsx` | 动作可以要求一个原因（驳回与撤销必须写明原因） |
| `src/universe/Constellation.tsx` | 模板卡的结构标签（节点 / 连线 / 人工门禁 / 角色清单）与安全边界提示条 |
| `src/universe/universe.css` | 新状态的视觉、`submitted` 的琥珀青金描边、追溯与验收区、算力卡、星座结构标签与边界提示、布局线的克制的样式；指挥中心的头部改回竖排——全局 `header` 规则把它变成了横排，算力卡因此被挤出 320px 面板 |
| `harness/universe.tsx` | `?multiagent=1` 演示场景：待验收成果、已登记未确认的运行、未知待对账、额度证据；证据挂在节点投影上（接线清单里核心线要挂的位置），驾驶舱另有实例详情的回退路径 |
| `test/universe-wave4.test.mjs`（新增） | 16 项 Wave 4 单测 |
| `harness/universe-wave4-check.mjs`（新增） | 这四张截图的门禁 |
| `harness/universe-wave3-check.mjs`、`test/universe-wave3.test.mjs` | 注意力胶囊按契约改为「失败优先」，两处断言与证据随之更新 |

## 新增的测试项

- `test/universe-wave4.test.mjs`（20 项）：待验收的成果不是已完成的成果（`submitted` 与 `done` 不同名）；契约点名的四个状态互不相同；宿主只登记的运行不等于在执行（`dispatched` → 已派发等待响应，`running` → 执行中）；没有观测时只报「在途」；追溯里宿主没报的字段写「宿主未报告」；事件按 `seq` 排序；缺时刻的事件不编造时间；待验收的成果进入注意力胶囊且失败优先；没有待办的胶囊不说话；只有同属一个工作流且两端都已绑定的依赖才算真实路线（交接、不绑定、无工作流都不算），布局线的提示语固定；没有观测就没有算力证据；算力卡在无证据时写「宿主未报告」且不出现任何 Token 余额字样；算力卡写出契约给的能力（DeepSeek → V4.1 Flash）与「不会自动切换」的说明；星座卡写清节点数、连线数、人工门禁数与角色清单；流光被光带裁切（`overflow: hidden` + 2px 圆角），而卡片本身不裁切任何内容；布局线不带动画也不带光晕（活跃态的规则只对真实路线生效）；卡片显示的是本实例最新的一条事件；未知结果只在对账被宿主放开时才出现，失败与已完成的结果都不出现；额度卡在只报了耗时时不把验收统计写成 0。
- `harness/universe-wave4-check.mjs`：待验收舱体的胶囊写「成果待验收」且光带是琥珀色；已登记的运行写「已派发等待响应」；未知结果写「状态未知」；一条真实路线与两条布局线各归其位，布局线带提示；流光不溢出光带（同一区域连拍三张必须一致）；验收区有成果摘录、证据芯片、尝试/请求/运行时/会话四段追溯，接受与驳回都在；驳回必须写原因否则不能提交；算力卡写出能力、额度原文与重置时间、接棒建议与「不会自动切换」；未知结果给出「核实对账」并说明不会自动重发；指挥中心（面板宽 320px）里也出现同一份算力证据，断言卡片与每一条产品槽位行都在面板内、面板不横向滚动；另一个实例把证据放在实例详情里，驾驶舱回退到它（模型那一行有值，其余行写「宿主未报告」，不编造槽位）；星座卡有结构标签与安全边界；浅色主题在 800×560 下顶栏仍单行、卡片仍 248 宽、面板可滚动且不横向滚动；已登记未确认的运行不流光也不呼吸（`data-phase=dispatched`）；布局线即使目标是运行中的实例也不流光、不发光，箭头也不带运行色；控制台零报错零警告。

## 七张截图

| 文件 | 内容 |
| --- | --- |
| `01-wave4-submitted-review-dark-1280x800.png` | `submitted` 待验收空间舱（琥珀→青金光带）+ 驾驶舱验收/驳回原因区 + 流光零溢出 |
| `02-wave4-energy-and-trace-dark-1280x800.png` | Inspector 的算力证据卡与执行追溯行 + 未知状态的安全降级 |
| `02b-wave4-command-center-energy-dark-1280x800.png` | 指挥中心面板里的算力证据卡：整张卡在 320px 窄面板内，没有横向裁切 |
| `03-wave4-constellation-executable-dark-1280x800.png` | 星座卡的结构标签与安全边界标注 |
| `04-wave4-light-and-800x560-compact.png` | 浅色主题与 800×560 紧凑窗口 |

## 真实限制

- 核心线尚未投影契约的新字段：`submitted` / `stopping` / `pending` / `blocked` 仍是 `PlanetStatus` 之外的字符串，
  执行身份、尝试、请求与算力证据仍靠可选字段读取。因此在宿主接线之前，界面显示的是「宿主未报告」，
  而不是这些字段本身。
- 驳回原因随请求的第三个参数上行；核心线的回调目前只接两个参数，原因会在接线前被丢弃。
- 算力卡不显示任何统一余额或倒计时：只显示宿主报告过的原文、来源、时效与重置时间。
- 真实路线与布局线的判定依赖空间绑定的工作流：没有工作流绑定时，所有连线都是布局线。
- 注意力胶囊按契约改为「失败优先」，Wave 3 的证据在本分支按新顺序重拍；PR #89 里仍是旧顺序的证据，两条线都集成时以本分支为准。
- `?multiagent=1` 的演示数据是合成的，只在开发用的 harness 页面上，不在产品路径上。

## 后续接线说明（Wave 3B）

1. 核心线把 `NodeRun.state` 的 `submitted` / `stopping` / `pending` / `blocked` 投影成同名状态后，舱体、胶囊与
   指挥中心会立刻分开显示；`planetStatusFromNodeState` 目前把 `submitted` 映射成 `awaiting`。
2. 核心线把 `NodeRun.execution`（instanceId / runtimeId / model / effort / catalogEpoch / protocol / phase /
   registeredAt / settledAt）投影到节点上后，舱体胶囊会区分「已派发等待响应」与「执行中」，追溯行会填满。
3. 核心线把 `attempt` / `requestId` 与带 `seq` / `time` / `evidence` 的事件投影出来后，追溯与事件流会按宿主
   的顺序展示回执与证据。
4. 核心线把额度证据（原文 / 来源 / 时效 / 重置）、轮次预算与统计投影到实例上后，算力卡会填满；接棒建议
   仍只由宿主给出，前端只读。
5. 驳回与撤销的原因需要核心线把 `onRequestAction` 的第三个参数接到 `node` 请求的 `text` 字段上。
