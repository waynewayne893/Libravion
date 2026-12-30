# PROVIDER-R2-B2-FOLLOWUP-RESEARCH-RECEIPT.md

**任务**：`LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Phase B-2 补充研究
**执行者**：MiniMax Code · M3.1 Flash
**授权**：Human 在 [Issue #32 评论 8062617279](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8062617279) 签发的平行研究授权
**性质**：**研究轮**。除**测试侧**外无代码改动；**无生产改动**；**未执行 B-3**。
**独立安全初审**：由 **DSH** 承担；本执行者**不**复核自身工作。
**状态**：**研究交付完成，等待 DSH 独立安全初审**

---

## 1. 基线、隔离与冻结目标

| 项 | 值 |
|---|---|
| 冻结的 B-2 候选（复核目标） | `dcb601a58b6261f0df55eeb7c58b15e3e314b5b5`（tree `8823da8cfd6c38df60d06a4b6b6e3eded95551f6`） |
| B-2 实现提交 | `71c661d61582a5a6be096485d337457b0852d918` |
| 已验收 B-1 head | `45f8146412e7fe9530387ae5ce80db77e69b9323` |
| 本轮研究分支 | **`minimax/macos-provider-r2-b2-research-001`**，自冻结候选创建 |
| 本轮研究工作树 | 独立检出目录（`PROVIDER-B2-RESEARCH-src`） |
| 冻结目标核验 | 远端 B-2 分支 = `dcb601a…`、B-1 分支 = `45f8146…`、`origin/main` = `264eb751…` —— **全部未变**，本轮**未**对其做任何编辑或推送 |
| `origin/main` | `264eb751261572f1065780100e576ccc5cc116b0`（**未修改**） |

---

## 2. 五项授权研究

| # | 授权项 | 交付文档 | 关键结论 |
|---|---|---|---|
| 1 | 官方 Codex 0.179.0 Helper 行为核验 | `PROVIDER-R2-OFFICIAL-0179-HELPER-BEHAVIOUR.md` | **官方确实存在 \`setsid()\` 新建会话 + macOS 关闭全部继承 fd 的逃逸机制**；生产路径共 **4 个**入口，全部受 feature 门控；**Libravion 的锁定配置恰好关闭了这 4 个开关**；发现 **2 个无效 feature 键** |
| 2 | R-ESCAPE 替代隔离架构与取舍 | `PROVIDER-R2-RESCAPE-ISOLATION-ARCHITECTURES.md` | 6 个候选架构逐一对照 R-ESCAPE 四条件与 H-1..H-4；**无一能同时满足 H-1..H-4**（H-5 成立）；推荐 **A 配置闭包加固 + B \`ppid\` 走查（先注入式）+ F 显式交给 B-4** |
| 3 | 历史异常账本处理方案 | `PROVIDER-R2-HISTORICAL-LEDGER-INCONSISTENCY-PROPOSAL.md` | 真实账本**当前 0 命中**；推荐 **只读检测 + 非持久化投影 + 证据层接受记录**，**不做任何写入**；并给出「**不建议**新增完整性约束」的**否定性证据**（校验粒度是整本账本，命中即锁死） |
| 4 | B-3 离线实验准备 | `PROVIDER-R2-B3-OFFLINE-OBSERVATION-COMPLETENESS.md` | 把「完整」写成 **4 条可判定条件**，并用**测试侧合成工具**证明该判据**不是恒真**；给出采集字段清单与执行前检查单 |
| 5 | 对抗性事务 / 并发 / 故障测试 | `PROVIDER-R2-B2-FOLLOWUP-TEST-RESULTS.md` | **10 个对抗性测试**（3 个注入故障点、2 个并发场景、2 个状态机边界、1 个谓词键、1 个配置键、1 个幂等）全部通过；**未出现任何半写状态** |

---

## 3. 第 1 项的核心取证（摘要，详见该文档）

| 编号 | 事实 | 分级 |
|---|---|---|
| F-1 | 本地官方包含 \`bin/codex\`、\`bin/codex-exec-server\`、\`bin/codex-code-mode-host\`、\`codex-path/rg\`；清单声明 version `0.179.0`、target \`aarch64-apple-darwin\`、\`execServer: bin/codex-exec-server\` | \`[F]\` |
| F-2 | 公开标签 \`rust-v0.179.0\` → tag 对象 \`d87013953bd3d917a546894a1c92ad5926d7f200\`；源码 \`codex-rs/Cargo.toml:183\` = \`version = "0.179.0"\`，与本地包版本**逐字一致** | \`[F]\` |
| F-3 | \`codex-rs/utils/pty/src/process_group.rs\`：\`detach_from_tty\` 调用 \`libc::setsid()\`（EPERM 时回退 \`set_process_group()\`） | \`[F]\` |
| F-4 | \`codex-rs/core/src/spawn.rs:114-119\`：\`setsid\` **仅**在 \`StdioPolicy::RedirectForShellTool\` 时发生；\`spawn.rs:130-132\`（macOS）\`close_inherited_fds_except(&[])\` 关闭全部继承 fd | \`[F]\` |
| F-5 | 生产代码中的 \`ProcessMode::NewSession\` 调用点：\`core/src/shell_snapshot.rs:1127\`、\`utils/pty/src/pipe.rs:160\`、\`hooks/src/engine/command_runner.rs:522\`（另加 F-4 的 shell 工具路径） | \`[F]\` |
| F-6 | \`codex-rs/core/src/tools/spec_plan.rs:1516-1523\`：shell 工具**仅在 \`Feature::ShellTool\` 启用时注册**；键名 \`"shell_tool"\`（\`features/src/lib.rs:1324\`） | \`[F]\` |
| F-7 | \`features/src/lib.rs:1734-1739\`：\`hooks\` feature \`default_enabled: true\`，而 hooks 命令执行器使用 \`NewSession\` | \`[F]\` |
| F-8 | Libravion \`home.rs:22-47\` 的 30 个禁用 feature 键覆盖上述**全部 4 个入口**；渲染进 \`$CODEX_HOME/config.toml\`（\`home.rs:231-234\`） | \`[F]\` |
| F-9 | Libravion 以 \`app-server --stdio [--strict-config]\` 启动官方，**无 \`-c\` 覆盖**；官方 feature 表**容忍未知键** | \`[F]\` |
| F-10 | **两个键在 0.179.0 中不存在**：\`codex_hooks\`、\`memory_tool\` → 其 \`= false\` 行被**静默忽略**（当前无影响，但制造错误安全感） | \`[F]\` |
| F-11 | 本地二进制 \`nm -u\`：\`codex\` 与 \`codex-exec-server\` 导入 \`_setsid\`/\`_setpgid\`/\`_posix_spawn*\`；\`codex-code-mode-host\` **不导入** | \`[F]\`（**能力**，非行为） |
| F-12 | 官方 Seatbelt 基础策略：\`(deny default)\` + 允许 \`process-exec\`/\`process-fork\`，**无会话创建类规则**；子进程继承父策略 | \`[F]\` |
| H-1 | Seatbelt 的受控操作集合不含会话创建 ⇒ **不能**拒绝 \`setsid\`（需 Apple 文档核实） | \`[H]\` |

---

## 4. 本轮**未**做的事（逐条对照授权）

| 授权禁止项 | 状态 |
|---|---|
| 修改生产代码 | **未发生**：相对冻结候选，生产文件（\`decision.rs\`、\`ledger.rs\`、\`mod.rs\`、\`lifecycle.rs\`）**逐字节未改**；仅 \`tests.rs\` 追加测试 |
| 修改复核目标（冻结候选 / B-1 分支） | **未发生**：两者均未编辑、未推送 |
| 真实 Provider 启动 / 认证 / 模型请求 / Recovery | **未发生** |
| 真实账本写入 | **未发生**（仅 \`mode=ro&immutable=1\` 只读） |
| 凭据访问 | **未发生** |
| B-3 执行 | **未发生**（仅离线设计与合成工具） |
| B-4 / B-5 | **未进入** |
| 门禁变更 | **未发生** |
| 合并 / 改 \`main\` / 打标签 / 发布 | **未发生** |
| 无实测依据的生产阈值 | **未发生**：未引入任何生产常量；\`KNOWN_SET_SETTLE_MS\` 仍是仅测试参数 |
| 延长既有授权时钟 | **未发生** |

---

## 5. 未决问题（提交人类与战略层）

| # | 问题 | 归属 |
|---|---|---|
| R-1 | 「配置意图 = 运行时事实」缺真机证据（AUTH-B3） | AUTH-B3 |
| R-2 | 两个无效 feature 键（\`codex_hooks\`、\`memory_tool\`）清理还是标注 | 独立决策（本轮不改生产代码） |
| R-3 | 是否引入「锁定 feature 键 ↔ 官方 feature 表」的一致性检查与版本快照 | 独立决策 |
| R-4 | Seatbelt 不可阻断 \`setsid\` 的推断需 Apple 文档核实 | 需核实 |
| R-5 | \`codex-exec-server\` 在本地 \`app-server\` 会话中是否被派生 | 仍为 \`[H]\` |
| R-6 | B 架构（\`ppid\` 走查）的 reparent 窗口分布——**在实测前不得声称 B 有效** | AUTH-B3 |
| R-7 | 历史异常行：是否新增完整性约束——本轮给出**否定性建议**（会导致整本账本锁死） | 战略层（B-4） |
| R-8 | \`ppid == 1\` 成员数作为 reparent 迹象的采集口径 | AUTH-B3 设计 |
| R-9 | B-3 的 AUTH-B3 不可逆披露尚未获得人类书面接受 | 人类 |

---

## 6. 验证结果

| 项 | 结果 |
|---|---|
| 对抗性测试 | **10 / 10**（3 个注入故障点、2 个并发场景、2 个状态机边界、谓词键、配置键、幂等） |
| B-3 离线观测工具 | **2 / 2**（判据能区分五类序列；耗尽 ≠ 空集合） |
| 研究分支完整回归 | **464 passed / 0 failed / 3 ignored**（exit 0），相对冻结候选 **+12**，ignored 逐条相同 |
| 生产代码差异 | **仅 \`tests.rs\`**（追加测试）；生产文件逐字节未改 |
| 真实账本 | 只读核验：后缀 \`c12a\` **未变**，两代行未改写，\`request\` 0 行，无 \`-wal\`/\`-shm\` |
| 冻结目标 | B-2 候选、B-1 分支、\`main\` **全部未变** |

---

## 7. 独立安全复核申请

按 Human 授权，**DSH** 为本轮的独立安全初审者。本执行者**不**复核自身工作，亦**不**为冻结候选的 R1 复核背书。

| 项 | 内容 |
|---|---|
| 复核对象 | 冻结的 B-2 候选 \`dcb601a58b6261f0df55eeb7c58b15e3e314b5b5\`（tree \`8823da8c…\`），分支 \`minimax/macos-provider-r2-b2-001\` |
| 复核者 | **DSH**（独立于执行者 MiniMax Code） |
| 级别 / 模式 | R1，只读，单次，在一次性克隆上 |
| 复核范围（Human 指定） | 纯度；可信证据与类型边界；Official 拒绝；事务原子性与恰一行守卫；SQL 谓词；历史行与 schema；fail-closed 行为；有界的生产差异；在一次性克隆上独立复现测试与变异；复核 B-3 设计 |
| 本轮追加的复核输入 | 本研究分支的 12 项测试（对抗性 + 离线工具）与其结果；官方 0.179.0 的取证文档（可独立复核）；两项**否定性发现**（无效 feature 键；不建议新增完整性约束） |
| 交付物 | 在 Issue #32 追加独立复核记录：逐项证据、复现的缺陷、不可验证的声明，以及 \`review\` 状态 |
| 边界 | 复核者**不得**把本执行者的记录或其日志当作独立重跑；复核**不等于**验收，人类验收另行进行 |

---

## 8. 最终状态

**研究交付完成，等待 DSH 独立安全初审。**

- B-2 候选：**冻结**，未被本轮修改；
- B-3：**未执行**；
- B-4 / B-5：未进入；
- Official 门禁：保持 \`false\`；Official 租约释放仍**不可授权**（H-5 成立）；
- 真实 provider 账本：**未写入**；
- 本轮**未**声称 R-ESCAPE 已闭合，**未**声称任何架构满足 H-1..H-4。