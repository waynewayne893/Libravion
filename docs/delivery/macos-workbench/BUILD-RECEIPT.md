# macOS 个人工作台 · Build 288 核验回执

**完整产品 BLOCKED**　[任务 #49](https://github.com/waynewayne893/Libravion/issues/49) · [第 3 次认领](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8114567987) · [上轮独立审核](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8114375599) · 2026-12-27 UTC

已交付本地可用的项目、历史与上下文工作台。实际授权、额度、对话、工程任务和第二个真实 Agent 的接续未验。本轮为离线执行，独立复核及人工验收待定。所有测试在目标 Mac 上执行，没有 GitHub CI 成绩。

[28 项体验](MACOS-28-REVIEW.md) · [37 项跨平台](WINDOWS-MACOS-FEATURE-PARITY.md) · [六个 Agent 与额度](AGENTS-AND-QUOTA.md) · [使用说明](RELEASE-NOTES.md) · [待验事项](KNOWN-LIMITATIONS.md) · [变更清单](changes.tsv) · [检查节选](checks.log) · [结构化证据](evidence.json)

## 固定对象

| 对象 | 身份 |
| --- | --- |
| 主仓集成输入 | [`efaf2e1cfc79b86dc90578401bba05f5823ff3c2`](https://github.com/waynewayne893/Libravion/commit/efaf2e1cfc79b86dc90578401bba05f5823ff3c2) |
| Build 285 源码 | `0e844a20d688ccc15554d9b51e0cad4a2e2c6375` |
| 本次直接输入 | [`fb2e2cd2563d39fdaa26692adbf4ef0553791c2a`](https://github.com/kody1126/Libravion/commit/fb2e2cd2563d39fdaa26692adbf4ef0553791c2a)，前一版文档提交 |
| 产品实现 | [`8db8b3ca061e7f8ead2f36d3ab21e09e2c0bc78a`](https://github.com/kody1126/Libravion/commit/8db8b3ca061e7f8ead2f36d3ab21e09e2c0bc78a) |
| 编译及测试源码 | [`b536fcddececc6b2851413a70b8c8aeaad7766b1`](https://github.com/kody1126/Libravion/commit/b536fcddececc6b2851413a70b8c8aeaad7766b1)，增加隔离路径核验及真实旧包迁移测试 |
| 源码树 | `35166d6b224314a5a2ddd0b6a499af97482597fd` |
| 交付分支 | `kody1126/Libravion:collab/macos-personal-delivery-001`，仅快进，未合入主仓 |
| 验证环境 | macOS 27.3.1，Apple Silicon，Apple clang 21，Node 24.18.0，npm 11.16.0，rustc / Cargo 1.101.0 |
| 应用 | `com.libravion.desktop.personal` · 0.2.0-preview.4 · CFBundleVersion 288 |

从独立工作树提交，固定输入至编译提交共 2 个提交，新增 31、修改 60 个文件，全在 `apps/desktop/`。本地与远端均为 +10620 / −766。快进推送后在空裸仓库重新拉取，提交、父链、树、逐文件统计、`git diff --check` 和 `git fsck --strict` 通过。GitHub compare 也逐文件一致。后续证据提交不属于应用编译输入。

## 本机产物

目标 Mac 的会话工作区相对目录为 `outputs/Libravion-macOS-Workbench/`，应用为 `/Applications/Libravion.app`。二进制和窗口快照只保留在目标机，未发布。交付目录包含核对表、说明与本地预览。没有取得目标机原件的复核者应单列源码复现，不能据此认定核验过原 DMG。

| 对象 | 字节 | SHA-256 |
| --- | ---: | --- |
| `Libravion-macOS-arm64.dmg` | 184393781 | `c8264bced50ad4d5be25f15e2383f4c920c433510ad03a2e773166af6bc5ce42` |
| `Libravion-Codex-0.179.0-arm64.pkg` | 175898793 | `40b3be8fc6856af6c636d97a39ace43fcb347af22d5551205156d69e34152fe9` |
| `Libravion.app/Contents/MacOS/Libravion` | 19072336 | `26b313c32118256b754fcec951d0f6b1e5ac0e9abc63ae15c53d4a59b520eb9f` |
| 已安装 Codex 0.179.0 的官方可执行文件 | 静态核对 | `dff4bebb18d09865a49a8175b4872cbeebeef752e60cdce0d061fa94ad5ab7bf` |

- 复用[上次固定的包](https://github.com/kody1126/Libravion/blob/fb2e2cd2563d39fdaa26692adbf4ef0553791c2a/docs/delivery/macos-personal-002/BUILD-RECEIPT.md)。[上游发行](https://github.com/openai/codex/releases/tag/rust-v0.179.0)归档与资产身份沿用旧回执，本轮不下载。重新展开 pkg，核验安装位置、无安装脚本、版本、ARM64、清单 `1ed1b8653bf4d8e79bdc49d8596ae20e0c99a89fb62b70ed70c5240c99c34225`、签名和叶证书。系统 codesign 静态核对已安装 CLI 的 TeamIdentifier 为 `2DC432GLL2`，未执行 CLI。
- 供应商签名只覆盖其自身文件。应用为本机 ad hoc 签名，安装器外壳未公证。只读挂载核验源码、封装、依赖后卸载。全程保留 Gatekeeper。未使用安装器、未清除隔离属性、未设置系统例外。
- 确认应用空闲、旧包身份及每个文件、目标卷、归属、标识锁和待装副本后，本机使用同卷原子交换。保留原版于 `work/mac-complete-checks/retained-0e844a20d6/Libravion.app`。独立复查新旧各四个文件、签名和可执行摘要一致。没有打开正式数据库。旧应用的存在不代表可降级已迁移的库。

## 执行与结果

下表各合格命令退出码均为 **0**。完整原始日志保存在目标机 `work/mac-complete-checks/logs/`，通常为 `<名称>-b536fcddec.log` 和相应 `.log.exit`。屏幕采样使用 `screen-D800.log` 与 `screen-D1280.log`。公开 [checks.log](checks.log) 为脱敏节选，含每一份原始日志的 SHA-256。

| 检查 | 执行结果 |
| --- | --- |
| source-check、manifest-reviewed | 工作树干净、祖先与差异、文件范围和选定新模块格式检查通过。未提交本机路径、真实凭据或制品 |
| release | `npm ci --offline --ignore-scripts --no-audit --no-fund`、`npm run typecheck`、`npm run build`、`cargo build --locked --offline --release --bin Libravion` 逐一通过。1787 个前端模块，17 项系统动态链接 |
| web、desktop | `npm test` 472/472，桌面配置 3/3 |
| rust | 串行全量 660 通过，0 失败，6 默认忽略。含上下文单次授权、异常退出、备份失败、过期账号、未知状态与无子进程 PTY |
| folder、inventory、codex-static-os | 另行执行其中两个离线环境用例，各 1/1。真实临时 Git 项目重开且元数据未改，六个独立检测槽，固定包核验通过。没有叠加到 660 |
| win-check | Windows x64 GNU LLVM 交叉检查通过。未在 Windows 上运行、链接或构建安装器 |
| smoke | 隔离 Tauri 三轮，历史与会话操作、合成中文选字、窄屏活动、主题、摘录/摘要、版本留存和新会话清空交接选择，零 Provider 启动 |
| settings | 主窗口 800 × 560、1024 × 720、1280 × 720 逐一重建。设置窗口两档，越权 IPC 拒绝、主题同步、四个分区、六个账户和额度面板、资源、弹层与中文项目通过。无授权、无消息 |
| screen-D800、screen-D1280 | 单独的隔离 WebKit 快照夹具，两个尺寸各 29 张，所选控件各 25 次布局测量无横向溢出告警。仅证明测试宿主的内容区。未截取系统桌面 |
| swift-compile、fixture-guard | 启动验证器编译通过。另用独立临时文件验证无身份、非迁移、硬链接、相邻文件、已替换文件和软链接均拒绝写入 |
| verify-dmg、scratch、migration、upgrade-285 | 映像校验、只读加载与卸载通过。构建包空库两次启动、合成 v10 路径三次启动、原 Build 285 → 新包三次启动均通过 |
| pre-install、exchange、seal-check | 安装前确认空闲，完成可逆替换与新旧逐文件比对。外部交付目录 `shasum -a 256 -c SHA256SUMS.txt` 通过 |
| installed、installed-upgrade | 最终 Applications 路径空库两次正常启停。另由保留的旧包创建 v10，安装位置的新版升级并再打开。均使用 LaunchServices、全新临时根及 NO_PROVIDER |

默认忽略后仍未执行的四项是 Windows DSH 安装探测、两个在线 MCP 检查，以及真实 Codex 探针。编译存在警告，Release 82 条、Rust 测试目标 36 条、Windows 检查 23 条。系统 hdiutil 给出命令弃用提示，实际校验、只读挂载与卸载成功。

## 升级与恢复具体判据

先用旧程序创建空的隔离 v10 工作区，退出后只在该临时库中加入合成项目、汉字标题、已完成问答、待决请求、归档记录、当前选择与工程记录。新版启动后验证只出现一份完整 v10 备份，备份中的请求仍为 pending，新库为 unknown。数据库及标识文件未被替换，完整性及外键检查通过。加入两版项目记录和一个合成公开客户端标识，再次重开后版本、轮次、记录及原备份一致，无持久审批。另测无旧包时从空白测试库还原的合成 v10 场景，以及 Rust 事务中断和恢复失败路径。

## 过程中保留的异常

- Build 287 首次迁移验证遇到 Foundation 将 `/private/tmp` 简写为 `/tmp`，测试器在写入种子前拒绝。改用 物理路径、文件编号、所有者、单链接与目录权限联合核对。修订后生成 Build 288，重新构建及回归。Build 287 未装入 Applications。
- 受限测试上下文曾拒绝 CLI 的静态签名检查。在系统签名服务可用的上下文复核同一个文件，固定摘要及签名通过，未放宽应用内的拒绝规则。
- 本地变更扫描命中拒绝测试的一行密钥头字符串，已逐行核实只有测试标记。首次末端复查命令的脚本换行错误导致解析退出，修正后 seal-check 调用成功。失败日志与通过日志分开保留。

## 独立复验命令

在 Apple Silicon 上检出固定编译提交。使用普通用户、专用空 HOME、已缓存的锁定依赖、可用的系统签名服务与 Apple 命令行工具。测试夹具需要本机回环服务和 GUI 会话。设置 `OUT` 为既有绝对交付路径，`QA` 为仓库外新建的绝对测试目录，`OLD_APP` 为保留的 Build 285。先指定独立 npm、Cargo 缓存与 Rust 工具链位置。仅在没有运行中 Libravion 实例时使用启动验证器。

```sh
set -eu
PIN=b536fcddececc6b2851413a70b8c8aeaad7766b1
test "$(git rev-parse HEAD)" = "$PIN"
test -z "$(git status --porcelain)"
test "$(git rev-parse 'HEAD^{tree}')" = 35166d6b224314a5a2ddd0b6a499af97482597fd
git diff --check fb2e2cd2563d39fdaa26692adbf4ef0553791c2a.."$PIN"
git merge-base --is-ancestor efaf2e1cfc79b86dc90578401bba05f5823ff3c2 "$PIN"
export LIBRAVION_BUILD_SHA="$PIN" CARGO_NET_OFFLINE=true npm_config_offline=true
unset LIBRAVION_GOOGLE_CLIENT_ID LIBRAVION_GOOGLE_CLIENT_SECRET LIBRAVION_UPDATER_PUBKEY
(cd "$OUT" && shasum -a 256 -c SHA256SUMS.txt)
python3 apps/desktop/scripts/build-macos-release.py "$QA/new-build" "$OUT/Libravion-Codex-0.179.0-arm64.pkg" 40b3be8fc6856af6c636d97a39ace43fcb347af22d5551205156d69e34152fe9
npm test
(cd apps/desktop && node --test src-tauri/tests/desktop.test.mjs)
(cd apps/desktop/src-tauri && cargo test --offline --locked --bin Libravion -- --test-threads=1)
(cd apps/desktop/src-tauri && cargo test --offline --locked --bin Libravion mac_environment::tests::mac_local_inventory_read_only -- --ignored --exact --nocapture --test-threads=1)
(cd apps/desktop && python3 scripts/stage02-macos-smoke.py)
(cd apps/desktop && python3 scripts/check-macos-account-panel.py)
python3 apps/desktop/scripts/verify-macos-dmg.py "$OUT/Libravion-macOS-arm64.dmg" "$PIN" c8264bced50ad4d5be25f15e2383f4c920c433510ad03a2e773166af6bc5ce42 26b313c32118256b754fcec951d0f6b1e5ac0e9abc63ae15c53d4a59b520eb9f 40b3be8fc6856af6c636d97a39ace43fcb347af22d5551205156d69e34152fe9
/usr/bin/swiftc -module-cache-path "$QA/swift-cache" apps/desktop/scripts/check-macos-launch.swift -o "$QA/check-macos-launch"
"$QA/check-macos-launch" /Applications/Libravion.app "$PIN" scratch
"$QA/check-macos-launch" /Applications/Libravion.app "$PIN" migration
"$QA/check-macos-launch" /Applications/Libravion.app "$PIN" migration "$OLD_APP"
```

`verify-macos-dmg.py` 的上述摘要只用于原始交付件。重新打包时以新输出为准，重新核验签名、架构及源码身份。复验不要求替换已有安装，也可传入新建的 `$QA/new-build/volume/Libravion.app`。

为专项测试提供本人明确选择的临时 Git 样本 `LIBRAVION_VERIFY_PROJECT` 和对应 HEAD。本次样本含主分支和一个登记的附加工作树。Windows 交叉检查另备 Rust 目标并设置 `LLVM_MINGW_BIN`。

```sh
export LIBRAVION_VERIFY_HEAD="$(git -C "$LIBRAVION_VERIFY_PROJECT" rev-parse HEAD)"
(cd apps/desktop/src-tauri && cargo test --offline --locked --bin Libravion macos_explicit_local_git_project_reopens_in_scratch_workspace -- --ignored --nocapture --test-threads=1)
export PATH="$PATH:$LLVM_MINGW_BIN"
export CC_x86_64_pc_windows_gnullvm="$LLVM_MINGW_BIN/x86_64-w64-mingw32-clang"
export AR_x86_64_pc_windows_gnullvm="$LLVM_MINGW_BIN/x86_64-w64-mingw32-ar"
export CARGO_TARGET_X86_64_PC_WINDOWS_GNULLVM_LINKER="$CC_x86_64_pc_windows_gnullvm"
(cd apps/desktop/src-tauri && cargo check --offline --locked --bin Libravion --target x86_64-pc-windows-gnullvm)
```

[构建、依赖与启动测试固定源码](https://github.com/kody1126/Libravion/tree/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/scripts) · [stage02-macos-smoke.py](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/scripts/stage02-macos-smoke.py) · [check-macos-account-panel.py](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/scripts/check-macos-account-panel.py) · [check-macos-launch.swift](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/scripts/check-macos-launch.swift)
