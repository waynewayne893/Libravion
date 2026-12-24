# PROVIDER-R1-RECOVERY-RETRY-RECEIPT.md

**任务**：`LIBRAVION-ENG-MAC-001-PROVIDER-R1-RECOVERY-RETRY-002`（受控真实 Recovery · 一次）
**执行者**：MiniMax Code · M3.1 Flash
**战略授权**：`GO_FOR_RECOVERY_RETRY`
**最终状态**：**`READY_FOR_H3_REVIEW`**

| 项 | 值 |
|---|---|
| Repository | `waynewayne893/Libravion` |
| Branch | `minimax/macos-provider-trust-fix-001` |
| Final Source Candidate | `a0bdb79a771eb634c2adaeb3240830a02150c86b` |
| Evidence HEAD（执行前） | `ff757c8d61232c4f4c15dda9522a733b5e52940a` |
| 真实 Recovery 执行次数 | **1**（无重试） |
| 事务结果 | **成功**（exit 0，`lease` → `RECOVERED_BY_VERIFIED_REBOOT`） |
| 正式信任关系 | `LEGACY_DEVICE_RENUMBERING_COMPATIBILITY`，`historical_volume_uuid_verified=false` |
| 生产源码修改 | **0** |

---

## 1. 结论

- **R1-R-A 执行前门禁：40 项全部通过**（含候选身份、工作树、公开/本地证据完整性、检查点绝对路径的 probe 摘要现场复算、Ledger 完整性/世代/租约/恢复记录/请求计数/历史 Pin/scope/config、启动代次差异、无锁冲突与无 Provider 进程、官方运行时信任检查、权限、输出路径）。
- **R1-R-B 单次正式恢复：成功**。使用检查点指定的 debug recovery probe（摘要现场复算一致 `d0de4fe7…a3da`，Mach-O arm64），命令与参数逐字取自检查点，**未重拼参数、未附加 boot、未手工构造历史 Pin**；耗时 3.588 s，**退出码 0**，stderr 为空。
- **R1-R-C 恢复后独立只读核验：28 项全部通过**，含 13 项授权清单逐条判定。
- **数据库实际变化与授权恢复事务一致**：唯一变化为 `runtime.lease` 由 `QUARANTINED` 变为 `RECOVERED_BY_VERIFIED_REBOOT`，且 `recovery` 表新增 1 行（generation=1，new_boot=当前启动代次）；历史 `reason`/`root`/`grp`/`descendants`/`pipes`、scope、历史 policy-2 Pin、`approval` 记录与 `request` 表**全部逐字节不变**。
- **恢复不等于新运行时授权**：未创建新的 policy-3 审批，未新建 generation，未启动 H3 / R2 / H4 / Wave 2 / Track B，未启动真实 Provider，未发起模型请求。

---

## 2. 执行记录

| 项 | 值 |
|---|---|
| 执行开始 / 结束 | `2026-12-24T02:08:22-0800` → `2026-12-24T02:08:26-0800`（耗时 3.588 s） |
| 二进制 | 检查点绝对路径的 debug recovery probe；SHA-256 `d0de4fe7473de7668a79338d611478af5e306d55a5f18e6feba63fbfe413a3da`（**现场复算**）；Mach-O 64-bit arm64 |
| 退出码 | **0** |
| stdout | `RECOVERY_PROBE_DONE outcome=recovered generation=1 originalBoot=<BOOT_UUID_REDACTED> verifiedBoot=<BOOT_UUID_REDACTED> leaseBefore=QUARANTINED leaseAfter=RECOVERED_BY_VERIFIED_REBOOT recoveryNewBoot=<BOOT_UUID_REDACTED> requestUnknown=0` |
| stderr | 空（0 字节） |
| 正式输出文件 | `restricted/recovery-outcome.json`，1265 字节，`0600`，SHA-256 `<SHA256_REDACTED>` |
| Ledger SHA 前 | `<SHA256_REDACTED>` |
| Ledger SHA 后 | `<SHA256_REDACTED>`（**预期变化**） |
| `chat-only/` | 仍仅含 `lease.sqlite3`（无残留 journal / wal） |

> 完整命令（含真实参数）仅保存在本地受限 `PROVIDER-R1-RECOVERY-RETRY-CHECKPOINT.md`，不进入公开仓库。

---

## 3. 恢复后状态（独立只读核验）

| 项 | 值 |
|---|---|
| `integrity_check` | `ok` |
| `runtime` 行数 / generation | 1 / **1**（未新建世代） |
| `runtime.lease` | **`RECOVERED_BY_VERIFIED_REBOOT`**（原 `QUARANTINED`） |
| `runtime.reason` / `root` / `grp` / `descendants` / `pipes` | `HELPER_SCOPE_UNCONFIRMED` / `WAIT:0` / `EMPTY_OBSERVED` / **`UNKNOWN`** / `1`（**全部未变**；未被伪造为 `TREE_EXIT_CONFIRMED`） |
| `recovery` 行数 | **1**（generation=1，new_boot=当前启动代次） |
| `approval` 行数 / Pin | 1 / 历史 policy-2 Pin 摘要仍为 `<SHA256_REDACTED>`（**未重写**），`approved_at=1798079086` 未被改写 |
| `request` 行数 | **0** |
| `runtime.pin` vs `approval.pin` | 相同（未分叉） |
| `historical_volume_uuid_verified` | **false** |
| `pin_match` | `legacy-device-renumbering-compatibility` |
| `device_uniform` / `device_entries` | true / 51 |
| 认证域 | 条目集合未变（`config.toml` / `installation_id` / `auth.lock` / `auth.json.lock` / `sqlite/` / `log/` / `tmp/`）；`config.toml` 摘要仍 `<SHA256_REDACTED>`；**Keychain 未被触碰** |
| 进程 | 官方安装路径与 provider 状态路径**无进程**；无模型请求 |

---

## 4. 门禁与核验产物

| 产物 | 内容 |
|---|---|
| `scripts/r1_recovery_precheck.py` → `logs/r1-precheck-gate.json` | R1-R-A 40 项门禁，`allPassed=true` |
| `scripts/r1_recovery_postverify.py` → `logs/r1-postverify-gate.json` | R1-R-C 28 项核验，`allPassed=true` |
| `logs/r1-recovery-stdout.log` / `-stderr.log` / `-timestamp.txt` | 正式执行的原始 stdout / stderr / 时间戳与退出码 |
| `restricted/recovery-outcome.json` | 正式恢复输出（本地受限） |
| `PROVIDER-R1-RECOVERY-RETRY-CHECKPOINT.md` | 执行检查点（本地受限，含完整命令） |

> **门禁脚本自述更正（留痕）**：首轮门禁中 `G0.4` 因**期望值写错**被判 FAIL —— 脚本期望「候选→证据提交仅有 `tests.rs` 差异」，
> 而正确判据是「候选→证据提交**无源码修改**」（实测 diff 为空）。这是判据缺陷、不是环境问题，未对环境做任何改动；
> 已修正为三条正确判据后重跑，全部通过。

---

## 5. 失败分类适用性

未触发任何失败：不适用 A（事务未执行）/ B（事务执行但完整回滚）/ C（已提交但输出或后置核验失败）/ D（事务状态无法确定）。
未因任何原因重跑恢复命令；未手工编辑 Ledger、清除 quarantine、删除历史记录或绕过信任检查。

---

## 6. 剩余风险

| ID | 事项 | 状态 |
|---|---|---|
| R2 | 卷 UUID 锚跨**真实重启**稳定性 | **仍未实测**；本轮 legacy 恢复不依赖 R2；失败模式 fail-closed |
| — | 新运行时授权 | **未创建**；恢复不等于准入，后续 v3→v3 路径依赖 R2 |
| — | 设备号变化的拒绝路径 | 合成注入验证（单卷沙箱无法真实构造），已标注 |
| O-1 / R7-1 | 整树 `manifest()` 中途变化断言、R7-1 字面断言强化 | 按指令记录为后续验证项，未实施 |
| D4-3 | Phase C 首轮编译错误日志 | 缺失且未补造 |
| — | 真实 Provider 运行与模型请求 | 本轮未执行，属 H3 范围 |

---

## 7. GitHub 归档

- 本轮**仅**追加脱敏文档与脱敏证据；**未修改**任何生产源码或测试源码。
- 分支：<https://github.com/waynewayne893/Libravion/tree/minimax/macos-provider-trust-fix-001>
- Final Source Candidate：<https://github.com/waynewayne893/Libravion/commit/a0bdb79a771eb634c2adaeb3240830a02150c86b>
- 执行前 Evidence HEAD：<https://github.com/waynewayne893/Libravion/commit/ff757c8d61232c4f4c15dda9522a733b5e52940a>
- 最新 Evidence Commit 与远端 HEAD：见交付记录
- 无 force push、无 PR、无 merge、无 tag、无 release；\`main\` 保持 \`264eb75…116b0\`