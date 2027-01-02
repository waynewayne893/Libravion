# Track A · Mac Personal 安装与交付

## 身份与目标

　　Codex Sol 负责将签发的 `0.3.0-personal.686` 引导安装到原机，保留原个人目录、旧程序与可恢复冷备，验证日常启动、应用内更新入口和恢复路径。以 [PR #90](https://github.com/waynewayne893/Libravion/pull/90) 的冻结源码为唯一安装输入。

| 项目 | 核对结果 |
| --- | --- |
| 正式工作树 | `integration-mac-030-personal`，分支 `integration/mac-personal-030-acceptance`，登记时与 origin 一致，工作树干净 |
| 正式 HEAD 和登记起点 | `175eaa65962408956ac41db9e66d91c719ac8e9a`，Build 686，树 `b6fe049c18aed6e7fe32822c64ee7254c72a0ad2` |
| 独立登记工作树 | 同级 `track-a-mac-personal-686`，分支 `docs/track-a-mac-personal-686`，从上述提交直接建立，初始无未提交改动 |
| 登记分支 HEAD | 验收记录写入前为 `f07ec29a1e2e2514515d1ebb289c79552432f51d`。提交后以 `git rev-parse HEAD` 和 Draft PR 的 head SHA 互证，登记提交不作为构建输入 |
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
- 保留 `activeTasks`、安装前重复检查及各自统计口径。下述复核请求不移交共享入口写入权。本次无接口、依赖或共享文件改动。
- 冻结版如出现必须修复的安装故障，停止安装、保留现场并按手册恢复。另开最小修复分支，重新核验工件和授权。

## 验收进度

- [√] Human 确认独立恢复备份，完成本机 Personal 签发并单独批准首次切换。仅用公钥复核更新签名、包名、版本和篡改拒绝。
- [√] 合成数据验证了 561 引导安装 686、两次启动及冷恢复至 561。历史 670 与 671 之间的更新和回滚演练见[原有记录](../MAC-PERSONAL-FIRST.md)。
- [√] 授权实机验证了安装目录启动、重启、已有项目和会话、Universe 2.5D 与 Personal 检查更新。原机为本地 ad hoc 封装，静态系统评估拒绝，实际启动成功。未获 Apple 分发准入。
- [√] 授权实机复核通过。原机应用与已验签归档的 12 个文件逐一相同，留存目录的 7 个文件与交付件相同。独立验签、内存篡改反例、旧程序与冷备摘要、SQLite 完整性、外键、项目与会话逐行比对均通过。核对过程中没有发送真实消息。
- [√] Personal 检查可用，实测本机无新包。首次引导保留旧版本记录，无待结算更新。当前回到 561 须配对冷恢复，不提供跨通道的一键回滚。
- [ ] 后续存在经单独授权、同源签发的更高 Personal 版本时，再验证从 686 应用内升级、重启结算和回滚至 686。此项不使用伪造包或真实个人资料演练。

## 更新互锁复核请求

　　重启后多次在活动面板显示零运行、零在途时，软件更新仍提供两条阻塞原因。诊断页显示「Preview 正在处理请求」和「请先断开本机 Agent 并核对进程退出」。实机可检查更新，原因存在时会阻止安装。尚未证明这两条提示能在当前环境中稳定解除。

| 边界 | 固定提交可复核的行为 | 最小协作请求 |
| --- | --- | --- |
| 更新与工作流 | `SoftwareUpdate.tsx` 显示 `activeTasks.length`。`main.rs` 的 `collect_update_tasks` 汇总互锁。工作流统计来自 `workflow/interlock.rs` | A 保留安装门禁。B 集成时保持原统计语义。C 展示时区分原因条数和运行任务数 |
| 本机运行时 | `native_preview/mod.rs` 的 `active_tasks` 与 `native_preview/mac_personal_lifecycle.rs` 的 `mac_personal_update_blocked` 都尝试获取同一把锁。后者也覆盖实际持有的连接 | D 在隔离实例区分状态轮询占锁、连接存活和退出未确认。确认无任务、无连接后能恢复可更新状态，存在连接或结果未知时仍须拦截 |
| 本机授权 | `AgentAccountCenter.tsx` 的 `connectedPending` 可由保留授权触发。`mac_environment.rs` 选择本机程序时也检查 `collect_active_tasks` | D 区分已有授权、当前程序核验、真实连接。无需为消除提示修改授权、清除标记或中断进程 |

　　这次安装未发现程序替换失败或资料丢失。上述并发解释是待验证的推断。若确需调整共享文件，由负责人先确定写入范围，沿用原契约，在后续候选上验证。不得将登记分支、其他线提交或新构建视作已签发的 686。
