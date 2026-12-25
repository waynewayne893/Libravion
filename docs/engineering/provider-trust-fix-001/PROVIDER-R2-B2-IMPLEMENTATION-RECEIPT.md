# PROVIDER-R2-B2-IMPLEMENTATION-RECEIPT.md

**任务**：`LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Phase B-2
**性质**：纯关闭决策函数 + MAC-TD-007 原子事务修复候选 + 合成测试 + B-3 设计细化
**执行者**：MiniMax Code · M3.1 Flash（唯一 B-2 实施者）
**授权**：Human 在 [Issue #32 评论 8062012874](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8062012874) 签发的 **AUTH-B2**
**设计输入**：AGY 只读蓝图 [评论 8061868095](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8061868095)（**作为假设，不是已批准的实现**）
**状态**：**候选已交付，等待独立安全复核**（采纳前强制复核）

---

## 1. 基线、隔离与身份

| 项 | 值 |
|---|---|
| B-1 已验收 head（固定输入） | `45f8146412e7fe9530387ae5ce80db77e69b9323`（tree `bde1aeec17da2bb417d4088852aef5817ba4ef75`） |
| 固定 head 核验 | 远端 `minimax/macos-provider-trust-fix-001` 回读为 `45f8146…`；提交在本地存在 → **未触发停止条件** |
| 隔离任务分支 | **`minimax/macos-provider-r2-b2-001`**，自 `45f8146…` 创建 |
| 隔离工作树 | 独立检出目录；**已验收的 B-1 分支与其工作树未被触碰**（B-1 侧 `git status` clean、HEAD 仍 `45f8146…`） |
| `origin/main` | `264eb751261572f1065780100e576ccc5cc116b0`（**未修改**） |

---

## 2. 变更范围

| 文件 | 变更 | SHA-256（本轮最终） | SHA-256（B-1 已验收 head） |
|---|---|---|---|
| `native/chat/decision.rs` | **新增**（纯决策模块，生产编译） | `2219596d5554bc53f8f1d34de9a32e5a7e77372bb596b0b4de3899d1161b6b5d` | 不存在 |
| `native/chat/ledger.rs` | +50 / −3（新增 `commit_close`，隔离隔离语句） | `f1d76cf523e0497957cf3e02b5becde421be90c9a6d7936f7de0800b8f876fe4` | `794198e074b991b5930ff31ac9e9dc4b421fa905b33864a1849feb31dbb12fb6` |
| `native/chat/mod.rs` | +28 / −43（`close()` 改为调用纯决策 + 原子提交；新增 `Profile::is_official()`） | `d450d50e4f538c8bff3aafe83f36703441e94a9b8ea849dce0824c2236d93f3d` | `fff84d8cbda483274d575ac2a62e525ccd8dc6c4e4e05998bbc9dbbc0a54bb8e` |
| `native/chat/tests.rs` | +337 / −17（11 个新测试 + MAC-TD-007 断言更新 + V-19 值域指向更新） | `c8102985c90c47393242e1e96a634fd950925f07b0f501e91b1e9db9f8bf07eb` | `f1f59106e9cc1d61b17705223b364e006830be87ba75d58dd5a07219ccb3a203` |
| `native/chat/lifecycle.rs` | **未改动** | `9ec22d05a0ec5881b5274c6ffd168d2d12633164ec9be9146424bc6b826254c5` | 同左 |

**未改动**：`h1_probe.rs`、`trust.rs`、`policy.rs`、`home.rs`、`product.rs`、`native.rs`、`process_host*.rs`、`tests/stdio-fixture.mjs`。
**Ledger schema 未变**（见 §6 的逐字断言）。

---

## 3. 纯决策函数（`decide_close` → `CloseIntent`）

新增生产模块 `native/chat/decision.rs`。模块内**无 IO、无时钟、无随机、无全局状态**，
同一份证据恒产出同一意图。

### 3.1 输入（全部为进程内部产生的可信证据）

`CloseEvidence`：`official`、`helpers_cleared`、`child_live`、`exit_confirmed`、`identity_ok`、
`identity_recheck_ok`、`anomaly`、`forced`、`drained`、`group`、`root`。

**没有任何一个字段来自调用方 JSON、CLI 参数、诊断日志或收据文件**（契约 I-24 / N-10a）。

### 3.2 输出（候选迁移意图，不是状态）

`CloseIntent`：`target`（`Quiesced` / `Quarantined`）、`root`、`group`、
`descendants`（**候选**值）、`fallback_descendants`（**回退**值）、`pipes`、`reason`。

**纯函数不接收事务结果，也不输出最终状态**（契约 C-1 / C-2 / I-26）。影响行数只出现在提交层。

### 3.3 三条被显式固化的判定

1. **Official 永不释放**：`clear` 的第一个合取项是 `!evidence.official`。
   即使其余条件全部满足，Official 也只会得到 `Quarantined` 意图与 `Unknown` 证据。
   这把「Official 门禁关闭」从**单一依赖** `helpers_cleared()` 变成**双重保证**
   （门禁 + 决策函数），并可被测试直接断言（契约 N-17 / I-21）。
2. **E4 / E5 分离在结构上成立**：决策模块**不引用** `MembersEmpty`、`CompletenessEstablished`、
   `KnownSetMember`、`Observation`（测试逐项断言）。E5 仍为空枚举，E4 仍只是观测事实。
   决策函数**无法**接受任何成员集或完整性证明，因此不可能把 E4 当作 E5。
3. **候选值与回退值分离**：`descendants` 是候选（仅当租约迁移真正落地才可提交），
   `fallback_descendants` 在迁移未落地时使用，**永不为** `KNOWN_SET_EXITED`。

### 3.4 已知缺口（如实登记，不掩饰）

决策函数**尚未纳入 E4 成员集**：真实观测源属 AUTH-B3，本轮无任何真实进程观测授权。
因此 E5 仍然不可得，Official 路径由门禁与决策函数双重关闭。
**本轮未引入任何生产 `KNOWN_SET_SETTLE_MS`**：Human 授权明文「No empirical production threshold
claim without evidence」，而本轮无法做真实关闭时序标定（B-3 才做），故该常量仍是**仅测试参数**（250 ms）。

---

## 4. MAC-TD-007 原子事务修复候选

### 4.1 根因（与 B-1 复现一致）

`Owner::close()` 原本用两条独立语句落库：先无条件写 `root/grp/descendants/pipes`（**无 lease 谓词**），
再尝试迁移租约（带 `lease='HELD'` 谓词）。当租约已被 quarantine 时，第二条语句影响 **0 行**，
而第一条语句已把 `descendants` 写成 `KNOWN_SET_EXITED` —— 落库行同时声称「已知集合已退出」与「租约已隔离」。

### 4.2 修复

新增 `Ledger::commit_close(gen, intent)`：在**一个事务**内完成

1. 以**逐字未改**的 C-5 安全谓词尝试租约迁移（`lease='HELD' AND reason IS NULL AND NOT EXISTS(...)`）；
2. 按 `transition_landed(affected)`（**恰为 1 行**才落地）选择提交哪个 descendant 值：
   落地 → 候选值；未落地 → 回退值（`KNOWN_RESIDUAL` 或 `UNKNOWN`，**永不为** `KNOWN_SET_EXITED`）；
3. 以**逐字未改**的证据语句写入 `root/grp/descendants/pipes`；
4. 未落地时，在**同一事务**内套用**逐字未改**的 quarantine 语句；
5. 一次 `commit`。任一步失败 → 整体回滚，**不会留下半写状态**。

`quarantine()` 改为委托给共享的 `quarantine_in()` 助手，**SQL 文本逐字节相同**、语义不变（契约 I-04）。

### 4.3 修复效果（实测）

| 路径 | 修复前（B-1 归档） | 修复后（B-2 实测） |
|---|---|---|
| 10 个既有 fixture 模式，两条触发路径 | `lease=QUARANTINED` + `descendants=KNOWN_SET_EXITED`（10/10） | `lease=QUARANTINED` + **`descendants=UNKNOWN`**（10/10） |
| 独立契约探针 | `FAIL: 10 of 10 … violate the atomicity contract`，**exit 1** | **`PASS: 10 captured rows satisfy the atomicity contract`，exit 0** |
| 正常关闭路径 | `CHAT_ONLY_QUIESCED` + `KNOWN_SET_EXITED` | **完全不变**（既有回归全绿） |

---

## 5. 合成测试（11 个，全部使用一次性夹具）

| # | 测试 | 覆盖 |
|---|---|---|
| 1 | `b2_decide_close_is_pure_and_never_releases_the_official_peer` | 纯度；Official 即使全部条件满足也不释放 |
| 2 | `b2_decide_close_fails_closed_on_incomplete_evidence` | 12 种单点缺失逐一 fail closed；残余组保留残余证据；reason 优先级不变 |
| 3 | `b2_decide_close_accepts_no_member_set_and_no_completeness_proof` | 决策模块不引用 E4/E5；E5 仍不可构造 |
| 4 | `b2_transition_landed_requires_exactly_one_affected_row` | 落地判定：0 行、2 行、多行**均不落地** |
| 5 | `b2_close_commits_the_evidence_and_the_lease_together` | 正常路径：证据与租约同事务落地，`reason` 保持 NULL |
| 6 | `b2_commit_close_rolls_back_the_lease_transition_on_an_injected_failure` | **注入失败**（触发器 RAISE(ABORT)）→ 租约迁移与证据一起回滚 |
| 7 | `b2_commit_close_keeps_descendants_unknown_when_the_transition_affects_no_row` | **零影响行**（未决请求阻断谓词）→ `descendants=UNKNOWN` + 隔离 |
| 8 | `b2_commit_close_on_an_already_quarantined_row_keeps_the_lease_and_the_reason` | **已隔离** → 租约与 reason 保持，证据写 `UNKNOWN` |
| 9 | `b2_close_sql_predicates_are_verbatim` | 三条 SQL **逐字节**未改，且迁移语句只出现一次 |
| 10 | `b2_ledger_schema_and_integrity_check_are_unchanged` | schema 与完整性校验逐字未改 |
| 11 | `b2_a_quarantined_row_is_not_rewritten_when_the_ledger_is_reopened` | **历史行不可改写**：重开账本后隔离行逐字段不变 |

### 5.1 变异检测（证明测试非空转）

| 变异 | 人为制造的违规 | 测试反应 | 还原后 |
|---|---|---|---|
| M1 | 把「恰 1 行才算落地」改成「0 行也算落地」 | `b2_commit_close_keeps_descendants_unknown_when_the_transition_affects_no_row` **如实失败**（`assertion failed: o.close().is_err()`） | **通过** |
| M2 | 让证据写入**脱离事务**并前置于租约迁移（即修复前的行为） | `b2_commit_close_rolls_back_the_lease_transition_on_an_injected_failure` **如实失败**（`left: "KNOWN_SET_EXITED"` / `right: "NOT_ASSESSED"`） | **通过** |

M2 的失败输出精确复现了修复前的不一致行，证明该测试确实锁住了原子性而非别的东西。
两次变异均**未进入提交**，并以文件备份方式还原（**未**使用 `git checkout`，避免影响未提交工作）。

---

## 6. 门禁与回归

| 项 | 结果 |
|---|---|
| 全量默认并行回归 | **452 passed / 0 failed / 3 ignored**（exit 0，123.62 s）；B-1 基线为 441/0/3，+11 为本轮新测试；3 个 ignored 与基线**逐条相同** |
| B-2 专项 | **11 / 11** |
| B-1 专项（回归） | **13 / 13** |
| MAC-TD-007 复现（修复后） | **1 / 1**（52.04 s），10/10 行已一致 |
| G-1 默认 Release 构建 | exit 0；arm64；sha256 `74d101784ebae882a0d3f3fec86d916f613c2f882e8fbdb20892f74b6b37c1d5` |
| G-2 Release 标记扫描 | **0 违规**（13 个标记全部 ABSENT） |
| B-1 观测面隔离 | **0 命中**：`lifecycle.rs`、`CompletenessEstablished`、`MembersEmpty`、`KnownSetMember`、`members_empty`、`TREE_EXIT_CONFIRMED` 等在 Release 产物中**全部缺席** |
| G-3 Release + `--cfg h1_handshake_probe` | **exit 101** |
| G-4 debug probe（仅构建不执行） | exit 0；sha256 `1962c50392aa5a845c293c724d5ae9511eb2ce3c94224795880ccab6ce7d9e28` |
| Official 门禁 | `helpers_cleared()` 仍为 `false`；决策函数对 Official 独立拒绝释放 |
| 真实账本 | 只读核验：摘要后缀 **`c12a`** **未变**，`integrity_check=ok`，两代 `runtime` 行未改写，`request` 0 行，无 `-wal`/`-shm` |

### 6.1 Release 产物摘要变化的归因

B-2 **是生产变更**，因此 Release 产物摘要**必然**变化（B-1 head：`89b8de52…` → B-2：`74d10178…`）。
与 B-1 不同，这里的差异**不能**用「仅测试改动」解释。本轮据此给出的归因是：

1. 差异来自**已授权的两处生产改动**（纯决策模块 + 原子提交），而非构建路径或元数据；
2. **行为差异被限定并实测**：唯一可观测的行为变化是 MAC-TD-007 的不一致行消失
   （10/10 从 `KNOWN_SET_EXITED` 变为 `UNKNOWN`），正常关闭路径与既有断言**完全不变**；
3. B-1 的观测面隔离**仍然成立**（`lifecycle.rs` 及其类型在 Release 产物中仍全部缺席）；
4. 决策模块的符号名在 Release 产物中**不可见**（release profile `strip = true`），
   其落库值字面量 `KNOWN_SET_EXITED` 命中 1 次、`CHAT_ONLY_QUIESCED` 命中 2 次，均来自既有 SQL 与值域。

---

## 7. 边界遵守情况

| 边界 | 结果 |
|---|---|
| 未启动真实 Provider / 认证 / 模型请求 / Recovery | **未发生** |
| 未写入真实账本 | **未发生**（仅只读核验） |
| 未读取凭据 / Keychain | **未发生** |
| 未执行 B-3 实验 | **未发生**（仅交付设计件） |
| 未进入 B-4 / B-5 | **未发生** |
| 未 merge / tag / release / 改 `main` | **未发生** |
| 未修改既有门禁、SQL 安全谓词、schema、历史行 | **未发生**（逐字断言见 §6） |
| Official 门禁 | 保持 `false` |
| 未引入无实测依据的生产阈值 | **未发生**（`KNOWN_SET_SETTLE_MS` 仍仅测试参数） |
| 未重复已完成工作 | B-1 的既有测试与证据未重做，仅因值域迁移更新了一处指向位置（见 §8） |

---

## 8. 一处必须记录的既有测试更新

B-1 的 V-19 负向测试（`r2_b1_tree_exit_confirmed_is_not_assignable_or_authorising`）原先断言
`mod.rs` 中含字符串 `KNOWN_SET_EXITED`。B-2 把该值域字面量移入纯决策模块 `decision.rs`，
该断言因此失效并被更新为：值域在 `decision.rs` 与 `ledger.rs` 中存在，
且**生产源码全域**（含新模块）**零命中**禁止令牌。断言的**意图**（真实值域未变、禁止令牌不在生产域）
**未变**，只是指向位置随授权改动更新。

---

## 9. 剩余风险与未实现事项

1. **E4 未接入决策函数**：真实观测源属 AUTH-B3；E5 仍无来源。Official 释放路径仍**不可授权**（契约 H-5）。
2. **R-ESCAPE 未闭合**：本轮未声称闭合，也未声称降低。三类危害仍**不可充分验证**。
3. **MAC-TD-007 已修复但未采纳**：修复是**候选**，需独立安全复核与人类验收后才可采纳。
   `Ledger::open` 的完整性校验**未**新增约束——是否需要为 `QUARANTINED` 行增加
   「不得携带 `KNOWN_SET_EXITED`」的约束，属**独立裁决项**（本轮未裁决）。
4. **`KNOWN_SET_SETTLE_MS` 未标定**：需要 B-3 的真实时序数据，B-3 未授权执行。
5. **决策函数与提交层的耦合面很小但非零**：`commit_close` 仍在 `ledger.rs` 内直接执行 SQL，
   纯度只在**决策**一侧成立；提交层的原子性由 §5 的六个合成测试锁定。
6. **`identity_recheck_ok` 现在无条件求值**：原代码用短路求值，仅在其它条件全部成立时才做第二次身份复核。
   B-2 把它作为输入无条件求值（结果与原先一致）。第二次复核除首次复核已完成的配置校验外**只读**，
   不引入新的写路径；此点已复核确认。
7. **本设计未经独立复核**：B-3 设计件由实施者编写，需复核。
8. **既有安全时钟未被延长**：本轮没有延长任何既有授权窗口，也没有新增时钟。

---

## 10. 交付物

| 类别 | 文件 |
|---|---|
| 实现 | `native/chat/decision.rs`（新增）、`native/chat/ledger.rs`、`native/chat/mod.rs` |
| 测试 | `native/chat/tests.rs`（+337 / −17；11 个新测试 + 2 处既有测试更新） |
| 文档 | `PROVIDER-R2-B2-IMPLEMENTATION-RECEIPT.md`（本文件）、`PROVIDER-R2-B2-TEST-RESULTS.md`、`PROVIDER-R2-B3-EXPERIMENT-DESIGN.md` |
| 公开证据 | `evidence/b2-release-gates.txt`、`evidence/b2-mac-td-007-captured.jsonl`、`evidence/b2-mac-td-007-probe.txt` |
| 清单 | `SHA256SUMS-PUBLIC.txt`（重建）、`EVIDENCE-BOUNDARY.md`（追加 §10） |

提交策略：向 `minimax/macos-provider-r2-b2-001` 追加**两类分离提交**
（第一类 = 实现与测试；第二类 = 脱敏证据与文档）。**不合并、不打标签、不发布、不改 `main`。**

---

## 11. 最终状态

**候选已交付，等待独立安全复核。**

采纳前必须完成独立安全复核（Human 授权明文要求）。复核申请已登记在 Issue #32。
B-3 **未执行**；B-4 / B-5 未启动；Official 门禁保持关闭。