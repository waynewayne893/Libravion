# PROVIDER-TRUST-FIX-001 · 公开证据边界说明

本目录是 Phase D（M4 安全审查）的公开、脱敏证据归档，随
@@BT@@minimax/macos-provider-trust-fix-001@@BT@@ 分支提交。

## 1. 已上传（公开、脱敏）

| 文件 | 内容 |
|---|---|
| @@BT@@PROVIDER-TRUST-FIX-M4-SECURITY-REVIEW.md@@BT@@ | M4 唯一主报告（D1–D5 逐项结论、缺陷、源码位置、覆盖映射、最终状态） |
| @@BT@@RUNTIME-TRUST-IDENTITY-CONTRACT.md@@BT@@ | 冻结信任契约 v1.1（脱敏副本） |
| @@BT@@PROVIDER-TRUST-FIX-IMPLEMENTATION-PLAN.md@@BT@@ | 实施计划 v1.1（脱敏副本） |
| @@BT@@PROVIDER-TRUST-FIX-MODEL-HANDOFF.md@@BT@@ | 模型交接 v1.1（脱敏副本） |
| @@BT@@PROVIDER-TRUST-FIX-IMPLEMENTATION-RECEIPT.md@@BT@@ | Phase B–C 实现收据（脱敏副本） |
| @@BT@@PROVIDER-TRUST-FIX-TEST-MATRIX-RESULTS.md@@BT@@ | 测试矩阵与结果（脱敏副本） |
| @@BT@@evidence/test-summary.txt@@BT@@ | 全量回归计数、新增测试逐项结果、各轮迭代结果（无路径） |
| @@BT@@evidence/release-gates.txt@@BT@@ | Release 标记扫描、probe 门禁、产物摘要（无路径） |
| @@BT@@evidence/phase-d-ledger-readonly.json@@BT@@ | 真实 Ledger 结构只读核验（真实摘要已脱敏） |
| @@BT@@evidence/phase-d-scope-readonly.json@@BT@@ | 锁定配置与 scope 只读重建比对（真实摘要已脱敏） |
| @@BT@@SHA256SUMS-PUBLIC.txt@@BT@@ | 本目录全部文件的 SHA-256 清单 |

## 2. 脱敏规则

- 个人目录与用户名 → @@BT@@<HOME>@@BT@@ / @@BT@@<USER>@@BT@@
- 卷 UUID、启动代次 UUID、st_dev、uid/gid → @@BT@@<VOLUME_UUID_REDACTED>@@BT@@ / @@BT@@<BOOT_UUID_REDACTED>@@BT@@ / @@BT@@<ST_DEV_OLD>@@BT@@ / @@BT@@<ST_DEV_NEW>@@BT@@ / @@BT@@<UID_REDACTED>@@BT@@ / @@BT@@<GID_REDACTED>@@BT@@
- 真实 Ledger、真实 Pin、真实 config、真实 scope 的摘要与其前缀 → @@BT@@<SHA256_REDACTED>@@BT@@ 及各 @@BT@@<*_PREFIX_REDACTED>@@BT@@
- 保留：Git 提交 SHA（Baseline / Candidate）、官方包的公开常量、Release 产物摘要、合成测试 UUID、测试计数与测试名

## 3. 未上传（保留在本机受限证据目录）

| 未上传内容 | 原因 |
|---|---|
| 真实 Ledger 数据库或其任何副本 | 公开仓库安全边界禁止 |
| 真实运行时 Pin 原始清单（51 条目完整 JSON） | 公开仓库安全边界禁止 |
| 认证域文件（auth.json*、auth.lock、installation_id、config.toml、sqlite/、log/、tmp/） | 私有配置与认证域文件禁止上传 |
| OAuth Token / 认证 URL / API Key / Keychain 内容 | 凭据禁止上传（本轮亦未读取） |
| 未脱敏的完整测试/构建日志（含本地路径、编译输出） | 含个人目录与环境信息；已派生为脱敏摘要 |
| 完整环境转储 | 公开仓库安全边界禁止 |
| scripts/ 下的只读核验脚本与原始输出 | 含本机绝对路径；其结论已写入本目录 |

## 4. 权威性说明

- 本目录为脱敏副本；权威原始文档与原始日志保留在本机
  @@BT@@<HOME>/Desktop/Libravion/macos-development/PROVIDER-TRUST-FIX-001/@@BT@@，
  其完整性由本机 SHA256 清单保证。
- 源码 Candidate 未被修改：本提交仅新增 @@BT@@docs/engineering/provider-trust-fix-001/@@BT@@，
  @@BT@@apps/desktop/src-tauri/src@@BT@@ 与固定 Candidate 逐字节一致。

## 5. H3-A 追加归档（PROVIDER-H3-ACCOUNT-BILLING-002）

| 文件 | 内容 |
|---|---|
| `PROVIDER-H3-ADMISSION-CHECKPOINT.md` | H3-A 只读核验（22/22 门禁）、恢复后 Ledger 状态、policy-3 新审批入口的源码枚举与判定、所需新增工程实现、人工授权草案、剩余风险 |
| `PROVIDER-H3-ACCOUNT-BILLING-PLAN.md` | H3-B ~ H3-E 的实际协议面、执行步骤、预算与 fail-closed 判定 |
| `evidence/h3a-admission-check.json` | H3-A 机器可读核验结果（真实摘要、UUID、Keychain 账户、进程号已脱敏） |

追加脱敏项：Keychain 账户名 → `<KEYCHAIN_ACCOUNT_REDACTED>`；历史进程号 → `<PID_REDACTED>`；
恢复后 / 恢复前 Ledger、存储 Pin、当前 policy-3 Pin、scope、config 的完整摘要 → 各自的 `<*_SHA256_REDACTED>` 标记。
本轮**未**上传：真实 Ledger、副本 Pin、认证数据、Keychain 秘密、未脱敏运行时日志。

## 6. H3-B ~ H3-E 执行归档（PROVIDER-H3-ACCOUNT-BILLING-002 续）

| 文件 | 内容 |
|---|---|
| `PROVIDER-H3-ACCOUNT-BILLING-RECEIPT.md` | H3-B ~ H3-E 执行收据：E-1/E-2/E-3 实现与裁决、账户与认证复用、模型目录、额度门禁、有界关闭、预算与剩余风险 |
| `evidence/h3-execution-summary.json` | 账户、计费、模型目录与关闭证据的公开投影（无账户标识、无凭据、无原始配置响应） |
| `evidence/h3-postverify.json` | 执行后独立只读核验（16 项门禁） |

追加脱敏项：账户与用户标识掩码 → `<ACCOUNT_ID_MASKED_REDACTED>` / `<USER_ID_MASKED_REDACTED>`；邮箱域 → `<EMAIL_DOMAIN_REDACTED>`；审批后与会话后的账本摘要 → 各自的 `<*_LEDGER_SHA256_REDACTED>`。

## 7. H3-R 真实重启后正式恢复归档（PROVIDER-H3R-REBOOT-RECOVERY-001）

| 文件 | 内容 |
|---|---|
| `PROVIDER-H3R-RECOVERY-RECEIPT.md` | 真实重启后的正式恢复收据：前置门禁 50/50、恢复 exit 0（`identical` 信任关系）、恢复后核验 40/40、账本快照、与 R1-R 恢复的信任强度对比、恢复≠准入的边界、遗留项 |
| `evidence/h3r-recovery-summary.json` | 机器可读恢复汇总（重启前后代次、租约迁移、信任判定、账本摘要轨迹、不变量） |
| `evidence/h3r-recovery-precheck.json` | 恢复前只读门禁结果（50 项） |
| `evidence/h3r-recovery-postverify.json` | 恢复后独立只读核验结果（40 项） |

追加脱敏项：重启后系统代次 → `<BOOT_UUID_POST_REBOOT_REDACTED>`；恢复后账本摘要 → `<POST_H3R_RECOVERY_LEDGER_SHA256_REDACTED>`；恢复时设备号 → `<ST_DEV_H3R>`。## 8. Phase B-1 追加归档（PROVIDER-R2-LIFECYCLE-001 Phase B-1）

| 文件 | 内容 |
|---|---|
| `PROVIDER-R2-B1-IMPLEMENTATION-RECEIPT.md` | B-1 实现收据：基线与身份核验、WP-B1-1..5 映射、`lifecycle.rs` 设计、I-01..I-27 与 STOP-1..STOP-17 逐条自检、G-1..G-13 门禁、Release 产物同环境 A/B 归因、真实账本前后只读核验、剩余风险与未实现事项 |
| `PROVIDER-R2-B1-TEST-RESULTS.md` | B-1 测试结果：回归计数对比、12 个新增测试逐项、B-1 专项 / Scope 回归 / MAC-TD-007 / 全量回归 / 构建门禁的退出码与计数 |
| `MAC-TD-007-REPRODUCTION-REPORT.md` | MAC-TD-007 合成复现报告：根因代码路径、两条触发路径、10/10 捕获行、独立契约探针（exit 1）、可达性评估、未修复登记与后续修复方向（仅登记） |
| `evidence/b1-release-gates.txt` | B-1 构建与安全门禁摘要（G-1..G-4、G-2/G-13 扫描、Release 产物 A/B 归因、真实账本只读核验） |
| `evidence/b1-mac-td-007-captured.json` | MAC-TD-007 复现捕获的 10 行账本行（仅 fixture 模式名与账本字段值） |
| `evidence/b1-mac-td-007-probe.txt` | MAC-TD-007 独立契约探针输出与非零退出码（失败证据） |
| `evidence/mac-td-007-verify.py` | 独立契约探针脚本（只读 JSONL，不接触仓库、账本与凭据） |

追加脱敏项：真实 provider 账本摘要 → `<LEDGER_SHA256_REDACTED>`（仅保留后缀 `c12a`）；
Release / debug 产物摘要与 A/B 归因摘要按既有规则保留；测试名、fixture 模式名与计数保留。

本轮**未**上传：真实 Ledger、副本、认证数据、Keychain 秘密、未脱敏的原始构建与测试日志
（含本机绝对路径与编译输出，保留在本机受限证据目录 `logs/`）。

本轮源码变更范围：`apps/desktop/src-tauri/src/native/chat/lifecycle.rs`（新增）、
`apps/desktop/src-tauri/src/native/chat/mod.rs`（+1 行）、
`apps/desktop/src-tauri/src/native/chat/tests.rs`（+651 行，仅新增测试）。
Ledger schema、scope、pin、既有 SQL 安全谓词、RPC allowlist 与既有生产生命周期逻辑**逐字未改**；
MAC-TD-007 **已复现、未修复**（本轮无修复授权）。

## 9. Phase B-1 定向修订追加归档（F-1 / F-2 / F-3）

独立评审（Antigravity，R1 / attempt 1）在 [Issue #32 评论 8057902655](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8057902655) 记录 F-1、F-2、F-3 三项发现，Human 在 [Issue #32 评论 8058676495](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8058676495) 授权一次性定向修订。

| 文件 | 内容 |
|---|---|
| `evidence/b1-mac-td-007-captured.jsonl` | MAC-TD-007 的**原始 JSON Lines 捕获**（10 行）；与 `.json` 同源 |
| `evidence/mac-td-007-verify.py` | 独立契约探针，已更新为**同时接受** JSONL 与含 `rows` 数组的 JSON 文档（原版仅按 JSONL 解析，与 `.json` 不兼容 —— F-3） |
| `evidence/b1-mac-td-007-probe.txt` | 探针输出、可直接复制的复现命令与两种输入格式说明 |

修订后的源码范围：`native/chat/lifecycle.rs`（F-1 观察类型私有化、F-2 settle 比较无损化）与
`native/chat/tests.rs`（+2 条负向回归测试）。**生产代码零改动**，`mod.rs` 未改；
默认 Release 产物摘要与修订前**逐字节相同**。MAC-TD-007 **仍未修复**。

## 10. Phase B-2 追加归档（纯决策函数 + MAC-TD-007 原子修复候选）

Human 在 [Issue #32 评论 8062012874](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8062012874) 签发 AUTH-B2，
授权 MiniMax M3.1-Flash 在隔离分支 `minimax/macos-provider-r2-b2-001` 上实施纯决策函数、MAC-TD-007 原子事务修复候选、合成测试与 B-3 设计细化。

| 文件 | 内容 |
|---|---|
| `PROVIDER-R2-B2-IMPLEMENTATION-RECEIPT.md` | B-2 实现收据：纯决策函数设计、原子修复、11 个合成测试与变异检测、门禁与回归、边界遵守、剩余风险 |
| `PROVIDER-R2-B2-TEST-RESULTS.md` | B-2 测试结果：回归计数、11 个新测试、授权点名的六类场景、变异检测、Release 隔离、账本只读核验 |
| `PROVIDER-R2-B3-EXPERIMENT-DESIGN.md` | **B-3 实验设计件（未授权 · 未执行）**：观测面、实验步骤、时序标定方法、资源预算与不可逆披露、停止条件、验收条件、授权清单草案、本设计的已知局限 |
| `evidence/b2-release-gates.txt` | B-2 构建与安全门禁摘要（Release 摘要、标记扫描、B-1 观测面缺席、probe 门禁、回归汇总） |
| `evidence/b2-mac-td-007-captured.jsonl` | MAC-TD-007 **修复后**的原始 JSON Lines 捕获（10 行，`descendants=UNKNOWN`） |
| `evidence/b2-mac-td-007-probe.txt` | 修复后契约探针输出（PASS，exit 0）与修复前后对照 |

本轮源码变更范围：`native/chat/decision.rs`（新增，纯决策，生产编译）、`native/chat/ledger.rs`（+50/−3）、
`native/chat/mod.rs`（+28/−43）、`native/chat/tests.rs`（+337/−17）。
Ledger **schema 未变**，三条 SQL **逐字未改**，历史行**不可改写**，Official 门禁**保持 false**。
`KNOWN_SET_SETTLE_MS` **未**引入生产常量（无实测依据）。
B-3 **未执行**；B-4 / B-5 未启动；未启动真实 Provider、未写真实账本、未合并 / 未打标签 / 未发布。

## 11. Phase B-2 补充研究追加归档（官方 0.179.0 取证 · 隔离架构 · 历史账本方案 · B-3 离线准备 · 对抗性测试）

Human 在 [Issue #32 评论 8062617279](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8062617279) 授权平行 B-2 补充研究。
冻结的 B-2 候选 `dcb601a…`、B-1 分支与 `main` 在本轮**均未**编辑或推送。

| 文件 | 内容 |
|---|---|
| `PROVIDER-R2-OFFICIAL-0179-HELPER-BEHAVIOUR.md` | 官方 Codex 0.179.0 的辅助进程与「脱离会话」行为取证：本地官方包只读检查 + 精确标签 `rust-v0.179.0` 公开源码逐行引用，逐条区分已验证事实与假设 |
| `PROVIDER-R2-RESCAPE-ISOLATION-ARCHITECTURES.md` | R-ESCAPE 的 6 个替代隔离架构与取舍、对照矩阵与推荐组合；结论是**无一能同时满足 H-1..H-4** |
| `PROVIDER-R2-HISTORICAL-LEDGER-INCONSISTENCY-PROPOSAL.md` | 历史异常账本行的处理**提案**：只读检测 + 非持久化投影 + 证据层接受记录；**不做任何写入**，并给出「不建议新增完整性约束」的否定性证据 |
| `PROVIDER-R2-B3-OFFLINE-OBSERVATION-COMPLETENESS.md` | B-3 离线观测完整性的可判定定义、合成工具、采集字段清单与执行前检查单 |
| `PROVIDER-R2-B2-FOLLOWUP-RESEARCH-RECEIPT.md` | 本轮研究汇总收据：五项交付、取证摘要、边界遵守、未决问题与独立安全复核申请 |
| `PROVIDER-R2-B2-FOLLOWUP-TEST-RESULTS.md` | 对抗性测试（10）与离线工具（2）的逐项结果、回归计数对比与未验证事项 |
| `evidence/b2r-research-verification.txt` | 本轮研究核验摘要（官方包事实、feature 键交叉核验结果、回归与对抗结果、冻结目标完整性） |

本轮源码变更范围：仅 `native/chat/tests.rs`（**+373 行，0 删除**，仅测试侧）。
`decision.rs`、`ledger.rs`、`mod.rs`、`lifecycle.rs` 等**生产文件逐字节未改**。
第三方官方源码**仅在本地受限目录**用于核验，**不**复制进本仓库、不发布其内容；文档只引用路径与行号。
未执行 B-3；未启动 Provider；未写真实账本；未引入任何生产阈值。

## 12. Phase B-3 设计 R2 与离线架构研究追加归档（WP1–WP6）

Human 在 [Issue #32 评论 8063791422](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8063791422) 授权 WP1–WP6；
DSH 的 B-2 实施 **PASS**（8062961795）、人类验收**待定**。冻结的 B-2 候选 `dcb601a…` 与上一轮研究 head `e9fb384…` 在本轮**均未**编辑或推送。

| 文件 | 内容 |
|---|---|
| `PROVIDER-R2-B3-EXPERIMENT-DESIGN-R2.md` | **B-3 设计 R2**：逐条消除 DSH 的四项发现——校准与进入门槛分离（settle 阈值改为预注册实验参数与决策规则）、显式化冻结候选上**不可达**的真实启动路径与需**单独授权**的准入前提、放宽为**合法的 fail-closed 落库形态**并对齐 reason 优先级、预注册采样/窗口/最小观测规则与单次运行限度 |
| `PROVIDER-R2-SEATBELT-CAPABILITY.md` | **Apple Seatbelt 能力核验**：以 Apple 随系统分发的手册页为权威（接口已废弃、机制自愿、子进程继承、限制仅在获取 OS 资源时强制），并以本机**一次性离线探针**实测 deny-default 与**官方基策略形态**下 `setsid()` **均成功**；同时明确 Apple 的操作权威清单本轮**未取得**（404／JS 外壳／archive 离线）⇒ **缺证据 ≠ 已证否** |
| `PROVIDER-R2-RESCAPE-ISOLATION-ARCHITECTURES-R2.md` | **替代隔离架构深化**：按代凭据域／进程遏制／能力范围三族，逐项对照危害、迁移成本、兼容性与残余风险；**不作战略接受建议** |
| `PROVIDER-R2-B3-R2-AUDIT-DECISION-PACKET.md` | **面向高阶审计的精简决策包**：15 条证据、6 条反例、6 个未决问题、5 个备选、6 个显式决策门 |
| `PROVIDER-R2-B2-FOLLOWUP-RESEARCH-RECEIPT-R2.md` | 本轮研究汇总收据：WP1–WP6 交付、验证、边界遵守、未决问题与后续分工 |
| `PROVIDER-R2-B2-FOLLOWUP-TEST-RESULTS-R2.md` | 本轮测试结果：4 项新增测试、回归对比、Seatbelt 实测、账本只读与冻结目标完整性 |
| `PROVIDER-R2-T5T6-R3-REVIEW-CRITERIA.md` | **T5/T6 R3 独立初审的判据清单**（预置，非评审结论）：逐项对应 DSH 的 T5-R2-F1、T5-F3、T6-R2-F1、T6-F3 缺口与对抗性测试设计 |

本轮源码变更范围：仅 `native/chat/tests.rs`（**追加 4 项测试**，测试侧）。
生产文件相对冻结研究 head **逐字节未改**；真实 provider 账本**只读**（后缀 `c12a` 未变）。
第三方官方源码仅在本地受限目录用于核验，**不**复制进本仓库、不发布其内容；文档只引用路径与行号。
本机 Seatbelt 探针源码与原始输出亦仅保留在受限目录。

## 13. R-ESCAPE 隔离遏制与安全退出工程候选归档（AGY，#32 `8065984168`）

Human 在 [Issue #32 评论 8065984168](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8065984168) 及 [Issue #31 评论 8065983426](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8065983426) 授权 AGY 基于冻结的 B-2（`dcb601a58b6261f0df55eeb7c58b15e3e314b5b5`）与 B-3 R2 研究（`7afb7f6e43cafcd74902b0cf73d37a69696cfbfb`）开展 R-ESCAPE 遏制、归属与安全退出工程候选原型与对抗测试；独立分支 `agy/macos-provider-r2-containment-001`，代码提交 `dfa3b792494cdf1e863b62976b733f2fec52e2a6`。

| 文件 | 内容 |
|---|---|
| `PROVIDER-R2-CONTAINMENT-ARCHITECTURE-CANDIDATE.md` | Darwin/XNU 遏制架构候选：`ZeroForkSessionLock`（`setsid` + 不可逆 `RLIMIT_NPROC=(0,0)` + 同步屏障 + `kqueue EVFILT_PROC` + `waitid(WNOWAIT)` 僵尸钉住扫描）、7 项可执行隔离方案对照矩阵、官方 `0.179.0` 只读链接与符号事实、以及 7 项显式残余风险 `RR-1..RR-7` |
| `PROVIDER-R2-CONTAINMENT-DECISION-PACKET.md` | 面向 Grok Build 独立复现、Codex 高阶安全审计与 Human 决策门的精简决策包，含最小单独实验授权申请草案 `AUTH-B3-CONTAINMENT-COMPAT`（**未授权、未执行**） |
| `PROVIDER-R2-CONTAINMENT-TEST-RESULTS.md` | 12 项 `r2_c1_*` 对抗合成测试、全量 Rust 回归（480 passed / 0 failed / 3 ignored）、变异检测 M-C1/M-C2（均 exit 101）及 G-1..G-4 门禁结果 |
| `evidence/r2-containment-release-gates.txt` | 脱敏的构建、字节级泄露扫描（`TOTAL_VIOLATIONS=0`）、Release 探针阻断（exit 101）与变异结果摘要 |

源码变更严格限定为 `native/chat/mod.rs`（仅 +1 行 `#[cfg(test)] mod containment;`）、新增 `native/chat/containment.rs`（`#[cfg(test)]`，零新依赖）及 `native/chat/tests.rs`（12 项 `r2_c1_*` 测试）；`tests/stdio-fixture.mjs` 未改动。未启动真实 Provider、未修改真实账本、未读取凭据/Keychain、`Profile::Official::helpers_cleared()` 保持 `false`。

## 14. Provider 安全架构纠偏与真实工程兼容性评估归档（AGY，#32 `8068591149`）

Human 在 [Issue #32 评论 8068591149](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8068591149) 及 [Issue #31 评论 8068590602](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8068590602) 授权 AGY 保留冻结的 ZeroFork 候选（`22b8b43e4d1df266ddaca3f061268a43f419e17e`）与 Grok Build 独立审计（`3ddf45c676d69181736e81c3a319f530e7928488`），执行安全架构纠偏与工程兼容性评估；独立分支 `agy/macos-provider-r2-arch-correction-001`，代码提交 `12f6a074e0c0c5436d910559a1ee355c8527a6eb`。

| 文件 | 内容 |
|---|---|
| `PROVIDER-R2-ARCH-CORRECTION-ANALYSIS.md` | 架构纠偏总分析：固定离线源码与 `codex 0.179.0` 包/二进制取证（含 `codex-exec-server`、`codex-code-mode-host`、嵌入 SBPL 与 `ProcessMode::NewSession`）、5 维威胁模型（预防/检测/归属/残余风险分离）、5 范式对照证伪矩阵（含部署成本与原生订阅兼容性）、Grok Build `3ddf45c6` 三项观察收口及推荐路径（P4+P1 → 分阶段 P2-A → 可选 Stage 02+ P3-D MicroVM） |
| `PROVIDER-R2-MVP-CAPABILITY-SAFETY-MATRIX.md` | Tier 0 / 1A / 1B / 2 的最小 MVP 能力与安全矩阵及无证据禁止宣称清单 |
| `PROVIDER-R2-ARCH-CORRECTION-DECISION-PACKET.md` | 决策门 `GD-A1..GD-A4`：建议拒绝仅握手 `AUTH-B3-CONTAINMENT-COMPAT`，并单列验证真实工程能力的 `AUTH-B4-ENGINEERING-COMPAT` 提案（E1/E2，**未授权、未执行**；Stage 01 冻结不依赖真实实验） |
| `PROVIDER-R2-ARCH-CORRECTION-TEST-RESULTS.md` | 8 项 `r2_arch_*` 合成证伪测试、12 项既有 `r2_c1_*`、变异击杀 M-A1/M-A2（均 exit 101）、全量 Rust 回归（488 passed / 0 failed / 3 ignored）与 G-1..G-4 门禁结果 |
| `evidence/r2-arch-correction-release-gates.txt` | 脱敏的构建、34 项字节级泄露扫描（`TOTAL_VIOLATIONS=0`）、Release 探针阻断（exit 101）与变异结果摘要 |

源码变更严格限定为 `native/chat/mod.rs`（仅 +1 行 `#[cfg(test)] mod arch_eval;`）及新增 `native/chat/arch_eval.rs`（`#[cfg(test)]`，+1125 行，零新依赖）；冻结 `containment.rs`、`decision.rs`、`home.rs`、`ledger.rs`、`lifecycle.rs`、`policy.rs`、`tests/stdio-fixture.mjs` 均逐字节未改动。未启动真实 Provider、未执行 `AUTH-B3`/`AUTH-B4`、未修改真实账本、未读取凭据/Keychain、`Profile::Official::helpers_cleared()` 保持 `false`。

## 15. Provider 定向证据纠偏归档（Seatbelt 冲突闭环、Tier 1A/1B 收敛与 AUTH-B4 HOLD，#32 `8070163775`）

Human 在 [Issue #32 评论 8070163775](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8070163775) 及 [Issue #31 评论 8070163155](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8070163155) 授权 AGY 针对 Grok Build 独立审计回执 `8070064000`（`258f799b54e2ba1d0cb2d54e6cad6f2e2a81c9d8`）执行定向证据纠偏；独立分支 `agy/macos-provider-r2-arch-correction-002`，代码提交 `1a0c34db653c4c1a6231bd69dfb7f0a519358239`（仅 `native/chat/arch_eval.rs`）。

| 文件 | 内容 |
|---|---|
| `PROVIDER-R2-EVIDENCE-CORRECTION-002.md` | Seatbelt 嵌套 `exit 71` vs `exit 0` 根因解析（11 用例 × 3 次重复对照矩阵，区分嵌套性与实际执行约束）、正式撤回过宽的 `(allow default)` 嵌套陈述、Tier 1A/1B 既有证据收敛与 Personal MVP 最低 4 项准入边界、以及 `AUTH-B4-ENGINEERING-COMPAT` 正式维持 **`HOLD`**（修正 Keychain 披露措辞） |
| `PROVIDER-R2-ARCH-CORRECTION-DECISION-PACKET.md`（追加 §3） | 纠偏附录：`GD-A2` 已正式 REJECT、`GD-A3 (AUTH-B4)` 建议维持 **`HOLD`**、修正 Keychain 披露口径 |
| `PROVIDER-R2-EVIDENCE-CORRECTION-002-TEST-RESULTS.md` | 沙箱与非沙箱双环境 `r2_arch_*` 验证、M-A1/M-A2/M-A3 变异击杀、全量 Rust 回归（488 passed / 0 failed / 3 ignored）与 G-1..G-4 门禁结果 |
| `evidence/r2-evidence-correction-002-gates.txt` | 脱敏的 11 用例矩阵、双环境测试结果、34 项字节扫描（`TOTAL_VIOLATIONS=0`）与 Release 逐位一致摘要 |

源码变更严格限定为 `native/chat/arch_eval.rs`（`#[cfg(test)]`，+199 / -16）；其余全部源码与冻结分支（含 Mac 冻结候选 `c191bea44265433313ee2bbe2c133a92e620b4c1`）逐字节未动。未引入新隔离范式、未启动真实 Provider、未执行 `AUTH-B3`/`AUTH-B4`、未修改真实账本或凭据、`Profile::Official::helpers_cleared()` 保持 `false`。

## 16. flock 锁竞争整改归档补录（`250f4805` / Grok PASS `027291e8`）与 Tier 1A 个人 Mac MVP 高阶工程决策包（#32 `8071870352`）

因 Codex 周额度受限，Human 在 [Issue #32 评论 8071870352](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8071870352) 及 [Issue #31 评论 8071870903](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8071870903) 授权 AGY 承担临时高阶工程方案设计与协调；独立分支 `agy/macos-provider-tier1a-decision-001`（基于 MiniMax 固定候选 `250f48053b3cc192161fd45c15973f20ac9f76e8` 及 Grok Build 独立 `PASS` 回执 `8071698078` / 证据 `027291e8346f7f61ba59782f72b5fbde5a083191`）。**本轮仅做工程决策设计与公开证据清单补录（`apps/` 零字节变更），不构成独立终审或人工风险接受。**

| 文件 | 内容 |
|---|---|
| `PROVIDER-R2-ARCH-RETRY-STABILITY.md` | *(补录至公开清单)* MiniMax `250f4805` `flock` 锁竞争结构化重试与稳定性整改报告（Grok Build `027291e8` 独立 `PASS`） |
| `PROVIDER-R2-ARCH-RETRY-STABILITY-EVIDENCE.json` | *(补录至公开清单)* `250f4805` 并发复现（20/20）与两次全量默认回归（491/0/3）结构化摘要 |
| `PROVIDER-R2-TIER1A-PERSONAL-MVP-DESIGN.md` | Tier 1A（`P4 + P1`）个人 Mac Stable MVP 可实施工程方案：非 containment vs OS/VM 隔离显式边界、Tier 1B 未证实说明、三类分层（强制前提 `SG-01..SG-10` / 可接受残余风险 `RR-A1..RR-A6` / 延后技术债 `TD-01..TD-06`）与最小实施切片 `WP-T1A-01..WP-T1A-06` |
| `PROVIDER-R2-AUTH-B4-REVISED-PROPOSAL.md` | 修订后的 `AUTH-B4-T1A` 最小真实生命周期实验授权提案（精确 `codex 0.179.0` 版本与二进制清单、隔离 `tier1a-probe/` 域、硬预算、5 阶段含负向拒绝控制/正向执行/诚实 Stop/重启持久性、中止与恢复矩阵、阻塞项与替代方案；**状态维持 `HOLD`，未授权、未执行**） |
| `PROVIDER-R2-ARCH-CORRECTION-DECISION-PACKET.md`（追加 §4） | 临时工程决策包附录：同步 `GD-A1..GD-A4` 状态与公开清单补录 |
| `SHA256SUMS-PUBLIC.txt` | 重新确定性生成公开证据摘要清单（覆盖全部公开文件，补齐此前缺失的 2 份 MiniMax 文档与 2 份新增 AGY 决策文档） |

`AUTH-B3` 保持 **REJECTED**，`AUTH-B4` 保持 **`HOLD`**，未启动真实 Provider、未执行模型请求/OAuth/真实账本写入/宿主 Keychain 读取、未放宽门禁（`Profile::Official::helpers_cleared()` 保持 `false`）、未合并/未发布/未进入 Stage 02；交付后交 Grok Build 定向复核，Codex 终审待额度恢复，ZCode `#36` 与 MiniMax 待命状态不变。

## 17. Tier 1A 有限工程实施、复用收敛与 debug-only `b4_tier1a_probe`（#32 `8072494775`）

Human 在 [Issue #32 评论 8072494775](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8072494775) 授权进入 Tier 1A 有限工程实施与复用收敛阶段（响应 Grok Build `HOLD` 回执 `8072417379` / 证据 `6725e8442431374ceb4688281cbb482aab20465e`）；独立分支 `agy/macos-provider-tier1a-impl-001`，代码提交 `ae1eedc94023183012be0399345a3dd138a259f2`（基线 `5ca946c046f84c60e8dea4d47e65453391d9304e`）。

| 文件 | 内容 |
|---|---|
| `PROVIDER-R2-TIER1A-IMPLEMENTATION-CONVERGENCE.md` | 完整闭环 Grok Build 6 项整改：3 步打破 `AUTH-B4` 循环依赖、Mac host/IPC/文件夹绑定缺口、Windows 复用 vs macOS 适配映射、公共运行层 vs Codex 适配层边界、`approved_workspace_write_budget=0` vs `declined_sentinel_attempt_budget=1` 语义纠偏、共享 `darwin_session.rs` 晋升及 MiniMax 确定性分工（`MM-T1A-01..MM-T1A-03`） |
| `PROVIDER-R2-AUTH-B4-REVISED-PROPOSAL.md`（修订） | 同步 3 步非循环执行顺序与 sentinel/账本预算区分；状态维持 **`HOLD`**（未授权、未执行） |
| `PROVIDER-R2-TIER1A-PERSONAL-MVP-DESIGN.md`（交叉链接） | §4 指向收敛文档的 3 步顺序与复用边界 |
| `PROVIDER-R2-TIER1A-IMPL-001-TEST-RESULTS.md` | 定向合成测试（39/0）、全量默认 Rust 回归（509/0/3）、Debug `--cfg b4_tier1a_probe`（7/0）与互斥检查（exit 101）、Release G-1/G-2（45 token 0 命中）/G-3a/G-3b（均 exit 101）及冻结文件 0 字节 diff |
| `evidence/tier1a-impl-001-gates.txt` | 脱敏门禁与环境摘要 |
| `SHA256SUMS-PUBLIC.txt` | 确定性重建覆盖全部公开文件 |

15 处冻结路径/目录相对 `5ca946c0` 均 **`0` 字节改动**；`Profile::Official::helpers_cleared()` 保持 `false`；`current_product_admission_status()` 无条件返回 `DisabledPendingAuthB4`；`AUTH-B3` 保持 **REJECTED**；`AUTH-B4-T1A` 保持 **`HOLD`**；零真实 Provider/模型/OAuth/账本/宿主 Keychain 访问。

## 18. `STAGE01-PROVIDER-CLOSURE-001` 断点恢复与收口归档（AGY 接管 + `LIBRAVION-STRATEGIC-SCHEDULING-005`）

Codex 额度耗尽后，Human 授权 AGY 临时接管并续接 `STAGE01-PROVIDER-CLOSURE-001`（[#32 8085390654](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8085390654) / [#31 8085425983](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8085425983)），并在 [#31 8085458377](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8085458377) / [#32 8085459166](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8085459166) 登记 `LIBRAVION-STRATEGIC-SCHEDULING-005`（Stage 01 收口与独立无阻塞 Stage 02 前置建设并行，Grok Build 为 Stage 01 唯一指定独立验收者）。独立分支 `agy/stage01-provider-closure-001` 继承自 Codex 本地固定断点 `3d88216042ff8d90de8a0e191250a28205f49232`（`534921fc` → `3d882160`，父基线 MiniMax `2fa71d05`）。

| 文件 | 内容 |
|---|---|
| `PROVIDER-R2-TIER1A-MINIMAX-MATRIX-RESULTS.md` | *(补录至公开清单)* MiniMax `2fa71d05` 矩阵测试结果（run 1 `523/1/3` 与 `exit 0` 矛盾，原进程码未知；保留原始字节） |
| `evidence/tier1a-minimax-matrix.txt` | *(补录至公开清单)* MiniMax `2fa71d05` 原始测试日志 |
| `PROVIDER-R2-AUTH-B4-CLOSURE-PROPOSAL.md` | *(继承 Codex 未跟踪文件)* 绑定 `3d882160` 与 4 参数 CLI 的修订 `AUTH-B4-T1A` 提案（**`HOLD`**，未执行） |
| `evidence/stage01-closure-001-cli.py` | *(继承 Codex 未跟踪文件)* 18 项合成 `HOME` CLI 负例脚本 |
| `PROVIDER-R2-STAGE01-PROVIDER-CLOSURE-001.md` | AGY 接管收口总报告（断点恢复、D1–D3 与 `approval_digest` 状态、AGY 新鲜验证 vs Codex 继承证据、剩余风险与打包债、`AUTH-B4-T1A` 提案及 Grok Build 独立验收入口；状态 **`READY_FOR_INDEPENDENT_REVIEW`**） |
| `evidence/stage01-closure-001-gates.txt` | 脱敏的 AGY 新鲜验证、Release G-1..G-4（52 token 零命中、3 组 compile_error `exit=101`、15 项冻结对象精确一致）及继承 Codex 摘要 |
| `SHA256SUMS-PUBLIC.txt` | 确定性重建覆盖全部公开文件（88/88） |

`apps/` 相对 `3d88216042ff8d90de8a0e191250a28205f49232` 为 **0 字节差异**；15 处冻结对象相对 `5ca946c0` 精确一致；`AUTH-B3` **REJECTED**；`AUTH-B4-T1A` **`HOLD`**；零真实 Provider / 凭证 / OAuth / 真实账本操作。

## 19. `LIBRAVION-STAGE01-FINALIZATION-001` 正式冻结登记、AUTH-B4 合并授权书与非实时宿主准备（AGY）

Human 批准 Mac Foundation 冻结（`c191bea44265433313ee2bbe2c133a92e620b4c1`）与 Provider D1–D3 离线修复正式验收（`ab0fe487f805e1dce2e1917f943a9811ddc4970e`，代码 `3d88216042ff8d90de8a0e191250a28205f49232`，Grok Build `PASS` `#32 8085737399` / `ce97009e51ceec5cdef74e544a7db232a41f1a0e`）。独立分支 `agy/stage01-finalization-prep-001` 基于 `ab0fe487` 交付非实时工程准备 `WP-S01-HOST-01` 与单次合并授权包。

| 文件 | 内容 |
|---|---|
| `PROVIDER-R2-AUTH-B4-SINGLE-AUTHORIZATION-PACKET.md` | 合并只读采集、风险披露与单次执行窗口的 `AUTH-B4-T1A` Human 授权书（**`HOLD — READY_FOR_HUMAN_DECISION`**，未执行） |
| `STAGE01-PERSONAL-STABLE-WORK-PACKAGES.md` | 基于 `c191bea4` vs `3d882160` 实际 12 文件重叠分析的 Stage 01 剩余产品工作包、文件所有权与依赖 |
| `evidence/b4-watchdog.py` | 独立 180s 硬时限 PGID 看护脚本（已通过合成 `rc=0` 与超时 `rc=124` 自测） |
| `evidence/stage01-finalization-prep-001-gates.txt` | 脱敏的定向 `tier1a_` 测试、Debug B4 编译、Watchdog 自测、Release 逐位一致性与 G-2/G-4 门禁摘要 |
| `SHA256SUMS-PUBLIC.txt` | 确定性重建覆盖全部公开文件 |

新增 Rust 模块 `native/tier1a_host.rs` 及 `tier1a_runtime.rs::latest_generation` 均严格位于 `#[cfg(all(target_os = "macos", any(test, b4_tier1a_probe)))]` 之后；15 处 G-4 冻结对象保持精确一致；`AUTH-B3` **REJECTED**；`AUTH-B4-T1A` **`HOLD`**；零真实 Provider / 凭证 / OAuth / 真实账本操作；不干预 Stage 02。




