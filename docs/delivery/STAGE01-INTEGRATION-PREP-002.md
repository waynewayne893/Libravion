# STAGE01-INTEGRATION-PREP-002 · Stage 01 五候选集成准备与 Stage 02 并行协调

状态：**`PREP_READY — WAITING_FOR_GROK_COMPONENT_QA_002`**（`AUTH-B3` **REJECTED**；`AUTH-B4-T1A` **`HOLD`**；未合并任何未验收候选至集成分支，未合并 `main`/`integration`，未发布）

关联指令：
- `LIBRAVION-STAGE01-INTEGRATION-PREP-002`（Stage 01 集成准备）
- `LIBRAVION-STRATEGIC-SCHEDULING-010`（ZCode 暂缓，AGY 接续 Stage 02 工作包协调，复用 PR `#40` / v0.2）
- Grok Build 在途独立验收：`LIBRAVION-STAGE01-COMPONENT-QA-002`（[#36 8088110678](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8088110678) / [#31 8088111428](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8088111428)）

---

## 1. 五候选集成矩阵（祖先关系、文件所有权与验收状态）

| 候选 | 分支 / 固定 SHA | 直接父提交 | 相对父提交变更范围 | 当前状态 | 准入 `WP-S01-INT-01` 条件 |
| --- | --- | --- | --- | --- | --- |
| **Mac Foundation** | `agy/macos-foundation-freeze-001` @ **`c191bea44265433313ee2bbe2c133a92e620b4c1`** | （冻结集成基线，与 Provider 共同祖先 `9f03336ccc22a48d56df75cbf3e8963a752c9c5e`） | 桌面壳层、WKWebView、状态契约与持久化冻结 | **Human 已冻结**（[#36 8086068473](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8086068473)） | **已满足**（本准备分支 `agy/stage01-int-01-prep` 唯一基线） |
| **Provider Closure** | `agy/stage01-provider-closure-001` @ **`ab0fe487f805e1dce2e1917f943a9811ddc4970e`** | `3d88216042ff8d90de8a0e191250a28205f49232`（D1–D3 最终代码） | `apps/` 零改动；仅收口文档与清单（88/88） | **Human 已验收**（[#32 8086069316](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8086069316) / Grok `PASS` `ce97009e`） | **已满足** |
| **Finalization Prep** (`WP-S01-HOST-01`) | `agy/stage01-finalization-prep-001` @ **`46cf43bee3d418df694906b584c1bdb1ccdd60b9`** | `ab0fe487f805e1dce2e1917f943a9811ddc4970e` | 9 文件（`+925/-1`）：`native/tier1a_host.rs`、`tier1a_runtime.rs::latest_generation`、`native.rs` EOF cfg 门控、Watchdog、审批包、工作包文档与清单（92/92） | **待 Grok 定向增量 `PASS`**（[#32 8087562411](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8087562411) §3） | **待满足** |
| **MiniMax UI** (`WP-S01-UI-01`) | `minimax/stage01-ui-001` @ **`372cdd827f0d7226c7de4f720efe2772d1008e61`** | `c191bea44265433313ee2bbe2c133a92e620b4c1` | 仅新增 4 文件（`+1132/-0`）：`tier1aDisclosureModel.ts`、`Tier1aDisclosureModal.tsx`、`Tier1aStatusBanner.tsx`、`test/tier1a-disclosure.test.mjs` | **Grok `COMPONENT-QA-002` 进行中**（[#36 8088110678](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8088110678)） | **待满足** |
| **DSH Mac** (`WP-S01-MAC-01`) | `dsh/stage01-mac-001` @ **`616940e1720afee83c69b8695736b200eac5425a`** | `c191bea44265433313ee2bbe2c133a92e620b4c1` | 4 文件（`+447/-6`）：`project_folder.rs`（+359）、`main.rs`（+46/-2）、`store.rs`（+15/-3）、`engineering/mod.rs`（+27/-1） | **Grok `COMPONENT-QA-002` 进行中**（[#36 8088110678](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8088110678)） | **待满足** |

- **当前 `agy/stage01-int-01-prep` 准备分支状态**：严格基于 `c191bea44265433313ee2bbe2c133a92e620b4c1`，仅新增本准备文档；`apps/` 差异为 **0 字节**，零未验收候选合入。

---

## 2. 12 个重叠文件精确分类与最小集成顺序

基于 `c191bea4` 与 `3d882160`（共同祖先 `9f03336ccc22a48d56df75cbf3e8963a752c9c5e`）的直接字节比对：

### 2.1 文件级冲突处理方案

| 分类 | 文件 | 精确处理策略 |
| --- | --- | --- |
| **7 个逐字节相同（零冲突）** | `agent_adapter/dsh_acp.rs`、`agent_auth.rs`、`app_data.rs`、`dsh_live_unsupported.rs`、`process_fixture.rs`、`process_host_unsupported.rs`、`runtime_tests.rs` | 直接保留 `c191bea4` 版本，无需合并操作 |
| **3 个 Foundation 严格超集（保留 `c191bea4`）** | `native_preview/mod.rs`、`native_preview/tests.rs`、`updates.rs` | 完整保留 `c191bea4` 版本（Foundation 侧包含更新的完整回归与修复，避免用 Provider 旧副本回退） |
| **DSH 独有改动（零跨线冲突）** | `project_folder.rs`、`store.rs`、`engineering/mod.rs` | Provider 相对 `c191bea4` 为 **0 字节变动**；直接 `cherry-pick 616940e1` 无冲突落入 |
| **外科合并 #1：`main.rs`** | `apps/desktop/src-tauri/src/main.rs` | 保留 `c191bea4` + DSH `616940e1` macOS `pick_project_folder` 分支 + 完整桌面 Tauri `main()` 及 `MAC-WK-001` 导航白名单；仅在 `main()` 顶部移植 Provider 的两个 debug-only 早期返回探针分支（`h1_handshake_probe`、`b4_tier1a_probe`）；**严禁让 `mac_chat::run()` 劫持桌面 `main()`** |
| **外科合并 #2：`native.rs`** | `apps/desktop/src-tauri/src/native.rs` | 合入 `ab0fe487` + `46cf43be` 的 `chat`、`darwin_session`、`tier1a_runtime`、`tier1a_host` 模块声明与 EOF cfg 门控，**同时保留 `c191bea4` 在 `Server::spawn_checked` 处新增的非 Windows 默认拒绝隔离守卫及单测 `uncontained_launch_is_denied_even_in_test_binary`**（共 13 行） |

### 2.2 最小 4 步集成顺序（仅在 Grok `PASS` 后启动）

1. **Step 1**：`git cherry-pick 372cdd827f0d7226c7de4f720efe2772d1008e61`（MiniMax `WP-S01-UI-01`，4 个纯新增前端文件，零冲突）。
2. **Step 2**：`git cherry-pick 616940e1720afee83c69b8695736b200eac5425a`（DSH `WP-S01-MAC-01`，4 个 Rust 文件，`store.rs`/`project_folder.rs`/`engineering/mod.rs` 零冲突，仅在 Step 3 对接 `main.rs`）。
3. **Step 3**：合入 `ab0fe487` + `46cf43be`（仅对 `main.rs` 与 `native.rs` 执行上述外科合并；其余 10 个重叠文件保留 `c191bea4`；可选在后续收敛 commit 复用 `project_folder::darwin_directory_identity` 消除与 `native/tier1a_host.rs` 中同类 `ATTR_VOL_UUID` 辅助函数的重复定义，保持行为不变）。
4. **Step 4**：在仍保持 `DisabledPendingAuthB4` / `liveLaunchAllowed=false` 的前提下，接入非实时 `tier1a_host` 快照 IPC 与 UI 弹窗/横幅挂载，执行组合离线验证（`typecheck`、`npm test`、`npm run build`、`cargo test --offline --locked`、`--cfg b4_tier1a_probe` 编译、Release G-1..G-4 52 禁用标记零命中与 15 冻结对象不变）。

---

## 3. Host、Watchdog、UI、IPC 与文件夹身份依赖核验

| 接口边界 | 核验依据 | 结论 |
| --- | --- | --- |
| **Host ↔ UI 快照契约** | `46cf43be:native/tier1a_host.rs:150-165`（`Tier1aHostSnapshot`，`#[serde(rename_all = "camelCase")]`）vs `372cdd82:apps/desktop/src/tier1aDisclosureModel.ts:50-65`（`TIER1A_HOST_SNAPSHOT_SHAPE`） | **11/11 字段名、顺序与类型精确一致**（`admissionStatus`、`liveLaunchAllowed`、`disclosureVersion`、`disclosureAccepted`、`boundProjectId`、`boundVolumeUuid`、`boundInode`、`latestLease`、`latestVerdict`、`rebootRecoveryRequired`、`knownResidualBlocked`）；`TIER1A_DISCLOSURE_VERSION = "tier1a-non-containment-v1"`、6 个租约状态与 `HOST_LOST` 常量对齐 |
| **Host ↔ Mac 文件夹身份** | `46cf43be:native/tier1a_host.rs` vs `616940e1:project_folder.rs:87-91`、`store.rs`、`engineering/mod.rs` | 均采用 `DarwinDirectoryIdentity { canonical_path: PathBuf, volume_uuid: String, inode: u64 }`（`ATTR_VOL_UUID` + inode），语义完全兼容；Step 3 可选去重为单一共享定义 |
| **Watchdog ↔ 编译产物** | `46cf43be:docs/engineering/provider-trust-fix-001/evidence/b4-watchdog.py`（SHA-256 `dfa0500179aee2fb76b0fc48bf8100360b6829ed89212db43e2db4b9b05a3ab1`） | 完全独立于 Rust/前端构建产物；`AUTH-B4-T1A` 执行日须从 `ab0fe487` 构建探针并单独提取 `46cf43be` 的 `b4-watchdog.py` 包裹执行 |
| **IPC 安全门禁** | `main.rs`（桌面）vs `mac_chat.rs`（chat-only 默认拒绝） | `WP-S01-INT-01` 仅允许暴露非实时只读/披露/恢复 IPC，**不得放开** `engineering::admit()` 或 `Profile::Official::helpers_cleared()` |

---

## 4. 尚未接线组件与正式产品接线方案

| 组件 | 当前状态 | 非实时接线（`WP-S01-INT-01`） | 正式启用（`WP-S01-LIVE-01`，须等 `AUTH-B4-T1A` `PASS` + Human 批准） |
| --- | --- | --- | --- |
| `Tier1aHostFacade`（`native/tier1a_host.rs`） | 仅在 `any(test, b4_tier1a_probe)` 下编译 | 增加 `tier1a_host_status` / `tier1a_record_disclosure` / `tier1a_recover_reboot` 非实时 IPC，强制 `liveLaunchAllowed=false` | 经单独批准后才可解除 `DisabledPendingAuthB4` 并接入实时 `ObserveOnlySession` |
| `Tier1aDisclosureModal` / `Tier1aStatusBanner` | 独立新文件，未挂载外壳 | 在 `Alpha2App.tsx` / `EngineeringWorkbench.tsx` 中挂载只读披露与 `HOST_LOST`/残留状态横幅 | 绑定真实 `tier1a-v1/` 风险接受记录与实时审批/诚实 Stop 状态 |
| macOS `pick_project_folder` + `verify_directory` | 已在 `616940e1` 完成命令与持久化（待 Grok 验收） | 随 Step 2 合入，用于项目目录绑定与重绑前校验 | 保持 `ATTR_VOL_UUID` + inode 硬门禁 |
| `engineering::admit()` macOS 分支 | 仍仅允许 Windows + Medium | **保持关闭** | 仅在 `AUTH-B4-T1A` `PASS` + Human 批准后新增 `admit_macos_tier1a()`（`Official::helpers_cleared()` 仍为 `false`） |
| 打包债（可复现性、`$HOME` 字面量、strip 阻断、异目录对比、Windows 原生） | 延后记录 | 维持现有扫描基线（G-2 `0/52`） | 打包阶段统一收口与验证 |

---

## 5. `AUTH-B4-T1A` 最终 Human 审批材料（`HOLD`）

- 完整合并审批包：`46cf43be:docs/engineering/provider-trust-fix-001/PROVIDER-R2-AUTH-B4-SINGLE-AUTHORIZATION-PACKET.md`（SHA-256 `1cc6111210e82efd5e8a2a2f367324a5ea58653d901d232a459cdeb1d0bc3732`）。
- 最终执行固定组合：
  - 探针代码与二进制来源：**`ab0fe487`**（代码 `3d88216042ff8d90de8a0e191250a28205f49232`，Debug `--cfg b4_tier1a_probe` 基准 `5,781,240 B` / `3905148f6ac6fc9a12fe329fc05bea3f3c24fc55b61939785daf0531506f6a38`）；
  - 外部硬时限看护：**`46cf43be:docs/engineering/provider-trust-fix-001/evidence/b4-watchdog.py`**（SHA-256 `dfa0500179aee2fb76b0fc48bf8100360b6829ed89212db43e2db4b9b05a3ab1`，`--timeout 180 --grace 3`）；
  - 固定运行配置摘要：`expected_config_sha256 = 13237ed1ad3a70b720565ff9789bf885aab4ed5eb458c66d192d6e20d8951e63`；
  - 硬预算：启动 `2` / 代次 `2` / 极简模型请求 `3`（仅 ChatGPT 订阅，API **`$0`**）/ OAuth `0` / 批准工作区写入 `0` / 拒绝哨兵尝试 `1`；
  - 风险披露：`RR-A1..RR-A6`（宿主零 Keychain 读取，官方 `codex 0.179.0` 共享同 UID `ai_asid`/`keyring`）；
  - 签署入口：直接回复 [#32 8087562411](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8087562411) §4 单次合并签署块。

---

## 6. Stage 02 并行工作包协调与跨阶段防火墙（`LIBRAVION-STRATEGIC-SCHEDULING-010`）

ZCode 暂时暂停，由 AGY 接续 Stage 02 工作包协调，直接复用 ZCode 已归档的 **Stable Transition Plan v0.2**（分支 `docs/stable-transition-plan-v0.2-archive` @ `3741ee8cccd3ef680b5fca32dd9b692409d94b54`，PR `#40`，第 73–87 行，不重复历史研究）。

| 工作包 | v0.2 对应项 | 节点 / 状态 | 固定输入 SHA | Owns（仅新增文件，与 Stage 01 零重叠） | 禁止触碰 |
| --- | --- | --- | --- | --- | --- |
| **Issue `#39`（已加载会话只读搜索）** | 02.7（子项） | `kody1126`（**原样保留**；`#39 8086752211` 已交回执，仅原库 `push=false` 阻塞） | `c191bea4` | `apps/desktop/src/{sessionSearch.ts,SessionSearchDialog.tsx,sessionSearch.css}`、`apps/desktop/test/stage02-session-search.test.mjs`、`docs/delivery/STAGE02-SESSION-SEARCH-001.md` | 全部既有文件与 Stage 01 分支 |
| **`WP-S02-022-TREE`**（项目会话树与新建后自动跳转模型 + 独立组件） | 02.2（A 类） | **MiniMax**（待认领；建议分支 `minimax/stage02-project-tree-001`） | `c191bea4` | `apps/desktop/src/projectSessionTreeModel.ts`、`apps/desktop/src/ProjectSessionTree.tsx`、`apps/desktop/test/stage02-project-session-tree.test.mjs`、`docs/delivery/STAGE02-PROJECT-SESSION-TREE-001.md` | 全部既有 UI（含 `Alpha2Sidebar.tsx`、`Desktop.tsx`、`tier1a*`）、`kody1126` 的 5 个文件、全部 Rust 源码、Stage 01 分支 |
| **`WP-S02-027-LIFECYCLE`**（会话移动、归档与恢复离线持久化契约） | 02.7（补齐，A 类） | **DSH**（待认领；建议分支 `dsh/stage02-session-lifecycle-001`） | `c191bea4` | `apps/desktop/src-tauri/src/session_lifecycle.rs`、`apps/desktop/src-tauri/src/session_lifecycle_v10.sql`、`apps/desktop/src-tauri/tests/stage02_session_lifecycle.rs`（经 `#[path = "../src/session_lifecycle.rs"]` 独立运行，无需改 `main.rs`/`store.rs`/`Cargo.toml`）、`docs/delivery/STAGE02-SESSION-LIFECYCLE-001.md` | `main.rs`、`store.rs`、`project_folder.rs`、`engineering/`、`native/`、`Cargo.toml`/`Cargo.lock`、`kody1126` 与 MiniMax 文件、Stage 01 分支 |

- **后续排期（暂不提前集成或并发改共享外壳）**：`02.1`（普通/项目对话统一）、`02.8`（输入框/侧栏/UX 收敛）待 Stage 01 `WP-S01-INT-01` 完成后再排；`02.3`（原生执行可见性）、`02.4`（全局活动中心与并行后台任务）及 `02.5`/`02.6`（六 Agent 连接与额度）依赖 Stage 01 收口及真实运行时证据；`02.9` 为最终实际使用验收。
