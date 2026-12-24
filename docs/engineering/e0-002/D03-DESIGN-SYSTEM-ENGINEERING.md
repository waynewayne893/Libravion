# D03 · DESIGN-SYSTEM-ENGINEERING

**Task ID:** LIBRAVION-ENG-E0-002
**执行者：** MiniMax · Attempt 1 · 2026-12-13
**授权级别：** 限定 R2（方案文档，不含源码）
**DB-02 状态：** execution = succeeded · review = pending · acceptance = pending

---

## 0. 定位

**[V]** 本版以 `tokens/libravion-design-tokens-v0.2.json`（32,454 字节）为**唯一数值权威**。
规范 §11.2 第 1 步明确：「消费 `tokens/libravion-design-tokens-v0.2.json`，打通
`data-theme="dark" | "light"` 与 `prefers-reduced-motion`」。

**[V] 一个必须先说的发现：随包附带的 `libravion-tokens-v0.2.css` 与权威 JSON 不一致**
（6 项壳层尺寸全部漂移，见 §6）。**因此 CSS 不可直接消费，必须由 JSON 重新生成。**

---

## 1. Token 文件结构（权威 JSON 顶层键）

| 键 | 内容 |
| --- | --- |
| `$schema` / `$metadata` | schema 引用与元数据（name / version / style / brandAssetRef / targetPlatform / **defaultTheme=dark** / invariants / extends） |
| `color.brand` | 品牌色原语（含 brand-blue / brand-violet / sidebar-surface / icon-border / wordmark 的 light+dark 及其 hover / active / soft / soft-border） |
| `color.semantic` | 语义色，按 `light` / `dark` 各含 `bg` / `border` / `text` / `functional` / `environment` 五组 |
| `statusMapping` | `task`（9 态）/ `verification`（三阶）/ `coordinator`（6 态）/ `scopeTag` |
| `typography` | `fontFamily`（display/sans/mono）+ `scale`（12 级）+ `cjkMixedRules` |
| `spacing` | `baseUnit` + 11 个档位（0/1/2/3/4/5/6/8/10/12） |
| `radius` | none/xs/sm/md/lg/xl/pill + `windowsAppIconRatio` |
| `elevation` | `dark` / `light` 各含 flat/panel/dropdown/drawer/modal/toast |
| `layout` | `shell` / `breakpoints` / `dpiScaling` / `zIndex` / `workspace` |
| `component` | button / input / table / badge / sidebarItem / modal / toast / iconography |
| `motion` | `policy` + `duration`（4 档）+ `easing`（2 条） |
| `defaults` | 5 项产品级默认值（对应 5 条不变量） |
| `sessionTaxonomy` | surfaceModes / executionEnvironments / resumeCapabilities / terminationActions |

**[P] 工程结论：这个 JSON 已经把「primitive → semantic → 状态映射」三层结构做好了。**
前端**不需要**自建 L1 primitive 命名体系（本文件首版曾提议的 `--lv-slate-900` 一族应予废弃），
直接消费 `color.brand` / `color.semantic` 即可。首版 D03 提出的「三层 token 架构」降级为
「**两层 + 状态映射**」：brand（原语）→ semantic（语义）→ statusMapping（状态枚举）。

---

## 2. Token 消费与转换管线

### 2.1 管线

§§§text
tokens/libravion-design-tokens-v0.2.json      ← 唯一权威（随包提供）
        │
        │  tools/design-tokens/build-tokens.mjs
        ▼
  ├─► packages/design-tokens/generated/tokens.css     （由 JSON 生成，**不消费随包 CSS**）
  ├─► packages/design-tokens/generated/tokens.ts      （TS 常量 + 联合类型）
  └─► packages/design-tokens/generated/tokens.schema.ts（Ajv 校验类型）
§§§

**[P] 为什么不用随包 CSS：** 见 §6 —— 它是从 v0.1 基线生成的陈旧产物，6 项壳层尺寸与 JSON 不一致。

### 2.2 生成脚本要求

1. **确定性**：同输入必得同输出字节（无时间戳、无随机数、键排序稳定）。
2. **幂等**：产物与输入一致时不产生 diff。
3. **成对性**：每个语义别名在 **light 与 dark 两套**下都必须有值；缺一即**生成失败**。
4. **不静默**：JSON 缺失、schema 不符、别名缺项 → **硬失败**并给出缺失键路径。
5. **漂移检测**：产物内嵌输入 JSON 的 SHA-256 与版本号。
6. **随包 CSS 对账**：脚本同时比对 `libravion-tokens-v0.2.css`，若二者不一致则**告警**（非阻断，
   因为 JSON 才是权威），并在报告中列出差异项。**这使 D01 §5.1 的漂移成为可自动检出的常规项。**

### 2.3 主题机制

**[V]** `$metadata.defaultTheme = "dark"` —— **默认深色**。
**[P]** 实现：根元素 `data-theme="dark" | "light"`；生成脚本把 `color.semantic.light` 写入
`:root`，`color.semantic.dark` 写入 `[data-theme='dark']`（或反向，取决于默认）。
**[P]** `$metadata` 中的 `invariants` 六键与 `prefers-reduced-motion` 策略同时进入 `@media` 块。

---

## 3. 权威色值（**原样转录自 JSON**）

### 3.1 品牌色（`color.brand`）

| Token | Light | Dark | 使用边界（规范 §3） |
| --- | --- | --- | --- |
| Brand Primary Blue | `#2541B2` | `#3B5BDB` | A-02 左下模块、**主按钮（每屏最多 1–2 个）**、侧栏激活条、焦点环 |
| Brand Primary Blue hover | `#1D3596` | `#4C6EF5` | — |
| Brand Primary Blue active | `#172A7A` | `#314EC2` | — |
| Brand Primary Blue soft / soft-border | `#E8EDFA` / `#C3D0F5` | `#1A254B` / `#2F458A` | 选中底 / 描边 |
| **Brand Secondary Violet** | **`#5F4CE6`** | **`#7460F5`** | **严格克制**：仅限 A-02 右上模块、Coordinator 标识与交接边 |
| Brand Violet soft / soft-border | `#EFEDFE` / `#D1CAFA` | `#221E4A` / `#453B8F` | — |
| Sidebar Surface | `#F4F6FA` | `#11162B` | 左右壳层导航底色 |
| Icon Border | `#CBD5E1` | `#2D3656` | < 28px 优先用 16/24 光学扩缝 SVG |
| Wordmark | `#101218` | `#F1F5F9` | — |

### 3.2 语义色 · 表面与描边（`color.semantic`）

| 语义 | Light | Dark |
| --- | --- | --- |
| `bg.canvas` | `#F8FAFC` | `#0B0F1A` |
| `bg.titlebar` | `#ECEFF5` | `#0E1322` |
| `bg.sidebar` | `#F4F6FA` | `#11162B` |
| `bg.surface` | `#FFFFFF` | `#13192C` |
| `bg.surfaceElevated` | `#FFFFFF` | `#182038` |
| `bg.surfaceInset` | `#F1F4F9` | `#090D16` |
| `bg.rowHover` / `bg.rowSelected` | `#F4F6FB` / `#E9EEF9` | `#19223B` / `#1C284D` |
| `bg.scrim` | `rgba(16,18,24,0.36)` | `rgba(6,9,18,0.68)` |
| `border.subtle` | `#E2E7F0` | `#1F2844` |
| `border.default` | `#CBD5E1` | `#2D3656` |
| `border.strong` | `#94A3B8` | `#41507D` |
| `border.focus` | `#2541B2` | `#5C7CFA`（**2px outline + 1px offset**） |

### 3.3 语义色 · 文字（**Token 内置对比度声明**）

| 语义 | Light | Dark | Token 内声明的对比度 |
| --- | --- | --- | --- |
| `text.primary` | `#101218` | `#F1F5F9` | L ≥ 17:1 / D ≥ 14:1 |
| `text.secondary` | `#3B465C` | `#A9B5D1` | L ≥ 8.8:1 / D ≥ 7.8:1 |
| `text.muted` | `#5A667E` | `#7B88A8` | L ≥ 5.5:1 / D ≥ 4.6:1（WCAG AA） |
| `text.disabled` | `#94A3B8` | `#4F5B78` | — |
| `text.onBrand` | `#FFFFFF` | `#F8FAFC` | — |
| `text.link` | `#2541B2` | `#748FFC` | — |

### 3.4 功能状态色（每组含 fg / bg / border 三元组）

| 语义 | Light fg / bg / border | Dark fg / bg / border |
| --- | --- | --- |
| `running` | `#0369A1` / `#E0F2FE` / `#7DD3FC` | `#38BDF8` / `#0E293D` / `#1E5173` |
| `success` | `#047857` / `#ECFDF5` / `#6EE7B7` | `#34D399` / `#0D2B24` / `#1B5748` |
| `verified` | `#0F766E` / `#F0FDFA` / `#5EEAD4` | `#2DD4BF` / `#0C292B` / `#1A5257` |
| **`reported`** | `#3730A3` / `#EEF2FF` / `#A5B4FC` | `#9AA8F8` / `#1B2244` / `#374580` |
| `warning` | `#B45309` / `#FFFBEB` / `#FCD34D` | `#FBBF24` / `#2D220D` / `#614918` |
| `danger` | `#B91C1C` / `#FEF2F2` / `#FCA5A5` | `#F87171` / `#31161C` / `#692B37` |
| `neutral` | `#475569` / `#F1F5F9` / `#CBD5E1` | `#9AA6BF` / `#1B2236` / `#344061` |
| **`unknown`** | `#52525B` / `#F4F4F5` / `#A1A1AA` **dashed** | `#9CA3AF` / `#171B26` / `#4B5563` **dashed** |

**[V] `reported` 的 Token 自带描述：「Agent Reported — deliberately non-green」。**
**[V] `verified` 自带描述：「Evidence Verified — visually distinct from Human Accepted (success)」。**
这两条描述本身就是不变量 #02 的**设计意图书面化**，可直接作为评审依据。

### 3.5 环境色（5 种执行环境）

| 语义 | Light fg / bg / border | Dark fg / bg / border |
| --- | --- | --- |
| `environment.cloud`（Native Cloud，天钢蓝） | `#0369A1` / `#E0F2FE` / `#7DD3FC` | `#38BDF8` / `#0E293D` / `#1E5173` |
| `environment.local`（本机，暖赭石） | `#92400E` / `#FEF3C7` / `#FCD34D` | `#E2B979` / `#2A2317` / `#59482A` |
| `environment.remote`（Remote Runtime，紫丁香） | `#6D28D9` / `#F3E8FF` / `#C4B5FD` | `#A78BFA` / `#21193B` / `#4C3889` |
| `environment.external`（External Hosted） | `#334155` / `#F1F5F9` / `#CBD5E1` | `#CBD5E1` / `#1A2030` / `#3B4760` |
| `environment.githubTruth` | `#1E293B` / `#E2E8F0` / `#94A3B8` | `#E2E8F0` / `#1D2433` / `#475569` |

**[V] `environment.remote` 的 Token 自带描述：「distinct from Native Cloud sky blue and Local ochre」。**

**[D] 交叉验证：** 本文件首版通过预览 PNG 像素独立测得的
深色画布 `#0B0F1A`、面板 `#13192C`、描边 `#2D3656`/`#1F2844`、主文本 `#F1F5F9`、
云端芯片 `#0E293D`/`#1E5173`/`#38BDF8`、主 CTA `#3B5BDB`（浅 `#2541B2`）——
**与本表逐项一致**。这独立验证了「预览 PNG 与 Tokens 出自同一设计」。

---

### 3.6 品牌资产工程规格（Brand Asset Kit v1.0，字节已核验）

**[V]** 品牌资产已在三源比对下确认为**同一份字节**（Brand Kit 原包 = Complete 包 `brand/` = 仓库 `docs/assets/brand/`）。
以下为 `README-BRAND-SPEC.md` 原文要点，可直接作为实现约束：

| 项 | 权威值 |
| --- | --- |
| 定版方案 | Direction A（`A-02 · Balanced` 几何）+ `02 · Cobalt Anchor` 配色 + `SemiBold 600` 字标 |
| 结构约束 | 精确 **180° 中心对称**；**零渐变、零外发光** |
| 视觉比例 | 钴蓝主轴 / 靛紫强调约 **70 / 30** |
| 几何母版（归一化 1.00 × 1.00） | 竖干宽 0.30、横足高 0.30、单片宽 0.58、高 0.84、垂直错位 0.16；两条垂直负空间缝宽均 0.12（12%）；内侧 45° 平行倒角起止于 (0.30, 0.50) → (0.50, 0.70)；右上模块为严格 180° 旋转 (1 - x, 1 - y)；外直角微圆角 0.030（端角 0.022）、内 135° 转折微圆角 0.014 |
| 安全留白 | 独立使用四周至少 **0.25H**；GitHub 头像四周 **108/512 = 21.1%**，对角最远点占圆形裁切半径 **81.8%** |
| 侧边栏用法 | 裸标 20–24px + `Inter / Inter Display SemiBold (600)` 字标，字高为标识高 **70%–74%**，字距 **-0.02em**，图标与字标间距 **0.35H–0.42H** |
| ICO 编码 | 16–64px 无损 32-bit BGRA DIB（含 1-bit AND 掩码）；256px 无损 RGBA PNG |
| ICO 逐层像素 | 16px：10×10px 居整栅、干宽 3px、竖缝扩至 2px（20%）、零圆角防发糊；24px：16×16px 居整栅、干宽 4px、竖缝 3px（18.8%）；32/48/64/256px：主母版超采样、留白 18.8% |
| 光学扩缝 | `mark-optical-16-*.svg` 与 `mark-optical-24-*.svg` 供 < 28px 使用（对应 `dpiScaling.hairlineRule`） |

**[V]** `Token radius.windowsAppIconRatio = 0.203` 的含义由此确定：
256px 应用图标底板圆角 52.0 / 256 = **20.3%**，与规范 §4 §「256×256 底板圆角 52.0px」一致。

**[P] 实现要点：**

1. 品牌标识**直接引用** `brand/svg/mark/*.svg`，**不得**重绘、不得加渐变 / 发光 / 描边；
2. `fill` 走 CSS 变量以支持双主题（几何不改动，仅颜色随主题切换）；
3. < 28px 一律切到 optical-16 / optical-24 SVG，**不**缩放主标；
4. 标识总高 H 四周保留 0.25H 净空，**不**与文字、边框或其他图标重叠；
5. 侧边栏 / 工具栏裸标 20–24px，字标用 SemiBold 600；
6. 应用图标打包用 `brand/windows/libravion.ico` 原件（6 层，已核验）。

---

## 4. 排版、间距、圆角、阴影、动效

### 4.1 字族（`typography.fontFamily`）

| 角色 | 权威栈 |
| --- | --- |
| display | §'Inter Display', 'Inter', 'Segoe UI Variable Display', 'Microsoft YaHei UI', 'Noto Sans CJK SC', sans-serif§ |
| sans | §'Inter', 'Segoe UI Variable Text', 'Microsoft YaHei UI', 'Noto Sans CJK SC', sans-serif§ |
| mono | `'JetBrains Mono', 'Cascadia Mono', 'DejaVu Sans Mono', monospace` |

**[V]** `sans` 的 Token 描述：「Latin-first pairing with **CJK metric balance**; use line-height >= 1.45 for mixed ZH/EN」。
**[V]** `mono` 用于：IDs、commit SHA、文件哈希、Windows 路径（`D:\Libravion`）、分支、额度、日志。

**[V] 中英混排规则（`typography.cjkMixedRules`）：**
`minBodySizePx: 13`、`minLineHeightMixed: 1.45`、`letterSpacingCjk: "0em"`、
`tabularNumbersForTablesAndQuotas: true`、`neverUppercaseCjkLabels: true`。
**[V]** 规范 §2.3 补充：「表格与决策说明**禁用 < 11px 中文**；中文标签**禁用大写转换与过大字距**」。

> **[D] 首版 D03 曾独立提出「Windows 端必须显式包含中文字族」——该结论被权威 Token 证实且已原生实现。**
> 但 **JSON 与随包 CSS 的字族栈顺序不一致**（CSS 把 `Noto Sans CJK SC` 排在 `Segoe UI Variable Display` 之前），
> 见 §6 —— 又一佐证 CSS 不可直接消费。

### 4.2 字阶（12 级，`typography.scale`）

| 键 | size | weight | lineHeight | 备注 |
| --- | --- | ---: | ---: | --- |
| `wordmark` | 15px | 600 | 1.0 | `letterSpacing -0.02em` |
| `pageTitle` | 20px | 600 | 1.3 | `-0.015em` |
| `sectionTitle` | 14px | 600 | 1.4 | `-0.005em` |
| `kpiValue` | 24px | 600 | 1.15 | `tabular-nums` |
| `body` | 13px | 400 | 1.5 | 舒适密度或长中文阅读块用 14px |
| `bodyMedium` | 13px | 500 | 1.45 | — |
| `tableCell` | 12.5px | 400 | 1.45 | `tabular-nums` |
| `tableHeader` | 11px | 600 | 1.3 | `uppercase` + `0.04em`（**仅限西文表头**） |
| `badge` | 11px | 500 | 1.2 | — |
| `caption` | 11.5px | 400 | 1.4 | — |
| `monoInline` | 12px | 400 | 1.45 | `tabular-nums` |
| `monoLog` | 12px | 400 | 1.55 | `tabular-nums` |

### 4.3 间距与圆角

**[V]** `spacing.baseUnit = 4px`，档位 `0/1/2/3/4/5/6/8/10/12` = `0/4/8/12/16/20/24/32/40/48px`。
**[V]** `radius`：`none 0px`、`xs 3px`、`sm 4px`、`md 6px`、`lg 8px`、`xl 12px`、`pill 9999px`、
`windowsAppIconRatio 0.203`。

### 4.4 阴影（`elevation`）

**[V]** Dark 的 `flat` 与 `panel` 均为 `none` —— **深色主题不靠投影分层，靠明度 + 1px 细边**。
Light 的 `panel` 为 `0 1px 2px rgba(16,18,24,0.04)`。
其余：`dropdown` / `drawer` / `modal` / `toast` 在两主题下各一组，且**均带 1px 实色描边**
（Dark 用 `#2D3656` / `#3F4D78`，Light 用 `#CBD5E1`）。

### 4.5 动效（`motion`）

**[V]** `policy`：「Functional state confirmation only; honor Windows prefers-reduced-motion」。
**[V]** `duration`：`instant 60ms` / `fast 120ms` / `normal 180ms` / `drawer 220ms`。
**[V]** `easing`：`standard cubic-bezier(0.2, 0, 0, 1)` / `exit cubic-bezier(0.4, 0, 1, 1)`。

---

## 5. 组件规范（22 项基础组件 + v0.2 会话原语）

### 5.1 Token 化的组件参数（`component`，原样转录）

| 组件 | 参数 |
| --- | --- |
| Button | 高度 sm **26** / md **32** / lg **36px**；`paddingX` 10/12/16px；圆角 **6px**；`gap 6px`；5 变体 `primary / secondary / ghost / danger / warning-outline` |
| Input | 高度 sm **28** / md **32** / lg **36px**；`paddingX 10px`；圆角 **6px** |
| Table | 表头 **32px** 吸顶；行高 **34 / 40 / 48px**（compact/default/relaxed）；`cellPaddingX 12px` |
| Badge | 高 **20px**；`paddingX 7px`；圆角 **4px**；图标 **11px** |
| SidebarItem | 高 **32px**；`paddingX 10px`；圆角 **5px**；激活指示条 **2.5px**；图标 **16px** |
| Modal | 宽 **440 / 580 / 760px**；圆角 **8px**；内边距 **20px** |
| Toast | 宽 **340px**；圆角 **6px**；自动消失 info/success **4000ms**、warning **6500ms**、**error 0（永不自动消失）** |
| Iconography | 栅格 **16×16 / 20×20**；描边 **1.5px**；线帽 **square**；线接 **miter** |

**[V] 禁用图标母题（`bannedMotifs`，7 项）：**
`robot-head`、`gavel`、`justice-scales`、`ai-brain`、`sparkle-star`、`planet-orbit`、`cpu-chip-cliche`。
**[V]** 规范 §9.1 追加：「禁用机器人、法槌、天秤、AI 大脑、四角星芒、星空轨道」。
**[V]** 规范 §6 Page 05 追加：拓扑**严禁星空、星云、行星轨道或游戏发光**。

### 5.2 规范 §9.2 的 5 项 v0.2 会话原语

| 原语 | 规格 |
| --- | --- |
| Independent Agent Tab Strip | **36px** 标签轨；每标签含 Agent 双字母徽标、协议微图标、单行截断标题、运行状态点、关闭键 `×` |
| Dual-Surface Mode Switcher | 顶栏分段控件 §Workspace ｜ Control Center§（`Ctrl+Shift+M`），带状态保持保证 |
| Surface / Env / Resume Pill Set | 中性灰协议芯片（避免与状态色抢视线）、**4 色环境芯片**（含虚线未验证态）、**6 态**接续能力徽标 |
| 3-Way Close / Termination Popover | 挂在运行中会话 §关闭 / 停止§ 按钮下方；互斥呈现「仅关闭标签页」「停止本地执行（非 Local 置灰）」「取消云端任务（危险态）」 |
| Embedded PTY Frame | 原生 CLI 容器；**顶部非本地警告条**（云端/远端时强制显示）、§发送 Ctrl+C§、§复制脱敏日志§ 按钮、`[REDACTED]` 渲染 |

### 5.3 规范 §9.1 的 22 项基础组件（其余项）

Foundations（Color/Type/Spacing/Radius/Elevation，4px 栅格，12 级字阶 11–24px，圆角 3/4/6/8/12px，
**正文 AA ≥ 4.5:1**）· Iconography（16/20px，1.5px 等线，方端锐角）· Button · Input & Select
（**下拉最大 280px**）· Tabs（Underlined 36px / Segmented 28px，**2px 品牌蓝激活底条**，
Constellation 三模式固定 Segmented）· Table（**键盘 `J/K`**、空态、`tabular-nums`）·
Badge & Status Indicator（**图形 + 文本双重编码**；未知/未验证强制虚线框）·
Modal / Drawer / Sidebar（`Esc` 与 `[`/`]` 控制；**折叠态必带快捷键 Tooltip**）·
Toast & Tooltip（Toast 堆叠 ≤ 3；Tooltip 最大 240px、延迟 300ms、**禁放可点击链接或关键告警**）·
Empty / Loading / Error / Disabled（**禁俏皮插画与粗暴全屏遮罩**；错误态附**原因码与下一步**；
关键禁用附**原因说明**）。

---

## 6. 随包 CSS 的漂移（本轮实测，**CSS 不可直接消费**）

| JSON 键 | JSON 值 | CSS 变量 | CSS 值 | 判定 |
| --- | --- | --- | --- | --- |
| `titleToolbarHeight` | **40px** | `--shell-topbar-h` | 42px | 漂移 |
| `pageHeaderHeight` | 48px | `--shell-pagehdr-h` | 50px | 漂移 |
| `statusBarHeight` | 26px | `--shell-statusbar-h` | 28px | 漂移 |
| `sidebarExpandedWidth` | 224px | `--shell-sidebar-w` | 228px | 漂移 |
| `sidebarCollapsedWidth` | 52px | `--shell-sidebar-collapsed-w` | 54px | 漂移 |
| `inspectorDockedWidth` | 340px | `--shell-inspector-w` | 356px | 漂移 |

**[V]** CSS 头部注释引用的是 **v0.1 文件名** `libravion-design-tokens.json`，证明其由 v0.1 基线生成后未完整重生成。
**[V]** 另有字族栈顺序差异（`Noto Sans CJK SC` 与 `Segoe UI Variable Display` 互换）。

**[P] 处置：** ① **JSON 为唯一权威**（规范 §11.2 明示）；② 工程侧**必须自建生成脚本**产出 CSS；
③ 随包 CSS 作为**对照物**而非输入；④ 若 Human 后续提供重生成版 CSS，应重新比对；
⑤ 本条已登记为 D07 待裁决项。

**[D] 意义：** 首版 D03 §7 提出的「Token 漂移检测」机制，**在本轮以真实案例得到验证**——
它不是假想需求，而是原包内实际存在的缺陷类型。

---

## 7. 视觉一致性验证

### 7.1 四层验证（可执行）

| 层 | 手段 | 覆盖 |
| --- | --- | --- |
| L1 | **Token 漂移检测**：重跑生成脚本 + `git diff --exit-code` | 手改数值 |
| L2 | **随包 CSS 对账**：生成脚本比对 `libravion-tokens-v0.2.css` 并输出差异报告 | 原包陈旧产物 |
| L3 | **硬编码色值扫描**：业务样式禁止字面量色值 | 单一事实源 |
| L4 | **视觉回归**：Playwright 对 20 个原型视图 × 2 主题 × 4 档 DPI 截图比对 | 真实回归 |

**[V] 视觉回归的权威基线现已具备：** `screens/` 下 **52 张 1920×1080 PNG** 与 52 页矢量 PDF，
**一一对应**，可直接作为基线（首版 D03 因缺包而无法建立基线，此阻断已解除）。

### 7.2 六条机器可读不变量 → 可自动化的门禁

**[V]** Token `$metadata.invariants` 的 6 个键可直接实现为断言：

| 键 | 可执行断言 |
| --- | --- |
| `logoNoGradient` | 品牌 SVG 源码中不得出现 `gradient` / `filter` / `feGaussianBlur` |
| `logoNoOuterGlow` | 品牌 SVG 不得有外发光类滤镜或 `drop-shadow` |
| `logoSymmetry` | 标识 §180° 中心对称§（几何断言或人工评审锚点） |
| `separateBrandAndFunctionalColors` | 品牌紫变量**只**被 3 类白名单组件引用；通用按钮/链接/焦点环**只能**用 brand-blue |
| `agentReportedDistinctFromAccepted` | `reported` 与 `success` 的色值/色相**不得**相同；`reported` **不得**落在绿色区间 |
| `unknownNeverFabricated` | `unknown` 样式必须含 `dashed` 边框；数据层缺值时**不得**渲染数值占位 |

**[V]** 这 6 条把不变量 #01、#02、#05、#08 从人工审查变成**可自动检测**的门禁。
另外 11 条不变量（#03、#04、#06、#07、#09、#10、#11、#12、#13、#14、#16、#17）需在组件与流程层断言，
已列入 D07 验收矩阵。

### 7.3 视觉回归基线策略

1. **基线来源**：`screens/` 52 张 PNG（权威）+ 52 页 PDF（矢量，可读具体色值与尺寸）。
2. **对照粒度**：按原型 20 视图 × 2 主题定位；v0.1 的 11 页有 Dark + Light 配对，可全覆盖。
3. **差分阈值**：**[P]** 初始 ≤ 0.1% 像素超差，实际以首轮基线建立结果校准。
4. **失败处理**：超阈值**硬失败**；基线更新**必须人工评审**后显式提交，CI **不自动**更新。
5. **Mock 标注**：所有截图**必须**含 `MOCK DATA` 状态栏（规范要求持久显示），防止"看起来像真实产品"。

---

## 8. Windows 桌面与 DPI 适配

| 项 | 权威要求 | 出处 |
| --- | --- | --- |
| 标题栏 | **40px** 一体化，右对齐 `─ □ ×`，**严禁** macOS 三色圆点（含终端内部） | 规范 §2.2 / #11 |
| 断点 | ≤1440 / 1441–1679 / ≥1680 三档 | Token `layout.breakpoints` |
| 最小窗口 | **1120 × 680** 逻辑 px | 同上 |
| DPI | 100 / 125 / 150 / 175 / 200% | Token `layout.dpiScaling` |
| 单位策略 | 逻辑 CSS/DIP px；**不得**把窗口高度锁到 720 逻辑 px 以上 | 同上 |
| 细线 | 1 逻辑 px 边框；**< 28 物理 px 切换 optical-16/24 SVG 标识** | 同上 |
| 终端浅色 | 外壳用 Light Token，**PTY 保留深色 inkwell `#080C15` + `#334155` 边框** | 规范 §3 / #12 决策 6 |
| 中文字形 | 显式入栈；正文 ≥13px、行高 ≥1.45、表格中文 ≥11px | Token `cjkMixedRules` / 规范 §2.3 |
| 层级 | z-index 0→90 九档（base/stickyHeader/sidebar/overlayDrawer/dropdown/modal/commandPalette/toast/tooltip） | Token `layout.zIndex` |

---

## 9. D03 结论

1. **[V]** Token 消费管线的**全部权威数值已取得**：品牌色、语义色（表面/描边/文字/功能/环境）、
   9 态与三阶验证的映射、12 级字阶、11 档间距、7 档圆角、双主题阴影、4 档动效、
   22 项组件参数、壳层与断点与 DPI 与 z-index。
2. **[V]** 首版 D03 的两项主要猜测被权威数据证实：① **双强调色轨道**（钴蓝通用 / 品牌紫保留）；
   ② **Windows 中文字体必须显式入栈**。
3. **[V]** 首版 D03 自拟的 `--lv-slate-900` primitive 命名体系**予以废弃** —— 原 JSON 已是
   「brand → semantic → statusMapping」结构，自建 primitive 层属重复建设。
4. **[V] 新发现并登记：随包 CSS 与权威 JSON 的 6 项壳层尺寸全部漂移**（CSS 头部仍引用 v0.1 文件名），
   CSS **不可直接消费**，必须由 JSON 重新生成。此项使首版设计的「漂移检测」门禁由假想变为必需。
5. **[V]** 6 条机器可读不变量已转化为**可自动执行的 CI 断言**；52 张 1920×1080 PNG 使**视觉回归基线**
   从「不可建立」变为「已具备」。
6. **[X]** 本轮**未创建任何前端工程、未安装依赖、未渲染界面、未跑测试**；全部为方案而非实测。

| DB-02 维度 | 值 |
| --- | --- |
| execution | succeeded |
| review | pending |
| acceptance | pending |

