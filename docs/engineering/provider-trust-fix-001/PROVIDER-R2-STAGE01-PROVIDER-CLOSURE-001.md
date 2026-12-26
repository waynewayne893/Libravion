# STAGE01-PROVIDER-CLOSURE-001 · AGY 接管收口与独立验收交接

状态：**`READY_FOR_INDEPENDENT_REVIEW`**（非 Human 验收通过；`AUTH-B3` **REJECTED**；`AUTH-B4-T1A` **`HOLD`**）

- 原任务授权：[#32 8084865509](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8084865509)（同步 [#31 8084866874](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8084866874)）
- Codex 原认领：[#32 8084898954](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8084898954)
- AGY 接管认领与协调者切换：[#32 8085390654](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8085390654) / [#31 8085425983](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8085425983)
- 战略调度变更 `LIBRAVION-STRATEGIC-SCHEDULING-005`：[#31 8085458377](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8085458377) / [#32 8085459166](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8085459166)
- Mac Foundation 只读终审（原样保留，未重跑）：[#36 8084967847](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8084967847)（`c191bea44265433313ee2bbe2c133a92e620b4c1`，ZCode `a366bcfd36022c6a82ba294841961146aab3af19`）
- 前序独立复核基线：Grok Build [#32 8073481853](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8073481853)（`aa80b7af2969c81ba3c15ae5447612a0959f2109`，仅覆盖 AGY `300301c4`，未覆盖本轮修改）

## 1. Codex 断点恢复与成果继承

接管前核验本机进程表确认无活跃 `STAGE01-PROVIDER-CLOSURE` / `cargo` / `rustc` 写入进程；Codex 本地工作树与检查目录保持只读、零修改（无 reset / clean / stash / 删除）。远端 `codex/stage01-provider-closure-001` 不存在（HTTP 404，仅本地提交）。AGY 在独立隔离目录克隆（`--no-hardlinks`）建立任务分支 `agy/stage01-provider-closure-001`，并原样拷贝 Codex 两份未跟踪文件（`PROVIDER-R2-AUTH-B4-CLOSURE-PROPOSAL.md`、`evidence/stage01-closure-001-cli.py`）。

| 层级 | 固定 SHA | 来源与范围 |
| --- | --- | --- |
| AGY Tier 1A 核心实施 | `300301c4dec4d52494e2e1546c1c83fc59973563` | 共享 Darwin 生命周期、Tier 1A 适配与惰性契约（Grok `PASS` `aa80b7af`） |
| MiniMax 确定性矩阵输入 | `2fa71d05ffeaa27c4f462bee7320abf6aa669297` | `#32 8073343460`；新增 matrix 测试与 2 份文档（4 files, +3464/-14） |
| Codex D1–D3 整改 | `534921fc95f45c578486ae91eb0773ca1f54358f` | `b4_probe.rs`、`b4_probe_matrix_tests.rs`、`tier1a_host_contract_tests.rs`、`tier1a_runtime.rs`（4 files, +968/-459） |
| Codex 最终代码 SHA | `3d88216042ff8d90de8a0e191250a28205f49232` | `native/chat/tests.rs` 5 处正向重开点改用 `trust_retry_lock`（1 file, +5/-5）；代码树 `c1f2d3affff4e4edd80b7e051efaf25b9c4f0e65` |
| AGY 收口分支 | `agy/stage01-provider-closure-001` | 相对 `3d882160` 仅增补文档、脱敏证据与 `SHA256SUMS-PUBLIC.txt`；`apps/` 差异为 **0 字节** |

Codex 原工作树中 `staged=0`、`unstaged=0`、`stash=0`。按 `LIBRAVION-STRATEGIC-SCHEDULING-005`，因 `3d882160` 已完整闭环 D1–D3 且新鲜验证无新缺陷，**未额外向 MiniMax 强制派工**。

## 2. D1–D3 与 Approval Digest 实际修复状态

| 编号 | 修复内容与源码位置 | 验证结论 |
| --- | --- | --- |
| **D1** 账本锁语义、描述符继承与恢复 | `apps/desktop/src-tauri/src/native/tier1a_runtime.rs:202-215`：Darwin `File::try_lock` 底层为 `flock`（fork 子进程可能短暂继承 open file description）。仅对 `TryLockError::WouldBlock` 做有界重试（最多 100 次、5 ms 间隔、500 ms 截止）；其他错误立即返回，持续占有者仍失败，未获锁禁止进入 SQLite。非测试构建在恢复时核对 `kern.bootsessionuuid`（`tier1a_runtime.rs:508`）。 | 继承 Codex `lock.log`（`flock` 子进程持描述符时重开阻塞、`lockf` 不阻塞）、红测 `red.exit=101`（`WouldBlock`）及 3 处变异击杀（`mutation.exit=101`）；AGY 新鲜定向 33/0 通过。 |
| **D2** 并行锁竞争、负向竞争与 MiniMax 证据纠偏 | `apps/desktop/src-tauri/src/native/chat/tests.rs:913,1130,1157,1517,2270`：仅将 5 处预期成功的夹具重开点改为复用既有 `trust_retry_lock`，不修改冻结的 chat-only 账本或恢复实现。修正 MiniMax 报告 `PROVIDER-R2-TIER1A-MINIMAX-MATRIX-RESULTS.md:75,88` 口径：run 1 实际 `523 passed / 1 failed / 3 ignored`，原表所写 `exit 0` 与结果矛盾且原进程退出码未保留，记为**未知**（原始文件字节未改）。 | Codex `full-2`（`534921fc`）曾复现 `recovery_new_boot_succeeds_and_preserves_unknown_history` `WouldBlock`（`exit=101`）；修复后 Codex 连续 2 轮 `final-full`（529/0/3）与 AGY 新鲜 1 轮全量（529/0/3）全部通过。 |
| **D3** CLI 强绑定与不变性 | `apps/desktop/src-tauri/src/native/chat/b4_probe.rs:66,68,113-114,457,485,1126-1128`：4 参数 CLI（`b4-tier1a-probe <auth.json> <tier1a-probe-dir> <workspace-dir> <chat-only-dir>`），要求规范非符号链接绝对路径、精确绑定 `$HOME/Library/Application Support/Libravion/providers/codex/state-v1/chat-only` 与同级 `codex-home/config.toml`、无 SQLite 旁文件、空且互斥的 `tier1a-probe/` 与工作区；前后及失败路径均校验不变性（`Abort06ChatOnlyMutated`，`b4_probe.rs:155,771,843,984,998,1021,1058`）；RPC 截止时间钳制在 `170s` 与授权余量内（`b4_probe.rs:780`）。 | AGY 新鲜运行 `evidence/stage01-closure-001-cli.py`：18/18 负例均 `rc=1`、`B4_PROBE_ERROR:`、空 stdout、无路径泄露、零写入；缺参另测 `rc=1`。 |
| **Approval Digest** 一致性 | `apps/desktop/src-tauri/src/native/tier1a_runtime.rs:143-149`：`approval_digest(job: &crate::engineering::Job)` 直接复用 WP03 `job.snapshot()?["approval"]["digest"]` 并校验 64 位 SHA-256 hex，消除重复摘要定义。独立向量 `a2d16bc4f1c24612daf8ad494e5bdae908ac48229fd523907063df302c1389e4` 见 `tier1a_host_contract_tests.rs:441`。 | 随 AGY 新鲜定向 33/0 及全量 529/0/3 通过。 |

## 3. 固定候选分支与 SHA

- 分支：**`agy/stage01-provider-closure-001`**
- 代码基线 SHA：**`3d88216042ff8d90de8a0e191250a28205f49232`**（代码树 `c1f2d3affff4e4edd80b7e051efaf25b9c4f0e65`）
- 交付 HEAD SHA：见 Issue #32 最终回执（相对代码基线仅变更 `docs/engineering/provider-trust-fix-001/`，验证命令：`git diff --exit-code 3d88216042ff8d90de8a0e191250a28205f49232 HEAD -- apps`）

## 4. 测试、构建与安全边界证据

完整脱敏门禁摘要见 [evidence/stage01-closure-001-gates.txt](evidence/stage01-closure-001-gates.txt)。以下严格区分 **AGY 新鲜执行** 与 **继承 Codex 记录**（避免无收益重复循环，遵循 `LIBRAVION-STRATEGIC-SCHEDULING-005`）：

### 4.1 AGY 新鲜执行（隔离克隆、合成/离线）

| 核验项 | 命令/条件 | 实测结果 |
| --- | --- | --- |
| 前端离线构建与测试 | `npm ci --offline --ignore-scripts --no-audit --no-fund && npm run build && npm test` | `exit=0`；1744 模块（957ms）；Node **255/255**（2717.332ms）；既有警告：测试端口 24678 占用、`react-test-renderer` 弃用 |
| Debug B4 探针构建 | `cargo rustc --offline --locked --bin Libravion -- --cfg b4_tier1a_probe` | `exit=0`；5,781,240 B；SHA-256 `3905148f6ac6fc9a12fe329fc05bea3f3c24fc55b61939785daf0531506f6a38` |
| B4 缺参与 18 负例 CLI | 缺参 + `python3 docs/engineering/provider-trust-fix-001/evidence/stage01-closure-001-cli.py` | 缺参 `exit=1`；脚本 `exit=0`（18/18 负例 `rc=1`、`B4_PROBE_ERROR:`、零写入、零泄露） |
| Debug B4 定向回归 | `--cfg b4_tier1a_probe` test exe：`b4_ tier1a_ --test-threads=12` | `exit=0`；**33 passed; 0 failed; 0 ignored**（0.91s） |
| 全量默认 Rust 回归 | `cargo test --locked --offline` | `exit=0`；**529 passed; 0 failed; 3 ignored**（96.94s；3 项忽略为既有 Windows 安装探测与 2 项在线 GitHub MCP） |
| G-1 Release 构建（真实 `dist/`） | `cargo build --release --locked --offline --bin Libravion` | `exit=0`；**11,610,320 B**；SHA-256 **`d9b5d763de33b7e1bda2fe5b99627ec41d6de930afabf3d9dae69b1502c0ccbb`**（与 Codex/MiniMax 本机产物逐字节一致）；原始 `$HOME` 字面量 346 处（打包债，二进制不上传） |
| G-2 52 禁用标记扫描 | Grok 45 + 7 补充标记扫原始 Release 字节及 `nm`（333 行） | **`TOTAL_VIOLATIONS=0`**；Debug 阳性对照命中 13 项（含 `B4_PROBE_ERROR`） |
| G-3a/b/c 编译门禁 | Release+H1、Release+B4、Debug+(H1+B4) | 三项均 **`exit=101`** 并命中对应 `compile_error` |
| G-4 15 项冻结对象与门禁 | 对比 `5ca946c046f84c60e8dea4d47e65453391d9304e` | **15/15 精确一致**；`mod.rs`/`lifecycle.rs`/`containment.rs`/`darwin_session.rs`/`main.rs` 相对 `2fa71d05` **0 字节 diff**；`Self::Official => false`、`enum CompletenessEstablished {}`、`DisabledPendingAuthB4`（`tier1a_runtime.rs:584,590`）均保持 |

### 4.2 继承 Codex 证据（未重复循环）

- `lock.log`：`flock parent dropped, child retained, acquired = False after child exit = True`；`lockf parent dropped, child retained, acquired = True after child exit = True`。
- `red.exit=101`：修复前 `WouldBlock` 复现。
- `mutation.exit=101`：临时副本 3 处变异（重试预算归零、取消固定 HOME 根比较、强制最终不变性为 true）全部击杀（`0 passed; 3 failed; 529 filtered out; 0.53s`）。
- 重复稳定性：`scoped-1..5`（`534921fc`，5× `33/0` `exit=0`）、`final-full-1..2`（`3d882160`，2× `529/0/3` `exit=0`，151.93s / 100.87s）。

## 5. 剩余阻塞、技术债务与并行边界

- **真实世界未测项（not measured）**：真实 Provider 启动、模型请求、OAuth、真实账本写入、Keychain/keyring 可用性、真实 OS 重启代次恢复、独立硬时限外部看护、Windows 原生回归。
- **保留至打包阶段的技术债务**（按 `LIBRAVION-STRATEGIC-SCHEDULING-005`，已取消 ZCode 额外构建债务研究任务）：
  - 构建可复现性（Foundation R/S/U 差异）、`$HOME` 路径字面量（Provider Release 346 处 / Foundation Release 583 处）、`rust-objcopy` strip 失败检测、Windows 原生验证与启动竞态。
- **战略调度并行边界**：ZCode 转入独立、无阻塞依赖的 Stage 02 前置建设，DSH 作为独立实施节点；不允许跳过 Stage 01 验收、提前集成或放宽安全门禁。Mac Foundation 冻结（`c191bea4`）仍为独立 Human 决策。
- **安全与权限边界**：无真实 Mac Host / IPC / UI 接线；未合并 `main` 或 `integration/stable-track-a`；未创建 Tag/Release；未启动 PowerContext 或 Workflow Engine。

## 6. 修订后的 AUTH-B4-T1A 实验提案

详见 [PROVIDER-R2-AUTH-B4-CLOSURE-PROPOSAL.md](PROVIDER-R2-AUTH-B4-CLOSURE-PROPOSAL.md)（状态：**`HOLD`**，模板字段为空 / `false`，不可直接执行）。已绑定 `3d88216042ff8d90de8a0e191250a28205f49232`、固定 `$HOME/Library/Application Support/Libravion/providers/codex/state-v1`、`chat-only/lease.sqlite3`、同级 `codex-home/config.toml`、`expected_config_sha256: 13237ed1ad3a70b720565ff9789bf885aab4ed5eb458c66d192d6e20d8951e63` 与 4 参数 CLI；须经 Grok Build 独立复核及 Human 单独签署风险披露、只读核验授权与一次性实验窗口。

## 7. Grok Build 独立验收入口

Grok Build 为 `LIBRAVION-STRATEGIC-SCHEDULING-005` 指定的 Stage 01 最终候选**唯一独立验收者**。建议核验清单：

1. 在独立工作树检出 `agy/stage01-provider-closure-001` 交付 HEAD，确认 `git diff --exit-code 3d88216042ff8d90de8a0e191250a28205f49232 HEAD -- apps` 与 `(cd docs/engineering/provider-trust-fix-001 && shasum -a 256 -c SHA256SUMS-PUBLIC.txt)`。
2. 审查 `534921fc`（D1 重试边界、D3 4 参数与不变性、`approval_digest` 复用）及 `3d882160`（5 处夹具 `trust_retry_lock` 修订）。
3. 核验 [PROVIDER-R2-AUTH-B4-CLOSURE-PROPOSAL.md](PROVIDER-R2-AUTH-B4-CLOSURE-PROPOSAL.md) 的非循环签发模板与二次启动/中止/残留处置契约。
4. 复算 `evidence/stage01-closure-001-cli.py`（18 负例）、Debug `--cfg b4_tier1a_probe` 定向 33/0、Release G-1..G-4（52 token 零命中与 3 组 compile_error 阻断）。
