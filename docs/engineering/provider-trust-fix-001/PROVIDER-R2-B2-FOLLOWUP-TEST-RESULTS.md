# PROVIDER-R2-B2-FOLLOWUP-TEST-RESULTS.md

**任务**：`LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Phase B-2 补充研究
**执行者**：MiniMax Code · M3.1 Flash
**分支**：`minimax/macos-provider-r2-b2-research-001`（自冻结的 B-2 候选 `dcb601a…` 创建）
**性质**：**研究轮**。除**测试侧**外无任何代码改动；**无生产改动**。

> 主机：`aarch64-apple-darwin`，`rustc 1.100.1`。原始日志保留在本机受限证据目录（含本机绝对路径），不上传。

---

## 1. 汇总

| # | 验证项 | 方式 | 退出码 | 计数 | 结果 |
|---|---|---|---|---|---|
| 0 | 冻结目标完整性 | 远端回读 | — | B-2 候选 `dcb601a…`、B-1 分支 `45f8146…`、`main` `264eb751…` **均未变** | 通过 |
| 1 | 对抗性测试（事务 / 并发 / 故障） | `cargo test --offline --locked b2r_adversarial_` | 0 | **10 passed / 0 failed** | 通过 |
| 2 | B-3 离线观测工具 | `cargo test --offline --locked b2r_offline_` | 0 | **2 passed / 0 failed** | 通过 |
| 3 | 研究分支完整回归 | `cargo test --offline --locked` | 0 | **464 passed / 0 failed / 3 ignored** | 通过 |
| 4 | 真实账本只读核验 | `mode=ro&immutable=1` | — | 后缀 `c12a` **未变**，两代行未改写 | 通过 |
| 5 | 生产代码差异 | `git diff --stat` | — | **生产文件零改动**（仅 `tests.rs` 追加测试） | 通过 |

---

## 2. 对抗性测试（10 项，一次性夹具）

| # | 测试 | 攻击面 | 断言 |
|---|---|---|---|
| 1 | `..._close_is_idempotent_and_second_close_is_a_no_op` | 重复关闭 | 第二次 `close()` 不改变任何列 |
| 2 | `..._a_second_owner_cannot_open_the_same_ledger` | 并发所有者 | 同一 base 的第二个 `Owner` **必须**打开失败（账本目录独占锁）→ 无法构造并发关闭 |
| 3 | `..._fault_in_the_evidence_write_rolls_back_the_lease` | 事务：证据写入失败 | 租约迁移**先发生**但被回滚：租约仍 `HELD`、`descendants` 仍 `NOT_ASSESSED`、`reason` 仍 `NULL` |
| 4 | `..._fault_in_the_quarantine_write_rolls_back_the_evidence` | 事务：隔离写入失败 | 证据写入与隔离**一起回滚**：`HELD` / `NOT_ASSESSED` / `NULL` |
| 5 | `..._fault_in_the_request_write_rolls_back_the_evidence` | 事务：请求写入失败 | 同上 |
| 6 | `..._a_starting_lease_never_takes_the_quiesced_path` | 状态机 | `lease='STARTING'` 的行**不得**被迁移到 quiesced；落 `UNKNOWN` + `QUARANTINED` |
| 7 | `..._a_missing_generation_row_leaves_no_state` | 状态机 | generation 行缺失时提交**不得**新建任何状态 |
| 8 | `..._a_concurrent_writer_blocks_the_close_without_a_partial_write` | 并发写者 | 第二个连接持有写事务时关闭**必须失败**，且**无半写**（`NOT_ASSESSED` / `NULL`） |
| 9 | `..._the_quiesce_predicate_is_keyed_to_one_generation` | 谓词 | \`generation\` 仍是主键；落地判定对 0/1/2 行分别给出否/是/否 |
| 10 | `..._the_locked_feature_keys_cover_every_session_escape_path` | 配置 | 锁定 profile 仍包含全部 24 个会话逃逸相关 feature 键 |

**结论**：B-2 的原子提交在**三个注入故障点**、**两个并发场景**与**两个状态机边界**上均表现为
「要么整体生效，要么整体不动」，**未出现任何半写状态**。

---

## 3. B-3 离线观测工具（2 项）

| # | 测试 | 断言 |
|---|---|---|
| 11 | `b2r_offline_harness_classifies_complete_and_incomplete_series` | 判据能区分五类序列：完整 / 采样失败 / 成员出现 / 时间倒序 / 单次采样 |
| 12 | `b2r_offline_harness_exhaustion_is_a_failure_not_an_empty_set` | 脚本耗尽 → \`Unavailable\`，**不是**空集合；\`members_empty\` → \`None\` |

工具与判据定义见 \`PROVIDER-R2-B3-OFFLINE-OBSERVATION-COMPLETENESS.md\`。

---

## 4. 回归计数

| | 冻结的 B-2 候选 | 研究分支 | 差异 |
|---|---|---|---|
| passed | 452 | **464** | **+12**（10 对抗性 + 2 离线工具） |
| failed | 0 | **0** | 0 |
| ignored | 3 | **3** | 0（**逐条相同**） |
| 退出码 | 0 | **0** | — |

**生产代码差异**：\`git diff --stat dcb601a..HEAD -- apps/desktop/src-tauri/src\` 仅
\`native/chat/tests.rs\`（追加测试）。\`decision.rs\`、\`ledger.rs\`、\`mod.rs\`、\`lifecycle.rs\`
**逐字节未改**。

---

## 5. 真实 provider 账本（只读）

| 项 | 值 |
|---|---|
| 摘要后缀 | \`c12a\`（**未变**） |
| \`integrity_check\` | ok |
| \`runtime\` | 2 行，generation 1、2 的 \`descendants\` 仍为 \`UNKNOWN\` |
| \`approval\` / \`recovery\` / \`request\` | 1 / 2 / **0** |
| 目录内容 | 仅 \`lease.sqlite3\`（无 \`-wal\`/\`-shm\`） |

**本轮未发生任何真实账本写入。**

---

## 6. 未验证 / 明确未声称的事项

1. **未执行 B-3**：无真实进程表读取、无真实关闭时序数据、**无生产阈值标定**。
2. **未启动真实 Provider**：无认证、无模型请求、无恢复。
3. **未证明运行时按锁定配置加载 feature**：官方侧已验证「配置 → feature 表」的**文本**对应关系，
   但「配置意图 = 运行时事实」仍需真机核验（AUTH-B3）。
4. **Seatbelt 不可阻断 \`setsid\`** 的推断仍为 \`[H]\`：需以 Apple 文档核实。
5. **R-ESCAPE 未闭合**：三类危害仍不可充分验证（H-5 成立）；Official 租约释放仍不可授权。
6. **本轮研究不构成对冻结候选的修改**：冻结候选与 B-1 分支逐字节未动。