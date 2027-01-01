# Track C · 前端架构与交互完善（Gemini 主导 / MiniMax 实现）

## 当前工作树、分支与 HEAD

| 项 | 值 |
| --- | --- |
| 工作树 | `/Users/brantwayne/Desktop/Libravion/universe-multi-agent-ui` |
| 分支 | `feat/universe-multi-agent-ui`（既有有效分支，按指令继续使用，未重命名、未重置） |
| HEAD | 见 `git log -1` |
| 远端 | `origin/feat/universe-multi-agent-ui` |
| 构建输出 | 本工作树独立的 `apps/desktop/dist` |
| 门禁端口 | 5201–5204（与核心线不相邻） |

## 继承的固定基线

- Build 686 / PR #90 / `175eaa65962408956ac41db9e66d91c719ac8e9a`
- `integration/mac-personal-030-acceptance`
- Wave 1 `876a99d` → Wave 2 `4249349` → Wave 3A `8416983`（本分支自建，未移植 PR #77–#87 的成果）
- 核心线检查点：PR #91 `feat/native-multi-agent-core`（协调参考 `fc5a1bf0b365db4f38ec4af954fea32775a8faa7`，本分支已合并其已提交状态）

## 当前 Ultimate Goal

　　与 Astra 持续并行：核心线每落地一个能力（Phase 4a/4b/5a/5b/6），本线就把它转成可运行、可交互、视觉统一且通过双窗口截图门禁的 Spatial Pod 驾驶舱体验。已完成 Wave 1–4 与 Stage 1、Stage 2 的预算指示器。

## 负责文件与目录清单

| 路径 | 内容 |
| --- | --- |
| `apps/desktop/src/universe/Planet.tsx` | 空间舱卡片：状态胶囊、执行身份、角色角标、舱内微操作条 |
| `apps/desktop/src/universe/Inspector.tsx` | 驾驶舱：执行追溯、成果验收、摘录发布与撤销、人工分支、持锁对账、算力证据 |
| `apps/desktop/src/universe/CommandCenter.tsx` | 指挥中心：预算与并发胶囊、算力证据、共享摘录边界 |
| `apps/desktop/src/universe/Constellation.tsx` | 星座画廊：结构标签与安全边界 |
| `apps/desktop/src/universe/ConstellationMiniMap.tsx` | 迷你星图 |
| `apps/desktop/src/universe/SpaceCanvas.tsx` | 画布：节点尺寸、取景、连线真实态判定 |
| `apps/desktop/src/universe/Route.tsx` | 连线：真实路线与布局线、箭头 |
| `apps/desktop/src/universe/podActions.tsx` | 舱体动作上下文 |
| `apps/desktop/src/universe/ConfirmAction.tsx` | 内联二次确认与原因输入 |
| `apps/desktop/src/universe/EnergyCard.tsx` | 算力证据卡 |
| `apps/desktop/src/universe/podView.ts` | 视图侧纯规则（状态、追溯、注意力、预算、分叉、摘录来源） |
| `apps/desktop/src/universe/spatial.ts` | 几何与落位 |
| `apps/desktop/src/universe/universe.css` | 全部视觉 |
| `apps/desktop/src/universe/GhostPreview.tsx`、`SharedContext.tsx` | 虚影预览、共享上下文 |
| `apps/desktop/harness/`、`apps/desktop/test/` | 演示场景、门禁与单测 |
| `docs/delivery/evidence/universe/`、`docs/delivery/UNIVERSE-FRONTEND-SYNC-STATUS.md` | 证据与接线清单 |

## 明确禁止修改的边界

　　不触碰 `src-tauri/` 全部 Rust 代码、`src/workflow/`、`WorkflowPanel.tsx`、`Desktop.tsx`、`Alpha2App.tsx`、`universe/DesktopUniverse.tsx`、`universe/adapters/`、`universe/desktopBinding.ts`、`universe/persistence.ts`、`src/types/xyflow-react.d.ts`。不重复研发账户授权、运行时发现与工作流调度逻辑。核心线目录 `native-multi-agent-core` 全程只读。

## 已复用模块及实现路径

- 核心线的 `projectFlow`（真实 DAG 判定）、`UniverseProjection.observed`、`NodeRun.execution/attempt/requestId/followUp/publicationCount`、`Flow.projectBudget`：前端按可选字段读取，缺失一律「宿主未报告」。
- 既有 `@xyflow/react`、`@dagrejs/dagre` 与 Meridian 双主题变量：零新增依赖。
- Wave 1–4 的空间舱、驾驶舱抽屉、四向锚点、星座画廊与提案虚影。

## 依赖其他任务线的接口契约

| 来自 | 前端读取 | 缺失时的表现 |
| --- | --- | --- |
| Track B | `projection.observed`、`NodeRun.execution/attempt/requestId`、`relation()` 决定的连线状态 | 写操作降级为只读并禁用；追溯写「宿主未报告」 |
| Track B | `Flow.projectBudget`、额度窗口与接棒排序 | 预算胶囊隐藏；算力卡写「未知 / 宿主未报告」 |
| Track D | 会话、运行时、额度来源 | 会话按钮禁用并说明原因 |

## 已发现或预计发生的文件冲突

1. `universe/Planet.tsx`、`Inspector.tsx`、`CommandCenter.tsx`、`SpaceCanvas.tsx`、`Universe.tsx`、`podActions.tsx`：核心线与本线都改过。解决原则是继承核心线的接线（`PodActions.live/review`、`actionVersion`、`onProposeGoal(agent, goal, review)`、`projectFlow` 的路线判定），保留本线的契约措辞与证据态。
2. `universe/Universe.tsx` 是共享集成边界：本线只改与视图有关的读法，接线部分以核心线为准。
3. 核心线曾有 12 个新控件缺 `tabIndex={0}`（已由 `fc5a1bf` 自行修复）。

## 当前进度、验收条件、阻塞与下一步

- 进度：Wave 1–4、Stage 1（4a/4b）、Stage 2（5a/5b）、Stage 3（6a/6b）、Stage 4 审计与终版门禁已落地；已合并核心线 `3c3a3b2` 与 `08eee80`。本轮对齐核心线 `a03661f` 的新投影规则：运行中但没有执行观测的实例投影为 unknown，视图据此区分「在途 · 未观测」与「状态未知」，画布、驾驶舱、指挥中心三处措辞一致；「未观测」需正面证据（宿主确实没有报告执行观测），保证落在视图代码里而非依赖核心线投影规则。
- 接线收口：核自核心线 `08eee80` 的已提交类型，把「待核心线接线」写成逐字段清单（A 契约已有·投影未带／B 契约尚无／C 前端已就绪），并订正原表两处「已投影 ✓」的错误说法。新增 `universe-contract-alignment.test.mjs`（9 项）读取核心线已提交类型，字段一改名即报错；其中一项反过来证明守卫本身会判失败；副本从真实声明文本派生，核心线改排版时既不误报也不漏报（已验证成员换序、类型换名、映射与类型块压成一行、联合折成多行、注释带花括号或引号五种）。另一项把接线清单也纳入守卫：清单是核心线的工作单，核心线一旦投影了其中之一（或把 B 类的一项定进了契约），守卫就报错说「该接了／该改写成 A 类了」。
- 视图侧补一处宿主已投影但没用上的事实：节点绑定下拉现在写「标题 · 节点类型 · ID」，人分得出人工门禁与 Agent 节点。（该项经问卷超时自动选中，未经 Human 确认，随时可回退。）
- 演示页补上绑定候选，wave4 门禁加第 7 步：这一项上一轮只有单测、没有浏览器证据，现在有真实浏览器断言与一张截图。
- 接线粒度：清单里两项在契约中是流程级／项目级的值（`Flow.projectBudget`、`EnergyFrame`），视图却从节点与实例详情上读；不写清楚，核心线按契约的自然位置挂，视图就读不到。已写明两条路与预算、Energy 的不对称（Energy 挂上去也只会亮五个槽位），并用 `test/universe-projection-read.test.mjs`（10 项）把视图的读法与接上之后的结果钉住。
- 顺带修掉一处真实缺陷：驾驶舱判断「有没有算力证据」时漏了 `slots`，而核心线的 `EnergyFrame` 恰恰只有 `projectId` 与 `slots`——核心线真把帧投影过来时，算力卡整个不会出现。现在改用与指挥中心同一份规则，并让驾驶舱也先读节点上的 `energy`（节点明确报 null 时不回退详情）。
- 上一轮记下的缺陷已修：算力证据挂到节点上时，指挥中心那张卡在 320px 窄面板里被横向裁切（根因是全局 `header` 规则把指挥中心的头部变成了横排，不是槽位行）。修法、演示搬移与门禁断言见下面「本轮」一条。
- 契约收尾：核过核心线契约里 Track C 的义务（「保留 Pod、抽屉与键盘交互，消费投影，转发用户意图，缺回调时降级只读」），逐条找到守门——键盘交互由仓库自带的 `test/keyboard-reach.test.mjs` 守着（静态扫描 `src/` 下所有 `.tsx`），而「缺回调时降级只读」此前**既无门禁也无单测**，新增 `test/universe-readonly-degradation.test.mjs`（11 项）把它钉住——三个宿主回调（节点动作、运行控制、目标提交）都覆盖，打开会话的四种结果也分清了（没有会话 / 宿主还没给入口 / 匹配不到 / 可以打开）。已知限制：禁用控件的原因写在 title 属性里，WKWebView 上原生提示不一定出现；目标提交那一处另有可见文案。
- 验收：`npm run typecheck`、`npm run build`、`npm test`（1094 项，0 失败）、`studio-workspace-check`（10 张）、wave1–wave3 与 stage1 各 4 张、wave4 7 张，六道门禁全绿且控制台零报错零警告；截图在 `docs/delivery/evidence/universe/`（另有 stage2–stage4 的阶段归档 5 张，与 wave4 同名文件逐字节一致）。入库证据本轮重拍：23 张逐张比对（wave1–wave3 与 stage1 各 4 张、wave4 7 张），无缺失。实质变化 5 张：wave4 的能量与追溯那张（额度组行、逐窗窗口与主备块）、wave4 的指挥中心那张（同上，且仍在 320px 面板内）、stage1 的第一张（回退路径那张卡多了主备块）、stage1 的第三张与第四张（同样的新内容）；其余 18 张在动效帧噪范围内。
- 本轮（复核查出的真实缺口，非文档问题）：① **额度样本形状漂移**——核心线已提交的 `Sample` 是 `{ group, sampledAt, expires, allowed, windows: Reading[] }`（窗口有名字、剩余与重置），视图此前读的是扁平的 `remaining`/`reset`，核心线真把帧投影过来时每一条额度窗口都会变成「剩余未知」，而接线清单恰好写成了「已对齐」。现在按核心线形状读（`windows[]` 逐窗一条），缺窗口写「窗口宿主未报告」，不编造读数。② **Stage 2.2 的主选与备用排序未实现**——核心线的 `recommend()` 自己排候选（有额度证据优先 → 手动标定的模型 → 主备与项目历史顺序），视图只显示宿主给的顺序，从不按剩余额度自己排；宿主没报就写「宿主未报告主选与备用排序」。③ 守卫的 energy 检查从子串升级为**两侧成员级对照**（核心线的 `EnergyFrame`/`EnergySlot`/`Sample`/`Reading` 对视图的 `EnergySlot`/`EnergySample`/`EnergyReading`），并在守卫自己的一项里反过来证明它会判失败。④ Stage 2/3/4 的证据由 wave4 门禁**自己**按阶段归档到 `stage2/`、`stage3/`、`stage4/`（与 `wave4/` 同名文件逐字节一致）。
- 上一轮（核心线零新提交时的一次收口）：修掉一处已登记为阻塞的真实缺陷——算力证据挂到节点上时，指挥中心那张卡在 320px 窄面板里被横向裁切。根因不在槽位行，而在全局 `styles.css` 的 `header { display:flex … }` 把指挥中心的 `<header class="uni-cc-head">` 变成了横排：标题、预算胶囊、算力卡并排一行，整行最小宽度 424px 超过面板的 319px，内容被面板裁掉。`.uni-cc-head` 改回竖排并拉伸（同时去掉从全局规则漏进来的应用栏底色与右边距），演示页的证据改挂到节点投影（接线清单里核心线要挂的位置），指挥中心那张卡第一次出现在演示里；wave4 门禁新增第 3b 步，在真实浏览器里断言卡片与每一条槽位行都不越界、面板不横向滚动——把样式退回原样，这条断言当场失败，不是只会通过的摆设。同一根因还漏进了算力卡的头部（应用栏色带、多余发丝线、12px 右边距让「只读」与卡面错开），一并去掉。实例详情那条回退路径保留在另一个实例上（交付说明只报了模型），wave4 门禁第 3c 步断言驾驶舱会回退到它，stage1 的第一张图就是它的浏览器证据。
- 授权与边界：本线的**推送远端与 Draft PR** 依据用户的统一战略指令（`LIBRAVION-PARALLEL-ENGINEERING-001`）§7「所有任务线持续提交小粒度可恢复检查点，并将成果推送至各自远端分支。完成后建立或更新独立 Draft PR」；本登记文件本身也是该指令 §6 要求各线自建的。这份指令晚于 Goal §6 的「不授权推送远端」，按时间以其为准。未合并 main、未签发、未发布、未触发真实计费。
- 阻塞：无。awaiting / failed 状态与 Energy 额度证据目前只由开发用 harness 的合成场景提供，产品路径待核心线投影。
- 已知脆弱点（非本轮引入）：wave4 门禁第 2 步要求同一区域连拍三张 PNG 逐字节相同（120×8 px），本会话出现 1 次偶发失败，同一棵树两次重跑均通过。**失败那次的连拍图未留存，根因未经核实**——外发光（`.uni-pod-rim` 自带 `box-shadow: 0 0 10px`，而 `overflow: hidden` 只裁子元素、不裁自身阴影）只是猜测。而且同一编码器下「字节相同 ⇒ 像素相同」，换浏览器 canvas 取像素并不更宽松：像素真在变的话失败率只会更高。要真修得改断言的前提（换一块光晕碰不到的区域，或改用几何与计算样式判定「光带外没有绘制」），那是改语义而不是换机制。本轮未动门禁。
- 下一步：跟随核心线后续投影（额度窗口、主备排序、协作结构捕获、摘录发布与锁信息）持续对齐，并配合 Track D 的独立验证（真实订阅回执、真实额度、原生 IPC 可见表现）；本线侧缺字段一律写「宿主未报告」，不伪造状态。

## 核心线落地新能力后，本线怎么接续

　　接续的人（人或下一次会话）不必从头推一遍，按下面六步走：

1. **先只读核核心线的新提交**，看它改了哪些已提交的类型：

```sh
cd /Users/brantwayne/Desktop/Libravion/native-multi-agent-core
git fetch origin feat/native-multi-agent-core
git log --oneline 08eee80..origin/feat/native-multi-agent-core -- \
  apps/desktop/src/universe/adapters apps/desktop/src/workflow
git show origin/feat/native-multi-agent-core:apps/desktop/src/workflow/contract.ts
```

2. **跑字段名守卫**，它会直接报出核心线改了哪些名字（视图靠宽 cast 读，改名不会编译报错，只会安静地变成「宿主未报告」）：

```sh
cd /Users/brantwayne/Desktop/Libravion/universe-multi-agent-ui
node --test apps/desktop/test/universe-contract-alignment.test.mjs
```

3. **按接线清单对号入座**：`docs/delivery/UNIVERSE-FRONTEND-SYNC-STATUS.md` 的 A／B／C 三层——A 类（契约已有·投影未带）核心线加字段即可，前端零改动；B 类（契约尚无）核心线先定形状，前端已按可选字段留好位置；C 类（前端已就绪）只等真实数据。

4. **合并核心线**：本分支带着核心线的提交，先合核心线再合本线（或反过来），git 层零冲突；手工调和时只有六个视图文件需要逐处取舍：`Planet`、`Inspector`、`CommandCenter`、`SpaceCanvas`、`Constellation`、`universe.css`。

5. **视图侧若出现新视觉态**：先改 `apps/desktop/harness/universe.tsx` 的合成场景覆盖它，再在对应门禁里加一条能判别的断言，最后重拍证据——不要只加单测，门禁与截图才是它被看过的证据。

6. **收口**：`npm run typecheck`、`npm run build`、`npm test`，再跑六道门禁（端口 5201–5204）与 `studio-workspace-check`，证据入 `docs/delivery/evidence/universe/`，并把新的对齐项写回接线清单。
