# Track A · 持续交付与原位更新（实现交付记录）

> 状态：**实现与离线验证已完成，等待独立复核与 Human 验收**。`execution=succeeded` 仅限本地实现/离线测试/前端构建/本地 Rust 构建；未发布正式版本、未修改生产签名密钥、未删除任何历史数据或现有工作区、未合并 `main`。`review=pending`、`acceptance=pending`。

交付入口：[Draft PR #28](https://github.com/waynewayne893/Libravion/pull/28)（base `dot/track-a-local-integration`，任务分支 `dsh/track-a-continuous-delivery`）。

## 0. DSH 修复轮（2026-12-20）

- 审查请求：[PR #28 DSH 修复请求](https://github.com/waynewayne893/Libravion/pull/28#issuecomment-7885322942)（`TRACK-A-INTEGRATION-REVIEW · DSH 修复请求`，结论 REQUEST CHANGES）。
- 审查基线 HEAD：`bb4735e06669fc2a15e523ad01aff1273b7d69cb`（远端核对一致）；含该代码的集成审查提交 `82aa2f624b4b8332cd56909a213376e3ddfc670e`。
- 原实现候选：`eea4e75852abe350be727304d130d5e47de1913b`。
- **DSH 修复提交：`ef26aaae604e29c656b635d764ce8e823a0046a5`**；tree：`8ee34e2768cf4c149592adf53b78a39a2d624991`。
- 修复范围：P0 数据库恢复改为“证据校验 → 暂存校验 → 归档原库 → 原子切换 → 可重入标记”，重启/缺库/证据不完整时绝不由 `Store::open` 创建空库并误结算 `updated`；P1 更新前只读探测 SQLite/DSH 账本/Preview 持久 UNKNOWN，长 Preview 版本改用长度有界的快照 ID，并增加 `persistenceVersion` 持久格式回退门槛及迁移/回滚格式回归。
- 本轮仍仅使用隔离合成数据；未触发正式 Release、未改生产密钥、未合并、未改 #27/#29 或统一集成分支。CI 通过不等于原位更新实机通过（见 §5）。

## 1. 任务输入与授权

- 任务：Libravion Track A 持续交付与原位更新机制（Human 于 2026-12-20 直接下达的独立任务）。
- 正式仓库：`waynewayne893/Libravion`。
- 输入基线：`dot/track-a-local-integration` @ **`29b933f1b5197d8e6978d892e8f756da6f0f034a`**（`git fetch` 后与 `origin/dot/track-a-local-integration` 一致，提交时间 2026-12-19 22:52:16 -0800）。
- 独立 worktree：`.agents/worktrees/track-a-continuous-delivery`。
- 任务分支：`dsh/track-a-continuous-delivery`（与建议一致）。
- 授权范围：独立分支内实现、测试、构建、修复、提交、非强制推送及 Draft PR；创建 Draft GitHub Release 的工作流只作为待人工触发的实现交付，本轮未触发。
- 禁止项核对：未正式发布 Release，未改生产签名密钥，未删除历史数据/用户数据，未清理任何现有本地工作区，未合并 `main`，未直接改 `main`。

## 2. 核查结论（改动前）

基线使用 Tauri 2.13.1（Cargo.lock）与 `@tauri-apps/api` 2.13.0，窗口由 Rust 手工创建，`tauri.conf.json` 只有 `bundle.active=false`、`bundle.icon`，没有 NSIS 安装器、没有 Updater 插件、没有更新清单/签名/通道；`Cargo.toml` 与 `tauri.conf.json` 的版本还分别停留在 `0.1.0-alpha.1`（历史交接中的 Alpha.2 独立发布物版本是 0.1.0-alpha.2），两者不一致。Windows 构建栈为 Node/Vite + Cargo/MSVC，现有 CI `.github/workflows/alpha2-windows-release.yml` 只构建原始 EXE/便携 ZIP，不创建 GitHub Release。数据保存在 `<EXE 目录>/workspace-v1` 与 `<EXE 目录>/webview2-data`，会随安装目录替换而丢失或分裂。

## 3. 已实现范围

### 3.1 官方 Tauri Updater + GitHub Releases（无额外服务器）

- 引入并固定 `tauri-plugin-updater = "=2.14.1"`（`default-features = false`, `native-tls`, `system-proxy`），在 `main.rs` 注册插件；没有添加 JS updater 包，没有新增 npm 依赖。
- `tauri.conf.json`：`bundle.active=true`、`targets=["nsis"]`、`createUpdaterArtifacts=true`、NSIS `installMode=currentUser`；updater `requireSignedVersion=true`、`windows.installMode=passive`；`endpoints=[]`（运行时按通道用 GitHub Release 清单动态设置，拒绝不安全协议）；`pubkey=""` 为安全占位，正式公钥通过构建期 `LIBRAVION_UPDATER_PUBKEY` 注入。
- 版本统一为候选 **`0.2.0-preview.1`**（Cargo.toml / tauri.conf.json / Cargo.lock），定义 Stable `X.Y.Z` 与 Preview `X.Y.Z-preview.N` 的严格规则与 `v` 前缀标签规则。
- 检查更新：读取 GitHub Releases 列表（只取非 draft，过滤通道与 SemVer，最多 100 条），选取最高合法版本；只把该 Release 的 `latest.json` 交给官方 Updater；限制清单 URL 必须等于 `https://github.com/waynewayne893/Libravion/releases/download/<tag>/latest.json`，下载 URL 必须是同仓库同 Release 的 `.exe`；强制校验通道、版本、`commit`（40 位）、`sha256`（64 位）、`schemaVersion`、`persistenceVersion`。官方 Updater 做 Minisign 签名与签名版本验证，下载后再独立复算 SHA-256。
- 更新包与完整性：`download_and_launch` 使用官方 `Update::download` 的进度回调，之后 `verify_downloaded_bytes` 校验清单 SHA-256，任一失败不写 pending、不启动安装器。**（注意：正式签名/NSIS 实机联网未在本轮执行，见 §5。）**
- 更新日志取自 Release 清单 `notes`，并在 UI 纯文本渲染；页面展示当前版本、构建期 Commit SHA、目标版本/Commit/发布日期/摘要前缀/日志。

### 3.2 Stable / Preview 与 UI

- `apps/desktop/src/SoftwareUpdate.tsx` + `SoftwareUpdateConnected.tsx` 接入 Settings → 通用 → 软件更新（原四个设置分栏不变）：
  - 当前版本与完整 Commit SHA；
  - Stable / Preview 通道切换（不会自动降级，不能与更新并发）；
  - “检查更新”；
  - 新版本卡片、更新日志、Release 日期、目标 Commit、SHA-256 摘要；
  - **一键更新**；下载/校验/安装/重启阶段进度；
  - 后台任务列表与禁用状态；
  - 上一版本回滚（二次确认）；
  - 更新后结果与启动恢复提示；
  - 缺少签名公钥或设置文件损坏时的安全提示。
- IPC：`updater_status`、`updater_set_channel`、`updater_check`、`updater_install`、`updater_rollback`。状态包含构建期提交（CI 通过 `LIBRAVION_BUILD_SHA=${{ github.sha }}` 注入）、活跃任务列表、是否配置签名公钥与回滚目标。
- 其余相关 UI（主题、会话、项目等）外观未改动。

### 3.3 持久数据与旧便携数据迁移

- 新增 `src/app_data.rs`：默认根目录 `%LOCALAPPDATA%\com.libravion.desktop`（可用 `LIBRAVION_DATA_ROOT` 仅作隔离测试/运维覆盖）；`workspace-v1/`、`webview2-data/`、`updater/` 全部位于安装目录之外，原位更新不删除。
- 首次启动若目标数据库不存在且 `<EXE 目录>/workspace-v1/workspace.sqlite3` 存在：把旧工作区与旧 `webview2-data` **复制**到新根目录（跳过一次性 `runtime/`），提交顺序为先 WebView 后工作区以数据库目录作为幂等标记；旧文件原样保留并写 `legacy-import-receipt.json`。目标目录已有内容但无数据库时拒绝启动，避免覆盖或漏读。
- 更新/回滚前的数据快照包含：`rusqlite::backup::Backup` 在线备份的 `workspace.sqlite3`（带完整性和外键检查），以及 `workspace-v1` 除数据库文件与 `runtime/` 外的全部持久文件（DSH 账本、Preview 记录等）。快照目录不自动清理。
- 账户状态：不修改 Codex/DeepSeek/Google 的外部凭据与系统/CLI 账户存储；旧存储、已登录状态、模型选择等不因更新搬迁。WebView2 配置（含主题）随 `webview2-data` 保留/迁移。
- 单实例假设：旧便携版与安装版不要同时运行（见规范 §7.1）。

### 3.4 更新闸门与禁止静默中断 Agent

- `Core.updates: Arc<updates::Service>` 提供两个同步原语：
  - `begin_agent_operation()`：在每个可启动/推进 Agent 的命令入口登记活动操作；更新 Hold 持有期间拒绝；
  - `acquire_update_hold()`：原子检查无活动操作后关闭新的 Agent 入口，并把 phase 置为 Updating；错误/取消时 RAII 自动释放。
- 已接入入口：Codex `connect` / `send_text` / `reconcile`；DSH Live 与 Native Preview 的非只读请求（`Status` 与 `Cancel` 例外，取消不会启动新任务）；没有改变 `cancel_turn`；只读状态命令仍可用。
- 后端 `collect_active_tasks()` 在更新/回滚开始与下载完成、真正启动安装器前探测：
  - Codex：registry 互斥被占用视为处理请求，否则检查 `events.turn` / `stop.requested`；并只读查询 SQLite 持久 `turns.state IN ('pending','unknown')` 计数；
  - DSH Live：`active` 活动邮箱、connection 锁占用、初始化失败未确认退出；并只读探测持久 `chat.sqlite3` 的 `live` 快照中未确认轮次/`unknownTurn`（账本存在但不可读取时 fail-closed 阻断，而不是当作空闲）；
  - Native Preview：inner 请求锁占用、`connecting`、`active` 活动邮箱、`pending/unknown` 未对账会话（由 `preview.json` 加载，重启后仍生效）及 `storeError` 不可核验态。
- 更新/回滚现在**先探测任务再取得更新锁**；取得锁后再探测一次，下载完成、启动安装器前再探测一次，避免空内存任务表或重启丢失内存状态造成误放行。所有持久探测只读，不确认/不清理/不自动重发；用户仍可先手动只读核对。
- 任一任务存在时，`updater_install` / `updater_rollback` 返回 `blocked_by_active_tasks`（带任务标签），释放闸门，不下载/不写快照/不安装；UI 在状态里预检测并禁用一键更新，后端仍强制兜底。**没有强制跳过开关，不会取消/杀死正在运行的 Agent。**

### 3.5 失败恢复、数据库迁移保护与回滚

- `updater/state.json`：记录 `lastGoodVersion`、`previousGoodVersion`、`pending{kind,fromVersion,toVersion,snapshot,startedAt}`、`lastOutcome`。
- 下载+校验完成后才创建快照并写 `pending`；随后启动签名安装器。
- 快照证据（`snapshot.json`）：匹配 pending 的 kind/fromVersion/toVersion，以及 `dbUserVersion`、`dbBytes`、`dbSha256`、`persistenceVersion`。`dbSha256` 是备份后数据库文件的实际摘要；恢复前验证源快照摘要、大小、`PRAGMA integrity_check`、外键检查与 `user_version`。
- 数据库恢复采用 `updater/recovery/db-restore.json` 可重入标记：先复制快照到 `db-restore.stage.sqlite3` 并校验落盘字节数、SHA-256、SQLite 完整性/外键/user_version，只有暂存副本通过校验才归档原库（含 `-wal/-shm/-journal`，保留在 `updater/recovery/failed-start-*`）并原子切换到正式路径。出错/中途退出保留标记，下一次启动先于 `Store::open` 重入完成；不缺库也不创建空库。缺库、标记损坏、指纹不符、证据不全或恢复被标记但尚未切换完成时明确报错，不调用 `finalize_startup` 结算成功。
- 启动入口 `open_workspace_with_recovery` 是生产与回归共用的唯一打开路径：恢复标记存在或待更新数据库缺失/非 SQLite 头时先恢复；Store 打开失败且有当前版本的 `install` pending 时进入恢复（复制失败等异常返回错误并保留 pending/marker）；只有成功打开 Store 后才能 `finalize_startup`；`finalize_startup` 还要求 `stage=="swapped"`、完整标记和已校验恢复证据，否则拒绝把 pending 变成 `updated`。恢复成功结算为 `startup_recovered`，恢复证据从 `db-restore.json` 归档到 `updater/recovery/history/`。
- 下次启动结算（仅数据库成功打开后）：
  - 运行到目标版本 → `updated` / `rolled_back`，`previousGoodVersion=fromVersion`；
  - 仍为旧版本 → `install_not_applied` / `rollback_not_applied`，不改上一可用版本；
  - 新版本数据库打不开且有本次 `install` 证据 → 通过以上可重入恢复流程后结算 `startup_recovered`；恢复中任何必要校验失败均不结算成功。
- 状态/通道写入用同目录临时文件 + rename；损坏 JSON 被改名为 `*.corrupt-<unix>` 保留后回到安全默认值。
- 回滚：仅允许 `previousGoodVersion`，要求对应 Release 已发布且有 `latest.json`；使用官方 Updater 的精确版本 comparator（仍强制签名/签名版本），并在下载前检查 `target.schemaVersion >= 当前 PRAGMA user_version` **且** `target.persistenceVersion >= 当前 PERSISTENCE_FORMAT_VERSION`（聚合覆盖 Preview JSON、DSH 原生 chat、DSH Live 账本/恢复记录、updater 状态/快照等非 DB 持久格式；任一格式不兼容变更必须提升该常量）。不兼容则明确拒绝而不丢弃新数据。回滚同样有任务检测、闸门、快照、pending 与启动结算。
- 回滚边界：`previousGoodVersion` 只在首次成功更新/回滚后产生；首次从更早便携 Alpha 手工迁入没有自动回滚目标；跨 schema/跨持久格式回滚会被阻止（这是有意的数据保护，不是绕过路径）。
- 迁移/回滚格式回归：测试使用真实 `Store::open` 构造含项目/会话的旧库，覆盖复制迁移后 SQLite 可读且会话仍在、`native-preview/preview.json`/`dsh-native-chat.json`/DSH 账本字节不变；回滚类快照同时保留 SQLite 备份与 Preview/DSH 字节，且不修改实时 DB/文件。

### 3.6 构建/发布自动化与清理策略

- 新增 `.github/workflows/track-a-release.yml`：仅 `workflow_dispatch`；预检版本/通道/密钥/配置；拒绝覆盖已发布同标签；测试；Tauri Action 生成 NSIS + `.sig`；生成 `latest.json`、`SHA256SUMS.txt`；上传到 **Draft** Release。`releaseDraft: true`，无发布命令，不修改通道指针。
- 新增 `release-policy.mjs` / `release-check.mjs` / `generate-latest-json.mjs`：版本与通道规则、两处版本同步、仓库 URL、Commit SHA、SHA-256、签名非空、`requireSignedVersion` 与 NSIS 配置，生成静态更新清单（含 `persistenceVersion`，CLI 从 `updates.rs` 常量自动读取）。工作流把构建时公钥注入 `LIBRAVION_UPDATER_PUBKEY`。
- 历史版本：每个版本独立 `v<version>` Release；已发布 Release/资产不覆盖、不删除；需修复则升版本。更新前快照与失败库保留，不自动删除。仅 `updater/tmp/staging-*` 中内容最新修改时间超过 24 小时者会在启动结算后清理（测试覆盖）。

## 4. 测试与构建证据

执行环境：Windows，Node v24.19.0，本机工作树 `dsh/track-a-continuous-delivery`；Rust 使用 `ops/toolchain` MSVC 1.100.1 环境，`TEMP/TMP` 指向工作区内隔离目录，离线复用本地 vendored 源（该本地配置不入库）。所有后端测试不连接真实 Provider/账户/生产数据。

| 检查 | 命令/范围 | 结果 |
| --- | --- | --- |
| 前端 TypeScript | `node node_modules/typescript/bin/tsc --noEmit -p apps/desktop/tsconfig.json` | **exit 0** |
| 前端生产构建 | `node --require ./scripts/viteWindowsGuard.cjs ../../node_modules/vite/bin/vite.js build --configLoader native`（cwd `apps/desktop`） | **exit 0**，1736 modules，`dist/index.html`、CSS/JS 生成 |
| Node 测试 | 32 个测试文件逐个 `node <file>`（本机 Node test runner 子进程受沙箱限制，逐文件执行同一套 `node:test` 用例） | **209 passed / 0 failed**（含 UI 6 + 发布策略 6）；`src-tauri/tests/desktop.test.mjs` 3 passed |
| Rust 测试（修复轮） | `cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml` | **298 passed / 0 failed / 3 ignored**（本轮新增 9：`updates::tests` +6、`app_data::tests` +1、Preview/DSH 持久探测 +2）；覆盖 4 类故障注入重入、缺库/坏证据 fail-closed、长 Preview ID、持久 UNKNOWN、迁移/回滚格式一致性 |
| Rust 发布构建（修复轮） | `cargo build --release --locked --offline -j 4 --manifest-path apps/desktop/src-tauri/Cargo.toml`（`LIBRAVION_BUILD_SHA=ef26aaae604e29c656b635d764ce8e823a0046a5`；测试公钥环境变量仅用于编译通过） | **exit 0**，`Libravion.exe` 18,795,520 bytes，SHA-256 `e0f57d3cd80fc988187e021cd97b0dfa8b151cf28bff92f3fa0dc937a0f5c883`；无编译错误（4 条未使用辅助函数警告）。**这是未签名/测试公钥的本地构建，不是正式发布包** |
| 发布脚本本地预检 | `node apps/desktop/scripts/release-check.mjs --channel preview --version 0.2.0-preview.1 --local` | `{"ok":true,"channel":"preview","version":"0.2.0-preview.1","schemaVersion":9,"persistenceVersion":1}` |
| 更新清单 CLI（合成字节） | `generate-latest-json.mjs` + 假签名/假安装包/notes | 生成合法 JSON，含 `schemaVersion=9` 与 `persistenceVersion=1`；SHA-256、精确 URL、channel/commit 已核对；仅合成数据，不是正式发布包 |
| `release-policy` / `software-update` 测试 | 见 `apps/desktop/test/release-policy.test.mjs`、`software-update.test.mjs` | 12/12 passed |
| Windows GitHub Actions（修复提交） | [`alpha2-windows-release` run 50622668640](https://github.com/waynewayne893/Libravion/actions/runs/50622668640)（提交 `ef26aaae604e29c656b635d764ce8e823a0046a5`，tree `8ee34e2768cf4c149592adf53b78a39a2d624991`） | **completed / success**：`Desktop regression` 与 `Windows release build` 两个 job 均 success；**CI 通过不等于原位更新/联网 NSIS 实机通过** |

> 本机 Rust 命令使用本地 `.cargo/config.toml` 的 offline vendor 镜像（临时目录），**未提交**；远端 CI/发布以公开 crates.io + 已提交 `Cargo.lock` 为准。正式签名/NSIS 构建与联网安装重启测试未在本轮执行。

**DSH 修复候选 SHA：`ef26aaae604e29c656b635d764ce8e823a0046a5`**（tree `8ee34e2768cf4c149592adf53b78a39a2d624991`；审查基线 `bb4735e06669fc2a15e523ad01aff1273b7d69cb`，原始实现候选 `eea4e75852abe350be727304d130d5e47de1913b`）。本地 Release EXE 已用该修复 SHA 作为 `LIBRAVION_BUILD_SHA` 重新构建验证；后续仅回填记录，不改变修复提交身份。

## 5. 明确未做/剩余配置步骤

1. **生产更新签名密钥与公钥**：按[运行规范 §3.1](../operations/TRACK-A-RELEASE-AND-UPDATES.md#31-tauri-更新包签名强制)由 Human 授权生成并配置 `TAURI_SIGNING_PRIVATE_KEY` Secret 与 `LIBRAVION_UPDATER_PUBKEY` 变量；未配置前工作流预检失败、应用内更新 fail-closed。不得用未签名更新替代。
2. **Windows Authenticode**：本分支未自动导入 PFX/signtool；公开 Stable 前必须按 Tauri Windows 代码签名文档配置并验证。本轮没有生产证书，不声称已做 Authenticode。
3. **真实签名 NSIS 与联网实机**：本轮没有触发 `track-a-release`（它只产 Draft）、没有生成生产密钥、没有真实发布、没有真实下载/安装/重启验收。需要 Human 授权后，触发 Draft 构建并手动检查；首次联网更新与回滚需在隔离用户配置上实机验收。
4. **GitHub 网络端到端**：更新检查真实 API 与签名清单路径未在本机做联网验收（本机 HTTPS 凭据限制）；模块/策略与官方插件接线已编译通过，CI 需要在签名环境验证真实 Draft/发布流程。
5. **首次从更早 Alpha 便携版迁移**：数据复制逻辑与测试已实现，但安装器不会自动寻找旧便携目录；需按规范 §7.1 由 Asuka/用户显式复制旧 `workspace-v1`（并在首次启动前完成）。迁移前备份原目录。

## 6. Asuka 集成交接

- 先读[Track A 统一构建、发布与更新通道操作规范](../operations/TRACK-A-RELEASE-AND-UPDATES.md)：版本命名、密钥与 GitHub 变量、Draft 发布步骤、通道语义、回滚/恢复流程、清理策略与发布后检查清单均在其中。
- 合入前核对：`Cargo.toml`、`tauri.conf.json` 与运行规范版本一致；`Cargo.lock` 只新增/更新本条链所需依赖；工作流仅手动触发且不发布；未带 `.cargo/`、`.tmp/`、真实签名密钥或未审查的第三方压缩包。
- 合入后如要发布：先由 Human 明确授权具体 `channel + version + notes + ref`，配置签名与认证；触发 `track-a-release`，检查 Draft 后由 Human 发布。发布后按规范 §9 在上一已发布版本实机验收。
- 历史 Issue/PR 的审查、验收与 `HANDOFF.md` 状态更新由 Asuka/独立复核按 DB-02 继续，不把本轮执行者记录冒充独立复核或人工验收。
- 本轮 DSH 修复只沿现有 Draft PR #28 / `dsh/track-a-continuous-delivery` 分支提交，修改范围限于更新器/启动恢复/持久任务探测/发布清单兼容字段/相关测试与规范；未另开任务、未修改 #27/#29、未推统一集成分支、未合并 `main`。修复提交为 `ef26aaae604e29c656b635d764ce8e823a0046a5`（tree `8ee34e2768cf4c149592adf53b78a39a2d624991`），供 Asuka 在独立复核后统一集成。

证据索引：[操作规范](../operations/TRACK-A-RELEASE-AND-UPDATES.md) · [本文件](#track-a--持续交付与原位更新实现交付记录) · [HANDOFF](../../HANDOFF.md)
