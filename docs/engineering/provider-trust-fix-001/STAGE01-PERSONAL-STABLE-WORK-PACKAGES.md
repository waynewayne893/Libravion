# Stage 01 Personal Stable 剩余产品接入工作包与依赖

本清单基于两条**已获正式冻结/验收**的固定输入与实际 Git 差异（共同祖先 `9f03336ccc22a48d56df75cbf3e8963a752c9c5e`），规划 Stage 01 剩余 Mac Host / IPC / UI 与 Personal Stable 落地工作包。

## 1. 固定输入与复用基线（严禁重复建设）

- **Mac Foundation 冻结基线**：`agy/macos-foundation-freeze-001` @ **`c191bea44265433313ee2bbe2c133a92e620b4c1`**（ZCode `a366bcfd36022c6a82ba294841961146aab3af19`，Codex `#36 8084967847`，Human 已批准基础工程冻结）
- **Provider D1–D3 正式验收基线**：`agy/stage01-provider-closure-001` @ **`ab0fe487f805e1dce2e1917f943a9811ddc4970e`**（代码 **`3d88216042ff8d90de8a0e191250a28205f49232`**，Grok Build `PASS` `#32 8085737399` / `ce97009e51ceec5cdef74e544a7db232a41f1a0e`）
- **已验证非文档重叠面（`c191bea4` vs `3d882160`，共 12 个文件）**：
  - `apps/desktop/src-tauri/src/agent_adapter/dsh_acp.rs`
  - `apps/desktop/src-tauri/src/agent_auth.rs`
  - `apps/desktop/src-tauri/src/app_data.rs`
  - `apps/desktop/src-tauri/src/dsh_live_unsupported.rs`
  - `apps/desktop/src-tauri/src/main.rs`
  - `apps/desktop/src-tauri/src/native.rs`
  - `apps/desktop/src-tauri/src/native_preview/mod.rs`
  - `apps/desktop/src-tauri/src/native_preview/tests.rs`
  - `apps/desktop/src-tauri/src/process_fixture.rs`
  - `apps/desktop/src-tauri/src/process_host_unsupported.rs`
  - `apps/desktop/src-tauri/src/runtime_tests.rs`
  - `apps/desktop/src-tauri/src/updates.rs`
- **明确不重复建设**：`c191bea4` 已冻结的桌面壳层（`Alpha2App.tsx`、`Desktop.tsx`、`EngineeringWorkbench.tsx`、`ProjectFolderCard.tsx`、`MAC-WK-001/002`、`PERF-RT-001`、`clear_pending`）以及 Windows 已有审批/工程语义（`engineering/job.rs`、`project_folder.rs`、`native.rs:1200-1206`）。

---

## 2. 工作包分解、文件所有权与依赖

| 工作包 | 状态 | 建议节点 / 独立性 | 固定输入 SHA | 允许修改（Owns） | 禁止触碰（Must Not Touch） | 完成标准（Done Means） |
| --- | --- | --- | --- | --- | --- | --- |
| **`WP-S01-HOST-01`** 非实时 Tier 1A 宿主门面与看护脚本 | **已完成（本分支）** | AGY；不依赖 `AUTH-B4` | `ab0fe487f805e1dce2e1917f943a9811ddc4970e` | `native/tier1a_host.rs`（新）、`native/tier1a_runtime.rs`（仅加 `latest_generation`）、`native.rs`（+2 行 cfg 门控）、`docs/engineering/provider-trust-fix-001/evidence/b4-watchdog.py` | 15 处 G-4 冻结对象、`mac_chat.rs`、`engineering/`、`project_folder.rs`、Release 默认路径 | `tier1a_` 定向测试通过；`--cfg b4_tier1a_probe` 构建通过；`b4-watchdog.py` 正常/超时双自测通过；默认 Release 字节不变且 G-2 `TOTAL_VIOLATIONS=0` |
| **`WP-S01-UI-01`** Tier 1A 披露弹窗、状态横幅与模型（零改动既有 UI） | **READY（可派 MiniMax）** | MiniMax（不强制并行）；独立于 `AUTH-B4` | `c191bea44265433313ee2bbe2c133a92e620b4c1`（新分支 `minimax/stage01-tier1a-ui-001`） | 仅新增：`apps/desktop/src/tier1aDisclosureModel.ts`、`apps/desktop/src/Tier1aDisclosureModal.tsx`、`apps/desktop/src/Tier1aStatusBanner.tsx`、`apps/desktop/test/tier1a-disclosure.test.mjs` | 全部既有 `.ts`/`.tsx`/`.css`（含 `MacChat.tsx`、`Alpha2App.tsx`、`Desktop.tsx`、`EngineeringWorkbench.tsx`）、全部 Rust 源码、Stage 02 目录 | 与 `Tier1aHostSnapshot` camelCase 字段对齐（`admissionStatus`/`liveLaunchAllowed`/`disclosureVersion`/`disclosureAccepted`/`rebootRecoveryRequired`/`knownResidualBlocked`）；禁止“完全隔离/已遏制/treeConfirmed”虚假文案；`npm run typecheck && node --test test/tier1a-disclosure.test.mjs` 通过 |
| **`WP-S01-MAC-01`** macOS 原生文件夹选择器与持久卷身份校验 | **READY（可选派 MiniMax 或空闲 DSH）** | 仅当节点未承担 Stage 02 时分配；独立于 `AUTH-B4` | `c191bea44265433313ee2bbe2c133a92e620b4c1`（新分支 `<agent>/stage01-mac-folder-picker-001`） | `apps/desktop/src-tauri/src/project_folder.rs`（macOS `pick_folder` + Darwin `(volume_uuid, inode)`）、`apps/desktop/src-tauri/src/main.rs`（仅 macOS `pick_project_folder` 分支）、`apps/desktop/src-tauri/src/store.rs`（仅 `bind_project_folder` 的 `#[cfg(target_os="macos")]`）、`apps/desktop/src-tauri/src/engineering/mod.rs`（仅 macOS `verify_directory`） | `harness.rs`（保持 `admit_live` 关闭）、`native/chat/*`、`native/tier1a_*`、`apps/desktop/src/`、`Cargo.toml`/`Cargo.lock`（优先零新 crate）、Stage 02 文件 | `store.rs` 与 `verify_directory` 持久化并校验 `ATTR_VOL_UUID` + inode；符号链接/换目录拒绝测试通过；`cargo test --offline --locked project_folder` 通过；不放宽 `Official` 或工程准入 |
| **`WP-S01-INT-01`** 非实时双线收敛集成 | **PENDING** | 协调者；依赖 `WP-S01-HOST-01` + `WP-S01-UI-01`（+ 可选 `WP-S01-MAC-01`） | `c191bea4` + `agy/stage01-finalization-prep-001` | 协调 12 个非文档重叠文件并完成组件接入 | 不合并 `main`/`integration`；不提前翻开 `DisabledPendingAuthB4` 或 `Official::helpers_cleared()` | 双线单测/前后端构建/G-2 零违规/G-4 冻结对象核验通过；仍保持实时准入关闭 |
| **`WP-S01-LIVE-01`** 实时准入切换、打包债收口与 Personal Mac Stable 验收 | **BLOCKED（等 `AUTH-B4-T1A` PASS + 单独 Human 批准）** | 协调者 + Grok Build + Human | `WP-S01-INT-01` 输出 + `AUTH-B4-T1A` `PASS` 回执 | 准入门控切换、`mac_chat.rs` 显式 allowlist、打包配置（工具链固定、路径重映射、strip 失败阻断、异目录重建比对）、本地安装验收清单 | 禁止越过 `AUTH-B4-T1A` 或跳过打包泄露扫描 | 真实 `codex 0.179.0` 最小生命周期通过、打包债清零（或显式披露）、Human 签署 Personal Mac Stable 验收 |

---

## 3. 依赖关系图

```text
Mac Foundation Frozen (c191bea4) ──┬──► WP-S01-UI-01  (独立可做，MiniMax)
                                   ├──► WP-S01-MAC-01 (独立可做，可选 MiniMax/DSH)
                                   │
Provider D1–D3 Accepted (ab0fe487) ├──► WP-S01-HOST-01 [已完成]
                                   │         │
                                   ▼         ▼
                                  WP-S01-INT-01 (非实时收敛集成，仍保持 DisabledPendingAuthB4)
                                             │
AUTH-B4-T1A 单次授权签署 ─► 真实实验 PASS ───┴──► WP-S01-LIVE-01 (正式准入 + 打包债收口 + Personal Stable)
```

---

## 4. 并行与算力边界

- **不干预 Stage 02**：本清单仅覆盖 Stage 01 Personal Stable 落地路径，不触碰 `zcode-stage02-bootstrap-001`、Issue `#38` 或任何 Stage 02 分支/文档。
- **不强制全员并发**：仅在明确有空闲额度且无文件冲突时派发 `WP-S01-UI-01` / `WP-S01-MAC-01`。
- **避免重复审计**：Mac Foundation（`c191bea4`）与 Provider D1–D3（`ab0fe487`）已获正式冻结/验收，后续工作包仅验证自身增量与必要的门禁。
