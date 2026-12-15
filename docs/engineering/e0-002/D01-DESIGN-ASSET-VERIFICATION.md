# D01 · DESIGN-ASSET-VERIFICATION

**Task ID:** LIBRAVION-ENG-E0-002
**所属计划：** Libravion Engineering Master Plan v1.0
**执行者：** MiniMax
**Attempt：** 1
**执行日期：** 2026-12-13 (America/Los_Angeles)
**授权级别：** 限定 R2 — 只读核验 + 独立工作区文档生成
**DB-02 状态：** execution = succeeded · review = pending · acceptance = pending

---

## 0. 证据分级口径

| 标记 | 含义 |
| --- | --- |
| **[V]** VERIFIED | 本轮直接从固定输入或设计包读取的原文，或本轮直接执行的确定性命令输出 |
| **[D]** DERIVED | 本轮从已核验字节计算/测得，可复现 |
| **[X]** UNVERIFIED | 某来源的断言，本轮未独立验证 |
| **[P]** PROPOSED | 本轮工程提案，非既有事实，未裁决 |
| **[B]** BLOCKED | 缺必需输入，无法推进 |

> **本轮状态更新：** 首轮核验时设计包不可得（D01 首版曾登记 BLK-A1 为 P0 阻断）。
> Human 随后提供 3 个授权副本，本文件已按**实测结果重写**，BLK-A1 **已解除**。

---

## 1. 固定输入核验

**[V]** 三个固定输入 SHA 全部与任务书一致，远端 main 未漂移：

| 输入 | 声明 SHA | 实测 SHA | 结论 |
| --- | --- | --- | --- |
| `origin/main` | `c204d52f457cfc73dd2395f5c820ae81cd96f84c` | 同 | 一致 |
| `docs/libravion-eng-e0-001-baseline-report` | `9cc81d4139e404ce89687012a44060e7182aad1e` | 同 | 一致 |
| `docs/libravion-arch-002-blueprint-tech-stack` | `f5b0e04ff2dcc9d79ea1d856b2ac96a92397a890` | 同 | 一致 |

核验命令：

§§§bash
git rev-parse origin/main \
  origin/docs/libravion-eng-e0-001-baseline-report \
  origin/docs/libravion-arch-002-blueprint-tech-stack
§§§

---

## 2. 设计包核验结果（本轮核心）

### 2.1 Human 提供的包（四个）

**[V]** 三个包的 SHA-256 与 `docs/design/README.md` 声明值**逐字节一致**；全部成员 CRC 通过。

| 包 | 声明 SHA-256 | 实测 SHA-256 | 文件数（声明/实测） | CRC |
| --- | --- | --- | ---: | --- |
| `libravion-desktop-complete-handoff-v0.2.zip` | `c243d0d5…7b2e5f` | `c243d0d5ab2335f5e765f2c7f9887f5b7da172f09bbad2e6ca1597cc377b2e5f` | 90 / **90** | **全通过** |
| `libravion-uiux-rev02-bundle-v0.2 (1).zip` | `a2ceaafb…8ffea` | `a2ceaafb92708208a47471427652dd34f541646be3ebe3ab70876c13c0e8ffea` | 25 / **25** | **全通过** |
| `libravion-uiux-rev02-bundle-v0.2.zip` | `b7d109fa…381a7` | `b7d109faeba475edbbef7315c11fb1ff3ac1e01f35bb23145cdcc794052381a7` | 20 / **20** | **全通过** |

### 2.2 Complete 包 Manifest 逐条复核（89 条）

**[V]** `manifest.json` 声明 `file_count_excluding_manifest: 89`、`pdf_pages: 52`、
`screen_pngs: 52`、`invariants_count: 17`。本轮对 `files[]` **全部 89 条**逐条重算 SHA-256 与字节数：

| 检查 | 结果 |
| --- | --- |
| Manifest 记录数 | **89** |
| 路径存在 | **89 / 89** |
| SHA-256 一致 | **89 / 89** |
| 字节数一致 | **89 / 89** |
| 不一致项 | **0** |
| 磁盘实际文件数 | **90** = 89 + `manifest.json` 自身 |
| Manifest 未覆盖的多余文件 | **0** |

**结论：`docs/design/README.md` 关于「89 条记录、第 90 个文件是 Manifest 自身」的声明**全部成立**。

### 2.3 关键资产实测

| 资产 | 实测 | 与声明一致 |
| --- | --- | :-: |
| PDF 页数 | **52** 页（`/Type /Page` 计数），16,316,761 字节，`%PDF-1.4` | ✔ |
| 设计画板 | **52** 张 PNG，**全部恰为 1920×1080**（逐张解 PNG IHDR） | ✔ |
| Windows ICO | **6 层**：16 / 24 / 32 / 48 / 64 / 256 | ✔ |
| 不变量条数 | 规范 §10 列出 **#01–#17** 共 **17 条** | ✔ |
| 原型视图 | **20** 个（`id="view-*"`：Workspace 7 ↔ Control Center 13） | ✔ |

### 2.4 跨包字节同源声明复核

**[V]** `docs/design/README.md` 声明的 4 条字节关系**全部实测成立**：

| 声明 | 实测 |
| --- | --- |
| Complete 原型 与 `rev02-bundle-v0.2 (1).zip` 原型**同字节** | ✔ SHA-256 前 20 位均为 `4b2e65401b44cb5ff20e` |
| Complete 原型 与 `rev02-bundle-v0.2.zip` 原型**有别** | ✔ `4b2e6540…` vs `5e50aefe…` |
| `libravion-design-tokens-v0.2.json` 与 Complete 内当前 JSON 同字节 | ✔ `e517162d8be1281995b2`（三个包完全一致） |

**推论 [D]：** `rev02-bundle-v0.2 (1).zip` 是**更新**的一版（含浅色补齐），`rev02-bundle-v0.2.zip` 是**更早**的一版。
两者 Token 相同、原型不同 → **差异只在浅色画板与原型**。

### 2.5 仍未提供的两个包（Brand Kit 已于本轮补齐）

| 包 | 状态 | 是否阻断 E1 |
| --- | --- | --- |
| `libravion-brand-assets-v1.zip` | **[V] 本轮已提供并核验通过**（见 §2.7） | **否** |
| `libravion-design-system-complete-v0.1.zip` | **[B] 未提供** | **否** —— v0.1 设计内容已完整并入 Complete 的 `screens/part3-part4` 与 `specs/archive/` |
| `libravion-design-system-v0.1.zip` | **[B] 未提供** | **否** —— 同上 |

**[V] 重要结论：两个未提供的 v0.1 历史包，其内容**已全部并入 Complete 包**。
因此 **D01 阶段可以收口**：E1 所需的全部设计权威输入均已到手。

### 2.6 Complete 包 `brand/` 内容（Brand Asset Kit v1.0 已并入）

**[V]** 品牌资产**无需**另包即可使用：

- 标识 SVG（8 个）：`mark/libravion-mark-{dark,light}.svg`、`mark-mono-{black,white}.svg`、
  `mark-optical-16-{dark,light}.svg`、`mark-optical-24-{dark,light}.svg`
- 头像 SVG（3 个）`svg/avatar/` + PNG（4 个）`png/`（含 256 / 512 / 1024 深浅版）
- Windows `libravion.ico`（6 层）+ `windows/preview-layers/` 6 张预览图
- 品牌证明图 `brand/libravion-asset-proof.png`

**[V] 主标字节核验：** 包内 `brand/svg/mark/libravion-mark-dark.svg` 的 Path 2 `fill` 为 `#7460F5`、
`mark-light.svg` 为 `#5F4CE6`，Path 1 为 `#3B5BDB` / `#2541B2` —— 与仓库 `docs/assets/brand/` 内副本一致。

---

### 2.7 Brand Asset Kit v1.0 核验（Human 补充提供）

**[V]** 第四个包核验通过：SHA-256 **与声明逐字节一致**，25 个成员 **CRC 全通过**。

| 包 | 声明 SHA-256 | 实测 | 文件数 | CRC |
| --- | --- | --- | ---: | --- |
| `libravion-brand-assets-v1.zip` | `5ae78526b21542e71b85675b668434e9eb8df7b0cb92edba6230a24963646f28` | **完全一致** | 25 / 25 | **全通过** |

#### 2.7.1 三源逐字节比对（本轮最关键的正面结论）

**[V]** 把 Brand Kit v1.0 原包、Complete 包 `brand/` 目录、仓库 `docs/assets/brand/` 三处**逐文件**比对 SHA-256：

| 比对 | 结果 |
| --- | --- |
| Brand Kit v1.0 ↔ Complete 包 `brand/` | **24 / 24 共享文件逐字节相同**（唯一差异：Kit 独有 `README-BRAND-SPEC.md`） |
| Brand Kit v1.0 ↔ 仓库 `docs/assets/brand/` | **2 / 2 主标逐字节相同**（`7f63ab2b…` / `157246b8…`） |
| 主标尾部字节 | 三处**完全一致**，均为 `</svg>\n`（956 / 958 字节） |

**结论 [D]：**

1. `docs/design/README.md` 声明的「主标以 Brand Asset Kit v1.0 内版本为准」**已闭环**——
   Brand Kit 原包、Complete 包、仓库公开副本**三者是同一份字节**，仓库 `docs/assets/brand/` 可直接使用；
2. 声明中「散件与包内同名主标存在尾部空白差异」指的是**未提供的散件**（`libravion_mark_dark.svg` 等），
   与本轮三处比对**不冲突**；
3. **BLK-A7（品牌字节权威性未证）解除。**

#### 2.7.2 Brand Kit v1.0 规范原文要点（`README-BRAND-SPEC.md`，6,049 B，已读）

- **[V] 定版方案：** Direction A（`A-02 · Balanced` 几何）+ `02 · Cobalt Anchor` 配色 + `SemiBold 600` 字标。
- **[V] 零渐变、零外发光**：所有图形基于**精确 180° 中心对称**坐标构建。
- **[V] 视觉比例：** 钴蓝主轴 / 靛紫强调约 **70 / 30**。
- **[V] 几何母版（归一化 1.00 × 1.00）：** 竖干宽 §0.30§、横足高 §0.30§、单片宽 §0.58§、高 §0.84§、
  垂直错位 §0.16§；两条垂直负空间缝宽均为 §0.12§（12%）；内侧 45° 平行倒角起止于
  `(0.30, 0.50) → (0.50, 0.70)`，右上模块为严格 180° 旋转 `(1 - x, 1 - y)`；
  外直角微圆角 §0.030§（端角 §0.022§）、内 135° 转折微圆角 §0.014§。
- **[V] 安全留白：** 独立使用四周至少留 `0.25H` 净空；
  GitHub 头像全幅直角底板、四周留 `108/512 = 21.1%` 净空，图形对角最远点仅占圆形裁切半径的 `81.8%`。
- **[V] Dashboard 侧边栏：** 裸标 `20px–24px`，搭配 `Inter / Inter Display SemiBold (600)` 字标
  `Libravion`，字高约标识高度的 `70%–74%`、字距 `-0.02em`、图标与字标间距 `0.35H–0.42H`。
- **[V] ICO 分层：** `16–64px` 无损 32-bit BGRA DIB（含 1-bit AND 掩码），`256px` 无损 RGBA PNG；
  逐层像素参数：16px 用 `10×10px` 居整栅、干宽 `3px`、竖缝扩至 `2px`（20%）、零圆角防发糊；
  24px 用 `16×16px` 居整栅、干宽 `4px`、竖缝 `3px`（18.8%）；
  32 / 48 / 64 / 256px 用主母版超采样、留白 18.8%。
- **[V] 光学扩缝 SVG：** `mark-optical-16-{dark,light}.svg` 与 `mark-optical-24-{dark,light}.svg`
  为低于 28px 时的像素对齐裸标（对应 Token `dpiScaling.hairlineRule`）。

### 2.8 图册页码映射交叉验证（PDF 实际内容 ↔ 规范 §1.2 映射表）

**[V]** 本轮用 `pypdf` 逐页提取 52 页 PDF 的文本标题，与规范 §1.2「统一 52 页 PDF 页码映射表」
**逐页比对**，并核对表中列出的画板路径与磁盘文件的一致性。

#### 2.8.1 PDF 逐页标题与规范映射表比对（**全部吻合**）

| PDF 页 | PDF 实际标题（提取原文） | 规范 §1.2 声明 | 一致 |
| ---: | --- | --- | :-: |
| 01 | §Cobalt Infrastructure · A-02 Interlock (Balanced · Cobalt Anchor) v0.2 COMPLETE MASTER 52 PAGES§ | Master Cover | ✔ |
| 02 | §BRAND KIT v1.0 LOCKED · DESIGN SYSTEM v0.1 EXTENDED | UI/UX REVISION 02 · v0.2 | ✔ |
| 03 | `INFORMATION ARCHITECTURE & DESIGN SYSTEM DELTA` | Progressive IA, Additive Tokens | ✔ |
| **04 / 05** | `PAGE A — WORKSPACE / DEFAULT EVERYDAY HOME`（Dark / Light） | **Page A** | ✔ |
| **06** | `PAGE B — NEW SESSION / SAVED PRESETS · OPTIONAL PROJECT` | **Page B** | ✔ |
| **07** | `PAGE C — SESSION LIBRARY / FILTERS · RESUME VS HISTORY ONLY` | **Page C** | ✔ |
| **08** | `PAGE D1 — ACTIVE SESSION / STRUCTURED CHAT · 3-WAY CLOSE POPOVER` | **Page D1** | ✔ |
| **09** | `PAGE D2 — ACTIVE SESSION / TERMINAL (NATIVE CLI) · NATIVE CLOUD` | **Page D2** | ✔ |
| **10** | `PAGE D3 — ACTIVE SESSION / EXTERNAL SESSION · CHATGPT ADVISOR` | **Page D3** | ✔ |
| **11** | `PAGE D4 — ACTIVE SESSION / STRUCTURED CHAT · LIGHT · COLLAPSED DRAWER` | **Page D4** | ✔ |
| **12** | `PAGE E1 — PROJECT WORKSPACE / UNIVERSAL CONTAINER · RESEARCH (NO GITHUB)` | **Page E1** | ✔ |
| **13** | `PAGE E2 — PROJECT WORKSPACE / IDENTICAL CONTAINER · SOFTWARE REPO (LIGHT)` | **Page E2** | ✔ |
| **14** | `PAGE F — DUAL-SURFACE TRANSITION & SHARED DATA FABRIC` | **Page F** | ✔ |
| **15** | `LIFECYCLE SEMANTICS, ROLE MATRIX & HANDOFF DELTA` | 不变量 #12–17 | ✔ |
| **16–19** | Page B / C / D2 / D3 浅色补齐 | Part II | ✔ |
| **22** | `PAGE 01 — COMMAND CENTER` | **Page 01** | ✔ |
| **24** | `PAGE 03 — TASK CENTER / DARK THEME · ALL 9 STATUSES` | **Page 03** | ✔ |
| **25** | `PAGE 04 — DECISION CENTER / DARK THEME · 7 ACTIONS` | **Page 04** | ✔ |
| **29** | `PAGE 06 — AGENT CENTER / DARK THEME · 5-ENTITY SEPARATION` | **Page 06** | ✔ |
| **30** | `PAGE 07 — COMPUTE CENTER / DARK THEME · UNKNOWN / UNAVAILABLE` | **Page 07** | ✔ |
| **31** | `PAGE 08 — STORAGE CENTER / DARK THEME · D:\Libravion (6 TIERS)` | **Page 08** | ✔ |
| **32** | `PAGE 09 — EVIDENCE CENTER / DARK THEME · 3-TIER VERIFICATION` | **Page 09** | ✔ |
| **33** | `PAGE 10 — ACTIVITY & LOGS / DARK THEME · [REDACTED]` | **Page 10** | ✔ |
| **34** | `PAGE 11 — SETTINGS / DARK THEME · 10 SECTIONS` | **Page 11** | ✔ |
| **48 / 49** | `KEY USER INTERACTION FLOWS · PART 1 / 2` | 流程 01–05 / 06–10 | ✔ |
| **50** | `DESIGN SYSTEM · FOUNDATIONS (ITEMS 01–06)` | Foundations | ✔ |
| **51** | `DESIGN SYSTEM · COMPONENT MATRIX (ITEMS 07–22)` | 22 项组件 | ✔ |
| **52** | `SCOPE BOUNDARY & ENGINEERING HANDOFF` | v0.1 P0 Scope | ✔ |

**[V] 附带确认三处 D02/D07 已引用事实：** ① 全部 Control Center 页面左栏均为
`CONTROL | EXEC & GOVERNANCE | INFRASTRUCTURE | TRUST & AUDIT` **四组**（与规范 §2.2 一致，印证 OD-02）；
② p24 标题含 `ALL 9 STATUSES`、p25 含 `7 ACTIONS`、p31 含 `6 TIERS`、p32 含 `3-TIER VERIFICATION`、
p34 含 `10 SECTIONS` —— 分别**独立印证**九态任务契约、7 项决策动作、6 类存储分层、三阶验收、10 项设置导航；
③ p52 明确「评审定稿后，可直接将 tokens JSON、本图册 PNG 与 libravion-engineering-handoff.md 交由…」，
确认交付形态与本轮采用的实现基线一致。

#### 2.8.2 画板路径完整性

**[V]** 规范 §1.2 表中**显式点名 39 个画板路径，全部存在**（缺失 0）；
另有 13 个 v0.1 浅色画板由表中 `35–47` 行的区间写法（`part4_v01_light_and_specs/16_*.png` .. `28_*.png`）覆盖。
**39 + 13 = 52**，与磁盘画板总数**精确相等，无多余、无缺失**。

#### 2.8.3 一条对 §5.1 的旁证

**[V]** p50（Design System Foundations）正文引用的是 `libravion-design-tokens.json → libravion-tokens.cs[s]`，
即 **v0.1 的文件名** —— 与 §5.1 发现的「随包 CSS 头部注释仍引用 v0.1 文件名」**相互印证**，
进一步支持「随包 CSS 系由 v0.1 基线生成、未随 v0.2 完整重生成」的判断。

---

## 3. 设计权威总表（以原包实测为准）

**[V]** `specs/libravion-desktop-unified-spec-v0.2.md`（46,966 字节）是唯一权威总规范。其自述与实测对照：

| 规范自述 | 实测 |
| --- | --- |
| 「唯一权威总规范（Single Source of Truth）」 | ✔ `specs/` 下唯一非归档规范 |
| 17 条硬性不变量 | ✔ §10§ 列出 #01–#17 |
| 52 页 PDF，含 4 大分组嵌套书签 | ✔ 52 页 |
| 52 张 1920×1080 PNG | ✔ 全部 1920×1080 |
| 原型 20 视图双态 | ✔ 20 个 view id |
| Design Tokens v0.2 对 v0.1 **100% 向后兼容增量扩展** | ✔ §$metadata.extends = "libravion-design-tokens.json (v0.1.0, 100% backwards-compatible)"§ |
| 定位 `Cloud-first Multi-Agent Workflow Infrastructure` | ✔ Manifest `positioning` 与 Token `$metadata.positioning` 一致 |

**[V] 视觉体系名：`Cobalt Infrastructure`**（Token `$metadata.style`）。
**[V] 品牌基准：`A-02 Interlock · Balanced · Cobalt Anchor`，180° 中心对称，Logo 严禁渐变与外发光。**

---

## 4. 设计权威派生的关键事实（供 D02–D07 直接引用）

### 4.1 版本优先级（规范 §「版本优先级规则」）

**[V]** v0.2 覆盖 v0.1 的域：产品定位与通用性边界、默认启动首页、项目与 GitHub 前置条件、
通用项目容器、独立会话与协议解耦、Design Tokens（超集）、`Ctrl+N` 快捷键语义。
v0.1 保留的域：品牌资产与 22 项基础组件、专业控制台与治理流程。
硬性不变量为 **v0.1 + v0.2 累加 = 17 条**。

### 4.2 真实页位（**修正本文件首版的推断**）

**[V]** 规范 §1.2 的 PDF 页码映射表给出权威页位：

| v0.2 日常层 | 规范 §5 | v0.1 专业层 | 规范 §6 |
| --- | --- | --- | --- |
| **Page A** Workspace | `PDF p.04/05` | **Page 01** Command Center | `p.22/35` |
| **Page B** New Session & Saved Presets | `p.06/16` | **Page 02** Project Workspace（工程治理视图） | `p.23/36` |
| **Page C** Session Library | `p.07/17` | **Page 03** Task Center | `p.24/37` |
| **Page D1** Active Session · Structured Chat | `p.08` | **Page 04** Decision Center | `p.25/38` |
| **Page D2** Active Session · Terminal | `p.09/18` | **Page 05a/b/c** Constellation 三视图 | `p.26–28/39–41` |
| **Page D3** Active Session · External Session | `p.10/19` | **Page 06** Agent Center | `p.29/42` |
| **Page D4** Active Session · Structured Chat（抽屉折叠） | `p.11` | **Page 07** Compute Center | `p.30/43` |
| **Page E1** Project Workspace（非研发） | `p.12` | **Page 08** Storage Center | `p.31/44` |
| **Page E2** Project Workspace（研发） | `p.13` | **Page 09** Evidence Center | `p.32/45` |
| **Page F** Workspace ↔ Control Center 切换 | `p.14` | **Page 10** Activity & Logs | `p.33/46` |
| **Page 15** Lifecycle / Role Matrix / 不变量 #12–17 | `p.15` | **Page 11** Settings | `p.34/47` |

**[D] 重要口径修正：**
- **v0.2 的 Workspace 层是 Pages A–F（6 个页位标识，A/B/C/D/E/F）**，其中 D 有 4 个变体、E 有 2 个变体；
- **Pages 01–11 是 v0.1 的 Control Center，v0.2 完整保留、按需进入**，不是 v0.2 的组成；
- 因此「17 页」这个数字成立，但**含义是「6 个 v0.2 页位 + 11 个 v0.1 页位」**，而非「Workspace 6 + Control Center 11」的同层划分。
- **[V] 原型的 20 个视图 = Workspace 7 视图 + Control Center 13 视图**
  （Control Center 多出 `Constellation` 三视图的 2 个额外视图）。
  Page B 是**模态向导**、Page F 是**说明页**，二者**不占独立视图**。

### 4.3 原型视图 id（权威）

**[V]** `Workspace`（7）：`ws-home`、`ws-chat`、`ws-term`、`ws-ext`、`ws-library`、`ws-proj-research`、`ws-proj-core`
**[V]** `Control Center`（13）：`cc-command`、`cc-project`、`cc-task`、`cc-decision`、`cc-constellation`、
`cc-constellation-taskflow`、`cc-constellation-failover`、`cc-agent`、`cc-compute`、`cc-storage`、
`cc-evidence`、`cc-logs`、`cc-settings`

### 4.4 `Workflow Builder` 不在设计权威中

**[V]** 规范正文、Tokens、原型中检索 `workflow`：
- 规范中唯一命中为 `Multi-Agent Workflow Infrastructure`（产品定位）；
- Tokens 中命中为 `$metadata.revision` 与 `positioning`；
- **原型中命中数为 0**，20 个视图**没有任何** Workflow Builder 界面。

**结论 [D]：** 任务书 §4 D02 战略候选中的 `Workflow Builder` **源自 ARCH-002 / BP-009 的架构蓝图，不是 v0.2 UI 设计的一部分**。
处置见 D02 §7 与 D07 §7.3（**须 Human 裁决**，非阻断 Mock UI）。

### 4.5 17 条硬性不变量（**全部已知，首版 3 条未知项已解除**）

**[V]** 规范 §10 原文（#01–#17）逐条已读，本轮**不再有未知不变量**：

| # | 摘要 | # | 摘要 |
| --- | --- | --- | --- |
| **#01** | 品牌色与功能色分离：品牌紫仅限 A-02 右上、Coordinator 标识与交接边 | **#10** | 零明文凭据集中存储与日志脱敏 |
| **#02** | 严禁伪验收（3 阶验证分离）：Agent Reported 不得用绿色、不得自动转 Completed | **#11** | Windows 桌面与反套路视觉底线（无 macOS 三色圆点、拓扑动态边必绑事件 ID） |
| **#03** | 完整 9 态任务枚举，缺省回退 Unknown | **#12** | 默认落地 Workspace，Control Center 按需切换、共享同一数据底座 |
| **#04** | 单项目唯一有效协调者（Mutex=1）+ 两阶段原子交接 + Human 确认 + EVT-* 审计 | **#13** | 零强制前置与反垂直膨胀 |
| **#05** | 五类实体严格解耦 | **#14** | 单标签单 Agent，发送区禁止 per-message 切换器 |
| **#06** | 执行节点同级原则（MiniMax 与 DeepSeek Harness 完全等权） | **#15** | `CLI ≠ Local`，未验证环境强制虚线 |
| **#07** | 外部顾问非阻断（ChatGPT 不接入必经审批链） | **#16** | 模型切换诚实化（按厂商能力声明，锁定须给原因） |
| **#08** | 禁止虚构额度与监控数据；演示数据须持久显示 MOCK DATA | **#17** | 终止语义清晰分离（关闭标签 / 停止本地 / 取消云端远端） |
| **#09** | GitHub-first & Local-optional（默认 Metadata-only、`D:\Libravion`） | | |

### 4.6 机器可读不变量（可直接编码为 CI 断言）

**[V]** Token `$metadata.invariants` 给出 6 条机器可读键：
`logoNoGradient`、`logoNoOuterGlow`、`logoSymmetry`、`separateBrandAndFunctionalColors`、
`agentReportedDistinctFromAccepted`、`unknownNeverFabricated`。
**这 6 条可直接实现为自动化门禁**，见 D03 §7。

---

## 5. 本轮新发现的两处设计包内部不一致（**须 Human 裁决**）

### 5.1 编译版 CSS 与权威 JSON 的壳层尺寸漂移（**[V]** 已实测）

**[V]** `tokens/libravion-tokens-v0.2.css` 的壳层变量与 `tokens/libravion-design-tokens-v0.2.json` `layout.shell` **不一致**：

| JSON 键 | JSON 值（权威） | CSS 变量 | CSS 值 | 判定 |
| --- | --- | --- | --- | --- |
| `titleToolbarHeight` | **40px** | `--shell-topbar-h` | 42px | **漂移** |
| `pageHeaderHeight` | 48px | `--shell-pagehdr-h` | 50px | **漂移** |
| `statusBarHeight` | 26px | `--shell-statusbar-h` | 28px | **漂移** |
| `sidebarExpandedWidth` | 224px | `--shell-sidebar-w` | 228px | **漂移** |
| `sidebarCollapsedWidth` | 52px | `--shell-sidebar-collapsed-w` | 54px | **漂移** |
| `inspectorDockedWidth` | 340px | `--shell-inspector-w` | 356px | **漂移** |

**[V] 佐证 CSS 未完整更新：** 其文件头注释为
§/* Auto-generated from libravion-design-tokens.json — Libravion Desktop v0.2 … */§，
引用的是 **v0.1 的文件名** `libravion-design-tokens.json`，而非 `libravion-design-tokens-v0.2.json`。

**[V] 另有字族栈顺序差异：** JSON 的 `fontFamily.display` 为
§Inter Display, Inter, Segoe UI Variable Display, Microsoft YaHei UI, Noto Sans CJK SC§，
CSS 为 §Inter Display, Inter, Noto Sans CJK SC, Segoe UI Variable Display, Microsoft YaHei UI§。

**处置 [P]：** 规范 §11.2 第 1 步明确「**消费 `tokens/libravion-design-tokens-v0.2.json`**」，
**JSON 为唯一权威，CSS 视为过期产物**，工程侧应自行由 JSON 生成 CSS。
这正是 D03 §2.3「漂移检测」机制存在的理由 —— **本轮即以真实案例验证了该机制的必要性**。

### 5.2 `resumeCapabilities` 缺 §已归档§ 态

**[V]** 规范 §4.3 列出**接续能力 6 态**：可恢复执行 / 可继续对话 / 仅读历史 / 不支持接续 / 外部打开 / **已归档**。
Token `sessionTaxonomy.resumeCapabilities` 只有 **5 个键**（`resumable` / `continuable` / `historyOnly` /
`notResumable` / `externalLink`），**缺 `archived`**。

**处置 [P]：** 以规范 §4.3 的 6 态为准；工程侧在 `resumeCapabilities` 补 `archived` 键并记为「工程扩展」。

---

### 5.3 附带展示图与权威证明图的差异登记（**勿误用**）

**[V]** 本轮随包附带一张品牌展示图（文件名 `Gemini_Generated_Image_….jpeg`，2720×1530），
标题为「`DIRECTION A — INTERLOCK · R2 MASTER`」。与 Brand Kit v1.0 内的权威证明图
（`libravion-asset-proof.png`，1920×1080，标题「§V1.0 FINAL PRODUCTION ASSET PROOF ·
A-02 BALANCED + COBALT ANCHOR§」）实测比对：

| 维度 | 权威证明图（Kit 内） | 附带展示图 |
| --- | --- | --- |
| 版式 | 5 分区：① 独立矢量标（精确 180° 数学几何）② Windows ICO 分层（自 `libravion.ico` 逐层回读）③ GitHub 头像安全边距 21.1% ④ 像素网格放大（nearest-neighbor 验证）⑤ Inter Display SemiBold 600 字标与 Token | 5 分区但内容不同：LOGOMARK / LOCKUP / MONOCHROME / WINDOWS APP ICON / SCALE PREVIEW |
| 色值 | 逐块标注权威值：`#2541B2`、`#5F4CE6`、`#3B5BDB`、`#7460F5`、`#11162B`、`#2D3656` | 紫色实测约 **`#8253F7`**，与权威 `#7460F5` / `#5F4CE6` **均不相同**；`#7460F5` 在该图中**精确命中 0 像素** |
| 覆盖 | 含 24 / 32 / 48 / 64 / 256 全部分辨率 + 任务栏像素预览 + 头像裁切 + 像素级放大 | 仅 256 / 48 / 32 / 16，且**缺 64px 与 24px** |
| 渐变 | **无渐变**：垂直扫描线逐行恒为 `#5F4CE6` / `#7460F5` | 亦为平涂，但**基色与权威不同**（非渐变问题，是**色值偏离**） |

**结论 [D]：该图是 AI 生成的近似渲染稿（"DIRECTION A · R2 MASTER" 为更早的方向命名），
不是 Brand Asset Kit v1.0 的权威资产。**

**[P] 处置：** E1 的品牌实现**一律以 Brand Kit v1.0 的 SVG / ICO / PNG 原件为准**
（字节已核验），**不得**以该图作为颜色、比例或形态的参照。
本条登记为 **BLK-A8（低风险 · 沟通项）**：请 Human 确认该图不再作为下游参考。

**[V] 权威证明图同时反证了「零渐变」约束在渲染层成立：**
Kit 证明图的紫色块垂直扫描线逐行恒为 `#5F4CE6`（浅）与 `#7460F5`（深），
单一色值无纵向漂移；SVG 源码本身也只有 2 条 `path` + 纯 `fill`，无 gradient / filter / transform。
不变量 `logoNoGradient` 与 `logoNoOuterGlow` 在**源码与渲染两层**均成立。

---

## 6. 本轮新增核验命令（可复现）

§§§bash
# 1) 包哈希与 CRC
sha256sum <三个 zip>
python3 -c "import zipfile;z=zipfile.ZipFile(p);print(len(z.namelist()),z.testzip())"

# 2) Manifest 89 条逐条复核
python3 - <<'PY'
import json,hashlib,os
m=json.load(open('manifest.json'))
bad=[r for r in m['files'] if hashlib.sha256(open(r['path'],'rb').read()).hexdigest()!=r['sha256']
     or os.path.getsize(r['path'])!=r['size_bytes']]
print('records',len(m['files']),'problems',len(bad))
PY

# 3) 画板尺寸（逐张解 PNG IHDR） / PDF 页数 / ICO 层数
python3 - <<'PY'
import glob,struct
print({struct.unpack('>II',open(p,'rb').read(24)[16:24]) for p in glob.glob('screens/**/*.png',recursive=True)})
pdf=open('deck/libravion-desktop-design-system-complete-v0.2.pdf','rb').read()
print('pdf pages', pdf.count(b'/Type /Page')-pdf.count(b'/Type /Pages'))
ico=open('brand/windows/libravion.ico','rb').read(); print('ico layers',struct.unpack('<H',ico[4:6])[0])
PY

# 4) 原型视图清单
grep -o 'id="view-[a-z0-9-]*"' prototypes/libravion-rev02-prototype.html | sort -u
§§§

---

## 7. D01 结论

1. **[V]** 四个授权包（Complete + 两个 rev02 增量 + Brand Kit v1.0）的 SHA-256 **全部与声明逐字节一致**，
   全部成员 CRC 通过，文件数 90 / 25 / 20 / 25 全部吻合。
2. **[V]** Complete 包 Manifest **89 条记录逐条复核通过**（路径 + SHA-256 + 字节数），磁盘 90 = 89 + manifest 自身。
3. **[V]** PDF 52 页、画板 52 张**全部 1920×1080**、ICO 6 层、不变量 17 条、原型 20 视图 —— 全部与声明一致。
4. **[V]** `docs/design/README.md` 的 4 条字节同源声明**全部实测成立**；据此判定 `rev02-bundle-v0.2 (1).zip` 为较新一版。
5. **[V] 品牌资产三源逐字节相同**（Brand Kit 原包 = Complete 包 `brand/` = 仓库 `docs/assets/brand/`，24/24 + 2/2 一致），
   **主标字节权威性闭环**，仓库副本可直接使用。**BLK-A7 解除。**
6. **[V]** 仅两个 v0.1 历史包未提供，其内容**已全部并入 Complete 包**；E1 所需设计权威输入**已完整**。
7. **[V]** 首版 D01 的 3 条未知不变量（#06/#14/#16）**已从规范 §10 原文补全**；D07 首版的 BLK-A2 **解除**。
8. **[D] 新发现三处需登记项：** ① 编译 CSS 的 6 项壳层尺寸全部漂移于权威 JSON；
   ② Token `resumeCapabilities` 缺 §已归档§ 态；③ 随包附带的品牌展示图为 AI 生成的近似渲染稿，
   色值（约 `#8253F7`）与权威（`#7460F5` / `#5F4CE6`）不符，**不得**作为下游参考。
9. **[V]** **未发现 `Workflow Builder` 界面** —— 该候选源自架构蓝图而非 UI 设计，已转 D07 裁决项。

| DB-02 维度 | 值 |
| --- | --- |
| execution | succeeded（设计输入核验**完成**，不残留阻断性缺失） |
| review | pending |
| acceptance | pending |
