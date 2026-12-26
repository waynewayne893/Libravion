# Stage 02 · K-3 全局活动中心只读模型

`WP-S02-024-ACTIVITY-MODEL` · [原计划 02.4](https://github.com/waynewayne893/Libravion/blob/3741ee8cccd3ef680b5fca32dd9b692409d94b54/docs/planning/LIBRAVION-STABLE-TRANSITION-PLAN.md#L73-L87) · [正式任务书](https://github.com/waynewayne893/Libravion/blob/461e49dcfdb816d05bd35527b69603acbc56ea6e/docs/delivery/STAGE02-KODY1126-PERSISTENT-TASKBOOK.md) · [认领](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8089383547)

- 固定输入 `c191bea44265433313ee2bbe2c133a92e620b4c1`，独立分支 `kody1126:collab/stage02-activity-center-model-001`。
- 据 [#38 调度](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8088724602) 和 Human 确认，Draft PR 指向 `waynewayne893:integration/stable-stage02`，仅供独立评审。
- 代码与测试的 Git tree 为 `aecb278a04c69dc7c29eac60906d0703dc72c416`，不含本说明。Fork 最终提交、PR 链接及完整树核验见 [#38](https://github.com/waynewayne893/Libravion/issues/38) 同包回执。

## 交付边界

`updateGlobalActivity(previous, snapshot)` 接收已存在的 UnifiedSession 投影和可选的 Runtime 事实。调用方提供本地快照顺序 `revision`，每个会话独立比较，不能把不同 Agent 的 WS02 序号当作全局时钟。输入只读，未出现的会话保留原状态。

- 任务身份对 Agent、后端会话 ID、请求 ID 做元组编码。重命名、项目变化与列表顺序不影响身份。缺少请求时仅保留不可操作的占位。新请求替换同一会话的当前项，旧项缺乏终态证明时保留 UNKNOWN。
- `selectActivityTasks` 按项目、会话、Agent、任务身份、状态或当前标记筛选。普通会话的项目为 null，缺少项目证据时为 UNKNOWN。筛选与导航不会更改其他任务。WS02 不提供工作区完整性证明，`globalTotal` 固定为 UNKNOWN，空列表也不例外。
- 保留执行、等待、待审批、停止中、已停止、完成、失败、未发送、回复不完整、已核对和未知的差异。只读核对可更新结果未知的任务。需要人工核对不等于待审批，后者必须有同一运行时、会话、请求、线程及轮次的未决记录。有截止时间时需提供同一时钟下的 `observedAt`。
- `canStopActivityTask` 仅判定按钮可用性。只允许当前回复中的同一任务和快照版本，且需传入最新宿主证据。Codex 复用 `canRequestCancel`、当前所有权和完整绑定检查，Preview 对照当前 Agent、会话、请求和可取消状态。已发起取消、终态、未确认或过期目标均不能复用旧按钮。模型不保存停止令牌、命令或原始事件。

本包不改动 `ActivityPanel.tsx` 或现有全局抽屉，不提供 IPC、任务控制、重发或恢复动作。后续接入应在点击时重新读取宿主所有权与安全门禁。

仅新增以下文件。无新依赖，无共享接口变更。

- `apps/desktop/src/globalActivityModel.ts`
- `apps/desktop/test/stage02-global-activity-model.test.mjs`
- `docs/delivery/STAGE02-GLOBAL-ACTIVITY-MODEL-001.md`

## 实施者自测

macOS ARM64，Node.js 24.18.0，npm 11.16.0。离线安装锁定依赖，使用合成数据。命令在仓库根目录执行。

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `npm ci --offline --ignore-scripts --no-audit --no-fund` | 0 | 26 个包 |
| `npm run typecheck` | 0 | 通过 |
| `npm run build` | 0 | 通过，1744 个模块 |
| `node --test apps/desktop/test/stage02-global-activity-model.test.mjs` | 0 | 13/13 专项 |
| `node --test --test-concurrency=1 apps/desktop/test/stable-s01-ws02-contract.test.mjs apps/desktop/test/harness.test.mjs apps/desktop/test/alpha2-unified-workspace.test.mjs` | 0 | 56/56 回归 |
| `git diff --check c191bea44265433313ee2bbe2c133a92e620b4c1 HEAD` | 0 | 无空白错误 |
| `git diff --name-only c191bea44265433313ee2bbe2c133a92e620b4c1 HEAD` | 0 | 与上述 3 个文件逐项相符 |

本地构建检查了类型和既有入口。新增模块未挂载到产品，专项测试直接加载代码。现有 Vite 测试工具尝试监听 24678 时被沙箱拒绝，相关测试均执行完毕，无跳过。以上结果均来自本地。

## 独立工程复核与待验收项

首轮代码 `dacf235032b91ae7fdd293c91bf11dfa39a4ba05` 在独立归档内通过类型检查与专项 10/10。使用原生 WS02 reducer 和 UnifiedSession 转换函数的独立探针 0/3，退出 1。`3a325fa8c994bfacf9042a70a7bd23d4bb8b2662` 修正了空闲会话与拒收更新的序号保留、只读核对与人工关注并存、局部刷新误清除停止未知等问题。复核者在新归档内核对增量，原样重跑探针 3/3 和最终专项 13/13，均退出 0。最终工程复核通过。

未验证真实多 Agent 并发、原生停止与恢复、持久化和界面切换。需要宿主持续提供有序快照及最新控制资格。未调用真实 Provider，未调整门禁。AUTH-B3 维持 REJECTED，AUTH-B4-T1A 维持 HOLD。Human 最终验收待定。
