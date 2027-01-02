# Universe 2.5D · Wave 2 交付证据

分支 `feat/universe-ux-wave2`（从 `feat/universe-ux-wave1` 的 `876a99d` 切出）。未合并、未推送。

## 改动的文件

| 文件 | 改动 |
| --- | --- |
| `src/universe/spatial.ts`（新增） | 空间舱的几何：`POD_WIDTH=248` / `POD_HEIGHT=130`、五种 Agent 主题色、连线实/虚/点线、坐标归一化、交接落位、提案虚影投影（纯函数） |
| `src/universe/podActions.tsx`（新增） | 舱体微操作条的上下文：宿主会话与空间交接 |
| `src/universe/ConstellationMiniMap.tsx`（新增） | 纯 SVG 迷你星图：按模板相对坐标归一化，按 Agent 着色，按类型区分实/虚/点线 |
| `src/universe/GhostPreview.tsx`（新增） | 提案虚影层：虚线轮廓、不可拖拽、不入 store、不落盘 |
| `src/universe/Planet.tsx` | 球体换成空间舱卡片（徽章 / 名称 / 状态胶囊 / 信息行 / 舱内微操作条）；四边中点各挂 source+target 两个锚点 |
| `src/universe/SpaceCanvas.tsx` | 节点尺寸随卡片；首次进入自动 `fitView` 居中（不覆盖用户保存的视口）；信息行取最近运行事件；承载虚影层 |
| `src/universe/Universe.tsx` | 删旧页脚、演示横幅改「样例数据」微胶囊、顶栏与 Dock 去重、一键交接、提案虚影状态 |
| `src/universe/Inspector.tsx` | 驾驶舱化：紧凑状态头 + 第一屏运行事实 + 底部可折叠「节点配置」 |
| `src/universe/Constellation.tsx` | 7 个内置星座与「我的模板」升级为可视化卡片画廊；提案变化上抛给画布 |
| `src/universe/CommandCenter.tsx` | 删掉与抽屉头重复的「指挥中心」标题 |
| `src/universe/SpaceManager.tsx` | 空间切换器补 `▾`，项目名收进悬停提示 |
| `src/universe/layout.ts` / `routing.ts` | 节点宽高与间距随卡片更新（248 × 130），路由判边同步 |
| `src/universe/universe.css` | 整张视觉重写：深空画布 `#090C14` / 精密图纸白 `#F5F7FB`、磨砂玻璃舱体、顶部流光带、2px 连线与脉冲虚线、磨砂微胶囊标签、驾驶舱样式 |
| `harness/universe.tsx` | 演示空间的初始视口改回默认值，让画布自己取景 |
| `test/universe-wave2.test.mjs`（新增） | 一键交接 / 迷你图归一化 / 提案虚影投影的单测 |
| `test/universe-layout.test.mjs` | 边界断言随卡片宽高更新 |
| `harness/universe-wave2-check.mjs`（新增） | 这四张截图的门禁 |

## 新增的测试项

- `test/universe-wave2.test.mjs`（14 项）：交接落位在右侧、被占位时向下退让、绝不落在会压住别的舱体的位置、未知源不落位；交接线是虚线；`planet/add` + `route/add` 两个既有动作能连出 `kind: 'handoff'` 的交接线；迷你图保持实例相对位置、丢掉指向不存在实例的线、每个 Agent 一个颜色、渲染出每个实例与每条关系；虚影保持方案形状、绝不指向不存在的实例、空方案为空、绝不写进空间。
- `harness/universe-wave2-check.mjs`：空间舱 248 × 130、顶部流光带是 Agent 主题色、徽章 34px；无旧页脚、无通栏黄条、顶栏 44px；顶栏不重复「聚焦」而 Dock 保留；空间居中构图（偏移 0px）；画布底色 `rgb(9,12,20)`；驾驶舱四块事实齐备、「打开会话」可用、节点配置默认折叠；交接菜单 5 个 Agent、交接后多一个舱体与一条交接虚线；7 张星座卡片各带一张迷你星图；提案虚影 3 舱 2 线且为虚线轮廓；运行态锚点 0 个可见、顶栏保留「刷新状态」而 Dock 不重复、Dock 改为「定位下一个需处理节点」、指挥中心不重复标题、画布底色 `rgb(245,247,251)`；820px 窄窗顶栏仍单行且不横向滚动；缩到 `far` 后舱体微操作条与信息行隐藏；控制台零报错零警告。

## 四张截图

　　这四张截图在 Track C 当前构建上重拍：画面是当前的紧凑空间舱（高 112，Wave 3 之后收窄），不是 Wave 2 当时的 130 高卡片；下表仍记录 Wave 2 当时的交付内容。

| 文件 | 内容 |
| --- | --- |
| `01-wave2-spatial-pod-dark-1280x720.png` | 深空画布 + 居中的 2.5D 空间舱 + 顶部流光带 + 底部悬浮 Dock，无旧底栏与通栏黄条 |
| `02-wave2-cockpit-handoff-dark-1280x720.png` | 选中空间舱：新版驾驶舱第一屏 + 舱内微操作条 + 一键交接生成的新舱体与 `handoff` 虚线 |
| `03-wave2-constellation-gallery-ghost-1280x720.png` | 星座 SVG 迷你星图画廊 + Agent 提案的画布虚影预览 |
| `04-wave2-run-and-light-1280x720.png` | 运行态清爽视图与浅色精密图纸主题；820px 窄窗断言见 `universe-wave2-report.json` |

## 已知限制

- 交接生成的新舱体不自动绑定会话与工作流节点，需人工在「节点配置」里关联。
- 自动居中的判据是「视口恰好等于默认值 `{0,0,1}`」：Wave 1 存过盘的空间（非默认视口）进入时不会重新取景，而是沿用当时保存的构图。
- 虚影是画布中央的预览层，与真实舱体重叠时需要靠虚线轮廓区分；它不参与缩放语义（`far` 仍会隐藏舱体细节）。
- `is-ghost` 预览只读取方案，不做布局冲突检查。
