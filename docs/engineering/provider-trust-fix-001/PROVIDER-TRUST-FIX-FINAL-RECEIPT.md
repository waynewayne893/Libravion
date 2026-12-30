# PROVIDER-TRUST-FIX-FINAL-RECEIPT.md

**任务**：`LIBRAVION-ENG-MAC-001-PROVIDER-TRUST-FIX-001`（Phase D-FIX-002 + Phase E）
**执行者**：MiniMax Code · M3.1 Flash
**最终状态**：**`READY_FOR_RECOVERY_RETRY_REVIEW`**

---

## 1. 交付链（从基线到最终候选）

| 阶段 | 提交 | 性质 | 结果 |
|---|---|---|---|
| Baseline | `7f6535831a610735833023c5a978149e1082c14f` | 起点 | — |
| Phase C 实现 | `b997cfa792d1200b3315bcb3d43e969de39bb02b` | 生产实现 Candidate | 403 / 0 / 3 |
| Phase D 审查 | `12d1fea171154ad2055b0dd78955588d286b2fac` | M4 安全审查证据 | `SECURITY_REVIEW_FIX_REQUIRED`（2 中 + 5 低） |
| Phase D-FIX-001 | `7893b2f23a03aafec8e89db88ec2fc51ab4a4399` → `a1de82ecf792c59bdbedd5eda78173e243f3fd57` | D3-1 / D4-1 / D4-2 / D4-4 修复 | 416 / 0 / 3 |
| Phase D-FIX-001 复审 | `842e5ac467beb9add5e5072d992331c31364ffdd` | M4 定向复审 | `SECURITY_REVIEW_FIX_REQUIRED`：**D-FIX-R1**（低，测试专用） |
| **Phase D-FIX-002** | **`a0bdb79a771eb634c2adaeb3240830a02150c86b`** | D-FIX-R1 / D4-2 修复（**仅测试源码**） | 421 / 0 / 3，连续三轮稳定 |
| **Phase E** | 本证据提交 | 真实恢复前**只读**准入准备 | `READY_FOR_RECOVERY_RETRY_REVIEW` |

---

## 2. 四个复审维度的最终关闭状态

| 维度 | 状态 | 关闭依据 |
|---|---|---|
| **D3-1** 重复 JSON 键拒绝 | ✅ 关闭 | 严格读取器在 Map 折叠前按**解码后**键记录重复（含等价转义）；同值/异值重复键、嵌套对象一律拒绝；`compare_pins`/`compare_legacy_pins` 未改动；接受条件不变的独立论证成立；合成 Recovery 拒绝后快照与账本摘要均不变 |
| **D4-1** TOCTOU 实际拒绝路径 | ✅ 关闭 | 判定提炼为生产规则 `entry_unchanged`/`metadata_unchanged`，`manifest()` 与测试共用；换 inode / 元数据变化 / 开前换 inode 均触发生产文案；三个注入入口全部 `#[cfg(test)]` 且 Release 产物字节级确认不存在；无新生产绕过路径 |
| **D4-2** 锁竞争处理 | ✅ 关闭（本轮） | D-FIX-001 的重试因比对 Debug 形式而**从未生效**（M4 复审 D-FIX-R1）；D-FIX-002 改为**类型化判定**，5 项确定性专项测试证明：真实锁竞争**确实进入**重试分支、预算内释放后成功、**超过预算后明确失败**、非锁错误**零重试**、安全拒绝**不被掩盖**；预算仍为 200 × 10ms；互锁断言恢复为不重试 |
| **D4-4** T-29 定义一致性 | ✅ 关闭 | 计划 v1.2 §4.5 与测试矩阵 §7 逐字一致；`p5_12_official_profile_fails_closed_without_synthetic_bypass` 实际存在并通过；debug probe 编译 exit 0；两处变更记录保留 |

**无未关闭的中 / 高等级缺陷。** 剩余均为信息级观察或按指令记录的后续验证项。

---

## 3. Phase E 结论（只读）

| 阶段 | 结论 |
|---|---|
| E1 固定恢复候选 | 生产源码与已审 Candidate `7893b2f` 逐字节一致；本轮仅改测试源码与文档；原 Release 产物摘要一致、10 项诊断标记全部 ABSENT |
| E2 真实环境只读核验 | 全部通过：Ledger 摘要 `<SHA256_REDACTED>`（前后一致）、`integrity_check=ok`、generation=1、QUARANTINED、UNKNOWN 历史保留、recovery=0、request=0、历史 policy-2 Pin 未改、boot 已变化、scope 与锁定配置一致、权限正确、**无活动 Provider 进程与锁冲突**、认证域资产齐备（未读内容） |
| E3 运行时信任预检 | 官方安装通过冻结契约只读检查（版本 / 主程序摘要 / 包清单摘要 / codesign team+leaf）；当前 v3 Pin 与历史 v2 Pin 满足**严格 legacy 兼容性**；复算自校验与存储 Pin 逐字节相等；预期关系 `LEGACY_DEVICE_RENUMBERING_COMPATIBILITY`、`historical_volume_uuid_verified=false` |
| E4 恢复执行检查点 | debug recovery probe 已构建（arm64，SHA `d0de4fe7…a3da`）；完整命令与参数写入**本地受限** `PROVIDER-RECOVERY-RETRY-CHECKPOINT.md`，**未执行** |

**真实 Recovery 未执行，等待战略层单独授权。**

---

## 4. 最终 SHA 与链接

| 项 | 值 |
|---|---|
| 生产源码 Candidate（已复审） | `7893b2f23a03aafec8e89db88ec2fc51ab4a4399` |
| **Final Source Candidate** | **`a0bdb79a771eb634c2adaeb3240830a02150c86b`** |
| Evidence Commit SHA | 由交付记录给出（仅含脱敏文档与证据） |
| Remote Branch HEAD SHA | 由交付记录给出 |
| Release 产物 SHA-256 | `5e7ce72cccb528e4db82902eb223709f371d84b105dee80112a42e29998197e4`（arm64） |
| debug recovery probe SHA-256 | `d0de4fe7473de7668a79338d611478af5e306d55a5f18e6feba63fbfe413a3da`（arm64） |

- 分支：<https://github.com/waynewayne893/Libravion/tree/minimax/macos-provider-trust-fix-001>
- Fix Source Candidate：<https://github.com/waynewayne893/Libravion/commit/a0bdb79a771eb634c2adaeb3240830a02150c86b>
- M4 定向复审：<https://github.com/waynewayne893/Libravion/commit/842e5ac467beb9add5e5072d992331c31364ffdd>
- D-FIX-001 修复：<https://github.com/waynewayne893/Libravion/commit/7893b2f23a03aafec8e89db88ec2fc51ab4a4399>

---

## 5. 交付物清单

| 文件 | 位置 | 说明 |
|---|---|---|
| `PROVIDER-TRUST-FIX-D-FIX-002-RECEIPT.md` | 本地 + 仓库公开副本 | 本轮修复收据 |
| `PROVIDER-TRUST-FIX-FINAL-RECEIPT.md` | 本地 + 仓库公开副本 | 最终收据（本文件） |
| `PROVIDER-TRUST-FIX-RECOVERY-READINESS-REPORT.md` | 本地 + 仓库公开副本 | 脱敏恢复准入报告 |
| `PROVIDER-RECOVERY-RETRY-CHECKPOINT.md` | **仅本地受限** | 完整恢复命令与参数（**不上传**） |
| `logs/phase-dfix-002-*.log`、`logs/phase-e-*.json` | 仅本地 | 原始证据（未脱敏） |
| `scripts/phase_e_readonly_admission.py`、`scripts/phase_e_trust_precheck.py` | 仅本地 | 可复现的只读核验脚本 |
| `evidence/phase-e-readonly-admission.json`、`evidence/phase-e-trust-precheck.json` | 仓库公开 | 脱敏证据 |
| `SHA256SUMS-PUBLIC.txt` | 仓库公开 | 公开清单（已更新） |

---

## 6. 剩余风险与后续验证项

| ID | 事项 | 状态 |
|---|---|---|
| R2 | 卷 UUID 锚跨**真实重启**稳定性 | **仍未实测**；本轮 legacy 恢复不依赖 R2；失败模式 fail-closed |
| — | 真实 Recovery | **未执行**，等待战略层单独授权 |
| — | 设备号变化的拒绝路径 | 合成注入，已明确标注 |
| O-1 | 整树 `manifest()` 遍历中途变化的端到端断言 | 后续验证项（本轮不实施） |
| R7-1 | 「改审计 dev 后重新序列化 pin 不变」的字面断言 | 后续验证项（本轮不实施） |
| D4-3 | Phase C 首轮编译错误日志 | 缺失且未补造，如实保留 |
| — | 其他 Provider 适配、生产信任契约重构 | 不在本轮范围 |

---

## 7. 权限边界遵守声明

本轮**未**修改生产源码（仅 `tests.rs`）、未修改真实 Ledger、认证域或 Keychain；
**未**执行真实 Recovery、Codex Provider、OAuth、重新认证、模型请求或系统重启；
**未**启动 H3 / R2 / H4 / Wave 2 / Track B；
**未** force push、创建 PR、merge、tag、release 或修改 `main`（`origin/main` 保持 `264eb75…116b0`）。
