# Track A 统一构建、发布与更新通道操作规范

本文是 Asuka 的集成与发布交接。它定义 **Libravion Windows 安装版的版本命名、构建、GitHub Release 发布、Stable / Preview 通道与回滚**。所有会创建正式版本或公开更新的动作都必须先获得 Human 对具体版本和发布动作的授权。

## 1. 官方组件与边界

| 组件 | 固定选择 |
| --- | --- |
| 桌面宿主 | Tauri 2.13.1（Windows x64，WebView2） |
| 更新器 | 官方 `tauri-plugin-updater` **2.14.1**，`requireSignedVersion: true`，`windows.installMode: passive` |
| 安装包 | Tauri CLI 生成的 **NSIS** 当前用户安装包：`Libravion_<version>_x64-setup.exe` |
| 分发 | 本仓库 GitHub Releases（公共仓库、HTTPS，无额外更新服务器） |
| 构建 | `.github/workflows/track-a-release.yml`，仅 `workflow_dispatch` 手动触发 |
| 发布 | 工作流只创建/更新 **Draft Release**；必须由 Human 在 GitHub 页面检查并手动 Publish |

不引入第二套更新器、不引入服务器、不启用 `dangerousInsecureTransportProtocol`，也不启用 `allowDowngrades`。

## 2. 版本与通道命名

版本号在两处**必须完全一致**，均为不带 `v` 的 SemVer：

- `apps/desktop/src-tauri/Cargo.toml` → `[package].version`
- `apps/desktop/src-tauri/tauri.conf.json` → `version`

| 通道 | 允许版本 | 标签 | GitHub Release 标记 |
| --- | --- | --- | --- |
| Stable | `X.Y.Z`，无预发布后缀 | `vX.Y.Z` | 非 prerelease、非 draft |
| Preview | `X.Y.Z-preview.N`，N 为正整数、无前导零 | `vX.Y.Z-preview.N` | prerelease=true，发布前为 draft |

发布版本不得带 `+build` 元数据，不得用 `alpha`/`beta` 代替 Preview 通道规则，不得只改其中一处版本号。`release-check.mjs` 会拒绝不一致。

构建时 `LIBRAVION_BUILD_SHA` 写入 `src/updates.rs` 编译结果，界面“Commit SHA”显示该值。发布工作流固定传入 `${{ github.sha }}`。

## 3. 一次性签名配置（缺任何一项则不得发布）

### 3.1 Tauri 更新包签名（强制）

更新器永远验证下载安装包的 Minisign 签名，并且 2.14.1 同时校验签名受信注释中的版本与清单版本一致。未配置签名密钥时，工作流预检失败；应用内检查更新也会 fail-closed。

由 Human 授权后，在受控机器上生成一次生产密钥（示例，不在本仓库执行，不把私钥或口令写入仓库/Issue/日志）：

```powershell
cargo tauri signer generate -w $HOME\.tauri\libravion-updater.key
```

然后配置 GitHub：

- **Secret** `TAURI_SIGNING_PRIVATE_KEY`：私钥文件内容或 CI 可读的路径，只放 Actions Secrets。
- **Secret** `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`：私钥口令（如无口令可留空）。
- **Repository variable** `LIBRAVION_UPDATER_PUBKEY`：公钥内容，供构建时通过 `LIBRAVION_UPDATER_PUBKEY` 环境变量注入。不要提交到 `tauri.conf.json`。

密钥一旦用于发布就不能随意轮换，否则旧版本无法验证新版本。备份与授权另行管理。不要把秘密打印到日志。

### 3.2 Windows Authenticode 代码签名（公开发布前必做）

当前分支**没有**自动导入证书或调用 `signtool`。Tauri 更新签名与 Authenticode 是两件事：前者保证更新器拒绝被替换的安装包，后者减少 Windows SmartScreen 的未知发布者提示并证明 Windows 文件发布者。公开发布 Stable 前，Asuka 必须按 Tauri 的 Windows 代码签名文档完成证书/时间戳/signCommand 配置，并在 Draft 产物上验证 Authenticode 状态。不得在未向 Human 说明的情况下把本分支产物称为“已完成 Windows 代码签名”。

## 4. 发布前预检

```powershell
# 只核对仓库内版本/通道/配置（不检查 Secrets，不联网、不发布）
node apps/desktop/scripts/release-check.mjs --channel preview --version 0.2.0-preview.1 --local
```

工作流内运行同一脚本但不带 `--local`：必须存在 `TAURI_SIGNING_PRIVATE_KEY` 与 `LIBRAVION_UPDATER_PUBKEY`，且启用 `createUpdaterArtifacts`、NSIS、`requireSignedVersion` 和 `passive` 安装模式。

## 5. 手动构建与 Draft 发布流程

1. **先改版本并合并到统一基线**。在独立分支同时更新 Cargo 与 Tauri 配置的版本；运行测试，按仓库治理流程合并到统一集成分支。不要直接改 `main`。
2. **准备更新日志**。Markdown 文本写入工作流 `notes` 输入；它同时成为 Draft Release 正文与 `latest.json.notes`，应用更新卡片按纯文本显示（最长 12,000 字符）。不得包含凭据、私人路径或未公开数据。
3. **人工触发**仓库 Actions → `track-a-release` → Run workflow：
   - `channel`: `preview` 或 `stable`
   - `version`: 必须等于当前分支两个清单内的版本
   - `notes`: 本次更新日志
   - 选中的 ref 必须与审查过的候选 SHA 一致。
4. 工作流先跑 `preflight`。以下任一情况都会失败并停止，不产生安装包：
   - 版本与通道规则不符，或两处版本不一致；
   - 缺少更新签名 Secret、缺少更新公钥 variable；
   - `requireSignedVersion` / NSIS / updater artifacts 配置被关闭；
   - 相同标签已有**已发布** Release（历史发布不可覆盖）。
5. `build` 作业用 Tauri Action 构建 NSIS 安装包并创建 **Draft** Release（Preview 草稿同时标记 prerelease），产物：
   - `Libravion_<version>_x64-setup.exe`
   - `Libravion_<version>_x64-setup.exe.sig`
   - `latest.json`（包含 `version`、`channel`、`commit`、`schemaVersion`、`persistenceVersion`、`sha256`、`notes`、`pub_date`、`platforms.windows-x86_64.{url,signature}`）
   - `SHA256SUMS.txt`
6. **Human 在 GitHub 页面检查 Draft**：检查 SHA、版本、日志、签名文件与校验和；Preview 必须保持 prerelease；Stable 必须不勾选 prerelease。只有 Human 才能 Publish。**工作流不会执行 Publish，也不会改通道指针。**
7. 发布后，已安装旧版本用户在 Settings → 通用 → 软件更新 → 对应通道 → 检查更新 → 一键更新。不要把同一版本 Release 删除后重建；需要修复时提升版本号。

> 当前仓库没有已发布 Release，也没有生产签名密钥。`0.2.0-preview.1` 只是候选版本号，不是发布事实。

## 6. 应用如何选择通道与校验

应用每次手动“检查更新”：

1. 读取 GitHub Releases 列表（公共 API，仅 HTTPS，只取非 draft，至多 100 条）。
2. 按标签与 prerelease 标志选择所请求通道中最高的合法 SemVer，并要求该 Release 含 `latest.json` 资产。
3. 将清单 URL 限定为 `https://github.com/waynewayne893/Libravion/releases/download/<tag>/latest.json`，交给 Tauri 官方 Updater 拉取/解析。
4. 官方 Updater 比较版本并返回候选；应用再限制安装包 URL 只能位于本仓库同一 Release 的 `.exe`，校验清单通道、`version`、40 位 `commit`、64 位 `sha256`、`schemaVersion`、`persistenceVersion`（阻止目标版本声明不兼容当前 Preview/DSH/updater 持久格式的更新）。
5. 下载由官方 Updater 执行并验证 Minisign 签名与签名版本；下载后应用再独立复算 SHA-256，与清单匹配才可安装。
6. 通道切换只改变下次检查使用的通道并清除未安装候选；不自动降级。当前 Preview 版本高于 Stable 最新版本时提示暂停降级，等待或使用显式回滚。

## 7. 数据位置、更新闸门与失败恢复

### 7.1 数据目录

安装运行后，持久数据在 `%LOCALAPPDATA%\com.libravion.desktop\`：

```text
workspace-v1\workspace.sqlite3        项目、会话、用户配置及账本
workspace-v1\dsh-live\...              DSH 账本
workspace-v1\native-preview\...        DSH/AGY Preview 会话与快照
workspace-v1\dsh-native-chat.json
webview2-data\...                      WebView 配置（含主题偏好）
updater\settings.json                  通道选择
updater\state.json                     最后一次成功版本、上一可用版本、待完成操作、最近结果
updater\snapshots\<id>\                每次更新/回滚前的数据快照（保留）
updater\recovery\failed-start-<id>\    更新后启动失败时另存的失败库（保留）
updater\recovery\db-restore.json       进行中的数据库恢复证据（防重入、防空库误结算）
updater\recovery\db-restore.stage.sqlite3 已校验后待切换的恢复暂存副本
updater\recovery\history\              成功结算后的恢复证据归档（保留）
```

首次在该目录启动且目标没有数据库时，若 EXE 旁存在旧便携布局 `workspace-v1\workspace.sqlite3`，会把旧工作区与 `webview2-data\` **复制**到上述目录（跳过一次性 `runtime\`），旧目录原样保留，并写 `legacy-import-receipt.json`。目标目录已有文件但没有数据库时拒绝启动，不自动覆盖。不要同时运行旧便携版和新安装版。

从更早的便携 Alpha 一次性迁到 NSIS 安装版时，安装器不会替用户自动寻找旧目录：先退出旧版并备份，再把旧便携目录的 `workspace-v1`（可连同 `webview2-data`）复制到 `%LOCALAPPDATA%\com.libravion.desktop\` 后首次启动；或者把安装后的 EXE 临时放在旧便携目录旁首次启动，让它执行同一复制导入。不要覆盖已存在的新数据目录，也不要先让新版以空库启动后再复制（那样目标数据库已存在，不会自动导入）。迁移测试会核对 SQLite 中的项目/会话以及 `native-preview\preview.json`、`dsh-native-chat.json`、DSH 账本字节保持原样。

### 7.2 更新前任务检测与禁止静默中断

`updater_status` / 安装 / 回滚会读取 Codex registry 锁与事件轮次、Codex SQLite 中持久化的 `pending/unknown` 轮次、DSH Live 的活动邮箱/连接锁/初始化失败权及其持久账本中的未确认轮次、Native Preview 的连接中/活动邮箱/未决或 UNKNOWN 会话锁（加载自 `preview.json`）。重启后内存任务表为空也不会漏掉：任一处于“运行中/正在处理/退出未确认/未核对”即禁止开始。所有持久探测只读，不确认、不清理、不自动重发；用户仍可用原有“核对”入口手动只读核对，核对完成后才解除阻断。

更新在取闸门**之前**先探测任务；若有活动/持久未决任务，直接返回 `blocked_by_active_tasks` 而不取得更新锁。取得闸门后会再探测一次，且 `connect`、`send_text`、`reconcile`、`dsh_live_request`、`native_preview_request` 的非只读操作全部被拒绝，直到更新结束或出错释放；`cancel_turn` 与只读状态仍允许。下载完成、真正启动安装器前再次探测任务，并把闸门保持到安装器接管进程。因此不会先检测空闲、再被新任务插入并静默打断。界面在检测到任务或后端返回 `blocked_by_active_tasks` 时列出任务名并禁用按钮。

### 7.3 启动恢复与数据库迁移保护

- 启动前读取 `updater/state.json` 的 `pending` 标记。
- 真正下载并校验完成后，才在 `updater/snapshots` 做 SQLite 在线备份（`rusqlite` backup API + 完整性/外键检查）并复制 `workspace-v1` 其余持久文件，再写入 `pending`，之后才调用官方安装器。
- 如果安装器未替换成功，下一次仍运行 `fromVersion`：记录 `install_not_applied`，不改“上一可用版本”，数据未动。
- 如果运行到了 `toVersion` 且数据库正常打开：记录 `updated`，把 `fromVersion` 记为 `previousGoodVersion`。
- 启动顺序在 `Store::open` 之前先检查恢复证据与待更新数据库：有 `db-restore.json`、或缺库/非 SQLite 头时，先恢复再允许打开，避免 SQLite 把缺失库创建成空库并误结算为 `updated`。
- 恢复证据：`snapshot.json` 必须含匹配本次 pending 的 kind/from/to、`dbUserVersion`、`dbBytes`、`dbSha256`，源库 SHA-256、`integrity_check`、外键检查与 `user_version` 全部通过后才写入 `updater/recovery/db-restore.json` 标记；缺失/损坏/不匹配时明确报错，不切换数据库、不结算成功。
- 恢复先复制到 `updater/recovery/db-restore.stage.sqlite3`，再校验落盘字节数、SHA-256 与 SQLite 完整性/user_version；只有暂存副本校验通过才归档原库（含 `-wal/-shm/-journal`）并原子切换到正式路径。任何复制/校验/切换失败点都保留待恢复标记，下一次启动先重入恢复；原库与快照均保留（失败库归档在 `updater/recovery/failed-start-*`，恢复标记成功结算后归档到 `updater/recovery/history/`）。
- 恢复标记的 `stage` 为 `prepared` / `swapped`；重启时会识别“原库已归档但正式库未切换”或“正式库已切换但标记未更新”等中途状态。没有 `finalize_startup` 的可核验恢复证据（标记未完成、缺标记、缺库/坏库）时拒绝把新版本标成 `updated`。成功后记录 `startup_recovered` 并在界面提示；重试仍失败则启动报错、pending 保留，不会产生空库。
- 所有状态写入用同目录临时文件 + 替换；损坏的设置/状态文件被另存为 `*.corrupt-<unix>` 后回到安全默认值，不覆盖原损坏文件。

### 7.4 回滚

- 只允许回滚到 `previousGoodVersion`，必须存在已发布且带 `latest.json` 的对应版本 Release。
- 通过官方 Updater + 自定义版本比较器（只接受该精确版本）重新解析清单并强制签名/签名版本验证；不是关闭降级保护。
- **持久格式兼容门槛**：目标清单的 `schemaVersion` 必须 ≥ 当前数据库 `PRAGMA user_version`，且 `persistenceVersion` 必须 ≥ 当前构建的 `PERSISTENCE_FORMAT_VERSION`（聚合覆盖 `preview.json`、DSH 原生 chat JSON、DSH Live 账本/恢复记录、updater 状态/快照格式；任一不兼容变更都必须提升该常量）。不满足时在下载/修改前返回明确拒绝，不自动恢复旧库、不丢新数据。跨 schema/跨持久格式的自动回滚因此会被诚实阻止；需要提升目标版本兼容性或由 Human 走快照人工恢复。
- 回滚同样经过任务检测、更新闸门、下载签名/SHA 校验、更新前快照、`pending.kind=rollback` 和启动结算。成功后在启动界面记录 `rolled_back`；未生效记录 `rollback_not_applied`。
- 只有包含本机制的版本开始才记录 `previousGoodVersion`；首次从更早的 Alpha 手工升级没有自动回滚目标。

## 8. 历史版本归档与临时文件清理策略

- **历史版本**：每个版本使用独立 Release 标签，资产永久保留，不覆盖已发布资产，不删除历史 Release/Tag。修复问题必须递增版本。工作流在发现同标签已发布时直接失败。
- **更新前快照**：`updater/snapshots` 下的快照、`updater/recovery` 下的失败库与 `history` 恢复证据不自动删除；由 Human 在确认不再需要回滚/审计后手工归档或清理。只有成功结算后 `db-restore.json` 会移入 `history`，进行中的 `db-restore.stage.sqlite3` 在成功切换/清理时移除；任何失败/中断保留到下一次可重入恢复。
- **临时暂存**：只清理 `updater/tmp/staging-*` 中**全部内容最晚修改时间超过 24 小时**的目录（启动成功结算后执行）。正式更新/回滚流程开始前和启动后都会清理遗留失败暂存；不触碰 `snapshots`、`recovery`、数据库或用户文件。
- **安装包暂存**：官方 Updater 将下载内容保存在进程内存并校验后才交出安装器；已启动的 NSIS 临时安装器由 Tauri/Windows 管理。不保留本地下载缓存，不需要清理隐藏的“多版本 EXE”。CI 构建机的临时目录由 runner 回收；正式归档以已发布 Release 资产为准。
- `.github/workflows/alpha2-windows-release.yml` 的 14 天 Actions artifact 是开发 CI 产物，不是用户更新源，也不是历史版本归档。更新只读取已发布 Release 的 `latest.json`。

## 9. 发布后检查清单

- [ ] Draft 的 `latest.json` 中 `commit` 等于该次构建 SHA，`version/channel` 正确，`schemaVersion` 等于产物分支 `store.rs` 的 `WORKSPACE_SCHEMA_VERSION`。
- [ ] `SHA256SUMS.txt` 与下载的安装包/签名/清单实际 SHA-256 一致。
- [ ] `.sig` 非空，日志显示 Tauri 签名步骤成功；没有把私钥或口令输出到日志。
- [ ] Preview 页面保持 prerelease；Stable 页面非 prerelease；二者均为已发布状态后才可被客户端发现。
- [ ] 从上一已发布版本实机检查通道、更新日志、任务运行态拦截、更新、重启后会话/项目/设置/版本/SHA。
- [ ] 未执行正式发布前，不得将 Draft 资产链接写成公开下载入口，也不得写入“已发布/已签名 Windows 代码签名”等未证实状态。

## 10. 故障处置

| 现象 | 处理 |
| --- | --- |
| 预检报缺少 Secret/公钥 variable | 由 Human 配置对应 Secret / Repository variable 后重跑；不要临时关闭 `requireSignedVersion`。 |
| 检查更新提示签名公钥未配置 | 该构建不是签名发布构建；使用正式构建，不要手工往数据库写通道。 |
| 下载或安装报签名/版本不一致 | 不绕过；核对发布清单、签名文件与上传动作，作废该 Draft 并提升版本重建。 |
| 安装后提示 `install_not_applied` | 仍为旧版运行，数据未动。检查 Windows 安装器日志、权限与残留进程后重试或人工安装同版本签名安装包。 |
| 启动提示 `startup_recovered` | 新二进制已运行但数据库恢复为更新前快照；界面会提示。保留 `updater/recovery` 失败库与 `history` 证据，报告缺陷，不要删快照。 |
| 无法启动（窗口未创建） | 停止重复双击；备份整个 `%LOCALAPPDATA%\com.libravion.desktop`。查看 `updater/state.json`、`updater/recovery/db-restore.json`（以及 `failed-start-*`、`history`）。不要删除进行中的标记、失败库、快照或历史 Release；由维护者核对证据后再恢复/重试。 |
| 回滚被 schemaVersion / persistenceVersion 拒绝 | 属于预期的数据保护。只能使用能读当前数据库 schema 与 Preview/DSH/updater 持久格式的较新版本，或由 Human 批准后基于保留快照人工恢复。 |

## 11. 当前交付限制（Asuka 必读）

- 本分支没有创建正式 Release、没有生产签名密钥、没有执行真实更新下载/NSIS 安装/重启的联网实机验收；仅完成代码、离线单测、前后端构建与隔离逻辑测试。正式发布需 Human 授权并配置上述签名材料。
- 本地工作机的 Cargo 网络/TLS 受限，本轮 Rust 验证通过离线 vendored 源执行；CI 使用公开 crates.io。`Cargo.lock` 已固定新依赖。
- Authenticode 自动签名尚未接入；公开 Stable 前必须补齐并验证。
- 官方 Updater 的 `requireSignedVersion` 要求用当前 Tauri CLI 签署，不能把旧式无版本受信注释的 `.sig` 重新包装成新版本发布。
