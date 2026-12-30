# 构建与安装回执 · Libravion macOS ARM64

[Issue #49](https://github.com/waynewayne893/Libravion/issues/49) · [认领及授权范围](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8099938454) · 2026-12-26 UTC（本机 12 月 27 日） · Kody · 第 1 次执行

**完整目标为 BLOCKED。** release、安装和下列本地检查成功。多 Agent 等效接入与签名更新仍有实质差距。Asuka 对本候选的独立复核和 Human 验收均待进行。[历史复核](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8097866193) 仅针对输入版本的源码及合成回归。

## 固定来源

| 项目 | 值 |
| --- | --- |
| Windows 发布对照 | [v0.2.0-preview.4](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0-preview.4) · `154531891f9315f202c07b4da9b678766adb4a6d` |
| 输入分支 | `waynewayne893:integration/personal-mvp-s01-s02` · `b33f7540ec3ff43b2e1acf175319c10b58fbd375` |
| 输入树 | `f7aba226a6b4ecd6e590c445684cf01895d260ff` |
| 个人 Fork 分支 | [collab/macos-personal-delivery-001](https://github.com/kody1126/Libravion/tree/collab/macos-personal-delivery-001) |
| **构建源码** | [`5aad609520b8f08adbe77d71a8f864b40ffe62be`](https://github.com/kody1126/Libravion/commit/5aad609520b8f08adbe77d71a8f864b40ffe62be) |
| 构建树 | `b295a8c69926e48a7116211c123f85d26cd16415` |
| 相对输入 | 4 个提交、46 个文件、增加 2683 行、删除 119 行。[文件清单](changes.tsv) 与 GitHub compare 逐项核对名称、操作和行数一致。文档交接提交在此后，不参与编译。 |
| 产品标识 | `com.libravion.desktop.personal` · 0.2.0-preview.4 · CFBundleVersion 282 |
| 环境 | macOS 27.3.1（26C91），arm64，Apple clang 21.0.0，SDK 26.5，Apple Git 2.50.1，Node 24.18.0，npm 11.16.0，Python 3.9.6，Rust/Cargo 1.101.0 |

## 产物和信任链

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `Libravion-macOS-arm64.dmg` | 184079852 | `f9598a414d981321b02fca7fbccdc896707f64c96781d5b50c60b89c5b68c766` |
| `Libravion-Codex-0.179.0-arm64.pkg` | 175898793 | `40b3be8fc6856af6c636d97a39ace43fcb347af22d5551205156d69e34152fe9` |
| `Libravion.app/Contents/MacOS/Libravion` | 18312224 | `1c910dc3cd786927dc649ff04295638d02de09ab3c8eb5947943a0857ac93507` |
| [Codex 官方 ARM64 归档](https://github.com/openai/codex/releases/tag/rust-v0.179.0) · asset 898221960 | 175895402 | `f5ddaf7d46079c0129c96a7f338aaa45720dc01ff0c27354c211e7beeecc9333` |

- [依赖准备脚本](https://github.com/kody1126/Libravion/blob/5aad609520b8f08adbe77d71a8f864b40ffe62be/apps/desktop/scripts/prepare-macos-codex.py) 检查归档、展开后的文件清单、ARM64、官方代码签名和叶证书。最初不完整的下载未采用。完整包清单摘要为 `1ed1b8653bf4d8e79bdc49d8596ae20e0c99a89fb62b70ed70c5240c99c34225`，CLI 为 `dff4bebb18d09865a49a8175b4872cbeebeef752e60cdce0d061fa94ad5ab7bf`，与 [固定策略](https://github.com/kody1126/Libravion/blob/5aad609520b8f08adbe77d71a8f864b40ffe62be/apps/desktop/src-tauri/src/native/chat/trust.rs) 一致。
- 本地无脚本 pkg 经本人在系统安装器确认。包收据为 `com.libravion.dependency.codex.b1` 0.179.0。构建时再次展开核对安装位置与脚本缺失。安装器外壳与应用均未经 Apple 公证，官方 CLI 的厂商签名仅覆盖相应载荷。
- 应用包含内嵌前端、Info.plist、原生可执行文件、icns 和签名资源。主程序只链接 17 个系统依赖，未链接开发目录动态库。检查源码 SHA 同时存在于 plist 和可执行文件。签名为本地 ad hoc，runtime 已开启。Gatekeeper 检查结果为 `assessments enabled`，没有调整系统安全策略。
- DMG 及依赖只提供在本地交付目录，不在 GitHub 发布。可用 [摘要文件](SHA256SUMS.txt) 独立核对。重新生成的磁盘映像与封装带构建元数据，复现时应记录新摘要，不能默认逐字节等同于本次产物。

## 实际验证

所有结果来自本机。[脱敏原始输出节选](checks.log) 按执行标识列出，[结构化证据](evidence.json) 分开记录工程执行、独立复核和人工验收。未将本地命令登记为 GitHub Actions。

| 执行项 | 退出码 | 核验结果 |
| --- | ---: | --- |
| `git merge-base --is-ancestor 15453189 b33f7540`，`git diff --check b33f7540..5aad609520` | 0 | 版本祖先关系有效，补丁无空白错误。 |
| 构建前依赖签名 | 1 → 0 | 沙箱内 codesign 无法通过官方载荷签名检查，首次构建中止。保留校验要求和固定摘要，在 Mac 本机新目录重跑通过。 |
| `npm ci --offline --ignore-scripts --no-audit --no-fund`，`npm run typecheck`，`npm run build` | 0 | 清洁工作树，锁定依赖，1771 个模块。 |
| `cargo build --locked --offline --release --bin Libravion` | 0 | optimized、arm64，83 条编译警告。 |
| `npm test` | 0 | 402 通过，0 失败，0 跳过。涵盖重命名、选择竞态、输入法、流式与回执组件。 |
| `node --test src-tauri/tests/desktop.test.mjs` | 0 | 3 通过，生产前端、权限及图标配置。 |
| `cargo test --offline --locked --bin Libravion -- --test-threads=1` | 0 | 624 通过，0 失败，6 忽略，354.18 秒，36 条编译警告。嵌套进程结果不重复计数。 |
| `cargo test --offline --locked --bin Libravion -- session_lifecycle::tests --test-threads=1` | 0 | 开发时专项 6 通过。含中文改名、同名对象、旧请求、锁定记录、移回原项目、事务与重启。最终全量已覆盖。 |
| `node --test test/stage02-project-session-tree.test.mjs` | 0 | 开发时专项 21 通过，最终前端全量已覆盖。 |
| 安装清单与本地 Git 项目两项显式测试 | 0 | 最终源码各 1 通过。临时库绑定并重开，核对真实项目 HEAD、卷与目录身份，未写入正式项目。 |
| `cargo check --offline --locked --bin Libravion --target x86_64-pc-windows-gnullvm` | 0 | LLVM MinGW 交叉检查，23 条编译警告。未在 Windows 原生执行。 |
| `python3 scripts/stage02-macos-smoke.py` | 0 | Tauri 隐藏测试副本、真实 dist、合成 SQLite 和 NO_PROVIDER。三次启动均核验 7 个启动计数为零。归档、恢复、中文改名、IME、防串会话、主题、宽窄布局、重开选择、完整性和外键通过。 |
| `python3 scripts/check-macos-account-panel.py` | 0 | 新 HOME、空白工作区、显式否决连接，临时测试副本在任何启动尝试时中止。检查五卡片、固定包识别、启用提示、控件禁用和刷新。7 个计数全零。 |
| `codesign --verify --strict --deep`，`hdiutil verify`，`shasum -a 256 -c SHA256SUMS.txt` | 0 | bundle、磁盘映像及交付目录两项文件一致。只读挂载后退出。hdiutil 对 attach 和 detach 给出弃用提示。 |
| 远端推送与回读 | 0 | 仅授权 Fork 分支。代码固定 SHA、文件集合和上游分支已复核，无合并或公开发布。 |

## 真实进程、模拟与安装的界限

1. 唯一获准的 Codex 原生只读探针在首个增量提交前的工作树运行，源码留存点为 [`9135729a9655`](https://github.com/kody1126/Libravion/commit/9135729a965540304316e5995cc30b3626acb5d0)。它没有在 5aad609520 上重复运行。当时在全新隔离目录使用固定 0.179.0，独立 cwd 和配置审计通过、未登录、目录返回 12 个模型。没有创建线程或发送消息。关闭返回 `pgrpState=EMPTY_OBSERVED`、`treeConfirmed=false`、`residuals=unknown`。
2. 常规 Rust 套件的 6 项忽略是 Windows 实际 DSH 安装探针、2 项真实 GitHub MCP、安装清单、真实 Codex 探针、本地项目重开。仅安装清单和本地项目两项另以**最终源码**显式执行。Codex 复用上述一次记录。没有执行 Windows 安装探针和两项实网 MCP。
3. 首次安装 `e8400f9c8143` 使用目标不存在保护。从 /Applications 启动两次并正常退出，首次新建个人数据根，权限 0700，标识和数据库文件身份稳定，schema 10，quick_check 正常，没有 providers 目录。
4. 新增会话入口后，使用 `5aad609520` 的新 DMG 只读核验封装。确认前版仍是本任务刚安装的同一应用、未运行、工作区使用锁空闲且旧包和新包内容符合各自固定摘要，使用同卷原子交换保留前版。未打开正式数据库。核对全部 4 个文件和签名。该操作仅用于本次受控安装，并非自动升级测试。
5. 最终 release 先在暂存位置，再从 **/Applications/Libravion.app** 分别通过 NSWorkspace / LaunchServices 启动 2 次。均在全新临时数据根中运行，第二次复用第一次临时根，NO_PROVIDER 生效，记录 `normal_exit=true`、`stable_database=true`、`schema=10`、`quick_check=ok`。未再次接管正式数据，未替本人完成点击、授权或在线对话。

## 复验入口

下面省略本机绝对路径。使用独立检出、已准备好的锁定 npm/Cargo 缓存、普通用户与隔离构建目录。路径变量指向仓库外的本地证据目录、已核对的官方归档及交付物。构建目录须为新路径。无需用这些命令日常启动应用。

```sh
git rev-parse HEAD HEAD^{tree}
git diff --check b33f7540ec3ff43b2e1acf175319c10b58fbd375..5aad609520b8f08adbe77d71a8f864b40ffe62be
python3 apps/desktop/scripts/prepare-macos-codex.py "$ARCHIVE" "$PKG"
python3 apps/desktop/scripts/build-macos-release.py "$NEW_BUILD" "$PKG" "$PKG_SHA256"
npm test
(cd apps/desktop && node --test src-tauri/tests/desktop.test.mjs)
(cd apps/desktop && python3 scripts/stage02-macos-smoke.py)
python3 apps/desktop/scripts/check-macos-account-panel.py
(cd apps/desktop/src-tauri && cargo test --offline --locked --bin Libravion -- --test-threads=1)
(cd apps/desktop/src-tauri && cargo check --offline --locked --bin Libravion --target x86_64-pc-windows-gnullvm)
```

检查已交付文件时，`OUT` 为本地交付目录，`QA` 为可写临时复验目录。仅在应用未运行时做下列 scratch 验证。不会请求安装或接管已有用户目录。

```sh
(cd "$OUT" && shasum -a 256 -c SHA256SUMS.txt)
python3 apps/desktop/scripts/verify-macos-dmg.py "$OUT/Libravion-macOS-arm64.dmg" \
  5aad609520b8f08adbe77d71a8f864b40ffe62be \
  f9598a414d981321b02fca7fbccdc896707f64c96781d5b50c60b89c5b68c766 \
  1c910dc3cd786927dc649ff04295638d02de09ab3c8eb5947943a0857ac93507 \
  40b3be8fc6856af6c636d97a39ace43fcb347af22d5551205156d69e34152fe9
/usr/bin/xcrun swiftc -target arm64-apple-macos13.0 -module-cache-path "$QA/swift-cache" \
  apps/desktop/scripts/check-macos-launch.swift -o "$QA/check-macos-launch"
"$QA/check-macos-launch" /Applications/Libravion.app 5aad609520b8f08adbe77d71a8f864b40ffe62be scratch
```

另行执行的两条只读检查在 `apps/desktop/src-tauri` 运行。第二条只使用预先选定的受信本地仓库，设置 `LIBRAVION_VERIFY_PROJECT` 与 `LIBRAVION_VERIFY_HEAD` 为其绝对路径及核实的 HEAD。安装清单测试不打印私人清单。

```sh
cargo test --offline --locked --bin Libravion -- --exact mac_environment::tests::mac_local_inventory_read_only --ignored --test-threads=1
cargo test --offline --locked --bin Libravion -- --exact project_folder::tests::macos_explicit_local_git_project_reopens_in_scratch_workspace --ignored --test-threads=1 --nocapture
```

历史单次探针命令为 `cargo test --offline --locked --bin Libravion -- --exact native::tests::mac_live_b1_official_0179_strict_chat_probe --ignored --test-threads=1 --nocapture`。只作执行记录，未授予复用真实进程、账户或模型的权限。

[使用说明](RELEASE-NOTES.md) · [功能矩阵](WINDOWS-MACOS-FEATURE-PARITY.md) · [限制与人工操作](KNOWN-LIMITATIONS.md)
