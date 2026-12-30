# Libravion 下一版 UI/UX 交付记录

负责人：MiniMax（UI/UX 与前端交互）
状态：独立 Draft PR，未合并、未签发、未安装、未发布。

## 1. 固定输入与产出

| 用途 | Commit | Git tree |
| --- | --- | --- |
| 工程基线（Kody 下一版候选，Build 539） | `f772196353ff0be7cd2d77b36183d63671ed4c27` | `22e79c05a64f507a676cb20f3d099f0893d405d3` |
| 本线产出 | `3dfd685e2b4627e8e8b4e9acc015a4ac596b9429` | `a55046f1af14f352b1b69e953e7050bd7e9d7c12` |
| 其中 apps/desktop 子树 | — | `d4049c20e13a8db4db359a2446e00860e5c3a743` |

分支：`minimax/next-personal-workbench-ux-49`（基于 `f7721963`）。
基线来源：Kody `kody1126:collab/next-personal-workbench-49`，即 [PR #71](https://github.com/waynewayne893/Libravion/pull/71) 的当前头。

## 2. 继承关系

- [PR #68](https://github.com/waynewayne893/Libravion/pull/68) 的视觉门禁、布局、键盘与公式增量已由 Kody 分三批引入（`65d44c3`、`10bf426`、`e7fee48`），本线逐文件核对后确认内容一致（harness、设计令牌、逃逸规则、无 Agent 文案均 0 差异），不再重复引入。
- #71 的公式解析比本线上一轮更严：同行 `$$…$$`、闭合公式块、Pandoc 金额规则、`US$10` / `10$` 拒绝、中文标点拒绝。**以 #71 为准**，本线未回退。
- [PR #72](https://github.com/waynewayne893/Libravion/pull/72)（AGY 开源资产）**未整体并入**，只在隔离区评估了其中一个组件，见第 6 节。

## 3. 本轮 UI/UX 改进

### 3.1 长对话的阅读位置会被记住（新增）

**问题**：离开一段长对话再回来，读者被丢回最新一条消息 —— 刚才读到哪儿没了。目标「长历史加载、滚动位置恢复」此前没有交付。

**做法**：按会话记住阅读位置（只有距离，以及当时是否在底部），再次打开时放回原处。

- 只记距离，不记内容；会话本身在本地库，这里不存任何正文。
- 当时就在底部的读者留在底部 —— 正在接的对话必须看得见最新一条。
- 当时往上读过一段的读者回到原处，内容变短时按当下可滚的范围收敛。
- 记忆是本次运行内的（跨启动只恢复界面状态，不恢复阅读位置）。

**证据**：浏览器实测，离开前 16464 → 回来后 16464；门禁在 Chromium 里复核同一路径（长对话 → 滚到中间 → 离开 → 回来 → 位置必须仍在）。单元测试三条覆盖纯逻辑。

**顺带查清的一件事**：审计里这条判据一开始一直红。根因是无头浏览器不产帧时滚动事件根本不派发，应用没机会知道读者在哪 —— 要一帧之后才读得到。这条已写进门禁。

## 4. 验收矩阵（最终树）

| 项目 | 命令 | 结果 |
| --- | --- | --- |
| 类型检查 | `npm run typecheck` | 通过（库类型仍受检查，未加 `skipLibCheck`） |
| 前端完整回归 | `npm test` | 788/788 通过 |
| 生产构建 | `npm run build` | 通过，3.2MB；产物哈希与移植前逐字节一致 |
| Chromium 视觉与交互矩阵 | `harness/ws03b-visual-audit.mjs` | 40 张截图；13 个界面 × 深浅 26 组对比度读数全部 ≥ 4.5:1；窄窗浮层 6 处；阅读位置、公式、搜索快捷键、AGY 拓扑各一条判据 |
| 窄窗布局矩阵 | `harness/narrow-window-check.mjs` | 87/87 状态通过 |
| macOS 原生矩阵 | `harness/webkit-matrix.mjs` | 23/23 状态通过（dpr=2，溢出 0，滚动条占位 0） |
| 视觉矩阵 | `harness/visual-matrix.mjs` | 0 问题 |
| 门禁自证 | 故障注入 | 表格单元格、账户说明、面板标题、方向键、芯片状态色分别注入后整轮变红，撤销后恢复 |

## 5. 界面覆盖与读数

| 界面 | 深色 | 浅色 |
| --- | --- | --- |
| 设置 · 通用 / 安全与权限 / 诊断 | 14 段 | 14 段 |
| 首页 · 会话 · 收件箱 · 额度中心 | 16 / 72 / 4 / 33 段 | 同 |
| 本机资源 · Agent 与账户 · 活动抽屉 | 2 / 99 / 17 段 | 同 |
| 会话搜索 · 会话整理 | 21 / 4 段 | 同 |
| 工作流 · 工作流上限档（32 节点）· 停止确认 | 26 / 176 / 71 段 | 同 |
| macOS 主机项目面（本地终端 / 项目资源 / GitHub 卡片 / 工程状态） | 39 段 | 同 |
| AGY 拓扑（隔离） | 14 段 | 14 段 |

最差一项 4.79:1。范围说明：扫的是阅读面；列表行内与禁用态的弱化文字不在其中，由拥有该表面的检查负责。

## 6. AGY 开源组件：评估与集成建议

详见 `docs/open-source/NEXT-VERSION-AGY-INTEGRATION.md`。要点：

- **PR #72 整体不并入** —— 它与 #71 在 `markdownParser.ts`、`unifiedSession.ts`、`sessionSearch.ts`、`workflow/*` 上重叠。#72 自己也写了冲突与集成方案。
- **只评估了 React Flow 工作流拓扑**：三者中唯一同时满足「只读」「不碰终端与文件写权限」「正是下一版要的」的那一个。移植到隔离区（`apps/desktop/harness/oss/`），**没有接进任何产品界面**，生产构建的产物哈希与移植前一致，包体没有变。
- **Meridian Atelier 适配**：React Flow 自带的外壳（背景点、缩放控件、连线、attribution）默认在深浅两套主题里都是外来物，已全部收进设计令牌。适配还抓到一处真实对比度问题：芯片下的状态小字沿用 muted 令牌，在该底色上只有 4.38:1，改为 secondary 后深色 7.14 / 浅色 8.29。
- **正式集成的两个前置条件**：① `@xyflow/react@13.1.0` 的发布类型与本仓库的 `exactOptionalPropertyTypes: true` 不兼容，#72 的解法是全局 `skipLibCheck: true` —— 那会停掉全仓库的库类型检查，**不建议**；本轮的隔离验证正是靠把移植件放在类型检查范围之外才没有削弱这道门禁。② 接线时列表仍是默认视图，拓扑是可选视图。
- **终端与编辑器维持 HOLD**：终端要 PTY（`REVIEWED_HUMAN_PTY: false`），编辑器要文件写入路径。这两条授权边界不因组件评估而改变。

## 7. 已知限制与待协作事项

| 事项 | 状态 | 需要谁 |
| --- | --- | --- |
| 五个 Agent 的真实安装、授权、连接、可对话状态 | 全部未验（客户端、账户、额度均未触碰） | Human 授权后由 Kody 配合 |
| 已安装应用的真实界面与更新/回退 | 未复验（本轮用 WKWebView 探针与无头 Chromium，不是装好的应用） | Astra / Human |
| 本机资源的技能与 MCP 实际清单 | 读不到：那一页要原生扫描才有内容，页面如实说「扫描未完成」 | Kody 补夹具或 Human 在真机核对 |
| AGY 拓扑的类型门禁 | 未决 | Kody / AGY / Human |
| 原生选文件器交互、实际远端查询 | 未验 | Human |

授权状态保持不变：**AUTH-B3 REJECTED**、**AUTH-B4-T1A HOLD**、**REVIEWED_HUMAN_PTY false**。本轮未合并正式 PR、未修改其他 Agent 的原始分支、未签发更新、未发布 Release、未替换正式应用、未改动真实用户数据、未发起付费请求。

## 8. 下一版本正式集成建议

1. **先把 AGY 拓扑接进 `workflow/Run.tsx`**，以「列表 / 拓扑」切换的形式，列表默认；类型门禁先解决，再谈接线。
2. **阅读位置按会话持久化到本地库**（现在只在本次运行内），与「界面状态跨启动恢复」一起做，两者共用同一份会话级存储。
3. **补齐真实客户端的界面验收**：五个 Agent 的状态卡、会话恢复、额度与失败反馈，在授权后逐项核对，本文第 4 节的读数与判据可直接复用。
4. **本机资源那一页**在真机上补测技能与 MCP 的清单、授权状态与检索；夹具侧可以先补一个不依赖原生扫描的清单源，让界面在开发期也有内容可读。

## 9. 复核方式

```sh
candidate=3dfd685e2b4627e8e8b4e9acc015a4ac596b9429
baseline=f772196353ff0be7cd2d77b36183d63671ed4c27
git rev-parse "$candidate^{tree}" "$candidate:apps/desktop"
git diff --stat "$baseline" "$candidate" -- apps/desktop/src apps/desktop/harness
git diff --check "$baseline" "$candidate"
cd apps/desktop && npm run typecheck && npm test && npm run build
```
