# PROVIDER-R1-RECOVERY-RETRY-REVIEW.md

**任务**：`LIBRAVION-ENG-MAC-001-PROVIDER-R1-RECOVERY-RETRY-002` · 受控真实 Recovery 脱敏审查报告
**执行者**：MiniMax Code · M3.1 Flash
**战略授权**：`GO_FOR_RECOVERY_RETRY`
**结论**：**`READY_FOR_H3_REVIEW`**（真实 Recovery 已执行 1 次并成功；恢复不等于新运行时授权）

---

## 1. 固定候选

| 项 | 值 |
|---|---|
| Final Source Candidate | `a0bdb79a771eb634c2adaeb3240830a02150c86b` |
| Evidence HEAD（执行前） | `ff757c8d61232c4f4c15dda9522a733b5e52940a` |
| 生产源码修改 | **0**（最终候选 → 证据提交源码 diff 为空；相对已复审 Candidate 仅 `#[cfg(test)]` 测试文件差异，不进入构建产物） |
| 真实 Recovery 执行次数 | **1**（无重试、无失败后重跑） |
| 重启 / OAuth / 重新认证 / Provider 启动 / 模型请求 | **0 / 0 / 0 / 0 / 0** |

---

## 2. R1-R-A 执行前门禁（40 项，全部通过）

| 组 | 门禁项 | 结果 |
|---|---|---|
| 候选身份 | 本地 HEAD == 远端 HEAD == 证据提交 | ✅ |
| | 工作树干净 | ✅ |
| | 最终候选 → 证据提交**无源码修改** | ✅ |
| | 生产源码与已复审 Candidate 逐字节一致 | ✅ |
| 证据完整性 | 公开 SHA256 清单（20 项） | ✅ |
| | 本地 SHA256 清单（22 项） | ✅ |
| 二进制 | 检查点绝对路径的 probe 摘要**现场复算一致** | ✅ `d0de4fe7…a3da` |
| | 架构 arm64 | ✅ |
| | 未使用 Release 产物、未使用其它路径重建的替代 probe | ✅ |
| 输出路径 | 输出文件不存在、父目录就绪 | ✅ |
| Ledger | 摘要与授权值一致 | ✅ `<SHA256_REDACTED>` |
| | 只读核验未改变 Ledger | ✅ |
| | `integrity_check=ok` | ✅ |
| | generation=1、runtime 行数=1 | ✅ |
| | lease=QUARANTINED | ✅ |
| | recovery=0、request=0 | ✅ |
| | 历史 `descendants=UNKNOWN` | ✅ |
| | 历史 policy-2 Pin 未变化（policy2 / 9 键 / 51 行） | ✅ `<SHA256_REDACTED>` |
| | approval == runtime pin；approval 行数=1 | ✅ |
| | scope 未漂移 | ✅ `<SHA256_REDACTED>` |
| | `config.toml` 未漂移 | ✅ `<SHA256_REDACTED>` |
| 启动代次 | 当前 boot 与检查点一致且 ≠ 历史 boot | ✅ `<BOOT_UUID_REDACTED>` |
| 锁与进程 | 状态目录 / Ledger 无打开句柄 | ✅ |
| | 无活动 Provider 进程 | ✅ |
| 官方运行时 | 版本 / 主程序摘要 / 包清单摘要 / codesign team+leaf | ✅ 全部通过 |
| 权限 | 目录 0700、文件 0600、属主当前用户；`chat-only/` 仅含 ledger | ✅ |
| | 认证域资产齐备 | ✅ |

> 留痕：首轮门禁中一条判据因**期望值写错**被判 FAIL（正确判据为「候选→证据提交无源码修改」，实测 diff 为空）。
> 该缺陷在脚本侧修正，**未对环境做任何改动**，修正后全部通过。

---

## 3. R1-R-B 单次正式恢复

| 项 | 值 |
|---|---|
| 使用的二进制 | 本地受限检查点指定绝对路径的 debug recovery probe；摘要现场复算一致 `d0de4fe7…a3da`；Mach-O 64-bit arm64 |
| 命令 | 逐字取自检查点（`--recover --base <BASE> --expected-generation 1 --expected-scope-sha256 <SCOPE_SHA256> --expected-ledger-sha256 <LEDGER_SHA256> --out <ABS_OUT>`）；**未重拼参数、未附加 boot、未手工构造历史 Pin** |
| 执行时间 | `2026-12-24T02:08:22-0800` → `2026-12-24T02:08:26-0800`（3.588 s） |
| **退出码** | **0** |
| stdout | `RECOVERY_PROBE_DONE outcome=recovered generation=1 … leaseBefore=QUARANTINED leaseAfter=RECOVERED_BY_VERIFIED_REBOOT … requestUnknown=0` |
| stderr | 空 |
| 正式输出文件 | 存在，JSON 字段完整，权限 0600，非符号链接，nlink=1（摘要 `<SHA256_REDACTED>`） |
| Ledger 摘要 | 前 `<SHA256_REDACTED>` → 后 `<SHA256_REDACTED>`（**预期变化**） |
| `chat-only/` | 仍仅含 `lease.sqlite3`（无残留 journal / wal） |
| 正式信任关系 | `LEGACY_DEVICE_RENUMBERING_COMPATIBILITY`；`historical_volume_uuid_verified=false` |

> 正式安全判定由**生产路径**重新执行（`trust::inspect` + `trust::compare_pins`）；Phase E 的独立只读复算仅用于门禁，未替代生产门禁。
> 完整命令与真实参数仅保存在本地受限检查点，不进入公开仓库。

---

## 4. R1-R-C 恢复后独立核验（28 项，全部通过）

| # | 授权要求 | 实测 | 判定 |
|---|---|---|---|
| 1 | 正式恢复命令 exit 0 | 0 | ✅ |
| 2 | 正式恢复输出存在且完整 | 存在、字段完整、0600 | ✅ |
| 3 | `integrity_check=ok` | `ok` | ✅ |
| 4 | recovery 记录由 0 变为 1 | 1 行（gen=1，new_boot=当前代次） | ✅ |
| 5 | generation 仍为 1 | 1（runtime 行数 1） | ✅ |
| 6 | 租约 = `RECOVERED_BY_VERIFIED_REBOOT` | `RECOVERED_BY_VERIFIED_REBOOT` | ✅ |
| 7 | 历史 UNKNOWN 未被覆盖/伪造 | `descendants=UNKNOWN`；无 `TREE_EXIT_CONFIRMED` | ✅ |
| 8 | 历史 policy-2 Pin 未重写 | 摘要不变，runtime.pin == approval.pin | ✅ |
| 9 | 原审批记录未被替换 | approval 行数 1；`approved_at` 未改写 | ✅ |
| 10 | request 数量仍为 0 | 0 | ✅ |
| 11 | 未创建新 generation / 新审批 | runtime=1 / approval=1 / request=0 / recovery=1 | ✅ |
| 12 | `historical_volume_uuid_verified=false` | false | ✅ |
| 13 | 无认证域/Keychain 非预期变化 | 认证域条目与 `config.toml` 摘要未变；Keychain 未触碰 | ✅ |
| 14 | 无真实 Provider 启动 / 模型请求 | 进程计数 0 | ✅ |
| Δ | **实际数据库变化 = 授权恢复事务** | 仅 `lease` 变更 + `recovery` 增行；scope / Pin / 历史字段逐字节不变 | ✅ |

---

## 5. 失败分类

未触发失败：不适用 A（事务未执行）/ B（完整回滚）/ C（已提交但输出或后置核验失败）/ D（状态不确定）。
未重跑恢复命令；未手工编辑 Ledger、清除 quarantine、删除历史记录或绕过信任检查。

---

## 6. 剩余风险

| ID | 事项 | 状态 |
|---|---|---|
| R2 | 卷 UUID 锚跨**真实重启**稳定性 | **仍未实测**；legacy 恢复不依赖 R2；失败模式 fail-closed |
| — | 新运行时授权 | **未创建**；恢复 ≠ 准入；后续 v3→v3 路径依赖 R2 |
| — | 设备号变化拒绝路径 | 合成注入，已标注 |
| O-1 / R7-1 | 整树 `manifest()` 中途变化断言、R7-1 字面断言强化 | 后续验证项，未实施 |
| D4-3 | Phase C 首轮编译错误日志 | 缺失且未补造 |
| — | 真实 Provider 运行与模型请求 | 本轮未执行，属 H3 范围 |

---

## 7. 授权边界与归档

- 本轮**未修改**任何生产源码或测试源码；仅追加脱敏文档与脱敏证据。
- **未** force push、创建 PR、修改 `main`、merge、tag、release；`main` 保持 `264eb75…116b0`。
- **未**上传真实 Ledger 或数据库副本、历史/当前完整 Pin、未脱敏恢复命令、认证数据、个人路径与设备身份、未脱敏运行时日志。
- 分支：<https://github.com/waynewayne893/Libravion/tree/minimax/macos-provider-trust-fix-001>
- Final Source Candidate：<https://github.com/waynewayne893/Libravion/commit/a0bdb79a771eb634c2adaeb3240830a02150c86b>
- 执行前 Evidence HEAD：<https://github.com/waynewayne893/Libravion/commit/ff757c8d61232c4f4c15dda9522a733b5e52940a>
- 最新 Evidence Commit 与远端 HEAD：见交付记录