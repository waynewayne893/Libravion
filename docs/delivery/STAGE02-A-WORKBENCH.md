# 接入统一工作台、项目会话树与本地会话管理（Stage 02 A）

[总任务矩阵](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090267175) · [所有权交接](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090361331) · [原始 v0.2](https://github.com/waynewayne893/Libravion/blob/3741ee8cccd3ef680b5fca32dd9b692409d94b54/docs/planning/LIBRAVION-STABLE-TRANSITION-PLAN.md#L73-L87)

- 任务 `LIBRAVION-STAGE02-FULL-IMPLEMENTATION-001`，批次 A，kody1126。
- 固定输入 `8ae6c3433dce643f282cd8650707f000cc1a183e`，实现与测试提交 `4d18cf79e21da030e44baa50b96d2d60724cc008`，代码树 `346d00d0242781121fba9d31b3b7a9cce534944a`。
- `kody1126:collab/stage02-wp021-workbench-001` → `waynewayne893:integration/stable-stage02`。提交交付说明之后的最终 SHA 与 PR 记录在 #38。代码增量 `28 files changed, 2081 insertions(+), 360 deletions(-)`。

## 使用与边界

- **WP-021 / WP-022**。从左侧「新建会话」进入独立对话，或点项目名及旁边的加号开始项目对话。展开与收起按项目 ID 操作，同名项提供稳定的组内编号。会话按后端和会话身份定位。新建以宿主回执为准，已确认的会话在首轮生成时即可打开。切换与执行分别排队，旧选择回执不能更新新页面。各编辑器的草稿留在内存，重启只恢复导航，不在本地偏好中写入消息、草稿、原生令牌或连接凭据。
- **WP-027**。侧栏搜索或 ⌘/Ctrl + K 使用 #41 的对话框，按标题、项目和 Agent 过滤，回车或点击结果即可进入。侧栏每行的更多操作支持移动或归档。「已归档」可搜索、恢复并打开。归档不删除历史。移动只更改工作台归属，保留 Agent、线程、原生目录和请求身份。旧宿主仅显示已加载数据，缺少版本证据时不能变更。项目重名的历史或外部输入按 ID 区分，沿用既有 SQLite 项目名唯一约束。
- workspace 增加 `sessionDirectory`，只列元数据与保护标记，原有 `sessions`、资源及消息继续限定在当前选择。Codex 使用 `workspace` 的 `sessionLifecycle` 编辑，Preview 走既有 `native_preview_request` 的同名操作。校验原项目、目标、身份、版本、轮数、活动和锁定状态。Codex 持有运行时互斥锁后才写库，已有工程关联的会话不能迁移或归档。Preview 只改既有账本，磁盘内容不一致或持久化结果未知时关闭后续写入。没有新增消息库、模型请求或依赖。

## 升级和回退

在隔离工作区使用合成数据。SQLite 迁移至 schema 10，新增表仅存版本和归档标志。旧库迁移前在相邻路径创建 `<库名>.pre-stage02-v<版本>-<时间>.bak`，用 SQLite backup API 验证完整性和外键。迁移事务失败时原结构保留。首次修改旧 Preview 账本前独占保存 `native-preview/preview.v1-<旧文件 SHA-256 前 24 位>.bak`，逐字节核对。账本版本升至 2，WS02 快照格式仍为 1。更新器要求持久化版本至少为 2，禁止直接降级到不兼容版本。

回退时先关停工作台，隔离保存当前完整目录及两套最新账本。在独立副本中配对核验旧库和 Preview 备份，验证 SQLite 完整性、外键、历史与项目归属后再由 Human 决定恢复。升级后有新增消息时先对账，不用旧备份直接覆盖。未做真实用户数据迁移、真实 Provider 或安装器试验。

## 实施者本地验证

macOS ARM64，Node 24.18.0，npm 11.16.0。使用锁定依赖及合成数据。Rust 验证使用隔离的 Cargo 缓存和临时数据目录。命令从仓库根目录执行。

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `npm run typecheck` | 0 | 类型检查 |
| `npm run build` | 0 | 1753 个模块 |
| `node --test apps/desktop/test/stage02-project-session-tree.test.mjs` | 0 | 6/6 |
| `node --test --test-concurrency=1 apps/desktop/test/{alpha2-unified-workspace,desktop-connection,alpha2-narrow-window,desktop-form-context,desktop-no-provider,stage02-session-search}.test.mjs` | 0 | 79/79 |
| `cd apps/desktop/src-tauri && cargo test --offline --locked -- store::tests:: session_lifecycle:: project_folder::tests:: native_preview::tests::ws03a_ native_preview::tests::project_preview_creation_records_exact_owner_without_changing_provider_workspace binding_persists_and_a_v8 v3_copy_preserves migration_from_v4_preserves v5_late_exhaustion rollback_schema_gate rollback_persistence_gate ws03a_rollback_schema --test-threads=1` | 0 | 36/36 |
| `git diff --check 8ae6c3433dce643f282cd8650707f000cc1a183e 4d18cf79e21da030e44baa50b96d2d60724cc008` | 0 | 无空白错误 |

首轮前端回归 75/78，退出 1。返回首页时无须重选同一项目，避免旧宿主丢失新会话。未知结果会进入待核对区，双任务测试明确区分运行卡与待核对卡并增加断言。修正后回归 78/78，再新增首轮导航用例，最终 79/79。Preview 专项早期修正了备份摘要格式及隔离环境缺失 Node 的问题，最终复用固定合成 ACP peer，不启动真实 Provider。

Vite 测试工具尝试监听 24678 端口受到沙箱限制，SSR 测试已实际执行。结果来自实施者本机。Asuka 独立审计及 Human 使用验收待定。未改 Stage 01 候选或 Provider 准入。AUTH-B3 REJECTED，AUTH-B4-T1A HOLD。

## 本批代码清单

- `M apps/desktop/src-tauri/src/agent_adapter/governance_tests.rs`
- `M apps/desktop/src-tauri/src/continuity/tests.rs`
- `M apps/desktop/src-tauri/src/github_mcp.rs`
- `M apps/desktop/src-tauri/src/main.rs`
- `M apps/desktop/src-tauri/src/native_preview/mod.rs`
- `A apps/desktop/src-tauri/src/native_preview/session_lifecycle.rs`
- `A apps/desktop/src-tauri/src/native_preview/session_lifecycle_tests.rs`
- `M apps/desktop/src-tauri/src/native_preview/tests.rs`
- `M apps/desktop/src-tauri/src/project_folder.rs`
- `A apps/desktop/src-tauri/src/session_lifecycle.rs`
- `A apps/desktop/src-tauri/src/session_lifecycle_v10.sql`
- `M apps/desktop/src-tauri/src/store.rs`
- `M apps/desktop/src-tauri/src/updates.rs`
- `M apps/desktop/src/Alpha2App.tsx`
- `M apps/desktop/src/Alpha2Sidebar.tsx`
- `M apps/desktop/src/Desktop.tsx`
- `A apps/desktop/src/ProjectSessionTree.tsx`
- `A apps/desktop/src/SessionOrganization.tsx`
- `M apps/desktop/src/nativePreviewModel.ts`
- `M apps/desktop/src/previewHost.ts`
- `A apps/desktop/src/projectSessionTree.css`
- `A apps/desktop/src/projectSessionTreeModel.ts`
- `A apps/desktop/src/sessionLifecycle.ts`
- `M apps/desktop/src/unifiedSession.ts`
- `A apps/desktop/src/workspaceNavigation.ts`
- `M apps/desktop/test/alpha2-unified-workspace.test.mjs`
- `M apps/desktop/test/desktop-connection.test.mjs`
- `A apps/desktop/test/stage02-project-session-tree.test.mjs`


## WP-029 组合验证补充

[组合验证记录](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090931969)。首次交付 `309f8a3d788cab74d3c0030228a6d8f8b35244b6` 以及上文原始记录保留。当前比较基线 `8ae6c3433dce643f282cd8650707f000cc1a183e`，补测提交 `d11f152ea8407c20942be7655d5f0cc132b79ca9`，树 `c1f00f4a964cb4edd462b6e7ef641f1502bfd821`。含原始说明的本批累计变更 `31 files changed, 2158 insertions(+), 366 deletions(-)`。最终交付 SHA 见 Issue #38。

核查 `release-policy.test.mjs` 中本地预检读取的 SQLite 版本 10、Preview 版本 2。历史清单验证样例仍使用旧版本。同步 `stable-s01-ws03b-design-shell.test.mjs` 的会话键、原生搜索弹窗、中文状态提示，新增组合输入下回车不跳转的断言。未改产品代码、签名策略或发行工作流。

`node --test --test-concurrency=1 apps/desktop/test/release-policy.test.mjs apps/desktop/test/stable-s01-ws03b-design-shell.test.mjs` 退出 0，16/16，跳过 0。`git diff --check` 退出 0。沿用上文相同产品代码的构建、前端、Rust 和迁移验证。
