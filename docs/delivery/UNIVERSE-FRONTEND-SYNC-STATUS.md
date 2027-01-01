# Universe 前端 · 核心线同步状态

　　前端分支 `feat/universe-multi-agent-ui`（worktree `/Users/brantwayne/Desktop/Libravion/universe-multi-agent-ui`）。
　　只读追踪源：Astra 核心线 `feat/native-multi-agent-core`。本分支不修改核心线的任何文件。

## 授权与边界（本线做过什么、没做过什么）

　　**授权**：Goal §6 给的是本地分支上的设计、编码、测试、截图验收与提交；**推送远端分支与建立/更新 Draft PR** 的授权来自用户的统一战略指令（`LIBRAVION-PARALLEL-ENGINEERING-001`）§7「所有任务线持续提交小粒度可恢复检查点，并将成果推送至各自远端分支。完成后建立或更新独立 Draft PR」与 §6（各线自建 `docs/delivery/parallel/TRACK-C.md`）。那份指令的时间晚于 Goal §6，按时间以其为准。

　　**没做过**：未合并 main、未签发、未发布、未触发真实计费、未覆盖个人稳定版；核心线目录全程只读，`src-tauri/`、`src/workflow/`、`WorkflowPanel.tsx`、`Desktop.tsx`、`Alpha2App.tsx`、`universe/DesktopUniverse.tsx`、`universe/adapters/`、`universe/desktopBinding.ts`、`universe/persistence.ts` 与核心线逐字节一致。

## 已对齐的核心线提交

| 核心线提交 | 内容 | 前端对齐 |
| --- | --- | --- |
| `ebab1e7` | 契约 v1（Wave 3B 边界、状态与身份、Energy 分配建议） | Wave 4：`submitted`/`stopping`/`pending`/`blocked` 视觉态、`dispatched` 与 `running` 的区分、执行追溯行、成果验收与驳回原因、待对账入口、EnergyCard、真实路线与布局线、星座结构标签 |
| `8a27a17` | 运行观测绑定、异厂商复核以已验收摘录为前提 | 追溯行读 `execution`/`attempt`/`requestId`；未接线的字段写「宿主未报告」 |
| `4ff9510` | 空间接上已复核任务与控制 | 沿用其 `PodActions`/接线形状，未改核心线文件 |
| `82303c6` | 已验收摘录的可撤销绑定 | Stage 1：成果摘录发布区、来源版本追溯芯片、逐级撤销（带原因）、共享摘录与私有会话边界 |
| `743113d` | 审批前的一次受限人工或独立复核 | Stage 1：补查待办文案、`followUp` 读取 |
| `5d85f57` | 项目轮次与并发上限（Phase 5a） | 待 Stage 2 |
| `f7ca39c` | Energy 分配证据与人工接棒建议（Phase 5b） | 待 Stage 2；Stage 1 已把 EnergyCard 的字段形状对齐到可选读取 |
| `8167e0d` | 捕获已核验的协作结构、打开未指派草稿（Phase 6a） | Stage 3：星座卡片写明版本、每个实例的角色与需求、门禁与拓扑；导入前核验摘要与敏感字段中文反馈 |
| `654d683` | 跨项目共享脱敏方法与撤销（Phase 6b） | Stage 3：导入只带协作结构，不带私人会话、凭据与预算 |
| `4707b78` | 交接需要完整目的地才可建议或预览 | 前端只展示，不发起交接 |
| `fc5a1bf` | 前端回归修复 32 个新控件的 WKWebView 键盘顺序（Phase 6d） | 核心线已自行补齐，前端不再代劳 |
| `a03661f` | 运行中但没有执行观测的实例投影为 unknown：登记一个请求不等于模型已启动 | 本轮：视图据此区分「在途 · 未观测」与「状态未知」，画布、驾驶舱、指挥中心三处措辞一致 |
| `2fa191f`–`08eee80` | Energy 反例回归（6e）、桌面与性能基准（6f–6h）、回执与登记一致性（6i）、异常退出与并发（6j）、目的地校验（6k）、隔离验收（6l–6m） | Stage 2 的能量槽位已按 `workflow/energy.ts` 的 `EnergySlot` / `Sample`（含 `windows[]`）形状对齐。**此前并未对齐**：视图把样本读成扁平的 `remaining`/`reset`，核心线真把帧投影过来时每一条额度窗口都会变成「剩余未知」。本轮改正，守卫改为两侧按成员名对照；核心线尚未把这些字段挂到 Universe 投影上，见下方 A 类 |

## 已完成的阶段

- **Wave 1–4**：空间舱驾驶舱、四向锚点、驾驶舱 Inspector、舱内微操作条与一键交接、星座可视化画廊与提案虚影、契约 v1 视图对齐。证据在 `docs/delivery/evidence/universe/wave1..wave4/`。
- **Stage 1（Phase 4a + 4b）**：已验收成果的摘录发布与来源追溯、逐级撤销（带原因）、项目共享摘录与私有会话边界、人工分支的可选分支与当前锁定分支、持锁对账的锁标识与「核实原请求 / 补查 / 手动继续」。证据在 `docs/delivery/evidence/universe/stage1/`。
- **Stage 2（Phase 5a + 5b）**：项目预算与并发上限胶囊（触达上限时只停派发）、算力卡对齐真实字段：五个产品槽位（连接、模型目录、可取消会话、恢复方式）、额度组与额度窗口（按核心线的 `windows[]` 逐条列出、绝不相加、未测量即写未知）、接棒建议与**主选与备用排序**（顺序由宿主给，视图不自己排）。
- **Stage 3（Phase 6a + 6b）**：可执行星座卡片（版本、每个实例的角色/模型要求/验收目标、门禁数）、导入前的核验摘要（预算归零 / 不含私人会话与凭据 / 不自动授予执行权限）与被拒敏感字段的中文反馈。

　　各阶段在当前树上的落点（行号会随提交移动，按类名与文案找更稳）：

| Stage | 落点 |
| --- | --- |
| Stage 1 · 成果摘录发布与逐级撤销 | `src/universe/Inspector.tsx:478-513`：摘录原文、来源追溯芯片、已发布份数、`发布摘录` 与 `逐级撤销`（撤销带原因输入） |
| Stage 1 · 共享摘录与私有会话边界 | `src/universe/SharedContext.tsx:38-56`：项目共享摘录（条目 / 版本 / 来源芯片）与「私有会话、账户凭据与未选中的内容不会进入这里」 |
| Stage 1 · 人工分支与持锁对账 | `src/universe/Inspector.tsx:525-604`：分支选项与锁定标记、持锁对账三入口（核实原请求 / 补查 / 手动继续）、并行分叉与「一端仍持锁」、待对账 |
| Stage 2 · 预算与并发上限 | `src/universe/podView.ts:642-668`：上限三态文案与「预算已变动：旧的预览作废，需要重新预览后再发送」；胶囊在 `src/universe/CommandCenter.tsx` 顶部 |
| Stage 2 · 算力证据 | `src/universe/EnergyCard.tsx:113-163`：额度原文 / 状态 / 来源 / 观测时间 / 重置时间、预算预览提示、五个产品槽位与额度窗口、只读的接棒建议 |
| Stage 3 · 可执行星座与导入核验 | `src/universe/Constellation.tsx:235-419`：结构标签（节点 / 连线 / 人工门禁 / 版本）、每实例的角色与要求、导入核验摘要与被拒敏感字段的中文反馈 |
| Stage 4 · 逐项对齐与接线清单 | 本文件「逐项对齐」与「待核心线接线（逐字段）」两节；字段名由 `apps/desktop/test/universe-contract-alignment.test.mjs` 守着 |

　　证据路径：Stage 1 的截图在 `docs/delivery/evidence/universe/stage1/`；Stage 2/3/4 的视觉证据由 wave4 门禁**自己**按阶段归档到 `stage2/`、`stage3/`、`stage4/`（与 `wave4/` 下的同名文件逐字节一致，同一次门禁运行的原始输出），wave4 门禁共 7 张（含第 3b / 3c / 6 / 7 步），wave1–wave3 与 studio 的门禁一并保留。路径在本文件与 `parallel/TRACK-C.md` 里都有登记。

## 新增的测试与门禁

- `apps/desktop/test/universe-stage1.test.mjs`（15 项）：摘录的来源芯片、缺失即「宿主未报告」、没有选项就不是分支、锁定的分支是宿主锁定的那一条、锁的文案、补查的文案；额度窗口按核心线的 `windows[]` 逐条列出（无窗口写「窗口宿主未报告」，不编造读数），额度组写宿主报的状态与采样、失效时间。
- `apps/desktop/harness/universe-stage1-check.mjs`：摘录区与来源芯片、撤销必须写原因、人工分支与锁定标记、持锁对账的三个入口、共享摘录与边界文案、`1280×800` 与 `800×560` 双窗口、控制台零报错零警告。
- `apps/desktop/harness/universe.tsx` 的 `?multiagent=1` 合成场景覆盖本阶段全部视觉与交互态；新增 `?unreported=1`：宿主没有报告这个节点，实例停在「状态未知」。
- `apps/desktop/test/universe-wave4.test.mjs` 新增一项判别：运行中但无执行观测 → 「在途 · 未观测」；宿主没报告节点 → 「状态未知」；节点不在运行 → 「状态未知」；有执行观测 → 执行观测先说。
- `apps/desktop/harness/universe-wave4-check.mjs` 第 6 步：在 `?multiagent=1&unreported=1` 下断言画布胶囊与驾驶舱头部同为「状态未知」，留 `05-wave4-unreported-node-dark-1280x800.png` 作证。
- `apps/desktop/test/universe-contract-alignment.test.mjs`（10 项）：读取核心线已提交的 `workflowProjection.ts`、`adapters/workflow.ts`、`workflow/contract.ts` 与 `workflow/energy.ts`，钉住视图依赖的字段名、动作名、状态名与执行阶段名，另含节点绑定候选的四个名字（`NodeChoice` 是 Pick，名字带引号，用成员名断言而不是字段名断言）。本轮新增**额度形状的成员级对照**：核心线的 `EnergyFrame` / `EnergySlot` / `Sample` / `Reading` 与视图自己的 `EnergySlot` / `EnergySample` / `EnergyReading` 逐个成员核对（此前 energy 只做子串检查，改名不会报），并在守卫自己的最后一项里反过来证明它会判失败——核心线把 `windows` 改名或视图退回扁平样本，守卫当场报错。核心线一改名即报错，前端不用等截图才发现界面空了。
- 接线清单也在守卫里：清单是核心线的工作单（哪些契约已有但没投影、哪些契约尚无），守卫按**字段名**核对核心线的投影类型与契约与清单是否还对得上——核心线一旦投影了其中之一（或把 B 类的一项定进了契约），守卫就报错说「该接了／该改写成 A 类了」。名字按字段比而不按词比，因为 `lock` 在 `blocked` 里、`publication` 在 `publicationCount` 里。
- `apps/desktop/test/universe-readonly-degradation.test.mjs`（11 项）：三个宿主回调（节点动作、运行控制、目标提交）缺席时，对应动作都禁用、原因写进 `title` 属性；给了回调就重新可用。目标提交那一处另有可见文案。打开会话的四种结果、以及「宿主没报告节点」与「宿主没开放操作」两种说法，各钉一种。
- `apps/desktop/test/universe-projection-read.test.mjs`（10 项）：预算胶囊读节点上的 `budget`，算力卡读节点上的 `energy`（详情为回退）——视图向核心线承诺的读法；另用核心线的真实形状（`ProjectBudget` 带四个视图不读的字段、`EnergyFrame` 只有 projectId 与 slots）验一遍接上之后是什么样。两项把「节点为准」钉住：指挥中心只能从节点读算力证据；驾驶舱在节点与实例详情都有证据时以节点为准，详情不越权。本轮再加三项：核心线真实形状的额度窗口（`windows[]`，逐窗有名、剩余与重置）读得出来；额度组没有窗口时写「窗口宿主未报告」，不编造读数；候选列表按宿主给的顺序显示，视图不自己排。核心线要换挂法先改这个测试。
- 守卫自己也受检：最后一项把宿主的声明文本复制一份改名（字段改名、Pick 去掉成员、状态缺失、动作标签删除、执行阶段缺失），逐条确认对应的检查会失败——不会判失败的守卫等于没有守卫。副本是从真实声明文本用模式派生的，不是写死的源码行：核心线只改排版（成员换序、类型换名）时它不会误报，已用一份改过排版的宿主源码副本验证过。宿主文件全程未被改动。块的收尾按括号深度数，不靠「下一个换行加大括号」，所以核心线把映射或类型写成一行时，块不会越界吞掉后面的声明；联合类型的跨度按声明结束取，核心线把联合折成多行（竖线在前或在后）也不会只剩第一行。读声明之前先去掉注释：注释可能带花括号，也可能带一个成员的名字——不去掉，注释会让块越界、让联合截断（误报），也会让注释里残留的名字冒充成员（漏报）。已验证的排版变化有五种：成员换序、类型换名、映射与类型块压成一行、联合折成多行（竖线在前或在后）、注释里带花括号或带引号——这五种下守卫都既不误报也不漏报，各用一份改过排版的宿主源码副本跑过；另有一份「成员被删、注释里还留着名字」的副本，守卫照旧报错。

　　两条已知限制，写在这里免得集成时踩：宿主源码里带正则字面量会干扰去注释的扫描（三个被守卫的文件今天都没有，去掉注释与字符串后一个斜杠都不剩）；联合的跨度把任何带引号字符串的行都当成员，所以紧跟在联合后面、且不是 export 的顶层语句会被吞进去——这只可能造成漏报，不会误报，而三个文件里都没有这种语句。
- `apps/desktop/test/universe-wave4.test.mjs` 增一项「节点绑定下拉说清节点类型」：`human`／`approval`／`agent`／`checkpoint` 四个 kind 的中文、契约没命名的 kind 原样保留、缺失写「宿主未报告」。
- `apps/desktop/harness/universe-wave4-check.mjs` 第 7 步：演示页提供真实的绑定候选，展开「节点配置」后断言下拉写「标题 · 节点类型 · ID」、三种 kind 都出现、当前绑定的节点在列且不是禁用项，留 `06-wave4-node-kind-dark-1280x800.png` 作证。
- `apps/desktop/harness/universe-wave4-check.mjs` 第 3b 步（本轮新增）：打开指挥中心，断言同一份算力证据在 320px 面板里出现、五个产品槽位都在、卡片与每一条槽位行都不越出面板、面板本身不横向滚动；留 `02b-wave4-command-center-energy-dark-1280x800.png` 作证。这条断言在样式退回原样时确实会失败，不是只会通过的摆设。

## 逐项对齐（Stage 4 审计，核心线 `3c3a3b2`）

| 视图 | 核心线传入 | 前端声明 | 结论 |
| --- | --- | --- | --- |
| `Inspector` | `onRequestAction(planetId, action)` → 宿主 `(planetId, action, scope)` | `(planetId, action, scope?, reason?)` | 对齐：原因走**第 4 位**，scope 仍占第 3 位；核心线的转发目前只带 3 个参数，原因要等核心线带上第 4 位才到宿主 |
| `Inspector` | `actionVersion` | `actionVersion?: string` | 对齐 |
| `Inspector` | `sessionAction(node)` → 宿主 `(node, scope)` | `(node) => (() => void) | undefined` | 对齐（宿主多出的 scope 由核心线闭包补上） |
| `CommandCenter` | `onProposeGoal(agent, goal, review)` | `(agent, goal, review?)` | 对齐 |
| `CommandCenter` | `onRequestControl(control)` → 宿主 `(control, scope)` | `(control) => void` | 对齐 |
| `Planet` / `podActions` | `PodActions.live`、`PodActions.review` | `live: boolean`、`review(planetId)` | 对齐 |
| `SpaceCanvas` | `statuses`、`nodes`、`details`、`workflowNodes`、`ghost` | 同名 | 对齐 |
| `Route` | `UniverseEdgeData.runtime`（视图自算 + 核心线状态双保险） | `runtime: boolean` | 对齐：核心线 `relation()` 决定连线状态，视图再按类型兜底 |
| `EnergyCard` | 可选 `energy`（model/capability/quota/budget/stats/suggestion/slots） | 同名，全部可选 | 对齐：缺失一律「宿主未报告 / 未知」 |

　　审计发现的唯一真实冲突：`onRequestAction` 的第 3 个参数在核心线是 **scope**，前端曾把它当**原因**用；现已把原因移到第 4 位，类型不再说谎。

## 硬约定：字段名不是可选的（并已合并核心线）

　　前端读的这几个字段是**宽 cast**（`TracedNode` / `DetailedPlanet`）：核心线改了名字或结构，前端不会编译报错，只会在界面上安静地变成「宿主未报告」。因此下面这张表里的字段名是硬约定，改名要同时改前端。

　　本轮新增一条硬约定：视图读 `WorkflowNodeProjection.state`（节点运行态）来区分「在途 · 未观测」与「状态未知」。这个名字同样是硬约定——核心线改名时，前端会安静地退回「状态未知」，不会编译报错，也不会谎称在途。

　　「未观测」需要正面证据：宿主必须确实没有报告执行观测（`execution` 缺席），视图不会只凭「阶段不认识」就断言未观测。这样这条保证落在视图自己的代码里，不依赖核心线的投影规则替它兜底。

　　这些约定现在由 `apps/desktop/test/universe-contract-alignment.test.mjs` 守住：它读取核心线已提交的类型，字段一改名就报错，而不是等截图才发现界面空了。

　　**措辞是前端自由，`data-status` 才是契约。** 核过核心线的已提交用例：它的原生验收脚本（`harness/universe-native-check.mjs`）只断言 `data-status` 的取值（done、awaiting），从不读实例卡片的中文措辞；核心线用例里出现的「状态未知」全都属于别的界面——连接、资源、GitHub、快捷状态、工作流面板。所以中文措辞由前端决定，改它不破坏核心线的验收；但 `data-status` 的取值是契约，改了它核心线的验收就过不了。

## 核心线契约里 Track C 的义务，逐条由什么守住

　　核心线的前端契约把 Track C 的职责写成一句话：「保留 Pod、抽屉与键盘交互，消费投影，转发用户意图，缺回调时降级只读」。这四件事现在各有一个可复核的守门：

| 契约义务 | 由什么守住 |
| --- | --- |
| 保留 Pod、抽屉 | 五道截图门禁（wave1–wave4、stage1），双窗口暗/亮主题 |
| 键盘交互 | 仓库自带的 `test/keyboard-reach.test.mjs`：静态扫描 `src/` 下所有 `.tsx`，要求每个 button 与 link 声明自己的位置（WKWebView 里没有 tabIndex 的按钮不在顺序焦点里） |
| 消费投影 | `test/universe-contract-alignment.test.mjs`（10 项，钉住核心线已提交类型的字段名，含额度形状两侧的成员对照）＋下面这份逐字段接线清单 |
| 转发用户意图 | Stage 4 的 props 与回调逐项审计（见上方「逐项对齐」表）；`onRequestAction` 的原因是第 4 位参数 |
| 缺回调时降级只读 | `test/universe-readonly-degradation.test.mjs`（11 项）：三个宿主回调（节点动作、运行控制、目标提交）缺席时，对应的动作都禁用，原因写进 `title` 属性；目标提交那一处另有可见文案。打开会话有四种结果：没有会话、宿主还没给入口、宿主给��入口但匹配不到、可以打开。视图分不出「宿主没给接口」「这个空间没绑定已观测的工作流」「宿主匹配不到会话」这三种宿主侧原因，所以那一支只说「还没有提供打开这个会话的入口」，不替宿主断具体哪一种。**已知限制**：禁用控件的原生提示在 WKWebView 上不一定出现，所以「写明原因」是 title 属性里的字，不是用户一定看得见的字 |

## 待核心线接线（逐字段，核自核心线 `08eee80` 的已提交类型）

　　下面三张表按「核心线已经有什么」分层。**A 类是接线就能通的**：契约已经写好，核心线只差把字段挂到投影上，前端零改动。**B 类要核心线先定契约**，前端已按可选字段留好位置，缺字段时写「宿主未报告」。**C 类前端已经就绪**，只等真实数据。

### A · 契约已有，投影未带（核心线加字段即可）

| 前端读取的位置 | 前端读法 | 核心线已有的契约 | 投影现状（`08eee80`） |
| --- | --- | --- | --- |
| `Inspector` 成果摘录区 | `node.publicationCount` | `NodeRun.publicationCount?: number` | `WorkflowNodeProjection` 未带 |
| `Inspector` 补查待办 | `node.followUp` | `NodeRun.followUp?: { sourceId, auditors }` | `WorkflowNodeProjection` 未带（`question` 契约里还没有，前端按可选读） |
| `EnergyCard` 算力证据 | 节点投影的 `energy`（指挥中心只能从节点读），驾驶舱另有详情回退 | `workflow/energy.ts` 的 `EnergyFrame` / `EnergySlot` / `Sample` / `Reading`（样本的窗口在 `windows[]` 里） | 节点投影与 `PlanetDetails` 都没有 energy 位 |
| `EnergyCard` 主选与备用排序 | 节点投影的 `energy.candidates`（按宿主给的顺序读，视图不自己排） | `workflow/energy.ts` 的 `recommend()`：主选、备选、额度证据与手动标定的标记 | 核心线尚未把它投影到节点上；字段名 `candidates` 是前端提议，接线时要一起定 |
| `CommandCenter` 预算胶囊 | `node.budget` | `Flow.projectBudget`（`limits` / `usedAgentTurns` / `outstanding` / `unknown` / `blocked`） | `UniverseProjection` 没有预算位；`hostWorkflow.ts` 的 `view()` 也没返回 |
| Universe 顶栏提示 | `projection.note` | `Flow.budgetUnavailable`、`Flow.requirementsUnavailable` | `hostWorkflow.ts` 的 note 链只覆盖 `executionUnavailable` 与 `publicationsUnavailable` |
| `Constellation` 可执行星座卡 | 暂无：星座卡现在读的是本地模板，宿主那一版还没有取法 | `NodeSpec` 的 `role`／`fallback`／`acceptance`／`goal`／`energy`（`Requirement`：complexity／preference／candidate） | 核心线的 `NodeChoice = Pick<NodeSpec, 'id'｜'title'｜'agent'｜'kind'>` 只投影四个字段，验收标准、角色、备用 Agent 与分配偏好都没有真实来源 |

　　读法一栏是前端实际的取法（宽 cast）：核心线把字段挂到节点投影或详情上，界面立刻有真实数据；不挂，界面写「宿主未报告」，不会空、也不会编。

### 投影挂在哪儿（粒度必须对齐）

　　字段名不等于接口：A 类里有两项在契约里是**流程级或项目级**的值，而视图是**从节点或实例详情上读**的。核心线若按契约的自然位置挂，视图就读不到。

| 能力 | 视图读的位置 | 契约里的形状 | 粒度差异 |
| --- | --- | --- | --- |
| 项目预算与并发上限 | 节点投影的 `budget`（`CommandCenter` 扫所有节点，找带预算的那个） | `Flow.projectBudget`（流程级一份） | 流程级 ↔ 节点级 |
| Energy 额度证据 | 节点投影的 `energy`（指挥中心只能从节点读），驾驶舱另有详情回退 | `workflow/energy.ts` 的 `EnergyFrame`（项目级一帧） | 项目级 ↔ 节点级 |
| Energy 主选与备用排序 | 节点投影的 `energy.candidates` | `recommend()` 的候选排序（流程 + 节点 + 会话 + 帧算出） | 流程级 ↔ 节点级 |

　　两条路：核心线把流程级、项目级的值复制到每个节点与实例详情上（视图零改动）；或者核心线新增流程级、项目级槽位，同时改 `universe/Universe.tsx` 把值传下来——那是共享边界文件，须先协调写入权。

　　视图的读法由 `test/universe-projection-read.test.mjs` 钉住：预算胶囊读节点上的预算，算力卡读节点上的证据（实例详情是回退）；额度窗口按核心线的 `windows[]` 逐条读；候选列表按宿主给的顺序显示，视图不按剩余额度自己排。另用核心线的真实形状（`ProjectBudget` 带四个视图不读的字段、`EnergyFrame` 只有 projectId 与 slots）验一遍接上之后是什么样。核心线若要换一种挂法，先改这个测试；改了 `windows` 这类成员名，守卫也会先报错。

　　**这处缺陷已修**（本轮）：算力证据挂到节点上时，指挥中心里那张卡会被横向裁切。根因不在槽位行，而是全局 `styles.css` 的 `header { display:flex … }` 把指挥中心的 `<header class="uni-cc-head">` 变成了横排——标题、预算胶囊、算力卡并排一行，整行最小宽度 424px 超过面板的 319px，内容被面板裁掉。现在 `.uni-cc-head` 改回竖排并拉伸（同时去掉从全局规则漏进来的应用栏底色与右边距），卡片与每一条槽位行都收在面板内。

　　演示页的证据改挂到节点投影（接线清单里核心线要挂的位置），指挥中心那张卡第一次出现在演示里；wave4 门禁新增第 3b 步，在真实浏览器里断言卡片与每一条槽位行都不越界、面板不横向滚动。这条断言有判别力：把样式退回修坏的状态，门禁当场报「the narrow panel does not scroll sideways」。同一根因还漏进了算力卡的头部——全局规则带来的应用栏色带、多余发丝线与 12px 右边距（让「只读」与卡面错开），一并去掉，卡片才是一张卡而不是三块拼起来的。实例详情那条回退路径保留在另一个实例上（交付说明只报了模型，其余行诚实写「宿主未报告」），wave4 门禁第 3c 步断言驾驶舱会回退到它，stage1 的第一张图是它的浏览器证据。

### B · 契约尚无，核心线需先定形状

| 前端读取的位置 | 前端期望的形状 | 备注 |
| --- | --- | --- |
| `Inspector` 摘录区、`SharedContext` 共享摘录 | `publication { count, entryId, version, stamp, source, excerpt }` | 条目字段与核心线 `NoteOption { id, version, stamp, category, source, body, extract }` 对齐即可 |
| `Inspector` 人工分支区 | `branch { routeId, options[{ id, label, locked }], lockedId }` | **选路本身只能在任务面板里由人完成**：前端只展示选项与锁定项，只转发 `allowed` 里的回调 |
| `Inspector` 持锁对账区 | `lock { requestId, attempt, since, reason }` | 崩溃或重启后仍占用的原请求 |
| `EnergyCard` 预算预览失效提示 | `budget.stalePreview` | 也可由核心线用 `ProjectBudget.revision` 让视图自行判断新旧 |

### C · 前端已就绪，只等真实数据

| 能力 | 前端做法 | 核心线现状 |
| --- | --- | --- |
| 执行身份与追溯 | `execution` / `attempt` / `requestId` / `sessionId` | 已投影 ✓ |
| 真实路线与布局线 | `relation()` 决定一条线是不是真实依赖，视图再按类型兜底 | 已投影 ✓ |
| 并行分叉与汇合 | 按两端状态显示分叉进度与「一端仍持锁」 | 已投影 ✓ |
| 在途但未观测 | 节点态 `running` 且宿主没有报告执行观测 → 「在途 · 未观测」 | `a03661f` 的投影规则 ✓ |
| 能量槽位与额度窗口 | 五个产品逐条列出，绝不相加，未测量写「剩余未知」 | `workflow/energy.ts` 有形状，Universe 视图还没接到（A 类） |
| 节点绑定下拉 | 选项写「标题 · 节点类型 · ID」，人分得出人工门禁与 Agent 节点 | `choices[].kind` 已投影 ✓，视图本轮已用上；演示页提供同形状的候选，门禁第 7 步在真实浏览器里断言 |

## 给核心线的两条发现

1. **焦点顺序**：核心线新提交里的 `src/workflow/ProjectBudget.tsx`、`Governance.tsx`、`NodeDetail.tsx`、`EnergyPanel.tsx`、`Run.tsx` 一共 12 个 `<button>` 没有声明 `tabIndex={0}`，`node --test test/keyboard-reach.test.mjs` 因此报「547 !== 561」。在 WKWebView 里这些按钮不在顺序焦点里。核心线可以用 `node scripts/ensure-focus-order.mjs`（仓库自带）一次性补齐——前端不越界修改 `src/workflow/`。
2. **本分支已合并核心线的已提交状态**（`3c3a3b2`，含 `fc5a1bf` 的键盘顺序修复），共享文件的冲突一律「保留核心线的接线 + 保留前端的证据态」。视图层仍留了一层兜底：只有依赖与门禁能承载运行，其余连线（交接、传递、并行、分支）即使状态是 active 也不流光、不发光，与核心线的 `relation()` 一致。

## 合入方式

- 本分支只改 `apps/desktop/src/universe/` 下的视图文件与其测试、harness，以及 `docs/delivery/` 的证据。
- 两条线相对共同基线都改过的视图文件有 **6 个**：`universe/Planet.tsx`、`universe/Inspector.tsx`、`universe/CommandCenter.tsx`、`universe/SpaceCanvas.tsx`、`universe/Constellation.tsx`、`universe/universe.css`；手工调和时这几处的取舍是：保留核心线的接线（`PodActions.live`/`review`、`actionVersion`、`onProposeGoal(agent, goal, review)`、`projectFlow` 的路线判定），保留前端的契约措辞与证据态（`已派发等待响应`/`执行中`/`在途`/`在途 · 未观测`/`状态未知`、布局线不带运行色、驳回原因随请求上行）。
- **本分支已把核心线 `08eee80` 合进自己的历史**（`git merge-base --is-ancestor 08eee80 HEAD` 为真）：集成方若先把核心线合进基线、再合本分支，git 的三方合并以 `08eee80` 为共同祖先，剩下要处理的只有前端视图的改动，其余文件在 git 层面没有冲突。**这个结论的前提是「Track B 的顶端仍是 `08eee80`」**——已核过远端 `origin/feat/native-multi-agent-core` 的顶端此刻正是 `08eee80`；若它又落地新提交，两条线都改过的那 6 个视图文件就是和解点。

### 这个 PR 在 GitHub 上会显示 162 个文件

　　PR 的 base 仍是 Build 686 的基线 `175eaa6`，它**不含**核心线的提交，所以 GitHub 上的差异是 153 个文件，而不是前端自有的那些：

| 构成 | 数量 | 说明 |
| --- | --- | --- |
| 核心线继承的 | 104 | 核心线 `08eee80` 相对基线的全部改动，本分支原样带着 |
| 前端独有的 | 58 | 5 个视图文件、5 个 harness、6 个测试、2 份登记文档，加 40 个证据文件（含 stage1–stage4 各阶段的 README 与归档图） |
| 两条线都改过 | 6 | 上面那六个视图文件，是手工调和时唯一要逐处取舍的地方 |

　　三个数对得上：相对核心线 `08eee80`，本线增量 **64** 个（24 个自有 + 40 个证据）；相对基线 `175eaa6`，PR 可见 **162** 个（104 + 58）；而 **58 = 64 − 6**，减掉的正是两条线都改过的那六个视图文件。

　　**建议的合入顺序：先 Track B（核心线），再 Track C（本分支）**。先合核心线时，本分支是它的后代，git 的三方合并以 `08eee80` 为共同祖先，前端带来的增量只有 55 个文件（24 个自有 + 31 个证据），全部是核心线此后没有再动过的文件——零冲突。

　　两点补充，免得集成时看错：这个 153 是**四条线共用的 base 带来的**，不是本分支的毛病——Track B 的 #91、Track D 的 #92 与 #94、Track A 的 #93 用的是同一个 base，所以每个 PR 都会带上自己那部分。再者，本分支既然带着核心线的提交，**只合本 PR 也不会把核心线的成果丢掉**，那 104 个文件会跟着进来；顺序只影响来源与可读性，不影响成果的完整性。

　　换 base 并不合适：兄弟线的 PR 都用 `integration/mac-personal-030-acceptance`，改成本分支独有的 base 会让这条线脱离约定。

### 合入边界可复核

　　本分支相对核心线 `08eee80` 的差异共 64 个文件：24 个自有（11 个视图文件、5 个 harness、6 个测试、两份文档）加 40 个证据文件。核心线归属的文件（`universe/adapters/`、`src/workflow/`、`universe/DesktopUniverse.tsx`、`universe/desktopBinding.ts`、`universe/persistence.ts`、`universe/sharedContext.ts`、`universe/model.ts`）与共享边界文件（`universe/Universe.tsx`、`Desktop.tsx`、`Alpha2App.tsx`、`universe/templates.ts`、`universe/workflowScope.ts`、`universe/workflowLayout.ts`）**逐字节一致**；禁止触碰的路径（`src-tauri/`、`src/workflow/`、`WorkflowPanel.tsx`、`Desktop.tsx`、`Alpha2App.tsx`、`universe/DesktopUniverse.tsx`、`universe/adapters/`、`universe/desktopBinding.ts`、`universe/persistence.ts`、`src/types/`）一行未动。

　　复核命令（在合入方的仓库里，把 `08eee80` 换成核心线的实际检查点）：

　　PR 描述里的每个数字都应当由实际值重算，而不是手抄：改完代码后取一次 HEAD、文件数、测试项数、证据张数，与描述逐个比对——只搜「已知的旧字符串」查不出「字段本身过期」（HEAD 就是这样漏掉过的）。

```sh
# 这个 PR 在 GitHub 上会显示的文件数（应为 162）
git diff --name-only 175eaa6 HEAD | wc -l
# 其中核心线继承的（应为 104）
git diff --name-only 175eaa6 08eee80 | wc -l
# 其中前端独有的（应为 58；= 本线增量 64 − 两条线都改过的 6）
comm -23 <(git diff --name-only 175eaa6 HEAD | sort) \
         <(git diff --name-only 175eaa6 08eee80 | sort) | wc -l
# 本线相对核心线的增量（应为 64：24 个自有 + 40 个证据）
git diff --name-only 08eee80 HEAD | wc -l

# 「零冲突」的两个前提
git rev-parse --short origin/feat/native-multi-agent-core   # 此刻应为 08eee80
git merge-base --is-ancestor 08eee80 HEAD && echo 是本分支的祖先

# 前端相对核心线的增量（应为 64）：24 个源码与文档 + 40 个证据
git diff --name-only 08eee80 HEAD | wc -l

# 两条线都改过的文件（应列出 6 个视图文件，那是手工调和的唯一要点）
comm -12 \
  <(git diff --name-only 08eee80 HEAD | sort) \
  <(git diff --name-only 175eaa6 08eee80 | sort)

# 逐字节一致的那批（输出为空即一致）
git diff --stat 08eee80 HEAD -- \
  apps/desktop/src/universe/adapters apps/desktop/src/workflow \
  apps/desktop/src/universe/DesktopUniverse.tsx apps/desktop/src/universe/desktopBinding.ts \
  apps/desktop/src/universe/persistence.ts apps/desktop/src/universe/sharedContext.ts \
  apps/desktop/src/universe/model.ts apps/desktop/src/universe/Universe.tsx \
  apps/desktop/src/Desktop.tsx apps/desktop/src/Alpha2App.tsx

# 禁止触碰的路径（输出为空即一行未动）
git diff --name-only 08eee80 HEAD -- \
  apps/desktop/src-tauri apps/desktop/src/workflow apps/desktop/src/WorkflowPanel.tsx \
  apps/desktop/src/Desktop.tsx apps/desktop/src/Alpha2App.tsx \
  apps/desktop/src/universe/DesktopUniverse.tsx apps/desktop/src/universe/adapters \
  apps/desktop/src/universe/desktopBinding.ts apps/desktop/src/universe/persistence.ts \
  apps/desktop/src/types
```
