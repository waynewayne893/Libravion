# Stage 02 · K-2 执行过程只读视图

`WP-S02-023-EXEC-VIEW` · [原计划 02.3](https://github.com/waynewayne893/Libravion/blob/3741ee8cccd3ef680b5fca32dd9b692409d94b54/docs/planning/LIBRAVION-STABLE-TRANSITION-PLAN.md#L73-L87) · [正式任务书](https://github.com/waynewayne893/Libravion/blob/461e49dcfdb816d05bd35527b69603acbc56ea6e/docs/delivery/STAGE02-KODY1126-PERSISTENT-TASKBOOK.md) · [认领](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8089183827)

- 固定输入 `c191bea44265433313ee2bbe2c133a92e620b4c1`，独立分支 `kody1126:collab/stage02-exec-visibility-001`。
- 据 [#38 调度](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8088724602) 和 Human 确认，Draft PR 指向 `waynewayne893:integration/stable-stage02`，仅供独立评审。
- 代码与测试的 Git tree 为 `a6e1edf079f3b285f8510bb7da56f9d537b199e2`，不含本说明。Fork 最终提交、PR 链接及完整树核验见 [#38](https://github.com/waynewayne893/Libravion/issues/38) 同包回执。

## 交付边界

`ExecutionVisibilityPanel` 只读展示 `projectExecutionVisibility` 的投影，不发起网络、IPC、审批或取消操作。使用既有设计变量和文本状态提示。仅状态文案使用 `role="status"`，逐段回复按纯文本渲染。没有改动或挂载到现有面板。

| 输入 | 约束与含义 |
| --- | --- |
| Runtime | 传入按通道顺序收到的 WS02 v1 事件和精确 runtime、session、request、thread、turn 身份。复用 `eventCursor`、`turnEventDisposition` 和运行时 reducer。仅 `text.delta` 提供回复，晚到与冲突事件不能复活终态 |
| Preview | 匹配 agent、runtime、transport、session、nativeSession、request，按 `acceptPreviewStreamFrame` 校验序号。仅接收字符串 delta。terminal 表示原生结束，保存结果仍需 committed |
| UnifiedSession | 仅展示已报告的 activity.stage。空会话、未知阶段或缺少必要身份保持状态未知 |

WS02 v1 的公开范围以 `apps/desktop/src/contracts/s01-ws02-contract.json`、`stateContract.ts`、`runtime.ts` 和 `unifiedSession.ts` 为准。宿主 `native.rs`、`harness.rs` 的事件投影不提供公开思考摘要、计划或补丁正文。视图对未报告项明确标注，不从消息或 provider.activity 提取隐藏内容，不推算连接、额度、进度或剩余时间。

- 工具记录按事件展示类型、阶段、状态和授权标记。Diff 仅显示 fileChange 明确报告的非负整数条目数，保留显式零值，起止事件不相加。
- 审批请求与结果用同一作用域的 requestSeq 关联。未知决定保留未报告，离线夹具标注合成数据。中断请求、原生终态、停止证据和轮次结算分开展示。
- 原始有序流可还原已收到的回复片段。压缩时间线只保留首个 delta，缺段或压缩输入会提示记录不完整。后续接入需由宿主提供正确作用域及完整有序流。

仅新增以下文件。无新依赖，无共享接口变更。

- `apps/desktop/src/executionVisibilityModel.ts`
- `apps/desktop/src/ExecutionVisibilityPanel.tsx`
- `apps/desktop/src/executionVisibility.css`
- `apps/desktop/test/stage02-exec-visibility.test.mjs`
- `docs/delivery/STAGE02-EXEC-VISIBILITY-001.md`

## 实施者自测

macOS ARM64，Node.js 24.18.0，npm 11.16.0。离线安装锁定依赖，使用合成数据。命令在仓库根目录执行。

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `npm ci --offline --ignore-scripts --no-audit --no-fund` | 0 | 26 个包 |
| `npm run typecheck` | 0 | 通过 |
| `npm run build` | 0 | 通过，1744 个模块 |
| `node --test apps/desktop/test/stage02-exec-visibility.test.mjs` | 0 | 9/9 专项 |
| `node --test --test-concurrency=1 apps/desktop/test/stable-s01-ws02-contract.test.mjs apps/desktop/test/runtime.test.mjs apps/desktop/test/stable-s01-ws03b-design-shell.test.mjs apps/desktop/test/design-tokens.test.mjs` | 0 | 38/38 回归 |
| `git diff --check c191bea44265433313ee2bbe2c133a92e620b4c1 HEAD` | 0 | 无空白错误 |
| `git diff --name-only c191bea44265433313ee2bbe2c133a92e620b4c1 HEAD` | 0 | 与上述 5 个文件逐项相符 |

本地构建检查了类型和既有入口。新增模块未挂载到产品，专项测试直接加载代码。现有 Vite 测试工具尝试监听 24678 时被沙箱拒绝，相关测试均执行完毕，无跳过。以上结果均来自本地。

## 独立工程复核与待验收项

首轮代码 `b6f0a273691556bb6d8e4f351212d8a78622dc84` 在独立归档内通过类型检查与专项 8/8，独立交错通道探针 0/2，退出 1。先筛请求会给旧请求占用的通道序号留下空位，可能误收重复结算或误报缺段。`426250b981ddc27ad796b73918e65f09f241c0fe` 改为先按 Runtime 消耗序号，再筛选请求。复核者仅复查增量，在独立归档中原样重跑两个反例 2/2、最终专项 9/9，均退出 0。最终工程复核通过。

未做真实 Provider、原生 WebView、辅助技术和产品接线验收。展示摘要、计划或补丁正文有赖于未来正式公开的契约字段。未调用真实 Provider，未调整门禁。AUTH-B3 维持 REJECTED，AUTH-B4-T1A 维持 HOLD。Human 最终验收待定。
