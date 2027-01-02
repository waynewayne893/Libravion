# Libravion · Mac Personal 本机更新与首次迁移

　　Mac ARM64 个人体验、日常开发和真实使用可以独立前进。Windows 是本阶段唯一公开 Beta 平台，继续使用现有发布配置。Mac 个人包只做本地交接，每次投递后可从应用内检查更新。本轮结论为隔离演练通过，正式个人引导、长期签发及 Human 实机验收待批。

## 系统准入与审批

　　671 个人更新归档换入临时目录后，应用内 12 个普通文件逐一匹配原归档。codesign --verify --deep --strict 通过，签名为 adhoc，TeamIdentifier 为空。spctl --status 为 assessments enabled。沙箱内首次评估出现 Code Signing 子系统错误，在系统原生环境对同一副本执行 spctl --assess --type execute --verbose=3，结果 rejected，退出码 3。保持当前系统保护。映像预览、更新包的独立签名、应用本体通过 Gatekeeper 这三项分别验收。

　　建议 Human 批准两步方案。首先确定长期 Personal 公钥保管者，并确认是否已有可授权的 Apple Developer ID Application 身份与公证路径。若已有，另行批准针对固定提交的签发和 Apple 公证上传，先对最终封装执行 codesign、spctl、首次启动和签名包的隔离升级回滚。若采用仅限原机的受控本地构建，先由 Human 在同一台机器和拟用安装路径完成系统准入与重启验收，遇到系统拦截就停止。正式验收保留首包和后续包的签名策略一致性。再由 Human 针对具体版本、提交和摘要确认应用替换、已有数据冷备及恢复范围。真实使用前还需核对仓库的个人使用授权与原有账户运行边界。

　　Apple 说明可参阅 [Developer ID](https://developer.apple.com/developer-id/) 和 [macOS 软件公证](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)。运行时包检查依赖锁定的 [Tauri updater 2.14.1](https://docs.rs/tauri-plugin-updater/2.14.1/tauri_plugin_updater/struct.Updater.html) 与仓库内的 mac_update_bundle.rs。

## 版本与信任边界

| 身份 | 版本与构建 | 数据及更新来源 |
| --- | --- | --- |
| 已安装 Mac | 0.2.0 Build 561 · 50ddda0 | Stable 识别纯 X.Y.Z，Preview 识别 X.Y.Z-preview.N。两者从 GitHub Releases 查找同仓库清单和更新包 |
| PR #87 | 0.3.0 Build 669 · 56c1f56 | 已保存、快进推送并核对分支与 PR 头。作为本轮输入保留 |
| Mac Personal | 0.3.0-personal.N | N 取完整 Git 历史提交计数。固定独立公钥，固定本机目录，设置保留原公开通道偏好 |
| Windows | 沿用现有版本 | 保留 GitHub Releases、原有更新公钥和 NSIS 路径。Windows 实机验证另走原计划 |

　　Build 561 已嵌入既有更新公钥。旧版本的更新器读取 GitHub Release，校验发布标签、预发布标记、平台清单、SemVer 和 Build 增长。它无法发现本机目录。Build 669 和后续同为 0.3.0 的 Stable 构建也受版本优先级限制。Mac Personal 使用独立的预发布编号和连续增长的 Build。本轮限定同一 0.3.0 版本系列、Apple Silicon、数据库 14、持久格式 2。更换基础版本、数据格式、信任根或变更分支计数方式前需要重新核对兼容和回退。

　　Mac Personal 只在明确传入独立公钥的 Mac 构建中启用。只使用 Human 在首包外独立确认的公钥指纹。启动后无法通过界面切回公开源，签名与包放在本机，公开 Release、常驻服务和账户令牌均可省去。首次阶段保留 GitHub 正式签名权限和旧通道信任根，建议由 Human 管理独立、可恢复的离线 Personal 更新密钥。公钥指纹为去除外层空白的 Tauri Base64 公钥文本的 SHA-256。正式密钥、恢复副本和口令由 Human 在独立保管环境管理。失去该签名能力时停止更新并重新审批引导。

　　程序用 Tauri 2.14.1 的 restore_update 读取本地元数据，verify 核验包与签名版本，install 在替换前再次验签。保留的 .invalid 地址只用于插件的本地结构解析。Personal 分支不调用远端检查和下载。候选还须通过 SHA-256、已签包内的版本、Build、提交、包标识、Mach-O ARM64、内嵌公钥、许可文件布局及数据兼容标记。检查后若包被替换，安装阶段按已选提交与摘要重新核验。在“检查更新”时只提供候选，安装仍需单独操作。

## 一次性引导 · Human 授权后

1. 核对当前安装的版本、构建、提交及安装路径。退出全部窗口和后台任务，确认 Agent、终端、MCP 与未结算更新均已处理。保留系统安全保护。由 Human 先核定源码提交、个人公钥指纹、封装后应用标识和摘要，分别核定更新签名与 Apple 代码签名策略。经独立渠道核验第一个 DMG 的来源与摘要。首包内置自己的公钥，首次信任需要另外的证明。
2. 获批后，在应用完全退出时独立冷备份原应用和整个个人目录，包括身份标记、updater、workspace-v1、数据库与 SQLite 附属文件、应用托管的项目和会话、配置、供应商目录及本地状态。核对目录归属、权限、ACL、扩展属性、文件数量和逐文件摘要。涉及外部项目时另核对覆盖范围。做隔离还原及 SQLite 完整性、版本和脱敏计数验证。提前确认可回退的旧应用及用户可控的保密备份。
3. 在同一可写卷预置已核验的独立 Libravion.app。保留既有应用副本及冷备。关闭两个版本，单次受控切换，保持同一用户目录和同一应用身份。只读映像的离线预览功能屏蔽安装。遇到系统拦截、写权限不足、包身份不符、工作区锁占用、数据库升级提示与预期不符或待结算记录，停止并保留证据。保留 Gatekeeper 和隔离属性。Apple 分发准入与 Tauri 更新签名分别验证。
4. 首次从安装位置启动后，核对软件更新页的 Personal、版本、Build 和提交，验证传统工作台、协作空间、历史会话、项目与草稿。手动引导可能显示旧的 0.2.0 记录，原账本保留至下一次完整更新结算。先保留引导版的同根签名包作为上一版，再投递下一版本。首次引导失败时按下文的冷恢复执行。
5. 后续由维护者将核准的包送到本机。Human 在软件更新页点「检查更新」，核对版本和提交后确认安装。检查本机目录也可在启动时发生。新程序启动后确认目标版本、更新结果及原会话，正常退出后再启动一次。回滚前保留上一版目录，失败的 latest 指针应在维护者确认后撤回，防止反复提示。

## 离线投递 · 供构建者使用

　　以下命令仅面向之后获准的构建与投递。使用干净的本地分支和完整 Git 历史，保持目标提交唯一。每个版本只绑定一份包。维护者通过安全渠道提供 LIBRAVION_PERSONAL_PUBKEY 和独立确认的 PIN。将 OUT 设为工作树外尚未创建的目录，路径里的变量按本机设置。命令只接收公钥。保留两个版本对应的完整包和元数据。

```sh
python3 -B apps/desktop/scripts/package-alpha-app-only.py "$OUT" --personal-key-sha256 "$PIN" --both
```

　　首次引导需要 DMG 和 app 归档，后续可将 --both 换成 --update-only。正式签发前应将 Human 核准的代码签名、系统准入与最终包身份校验纳入构建。现有打包脚本使用临时 Apple 签名。本次使用的一次性演练公钥没有持续签发能力。

　　Human 在独立保管环境用已批准的 Personal 密钥签发最终 Libravion.app.tar.gz。沿用 Tauri signer sign 的 --app-version 参数，精确匹配 version 文件中的完整版本。可信注释须含正确的 file 和 version。签发后将归档、同名 .sig 文件和 build、version、commit、sha256、public.sha256 放入同一目录，保持原文件名。独立复核者核对源码、Build、公钥指纹与摘要。投递工具需要已有离线 Cargo 缓存、Python 3 及公开验签工具。

```sh
INBOX="$HOME/Library/Application Support/com.libravion.desktop.personal/updater/personal"
python3 -B apps/desktop/scripts/stage-personal-mac.py "$BOOTSTRAP" "$INBOX" --pin "$PIN" --retain
python3 -B apps/desktop/scripts/stage-personal-mac.py "$NEXT" "$INBOX" --pin "$PIN"
```

　　以上两条命令会写入指定的工作区，真实投递须获专项授权。首条保留已安装引导包，后续只执行第二条。投递脚本先在同目录暂存，核对公钥、包签名、签名文件名、版本、摘要及运行时包解析，成功后以构建号归档并原子更新 latest。机器只读数字指针。正常升级要求版本和构建号同时增长。回滚后 latest 仍指向较高构建，故障版本须暂停投递。Git 计数可能在分叉分支重号，出现冲突时保留旧包并重新固定源码。已投递的目录不得覆盖。日常投递只需维护者执行，不需要 Human 启动下载服务。

## 恢复边界与处理

| 现场 | 操作及验收依据 |
| --- | --- |
| 后台任务、进程状态不明、签名或摘要异常 | 保留当前应用并排除原因，重新检查。应用复用已有任务准入、工作区锁和更新前后复查 |
| 应用还能打开，需退回上一 Personal 版 | 软件更新详情核对上次可用版本，确认回滚。保留同根包并通过当前数据库和持久格式门禁。正常回滚沿用当前数据 |
| 安装后数据库损坏或缺失 | 当目标与待结算安装记录一致，启动恢复会核验快照和数据库证据，保存故障库。核对 startup_recovered、项目及会话、再次启动与完整性。证据缺失、篡改、回滚损坏或未结算记录冲突时停止并保留现场 |
| 应用完全无法启动或系统拒绝启动 | 退出全体副本，保存失败应用、数据与诊断。复核离线备份后恢复配套旧应用与数据。保留原目录本身和 .libravion-personal 身份标记，在原目录内还原备份内容并核对摘要、权限、用户、卷 UUID、inode 和锁。目录身份已丢失时停止，另审原卷恢复。禁止伪造身份标记或直接以旧版打开新格式数据库 |

　　自动快照通过 SQLite 备份接口复制数据库，核对工作区持久文件、摘要及完整性。运行时文件、数据库边车和临时锁按原有规则由宿主处理。应用本体、工作区外的项目目录、整个个人配置及独立会话文件需要冷备份覆盖。自动启动恢复针对有凭据的数据库故障，程序启动失败可能需要外部冷恢复。冷恢复会回到备份时点，务必先保存后续写入。

## 隔离实测及验收状态

| 记录 | 结果 |
| --- | --- |
| [√] 本地保留 Build 669 | Git 增量及独立分支已保留。PR #87 和集成分支快进回读到 56c1f56。后续工作位于 local/mac-personal-first |
| [√] 输入与测试工件 | 56c1f56 → 116335f897d5afc6901dfcb07c2c457250183b30（670）→ 4329cdcc1f48a2591e852970f10ba6838dc731bf（671）。0.3.0-personal.671，Tree 31f624e3ecfa02714e92f068c288f8a7cb037728 |
| [√] Mac ARM64 只读预览 | 映像挂载后两轮启动、退出、临时目录清理通过。adhoc 签名，演练专用一次性公钥。DMG SHA-256 为 d26885dbf6597c8948d1062b8fd5bf756695a4509df7fc70a891967463ec2a38 |
| [√] 引导与连续更新 | 在私有临时目录启动 561 应用副本，合成项目和会话。670 手动接续原记录，670 → 671 签名升级结算 updated。两版本 Schema 14、持久格式 2。671 更新归档 SHA-256 为 ad50910329b494968647692b1504fd157f139537b664e3dcbb31b914b06711cb |
| [√] 回滚演练 | 应用回滚命令 671 → 670。核对实际可执行文件与归档字节一致、代码封装通过、重启结算 rolled_back，项目及会话可读 |
| [√] 中断演练 | 再次 670 → 671，首次启动前把隔离合成数据库及边车移入保留区。快照恢复后 pending 为空、startup_recovered，二次启动保持项目和会话，SQLite quick_check 通过 |
| [√] 人工冷恢复 | 561 副本 → 671 两次启动 → 561 整体恢复。离线副本逐文件摘要匹配。新目录身份失配，在原目录内保留原标记恢复后通过 |
| [√] 防误投 | 伪造更高 Build、确认后替换字节均被应用拒绝。投递脚本另外拒绝错误指纹、同号包、摘要错误、提交不符、公开版号及错签。原目录和指针保持不变 |
| [√] 定向回归 | 前端生产构建、类型检查、951 项前端测试、86 项原生定向测试通过。全并行曾有 3 个 Vite 传输超时，限制 3 个进程后全部通过。Windows 发布文件变更 0 |
| [ ] Human 授权与验收 | 待确定长期个人公钥、签发保管与恢复责任，确认首次安装的系统准入路径及真实工作区备份与切换窗口 |

　　演练只用一次性本地测试信任根。为调用真实更新命令并隔离工作区，在测试副本中加入驱动，替换自动重启动作并由测试程序显式重启换入的原始归档应用。实际完成了 Tauri 验签、快照、替换及原应用启动结算。前端更新动作使用模拟 API 验证。真实 Finder 自动重启、网络来源隔离属性下的首次系统准入、真实历史数据和 Windows 真机仍待各自验收。最后的源码接续提交清理了重复提示并补充界面回归，671 对应上表固定源码。

## 复核入口

　　在工作树根目录运行以下定向验证。发布脚本和 Windows CI 各自沿用现有入口。

```sh
npm run typecheck
npm run build
(cd apps/desktop && node --test --test-concurrency=3 test/*.test.mjs)
(cd apps/desktop/src-tauri && cargo test --locked --offline --release --bin Libravion -- updates:: mac_update_bundle:: mac_desktop:: --test-threads=2)
```
