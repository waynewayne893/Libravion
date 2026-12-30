# LIBRAVION-STAGE01-CODEX-CLOSURE-001 · 云端交接

**READY_FOR_MACOS_NATIVE_VALIDATION** · #36 / cloud-closure / attempt 1。Human 在本次任务及 Cloud Execution Addendum 授权 Codex 协调 Stage 01、修复、离线验证、推送任务分支和登记回执。只覆盖本轮。独立复验与 Human 验收均待定。

- 输入为 `agy/wp-s01-int-01` @ `c2e4f74d6509aab2085a9c10991861afe8c1b0c7` 后续的 [AGY FIX-001](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8089756886)，代码 `d0dc473c75b3ab38700836b17b16a69198c82e88`，交付 `9f1c70a455d0c49683deb114fd57c6efd36fcee8`。
- 任务分支 `codex/stage01-final-closure-001`。构建嵌入源码 **`029975c300ee8947fd37b690b870be8410c7c14c`**。该提交直接以 FIX-001 为父，仅修改 `apps/desktop/src-tauri/src/tier1a_ipc.rs`（+80/−7，含测试）。随附文档提交为云端交付 SHA，完整值见 #31/#36。GitHub 分支回读已核对源码 blob `c6da45b43754633cf1a790b5be69f0ea9e526a4e`。
- [接续登记](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8090439549)。截至核查 #31/#32/#36/#38 和固定 SHA 搜索，未见 Asuka 的 FIX-001 复验结论。#38 的 Asuka 合并回执仅覆盖 Stage 02。保留 [Host/Watchdog 独立结果](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8088597231)，请 Asuka 关联原复验和本次增量，避免重审冻结对象。

## 缺陷与证据

| 项 | 结论与待验项 |
| --- | --- |
| F-01 | 复用已有锁、完整性、历史与当前 pin/config、实机 sysctl 检查。补充两个 Mac 测试，调用真实恢复入口，分别要求同次启动拒绝、合成旧 UUID 只恢复一次。真实跨启动仍未测。 |
| F-02 | 新发现初始化阶段锁争用漏检和悬空 SQLite 附属链接漏检。运行端先锁目录再创建库，更新端现按此顺序先取锁，再检查主库及 WAL、SHM、journal，无库但存在附属文件时拒绝。保留空目录放行、只读打开及运行状态检查。新增首次创建前测试，扩展已有库测试。修复待 Mac 验证。该探测只覆盖检查时点，实时准入仍关闭。 |
| F-03 | 复用独立 UI 确认存储与正式账本字节不变证据。云端核对真实披露文本、摘要、模拟 IPC 白名单和快照解析。 |
| F-04 | 复用历史延迟回执、快速切换和项目错配测试，核对 epoch、port、project 及 mounted 防护。云端未执行 React 渲染。 |
| F-05 | 复核非 Mac 三个 IPC 拒绝路径与 macOS 条件编译。已有测试注入平台布尔值，Windows 原生 C2 仍未测。 |

[云端日志](evidence/stage01-codex-closure-001/cloud.log)及同目录脚本可从仓库根运行。Git clone 与 npm registry 提权重试均 403，未装 Rust/Cargo，使用 GitHub 连接器固定文件与独立本地部分工作副本，按 blob 校验。无候选 CI 运行可复用，未触发 Actions。

```sh
node docs/delivery/evidence/stage01-codex-closure-001/cloud-check.mjs
python3 docs/delivery/evidence/stage01-codex-closure-001/probe.py
(cd docs/delivery && shasum -a 256 -c evidence/stage01-acceptance-fix-001/SHA256SUMS.txt)
```

Node 24 选取原测试中 12 个纯逻辑用例，另 2 个断言检查跨语言文本及模拟 IPC，14/14。Linux 临时目录验证 flock 与三类悬空链接，静态检查锁顺序、链接检查与只读标志，前两项修复前失败，修复后 3/3。未执行 Rust。历史报告和证据哈希 5/5，未取得旧 DMG 字节。Mac 脚本通过 bash -n、内嵌 Python 编译及 Linux 拒跑检查。

[历史回归](evidence/stage01-acceptance-fix-001/gates-and-regression.txt)仅对应旧源码，typecheck/build 成功，前端 302/302，Rust 569 通过、3 忽略，G-1..4 通过。[旧包](evidence/stage01-acceptance-fix-001/delivery-package-audit.txt)的 ad-hoc、未公证、哈希及[原生烟测](evidence/stage01-acceptance-fix-001/native-and-c1-verification.txt)不能沿用到新二进制。

## Mac 本地接续

在原生 Apple Silicon、隔离测试账户、已预热锁定依赖缓存及干净的新工作树中，按 #31 的云端交付 SHA 检出，运行 `bash docs/delivery/stage01-mac-validate.sh`。需 Node 24、npm、Rust、Xcode 工具及 Python 3。脚本离线执行 npm ci、typecheck、前端测试与构建、Rust 定向及全量、Release 路径重映射、arm64/源码标识/隐私校验、独立 0700 数据根和禁 Provider 的 5 秒进程烟测。首次缺缓存时停止，使用已准备的本地节点。保存版本和脱敏输出。

后续本地节点按 [交付契约](PERSONAL-STABLE-01-DELIVERY-CONTRACT.md) 与 FIX-001 的 DELIVERY-FORMAT-004 审计记录完成以下工作。

1. 单独复核真实重启。仅用隔离测试夹具，保留同次启动被拒绝的临时隔离记录，经 Human 安排真实重启后核对 UUID 变化、匹配证据恢复一次、重复恢复为零。禁止修改生产账本、伪造系统启动标识或自动重启。当前自动测试只模拟历史代次。
2. 复跑受影响的 Release G-1 路径与 G-2 52 项扫描，记录 strip、工具链、异目录比对和编译门禁状态。未改冻结清单沿用历史证据。用本地既有 Mac 打包流程生成 .app 和 ARM64 DMG，挂载只读复验应用、架构、签名、启动、路径隐私与镜像完整性，记录真实 OS/芯片兼容范围、签名及公证结果。
3. 在专用空目录放置唯一 DMG 和按下方内容填写的 RELEASE-NOTES.md，运行 `shasum -a 256 *.dmg RELEASE-NOTES.md > SHA256SUMS.txt && shasum -a 256 -c SHA256SUMS.txt`。归档包大小、摘要、源码与交付 SHA、脱敏证据、独立复验结果，再申请 Human 上传授权。当前无新包，禁止上传或发布。

### 离线预览说明与 Human 验收要点

Personal Stable 01 是个人验收检查点，非 Personal Stable 1.0。仅限离线，B3 REJECTED、B4-T1A HOLD。真实 Provider、工程执行、OAuth、Keychain、付费调用、真实更新、Track B 和 Stage 02 均不在范围。Windows、跨卷、强隔离未验。单实例未接线，避免共用数据目录并发启动。

校验摘要后在隔离账户保留旧版及备份，使用独立空数据根和 LIBRAVION_GUI_NO_PROVIDER=1 启动。确认主窗、明暗主题、窄窗与导航限制，选择临时项目目录、取消后检查绑定不变，重开检查绑定持久化。审阅非隔离披露，确认后实时准入仍关闭，快速切换项目检查状态无串扰。遇异常退出并保留隔离现场，切回已验证版本，禁止手改账本或绕过系统保护。记录 ACCEPT/HOLD/REJECT 与日期。完整契约的实时使用验收另待授权。

## Stage 02 只读交接

`integration/stable-stage02` @ `8ae6c3433dce643f282cd8650707f000cc1a183e`，与源码的共同祖先 `c191bea44265433313ee2bbe2c133a92e620b4c1`。双向 compare 从共同祖先计算，两侧各 10/15 个提交、153/17 个路径，交集 0。[逐文件清单](evidence/stage01-codex-closure-001/stage-diff.tsv)按源码冻结点生成，不含本交接文档。未试合并。

后续重新核对 [#38 所有权](https://github.com/waynewayne893/Libravion/issues/38#issuecomment-8090361331)。kody1126 负责 WP-021/022/027 等接线。重点比对 Desktop.tsx、EngineeringWorkbench.tsx 的项目选取和异步状态，main.rs、store.rs、project_folder.rs 的目录身份、更新与工作区生命周期。在未来授权的独立集成分支验证项目切换、后台会话、取消、恢复、绑定与更新互锁。未改 Stage 02、main 或接管工作包。
