# STAGE01-ACCEPTANCE-FIX-001 · Asuka F-01–F-05 缺陷修复与离线预览交付报告

状态：**`READY_FOR_ASUKA_REVERIFY`**（`AUTH-B3` **REJECTED**；`AUTH-B4-T1A` **`HOLD`**；未上传、未合并 `main`/Stage 02、未启动真实 Provider、未访问真实凭据）

- **固定输入**：`agy/wp-s01-int-01` @ `c2e4f74d6509aab2085a9c10991861afe8c1b0c7`（代码 `e6f0acedee4becab8ae4e573f5d1e56719990ba7`）
- **修复分支 / 固定代码 SHA**：`agy/stage01-acceptance-fix-001` @ **`d0dc473c75b3ab38700836b17b16a69198c82e88`**
- **复验对象**：仅提交 **Asuka** 执行增量独立复验（不安排 Grok Build 或 ZCode 重复审计）

## 1. F-01 – F-05 修复汇总

| 编号 | 缺陷主题 | 修复位置 | 验证结果 |
| --- | --- | --- | --- |
| **F-01** | 可信重启恢复契约 | [tier1a_ipc.rs](../../apps/desktop/src-tauri/src/tier1a_ipc.rs) | `f01_recovery_enforces_pin_config_boot_evidence_and_lock` **PASS**（强制 `flock`、账本完整性、真实 `kern.bootsessionuuid` 变更、历史+当前 `pin`/`config` SHA-256 及 `verified-pin.json` + `config.toml` 证据校验；异常保持隔离） |
| **F-02** | 更新/替换/回滚统一互锁 | [tier1a_ipc.rs](../../apps/desktop/src-tauri/src/tier1a_ipc.rs)、[updates.rs](../../apps/desktop/src-tauri/src/updates.rs)、[main.rs](../../apps/desktop/src-tauri/src/main.rs) | `f02_update_interlock_blocks...` **PASS** + `updates::tests::tier1a_interlock_blocks...` **PASS**（覆盖 `check_preflight`/`acquire_update_hold`/`rollback_candidate`/`create_snapshot`/`mark_pending`/`finalize_startup`、`collect_active_tasks`/`download_and_launch`；阻断 `STARTING`/`HELD`/`QUARANTINED`/`KNOWN_RESIDUAL`/未知状态/损坏/符号链接/锁争用） |
| **F-03** | 离线 UI 披露与正式授权隔离 + 摘要绑定 | [tier1a_disclosure_canonical.txt](../../apps/desktop/src-tauri/src/tier1a_disclosure_canonical.txt)、[tier1a_ipc.rs](../../apps/desktop/src-tauri/src/tier1a_ipc.rs)、[tier1aHostClient.ts](../../apps/desktop/src/tier1aHostClient.ts)、[Tier1aHostSurface.tsx](../../apps/desktop/src/Tier1aHostSurface.tsx) | 写入独立 `tier1a-ui-ack-v1/acknowledgement.json`（`0700`/`0600`、`offline_ui_acknowledgement_only`），正式 `tier1a-v1/lease.sqlite3` 字节零改动；TS↔Rust 内容摘要 `35571fa73ff9b2ffae7c2481e5e0f87ec6f6fd288607d46e97e98854af833724` 精确一致；内容/版本/身份/目录漂移即失效 |
| **F-04** | 项目异步状态竞态防护 | [Tier1aHostSurface.tsx](../../apps/desktop/src/Tier1aHostSurface.tsx)、[stage01-tier1a-integration.test.mjs](../../apps/desktop/test/stage01-tier1a-integration.test.mjs) | 统一 `mountedRef` + `epochRef` + `activeProjectRef` + `boundProjectId` 校验；延迟 `refresh`/`accept`/`recover`（成功及失败）、`P1→P2→P1` 快速切换与错配回执测试 **PASS** |
| **F-05** | Mac 专属平台门禁 | [tier1a_ipc.rs](../../apps/desktop/src-tauri/src/tier1a_ipc.rs) | `assert_macos_tier1a_platform` + 全实现 `#[cfg(target_os = "macos")]`；非 Mac 立即 fail-closed 不建账本，Windows 保护原样保留；测试 **PASS** |

## 2. 回归、隐私清理与安全门禁

完整日志见 [f01-f05-verification.txt](evidence/stage01-acceptance-fix-001/f01-f05-verification.txt)、[gates-and-regression.txt](evidence/stage01-acceptance-fix-001/gates-and-regression.txt)、[native-and-c1-verification.txt](evidence/stage01-acceptance-fix-001/native-and-c1-verification.txt)、[delivery-package-audit.txt](evidence/stage01-acceptance-fix-001/delivery-package-audit.txt)。

- **前端**：`typecheck` `exit 0`；`npm test` **`302/302 PASS`**；`build` `1749` 模块 `exit 0`；`stable-s01-ws03b-design-shell` `10/10 PASS`。
- **Rust**：定向 `58/58 PASS`；全量默认回归 **`569 passed; 0 failed; 3 ignored`**（96.57 s）；Debug `--cfg b4_tier1a_probe` `exit 0`；18 负向 CLI `exit 0`。
- **路径隐私清理（Release + `.app` + `.dmg`）**：经 `--remap-path-prefix` 构建并内嵌 `LIBRAVION_BUILD_SHA=d0dc473c75b3ab38700836b17b16a69198c82e88`，**`$HOME` 字面量 `627 → 0`**、用户名 **`0`**、`/Users/` 前缀 **`0`**。
- **G-2**：`0/52` 禁用标记违规（`nm` 432 行；Debug 正向对照命中 13 项）。
- **G-3a / G-3b / G-3c**：全部 `exit 101`。
- **G-4**：12/12 未变动冻结对象与 `5ca946c0` 精确一致；静态不变量全绿；`SHA256SUMS-PUBLIC.txt` `92/92 OK`；`b4-watchdog.py` pass `rc=0` / timeout `rc=124`。
- **DSH C1 `NSOpenPanel`（主线程程序化 `stopModalWithCode`）**：4/4 `PASS`。
- **冷启动 / 双实例**：孤立 `0700` 数据目录下 5s 存活、`RSS 99,104 KB`、0 子进程、0 stderr、主窗 `1512x879@0,33`、`SIGTERM rc=-15`；诚实记录 Stage 01 尚未接入单实例插件（第二实例在同数据目录下未崩溃，退出干净，已在 `RELEASE-NOTES.md` 提示）。

## 3. `DELIVERY-FORMAT-004` 本地离线预览包（暂未上传）

- `Libravion-0.2.0-preview.4-stage01-fix001-arm64.dmg`：`6,701,291 B` / SHA-256 `5bbabb8d70f49158c58a9aeedd508b218545f6e558accf47dc14348dd410f8af`
- `Libravion.app/Contents/MacOS/Libravion`（ad-hoc 签名，**未公证**）：`17,116,736 B` / SHA-256 `d15139d509e15775558ea01ff35d7cb5da7f077671ae578b410491ff49de8c9f`
- `SHA256SUMS.txt` 与 `RELEASE-NOTES.md` 已同目录生成并校验（等待 Asuka 复验与 Human 上传授权）。

## 4. 边界与剩余 `not measured`

- `AUTH-B3`: **REJECTED**；`AUTH-B4-T1A`: **`HOLD`**；未启动真实 Provider，未访问真实账本或凭据，未执行真实更新，未合并 `main`/Stage 02，未正式发布。
- `not measured`：真实 Provider / 模型请求 / OAuth / Keychain / 真实系统重启 / Windows 原生（DSH C2）；WKWebView 人工交互、明暗主题与窄窗目视及 `NSOpenPanel` 物理点击待 Human 预览体验确认。
