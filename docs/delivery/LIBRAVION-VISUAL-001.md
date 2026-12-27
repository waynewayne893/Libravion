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
