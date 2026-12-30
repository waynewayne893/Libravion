# Libravion macOS ARM64 构建与安装回执

**2026-12-27 UTC · #49 · attempt 2 · BLOCKED**

本机已安装构建 285，四个设置分区、弹层与首次使用的离线路径已通过本机自测。四个其他 Agent 的运行准入、真实授权与聊天、签名更新及分发公证仍有缺口。本轮执行者为 Kody，Asuka 独立复验和 Human 真实产品验收待进行。

## 固定来源

| 项目 | 记录 |
| --- | --- |
| 调度 | [实机反馈](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8111344403) · [接管记录](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8111393944) · [本次认领](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8113021370) |
| Windows 已发布基准 | [v0.2.0-preview.4](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0-preview.4) · `154531891f9315f202c07b4da9b678766adb4a6d`，范围见[逐项矩阵](WINDOWS-MACOS-FEATURE-PARITY.md) |
| 集成输入 | [#50 合入后](https://github.com/waynewayne893/Libravion/commit/efaf2e1cfc79b86dc90578401bba05f5823ff3c2) `efaf2e1cfc79b86dc90578401bba05f5823ff3c2`，tree `df8f8714aabac31949948941a7f386d9871e896b` |
| 实际编译源码 | [个人 Fork 的固定提交](https://github.com/kody1126/Libravion/commit/0e844a20d688ccc15554d9b51e0cad4a2e2c6375) `0e844a20d688ccc15554d9b51e0cad4a2e2c6375`，tree `ade71ba4c47339f69e97cad995712957071fe241` |
| 交付分支 | `kody1126:collab/macos-personal-delivery-001`。相对输入增加 1 个代码提交，23 个文件，+1101 / −152。GitHub compare 逐文件核对[清单](changes.tsv)。交接文档另行提交，不参与打包。 |
| 产品标识 | `com.libravion.desktop.personal` · 0.2.0-preview.4 · CFBundleShortVersionString 0.2.0 · CFBundleVersion 285 |
| 环境 | macOS 27.3.1（26C91），arm64，Apple clang 21.0.0，SDK 26.5，Apple Git 2.50.1，Node 24.18.0，npm 11.16.0，Python 3.9.6，Rust/Cargo 1.101.0 |

## 产物和信任链

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `Libravion-macOS-arm64.dmg` | 184101893 | `9a235834550ae66c6999d185f7ec1568237b8a9262d145d6224c3c6f2e6f9153` |
| `Libravion-Codex-0.179.0-arm64.pkg` | 175898793 | `40b3be8fc6856af6c636d97a39ace43fcb347af22d5551205156d69e34152fe9` |
| `Libravion.app/Contents/MacOS/Libravion` | 18377984 | `2be7e3106628d74d56045c2605fc9170b1488fef895db5b016bbb8b5142fcf64` |
| [Codex 官方 ARM64 归档](https://github.com/openai/codex/releases/tag/rust-v0.179.0) · asset 898221960 | 175895402 | `f5ddaf7d46079c0129c96a7f338aaa45720dc01ff0c27354c211e7beeecc9333` |

- [依赖准备脚本](https://github.com/kody1126/Libravion/blob/0e844a20d688ccc15554d9b51e0cad4a2e2c6375/apps/desktop/scripts/prepare-macos-codex.py) 检查归档、展开后的文件清单、ARM64、官方代码签名和叶证书。本轮直接复用上次确认的同一依赖。完整包清单摘要为 `1ed1b8653bf4d8e79bdc49d8596ae20e0c99a89fb62b70ed70c5240c99c34225`，CLI 为 `dff4bebb18d09865a49a8175b4872cbeebeef752e60cdce0d061fa94ad5ab7bf`，与 [固定策略](https://github.com/kody1126/Libravion/blob/0e844a20d688ccc15554d9b51e0cad4a2e2c6375/apps/desktop/src-tauri/src/native/chat/trust.rs) 一致。
- 前次本地无脚本 pkg 已经本人在系统安装器确认。本轮未重装。包收据为 `com.libravion.dependency.codex.b1` 0.179.0。构建时再次展开核对安装位置与脚本缺失。安装器外壳与应用均未经 Apple 公证，官方 CLI 的厂商签名仅覆盖相应载荷。
- 应用包含内嵌前端、Info.plist、原生可执行文件、icns 和签名资源。主程序只链接 17 个系统依赖，未链接开发目录动态库。检查源码 SHA 同时存在于 plist 和可执行文件。签名为本地 ad hoc，runtime 已开启。Gatekeeper 检查结果为 `assessments enabled`，没有调整系统安全策略。
- DMG 及依赖只提供在本地交付目录，不在 GitHub 发布。可用 [摘要文件](SHA256SUMS.txt) 独立核对。重新生成的磁盘映像与封装带构建元数据，复现时应记录新摘要，不能默认逐字节等同于本次产物。

## 验证结果

以下均为本机命令，详见[脱敏输出](checks.log)与 [DB-02](evidence.json)。未使用 GitHub CI。前端、Rust 全套和 Windows 交叉检查在提交前的候选工作树运行。提交后重新构建，并复跑前端、原生偏好保护、两项只读检查、隔离界面和实际安装路径。

| 命令或操作 | 退出码 | 结论与边界 |
| --- | ---: | --- |
| `npm run typecheck`、`npm run build`、`git diff --check` | 0 | 类型和生产前端构建通过。构建脚本在干净的固定源码上重新完成，Vite 转换 1772 个模块。 |
| `npm test` 和 desktop 配置测试 | 0 | 前端 410 通过，配置 3 通过。前端包括 8 项首次连接回归，使用模拟原生响应，未调用官方登录。固定源码复跑同结果，不重复累加。 |
| Rust 全套和 `mac_desktop::tests` | 0 | 全套 625 通过、0 失败、6 忽略，350.57 秒，36 条编译警告。固定源码的 3 项复跑通过，覆盖当前权限、包替换、隔离目录、偏好及启动否决。 |
| 本机检测与已有 Git 项目重开 | 0 | 从 6 项忽略中单独执行两项，各通过 1 次。临时数据库重开后目录身份和 HEAD 匹配。其余 4 项为 Windows DSH、一项真实 Codex 和两项联网 GitHub MCP，未执行。 |
| Windows `cargo check` | 0 | LLVM MinGW x86_64-pc-windows-gnullvm，23 条警告。没有 Windows 原生运行或安装器结果。 |
| `stage02-macos-smoke.py` | 0 | 3 个隔离进程使用同一组临时数据，验证选择、重启、搜索、草稿、中文组合态、改名、归档恢复、活动定位及 SQLite 完整性。每轮 7 个启动计数均为 0。 |
| `check-macos-account-panel.py` | 0 | 实机 Tauri 测试窗口 800×560、1024×720、1280×720 各一轮。验证四分区、五张 Agent 卡、底部状态层、账号菜单、选择器、搜索、收件箱、抽屉、滚动复位、Esc 与重新检查。未写入选择标记或创建 Provider 目录。 |
| `build-macos-release.py` | 0 | 干净源码，离线锁定依赖，正式 release 编译，83 条警告。创建并验证 HFS+ DMG。 |
| `verify-macos-dmg.py` | 0 | 只读挂载、查验 ARM64、源码、应用封印及依赖摘要，随后推出。系统提示 hdiutil 部分用法已弃用，未阻断检查。 |
| `check-macos-launch.swift` 的 scratch 模式 | 0 | 打包目录和实际 Applications 各启动和退出两次。每组检查同一临时数据库、schema 10、quick_check 正常，无 Provider 目录。 |
| 本机可逆安装及安装后复核 | 0 | 核验目标所有权、文件、旧包身份和空闲状态。只读锁定已有身份文件后原子交换，旧构建 282 完整留存。安装后可执行文件、元数据与签名一致。 |

### 验证边界与过程异常

- 预提交排查时，两个 JSX 括号错误各退出 2。旧菜单、设计令牌、合成账户夹具和迟到回执相关测试曾退出 1。修复后最终命令通过。早期隐藏窗口驱动两次超过 120 秒，增加分步进度标识和超时定位后连续通过，固定源码再次通过。未把超时轮次计作通过。前端测试仍有 react-test-renderer 弃用提示。
- 沙箱和系统原生清单采集命令均退出 0，但前者报告包校验拒绝。原生检测为 verified，原生界面夹具识别同一固定包，另以系统 codesign 与 SHA-256 验证。先前沙箱结果已保留。未移除校验或修改信任规则。
- 测试窗口使用实际 WebKit 和临时数据根，执行路径已插桩，若尝试启动 Provider 或登录将中止。原生确认后的连接、取消、连点、许可被撤销、过期回执、登录成功后主动重新连接与重新读取额度，均为组件及状态回归。没有进行真实 OAuth、Keychain 读写、线程创建或模型请求。前次获准的[单次握手证据](https://github.com/kody1126/Libravion/blob/9ece1bed07cbdfa4dc74e3cefe8189972a2472b5/docs/delivery/macos-personal/BUILD-RECEIPT.md)只描述当时的环境。
- 安装前后核对了每个包文件。已安装位置为 `/Applications/Libravion.app`，个人根为 `~/Library/Application Support/com.libravion.desktop.personal`。测试 Launcher 通过 LaunchServices 在独立临时目录设置 NO_PROVIDER。未对本人的数据库做启动、恢复或写入测试，未代替本人点击 Finder 图标。上次用户报告的成功启动仅适用于上次版本。
- DMG、原始安装记录和界面快照仅留在本机。个人清单、路径、账户和会话数据不进入公共证据。当前回执不声明主仓已合入本轮改动、独立复核已通过或产品已验收。

## 复验入口

从上方固定编译 SHA 的干净检出开始，使用普通用户、Apple 命令行工具、已缓存的锁定 npm 和 Cargo 依赖。以下用于工程复验。日常使用直接在「应用程序」打开。环境变量 `OUT` 为本地交付目录，`NEW_BUILD` 为仓库外尚不存在的构建路径，`QA` 为仓库外空白临时目录。使用当前本机已经核验的固定依赖，不重新安装。Windows 交叉检查另需对应 Rust 目标与 LLVM MinGW。

```sh
set -e
PIN=0e844a20d688ccc15554d9b51e0cad4a2e2c6375
PKG_SHA256=40b3be8fc6856af6c636d97a39ace43fcb347af22d5551205156d69e34152fe9
test "$(git rev-parse HEAD)" = "$PIN"
git rev-parse HEAD 'HEAD^{tree}'
git diff --check efaf2e1cfc79b86dc90578401bba05f5823ff3c2.."$PIN"
(cd "$OUT" && /usr/bin/shasum -a 256 -c SHA256SUMS.txt)
python3 apps/desktop/scripts/build-macos-release.py "$NEW_BUILD" "$OUT/Libravion-Codex-0.179.0-arm64.pkg" "$PKG_SHA256"
npm test
(cd apps/desktop && node --test src-tauri/tests/desktop.test.mjs)
(cd apps/desktop/src-tauri && cargo test --offline --locked --bin Libravion -- --test-threads=1)
(cd apps/desktop/src-tauri && cargo test --locked --offline --bin Libravion mac_desktop::tests -- --test-threads=1)
(cd apps/desktop/src-tauri && cargo check --offline --locked --bin Libravion --target x86_64-pc-windows-gnullvm)
(cd apps/desktop && python3 scripts/stage02-macos-smoke.py)
(cd apps/desktop && python3 scripts/check-macos-account-panel.py)
```

构建脚本实际调用 `npm ci --offline --ignore-scripts --no-audit --no-fund`、`npm run typecheck`、`npm run build` 与 `cargo build --locked --offline --release --bin Libravion`。复验已交付的原始映像时使用下方摘要。新生成的映像应另记摘要。启动检查只在应用空闲时执行，不会替换现有应用。

```sh
python3 apps/desktop/scripts/verify-macos-dmg.py "$OUT/Libravion-macOS-arm64.dmg" \
  "$PIN" \
  9a235834550ae66c6999d185f7ec1568237b8a9262d145d6224c3c6f2e6f9153 \
  2be7e3106628d74d56045c2605fc9170b1488fef895db5b016bbb8b5142fcf64 \
  "$PKG_SHA256"
/usr/bin/codesign --verify --deep --strict /Applications/Libravion.app
/usr/bin/plutil -extract LibravionSourceCommit raw /Applications/Libravion.app/Contents/Info.plist
/usr/bin/shasum -a 256 /Applications/Libravion.app/Contents/MacOS/Libravion
/usr/sbin/spctl --status
/usr/bin/swiftc -module-cache-path "$QA/swift-cache" apps/desktop/scripts/check-macos-launch.swift -o "$QA/check-macos-launch"
"$QA/check-macos-launch" /Applications/Libravion.app "$PIN" scratch
```

两条只读 Rust 检查需本人准许本机元数据检查。项目测试的 `LIBRAVION_VERIFY_PROJECT` 和 `LIBRAVION_VERIFY_HEAD` 取本人选定的直接 Git 仓库路径和已核准 HEAD。在 `apps/desktop/src-tauri` 运行。清单公开复验时保留测试默认输出捕获，原始本机信息不得外传。静态签名校验不运行 Codex。

```sh
cargo test --offline --locked --bin Libravion mac_environment::tests::mac_local_inventory_read_only -- --ignored --exact --test-threads=1
cargo test --offline --locked --bin Libravion project_folder::tests::macos_explicit_local_git_project_reopens_in_scratch_workspace -- --ignored --exact --nocapture --test-threads=1
CLI="/Library/Application Support/Libravion/providers/codex/0.179.0/bin/codex"
/usr/bin/codesign --verify --strict "$CLI"
/usr/bin/shasum -a 256 "$CLI"
```

[使用步骤](RELEASE-NOTES.md) · [已知限制](KNOWN-LIMITATIONS.md) · [文件清单](changes.tsv)
