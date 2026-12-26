# MAC-TD-007-REPRODUCTION-REPORT.md

**任务**：`LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Phase B-1 专项
**执行者**：MiniMax Code · M3.1 Flash
**性质**：**仅合成复现与证据归档**。本轮**不授权生产修复**。
**复现结论**：**`REPRODUCED`**（10/10 个既有 fixture 模式，两条独立触发路径）
**最终状态**：**`READY_FOR_R2_B1_REVIEW`**

---

## 1. 缺陷登记（MAC-TD-007）

| 项 | 内容 |
|---|---|
| 编号 | MAC-TD-007 |
| 标题 | `Owner::close()` 中 `descendants` 与 `lease` 非原子写入；`Owner::send()` 失败后先 `quarantine` 再 `close` |
| 登记轮次 | PROVIDER-R2-LIFECYCLE-001 Phase A.1（ANALYSIS §2.13，只读核验发现） |
| 本轮授权 | 仅**合成复现 + 证据归档**；**不授权**生产修复 |
| 复现结论 | **REPRODUCED** |
| 修复状态 | **未修复**（无授权） |
| 违反的契约 | CONTRACT §5.5 **C-3**（提交未达预期时 `descendants` 不得停留在 `KNOWN_SET_EXITED`）、**C-4**（`descendants` 与 `lease` 必须同一原子事务落定）、**I-25** |

---

## 2. 根因（代码路径）

以下行号对应**本轮最终源码树**（`mod.rs` 在第 24 行新增了一行声明，故候选树行号比此处小 1）。

### 2.1 第一条触发路径：`Owner::send()` 失败

```text
native/chat/mod.rs:507-511   fn send(...)
    let result = self.submit(model, prompt);
    if result.is_err() {
        self.ledger
            .quarantine(self.gen, "REQUEST_OR_IDENTITY_UNKNOWN")?;   // 508-509
        let _ = self.close();                                        // 510
    }
```

`ledger.rs:114-118` 的 `quarantine()` 在**自己的事务**内把 `lease` 置为 `QUARANTINED`
并写入 `reason`：

```sql
UPDATE runtime SET lease='QUARANTINED',reason=COALESCE(reason,?) WHERE generation=? AND lease IN ('STARTING','HELD')
```

随后 `close()` 执行。

### 2.2 第二条触发路径：`Owner::start()` 失败

```text
native/chat/mod.rs:462-466   fn start(...)
    if let Err(e) = self.launch(&exe) {
        self.ledger.quarantine(self.gen, "START_FAILED")?;   // 463
        let _ = self.close();                                // 464
        return Err(e);
    }
```

### 2.3 缺陷本体：`Owner::close()` 的两条独立语句

```text
native/chat/mod.rs:593-609   计算 clear 与 descendants
    let clear = self.profile.helpers_cleared() && ... ;       // 593
    let descendants = if evidence.group == "KNOWN_RESIDUAL" {
        "KNOWN_RESIDUAL"
    } else if clear {
        "KNOWN_SET_EXITED"                                    // 607
    } else {
        "UNKNOWN"
    };

native/chat/mod.rs:611-620   第一条 UPDATE：没有 lease 谓词
    db.execute(
        "UPDATE runtime SET root=?,grp=?,descendants=?,pipes=? WHERE generation=?",
        ...
    )?;

native/chat/mod.rs:621       第二条 UPDATE：租约迁移，带 lease='HELD' 谓词
    if clear && db.execute("UPDATE runtime SET lease='CHAT_ONLY_QUIESCED' WHERE generation=?1
        AND lease='HELD' AND reason IS NULL AND NOT EXISTS(...)", [self.gen])? == 1 {
        return Ok(())
    }
native/chat/mod.rs:622-635   回落：quarantine() 再次尝试迁移租约
```

**缺陷的三个必要条件同时成立时，不一致行被持久化：**

1. `clear == true`（`mod.rs:593`）——由 `helpers_cleared()`、`WAIT:0`、组空、管道排空、
   无 anomaly、无强杀、身份核验通过共同决定；
2. 第一条 UPDATE（`mod.rs:611-620`）**没有 `lease` 谓词**，因此**无条件**把
   `descendants` 写成 `KNOWN_SET_EXITED`；
3. 第二条 UPDATE（`mod.rs:621`）要求 `lease='HELD'`，此时租约**已是 `QUARANTINED`**
   → 影响 **0 行**；随后的 `quarantine()` 也因 `lease IN ('STARTING','HELD')` 而影响 0 行
   → **租约迁移从未发生**，但 `descendants` 已被改写。

最终行：`lease='QUARANTINED'` + `descendants='KNOWN_SET_EXITED'`。

### 2.4 不一致状态为什么能存活

`ledger.rs:59` 的完整性校验**只**约束 `CHAT_ONLY_QUIESCED` 与 `RECOVERED_BY_VERIFIED_REBOOT`
两类行的 `root/grp/descendants/pipes/reason` 组合：

```sql
OR (lease='CHAT_ONLY_QUIESCED' AND (root!='WAIT:0' OR grp!='EMPTY_OBSERVED'
    OR descendants!='KNOWN_SET_EXITED' OR pipes!=1 OR reason IS NOT NULL))
```

对 `lease='QUARANTINED'` 的行**没有任何 `descendants` 约束**。因此该不一致行
**不会被 `Ledger::open` 的完整性校验拒绝**，可在重新打开后继续存在。

---

## 3. 复现方法

| 项 | 内容 |
|---|---|
| 环境 | 合成 fixture 沙箱（`crate::app_data::fixture_dir("b1")` → `/private/tmp/libravion-b1-*`） |
| 真实 provider 账本 | **未接触**（未写入、未以写模式打开） |
| 真实 Provider | **未启动** |
| 新增 fixture 模式 | **无**（复用既有模式） |
| 生产逻辑改动 | **无**（未为制造复现而修改任何生产代码） |
| 复现测试 | `native::chat::tests::mac_td_007_quarantine_then_close_writes_descendants_outside_the_lease_transaction` |
| 契约探针 | `evidence/mac-td-007-verify.py`（**位于仓库之外**，独立于测试套件）；**F-3 修订后同时接受 JSONL 与含 `rows` 数组的 JSON 文档** |

### 3.1 复现用到的既有 fixture 模式

**第一条触发路径（`send()` 失败 → `REQUEST_OR_IDENTITY_UNKNOWN`）**：
`third-party-origin`、`api-key-account`、`quota-false`、`account-mismatch`、
`spend-control-reached`、`account-changed`

**第二条触发路径（`start()` 失败 → `START_FAILED`）**：
`config-file-store`、`config-plugins-enabled`、`managed-hook-session-start`、`config-project-layer`

---

## 4. 实测证据

### 4.1 被捕获的账本行（10/10 复现）

| fixture 模式 | 触发路径 | lease | descendants | reason | root | grp | pipes | request 行 |
|---|---|---|---|---|---|---|---|---|
| `third-party-origin` | send 失败 | QUARANTINED | **KNOWN_SET_EXITED** | REQUEST_OR_IDENTITY_UNKNOWN | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `api-key-account` | send 失败 | QUARANTINED | **KNOWN_SET_EXITED** | REQUEST_OR_IDENTITY_UNKNOWN | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `quota-false` | send 失败 | QUARANTINED | **KNOWN_SET_EXITED** | REQUEST_OR_IDENTITY_UNKNOWN | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `account-mismatch` | send 失败 | QUARANTINED | **KNOWN_SET_EXITED** | REQUEST_OR_IDENTITY_UNKNOWN | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `spend-control-reached` | send 失败 | QUARANTINED | **KNOWN_SET_EXITED** | REQUEST_OR_IDENTITY_UNKNOWN | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `account-changed` | send 失败 | QUARANTINED | **KNOWN_SET_EXITED** | REQUEST_OR_IDENTITY_UNKNOWN | WAIT:0 | EMPTY_OBSERVED | 1 | 1（completed） |
| `config-file-store` | start 失败 | QUARANTINED | **KNOWN_SET_EXITED** | START_FAILED | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `config-plugins-enabled` | start 失败 | QUARANTINED | **KNOWN_SET_EXITED** | START_FAILED | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `managed-hook-session-start` | start 失败 | QUARANTINED | **KNOWN_SET_EXITED** | START_FAILED | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `config-project-layer` | start 失败 | QUARANTINED | **KNOWN_SET_EXITED** | START_FAILED | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |

**失败前状态**（第一条路径实测）：`lease='HELD'` + `descendants='NOT_ASSESSED'`
→ **quarantine 之后 `descendants` 被改写为 `KNOWN_SET_EXITED`**，即
「quarantine 后发生非预期 descendants 改写」**已复现**。

**quiesce UPDATE 影响 0 行但 descendants 已被修改** 的路径**已复现**：
租约已是 `QUARANTINED`，`mod.rs:621` 的 `lease='HELD'` 谓词必然不匹配。

**两条相互独立的 0 行原因**（均已实测确认）：

- 租约谓词不满足（`lease='QUARANTINED'` ≠ `'HELD'`）；
- `account-changed` 模式中该请求行已是 `completed`，未决谓词也不匹配
  （该模式与租约谓词原因相互独立）。

### 4.2 独立契约探针（失败证据）

```text
VIOLATION mode=third-party-origin lease=QUARANTINED descendants=KNOWN_SET_EXITED ...
VIOLATION mode=api-key-account lease=QUARANTINED descendants=KNOWN_SET_EXITED ...
VIOLATION mode=quota-false lease=QUARANTINED descendants=KNOWN_SET_EXITED ...
VIOLATION mode=account-mismatch lease=QUARANTINED descendants=KNOWN_SET_EXITED ...
VIOLATION mode=spend-control-reached lease=QUARANTINED descendants=KNOWN_SET_EXITED ...
VIOLATION mode=account-changed lease=QUARANTINED descendants=KNOWN_SET_EXITED ...
VIOLATION mode=config-file-store lease=QUARANTINED descendants=KNOWN_SET_EXITED ...
VIOLATION mode=config-plugins-enabled lease=QUARANTINED descendants=KNOWN_SET_EXITED ...
VIOLATION mode=managed-hook-session-start lease=QUARANTINED descendants=KNOWN_SET_EXITED ...
VIOLATION mode=config-project-layer lease=QUARANTINED descendants=KNOWN_SET_EXITED ...
FAIL: 10 of 10 captured rows violate the atomicity contract
PROBE_EXIT_CODE=1
```

### 4.3 失败隔离说明（重要）

- 本轮**没有**通过新增 `ignore`、删除断言或修改门禁来换取全绿；
- 缺陷的「失败」由**仓库外的独立契约探针**产生（非零退出码 **1**），
  输出与捕获行一并归档于 `evidence/b1-mac-td-007-probe.txt`、
  `evidence/b1-mac-td-007-captured.jsonl`（原始 JSON Lines 捕获）与
  `evidence/b1-mac-td-007-captured.json`（同源元数据文档）；
- 仓库内的复现测试**如实断言被观测到的当前状态**（两个不一致字段同时成立），
  因此**不污染**正常全量回归，同时使缺陷形态**无法被静默改变**；
- 缺陷复现测试与正常全量回归**分别记录、分别计数**：
  复现测试 **1 passed / 0 failed**（独立执行），
  正常全量回归 **439 passed / 0 failed / 3 ignored**（独立执行）。

---

## 5. 可达性与影响面（如实评估）

| 维度 | 结论 | 依据 |
|---|---|---|
| **Official 生产路径** | **今天不可达** | `Profile::Official::helpers_cleared()` 恒为 `false`（编译期常量）→ `clear` 恒 false → `descendants` 恒落 `UNKNOWN`。另：`Host::create()` 非 fixture 返回 `Self::default()`（`owner=None`），当前生产构建中 `Owner::close()` 不可达 |
| **Fixture / 测试路径** | **可达且稳定复现** | 10 个既有模式，2 条触发路径，100% 复现 |
| **对现有断言的影响** | **静默** | 既有相关测试只断言 `lease` 与 `request` 计数，**不断言 `descendants`**，因此该不一致此前从未被任何测试发现 |
| **对 `Ledger::open` 完整性校验的影响** | **不被拒绝** | `ledger.rs:59` 的 `CHAT_ONLY_QUIESCED` 条件不适用于 `QUARANTINED` 行 |
| **对历史行的影响** | **无** | 真实账本两代 `runtime` 行在实现前后逐字节一致；`descendants` 仍为 `UNKNOWN` |
| **对 Official 租约释放的影响** | **无直接授权后果** | 触发条件要求 `clear==true`，而 Official 下不可能成立；且 `KNOWN_SET_EXITED` 对 Official 的写入受 I-21 独立禁止 |

**风险定性**：该缺陷当前**不**构成 Official 租约释放路径，但它是**落库一致性与证据语义的真实缺陷**：
同一行同时声称「已知集合已退出」与「租约已被隔离」，二者由两个互不原子的语句分别决定。
一旦未来 `helpers_cleared()` 门禁开启（D6/AUTH-B4）或引入新的 `clear` 成立条件，
该不一致将直接出现在 `QUARANTINED` 行上，**且不会被现有完整性校验拦截**。

---

## 6. 本轮**未**实施的内容（无授权）

1. **未修改任何生产生命周期逻辑**（`mod.rs:611-635`、`ledger.rs` 逐字未动）。
2. **未改变任何既有 SQL 安全谓词**（契约 C-5）。
3. **未修正 `Ledger::open` 的完整性校验**。
4. **未新增迁移**（`descendants` 取值域未扩展）。
5. **未修改既有测试的断言**。

### 6.1 后续修复方向（**仅登记，本轮未实施**）

供 B-4 / 独立修复授权裁决参考，**不在本轮实施**：

- **方向一（最小改动）**：把 `mod.rs:611-620` 的第一条 UPDATE 与 `mod.rs:621` 的租约迁移
  合并为**同一事务**，并让 `descendants` 的写入**以 `lease='HELD'` 为前置谓词**。
  与契约 C-4 / I-25 一致，但**必须**逐字保留现有 SQL 安全谓词（C-5）。
- **方向二（提交后核验）**：保留两条语句，但在写入 `descendants` 前先确认租约迁移
  **确实会产生预期结果**（受 C4 约束的纯决策函数在 B-2 引入）。
- **两条方向都必须附带**：`Ledger::open` 的完整性校验是否需要新增
  「`QUARANTINED` 行不得携带 `KNOWN_SET_EXITED`」的约束——**这是独立裁决项**，
  需评估对既有两代历史行（`descendants='UNKNOWN'`）的兼容性。

**本报告不构成对修复方案的批准，也不构成对该缺陷影响面的最终裁决。**

---

## 7. 未复现 / 未验证事项（如实登记）

1. **官方真实运行时**：本轮**未**启动真实 Provider，因此**未**在真实官方进程下观测该路径
   （且 Official 下该路径今天不可达）。
2. **Windows 路径**：`process_host.rs` 的 Job Object 路径**未**在本轮验证
   （本轮为 macOS 环境）。
3. **其它未登记的 fixture 模式**：既有白名单中未纳入本轮复现的模式
   （例如 `logout`、`account-updated-dirty`、`quota-null`、`quota-missing`、`quota-string`）
   **未**单独执行。它们是否同样复现**未验证**——本报告**不**声称它们不复现。
4. **非白名单模式**（如 `tool-*`、`forbidden`、`crash`、`chat-hang`）：
   这些模式会置 anomaly 或产生非零退出，`clear` 不成立，按分析**不应**复现；
   本轮**未**逐一执行。
5. **`Ledger::open` 校验是否应新增约束**：**未裁决**。

> **重要**：本轮确认的是「该缺陷在既有 fixture 的两条触发路径上稳定复现」。
> 本报告**不**声称该缺陷在所有可能路径上普遍存在，也**不**声称它在某些未测路径上不存在。

---

## 8. 证据清单

| 文件 | 内容 |
|---|---|
| `evidence/b1-mac-td-007-captured.jsonl` | 10 行捕获账本行的**原始 JSON Lines** 输出（脱敏：仅 fixture 模式名与账本字段值） |
| `evidence/b1-mac-td-007-captured.json` | 同源元数据文档（`rows` 数组）；探针同样可直接消费 |
| `evidence/b1-mac-td-007-probe.txt` | 独立契约探针输出、非零退出码与可直接复制的复现命令 |
| `evidence/mac-td-007-verify.py` | 独立契约探针脚本（只读 JSONL 或 JSON 文档） |
| 原始日志 | 本机受限证据目录 `logs/`（含绝对路径，不上传） |

---

## 9. 最终状态

**`READY_FOR_R2_B1_REVIEW`**

MAC-TD-007：**REPRODUCED**（10/10，两条触发路径），失败证据已归档，
**未修复**（本轮无授权），修复方向仅登记待裁决。

> 2026-12-25 定向修订说明：F-1 / F-2 的 test-only 修复**不涉及本缺陷**，
> 10/10 捕获行在修订后重跑**逐行不变**；F-3 仅修正证据格式与探针输入兼容性，
> 探针对两个已发布文件均输出 10/10 `VIOLATION` 并以 **exit 1** 结束。

---

## 10. Phase B-2 修复候选（2026-12-25）

AUTH-B2 授权在 Phase B-2 修复本缺陷。修复候选已实现于隔离分支
`minimax/macos-provider-r2-b2-001`（自 B-1 已验收 head `45f8146…` 创建），
**待独立安全复核与人类验收后方可采纳**。

### 10.1 修复内容

新增 `Ledger::commit_close(gen, intent)`：在**一个事务**内完成租约迁移尝试、descendant 证据写入与
（未落地时的）quarantine 语义。候选 descendant 值**仅在租约迁移恰为 1 行时**才可提交；
否则提交回退值（`KNOWN_RESIDUAL` 或 `UNKNOWN`，**永不为** `KNOWN_SET_EXITED`）。
三条 SQL（quiesce 安全谓词、证据写入、quarantine）**逐字未改**。

### 10.2 修复前后对照（实测）

| | 修复前（B-1 归档） | 修复后（B-2） |
|---|---|---|
| 10 行捕获 | `lease=QUARANTINED` + `descendants=KNOWN_SET_EXITED` | `lease=QUARANTINED` + **`descendants=UNKNOWN`** |
| 独立契约探针 | `FAIL: 10 of 10 …`，**exit 1** | **`PASS: 10 captured rows …`，exit 0** |
| 正常关闭路径 | `CHAT_ONLY_QUIESCED` + `KNOWN_SET_EXITED` | **完全不变** |

修复前捕获（`evidence/b1-mac-td-007-captured.jsonl`）**保留归档不动**；
修复后捕获另存为 `evidence/b2-mac-td-007-captured.jsonl`。

### 10.3 仍未裁决的事项

- `Ledger::open` 的完整性校验**未**新增「`QUARANTINED` 行不得携带 `KNOWN_SET_EXITED`」的约束；
  是否需要该约束属**独立裁决项**，本轮未裁决。
- 本修复是**候选**，未经独立安全复核，**未被采纳**。