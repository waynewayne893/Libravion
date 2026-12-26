# wire conversation events, activity controls and composer shortcuts (WP-023/024/028)

[总任务矩阵](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090267175) · [所有权交接](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090361331) · [原始 v0.2](https://github.com/waynewayne893/Libravion/blob/3741ee8cccd3ef680b5fca32dd9b692409d94b54/docs/planning/LIBRAVION-STABLE-TRANSITION-PLAN.md#L73-L87)

- 任务 `LIBRAVION-STAGE02-FULL-IMPLEMENTATION-001`，批次 B，kody1126。本批直接依赖 Batch A。A 合入前 PR 文件页含 A 历史，独立增量以本文固定输入比较。
- 固定输入 `309f8a3d788cab74d3c0030228a6d8f8b35244b6`，实现与测试提交 `d52e14ae936e358eea6a3b7521c409ebaa52efc8`，代码树 `78e0deee01e2d48237bd6294dd60b8db0527b8f4`。
- `kody1126:collab/stage02-wp023-conversation-001` → `waynewayne893:integration/stable-stage02`。提交交付说明之后的最终 SHA 与 PR 记录在 #38。代码增量 `22 files changed, 1008 insertions(+), 215 deletions(-)`。

## 使用入口与数据边界

- 02.3 打开会话，在最新一轮展开「执行过程」。正文由原来的回复流及消息库显示。Codex 事件按运行时、会话、请求、线程和轮次选择，工具类型、状态、变更数量、审批及中断只展示契约字段。Preview 复用宿主身份与序号校验后的会话状态和流式正文。持久化回复只恢复可证实的结果。当前 WS02 没有公开推理、计划或补丁正文，界面标记未报告或明细不可用。未增加日志或消息持久化。
- 02.4 从右上角活动按钮定位项目与会话。按 Agent、后端会话和请求区分同名任务。当前快照仅反映本机观测范围。切换时保留后台任务，停止需核验当前观察版本、请求所有权、宿主能力、停止证明和审批状态。输入框与抽屉共用同一条件，旧回调及重复取消失效。等待审批不等于授予批准权限。恢复原会话和只读核对沿用对应会话原入口，未增加自动重发或续跑。
- 02.8 首页与续聊共用 Enter 发送、Shift+Enter 换行、Command 或 Ctrl 加 Enter 的平台提示。中文选字、按键重复、DOM 尚未同步、空白或超长内容均不提交。快捷卡片不会替换已有草稿。模型和思考强度依真实目录显示。手动向上滚动时不强制跳到底部。默认正文过滤内部标记和协议封包，不修改账本。

本批修改前端产品和测试，未改 Rust、IPC 字段、数据库、依赖或安全门禁。

## 实施者本地验证

macOS ARM64，Node 24.18.0，npm 11.16.0。使用锁定依赖及合成数据。Rust 验证使用隔离的 Cargo 缓存和临时数据目录。命令从仓库根目录执行。

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `npm run typecheck` | 0 | 严格类型检查通过 |
| `npm run build` | 0 | 生产构建转换 1762 个模块 |
| `node --test --test-concurrency=1 apps/desktop/test/{stage02-workbench-activity,stage02-composer-wiring,desktop-connection}.test.mjs` | 0 | 22 通过，0 失败，0 跳过 |
| `node --test --test-concurrency=1 apps/desktop/test/{stage02-composer-shortcuts,stage02-exec-visibility,stage02-global-activity-model,alpha2-agent-gate,alpha2-narrow-window,alpha2-unified-workspace,desktop-no-provider,stable-s01-ws03b-design-shell,composer-context,stage02-project-session-tree,stage02-session-search}.test.mjs` | 0 | 117 通过，0 失败，0 跳过 |
| `git diff --check 309f8a3d788cab74d3c0030228a6d8f8b35244b6 d52e14ae936e358eea6a3b7521c409ebaa52efc8` | 0 | 无空白错误 |

在已有组件基础上使用受控 IPC 驱动真实 Desktop 和双通道回调，覆盖审批前失效的停止按钮、工具和变更摘要、跨项目跳转、切换后迟到事件、后台取消、历史消息及未知状态。初次组合回归 80/82，退出 1。旧测试仍假设搜索容器、侧栏提示文本及收件箱匹配方式与接线前相同。改为原生 dialog、现有状态名和确切会话键，增加 IME 校验，界面套件重跑 10/10。追加快捷卡片用例首次回归 116/117，退出 1。切换 Agent 后编辑器按身份重建，测试改为查找新按钮，同时修正新输入框焦点，最终结果见上表。

未以模拟键盘代替真实输入法或原生窗口验收。未调用真实模型、OAuth、工具、审批或取消端点。回退时在独立候选中撤销本批前端提交并重建。若一并撤销 A，请先按 A 的迁移说明离线备份并回退存储。

Vite 测试工具尝试监听 24678 端口受到沙箱限制，SSR 测试已实际执行。结果来自实施者本机。Asuka 独立审计及 Human 使用验收待定。未改 Stage 01 候选或 Provider 准入。AUTH-B3 REJECTED，AUTH-B4-T1A HOLD。

## 本批代码清单

- `M apps/desktop/src/AgentPicker.tsx`
- `M apps/desktop/src/Alpha2App.tsx`
- `M apps/desktop/src/ComposerShortcutHint.tsx`
- `M apps/desktop/src/Desktop.tsx`
- `M apps/desktop/src/ExecutionVisibilityPanel.tsx`
- `M apps/desktop/src/GlobalActivityDrawer.tsx`
- `M apps/desktop/src/HomeComposer.tsx`
- `M apps/desktop/src/UnifiedSessionView.tsx`
- `A apps/desktop/src/composer.css`
- `M apps/desktop/src/composerShortcutModel.ts`
- `A apps/desktop/src/conversationText.ts`
- `M apps/desktop/src/executionVisibility.css`
- `M apps/desktop/src/executionVisibilityModel.ts`
- `M apps/desktop/src/previewHost.ts`
- `M apps/desktop/src/unifiedSession.ts`
- `M apps/desktop/src/useMessageInput.ts`
- `A apps/desktop/src/workbenchActivity.ts`
- `M apps/desktop/test/alpha2-unified-workspace.test.mjs`
- `M apps/desktop/test/desktop-connection.test.mjs`
- `M apps/desktop/test/stable-s01-ws03b-design-shell.test.mjs`
- `A apps/desktop/test/stage02-composer-wiring.test.mjs`
- `A apps/desktop/test/stage02-workbench-activity.test.mjs`


## WP-029 同步预检断言

[组合验证记录](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090931969)。首次交付 `264123453ef57cbf4473bcbb7013e07ee53294ff` 以及上文原始记录保留。当前比较基线 `97404ae387a1ee202a707a1fe7a5bff2de560ca9`，补测提交 `abf291460694c81a1aa5d75cc5083d441c37229a`，树 `54603a1341e897a2d4132fd77633b09fa484b218`。含原始说明的本批累计变更 `22 files changed, 1058 insertions(+), 211 deletions(-)`。最终交付 SHA 见 Issue #38。

同步 #45 的测试补充。相对于 B 首轮交付，提交内仅 `release-policy.test.mjs` 和 A 证据发生变化，UI 测试调整已在 B 中。产品文件、构建输入、鉴权及数据库代码不变。

`node --test apps/desktop/test/release-policy.test.mjs` 退出 0，6/6，跳过 0。`git diff --check` 退出 0。其余复用上文 22 项专项和 117 项关联回归。

## 依赖 #45 修复后的增量自测

[Asuka 对上游的复验](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090861728) 要求跟进 #45 修复。[最新直接输入](https://github.com/kody1126/Libravion/blob/60bea0a137d00666a884d7be0fb6799fce91c6bd/docs/delivery/STAGE02-A-WORKBENCH.md) `60bea0a137d00666a884d7be0fb6799fce91c6bd`，本节点将此提交合入个人 B 候选，合成代码 `580f99cbe262289a6e719bd628cc40063c12b014`，树 `ab88fd5eb510ec65a3ecb9fe3d546359d6ed0473`。原 `cf6f378eff30a834561644667371bd0c364a75e7` 与历史提交保留。交付 SHA 见 #47 和 #38。比较目标仍为 `integration/stable-stage02` @ `8ae6c3433dce643f282cd8650707f000cc1a183e`。

- [相对 A 的差异](https://github.com/kody1126/Libravion/compare/60bea0a137d00666a884d7be0fb6799fce91c6bd...580f99cbe262289a6e719bd628cc40063c12b014) 为 22 文件 +1067/-211。同步前后对两个增量分别运行 `git diff --unified=0 <A> <B> | grep -E '^diff --git |^[+-]' | shasum -a256`，均得到 `305a298482ce471f752186ef51d387cc569c08cd60e7c209902c404b2e3678ea`。文件名及增删行相同，未给 B 引入额外 IPC 或 Rust 修改。
- 本机 ARM64 的 `npm run typecheck`、`npm run build`、`git diff --check` 均退出 0，Vite 转换 1762 个模块。
- `node --test --test-concurrency=1 apps/desktop/test/{stage02-workbench-activity,stage02-composer-wiring,stage02-project-session-tree,desktop-connection,desktop-no-provider,stage02-session-search,release-policy,stable-s01-ws03b-design-shell}.test.mjs` 退出 0，59/59，跳过 0。覆盖交叉新建、切回首页、重新挂载、活动中心、输入框、连接门禁、搜索和发布预检。测试 HMR 监听受沙箱限制，未影响断言。A 的 Rust 证据直接复用。
- 均为执行者自测。#47 仍依赖 #45，新 SHA 待 Asuka 独立复验。未触发真实授权、Provider、安装更新或发布。

### 非测试编译修正同步

本批最新直接输入为 [#45 修正提交](https://github.com/kody1126/Libravion/blob/c53fca89b838962198c165883b01520d48e645fa/docs/delivery/STAGE02-A-WORKBENCH.md) `c53fca89b838962198c165883b01520d48e645fa`，合成代码 `19f0fc96e906706206f0a52ea69d7dbf7afc221c`。相对 `9235f6b84632017c41bf7d010feba42859f45d8e` 仅同步 A 的 `updates.rs` 及其记录。`git diff --check`、相对该旧 B 的 `git diff --quiet` 前端与测试路径核对、相对最新 A 的 Rust 目录逐字节核对均退出 0。前端构建与 59/59 直接复用，Rust 54/54 与两个非测试原生编译结果见 A 的补证。

## 集中收尾 · 跟进 #45

[Asuka 原始整改](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090861728) · [WP-029 进度](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090931969) · [集中收尾](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091769409)

- #47 保留原 Head `b16284a35c6acd8b828418c85339805c861872d0` 的全部提交，直接输入为 [#45 新固定头](https://github.com/kody1126/Libravion/blob/8ff28b668607dc2430c9002a7c4bebd035a886f0/docs/delivery/STAGE02-A-WORKBENCH.md) `8ff28b668607dc2430c9002a7c4bebd035a886f0`。本批代码 `f03dcae8d46c79dcee1ac09fbff3b1954d628029`，树 `8c698486bcfa6eb2a73f9ed77130e8f286a729aa`。[同步差异](https://github.com/kody1126/Libravion/compare/b16284a35c6acd8b828418c85339805c861872d0...f03dcae8d46c79dcee1ac09fbff3b1954d628029) 仅 A 的更新恢复实现、会话树测试和 A 的补证，无额外前端实现变化。PR 目标仍为 `integration/stable-stage02`，未合入主仓。
- 本段补证前，新旧 B 相对各自 A 的增量均为 22 文件 +1080/-211。对 `c53fca89b838962198c165883b01520d48e645fa b16284a35c6acd8b828418c85339805c861872d0` 和 `8ff28b668607dc2430c9002a7c4bebd035a886f0 f03dcae8d46c79dcee1ac09fbff3b1954d628029` 各执行 `git diff --binary <A> <B> | shasum -a 256` 均退出 0，摘要同为 `87af252640cc7d610fdbd507602778183bc9eb634e126b2aca566a8eadc9d6b5`。B 自有补丁逐字节相同。
- macOS ARM64 本地在仓库根目录运行 `npm run typecheck`、`npm run build`、`node --test --test-concurrency=1 apps/desktop/test/{stage02-workbench-activity,stage02-composer-wiring,stage02-project-session-tree,desktop-connection,desktop-no-provider,stage02-session-search,release-policy,stable-s01-ws03b-design-shell}.test.mjs`、`git diff --check`，均退出 0，Vite 1762 模块，62/62，跳过 0。单批 Vite 的测试 WebSocket 监听受沙箱限制，未影响断言。原生目录与新 A 逐字节一致，沿用其 57/57 及非测试构建。未操作真实 Provider、用户账本或 Stage 01。请 Asuka 结合 #45 的新增 A2 修正复核依赖和组合行为。
