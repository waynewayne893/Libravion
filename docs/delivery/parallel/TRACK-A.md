# Track A · Mac Personal 安装与交付

## 身份与目标

　　Codex Sol 负责将签发的 `0.3.0-personal.686` 引导安装到原机，保留原个人目录、旧程序与可恢复冷备，验证日常启动、应用内更新入口和恢复路径。以 [PR #90](https://github.com/waynewayne893/Libravion/pull/90) 的冻结源码为唯一安装输入。

| 项目 | 核对结果 |
| --- | --- |
| 正式工作树 | `integration-mac-030-personal`，分支 `integration/mac-personal-030-acceptance`，登记时与 origin 一致，工作树干净 |
| 正式 HEAD 和登记起点 | `175eaa65962408956ac41db9e66d91c719ac8e9a`，Build 686，树 `b6fe049c18aed6e7fe32822c64ee7254c72a0ad2` |
| 独立登记工作树 | 同级 `track-a-mac-personal-686`，分支 `docs/track-a-mac-personal-686`，从上述提交直接建立，初始无未提交改动 |
| 登记分支 HEAD | 在登记工作树执行 `git rev-parse HEAD`，与本分支 Draft PR 的 head SHA 核对。登记提交只修改本文件，不作为构建输入 |
| 继承范围 | 沿用 #77 至 #87、#89 已纳入 #90 的部分及已有验收记录。与 [PR #91](https://github.com/waynewayne893/Libravion/pull/91) 共用冻结起点，未移植其他线改动 |

## 所有权与隔离

- 本次唯一纳入 Git 的路径为 `docs/delivery/parallel/TRACK-A.md`。独立本机交付目录 `personal-686-final/` 保留签发、核验、切换工具与验收记录。原机资料、密钥、工件和日志不进仓库。
- 复用 `apps/desktop/scripts/` 的 `build-macos-release.py`、`verify-mac-signing-input.py`、`verify-mac-update.sh`、`verify-mac-bundle/`、`verify-macos-dmg.py` 和 `stage-personal-mac.py` 所定义的打包、复核和本地投递流程。安装输入是已验签的更新归档。
- 保持 `apps/desktop/src-tauri/src/` 下 `updates.rs`、`updates/personal.rs`、`mac_update_bundle.rs` 的现有契约。后续仅接受同一 Personal 信任根下的更高有效版本。保留当前包供后续回滚，不把它标为新版本。
- 构建与核验输出、临时工作区和合成测试库归 A 独占。实机仅在已批准的安装和验收窗口使用。登记无需启动服务、占用端口、安装依赖或运行其他线的实例。
- 不改工作流、Agent 接入、前端布局、共享入口、数据库迁移、依赖锁或公共发行配置。不操作其他线的任务、连接和测试锁。禁止改公开信任根、削弱系统保护、合并主线或发布。

## 依赖与冲突

- B 维护工作流状态与 `MULTI-AGENT-FRONTEND-CONTRACT.md`。D 提供本机运行时连接与退出证据。C 保留宿主状态及更新操作回调。A 不接管这些实现。
- 登记文件与其他三线分离。共享的 `main.rs`、`native_preview/mod.rs`、`native_preview/mac_personal_acp.rs` 只读。更新器会把暂时无法确认的状态列入阻塞原因，活动面板另计工作流。两处数字不能直接换算。
- 若需跨线调试，先由 D 核对状态轮询占锁时间、B 核对工作流统计、C 区分阻塞原因和任务数。保留现有 `activeTasks` 与安装前重复检查，任何共享入口改动先明确负责人。本次无接口、依赖或共享文件改动。
- 冻结版如出现必须修复的安装故障，停止安装、保留现场并按手册恢复。另开最小修复分支，重新核验工件和授权。

## 验收进度

- [√] Human 确认独立恢复备份，完成本机 Personal 签发并单独批准首次切换。仅用公钥复核更新签名、包名、版本和篡改拒绝。
- [√] 合成数据验证了 561 引导安装 686、两次启动及冷恢复至 561。历史 670 与 671 之间的更新和回滚演练见[原有记录](../MAC-PERSONAL-FIRST.md)。
- [√] 授权实机验证了安装目录启动、重启、已有项目和会话、Universe 2.5D 与 Personal 检查更新。原机为本地 ad hoc 封装，静态系统评估拒绝，实际启动成功。未获 Apple 分发准入。
- [ ] 完成重启后的原机包和数据复核，记录更新页阻塞原因及适用范围。
- [ ] 后续存在经单独授权、同源签发的更高 Personal 版本时，再验证从 686 应用内升级、重启结算和回滚至 686。此项不使用伪造包或真实个人资料演练。
