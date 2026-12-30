# Stage 02 · K-1 输入框快捷键与提示

`WP-S02-028-COMPOSER` · [原计划 02.8](https://github.com/waynewayne893/Libravion/blob/3741ee8cccd3ef680b5fca32dd9b692409d94b54/docs/planning/LIBRAVION-STABLE-TRANSITION-PLAN.md#L73-L87) · [正式任务书](https://github.com/waynewayne893/Libravion/blob/461e49dcfdb816d05bd35527b69603acbc56ea6e/docs/delivery/STAGE02-KODY1126-PERSISTENT-TASKBOOK.md) · [认领](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8088805681)

- 固定输入 `c191bea44265433313ee2bbe2c133a92e620b4c1`，独立分支 `kody1126:collab/stage02-composer-shortcuts-001`。
- 据 [#38 调度](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8088724602) 和 Human 确认，Draft PR 指向 `waynewayne893:integration/stable-stage02`，仅供独立评审。
- 代码与测试的 Git tree 为 `0fc2183806c4f17a0ea8cae5377dccae0395cb74`，不含本说明。Fork 最终提交、PR 链接及完整树核验见 [#38](https://github.com/waynewayne893/Libravion/issues/38) 同包回执。

## 交付边界

`resolveComposerShortcut(state, event)` 只判定操作，不改草稿或调用发送。按键与 `ComposerShortcutHint` 使用同一组可用映射。由宿主传入平台，未知平台只提供通用按键。提示使用现有样式和 `kbd`，调用方可将唯一的 `id` 传给输入框的 `aria-describedby`。

| 场景 | 结果 | 后续接线约定 |
| --- | --- | --- |
| 消息可发，Enter 或 macOS Command+Enter、Windows Ctrl+Enter | `send` | 阻止默认换行，复核当前编辑器、待提交文本及发送门禁 |
| 空白、超出 10,000 个 UTF-16 单元、不可发送、重复按键或编辑器值已变时的发送键 | `suppress` | 仅阻止默认换行 |
| 可编辑时单独 Shift+Enter | `newline` | 由原生文本框处理选区、长度与撤销 |
| 已处理、禁用、输入法组合态、其他平台组合键、Alt 或混合修饰键 | `ignore` | 不拦截事件 |

组合态由编辑器的 compositionstart/end 标记、DOM 或 React nativeEvent 的 `isComposing`、`keyCode === 229` 共同保护，包括 Shift+Enter。未提供当前编辑器值时无法独立判断内容是否陈旧。没有改动 `HomeComposer.tsx`、`useMessageInput.ts` 或既有快捷键行为。

仅新增以下文件。无新依赖，无共享接口变更。

- `apps/desktop/src/composerShortcutModel.ts`
- `apps/desktop/src/ComposerShortcutHint.tsx`
- `apps/desktop/test/stage02-composer-shortcuts.test.mjs`
- `docs/delivery/STAGE02-COMPOSER-SHORTCUTS-001.md`

## 实施者自测

macOS ARM64，Node.js 24.18.0，npm 11.16.0。离线安装锁定依赖，使用合成数据。命令在仓库根目录执行。

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `npm ci --offline --ignore-scripts --no-audit --no-fund` | 0 | 26 个包 |
| `npm run typecheck` | 0 | 通过 |
| `npm run build` | 0 | 通过，1744 个模块 |
| `node --test apps/desktop/test/stage02-composer-shortcuts.test.mjs` | 0 | 6/6 专项 |
| `node --test --test-concurrency=1 apps/desktop/test/alpha2-unified-workspace.test.mjs apps/desktop/test/stable-s01-ws03b-design-shell.test.mjs apps/desktop/test/composer-context.test.mjs` | 0 | 56/56 回归 |
| `git diff --check c191bea44265433313ee2bbe2c133a92e620b4c1 HEAD` | 0 | 无空白错误 |
| `git diff --name-only c191bea44265433313ee2bbe2c133a92e620b4c1 HEAD` | 0 | 与上述 4 个文件逐项相符 |

本地构建检查了类型和既有入口。新增模块未挂载到产品，专项测试直接加载代码。现有 Vite 测试工具尝试监听 24678 时被沙箱拒绝，相关测试均执行完毕，无跳过。以上结果均来自本地。

## 独立工程复核与待验收项

在独立归档中复核 Git 父提交、文件范围与字节一致性，离线安装、类型检查、专项 6/6 和独立边界探针 2/2 均退出 0。探针对照 18 组提示与 672 组键盘事件，覆盖三个平台分支、修饰键组合、IME、不可发送与陈旧草稿。

未验证真实 macOS / Windows 输入法、WebView、辅助技术及宿主提交流程。正式接线仍需保留编辑器生命周期、输入同步与提交检查。未调用真实 Provider，未调整门禁。AUTH-B3 维持 REJECTED，AUTH-B4-T1A 维持 HOLD。Human 最终验收待定。
