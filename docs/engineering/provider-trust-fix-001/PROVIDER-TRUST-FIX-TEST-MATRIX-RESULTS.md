# PROVIDER-TRUST-FIX-TEST-MATRIX-RESULTS.md

**任务**：`LIBRAVION-ENG-MAC-001-PROVIDER-TRUST-FIX-001`（Phase C · 测试矩阵结果）
**Baseline**：`7f6535831a610735833023c5a978149e1082c14f` → **Candidate**：`b997cfa792d1200b3315bcb3d43e969de39bb02b`
**分支**：`minimax/macos-provider-trust-fix-001`（未推送）
**契约版本**：`RUNTIME-TRUST-IDENTITY-CONTRACT.md` v1.1
**回归日志**：`logs/phase-c-full-rust-test-final.log`（exit 0）

## 0. 汇总

| 指标 | 基线 | 本轮 | 结果 |
|---|---|---|---|
| 全量 Rust 测试 | 376 passed / 0 failed / 3 ignored | **403 passed / 0 failed / 3 ignored** | exit **0** |
| 新增契约测试 | — | **27** | 全部 ok |
| 修改的既有测试 | — | 1（`provider_storage_state_works_with_verified_reboot_recovery` 的合成 pin 字面量） | ok |
| 降低断言 / 扩大 ignore / 删除用例 | — | **0 / 0 / 0** | — |

> 说明：契约 v1.0 时代的 T-08、T-17、T-18 在 v1.1 中已废止（审计块不再进入 Pin），其安全意图分别由 T-05、R7-1、R7-2 承载，见下表「v1.1 状态」列。

---

## 1. 决策身份与审计隔离（T-01…T-05）

| ID | 测试函数 | 输入 | 预期 | 结果 |
|---|---|---|---|---|
| T-01 | `trust_pin_v3_shape_is_frozen` | fixture 安装树 `trust::inspect` | `policy==3`；键集恰为 **9** 键；无 `device` 键；槽 0 为规范大写 UUID；row[2] 为 64 位摘要；`audit.entries` 等于条目数；`audit.volume_uuid` 等于根锚 | **PASS** |
| T-02 | `trust_pin_is_byte_stable_between_inspections` | 同一 fixture 连续两次 `inspect` | 两次 Pin **逐字节相同**，审计一致 | **PASS** |
| T-03 | `trust_anchor_parser_fails_closed` | 构造缓冲：长度字段 20/24/0、截断缓冲、全零 UUID | 合法缓冲 → 规范 UUID；其余 → `Err`；小写/非法字符 → 非规范 | **PASS** |
| T-04 | `trust_uniformity_check_rejects_foreign_device_or_volume` | `check_uniform` 传同/异 dev、异锚 | 同 dev+同锚 → Ok；异 dev → 拒绝；异锚 → 拒绝 | **PASS** |
| T-05 | `trust_pin_never_carries_device_audit` | Pin 与 `DeviceAudit` | Pin 无 `device` 键；任何 identity 元素、任何根级字段都 ≠ `st_dev`；合成的 v2 串含设备号而 v3 串不含 | **PASS** |

## 2. 比较函数接受路径（T-06、T-07）

| ID | 测试函数 | 输入 | 预期 | 结果 |
|---|---|---|---|---|
| T-06 | `trust_compare_accepts_identical_v3` | `compare_pins(v3, v3)` | `PinMatch::Identical` | **PASS** |
| T-07 | `trust_compare_accepts_legacy_device_renumbering` | stored = 由 v3 派生的 policy-2 串（dev 减 1），current = v3 | `LegacyDeviceRenumbered{stored_dev, volume_uuid}`，且与审计一致 | **PASS** |

## 3. 比较函数拒绝矩阵（T-09…T-19、R7-2、R7-3）

| ID | 测试函数 | 输入（逐一变异） | 预期 | 结果 |
|---|---|---|---|---|
| T-09 | `trust_compare_rejects_unknown_policy` | policy=1 / 4 / 字符串 / 缺失键 | 全部拒绝 | **PASS** |
| T-10 | `trust_compare_rejects_foreign_key_sets` | 增 `device` 键（两侧）、删 `version` 键 | 全部拒绝（键集≠9） | **PASS** |
| T-11 | `trust_compare_rejects_malformed_pins` | `{`、`[]`、`null`、`""`、`{}` | 全部拒绝 | **PASS** |
| T-12 | `trust_compare_rejects_manifest_shape_changes` | 改路径、交换条目顺序、删条目、目录/文件行形状互换 | 全部拒绝 | **PASS** |
| T-13 | `trust_compare_rejects_content_changes` | 改任一文件摘要 | 拒绝 | **PASS** |
| T-14 | `trust_compare_rejects_every_protected_identity_field` | 槽 1..10 **逐槽**（ino、size、ctime、ctime_nsec、mtime、mtime_nsec、uid、gid、mode、nlink）各改一次，分别对 v3/v3 与 legacy 两条路径 | 20 个变异全部拒绝 | **PASS** |
| T-15 | `trust_compare_rejects_wrong_field_types` | 槽值改为浮点/字符串/null/布尔 | 全部拒绝 | **PASS** |
| T-16 | `trust_compare_rejects_non_uniform_or_invalid_anchors` | 历史 dev 非 uniform、槽 0 写成非 UUID 字符串、锚不统一 | 全部拒绝 | **PASS** |
| T-19 | `trust_compare_rejects_other_policy_combinations` | stored=2/current=2（相同与不同 dev） | 全部拒绝 | **PASS** |
| **R7-2** | `trust_compare_rejects_v3_volume_uuid_change` | v3→v3 仅卷 UUID 锚不同 | 拒绝（双向） | **PASS** |
| **R7-3** | `trust_compare_rejects_v3_protected_field_change` | v3→v3 槽 1..10 逐槽、路径、根级 `version` | 全部拒绝 | **PASS** |

> v1.1 已废止项：T-08（v1.0 的 `device` 块篡改不影响判定）→ 审计块已不在 Pin 内，安全意图由 **T-05 + R7-6** 承载；T-17（`device` 块自洽）→ 由 **T-01/T-05** 承载；T-18（v3 卷锚不同必须拒绝）→ 并入 **R7-2**。

## 4. 即时安全检查（R7-4）与准入（R7-7、T-25）

| ID | 测试函数 | 输入 | 预期 | 结果 |
|---|---|---|---|---|
| **R7-4** | `trust_toctou_metadata_keeps_device_and_inode` | `raw_meta` 与 Pin identity 对照同一文件 | `raw_meta` 长度 11、槽 0=`st_dev`、槽 1=`ino`；identity 槽 0 为锚字符串且槽 1..10 与 `raw_meta` 逐位相同；`audit.st_dev` 与真实 dev 相同 | **PASS** |
| **R7-7** | `ledger_begin_accepts_v3_pin_after_device_renumbering` | 全新 ledger，approval 存 v3 Pin | `Ledger::begin` **成功**（精确等值门禁保持且不因设备号误拒）；审计 dev 与真实 dev 一致 | **PASS** |
| T-25 | `legacy_pin_is_not_an_admission_credential` | 全新 ledger，approval 先存 legacy Pin、再存 v3 Pin | legacy 下 `begin` → `Err("缺少可信准入")`；v3 下 `begin` → 成功 | **PASS** |

## 5. 恢复路径（T-20…T-24）

| ID | 测试函数 | 输入 | 预期 | 结果 |
|---|---|---|---|---|
| T-20 | `recovery_legacy_pin_is_accepted_without_rewrite` | approval+runtime 存 policy-2 Pin（dev=<ST_DEV_OLD>），以 v3 Pin 恢复 | `recovered`；`pin_match="legacy-device-renumbering-compatibility"`；`stored_device=Some(<ST_DEV_OLD>)`；**`historical_volume_uuid_verified=false`**；`stored_pin_sha256` 等于历史 Pin 摘要；ledger `pin` **未变**；`recoveryCount=1`；lease=`RECOVERED_BY_VERIFIED_REBOOT`；integrity ok | **PASS** |
| T-21 | `recovery_rejects_changed_identity_without_side_effects` | 以被改动的 current Pin 恢复 | 错误文案**恰好** `目标 ledger 运行时身份不匹配`；ledger 快照与文件 SHA **完全不变** | **PASS** |
| T-22 | `recovery_rejects_approval_runtime_pin_disagreement` | approval=legacy、runtime=v3 | 同一错误文案；ledger 不变 | **PASS** |
| T-23 | `recovery_replay_keeps_the_identical_path` | 同 boot 重放 | `already_recovered`、`pin_match="identical"`、`stored_device=None`、`recoveryCount` 仍为 1 | **PASS** |
| **R7-5** | `recovery_v3_recovery_uses_the_identical_path` | v3 Pin 的正常恢复 | `recovered`、`pin_match="identical"`、`stored_device=None`、**`historical_volume_uuid_verified=true`**、`stored_pin_sha256==pin_sha256`、ledger `pin` 未变 | **PASS** |
| **R7-6** | `recovery_audit_fields_do_not_change_the_decision` | 同一 fixture 先后以默认审计与篡改审计（dev+7、entries+3）恢复 | 判定字段完全一致（`pin_match`、`pin_sha256`、`stored_pin_sha256`、`lease_after`、`recovery_new_boot`、`stored_device`、`historical_volume_uuid_verified`）；仅审计字段不同 | **PASS** |
| T-24 | 既有门禁回归：`recovery_same_boot_is_rejected_without_mutation`、`recovery_invalid_boot_and_caller_supplied_boot_are_rejected`、`recovery_target_mismatch_is_rejected_without_mutation`、`recovery_current_resource_conflict_is_rejected`、`recovery_transaction_failure_rolls_back_at_both_writes`、`recovery_replay_is_idempotent_and_does_not_append_twice`、`recovery_new_boot_succeeds_and_preserves_unknown_history` | 同 boot、非法 boot、伪造 CLI `--boot`、错 generation/scope/ledger SHA、目录锁占用、事务注入失败、重放 | 既有拒绝语义与文案保持不变；失败路径零副作用；历史字段（含 `pin`）未被改写 | **PASS**（全部 ok） |

## 6. 既有与跨模块回归（未削弱）

| 既有测试 | 覆盖点 | 结果 |
|---|---|---|
| `provider_storage_state_works_with_verified_reboot_recovery` | 持久化认证域上的既有 verified-reboot 恢复逻辑（合成 Pin 已改为契约 9 键形状，语义未变） | **PASS** |
| `multi_turn_slot_reuse_scoped_close_reopen`、`fingerprint_replace_wrapper_permissions_and_readmission` | 租约生命周期、指纹复核与再准入 | **PASS** |
| `p5_12_official_profile_fails_closed_without_synthetic_bypass` | `Profile::Official` 仍然 fail-closed | **PASS** |
| 其余 373 项既有测试 | 全量无回归 | **PASS** |

## 7. 构建与安全门禁（T-26…T-29）

| ID | 检查 | 预期 | 结果 |
|---|---|---|---|
| T-26 | 全量 `cargo test --offline --locked` | exit 0；403/0/3（基线 376/0/3） | **PASS**（exit 0） |
| T-27 | 默认 ARM64 Release + 字节级标记扫描 | 构建 exit 0；10 个诊断入口标记全部 ABSENT | **PASS**（binary SHA-256 `e865febb…82f0`） |
| T-28 | `RUSTFLAGS='--cfg h1_handshake_probe' cargo check --release` | exit 101 且命中既有 `compile_error!` | **PASS**（exit 101） |
| T-29 | 既有生产门禁测试（如 `p5_12_official_profile_fails_closed_without_synthetic_bypass`）**且** 诊断 probe（debug）编译 exit 0 | 两项同时通过 | **PASS**（既有门禁测试在最终回归中 ok；probe debug check exit 0） |

---

## 8. 未覆盖与未实测（明确声明）

1. **卷 UUID 锚的跨重启稳定性未实测**（禁止重启）。实现为 fail-closed：若锚变化，v3 精确等值失败 → 恢复被拒，不静默削弱。
2. **真实 Recovery 未执行**：本轮所有恢复验证均在合成夹具内完成；真实 `--recover` 需战略层单独授权并在重试前重新只读核验。
3. **未触及** Keychain、OAuth、Codex 进程、真实认证凭据。
4. 契约文档中「键集恰为 8 键」为笔误（枚举清单本身即 9 个键名），本轮已更正为 9 键，键集合未变。

---

## 9. 变更记录（Phase D-FIX-001）

| 项 | 变更 | 原因 |
|---|---|---|
| T-29 定义 | 统一为「既有生产门禁测试继续通过 **且** 诊断 probe（debug）编译 exit 0」，与实施计划 v1.2 §4.5 一致 | M4 安全审查 **D4-4** |
| T-11 | 新增 8 项对抗性断言（重复键：stored / current / 同值 / 异值 / 转义等价 / 正常 legacy / 正常 v3 / 重复键恢复零副作用） | M4 安全审查 **D3-1** |
| R7-4 | 新增 5 项端到端断言（换 inode 拒绝 / 元数据变化拒绝 / 正常通过 / 开前换 inode 拒绝 / 设备号合成注入） | M4 安全审查 **D4-1** |
| D4-2 | 恢复测试块与共享夹具的账本打开改用既有有界重试（**更正：该重试在本轮中从未吸收任何锁竞争，匹配条件使用了错误的显示形式；已由 Phase D-FIX-002 修复**） | M4 安全审查 **D4-2**（首轮全量回归实测复现） |

> 本轮逐项断言与原始结果见 `PROVIDER-TRUST-FIX-D-FIX-001-TEST-RESULTS.md`；全量回归 **416 passed / 0 failed / 3 ignored**（上一轮 403 / 0 / 3）。
