# Stage 02 · `kody1126` Persistent 连续执行阶段任务书

状态：**`READY_FOR_CONTINUOUS_EXECUTION`**（独立于 Stage 01 `Personal Stable 01` 交付候选；不得提前合入 Stage 01；`AUTH-B4-T1A` 维持 **`HOLD`**）

依据：`LIBRAVION-STRATEGIC-DECISION-011`、前序调度 `LIBRAVION-STRATEGIC-SCHEDULING-010`（[#38 8088217991](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8088217991)）、已恢复原计划 **Stable Transition Plan v0.2**（PR `#40` / `3741ee8cccd3ef680b5fca32dd9b692409d94b54`，第 73–87 行）。

---

## 1. 工作模式与固定基线

- **唯一只读基线**：`waynewayne893:agy/macos-foundation-freeze-001` @ **`c191bea44265433313ee2bbe2c133a92e620b4c1`**（每项工作包均从该固定 SHA 创建独立分支，互不叠加，便于单独验收）。
- **交付通道**：沿用 Human 已授权的公开 Fork Draft PR 路径（`kody1126:<branch>` → `waynewayne893:agy/macos-foundation-freeze-001`），参考已交付的 [Draft PR #41](https://github.com/waynewayne893/Libravion/pull/41)。
- **并存零冲突所有权（严禁触碰）**：
  - **Stage 01**：`agy/stage01-int-01-prep`、`tier1a*`、`Tier1a*`、`native/`、`engineering/`、`project_folder.rs`、`store.rs`、`main.rs`、`updates.rs`。
  - **MiniMax（`WP-S02-022-TREE`）**：`projectSessionTreeModel.ts`、`ProjectSessionTree.tsx`、`stage02-project-session-tree.test.mjs`、`STAGE02-PROJECT-SESSION-TREE-001.md`。
  - **DSH（`WP-S02-027-LIFECYCLE`）**：`session_lifecycle.rs`、`session_lifecycle_v10.sql`、`tests/stage02_session_lifecycle.rs`、`STAGE02-SESSION-LIFECYCLE-001.md`。
  - **全部既有产品源码、样式、配置文件、`Cargo.toml`/`Cargo.lock`、`package.json`/锁文件**。

---

## 2. 有序工作包列表（按 K-1 → K-2 → K-3 顺序推进）

| 序号 / ID | v0.2 对应项 | 独立分支 | Owns（仅新增文件） | 最小交付范围 | 依赖 |
| --- | --- | --- | --- | --- | --- |
| **K-0**（已完成） | 02.7 子项 | `collab/stage02-session-search-001` | `apps/desktop/src/{sessionSearch.ts,SessionSearchDialog.tsx,sessionSearch.css}`、`apps/desktop/test/stage02-session-search.test.mjs`、`docs/delivery/STAGE02-SESSION-SEARCH-001.md` | [Draft PR #41](https://github.com/waynewayne893/Libravion/pull/41) 已交 `READY_FOR_REVIEW`，等待后续独立验收 | 无 |
| **K-1** `WP-S02-028-COMPOSER` | 02.8（输入框与快捷键） | `collab/stage02-composer-shortcuts-001` | `apps/desktop/src/composerShortcutModel.ts`、`apps/desktop/src/ComposerShortcutHint.tsx`、`apps/desktop/test/stage02-composer-shortcuts.test.mjs`、`docs/delivery/STAGE02-COMPOSER-SHORTCUTS-001.md` | 纯前端平台化快捷键映射（Windows `Ctrl` / macOS `Command`）、IME 组合输入保护（`isComposing` / `keyCode 229`）、草稿发送/换行判定纯函数与无障碍快捷键提示组件；**不接线**现有 `HomeComposer.tsx` | 无（基于 `c191bea4`） |
| **K-2** `WP-S02-023-EXEC-VIEW` | 02.3（原生执行可见性） | `collab/stage02-exec-visibility-001` | `apps/desktop/src/executionVisibilityModel.ts`、`apps/desktop/src/ExecutionVisibilityPanel.tsx`、`apps/desktop/src/executionVisibility.css`、`apps/desktop/test/stage02-exec-visibility.test.mjs`、`docs/delivery/STAGE02-EXEC-VISIBILITY-001.md` | 只读投影现有 WS02 事件契约（流式文本、公开思考摘要、计划、工具、Diff、审批状态）；缺失字段诚实显示“未报告/不可用”；**严禁伪造思维链、额度或连接状态**；不接线既有面板 | 无（基于 `c191bea4` 只读复用 `contracts/s01-ws02-contract.json` 与 `unifiedSession.ts`） |
| **K-3** `WP-S02-024-ACTIVITY-MODEL` | 02.4（全局活动中心模型） | `collab/stage02-activity-center-model-001` | `apps/desktop/src/globalActivityModel.ts`、`apps/desktop/test/stage02-global-activity-model.test.mjs`、`docs/delivery/STAGE02-GLOBAL-ACTIVITY-MODEL-001.md` | 纯函数并行后台任务状态投影（运行中/待审批/已停止/UNKNOWN 切换不中断语义、按项目/任务筛选、安全停止按钮可用性判定）；**必须保留 `UNKNOWN` 占位，严禁发明全局零值**；不新增 IPC 或修改 `ActivityPanel.tsx` | 无（基于 `c191bea4` 只读复用既有事件/类型） |

---

## 3. 每包统一测试与提交标准

每完成一个工作包，在对应分支独立执行并通过以下全部命令（全部退出 `0`）：

```sh
npm run typecheck
npm run build
node --test apps/desktop/test/<本包新增测试文件>.test.mjs
git diff --check c191bea44265433313ee2bbe2c133a92e620b4c1 HEAD
git diff --name-only c191bea44265433313ee2bbe2c133a92e620b4c1 HEAD
```

- `git diff --name-only` 输出**必须与上表 `Owns` 集合完全一致**（零越界修改、零新增依赖）。
- 测试须覆盖：空输入、边界/缺失字段诚实降级、IME 组合态保护（K-1）、严禁伪造思考摘要/连接/额度（K-2）、`UNKNOWN` 不被归零（K-3）。
- 推送至 Fork 分支并开立 Draft PR（base: `waynewayne893:agy/macos-foundation-freeze-001`），随后在 **Issue `#38`** 登记脱敏回执（包含：包 ID、分支与完整 SHA、Draft PR 链接、修改文件清单、实测命令与结果、未测项、状态 `READY_FOR_REVIEW`）。
- 实施者自测**不替代**独立验收或 Human 最终验收。

---

## 4. 停止条件（触发任一即停并登记至 Issue `#38`）

1. 实现需要修改任何既有文件、共享契约、IPC、持久化 Schema 或新增依赖。
2. 发现与 Stage 01、MiniMax、DSH 或其他协作者存在文件所有权或命名冲突。
3. 需要真实 Provider 启动、模型请求、OAuth、Keychain 或真实账本数据才能继续。
4. 同一测试或构建问题连续修复 **2 次**仍失败。
5. Fork 推送权限受阻或出现与 `AUTH-B4-T1A` `HOLD` / 合并发布边界冲突的要求。
6. 完成 K-1、K-2、K-3 全部 Draft PR 与 `#38` 回执后主动停机等待统一安排。

> 本任务书仅授权独立、离线、只新增文件的 Stage 02 A 类工作包研发；严禁合入 Stage 01、`main` 或 `integration`，严禁发起真实 Provider 实验或修改安全门禁。
