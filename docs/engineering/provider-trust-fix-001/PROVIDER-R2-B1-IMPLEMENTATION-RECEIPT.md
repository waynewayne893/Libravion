# PROVIDER-R2-B1-IMPLEMENTATION-RECEIPT.md

**任务**：`LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Phase B-1
**性质**：最小生命周期证据机制实现与合成验证
**执行者**：MiniMax Code · M3.1 Flash
**战略状态**：`R2_B1_AUTHORIZED_WITH_LIMITS`
**最终状态**：**`READY_FOR_R2_B1_REVIEW`**

---

## 1. 固定基线与身份核验

| 项 | 值 | 核验方式 |
|---|---|---|
| Repository | `waynewayne893/Libravion` | `git ls-remote origin` |
| Branch | `minimax/macos-provider-trust-fix-001` | `git rev-parse --abbrev-ref HEAD` |
| Source Candidate | `c45d96ed717c92b6466d1bc6ebd43681eb0b6b7b` | `git rev-parse` |
| 本轮输入 Evidence HEAD | `8d7800e23a118d5da5ef93f77dc88e1ab09ac5c6` | `git rev-parse HEAD` |
| 本轮开始时远端 HEAD | `8d7800e23a118d5da5ef93f77dc88e1ab09ac5c6` | `git ls-remote origin refs/heads/minimax/macos-provider-trust-fix-001` |
| `origin/main` | `264eb751261572f1065780100e576ccc5cc116b0` | `git ls-remote origin refs/heads/main`（**未修改**） |
| 开工前工作树 | clean（`git status --porcelain` 为空） | — |
| `c45d96e..8d7800e` 源码差异 | **空** | `git diff --stat c45d96e..HEAD -- apps/desktop/src-tauri/src` |
| 公开证据清单 | **35 项全部 OK**，清单集合与磁盘文件集合完全一致 | `shasum -a 256 -c SHA256SUMS-PUBLIC.txt` + 集合 `diff` |
| 本轮第一类（实现与测试）提交 | `3122a69c52298c5e372d0094156a13bf34808036` | 本轮新增 |
| 本轮第二类（证据与文档）提交 | `efb6785ca0fac524659510b3ec5cb40fb1b17cb5` | 本轮新增 |
| 定向修订第一类（F-1/F-2 修订实现与测试）提交 | `{REV1}` | 本轮新增 |
| 定向修订第二类（F-3 证据与文档修订）提交 | 即本文件所在提交；推送后的远端 HEAD | 本轮新增 |

修订后的三份 R2 文档已按要求读取：
`PROVIDER-R2-LIFECYCLE-ANALYSIS.md`（v1.1）、`PROVIDER-R2-LIFECYCLE-CONTRACT.md`（v1.1）、
`PROVIDER-R2-IMPLEMENTATION-PLAN.md`（v1.1）。

**读取顺序如实记录**：PLAN 与 CONTRACT 在开工前读取并作为实施依据；ANALYSIS 在实现与验证
完成后补读，并逐条复核其 §0 事实分级、§1.2 源码摘要、§1.3 账本基线、§2.1 关闭判定链、
§2.13 MAC-TD-007 发现、§5 危害与证据设计、§6 D1–D6 裁决、§8 RR-1..RR-12 剩余风险——
**复核结果与本轮实施及本收据无矛盾**。其中 ANALYSIS §8 的 **RR-10**（原记「具体测试是否实际产出
该不一致行」为 `[A]` 未证实）、**RR-5**（scope 双生产者无一致性锁定）、**RR-12**（「已知集合为空」
可能被误当作「完整性成立」）三项，正是本轮以实测证据闭合的项目。

**未重新开展 Phase A / A.1 研究。**

---

## 0. Phase B-1 定向修订（F-1 / F-2 / F-3）· 2026-12-25

### 0.1 修订来源与授权

| 项 | 值 |
|---|---|
| 独立评审记录 | [Issue #32 评论 8057902655](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8057902655)（Antigravity，独立于执行者，R1 / attempt 1，只读单次） |
| Human 授权 | [Issue #32 评论 8058676495](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8058676495)：授权 MiniMax Code 一次性修复 F-1、F-2、F-3 |
| 固定起始 head | `3867a8b1b78cd326f5f22d7fb986f5bea973bb0d`（开工前已核对本地与远端一致，未触发停止条件） |
| 边界 | 仅 test-only 修复；不改生产代码；不修 MAC-TD-007；不启动 B-2..B-5；不触碰真实 Provider / 认证 / 模型 / 账本写入 / 凭据 / `main` / merge / tag / release |
| 定向修订第一类提交 | `{REV1}`（实现与测试） |
| 定向修订第二类提交 | 即本文件所在提交；推送后的远端 HEAD |
| 评审状态 | 仍为 `CHANGES_REQUESTED`，等待定向复核与 Human 验收 |

### 0.2 三项发现的处置

| ID | 评审结论 | 本轮处置 | 验证 |
|---|---|---|---|
| **F-1** | `pub(super) enum Observation` 的变体字段**继承枚举的可见性**，父模块可直接构造 `Observation::Observed { members: vec![], at }` 并取得 `Some(MembersEmpty)`；原 §4.1 / §4.2 的「变体字段私有」表述**不成立** | `Observation` 改为**私有字段元组结构** `pub(super) struct Observation(ObservationKind);`，`ObservationKind` 为**模块私有类型**，唯一构造点是 `observe()`；对外只暴露四个只读访问器 | **编译期反证**：用评审同形的直接构造手法编译，产出 `E0433`（类型不可访问）与 `E0423`（私有字段不可构造），构建 exit 101；新增负向回归测试 `r2_b1_observation_kind_cannot_be_constructed_outside_the_lifecycle_module`（剥离注释与字符串字面量后扫描全 crate：断言 `lifecycle.rs` 之外零构造、构造点恰 2 处且都在 `observe()`、可见面恰为四个只读访问器） |
| **F-2** | `if elapsed < settle_ms as i64` 的 `u64 → i64` 转换在 `settle_ms > i64::MAX` 时回绕为负，使 settle 检查被绕过 | `elapsed_ms` 改为返回 `Option<u64>`（无符号时长），`members_empty` 直接以 `u64` 比较，**不再存在有损转换** | 新增负向回归测试 `r2_b1_lifecycle_settle_threshold_cannot_wrap_around`：对 `u64::MAX`、`u64::MAX-1`、`(i64::MAX as u64)+1`、`1<<63`、`1<<62` 五种阈值均断言 `None`；并断言阈值满足时仍产出事实 |
| **F-3** | `b1-mac-td-007-probe.txt` 指向 `.json`，而 `mac-td-007-verify.py` 按 JSONL 逐行解析，直接传入会抛 `JSONDecodeError` | 探针改为**同时接受** JSONL 与含 `rows` 数组的 JSON 文档；新增公开证据 `evidence/b1-mac-td-007-captured.jsonl`（**原始测试输出**）；探针说明文件给出可直接复制的复现命令与两种输入格式 | 对**已发布的两个文件**分别执行探针，均输出 10/10 `VIOLATION` 并以 **exit 1** 结束 |

### 0.3 修订对生产行为的影响：**零**

| 项 | 结果 |
|---|---|
| 源码差异 | 仅 `lifecycle.rs`（+65 / −20）与 `tests.rs`（+161 / −6）；`mod.rs` **未改**（摘要不变），生产代码零改动 |
| Release 产物 | sha256 **仍为 `89b8de528b0700a519cdb9d0a6d9fe9bf2ec919ceab4ae34ff4d82d59a99a648`**，与修订前**逐字节相同** |
| 同环境 A/B | 候选 + 同位置一行注释 == 本修订树 == `89b8de52…`，**IDENTICAL** |
| Release 隔离 | G-2 标记扫描 0 违规；G-13 新增模块面 0 违规（含新增令牌 `ObservationKind`、`Observation(ObservationKind`）；G-3 `release + --cfg h1_handshake_probe` **exit 101**；G-4 debug probe 构建 exit 0（仅构建未执行），摘要与修订前相同 |
| 全量回归 | **441 passed / 0 failed / 3 ignored**（修订前 439；+2 为本轮负向回归测试），exit 0；3 个 ignored 与基线逐条相同 |
| Official 门禁 | `helpers_cleared()` 仍为 `false`；`CHAT_ONLY_QUIESCED` 对 Official 继续不可达 |
| 真实账本 | 修订前后只读核验一致（摘要后缀 `c12a`，两代 `runtime` 行未改写，`request` 0 行） |

### 0.4 负向回归测试的**变异检测**（证明测试非空转）

新增加的两条负向回归测试本身也必须被证明是**有效的**。为此在临时工作树中人为制造违规，
观察测试是否如实失败，随后还原并确认转绿：

| 变异 | 人为制造的违规 | 测试反应 |
|---|---|---|
| F-1 | 放开 `ObservationKind` 的可见性与元组字段的可见性，并在测试文件中加入一处外部构造 | `r2_b1_observation_kind_cannot_be_constructed_outside_the_lifecycle_module` **如实失败**：`an observation must not be constructible outside the lifecycle module: [... names the observation kind, ... constructs an observation]`；还原后转绿 |
| F-2 | 恢复有损的 `u64 → i64` settle 比较 | `r2_b1_lifecycle_settle_threshold_cannot_wrap_around` **如实失败**：`a settle threshold of 18446744073709551615 must not be bypassed`；还原后转绿 |

两次变异均**未进入提交**，还原后工作树 clean、HEAD 不变。

### 0.5 一处必须更正的表述

§4.1 与 §4.2 第 2 条原称「`Observation` 的变体字段私有，模块外无法构造」。该表述在 Rust 语义下**不成立**
（枚举变体字段继承枚举的可见性）。本轮已**改正表述并修复实现**：现在的真实性质是
「观察的 kind 为模块私有类型，唯一构造点是 `observe()`」，并由编译期反证与负向回归测试双重锁定。

---

## 2. 授权范围与本轮未实施项

### 2.1 已实施（WP-B1-1 .. WP-B1-5，全部落在计划白名单内）

| WP | 内容 | 落点 |
|---|---|---|
| WP-B1-1 | scope 双生产者一致性锁定 | `native/chat/tests.rs` 新增 3 个测试 |
| WP-B1-2 | 最小进程身份与 K1/K2 归因纯函数 + 可注入观测源 | 新增 `native/chat/lifecycle.rs`（`#[cfg(test)]` 门控） |
| WP-B1-3 | 观测不可区分性验证 | `native/chat/tests.rs` 新增 1 个测试 |
| WP-B1-4 | 证据不足时的 fail-closed 验证 | `native/chat/tests.rs` 新增 4 个测试 |
| WP-B1-5 | 门禁与回归 | 见 §9、§10 |

### 2.2 按 C6 / D6 **明确未实施**（不得在 B-1 预先实现）

- 未实现纯决策函数（受 C4 约束 → 属 **B-2**）。
- 未实现诊断投影（D3 已批准非持久化投影，但 B-1 无接线即无验证价值 → 属 B-2/B-3）。
- **未接入 `Owner::close()`、未接入任何真实 Provider 探针决策路径**（D6）。
- 未实现 K3（环境归因，D2 禁用）；未预留 K3 读取路径或字段。
- 未实现 K4 真实文件描述符枚举（D2 需独立授权）。
- 未读取真实进程表（本轮全部使用注入式快照）。
- 未追加 `tests/stdio-fixture.mjs` 模式（D5）。
- 未启用 `Profile::Official::helpers_cleared()` 门禁（属 AUTH-B4）；未修改任何既有门禁。
- 未修改 Ledger schema、scope 任何键值、pin 生成与比较、既有 SQL 安全谓词、RPC allowlist、`home.rs` 边界。
- 未执行真实 Provider 启动、Recovery、OAuth、模型请求、系统重启；未创建 generation / approval。
- 未对真实 Ledger 进行任何写操作（前后各一次只读核验）。

---

## 3. 变更清单与文件范围（G-7）

### 3.1 变更文件（**全部在计划 §4 白名单内**）

| 文件 | 变更 | SHA-256（本轮最终） | SHA-256（候选 `c45d96e`） |
|---|---|---|---|
| `apps/desktop/src-tauri/src/native/chat/lifecycle.rs` | **新增**（244 行；F-1/F-2 定向修订后 **289 行**） | `9ec22d05a0ec5881b5274c6ffd168d2d12633164ec9be9146424bc6b826254c5` | 不存在 |
| `apps/desktop/src-tauri/src/native/chat/mod.rs` | **+1 行** | `fff84d8cbda483274d575ac2a62e525ccd8dc6c4e4e05998bbc9dbbc0a54bb8e` | `0761ea59cb047cd971f2f9684f116c5279a52397a12d17def2f127f4cb7c1a92` |
| `apps/desktop/src-tauri/src/native/chat/tests.rs` | **+651 行**（仅新增测试，未改动任何既有测试与断言）；定向修订后 **+806 行** | `f1f59106e9cc1d61b17705223b364e006830be87ba75d58dd5a07219ccb3a203` | `3f58f7a14a84c1c72a53e7881d456c21803226f8b4734a5de5b91d5783daf165` |
| `apps/desktop/src-tauri/src/native/chat/ledger.rs` | **未改动** | `794198e074b991b5930ff31ac9e9dc4b421fa905b33864a1849feb31dbb12fb6` | `794198e074b991b5930ff31ac9e9dc4b421fa905b33864a1849feb31dbb12fb6` |

未改动（摘要与候选一致）：`trust.rs` `b28d17aa…1f6`、`policy.rs` `64552151…da88`、
`home.rs` `e69a9df3…032e`、`product.rs` `e8aeb94d…126c`、`h1_probe.rs`、`native.rs`、
`tests/stdio-fixture.mjs`。

### 3.2 `mod.rs` 的 diff（**恰好一行**，G-8 / G-13）

```diff
--- a/apps/desktop/src-tauri/src/native/chat/mod.rs
+++ b/apps/desktop/src-tauri/src/native/chat/mod.rs
@@ -21,6 +21,7 @@ mod home;
 mod ledger;
 pub(crate) mod policy;
 pub(crate) mod product;
+#[cfg(test)] mod lifecycle;
 #[cfg(test)]
 mod tests;
 mod trust;
```

- `Owner::close()`、`close_chat()`、`group_state()`、`helpers_cleared()`、`Evidence`、`Server`、
  任何 `allow_*_rpc`、任何其它 `cfg` 门禁 **均未改动**。
- **scope 的字节零变化**：`h1_probe::build_scope`（`h1_probe.rs:98-115`）与 `Owner::scope()`
  （`mod.rs:430-447`）两个生产者**一个字节都没有被触碰**（两者所在文件分别未被修改；
  `mod.rs` 的唯一改动在第 24 行，位于 `scope()` 之前但不在其函数体内）。
- **声明形式说明**：计划 §4 与门禁 G-13 要求「仅新增一行 `#[cfg(test)] mod lifecycle;`」。
  本轮按该**字面要求**采用单行形式，与同文件其它 `#[cfg(test)] mod x;` 的两行风格不同；
  差异仅为格式，不改变任何行为与语义。

---

## 4. `lifecycle.rs` 的设计（D6 边界内）

### 4.1 类型与函数（按计划 §2 WP-B1-2 的形状要求）

| 项 | 内容 | 说明 |
|---|---|---|
| `ProcessIdentity` | `pid` + `start: (i64, i64)` | **pid 单独不作为身份**；启动时间使 PID 重用可观测 |
| `ProcessRow` | `identity`、`ppid`、`pgid`、`sid`、`uid` | 仅 D2 批准的身份元数据维度 |
| `Anchor` | `root: ProcessIdentity`、`pgid` | 本 generation 的根身份与进程组 |
| `ProcessTable` | `fn snapshot(&self) -> Result<Vec<ProcessRow>>` | 可注入观测源接口；**B-1 不提供真实实现** |
| `Attribution` | `Group`、`Ancestry` | **仅 K1、K2**；无 `EnvMarker`、无第三变体 |
| `KnownSetMember` | `identity`、`attributions` | 已知集合成员 |
| `Observation` | 私有字段元组结构 `Observation(ObservationKind)`；`ObservationKind` 为**模块私有类型** | **模块外无法构造**：kind 类型不可命名，唯一构造点是 `observe()`（F-1 修订后；原「变体字段私有」的表述不成立，见 §0.2） |
| `MembersEmpty` | 两个私有字段，**无任何方法** | **观测事实**；类型上不存在可用于授权的字段或方法 |
| `CompletenessEstablished` | **空枚举（uninhabited）** | 无构造器、无 `Default`、无 `From`、无 `unsafe` 路径 |
| `observe()` | 注入源 → `Observation` | `snapshot()` 失败 → `Unavailable`，**绝不降级为空集合** |
| `attribute()` | 纯函数 | K1（pgid）+ K2（祖先链，按 ppid + 启动时间）求并集 |
| `members_empty()` | 纯函数 | 两次成功观测 + 均为空 + 间隔 ≥ `settle_ms` → `Option<MembersEmpty>` |

### 4.2 关键实现决定

1. **祖先链按 `(pid, 启动时间)` 比较**：父进程的启动时间晚于子进程时判定为 PID 重用，
   **链在此断开**而非延伸（`ancestry_reaches`）。链离开快照（例如被 reparent 到 `launchd`）
   时**不可归因**——这正是 R-ESCAPE 的形态。
2. **`observe` 是唯一构造 `Observation` 的入口**：观察的 kind 是**模块私有类型**，
   模块外（包括测试）无法命名它，也无法用字面量构造观测，只能通过注入源获得。
   （**更正**：本条原写「变体字段私有」，该表述在 Rust 语义下不成立——枚举变体字段
   继承枚举的可见性；F-1 已用私有字段元组结构修复并由编译期反证锁定，见 §0.2。）
3. **`members_empty` 的协议边界（必须如实理解）**：两次采样之间「出现又消失」的进程
   **在本协议下不可观测**。这是两次采样设计的固有限制，也是「成员为空」永远不能推出
   「完整性成立」的根本原因。本轮**没有**声称该「之间」条件已被验证。
4. **纯度**：模块内**无 IO、无时钟、无随机、无全局状态**；`at` 时间戳由调用方注入。
5. **无外部构造路径**：模块内无 `serde`、无反序列化入口、无 `From`/`Default` 实现；
   `MembersEmpty` 与 `CompletenessEstablished` 无任何 `impl` 块；`Observation` 的
   `impl` 块**只含四个只读访问器**，无构造器、无转换（由负向回归测试断言，见 §5）。

### 4.3 静态边界（由测试在运行时断言，不靠人工检查）

`r2_b1_lifecycle_observation_surface_is_bounded` 对 `lifecycle.rs` 源码做字节级断言：
禁止出现 `environ`、`getenv`、`libproc`、`proc_pidinfo`、`proc_listpids`、`proc_pidfdinfo`、
`unsafe`、`extern "C"`、`serde`、`Deserialize`、`println!`/`eprintln!`/`dbg!`、
`Command::`、`std::process`、`std::env`、`std::fs`、`fs::`、`Ledger::`、`ledger::`、
`trust::`、`home::`、`policy::`、`product::`、`keyring`、`keychain`、`from_str` 等令牌；
规则标识 `K3`、`K4` 允许出现在散文注释中但**不得出现在代码行**。
另断言：`CompletenessEstablished` 在代码行中**只出现一次**且该行必须是声明
（因此不存在构造器、转换器或任何返回该类型的函数），`MembersEmpty` 无 `impl` 块、
其两个字段均非 `pub`。

### 4.4 `KNOWN_SET_SETTLE_MS`（契约 U-6）

B-1 阶段该值**仅作为测试参数**，**未落任何生产常量**。本轮测试取值为
**`250` ms**（`members_empty(&first, &settled, 250)`）。生产取值仍待 B-2 确定并写入收据。

---

## 5. WP-B1-1 .. WP-B1-5 与测试映射

| 测试 | 覆盖 | 契约条目 |
|---|---|---|
| `r2_b1_scope_frozen_shape_and_dual_producer_equivalence` | 两个**真实** scope 生产者逐字节相同；键集恰为 10 个既有键；`policy==2`；其余 9 键取值 | T-R2-S1、S2 / V-11 |
| `r2_b1_scope_digest_stability_and_key_order` | 重复计算字节与摘要恒等；键序为字典序；**插入顺序变化不改变输出** | T-R2-S3、S4 / V-11 |
| `r2_b1_scope_shape_drift_is_detectable` | 多一键 / 少一键 / `policy` 变化三种漂移均可检出 | T-R2-S5 |
| `r2_b1_lifecycle_snapshot_failure_is_unavailable_not_empty` | 快照失败 → `Unavailable`；`members_empty` → `None` | T-R2-06、T-R2-07 / V-8 |
| `r2_b1_lifecycle_members_empty_requires_two_settled_empty_observations` | 间隔不足 → `None`；两次不一致 → `None`；成员非空 → `None` 且成员可枚举 | T-R2-08、T-R2-09、T-R2-10 / V-6 |
| `r2_b1_lifecycle_identity_requires_pid_and_start` | 同 pid 不同启动时间判为不同进程，祖先链在重用点断开 | T-R2-11 / V-7 |
| `r2_b1_lifecycle_attribution_rules_k1_and_k2` | K1/K2 命中与不命中；reparent 后不可达 | T-R2-12、T-R2-13 / V-4 |
| `r2_b1_lifecycle_clean_exit_and_escape_are_indistinguishable` | 两场景可观测输入逐字节相同、输出完全相同、无全知标签注入、均无释放依据、类型分离 | T-R2-01 .. T-R2-05 / V-16、V-17、V-18 |
| `r2_b1_lifecycle_observation_surface_is_bounded` | K3 不存在、K4 不存在、不可伪造、无外部构造路径 | T-R2-14 .. T-R2-17 / V-18、V-20 |
| `r2_b1_tree_exit_confirmed_is_not_assignable_or_authorising` | 禁止域零命中，允许域仅负向测试 | V-19 / 契约 I-14 |
| `r2_b1_official_profile_gate_stays_closed` | `helpers_cleared()` 仍为 `false`；`approved_package()`/`command()` 仍 fail-closed | G-6 / V-14 |
| `mac_td_007_quarantine_then_close_writes_descendants_outside_the_lease_transaction` | MAC-TD-007 合成复现 | 见独立报告 |
| `r2_b1_observation_kind_cannot_be_constructed_outside_the_lifecycle_module` | 观察类型在生命周期模块之外**不可构造**（编译期反证 + 全 crate 代码扫描） | **F-1** |
| `r2_b1_lifecycle_settle_threshold_cannot_wrap_around` | settle 阈值比较**无损**，超出有符号范围的阈值不得绕过检查 | **F-2** |

**契约 §10 中标注「B-1」的验收条件全部有对应测试或门禁项**：
V-2（证据不足落 `UNKNOWN` 且逐字节一致 → 由既有生产路径未改动 + 本轮零生产改动保证）、
V-4、V-7、V-8、V-10（真实账本只读核验）、V-11、V-12（门禁 G-2/G-3/G-4）、
V-13（回归）、V-14、V-15（分域扫描）、V-16、V-17、V-18、V-19、V-20。

**V-6 的覆盖边界（如实拆分，不作整体声称）**：V-6 的**可观测形式**
（「两次观测之间出现新增可归因进程」在第二次观测中可见 → 成员为空不成立 → `UNKNOWN`）
已由 T-R2-08 覆盖；但**严格位于两次采样之间出现并消失**的进程在本协议下**结构上不可观测**
（见 §4.2 第 3 条与 §13.9），该子句**未**被验证、也**未**被声称验证。
ANALYSIS §8 RR-7 对同一竞态给出的处置（「两次连续观测 + 间隔 + 两次之间无新增可归因进程；
任一不满足 → `UNKNOWN`」）在本轮被继承为**设计意图**，而非已验证结论。

---

## 6. 核心安全不变量自检

| 不变量 | 结论 | 证据 |
|---|---|---|
| **成员为空 ≠ 完整性成立** | **成立** | `MembersEmpty` 与 `CompletenessEstablished` 为两个独立类型；后者为空枚举，代码行只出现一次且为声明；空匹配仅对不可驻留类型成立 |
| **B-1 不提供构造有效 `CompletenessEstablished` 的入口（含测试绕过）** | **成立** | 编译期不可伪造（空枚举 + 空匹配编译期证明）；运行时以源码扫描断言无构造路径 |
| **两场景可观测输入一致 / 输出一致 / 无全知标签 / 均无释放依据** | **成立** | `r2_b1_lifecycle_clean_exit_and_escape_are_indistinguishable`：输入 Debug 渲染逐字节相等；输出 `Observation` 相等；删除世界模型后输入与输出不变 |
| **`Profile::Official::helpers_cleared()` 保持 `false`** | **成立** | `r2_b1_official_profile_gate_stays_closed`；生产源码未改动 |
| **`CHAT_ONLY_QUIESCED` 对 Official 继续不可达** | **成立** | 生产源码未改动；且新增模块无任何落库路径 |
| **禁止新增完整进程树退出的肯定性状态或授权语义** | **成立** | 无新增 `descendants` 取值；`TREE_EXIT_CONFIRMED` 在生产源码零命中；新增模块不含任何授权语义 |
| **无真实进程枚举 / 无环境、命令行、内存、fd、凭据、Keychain 读取** | **成立** | 仅注入式快照；静态令牌扫描（§4.3）；无新增 `unsafe`、无新增 FFI 符号 |
| **无新增 CLI 参数、无诊断入口、无诊断标记字符串** | **成立** | G-2 扫描 13/13 ABSENT；G-12 参数集不变 |
| **两场景均不得获得 Official 租约释放权限** | **成立** | B-1 不存在任何落库或授权路径；`MembersEmpty` 无字段/方法可导出授权语义 |

---

## 7. 冻结安全不变量逐条自检（契约 §6，I-01 .. I-27）

| ID | 结论 | 依据 |
|---|---|---|
| I-01 Ledger schema 不变 | 成立 | `ledger.rs` 摘要与候选**逐字节一致** |
| I-02 scope 键值不变 | 成立 | 两个生产者字节未变；锁定测试断言 10 键与冻结取值 |
| I-03 pin 生成/比较不变 | 成立 | `trust.rs` 未改动 |
| I-04 Ledger 方法语义不变 | 成立 | `ledger.rs` 未改动 |
| I-05 approval 单槽语义不变 | 成立 | `ledger.rs` 未改动 |
| I-06 未放宽任何 RPC allowlist | 成立 | `policy.rs` 未改动 |
| I-07 `home.rs` 边界不变 | 成立 | `home.rs` 未改动 |
| I-08 `policy.rs` 校验不变 | 成立 | `policy.rs` 未改动 |
| I-09 默认 Release 无诊断入口/标记 | 成立 | G-2 扫描 0 违规；G-3 仍 exit 101 |
| I-10 未改写历史 runtime 行 | 成立 | 真实账本前后只读核验逐字节一致 |
| I-11 未新增 CLI 参数；不接受调用方生命周期证据 | 成立 | 未新增参数；新增模块无外部输入入口 |
| I-12 `lease != 'HELD'` 不写 `CHAT_ONLY_QUIESCED` | 成立 | 生产代码未改动（既有 SQL 谓词逐字保留） |
| I-13 `descendants` 默认与兜底仍为 `UNKNOWN` | 成立 | 生产代码未改动 |
| I-14 `TREE_EXIT_CONFIRMED` 分域 | 成立 | 禁止域零命中；允许域仅负向测试一处 |
| I-15 未改 Windows 路径行为 | 成立 | `native.rs`/`process_host*.rs` 未改动 |
| I-16 未绕过证据不足的默认路径 | 成立 | 新增模块不参与任何判定 |
| I-17 未对 Official 开启 `helpers_cleared()` | 成立 | 源码未改动 + 断言测试 |
| I-18 未为归因注入新环境变量 | 成立 | 未新增任何 env；新增模块无 env 读取 |
| I-19 未把组空/管道排空解释为进程树退出 | 成立 | 契约语义未扩张；新增模块无该推断 |
| I-20 未扩展 `KNOWN_SET_EXITED` 语义 | 成立 | 新增模块无落库能力 |
| I-21 无独立危害约束证据前 `KNOWN_SET_EXITED` 不得对 Official 写入 | 成立 | 本轮零生产改动，且新增模块无落库能力 |
| I-22 未读取其他进程环境/命令行/内存/凭据/Keychain；K3 禁用 | 成立 | 仅注入式快照；令牌扫描 |
| I-23 未实现真实 fd 枚举（K4） | 成立 | 令牌扫描 + 仅 K1/K2 |
| I-24 可信内部证据不来自非可信输入；投影不回流 | 成立 | 无外部构造路径、无投影实现 |
| I-25 `descendants` 与 `lease` 同事务落定 | **B-1 未接线故未触发**；本轮**未引入任何违反该条的代码** | 新增模块不写库；既有非原子写法**未被改动**，其缺陷另见 MAC-TD-007 报告 |
| I-26 纯决策函数只产出候选意图 | 成立（B-1 不实现决策函数） | — |
| I-27 成员为空与完整性成立类型分离 | 成立 | 空枚举 + 编译期证明 + 运行时扫描 |

---

## 8. 停止门禁自检（计划 §10，STOP-1 .. STOP-17）

**全部未命中。**

| ID | 结论 |
|---|---|
| STOP-1 需要修改白名单外文件 | 未命中（仅 §4 白名单三文件） |
| STOP-2 需要修改 scope/pin/schema/既有门禁/allowlist/SQL 谓词 | 未命中 |
| STOP-3 需要对 Official 开启 `helpers_cleared()` | 未命中 |
| STOP-4 需要新增 env/CLI/诊断入口 | 未命中 |
| STOP-5 G-1..G-13 任一不通过 | 未命中（见 §9） |
| STOP-6 回归出现新增 failed 或新增 ignored | 未命中（**441 passed / 0 failed / 3 ignored**（定向修订后），ignored 与基线**逐条相同**） |
| STOP-7 需要读取其他进程环境/命令行/内存/凭据/Keychain | 未命中 |
| STOP-8 需要真实 fd 枚举或真实进程表读取 | 未命中 |
| STOP-9 `CompletenessEstablished` 出现构造路径 | 未命中 |
| STOP-10 两场景可观测输入不同或任一产出释放依据 | 未命中 |
| STOP-11 为通过测试注入全知标签 | 未命中 |
| STOP-12 `snapshot()` 无法 fail-closed | 未命中 |
| STOP-13 `TREE_EXIT_CONFIRMED` 出现在禁止域 | 未命中 |
| STOP-14 需要接入 `Owner::close()` 或探针决策路径 | 未命中 |
| STOP-15 真实 Ledger 被写模式打开或历史行被改写 | 未命中（前后各一次 `mode=ro&immutable=1` 只读） |
| STOP-16 需要执行真实 Recovery/启动 Provider/OAuth/重启/模型请求 | 未命中 |
| STOP-17 迭代超过两轮确定性修复仍未收敛 | 未命中（实现期确定性修正 **1** 轮，见 §11） |

---

## 9. 门禁 G-1 .. G-13 逐项结果

| 门禁 | 通过标准 | 实测 | 结果 |
|---|---|---|---|
| G-1 | 默认 Release 构建成功 | exit 0；产物 `Mach-O 64-bit executable arm64`；sha256 `89b8de528b0700a519cdb9d0a6d9fe9bf2ec919ceab4ae34ff4d82d59a99a648` | **通过** |
| G-2 | Release 标记全部 ABSENT | 13 个标记逐一字节扫描，**0 违规** | **通过** |
| G-3 | `release + --cfg h1_handshake_probe` 必须失败 | **exit 101**，`error: The H1 handshake diagnostic probe is forbidden in release builds` | **通过** |
| G-4 | debug probe 构建成功 | exit 0；arm64；sha256 `e30ec82ca66cca90b83eb68f3bc598d161249a4280d4331d47e1da9a557df84f`（**仅构建，未执行**） | **通过** |
| G-5 | 全量回归无新增 failed / ignored | 427/0/3 → **439/0/3**（首轮）→ **441/0/3**（F-1/F-2 定向修订后，+2 为负向回归测试）；3 个 ignored 与基线**逐条相同** | **通过** |
| G-6 | Official 门禁保持关闭 | `helpers_cleared()==false`；`approved_package()`、`command()` 均 Err | **通过** |
| G-7 | diff 仅含白名单文件 | `mod.rs` +1、`tests.rs` +651、`lifecycle.rs` 新增 | **通过** |
| G-8 | scope 字节不变 | 两个生产者所在代码**零改动**；锁定测试断言逐字节相同 | **通过** |
| G-9 | Ledger schema 不变 | `ledger.rs` 摘要与候选一致 | **通过** |
| G-10 | `TREE_EXIT_CONFIRMED` 分域扫描 | 禁止域（生产源码）**零命中**；Release 产物**零命中**；允许域仅负向测试 1 处 | **通过** |
| G-11 | 历史行不可变（只读） | 真实账本两代 `runtime` 行字段**逐字节一致** | **通过** |
| G-12 | 无新增 CLI 参数 | 参数集不变；G-2 扫描覆盖全部探针参数 | **通过** |
| G-13 | Release 行为不变 | 新增模块对 Release 产物**零字节贡献**（见 §10） | **通过** |

---

## 10. 生产行为一致性证明（不依赖 `cfg(test)` 声明的实测）

仅凭「`#[cfg(test)]` 门控」不足以证明生产行为一致，因此本轮做了**同环境 A/B 构建归因**：

| 构建 | 源码 | Release 产物 sha256 |
|---|---|---|
| A | 候选 `c45d96e`（原样重建） | `09b0e9d291fe02fd9f3ab2cec8033e502c2e421ac83475a5eef16a1066071ff6`（与本轮开工前记录的候选产物**完全一致**） |
| B | 候选 + 在**同一位置**插入一行注释（**不引入任何模块**，只产生行号偏移） | `89b8de528b0700a519cdb9d0a6d9fe9bf2ec919ceab4ae34ff4d82d59a99a648` |
| C | 本轮 B-1 树 | `89b8de528b0700a519cdb9d0a6d9fe9bf2ec919ceab4ae34ff4d82d59a99a648` |

**B 与 C 逐字节相同。** 结论：

1. 本轮 Release 产物与候选产物的**唯一**差异是 `native/chat/mod.rs` 插入一行后
   **panic 位置行号偏移**（嵌入在 `Location` 元数据中），**不是**生产逻辑差异；
2. 本轮新增模块（`lifecycle.rs`）的内容对 Release 产物**贡献零字节**——
   否则 B 与 C 不可能相同；
3. 产物内出现的 `lifecycle.rs` 字样**全部**来自 Rust 标准库与 tokio
   （`std/src/thread/lifecycle.rs`、`tokio::thread::lifecycle`），与本轮模块无关；
4. 三次独立构建均可复现（同一源码 → 同一摘要），构建本身是确定性的。

按计划要求：**摘要不同未被直接解释为生产逻辑变化**，其原因已被实测定位。

---

## 11. 修复预算使用情况

计划 §8 允许**最多一次**确定性实现修正周期。本轮实际使用：

| 类别 | 次数 | 内容 |
|---|---|---|
| 新增测试模块的编译问题 | 1 | `members_empty` 中 `at` 为引用导致 `elapsed_ms` 实参类型不匹配（改为解引用） |
| 新增纯函数实现错误 | 0 | — |
| 新增测试夹具及断言错误 | 1 | 探针读取 `pipes`（INTEGER 列）需 `CAST(... AS TEXT)` |
| 既有生产生命周期逻辑 | **0** | **未修改任何生产逻辑** |
| 格式合规调整（非逻辑修正） | 1 | `mod.rs` 声明由两行改为单行，以字面满足计划白名单「仅新增一行」要求 |

探针阶段使用了一次一次性临时测试（`b1_probe_tmp`）以实测各 fixture 模式的真实落库行，
在写入正式测试前已删除，**未进入提交**。

---

## 12. 真实 provider 账本前后只读核验（G-11 / V-10）

核验方式：`sqlite3` 以 `file:<path>?mode=ro&immutable=1` URI 打开（**只读 + immutable**，
不创建 `-wal`/`-shm`、不加写锁）。

| 项 | 实现前 | 实现后 | 结论 |
|---|---|---|---|
| 账本摘要 | `…c12a` | `…c12a` | **逐字节一致** |
| `integrity_check` | `ok` | `ok` | 一致 |
| `user_version` | 1 | 1 | 一致 |
| `runtime` 行 | 2 行 | 2 行 | 未增未删 |
| generation 1 | `RECOVERED_BY_VERIFIED_REBOOT / HELPER_SCOPE_UNCONFIRMED / WAIT:0 / EMPTY_OBSERVED / UNKNOWN / pipes=1` | 同左 | **逐字段一致** |
| generation 2 | 同上 | 同上 | **逐字段一致** |
| `approval` 行 | 1 行 | 1 行 | 一致 |
| `recovery` 行 | 2 行 | 2 行 | 一致 |
| `request` 行 | **0 行** | **0 行** | 一致 |
| `chat-only/` 目录 | 仅 `lease.sqlite3` | 仅 `lease.sqlite3` | 无 `-wal`/`-shm` 生成 |

---

## 13. 剩余风险与未实现事项（据实登记）

1. **MAC-TD-007 已复现且未修复**：`Owner::close()` 的 `descendants` 与 `lease` 仍非原子写入，
   `Owner::send()` 失败后仍先 quarantine 再 close。详见 `MAC-TD-007-REPRODUCTION-REPORT.md`。
   本轮**不授权生产修复**。
2. **R-ESCAPE 未被闭合，且本轮明确不予声称闭合**：新增机制只能观测「已知集合」，
   **不能**证明「完整进程树已退出」。两个不可区分场景的输出完全相同，正是这一限制的可执行形式。
3. **E5（完整性成立）在本轮无来源**：`CompletenessEstablished` 仍为空枚举；
   其来源（U-3）依赖 B-2 的官方行为研究。
4. **B-4 仍缺乏可裁决证据基础**（ANALYSIS §5.3–§5.4）：三类危害在当前架构与 D1/D2 约束下
   均无法充分验证；按代隔离 `codex-home` 会改变 scope 的 `codexHome` → 违反 I-02。
   **本轮不强行给出可行结论。**
5. **未实现清单**（属后续独立授权）：纯决策函数（B-2）、诊断投影（B-2/B-3）、
   `Owner::close()` 与探针接线（B-4）、真实进程表观测源（AUTH-B3）、K3（D2 禁用）、
   K4 真实 fd 枚举（AUTH-K4）、fixture 追加模式（AUTH-FIXTURE）。
6. **Official 门禁保持关闭**：本轮**未**开启 `Profile::Official::helpers_cleared()`，
   Official 下每次关闭仍落 `QUARANTINED` + `HELPER_SCOPE_UNCONFIRMED` + `descendants=UNKNOWN`。
   **这是契约预期的保守结果，不是失败。**
7. **`KNOWN_SET_SETTLE_MS` 生产取值未定**（U-6）：本轮测试用 250 ms，未落生产常量。
8. **本轮新增的 MAC-TD-007 特征化测试会锁定当前缺陷形态**：若日后修复生产逻辑，
   该测试必须同步更新为新的期望行为。它**不**表示该行为是正确行为。
9. **两次采样协议的固有盲区**：两次观测之间出现又消失的进程不可观测（§4.2 第 3 条）。
10. **本次定向修订只关闭 F-1 / F-2 / F-3**，不改变本节其余任何结论：MAC-TD-007 仍未修复、R-ESCAPE 仍未闭合、V-6 仍只部分覆盖、`KNOWN_SET_SETTLE_MS` 仍只是测试参数。评审状态仍为 `CHANGES_REQUESTED`，等待定向复核与 Human 验收。

---

## 14. 交付物与提交

| 类别 | 文件 |
|---|---|
| 实现 | `apps/desktop/src-tauri/src/native/chat/lifecycle.rs`（新增，定向修订后 289 行）、`mod.rs`（+1 行，定向修订**未改**） |
| 测试 | `apps/desktop/src-tauri/src/native/chat/tests.rs`（+806 行，**14** 个新测试） |
| 文档 | `PROVIDER-R2-B1-IMPLEMENTATION-RECEIPT.md`（本文件）、`PROVIDER-R2-B1-TEST-RESULTS.md`、`MAC-TD-007-REPRODUCTION-REPORT.md` |
| 公开证据 | `evidence/b1-release-gates.txt`、`evidence/b1-mac-td-007-captured.json`、`evidence/b1-mac-td-007-captured.jsonl`、`evidence/b1-mac-td-007-probe.txt`、`evidence/mac-td-007-verify.py` |
| 清单 | `SHA256SUMS-PUBLIC.txt`（更新）、`EVIDENCE-BOUNDARY.md`（追加 §8 登记） |

提交策略：向 `minimax/macos-provider-trust-fix-001` 追加**两类分离提交**
（第一类 = 实现与测试；第二类 = 脱敏证据与文档）。
**未 force push、未创建 PR、未修改 `main`、未 merge、未 tag、未 release。**

---

## 15. 最终状态

**`READY_FOR_R2_B1_REVIEW`**

B-1 的五个工作包全部完成并通过合成验证；生产行为经同环境 A/B 构建归因证明与候选一致；
MAC-TD-007 已复现并归档失败证据（未修复，本轮无授权）；
Official 门禁保持关闭；本轮完成后即停止。
