# PROVIDER-R2-B1-TEST-RESULTS.md

**任务**：`LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Phase B-1
**执行者**：MiniMax Code · M3.1 Flash
**配套文档**：`PROVIDER-R2-B1-IMPLEMENTATION-RECEIPT.md`、`MAC-TD-007-REPRODUCTION-REPORT.md`
**最终状态**：**`READY_FOR_R2_B1_REVIEW`**

> 原始日志保留在本机受限证据目录（`<HOME>/Desktop/Libravion/macos-development/PROVIDER-TRUST-FIX-001/logs/`），
> 含本机绝对路径与编译输出，**不上传**；本文件是脱敏后的结果派生。
> 主机：`aarch64-apple-darwin`，`rustc 1.100.1 (20ddd0171 2026-11-25)`。

---

## 1. 汇总

| # | 验证项 | 命令类别 | 退出码 | 计数 | 结果 |
|---|---|---|---|---|---|
| 0 | 改动前基线全量回归 | `cargo test --offline --locked` | 0 | **427 passed / 0 failed / 3 ignored** | 基线确认 |
| 1 | B-1 全部专项测试 | `cargo test --offline --locked r2_b1_` | 0 | **11 passed**（首轮）→ **13 passed / 0 failed / 0 ignored**（定向修订后，+2 条 F-1/F-2 负向回归测试） | 通过 |
| 1b | MAC-TD-007 专项测试（独立） | `cargo test --offline --locked mac_td_007` | 0 | **1 passed / 0 failed / 0 ignored**（52.58 s，定向修订后重跑） | 通过（缺陷已复现） |
| 2 | Scope 相关回归 | `cargo test --offline --locked scope` | 0 | **17 passed / 0 failed / 0 ignored** | 通过 |
| 3 | MAC-TD-007 独立合成验证 | 复现 + **仓库外契约探针** | 复现 0 / **探针 1** | 10/10 行违反原子性契约 | **缺陷已复现**（探针非零退出即为失败证据） |
| 4 | 完整默认并行 Rust 回归 | `cargo test --offline --locked` | 0 | **439 passed / 0 failed / 3 ignored**（首轮）→ **441 / 0 / 3**（F-1/F-2 定向修订后） | 通过 |
| 5a | ARM64 默认 Release 构建 | `cargo build --release --offline --locked --bin Libravion` | 0 | 产物 arm64 | 通过 |
| 5b | Release 隔离门禁扫描 | 字节级扫描 | — | G-2 0 违规 / G-13 0 违规 | 通过 |
| 5c | Release + `--cfg h1_handshake_probe` | 同上 + probe cfg | **101** | 预期失败且确实失败 | 通过 |
| 5d | Release 产物同环境 A/B 归因 | 候选 / 候选+1 行注释 / B-1 树 | 0 | B ≡ C 逐字节相同 | 通过 |
| 6 | debug probe 构建（**仅构建，不执行**） | `cargo build --offline --locked --bin Libravion` + probe cfg | 0 | 产物 arm64 | 通过 |

---

## 2. 回归计数对比

| | 基线（改动前） | 本轮（最终源码） | 差异 |
|---|---|---|---|
| passed | 427 | **439** → **441** | **+12**（B-1）→ **+14**（含 F-1/F-2 负向回归测试） |
| failed | 0 | **0** | 0 |
| ignored | 3 | **3** | 0（**逐条相同**，无新增 ignore） |
| 退出码 | 0 | **0** | — |
| 用时 | 80.28 s | **93.17 s** → **91.23 s**（定向修订后） | — |

3 个 ignored 测试与基线**完全相同**（未修改、未新增、未隐藏）：

- `agent_adapter::dsh_acp::tests::actual_windows_install_probe_uses_read_only_asar`（需本机已安装的 DeepSeek Harness）
- `github_mcp::tests::live_github_mcp_list_issues_reads_bound_repository`（需 `gh` 登录与网络）
- `github_mcp::tests::live_github_mcp_reads_repository_pull_requests_branches_and_commits`（需 `gh` 登录与网络）

**基线先行的意义**：本轮在**任何源码改动之前**先跑了一次完整回归并记录 427/0/3，
因此基线与实现之间若存在既有漂移，不会被错误归因给 B-1。

---

## 3. 本轮新增的 14 个测试

| # | 测试名 | 覆盖的契约条目 | 结果 |
|---|---|---|---|
| 1 | `r2_b1_scope_frozen_shape_and_dual_producer_equivalence` | T-R2-S1、T-R2-S2 / V-11 | ok |
| 2 | `r2_b1_scope_digest_stability_and_key_order` | T-R2-S3、T-R2-S4 / V-11 | ok |
| 3 | `r2_b1_scope_shape_drift_is_detectable` | T-R2-S5 | ok |
| 4 | `r2_b1_lifecycle_snapshot_failure_is_unavailable_not_empty` | T-R2-06、T-R2-07 / V-8 | ok |
| 5 | `r2_b1_lifecycle_members_empty_requires_two_settled_empty_observations` | T-R2-08、T-R2-09、T-R2-10 / V-6 | ok |
| 6 | `r2_b1_lifecycle_identity_requires_pid_and_start` | T-R2-11 / V-7 | ok |
| 7 | `r2_b1_lifecycle_attribution_rules_k1_and_k2` | T-R2-12、T-R2-13 / V-4 | ok |
| 8 | `r2_b1_lifecycle_clean_exit_and_escape_are_indistinguishable` | T-R2-01 .. T-R2-05 / V-16、V-17、V-18 | ok |
| 9 | `r2_b1_lifecycle_observation_surface_is_bounded` | T-R2-14 .. T-R2-17 / V-18、V-20 | ok |
| 10 | `r2_b1_tree_exit_confirmed_is_not_assignable_or_authorising` | V-19 / I-14 分域 | ok |
| 11 | `r2_b1_official_profile_gate_stays_closed` | G-6 / V-14 | ok |
| 12 | `mac_td_007_quarantine_then_close_writes_descendants_outside_the_lease_transaction` | MAC-TD-007 复现 | ok |
| 13 | `r2_b1_observation_kind_cannot_be_constructed_outside_the_lifecycle_module` | **F-1** 观察类型在模块外不可构造 | ok |
| 14 | `r2_b1_lifecycle_settle_threshold_cannot_wrap_around` | **F-2** settle 阈值比较无损 | ok |

---

## 4. WP-B1-1 · scope 双生产者一致性锁定（逐项结果）

**关键点：直接调用两个真实生产者**（`h1_probe::build_scope(&base, &home)` 与 `Owner::scope()`），
**没有**复制其逻辑后比较测试替身。

| ID | 断言 | 实测 |
|---|---|---|
| T-R2-S1 | 两生产者输出**逐字节相同**；解析后键集**恰为 10 个既有键**；`policy==2`；其余 9 键取值与冻结值一致 | 键集实测 = `authMethod, billing, codexHome, configSha256, credentialsStore, home, isolation, permission, policy, provider`；常量取值 = `chatgpt / chatgpt / keyring / openai / chatgpt / isolatedDynamicTools+ephemeral / chat-only / 2`；路径派生值 = `home`、`codexHome`（末段 `codex-home`）、`configSha256` | 
| T-R2-S2 | 同一 `(base, home)` 上两生产者逐字节相等 | 通过（`assert_eq!(from_probe.as_bytes(), from_owner.as_bytes())`） |
| T-R2-S3 | 同一 `(base, home)` 重复计算摘要恒等 | 通过（字节相等且 `Sha256::digest` 相等） |
| T-R2-S4 | 键序为字典序；**插入顺序变化不改变输出** | 通过：解析后键序已为字典序；按逆序插入重建后 `to_string` 与原串逐字节相等 |
| T-R2-S5 | 多一键 / 少一键 / `policy` 变化三种漂移均可检出 | 通过（三者序列化结果均 ≠ 冻结串） |

**键序前提的独立核验**：`serde_json` 的已解析特性集合为
`default, alloc, std, raw_value, unbounded_depth`——**`preserve_order` 未被启用**，
因此 `serde_json::Map` 为 `BTreeMap`，序列化键序为字典序。该前提与真实账本中已落库 scope
的实际排序一致（`authMethod` 排首、`provider` 排尾），二者相互印证。

---

## 5. WP-B1-2 .. WP-B1-4 · 生命周期机制专项

### 5.1 可注入观测源与 fail-closed

| ID | 场景 | 期望 | 实测 |
|---|---|---|---|
| T-R2-06 | `snapshot()` 返回 `Err` | `Observation::Unavailable`；`members_empty` → `None` | 通过 |
| T-R2-07 | 快照不完整 / 超时 | `Unavailable`（fail-closed） | 通过。**如实说明**：本轮把「失败 / 超时 / 返回不完整」统一表达为注入源的错误返回（三者在接口上同属一次枚举未成功），测试覆盖该错误分支；本轮**未**构造「返回部分行但无错误」的第二种失败形态，因为该形态需要在接口层引入完整性标志，超出 B-1 授权的形状要求 |
| T-R2-08 | 第一次空、第二次出现可归因进程 | `members_empty` → `None` | 通过 |
| T-R2-09 | 两次观测间隔 < `settle_ms` | `None` | 通过（100 ms < 250 ms） |
| T-R2-10 | 任一观测发现成员 | `None`；成员可枚举 | 通过（成员数 1，归因为 `Group`） |

### 5.2 身份与归因

| ID | 场景 | 期望 | 实测 |
|---|---|---|---|
| T-R2-11 | 同 `pid`、不同 `start` | 判为**不同进程**；不得判为已退出 | 通过：被重用的 pid 行**不是**成员；引用该 pid 的子进程在重用点**链断开**，只剩 `Group` 归因 |
| T-R2-12 | K1 命中 / 不命中 | 判定正确 | 通过：同组行 → `Group`；异组行 → 无归因 |
| T-R2-13 | K2 命中 / 不命中（含 reparent） | 命中正确；reparent 后**不可达** | 通过：直系与孙代各得 `Group + Ancestry`；`setsid` 且被 reparent 的行**不在已知集合内** |

### 5.3 观测不可区分性（WP-B1-3，C2 核心）

构造两个场景，世界模型**仅存在于测试构造中**：

- **场景 A（真正干净退出）**：root 已退出、进程组为空、无管道持有者、不存在任何后代。
- **场景 B（存在不可归因的逃逸后代）**：存在一个后代，已 `setsid` 脱离本组、已关闭继承的 fd、
  已被 reparent 到 `launchd`，其 `(pid, ppid, pgid, sid, uid, start)` 与场景 A 中某个无关进程
  **完全相同**。

| ID | 断言 | 实测 |
|---|---|---|
| T-R2-01 | 两场景传入被测函数的**可观测输入逐字节相同** | 通过（同一 `Vec<ProcessRow>`，Debug 渲染逐字节相等） |
| T-R2-02 | 观测机制对两场景的**输出完全相同** | 通过（`Observation` 相等；`members_empty` 结果一致） |
| T-R2-03 | **不得**注入全知标签 | 通过：被测函数只接受投影后的行与显式时间戳；「删除世界模型后输入与输出不变」的断言自证（`without_world == a1`） |
| T-R2-04 | 两场景**均不得**获得释放依据 | 通过（证据层）：(a) `MembersEmpty` 无任何可用于授权的字段或方法；(b) `CompletenessEstablished` **不可构造**；(c) 由 `MembersEmpty` 无法构造出任何释放依据类型 |
| T-R2-05 | 「成员为空」与「完整性成立」在类型上分离 | 通过（两个独立类型；后者空枚举） |

**补充断言（更强的形式）**：即使被逃逸后代**可被枚举**，归因机制仍**无法**把它识别为本 generation 的成员
（已脱离进程组、祖先链不可达）。这比「不可枚举」更强，已在测试中显式断言。

### 5.4 观测面边界与不可伪造性

| ID | 断言 | 实测 |
|---|---|---|
| T-R2-14 | K3 不存在 | 通过（静态令牌扫描：`environ`、`getenv`、`EnvMarker` 等零命中；`Attribution` 仅 `Group`、`Ancestry` 两变体） |
| T-R2-15 | K4 真实枚举不存在 | 通过（静态扫描；模块无 fd 相关路径） |
| T-R2-16 | 完整性不可伪造 | 通过：**编译期**——空匹配 `match value {}` 仅对不可驻留类型成立，一旦新增变体即编译失败；**运行时**——源码扫描断言该类型在代码行中只出现一次且为声明 |
| T-R2-17 | 无外部构造路径 | 通过（`MembersEmpty` 与 `CompletenessEstablished` 无任何 `impl` 块；`Observation` 的 `impl` **只含四个只读访问器**，无构造器、无转换；无 `impl Default`/`impl From<`/`from_str` 等）。**更正**：本条原写「无 `impl Observation`」，该表述在 F-1 修订后不再成立——`impl Observation` 现仅承载只读访问器，构造边界改由**私有 kind 类型**在编译期保证，见 §10 |

### 5.5 V-19 负向测试（`TREE_EXIT_CONFIRMED` 分域）

| 域 | 要求 | 实测 |
|---|---|---|
| 禁止域：生产源码 | 零命中 | **0 命中**（扫描 `src/` 全部 `.rs`） |
| 禁止域：Release 产物 | 零命中 | **0 命中** |
| 允许域：负向测试 | 允许命中 | 仅 `src/native/chat/tests.rs` 一处 |

断言方式：递归遍历 `CARGO_MANIFEST_DIR/src` 下全部 `.rs`，命中即分类；
生产源码命中集必须为空，允许域命中集必须**恰好**等于本负向测试文件。

---

## 6. MAC-TD-007 独立合成验证（**缺陷复现测试与正常全量回归分别记录**）

| 轮次 | 命令 | 退出码 | 结果 |
|---|---|---|---|
| 缺陷复现（独立执行） | `cargo test --offline --locked mac_td_007 -- --nocapture` | 0 | 1 passed；输出 6 行实测账本行 |
| 契约探针（**仓库外**，独立于测试套件） | `python3 evidence/mac-td-007-verify.py <captured>` | **1** | **FAIL: 10 of 10 captured rows violate the atomicity contract** |
| 正常全量回归（独立执行） | `cargo test --offline --locked` | 0 | 439 passed / 0 failed / 3 ignored |

**失败隔离的诚实说明**：本轮**没有**通过新增 `ignore`、删除断言或修改门禁来换取全绿。
缺陷的「失败」由**仓库外的独立契约探针**产生（非零退出码 1，输出与捕获行一并归档于
`evidence/b1-mac-td-007-probe.txt`）；仓库内的复现测试**如实断言被观测到的当前状态**
（`lease=QUARANTINED` 与 `descendants=KNOWN_SET_EXITED` 同时成立），
从而**不污染**正常全量回归，同时使缺陷形态无法被静默改变。

被捕获的 6 行（脱敏后公开于 `evidence/b1-mac-td-007-captured.json`）：

| fixture 模式 | lease | descendants | reason | root | grp | pipes | request 行 |
|---|---|---|---|---|---|---|---|
| `third-party-origin` | QUARANTINED | **KNOWN_SET_EXITED** | REQUEST_OR_IDENTITY_UNKNOWN | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `api-key-account` | QUARANTINED | **KNOWN_SET_EXITED** | REQUEST_OR_IDENTITY_UNKNOWN | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `quota-false` | QUARANTINED | **KNOWN_SET_EXITED** | REQUEST_OR_IDENTITY_UNKNOWN | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `account-mismatch` | QUARANTINED | **KNOWN_SET_EXITED** | REQUEST_OR_IDENTITY_UNKNOWN | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `spend-control-reached` | QUARANTINED | **KNOWN_SET_EXITED** | REQUEST_OR_IDENTITY_UNKNOWN | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `account-changed` | QUARANTINED | **KNOWN_SET_EXITED** | REQUEST_OR_IDENTITY_UNKNOWN | WAIT:0 | EMPTY_OBSERVED | 1 | 1（completed） |
| `config-file-store` | QUARANTINED | **KNOWN_SET_EXITED** | START_FAILED | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `config-plugins-enabled` | QUARANTINED | **KNOWN_SET_EXITED** | START_FAILED | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `managed-hook-session-start` | QUARANTINED | **KNOWN_SET_EXITED** | START_FAILED | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |
| `config-project-layer` | QUARANTINED | **KNOWN_SET_EXITED** | START_FAILED | WAIT:0 | EMPTY_OBSERVED | 1 | 0 |

细节见 `MAC-TD-007-REPRODUCTION-REPORT.md`。

---

## 7. 构建与门禁结果（可复算）

### 7.1 产物

| 产物 | sha256 | 架构 |
|---|---|---|
| 默认 Release | `89b8de528b0700a519cdb9d0a6d9fe9bf2ec919ceab4ae34ff4d82d59a99a648` | Mach-O 64-bit executable arm64 |
| debug probe（仅构建） | `e30ec82ca66cca90b83eb68f3bc598d161249a4280d4331d47e1da9a557df84f` | Mach-O 64-bit executable arm64 |
| 候选 `c45d96e` 同环境重建 | `09b0e9d291fe02fd9f3ab2cec8033e502c2e421ac83475a5eef16a1066071ff6` | Mach-O 64-bit executable arm64 |

### 7.2 G-2 默认 Release 标记扫描（13 个，全部 ABSENT，0 违规）

`RECOVERY_PROBE_DONE`、`H1_PROBE_DONE`、`H2_AUTH_DONE`、`--recover`、`--codex-state`、
`--h2-auth`、`--h3-approve`、`--h3-account`、`h3-human:`、`h3_probe`、`人工授权`、
`h3-approval-archive-v1`、`H3 诊断阶段仅允许`。

### 7.3 G-13 新增模块在 Release 产物中的隔离（全部 ABSENT，0 违规）

`src/native/chat/lifecycle.rs`、`CompletenessEstablished`、`MembersEmpty`、`KnownSetMember`、
`ProcessIdentity`、`ProcessRow`、`members_empty`、`process table snapshot unavailable`、
`native::chat::lifecycle`、`Attribution`、`TREE_EXIT_CONFIRMED`。

> 产物内出现的 `lifecycle.rs` 字样**全部**来自 Rust 标准库与 tokio
> （`std/src/thread/lifecycle.rs`、`tokio::thread::lifecycle`），与本轮新增模块无关。

### 7.4 G-3 / G-4

- `release + --cfg h1_handshake_probe`：**exit 101**，`error: The H1 handshake diagnostic probe is forbidden in release builds`。
- `debug + --cfg h1_handshake_probe`：**exit 0**，**仅构建、未执行**。

### 7.5 Release 产物同环境 A/B 归因

| 构建 | 源码 | 产物 sha256 |
|---|---|---|
| A | 候选 `c45d96e` | `09b0e9d2…71ff6` |
| B | 候选 + 同位置**一行注释**（不引入任何模块） | `89b8de52…9a648` |
| C | 本轮 B-1 树 | `89b8de52…9a648` |

**B ≡ C 逐字节相同** → 差异唯一来源是 `mod.rs` 插入一行造成的 **panic 位置行号偏移**，
新增模块内容对 Release 产物**贡献零字节**。详见实现收据 §10。

---

## 8. 真实 provider 账本只读核验（实现前后各一次）

| 项 | 前 | 后 |
|---|---|---|
| 摘要后缀 | `c12a` | `c12a`（**逐字节一致**） |
| `integrity_check` | ok | ok |
| `user_version` | 1 | 1 |
| `runtime` 行 | 2（字段未改写） | 2（**逐字段一致**） |
| `approval` / `recovery` / `request` | 1 / 2 / **0** | 1 / 2 / **0** |
| `chat-only/` 目录 | 仅 `lease.sqlite3` | 仅 `lease.sqlite3`（无 `-wal`/`-shm`） |

核验方式：`sqlite3` 以 `file:<path>?mode=ro&immutable=1` URI 打开（只读 + immutable）。

---

## 9. 未验证 / 本轮明确未声称的事项

1. **真实进程表观测**：本轮全部为注入式快照，**未**读取真实进程表（AUTH-B3）。
2. **完整进程树退出**：本轮**不**声称、也**未**证明任何「完整进程树已退出」。
3. **R-ESCAPE 闭合**：**未**闭合，且本轮明确不予声称闭合。
4. **三次采样协议**：本轮实现为两次采样；「两次之间出现又消失」的进程不可观测，
   该盲区已在实现收据 §4.2 第 3 条据实登记。
5. **K3 / K4**：K3 禁用（未实现、未预留路径）；K4 未实现（需独立授权）。
6. **Official 路径**：未开启门禁、未启动真实 Provider、未产生任何真实 generation。
7. **MAC-TD-007 的生产修复**：本轮**未**修复（无授权）。

## 10. Phase B-1 定向修订验证（F-1 / F-2 / F-3）

定向修订由 Human 在 [Issue #32 评论 8058676495](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8058676495) 授权，针对 Antigravity 独立评审（[评论 8057902655](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8057902655)）的 F-1 / F-2 / F-3。

| 验证项 | 方式 | 结果 |
|---|---|---|
| F-1 编译期反证（独立） | 用评审同形的直接构造手法在 `tests.rs` 临时插入探针并编译 | **exit 101**：`E0433`（`ObservationKind` 类型不可访问）+ `E0423`（私有字段不可构造）；探针随后移除，工作树复原 |
| F-1 负向回归测试 | `cargo test --offline --locked r2_b1_observation_kind_cannot_be_constructed_outside_the_lifecycle_module` | **ok**（剥离注释与字符串字面量后扫描全 crate：`lifecycle.rs` 之外零构造；构造点恰 2 处且都在 `observe()`；可见面恰为 4 个只读访问器） |
| F-2 负向回归测试 | `cargo test --offline --locked r2_b1_lifecycle_settle_threshold_cannot_wrap_around` | **ok**（`u64::MAX`、`u64::MAX-1`、`(i64::MAX as u64)+1`、`1<<63`、`1<<62` 五种阈值均断言 `None`；阈值满足时仍产出事实） |
| F-1 负向测试的**变异检测** | 人为放开 `ObservationKind` 与元组字段、并在测试文件中加入一处外部构造后重跑 | 该测试**如实失败**：`an observation must not be constructible outside the lifecycle module: [... names the observation kind, ... constructs an observation]`；还原后转绿 → 该测试**非空转** |
| F-2 负向测试的**变异检测** | 人为恢复有损的 `u64 → i64` settle 比较后重跑 | 该测试**如实失败**：`a settle threshold of 18446744073709551615 must not be bypassed`；还原后转绿 → 该测试**非空转** |
| B-1 专项合计 | `cargo test --offline --locked r2_b1_` | **13 passed / 0 failed / 0 ignored** |
| 完整默认并行回归 | `cargo test --offline --locked` | **441 passed / 0 failed / 3 ignored**（exit 0，91.23 s）；ignored 与基线逐条相同 |
| MAC-TD-007 独立复现 | `cargo test --offline --locked mac_td_007` | **1 passed**（52.58 s），10/10 行仍复现，**未修复** |
| F-3 探针双格式 | 对已发布的 `.jsonl` 与 `.json` 分别执行 `mac-td-007-verify.py` | 两者均输出 **10/10 VIOLATION** 并以 **exit 1** 结束 |
| G-1 默认 Release | `cargo build --release --offline --locked --bin Libravion` | exit 0；sha256 **`89b8de52…9a648`**，与修订前**逐字节相同** |
| G-2 / G-13 扫描 | 字节级扫描 | G-2 **0 违规**；G-13 **0 违规**（含新增令牌 `ObservationKind`、`Observation(ObservationKind`） |
| G-3 Release + probe cfg | 同上 + `--cfg h1_handshake_probe` | **exit 101** |
| G-4 debug probe | 同上（debug，**仅构建不执行**） | exit 0；sha256 `e30ec82c…df84f`，与修订前相同 |
| 同环境 A/B | 候选 + 同位置一行注释 vs 本修订树 | **IDENTICAL**（均 `89b8de52…`） |
| 源码差异 | `git diff --numstat 3867a8b..HEAD -- apps/desktop/src-tauri` | 仅 `lifecycle.rs`（+65 / −20）与 `tests.rs`（+161 / −6）；`mod.rs` **未改**，生产代码零改动 |

> 本节不改变 §9 的任何未验证声明：MAC-TD-007 仍**未修复**，R-ESCAPE 仍**未闭合**，
> V-6 仍只**部分覆盖**，`KNOWN_SET_SETTLE_MS` 仍**只是测试参数**。
