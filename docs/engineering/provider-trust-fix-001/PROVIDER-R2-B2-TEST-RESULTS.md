# PROVIDER-R2-B2-TEST-RESULTS.md

**任务**：`LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Phase B-2
**执行者**：MiniMax Code · M3.1 Flash
**配套文档**：`PROVIDER-R2-B2-IMPLEMENTATION-RECEIPT.md`、`PROVIDER-R2-B3-EXPERIMENT-DESIGN.md`
**状态**：候选已交付，等待独立安全复核

> 主机：`aarch64-apple-darwin`，`rustc 1.100.1`。原始日志保留在本机受限证据目录（含本机绝对路径），不上传。

---

## 1. 汇总

| # | 验证项 | 方式 | 退出码 | 计数 | 结果 |
|---|---|---|---|---|---|
| 0 | 改动前基线（B-1 已验收 head） | `cargo test --offline --locked` | 0 | 441 passed / 0 failed / 3 ignored | 基线确认 |
| 1 | **B-2 专项** | `cargo test --offline --locked b2_` | 0 | **11 passed / 0 failed / 0 ignored** | 通过 |
| 2 | B-1 专项回归 | `cargo test --offline --locked r2_b1_` | 0 | **13 passed / 0 failed / 0 ignored** | 通过 |
| 3 | MAC-TD-007 复现（修复后） | `cargo test --offline --locked mac_td_007` | 0 | **1 passed**（52.04 s） | 通过 |
| 4 | **独立契约探针**（仓库外） | `mac-td-007-verify.py <post-fix capture>` | **0** | **PASS: 10 captured rows satisfy the atomicity contract** | 缺陷已修复 |
| 5 | **完整默认并行回归** | `cargo test --offline --locked` | 0 | **452 passed / 0 failed / 3 ignored**（123.62 s） | 通过 |
| 6 | 默认 Release 构建 | `cargo build --release --offline --locked` | 0 | arm64，sha256 `74d10178…7c1d5` | 通过 |
| 7 | Release 标记扫描（G-2） | 字节级 | — | **0 违规** | 通过 |
| 8 | B-1 观测面隔离 | 字节级 | — | **0 命中** | 通过 |
| 9 | Release + `--cfg h1_handshake_probe` | 同上 | **101** | 预期失败且确实失败 | 通过 |
| 10 | debug probe（**仅构建不执行**） | 同上 | 0 | sha256 `1962c503…9e28` | 通过 |
| 11 | 真实账本只读核验 | `mode=ro&immutable=1` | — | 后缀 `c12a`，integrity ok，两代行未改写 | 通过 |
| 12 | **变异检测 M1 / M2** | 人为制造违规后重跑 | 101 / 101 | 目标测试**如实失败**；还原后转绿 | 通过 |

---

## 2. 回归计数对比

| | B-1 已验收 head | B-2 候选 | 差异 |
|---|---|---|---|
| passed | 441 | **452** | **+11**（本轮新增测试） |
| failed | 0 | **0** | 0 |
| ignored | 3 | **3** | 0（**逐条相同**） |
| 退出码 | 0 | **0** | — |
| 用时 | — | 123.62 s | — |

3 个 ignored 与基线完全相同（DeepSeek Harness 只读探测、两个 GitHub MCP 在线只读），**未新增、未修改、未隐藏**。

---

## 3. 本轮新增的 11 个测试

| # | 测试名 | 覆盖 | 结果 |
|---|---|---|---|
| 1 | `b2_decide_close_is_pure_and_never_releases_the_official_peer` | 纯度；Official 即便全部条件满足也不释放 | ok |
| 2 | `b2_decide_close_fails_closed_on_incomplete_evidence` | 12 种单点缺失逐一 fail closed；残余组保留残余证据；reason 优先级不变 | ok |
| 3 | `b2_decide_close_accepts_no_member_set_and_no_completeness_proof` | 决策模块不引用 E4/E5；E5 仍不可构造 | ok |
| 4 | `b2_transition_landed_requires_exactly_one_affected_row` | 0 行 / 1 行 / 2 行 / 多行的落地判定 | ok |
| 5 | `b2_close_commits_the_evidence_and_the_lease_together` | 正常路径证据与租约同事务落地 | ok |
| 6 | `b2_commit_close_rolls_back_the_lease_transition_on_an_injected_failure` | 注入失败 → 整体回滚 | ok |
| 7 | `b2_commit_close_keeps_descendants_unknown_when_the_transition_affects_no_row` | 零影响行 → `descendants=UNKNOWN` | ok |
| 8 | `b2_commit_close_on_an_already_quarantined_row_keeps_the_lease_and_the_reason` | 已隔离 → 租约与 reason 保持 | ok |
| 9 | `b2_close_sql_predicates_are_verbatim` | 三条 SQL 逐字节未改 | ok |
| 10 | `b2_ledger_schema_and_integrity_check_are_unchanged` | schema 与完整性校验逐字未改 | ok |
| 11 | `b2_a_quarantined_row_is_not_rewritten_when_the_ledger_is_reopened` | 历史行不可改写 | ok |

另有两处**既有测试更新**（非新增）：MAC-TD-007 复现测试改为断言修复后行为；
B-1 的 V-19 负向测试因值域字面量迁入 `decision.rs` 而更新指向位置（断言意图未变）。

---

## 4. 授权明确点名的六类场景

| 授权要求 | 实现测试 | 结果 |
|---|---|---|
| **回滚**（rollback） | #6 注入 `BEFORE UPDATE OF lease` 触发器 `RAISE(ABORT)` | 租约迁移与证据写入**一起回滚**：租约仍 `HELD`，`descendants` 仍 `NOT_ASSESSED` |
| **零影响行** | #7 插入 `RUNNING` 请求阻断 `NOT EXISTS` 谓词 | `descendants=UNKNOWN`，租约 `QUARANTINED`，`reason=EXIT_UNCERTAIN`，请求 `UNKNOWN` |
| **多影响行** | #4 落地判定纯函数 | 0 / 2 / `usize::MAX` 均**不落地**（当前谓词按 `generation` 主键最多命中 1 行，该守卫是通用防御） |
| **已隔离** | #8 先 `quarantine()` 再 `close()` | 租约仍 `QUARANTINED`，`reason` 仍 `TEST_PRECONDITION`（`COALESCE` 语义保持），证据写 `UNKNOWN` |
| **注入失败** | #6（同上，触发器注入） | 事务整体失败，无半写状态 |
| **不完整证据** | #2 十二种单点缺失 | 一律 `Quarantined` + `Unknown`，无 `KNOWN_SET_EXITED` 候选 |

全部使用**一次性夹具**（`/private/tmp` 下的沙箱），无任何真实账本或 Provider 接触。

---

## 5. 变异检测（证明新测试非空转）

| 变异 | 人为制造的违规 | 目标测试反应 | 还原后 |
|---|---|---|---|
| M1 | `transition_landed` 改为「0 行也算落地」 | `b2_commit_close_keeps_descendants_unknown_when_the_transition_affects_no_row` **FAILED**：`assertion failed: o.close().is_err()` | **ok** |
| M2 | 证据写入脱离事务并前置于租约迁移（修复前行为） | `b2_commit_close_rolls_back_the_lease_transition_on_an_injected_failure` **FAILED**：`left: "KNOWN_SET_EXITED"`, `right: "NOT_ASSESSED"` | **ok** |

M2 的失败输出**逐字复现了修复前的不一致行**，证明该测试锁住的是原子性本身。
两次变异均未进入提交；还原使用文件备份而非 `git checkout`（工作树尚未提交，避免误伤未提交工作）。

---

## 6. MAC-TD-007：修复前后对照

| | Phase B-1（归档证据） | Phase B-2（修复后） |
|---|---|---|
| 捕获行 | 10 行，全部 `lease=QUARANTINED` + `descendants=KNOWN_SET_EXITED` | 10 行，全部 `lease=QUARANTINED` + **`descendants=UNKNOWN`** |
| 独立契约探针 | `FAIL: 10 of 10 … violate the atomicity contract`，**exit 1** | **`PASS: 10 captured rows satisfy the atomicity contract`，exit 0** |
| 正常关闭路径 | `CHAT_ONLY_QUIESCED` + `KNOWN_SET_EXITED` | **完全不变** |

B-1 的修复前捕获文件（`b1-mac-td-007-captured.jsonl` / `.json`）**保持归档不动**；
B-2 的修复后捕获另存为 `b2-mac-td-007-captured.jsonl`。

---

## 7. Release 隔离与产物

| 项 | 结果 |
|---|---|
| 默认 Release 构建 | exit 0；`Mach-O 64-bit executable arm64`；sha256 `74d101784ebae882a0d3f3fec86d916f613c2f882e8fbdb20892f74b6b37c1d5` |
| G-2 诊断标记扫描 | **0 违规**（13 个标记全部 ABSENT） |
| B-1 观测面 | **0 命中**：`src/native/chat/lifecycle.rs`、`CompletenessEstablished`、`MembersEmpty`、`KnownSetMember`、`members_empty`、`native::chat::lifecycle`、`TREE_EXIT_CONFIRMED`、`process table snapshot unavailable` 全部缺席 |
| B-2 决策面 | `decide_close`/`CloseIntent` 符号名**不可见**（release profile `strip = true`）；落库值字面量 `KNOWN_SET_EXITED` 命中 1、`CHAT_ONLY_QUIESCED` 命中 2，均来自既有 SQL 与值域 |
| G-3 | `release + --cfg h1_handshake_probe` → **exit 101** |
| G-4 | debug probe 构建 exit 0；sha256 `1962c50392aa5a845c293c724d5ae9511eb2ce3c94224795880ccab6ce7d9e28`；**未执行** |

B-2 是**生产变更**，故 Release 摘要相对 B-1 head（`89b0…`→`74d1…`）**必然变化**；
行为差异被限定为「MAC-TD-007 的不一致行消失」，其余既有断言全部不变。

---

## 8. 真实 provider 账本（只读）

| 项 | B-1 已验收 head | B-2 候选 |
|---|---|---|
| 摘要后缀 | `c12a` | `c12a`（**未变**） |
| `integrity_check` | ok | ok |
| `runtime` 行 | 2 行，两代行字段未改写 | 同左 |
| `approval` / `recovery` / `request` | 1 / 2 / **0** | 同左 |
| `chat-only/` 目录 | 仅 `lease.sqlite3` | 同左（无 `-wal`/`-shm`） |

**未发生任何真实账本写入**。

---

## 9. 本轮未验证 / 明确未声称的事项

1. **B-3 未执行**：真实进程表观测、真实关闭时序标定、`KNOWN_SET_SETTLE_MS` 的生产取值，全部未做。
2. **E4 / E5 未接入决策函数**：决策函数不引用二者；E5 仍无来源。
3. **R-ESCAPE 未闭合**：三类危害仍不可充分验证；Official 租约释放仍**不可授权**。
4. **MAC-TD-007 修复尚未采纳**：需独立安全复核与人类验收。
5. **`Ledger::open` 是否新增 `QUARANTINED` 行约束**：未裁决。
6. **B-3 设计件未经独立复核**。
7. **官方 0.179.0 辅助进程行为**：本轮未审查（属 AUTH-B2 的官方审查部分，本轮未执行外部取证）。