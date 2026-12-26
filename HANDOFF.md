# 当前交接

## Personal MVP · Mac B1 首条消息与隔离登录 · 2026-12-26

- [Issue #49 接管记录](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8096645225) · 输入 `4d37a41c253c0d426d1b74ef16a9b6f0b38134d8` 通过前序独立复核后，Human 真实聊天验收未通过。新候选固定 SHA、启动入口与证据摘要见 #49。
- [√] 只读检查失败现场。工作区有 1 个会话、0 个线程绑定、0 个轮次。原发送守卫读取不存在的 `workspace-v1/runtime`，在登记和发送前失败。固定版 0.179.0 全新目录实测旧路径为 `NotFound`，B1 真实隔离工作目录通过校验。前端原先将预检拒绝也显示为未收到确认。历史日志没有完整 IPC 报文。
- [√] Mac B1 只检查当前连接绑定的隔离目录。独立登录入口仅开放给已发现固定包的 B1 Codex，登录后重新连接。模型列表不能证明已授权。保留身份、普通订阅额度、模型、进程组互锁与禁用 Provider 的否决条件。
- [√] 只将原生端明确证明登记前失败的请求标为未发送。回执丢失仍需核对，禁止自动重发。处理原生开始通知、流式文本和执行事件，只展示 Provider 公开摘要。临时线程续聊核对当前加载的线程、目录与已完成轮次，重启后只读历史。
- [√] Mac ARM64 前端定向 72/72、Rust 定向 48/48。收紧临时线程复查并补测登录后重跑相关子集 6/6，计数不叠加。合成 stdio / IPC 覆盖中文两轮、额度拒绝、未登录、丢失回执及原始推理隔离。固定包仅做握手、配置审计、目录与未登录账户读取。原生 debug 构建与离线启动通过，SQLite v10 完整性检查正常，0 轮次。
- [ ] 新版本等待独立复核和 Human 真实聊天。未进行真实登录、真实模型请求或重发。使用新隔离目录，进入「Agent 与账户」完成 Codex 官方授权、重新连接、读取账号与额度，再由 Human 在新会话手动发送新消息。仅 Human 实际聊天成功可验收。B2 / PTY 关闭，AUTH-B3 REJECTED，AUTH-B4-T1A HOLD，Stage 03–05 冻结。

## 历史记录 · Personal MVP · B1 最终整改 · 2026-12-26

- [Issue #49 接管记录](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8096184978) · Codex 接续 [Asuka 增量复验](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8096081183)。输入为 `integration/personal-mvp-s01-s02` 的 `6898ecc402ff4b46fb53890be75f015a1b00c81d`，候选 SHA 和复现命令见该 Issue 最终回执。
- [√] 根进程已回收且进程组为 `EMPTY_OBSERVED` 才释放 B1 连接。首次及重复关闭共用此条件。`KNOWN_RESIDUAL`、`UNKNOWN` 在本次 Registry 生命周期内保持阻断，后台维护不能自动解锁。进程组为空仍不证明整棵进程树退出。
- [√] 注册表在启动后的进程组核验、握手、配置审计前接管子进程。任一步失败均走同一关闭路径，清理未确认时保留连接并拒绝重连。
- [√] 启动器只接受 `/private/tmp/libravion-personal-mvp-NAME` 单层目录。默认后缀为当前 UID。首次新建，重启复查所有者、0700 模式和绑定目录身份的标记。拒绝接管无标记目录，不修改用户原有权限。临时目录可能被系统清理，仅供隔离验收。
- [√] Mac ARM64 定向 Rust 测试 67 通过、0 失败、1 跳过（真实 Provider 探针）。首次沙箱内两项启动会话读取失败，同组在本机沙箱外通过。模拟进程实测组空和组内残留，探针错误及初始化失败时的组状态使用测试注入。启动器语法及 3 组替身测试通过。原生 debug 构建成功，离线启动两次均复用同一 SQLite v10 文件，`quick_check` 均为 `ok`。
- [ ] `READY_FOR_HUMAN_B1_ACCEPTANCE`，等待 Asuka 独立复验和 Human 验收。复用历史前端 389/389、联合集成记录与 [AGY 固定包握手证据](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8095896567)。本轮未运行真实 Provider、登录或模型请求。
- 从仓库根目录执行 `bash apps/desktop/scripts/personal-mvp-mac-launch.sh --offline`。人工 B1 验收时将参数换成 `--b1-chat`，重启沿用同一专用目录，仅复核本地历史。保留 `LIBRAVION_GUI_NO_PROVIDER=1` 否决。B2 / PTY 关闭，AUTH-B3 REJECTED，AUTH-B4-T1A HOLD。Stage 03–05 冻结，交付后低成本维护。

## 历史记录 · Personal MVP · B1 严格准入与三项阻塞收口 · 2026-12-26

- 接续 [Asuka 验收阻塞回执](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8094971694)（前序 `8a2f04de6223c18355497e6011e4289c373384a3`），仅修复三项真实运行阻塞，优先完成 **Codex B1 严格聊天闭环**。
- **阻塞 1 已修（默认离线 / B2 关闭 / 数据根校验）**：
  - `harness.rs`、`engineering/mod.rs` 完整恢复默认闭合（`engineeringDispatch: false`、`strictMediumVerified: false`、`cfg!(windows)`，移除 env 放行与 `personalMacTier1a`）。
  - `apps/desktop/scripts/personal-mvp-mac-launch.sh` 默认 `MODE=offline`（`LIBRAVION_GUI_NO_PROVIDER=1`），仅显式 `--b1-chat` 启用 `LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1=1`；绝不 `unset LIBRAVION_GUI_NO_PROVIDER`（遇否决直接 exit 1）；严格拒绝相对路径、`..`、符号链接及重叠正式数据根 / `~/.codex` / `/Library/Application Support/Libravion` / `ChatGPT.app`。
- **阻塞 2 已修（严格复用冻结 `native/chat/` 准入）**：
  - `native/chat/mod.rs` 新增 `inspect_official_b1()` 与 `launch_official_b1()`，复用 `trust::inspect`（固定 `0.179.0` SHA-256 + 清单 + codesign Team/叶证书）、`ExclusiveHome`、`prepare_empty_cwd`、`env_clear` + 白名单、`--strict-config`、`initialize` `codexHome` 校验、`audit_chat_config`（`config/read` + `configRequirements/read`）与 `server.chat = Some(...)`。
  - `native.rs` 移除 macOS 上所有 env/Homebrew/wildcard 可执行路径发现与宽松 `spawn_checked` 放行；`native/login.rs` 仅在 OAuth 交换窗口临时切换 `h2_auth_only`，结束后无条件恢复（不复制 `~/.codex` 凭据）。
- **阻塞 3 已修（诚实停止语义）**：
  - `native.rs` 的 `Server::shutdown` 在 `chat.is_some()` 分支明确上报 `treeConfirmed: false`、`pgrpState`、`residuals: "unknown"`，并在 `stop.requested` 时始终发射 `stop.unknown`（不将组空等同于完整 tree exit）；非 chat 分支恢复 `cfg!(windows)`，`engineering/mod.rs` 恢复 `cfg!(windows)`（不写虚假 `tree_exited`）。
- **本机定向验证（macOS ARM64，未重跑无变更前端 389/389）**：
  - 启动脚本：`bash -n` exit 0；4 项负向拦截（`NO_PROVIDER=1` 否决、正式数据根、`..` 穿越、`~/.codex`）全部 exit 1。
  - Rust 定向：`cargo test --offline --locked -- native::tests:: harness::tests:: engineering::tests:: tier1a_ipc::tests:: --test-threads=1` **54 passed / 0 failed / 1 ignored**（3.91s）。
  - 原生构建：`cargo build --locked --offline --bin Libravion` PASS（`target/debug/Libravion`，`62,365,656 B`，92 警告，0 错误）。
  - 真实固定包 `0.179.0` 严格 B1 探针（`mac_live_b1_official_0179_strict_chat_probe --ignored`，5.23s）：`pinned_exe=/Library/Application Support/Libravion/providers/codex/0.179.0/bin/codex`、`exclusive_codex_home_isolated=true`、`models_count=12`、`audit_chat_config=passed`、`close_exit=treeConfirmed:false,pgrpState:EMPTY_OBSERVED,residuals:unknown`、`NO_RESIDUAL_CODEX`。
- **红线维持**：Gatekeeper 开启 · **`AUTH-B3 REJECTED`** · **`AUTH-B4-T1A HOLD`**（B2 工程与 PTY 在 macOS 关闭）· 未启动 Stage 03。

## 历史记录 · Personal MVP · macOS ARM64 真实 Codex 接线（MVP-1 / MVP-2）· 2026-12-26

- 主跟踪单：[Issue #49 · LIBRAVION-PERSONAL-MVP-INTEGRATION-READINESS-001](https://github.com/waynewayne893/Libravion/issues/49)。
- 基线分支：`integration/personal-mvp-s01-s02`（前序 MVP-0 合并提交：`503fe9c75d9120203ea8bbeb32d7866534867dd9`）。
- 变更文件（默认仍 fail-closed；`LIBRAVION_GUI_NO_PROVIDER=1` 无条件强制关闭）：
  - `apps/desktop/src-tauri/src/native.rs`：新增 macOS `codex` 二进制发现（含 pinned `/Library/Application Support/Libravion/providers/codex/0.179.0/bin/codex`）、`LIBRAVION_PERSONAL_MVP_MAC_CODEX=1` 显式准入门控、macOS 进程组启动（`process_group(0)`）与诚实停止确认（`pgrp_empty`），保持 `Server::attach` 签名不变；新增 3 项单元回归及 1 项 `#[ignore]` 实机 `0.179.0` 握手探针。
  - `apps/desktop/src-tauri/src/harness.rs`：由 `LIBRAVION_PERSONAL_MVP_MAC_TIER1A=1`（依赖 `MAC_CODEX=1` 且非 `NO_PROVIDER`）显式控制 macOS 个人工程能力上报；默认关闭时 JSON 与原版逐字节一致。
  - `apps/desktop/src-tauri/src/engineering/mod.rs`：支持 macOS 个人 Tier 1A `admit()`，并在 `Start` / `Reconcile` 前追加 `core.updates.check_tier1a_interlock()?`；`exited` 支持 macOS 进程组退出确认。
  - `apps/desktop/src-tauri/src/engineering/job.rs` 与 `tests.rs`：补齐非 Windows 空路径/越界遍历防御与回归。
  - `apps/desktop/scripts/personal-mvp-mac-launch.sh`：一键启动脚本（默认使用隔离 canonical 数据根 `/private/tmp/libravion-personal-mvp-data`，支持 `--offline` 与 `--data-root=...`）。
- 本机实测验证（macOS ARM64）：
  - 前端：`npm run typecheck`、`npm run build`（1770 modules）、`npm test` **389/389 PASS**（0 fail / 0 skip）。
  - Rust 定向：`cargo test --offline --locked -- native:: harness:: engineering:: updates::tests:: --test-threads=1` **318/318 PASS / 1 ignored**。
  - 原生构建：`cargo build --locked --offline --bin Libravion` PASS（`target/debug/Libravion`，`62,128,952 B`）。
  - 真实 `codex-cli 0.179.0` 本地非计费握手与停止探针（`mac_live_codex_0179_handshake_probe --ignored`）：发现 `0.179.0`、`models_count=9`、`account_read=ok:has_account=true:type=chatgpt`、`pgrp_empty_after_close=true`（2.81s）。
  - 隔离 GUI 实机启动烟测（5s，`LIBRAVION_PERSONAL_MVP_MAC_CODEX=1 LIBRAVION_PERSONAL_MVP_MAC_TIER1A=1`）：存活、v10 SQLite、`SIGTERM` 退出 `-15`、0 字节 stdout/stderr、退出后无残留 `codex app-server`。
- 待 Human 实机交互验收：V2 真实提示词流式对话、V3/V4 绑定测试项目目录的工程执行与逐项审批（`approval_policy=untrusted` / `approvalsReviewer=user`）、V6 重启持久化与是否迁移旧正式数据根。Gatekeeper 保持开启，`AUTH-B3 REJECTED`。

## 历史记录 · Personal MVP · Stage 01 × Stage 02 跨阶段集成（MVP-0）· 2026-12-26

- 主跟踪单：[Issue #49 · LIBRAVION-PERSONAL-MVP-INTEGRATION-READINESS-001](https://github.com/waynewayne893/Libravion/issues/49)。
- 集成分支：`integration/personal-mvp-s01-s02`（父母提交：Stage 01 `2057d69213f8d12cc4367e364154f8ae33e2efac` + Stage 02 PR #48 合并提交 `1180bddd0591c0b72c9f6d6ec37ab10ce1a7e2d0`，树 `7b92b21b11d7273c5a89ac0eb813ee39cf5e1e7e`）。
- 冲突收口：
  - `main.rs`：并行保留 `mod tier1a_ipc;` 与 `mod session_lifecycle;`，严守 `updates -> registry -> db` 锁序。
  - `updates.rs`：合并 `first_open` / `open_with_backup_sync` / `BackupFailure` 阻断；在 `prepare_migrated_snapshot` 与 `archive_settled_restore` 入口补加 `self.check_recovery_write()?`；维持无 `pending` 常规启动可见 `HOST_LOST` 并新增两项 v9→v10 × Tier 1A 跨阶段回归测试。
  - `Desktop.tsx` 前端测试：补齐 `tier1a_host_status` 闭合态 mock。
- 本阶段（MVP-0）验证保持 `LIBRAVION_GUI_NO_PROVIDER=1` 与 Gatekeeper 开启；Stage 02 与 Stage 01 历史证据保留见下方。`AUTH-B3 REJECTED`。

## 历史记录 · Stage 01 离线预览 · F-02 启动恢复增量

[Asuka 复验阻塞](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8090660034) · [Mac ARM64 执行记录](docs/delivery/evidence/stage01-codex-closure-001/f02-mac/receipt.json) · [用例及差异](docs/delivery/evidence/stage01-codex-closure-001/f02-mac/gates.txt)。本次从 `eb95a70fb836c3f370689fd4563a44165c87eb83` 接续。唯一候选为引入本节的提交，以 #36 回读的完整 SHA 为准。上轮云端 READY 状态已由 Asuka 的 BLOCKED 取代。当前等待增量独立复验，Mac 包资格 HOLD。AUTH-B3 REJECTED，AUTH-B4-T1A HOLD。

- [√] 启动时在 pending 安装或回滚打开工作库前检查工作区与 Tier 1A。恢复、失败回退、重试、归档和结算前重新检查。互锁失败直接返回，不把拒绝当成 SQLite 故障。结算落盘后若归档失败，保留 marker 并报告已结算，供下一次启动重试。无 pending 且无 marker 时仍可读取 HOST_LOST。
- [√] 合成数据验证。旧逻辑加同一批测试和首次打开注入接口后 10 项失败，普通启动通过。修复后新增 11 项全部通过。目录锁占用与 HOST_LOST 隔离分别注入，核对工作区及更新目录的路径、inode、修改时间、文件 SHA-256 和内存 pending。互锁为时点检查，未提供跨阶段租约，也不能回滚阻塞出现之前已合法完成的写入。
- [√] 定向 43/43。完整 Rust 首轮设置 GUI 禁用开关，547 通过、36 失败、3 忽略。自动审批拒绝在沙箱外去掉开关后重跑全套。仅将 36 项模拟测试在沙箱内以空 HOME 和仅含 Node 的 PATH 精确重跑，36/36 通过。两次按名称核对，583 项各有通过记录，未取得单次全绿结果。
- [ ] Asuka 只复验本次 `updates.rs` 增量和日志。使用干净的候选检出，在仓库根运行 `npm ci --offline --no-audit --no-fund && npm run build`，进入 `apps/desktop/src-tauri` 运行 `LIBRAVION_GUI_NO_PROVIDER=1 cargo test --locked --offline -- updates::tests:: tier1a_ipc::tests::f02_ --test-threads=1`。不要把定向、并发和完整回归的用例数相加。
- [ ] Human 验收、真实重启、Windows 原生验证、G1/G2、WebView 及新 ARM64 包未在本轮执行。历史脚本 `stage01-mac-validate.sh` 固定旧源码，后续原生验证须在独立副本中将构建标识绑定到经回读的唯一新 SHA，并保留干净工作树与差异校验。旧包不适用。

## 历史记录 · Stage 01 离线预览 · Codex 云端接续（已由上方状态取代）

[原生验证交接](docs/delivery/STAGE01-CODEX-CLOSURE-001.md) · `READY_FOR_MACOS_NATIVE_VALIDATION` · 源码 `029975c300ee8947fd37b690b870be8410c7c14c`。F-02 初始化锁和附属文件检查已修复，新增 F-01/F-02 Mac 回归待运行。Asuka 独立复验、真实重启、原生回归及新包均待完成。B3 REJECTED，B4-T1A HOLD。未上传。

## 历史记录 · Stage 02 · A2 最终增量 · 2026-12-26

- [#48](https://github.com/waynewayne893/Libravion/pull/48) 固定代码 `1c156cddae1cb76d64dbeb5e49641c56ae0e75e4`，目标 `8ae6c3433dce643f282cd8650707f000cc1a183e`。#45 `b2c2891eae9329ba09c37a5b16022964a3f52398` → #47 `bbbc362e3db2a1ebd19b9da238d7586247e52099`，#46 保持 `ddea570aa07b98ca3898bcf62bc838b222783fc1`。最终合并提交为 `1180bddd0591c0b72c9f6d6ec37ab10ce1a7e2d0`（树 `7b92b21b11d7273c5a89ac0eb813ee39cf5e1e7e`）。
- [Asuka 唯一遗留项](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8092609935) 已修并合入。带迁移信息的标记要求精确的归档身份。缺失或错配时保留现场。仅无迁移信息、已结算版本低于 10 的旧格式可按原时间规则继续验证。详见[交付与回滚](docs/delivery/LIBRAVION-STAGE02-FINAL-DELIVERY.md)和[第三轮证据](docs/delivery/evidence/STAGE02-A2-FINAL-002.json)。历史证据已保留。

## LIBRAVION-PREVIEW-004-WP01 · Preview.4 UI 与基础工程专项（DSH，进行中，待复核）

- [√] 调查/实现基线：实际安装 `0.2.0-preview.3` EXE 内嵌 SHA `b6290d848846244ffb8ab24207cd94cce3c5c760`（tree `4742530e7333d89925c87fb51166fecd978b677f`）。`dot/track-a-local-integration@5b5d2608` 是其祖先；Preview.3 只有 Actions packaging-review artifact，没有 GitHub Release。
- [√] 独立分支 `feat/libravion-preview4-wp01` 完成 D01–D08 前端实现：视口安全浮层/弹窗、动态模型与思考强度校正、底部快捷状态与既有 Codex 额度订阅、账户管理主操作/更多操作精简、默认 UI 与开发者诊断分层、默认软件更新仅当前版本/检查/发现后更新入口。未修改 Rust、签名、数据保护或 updater 后端；未推送、未创建 PR、未合并、未发布。
- [√] 验证：Node **231 passed / 0 failed**（36 个测试入口，新增 14 项）；TypeScript exit 0；Vite 生产构建 exit 0（1739 modules）；harness 脚本 `node --check` 通过。
- [ ] 未验证：当前沙箱无法启动渲染 harness（Vite `spawn EPERM`、Chrome DevTools 端口未打开，exit 3），因此项目页菜单/浮层高 DPI 矩阵需在可启动 Chrome/Edge 的 Windows 或 CI 执行；未做真实 WebView2 100/125/150/200% 人工验收；非 Codex 真实账号/额度和按模型思考强度依赖核心工程接口。详细记录：[LIBRAVION-PREVIEW-004-WP01](docs/delivery/LIBRAVION-PREVIEW-004-WP01.md)。
- [ ] 状态：实现本地完成，`review=pending`、`acceptance=pending`；等待 Human + ChatGPT 复核。

## Preview.4 · WP03 本地离线候选

- [√] 基于 `6d18b5983056eb03bdf0c0831168482942e0112d` 接续 `codex/preview-004-wp03-core-runtime`。已在独立工作树接入 #29 工作台，修复 Codex 登录协议、账户状态、DSH 动态强度、目录身份及审批与更新互锁。详见[工程交接](docs/delivery/PREVIEW-004-WP03.md)。
- [√] Rust 335 通过、3 忽略、1 过滤，Node 222 通过、桌面静态 3 通过、SQL 11 通过，TypeScript、Vite 和 Windows debug 编译通过。无真实登录、真实项目命令、付费推理或发布。版本号保持 Preview.3，代码尚未提交。候选补丁和本地证据在本工作树的 `reports/wp03-implementation-01/verified/`。
- [ ] 执行者离线核验完成，独立复核与人工验收待定。工程权限保持关闭，DSH 内部登录未开放。实机操作需单独授权，未推送、未发布。

## Track A · 持续交付与原位更新机制（DSH，2026-12-20）

- [√] 输入基线 `dot/track-a-local-integration` @ `29b933f1b5197d8e6978d892e8f756da6f0f034a`（`git fetch` 后与 `origin/dot/track-a-local-integration` 一致）。独立 worktree `.agents/worktrees/track-a-continuous-delivery`，任务分支 `dsh/track-a-continuous-delivery`。授权来自本轮 Human 直接任务：独立分支内实现、测试、构建、修复、提交、非强制推送、Draft PR；未发布正式 Release、未改生产签名密钥、未删除历史/用户数据、未清理现有本地工作区、未合并 `main`。
- [√] 实现：Tauri 官方 `tauri-plugin-updater` 2.14.1（`requireSignedVersion`）+ NSIS currentUser + GitHub Releases（仅手动 `track-a-release` 创建 Draft）；严格 Stable `X.Y.Z` / Preview `X.Y.Z-preview.N` 通道；Settings → 通用 → 软件更新（当前版本、构建 Commit SHA、检查、日志、一键更新、回滚）；下载后独立 SHA-256 校验 + 官方 Minisign/签名版本验证；更新目录/manifest 限本仓库 Release；未配置公钥时 fail-closed。
- [√] 数据与安全：持久数据迁到 `%LOCALAPPDATA%\com.libravion.desktop`（`workspace-v1`、`webview2-data`、`updater`）；旧便携工作区首次复制迁移，不删源目录；更新前 SQLite 在线备份（含 dbSha256/dbBytes 证据）+ 持久文件快照；pending 启动结算、`install_not_applied`/`rollback_not_applied`/`startup_recovered`；回滚仅限 `previousGoodVersion` 且目标 `schemaVersion >= 当前 DB user_version` 且 `persistenceVersion >= PERSISTENCE_FORMAT_VERSION`，不满足则拒绝。Codex（内存 + SQLite pending/unknown）、DSH Live（内存 + 持久账本未确认轮次）、Native Preview（内存 + `preview.json` 未决锁）在取更新锁前/取得锁后/启动安装器前被只读探测；持久探测不会自动核对或重发。历史 Release 与快照不自动删除，仅清理超过 24 小时的 `updater/tmp/staging-*`。
- [√] **DSH 修复轮（review 基线 `bb4735e06669fc2a15e523ad01aff1273b7d69cb`；[修复请求](https://github.com/waynewayne893/Libravion/pull/28#issuecomment-7885322942)）**：P0 数据库恢复改为证据校验（snapshot.json + SHA-256/字节数 + SQLite integrity/外键/user_version）→ 暂存副本校验 → 归档原库 → 原子切换 → `db-restore.json` 可重入标记；缺库/坏证据/复制或中途退出后再次启动先恢复，绝不由 `Store::open` 创建空库并误结算 `updated`，原库/快照/history 证据保留。P1 持久未决轮次阻止更新与回滚、取消与只读状态仍允许；长 Preview 版本快照 ID 改为有界短 ID 并验证可识别；Preview/DSH/SQLite 迁移与回滚格式回归通过。保留官方 Updater 签名校验、回滚闸门与安全检查。
- [√] 验证（离线/合成，无真实 Provider、无真实发布）：Rust **298 passed / 0 failed / 3 ignored**（本轮修复新增 9 项故障注入/重入/证据/长版本/持久 UNKNOWN/格式一致性回归）；Node **209 passed / 0 failed**（32 个测试文件，逐文件运行）；`tsc` exit 0；Vite 生产构建 1736 modules；`cargo build --release --locked --offline` exit 0，Release EXE 18,795,520 bytes，SHA-256 `e0f57d3cd80fc988187e021cd97b0dfa8b151cf28bff92f3fa0dc937a0f5c883`（`LIBRAVION_BUILD_SHA=ef26aaae...`，测试公钥编译，不是正式发布包）；`release-check --local` 与清单生成 CLI 通过（输出含 persistenceVersion=1）。
- [ ] **未完成/待授权**：生产更新签名密钥与 `LIBRAVION_UPDATER_PUBKEY`、Windows Authenticode 自动签名、真实签名 NSIS Draft 构建、联网下载/安装/重启/回滚实机验收、独立复核与人工验收。缺少正式签名材料前不得把未签名更新作为正式方案；不得发布正式 Release。
- [√] 交付身份：原实现候选 `eea4e75852abe350be727304d130d5e47de1913b`；**DSH 修复提交 `ef26aaae604e29c656b635d764ce8e823a0046a5`，tree `8ee34e2768cf4c149592adf53b78a39a2d624991`**；后续提交只回填记录，不改变修复提交身份。已非强制推送任务分支，Draft PR [#28](https://github.com/waynewayne893/Libravion/pull/28) 保持 Draft（base `dot/track-a-local-integration`，未合并、未发布；远端 head 以回执为准）。详细交付记录：[TRACK-A-CONTINUOUS-DELIVERY](docs/delivery/TRACK-A-CONTINUOUS-DELIVERY.md)；Asuka 操作规范：[TRACK-A-RELEASE-AND-UPDATES](docs/operations/TRACK-A-RELEASE-AND-UPDATES.md)。修复提交 Windows CI：[alpha2-windows-release run 50622668640](https://github.com/waynewayne893/Libravion/actions/runs/50622668640) **completed / success**（`Desktop regression` 与 `Windows release build` 两个 job 均 success；CI 通过不等于原位更新实机通过）。
- [ ] 复核状态：`execution=succeeded`（仅本地实现/离线验证/本地构建）；`review=pending`；`acceptance=pending`。Asuka/独立复核应以本候选 SHA 与发布规范独立核验，不把执行者记录当验收。


## Track A · Codex 与 DeepSeek Harness 独立执行及定向停止

### #23 · Track A 集成验收

- [√] 以 1bd375b11f31d8b78a55cc547a80bef813e1460c 为第一父提交，仅合入 d24e2224ce1beafe777d8ab3f347c0b068677bea。保留底部 Agent 栏和草稿测试。文本导入按 Codex 实际发送许可判断可用性，避免空集合导致按钮永久禁用。未引入 ZCode 候选。
- [ ] 本次构建与无 Provider 实机记录按集成 SHA 单独归档。GitHub MCP 不启用、不操作。真实推理、并行及定向停止不在本次实机范围内。

### #23 · P0 草稿隔离与误发送防护

- [√] 接续 `fcdfd820135316de45053a558f3257c3e910b4dc`。原实机输入 64 字符、读回 66 字符，发送前已拦截。同版禁用 Provider 后，16 次输入、覆盖和清空读回一致。旧样本缺少逐次输入事件，无法归因于特定输入源。
- [√] 旧回调、重复 Enter、迟到回执及核对后残留由组件与模拟 IPC 测试覆盖。按项目、Agent 和会话隔离输入框。只允许当前编辑器提交所见内容。核对成功只清理原请求的未修改草稿。
- [ ] 同 SHA Windows CI 和离线实机以对应运行目录的结果记录为准。本轮不调用真实 Provider。独立复核、人工验收待定。

### #23 · P0 早停与反向取消

- [√] 输入 `3c790a3c3de3b48f287f3df89c1c242eadcdd480`。前次 [Windows CI 50499891619](https://github.com/waynewayne893/Libravion/actions/runs/50499891619) 通过。前次首条输出前点击取消后约 5.15 秒才记录到同轮 turn_aborted，宿主未收到匹配终态，保持 Stop Unknown。流式输出中取消取得 interrupted 及 treeConfirmed。原生历史仅作事后对账，不用于解锁。
- [√] 本次在原 5 秒内登记并等待绑定轮次的用户消息完成或助手输出，若无事件则最迟约 2 秒进入单次中断写入，分别记录登记、写入、回执与超时。停止仍须原生终态和本地进程树退出。DSH 仅在匹配的已保存 ACP 终态显示原生轮次取消，不将其作为进程退出证明。Windows 本地 138 项前端及 IPC 测试通过。
- [ ] 本次提交对应 CI、首段输出前停止及反向停止需按同 SHA 的本机记录核验。沿用 Track A，本轮各授权两条新文本短任务，禁止自动重发。独立复核和人工验收待定。

### #23 · P0 Windows 收敛

- [√] 输入 `863ea43e6c39d5b14225ef9e675ce343b0e24ebe`。同一任务分支接续。仅宿主明确拒绝或已保存的对应终态可放开发送。IPC 丢失时按会话保留原请求与草稿，核对只查询该请求，原生会话仍存在不能证明请求完成。宿主先保存再发布终态。传输故障仍可能需要手动重连，丢失原响应且没有可靠终态时保持锁定。
- [√] Windows 本地 TypeScript、Vite 和 137 项 Node 测试通过，含双向停止、旧回执、核对失败、延迟与不同 DSH 会话。合成验证不证明真实 Provider 行为。MSVC 报 LNK1104，最小 C 编译写对象文件亦报 C1083。未改变系统设置。
- [ ] 以本次提交对应的 Windows Actions、候选哈希和实机记录为准。独立复核及人工验收待定。旧包不作为本轮验收依据。

### 前次验证记录

- 输入为 `dot/alpha2-dual-acp-validation` @ `276850f474d61ec1c2fefadad5260d5586a37f04`。独立分支为 `codex/track-a-dual-runtime-stop`。仅放行 Codex 与 DSH 的重叠提交。Codex 继续使用独占 registry 和完整轮次绑定，Preview 继续使用单个活动槽及宿主签发的请求 ID。取消回执只表示已登记。
- Linux 离线执行记录：Node 24 的 11 个无组件测试文件共 55 项通过。另用临时 Babel、ReactDOM 19.1.1、模拟 DOM 和 Tauri IPC 替身运行 `alpha2-agent-gate`、`alpha2-unified-workspace`、`desktop-connection`、`desktop-no-provider` 四组用例，43 项通过。新增双向用例在基线上均因第二个 Agent 无法发送而失败。修复后两个入口在首次请求仍挂起时都被调用，跨项目停止仅命中原请求，另一端继续输出并完成。另行直连两个 Node 协议替身，观察到 Codex 中断退出后 DSH 才输出第二段并返回 `end_turn`。
- 待 Windows 复核：npm 依赖下载返回 403，本环境缺少 tsc 和 Cargo。须用锁定依赖复跑 `npm run typecheck` 和 `npm test`，在 `apps/desktop/src-tauri` 执行 `cargo test dual_runtime_codex_stop_leaves_dsh_prompt_running`，核对 Windows Job 退出证明和 DSH 持久化结果。实际桌面双向并行、跨项目定向停止和迟到事件仍未实机验收。本轮未发起供应商请求。
- 实现提交 `3b8861e8db74a033f08736ed2f81f872a9880a4a` 的只读审计见[原生执行事件](docs/delivery/TRACK-A-NATIVE-EVENTS.md)和[工程目录权限](docs/delivery/TRACK-A-WORKSPACE-AUTHORITY.md)。目录拒绝回归为用例设计，未执行。

## TRACK A · 项目级 GitHub MCP 五类只读 + 本地工作区/会话上下文

- 输入基线：`1ba2f8e7be08dd813adc81f76cd6ac229dfc543d`（上一轮已推送候选；GitHub `main` 只读核对仍为 `6a430f45b7171ed02cf0af7e71e48113d4ce8418`，未合并、未改 main）。任务分支 `dsh/track-a-github-mcp-readonly`，沿用 `.agents/worktrees/track-a-github-mcp-readonly/Libravion`；本轮实现候选 `65f10a07d5274e6a304b3cf3af1cd910a31285c2` 已提交并推送且回读一致（随后仅回填交付记录）。
- [√] GitHub 只读门禁与真实传输扩展到五类：仓库、Issue、PR、分支、提交（`list_issues`、`list_pull_requests`、`list_branches`、`list_commits`、`search_repositories`）。调用前仍核对项目/当前选择/绑定/开关/仓库与 owner/repo 参数；每个工具只接受自己的参数白名单，写入/未知工具与越界参数在 transport 前拒绝。UI 五个按需只读按钮，逐次校验 source/live/endpoint，无轮询、无写入。
- [√] 本地工作区职责审计：既有原生 Windows 选择器、SQLite v8 按项目绑定、目录校验与直接 `.git` 识别保留；新增 `project_folder.rs` 4 个 Rust 测试（目录校验、项目隔离/重开持久化、真实 branch/SHA/脱敏 remote、gitfile linked-worktree 仍 unsupported）。
- [√] 会话↔项目↔cwd 的真实现状补齐：`unifiedSession.ts` 增加 `cwd` 与 `workspaceMode`（Codex 固定隔离空 runtime、`cwd=null`；DSH/AGY 透传宿主 Preview cwd）；项目页新增 `ProjectWorkspaceContextCard`，显示实际 cwd、项目归属与三 Agent 能力差异/重启需人工 resume 的边界；新增 SQLite 项目会话选择重开测试。未把项目文件夹当作 Agent 执行目录，未改 `Alpha2App.tsx`、`alpha2.css`、`AgentBottomDock.tsx`。
- [√] 执行者验证：Rust `cargo test --locked` 249 passed / 0 failed / 3 ignored；另跑 `live_github_mcp -- --ignored` 实网 **2 passed**（五类官方只读工具）；Node **138 passed / 0 failed**（新增 5 个）；`npm run typecheck`、`npm run build`（1724 modules）、desktop 静态测试 3 passed、SQL 11 tests / 102 statements 均通过。token 仅在宿主内存，未进日志/前端/数据库/仓库。
- [ ] **review=pending / acceptance=pending**；候选已推送，最终 HEAD 以远端分支回执为准。未合并 main、未建 PR/Issue。详见 [交付说明](docs/delivery/TRACK-A-GITHUB-MCP-READONLY.md)。


## LIBRAVION-UX-001 · Alpha.2 三 Agent 统一工作台集成（第三轮）

- [√] 输入基线：`minimax/ux-001-alpha2-p0` @ `4c4b00e1e`（Alpha.2 前端）与 `grokbuild/agy-native-002` @ `b0be321d`（AGY 原生能力，cherry-pick 为 `7ccd2f744`）。任务分支 `minimax/ux-001-triple-agent`，工作树 `worktrees/ux-001-triple-agent/Libravion`。已按 Human 授权推送任务分支，并继续使用 Draft PR [#24](https://github.com/waynewayne893/Libravion/pull/24)（base `dsh/mvp-triple-agent-connection-001`）。未合并 `main`。
- [√] **AGY 隔离证明绑定到已验证的 CLI 身份**：`agy_isolation_proven()` 不再是常量，改为「启动参数必须与 2026-12-18 进程打开追踪记录的那一组完全一致」；连接时 ACP 握手的 `agentVersion` 必须等于 `1.5.32`，否则拒绝连接。`LIBRAVION_AGY_ISOLATION_PROVEN` 仍不被读取，环境变量既不能授予也不能撤销。快照新增 `install.isolation.verifiedCliVersion`（只进开发者诊断）。
- [√] **AGY 进入统一工作台**：与 Codex、DeepSeek Harness 共用一个会话列表（徽标 CX / DS / AG）、一套模型与思考强度契约（AGY 的思考强度配置 id 为 `thought_level`）、一个会话工作台与后台活动抽屉；不新增页面；额度读取在任何状态下都禁用。
- [√] **取消回执不再覆盖工作台快照**：宿主对取消回答的是回执（`{"queued":true,"stopConfirmed":false}`），前端改为收到回执后重读 `status`，并用 `isPreviewSnapshot()` 拦截非快照响应。
- [√] **模型 / 思考强度应用失败即禁止发送**：新增 `previewPolicy.ts`（`decidePreviewTurn` / `previewSelectionRequired`）；应用失败保留输入、给出固定文案且不发送。跨 Agent 切换同时切换归属的宿主与流式状态。
- [√] **宿主原文只进开发者诊断**：默认界面只出现固定文案；回归断言默认界面不含 `ACP`、`PID`、`Runtime ID`、`Medium IL`、`strictMediumVerified`、`policy=null`、`LIBRAVION_AGY_ISOLATION_PROVEN`、`fixture`、`SQLite`、`UNKNOWN`、`Pool`。
- [√] **一处诚实性修正**：零字节文件不再被报告为已安装的 CLI（`agy_command_path_in`，跟随符号链接读取目标长度）。本机的 `%LOCALAPPDATA%\agy\bin\agy.exe` 是一个符号链接，指向 D 盘上 310,732,544 字节的真实可执行文件（`D:\金山毒霸搬家目录(勿删改)\大文件\安装包\agy_2.exe`），因此宿主如实报告「入口已发现」并尝试启动它。
- [√] 工程检查：`npm run typecheck`、`npm run build`（1720 modules）通过；`npm test` **105 tests / 105 pass / 0 fail**。
- [√] **CI 首跑暴露两处既有竞态**：本轮新增的 `cargo test` 步骤第一次在 `windows-latest` 上运行宿主回归，两条既有的崩溃回收用例（`unknown_turn_*`）失败——原因是它们在同一 tick 读取内核异步更新的作业对象计数。已改为等待宿主观察到进程消失（`wait_until_disconnected`），全部断言保留。这是既有竞态，不是本轮改动引入。
- [√] CI 运行 [`50457041526`](https://github.com/waynewayne893/Libravion/actions/runs/50457041526)（提交 `2b0de779a`）两个作业均 success：`Desktop regression`（前端构建 + 106 个 Node 用例 + `cargo test` **218 passed / 0 failed / 1 ignored**）与 `Windows release build`。本机无法运行 `cargo check` / `cargo test`（`link.exe` 报 LNK1104，构建脚本本身也要链接），宿主回归与原生二进制一律由 CI 产出。
- [√] **候选已部署**：`personal-alpha/v0.1.0-alpha.2/`，`Libravion.exe` 13,868,032 bytes，SHA-256 `0350944f0cc100c70df54f7bdfb087bf152b78e04836c9eb5f0a099794bd2870`。`v0.1.0-alpha.1/` 全部文件部署前后逐字节一致。打包时修掉三处交付完整性问题：中文说明的编码（脚本缺 UTF-8 BOM，被 ANSI 码页解码成乱码）、校验清单误含运行时状态、便携包误含运行时状态。
- [√] **实机三 Agent 验收通过**（`apps/desktop/scripts/alpha2-triple-agent-gui-smoke.ps1`，Windows UI Automation 驱动真实候选，**TRIPLE-AGENT GUI SMOKE PASS**，退出码 0，无残留 Antigravity 进程）：三个 Agent 同一界面、宿主会话还原进统一列表、AGY 由同一条路径建立自己的会话、默认界面无工程标识、宿主原文只进开发者诊断、`agyUsage=0`（额度从未读取）。账本四个会话：`dsh-s1`、`dsh-s2`、`antigravity-s1`（原生 `132d2fd1-…`，8 个模型，思考强度 `thought_level` 4 档，一轮真实回复 `OK`）与第二次验收建立的 `antigravity-s2`。三个状态条读数：Codex / DeepSeek Harness / Antigravity 均「已连接」。
- 交付证据：[Alpha.2 三 Agent 统一工作台](docs/delivery/ALPHA2-TRIPLE-AGENT.md)。
- [ ] 独立复核（`review`）与人工验收（`acceptance`）待 Human 发起；状态为 **READY FOR HUMAN HANDS-ON TEST — TRIPLE AGENT**。

## LIBRAVION-UX-001 · Alpha.2 P0 收敛与 Windows 交付（第二轮）

- [√] 审查基线 `b8d67bc2`（PR #24），沿用 `minimax/ux-001-alpha2-p0` 分支，未合并 `main`。
- [√] 收敛修复：DSH 新建会话失败即停止发送（不回退旧会话，模型/强度写入新会话）；运行中停止不再被 busy 门禁拦截（取消登记 ≠ 确认停止）；恢复 DSH 人工重连、历史会话恢复与 UNKNOWN 只读核对解锁；发送按钮与 Enter 统一能力/连接/忙碌检查（失败保留输入、兼容中文输入法、防重复发送）；修复跨 Agent 新会话切换、会话选中状态与后台消息归属。
- [√] 旧页面回归测试已迁移到统一工作台；`npm test` 现运行全部桌面端用例：**97 tests / 97 pass / 0 fail**（此前仅 `mock.test.mjs`）。
- [√] Alpha.2 生产前端构建产物与校验文件已放入 `personal-alpha/v0.1.0-alpha.2/`（`frontend/`、`SHA256SUMS.txt`、`ZIP-SHA256.txt`、`build/`、交付说明）；`personal-alpha/v0.1.0-alpha.1/` 未被覆盖或改动，用户数据未触碰。
- [ ] **Windows 原生宿主构建未完成（环境阻断）**：本机宿主策略拦截 MSVC `cl.exe` 与 `link.exe` 写入目标文件与可执行文件（C1083 / LNK1104，桌面终端内同样失败；`rustc --emit=obj` 正常），且缓存树中的 `vswom-sys` 构建产物已被移除，`cargo build` 必须重新调用 `cl.exe`。完整步骤已固化在 `apps/desktop/scripts/build-windows-release.ps1`，在允许写二进制产物的机器上执行即可补出 `Libravion.exe`。
- [ ] 以真实账户驱动 Codex / DeepSeek Harness 的桌面端端到端验证（新建会话、连续对话、模型选择、停止、重启恢复、后台状态）因此未完成；组件级回归与前端生产产物已覆盖前端行为。
- [ ] 独立复核（`review`）与人工验收（`acceptance`）待 Human 授权后另行发起；Draft PR #24 已更新。
## LIBRAVION-UX-001 · Alpha.2 Unified Workspace P0 前端重构（MiniMax）

- [√] 输入基线：`dsh/mvp-triple-agent-connection-001` @ `3015dd735`（Alpha.1 四模式实机形态所在分支）；任务分支 `minimax/ux-001-alpha2-p0`，工作树 `worktrees/ux-001-alpha2-p0/Libravion`。已按 Human 授权推送任务分支至 `origin/minimax/ux-001-alpha2-p0`（分支头以 `git ls-remote --heads origin minimax/ux-001-alpha2-p0` 回填；功能候选提交 `750de3797`）并创建 Draft PR [#24](https://github.com/waynewayne893/Libravion/pull/24)（base `dsh/mvp-triple-agent-connection-001`，评审面 22 文件）。
- [√] 导航与框架重构：单一左侧栏（标准 260px / 紧凑 236px，可折叠）+ 48px 顶栏 + 主工作区 + 320px 右侧全局活动抽屉。顶栏四模式切换、`PID` 徽章、「断开 Codex」、底部 `SQLite · 本机 · rt …` 工程状态栏、空态引导「连接 Codex 前，可以先记录本地笔记」与常驻门禁横幅全部移除。
- [√] 能力驱动契约：`apps/desktop/src/agentCapability.ts` 依据适配器真实声明渲染 Agent / 模型 / 思考强度控件；模型不支持思考强度时该控件整体隐藏（不置灰、不伪装）；Antigravity 可见但灰置，用户文案固定且不透传后端门禁原文，不触发额度查询。
- [√] 跨厂商统一会话列表与 `<UnifiedSessionView />`：Codex 与 DeepSeek Harness 会话同栏混排（双字母徽标 + 状态点）；内联流式输出与停止、`TURN_UNKNOWN` 琥珀条（不自动重发）、本地进程意外退出红色错误卡（明确「无法自动续跑」，不写「暂停 / 可恢复」）。
- [√] 设置四分栏：`通用` / `Agent 与账户` / `安全与权限` / `诊断（开发者）`。诊断页保留 Alpha.1 全部 7 个只读调度观测接口、Runtime ID / PID / IL / Cancel-Ack / AGY 隔离标志与 DSH fixture 诊断，并提供一键「复制诊断包」。
- [√] 门禁：后端适配器协议、安全隔离门禁与 DB-02 取证结构未改动；仅前端信息架构与状态呈现重组。工程写入、自动派工、云端接力在「安全与权限」中如实标注「尚未正式准入」，无假开关。
- [√] 工程检查：`npm run typecheck`、`npm run build`、`npm run test` 全部通过（仓库无 lint 脚本）。
- [√] 浏览器验收：`apps/desktop/harness/` 为 dev-only 桩化 IPC 验收入口（不进生产包），覆盖 UX-01~UX-10 十条交互证据。
- [ ] 独立复核（`review`）与人工验收（`acceptance`）待 Human 授权后另行发起；远端候选 SHA 与 Draft PR 未创建。
- **验证范围与限制**：浏览器验收使用桩化 Tauri IPC，真实 Rust 宿主（Codex / DSH 进程、Antigravity 隔离判定、SQLite 读回）未被实机驱动；`continuity` / `scheduler` 观测在桩环境恒为 Not Loaded，快照数据内容以真实后端为准。Codex 会话列表受后端 `store.rs` 契约限制，只返回当前项目下的会话。窄窗（<1024px）层级已写入 CSS，未在本次浏览器环境中做视觉核验。

## [#23](https://github.com/waynewayne893/Libravion/issues/23) · AGY-NATIVE-002

- 分支 `grokbuild/agy-native-002`，输入 `3015dd735fe1cd85f3796bb975cc2f64d5cabed3`（Alpha.1，AGY 仍阻断）。未改 `minimax/ux-001-alpha2-p0` 工作树，未合并 main。
- [√] 官方参数 `--gemini-dir`、`--app-data-dir antigravity-acp`、`--include-default-customizations=false`，且不设置 `GEMINI_HOME`。硬件断点追踪到一次完整 prompt 回复 `OK`，用户 hooks / plugins / MCP / skills / rules / `config.json` 打开次数为 0。阳性对照能看到对本机 `hooks.json` 的打开。
- [√] 会话门禁改为这条已追踪的启动配置。`LIBRAVION_AGY_ISOLATION_PROVEN` 不再被读取。
- [√] `agy usage` 在读到结果前打开用户 `antigravity-cli\secplugins\config.json`。额度在创建目录和启动 CLI 之前拒绝，不阻塞会话。
- [√] 产品路径实机：钥匙串自动连接、动态模型、`thought_level=low`、流式 OK、关闭后 Runtime 为 0、历史 resume、hooks 失败后的人工恢复、取消登记且 `stopConfirmed=false`。Rust `native_preview::tests` 24 passed。Node `native-preview.test.mjs` 8 passed。
- 候选：`D:\Libravion\agy-native-002-proof\candidate\Libravion.exe`，13,837,824 bytes，SHA-256 `B6C097F6E37AF0600F4216A2EA5112CB8A57AB76C7C6C690CA56F3CFB44F6541`。未做窗口冒烟。
- 残余：daemon 目录对象；额度禁用；无 OS 沙箱；取消不证明停止。CLI 内置 `plugins.swarm` 种子允许重启，其他插件仍阻断。Alpha.2 接续说明见 [AGY-NATIVE-002](docs/delivery/AGY-NATIVE-002.md)。
## [#23](https://github.com/waynewayne893/Libravion/issues/23) · Windows Personal Alpha v0.1.0-alpha.1

- 状态：**READY FOR HUMAN HANDS-ON TEST — PARTIAL AGENT SUPPORT**。`review=pending`，`acceptance=pending`。执行者自测不是 Human 验收。
- 输入基线 `3d96c936c1263a94a5aeba07c2a57d04c0c2680f`，分支 `dsh/mvp-triple-agent-connection-001`。远端在改动前与该提交一致。
- [√] AGY 额度查询在隔离未证明时于创建工作目录和 `agy usage` 之前拒绝；按钮在 `safeToStart=false` 时禁用。`agy usage` 没有 `--gemini-dir`，因此也不会对着用户 profile 启动。
- [√] 启动参数增加官方 `--include-default-customizations=false`。实机 `session/new` 接受该参数，隔离 home 没有出现用户全局 hooks、plugins、skills 或 rules。后续 prompt 是否仍会打开全局 hooks 仍未证明，AGY 继续独立阻断，未设置 `LIBRAVION_AGY_ISOLATION_PROVEN`。
- [√] Codex 与 DeepSeek 的既有实机证据复用，本轮未重跑完整专项。Rust 214 passed / 0 failed / 1 ignored。本轮 Node 改动文件通过；全量 Node 有一次与并发 Cargo 测试抢文件锁导致的失败，单独重跑 `desktop-form-context.test.mjs` 为 3 passed。`tsc` 与 `npm run build` 通过。
- 便携包：`D:\Libravion\personal-alpha\v0.1.0-alpha.1\Libravion.exe`，13,838,336 bytes，SHA-256 `4A8D263E761505A04CD47F9851086C91BE33D6FC1271195F0F46CEE40FCCE7F6`。同目录 zip 4,567,314 bytes，SHA-256 `6D9E07421A98AB3585BF029C5863B5217E1CB3C90656E871D0189240D8159D18`。本机无 NSIS，未生成安装向导。解包后的 EXE 已启动到 Tauri 窗口并正常退出 0。
- 安装与限制见 [Windows Personal Alpha](docs/delivery/WINDOWS-PERSONAL-ALPHA.md)。未合并 main，未发正式 Release。

## [#23](https://github.com/waynewayne893/Libravion/issues/23) · MVP-1B REQUEST CHANGES follow-up / 1

- 基线：已评审 `b251a8b4007108a2eb1c8271d25b9276227203ba`（远端 HEAD 核对无后续提交）；分支 `dsh/mvp-triple-agent-connection-001`；固定输入仍为 `0805dd82…`。状态：**READY FOR INDEPENDENT REVIEW**；`review=pending`、`acceptance=pending`。
- **候选**：`da2089165bb6e5cd0185a9cf14b586651b81db65`（tree `ba757b23c46004d59c7cf43d964d311cbb6ce835`）。只修两项，无其他范围变化。
- [√] **AGY 额度后端门禁**：`read_quota` 在 `no_provider` 时对 AGY 于 `agy_command_path/workspace/create_dir_all/Command::spawn` 之前拒绝；不建目录、不写 quota、不启动 CLI。`provider_stats` 新增 `agyUsage`（仅正常模式 spawn 前递增）；前端 no-provider 时禁用「读取只读额度」并说明原因。Rust 新增 `no_provider_quota_gate_rejects_agy_before_workspace_or_cli`（断言 workspace 不存在、`agyUsage` 未变）并扩展环境子进程测试；Node no-provider UI 断言 quota 禁用、原因文案与 quota 调用 0 次。
- [√] **GUI 冒烟脚本**：连接/额度按钮加稳定 `aria-label`+`id`；脚本 `Find-StableButton` 先按 UIA AutomationId 再按 aria-label 定位（不再用会变化的连接/重新连接文案），仍断言连接/额度按钮禁用。只有全部断言通过、`CloseMainWindow()` 成功、`WaitForExit` 且 `ExitCode=0` 后才打印 PASS；finally 仅清理不打印 PASS；新增 app stderr 捕获。
- [√] 验证：Rust **207 passed / 0 failed / 1 ignored**（NativePreview 22、provider_stats 1）；Node **97/97**（21 文件逐文件）；SQL 102 OK；tsc 通过；标准 `npm run build` 通过（1707 modules，`index-DyMKfV6v.js` 1,144,739 B）；Release 构建通过且无 warning。
- 候选 EXE：`reports/mvp-1b-acceptance-followup-001/Libravion.exe`，13,811,712 B，SHA-256 `31CC5F79BF1FC1D9DF5D907B9FFF81D5ACAEEA2D4B9A6B81D019E91000E795FE`。
- [ ] **GUI BLOCKED（未宣称 PASS）**：按授权只跑一次（沙箱）：窗口创建后于等待 UI 文案时退出；`gui-smoke-app-stderr.txt` 为 Tauri setup 失败 `failed to create webview: WebView2 error WindowsError(HRESULT 0x8000FFFF)`。未再重试；未启动真实 Provider。
- main 只读核对结论沿用上轮：`origin/main 6a430f45…`、merge-base `c204d52f…`；本轮候选上 count `2 41`，`git merge-tree --write-tree origin/main HEAD` exit 0（tree `267c86b0…`）。未合并、未重写历史。
- 证据：`docs/delivery/MVP-1B-TRIPLE-AGENT-CONNECTION.md` 已更新本轮候选/哈希/测试/限制/复核步骤；Issue #23 最终回填评论为交付入口。

## [#23](https://github.com/waynewayne893/Libravion/issues/23) · LIBRAVION-MVP-1B-TRIPLE-AGENT-CONNECTION-001 · targeted convergence / 1

- [√] 固定输入 `0805dd82c2586378583bdd385b42045a8762b045`，沿用分支 `dsh/mvp-triple-agent-connection-001`（承接上轮 `a1b1bc61` / `0805dd82`）。状态：**READY FOR INDEPENDENT REVIEW**；`review=pending`、`acceptance=pending`。
- [√] **connecting/退出并发**：`Host::close` 在 `connecting` 非空时返回 false（主窗口 `prevent_close`，不在连接中退出）；连接落定后再次 close 回收并 `stop_job`；成功后置 `closed` 闩锁，之后 `autoStart`/`connect`/status 重连全部拒绝，迟到连接防御性 shutdown + stop。新增 `close_while_connecting_*` 与 `close_before_autostart_*` 测试（slow-init 对端）。
- [√] **统一无 Provider GUI 开关**：`LIBRAVION_GUI_NO_PROVIDER=1` 同时禁止 Codex/DSH/AGY 自动初始化并拒绝真实启动；新增 `gui_test_mode` 命令、`provider_stats` 计数（`providerStarts` / `startAttempts`）；Desktop 跳过 Codex auto-connect、按钮禁用；新 Rust 子进程环境变量测试断言 `providerStarts = {codex:0,dsh:0,antigravity:0}`；新 Node `desktop-no-provider.test.mjs` 断言 Codex/Preview connect 调用 0 次。旧 `LIBRAVION_NATIVE_PREVIEW_AUTOSTART=0` 仅兼容保留。
- [√] **AGY 隔离未证明 → 独立阻断**：`agy_isolation_proven()` 默认 false（仅宿主 `LIBRAVION_AGY_ISOLATION_PROVEN=1` 操作员声明或测试对端为 true）；未证明时 AGY 的 autoStart/connect 被拒、`safeToStart=false`，不影响 Codex/DSH。保留官方 `--gemini-dir`/`--app-data-dir` 隔离代码与只读审计，并新增 workspace/祖先非空 `.agents/hooks.json` 阻断。未改全局 hooks、未复制凭据。
- [√] **干净可复现标准构建**：撤销上一轮本地 node_modules 修改并恢复原样（哈希与基线副本一致）；新增仓库内 `scripts/viteTsTransform.mjs`（TypeScript 进程内转译 + NODE_ENV 替换）、`scripts/viteWindowsGuard.cjs`（仅跳过 Windows `net use` 探测）；`vite.config.ts` `esbuild:false`、`keepProcessEnv`、无 minify；`npm run build` 在干净 node_modules 下通过（dist JS 1,144,229 B / gzip 218.7 kB）。未改 package-lock。
- [√] 验证：Rust **206 passed / 0 failed / 1 ignored**；Node **97/97**（21 文件；Node runner 在沙箱不能 spawn，逐文件 `node <file>` 运行同一套测试，期间 node_modules 原样）；SQL 102 statements OK；tsc 通过；`npm run build` 通过；Release EXE `reports/mvp-1b-triple-agent-convergence-001/Libravion.exe` 13,811,712 B / SHA-256 `9BCD7C6628967FB7F43EB22B8EF9E9935C258764B8B1032B1C2987C0599DEB6B`。
- [ ] **无 Provider GUI 冒烟本轮仍未完成**：非受限沙箱下候选窗口能创建后因 WebView2 `HRESULT 0x8000FFFF` panic 退出（code 101）；请求 desktop 权限的审批超时未派发。脚本 `apps/desktop/scripts/no-provider-gui-smoke.ps1` 已提交；未宣称 GUI PASS，未启动真实 Provider。
- [ ] main 只读核对：本地 `origin/main` 已 fetch 到 `6a430f45b7171ed02cf0af7e71e48113d4ce8418`（merge-base `c204d52f`；main +2、分支 +38）。main 新 commits 只改 README 末尾 Acknowledgements；与我们修改的 README 不同位置，`git merge-tree --write-tree origin/main HEAD` exit 0（无文本冲突），仍建议集成者复核 README 语义。未合并、未重写历史。
- 候选实现提交：`8c85a2985c247d98e9baabed0c03c74773d1689c`（tree `1619a4e9d58e0e4d6080f23c491d14968ca786f8`）。后续证据与复核步骤见 `docs/delivery/MVP-1B-TRIPLE-AGENT-CONNECTION.md` 与 Issue 评论。

## [#23](https://github.com/waynewayne893/Libravion/issues/23) · LIBRAVION-MVP-TRIPLE-AGENT-CONNECTION-001 · implementation / 1

- [√] 固定输入 `1cbaeb049f16e04128a38bfd365a21008bbad009`（tree `0613d12910fef9a8dd4fe5d6000b17a5e2bf7249`），独立 worktree `.agents/worktrees/mvp-triple-agent-connection-001`，分支 `dsh/mvp-triple-agent-connection-001`。沿用 #22 生产准入门禁（`APPROVED_MANIFEST_SHA256=None`，Engineering Admission / Live BLOCKED）。
- [√] **持久连接**：Codex 打开工作台后自动 `connect` 一次（复用既有 `connectCodex`，不自动发送/建会话；失败留诊断与手动入口）；`native::Registry::maintain` 移除 15 分钟空闲回收，只保留退出/传输检查。`NativePreview` 从启动即挂载，前端 boot 调 `status`+`autoStart`；Host `autoStart` 每生命周期一次、DSH/AGY 分阶段锁外初始化互不阻塞，失败只记该 Agent `lastError`；切换标签/会话/视图不断开。异常断线只在无未决轮次且已确认旧进程退出（Codex：exited_abnormal+treeConfirmed+无 running/unknown+非 Stop Unknown/未授权工具；ACP：`job.active()==0` 且无锁/无活动 prompt）时自动重连 **一次**，不重发消息、不自动 resume；UNKNOWN 锁保持；手动断开不自动重连。
- [√] **AGY Hooks 阻断**：按 `agy acp --help` 官方能力改用 `--gemini-dir <Libravion-owned>/antigravity-home/gemini --app-data-dir antigravity-acp`（并设子进程 `GEMINI_HOME`），不修改用户全局 `~/.gemini` hooks/plugins、不复制凭据；启动前只读审计隔离 home（非空 hooks/plugin hooks/config plugins/非空 mcp_config/reparse 均阻断，只阻断 AGY）。用户全局 hooks 存在但不在隔离路径；未实机验证 `--gemini-dir` 下 hooks 是否确实不加载（待授权 smoke）。新增操作员/测试开关 `LIBRAVION_NATIVE_PREVIEW_AUTOSTART=0`。
- [√] 验证（合成对端，零真实 DSH/AGY 进程、零真实 prompt）：Rust **200 passed / 0 failed / 1 ignored**；Node **93/93**（20 文件，含新 `connection-lifecycle` 3 项、`desktop-connection` 1 项；既有 Native Preview 4 项更新）；SQL 102 statements OK；TypeScript 通过；Vite 构建（本地沙箱禁止 esbuild 子进程，使用 `--configLoader native` + 本地 TS 转译 shim；JS 未压缩约 2.4MB）；Windows Release EXE 14,043,648 bytes SHA-256 `B1FB02D029FF1C9117BC5E277C490D97BF6DA8E59CF93103013E462B97D3A737`。
- [ ] `execution=succeeded`（本地离线实现 + 合成验证 + Release）· `review=pending` · `acceptance=pending`。**隔离 GUI 冒烟未完成**：本会话无桌面权限升级（approval 超时）时 WebView2 创建返回 HRESULT 0x8000FFFF，CUA 应用授权也超时；未启动真实 Agent，未发真实 prompt。证据在本地 `reports/mvp-triple-agent-connection-001/`。候选提交：`a1b1bc6174fe3cf457f4588a6553de7efffd3c06`（tree `28154d230f06841314b97d683aac2a4a37517b52`）；后续仅回填此交接记录。

## [#23](https://github.com/waynewayne893/Libravion/issues/23) · LIBRAVION-MVP-TRIPLE-AGENT-001 · Native Workspace · implementation / 1

- [√] 固定输入 `634ebd8bc03fd62938bff0bd932ec0d6891a514a`（tree `8bf22f0ebd857d35f76d6e4355f51110b947adf7`），独立 worktree `.agents/worktrees/mvp-triple-agent-001` / 分支 `dsh/mvp-triple-agent-001`。#22 生产门禁、DSH Live、M4/M5、SQLite v7 未改：`APPROVED_MANIFEST_SHA256=None`，Engineering Admission / Live 仍 BLOCKED。
- [√] 新增 `src/native_preview/` Human 手动 Native Preview：DSH（`DeepSeek Harness.exe --expose-internals <应用内 cli.js> --profile acp`，参考 Orca 固定提交的启动/env 事实）与 Antigravity（`agy acp --stdio --disable-telemetry`，复用 AGY 1.5.32 专项实测参数）共用既有 ACP Client/传输；固定命令/参数/cwd/allowlist env、Windows Job 生命周期、WebView 无任意注入；默认不启动/不发送。动态模型/强度（AGY `thought_level` 随模型刷新走新增 `set_config_option_relaxed`；resume 无 configOptions 时回退已存 catalog）、已校验文本流式事件、取消只登记且 `stopConfirmed=false`、UNKNOWN 持久化锁、重启/重连后需只读 list 核对 + 显式 resume、权限请求一律 cancelled、工具/subagent 事件使轮次 UNKNOWN；最小额度：DSH UNKNOWN、AGY 只读 `usage --json` 解析、Codex 沿用既有 ordinaryUsageAllowed 门禁。前端新增 Native Preview 导航页（Codex 既有 Native 摘要入口 + DSH/AGY ACP Preview 标签，独立会话/草稿/告警）；未为 Codex 另建连接。
- [√] 验证（合成对端，零真实推理/零真实 DSH/AGY 进程）：`npm run build`（1706 modules）；Node **89/89**；Rust **194 passed / 0 failed / 1 ignored**；SQL **102 statements prepared / OK**；Windows Release `Libravion.exe` 13,735,424 bytes，SHA-256 `EB9A6B0FA815D9827F442253C6EFA90FE7F3DAA6076F445F10FB2AB8818E52A3`；隔离 GUI 冒烟（无 Provider，UIA 三标签/默认未连接/不建 Preview 状态/不创建 dsh-live、正常退出 0）通过。证据 `reports/mvp-triple-agent-001/`（本地）。
- [ ] `execution=succeeded`（本地离线实现 + 合成验证 + Release + 隔离 GUI）· `review=pending` · `acceptance=pending`。未启动真实 DSH/AGY、未真实账户推理；Preview 非 OS 沙箱/无完整停止证明（`effectiveIsolationProven=false`），生产准入保持 BLOCKED；真实三 Agent 连通待 Human 后续单独授权实机 smoke。候选提交：`19439a4ad811f3df149d7f1bae4c98845b148f32`（tree `693aa45d2734c456900dddaaf0b9d6d985e93981`）；后续仅回填此交接记录。

## [#22](https://github.com/waynewayne893/Libravion/issues/22) · M5-C-LIVE-FIX-001 · Codex remediation / 1

- [√] 本地任务分支 `codex/m5-c-live-fix-001`，输入 `b239785da5f0de77a35628121e265733c5ddd78a`，Tree `26b3bbb152ddea9ddb99267ed4a5160b92a124ff`。[独立复核](https://github.com/waynewayne893/Libravion/issues/22#issuecomment-7792880473) 对原输入裁决 REQUEST CHANGES。Human 本轮授权仅限本地修复、隔离验证与交付。
- [√] 修复前在临时副本复现授权末检失败、List 消费违规帧、未绑定插件和冲突回执四组反例。H-01～H-03、M-01～M-05、L-01～L-03 的处理与限制见 [DSH Live](apps/desktop/src-tauri/DSH_LIVE.md)。合成测试包含部分写入、异常退出、时间回拨和初始化退出证明不可用。
- [√] execution=succeeded。Rust 184 项及只读 ASAR 探测 1 项、Node 85 项、SQL 11 项、TypeScript、Vite、Windows Release 和隔离 GUI 阻断态冒烟通过。候选身份、原始日志与校验清单位于此工作树的 `reports/delivery/`，本地复核包入口为 REVIEW.md。
- [ ] review=pending，acceptance=pending，Live=BLOCKED。清单摘要保持 None。真实 DSH 启动、账户、Provider、取消、会话布局与运行时依赖实测均未执行。未推送、未写 Issue、未合并。复核包仅本地可用，外部移交需另行授权。

## [#22](https://github.com/waynewayne893/Libravion/issues/22) · M5-C Live · Codex implementation / 1

- [√] 固定输入 `bbbb557a771a5c692040579032766211783c1638`，Tree `ee4c3c49a0b499cc90aa0b3a11d5cf12ae1eaa00`，本地分支 `codex/m5-c-live-runtime`。承接 [#21 离线验收](https://github.com/waynewayne893/Libravion/issues/21#issuecomment-7791349816)。
- [√] Phase A 实施与合成验证。Windows Job、受控启动计划、Account 目录、类型化 IPC、增量事件、活动取消、隔离 SQLite 与 Schema 2 恢复已接入。Rust 173 项、独立只读 ASAR 探测 1 项、Node 85 项、SQLite 11 项通过。Windows Release 与隔离 GUI 阻断态冒烟通过。核验方式与限制见 [DSH Live](apps/desktop/src-tauri/DSH_LIVE.md)。
- [ ] execution=succeeded（仅 Phase A），review=pending，acceptance=pending，Live=BLOCKED。未配置准入摘要。rc.3 实际有效配置、真实账户、推理、取消和重启均 not_run。独立定向复核及 Human 单独授权后方可执行 Phase B。本地证据与候选标识见任务工作树 reports/delivery/result.json。未推送或写入 Issue。

## [#21](https://github.com/waynewayne893/Libravion/issues/21) · M5-C-TARGETED-FIX-003 · Codex implementation / 4

- [√] [AGY review/3](https://github.com/waynewayne893/Libravion/issues/21#issuecomment-7780647106) 对 `bc378af9a378bf944bd49a89e3e497b3cb1f2317` 裁决 REQUEST CHANGES。[本轮认领](https://github.com/waynewayne893/Libravion/issues/21#issuecomment-7790727513) 以该提交为固定输入，分支 `codex/m5-c-targeted-fix-003`。
- [√] G03-R3-01 在接收时拒收替换连接上指向旧轮次的 RPC 终态及错误，保留 UNKNOWN 锁，要求显式对账。原连接在快照前捕获的合法回执仍可取回。恢复格式仍为 schema 2。
- [√] 离线合成反例 3 项修复前均失败，修复后均通过。ACP 与 fixture 定向回归 60 通过、0 失败、1 默认忽略。日志、补丁与 Bundle 见本地 `reports/m5-c-targeted-fix-003/`。本轮未重跑实机探测、GUI 或发布构建。
- [ ] 本地候选待独立复核及 Human 验收。Live 保持 BLOCKED。宿主仍需证明连接隔离、真实对账及 rc.3 兼容性。

## [#21](https://github.com/waynewayne893/Libravion/issues/21) · M5-C-TARGETED-FIX-002 · Codex implementation / 3

- [√] [review/2](https://github.com/waynewayne893/Libravion/issues/21#issuecomment-7779704527) 对上一候选裁决 REQUEST CHANGES。[本轮认领](https://github.com/waynewayne893/Libravion/issues/21#issuecomment-7779711421)，固定输入 `9561e651da0ba3f76c004c0bc8442cef42b30036`，本地分支 `codex/m5-c-targeted-fix-002`。
- [√] G01 保留已确认的模式与强度。G02 将迟到回执交还原会话。G03 未排空的连接不得直接解除 UNKNOWN。G04 身份冲突进度不能转为成功。G05 思考通知在进入 stdio 接收队列前丢弃。
- [√] 五个反例先失败后通过。最终 Rust 定向回归 57 通过、0 失败、1 默认忽略，单独只读 ASAR 探测 1 通过（rc.3 版本漂移）。记录与补丁在项目本地 `reports/m5-c-targeted-fix-002/`。仅离线测试，未重建发布包或重跑 GUI。
- [√] AGY review/3 已完成，结论为 REQUEST CHANGES，阻断项 G03-R3-01 见上。Human 尚未验收。Live=BLOCKED。离线恢复快照升至 schema 2，旧快照拒绝恢复，fixture 与 SQLite 格式不变。详见 [协议说明](apps/desktop/src-tauri/DSH_NATIVE_ACP.md)。

## [#21](https://github.com/waynewayne893/Libravion/issues/21) · M5-C-TARGETED-FIX-001 · implementation / 2

- [√] 固定修复输入 `d73daf74fb791547b95d9d714e634ef658f7529c`（tree `6cef1f18f2e1106b41f7383202ee01741cf785b2`），从该提交创建独立分支 `dsh/m5-c-targeted-fix-001` / worktree `.agents/worktrees/m5-c-targeted-fix-001`；Human 授权见 [comment 7778085760](https://github.com/waynewayne893/Libravion/issues/21#issuecomment-7778085760)，DSH 认领见 [comment 7778120940](https://github.com/waynewayne893/Libravion/issues/21#issuecomment-7778120940)。仅修 F01–F08；原 attempt 1 候选、证据与 review=failed 保留。
- [√] F01：发现改为只读解析 Windows ASAR 头与所需条目，实际本机探测得 DSH `0.3.0-rc.3` / `version_drift`（`installed=true`、`readMethod=asar`），不再把 ASAR 当普通目录；原 `not_found` 不归因 Low IL。合成归档与注入错误覆盖 not_found / permission_denied / archive_corrupt / cli_missing / unknown_version / version_drift / evidence_version_match；发现成功仍 `liveAdmitted=false`。
- [√] F02：`AcpClient` 按 runtime、native session、cwd 绑定已验证 configOptions；不同目录/同名 ID 跨 runtime 隔离，未知、已关闭、错 cwd 与越权值均在发送前拒绝。set_config 响应须等于“旧 catalog 仅明确选中字段变为请求值”；未经选择的 Account→API 或 effort 变化置 `NeedsReconcile` 并阻断，需显式 `session/resume` 对账；关闭清除 config，恢复后重新绑定。
- [√] F03：移除整个 notification 内容签名去重；相同 `ha` 分块追加为 `haha`，相同 usage 快照幂等保存一次且不报错；仍拒绝错会话、multiple message ids、unsupported update 与错响应 ID。原“重复 usage 必须失败”的反向断言已改。
- [√] F04：引入 `(runtimeId, sessionId, requestId)` 与本地 JSON-RPC id、per-session UNKNOWN 锁及 `AcpRecoveryState`。超时/断线/协议错/错 ID/空或未知 stopReason 后，同会话任何再次提交都在发送前拒绝；其他会话不受影响。`poll_unknown_turn` 可消费迟到正确回复而不重发；显式 `reconcile_unknown_turn` 后新 request id 可发、同文本也可发；关闭的请求 id 不可复用；已对账旧响应在后续请求中被忽略。`stop_reason`、`business_result`（含 `empty`）、`stop_confirmed=false` 分离；取消通知不清锁。
- [√] F05：`agent_thought_chunk` 在接收分支不读取、不克隆正文；删除 notification 缓存。以合成 marker 验证 success / timeout / disconnect / RPC error / wrong-id 出口的 outcome、error、sent 与 recovery 状态均不含 marker。
- [√] F06：effective gate evaluator 校验完整 R2 字段明细/汇总一致（含 telemetry、llm_retry、compaction）；逐字段缺省、错类型与矛盾拒绝，实际 R2 gate summary 作为正例通过。32 项、工具/MCP、日志、权限与目录检查保留；`offline_gate_placeholder_ok` 仅离线占位，状态 `liveAdmitted` 硬编码 false。
- [√] F07：fixture seed/send/set_config 先 clone→持久化→成功后换入内存；保存失败不增消息/选择/请求计数，原字节不变。`open_for_app` 将损坏、不支持或不可读 fixture 折成 DSH 局部不可用（`fixtureAvailable:false`/`unavailableReason`）并保留原件，setup 不再阻断主窗口；非 fixture 记录被合成操作拒绝。
- [√] F08：`DshNativePanel` 以会话 id 保存草稿/错误/忙碌，以全局请求代次及 per-session generation 管理快照/错误；旧 reload 不覆盖新消息，A 的延迟失败只在 A 显示，A pending 不锁 B，发送失败保留草稿，tab 切换保留各自草稿，活动会话消失不回落首 tab、不转移草稿。
- [√] 协议说明 `apps/desktop/src-tauri/DSH_NATIVE_ACP.md` 已更新；明确区分分块接收与实时 UI 推送、取消通知与活动轮次取消、`end_turn`/进程退出与完整停止证明。冻结 Codex Runtime、M4、M5 Scheduler、SQLite v7、quota fence、ownership/settlement、AdapterHub 宿主策略、工程 Start/Resume 与 #20 核心未改。
- [√] 本地离线验证：`npm run typecheck` 0；`npm run build` 0；Node **83/83**；Rust `cargo test --release --locked --offline` **150 passed / 0 failed / 1 ignored**（ignored 是需本机 DSH 的只读 ASAR 实测，显式 --ignored 运行通过）；该显式测试读到 rc.3 version_drift。隔离 Release EXE/损坏 fixture 启动与 GUI 冒烟见 `reports/m5-c-targeted-fix-001/`。没有真实 DSH 进程、Provider、凭据、正式库或 Live/Engineering Write。
- [ ] `execution=succeeded`（限本次 F01–F08 离线定向修复、验证与本地候选） · 新候选 `review=pending` · `acceptance=pending` · **Live=BLOCKED**。未推送、未建 PR、未合并 main；交付后等待 Codex 独立复核与 Human 验收。证据见 `reports/m5-c-targeted-fix-001/`。

## [#21](https://github.com/waynewayne893/Libravion/issues/21) · M5-C · DeepSeek Harness Native ACP Adapter (Chat-only) · implementation / 1

- [√] 固定基线 `0c1425456e5e42c2f3e7276f2fffe97fdcc7a81f`（tree `53367b50583a1be8b1f8e01c202b9a6bbdf27143`），隔离分支 `dsh/m5-c-native-adapter` / worktree `.agents/worktrees/m5-c-native-adapter`；认领评论见 Issue #21。
- [√] 原生 ACP：新增 `src/agent_adapter/dsh_acp.rs`（newline JSON-RPC stdio transport、request id、timeout/disconnect、initialize、session/new|list|resume|close、set_config_option、session/prompt、session/update text/thought/usage、cancel；未验证能力保持 Unknown/Blocked）。`DshNativeAdapter` 实现 `UnifiedAdapter + DshAdapter`，动态读取 configOptions（model/reasoning_effort，Account/API 值不隐式切换），quota UNKNOWN；既有 `DshNotAdmitted` 与 AdapterHub policy 保留。
- [√] Chat-only 安全：`CHAT_ONLY_REQUIRED_DISABLED` 32 项、overlay builder（read-only/approval never/chat-only/session log off/隔离 DSH_HOME、DSH_AGENTS_HOME、cwd、session root）、实际 effective-config gate evaluator 与 fail-closed launch spec；permission request 一律拒绝；不读写凭据；overlay 不是 OS sandbox / strict Medium IL，不能证明 STOP。
- [√] 持久化 / UI：`src/dsh_native.rs` 用独立 JSON `workspace-v1/dsh-native-chat.json` 保存 fixture session/request/native session/message/selection/usage（不升级 SQLite v7）；`DshNativePanel.tsx` + `dshNativeModel.ts` 在 Workspace 顶部新增 DSH Native tab，显示 Agent/连接证据状态、model/effort、消息、usage、fixture 标签，仅提供显式离线 fixture 命令，无可发送的 live command。`DSH_NATIVE_ACP.md` 含协议映射与操作手册。
- [√] **版本漂移阻断**：M5-B-R2 的运行时证据仅为 DSH **0.3.0-rc.2**；本轮直接只读探测到本机为 **0.3.0-rc.3**（EXE hash 也变化），`discovery-installed.json` 记录。liveAdmitted=false；合成 peer 与非 Provider fixture 只验证代码路径，不构成 rc.3 的运行时准入。
- [√] 验证：`npm run typecheck` 0；`npm run build` 0（1703 modules）；Node **78/78**（既有 76 + DSH UI 2）；`cargo test --release --locked --offline` **120/120**（新增 18 个 DSH/ACP/gate 测试，含 Node synthetic ACP stdio peer）；`cargo build --release --locked --offline` 0；`safety_sql.py` **11/11**。Release EXE `e03d2b2ef93a6575036ae563a650dc5bd380c1a949694468c168c2f5faad9fcb`（12,301,824 bytes）。
- [√] 隔离 GUI 冒烟（真实 Release EXE，非 Provider，`LIBRAVION_CODEX_EXE=C:\nonexistent-codex.exe`）：Workspace → Control Center（M5-I Policy Known null/未安装一致）→ DSH Native tab → 加载并重启保留 fixture → 显式修改 model/effort → 发送合成 fixture 消息/usage，见 `reports/m5-c-native-adapter/SMOKE.md`。低完整性 EXE 的报告为 DSH not_found；正常只读元数据探测为 rc.3；两种结果仍未准入。
- 边界：无真实 DSH 进程、无 Provider 推理、无凭据读取；未改 F01/F02/F04 既有 SQLite v7 / quota fence / M4 ownership / Codex path；无 push、无 PR、main 未合并、无 M5-C 自动派工或 Engineering Write。未验证真实 rc.3 协议、真实 resume/cancel/审批拒绝与 OS 沙箱 / strict Medium IL。
- [ ] `execution=succeeded`（本地离线实现 + 合成验证 + EXE 冒烟）· `review=pending` · `acceptance=pending`。证据见 `reports/m5-c-native-adapter/`。

## [#20](https://github.com/waynewayne893/Libravion/issues/20) · M5-I-FIX-002 · targeted remediation / 2

- [√] 缺陷依据：`M5-I-INDEPENDENT-DELTA-003` 的两项 UI 问题；固定输入 `ee714f15ac1d5c452ef6c1a6bfad187dcc3e3f22`（tree `9ad2b775be9521bb9e04794de01d664350faaaf0`），分支 `dsh/m5-i-fix-002`、隔离 worktree `.agents/worktrees/m5-i-fix-002`。Issue #20 既有 remediation attempt 1 记录保留；本轮认领为 attempt=2。
- [√] 强制反例矩阵：在固定输入 ee714 的独立 detached worktree 上先运行 actual Desktop 反例测试（3/3 失败，覆盖 R01/R02 与 A→B→A）和 Policy 探针（顶部 Known/未完成 vs 第9节未安装 vs Planner 隐藏）；记录在 `reports/m5-i-fix-002/counterexamples/`。候选通过 R01–R10 / P01–P10 的组件/异步回归矩阵（见 `REGRESSION_MATRIX.md`）。
- [√] F03-R1：将 `Desktop.runContinuityWrite` 的实现抽到 `apps/desktop/src/continuityWrite.ts` 的 `runContextBoundContinuityWrite` 并由 Desktop 调用。写入返回改为 `ContinuityWriteOutcome`：只有当前上下文成功才是 `{ok:true,stale:false}`；上下文在 mutation 返回处或后续 `refreshContinuity` 完成后改变时均返回 `{ok:false,stale:true}`。`ContinuityPanel` 增加 `contextKey`、form instance token 与上下文变更失效逻辑；所有关闭/清空/错误/完成处理先验证发起时的 form instance 与 context；正常失败在当前表单内显示具体 error，不自动重发。
- [√] SMOKE-FINDING-01：`schedulerModel.ts` 新增 Policy 专用 `policyObservationState` / `isPolicyObservationComplete`：Known 且 `data=null` 是完整观测（明确未安装）；installed 显示版本与内容；Loading/Not Loaded 显示尚未完成观测；Error/Unknown/Partial 及 Known+missing 显示查询失败或观测不完整，不断言未安装。`ControlCenterNative` 顶部卡片、第 9 节、完整性标记与默认 Planner 提示统一使用该分类；Planner 原因仅来自已知完整输入，其余输入明确标成未完成。通用 `isCompleteKnown` 的数据完整性约束未移除。
- [√] 冻结范围：未改 Rust/SQLite/`safety_v7.sql`/`pool.rs`/`store.rs`；F04 实现保持输入不变（本轮未重跑 Rust/SQL）。Node 既有 F01/F02/F03 前端回归通过。
- [√] 验证（最小前端验证，无 Rust/SQL 全量）：`npm run typecheck` 0；`npm run build` 0（Vite 1701 modules）；Node 全量 **76/76**；F03-R1 runner tests 6/6、ContinuityPanel tests 7/7、actual Desktop component tests 3/3、R04/R10 form-caller tests 5/5、Policy/ControlCenter tests 9/9。新增 devDependency `react-test-renderer@19.3.1` + `react-is@19.3.1` 仅用于实际 React 组件测试（Vite SSR + test renderer）。
- 未验证边界：本轮未做真实 GUI/WebView 端到端运行、未重做 EXE 冒烟；组件测试使用 React test renderer 与 stub props，不等于真实 GUI 实测。未重复 Rust、SQLite、safety_sql 全量。按 Human 本轮后续消息明确授权推送本分支；未创建 PR、未合并 main、未实施 M5-C、无真实 Provider、无正式数据库访问。
- [√] `execution=succeeded`（本地定向修复/验证 + R01–R10/P01–P10 强制矩阵）· `review=pending` · `acceptance=pending`。Human 已授权推送 `dsh/m5-i-fix-002`；推送/远端回读记录见 Issue #20 交付记录与 `reports/m5-i-fix-002/verification-evidence.json`。

## [#20](https://github.com/waynewayne893/Libravion/issues/20) · M5-I-FIX-001 · targeted remediation / 1

- [√] 缺陷依据：`M5-I-INDEPENDENT-DELTA-002` 的 F01–F04；固定输入 `4f4eac78bce9fa240f97f610fa51d28282fed10f`（tree `8e024f2d8ada39570423acd9bef40997b6932bd7`）。在隔离 worktree `.agents/worktrees/m5-i-targeted-fix`（分支 `dsh/m5-i-targeted-fix`）修正，不覆盖原候选/原分支。
- [√] F01–F03：新增统一观测快照（`observation.ts`：Project/Task/Pool scope、requestId、selectionEpoch、status、missing；`observationModel.ts` 为 continuity/scheduler 两个 observation book）。视图只显示 identity 匹配的快照；状态显式区分 Not Loaded / Loading / Known / Unknown / Partial / Error。只有全部必需观测 Known 且无 missing 时，occupancy 才显示确定计数（包括 0）。新增 `selectTaskAfterList` 保留显式清空意图；连续性 mutation 回执与 refresh 经 `contextKey`/`contextKeyRef` 捕获原 Project+选择上下文，旧上下文不写数据、错误、选择或 busy。显式 token 只保留原有“UNKNOWN 不自动重发”原则。
- [√] F03 语义：occupancy 现按 dispatch 去重 reservation 与 continuity 同一执行实例，另列 `signalCount`；阻断信号条目来自 decision/handover 等，明确标注“阻断信号”，不冒充实例数。
- [√] F04：新增 `continuity/safety_v7.sql`（v6→v7；新增 `quota_invalidations.after_sample`、`reservations.after_sample`，保守回填 max quota_samples.id）及 `pool.rs` 序号栅栏：失效/成功结算同事务记录 after_sample；`pool::snapshot` 在保留时间水位、valid_until/reset 检查外，要求 `quota_samples.id > max(after_sample)`；`invalidate` 记录当时 max sample id；`settle` 记录当时 max sample id。v6 旧库可升级，迁移失败回滚；保留占用/ownership/UNKNOWN。
- [√] 修复前反例：`reports/m5-i-targeted-fix/logs/00-prefix-v6-clock-counterexample.log`（旧 v6 时间水位时钟追平后 fresh=true）、`00-prefix-ui-occupancy-counterexample.log`（旧 occupancy 同一 dispatch 被计 2 次）。
- [√] 验证：typecheck 0；Vite build 0；Node（desktop test + src-tauri desktop.test.mjs）**46/46**；`safety_sql.py` **11/11**（102 statements）；`cargo test --release --locked --offline -j 4` **102/102**；`cargo build --release --locked --offline -j 4` 0。日志、退出码与哈希见 `reports/m5-i-targeted-fix/`。
- [√] Release EXE：`apps/desktop/src-tauri/target/release/Libravion.exe`，11,974,144 bytes，SHA-256 `b07d6c4e66cba89384ef568d703406c874348ecbde9249a6bda8419738536243`。
- [ ] `execution=succeeded`（限本地定向修复/验证），`review=pending`、`acceptance=pending`。未推送、无 PR、未合并 main、未启动真实 Provider、未修改正式数据库、未实施 M5-C。
- 未验证边界：本轮未重新做 GUI/WebView 端到端冒烟，F01–F03 以状态机行为测试 + TS/Vite build 为准；v6→v7 由 Rust 单测与 SQL 夹具覆盖，未做独立 EXE 的真实旧库启动迁移；系统时钟真实回拨、跨机时钟、恶意整库篡改未验证。旧 v6 升级会保守迫使新观测（after_sample 回填），不删除样本/不释放占用。

## [#20](https://github.com/waynewayne893/Libravion/issues/20) · M5-I Offline Product Integration · implementation / 1

- [√] 固定输入：安全基线 `6fd06fed51d355a523b9dd1635fbf8fbcd7a85b8`（tree `f7b68222f1be8bb9b315e816b37fa61a0dcd9218`），UI 输入 `0755d4a83975eb02a02d5ff6ddda0a0ce0f7523e`（tree `660a94bf7392cc90266f1f2dbe4f455364106026`），共同父 `5ecf1a7b465d29c09f68ad538b89b827580c4449`。在隔离 worktree `.agents/worktrees/m5-i-product-integration`（分支 `dsh/m5-i-product-integration`）导入，合并提交 `e8459870909eed9a9654f645916b1ae6539377a3`；未改动原始工作树或历史候选。
- [√] 保留 SQLite v6、只读 IPC schema 与受信宿主授权；未将 settlement / ledger::observe / release / grant_recovery 暴露为不可信 IPC。UI-F06：UNKNOWN 计数仅标注所选 Task 范围，未选 Task 显示 UNKNOWN（无权威全局观测）；UI-F07：refresh / inspect / scheduler / lookup 的响应按选择与请求代次隔离，过期响应不覆盖新状态。
- [√] #19 Notes：v5 late exhaustion 迁移边界（含已 RELEASED 且预占 settled 的场景）发现 workspace invalidation 缺失并修复为同时读取 `kind IN (observation, late)`；旧 v1 checkpoint 诊断（inspect 附带 schema / proof_digest，UI 显示仅可读、不能用于释放或恢复结算）；CoreLink::ingest ScopedExhaustion、LegacyLink witness 事后篡改回归；时钟回拨 fail-closed 限制记录在 SAFETY.md。
- [√] 验证：`npm run build`（tsc --noEmit && vite build）、Node **39/39**、`safety_sql.py` **9/9**（101 SQL）、Rust **100/100**（新增 3 项）、Windows Release 构建通过。隔离 GUI 冒烟（`LIBRAVION_CODEX_EXE=C:\nonexistent-codex.exe`，零真实 Provider）：fresh 空状态/未连接、UNKNOWN 占用、v1 检查点诊断、重启持久化；截图/日志/EXE 在 `reports/m5-i-product-integration/`。
- [ ] `execution=succeeded`（仅本轮本地离线集成与验证），`review=pending`、`acceptance=pending`。未推送远端、未创建 PR、未合并 main、未启动真实 Provider、未实施 M5-C。UI 层主要测试与 `safety_sql.py` 覆盖 SQL 夹具；独立复核仍需关注 v5 late-exhaustion 迁移语义与 UI 竞态。
## [#19](https://github.com/waynewayne893/Libravion/issues/19) · M5-SR-FIX · implementation / 1

固定输入 5ecf1a7b465d29c09f68ad538b89b827580c4449。离线修复范围为 SR-01 至 SR-05，涵盖证明、额度、迁移和受控结算。见 [v6 接口和回退](apps/desktop/src-tauri/SAFETY.md)。云端缺少 Rust 工具链和完整前端依赖。候选须补齐 Windows 离线构建与回归，再由原独立节点进行 Delta Review。人工验收保持独立，真实工程与派工权限保持关闭。

## [#18](https://github.com/waynewayne893/Libravion/issues/18) · M4+M5 Product Integration（本地离线桌面整合）

- [√] **固定输入与独立集成工作树**：基于 `codex/m5-resource-scheduler` 固定提交 `5ecf1a7b465d29c09f68ad538b89b827580c4449`（线性包含 M3 UI `b3240dbe`、M4 Core `2c5e265e`、M5-A `0353b28e` 与 M5-B `5ecf1a7b`），在独立工作树 `D:\Libravion\worktrees\m5-product-integration\Libravion`（分支 `agy/m5-product-integration`）完成 M4 Continuity 与 M5 Resource Scheduler 前端集成；**零修改 Rust 后端安全机制、Policy Guard、Process Host、M4 Core、M5 Scheduler 与 SQLite schema**。
- [√] **Workspace 与 M4 Continuity 交付**（[continuityModel.ts](apps/desktop/src/continuityModel.ts)、[continuity.ts](apps/desktop/src/continuity.ts)、[ContinuityPanel.tsx](apps/desktop/src/ContinuityPanel.tsx)、[Desktop.tsx](apps/desktop/src/Desktop.tsx)）：
  - 保留「单会话单 Agent」设计，并在会话顶部上下文栏展示 Agent、原生连接/未连接/未准入/状态未知、Runtime、模型、执行位置（`local`）及关联 Goal/Task。
  - 接入 `continuity` 8 项 IPC（`create`/`revise`/`lifecycle`/`task`/`depend`/`list`/`inspect`/`lookup`），按 `schema === 1` fail-closed 解析，通道事件丢失或写回执不明时仅刷新 SQLite 持久化状态，禁止自动重发。
  - 目标修订保留历史契约版本与旧任务原引用修订；未绑定远端 Issue 的任务明确标明「本地草稿（未绑定远端 Issue）」；独立展示 Execution、Stop 观察、Ownership 与 DB-02 三轴状态（明确标明 M3 局部停止确认不等于 M4 所有权已释放、`空 blocks 不授权执行`）。
- [√] **Control Center 与 M5 只读调度治理交付**（[schedulerModel.ts](apps/desktop/src/schedulerModel.ts)、[scheduler.ts](apps/desktop/src/scheduler.ts)、[ControlCenterNative.tsx](apps/desktop/src/ControlCenterNative.tsx)、[desktop.css](apps/desktop/src/desktop.css)）：
  - 在保持 Libravion 原有品牌与 Dark/Light 设计体系下接入 `Workspace | Control Center` 切换视图（含 `Ctrl+Shift+M`）。
  - 严格对照 [SCHEDULER.md](apps/desktop/src-tauri/SCHEDULER.md) 接入 7 项只读 `scheduler` IPC（`pools`/`quota`/`agents`/`policy`/`evaluate`/`reservations`/`usage`），完整展示 Agent 列表、Resource Pool、共享额度池关系、额度窗口与重置边界、资源预占、当前调度策略、候选推荐、候选淘汰原因、UNKNOWN 占用与 Usage Ledger；默认空 Planner 诚实展示空状态与待配置原因，无派工/审批/改额/强释按钮。
- [√] **登记后端接口观察（未改核心）**：
  - `continuity::list` 仅返回 Task 摘要（`id`/`logical`/`revision`/`epoch`/`baseline`），未包含 `issues` 别名数组；前端对未点击 `inspect` 的任务标为「未核验 Issue 绑定」，点击 `inspect` 后按 `issues` 区分本地草稿与已绑定 Issue。
  - `scheduler::query` 的 `agents` 与 `evaluate` 仅在宿主向内存 `Planner.jobs` 注入现场 `Demand`/`Offer` 后返回候选；默认生产宿主启动时 `Planner` 为空，UI 保持诚实空态与阻塞提示。
- [√] **离线验证、SQLite v5 隔离迁移与候选产物**：
  - `npm.cmd run build`（`tsc --noEmit && vite build`）：通过。
  - `node --test apps/desktop/test/*.test.mjs apps/desktop/src-tauri/tests/desktop.test.mjs`：**34/34 通过**（含新增 [continuity.test.mjs](apps/desktop/test/continuity.test.mjs) 与 [scheduler.test.mjs](apps/desktop/test/scheduler.test.mjs)）。
  - `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --release --locked --offline -j 4`：**87/87 通过**；`cargo build --release --locked --offline -j 4` 通过。
  - 独立候选 EXE：`D:\Libravion\ops\m5-product-integration\Libravion.exe`（`11,824,640` 字节，SHA-256 `c1772757db48df605a74a55d5d6947c2989bc0a0e410531d5d8b589cba093129`）。`icacls /L` 确认该 EXE 文件不带 `Low Mandatory Level` NTFS 标签（仅证明文件标签状态，不代表实际运行进程令牌为 Medium IL；`strictMediumVerified=false`）。
  - 全新 v5 隔离启动（`LIBRAVION_CODEX_EXE=C:\nonexistent-codex.exe`）与合成 `v4 -> v5` 隔离副本迁移均正常启动并退出码 `0`、`user_version=5`、`integrity_check=ok`、`foreign_key_check=[]`、既有 `projects`/`sessions`/`turns`/`goals`/`tasks` 全量保留且 5 张 v5 新表建表完成、残留进程 `0`，附窗口截图与 SHA-256 清单（`reports/m5-product-integration/`）。
  - **回退说明**：保持历史 EXE 与未升级数据库副本完整不动；回退时关闭新宿主、封存 v5 升级副本，使用原阶段 EXE 与原未升级副本目录启动，禁止手动降级 `user_version`。
  - **边界声明**：本轮新增真实模型调用 **0 次**，不开放真实 DSH 工程权限、真实授权、派工或跨节点停止证明；无远端推送、PR 或 `main` 合并；`execution=succeeded`（仅限上述离线集成、单测、构建与隔离迁移），`review=pending`，`acceptance=pending`。

## [#18](https://github.com/waynewayne893/Libravion/issues/18) · M5 Resource Scheduler · implementation / 1

- [√] Codex 在独立本地分支 `codex/m5-resource-scheduler` 实施。输入 `codex/m5-a-targeted-fix` @ `0353b28ee224fcd6d7988d09fe8c381379f42d2f`，已核对本地 origin 追踪引用。授权限本次 R2 离线候选与该 Issue 登记、更新。
- [√] [调度接口、复现与回退](apps/desktop/src-tauri/SCHEDULER.md)。沿用 F01–03、M4 唯一所有权和 DB-02 三轴。v5 增加容量、窗口、策略、预占、用量记录。配置首个池后，该库新认领须经预占。重启和 UNKNOWN 不释放占用。宿主默认不加载真实节点或许可，IPC 只读。未改 AGY 前端。
- [√] 合成及离线验证通过。Rust 87/87（含新增 14 项），Node 26/26，TypeScript/Vite 与 Windows Release 构建通过。复用同锁文件本机依赖副本，核对 23 项。候选未启动。补丁、EXE、示例、DB-02 证据和清单在原工作区 `reports/m5-scheduler-18/`，固定候选 SHA 见 Issue 与 evidence.json。
- [ ] `execution=succeeded` 限本机离线范围，`review=pending`、`acceptance=pending`。复核重点为宿主登记、许可范围、并发及恢复释放。未验证真实额度、真实授权、跨设备互斥和 UI 集成。无派工、推送、PR、合并或发布。

## [#17](https://github.com/waynewayne893/Libravion/issues/17) · M5-A Targeted Fix · targeted-fix / 1

- [√] Codex 接续 DSH 交付的 `codex/m5-agent-adapter-core` @ `47517a287c3e387b67dd1b3e41982bfa6888220c`。已核验远端 SHA、前一工作树干净、构建与测试结束，未见同任务继续执行。独立本地分支 `codex/m5-a-targeted-fix`，以本地补丁交付。
- [√] [接口说明](apps/desktop/src-tauri/ADAPTERS.md) 已更新。F01 按 Runtime 隔离事件并兼容旧日志。F02 显式登记账户与池的关联，投影和评估均核对 Runtime 绑定，保留合法共享。F03 Hub 使用宿主注册策略，普通 Adapter 仅返回描述符，Codex 快照保留只读投影。
- [√] 在固定输入仅添加测试后，三项反例均失败。修正后定向测试 6/6，Rust 锁定离线回归 73/73（含前述 6 项），Node 26/26、TypeScript/Vite 与 Windows Release 构建通过。离线 npm 缓存缺失，复用同锁文件的本机依赖副本，核对 23 项安装版本。未启动 Release 应用。本地交付包 `reports/m5-a-17/` 保存补丁、日志和 DB-02 证据。
- [ ] `execution=succeeded` 限以上本地范围，`review=pending`、`acceptance=pending`。未改 AGY 前端、M3 权限、M4 账本或 schema，未启用真实 DSH、工程权限或自动派工。Resource Scheduler 需另行登记授权。无代码推送、PR、合并或发布。

## M5-A · Unified Agent Adapter Core（离线核心）

- [√] 固定输入 `codex/m4-persistent-goal` @ `2c5e265e21076ad02d646289e4f7a61715fc081e`；参考 Master Blueprint `79a095aa09ad148519923110eef1884136a94011`、WF5-Core FIX05 `57e070cac766a24ba446337b7a143b416c5493cf`、WF5-Bridge Integration FIX02 `b8dbdf258557c71550dcb134600471b98c91dd7a`。在独立分支 `codex/m5-agent-adapter-core` 的隔离工作树实施，未改 AGY 前端文件，未改 M3/M4 所有权语义或数据库 schema。
- [√] 新增 [ADAPTERS.md](apps/desktop/src-tauri/ADAPTERS.md) 与 `src/agent_adapter/`：厂商无关身份/注册表、四维能力门禁 `AdapterHub`、WF5 11 + M3 5 项统一契约、Codex 兼容投影、DSH 未准入接口与合成夹具、经身份核验的 M4 `CoreLink` 观察入口、无自动派工的 `SchedulerInput`。
- [√] 锁定离线 Rust 67/67（原 M3/M4 52 项 + M5-A 15 项）、Node 26/26、TypeScript/Vite、Windows Release 构建通过。Release SHA-256 `fdecc54ab6a53937cb9eca21ef1890a051f4b500337e303f0f14ae661bee50fd`。未触发真实模型调用或新增凭据。
- [ ] `review=pending`、`acceptance=pending`。本阶段仅离线 Adapter Core：没有新的真实 Codex 调用路径、没有真实 DSH 协议/证据、没有新增 IPC/UI；注册表为进程内对象。既有 strict Medium IL、symlink 1314、真实审批/授权与跨节点停止边界继续保留。

## [#16](https://github.com/waynewayne893/Libravion/issues/16) · M4 Persistent Goal · implementation / 1

- [√] Codex 在独立分支 codex/m4-persistent-goal 实施，输入 agy/harness-ui-15 的 b3240dbe42986ab341cee78506d322c31affdc2d。见 [Neon 接口及恢复说明](apps/desktop/src-tauri/CONTINUITY.md)。参考 Blueprint 79a095aa、WF5 FIX05 57e070ca 的身份与排他约束，未继承 Mock 的生产能力假设。
- [√] 单库离线 Core、v4 原子迁移、版本契约、检查点、占用与对账、完成判定及资源接口。锁定离线 Rust 52/52（含原 M3 33 项和崩溃子进程入口）、Node 26/26、TypeScript/Vite、Windows Release 通过。M3 空工作区副本 v3 → v4 两次启动退出正常，旧表摘要不变。非空旧会话、消息和运行标识保留另用合成副本测试。原 M3 EXE 和库未升级。
- [√] 本地 Release SHA-256 为 fd49399d969719dc0e0e87f8cdb1aabba618b5f8d560d66bcbe3ef5f9eb320ed。交接目录为本任务工作树 reports/m4，含固定提交记录、补丁、验证日志及清单。本地 execution=succeeded 仅限上述范围。
- [ ] review=pending，acceptance=pending。集成复核重点为并发认领、回执丢失、六项停止证据、检查点来源、撤销及重启。测试宿主 High IL。严格 Medium IL、真实授权与跨节点接管未验证，M3 真实工程准入保持关闭。未推送或发布。

## [#15](https://github.com/waynewayne893/Libravion/issues/15) · harness-ui / 1（本地离线 Harness UI 接入）

- [√] **固定输入与独立工作树**：输入为 Astra `codex/m3-harness-15` 固定提交 `58a1eecdccda4e8ce7a75f1ea94cd03a3bbf225b`，在干净 Medium-IL 独立工作树 `D:\Libravion\worktrees\harness-ui-15\Libravion`（分支 `agy/harness-ui-15`）完成前端 Harness 接入；**零修改 Rust 后端、Policy Guard、Process Host 与 SQLite schema**。
- [√] **交付内容**（[harness.ts](apps/desktop/src/harness.ts)、[runtime.ts](apps/desktop/src/runtime.ts)、[HarnessPanels.tsx](apps/desktop/src/HarnessPanels.tsx)、[ActivityPanel.tsx](apps/desktop/src/ActivityPanel.tsx)、[Desktop.tsx](apps/desktop/src/Desktop.tsx)、[desktop.css](apps/desktop/src/desktop.css)）：
  - **Execution Profile 与能力门禁（fail-closed）**：接入 `harness_capabilities` v1，严格区分 `真实可用 (Chat Only)`、`仅合成测试 (Engineering Read-Only)` 与 `未准入 (Workspace Write / Tool Execution)`；能力查询失败、版本未知或非 `Chat Only` 时阻断真实连接与发送。
  - **Engineering Workspace 与项目身份绑定**：为项目提供仓库、40 位基线 Commit SHA、Worktree 标识、盘符根目录（`cwd === root`）及 `allow` / `deny` 相对路径的本地声明编辑器与 `workspace_guard.rs` 规则预检，明确标注「仅前端声明 · 未授予后端文件访问 · 非仓库来源证明」。
  - **Human Approval 与工程活动事件**：按 `(runtimeId, requestSeq)` 配对 `approval.requested` / `approval.resolved` / `evidence.linked`，只读展示授权范围、目标、有效期、结果及「仅表示本地决定」声明（无同意按钮，无 Mock 审批绕过）；接入 `tool.started` / `tool.ended`（`authorized=false` 触发安全门禁告警，`testStatus` 仅原文透传）及 `engineering.requested` / `file.read` / `evidence.linked`（标注 `fixture`）。
  - **任务取消与六态分离展示**：在流式卡片与活动面板提供单次 `cancel_turn` 入口（绕过 `working` 发送锁、禁止轮询重发），独立展示 `Cancel Requested`、`Provider Acknowledged`、`Turn Terminated`、`Process Exited`、`Stop Confirmed` 与 `Stop Unknown`，并与本地结果状态（`turn.completed` / `turn.unknown`）严格分离；分离展示宿主与子进程 `integrity`/`rid`/`elevated`/`contained`/`treeConfirmed`。
  - **跨连接事件排序与保留上限修复**：`runtime.ts` 改用单调 `runtimeOrder` + `seq` 排序并按时间头部淘汰（上限 `160` 条，保留 `seenEventKeys` 与 `droppedEventCount`），修复随机十六进制 `runtimeId` 导致新连接事件排在旧连接前并被提前淘汰的问题；`filterEventsForSession` 区分 `全部` / `当前会话` / `无会话关联`，并保留未知事件 `kind`。
- [√] **登记后端契约观察（未改动 Astra 后端）**：
  - `apps/desktop/src-tauri/src/main.rs` 的 `workspace` IPC 未提供工程工作区身份持久化命令，当前绑定声明暂存于 WebView `localStorage`（仅前端声明，不越权授予后端文件访问）。
  - `harness.rs` 真实环境 `approval.requested` / `approval.resolved` 仅携带 `action`、`available=false`、`requestSeq`、`decision="denied"`、`reason="disabled"`（无真实路径/命令与到期字段），UI 已据实脱敏展示。
  - `adapter()` 仅返回 `executable`、`warning`、`blocked`，未返回结构化 `integrity` / `elevated`，该两项仅在连接启动 `process.started` 后从 `host`/`child` 字段取得。
- [√] **离线验证与候选产物**：
  - `npm.cmd run build`（`tsc --noEmit && vite build`）：通过。
  - `node --test apps/desktop/test/*.test.mjs apps/desktop/src-tauri/tests/desktop.test.mjs`：**26/26 通过**（含新增 [harness.test.mjs](apps/desktop/test/harness.test.mjs)）。
  - `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --release --locked --offline -j 4`：**33/33 通过**；`cargo build --release --locked --offline -j 4` 通过。
  - 干净 Medium-IL 候选 EXE：`D:\Libravion\ops\m3-harness-ui-15\Libravion.exe`（`10,995,200` 字节，SHA-256 `3de01abcded47e758a8808353ce44ae96812ddfc69485c9202ced2ddbea41334`）。
  - 隔离离线冒烟测试（`LIBRAVION_CODEX_EXE=C:\nonexistent-codex.exe`，目录 `D:\Libravion\ops\m3-harness-ui-15\isolated-smoke`）：正常退出码 `0`，SQLite `user_version=3`、`integrity_check=ok`、`foreign_key_check=[]`、残留进程 `0`。
  - 脱敏证据目录：工作树本地 `reports/harness-ui/`。本轮新增真实模型调用 **0 次**，无远端推送、PR 或 `main` 合并；`execution=succeeded`（仅限离线前端/UI 接入与构建验证），`review=pending`，`acceptance=pending`。

## [#15](https://github.com/waynewayne893/Libravion/issues/15) · m3-harness / 1（本地离线）

- [√] 输入为 Neon 的 `agy/runtime-ui-15` 上的 `517508700610d2e81bb6e3bbc0226764366a5ec7`。Human 指定本地增量范围，独立分支 `codex/m3-harness-15`，未改 Neon UI 和 SQLite schema。
- [√] [M3 契约与接入步骤](apps/desktop/src-tauri/HARNESS.md) 覆盖单次授权、只读夹具、审批拒绝、Windows Job、主动取消与停止证明。工程模式全部禁用。
- [√] Rust Release 离线测试 33/33、前端与桌面回归 18/18、TypeScript、Vite 和 Release 构建通过。当前测试宿主 Low IL，TokenElevation 为真。普通 symlink 创建失败 1314，未提权。证据位于独立工作树本地 reports/m3。执行成功，独立复核与 Human 验收待办。
- [√] 沿用 verify/5 和 [verify/6](https://github.com/waynewayne893/Libravion/issues/15#issuecomment-7721990149) 历史记录，后者对应 verify 阶段第 6 次尝试。M3 新增真实调用 0 次。旧候选的结果不替代 M3 验收。
- [ ] Neon 适配能力查询、审批只读展示和取消状态。严格 Medium IL、真实中断、工程权限复核与专项准入待完成。保留原版 EXE 与数据库，不原地升级。

## [#15](https://github.com/waynewayne893/Libravion/issues/15) · runtime-ui / 1（离线 UI 接入与 Activity Panel）

- [√] 固定输入：分支 `codex/persistent-runtime-15`（`8e22d88ff87472d5a3fe7a81c1eb7d9cec4627e5`），严格遵循 [Native Runtime v1 接口契约](apps/desktop/src-tauri/RUNTIME.md)，在独立工作树分支 `agy/runtime-ui-15` 完成前端产品接入，**未修改核心 Rust Runtime 状态机**。
- [√] 接入交付内容（[runtime.ts](apps/desktop/src/runtime.ts)、[ActivityPanel.tsx](apps/desktop/src/ActivityPanel.tsx)、[Desktop.tsx](apps/desktop/src/Desktop.tsx)、[desktop.css](apps/desktop/src/desktop.css)）：
  - **修复连接初始化事件丢失**：在 `connect({ events })` 按尝试批次立即从首个通过校验的事件绑定 `runtimeId`，完整保留 `runtime.connecting`、`process.started { pid }`、`connection.initialized`、`runtime.ready` 及失败事件，不再因等待 `connect` 返回而丢弃。
  - **可展开 Agent Activity Panel**：展示持续连接阶段、Runtime ID、子进程 PID/退出码/强制标志/关闭原因、运行时长、当前模型与思考强度、当前会话、Turn 状态与流式计数，以及按 `(runtimeId, seq)` 排序去重、默认会话隔离（支持切换全部）的结构化事件时间线。
  - **区分本地历史恢复与真实 `thread.resumed`**：持久连接断开或未核验前，SQLite 既有 `thread` 仅标为「本地历史恢复（尚未 thread.resumed）」；仅在当前连接收到真实 `thread.resumed` 后升级为已验证原生接续。
  - **Unknown State 对账与异常退出展示**：展示 `unknown` 记录的 `runtimeId` / `requestId` / `turnId` 索引与防重发提示，按是否存在 `requestId` 与连接状态提供只读「核对原生记录」或「连接 Codex 以核对」入口；明确区分主动断开（`user`/`window`）、空闲 15 分钟自动回收（`idle`）、异常退出及 `process.unknown`（禁连与复核出口）。
- [√] **登记后端契约观察（未改动 Rust 核心）**：
  - `disconnect` 在后台已异步释放连接时直接返回 `Ok(())` 而不补发新事件；前端已通过 `markManualDisconnect` 保护已有 `exited_idle` / `exited_abnormal` / `process_unknown` 状态不被覆盖。
  - 后台 `maintain()`（2 秒周期 `try_lock`）与失败路径的 `registry.close(...)` 均依赖初始 `connect` 的 `events` 通道持续存活；前端在 `runtime.disconnected` 后保留退出的原因与事件时间线。
- [√] **离线验证与候选产物**：
  - `npm.cmd run build`（`tsc --noEmit && vite build`）：通过。
  - `node --test test/mock.test.mjs test/reasoning.test.mjs test/runtime.test.mjs src-tauri/tests/desktop.test.mjs`：**18/18 通过**。
  - `cargo test --release --locked --offline -j 4`（按源文件字节一致性校验后的离线隔离构建树）：**24/24 通过**；`cargo build --release --locked --offline -j 4` 通过。
  - 干净 Medium-IL 候选 EXE（`LABEL_SDDL=''`）：`D:\Libravion\ops\M2-M3\verify6-runtime-ui-candidate\Libravion.exe`（`10,936,832` 字节，SHA-256 `ef65f09a8780170f4b90d827f26d1a532a3c13a35fded27c899b766397c76d05`）。
  - 隔离备份副本 SQLite `v2 -> v3` 迁移实测（禁用原生路径 `C:\nonexistent-codex.exe`）：窗口正常启动并退出码 `0`，副本库升至 `user_version=3`、`integrity_check=ok`、`foreign_key_check=[]`、新增 `runtime_id` / `request_id` 与唯一索引 `turn_request` 并完整保留既有会话与轮次。原工作区库（`bb0b3177...`、`c10e55cd...`）及回退 EXE（`bbc31a04...`、`b0e96cc6...`）哈希未变。
- [ ] 本轮不触发真实 Codex 模型调用、不重复 `verify / 6`、不推送远端、不合并 `main`；`execution=succeeded`（仅限离线构建/单测/隔离备份迁移），`review=pending`，`acceptance=pending`。

## [#15](https://github.com/waynewayne893/Libravion/issues/15) · persistent-runtime / 1

- [√] Human 确认 Neon 无冲突，仅授权本地登记实施。Codex 本地分支 codex/persistent-runtime-15，输入 `61ad71507e6fd1cac1b5b0e1d82ba2b9973a5745`。单进程串行多轮、手动断开、空闲回收、SQLite v3 请求关联、受限对账与 [Neon 事件接口](apps/desktop/src-tauri/RUNTIME.md) 已实现。
- [√] 锁定离线 Rust 24/24，Node 12/12，TypeScript、Vite、Windows Release 通过。隔离副本禁用原生路径启动，窗口响应、建库、正常退出码 0。EXE SHA-256 `265ddea615dee6df42904e87a60fa5f3c28fcf5e8cd671baabc408c45b6e1863`。本地证据与补丁见任务工作树 reports/checkpoint，未上传。
- [√] [verify/5 旧记录](https://github.com/waynewayne893/Libravion/issues/15#issuecomment-7710631041) 仍为部分执行。只读主库快照中，早期候选 0 轮，思考强度实测库 1 轮 completed 且有原生 ID。未据此推定完整消费或原生接续。本次真实调用 0。
- [ ] execution=succeeded 仅限离线实施。review=pending，acceptance=pending。真实多轮、账户用量、原生重启接续须重新核对并另获 Human 授权。无跨客户端互斥保证，缺少可靠关联时保持锁定。回退保留原 EXE 和未升级的工作区，避免旧版打开 v3 库。

## M2–M3 · [工程任务 #15](https://github.com/waynewayne893/Libravion/issues/15)

- [√] **Human 普通桌面 `verify / 5` 阶段性实测（部分执行 · 因额度耗尽暂停）**：Human 在普通 Windows 桌面启动候选 `D:\Libravion\ops\M2-M3\verify5-candidate\Libravion.exe`（SHA-256 `bbc31a0416f892f0d3f8b9fd805f623f3838aaede97726c6d6936e30d0aba7cc`，来自 `477f9cf2e73912e5d30fce45faa3dc02262d9e5c`），Windows Error 5 未复现，原生连接 Codex 成功，动态模型目录返回 9 个模型（`gpt-6.3-astra`、`gpt-6.2-sol`、`gpt-6.2-astra`、`gpt-6.1-terra`、`gpt-6.1-sol`、`gpt-6-astra`、`gpt-6-sol`、`gpt-6-luna`、`gpt-5.6-luna`），并成功创建独立会话。已归档至 [Issue #15 阶段证据评论](https://github.com/waynewayne893/Libravion/issues/15#issuecomment-7710631041)。真实宿主/子进程完整性级别、账户额度检查、真实模型流式输出与原生重启恢复仍待验证。
- [√] **M3 Native Adapter 思考强度（Reasoning Effort）与安全护栏离线补齐（基于 `477f9cf2`）**：
  - 依据 Codex `0.175.0` / `0.177.4` App Server 协议实现 `model/list` 动态解析 `id` / `displayName` / `supportedReasoningEfforts` / `defaultReasoningEffort`（严格区分 `supported` / `unsupported` / `unknown` 三态，不硬编码模型能力也不猜测默认值）。
  - 在模型选择器旁新增动态思考强度选择器（`models.ts` / `Desktop.tsx`），切换模型自动匹配默认档位、清除不兼容旧档位，拒绝不支持或未知档位（零静默降级）。
  - 经 Tauri IPC（含 `catalogEpoch` 目录代次校验）向 `thread/start` / `thread/resume`（`config.model_reasoning_effort`）及 `turn/start`（`effort`）传参，核验协议返回 `reasoningEffort` 一致性并向后兼容升级 SQLite `user_version=1 -> 2`（持久化 `requested_effort` / `effective_effort`）。
  - 安全加固：`IntegrityLevel` 探测失败标为 `Unknown` 且在后端 `Registry::connect()` 硬门禁阻断受限/OS 5 上下文。
  - 离线验证通过：`tsc --noEmit && vite build` 通过；Node 确定性测试 **10/10**（含 `reasoning.test.mjs`）；Rust 离线锁定单测 **18/18**（含多模型、切换、拒绝、缺失能力、降级拦截、`catalogEpoch`、`v1 -> v2` 迁移等）；新干净 Medium-IL 候选 EXE 暂存于 `D:\Libravion\ops\M2-M3\verify5-reasoning-candidate\Libravion.exe`（SHA-256 `b0e96cc60d17845a873d2f741ef25314cfd118dc0ee2d0911b4cd6681d6d65c8`），原有回退 EXE（`bbc31a04...`）完整保留。
- [ ] **待额度恢复及 Human 专项授权后接续 `verify / 5`**：当前仅完成离线研发与构建，不启动真实推理，不推送远端。

### 此前 Antigravity 接续与 Codex 本地交接记录（`477f9cf2` / `6ad0392c` / `07f135d9`）
- [√] **Antigravity 接续（基于 `6ad0392cc9d11f1a160ce3e61efa6befe5f2972f`）**：已核实原 Codex 进程与下游无残留测试活动、`verify / 5` 为 `not_started`；保留已有 Core（SQLite）、IPC、Workspace 与 Codex Adapter 实现。
- [√] **定位并实证 Windows OS Error 5 根因**：`<DESKTOP_WORKSPACE>\Libravion` 目录带有可继承的 NTFS `S:AI(ML;OICI;NW;;;LW)`（`Low Mandatory Level`，No-Write-Up）标签，导致其下编译或存放的 `Libravion.exe` 与 `probe.exe` 及子进程 `codex.exe` 继承低完整性级别，在写打开处于 Medium IL 的 `%USERPROFILE%\.codex\installation_id` 时被 Windows MIC 拦截报 Windows 5（而 `installation_id` 本身 `IsReadOnly=False`、`0 DENY ACEs`、`Everyone:(F)`）。未修改任何 ACL，仅将 `probe.exe` 复制至普通完整性目录 `D:\Libravion\ops\M2-M3\agy-check\probe.exe` 后即实测 `installation_id` 返回 `rw+shared Ok(true)`。
- [√] **最小化离线诊断修复与文档补充**：在 `native.rs` 新增 Windows 进程令牌完整性级别检测（`process_is_low_integrity()`），在低完整性上下文中提前给出迁移至普通目录（如 `D:\Libravion` 子目录）指引而不诱导修改 `.codex` ACL；更新 `apps/desktop/src-tauri/README.md`，并通过离线 `npm run build`、`node --test`、Rust 单测与 `cargo build --release --locked --offline`。
- [ ] **等待 Human 重新授权真实 Codex Runtime 连接（`verify / 5`）**：已将干净 Medium IL 候选产物暂存至 `D:\Libravion\ops\M2-M3\verify5-candidate\Libravion.exe`（SHA-256 `bbc31a0416f892f0d3f8b9fd805f623f3838aaede97726c6d6936e30d0aba7cc`，Rust 12/12、Node 6/6 通过），待 Human 批准后以普通完整性宿主执行已登录原生连接、模型发现、首次流式回复及重启恢复验收（`review=pending`，`acceptance=pending`）。

### 此前 Codex 本地交接记录（截至 `07f135d9` / `6ad0392c`）
- [√] 本地分支 `codex/m2-m3-implementation` 基于已核验的 `f3575d6cddeecd80c9e6fe6acae4e995afba9597`。已包含 #14、#13。Recovery 最终 EXE 哈希与既有窗口验证记录一致，Human 实测文件身份待核。#12 仅作 Mock 对照。参考 REUSE-001（`da1391efde98fd44105bcb7fba97370a28dc6e5d`）的 stdio、进程生命周期和线程映射思路，未引入 Orca 源码。
- [√] 真实数据入口、SQLite 单实例状态和本地笔记已接通。[构建与操作](apps/desktop/src-tauri/README.md)。本机验证创建项目、会话、资源和笔记，退出后重开，核对选中项、正文和数据完整性。浏览器仍为模拟预览。
- [√] Rust 8 项和 Node 6 项通过，含合成协议子进程及既有 Web Mock 测试。Windows 诊断版与本机 CLI 0.175.0 无账号隔离握手成功，返回 11 条目录记录。不能据此确定账号可用模型。
- [ ] 原登录环境第一次连接在返回模型目录前关闭。经 Human 单独批准，诊断版第二次连接在 initialize 阶段标准输出关闭，错误归类为拒绝访问。两次均未提交提示，均确认测试窗口和直系进程已退出。拒绝访问的具体对象与首次失败根因未确认。未改凭据、ACL 或账户。真实输出与重启恢复原生回复仍待验证。
- [ ] 经 Human 再次单独授权，第三次改用当前桌面端内置 Codex 0.177.4，仍在 initialize 阶段标准输出关闭并报拒绝访问。两版本 login status 均为 ChatGPT，未比对账号标识。验证进程已退出，SQLite 哈希与第三次连接前一致。累计零提示。任何新的真实连接需重新授权。
- [√] 代码提交 `8703c12072257395c1c56b8701d9873b9e1c7df5`。工作树中前端复测通过，Tauri 生成步骤报 OS 5。将该提交导出到 D 盘后构建与 14 项复测通过。实测候选 EXE SHA-256 为 `753ab4077845bc94fd653856963669437d773864bdacaa58dd7f502f788746cc`，导出重建的 EXE 哈希不同，不主张逐字节复现。
- [ ] 工程复核、人工验收待定。总体 execution=blocked，review=pending，acceptance=pending。本地提交和哈希以 #15 更新为准，无推送、PR 或主分支改动。

以下保留输入版本的历史记录。

## 公开展示候选

- [√] [PR #6](https://github.com/waynewayne893/Libravion/pull/6) 已合并，公开展示以 `b60006dcf2a1707c163c937dda942a0a7a0be1b2` 为输入。
- [√] [首页](README.md) 使用品牌母版 v1.0 的明暗标识和 v0.2 Workspace 会话区局部预览。界面使用模拟数据，厂商名称仅作示例。
- [ ] 等待独立复核与人工验收。分享封面另行审查，产品实现与部署仍需单独授权。

以下保留此前的交接快照，状态以各自记录形成时为准。

## Libravion v0.2 研发基线候选

- [√] 核验输入为 GitHub `main` 的 `ed637c00109c206803b13dba512c190bf22c820f`。
- [√] 索引 Human 归档的 [v0.2 Complete 设计候选](docs/design/README.md)，保留 v0.1 专业 Control Center 和原始原型。
- [√] 建立 [Master Blueprint](docs/architecture/master-blueprint.md) 候选索引，沿用 [DB-01 / DB-02 工程治理](AGENTS.md)。
- [ ] Human 复核候选分支及公开范围，并决定后续蓝图任务的授权和顺序。

[WF5-CORE-G0-001](https://github.com/waynewayne893/Libravion/issues/3) 已关闭，[PR #4](https://github.com/waynewayne893/Libravion/pull/4) 已合并至输入基线。其他研究见 [WF5 研究与历史](docs/README.md#wf5-研究与历史)。旧路线、旧仓库名与证据链接按记录形成时的语境保留。

以下为输入基线所载的历史交接快照，其阶段状态以记录形成时为准。历史文中的 DB-00-R01 选型证据可从[冻结内容所在的基线 README](https://github.com/waynewayne893/Libravion/blob/ed637c00109c206803b13dba512c190bf22c820f/README.md#r01-证据索引)查阅。

## V5.0 G0.3 候选交接

[WF5-CORE-G0-001](https://github.com/waynewayne893/ai-workflow/issues/3) 的正式输入为 `e137c9d17b0e1b6c1bf545aaf96758f7bbc8579c`，Sandbox 对照为 `bdd1dad076a6da610882965d87b9dd14e9e2cab2`。原候选 `b998865892bb257568cc058472cb30c7a3ec03ae` 获 REQUEST CHANGES。FIX01 固定候选 `3f9eed2f382907ff2aa5a5561b101f66a40c83f6` 的八项限定文档整改通过，联合复审发现跨 Stage 排他冲突。FIX02 沿用 `docs/wf5-g0-bootstrap`，待 ChatGPT 独立复审及 Human 验收。 [Draft PR #4](https://github.com/waynewayne893/ai-workflow/pull/4)

- [V4.0 阶段归档](docs/history/v4/archive.md)：整体 PARTIAL / SUPERSEDED 归档候选，保留各阶段限定验收、失败、证据和遗留风险。DB-00-R01 保持冻结。
- [WF5-Core 架构](docs/v5/architecture.md)及[决策登记](docs/v5/decisions.md)：D01–D07、DEC-002，确定性控制层及多项目协作。
- [双轨协作](docs/v5/tracks.md)及[共享契约](docs/v5/shared-contract.md)保留 `0.3.0-draft` 候选。FIX02 统一任务级全局排他、本地投影、[协议不变量登记](docs/v5/shared-contract.md#协议不变量登记)及 B2 候选用例。联合 G0 进行中，接口和宿主待审。 [FIX01 裁决](https://github.com/waynewayne893/ai-workflow/pull/4#issuecomment-7416392759) · [FIX02 裁决](https://github.com/waynewayne893/ai-workflow/pull/4#issuecomment-7417298661)
- [风险登记](docs/v5/risks.md)及[联合路线](docs/v5/roadmap.md)保留 P1-DSH-APPROVAL 与 WF5-BR-R09 `OPEN`，DSH Engineering Write 与 E05-D `BLOCKED`，E04-C `DEFERRED`。原 E06-A 仅准备，B2 Mock 仅登记计划并须另行授权。

以下为 V4.0 原交接快照，保留原证据和历史状态。

## 基线与既有结论

正式仓库为 `waynewayne893/ai-workflow`，本次状态同步依据的正式 main 为 `7e408e244b567d3a819252f8bf730ea6e8aee48e`，实验仓库 main 为 `bdd1dad076a6da610882965d87b9dd14e9e2cab2`。R05 历史验收基线 `ed7c043c275b8990a4e9a31b9cd562ff6669aa73` 保留。本次状态同步不改变 README 中 DB-00-R01 冻结决策。

下表验收结论来自战略层在 FIX01 的交接。仓库链接供复核相关工程事实，验收决定以该交接为来源。

| 记录 | 状态 | 验收范围与证据 |
| --- | --- | --- |
| DB-00-R01 | PASS | 限定静态技术选型。原生能力与七个候选的关键源码见 [README 的选型与证据索引](https://github.com/waynewayne893/Libravion/blob/ed637c00109c206803b13dba512c190bf22c820f/README.md#r01-证据索引)。账户权益、认证调用和端到端调度待实测。 |
| DB-00-R02 | PASS | 限定历史资产迁移预检。依据战略层交接，未取得独立远端验收记录，也未对全部历史资产完成安全审计。 |
| DB-00-R03 | PASS | 限定 GitHub 最小基线迁移。战略层独立核验了远端五个文件、合计 7,978 字节、初始 Commit SHA 和历史指南哈希。可从 [验收基线](https://github.com/waynewayne893/ai-workflow/tree/ed7c043c275b8990a4e9a31b9cd562ff6669aa73) 复核版本与文件树。 |
| DB-00-R04 | PASS | 限定 Codex Cloud 工程上下文恢复与基础执行。Cloud 读回指定提交和四份文档，四份哈希与战略层独立读取一致。Git、Python、Node 基础执行及 Docker 客户端和服务端查询可用。 |
| DB-00-R05 | PARTIAL | 战略层已静态通过核心架构、DB-01 职责与风险分级、DB-02 协议和首个 PoC 场景。[被审查提交](https://github.com/waynewayne893/ai-workflow/commit/63b05848ce978f3b9c2740dc372d88eabc0eff94) 为 FIX01 的整改起点，综合状态原记录为 PARTIAL；[PR #1](https://github.com/waynewayne893/ai-workflow/pull/1) 已合并至上述正式 main，但不据此推断全部独立验收已完成。 |

[V3 用户指南](docs/history/v3/PERSONAL-WORKFLOW-USER-GUIDE.md) SHA-256 为 `036524dca36be56c6fa0151ef8bd3905f02940f24cc499678aa7ad246677e25e`。V3 的受监督本地非生产能力、一次经授权的测试仓库写入试验和未开通自动接单的状态属于历史记录。先继承任务约束、证据校验和接管习惯，其余协议或脚本按实际需求和授权评估。

## 阶段路线

设计通过、工程执行、独立复核和用户验收分别记录。DB-03-03 首次 normal 运行已通过限定范围验收；DB-04 核心 PoC 已关闭；当前主线为 DB-05。

| 阶段 | 目标 | 设计与运行状态 |
| --- | --- | --- |
| DB-01 | 双大脑职责设计 | 职责与风险分级已通过静态审查，并用于 DB-03/04 及 GB-R02 受监督协作；自动权限执行尚未全验。 |
| DB-02 | 最小共享协作协议 | 最小协议已通过静态审查并用于实际任务、证据交付及人工接管；自动认领与跨平台原子幂等待验。 |
| DB-03 | Codex 工程大脑自主执行验证 | DB-03-03 首次 normal 运行限定范围验收通过：[用户验收](https://github.com/waynewayne893/ai-workflow-sandbox/issues/1#issuecomment-7320603658)，首次 normal run 46711680717。 |
| DB-04 | 跨厂商最小协作闭环 | 核心 PoC CLOSED：[DB-04-01 Antigravity 限定验收](https://github.com/waynewayne893/ai-workflow-sandbox/issues/1#issuecomment-7321196083)；[DB-04-02 与最终用户验收](https://github.com/waynewayne893/ai-workflow-sandbox/issues/1#issuecomment-7321428251)，正常、预期故障、人工接管恢复通过。非无人值守自动接管。 |
| DB-05 | Grok Build、Antigravity、DSH 等原生集成 | ACTIVE。Grok Build → GitHub → Codex 受监督交付与本地复现已获限定验收；DSH Headless Mock 有成功运行证据。真实事件自动接单、本地 DSH 协作与跨节点幂等待验。 |
| DB-06 | 跨模型接管与故障恢复 | 继承 DB-04 人工接管基础；真实跨模型接管和恢复待验。 |
| DB-07 | 资源效率与稳定性评估 | 已有部分 Run 耗时和尝试记录；实际 Token、Credits、费用与稳定性系统评估待完成。缺失数据记 UNKNOWN。 |
| DB-08 | 阶段验收与归档 | 待汇集各阶段运行证据、独立复核结果和人工验收决定。 |

## 网络与 Cursor 迁移

R05 确认当前 Codex Cloud 的受限网络策略生效，GitHub Git 只读路径可用。R01 测得从该云端环境直连 `api.github.com`、OpenAI、Cursor、Gemini 和 DeepSeek API 的代理返回 `CONNECT 403`。这些直连路径保留为 **BLOCKED（R01 实测）**。GitHub Git / raw 源码和另一路读取的官方文档已核验。未来从 Actions 或厂商运行环境分别核验网络和账户权限。

2026-11-30 厂商公告将 Cursor 品牌并入 Grok Build，部分文档已迁移。公告要求自 2026-12-07 起改用 `@Build`。首次接入前，核验现有套餐与配额、GitHub App 安装及仓库范围、事件来源和权限、API 端点及密钥类型、真实 Agent ID / run ID 和取消方式。验证自动创建分支或 PR 的行为符合授权，再启用原生事件。 [迁移公告](https://forum.cursor.com/t/cursor-is-now-grok-build/179623) · [Cloud Agents API](https://docs.grok.com/build/agents-window/cloud-agent/api/endpoints)

## DB-05 证据索引与限定验收

- DB-04-01 固定 [Antigravity 证据提交](https://github.com/waynewayne893/ai-workflow-sandbox/tree/423b91223dcb0d35d8562a7a88484d26bb8a29c9)：14/14 文本哈希一致，用户已接受限定范围；Google 平台原始运行日志、ZIP 二进制独立核验及官方 OCI 镜像复现有历史限制。
- DB-04-02 三次有序运行：[normal](https://github.com/waynewayne893/ai-workflow-sandbox/actions/runs/46711680717)、[预期 failure](https://github.com/waynewayne893/ai-workflow-sandbox/actions/runs/46716765360)、[恢复 normal](https://github.com/waynewayne893/ai-workflow-sandbox/actions/runs/46717260612)。原始 ZIP 已经用户授权归档至 [Sandbox 固定证据提交](https://github.com/waynewayne893/ai-workflow-sandbox/tree/8c4223fd21baeb1086ba77ba30d9bfa4d6b86e52/evidence/db-03-db-04-actions)，三份原始字节 SHA-256 与历史平台摘要一致、CRC 通过、远端读回复算一致。无需重跑历史任务。
- DSH：[R03-C 组件探测 BLOCKED 报告](https://github.com/waynewayne893/ai-workflow-sandbox/tree/cb657cd4ffb36b1c72e93ef9f57d5698a44a7f9b)、[R03-D2-A Gateway Probe](https://github.com/waynewayne893/ai-workflow-sandbox/actions/runs/46852951560)、[R03-D2-B Headless Mock Integration](https://github.com/waynewayne893/ai-workflow-sandbox/actions/runs/47020423324)；后两次 GitHub run 为 completed/success。R03-D2-B 共 6 次独立 workflow run（5 次未成功、最终 1 次成功，各 run_attempt=1），完整记录见 [Sandbox Actions 历史](https://github.com/waynewayne893/ai-workflow-sandbox/actions?query=branch%3Aexperiment%2Fdb-05-05-r03-d2-b)。继承已关闭的 R03 Mock 范围，不将 Mock 成功视为真实 Provider API、Windows 本地协作或自动调度验收。
- GB-R01/R02：[Grok Build 固定证据提交](https://github.com/waynewayne893/ai-workflow/tree/e1a20caf1be21087436d0382fb51e469435f0c46/evidence/grok-build/gb-r02)，21 个新增文件限于证据目录，清单 20/20 SHA-256 独立一致；[Codex 独立工程报告](https://github.com/waynewayne893/ai-workflow/blob/350684e259a75569ce82c5b4eab05c8969508b05/CODEX_R04_B2_INDEPENDENT_REVIEW.md)；[Codex 原始复现证据](https://github.com/waynewayne893/ai-workflow/tree/4a76b6bdd6b4f0300696b81768b6c9d5d419366b/evidence/codex/r04-b2-independent-review)，清单 3/3 SHA-256 一致，18/18 测试结果及汇总与 Grok 原始日志一致，19 条状态记录无预算不变量违反。此为本地 workerd 实验，不代表真实 Cloudflare、真实模型消费或跨 Agent 自动调度。
- 据 [用户限定验收批准记录（PR #2 原文转录）](https://github.com/waynewayne893/ai-workflow/pull/2#issuecomment-7371606932)，GB-R01/R02 研究成果限定范围 acceptance=accepted；该记录为经授权的战略层转录，非独立工程验收。工程结论以 [Codex 固定报告](https://github.com/waynewayne893/ai-workflow/blob/350684e259a75569ce82c5b4eab05c8969508b05/CODEX_R04_B2_INDEPENDENT_REVIEW.md) 为准：完整验收 BLOCKED、建议 CONDITIONAL。GB-R01 原始证据 PARTIAL，GB-R02 本地复现限定 PASS，完整工程/生产验收仍 BLOCKED。缺失 GB-R01 原始 Python/终端记录、历史官方文档快照、Codex 独立版本输出；新增动态反例未执行。Codex 静态报告的 1 P0、4 P1、3 P2 保留，尤其真实 Provider 消费绕过、UNKNOWN 释放及权限隔离。R04-B2 研究支线挂起归档（SUSPENDED / ARCHIVED），Cloudflare CONDITIONAL / NOT ADOPTED；DB-00-R01 保持冻结。
- 预算研究不作为 DB-05 主线强制前置。除非真实需求和证据证明原生能力不足，不引入额外数据库、Cloudflare 部署或自研 Orchestrator。采用已有人工授权、原生额度、确定性检查和受控接管；人工认领及 Actions concurrency 不提供跨平台原子保证。

## 下一阶段与未验证项

- 不重复已验收的 DB-03-03 首次 normal 及 DB-04 核心 PoC 或已关闭的 R03 Mock Integration。下一项实施建议为 Grok Build 原生事件闭环和 DSH 本地在线接入；仅在单独任务授权后执行。
- 四核心节点的完整互操作、真实 GitHub 事件消费、重复投递、跨平台失败接管和厂商运行证据尚待实测。Codex Action 的独立 API 认证、DeepSeek API 真实调用、DSH 本地 Harness 与会话日志配置、配额和费用分别验收。
- 用户新增混合执行要求：Cloud-first 不等于 Cloud-only。Codex Cloud、Cursor/Grok Build、Antigravity 为云端节点；DSH 作为 Windows 在线时的本地节点，不要求关机后运行；ZCode、AutoClaw 为后续扩展。DSH 仍须验收任务读取、独立工作区、受控分支、证据回传、离线恢复和并发防护。所有节点沿用 AGENTS.md 的任务、授权、SHA 和验收协议。
- Token Efficiency：双脑负责战略与关键工程决策、验收；普通工程按已核验能力分流；确定性检查优先脚本与 Actions；使用 Task ID、固定 SHA、证据链接及最小上下文。不得假定共享额度等于共享上下文，不宣称未测量的节省比例。记录可取得的用量、耗时、重试和人工干预。
- Google Drive 备份、灾难恢复和需要 Windows 的历史组件按独立任务验证。
