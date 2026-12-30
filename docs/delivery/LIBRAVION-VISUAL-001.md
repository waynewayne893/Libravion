# LIBRAVION-VISUAL-001 · Meridian Atelier 视觉重构交付说明

| 项目 | 值 |
| --- | --- |
| Task ID | `waynewayne893/Libravion#49` · LIBRAVION-VISUAL-001 |
| 执行 | MiniMax Code（M4） |
| 分支 | `minimax/meridian-visual-upgrade` |
| 输入基线 | `integration/personal-mvp-s01-s02` @ `6a50612f171b020e81a60978e466cbeed1aec08d`（Build 288 集成提交） |
| 设计方向 | Meridian Atelier（星纬工坊）A 方案 |
| 状态 | `execution=succeeded` · `review=pending`（Asuka）· `acceptance=pending`（Human） |

## 1. 设计资产来源与缺失项（不猜测图稿）

AGY 交付的 Meridian Atelier 原始包在本次执行中**不可获得**，缺失项如实登记：

| 应有原件 | 检索范围 | 结果 |
| --- | --- | --- |
| `Libravion-Visual-Design-Upgrade.md` | 主仓全部 136 个远端分支、本地全量 git 历史（`--diff-filter=A`） | 未找到 |
| `libravion-tokens-v1.css` | 同上 + PR #52 全树 | 未找到 |
| 交互原型 | PR #52（含 `fd1020d8`）、Kody fork `kody1126:collab/macos-personal-delivery-001` | 未找到 |
| `brand/`、`boards/` | PR #52 全树、Kody fork、Issue #49 全部评论、本地工作区 | 未找到 |

因此：

- 本次**不复制、不臆造**任何 AGY 图稿或 token 数值。
- 实际落地的是简报中已明确写出的 A 方案特征（暖中性炭墨 / 羊皮白、钴蓝主操作、黄铜治理强调、系统字体栈、留白与层级、边框与动效、深浅双主题），并全部落在既有 `--lr-*` token 体系内。
- 唯一可用的品牌资产是仓库内既有的 `docs/assets/brand/libravion-mark-{dark,light}.svg`（标题为 “Cobalt Anchor”），本次原样复用；**未找到**名为 “Fulcrum Interlock” 的 AGY 资产，macOS 圆角图标由该既有标记在方 squircle 上重新排版生成，未虚构商标图形。

## 2. 落地内容

### 2.1 Token 层（`design-tokens.css` / `component-tokens.css`）

- 炭墨暗色面：中性偏暖的 10 级 ramp，亮度关系保持不变，`--lr-color-graphite-*` 名称与引用关系全部保留（仅取值调整），因此 `alpha2.css`、`styles.css` 等既有别名继续成立。
- 羊皮白亮色面：`#FBF8F2` canvas / `#FFFCF6` panel / `#F1EDE3` inset，暖纸边框 `#E7E0D2` / `#D8CFBC`。
- 钴蓝主操作：`#3B5BDB`（暗）/ `#2541B2`（亮），hover、active、soft、soft-border 四级不变。
- **黄铜治理强调色（新增）**：`--lr-color-brass{,-hover,-active,-soft,-soft-border}`，用于审批、权限与策略状态（收件箱风险徽标、治理令牌），**不用于主操作，也不用于失败态**。
- 字体：改为 macOS 系统栈（`-apple-system` / `SF Pro` / `PingFang SC` / `Microsoft YaHei UI`），不下载任何 web font；字号 13 → 13.5px、行高 1.5 → 1.55 等按新层级微调。
- 动效：新增 `--lr-ease-emphasis`，交互面统一 `--lr-duration-fast` 过渡。

### 2.2 界面层（`alpha2.css` / `styles.css`）

- 层级：标题使用 display 字族，活动会话行加钴蓝左侧标尺，设置分区导航同步。
- 焦点：Composer 聚焦时加钴蓝柔光环；所有按钮/选择器补齐 `:focus-visible` 轮廓。
- 首页：主标题改为「你的下一个创造，从这里开始」，英文副标 `Your next creation starts here.` 以小号、大字距、弱化色呈现。
- 快捷开始卡片 hover 改为钴蓝描边，不再整块变色。
- **底栏重叠修复**：`AgentBottomDock` 的 Agent 名称原本绘制在 38px 固定宽度 chip 外，六个名称互相压字；现改为视觉隐藏（tooltip 与无障碍名称保留）。

### 2.3 品牌与图标

- 新增 `apps/desktop/src-tauri/icons/icon-macos.png`（1024）与 `icon-macos@512.png`，为既有品牌标记的 macOS squircle 版本（超椭圆 n=5）。
- `tauri.macos.conf.json` 的 bundle 图标切到新资产；`icon.png` / `icon.ico` **未改动**，Windows 打包与更新路径不受影响。

## 3. 视觉验收（尺寸 / 主题 / 源码）

渲染方式：仓库既有 `apps/desktop/harness/index.html`（真实 `Desktop` 外壳 + 离线 stub IPC），headless Chromium over CDP，**不是** macOS 原生 WKWebView。

| 截图 | 窗口 | 主题 | 源码 |
| --- | --- | --- | --- |
| `evidence/meridian-visual/before-1440x900-dark.png` | 1440×900 | 深色 | `6a50612` |
| `evidence/meridian-visual/after-1440x900-dark.png` | 1440×900 | 深色 | 本分支 |
| `evidence/meridian-visual/before-1440x900-light.png` | 1440×900 | 浅色 | `6a50612` |
| `evidence/meridian-visual/after-1440x900-light.png` | 1440×900 | 浅色 | 本分支 |
| `evidence/meridian-visual/{before,after}-900x700-{dark,light}.png` | 900×700 | 深/浅 | 同上 |

复现命令（新增 dev-only 工具）：

```sh
cd apps/desktop
LIBRAVION_CHECK_BROWSER="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  node harness/visual-matrix.mjs --out <dir> --sizes 1440x900,1280x800,900x700
```

量测结果（`visual-matrix.json`）：

| 指标 | 基线 `6a50612` | 本分支 |
| --- | --- | --- |
| 横向溢出 | 无 | 无 |
| 底栏 Agent 名称互相压字 | **6 / 6 张** | **0 / 6 张** |
| 可见工程术语（ACP / PID / SQLite / fixture …） | 0 | 0 |
| 控制台错误 | 0 | 0 |

## 4. 测试证据

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck`（tsc --noEmit） | 通过 |
| `npm test`（前端回归） | **472 / 472 通过**，0 失败 |
| `node --test apps/desktop/test/design-tokens.test.mjs` | **12 / 12 通过**（含深浅主题 WCAG AA、中性底色、品牌色相、focus ring 3:1、状态 chip 4.5:1、暗色 muted 4.5:1 边界） |
| `harness/ws03b-visual-audit.mjs` | `WS03B_AUDIT_PASS`，5 张截图，0 console error，`leakedTerms=[]`，无溢出 |
| `harness/visual-matrix.mjs`（新增） | `VISUAL_MATRIX shots=6 problems=0 consoleErrors=0` |
| `harness/narrow-window-check.mjs` | 基线与本分支**同样**在该 harness 上失败（harness 与当前 UI 漂移，见 §6），但本分支失败项由 6 项降为 3 项：基线额外失败的 `page.noHorizontalScroll`、`page.noVerticalScroll` 在本分支已通过 |

本分支更新了两条与产品文案同步的断言（`alpha2-unified-workspace.test.mjs` 首页标题、`stable-s01-ws03b-design-shell.test.mjs` 设计名），断言强度未降低：前者由 `/开始新的对话/` 改为 `/你的下一个创造，从这里开始/`，后者由 `/Deep Space Flight Deck/` 改为 `/Meridian Atelier/`。

## 5. 与 Kody 分支的所有权边界

- 本分支自 `6a50612` 独立创建，**未修改** `kody1126:collab/macos-personal-delivery-001`，未触碰 PR #52 的任何提交。
- 与 PR #52（head `540dc55c`）的重叠面：`apps/desktop/src/{alpha2,design-tokens,component-tokens,styles,quota}.css`、`HomeComposer.tsx`、`Alpha2App.tsx`、`SettingsView.tsx`、`tauri.macos.conf.json`、两条前端测试。Kody 在同一批文件上有新增改动（`localResources.css`、`projectGit.css`、`providers/*`、`PreferencesWindow.tsx` 等）。
- 集成建议：按文件逐块合并，**token 层（`design-tokens.css` / `component-tokens.css`）先合**，其余按语义后合；冲突集中在 CSS 层，语义层（Kody 的 providers/、PreferencesWindow）本分支未改动。

## 6. 已知限制与待验项

1. **原生 WKWebView 验收待验**：本轮截图来自 headless Chromium + 离线 stub IPC 的 dev harness，不等价于 macOS 原生窗口。原生窗口下的真实布局、输入法、窗口缩放与拖拽区需在目标机复核。
2. **AGY 原件缺失**：§1 所列 5 类原件仍需 Human 提供，才能把 A 方案的数值从“简报推导”升级为“设计包权威”。
3. **Provider 图标**：仓库内没有任何可授权的厂商标识资产，底栏与徽标继续使用本地中性字形（`SquareTerminal` / `Waves` / `Rocket` …）与文字代号（CX / DS / AG），不伪造商标。
4. **暗色底色保持无彩**：`design-tokens.test.mjs` 断言暗色 base surface 与 border 的通道差 ≤ 4，故暗色维持炭墨无彩，“暖”由羊皮白亮色面、黄铜与字族承担。若 Human 要求暗色也带明显暖偏，需要同步修改该契约测试。
5. **`narrow-window-check.mjs` 在基线即失败**：属既有 harness 与 UI 漂移，不在本轮范围，未删除或跳过任何测试。
6. 未改动账户凭据、原生权限、计费行为、更新签名、Runtime 与 Provider 适配；未合并 `main`、未发布、未启动真实 Provider 请求；B2 / PTY 关闭，`AUTH-B3 REJECTED`、`AUTH-B4-T1A HOLD` 维持。
7. ~~**浏览器 harness 的 IPC 桩落后于 provider 驱动**~~ **已在本轮修复**（见第 10.11 节）：`harness/stub.js` 增加可选的 provider 传输（`?transport=provider`），浏览器 harness 现在能真正连上并跑起 1 Hz 时钟。默认行为不变，已交付的视觉矩阵取证基线仍然可复现。

## 7. 追加轮次与当前状态

同一分支上的后续交付（PR #54），每一轮都以固定 SHA 回传：

| 轮次 | 提交 | 内容 |
| --- | --- | --- |
| Build 308 适配 | `5375d4a` | 基线换到已合并的 `a96aa91`，令牌重调，设计体系成文 |
| 窄窗口漂移 + 原生构建 | `ad55a0f` | harness 与真实界面同构，窄窗口矩阵全绿 |
| 阅读面（Markdown） | `4eeb4f9` | 零依赖 Markdown 阅读器，回答成为可读版面 |
| 工作流规范与隔离原型 | `2afaffa` | 规范 + 原型，原型不进出厂包、不建立伪造执行路径 |
| 交互与无障碍 + 渲染性能 | 本次 | 焦点陷阱、流式播报、快捷键标注、控件收纳、渲染热点 |

当前验证状态（截至第 10 节）：`npm run typecheck` 通过 · `npm run build` 通过 · `npm test` **544 / 544** · 窄窗口矩阵 **0 / 87 失败** · `visual-matrix` shots=6 problems=0 consoleErrors=0 · 令牌契约 **12 / 12** · 一次整树重渲染 2.308 ms → 1.235 ms（60 会话）。

### 7.1 焦点管理

- 收件箱浮层此前是 `role="dialog" aria-modal="true"` 的普通元素。浏览器不会把焦点留在这种元素里：Tab 会走到浮层背后的页面，而浮层仍然宣称自己是模态。新增 `src/overlayFocus.ts`，浮层自己处理 Tab / Shift+Tab，在控件两端循环；浮层没有可达控件时，焦点留在浮层自身。规则只写在一处，浮层只负责调用。
- 关闭浮层后焦点归还给打开它的控件——这一条原本就有，本轮保留并补上断言。

### 7.2 播报

- 流式回复此前没有任何 live region：屏幕阅读器既不知道「正在回复」，也不知道「已收到回复」。新增 `aria-live="polite"` 状态区，**只播报回合变化**（正在回复… / 已收到回复），不朗读答案正文——否则每个流式分片都会被读一遍。
- 会话打开中的占位文案补上 `role="status"`。

### 7.3 快捷键

- 新建会话、搜索两处入口补 `aria-keyshortcuts`（`Meta+N Control+N` / `Meta+K Control+K`），搜索入口另加 `title`。
- 收件箱浮层补 `tabIndex={-1}`，浮层自身可以承接焦点。

### 7.4 控件收纳

- 输入区的「对话模式」提示与顶栏的「对话模式 · 本地」是同一句话、同一份说明，在会话视图里同时出现。现在输入区只留顶栏那一份；对应的 `.alpha2-scope-note` 样式一并删除，不留死规则。
- 会话的恢复类操作（连接 / 断开 / 恢复原会话 / 只读核对结果）归入一个带名字的 `role="group"`，与发送控件区分开。

### 7.5 渲染性能（长对话 / 大量事件）

- `Markdown` 此前在每次渲染时重新解析整段答案，答案没变也会重绘。现在解析结果按内容记忆化，组件本身 `memo`。
- 会话列表改为逐条 `memo` 的消息组件：流式输出只重绘发生变化的那条消息，不再重建整条会话。
  > **公开更正（后续轮次）**：这条当时**并不成立**。`memo` 的两个 prop 每次渲染都是新对象（消息对象每次重建、能力清单每次重建），所以它从未命中过。第 10.12 节修好了它，并补上了引用同一性的回归契约。
- 外壳里可派生的列表（可用 Agent、会话筛选、运行中与最近会话）改为 `useMemo`，会话状态判断改为 `useCallback`。
- 底栏设置入口此前每次渲染都是新函数，底栏因此在**每次渲染**拆装 9 个 window 监听器；现在入口身份稳定。
- 工程面板的文件变更按路径做 key（此前按数组下标），额度桶按自身标识做 key。

### 7.6 测试

- 新增 `test/overlay-focus.test.mjs`（5 条）：焦点在两端循环、焦点在浮层外时被拉回、空浮层自持焦点、Tab 之外的按键不受影响。
- 新增 4 条交互断言：收件箱浮层键盘不外逃、加载占位是 live region、流式回合播报且不朗读正文、恢复操作是带名字的分组。
- 窄窗口 harness 新增 `focus.inboxKeepsFocus`：在真实浏览器里把焦点放到浮层最后一个控件，Tab 必须由浮层接管（`defaultPrevented`）且焦点仍在浮层内。
- 既有的一条测试改为向**所有** keydown 监听器派发（与浏览器一致）：它此前只捕获最后注册的那个监听器，等于依赖了「每次渲染都重装监听器」这个实现细节。断言强度未降低。
- 再加一条断言：底栏的设置入口在重渲染后仍是同一个函数——否则底栏会在每次渲染拆装它的 9 个 window 监听器。

### 7.6b 圆角令牌化

装载中的样式表里此前还有 **54 处**圆角字面量（含 2 处 `999px` 拼写错误，正确值是 `9999px`）。现在 `alpha2.css` / `engineering.css` / `workbench.css` / `quota.css` / `desktop.css` / `styles.css` 中的圆角**全部走 `--lr-radius-*` 令牌**，装载的样式表里不再剩任何 `border-radius: Npx` 字面量。落在刻度外的值（5px / 7px / 10px）就近吸附到最接近的一档（4px / 8px / 12px）。

### 7.7 本轮未做

- **CSS 合并**剩余两项：重复选择器（同一规则在多个文件里各写一遍，后写的覆盖先写的）与字号令牌化（216 处 `font-size` 字面量）。字号会改变版面观感，需要逐条比对视觉并配合原生窗口取证，**本轮没有做**；本轮做的是圆角（见 7.6b）与 `engineering.css` 的命名色 `white` → `var(--lr-text-on-brand)`。装载的样式表里现在没有命名色、没有 hex/rgba 颜色、也没有 px 圆角字面量。
- **1 Hz 时钟驱动的整树重渲染**、`workbenchActivity` 每秒重建映射、`Desktop.tsx` 的派生数组记忆化：这些落在运行时会话层，与 Kody 的模块边界相邻，本轮只在前端层处理，未改 Runtime、Provider 与计费路径。
## 8. 原生 WebKit 取证（本轮新增，解除长期阻塞）

此前原生观感一直标「待验」，原因是本机终端没有「屏幕录制」权限，`screencapture` 产出全黑；而 computer-use 工具在本会话不可用。本轮换了一条**不需要屏幕录制**的路：让 **WebKit 自己**渲染产品前端并给自己拍照。

### 8.1 工具

- `apps/desktop/harness/webkit-snapshot.swift`：用 `WKWebView` 加载页面，等待 harness 自己宣布就绪，量测页面数字，再用 `WKWebView.takeSnapshot` 出 PNG。截图由渲染引擎自己产生，**不经过屏幕录制**。
- `apps/desktop/harness/webkit-matrix.mjs`：起 Vite 服务，按尺寸 × 视图 × 主题 × 边界态跑完整矩阵，产出 `webkit-matrix.json` 与截图；任一状态出现横向溢出、元素越界或 harness 报错即失败退出。

两处必要的工程说明：

- 窗口必须**在屏幕上**：用户看不见的窗口拿不到 `requestAnimationFrame`，而 harness 的启动流程要等两帧。工具在文档起始注入一个**帧信号垫片**（`requestAnimationFrame` → 16ms 定时器），只改变帧的时序，不改变被量测与被拍摄的版面。
- 窗口保持全透明并置于屏幕内，用户看不到任何东西。

### 8.2 矩阵结果（真实 WebKit，Retina 2x）

`WEBKIT_MATRIX states=21 failed=0`

覆盖 **1440×900**（大窗口）、**1040×700**（应用默认窗口）、**900×700**（窄窗口）、**820×560**（应用最小窗口）四个尺寸 × 首页/会话 × 深浅主题，另加四个边界态（状态待确认 / 进程退出 / 运行时断开 / 会话加载中）与一个空会话态。

每个状态都读到：

| 指标 | 结果 |
| --- | --- |
| `devicePixelRatio` | **2**（Liquid Retina，真实高 DPI 渲染） |
| 横向溢出（`scrollWidth > clientWidth`） | **0 / 21** |
| 越界元素（排除可横向滚动容器） | **0 / 21** |
| 页面字体族 | `-apple-system … PingFang SC …` → 中文由系统苹方渲染 |
| 经典滚动条占位 | 0（该状态下无纵向滚动条） |
| harness 启动状态 | `harnessReady=1`，0 报错 |

最小窗口 820×560 下，输入区控件**换行而不挤压**：Agent、模型、思考强度分成两行，发送按钮右对齐；侧栏长标题按省略号截断。

### 8.3 拖拽区与窗口参数（源码事实）

- 原生窗口在 `mac_chat.rs` 创建：标题 `Libravion · Codex`、`inner_size 1040×700`、`min_inner_size 820×560`、`devtools(false)`、原生「窗口」菜单（最小化 / 全屏）。
- 窗口使用**系统标准标题栏**（未设 `title_bar_style`），因此拖拽区由系统标题栏承担；WebKit 矩阵测得 `data-tauri-drag-region` 元素数为 **0**，与该设计一致，网页无需自行交接拖拽区。

### 8.4 仍未覆盖（不隐瞒）

- **打包后的原生窗口外壳**（标题栏、交通灯、窗口阴影、与系统深浅主题的联动、真实拖拽与缩放手感）仍需目标机人工看一眼：给**窗口**拍照需要「屏幕录制」权限，本会话拿不到。本轮证据覆盖的是**同一 WebKit 引擎下的网页内容渲染**（版面、字体、高 DPI、溢出），不是窗口照片。
- **中文输入法的候选框行为**（真实按键输入时的 composition 过程）仍需人工验证；代码层面的 IME 门禁有单元测试覆盖。

## 9. 重复选择器收敛（本轮新增）

### 9.1 问题

同一选择器在多处重复声明：后写的覆盖先写的，先写的那份是**死代码**；互补的声明被拆进两三条规则，则让同一个组件散落在文件里，改一处要记得改另一处。

### 9.2 方法

- 解析全部出厂样式表（清单从 `src/` 目录派生，新增样式表无法绕过），列出「**同一文件 + 同一 at-rule 上下文 + 同一选择器**」的全部重复，并逐条判定胜出规则。
- 合并原则：**只保留胜出值**。互补声明并入同一条规则；被覆盖的属性从较早的规则里删掉；被拆散的组件写回它自己的规则。
- 选择器列表按**顶层逗号**拆分（`:is(...)` 括号内不拆），引号统一，避免 `:root[data-theme="light"]` 与 `:root[data-theme='light']` 被当成两条。
- 两个脚本交叉核对，结论一致（检测逻辑同源，交叉的是统计口径：一个按选择器组计，一个按属性对计）。

### 9.3 结果

| 指标 | 改前 | 改后 |
| --- | --- | --- |
| 同文件重复选择器组 | 104 | 60（全部属性互补） |
| **属性级冲突（同一属性两个值）** | **33** | **0** |

分布（改前）：`styles.css` 29 组、`alpha2.css` 22 组、`localResources.css` 15 组、`projectContext.css` 12 组，其余 9 张表共 26 组。

顺带把 `color-scheme` 从 4 处收敛到令牌层 1 处（`design-tokens.css` 的 `:root` 与 `:root[data-theme='light']`）——主题色系归令牌层所有，与「所有颜色走 `--lr-*`」一致。

### 9.4 验证：计算样式逐项比对

截图比不了悬停与聚焦态，因此加了一个**计算样式探针**：

- `apps/desktop/harness/style-probe.html` + `style-probe.tsx`：静态夹具，带着出厂样式表**按出厂顺序**加载，承载真实类名（会话行、快捷卡片、输入区、本地资源、工程面板、执行可见性、软件更新卡片、旧外壳控件……）。
- `apps/desktop/harness/css-cascade-probe.mjs`：Chromium headless over CDP，读每个探针元素的**全部**计算样式；悬停用**真实指针移动**触发，聚焦用输入框**真实获得焦点**触发（探针自报 `matches(':hover')` / `matches(':focus-within')` 为真才算数）。

结果：**636 个节点 × 深浅 2 主题 × 基础/悬停/聚焦 3 态，差异 0**。`docs/delivery/evidence/meridian-visual/css-cascade-probe-summary.json` 存了每个节点改前改后的 sha256，可独立复核。

其余复验：

| 检查 | 结果 |
| --- | --- |
| 视觉回归（6 张：深浅 × 3 尺寸） | 改前改后**逐字节一致** |
| 窄窗口矩阵 | 0 / 87 失败 |
| 原生 WebKit 矩阵 | 21 / 21，dpr=2，横向溢出 0 |
| 全量测试 | **538 / 538**（新增 3 条契约） |
| `typecheck` / `build` | 通过 |

### 9.5 新增契约（防回归）

`apps/desktop/test/css-cascade-contract.test.mjs`，3 条：

1. 每张出厂样式表都必须被某个模块或样式表引入；五张全局表在 `main.tsx` 与 `harness/main.tsx` 中的**顺序一致**（否则浏览器验收量的是旧版面）。
2. 同一文件、同一 at-rule 上下文下，一个选择器**不得用不同的值声明同一个属性两次**。这条就是本轮 33 处冲突的守门人；同一选择器出现在多条规则里是允许的，只要各条规则拥有不同属性——那正是「基础配方 + 局部微调」的写法。
3. 主题色系 `color-scheme` 只归令牌层所有。

### 9.6 保留的分层（不是重复）

跨文件仍有 **5 组**同名选择器：

- 4 组是**窄屏收容层与工作台层**的同名选择器：`.alpha2 .alpha2-drawer`、`.alpha2 .alpha2-drawer-head`、`.alpha2 .alpha2-side-scroll`、`.alpha2 .alpha2-topbar-right`。`alpha2-narrow-window.css` 文件头已写明它靠**特异性**而不是源码顺序取胜，两层各管各的属性。
- 1 组是 `:root` 的**三层令牌分层**：`design-tokens.css`（原始令牌）、`component-tokens.css`（组件令牌）、`styles.css`（旧别名层）。

5 组的属性**全部互不重叠**，因此保留，不做跨文件搬运。

> 更正：本节初稿写的是「3 组」，且当时用了一个**朴素逗号拆分**的跨文件检测脚本——它会在 `:is(...)` 内部拆开，于是把 `.primary`、`.alpha2-drawer-empty`、`.alpha2-drawer-foot`、`.alpha2-activity-risk` 误报成跨文件同名选择器。改用括号感知拆分后，真实情况是上表的 5 组，且不存在属性重叠。

### 9.7 探针可复现

入库的只有带 sha256 的摘要（`css-cascade-probe-summary.json`）。完整探针 JSON 体积超过 20 MB，不入库，但可以随时复现：

```sh
cd apps/desktop
LIBRAVION_CHECK_BROWSER='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'   node harness/css-cascade-probe.mjs --out <dir> --sizes 1440x900
```

### 9.8 与 Kody 分支

- 远端仍是 `809783f`，`git merge-tree --write-tree` **零冲突**。
- 重叠文件只有 1 个：`apps/desktop/src/projectGit.css`。我改的是 `.project-git .pg-new` 那条重复声明；Kody 改的是新增的 `.pg-recovery` 规则块，行段不交叠。
- ⚠ 合并后 Kody 的 `.project-git .pg-recovery code { font-size: 12px }` 会触发字号刻度契约，请改为 `var(--lr-type-12)`。
## 10. 渲染性能：把会话列表移出时钟路径（本轮新增）

### 10.1 问题

`Desktop.tsx` 保留一个 1 Hz 时钟（`Desktop.tsx:897-902`）：连接中或忙碌时，每秒 `setNowMs(Date.now())` 一次。它有三个消费者——活动面板的已用时（秒级）、账户就绪度与额度窗口（15 分钟 / 分钟级），以及 `useWorkbenchActivity` 的 `observedAt`。最后一个决定**审批是否过期**，属于治理语义。

于是整个外壳每秒重渲染一次，而跨厂商会话列表每次都会被重新算一遍：`codexSessionsToUnified` + `previewSessionsToUnified` + 两次 filter + 分组，复杂度 O(会话数)。工作区越大，每个 tick 越贵。

> 这一项在上一轮被明确列为「本轮未做」（见第 7.7 节），理由是它落在运行时会话层。本轮只动前端层：没有改 Runtime、Provider 与计费路径，也没有改审批语义。

### 10.2 方法

- 探针：`apps/desktop/harness/render-cost-probe.mjs`。它用**仓库自带的 React 渲染器**渲染**真实的 `<Desktop/>`**，IPC 层沿用 `test/providerFixture.mjs` 的连接夹具；测量期间**屏蔽应用自己的 1 秒定时器**，于是「一次重渲染」就是时钟每秒做的事本身。
- 一次重渲染 = 用不变的证据强制更新外壳根节点，取多次更新的**中位数**。
- 改前 / 改后用同一探针、同一夹具、同一会话规模跑；改前的 Desktop 用 `git stash` 临时回退到 `fea000a` 的状态再测。
- 引擎口径：**Node + react-test-renderer**。它不是浏览器，也不是原生 WKWebView——它只证明 React 侧的渲染成本，原生窗口级取证仍待人工（第 6 节）。
- 另有一套**浏览器引擎口径**的探针（`harness/perf-probe.mjs`）：真实外壳 + 真实浏览器引擎，取引擎自己的 scripting / style recalc / layout 指标。它依赖本轮修好的 provider 传输（见第 10.11 节）。

```sh
cd apps/desktop
node harness/render-cost-probe.mjs --out <dir> --sessions 60 --turns 6 --renders 24
```

### 10.3 结果

| 会话数 | 轮次 | 改前一次重渲染 | 改后一次重渲染 | 降幅 |
| --- | --- | --- | --- | --- |
| 60 | 360 | 2.308 ms | 1.235 ms | −46.5% |
| 240 | 1440 | 6.332 ms | 2.190 ms | −65.4% |

同一件事在**浏览器引擎**里的口径（Chromium headless，`harness/perf-probe.mjs`，取引擎自己的 scripting 指标，每组 3 轮取中位数）：

| 负载 | 改前时钟成本 | 改后时钟成本 | 读法 |
| --- | --- | --- | --- |
| 默认 harness（2 会话 / 301 DOM 节点） | 1.833 ms/s | 1.833 ms/s | **落在引擎噪声底以下**，中位数相同，这个负载分辨不出差异 |
| 60 会话（1021 DOM 节点） | 3.834 ms/s | 2.167 ms/s | 每侧 5 轮：改前 3.33–4.00、改后 1.83–2.67，**取值区间不重叠**，**−43.5%** |

两侧是分两次会话测的，机器自身的慢漂移理论上也能贡献一点差值；但这个量级的漂移不会造成区间不重叠，所以差异是真的。默认负载那一行是**如实报告测不出**，不是当作赢面。

时钟确实在跑，不是空转：`?clock=off` 的那一跑会拦掉应用自己的 1 秒定时器并计数，每一轮都拦到 **2** 个。

证据：`docs/delivery/evidence/meridian-visual/render-cost-probe.json`（React 口径）与 `render-cost-engine-probe.json`（引擎口径）。

派生本身的**单次成本没有变**（60 会话 0.039 ms、240 会话 0.136 ms）；变的是**时钟不再调用它**——改前每个 tick 都要付这笔，改后不用了。

> **公开更正（后续轮次）**：这一组数字量的**不是会话页**。当时的探针 fixture 有两处与主机不一致：① 把**所有会话**的轮次都放进了工作区账本，而主机（`src-tauri/src/store.rs`）只上报**当前选中会话**的轮次；② fixture 没有 `sessionDirectory`，`restoreLocation` 从不执行，外壳一直停在**首页**。所以「60 会话 / 360 轮」那两行测的是首页 + 侧栏，**不是长对话**。
>
> 这**不影响**该轮支持的结论（会话列表的派生不再每个 tick 重算；该结论由 `test/session-derivation.test.mjs` 守住），但它当时**不构成**长对话成本的证据。修正口径后的首页对照与会话页测量见第 10.12 节。

### 10.4 改了什么

1. **派生列表记忆化**（新增 `src/sessionDerivation.ts`）：跨厂商会话列表的推导从 `Desktop.tsx` 主体搬进一个纯函数 + `useDerivedSessions`，记忆键是它真正读到的证据（工作区快照、运行时状态、预览快照、分组当天日期）。一个 tick 不再重做 O(会话数) 的推导。
2. **会话行 memo 化**（`src/ProjectSessionTree.tsx`）：会话行抽成 `SessionLeaf = memo(...)`，只依赖它自己那条记录。侧边栏因此不必在每个 tick 上重建整张列表。
3. **稳定身份**（`src/Alpha2App.tsx` / `src/Alpha2Sidebar.tsx` / `src/Desktop.tsx`）：会话选择入口改为 `useCallback`；`Desktop` 侧用「ref 指向当前实现 + 恒定身份」的写法，入口身份稳定而不持有过期闭包；项目标签数组按工作区快照记忆化；分组展开只算一次。

### 10.5 新增契约（防回归）

`apps/desktop/test/session-derivation.test.mjs`（4 条）与 `apps/desktop/test/session-row-memo.test.mjs`（2 条），全部是**引用同一性**与**源码契约**，没有任何 wall-clock 断言：

1. 证据不变时，会话列表保持同一个引用；证据变化时必须重建。
2. 可见 / 已归档拆分正确。
3. 已记录的发送问题仍然压制旧控件。
4. 外壳必须经由记忆化 hook 推导会话列表（源码契约：`Desktop.tsx` 不得再直接调用 `groupUnifiedSessions` / `codexSessionsToUnified` / `previewSessionsToUnified`）。
5. 列表被重建时，会话行保持它已渲染的输出；记录变化时必须重绘；行仍然选中自己的那条记录。
6. 会话行确实是 memo 组件（源码契约）。

> 第 5 条做过反向验证：把 memo 的比较器改成「永远不等」后，该条在 6 ms 内干净失败。断言用 `assert.ok` 而不是 `assert.equal`——对 React props 生成 diff 又慢又难读，实测会把一次失败拖成 86 秒。

### 10.6 保留的部分与理由

- **1 Hz 时钟本身保持不变。** `observedAt` 决定审批是否过期：过期审批必须及时失去可操作性，这是治理语义，不属于渲染性能范畴，本轮不改。
- `useWorkbenchActivity` 每秒重建映射、返回新的 `canStop` / `stillOwnsStop` 闭包身份：属于同一治理面，未改。
- 剩余成本是 React 对顶栏、活动抽屉与诊断区的协调。要彻底消除，需要把活动观测搬进带 context 的子组件，让 tick 不再触及整棵外壳——那是治理相邻的重构，本轮**不擅自做**，作为建议提交给 Kody / Asuka（第 10.7 节）。

### 10.7 与 Kody 分支

- 远端已到 `1f0def6`（此前 `809783f`）。`git merge-tree --write-tree FETCH_HEAD HEAD` **零冲突**。
- 重叠文件 2 个：`apps/desktop/src/Desktop.tsx`（Kody 新增 `workflowDestinations` / `dispatchWorkflow`，读取 `unifiedSessions`；本轮把它改为记忆化派生，取值语义不变，合并无冲突）与 `apps/desktop/src/projectGit.css`（上一轮已记录）。
- Kody 的工作流派发读到的 `unifiedSessions` 现在是记忆化数组，元素内容与顺序不变。

### 10.8 合并结果上跑通测试（独立工作树）

此前只做了 `merge-tree` 的**冲突**检查，从未在合并结果上跑过测试。本轮补上：在两个**独立工作树**里各跑一次（工作树在本仓库之外，`node_modules` 用符号链接指回本仓库，不检出也不改写任何一侧分支）。

| 侧 | 测试 | 通过 | 失败 | typecheck | build |
| --- | --- | --- | --- | --- | --- |
| 本分支单独 | 550 | 550 | 0 | 通过 | 通过 |
| Kody 单独（`1f0def6`） | 541 | 541 | 0 | 通过 | — |
| **合并结果** | **588** | **588** | **0** | 通过 | 通过 |

588 = 本分支的 550 + Kody 在他分支上新增的 38 条。两侧的测试在合并结果上全部通过，没有跳过、删除或削弱任何一条。

合并提交：`fd8935cb5a7a4ecaad8331eabe984dea2a7c4837`（merge tree `8896ee7feb2266714a34d23c704abba850c6e4c1`，冲突 0）。证据：`docs/delivery/evidence/meridian-visual/merge-compatibility.json`。

> 这组数字随本分支推进重取过一次：上一版是基于 `cb516d1`（546 条）测的，本节已是 `f1b4cd1` 的重测结果。

### 10.9 原生 WebKit 矩阵复验

本轮改了 React 的渲染路径，因此**原生 WebKit 矩阵重新跑了一遍**：**21 / 21**，dpr=2，横向溢出 0。证据：`docs/delivery/evidence/meridian-visual/render-cost-webkit-matrix.json`。

> 它验的是同一个 WebKit 引擎下的网页内容层；原生窗口外壳（标题栏、交通灯、阴影、与系统主题联动）仍待人工验收，原因见第 6 节第 1 条。

### 10.10 像素不变

本轮改了 React 的渲染路径，因此重新跑了视觉矩阵与窄窗口矩阵：视觉矩阵 6 张全部无横向溢出、无底栏遮挡、无术语泄漏；窄窗口矩阵 **0 / 87** 失败。

更关键的是**像素**：6 张截图的 sha256 与第 9 节已验证的基线**逐张一致**；把本轮改动的三个组件文件回退到 `fea000a` 的状态再跑一次，**同样 6 张逐字节一致**（`docs/delivery/evidence/meridian-visual/render-cost-visual-matrix.json` 记录了两组比对）。这轮只改了「什么时候重算」，没有改「渲染成什么样」。

> 仓库里另有 `before-*.png` / `after-*.png` 一组，那是更早一轮（版面与底栏改造）的取证，不是第 9 节的 cascade 对比；第 9 节的对比证据是 `cascade-visual-matrix.json`。

### 10.11 浏览器 harness 的 provider 传输（此前缺口，已修）

`harness/stub.js` 只实现了旧版 IPC 命令（`connect` / `send_text` 等），而 `providers/driver.ts` 现在走 `provider_request` / `provider_stream`。结果是浏览器 harness 里的外壳**永远停在未连接态**：1 Hz 时钟根本不启动，任何浏览器口径的性能测量都测不到东西。

修法：把 provider 传输映射到桩已有的旧命令上，做成**可选开关** `?transport=provider`。

- 默认行为**完全不变**，已交付的视觉矩阵取证基线仍然可复现（本轮复跑 6 张截图，sha256 与基线逐张一致）。
- 打开后外壳真的连上、1 Hz 时钟真的启动（`?clock=off` 那一跑每轮拦到 2 个 1 秒定时器），浏览器口径的 A/B 才成立。
- 顺带加了 `?perf=N`：给外壳一条长会话列表，把负载放大到引擎噪声之上。它放大的是 **Codex 一侧**的工作区会话与轮次；预览宿主一侧没有放大。

桩里仍然**没有**实现 agent 授权与账户读取命令（会抛错），这与 Node 连接测试夹具的行为一致；外壳因此显示「未核对授权」，不影响性能测量。

## 10.12 长对话的消息行：`memo` 此前从未命中（本轮新增，含取证口径更正）

### 10.12.1 问题

两件事同时成立，第二个是第一个藏起来的原因。

**（一）消息行的 `memo` 从未命中。** `UnifiedSessionView.tsx` 里的 `Message = memo(...)` 有两个 prop，每次渲染都是新对象：

- `Desktop.tsx` 每次渲染重建整段会话的消息列表（`codexTurnsToMessages((data?.turns ?? []).map(...))` 再加一次数组展开），每条消息都是新对象；
- 能力清单（`codexManifest` / `previewManifest`）每次渲染由 `build*Manifest` 重新构造，同样是新对象。

于是外壳每秒重渲染一次，整段会话的每一行都被重新渲染：每行要重扫一遍答案正文（`conversationText` 的正则扫描），还要重跑一次 Markdown 解析（`Markdown` 虽然按内容记忆化，但传进去的字符串每次都是新对象，`useMemo` 的键随之失效）。

**（二）取证口径失真，长对话的成本此前根本没被测过。** 探针的 fixture 与主机不一致：

- `src-tauri/src/store.rs` 的工作区快照只上报**当前选中会话**的轮次（`WHERE session=?`），而 fixture 把**所有会话**的轮次都放进了账本；
- `src-tauri/src/session_lifecycle.rs` 的快照**总是**带 `sessionDirectory`，外壳靠它（`restoreLocation`）决定打开哪个界面；fixture 没有它，于是 `restoreLocation` 从不执行，外壳一直停在**首页**。

结论：第 10 节那些数字量的是**首页 + 侧栏**，不是会话页。

### 10.12.2 方法

- **先把缺陷证成事实**：`test/message-derivation.test.mjs` 断言「外壳重渲染时，消息行保持已渲染输出」。把三个源文件回退到改动前，这条断言**干净失败**（`AssertionError: the memoized row kept its rendered output`），改动后通过。断言用引用同一性，没有 wall-clock。
- **修好探针口径**：账本只放选中会话的轮次；fixture 报告 `sessionDirectory`；`?view=session` 打开会话页，`?view=home` 保留首页做对照。答案正文长度按真实量级取 2000 字符——真实回答是 KB 级，而每行每次渲染都要重扫正文，短文本会把成本藏起来。
- **同一探针、同一夹具做前后对照**：改前用 `git stash` 临时回退三个源文件再测，机器、夹具、规模完全一致。
- **引擎口径**：`harness/perf-probe.mjs`，Chromium headless，取引擎自己的 scripting / task 指标，每侧 5 轮取中位数；`?clock=off` 那一跑每轮拦到 2 个 1 秒定时器，证明时钟真在跑。

### 10.12.3 结果

会话页（2 个会话，其中 1 个有 40 轮 → 80 条消息，每条回答约 2000 字符）：

| 口径 | 改前 | 改后 | 读法 |
| --- | --- | --- | --- |
| React 侧一次重渲染（中位数，40 次） | 1.797 ms | 1.014 ms | **−43.6%**；改前最小值 1.606 ms 高于改后中位数 1.014 ms，**区间不重叠** |
| React 侧消息行保留数 | **0 / 80** | **80 / 80** | 改前整段会话每个 tick 全部重绘；改后一行都不重绘 |
| 浏览器引擎侧时钟成本（scripting 中位数） | 3.000 ms/s | 2.666 ms/s | −11.1%，**取值区间重叠**，只作方向性证据，不当赢面 |
| 浏览器引擎侧时钟成本（task 中位数） | 3.833 ms/s | 2.833 ms/s | 每侧各有一个离群轮次，读法同上 |

首页（60 个会话，修正后的 fixture）：

| 口径 | 改前 | 改后 | 读法 |
| --- | --- | --- | --- |
| React 侧一次重渲染（中位数，两次） | 0.919 / 0.936 ms | 0.966 / 0.985 ms | **中性**。首页不渲染会话，本轮改动在那里没有收益；差异在重复测量的散布之内 |
| 同上，账本里放 40 轮（真实长度） | 0.998 ms | 0.991 ms | **中性**，无回归 |

每 tick 仍要付「消息派生 + 对账」的成本（这是不再重绘会话的代价）。它被记在改后那一侧的数字里，没有被藏起来。

另用另一种办法复现了一次同一结论：把三个组件文件 `git checkout` 到本轮之前的 `f85dd81` 再测（不依赖未提交的工作树），会话页 1.792 ms → 1.046 ms，消息行 0/80 → 80/80；改前的最小值 1.553 ms 仍高于改后的中位数 1.046 ms。

证据：`docs/delivery/evidence/meridian-visual/render-cost-session-probe.json`。

### 10.12.4 改了什么

1. **消息列表按内容对账**（新增 `src/messageDerivation.ts`）：
   - `reconcileMessages(next, previous)` 是纯函数：内容没变的消息**复用旧对象**，变了的那条换新对象，**它的邻居不受影响**；上下文用量按值比较（`{used, size}`），不按引用。
   - `useStableMessages(derive)` 每次渲染都派生（成本很低），但结果与**上一次已提交**的列表对账；没变就返回同一个数组。已提交列表在提交后（`useLayoutEffect`）才写回，被丢弃的渲染不会污染它。
   - `codexConversationMessages(turns, pending)` 是纯派生：Codex 轮次账本 + 尚未确认的那次发送。
2. **徽标拆成展示件与清单**（`src/AgentPicker.tsx`）：`AgentBadgeMark` 只吃 `agentId` / `badgeCode` / `blocked` / `size`，`AgentBadge` 委托给它。**渲染出的 DOM 完全不变**（首页视觉矩阵 6 张逐字节一致即为证），但消息行不再依赖每次重建的清单对象。
3. **消息行改吃稳定的徽标描述**（`src/UnifiedSessionView.tsx`）：`Message` 的 prop 从 `manifest` 换成 `badge`（`agentId` / `badgeCode` / `displayName` / `blocked`），由 `useMemo` 以清单里**它真正用到的那四个字段**为键派生。清单被门禁改成 `blocked_by_gate` 时，徽标照样重绘。
4. **接线**（`src/Desktop.tsx`）：Codex 侧与预览侧的消息列表都走 `useStableMessages`。预览侧尤其需要：预览快照每 3 秒会被换成一个新对象，靠引用比较会一直失效，靠内容对账才不会。

### 10.12.5 新增契约（防回归）

`test/message-derivation.test.mjs`（7 条）：

- 外壳重渲染时消息行保持已渲染输出（**在改动前的代码上会失败**）；
- 消息正文变了必须重绘；
- Agent 被门禁阻断时徽标必须重绘并显示阻断态；
- 对账后列表身份不变、内容变的那条换新对象、未变的邻居保持身份；
- 上下文用量按值比较；
- 轮次账本没变时会话列表身份不变；
- 源码契约：外壳走 `useStableMessages`，不再内联重建消息列表。

没有 wall-clock 断言，测试只断言引用同一性与行为。

### 10.12.6 视觉与原生复验

- **首页视觉矩阵**：6 张截图与第 9 节已验证的基线**逐字节一致**（sha256）——本轮只改「什么时候重算」，没改「渲染成什么样」。
- **会话页视觉矩阵**（本轮新增，之前没有）：6 张截图覆盖 1440×900 / 1280×800 / 900×700 的深浅两色，**无横向溢出、无底栏遮挡、无工程术语泄漏、0 条控制台错误**。取证在 `docs/delivery/evidence/meridian-visual/session-visual-matrix.json` 与 `*-session.png`。
- **长对话的会话页矩阵**（同为本轮新增）：`?view=session&turns=40` → 41 轮 / 82 条消息，6 张截图同样无横向溢出、无术语泄漏、0 控制台错误。取证在 `session-long-visual-matrix.json` 与 `*-long-session.png`。
- 两组会话页截图里**发送控件是关闭的**：dev harness 没有 agent 授权可读，所以外壳按门禁拒绝发送。会话本身是真实的，取证只覆盖渲染层。
- **原生 WebKit 矩阵**：21 / 21，dpr=2，横向溢出 0。
- **窄窗口矩阵**：0 / 87 失败。
- **测试**：557 / 557。

### 10.12.7 与 Kody 分支

重叠文件仍是两个：`apps/desktop/src/Desktop.tsx`（Kody 新增的 `workflowDestinations` / `dispatchWorkflow`，读取 `unifiedSessions`，语义未变）与 `apps/desktop/src/projectGit.css`（Kody 的 `.project-git .pg-recovery code { font-size: 12px }` 合并后会触发字号刻度契约，**需要改成 `var(--lr-type-12)`**，已在 PR 与 Issue 点名）。

合并验证（独立工作树，两侧分支均未检出或改写）：本分支单独 557 / 557，Kody 单独 541 / 541，**合并 595 / 595**，typecheck 与 build 通过。合并提交 `bc44a4dd04e6f97d70fd558db9265d41acc000e7`（merge tree `668325b69ebe5b61e2708734a2c7dc34da5014ee`，冲突 0）。该次合并校验在 `0048772`（加入长对话矩阵的那一次提交）上跑过；其后的一次提交**只改本文件与证据 JSON**，不碰任何代码。证据：`docs/delivery/evidence/meridian-visual/merge-compatibility.json`。

## 10.13 键盘到不了滚动面板（跨引擎取证；结论按实测更正）

### 10.13.1 问题

外壳里有三个各自滚动的面板：会话记录（`.alpha2-stream`）、侧栏的会话与项目列表（`.alpha2-side-scroll`）、活动抽屉的记录（`.alpha2-drawer-body`）。

它们**都拿不到焦点**：没有 `tabindex`、没有 role、没有名称。样式表里其实**已经**为这三个选择器写好了焦点环规则（`alpha2-narrow-window.css`：「A scroll container that takes focus fills its pane edge to edge, so its focus ring is drawn inside where the pane cannot clip it.」）——但那几条规则**永远不会生效**，因为元素根本拿不到焦点。

### 10.13.2 引擎规则（实测，不是推断）

「滚动容器能不能进入 Tab 顺序」是**引擎决定**。本节写的是量到的事实：

- **WebKit**（macOS 版实际使用的引擎）：本外壳的三个面板改前**根本拿不到焦点**，因此也不在 Tab 顺序里。原生矩阵 21 个状态实测：三个面板 `tabIndex: -1`、`takesFocus: false`。WebKit 自己有没有「无可聚焦后代就自动进 Tab 顺序」这条默认规则，本轮**没有**单独测量（合成页探针只做了 Chromium 那一侧），所以这里只写量到的事实，不替引擎下结论。
- **Chromium**：滚动容器**只有在没有可聚焦后代时**才进入 Tab 顺序。合成页探针（`harness/session-keyboard-check.mjs --rule`）实测：没有可聚焦后代的 `plain` / `container` / `flexchild` / `inner-scroller` 都在顺序里；有一个可聚焦后代的 `withbutton` 不在；外层 `nested` 因为内层滚动容器自己可聚焦，也不在。

**本外壳的三个面板一直都有可聚焦后代**，所以 Chromium 的默认规则**从未**救过它们：

| 面板 | 可聚焦后代 | 是什么 |
| --- | --- | --- |
| 会话记录 | 1（有代码块时 2） | 「执行过程」折叠（`summary.execution-visibility__heading`，原生可聚焦）；代码块自带复制按钮 |
| 会话与项目列表 | 14 | 会话行、项目行与折叠按钮 |
| 活动记录 | 10 | 抽屉里的控件 |

> **公开更正**：本节上一版写的是「Chromium 在没有可聚焦子元素时会把面板放进 Tab 顺序，所以面板的键盘可达性**随内容变化**」。实测结论不同：会话面板**始终**有可聚焦后代（那句折叠标题），因此改前在 Chromium 里它**从来没有**进入过 Tab 顺序。「随内容变化」是引擎规则本身的性质，**不适用于本外壳**。原生引擎的结论不变（改前 `takesFocus: false`）。

### 10.13.3 改法

三个面板自己带上焦点与名称，不依赖任何引擎默认：

| 面板 | role | 名称 |
| --- | --- | --- |
| 会话记录 | `region` | 会话记录 |
| 会话与项目列表 | `group` | 会话与项目列表 |
| 活动记录 | `group` | 活动记录 |

会话面板**不是** live region，也不是 `role="log"`：答案正文仍然不会被朗读，回合变化依旧由既有的 `role="status"` 区域播报。

另外，**会话面板**自己处理方向键（`UnifiedSessionView.tsx` 的 `scrollPaneWithKeyboard`）。原因是两个引擎的默认行为**不一致**：只补 `tabindex` 的中间状态实测下来，Chromium 按 5 次方向键滚动 167 px（约 33 px/次），WebKit 只挪约 13 px，而且**从面板顶部出发时 WebKit 一次都不动**（0 → 0）。只补 `tabindex` 的话，同一个界面在两个引擎里的滚动手感不一样，在 WebKit 上基本等于滚不动。所以会话面板把 ArrowUp / ArrowDown / PageUp / PageDown / Home / End 变成固定步长（120 px，Shift 为一屏），并 `preventDefault()` 掉引擎默认；来自面板内部控件的按键不劫持。

侧栏与活动抽屉**不接管方向键**：它们里面的内容本身就是会话行、项目行与控件按钮，Tab 走过去就能用键盘滚动，引擎默认足够。会话面板是唯一需要自己滚的——它装的是长文本答案，按钮在正文之外。

### 10.13.4 取证

**Chromium**（`harness/session-keyboard-check.mjs`，真实外壳 + 离屏夹具，Tab 走查到焦点转回起点为止）：

| 页面 | 改前 | 改后 |
| --- | --- | --- |
| 真实外壳 `/harness/index.html?view=session&turns=40` | 40 个停靠点，**两个面板都不在** | 42 个停靠点，新增的正是 `.alpha2-side-scroll` 与 `.alpha2-stream`，其余停靠点顺序完全一致 |
| 离屏夹具 `/harness/narrow-window.html?view=session&drawer=open`（会话里有代码块） | 154 个停靠点，**三个面板一个都不在** | 157 个停靠点，三个面板都在 |

聚焦会话面板后按 5 次 ArrowDown：`scrollTop` 0 → 600（面板自己的固定步长，两个页面都是）。只补 `tabindex`、不接管按键的中间状态下，同一个探针在 Chromium 上量到 0 → 167（引擎默认，约 33 px/次），这一档也一并归档在 `session-keyboard-chromium.json` 的 `shell-tabindex-only`。

**原生 WKWebView**（`harness/webkit-keyboard.swift`，向 WKWebView 送真实按键，页面记录自己收到的 `event.key`）：

| 项目 | 只补 `tabindex`（引擎默认，中间状态） | 面板自己处理（改后） |
| --- | --- | --- |
| Tab 走查 | 面板拿不到焦点，走不到 | 停靠点：`summary.execution-visibility__heading` → `textarea.alpha2-composer-input` → `body` → **`.alpha2-side-scroll`** → `select` → **`.alpha2-stream`** → 回到起点 |
| ArrowDown ×5 | 400 → 467（每次约 13 px，滚动带动画，采样有噪声） | **400 → 520 → 640 → 760 → 880 → 1000**（每次固定 120 px） |
| ArrowUp ×5 | 400 → 333（同样零碎） | **400 → 280 → 160 → 40 → 0 → 0**（每次固定 120 px，到底为 0） |
| End | 400 → 31932（引擎行为） | 400 → 31932（面板行为，结果相同） |
| 空格 | 400 → 2775（引擎行为，约 490 px/次） | 同上（面板不接管空格） |

原生矩阵里 `webkit-snapshot.swift` 另测了面板属性与可聚焦性（21 个状态）：改前 `tabIndex: -1` / `role: null` / `label: null` / `takesFocus: false`，改后 `tabIndex: 0` / 有 role 与名称 / `takesFocus: true`。

**像素不变**：视觉矩阵会话页 6/6、长对话 6/6，本轮重新采集后与已发布基线**逐字节一致（12/12）**；原生 21 张截图同样逐字节一致。焦点探针测完立刻 `blur()` 还原焦点（body 接不住焦点，不还原截图里会出现焦点环），这一点同样用逐字节比对确认过。

### 10.13.5 新增契约

`test/scroll-pane-keyboard.test.mjs`（6 条）：三个面板都带 `tabIndex=0`、role 与名称；会话面板**不是** live region、也不是 `log`；样式表里三个面板的焦点环规则存在；**会话面板用方向键滚动自己**（行为断言：ArrowDown / ArrowUp / PageDown / End / Home 的位移、`preventDefault()` 被调用、来自子控件的按键不被劫持）。

**在改动前的代码上实测：6 条里恰好 4 条失败**（三个面板的 `tabIndex` / role / 名称，以及键盘滚动那条）；另 2 条（会话面板不是 live region、三个面板的焦点环样式）本来就通过。

### 10.13.6 复验

（本节记录的是上一轮（`1f0c7d8`）的复验结果：563 条测试、合并 601 / 601。本轮之后的最新数字见第 10.14.6 节。）

- `npm run typecheck` 通过 · `npm run build` 通过 · `npm test` **563 / 563**
- 视觉矩阵会话页 6/6、长对话 6/6，**与基线逐字节一致（12/12）**；原生 WebKit 矩阵 **21 / 21**，21 张截图逐字节一致
- 窄窗口矩阵 **0 / 87** 失败（本轮在当前代码上重跑，87 个状态、0 失败）：焦点走查的 `focus.reachable` / `focus.ringVisible` / `focus.ringNotClipped` / `focus.regionsCovered` 各 **15 / 15** 通过
- 与 Kody 分支合并 **601 / 601**（合并提交 `c000838ad886448f1f82124dfe494d305c45e090`，merge tree `41831f4549d5c1422be07ad7f6919545ca12b509`，冲突 0；在 `1f0c7d8` 上复跑）。详见 `docs/delivery/evidence/meridian-visual/merge-compatibility.json`。

证据：`docs/delivery/evidence/meridian-visual/scroll-pane-keyboard.json`、`session-keyboard-chromium.json`、`session-keyboard-webkit.json`、`native-keyboard-panes.json`。

## 10.14 阅读面：代码块与表格的键盘可达（本轮新增）

### 10.14.1 问题

一条回答里的**代码块**（`pre.lr-md-pre`）和**表格**（`div.lr-md-tablewrap`）都是横向滚动的面。样式表里其实**已经**给代码块写好了焦点环，注释写着「The scrollable code area is keyboard reachable」——但那个元素**拿不到焦点**：没有 `tabindex`、没有 role、没有名称。

原生 WKWebView 实测：溢出的代码块**根本不在 Tab 顺序里**（改前的停靠点只有侧栏、主题下拉、会话记录、执行过程折叠、输入框和 body），左右方向键也**完全不动**它。Chromium 里它靠引擎默认进了 Tab 顺序（滚动容器没有可聚焦后代时引擎会自己放进去），但**没有名字**，而且能不能进 Tab 顺序**取决于内容**——代码块一旦放得下，它就从 Tab 顺序里消失。

也就是说：**macOS 版里，长代码行的后半段用键盘读不到。**

### 10.14.2 审计：外壳里每个滚动容器的键盘可达

新增 `harness/scroll-container-audit.mjs`：把外壳里每个被引擎当成滚动容器的元素标上号，然后真按 Tab 走查，把停靠点和这些元素对上。判据是：**Tab 能停在它上面，或者它里面有可聚焦的孩子**（用户能 Tab 进去，引擎就会带着它滚）。

审计覆盖 **5 个状态**（真实外壳的首页、会话、带溢出代码块的会话，离屏夹具的会话与项目），跑在**浏览器引擎**里，每个状态 3–9 个滚动容器。

（审计后来扩到 **14 个状态**，并给每个状态加了「必须真的挂载」的门禁，见 §10.15.3。本节下面这句结论**只覆盖当时的 5 个状态、浏览器引擎**。）

**结论（限定在这 5 个状态、浏览器引擎）**：除代码块外，外壳里没有到不了的滚动面。

两条限定必须说清楚：

- **原生引擎没有跑这个审计**。WebKit 的缺口是**原生探针**（`webkit-keyboard.swift`）发现的，不是审计发现的——审计本身只覆盖浏览器引擎。
- 判据里的「有可聚焦的孩子」在原生引擎**也成立**：实测在原生 WKWebView 里把焦点放进侧栏的一个会话行，方向键照样带得动侧栏（scrollTop 400 → 426 → 440 → 466，引擎默认约 13 px/次）。所以「能 Tab 进去就能滚」这条在两个引擎里都成立。

### 10.14.3 改法

- 新增 `src/useOverflowFocus.ts`：`overflowsHorizontally`（判定规则，留 1px 容差）、`useOverflowFocus`（用 ResizeObserver 跟着内容长变，内容节点被替换时改观察新的那个）、`scrollSurfaceProps`（焦点契约）。
- 代码块与表格容器**只在溢出时**带上焦点、角色 `group` 与名称（代码块叫「代码块（语言）」，表格叫「表格」）。放得下的时候**不**增加停靠点——不做事的停靠点是噪音。
- `markdown.css` 给两个面都画上焦点环，画在自己的内缘，裁切藏不住。

### 10.14.4 取证

| 项目 | 改前 | 改后 |
| --- | --- | --- |
| 原生 Tab 走查 | 停靠点里**没有**代码块 | 停在 `pre.lr-md-pre`（紧接会话记录之后） |
| 原生 ArrowRight ×5 | scrollLeft 0 → 0 | **0 → 27 → 40**（到头） |
| 原生 ArrowLeft ×5 | scrollLeft 0 → 0 | **40 → 13 → 0 → 0**（回到头） |
| 原生名称与角色 | 无 | 名称「代码块（ts）」，角色 `group` |
| Chromium | 靠引擎默认进 Tab 顺序，且无名称 | 同样的名称与角色，不再依赖引擎默认 |

**表格这一档**：现在的阅读面规则（单元格 `pre-wrap` + 阅读面 `overflow-wrap: anywhere`）让表格**永远放得下**，所以它今天还不是滚动容器。契约仍然留着：把表格强制拉宽到 2400 px 之后，**浏览器引擎实测**表格容器立刻拿到焦点与名称（`表格`），方向键也能横向滚动（`scrollLeft` 0 → 600）。**原生引擎这一档没测到**：测量期间夹具里的表格节点被重建，强制宽度跟不上，探针无法稳定地把表格保持在溢出状态——这一档**待验**，等表格真的会溢出（或阅读面规则改成不换行）再补。

**焦点环实拍**：把溢出的代码块聚焦后截图（`--shot`），焦点环是画在代码块内缘的 2px 描边，没有被 `.lr-md-codeblock` 的 `overflow: hidden` 裁掉，截图见证据目录。

### 10.14.5 新增契约

`test/markdown-scroll-surface.test.mjs`（5 条）：溢出判定规则（1px 容差）；溢出时带焦点、角色与名称；放得下时不增加停靠点；代码块与表格都接上这份契约；两个面的焦点环都画。

**在改动前的代码上，这个文件直接跑不起来**——它 import 的模块那时还不存在。

### 10.14.6 复验

- `npm run typecheck` 通过 · `npm run build` 通过 · `npm test` **568 / 568**
- 像素不变：浏览器会话页与长对话矩阵 **12 / 12** 逐字节一致；原生 21 张截图逐字节一致；窄窗口矩阵 **0 / 87** 失败
- 与 Kody 分支合并 **606 / 606**（合并提交 `6f07c928b040bb1b22a3f18fb299b818c152ecfd`，merge tree `5435103e6e21a09993d602ab4c412bfab2a2742c`，冲突 0；在 `79f650c` 上复跑）

证据：`docs/delivery/evidence/meridian-visual/scroll-surface-keyboard.json`、`session-keyboard-webkit.json`、`session-keyboard-chromium.json`。

## 10.15 工作台页、额度对话框与工程面板：原生引擎里键盘到不了的三个滚动面（本轮新增）

### 10.15.1 问题

上一轮（§10.14）的滚动面审计只覆盖 **5 个状态**，而且**只跑浏览器引擎**。本轮把审计扩到 **14 个状态**，给每个状态加了「必须真的挂载」的门禁，并在原生 WKWebView 里实测这些面。

原生引擎里实测出三个滚动面键盘到不了：

1. **工作区页 `main.alpha2-content`**——它承载账户面板、诊断面板、软件更新、本机资源、主账户这些页。**原生**实测：账户页内容 2021 px、诊断页 5523 px，而视口是 **798 px**（原生窗口高度），**折叠以下用键盘读不到**。账户页的原生 Tab 停靠点只有 `side-scroll → select → body → side-scroll`，工作区页**一次都没停过**。
2. **额度对话框的正文 `.quota-body`**——原生 Tab 走查里整个浮层只有两个停靠点：body 和 dialog 本身，额度列表一行都到不了。它改前**根本不溢出**（scrollHeight 566 = clientHeight 566），所以连「滚」都谈不上。
3. **工程工作台的任务日志 `.eng-scroll`**——原生探针里它是一个滚动面，但那时**没有任何焦点契约**（没有 tabindex、没有名称）。

原因不是「忘了写 tabindex」，而是下面这条平台规则。

### 10.15.2 原生引擎的 Tab 规则（合成页实测，不是推断）

在 WKWebView 里用合成页量（`harness/webkit-keyboard.swift --rule true`）——页面上的元素只有「是什么」和「有没有 tabindex」两处不同：

| 元素 | 原生 WKWebView |
| --- | --- |
| `button`（无 tabindex） | **不在顺序里** |
| `a`（无 tabindex） | **不在顺序里** |
| `div`（无 tabindex） | 不在顺序里 |
| `button[tabindex="0"]` | **在顺序里** |
| `a[tabindex="0"]` | **在顺序里** |
| `div[tabindex="0"]` | **在顺序里** |
| `input` / `select` / `summary` | **在顺序里** |

实测停靠点：`button.r-button-tabindex → a.r-link-tabindex → input.r-input → select.r-select → summary.r-summary → div.r-div-tabindex → body`。

在应用里的五个面（会话、账户页、诊断页、额度对话框、会话搜索）上走查，停靠点同样只有表单控件和带 `tabindex` 的元素，**按钮一次都没出现过**；会话搜索浮层的「关闭搜索」按钮也一样到不了（Chromium 里可以）。上轮归档的原生走查其实已经写着这件事，只是当时没有连起来看。

两点必须说清楚：

- **带 tabindex 的按钮是能进 Tab 顺序的**（实测）。所以「网页层改不了」这句话**不成立**——给每个按钮加 `tabindex` 确实能把它们带进顺序。但那会把整个外壳的焦点模型改成「几百个停靠点」，**这一条本轮已被实测推翻，见 §10.17**：在应用实际使用的引擎里，会话页 162 个停靠点里 156 个是按钮，改前原生引擎一个按钮都到不了——那是缺陷，不是偏好。本轮把它改掉了。
- 这条规则本身是 macOS 的**平台行为**（系统「全键盘访问 / Keyboard Navigation」关闭时的 WKWebView 行为）。本机 SDK 的 WebKit 头文件没有公开接口能改变它。

### 10.15.3 审计扩到 14 个状态（浏览器引擎）

`harness/scroll-container-audit.mjs` 的改动：

- **挂载门禁**：每个状态声明自己要量的面（`expect`）和打开它的方式（`prepare`，用的都是外壳自己已经在监听的事件）。面没挂载就记 `mounted: false`，不算「通过」——审计报告的是走查过的面，不是走过场的面。
- **作用域**：模态浮层（搜索、额度）会把 Tab 关在自己里面，所以这些状态只清点浮层内部的滚动面。
- **判定收紧**：「有可聚焦后代」只数**可见、未 inert、未 disabled** 的后代（原来连隐藏节点都算）。
- **三种机制**分开记：`tab-stop`（Tab 停在它身上）、`focusable-children`（里面有能 Tab 进去的孩子）、`aria-controller`（由一个可聚焦的控制器通过 `aria-controls` 驱动，例如 combobox）。

新增的状态：本地资源库、主账户、开发者诊断、软件更新、Agent 与账户、会话搜索、额度中心、**原生工程工作台**、全局活动抽屉。合计 **14 个状态，全部挂载，0 个到不了的滚动面**。

但必须记下来：**这个审计在浏览器引擎里并没有报出本轮这几个缺陷**——在 Chromium 里这几个面都有可聚焦后代，判据「有可聚焦后代」成立，所以审计认为它们可达。**缺陷是原生探针发现的**，不是审计发现的。审计覆盖 14 个状态，缺陷来自另一个工具，两者都要说。

### 10.15.4 改法

- `src/useOverflowFocus.ts` 增加 `overflowsVertically`（同样的 1px 容差）、`pageScrollProps`（滚动时 `tabIndex=0`，不滚动时保持原来的 `-1`，名称一直给）和 `useVerticalOverflow`（用 ResizeObserver 跟着内容长变，用 MutationObserver 跟上后到的子节点）。
- **工作区页**：`main.alpha2-content` 在**真的滚动时**才变成 Tab 停靠点，名称「工作区内容」。会话页里它不滚动，所以**不增加停靠点**（实测停靠点仍是 42 个，与上轮一致）。
- **额度正文**：`.quota-body` 拿到 `role="region"` 与名称「额度明细」，溢出时 `tabIndex=0`。
- **工程面板的任务日志**：`.eng-scroll` 接上同一份契约，名称「工程工作台记录」。
- 三个面都补上画在内缘的焦点环（外缘会被面板裁掉）。
- 工程面板那两个新 hook 放在**提前 return 之前**：放在之后会「Rendered more hooks than during the previous render」，实测被 7 条既有测试当场抓住。

### 10.15.5 取证

| 项目 | 改前 | 改后 |
| --- | --- | --- |
| 原生·账户页 Tab 走查 | `side-scroll → select → body → side-scroll` | `side-scroll → select → **工作区内容** → body → side-scroll` |
| 原生·诊断页 Tab 走查 | `select → summary×7 → body → side-scroll → select` | `side-scroll → select → **工作区内容** → select → summary×7 → body → side-scroll` |
| 原生·额度对话框 Tab 走查 | `body → dialog → body` | `dialog → **额度明细** → body → dialog` |
| 原生·工作区页的方向键 | 焦点**进不去**（探针用脚本聚焦后是滚得动的：账户页 2021 px / 798 px，诊断页 5523 px / 798 px） | Tab 进得去，方向键照样滚得动（`arrowMoved: true`） |
| 原生·额度正文的滚动 | 根本不溢出（566 px = 566 px），谈不上滚 | 压到 120 px 强制溢出后：Tab 进得去，方向键滚得动 |
| 浏览器·账户页 / 额度 | 靠「有可聚焦后代」判为可达 | 都是**带名字的停靠点**（工作区内容 / 额度明细） |
| 会话页停靠点 | 42 | **42**（工作区页在会话里不滚动，不加停靠点） |

额度正文在夹具里不溢出（只有少数几个 Agent），所以它的契约是**把正文压到 120 px 强制溢出**之后量的：原生停靠点 `dialog → 额度明细 → body → dialog`，浏览器停靠点 `quota-body`（名称「额度明细」），方向键都滚得动。

工程面板的任务日志在夹具里**也不溢出**（620 px 的内容放在 620 px 的盒子里），所以它这条契约同样没有被触发——面板里那 1 个可聚焦后代让审计判它可达。**这一档的溢出行为待验**：等工程任务真的长起来再补。

### 10.15.6 会话搜索浮层：滚动由 combobox 带动（两引擎同一个数）

搜索结果列表是 `role="listbox"`，由输入框的 `aria-activedescendant` 驱动——它**不应该**进 Tab 顺序，滚动靠输入框的方向键。

实测（60 条会话，列表 2283 px / 视口 360 px）：

| | 浏览器 | 原生 |
| --- | --- | --- |
| ArrowDown ×12 | scrollTop 0 → 39 → 97 → 154 → 211 → 268 → 325 → **382** | 同左，**382** |
| ArrowUp ×12 | 325 → 285 → 228 → 171 → 114 → 57 → **0** | 同左，**0** |
| 列表在 Tab 顺序里 | **在**（引擎默认：没有可聚焦后代的滚动容器会自己进顺序） | **不在** |

前 5 次 ArrowDown 停在 0 不动，是因为前几行还在 360 px 的视口里（`scrollIntoView` 用的是 `block: 'nearest'`），第 6 次起列表才开始滚。ArrowUp 的第一下先把列表拉回当前高亮行（325），之后逐行回到顶（0）。两个引擎**每个读数都相同**，说明这条路径在原生里也是好的。

### 10.15.7 新增契约

`test/scroll-surface-workspace.test.mjs`（**7 条**）：溢出判定规则（1px 容差）；滚动时带焦点与名称；不滚动时保持原来的焦点目标；工作区页接上这份契约；额度正文接上这份契约并是独立区域；工程面板的任务日志接上这份契约；三个面的焦点环都画在内缘。

**改动前的代码上，这 7 条全部失败**（实测 7 / 7 失败，改后 7 / 7 通过）。

### 10.15.8 复验

- `npm run typecheck` 通过 · `npm run build` 通过 · `npm test` **575 / 575**（上轮 568，本轮 +7）
- 像素不变：浏览器会话页与长对话矩阵 **12 / 12** 逐字节一致；原生 21 张截图逐字节一致；窄窗口矩阵 **0 / 87** 失败
- 会话页停靠点 **42**，与上轮一致（工作区页在会话里不滚动）
- **原生探针的默认路径没有变**：本轮重排了探针的 Tab 走查（走查前可释放焦点），重跑后与归档证据 `session-keyboard-webkit.json` 的 `conversation-engine-default` 停靠点**逐项相同**
- 与 Kody 分支合并见 §10.15.9

### 10.15.9 与 Kody 分支

Kody 的远端仍是 `1f0def67a4bcb18a814612e4665c9c057e0e041d`（本轮没有新提交）。**合并验证**：merge tree `85bd43f51ede57cdd7698efa06fb560e1aeab140`，测试用合并提交 `e7b48aabe4b15e4dcc25fe3033e6d70cb2940a54`，冲突 0，独立工作树里 `npm test` **613 / 613**、typecheck 与 build 均通过（在 `1cfdb59` 上验证，其后只改文档与证据）。

本轮改动的文件与他的重叠面仍是 0：上轮点名的是 `Desktop.tsx` 与 `projectGit.css`，本轮改的是 `Alpha2App.tsx`、`QuotaCenter.tsx`、`EngineeringWorkbench.tsx`、`useOverflowFocus.ts`、`alpha2.css`、`quota.css`、`engineering.css`，其中样式表与他的那一轮没有交集。

证据：`docs/delivery/evidence/meridian-visual/scroll-surface-workspace.json`。

## 10.16 原生滚动面审计：把「原生没跑全量」这个缺口补上（本轮新增）

### 10.16.1 问题

上一轮（§10.15）把滚动面审计扩到 14 个状态，但**只跑浏览器引擎**。原生引擎的缺口至今是**逐面偶然发现**的——上一轮那三个面就是这样一个一个找到的。这轮把原生那一半补上，让两个引擎在同一套判据下对照。

### 10.16.2 原生审计（新增两个工具）

- `harness/webkit-keyboard.swift --audit true`：枚举页面里每个被引擎当成滚动容器的元素、标上号，然后真按 Tab 走查，把停靠点与这些元素对上。
- `harness/native-scroll-audit.mjs`：起 vite、必要时编译探针、跑完 14 个状态、合并成一份 JSON。

**判据也改了**。上一轮的「有可聚焦后代」是 DOM 算的，但原生引擎**根本不让 Tab 进按钮**（§10.15.2 实测），所以那一条在原生里是假的保证。原生审计改成按**引擎实测的停靠点**判定：

| 机制 | 含义 |
| --- | --- |
| `tab-stop` | Tab 停在它身上 |
| `tab-stop-child` | Tab 停在它里面的某个东西上（用户能 Tab 进去） |
| `aria-controller` | 由可聚焦的控制器经 `aria-controls` 驱动 |
| `none` | 以上都不是 → **到不了** |

浏览器审计（`harness/scroll-container-audit.mjs`）也同步改成同一套判据，两个引擎现在可以逐面对照。

### 10.16.3 测出的缺陷

原生审计**第一轮**就测出 1 个到不了的滚动面：**工程面板的任务日志 `.eng-scroll`**（状态 `shell-engineering`）。

根因不是「忘了写 tabindex」，而是**内容溢出了**：原生引擎的字体度量与浏览器不同，Tier 1A 准入提示卡所在的 flex 行**不收缩**，长文本保持最大行宽，把整行顶出面板：

| 元素 | 改前（原生实测） |
| --- | --- |
| `div.alpha2-card-row` | 宽 422，内容宽 476 |
| `div.eng-scroll` | 宽 488，内容宽 509，`tabIndex=-1` |

面板本身是 `overflow: auto`，但当时的契约只看**纵向**溢出，于是它连焦点都没有——**横向溢出的内容用键盘读不到**。

### 10.16.4 改法

- `.alpha2-card-row > * { min-width: 0 }`，并给卡片行里的 `strong` / `small` / `p` 加 `overflow-wrap: anywhere`：卡片行能收缩，长文本能断行。
- Tier 1A 横幅的行内样式补 `minWidth: 0` 与 `overflowWrap: 'anywhere'`（摘要值、路径都可能很长）。
- 滚动面契约升级为**两个轴都算**（`overflowsEitherWay` / `useScrollSurface`）：审计的「可滚动」判据含两个轴，契约也必须含，否则两者会各说各话。
- 改后：工程面板的 `.eng-scroll` **不再溢出**——原生审计里该状态的可滚动面从 **2 个降到 1 个**。内容放得下了，就不必再给它一个滚动面。

### 10.16.5 取证

| 项目 | 改前 | 改后 |
| --- | --- | --- |
| 原生滚动面审计 | **没有这个工具** | **14 / 14 挂载，0 个到不了的滚动面** |
| 原生审计第一轮 | —— | **1 个到不了**（`.eng-scroll`） |
| `.alpha2-card-row`（原生） | 宽 422，内容宽 476 | 内容不再超出 |
| `.eng-scroll`（原生） | 宽 488，内容宽 509，`tabIndex=-1` | 不再溢出，`tabIndex=-1`（不需要） |
| 浏览器滚动面审计 | 14 / 14，0 个到不了 | 14 / 14，0 个到不了（判据换成同一套） |
| 契约 | 6 条 | **9 条**（改前 **3 / 9 失败**，改后 9 / 9 通过） |

改前失败的 3 条：两轴判定、工作区页接入新契约、卡片行可收缩。

### 10.16.6 复验

- `npm run typecheck` 通过 · `npm run build` 通过 · `npm test` **577 / 577**（上一轮 575，本轮 +2）
- 像素不变：浏览器会话页与长对话矩阵 **12 / 12** 逐字节一致；原生 21 张截图逐字节一致；窄窗口矩阵 **0 / 87** 失败
- 与 Kody 分支合并：**615 / 615**（merge tree `8e66905c6155c0e162cf6cc8b82dd5ea5e80ae02`，测试用合并提交 `8554d6801207004dffb13eefe025361d325855be`，冲突 0；在 `820344b` 上验证）

证据：`docs/delivery/evidence/meridian-visual/native-scroll-audit.json`（原生 14 个状态的清单与走查）、`scroll-surface-workspace.json`。

### 10.16.7 与 Kody 分支

Kody 的远端仍是 `1f0def67a4bcb18a814612e4665c9c057e0e041d`（本轮没有新提交）。本轮改动的 `Tier1aStatusBanner.tsx` 与他的分支没有交集，重叠面仍是 0。

### 10.16.8 顺手修掉的工具污染

两个 Swift 探针（`webkit-keyboard.swift`、`webkit-snapshot.swift`）是**没有 bundle id 的命令行工具**，WebKit 的默认数据容器因此把路径解析成了一个叫 `undefined` 的目录，落在工作目录里（`apps/desktop/undefined/`），把工作树弄脏。探针只是量一个页面，不需要活过这次运行的存储，所以两个探针都改成 `WKWebsiteDataStore.nonPersistent()`。

改后原生审计跑完，`apps/desktop/undefined` 不再出现；原生视觉矩阵 **21 / 21** 仍逐字节一致。

### 10.16.9 仍然待验

- 原生审计的判据现在有实测支撑（按引擎的落点算）。**按钮不在 Tab 顺序里这件事本轮已经改掉**（§10.17）：每个交互控件都显式声明自己在顺序里的位置，原生引擎的走查从会话页 7 个停靠点变成 162 个，与浏览器引擎逐项相同；可达性不再依赖系统的全键盘访问设置。
- 工程面板在**真实工程任务**下的溢出行为仍未测（夹具里没有真实任务，只有准入提示卡）。
- 原生窗口级验收（标题栏、交通灯、阴影、与系统主题联动、拖拽缩放手感）仍需 Human 提供屏幕录制权限。

## 10.17 原生引擎里的按钮与链接：整个应用的控制面此前对键盘不可达（本轮新增）

### 10.17.1 问题

上一轮把「原生引擎里按钮不在 Tab 顺序里」记成了平台偏好，并写明「给每个按钮加 `tabindex` 属于产品决策而不是缺陷修复；本轮没有这样做」（§10.15.2）。本轮把那句话当成待验项去量，量完必须更正：**这是缺陷，不是偏好。**

同一个会话页（`/harness/index.html?view=session&turns=40&perf=60`）上两侧引擎各走查一次：

| 引擎 | 改前停靠点 | 其中按钮 | 改后停靠点 | 其中按钮 |
| --- | --- | --- | --- | --- |
| Chromium（浏览器） | 162 | 156 | 162 | 156 |
| WKWebView（应用实际使用） | **7** | **0** | **162** | **156** |

改前原生引擎在整个会话页只能停 7 次，真正的控件只有 4 个（侧栏滚动面、会话滚动面、一个 `summary`、一个 `textarea`）——**应用的全部按钮、链接、分段控件，一个都到不了**。上轮归档的原生走查（`session-keyboard-webkit.json`，**本轮原样保留为改前记录**，不再覆盖）里本来就是这 7 个停靠点，当时没有把它和「按钮进不去」连起来看。

### 10.17.2 平台规则（合成页实测，不是推断）

`harness/webkit-keyboard.swift --rule true` 的合成页，元素只有「是什么」和「有没有 tabindex」两处不同。本轮重新实测（读数与上轮一致）：

| 元素 | 原生 WKWebView |
| --- | --- |
| `button`（无 tabindex） | **不在顺序里** |
| `a`（无 tabindex） | **不在顺序里** |
| `div`（无 tabindex） | 不在顺序里 |
| `button[tabindex="0"]` | **在顺序里** |
| `a[tabindex="0"]` | **在顺序里** |
| `div[tabindex="0"]` | **在顺序里** |
| `input` / `select` / `summary` | **在顺序里** |

这条规则是 macOS 的平台行为（系统「全键盘访问 / Keyboard Navigation」关闭时的 WKWebView 行为），本机 SDK 的 WebKit 头文件没有公开接口能改变它。**本轮没有改系统的这个设置，因此没有测该设置打开时的行为**；改法不依赖这个设置，因为引擎认的是显式的 `tabindex`。

### 10.17.3 改法

每个交互控件自己声明自己在顺序里的位置：全应用 **258 个 `button` + 1 个 `a`**，共 45 个文件加 `tabIndex={0}`。表单控件（`input` / `select` / `textarea` / `summary`）不用动——它们本来就在顺序里。

规则只写一处，两边共用：

- `apps/desktop/scripts/ensure-focus-order.mjs`：`--check` 只报不改，默认模式补上缺的声明。递归扫 `src/`，所以别人新增的组件目录同样适用。
- `apps/desktop/test/keyboard-reach.test.mjs`：契约测试，扫全部 `.tsx` 源码，缺一个就红。

### 10.17.4 取证：两引擎逐项比对

同一 URL、同一 DOM 标记，两侧引擎的停靠点按「标签 + 类名 + aria-label」逐项比对：

| 比对 | 结果 |
| --- | --- |
| 浏览器侧 改前 vs 改后 | **162 vs 162，逐项相同**（这次改动没有扰动浏览器的顺序） |
| 原生侧 改后 vs 浏览器侧 改后 | **162 vs 162，逐项相同** |

「逐项相同」的口径：按 **标签 + 类名 + aria-label** 三项，逐个停靠点比对。两引擎的走查都从文档开头出发、按各自的顺序前进，所以**顺序本身**也被比到了。测不到的只有**标签、类名与无障碍名称都相同的两个控件**——它们在这套读数里不可区分（对用户也完全一样）。

原生审计 14 个状态的停靠点（改前 → 改后）。走查有按键次数上限，所以「走完一整圈」和「撞到上限」必须分得开：探针现在把截断报出来，审计把被截断的状态标出来，脚本以非零退出码结束——一个没走完的走查，不能算作「0 个到不了」：

| 状态 | 改前 | 改后 | 状态 | 改前 | 改后 |
| --- | --- | --- | --- | --- | --- |
| shell-home | 4 | 159 | shell-agents | 5 | 163 |
| shell-session | 7 | 162 | shell-search | 4 | 5 |
| shell-session-wide | 8 | 44 | shell-quota | 3 | 11 |
| shell-resources | 4 | 154 | shell-engineering | 7 | 165 |
| shell-identity | 4 | 155 | shell-activity | 8 | 165 |
| shell-diagnostics | 13 | 172 | fixture-session | 6 | 157 |
| shell-updates | 4 | 154 | fixture-project | 7 | 158 |

14 / 14 挂载、**0 个滚动面到不了**（与改前相同）。会话搜索浮层仍停在 5 个：那里是应用自己的焦点陷阱在兜底（`overlayFocus.ts`），不是引擎的顺序。

证据：`docs/delivery/evidence/meridian-visual/keyboard-reach-engines.json`（两引擎逐项比对、控件清单与像素对照，文件里同时存着改前与改后的读数）、`native-scroll-audit.json`（逐状态改前改后对照）。改前那份原生会话走查留在 `session-keyboard-webkit.json`，没有覆盖。

浏览器侧的控件清单（`harness/session-keyboard-check.mjs --controls`，同一页面）：

- 控件 **162 个**；**没有一个按钮或链接缺索引**。
- 4 个没有显式索引的全部是原生表单控件（`select` / `summary` / `textarea` / `input`）——引擎本来就把它们放进顺序。
- 1 个隐藏的 `input`、1 个本视图下未渲染的工作区滚动面（`main.alpha2-content`）不在顺序里，这是应该的。
- 0 个零尺寸控件。CSS 里唯一的 `opacity: 0` 控件是外观主题选择器的原生 `select` 覆盖层，它本来就属原生顺序。
- 走查的 162 次停靠 = 清单里 160 个可达控件 + body + 走完一圈回到起点的那一跳。

### 10.17.5 覆盖面

规则的覆盖面是 `apps/desktop/src` 下的全部 `.tsx`（产品面）。`harness/` 与 `test/fixtures/` 是开发夹具，不在产品里。`src` 里没有用 `createElement` 造控件的地方——唯一的 `createElement` 是复制用的隐藏 `textarea`。

### 10.17.6 新增契约

`apps/desktop/test/keyboard-reach.test.mjs`，3 条：

1. 每个按钮和链接都声明自己在焦点顺序里的位置（扫全部 `.tsx`）。
2. 这条规则没有写松：一个没声明的 `<button>` / `<a>` 会被抓出来，声明过的不会被误报，表单控件不误报。
3. 声明数与控件数对得上（换一个算法再数一遍，防止有控件从别的写法漏出来）。

### 10.17.7 复验

- `npm run typecheck` 通过 · `npm run build` 通过 · `npm test` **580 / 580**（上一轮 577，本轮 +3）
- 像素不变：会话长对话矩阵 **6 / 6** 逐字节一致（与归档基线同哈希）；原生视觉矩阵 **21 / 21** 逐字节一致（改前改后同一批截图逐字节相同，与归档基线的 21 个条目结构字段也逐项一致）；窄窗口 **0 / 87** 失败
- 原生审计：14 / 14 挂载、0 个到不了的滚动面
- 与 Kody 分支合并：冲突 **1**（见 §10.17.8），解完后 **618 / 618**（上一轮 615，本轮 +3）
- 代码提交 `d84698e`

### 10.17.8 与 Kody 分支：这次有真冲突

Kody 的远端仍是 `1f0def67a4bcb18a814612e4665c9c057e0e041d`（本轮没有新提交）。

本轮第一次出现**真实冲突**：`apps/desktop/src/ProjectGitPanel.tsx`——他在同一个文件里加了工作树恢复的功能（`recoverWorktree` / `WorktreeReview`），而本轮给这个文件的按钮加了 `tabIndex={0}`，两者落在同一片区域。

解法（已在合并工作树验证）：

```sh
git checkout --theirs apps/desktop/src/ProjectGitPanel.tsx   # 取 Kody 的版本
node apps/desktop/scripts/ensure-focus-order.mjs               # 在合并树上补齐声明
```

合并树跑完：**66 个控件在 60 个文件里补上声明**（Kody 新增的 `src/workflow/` 子树 5 个文件 38 个按钮、他的 `HumanTerminal.tsx` 11 个、`WorkflowPanel.tsx` 6 个，加上冲突文件 `ProjectGitPanel.tsx` 取他的版本后丢掉的 11 个），随后 **618 / 618** 通过，typecheck 与 build 通过。

**这条要写给 Kody**：他的 `src/workflow/` 子树里的按钮也带上了声明的要求。新契约测试在合并树上会先红（这是它该做的），补声明的一条命令就是上面那条。

集成面本身是干净的：核对他这批新组件（`src/workflow/`、`WorkflowPanel.tsx`、`HumanTerminal.tsx`）的样式，没有一处硬编码颜色，没有一处字面字号，圆角、颜色、字重、焦点环全部落在 `--lr-*` token 上；间距用字面 px，与外壳现有 CSS 的写法一致（外壳同样用字面 px 写 `gap` / `padding`，设计体系里的间距 token 目前没有强制）。也就是说，除了焦点顺序这一条，他的集成面不需要视觉返工。

### 10.17.9 仍然待验

- 系统「全键盘访问」打开时的原生行为仍未测：本轮没有改系统设置。改法不依赖它，但那条读数仍然缺。
- 原生窗口级验收（标题栏、交通灯、阴影、与系统主题联动、拖拽缩放手感）仍需 Human 提供屏幕录制权限。
- 工程面板在**真实工程任务**下的溢出行为仍未测（夹具里没有真实任务，只有准入提示卡）。
- 两引擎的停靠点现在逐项相同，但**真实账户、真实额度数据**下的状态仍未覆盖。

### 10.17.10 本轮公开更正

| 更正 | 位置 | 说明 |
| --- | --- | --- |
| 「给每个按钮加 tabindex 属于产品决策而不是缺陷修复；本轮没有这样做」 | §10.15.2 | **不成立**。会话页 162 个停靠点里 156 个是按钮，改前原生引擎一个都到不了。这是缺陷，本轮修了。 |
| 「按钮仍然不在 Tab 顺序里……本轮做的是让滚动面自己可聚焦」 | §10.16.9 | 已过时。按钮的可达性本轮改掉，原生走查从 7 个停靠点变成 162 个，与浏览器逐项相同。 |
| 停靠点数 3–13（原生，每状态） | §10.16.5 | 改后为 44–172；会话页 7 → 162。 |
| 测试数 577 / 合并 615 | §10.16.6 | 本轮 580 / 618。 |

另有一处上一轮遗留的更正：当时点名「Kody 的 `.project-git .pg-recovery code { font-size: 12px }` 要改成 `var(--lr-type-12)`」。本轮在他分支与合并树上核对，那一行已经是 `font-size: var(--lr-type-12, .75rem)`，字号契约没有触发（合并树 618 / 618 通过）。**这条不用再改。**
| 契约 9 条 | §10.16.5 | 滚动面契约仍是 9 条；本轮新增的是焦点顺序契约（3 条）。 |

## 10.18 默认界面的文案不该用运行时的词汇说话（本轮新增）

### 10.18.1 问题

「消除面向普通用户的不必要工程术语」一直列在 Goal 里，本轮第一次把它当缺陷来量：把默认界面上会读到的文案按词扫一遍，结果是**运行时的词汇直接出现在用户的屏幕上**。

本分支改了 **30 处**，分布在 5 个文件：

| 文件 | 处数 | 用户会读到的地方 |
| --- | --- | --- |
| `runtime.ts` | 4 | 活动流里的事件标签、停止结果未知时的原因 |
| `harness.ts` | 15 | 准入门禁的提示标题与正文 |
| `ActivityPanel.tsx` | 3 | 活动面板的字段标题与按钮 |
| `ControlCenterNative.tsx` | 2 | 控制中心的未知状态 |
| `Desktop.tsx` | 1 | 顶部的错误提示 |

改前 → 改后：

| 改前 | 改后 |
| --- | --- |
| 「子进程退出未确认，禁止发起新连接」 | 「还没确认后台任务是否已结束，暂时不能发起新连接」 |
| 「原进程组中仍有进程。」 | 「还有程序在运行。」 |
| 「已检测到系统重启。核对后可解除互锁……」 | 「检测到 Mac 重启过。核对后可以解除限制……」 |
| 「尚未取得 harness_capabilities v1 响应……」 | 「还没拿到运行环境的确认结果……」 |
| 「进程完整性或 installation_id 访问检查未通过。」 | 「本地运行环境的访问检查没有通过。」 |
| 「检测到未授权原生工具活动（authorized=false）」 | 「检测到未经允许的工具活动」 |

**保留的一处**：`apps/desktop/src/tier1aDisclosureModel.ts` 的 Tier 1A 披露文本**不动**——合规文本要精确，术语是它的一部分。

### 10.18.2 规则与契约

仓库里本来就有一条同类契约：账号中心的默认界面不得出现 `ACP` / `PID` / `Runtime ID` / `UNKNOWN`（`agent-account-center.test.mjs`）。本轮把「讲运行任务」的那批界面按同一条规则改掉，并新增一条契约把住。

`apps/desktop/test/user-copy-plain.test.mjs`（4 条）：

1. 用户读到的运行事件标签不含运行时的词汇。
2. 控制中心在任务状态未确认时不读得像运行时。
3. 门禁通知的标题与正文不含运行时的词汇——**包括宿主原文**：门禁失败时不再把宿主的技术原因原样透出。
4. 共享文案本身是平的。

禁用词表（16 个）：`子进程` `进程组` `进程树` `互锁` `后代进程` `进程待核对` `进程完整性` `installation_id` `Windows Job` `setsid` `Stop Unknown` `authorized=false` `strictMediumVerified` `harness_capabilities` `available=true` `available=false`。

文案集中到一处：`apps/desktop/src/userCopy.ts`。`ActivityPanel.tsx` / `Desktop.tsx` / `ControlCenterNative.tsx` / `runtime.ts` 走同一份，避免同一件事在两个地方说得不一样。

### 10.18.3 Kody 那边：同样的问题，和一个已验证的补丁

他新落的工作流 UI（`src/workflow/`、`WorkflowPanel.tsx`、`HumanTerminal.tsx`）整体是平的——55 个按钮里没有一个图标按钮缺可访问名称，样式全部落在 `--lr-*` token 上。**但 `HumanTerminal.tsx` 的状态文案是工程术语最集中的一处**：12 处（进程组、后代进程、子进程、shell、互锁、「适配面板」），外加一个按钮没有 `type="button"`（该文件其他按钮都有）。

Human Terminal 是他的模块，本轮**没有改他的分支**，而是给出一个已验证的补丁：

`docs/delivery/evidence/meridian-visual/workflow-plain-copy.patch`（2 个文件，13 行改动）

- `apps/desktop/src/HumanTerminal.tsx`：12 处文案 + 1 处 `type="button"`
- `apps/desktop/test/human-terminal.test.mjs`：3 处字符串断言改指新的说法（语义不变：后代进程状态未知 → 后台程序的状态还不确定；创建子进程 → 还启动过额外的后台程序；尚未确认系统 shell → 还没确认终端是否已退出）

验证方式：在他分支（`1f0def67`）的独立工作树上 `git apply --check` 通过、`git apply` 无冲突，然后跑他的分支——**541 / 541** 通过，typecheck 与 build 通过。两边分支都没有被改写。

### 10.18.4 复验

- `npm run typecheck` 通过 · `npm run build` 通过 · `npm test` **584 / 584**（上一轮 580，本轮 +4）
- 像素不变：会话长对话矩阵 **6 / 6** 逐字节一致（与归档基线同哈希）；原生视觉矩阵 **21 / 21** 逐字节一致；窄窗口 **0 / 87** 失败
- 改动的文案不在会话页与首页的渲染面里，所以像素没有动；动的是活动面板、控制中心与门禁提示

### 10.18.5 仍然待验

- 门禁通知现在不再透出宿主的技术原因：宿主原文仍然留在状态里（可查日志），但用户看不到。要不要在某个「复制详情」里把它给出来，需要产品决定。
- 活动面板里 `<code>` 元素的身份摘要（进程标识、PID 一类）**保持原样**：那是诊断面，不是普通用户读的地方。
- Kody 侧补丁等他应用；本轮只验证了补丁本身。

## 10.19 Agent 切换 chip：状态字段要带名字（本轮新增）

### 10.19.1 问题

原生引擎的走查里，Agent 切换 chip 的无障碍名是这一串：

> 「Codex 状态：暂不可用，未确认登录，未读取，暂无运行中的任务」

四个字段一个名字都没有，读者只能猜：**「未读取」说的是额度吗？**「未确认登录」和「暂不可用」是同一件事吗？面板里明明是有字段名的（连接 / 账号 / 额度 / 任务），chip 却把名字丢了。面板开在 chip 后面，于是「未读取」指额度这件事，要等面板打开才知道。

### 10.19.2 改法

字段的名字跟着字段走。改后：

> 「Codex 状态：连接暂不可用，账号未确认登录，额度未读取，暂无运行中的任务」

「账号已登录」在 chip 里原本会黏成「上次核对已登录」，现在读作「上次核对时已登录」。

改的是 `apps/desktop/src/quickStatusModel.ts` 新增的 `agentStatusDetail()`（纯函数，chip 与面板用同一份），以及 `apps/desktop/src/AgentBottomDock.tsx` 的取值。

### 10.19.3 复验

- `npm test` **584 / 584**（断言从「未确认登录，未读取」改指「账号未确认登录，额度未读取」——同一条事实，说得更准）
- Tab 顺序不变：会话页仍是 **162** 个停靠点
- 像素不变：chip 的可见文字没有动，改的是 `title` 与 `aria-label`；会话长对话矩阵 **6 / 6** 与原生视觉矩阵 **21 / 21** 逐字节一致
- 三种引擎下的实际读数（浏览器侧走查）：

| Agent | 改前 | 改后 |
| --- | --- | --- |
| Codex | 状态：暂不可用，未确认登录，未读取，暂无运行中的任务 | 状态：连接暂不可用，账号未确认登录，额度未读取，暂无运行中的任务 |
| DeepSeek Harness | 状态：暂不可用，未确认登录，不可读取，暂无运行中的任务 | 状态：连接暂不可用，账号未确认登录，额度不可读取，暂无运行中的任务 |
| Antigravity | 状态：暂不可用，未确认登录，阻断，暂无运行中的任务 | 状态：连接暂不可用，账号未确认登录，额度阻断，暂无运行中的任务 |

### 10.19.4 仍然待验

- chip 的无障碍名仍然很长。把它缩成「Codex，暂不可用」（细节留给 tooltip 与面板）会更好读，但会少一层信息，属于产品决定，本轮没有做。
- 额度 chip 的无障碍名把可见文字重复在末尾（label-in-name 的需要，可接受），本轮没有动。

## 10.20 浮层面板：焦点要进得去，也要回得来（本轮新增）

### 10.20.1 问题

Agent 快捷栏底部的状态卡、输入区的 Agent 选择器，都是浮层：它们挂在文档末尾（portal），所以 Tab 要走完整页才碰得到。

改前在**原生引擎**（应用实际使用的 WKWebView）里的实测读数：

| 读数 | 改前 |
| --- | --- |
| 面板打开后焦点在哪 | 仍在 chip 上 |
| 一次 Tab 之后 | 走到页面里的下一个控件，**不在面板里** |
| 要按几次 Tab 才碰到面板 | 6 次 |
| Escape | 面板关掉，焦点回到 chip |

也就是说：**面板对键盘是只读不可达的**——用键盘的人打开面板，焦点进不去，Tab 只会带着他走开。（收件箱那种模态浮层有 `overlayFocus.ts` 兜底，浮层面板没有。）

### 10.20.2 改法

规则抽到一处，纯函数、可单测：`apps/desktop/src/floatingFocus.ts`

- `canTakeFocus(element)`：表单控件、带 href 的链接、`summary` 自己就能接焦点；其余元素要自己声明 tabindex；禁用的控件与隐藏的输入不算。
- `focusTargetIn(panel, preferred?)`：优先元素（列表框开在**选中的那一项**上）→ 面板里第一个能接焦点的控件 → 面板自己（空面板也不是死路）。
- `focusReturnTarget(panel, active, anchor)`：**只有焦点还在面板里**才还给打开它的那颗控件；点到别处去了，焦点就留在用户放的地方。

`floatingLayer.tsx`：

- 面板容器加 `tabIndex={-1}`——面板自己也能接焦点。
- 打开时把焦点送进面板，关时归还焦点。
- **焦点要等面板真的在屏幕上才送进去**：面板在几何量好之前是 `visibility: hidden`，而浏览器对隐藏元素的 `focus()` 是**静默丢弃**的。本轮先写了「不等几何」的版本，探针实测：焦点调用确实发生了，焦点却没动——所以现在等 `geometry.ready`。

`AgentPicker.tsx`：加 `initialFocusSelector='[aria-selected="true"]'`，列表框开在选中的那一项。

### 10.20.3 契约

`apps/desktop/test/floating-focus.test.mjs`（4 条断言）：

1. 焦点进面板时落在该落的元素上：优先元素优先，没有优先元素时是面板里第一个控件。
2. 空面板自己接焦点（面板不是死路）。
3. 只有焦点还在面板里时才归还给打开它的控件；焦点去了别处、关闭时没有焦点、没有打开它的控件——三种情况都不归还。
4. 规则本身没有写松：禁用的控件、隐藏的输入、没有 href 的链接、没有 tabindex 的元素、负 tabindex 都不接焦点；声明了 `tabindex="0"` 的元素接。

### 10.20.4 两个引擎的实测读数

**Agent 状态卡**（会话页，快捷栏底部的 chip）：

| 读数 | 浏览器引擎（改前 → 改后） | 原生 WKWebView（改前 → 改后） |
| --- | --- | --- |
| 打开后焦点 | 留在 chip → **面板内**（`管理 Agent 与账户`） | 留在 chip → **面板内**（`control-link`） |
| 一次 Tab | 走到下一个 chip → **留在面板内**（`额度详情`） | 走到下一个 chip → **留在面板内**（`control-link`） |
| 一次 ArrowDown | 走到下一个 chip → **留在面板内** | 走到下一个 chip → **留在面板内** |
| 要按几次 Tab 才碰到面板 | 6 次 → **0 次**（打开即在面板里） | 6 次 → **0 次** |
| Escape | 关掉，焦点回 chip → 关掉，焦点回 chip | 关掉，焦点回 chip → 关掉，焦点回 chip |

**Agent 选择面板**（输入区）：

| 读数 | 浏览器引擎（改前 → 改后） | 原生 WKWebView（改前 → 改后） |
| --- | --- | --- |
| 打开后焦点 | 留在触发器上 → **面板内，且是选中的那一项** | 留在触发器上 → **面板内，且是选中的那一项** |
| 一次 Tab | 走到模型下拉框 → **留在面板内**（`DeepSeek Harness`） | 走到模型下拉框 → **留在面板内** |
| 一次 ArrowDown | 走到模型下拉框 → **留在面板内**（`Antigravity`） | 走到模型下拉框 → **留在面板内** |
| 要按几次 Tab 才碰到面板 | **120 次内没碰到** → 0 次 | **40 次内没碰到** → 0 次 |
| Escape | **关不掉** → 关掉，焦点回触发器 | **关不掉**（面板仍在）→ 关掉，焦点回触发器 |

改前选择面板的读数里有一处更严重的问题：**Escape 关不掉面板**。它的 Escape 处理只在焦点还在控件或列表里时才动手（`AgentPicker.tsx` 的 `isInsideWidget`），而改前打开面板后焦点留在触发器上、一次 Tab 就走开了，于是 Escape 什么也不做——面板留在页面上，键盘用户走不出去。

探针：浏览器 `harness/panel-keyboard-check.mjs`；原生 `harness/native-panel-check.mjs` + Swift 探针新增的 `--panel` 模式（探针自己打开面板，再按 Tab、再按 ArrowDown、再按 Escape，每一步都读一次焦点落点）。两个探针量的是同一件事，顺序也一样：打开 → 一次 Tab → 一次 ArrowDown → Escape → 数一数要按几次 Tab 才碰到面板。

选择面板的测量面是 `harness/picker-probe.html`：会话页把 Agent 锁死（`lockAgent`，chip 是静态的），harness 的首页视图又没有连上的 Agent（输入区不出现），所以整页外壳里打不开这个面板。探针页把**真实的** `AgentPicker` 组件挂在离线夹具的清单上——组件、浮层、样式表都是真的，只有外壳不在。

### 10.20.5 复验

- `npm test` **588 / 588**（上一轮 584，本轮 +4）
- `npm run typecheck` 通过 · `npm run build` 通过
- 焦点顺序契约：`node scripts/ensure-focus-order.mjs --check` 通过（每个交互控件都声明了自己在焦点顺序里的位置）
- 会话页 Tab 停靠点仍是 **162**（与改前相同）；控件清单 162 个，其中 4 个没有显式索引的全是原生表单控件（select / summary / textarea / input）
- 像素不变：会话长对话矩阵 **6 / 6** 与归档基线逐字节一致（sha256）；原生视觉矩阵 **21 / 21** 改前改后逐字节一致，21 个状态的结构字段与归档基线逐项一致（`keyboardPanes` 字段是更早一轮改的，两次运行完全相同）
- 原生滚动面审计：14 个状态、**0 个到不了**、**0 个走查被截断**
- 窄窗口 **0 / 87** 失败
- **面板被外部事件关掉时，焦点不会被抢走**：快捷栏在 `libravion:open-search` / `open-quota` / `new-session` 这些窗口事件上关掉面板。实测（会话页，浏览器引擎）：焦点在面板里时派发 `open-search` → 搜索框拿到焦点（`搜索会话`）；`open-quota` → 额度对话框的 `Codex` 按钮拿到焦点；`new-session` → 焦点落在 body（新会话页不接焦点）。面板卸载时浏览器把焦点丢回 body，「焦点还在面板里才归还」这条规则因此找不到可归还的对象，刚打开的面不会被抢走焦点

### 10.20.6 仍然待验

- **选择面板量的是组件，不是整页外壳**：会话页把 Agent 锁死，harness 的首页视图没有连上的 Agent，所以探针页（`harness/picker-probe.html`）挂的是真实的 `AgentPicker` 组件。组件的契约量到了；整页外壳里那一份还要人按一次。
- **箭头键的行为变了**：改前焦点在触发器上，ArrowDown 落到第一项；改后焦点开在选中的那一项，ArrowDown 落到下一项。这是列表框的常规行为，两个引擎下都量到了：浏览器侧是 Codex → DeepSeek Harness → Antigravity，原生侧焦点同样留在面板内。
- **面板打开时会出现焦点环**：视觉矩阵里没有「面板打开」这个状态，所以像素没动；真实应用里打开面板会看到焦点环（这是想要的）。
## 10.21 Kody 的工作流面：在原生引擎里第一次量到（本轮新增）

### 10.21.1 为什么之前没有读数

工作流 UI（`src/workflow/`、`WorkflowPanel.tsx`）只在 Kody 的分支上。它由 `Desktop.tsx` 在**项目页**渲染，展开后要 `host.list(projectId)`，而 harness 的桩没有这个回答——面板只能显示错误状态，于是这一面在两个引擎里都是盲的。

本轮在**合并工作树**上（我的分支 + 他的 `1f0def67`）把它打开，两个引擎各量一遍。

### 10.21.2 怎么打开的

- harness 的桩增加 `workflow_request` 的回答：一个项目的两个已保存工作流（列表），以及一个运行中的工作流（节点、事件、审批表单）。**夹具不跑任何东西**，它只是让面板能渲染出来，好让界面被量到。
- 两个审计脚本各加两个状态：`project-workflow`（工作流库）与 `project-workflow-run`（运行详情）。这两个状态依赖他的界面，所以**没有进本分支**，而是以补丁交付：`docs/delivery/evidence/meridian-visual/workflow-native-states.patch`（2 个文件、6 行新增）。补丁落点是**本分支的**两个审计脚本——`native-scroll-audit.mjs` 与 `scroll-container-audit.mjs` 是我这边新增的，Kody 分支上没有这两个文件，所以补丁在 `1f0def67` 上**不适用**；在本分支上 `git apply --check` 与 `git apply` 都通过。合并之后，这两个状态就在共享的脚本里。

### 10.21.3 两个引擎的读数

- **原生审计**：16 个状态（原为 14 个）、**0 个挂载失败**、**0 个滚动面到不了**、**0 个走查被截断**。
- **浏览器审计**：16 个状态、**0 个挂载失败**、**0 个到不了**。

工作流库在原生引擎里的 Tab 落点：

| 顺序 | 控件 |
| --- | --- |
| 1 | `工作流` 开关（`wf-toggle`） |
| 2 | 「想完成什么？」输入框 |
| 3 | 「手动新建」 |
| 4 | 「从模板创建 · 4」折叠项 |
| 5 | 「刷新列表」 |
| 6-7 | 两条已保存的工作流 |

（「生成建议计划」此刻是禁用的——目标为空——所以它不在顺序里，这是对的。）

运行详情页的落点同样在顺序里：开关、返回列表、刷新状态、暂停/停止等运行控件、节点行、「审批意见」与「审批证据」两个输入框。

页面本身的滚动：运行详情页的工作区内容高 2909px、可视 711px，是可滚动面且键盘可达（机制 `tab-stop`）。

### 10.21.4 结论与仍然待验

- 结论：Kody 的工作流界面在原生引擎里**键盘可达，到不了的滚动面为零**，两个引擎一致。这一面此前是盲区。
- 仍然待验：夹具不是真实后端——真实的工作流引擎（节点真的在跑、事件真的回传、审批真的落库）没有量过，那属于他的运行时。
- 补丁的落点是本分支的审计脚本（Kody 分支没有那两个文件）；夹具与两个状态一旦合并就都在共享的 harness 里。
## 10.22 工作流面的原生截图、窄窗口读数，以及把「逐字节一致」这个检查本身修好（本轮新增）

### 10.22.1 §10.21 之后还缺的三样

§10.21 把 Kody 的工作流面在两个引擎里量了一遍，量的是**键盘可达性**与**滚动面**。还缺三样：

1. **原生截图**——工作流面此前没有一张原生证据，只有浏览器引擎的读数。
2. **窄窗口读数**——工作流库与运行详情在 900px、820px 下是什么样，没人量过。
3. **复杂工作流的前端性能**——Goal 点名的一项：产品允许的最大工作流（32 个节点）开着时，外壳自己的一秒时钟要付多少。

### 10.22.2 探针要能「驱动」一个状态，还要能「判失败」

原生截图工具此前只会拍页面长什么样。Kody 的工作流面要先把项目打开、再点开「工作流」开关，面才在页面上——照旧拍只会拍到一个没打开的壳。

- `--script`：页面 ready 之后执行一段脚本（点开关、点工作流）。
- `--expect`：写明这一状态要打开的是什么。等待期内它没出现 → **判失败（退出码 7）并且不写 PNG**。一张没打开的壳的截图不能当证据用。
- `--after-script`：面出现之后读数（打开耗时、DOM 规模、节点数、事件条数）。
- `--lag`：事件循环探针。50 毫秒一次的定时器报告自己迟到了多少，最长的间隔就是主线程被占住的时长。
- 页面请求的定时器与触发次数都被计数：外壳自己的一秒时钟因此可以被**证明**真的在跑，而不是假设它在跑。
- `--theme` / `--now` / `--freeze-animations`：把主题、页面时钟、动画相位钉住（见 10.22.5）。
- 页面的报错会被收集并写进读数：一个什么都没量到的状态会说明自己为什么没量到。

**这道门槛是真的**：在没有 Kody 界面的本分支上跑同一组工作流状态，5 个状态全部判失败、**不产图**（the surface did not mount）。

### 10.22.3 原生读数（合并工作树，WKWebView）

合并工作树 = 本分支 + `kody1126/Libravion:collab/macos-personal-delivery-001 @ 1f0def67`（合并提交 `fab3482`，唯一冲突仍是 `ProjectGitPanel.tsx`）。**24 个状态、0 失败、0 个面没打开、0 个横向溢出。**

| 尺寸 | 状态 | 打开耗时 ms | 进入运行 ms | DOM 节点 | 节点按钮 | 事件行 | 事件计数 | 内容高 px |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1440x900 | 工作流库 | 51 | — | 1170 | — | — | — | 426 |
| 1040x700 | 工作流库 | 57 | — | 1170 | — | — | — | 426 |
| 900x700 | 工作流库 | 58 | — | 1170 | — | — | — | 414 |
| 820x560 | 工作流库 | 59 | — | 1170 | — | — | — | 414 |
| 1440x900 | 运行详情（3 节点） | 160 | 100 | 1247 | 3 | 4 | 最近事件 · 4 | 1387 |
| 1040x700 | 运行详情（3 节点） | 159 | 99 | 1247 | 3 | 4 | 最近事件 · 4 | 1387 |
| 900x700 | 运行详情（3 节点） | 162 | 101 | 1247 | 3 | 4 | 最近事件 · 4 | 1647 |
| 820x560 | 运行详情（3 节点） | 160 | 99 | 1247 | 3 | 4 | 最近事件 · 4 | 1647 |
| 1440x900 | 运行详情（32 节点） | 158 | 97 | 1419 | 32 | 10 | 最近事件 · 120 | 3193 |
| 1040x700 | 运行详情（32 节点） | 160 | 99 | 1419 | 32 | 10 | 最近事件 · 120 | 3193 |
| 900x700 | 运行详情（32 节点） | 162 | 101 | 1419 | 32 | 10 | 最近事件 · 120 | 3657 |
| 820x560 | 运行详情（32 节点） | 161 | 101 | 1419 | 32 | 10 | 最近事件 · 120 | 3657 |

读法：

- **打开耗时**是点开「工作流」开关到工作流库出现在页面上的时间；**进入运行**是点开一条已保存工作流到运行详情出现的时间。两者都是**前端渲染耗时**——夹具在同一页面里同步回答，所以这不是真实后端往返。
- **节点按钮**是运行详情里节点列表的行数：**节点数从 3 增到 32，它就线性增到 32**。
- **事件行**始终是 10：**事件记录一次只渲染最近 10 条**（120 条事件时计数写着「最近事件 · 120」，行数仍是 10），所以事件总量不推高 DOM 规模。
- **DOM 节点**从 1247 增到 1419（+172，对应 +29 个节点）。
- **内容高**是工作流面板自身的高度；真正的滚动面是它外层的「工作区内容」（`main.alpha2-content`），这一点由 §10.21 的原生滚动面审计给出。

### 10.22.4 外壳那一秒时钟的代价（原生，A/B）

同一状态、同一窗口，只把外壳自己的一秒时钟打开或关掉（`harness/perf-probe.html` 的 `?clock=off`；用 perf-probe 页而不是 index 页，因为只有前者会真的连上运行时、时钟才会启动）。读数是 4 秒窗口内主线程被占住的最长时长，跑 3 轮取中位数：

| 状态 | 时钟开 | 时钟关 |
| --- | --- | --- |
| 基础会话页 | 4 ms | 3 ms |
| 32 节点工作流运行详情 | 4 ms | 3 ms |

- 时钟开着时，页面那个 1000 毫秒的定时器在 4 秒窗口里触发了 **17 次**；时钟关掉时**根本没有这个定时器**。所以「时钟在跑」是数出来的，不是假设的。
- 结论：**开着与关掉都在个位数毫秒**，时钟的代价低于这个探针的分辨率。
- 诚实补充：过程中有两次单次读数出现 950～1050 毫秒的间隔，那是**页面对引擎不可见时被节流**（定时器被降到每秒一次），不是渲染耗时。读数因此附带可见性与刻度数，不可比的状态不算数——早先那次 157 毫秒的单点读数同样属于离群值，3 轮复现不出来。

### 10.22.5 公开更正：「原生 21 张逐字节一致」此前不成立为可复现的检查

**更正**：此前多轮写的「原生 21 张截图逐字节一致」，作为可复现的检查**不成立**。

原因是原生矩阵的画面里有两样东西每次运行都不一样：

1. **一个无限循环的动画**——运行状态点 `.status-dot.is-running`（`src/alpha2.css:537`，1.6 秒一轮）。两张截图只有在动画相位相同时才会逐字节相同；此前那几次「一致」是两次运行恰好落在同一相位。实测：同一构建连续跑两遍，差异像素**全部落在那个状态点上**。
2. **活动抽屉里随当前时刻变化的秒数**——「正在处理 · N 秒」里的 N 每次运行都不同。

**现在**：

- 探针加了 `--freeze-animations`（截图前关掉动画，与产品对 `prefers-reduced-motion: reduce` 的处理一致）、`--now`（把页面的时钟钉住），夹具侧同时加了 `?now=`（把夹具自己的时间钉住）。
- 逐张 sha256 比对：**不做处理 0 / 21 一致 → 只关动画 18 / 21 → 再钉住时钟 21 / 21 一致**。

此前的逐字节结论请以本条为准。归档的原生截图与基线仍按**结构字段**逐项一致（像素不再声称逐字节一致）。

### 10.22.6 仍然待验

- **原生窗口外壳**（标题栏、交通灯、窗口阴影、与系统深浅主题联动、真实拖拽缩放手感）仍需人工：需要屏幕录制权限，本机 `screencapture` 全黑。现有证据是同一 WebKit 引擎下的网页内容渲染，不是窗口照片。
- **真实的工作流引擎**没有量过：夹具不跑任何东西，节点真的在跑、事件真的回传、审批真的落库属于 Kody 的运行时。
- 夹具上限是产品自身的 32 个节点；真实工作流的事件量可能远大于 120 条，但事件记录一次只渲染 10 条，DOM 规模不受事件总量影响。
- 原生矩阵的四个尺寸只覆盖本轮的宽度区间；更窄的宽度由浏览器侧的窄窗口矩阵（0 / 87 失败）覆盖。
- **浏览器侧的检查改在后台内置浏览器里跑**（桌面不弹窗、不接管屏幕）；原生 WKWebView 探针保留——浏览器替代不了原生验收。

## 10.23 以 Kody 最新候选（Build 332）为基线的最终适配与交付收尾（本轮新增）

### 10.23.1 输入、边界与交付形态

- **输入**：Kody 的最新工程候选 [PR #55](https://github.com/waynewayne893/Libravion/pull/55) 的远端 head `4a24eaae6e218459596a4a4d55e158e845df6218`（Build 332，tree `4e9fd0d8984188556936c5e0d08015e8a4ebfc5a`）。与本视觉分支的共同基线是 `a96aa91b6ac25ba6c38860958d84385b6aa65582`。
- **本分支**：`minimax/libravion-alpha-final-visual-001`。合并提交 `769e7d1418c58644bb31586125df45aae774f967`（父提交：Kody `4a24eaae` + 本视觉分支 `eae6c77`）。产品源码的最终 head 是 `42cf28539531649c5ca1aaf2e024e0eda49882a8`；**本节与其后只有文档与证据提交**，不改产品源码。
- **交付形态**：独立 PR，基线是 Kody 候选的**逐字镜像分支** `integration/kody-build332-candidate`（同一个 commit、同一个 SHA，不含任何改动）。这样 PR 的差异只有本轮适配本身，而不是把 Kody 的 174 个路径再摊开一遍（#55 的完整差异已超过 GitHub 的 2 万行上限，`gh pr diff 55` 会直接返回 406）。
- **本轮不做**：不重新设计已完成的界面，不重复此前已通过的验证，不扩大产品功能范围，不启动 Agent System 研发（#56 未动），不改 Kody 负责的运行时、Provider、安全门禁与计费行为。

### 10.23.2 三处冲突：按双方特性叠加，不选边

走的是真实合并路径（`git merge --no-commit --no-ff`），冲突与 Asuka 在 Issue #49 上的独立预检**完全一致**（3 处内容冲突，共同修改 18 个文件）：

| 文件 | Kody 侧加了什么 | 本视觉侧加了什么 | 怎么合的 |
| --- | --- | --- | --- |
| `GlobalActivityDrawer.tsx` | `<WorkflowSafety />`：所有项目工作流的全局暂停与纠偏入口 | 抽屉主体是可聚焦滚动容器（`tabIndex` / `role="group"` / `aria-label="活动记录"`） | **两者都留**：主体带属性，里面放安全面板 |
| `ProjectContextDialog.tsx` | 放宽的守卫（`!selected.length && !resources.length`），只选 Skill/MCP 声明也能预览 | 按钮的 `tabIndex={0}` | **两者都留**：守卫取候选的，焦点位置取视觉侧的 |
| `ProjectGitPanel.tsx` | 中断与恢复记录的文案与图标 | `tabIndex={0}` 与键盘约定 | **两者都留**：文案取候选的，焦点位置取视觉侧的 |

### 10.23.3 Asuka 列出的三项 P1：先复现，再改

三项都在**本方的代码**里，不是候选的缺陷。每一项都先复现、再改、再用测试钉住：

1. **深层引用块会打崩会话**。`parseMarkdown` 每层引用递归一次：本树上 **8000 层抛 `RangeError`**（4000 层不抛），而 `Markdown.tsx` 直接解析真实消息——模型回复里一段深引用就能把会话打崩。改为**深度上限 32 层**，再往下的引用内容按纯文本保留（字不丢，读者拿到的是引用而不是崩溃），配 4 条用例：深引用保留文字、嵌套停在可跟随的深度、引用里的引用仍是引用、深引用回复仍能渲染。
2. **焦点顺序规则在 import 时改源码**。契约测试 import 了这条规则，而规则在模块顶层写文件：一条「检查」可以在被检查时把代码修好还保持绿色。改为**命令行部分只在它自己作为程序启动时运行**，规则本身是纯函数；新增用例文件：import 之后每个源文件逐字节不变、报告模式对缺声明的控件判失败且不改文件、修复模式补上声明后再报告通过。
   规则本身也收紧了两处：**声明的位置无关**（引擎只看有没有 tab index），且**只认非负的 tab index**——`tabIndex={-1}` 说的是反话（可被脚本聚焦，但 Tab 键跳过它），不能算「声明了自己的位置」。修复模式不会替人改写这种控件：刻意放在顺序之外是人的决定，工具只把它指出来。（本树里两处 `tabIndex={-1}` 都在 `<div>` 上——焦点陷阱容器与模态遮罩——规则本来也看不到它们。）
3. **抽屉的「停止 / 打开」断言会被静默跳过**。检查脚本找不到控件时把断言整个略过，控件消失会连断言一起消失，矩阵照样绿。改为**夹具先声明自己有什么**（运行中的会话数、允许停止的数量），检查按声明判定：现在 `drawer.openControlPresent` 与 `drawer.stopControlPresent` 在 **58 个状态里的 38 个被真正判定，0 跳过、0 失败**——此前「停止」这一项**从来没有被判定过**。

### 10.23.4 合并带进来的两处真实回归（都已修）

- **三张新表带进了原始字号**（`alpha2.css`、`projectContext.css`、`projectGithubEvidence.css` 各一处 `font-size: 12px`），违反本视觉分支的字号令牌契约（每张特性表的字号都必须来自字号阶梯）。改读 `var(--lr-type-12)`——**屏上字号不变**。
- **会话流末尾链接的焦点环被裁掉**。焦点环被会话流容器切掉，可见度 0.98，5 个状态判失败（`focus.reachable` 4 次、`focus.ringNotClipped` 5 次）。这是**既有隐患**：链接被裁掉不到 1 像素，一直停在检查阈值之上；候选改变了内容高度，它才真的被裁。左侧栏与活动抽屉早已用 `scroll-padding-block: 4px` 保住焦点环，会话流漏了——补上同一做法后，**58 个状态 0 失败**，走查焦点的 10 个状态 `focus.reachable` 与 `focus.ringNotClipped` 全部通过。

### 10.23.5 回归验证（跑在哪个提交上）

产品源码 head `42cf28539531649c5ca1aaf2e024e0eda49882a8`：

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 单元与契约测试 | `npm test` | **663 / 663 通过，0 失败，0 跳过**（此前 588：含候选新增的用例与本轮新增的 8 条） |
| 类型 | `npm run typecheck` | 通过 |
| 构建 | `npm run build` | 通过（`index-ChGtk2O8.js` / `index-gudZzvER.css`） |
| 焦点顺序契约 | `node apps/desktop/scripts/ensure-focus-order.mjs --check` | 通过；**修复模式在这棵树上 0 处改动**（69 个文件里每个控件都声明了自己的位置） |
| 窄窗口矩阵 | `node harness/narrow-window-check.mjs --sizes 1024x768,800x560 --keepStates session` | **58 个状态、81 项检查、0 失败**（headless Chrome，不弹可见窗口） |
| 原生视觉矩阵 | `node harness/webkit-matrix.mjs --sizes 1440x900,1040x700,900x700,820x560 --freeze-animations` | **21 个状态、0 失败、0 横向溢出、0 页面报错**，DOM 874–1125 |

### 10.23.6 原生截图（最终树）

`docs/delivery/evidence/meridian-visual/` 下新增：

- `alpha-final-native-session-1440x900-dark.png` / `-light.png`：真实产品会话页（左侧栏、会话流、输入区、右侧全局活动抽屉同时在位）。抽屉里能看到**候选带进来的**「所有项目的工作流」安全面板与三条运行中会话的「打开」控件。
- `alpha-final-native-session-820x560-dark.png`：最窄一档宽度下的同一页。
- `alpha-final-native-home-1440x900-dark.png`：首页。
- `alpha-final-narrow-session-1024x768-dark.png` / `800x560-dark.png`：浏览器引擎（headless Chrome）同一套夹具页，供与原生读数对照。

这些是**同一 WebKit 引擎下的网页内容渲染**，不是窗口照片（见 10.23.7）。

### 10.23.7 工作流面的原生读数（最终树）

Kody 的工作流面在**最终树**上第一次有原生读数与原生截图（此前是浏览器引擎的读数）。**24 个状态、0 失败、0 页面报错、0 横向溢出**（四个宽度 × 6 个状态）：

| 尺寸 | 状态 | 打开 ms | 进入运行 ms | DOM 节点 | 库行 | 节点按钮 | 事件行 | 事件计数 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1440x900 | 工作流库 | 52 | — | 1174 | 2 | — | — | — |
| 1040x700 | 工作流库 | 58 | — | 1174 | 2 | — | — | — |
| 900x700 | 工作流库 | 52 | — | 1174 | 2 | — | — | — |
| 820x560 | 工作流库 | 54 | — | 1174 | 2 | — | — | — |
| 1440x900 | 运行详情（3 节点） | 158 | 97 | 1248 | 4 | 3 | 4 | 最近事件 · 4 |
| 1040x700 | 运行详情（3 节点） | 155 | 94 | 1248 | 4 | 3 | 4 | 最近事件 · 4 |
| 900x700 | 运行详情（3 节点） | 156 | 95 | 1248 | 4 | 3 | 4 | 最近事件 · 4 |
| 820x560 | 运行详情（3 节点） | 159 | 97 | 1248 | 4 | 3 | 4 | 最近事件 · 4 |
| 1440x900 | 运行详情（32 节点） | 152 | 90 | 1420 | 33 | 32 | 10 | 最近事件 · 120 |
| 1040x700 | 运行详情（32 节点） | 163 | 102 | 1420 | 33 | 32 | 10 | 最近事件 · 120 |
| 900x700 | 运行详情（32 节点） | 163 | 102 | 1420 | 33 | 32 | 10 | 最近事件 · 120 |
| 820x560 | 运行详情（32 节点） | 155 | 92 | 1420 | 33 | 32 | 10 | 最近事件 · 120 |

读法与 §10.22.3 相同：**打开/进入运行都是前端渲染耗时**（夹具在同一页面里同步回答，不是后端往返）；**节点按钮随节点数线性增长**（3 → 32）；**事件记录一次只渲染最近 10 条**（120 条事件时计数写着「最近事件 · 120」，行数仍是 10），所以事件总量不推高 DOM 规模。

与上一轮相比的差值说明**合并确实改变了界面**：DOM 从 1170/1247/1419 变成 1174/1248/1420（+4/+1/+1），差的是候选带进来的工作流安全面板与它的控件。

**外壳那一秒时钟的开/关 A/B**（同一状态、同一窗口，只开关外壳自己的时钟；读数是 32 节点工作流运行详情）：**开 155 ms / 进入 94 ms，关 154 ms / 进入 92 ms**，DOM 都是 1464。结论与 §10.22.4 一致：**开着与关掉都在个位到十位数毫秒量级**，时钟的代价低于这套探针的分辨率。

### 10.23.8 仍然待验

- **原生窗口外壳**（标题栏、交通灯、窗口阴影、与系统深浅主题联动、真实拖拽缩放手感）仍需人工：需要屏幕录制权限，本机 `screencapture` 全黑。本节的截图是同一 WebKit 引擎下的网页内容渲染，**没有冒充窗口照片**。
- **系统「全键盘访问」打开时的原生行为**未测：本轮未改任何系统设置。
- **真实的工作流引擎**没有量过：夹具不跑任何东西，节点真的在跑、事件真的回传、审批真的落库属于 Kody 的运行时。
- **真实产品的停止能力**没有被这套夹具量到：离线夹具不带宿主证据，产品此时**不提供**停止控件是对的；检查改为按页面声明的预期判定（本页声明 0）。另一套夹具页（`harness/index.html`）没有声明预期，那两项检查在那里仍然跳过。
- **AGY Meridian Atelier 原件**仍然不可获得：未复制、未臆造任何图稿或数值。
- 原生矩阵的四个尺寸只覆盖本轮的宽度区间；更窄的宽度由浏览器侧的窄窗口矩阵覆盖。
