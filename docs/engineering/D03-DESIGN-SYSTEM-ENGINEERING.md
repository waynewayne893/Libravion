# D03 · Design System 工程方案（Design System Engineering）

> 任务：`LIBRAVION-ENG-E0-002` · Attempt 2 · 执行者：DeepSeek Harness（DSH）
> 状态：**DSH Attempt 2 重建稿**（MiniMax Attempt 1 对应文件未恢复）
> 输入基线：`c204d52f457cfc73dd2395f5c820ae81cd96f84c`（`main`）
> 设计依据：v0.2 Complete（ZIP SHA-256 `c243d0d5…e5f`）+ `tokens/libravion-design-tokens-v0.2.json`
> 生成日期：2026-12-13
> DB-02：`execution=succeeded`（方案候选）· `review=pending` · `acceptance=pending`

## 1. 目标与硬约束

把已验证的 v0.2 Tokens 转成单一事实源的工程实现方案，保证：

- 17 条硬性不变量在组件与构建层可检查（见 [D02 §8](D02-PAGE-INTERACTION-INVENTORY.md#8-交互验收映射与-d07-对接)）。
- 深/浅双主题、`100%–200%` DPI、`1366×768` 紧凑窗口均不横向溢出。
- 禁止在业务样式中硬编码品牌色；Token 漂移可在 CI 拦截。
- 未知/未验证状态一律可渲染为 `Unknown / Unavailable`（虚线），不被误当成成功。

**非目标**：本文件不创建代码脚手架、不安装依赖、不生成 UI 组件；仅定义实现契约与验收方式。

## 2. Token 三层架构

```
v0.2 JSON (权威字节)          生成器                产物
├─ color / typography     →  build-tokens.mjs  →  tokens.css (CSS Custom Properties)
├─ spacing / radius       →                     →  tokens.ts (类型化常量)
├─ elevation / layout     →                     →  tokens.schema.json (运行时校验)
├─ component / motion     →
└─ statusMapping          →  status-maps.ts
```

### 2.1 层级约定

| 层 | 示例 | 规则 |
| --- | --- | --- |
| Primitive | `--lr-color-blue-600`、`--lr-space-4`、`--lr-radius-md` | 只由生成器产出，业务代码禁止直接引用十六进制/魔法数值 |
| Semantic | `--lr-surface-1`、`--lr-text-secondary`、`--lr-border-subtle`、`--lr-status-unknown` | `[data-theme="dark"] / [data-theme="light"]` 分别映射 |
| Component | `--lr-button-height-md`、`--lr-table-row-default`、`--lr-drawer-width` | 从 `component`/`layout` 域生成，组件内只消费本层 |

### 2.2 主题与状态映射

- 主题切换只改根节点 `data-theme`，不重建组件树；首帧读取本地偏好（避免闪烁）。
- `$metadata.defaultTheme` 与 `defaults` 共同约束默认值：本地根目录 `D:\Libravion`、添加项目默认不克隆（`cloneOnAddProject=false`）、单项目单活跃协调者、ChatGPT 非必经审批、禁止明文凭据库。
- `statusMapping` 必须原样映射为 UI 状态枚举，不得自行扩展语义：

| 域 | 键数 | 关键约束 |
| --- | ---: | --- |
| task | 9 | `Draft/Ready/Running/Waiting Approval/Blocked/Review/Completed/Failed/Unknown`；缺省回退 `Unknown` |
| verification | 5 | `Agent Reported(tier=1, countsAsAccepted=false)`；`Evidence Verified(tier=2, false)`；`Human Accepted(tier=3, true)`；`Unverified(dashed)`；`Blocked/Mismatch(danger)` |
| coordinator | 6 | `Active/Standby/Degraded/Low Quota/Failover Pending/Handed Off/Unavailable` |
| scopeTag | 3 | `P0 / v0.2+ / R&D` |

### 2.3 版本与漂移控制

- 仓库内固定一份**只读副本** `packages/design-tokens/source/libravion-design-tokens-v0.2.json`，并在 `tokens.lock.json` 记录 SHA-256 `c243…` 包内同名文件哈希 `e517162d…`。
- CI 校验：源 JSON 哈希 = lock；生成产物 = 重新生成后的字节；业务代码中无品牌色十六进制字面量。
- 设计包升级时：先更新设计索引与 lock，再改生成器；禁止手改生成产物。

## 3. Token 域与实现映射

| 域 | 关键值 | 工程映射 |
| --- | --- | --- |
| color.brand | Blue `#2541B2/#3B5BDB`；Violet `#5F4CE6/#7460F5`（严格受限） | `--lr-brand-blue`、`--lr-brand-violet`；Violet 仅允许 `A-02`、Coordinator、交接边 |
| color.semantic | dark/light 各含 `bg/border/text/functional/environment` | 语义变量；环境四色 + GitHub 事实源 |
| typography | Inter / Inter Display / 等宽；12 级字阶；中文回退 Segoe UI Variable → Microsoft YaHei UI → Noto Sans CJK SC | `--lr-font-*`、`--lr-text-*`；表格/额度/路径强制 `tabular-nums` |
| spacing | `baseUnit=4px`，0/1/2/3/4/5/6/8/10/12 | `--lr-space-*` |
| radius | none/xs/sm/md/lg/xl/pill + Windows 图标比例 | `--lr-radius-*` |
| elevation | dark/light 各 flat/panel/dropdown/drawer/modal/toast | 阴影变量；禁止霓虹/重毛玻璃 |
| layout.shell | 顶栏 40、页头 48、状态栏 26、侧栏 224/52、检查器 340/400、内容最小 720 | AppShell 网格常量 |
| layout.workspace | rail 238/54、标签轨 36、抽屉 332、聊天列 780、首页 960 | Workspace 布局常量 |
| layout.breakpoints | ≤1440 / 1441–1679 / ≥1680 | 容器查询/媒体查询三档 |
| layout.dpiScaling | 100/125/150/175/200%；最小窗口 1120×680；1 逻辑 px 边框 | `rem`/逻辑 px；不锁死窗口高度 >720 |
| zIndex | base 0 → tooltip 90 | 层级常量，禁止随意 z-index |
| component | button 26/32/36；input 28/32/36；table 32/34/40/48；badge 20；modal 440/580/760；toast 340；icon 1.5px | 组件尺寸变量；禁止逐组件重复定义 |
| motion | 60/120/180/220ms；`cubic-bezier`；尊重 `prefers-reduced-motion` | 过渡工具；减动效时置零 |

## 4. 组件工程清单

### 4.1 目录与包边界（PROPOSED）

```
packages/
├─ design-tokens/            # 源 JSON + lock + 生成器 + 产物 + 漂移测试
├─ ui/                       # 无业务状态的展示组件
│  ├─ foundations/           # color/type/space/radius/elevation 展示与校验
│  ├─ primitives/            # Button/Input/Select/Tabs/Table/Badge/...
│  ├─ overlays/              # Modal/Drawer/Sidebar/Toast/Tooltip
│  └─ session/               # TabStrip/ModeSwitcher/PillSet/ClosePopover/PTYFrame
└─ feature-ui/               # 页面级组合（Pages A–F、01–11），只消费 ui + workbench provider
```

### 4.2 组件与 Token 约束

| 组件 | 必测状态 | 不可违背 |
| --- | --- | --- |
| Button | primary/secondary/ghost/danger/warning-outline + loading/disabled | 尺寸 26/32/36，圆角 6；焦点环用品牌蓝 |
| Input/Select | 默认/焦点/错误/只读/禁用/多选 Chip | 错误附原因；路径等宽 |
| Tabs | underlined/segmented | 2px 蓝激活条；拓扑固定 segmented |
| Table | 空态/加载/错误/选择/J-K 导航 | 表头 32 吸顶；`tabular-nums` |
| Badge/Status | 9 任务态 + 5 验证态 + 6 协调者态 | 图形+文本双编码；未知虚线；Agent Reported 非绿 |
| Modal/Drawer | 打开/关闭/Esc/焦点陷阱 | 宽度 440/580/760/920；Drawer 332/340/400 |
| Toast/Tooltip | info/success/warning/error | error 不自动消失；Tooltip 不放链接 |
| Empty/Loading/Error/Disabled | 局部骨架/错误原因码/禁用说明 | 禁止全屏粗暴遮罩 |
| TabStrip | 运行/等待/失败/关闭 | 单标签单 Agent；状态点；关闭 3 向 |
| PTYFrame | 本地/云端/远端 | 非本地警告条；无 macOS 三色点；复制脱敏 |

### 4.3 无障碍与视觉门禁

- 正文对比度 AA ≥ 4.5:1；状态色同时提供图形/文字，不单靠颜色。
- 键盘可达：所有可交互元素可 Tab 到达；表格 `J/K/Enter`；`Esc` 关闭浮层；`[`/`]` 折叠。
- `prefers-reduced-motion` 时禁用非必要动画；Toast 不进无限循环。
- 字号下限：正文 13px；表格/决策说明中文 ≥ 11px；中文标签禁止大写转换与过大字距。

## 5. 构建与测试管线（PROPOSED）

| 阶段 | 工具/方式 | 门禁 |
| --- | --- | --- |
| Token 生成 | Node 脚本读 JSON → CSS/TS/Schema | 字节级可复现；lock 哈希一致 |
| 类型检查 | `tsc --noEmit`（strict） | 0 error |
| 单元/组件 | Vitest + Testing Library | 状态矩阵覆盖 |
| 视觉回归 | Playwright 截图：1920×1080、1366×768（150%）、Dark/Light | 关键页面/组件快照 |
| 无障碍 | axe-core | 0 critical |
| 静态检查 | 禁止品牌色字面量、禁止魔数尺寸、禁止 per-message Agent 选择器 | 违规即失败 |
| 不变量检查 | 9 态/5 验证态/6 协调者态枚举快照 | 与 Tokens 一致 |

> 以上管线仅在 E1 编码获授权且代码落库后启用；本轮不创建 workflow 文件。

## 6. 与 17 条不变量的对应

| 不变量 | 工程实现点 |
| --- | --- |
| #01 | 品牌蓝/紫独立变量；Violet 使用白名单 lint |
| #02 | `countsAsAccepted=false` 的类型约束；`Completed` 仅由验收链触发 |
| #03 | 9 态枚举 + `Unknown` 回退 |
| #04 | 协调者 Mutex 由状态层（D04）保证，UI 只读 |
| #05 | 五实体独立类型，不做厂商名硬编码 |
| #06 | 节点色/尺寸同级，无主辅样式 |
| #07 | ChatGPT 仅 `ExternalSession` 组件，无审批入口 |
| #08 | `UnknownBadge` 组件强制虚线 + `MOCK DATA` 水印 |
| #09 | 项目卡显示 `Metadata-only`，不自动克隆 |
| #10 | 日志/导出组件统一 `redact()`；无明文凭据输入 |
| #11 | 标题栏 `─ □ ×`、几何图标、事件 ID 必填 |
| #12 | 默认路由 `/workspace`，Control Center 按需 |
| #13 | 空态可直接开会话，不强制项目 |
| #14 | 会话类型含 `agentId` 单值，发送区无 Agent 选择器 |
| #15 | PTYFrame 强制环境条；非本地禁止“本地”措辞 |
| #16 | 模型选择器按 `supportsMidSessionSwitch` 渲染 |
| #17 | 关闭/停止/取消三个独立动作与文案 |

## 7. 交付物（E1 编码阶段）

1. `packages/design-tokens/`：源 JSON 副本、lock、生成器、CSS/TS 产物、漂移测试。
2. `packages/ui/`：22 项基础组件 + 5 项会话原语 + 状态矩阵测试。
3. `docs/engineering/`：本方案、组件验收清单与设计走查记录。
4. 视觉回归基线：关键页 Dark/Light、1920×1080 与 1366×768@150%。

## 8. 风险与待决

1. 设计包无 `.fig/.sketch`，组件细节需以 Spec + 52 画板 + 原型三轮走查补齐。
2. 字体许可（Inter 等）与 Windows 回退需在分发前审计。
3. Token 副本入库需 Human 确认（设计包本身不入库，但 Token JSON 需要固定副本供构建）。
4. Spec §12 的 8 项开放决策影响组件默认值，需先拍板（见 [D07](D07-ACCEPTANCE-BLOCKER-REGISTER.md)）。
5. 视觉回归基线的宿主/浏览器版本需固定，否则截图漂移。

## 9. DB-02 记录

| 维度 | 状态 | 说明 |
| --- | --- | --- |
| execution | `succeeded` | 方案级输出，无代码、无依赖安装 |
| review | `pending` | 需独立复核 Token 映射与组件覆盖 |
| acceptance | `pending` | Human 最终验收 |
