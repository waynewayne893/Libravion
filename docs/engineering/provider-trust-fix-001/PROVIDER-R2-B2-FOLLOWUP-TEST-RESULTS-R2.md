# PROVIDER-R2-B2-FOLLOWUP-TEST-RESULTS-R2.md

**任务**：`LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Phase B-3 设计 R2 与离线架构研究
**执行者**：MiniMax Code · M3.1 Flash
**分支**：`minimax/macos-provider-r2-b2-research-r2-001`（自冻结研究 head \`e9fb384…\` 创建）
**性质**：**研究轮**。除**测试侧**外无代码改动；**无生产改动**。

> 主机：\`aarch64-apple-darwin\`，\`rustc 1.100.1\`。原始日志保留在本机受限证据目录（含本机绝对路径），不上传。

---

## 1. 本轮新增测试（4 项，全部一次性夹具）

| # | 测试 | 覆盖 | 结果 |
|---|---|---|---|
| 1 | \`b2r2_pinned_feature_key_snapshot_is_intact\` | **WP2**：固定的官方 0.179.0 feature 键快照（252 键）必须保持排序、无重复、摘要与固定值一致；版本、tag 对象与源路径一并固定 | ok |
| 2 | \`b2r2_locked_feature_keys_are_valid_for_the_pinned_official_version\` | **WP2**：锁定清单的每个键必须在固定版本中存在；**检出** \`codex_hooks\`、\`memory_tool\` 两个无效键 | ok |
| 3 | \`b2r2_escape_matrix_shows_where_the_observation_surface_ends\` | **WP5**：合成逃逸矩阵——干净退出无检出；仍是子进程时祖先链与父走查可见；**reparent + 关 fd 后所有允许维度均不可见**；管道持有是唯一残余可见维度；元数据碰撞与无关进程逐字节相同 | ok |
| 4 | \`b2r2_escape_matrix_cannot_close_the_escape_hazard\` | **WP5**：矩阵的可执行结论——**没有任何允许维度**能覆盖 reparent + 关 fd + 元数据碰撞的逃逸者 | ok |

**设计要点**：矩阵使用**真实的**归因实现（\`lifecycle::attribute\`），
K1 与 K2 的分离由「并集成员 − 组命中」推导，因此矩阵**不会**与生产语义漂移。

---

## 2. 回归计数

| | 冻结的上一轮研究 head | 本轮研究分支 | 差异 |
|---|---|---|---|
| passed | 464 | **468** | **+4**（本轮新增测试） |
| failed | 0 | **0** | 0 |
| ignored | 3 | **3** | 0（**逐条相同**） |
| 退出码 | 0 | **0** | — |

**生产代码差异**：相对冻结研究 head，仅 \`native/chat/tests.rs\`（追加测试）。
\`decision.rs\`、\`ledger.rs\`、\`mod.rs\`、\`lifecycle.rs\`、\`home.rs\`、\`policy.rs\`、\`trust.rs\`、
\`product.rs\`、\`h1_probe.rs\` **逐字节未改**。

---

## 3. WP3 的经验测量（一次性、离线、可丢弃）

| 配置 | 输出 |
|---|---|
| 对照：无沙箱 | \`SETSID_ALLOWED\` / \`child_exit=0\` |
| \`(deny default)\` + 最小许可 | \`SETSID_ALLOWED\` / \`child_exit=0\` |
| 官方 0.179.0 基策略形态 | \`SETSID_ALLOWED\` / \`child_exit=0\` |

结论：**Seatbelt 不阻断 \`setsid()\`**。探针源码与原始输出保留在本机受限目录，**不**入仓库。

---

## 4. 真实 provider 账本（只读）

| 项 | 值 |
|---|---|
| 摘要后缀 | \`c12a\`（**未变**） |
| \`integrity_check\` | ok |
| \`runtime\` | 2 行，generation 1、2 的 \`descendants\` 仍为 \`UNKNOWN\` |
| \`approval\` / \`recovery\` / \`request\` | 1 / 2 / **0** |
| 目录内容 | 仅 \`lease.sqlite3\`（无 \`-wal\`/\`-shm\`） |

**本轮未发生任何真实账本写入。**

---

## 5. 冻结目标完整性

| 分支 | 开工前 | 收尾 |
|---|---|---|
| \`minimax/macos-provider-r2-b2-001\`（B-2 候选） | \`dcb601a…\` | \`dcb601a…\`（**未变**） |
| \`minimax/macos-provider-r2-b2-research-001\`（上一轮研究） | \`e9fb384…\` | \`e9fb384…\`（**未变**） |
| \`minimax/macos-provider-trust-fix-001\`（B-1） | \`45f8146…\` | \`45f8146…\`（**未变**） |
| \`main\` | \`264eb751…\` | \`264eb751…\`（**未变**） |

---

## 6. 未验证 / 明确未声称的事项

1. **未执行 B-3**：无真实进程表读取、无真实关闭时序数据、**无生产阈值标定**。
2. **未证明运行时按锁定配置加载 feature**：官方侧已验证「配置 → feature 表」的**文本**对应关系，
   但「配置意图 = 运行时事实」仍需真机核验。
3. **Apple 沙箱操作权威清单未取得**：本轮只能**实测** Seatbelt 不阻断 \`setsid\`，
   不能断言「Sandbox 原理上不可能阻断」——那是**缺证据**，不是已证否。
4. **R-ESCAPE 未闭合**：合成矩阵给出了一个**具体反例**（reparent + 关 fd 的逃逸者不可见）；
   三类危害仍不可充分验证（H-5 成立）；Official 租约释放仍不可授权。
5. **本轮成果未经独立复核**：AGY 按 DSH 口径复核；本执行者**不**自审。
6. **AGY 的 T5/T6 R3 候选尚未提交**：其独立初审与对抗性测试属**下一阶段**，本轮未触及。