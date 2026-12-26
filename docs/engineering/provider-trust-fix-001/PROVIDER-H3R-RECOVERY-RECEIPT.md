# PROVIDER-H3R 重启后正式恢复收据

- 阶段代号：`PROVIDER-H3R-REBOOT-RECOVERY-001`
- 授权来源：用户指令「授权真实重启并正式恢复」
- 状态：`H3R_EXECUTED_WITH_EVIDENCE`
- 执行时间（恢复动作）：`2026-12-24T13:24:31Z`
- 关联提交基线：实现 `c45d96e`、H3 执行证据 `30a4844`、回填后远端 HEAD `933fc3a64010d4e325c25daee35e8073969ad83e`

> 本文件为**本地受限**文档（0600），含启动代次、卷 UUID、设备号与完整摘要。
> 公开副本 `docs/engineering/provider-trust-fix-001/PROVIDER-H3R-RECOVERY-RECEIPT.md` 已按公开边界脱敏。

---

## 1. 结论摘要

一次**真实系统重启**已完成，随后对 `QUARANTINED` 的 generation 2 执行了**唯一一次**正式 Recovery，
并通过独立只读核验。结果是本次恢复的信任关系为 **v3→v3 精确等值（`identical`）**，
`historical_volume_uuid_verified = true`，**未走** legacy 设备重编号兼容分支。

| 项 | 值 |
| --- | --- |
| 重启前系统代次 | `<BOOT_UUID_PRE_REBOOT_REDACTED>` |
| 重启后系统代次 | `<BOOT_UUID_POST_REBOOT_REDACTED>` |
| 恢复目标 | generation 2（`QUARANTINED`） |
| 恢复结果 | `outcome=recovered`，`recovered_now=true`，`already_recovered=false`，exit 0，stderr 空 |
| 租约变化 | `QUARANTINED` → `RECOVERED_BY_VERIFIED_REBOOT` |
| 账本摘要 | `<LEDGER_SHA_PREFIX_REDACTED>…e64d4` → `<POST_H3R_RECOVERY_LEDGER_SHA256_REDACTED>` |
| 前置门禁 | 50/50 通过（`allPassed=true`） |
| 恢复后核验 | 40/40 通过（`allPassed=true`） |
| 重复执行次数 | 恢复 0 次重试；Provider 重启 0 次；模型请求 0 次 |

---

## 2. 执行时间线

| 时刻 | 事件 |
| --- | --- |
| 2026-12-24T12:45Z | 重启前基线核验：代次 `<BOOT_UUID_PRE_REBOOT_PREFIX_REDACTED>…`、账本 `<LEDGER_SHA_PREFIX_REDACTED>…`、gen2 = `QUARANTINED` |
| 2026-12-24T12:50Z | 执行三件套准备完成；前置门禁干跑（仅「尚未重启」两项失败） |
| 2026-12-24T12:52Z | 检查点文档落盘（本地受限 0600） |
| — | **用户在学习期间自行完成真实重启**（uptime 观测 18 分钟） |
| 2026-12-24T13:23Z | 代次复核：`<BOOT_UUID_POST_REBOOT_PREFIX_REDACTED>…`，≠ `<BOOT_UUID_PRE_REBOOT_PREFIX_REDACTED>…` ⇒ 真实重启已被核验 |
| 2026-12-24T13:23Z | **步骤 1**：只读前置门禁 → 50/50 通过（exit 0） |
| 2026-12-24T13:24:31Z | **步骤 2**：唯一一次正式 Recovery → exit 0，stderr 空 |
| 2026-12-24T13:25Z | **步骤 3**：独立只读核验 → 40/40 通过（exit 0） |

---

## 3. 步骤 1：只读前置门禁（50/50）

执行：`scripts/h3r_recovery_precheck.py` → `logs/h3r-recovery-precheck.json`（exit 0）

| 门禁组 | 内容 | 结果 |
| --- | --- | --- |
| G0.x | 仓库身份（本地/远端 HEAD = `933fc3a6…`、工作树干净、公开清单 28 项、本地清单 15 项） | 通过 |
| G1.x | 门控 probe 二进制摘要 `81cc85fd…c02f9` 未变、arm64 | 通过 |
| G2.x | 恢复收据目标文件不存在、父目录 0700 | 通过 |
| G3.x | **已核验到新的系统代次**（`<BOOT_UUID_POST_REBOOT_PREFIX_REDACTED>…` ≠ `<BOOT_UUID_PRE_REBOOT_PREFIX_REDACTED>…`）、格式有效 | 通过 |
| G4–G6 | 只读核验未改变账本、`integrity_check=ok`、runtime 2 行、gen2 = `QUARANTINED`、gen1 仍为已恢复、gen2.boot 仍为旧代次且 ≠ 当前代次 | 通过 |
| G7–G8 | approval 单槽、Pin = 当前 policy-3 `<CURRENT_PIN_SHA_PREFIX_REDACTED>…c3cd`、approver 人工标识、时间戳未改写、approval.pin = gen2.pin | 通过 |
| G9.x | generation 1 历史 policy-2 Pin `<STORED_PIN_SHA_PREFIX_REDACTED>…4763` 未重写、历史事实未改写 | 通过 |
| G10–G11 | 账本 scope `<SCOPE_SHA_PREFIX_REDACTED>…b6be8` 未漂移、`config.toml` `<CONFIG_SHA_PREFIX_REDACTED>…e5f5` 未漂移 | 通过 |
| **G12.x** | **重启后现场重算 scope = `<SCOPE_SHA_PREFIX_REDACTED>…`，与重启前一致**（R2-C 遗留项获实证）；`--codex-state` 报告账本摘要与实测一致且未改变账本；runtime/approval 行数 2/1 | 通过 |
| G13–G15 | recovery 仍为 1 行（gen1）、gen2 无恢复记录、request 0 行 | 通过 |
| G16–G17 | 无活动 Provider 进程、状态目录无打开句柄 | 通过 |
| G18–G19b | 状态目录 0700 / 文件 0600 / uid 一致、`chat-only` 仅含 ledger、认证域 8 项齐备、**无 `auth.json`** | 通过 |
| G20.x | 官方安装版本 `0.179.0`、主程序 `dff4bebb…ab7bf`、包清单 `1ed1b865…4225`、codesign team+leaf | 通过 |

---

## 4. 步骤 2：唯一一次正式 Recovery

执行：`scripts/h3r_recovery_execute.sh` → exit 0

```
RECOVERY_PROBE_DONE outcome=recovered generation=2
  originalBoot=<BOOT_UUID_PRE_REBOOT_REDACTED>
  verifiedBoot=<BOOT_UUID_POST_REBOOT_REDACTED>
  leaseBefore=QUARANTINED leaseAfter=RECOVERED_BY_VERIFIED_REBOOT
  recoveryNewBoot=<BOOT_UUID_POST_REBOOT_REDACTED> requestUnknown=0
```

实际调用（参数全部现场重算，未复用旧值）：

```bash
"$BASE/target-h3-probe/debug/Libravion" --recover \
  --base "<HOME>/Library/Application Support/Libravion/providers/codex/state-v1" \
  --expected-generation 2 \
  --expected-scope-sha256 <SCOPE_SHA256_REDACTED> \
  --expected-ledger-sha256 <POST_SESSION_LEDGER_SHA256_REDACTED> \
  --out "$BASE/restricted/h3r-recovery-receipt.json"
```

收据（`restricted/h3r-recovery-receipt.json`，0600，nlink=1）关键字段：

| 字段 | 值 |
| --- | --- |
| `outcome` / `recovered_now` / `already_recovered` | `recovered` / `true` / `false` |
| `generation` | 2 |
| `lease_before` → `lease_after` | `QUARANTINED` → `RECOVERED_BY_VERIFIED_REBOOT` |
| `reason` / `root` / `grp` / `descendants` / `pipes` | `HELPER_SCOPE_UNCONFIRMED` / `WAIT:0` / `EMPTY_OBSERVED` / `UNKNOWN` / 1 |
| `original_boot` | `<BOOT_UUID_PRE_REBOOT_REDACTED>`（历史字段未被改写） |
| `verified_boot` / `recovery_new_boot` | `<BOOT_UUID_POST_REBOOT_REDACTED>` |
| `ledger_sha256_before` → `ledger_sha256_after` | `<LEDGER_SHA_PREFIX_REDACTED>…e64d4` → `<LEDGER_SHA_PREFIX_REDACTED>…c12a` |
| `scope_sha256` | `<SCOPE_SHA256_REDACTED>` |
| `pin_sha256` / `stored_pin_sha256` | 均为 `<CURRENT_POLICY3_PIN_SHA256_REDACTED>` |
| `pin_match` | **`identical`** |
| `stored_device` | `null`（未走 legacy 分支） |
| `current_device` / `device_uniform` / `device_entries` | `<ST_DEV_H3R>` / `true` / 51 |
| `current_volume_uuid` | `<VOLUME_UUID_REDACTED>` |
| `historical_volume_uuid_verified` | **`true`** |
| `request_count` / `request_unknown` | `0` / `0` |

---

## 5. 步骤 3：独立只读核验（40/40）

执行：`scripts/h3r_recovery_postverify.py` → `logs/h3r-recovery-postverify.json`（exit 0）

关键判定：

| 判定 | 结果 |
| --- | --- |
| 退出码 / 收据存在性 / 权限 / 字段完整性 | 通过 |
| `outcome=recovered`，generation = 2，租约按预期迁移 | 通过 |
| **信任关系 = `identical`（v3→v3 精确等值）**，`stored_device=null`，`historical_volume_uuid_verified=true` | 通过 |
| 现场核验 Pin 与账本 Pin 逐字节一致 | 通过 |
| `verified_boot` = `recovery_new_boot` = 当前系统代次；`original_boot` 保持旧代次 | 通过 |
| 收据记录的恢复前后账本摘要与执行时一致且已变化 | 通过 |
| 收据 scope 摘要与重启前后一致 | 通过 |
| `request_count=0` / `request_unknown=0` | 通过 |
| **未伪造辅助进程树退出事实**（`descendants` 仍为 `UNKNOWN`） | 通过 |
| `integrity_check=ok`；runtime 仍为 2 行（未新建世代） | 通过 |
| gen2 历史事实与 Pin 未改写；gen1 完全未被触碰 | 通过 |
| approval 单槽未改写（Pin / approver / 时间戳） | 通过 |
| recovery 记录 1 → 2 行，gen1 指向旧代次、gen2 指向新代次且 ≠ 该世代 boot | 通过 |
| request 仍为 0 行；认证域条目与 `config.toml` 未变；无 `auth.json` | 通过 |
| 未启动真实 Provider、无模型请求、状态目录无残留句柄 | 通过 |

---

## 6. 账本状态（恢复后快照）

`runtime`：

| generation | lease | reason | root | grp | descendants | pipes | boot | Pin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `RECOVERED_BY_VERIFIED_REBOOT` | `HELPER_SCOPE_UNCONFIRMED` | `WAIT:0` | `EMPTY_OBSERVED` | `UNKNOWN` | 1 | `<OLD_BOOT_UUID_PREFIX_REDACTED>-…3fe85` | 历史 policy-2 `<STORED_PIN_SHA_PREFIX_REDACTED>…4763`（未改写） |
| 2 | `RECOVERED_BY_VERIFIED_REBOOT` | `HELPER_SCOPE_UNCONFIRMED` | `WAIT:0` | `EMPTY_OBSERVED` | `UNKNOWN` | 1 | `<BOOT_UUID_PRE_REBOOT_PREFIX_REDACTED>…8ba2`（历史字段未改写） | 当前 policy-3 `<CURRENT_PIN_SHA_PREFIX_REDACTED>…c3cd` |

- `approval`：1 行，Pin = 当前 policy-3，`approved_at=1798113075`，`approver=h3-human:LIBRAVION-H3-PROVIDER-ADMISSION-001`（未改写）
- `recovery`：（1, `<BOOT_UUID_PRE_REBOOT_PREFIX_REDACTED>…8ba2`）、（2, `<BOOT_UUID_POST_REBOOT_PREFIX_REDACTED>…acca`）
- `request`：0 行
- 账本摘要：`<POST_H3R_RECOVERY_LEDGER_SHA256_REDACTED>`

---

## 7. 与 R1-R（generation 1）恢复的对比：本次信任强度更高

| 维度 | R1-R（generation 1） | H3-R（generation 2） |
| --- | --- | --- |
| `pin_match` | `legacy-device-renumbering-compatibility` | **`identical`** |
| `stored_device` | 旧设备号（已重编号） | `null` |
| `historical_volume_uuid_verified` | `false` | **`true`** |
| 恢复依据 | 历史 Pin 与现场核验 Pin **不同**，只能靠设备号重编号兼容解释 | 账本 Pin 与现场核验 Pin **逐字节相同** |

gen2 是在 H3 会话中以当前 policy-3 建立的，账本里存的本来就是「当下正确的」Pin，
所以重启后现场重新核验得到的 Pin 与之完全一致 —— 这是**精确等值**，不是兼容兜底。

---

## 8. 恢复 ≠ 准入：本次恢复没有产生任何准入凭据

`reconcile` 只做了两件事：`INSERT INTO recovery(generation, new_boot)` 与
`UPDATE runtime SET lease='RECOVERED_BY_VERIFIED_REBOOT'`。它没有：

- 写 `approval`（单槽审批行原样保留，仍指向当前 policy-3 Pin）；
- 写新 Pin、改写历史 Pin 或历史 `boot`；
- 触碰认证域、`config.toml`、Keychain；
- 启动 Provider、发送任何模型请求；
- 把 `descendants` 从 `UNKNOWN` 改写为「已退出」。

因此 gen1 与 gen2 **都仍处于** `descendants=UNKNOWN`；`CHAT_ONLY_QUIESCED` 未落地。

---

## 9. 给战略层的三点回答

1. **新代次下恢复的信任关系**：**`identical`（v3→v3 精确等值）**，
   `historical_volume_uuid_verified=true`，`stored_device=null`。
   不同于 R1-R 的 legacy 兼容分支 —— 本次不需要任何兼容解释。
2. **恢复后的租约 / 世代状态**：`runtime` 仍为 2 行（未新建世代），
   generation 1 与 generation 2 **均为** `RECOVERED_BY_VERIFIED_REBOOT`；
   `recovery` 2 行（gen1→`<BOOT_UUID_PRE_REBOOT_PREFIX_REDACTED>…`、gen2→`<BOOT_UUID_POST_REBOOT_PREFIX_REDACTED>…`）；`approval` 仍 1 行；`request` 0 行。
3. **是否还需要新的人工审批**：`approval` 行持有的正是当前 policy-3 Pin，
   且现场核验 Pin 与其逐字节一致（G/C3d 已现场核验），因此**在账本状态层面**，
   现有审批可直接复用、无需重签。但**准入链路的启动仍需另行裁决**：
   H3 授权文件的预算为 `appServerStart=1 / modelRequest=0 / newGeneration=1 / oauth=0`，
   该预算已在 H3 执行中用尽，`window` 为 1 小时且已过期。
   换言之：恢复后**账本可被信任**，但要再次启动 Provider 或请求模型，
   必须先由战略层签发**新的**人类授权（含新时间窗与新预算），
   不得把本次恢复当作准入凭据。

---

## 10. 仍然开放、且本阶段**未获授权**的遗留项

| 编号 | 内容 | 现状 |
| --- | --- | --- |
| R2-A | 辅助进程树完整退出证明与 `CHAT_ONLY_QUIESCED` 落地 | 仍为 `UNKNOWN`；恢复**不**补此证明 |
| R2-B | 契约中 scope `policy` 字段语义澄清 | 未处理；`policy:2` 仍按冻结契约视为 scope 契约版本 |
| R2-C | 卷 UUID 锚跨真实重启稳定性 | **本轮获实证**：scope 摘要重启前后一致（`<SCOPE_SHA_PREFIX_REDACTED>…`），卷锚未漂移 |

---

## 11. 证据清单

本地（受限）：

| 文件 | 内容 |
| --- | --- |
| `restricted/h3r-recovery-receipt.json` | 恢复收据原文（0600） |
| `PROVIDER-H3R-REBOOT-RECOVERY-CHECKPOINT.md` | 重启前检查点（0600） |
| `PROVIDER-H3R-RECOVERY-RECEIPT.md` | 本收据（0600） |
| `logs/h3r-recovery-precheck.json` / `.log` | 前置门禁 50 项 |
| `logs/h3r-recovery-timestamp.txt` | 执行时刻、代次、现场取数摘要 |
| `logs/h3r-recovery-stdout.log` / `-stderr.log` | 恢复命令原始输出（stderr 空） |
| `logs/h3r-recovery-postverify.json` / `.log` | 恢复后核验 40 项 |
| `logs/h3r-recovery-summary.json` | 机器可读汇总 |
| `logs/h3r-codex-state.json` | 重启后现场 scope / 账本报告 |

公开（脱敏后入仓）：

| 文件 | 内容 |
| --- | --- |
| `docs/engineering/provider-trust-fix-001/PROVIDER-H3R-RECOVERY-RECEIPT.md` | 本收据的脱敏副本 |
| `docs/engineering/provider-trust-fix-001/evidence/h3r-recovery-summary.json` | 公开投影汇总 |
| `docs/engineering/provider-trust-fix-001/evidence/h3r-recovery-postverify.json` | 公开投影核验结果 |