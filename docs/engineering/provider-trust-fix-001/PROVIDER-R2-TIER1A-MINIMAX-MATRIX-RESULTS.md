# PROVIDER-R2-TIER1A-MINIMAX-MATRIX-RESULTS — Tier 1A 确定性测试切片（MiniMax Code）

- Task: Issue #32 · `MM-T1A-01..MM-T1A-03` · 授权 [#32 8072494775](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8072494775)
- 分工登记: AGY 交付回执 [#32 8072906387](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8072906387) §4
- 固定基线：`300301c4dec4d52494e2e1546c1c83fc59973563`（`agy/macos-provider-tier1a-impl-001`）
- 分支：`minimax/macos-tier1a-matrix-001`（严格根植于该基线）
- 认领：[#32 8072919110](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8072919110)
- 机器可读证据：`docs/engineering/provider-trust-fix-001/evidence/tier1a-minimax-matrix.txt`

## 1 · 交付范围（与登记的互斥文件所有权逐字一致）

| 切片 | 文件 | 状态 |
| --- | --- | --- |
| `MM-T1A-01` | `apps/desktop/src-tauri/src/native/chat/b4_probe_matrix_tests.rs` | 授权窗口/预算/`apiKey`/缺审批/`config/read` 漂移的合成矩阵 |
| `MM-T1A-02` | `apps/desktop/src-tauri/src/native/tier1a_host_contract_tests.rs` | `WorkspaceBindingContract`、symlink 逃逸、`risk_acceptance` 漂移、残留重启锁、域不相交、`DisabledPendingAuthB4` 契约 |
| `MM-T1A-03` | 本文件与 `evidence/tier1a-minimax-matrix.txt` | 结果与证据 |

`git diff --name-only 300301c4 HEAD` 只含以上三个切片，**没有改动任何其它 `apps/` 文件、`Cargo.*` 或冻结分支**。
AGY 登记的冻结公开接口（`b4_probe`、`tier1a_codex`、`tier1a_runtime`、`darwin_session`）**只读引用**，未做任何改动。

## 2 · 测试矩阵（`MM-T1A-01`，7 项）

| 测试 | 覆盖 |
| --- | --- |
| `b4_authorization_window_matrix_is_exhaustive` | 窗口两端**闭区间**、窗口外、零长窗口、恰好 24h、24h+1s、空授权 ID/签发人、tier 标签、披露确认 |
| `b4_authorization_digest_matrix_rejects_pin_config_and_chat_only_drift` | pin 漂移、config 漂移、畸形摘要、chat-only 前置哈希缺失/不匹配/格式非法 |
| `b4_authorization_budget_bounds_are_enforced` | `app_server_start_budget`/`new_generation_budget` 1..=2、`model_request_budget` 1..=3、`oauth_budget`≡0、`approved_workspace_write_budget`≡0、`declined_sentinel_attempt_budget`≡1、`probe_bookkeeping_isolated`≡true |
| `b4_budget_tracker_exhausts_exactly_at_the_authorized_bound` | 四类预算**恰好**在授权边界耗尽并返回 `AbortBudgetExhausted`，计数器停在边界值 |
| `b4_probe_api_key_account_aborts_before_any_model_request` | 合成 peer 的 `apiKey` 账号 ⇒ `Abort07AuthUnauthenticatedOrApiKey`，模型请求 0、OAuth 0、已批准写入 0 |
| `b4_probe_config_drift_aborts_at_stage_zero` | 合法但不同的 config 摘要 ⇒ `Abort01TrustOrConfig`，Stage 0 未通过，模型请求 0 |
| `b4_probe_declined_sentinel_keeps_the_sentinel_absent_and_the_budget_exact` | 拒绝的哨兵尝试后**哨兵文件不存在**、已批准工作区写入 0、OAuth 0、chat-only 账本**字节不变** |

## 3 · 契约测试（`MM-T1A-02`，9 项）

| 测试 | 覆盖 |
| --- | --- |
| `tier1a_workspace_binding_contract_binds_only_valid_projects` | 绑定到规范化路径、项目号必须为正、缺失目录被拒 |
| `tier1a_symlink_escape_is_rejected_by_the_workspace_containment` | 词法在内部但**符号链接指向外部**被拒、`..` 穿越被拒、外部绝对路径被拒 |
| `tier1a_risk_acceptance_version_and_pin_drift_fail_closed` | 披露版本漂移与 pin 漂移都 fail closed |
| `tier1a_residual_reboot_lock_blocks_until_a_verified_reboot` | 非正常重开 ⇒ `QUARANTINED`/`HOST_LOST`、未验证重启不得解锁、换 boot 会话后才 `RECOVERED_BY_VERIFIED_REBOOT` |
| `tier1a_reopen_after_an_in_flight_request_is_refused_with_a_lock_conflict` | **缺陷刻画**（见 §4） |
| `tier1a_quarantine_marks_the_in_flight_request_unknown` | 隔离把在途请求置为 `UNKNOWN`、generation 转 `QUARANTINED` |
| `tier1a_domain_must_stay_disjoint_from_chat_only_and_codex_home` | 域落在 `chat-only` 内、等�� `chat-only`、包含 `chat-only`、与 `~/.codex` 重叠都被拒；账本入口同样拒绝 |
| `tier1a_product_admission_stays_disabled_pending_auth_b4` | 产品准入恒为 `DisabledPendingAuthB4`，`ReadyForStep3` 从不被返回；inert host 契约各方法在 AUTH-B4 前全部 fail closed |
| `tier1a_approval_digest_binds_command_and_workspace` | 摘要绑定命令与工作区，命令或类型改变即改变 |

## 4 · 独立发现（需 AGY 处理，本切片不越界修复）

### D1 · Tier 1A 恢复路径的重开可能被锁冲突拒绝（Medium）

在**记录了一条在途请求**（`status = RUNNING`）之后，**再次打开同一个 Tier 1A 域**可能被锁冲突拒绝
（`std::fs::TryLockError::WouldBlock`，Display 为 "lock acquisition failed because the operation would block"），
而**不是**执行文档承诺的恢复：把在途请求标记为 `UNKNOWN`、把 generation 置为 `QUARANTINED`、并只允许经校验的重启后解锁。

- **复现**：`tier1a_reopen_after_an_in_flight_request_is_refused_with_a_lock_conflict`（本切片内，确定性、无外部依赖）；
- **对照**：`tier1a_residual_reboot_lock_blocks_until_a_verified_reboot` 证明没有在途请求行时，重开会正常执行
  `HOST_LOST` → 校验重启 → `RECOVERED_BY_VERIFIED_REBOOT`；
- **机制**：`tier1a_domain_admits_one_ledger_instance_at_a_time` 证明同一个域同时只允许一个账本实例，
  恢复路径因此**必须**先释放上一个实例；而域目录的 owner 锁是**按进程**的 POSIX record lock，
  一个 fork 后尚未 exec 的子进程会继承该描述符并继续持锁。
- **影响**：崩溃时若存在在途请求，Tier 1A 账本可能无法重开 ⇒ 恢复/重启解锁语义不可达。
  准入路径仍然 fail closed（**没有安全洞**），但在 AUTH-B4 放行前必须解决。
- **归属**：实现位于 `apps/desktop/src-tauri/src/native/tier1a_runtime.rs`，**属 AGY 所有**，本切片只读引用，
  因此**只提交证据、不修改实现**，缺陷升级给 AGY。

### D2 · 并行回归下既有偶发失败（Medium，与本切片无关，基线可复现）

完整默认回归的并行执行中，**AGY 自有的** `tier1a_ledger_rejects_chat_only_domain_and_tracks_host_lost`
偶发在同一处失败（`tier1a_runtime.rs:658` 的重开，`Err("WouldBlock")`）。

**在未修改的基线 `300301c4` 上同样复现**（同一台机器、同一命令、连续三次）：

| 运行 | 基线 `300301c4`（无本切片） | 本切片 |
| --- | --- | --- |
| 第 1 次 | **508 passed / 1 failed / 3 ignored**（同一测试、同一行） | 523 passed / 1 failed / 3 ignored（同一测试） |
| 第 2 次 | 509 passed / 0 failed / 3 ignored | 524 passed / 0 failed / 3 ignored |
| 第 3 次 | 509 passed / 0 failed / 3 ignored | — |

⇒ 该偶发**由基线自身带入**，不是本切片引入；本切片的测试不改变失败点，也不掩盖它
（失败的那一次运行被如实记录在证据文件中）。根因与 D1 相同：owner 锁按进程持有，
并行测试中 fork 出的子进程继承了描述符。

## 5 · 验证

| 项 | 命令 | 退出码 | 结果 |
| --- | --- | --- | --- |
| 切片范围 | `cargo test --manifest-path Cargo.toml --offline --locked -- b4_probe_matrix tier1a_host_contract` | **0** | **17 passed / 0 failed / 0 ignored** |
| 完整默认回归 | `cargo test --manifest-path Cargo.toml --offline --locked`（第 1 次 / 第 2 次） | **0** / **0** | run1: **523 passed / 1 failed / 3 ignored**（失败为基线既有的偶发，见 §4 D2）/ run2: **524 passed / 0 failed / 3 ignored** |
| 发布产物排除 | `cargo build --release --offline`（基线与候选、相同 `frontendDist` 负载） | **0** / **0** | 基线与候选发布产物**字节一致**：11,610,320 B · SHA-256 `9c11d45f1f2b0ffa806fff108f83d5cf06ed399214e4ee7a00ec33f54b4107a8` —— 本切片只改 `#[cfg(test)]` 模块，**不影响发布产物** |

## 6 · 边界

- 只改 AGY 登记给本节点的两个测试文件与两份证据文档；`apps/` 其余文件、`Cargo.*`、`main`、全部冻结分支**未改**；
- 未启动真实 Provider、未发起模型请求、未尝试 OAuth、未读写真实账本、未访问凭据；
- 未放宽任何门禁；`current_product_admission_status()` 仍为 `DisabledPendingAuthB4`；`AUTH-B4-T1A` 继续 **HOLD**；
- 未合并、未改 main、未打标签、未发布、**未进入 Stage 02**；本节点**不自审**（Grok Build 独立复核、Codex 高阶复核、Human 验收均保留）。
