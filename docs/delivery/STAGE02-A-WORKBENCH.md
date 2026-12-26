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

## Asuka 增量复验后的 A1 至 A4 修复

[独立复验](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090861728) 的结论为 FIX_REQUIRED。[接续登记](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091207207) 记录了修复范围。原始审计与上文首轮自测均保留。固定比较输入 `97404ae387a1ee202a707a1fe7a5bff2de560ca9`，本次[修复代码](https://github.com/kody1126/Libravion/compare/97404ae387a1ee202a707a1fe7a5bff2de560ca9...c1104422c1a47329510c7a1ebc7573f36d3604fe) `c1104422c1a47329510c7a1ebc7573f36d3604fe`，代码树 `329c09477fcf819757a5a7a3967dc094e878a7d3`，6 files changed, 535 insertions(+), 51 deletions(-)。文档交付 SHA 另见 #38 和 #45。

| 项 | 修改及关键核验 |
| --- | --- |
| A1 | Desktop 将创建、选择和影响 SQLite 选择的写入排入同一队列。Preview 新建后显式确认目标项目与空 Codex 选择。切回首页也会使旧回执失效。后台发送独立于写入队列。两种起始顺序与两种返回顺序交叉验证，另覆盖返回首页时两种顺序。检查不串会话、每次各发送一次或全部中止、重挂载不重放。 |
| A2 | 在恢复归档内生成独立副本，先核对原快照哈希、大小、版本、完整性及外键。在副本上迁移，关闭、复查、同步，再把迁移副本 ID、版本、长度和 SHA-256 写入恢复标记。重试先核验旧快照与该副本，结算前再次验证正式库。旧 swapped 记录可从完全匹配的原版快照继续，保存原失败库及已切换的旧库。 |
| A3 | 升级前 SQLite 备份文件同步后调用已有父目录同步函数。失败直接停止打开，保留原库，禁止将备份失败当作损坏证据触发更新恢复。 |
| A4 | 沿用上一补丁的两项测试文件。校验 v10/v2、待处理提示、原生 dialog 搜索、组合输入、Enter 和取消。修正模拟主界面的首页清空选择行为，保留既有会话。 |

macOS ARM64 执行者离线自测如下。合成数据，不含真实授权、真实安装升级或物理断电。命令从仓库根执行，Cargo 命令进入 `apps/desktop/src-tauri` 执行。

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `npm run typecheck` | 0 | 无类型错误 |
| `npm run build` | 0 | 1753 modules |
| `node --test apps/desktop/test/stage02-project-session-tree.test.mjs apps/desktop/test/release-policy.test.mjs apps/desktop/test/stable-s01-ws03b-design-shell.test.mjs apps/desktop/test/desktop-connection.test.mjs apps/desktop/test/stage02-session-search.test.mjs` | 0 | 49/49，属于全量子集 |
| `npm test` | 0 | 327/327，跳过 0 |
| `cargo test --offline --locked -- updates::tests:: session_lifecycle:: store::tests:: --test-threads=1` | 0 | 54/54，忽略 0，按范围过滤 316 |
| `git diff --check` 与暂存路径核对 | 0 | Desktop、store、session_lifecycle、updates、desktop-connection 及 stage02-project-session-tree |

首次扩大前端回归时，旧夹具重建 A/B 后丢掉新建的第三段会话，323/325。修复夹具后 325/325，补入两条回首页竞态后 327/327。该工作树的 Vite 测试监听器被沙箱拒绝，组件断言均已运行。组合分支另禁用测试 HMR 的 WebSocket。Rust 11 条未使用代码等警告，未调整无关模块。

恢复测试覆盖复制中途、暂存后、原库归档后、切换后目录同步、标记更新前、打开成功而结算前六个中断点。每次重新加载 Service 后恢复一次，再次打开不重复结算。分别变更旧快照、迁移副本、正式库和标记，均拒绝推进且未覆盖冲突数据。备份目录错误还覆盖有 pending install 的路径。故障为进程内注入，未模拟硬盘故障。macOS 使用父目录同步，Windows 复用原有非 Unix 实现，NTFS 耐久性须上机验证。

恢复现场须保留 `updater/recovery` 完整目录、快照、更新状态及工作区，包括原失败库、迁移副本和升级前的备份。迁移需要额外磁盘空间。遇到证据不符时停止，禁止删除标记、覆盖正式库或把旧程序直接指向 v10。按上文在隔离副本验证后由 Human 决定回滚。Stage 01 启动互锁由协调者在后续授权基线同步时复核。新 SHA 待 Asuka 增量复验。

### A2 非测试构建修正

`60bea0a137d00666a884d7be0fb6799fce91c6bd` 的测试构建可用，但组合候选的 macOS 与 Windows 应用编译均以 101 退出。[E0433 记录](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091452261) 中，迁移副本文件名误引用测试依赖。现由标准库时钟生成归档内名称，文件的独占创建拒绝碰撞，内容身份仍由快照与摘要绑定。[一处源码改动](https://github.com/kody1126/Libravion/compare/60bea0a137d00666a884d7be0fb6799fce91c6bd...4b8c3fd6113731a8a8a86984026d46633f7c6b37) `4b8c3fd6113731a8a8a86984026d46633f7c6b37`，仅 `apps/desktop/src-tauri/src/updates.rs` +4/-1，未改变前端、依赖和锁文件。

在 `apps/desktop/src-tauri` 下以本次代码 SHA 设置 `LIBRAVION_BUILD_SHA`。本机 `cargo build --locked --offline --bin Libravion` 退出 0，Mach-O arm64，21 条警告。LLVM-MinGW 20261215 UCRT 环境下 `cargo build --locked --offline --target x86_64-pc-windows-gnullvm --bin Libravion` 退出 0，PE32+ x86-64，4 条警告。两者均为未签名分发的调试构建，Windows 未运行。重新执行 `cargo test --offline --locked -- updates::tests:: session_lifecycle:: store::tests:: --test-threads=1` 退出 0，54/54，忽略 0。前端沿用上一段证据。[Asuka 已关闭 A4](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091254750)，其余问题仍待对新 SHA 增量复验。

## 集中收尾 · A1–A4 增量

[Asuka 原始整改](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090861728) · [WP-029 进度](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090931969) · [集中收尾](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091769409)

直接输入为 #45 原 Head `c53fca89b838962198c165883b01520d48e645fa`，固定代码 `a3aadf3c0682d870bc7b2e6b598c3ab90da2b0ad`，树 `1f0a75c038cd8f06168417eb04ed174406918754`。[精确增量](https://github.com/kody1126/Libravion/compare/c53fca89b838962198c165883b01520d48e645fa...a3aadf3c0682d870bc7b2e6b598c3ab90da2b0ad) 只含 `apps/desktop/src-tauri/src/updates.rs` 与 `apps/desktop/test/stage02-project-session-tree.test.mjs`，+314/-22。比较目标、文件所有权和原始输入保持不变。交付 Head 由 PR 与 #38 绑定。

- **A1**。保留原选择队列和六组顺序。增加同一项目、两边本地编号相同的两种回执顺序，以及 Preview 清除 SQLite 选择尚未确认时点击已有会话的场景。断言每条消息的实际目标、焦点、写入顺序、重挂载选择和零重放。最后一例只允许已经提交的 Codex 请求，取消尚未发出的 Preview 请求。
- **A2**。[补充故障复现](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091789225)。迁移中若更新状态文件缺失、损坏或缺字段，载入后的空状态过去会被误判为已结算。现在仅允许已切换、存在匹配恢复结论及版本、正式库只读完整性与外键校验通过的记录归档。否则在打开可写库前停止，保留标记、失败库、原快照和迁移副本。打开期间新出现的标记也禁止结算。
- **A2 兼容性**。私有更新状态新增可选 `lastRecoveryArchive`，记录本次已结算归档标识。旧记录无该字段时核对版本、结果、结算时间及库状态。未改变 IPC、数据库版本、Preview、WS02 和登录权限。已结算后新增的会话和消息不得用旧快照覆盖。仅合成用例补回配对状态，产品不会自动改写缺失证据。
- **A3**。仍要求备份文件和父目录同步成功才能迁移。同步失败不得触发旧快照回退。已在有和没有 pending install 两条路径复验。仅测注入错误，未测试物理断电或 NTFS 持久性。
- **A4**。保留[独立复验](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8091254750)的 schema 10、持久化格式 2、原生 dialog、中文状态和 IME 回车断言，纳入本轮前端回归。

### 本轮命令与结果

macOS ARM64，Node 24.18.0，Rust 1.101.0。前端在根目录使用 zsh，Cargo 在 `apps/desktop/src-tauri` 下离线运行并设置 `LIBRAVION_BUILD_SHA` 为对应源码提交。仅合成数据。

| 工作内容 | 实际命令 | 退出码与记录 |
| --- | --- | --- |
| 修正前，原输入加失败用例 | `cargo test --offline --locked -- updates::tests::v9_recovery_missing_update_state --test-threads=1` | 101，AfterArchiveBeforeSwap 丢失状态后创建了空库 |
| 类型和构建 | `npm run typecheck`、`npm run build` | 0、0，Vite 1753 模块 |
| 选择、连接、门禁、搜索和预检 | `node --test --test-concurrency=1 apps/desktop/test/{stage02-project-session-tree,desktop-connection,desktop-no-provider,stage02-session-search,release-policy,stable-s01-ws03b-design-shell}.test.mjs` | 0，53/53，跳过 0，含会话树 15/15 |
| 恢复、备份、迁移和存储 | `cargo test --offline --locked -- updates::tests:: session_lifecycle:: store::tests:: --test-threads=1` | 0，57/57，过滤 316，含上方修正前失败用例 |
| 非测试应用 | `cargo build --locked --offline --bin Libravion` | 0，Mach-O arm64，嵌入固定代码 SHA，21 条警告 |
| 路径和空白 | `git diff --check 8ae6c3433dce643f282cd8650707f000cc1a183e HEAD`、`node --check apps/desktop/test/stage02-project-session-tree.test.mjs` | 均 0 |

额外覆盖两个中断点各叠加三种状态缺失、同一副本跨六次连续中断、归档失败后五类结算冲突、新旧状态的幂等清理。有效证据补齐后只结算一次。A 单独执行时 Vite 测试 WebSocket 监听收到沙箱 EPERM，SSR 断言均完成。组合 PR 的既有测试配置禁用该监听。没有新增真实 Provider、账号、安装或 GitHub CI 结论。移交 Asuka 只复验变化与受影响范围。
