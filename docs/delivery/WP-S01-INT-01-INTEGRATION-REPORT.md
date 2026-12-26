# WP-S01-INT-01 · Stage 01 五候选集成执行报告

状态：**`READY_FOR_GROK_COMBINED_QA`**（`AUTH-B3` **REJECTED**；`AUTH-B4-T1A` **`HOLD`**；未合并 `main`/`integration`，未启动真实 Provider，未访问真实凭据，未正式发布）

关联指令：`LIBRAVION-STAGE01-INTEGRATION-EXECUTION-012`  
前置回执：Grok Build Host / Watchdog 六项定向独立验收 **`PASS`**（[#32 8088597231](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8088597231)，证据 `bf6b8fd23f991c944f1475b101aee91fa929e44d`）  
复用规范：[STAGE01-INTEGRATION-PREP-002.md](STAGE01-INTEGRATION-PREP-002.md)、[PERSONAL-STABLE-01-DELIVERY-CONTRACT.md](PERSONAL-STABLE-01-DELIVERY-CONTRACT.md)

---

## 1. 五候选合入与固定提交栈

分支：**`agy/wp-s01-int-01`**（基于 `agy/stage01-int-01-prep` @ `461e49dcfdb816d05bd35527b69603acbc56ea6e`）

| 固定候选 | 输入 SHA | 合入提交 | 冲突与处理 |
| --- | --- | --- | --- |
| **Mac Foundation** | `c191bea44265433313ee2bbe2c133a92e620b4c1` | 基线 | 保留 7 个相同文件、3 个 Foundation 严格超集（`native_preview/{mod,tests}.rs`、`updates.rs`）及 `dsh_native.rs`、`events.rs`、`state_contract.rs`、`Cargo.toml`/`Cargo.lock` |
| **MiniMax UI** (`WP-S01-UI-01`) | `372cdd827f0d7226c7de4f720efe2772d1008e61` | `df9d83cdb7d64778bab1acb06400ecbd9c4ca365` | `cherry-pick` 零冲突（4 个纯新增文件） |
| **DSH Mac** (`WP-S01-MAC-01`) | `616940e1720afee83c69b8695736b200eac5425a` | `819f9b888636d16d8653df21cbfe5695142581cd` | `cherry-pick` 零冲突（`project_folder.rs`、`main.rs`、`store.rs`、`engineering/mod.rs`） |
| **Provider Closure** + **Host / Watchdog** (`WP-S01-HOST-01`) | `ab0fe487f805e1dce2e1917f943a9811ddc4970e` / `46cf43bee3d418df694906b584c1bdb1ccdd60b9` | `4562aaad49f2eae660740108c62912eb8c859de2` | 外科合并 `main.rs`（保留桌面 Tauri `main()`、`MAC-WK-001` `tauri://localhost`、`pick_project_folder`，仅加 `#[cfg(all(target_os = "macos", test))] mod mac_chat;` 与 debug 探针早退）、`native.rs`（保留 `spawn_checked` 拒绝守卫与 `uncontained_launch_is_denied_even_in_test_binary`）、`build.rs`（追加 3 条 `rustc-check-cfg`）；原样合入 `docs/engineering/provider-trust-fix-001/`（92/92） |
| **非实时 Host / IPC / UI 接线 + AUTH-B4 摘要勘误** | — | `e6f0acedee4becab8ae4e573f5d1e56719990ba7` | 新增 `tier1a_ipc.rs`、`tier1aHostClient.ts`、`Tier1aHostSurface.tsx`、`stage01-tier1a-integration.test.mjs`；`app_data.rs` 增补 macOS `HOME/Library/Application Support/com.libravion.desktop` 回退；修正两份交付文档中的 `1cc61112` 笔误 |

---

## 2. 非实时 Host / IPC / UI 接线与安全不变量

- **`apps/desktop/src-tauri/src/tier1a_ipc.rs`**（Release 安全、零 G-2 禁用标记）：
  - 注册 3 条非实时 Tauri 命令：`tier1a_host_status`、`tier1a_record_disclosure`、`tier1a_recover_reboot`（全部经 `only_main_window(&window)?` 守卫）。
  - 返回与 `Tier1aHostSnapshot` / `TIER1A_HOST_SNAPSHOT_SHAPE` 精确对齐的 11 字段 camelCase DTO；`admissionStatus` 恒为 `"disabled_pending_auth_b4"`，`liveLaunchAllowed` 恒为 `false`。
  - 接受载荷 `Tier1aDisclosureAcceptInput`（`deny_unknown_fields`）仅允许 `{ disclosureVersion, acceptedBy, acceptedAt }`；`pin_sha256` 与 `summary_sha256` 严格由宿主计算并写入 `tier1a-v1/lease.sqlite3`（与 `Tier1aLedger` 同构，含 `0700`/`O_NOFOLLOW`/`flock` 重试/`HOST_LOST` 隔离/域防重叠及 `kern.bootsessionuuid` 核验恢复）。
  - 绑定目录身份校验直接复用 `project_folder::darwin_directory_identity`，仅在 `volume_id + directory_id` 与实时盘上目录完全一致时返回 `boundProjectId`/`boundVolumeUuid`/`boundInode`。
- **`apps/desktop/src/tier1aHostClient.ts` & `Tier1aHostSurface.tsx`**：
  - 对 `Tier1aHostSnapshot` 11 字段执行严格运行时校验；在 `Desktop.tsx`（项目面板）与 `EngineeringWorkbench.tsx` 挂载只读状态横幅、非隔离披露弹窗触发与重启核验恢复入口。
- **`native::tier1a_runtime` / `native::tier1a_host` / `native::chat::{b4_probe, tier1a_codex}`**：继续严格限制在 `#[cfg(all(target_os = "macos", any(test, b4_tier1a_probe)))]`。
- **`engineering::admit()`** 维持仅 Windows + Medium；`Self::Official => false` 与 `enum CompletenessEstablished {}` 原样不变。

---

## 3. 组合回归、G-1..G-4 安全门禁与实测结果

完整原始记录见 [gates-and-regression.txt](evidence/wp-s01-int-01/gates-and-regression.txt)：

- **前端**：`typecheck` `exit 0`；`npm test` **`299/299 PASS`**（含 18 项 UI 组件测试 + 3 项新增集成接线测试）；`npm run build` `exit 0`（`1749` 模块，917 ms）。
- **Rust**：
  - 全量默认回归（生产代码完全一致）：**`569 passed; 0 failed; 4 ignored; exit 0`**（100.41 s，移除 `dsh_c1_tests.rs` 占位测试后活跃总数 `572` = `569 pass / 0 fail / 3` 不变基线 ignored）。
  - 干净 Commit 4 定向 `tier1a_` / `b4_`：**`44 passed; 0 failed; 0 ignored; exit 0`**（0.87 s）。
  - Debug `--cfg b4_tier1a_probe` 编译：`exit 0`（`5,805,560` B / `6310d185...225c`）；18 项负向 CLI 脚本：`exit 0`。
- **G-1 Release 构建**：`Mach-O 64-bit executable arm64`，`17,183,392` B / SHA-256 `90ffbc18ce9059485165f74ee578622efdd20e3ec8ddf08063a64f1aef7655cf`（`$HOME` 字面量 `627` 处，属保留打包债，不上传二进制）。
- **G-2 52 禁用标记扫描**（原始字节 + `nm` 432 行）：**`TOTAL_VIOLATIONS=0`**（Debug 正向对照命中 13 项，含 `B4_PROBE_ERROR`）。
- **G-3a/b/c**：Release + `h1_handshake_probe`、Release + `b4_tier1a_probe`、Debug 双探针互斥全部 **`exit 101`** 精确阻断。
- **G-4 冻结对象与完整性**：12/12 未变动冻结对象与 `5ca946c0` 精确一致（另 3 个按 Stage 01 计划演进对象已登记）；静态不变量全绿；`SHA256SUMS-PUBLIC.txt` **`92/92 OK`**；`b4-watchdog.py` 自测 pass `rc=0` / timeout `rc=124`（`SIGTERM`）。

---

## 4. DSH C1 真实 macOS `NSOpenPanel` 验证

详见 [dsh-c1-nsopenpanel.txt](evidence/wp-s01-int-01/dsh-c1-nsopenpanel.txt)：
- 独立主线程 runner（`DSH_C1_MAIN_THREAD=1`）直接调用未修改的 `project_folder::{pick_folder, validated_folder, darwin_directory_identity}` 与 `project_folders_v8.sql`：
  - Case 1 打开并选择目录：`PASS`（真实 `NSOpenPanel`，`flags=0b001` 仅允许目录单选，返回目录通过校验且 `volume_uuid_len=36`, `inode>0`）。
  - Case 2 打开并取消：`PASS`（返回 `Ok(None)`）。
  - Case 3 SQLite 持久化与重开：`PASS`（取消后原绑定字段零变化）。
  - Case 4 同路径目录替换拒绝：`PASS`（inode 不匹配）。
- 边界披露：弹窗关闭采用程序化 `stopModalWithCode:1/0`，物理人工点击确认保留至 `Personal Stable 01` §3.6；**DSH C2 Windows 原生回归：`not measured`**。

---

## 5. AUTH-B4 审批材料摘要审计

详见 [auth-b4-digest-audit.txt](evidence/wp-s01-int-01/auth-b4-digest-audit.txt)：
- `PROVIDER-R2-AUTH-B4-SINGLE-AUTHORIZATION-PACKET.md` 实测 SHA-256 = **`1cc6611210e82efd5e8a2a2f367324a5ea58653d901d232a459cdeb1d0bc3732`**（与 `SHA256SUMS-PUBLIC.txt` 第 16 行完全一致）。
- `evidence/b4-watchdog.py` 实测 SHA-256 = **`dfa0500179aee2fb76b0fc48bf8100360b6829ed89212db43e2db4b9b05a3ab1`**。
- 已修正两份交付文档中的错误缩写 `1cc61112` → `1cc66112`（`docs/` 下零残留 `1cc61112`），**未修改 `docs/engineering/provider-trust-fix-001/` 下任何已审计文件**（`git diff` 为空）。

---

## 6. macOS ARM64 离线集成预览候选

详见 [macos-preview-bundle.txt](evidence/wp-s01-int-01/macos-preview-bundle.txt)（产物位于仓库外本地预览目录，未入库）：
- `Libravion.app/Contents/MacOS/Libravion`（ad-hoc 重签，`codesign --verify --deep --strict` `PASS`，**未公证**）：`17,083,632` B / SHA-256 `e84f80cd5edbe1ced473822fd23a4ae0983a93bb202d80cd001b7dcb06eef893`
- `Libravion-Stage01-Preview-arm64.dmg`：`6,684,518` B / SHA-256 `c4db60f2a976adb3351e7cc5c8bfc8dd00fc843af45abc721f710b37362a2bcd`
- 原生冷启动烟测（`LIBRAVION_DATA_ROOT` 规范化 `0700` 临时目录 + `LIBRAVION_GUI_NO_PROVIDER=1`）：5s 存活 `true`、`RSS=96,176 KB`、子进程 `0`、stdout/stderr `0 B`、`SIGTERM rc=-15`、退出后无残留；CoreGraphics 检出主窗口 `Libravion`（`1512x884@0,33`）。

---

## 7. Stage 02 并行事项与剩余阻塞

- **Stage 02 PR `#41`**：经 `gh pr view 41` 核验已处于 **`MERGED`** 状态（base `integration/stable-stage02`），未影响 Stage 01 关键路径。
- **剩余阻塞与 `not measured`**：
  1. **`AUTH-B4-T1A` 维持 `HOLD`**：未获 Human 单独授权，未采集真实 pin/ledger/config 哈希，未执行真实实验；真实 Provider / 模型请求 / OAuth / Keychain / 真实账本 / 真实系统重启均 **`not measured`**。
  2. **DSH C2（Windows 原生回归）**：`not measured`（保留为跨平台门禁）。
  3. **打包债**：`$HOME` 字面量 `627` 处、未公证 ad-hoc 签名、异目录复现对比仍保留至正式打包阶段收口。
  4. **物理人工界面检查**：`NSOpenPanel` 人工点击与 WKWebView 深浅主题/窄窗目视检查待 Human 在预览包及 `Personal Stable 01` §3.6 确认。
- **`AUTH-B4-T1A` 最终 Human 审批入口**：[#32 8087562411](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8087562411) §4 单次合并签署块。
