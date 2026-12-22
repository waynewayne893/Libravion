# LIBRAVION-STABLE-S01-T2 · Deep Space Flight Deck Design Tokens

- 任务：Stage 01 Wave 1 · S01-T2
- 任务分支：`minimax/stable-s01-t2-design-tokens`（独立工作树 `worktrees/stable-s01-t2-design-tokens`）
- 输入基线：`154531891f9315f202c07b4da9b678766adb4a6d`（`v0.2.0-preview.4`）
- 范围：仅设计变量层与必要的基础样式映射；未改 Rust Runtime / ACP / IPC、会话状态机、认证与 Provider、SQLite/JSON 持久化、`Desktop.tsx`、依赖锁文件
- 未推送远端、未合入 `main`、未发布

## 1. 输入与缺失材料

| 输入 | 状态 |
| --- | --- |
| `libravion-design-tokens-v0.2.json`（v0.2 Complete，2026-12-12） | 本地设计归档可得，作为品牌、语义、环境、排版、间距、圆角、阴影、动效、层级的权威值 |
| `LIBRAVION-STABLE-TRANSITION-PLAN.md` v0.2 §3 | 唯一可得的 Flight Deck 方向摘要（石墨中性底色、克制蓝紫品牌、清晰语义色） |
| AGY / Claude Opus 5.5 设计评审原文 | **未找到**。Stage 00.3 归档已标注缺失；本轮另检索了可访问的 3 个云端会话（其中 `LIBRAVION开发` 已翻至最早消息，整段为 ORCA 复用研究）与本地设计包 v0.2，均无该评审原文；本轮不把任何值归因于该评审 |
| Preview.4 Human 实机验收记录 | **未找到**，同上 |

石墨中性色不在 v0.2 token 内（v0.2 深色是偏海军蓝）。本轮按已批准的 Flight Deck 方向，对每个深色表面**保持 v0.2 的相对亮度、去除色相**得到石墨值，因此 v0.2 记录的对比度关系不变。该推导是本轮工程决定，**待 Human 复核**；浅色主题保持 v0.2 原值未动。

## 2. Token 清单（`apps/desktop/src/design-tokens.css`）

命名统一为 `--lr-<group>-<role>[-<variant>]`，分原语层与语义层，组件层留给后续阶段。

| 组 | Token | 说明 |
| --- | --- | --- |
| 品牌 | `--lr-color-brand-blue` / `-hover` / `-active` / `-soft` / `-soft-border`、`--lr-color-brand-violet` / `-soft` / `-soft-border` | 蓝紫品牌强调色，深浅双值 |
| 石墨原语 | `--lr-color-graphite-950` … `-400` | 深色中性色阶（10 级） |
| 表面 | `--lr-surface-canvas` / `-titlebar` / `-sidebar` / `-panel` / `-elevated` / `-inset` / `-row-hover` / `-row-selected` / `-scrim` | 背景层级；选中态保留品牌色 |
| 边框 | `--lr-border-subtle` / `-default` / `-strong` / `-focus` | 含焦点环颜色 |
| 文字 | `--lr-text-primary` / `-secondary` / `-muted` / `-disabled` / `-on-brand` / `-link` / `-link-hover` | 正文、次级、弱化 |
| 语义状态 | `--lr-status-{running,success,verified,reported,warning,danger,neutral,unknown}-{fg,bg,border}` | **Error 语义色 = 规范命名的 `danger`**；`unknown` 另有 `-border-style: dashed` |
| 环境 | `--lr-env-{cloud,local,remote,external,github-truth}-{fg,bg,border}` | 执行环境四色与 GitHub 事实源 |
| 阴影 | `--lr-elevation-{flat,panel,dropdown,drawer,modal,toast}` | 深浅双值 |
| 间距 | `--lr-space-0` … `-12` | 4px 基准 |
| 圆角 | `--lr-radius-{none,xs,sm,md,lg,xl,pill}` | |
| 字体 | `--lr-font-{display,sans,mono}`、`--lr-weight-{regular,medium,semibold}`、`--lr-font-size-*`、`--lr-line-height-*` | 含字阶与字重体系 |
| 动效 | `--lr-duration-{instant,fast,normal,drawer}`、`--lr-ease-{standard,exit}` | |
| 层级 | `--lr-z-{base … tooltip}` | |
| 焦点 | `--lr-focus-ring-width` / `-offset` | 配合零特异度 `:where(:focus-visible)` 默认环 |
| 减少动态 | `@media (prefers-reduced-motion: reduce)` | 动画与过渡时长收敛到 1ms |

## 3. 现有主题映射

`styles.css` 与 `alpha2.css` 的 `:root` 变量块改为纯别名，不再自带颜色；浅色块不再需要（别名经 token 自动切换）。两份主题块的断言见 `test/design-tokens.test.mjs`。

| 现有变量 | Token |
| --- | --- |
| `--bg` / `--bar` / `--side` / `--panel` / `--inset` | `--lr-surface-canvas` / `-titlebar` / `-sidebar` / `-panel` / `-inset` |
| `--line` / `--border` | `--lr-border-subtle` / `-default` |
| `--hover` / `--selected` | `--lr-surface-row-hover` / `-row-selected` |
| `--ink` / `--sub` / `--muted` | `--lr-text-primary` / `-secondary` / `-muted` |
| `--focus` / `--accent` | `--lr-border-focus` / `--lr-color-brand-blue` |
| `--ready*` / `--running*` / `--warning*` / `--danger*` / `--blocked*` | `--lr-status-success` / `-running` / `-warning` / `-danger` / `-neutral` |
| `--cloud*` / `--local*` / `--purple*` / `--gray*` / `--green*` / `--amber*` | `--lr-env-cloud` / `-local` / `-remote` / `-external` / `--lr-status-verified` / `--lr-status-warning` |
| `--brand-*` | `--lr-color-brand-*` |
| `--radius-sm/md/lg` | `--lr-radius-md/lg/xl`（sm 保持 6px，md 10→8px，lg 14→12px） |
| `--font-sans` / `--mono` | `--lr-font-sans` / `-mono` |

为满足 AA 而做的规则级映射（均在既有主题 CSS 内）：

- `.control-link`、Agent 徽章、更新通道激活态的品牌色文字 → `--lr-text-link`（品牌色直接作文字在石墨底上仅 2.6–3.9:1）
- `.alpha2-composer:focus-within` 与三处 `:focus-visible` 轮廓 → `--lr-border-focus`
- `.chat article small`、`.section-title button:hover` 的 `--focus` 文字用法 → `--lr-text-link`
- `.primary:hover` 去掉 `brightness(1.12)`，改用 `--lr-color-brand-blue-active`（原亮化后白字低于 4.5:1）

## 4. 对比度实测（WCAG 2.x 相对亮度公式）

深色（石墨）：

| 组合 | 最低值 | 判定 |
| --- | --- | --- |
| 正文 / 次级 / 弱化 / 链接 × 六个基础表面 | 14.70 / 7.83 / 4.55 / 5.43 | AA 通过 |
| 正文 / 次级 × 悬停行、选中行 | 13.13 / 7.00 | AA 通过 |
| 弱化文字 × 悬停行、选中行 | 4.44 / 4.06 | **未达 4.5**（见第 6 节） |
| 状态色前景 × 自身底色（8 组） | 6.02 | AA 通过 |
| 环境色前景 × 自身底色（5 组） | 6.09 | AA 通过 |
| 品牌底上的文字（常态 / hover） | 5.42 / 6.69 | AA 通过 |
| 链接色 × 品牌软底（蓝 / 紫） | 5.02 / 5.23 | AA 通过 |
| 焦点环 × 全部表面 | 3.92 | 非文字 ≥3 通过 |

浅色（v0.2 原值）：

| 组合 | 最低值 | 判定 |
| --- | --- | --- |
| 正文 / 次级 / 弱化 / 链接 × 六个基础表面 | 16.25 / 8.15 / 5.01 / 7.36 | AA 通过 |
| 弱化文字 × 悬停行、选中行 | 5.34 / 4.97 | AA 通过 |
| 状态色前景 × 自身底色 | 4.84 | AA 通过 |
| 环境色前景 × 自身底色 | 5.17 | AA 通过 |
| 品牌底上的文字（常态 / hover） | 8.48 / 12.74 | AA 通过 |
| 焦点环 × 全部表面 | 7.29 | 通过 |

`--lr-text-disabled` 在深色表面为 2.32–2.87：WCAG 1.4.3 对失效控件不适用，按豁免记录，未改动。

以上数值由 `test/design-tokens.test.mjs` 从实际发布的 token 文件解析并断言，不是手算值。

## 5. 检查与证据

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck`（`tsc --noEmit`） | 通过 |
| `npm run build`（`tsc --noEmit` + vite build） | 通过，退出码 0 |
| `npm test` | 默认并行：248 项中 247 通过，唯一失败为 `release-policy.test.mjs:79` 的 `mkdtemp` EPERM，改动前基线同样失败。同一提交以 `node --test --test-concurrency=1` 串行运行 **248/248 全部通过**；该文件单独运行 6/6 通过（默认 TEMP 与覆盖 TMP 均通过）。判定为本机并行运行下的环境性问题，与本轮 CSS 无关；根因未进一步定位 |
| 新增 `test/design-tokens.test.mjs` | 11 项全部通过 |
| 窄窗与浮层 | `alpha2-narrow-window.test.mjs` 全部通过；`floatingLayer.tsx` 未改动 |
| 视觉证据 | `node harness/narrow-window-check.mjs`（真实 Chrome/Edge，1440×900、1024×768、800×560）：**87 个状态、0 个失败**，其中 `focus.ringVisible`、`focus.ringNotClipped`、`floating.paletteEdge`、`overflow.*`、`composer.notCovered` 全部通过；截图与 `results.json` 落在 `reports/narrow-window/s01-t2-tokens/`（该目录被 `.gitignore` 忽略，不入库） |

未运行与本轮无关的 Rust 与数据库测试。

## 6. 已知缺陷与剩余风险

1. 深色弱化文字在悬停行（4.44:1）与选中行（4.06:1）低于 AA，**且已确认真实渲染**：`.agent-picker-item-text small`（Agent 选择器悬停/选中项内的状态说明，`AgentPicker.tsx:137`、`:151`）与 `.alpha2-dock-profile-settings kbd`（底部设置按钮悬停时的快捷键提示，`AgentBottomDock.tsx:115`）都在悬停/选中底色上使用 `--lr-text-muted`。该值继承自 v0.2 的 `text.muted` 与行状态底色，本轮未改规范值；测试把这两个数值钉住，避免静默漂移。修法（提亮 muted 或在这两种状态改用次级文字）会改动设计规范值，**需 Human 决定**。
2. 石墨表面值是本轮推导，不是设计包内的值，待 Human 复核。
3. 外观变化：深色表面由海军蓝转为石墨；品牌色文字改为链接蓝；主按钮 hover 由提亮改为加深；`--radius-md/lg` 收紧 2px；原先半透明的品牌软底改为规范实色。
4. 组件层未建：规则里仍有硬编码颜色（`alpha2.css` 48 处、`styles.css` 70 处、`engineering.css` 1 处十六进制），排版与层级 token 已备但规则仍用字面量。
5. 未做真实 WebView2 实机验收，仅有 headless Chrome/Edge 的 harness 证据。
6. 本机系统 npm 损坏（`pacote` 缺文件），本轮用便携 Node 工具链执行 `npm ci`；锁文件未改动。

## 7. 与 S01-T6 的衔接

- S01-T6 可直接消费 `--lr-*` 语义层；组件层（按钮/输入/徽章/抽屉尺寸）与 `packages/design-tokens` 生成器尚未建立。
- 设计包 token JSON 入库与 `tokens.lock.json` 仍需 Human 确认（D03 §8.3），本轮只交付 CSS token，不含生成器与 JSON 副本。
- 侧栏、输入框、设置页重构属于 S01-T6；本轮未提前实现。F16 Context Compaction 与 Track B 未触及。
- 布局常量（`--alpha2-rail`、`--alpha2-drawer` 等）本轮保持原值，避免影响窄窗与浮层安全机制。
