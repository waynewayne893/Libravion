# Meridian Atelier · 产品设计体系

> 适用范围：Libravion 桌面端全部界面（工作台、会话、工程工作台、Agent 与账户、额度中心、更新、设置）。
> 代码位置：`apps/desktop/src/design-tokens.css`（令牌层）→ `component-tokens.css`（组件令牌）→ `patterns.css`（可复用界面范式）。
> 本文是这套体系的**规范**，不是提案。任何新增界面必须复用这里的令牌与范式，不得自造颜色、圆角、字号或间距。

## 1. 五条原则

1. **单一色源**。界面里出现的每一个颜色都必须来自 `--lr-*` 令牌。组件样式表里出现字面量颜色即视为缺陷。
2. **两个强调色，各有职责**。**钴蓝**只表示主操作与当前选中；**黄铜**只表示治理（审批、权限、策略）。失败、未知、警告各用自己的状态色，不借用强调色。
3. **深浅同构**。深色与浅色定义同一组语义角色，切换主题只换值，不换结构。亮色是羊皮白纸面，暗色是炭墨无彩底。
4. **一处层级**。标题用 display 字族；正文、辅助、说明逐级降级；留白与字重表达层级，不用更多边框。
5. **可点击即 24px**。任何可交互元素的命中区域不小于 24×24（WCAG 2.5.8）；文字链用 `.control-link`，同样保持该尺寸。

## 2. 颜色

| 角色 | 令牌 | 暗色 | 亮色 | 用在哪 |
| --- | --- | --- | --- | --- |
| 主操作 | `--lr-color-brand-blue` | `#3B5BDB` | `#2541B2` | 发送、新建、选中态标尺 |
| 主操作悬停/按下 | `--lr-color-brand-blue-hover/-active` | `#4C6EF5` / `#314EC2` | `#1D3596` / `#172A7A` | 同上 |
| 治理强调 | `--lr-color-brass` | `#C9A227` | `#7A5D24` | 审批、权限、策略、风险徽标 |
| 画布 / 侧栏 / 面板 | `--lr-surface-canvas/sidebar/panel` | `#111010` / `#191817` / `#1E1C1B` | `#FBF8F2` / `#F7F3EB` / `#FFFCF6` | 页面骨架 |
| 内嵌面 | `--lr-surface-inset` | `#0C0B0A` | `#F1EDE3` | 输入框、气泡、代码块 |
| 文本三级 | `--lr-text-primary/secondary/muted` | `#F3F0EA` / `#B8B2A6` / `#8F8A80` | `#1E1B16` / `#4A443A` / `#6E6759` | 正文 / 辅助 / 说明 |
| 状态 | `--lr-status-*-fg/bg/border` | 见令牌表 | 见令牌表 | 运行、成功、警告、失败、未知、中性 |

规则：

- 状态一律**先有文字再有色**：`running / success / warning / danger / unknown / neutral` 各自有前景、底色与边框。
- **未知即未知**：不可获得的数据用 `--lr-status-unknown-*`（虚线边框），不得用中性色冒充已确认。
- 暗色底面保持**无彩**（通道差 ≤ 4，既有 token 契约要求）。暖意来自亮色纸面、黄铜与字族。若需暗色明显偏暖，须先改契约测试。
- 对比度由 `design-tokens.test.mjs` 强制：正文与辅助文字在所有底面 ≥ 4.5:1，状态 chip ≥ 4.5:1，焦点环 ≥ 3:1。

## 3. 字体

- 字体栈：`-apple-system / SF Pro / PingFang SC / Hiragino Sans GB / Microsoft YaHei UI / Noto Sans CJK SC`（`--lr-font-sans`）；等宽 `--lr-font-mono`。不下载 web font。
- 字号（`--lr-font-size-*`）：页面标题 21px · 区块标题 13px · 正文 13.5px · 表格 13px · 说明 12px · 徽标 11px。
- 行高：正文 1.55，标题 1.25，说明 1.45。
- 标题（h1/h2、页面标题）用 `--lr-font-display`；正文不用。
- 中英文混排：中文用同一字族的标点，不要手动加空格；英文副标小字号 + 大字距 + 弱化色。

## 4. 间距、圆角、动效、层级

- 间距刻度：`--lr-space-1..12`（4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48）。
- 圆角刻度：`--lr-radius-none/xs/sm/md/lg/xl/pill` = 0 / 3 / 4 / 6 / 8 / 12 / 9999。**任何界面上出现的圆角都必须在该刻度上**（窄窗口 harness 的 `controls.radiusOnScale` 强制）。
- 动效：`--lr-duration-fast 120ms` 用于交互反馈，`--lr-duration-normal 180ms` 用于面板，缓动 `--lr-ease-standard`。尊重 `prefers-reduced-motion`。
- 层级：卡片只有 1px 发丝边 + 圆角，**不加阴影**；浮层用 `--lr-elevation-*`；分隔线用 `--lr-border-subtle`。

## 5. 组件规则

| 组件 | 规则 |
| --- | --- |
| 主按钮 | 钴蓝填充，白字，圆角 `--lr-radius-sm`，最小命中 24px |
| 次级 / 芯片 | `.control-chip`：`--lr-surface-inset` 底 + 发丝边，悬停换 `--lr-surface-row-hover` |
| 文字链 | `.control-link`：`--lr-text-link` 色，inline-flex，最小高 24px |
| 输入 | `--lr-surface-inset` 底 + `--lr-border-default` 边；聚焦用 `--lr-border-focus` + 3px 柔光环 |
| 卡片 | `.lr-card` / `.alpha2-card`：单一发丝边，圆角 `--lr-radius-lg` |
| 状态 | `.lr-status` 配 `.is-ready/.is-running/.is-warning/.is-danger/.is-blocked/.is-governance/.is-unknown` |
| 空态 | `.lr-empty`：虚线框 + 标题 + 一句解释 + 一个前进动作 |
| 列表行 | `.lr-row`：标题省略、悬停底色、选中态带钴蓝左侧标尺 |
| 焦点 | 所有可交互元素 `:focus-visible` 均有 2px `--lr-border-focus` 轮廓 |

## 5b. 回答的阅读面（`Markdown.tsx` / `markdown.css`）

Agent 的回答由 `<Markdown value={answer} />` 渲染，规则：

- **只产出 React 元素，永不产出 HTML**：回答文本不能注入标记（`javascript:` 链接降级为纯文本，标签按字面显示）。
- 链接只允许 `http` / `https`，一律 `target="_blank" rel="noreferrer noopener"`。
- 围栏代码块带语言标签与「复制」按钮（`copyToClipboard`，复用既有剪贴板模块，不新增依赖）。
- 表格保持真实 `<table>` 语义，列宽不压缩时横向滚动，不撑破会话列。
- 标题从 `h3` 起算：**会话里的回答永远不占用页面的 `h1` / `h2`**。
- 流式安全：尚未闭合的围栏按代码块渲染，回答不会在打字过程中跳动。
- 字号、行高、圆角、边框全部取自令牌；阅读面自己管理间距，不继承 `white-space: pre-wrap`。

新增界面若要展示结构化内容，复用 `<Markdown>`，不要另写一套渲染。

## 6. 新增界面怎么用（工作流 / 工程工作台 / 多 Agent 管理）

直接用 `patterns.css` 的范式类，再组合既有组件类：

```tsx
<section className="lr-page">
  <header className="lr-page-head">
    <h1>工作流</h1>
    <p>一句话说明这里能做什么、当前能做什么。</p>
  </header>
  <div className="lr-toolbar">
    <button type="button" className="primary">新建工作流</button>
    <span className="lr-status is-governance">需审批</span>
  </div>
  <div className="lr-section">
    <h2 className="lr-section-title">最近运行 <small>3 项</small></h2>
    <div className="lr-card">
      <div className="lr-card-head">
        <strong>命名与接口评审</strong>
        <span className="lr-status is-running">运行中</span>
      </div>
      <p className="lr-card-body">真实状态，不编造。</p>
    </div>
  </div>
</section>
```

可用范式类：`lr-page` · `lr-page-head` · `lr-page-actions` · `lr-card` · `lr-card-head` · `lr-card-body` · `lr-toolbar` · `lr-status` · `lr-empty` · `lr-detail` · `lr-detail-facts` · `lr-row` · `lr-section` · `lr-section-title`。

规则：范式类只给结构与令牌，颜色、圆角、字号仍由既有组件类或令牌提供；**不要为新界面新增范式**，先扩展 `patterns.css` 并让现有界面复用。

## 7. 反模式

- 写死颜色（`#3B5BDB`、`rgba(...)`）、写死圆角（`7px`、`11px`）、写死字号。
- 用强调色表达状态，或用黄铜表示主操作。
- 用中性色表示"不知道"。
- 一屏里出现多层标题框、多个同色主按钮、堆叠的芯片行。
- 文字链做成小于 24px 的小字，或图标没有可访问名称。
- 在界面里出现工程术语（ACP、PID、Runtime ID、SQLite、fixture 等）；探针 `leakedTerms` 会拦。

## 8. 校验方式

| 检查 | 命令 |
| --- | --- |
| 令牌契约（命名、对比度、色相、焦点、动效） | `node --test apps/desktop/test/design-tokens.test.mjs` |
| 前端回归 | `npm test` |
| 视觉矩阵（尺寸 × 主题 × 溢出/重叠/术语） | `node apps/desktop/harness/visual-matrix.mjs --out <dir> --sizes 1440x900,1280x800,900x700` |
| 窄窗口行为与可访问性 | `node apps/desktop/harness/narrow-window-check.mjs --out <dir>` |

harness 入口必须加载与正式入口**相同的全局样式表**（`design-tokens.css` → `styles.css` → `alpha2-narrow-window.css` → `workbench.css` → `patterns.css`），否则测的是另一个产品。

### 字号刻度（type scale）

字号分两层：**原始刻度**与**语义名**。

原始刻度在 `design-tokens.css` 的 `--lr-type-*` 里，是产品真正用到的每一个字号（9 / 9.5 / 10 / 10.5 / 11 / 11.5 / 12 / 12.5 / 13 / 13.5 / 14 / 14.5 / 15 / 16 / 17 / 19 / 20 / 21 / 22 / 24 / 30 px）。语义名（`--lr-font-size-body`、`--lr-font-size-badge`、`--lr-font-size-page-title` …）指向刻度，因此改一处尺寸，全站跟着走。

规则：

- **功能样式表里的每个字号都必须是 `var(--lr-type-*)`**，不允许再写 `font-size: 12.5px`。`design-tokens.test.mjs` 的「every font size in the feature sheets comes from the type scale」会逐张表扫描并失败。
- 需要新尺寸时，**先加刻度**（`--lr-type-<值>`），再引用；不要在功能表里临时写字面量。
- 流体字号（如首页标题的 `clamp(21px, 4.6cqi, 30px)`）两端也走刻度：`clamp(var(--lr-type-21), 4.6cqi, var(--lr-type-30))`。
- 圆角同理走 `--lr-radius-*`；颜色只允许出现在 `design-tokens.css` / `component-tokens.css`。

> 令牌化只改机制，不改观感：改造后 `visual-matrix` 的 6 张截图与改造前**逐字节一致**。