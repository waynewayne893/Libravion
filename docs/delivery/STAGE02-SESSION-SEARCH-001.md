# Stage 02.7 · 已加载会话的只读搜索

[任务 #39](https://github.com/waynewayne893/Libravion/issues/39) · LIBRAVION-STAGE02-COLLABORATOR-001 · kody1126 · 2026-12-26 UTC

## 范围与基线

[Stable Transition Plan v0.2 第 73–87 行](https://github.com/waynewayne893/Libravion/blob/3741ee8cccd3ef680b5fca32dd9b692409d94b54/docs/planning/LIBRAVION-STABLE-TRANSITION-PLAN.md#L73-L87) 的 02.7 覆盖搜索、移动、归档和恢复。本包只认领搜索。按[调度变更](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8085458377)开展独立前置开发。[ZCode 在 #38](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8086303040) 确认找回原件并保留本包的文件范围。

- 唯一父基线为 [Mac Foundation 冻结提交](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8086068473) `c191bea44265433313ee2bbe2c133a92e620b4c1`。复用 Windows 已有的统一会话、Agent 名称和设计 Token。未合入 [Provider 离线候选](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8086069316)。
- 独立分支 `collab/stage02-session-search-001`。首版 `3de9f4c8d4b54d94ffeae8a15d8496507affdb20`，最终代码 `f5e66c1daada0d7afe5c4d72acacc766c69aa495`。代码树 `1bdc6560f102644bb92d9e7c78ff926dbc883044`。本记录作为后续独立文档提交。远端交付和人工验收以 #39 的最新回执为准。

下表按依赖拆分同一小阶段的不同工作，仅用于本次选包。跨节点排期由 #38 跟踪。

| 类别 | 本次判断 |
| --- | --- |
| A · 可独立开发 | 02.7 已加载会话搜索。02.2 的纯分组逻辑和 02.8 的独立键盘交互也可脱离在线环境验证。 |
| B · 限稳定接口和合成数据 | 02.1 普通与项目会话视图、02.2 新建后导航、02.3 公开执行事件展示、02.4 活动中心视图、02.7 移动与归档恢复预览、02.8 账户设置的离线状态。 |
| C · 等待准入或正式集成 | 02.1–02.4 真实执行及停止恢复、02.5 原生连接与认证、02.6 账户与真实额度计费、02.7 依赖存储契约的正式写入、02.9 实际使用验收与发布。 |

## 用户可验证的行为

| 新增文件 | 职责 |
| --- | --- |
| `apps/desktop/src/sessionSearch.ts` | `createSessionSearch(sessions, projects)` 为当前快照构造内存搜索函数。只匹配标题、项目名、Agent 显示名和徽标。 |
| `apps/desktop/src/SessionSearchDialog.tsx` | 独立原生对话框、键盘和指针操作、组合输入保护及无结果提示。 |
| `apps/desktop/src/sessionSearch.css` | 复用现有主题及组件 Token。滚动仅作用于结果区。 |
| `apps/desktop/test/stage02-session-search.test.mjs` | 合成数据与组件回归。 |
| `docs/delivery/STAGE02-SESSION-SEARCH-001.md` | 本记录。 |

空查询保持原序。NFKC 归一化与小写转换后按空格拆分，多个词须在同一会话中全部命中。按标题完全匹配、前缀、标题含全部词、跨字段匹配依次展示，同级沿用宿主顺序。首批渲染 40 行，滚动或方向键可继续，检索覆盖整个传入数组。

选中项跟随 `UnifiedSession.key`。同名同项目且同 Agent 的结果显示组内编号，重排不会改变编号。组成员增减时可能重编号，它不作为持久标识。键值不展示、不参与文本匹配。选中项消失后需要重新选择，组合输入、长按回车和无匹配时不会误开其他会话。

## 宿主边界

宿主在打开期间挂载 `SessionSearchDialog`，传入 `sessions`、`projects`、`onSelectSession` 和 `onClose`。选择时返回最新的原始会话对象，然后请求关闭。宿主负责卸载、导航及焦点交接。未改动 `Alpha2App.tsx` 的现有入口、共享契约、依赖、IPC 或数据表。

`apps/desktop/src-tauri/src/store.rs:319` 的 Codex 查询按所选项目过滤。`apps/desktop/src/Desktop.tsx:1298–1329` 另合入可见的后台来源及宿主快照。搜索不到未加载的历史记录或消息正文。组件不读路径、停止令牌、私有记录或凭据，不持久化搜索词，不请求模型。

## 实施者验证

macOS ARM64，Node 24.18.0，npm 11.16.0。使用锁定依赖和隔离的 npm 环境。以下验证在仓库根目录运行，回归统计包含专项测试。

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `npm ci --ignore-scripts --no-audit --no-fund` | 0 | 安装锁定的 26 个包，未修改锁文件。 |
| `npm run typecheck` | 0 | TypeScript 无错误。 |
| `node --test apps/desktop/test/stage02-session-search.test.mjs` | 0 | 8 通过，0 失败，0 跳过。 |
| `node --test --test-concurrency=1 apps/desktop/test/stage02-session-search.test.mjs apps/desktop/test/stable-s01-ws03b-design-shell.test.mjs apps/desktop/test/alpha2-unified-workspace.test.mjs apps/desktop/test/design-tokens.test.mjs` | 0 | 71 通过，0 失败，0 跳过。 |
| `npm run build` | 0 | 现有桌面 Web 前端构建通过。独立组件另行打包验证。 |
| `git diff --check c191bea44265433313ee2bbe2c133a92e620b4c1 f5e66c1daada0d7afe5c4d72acacc766c69aa495` | 0 | 仅 4 个新增代码与测试文件，无空白问题。 |

现有 Vite 测试工具尝试监听 24678 端口时遇到沙箱 `EPERM`，同时有 `react-test-renderer` 弃用提示。测试通过 SSR 加载实际 TSX 并执行断言，无需该端口，未放宽权限。

独立预览使用同一组件、原主题和 9 或 120 条合成记录。浏览器中确认「飞行 周报」组合过滤、无结果回车无动作、Esc 返回触发按钮、跨批次选中第 42 条及直接搜索第 120 条。360×480 下切换深浅主题，输入「周报 独立会话」后可选中“同名 2”。按 Token 的 sRGB 相对亮度计算，深色和浅色各 9 组文本的最低对比度为 7.00∶1 和 8.15∶1，焦点及选中标记各 2 组最低为 3.92∶1 和 7.29∶1。

## 独立工程复核

同一位独立 Agent（search_acceptance，未参与实现）从固定提交导出源码，在独立目录用 `npm ci --offline --ignore-scripts --no-audit --no-fund` 安装 26 个锁定包，退出码 0。首版复核指出完全同名时缺少可见区分。实现者补充编号和回归后，复核者从最终代码 SHA 刷新全部四个文件，逐一比对字节。

| 最终复核命令 | 退出码 | 结果 |
| --- | --- | --- |
| `git diff --check`、`git diff --name-status`、`git diff --stat`（输入及首版分别与最终代码比较） | 0 | 仅上述四个源码及测试文件，首版后 +44 / −7。 |
| `git archive`、`tar -xf`、`git show` 与 `cmp` | 0 | 四个文件与候选逐字节相同。 |
| `npm run typecheck` | 0 | 通过。 |
| `node --test apps/desktop/test/stage02-session-search.test.mjs` | 0 | 8/8 通过。 |
| `node --test qa-independent.test.mjs` | 0 | 5/5 通过。覆盖 5 个 Agent 的名称和徽标、限制字段读取、123 条记录重排、项目更名、输入法与指针、21 个 Token 及对比度。 |
| `node --test qa-duplicate.test.mjs` | 0 | 1/1 通过。5 条数据的 120 种排列均保持组内编号与宿主顺序，编号及原始 key 不可搜索。 |

两项 `qa-*.test.mjs` 是复核者的外部合成验证，随离线证据包保存，不属于产品分支。独立复核通过，Human 验收待定。浏览器实测由实施者完成。未验证 Windows、原生 WebView、真实输入法事件顺序、读屏软件或正式入口的焦点交接。

## 交接

待满足正式接入条件后，应复用既有会话选择回调，验证各项目切换、键盘打开和关闭后的焦点，并在两个目标平台复测。全历史检索需另行确定可用数据源。移动、归档、恢复、实际使用验收及发布均在本包之外。此交付不宣告 Daily Workbench 的整体出口达成。AUTH-B3 保持 REJECTED，AUTH-B4-T1A 保持 HOLD。
