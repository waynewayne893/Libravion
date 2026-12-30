# B-4 前置：flock 锁竞争重试与测试稳定性定向整改

- Task: Issue #32 · 授权 [#32 comment 8071195095](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8071195095)
- 参照：Grok Build 独立审计回执 [#32 8071131281](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8071131281)（结论 HOLD，剩余阻塞项 1）
- 固定基线：`50a62f0b683dc89b4bd689c1b8ac1f65e7778015`（`agy/macos-provider-r2-arch-correction-002` 顶端）
- 分支：`minimax/macos-arch-retry-stability-001`
- 改动范围：**仅** `apps/desktop/src-tauri/src/native/chat/arch_eval.rs`（`#[cfg(test)] mod arch_eval;` ⇒ 严格测试内，不编译进任何发布产物）

## 1 · 根因（实际错误链/类型）

`retry_would_block` 用**渲染文本**判定竞争：

```rust
let msg = e.to_string();
let is_would_block = msg.contains("WouldBlock") || msg.contains("Resource temporarily unavailable");
```

但账本锁竞争到达该辅助函数时是**装箱的** `std::fs::TryLockError::WouldBlock`：其 **Display** 是整句
`"lock acquisition failed because the operation would block"`，**Debug** 才是 `"WouldBlock"`。
两种渲染都命中不了上面的子串 ⇒ **重试分支永不进入**，锁竞争直接变成失败。

同仓库的兄弟测试模块 `native/chat/tests.rs` 早已用**类型+错误链**判定同一竞争（`is_lock_contention`），
本轮把该已确立的模式对齐到 `arch_eval.rs`，不发明新机制。

## 2 · 整改（只改判定方式与预算，不掩盖缺陷）

- **结构化判定**：`is_lock_contention` 遍历错误链，`downcast_ref::<std::fs::TryLockError>()` 匹配 `WouldBlock`，
  `downcast_ref::<std::io::Error>()` 匹配 `ErrorKind::WouldBlock`；包装过的竞争沿 `source()` 链仍能命中；
- **有界重试**：`LOCK_RETRY_BUDGET = 200`、`LOCK_RETRY_DELAY = 10ms`（与 `tests.rs` 同一模式与量级），**不是无界重试**；
- **诚实耗尽**：预算用尽返回显式错误「账本锁持续被占用」，**不吞掉、不伪装成功**；
- **无关错误立即失败**：非竞争错误第一次就原样返回，**不进入重试分支**；
- **没有全局串行化**：没有引入任何全局锁、串行化或忽略失败的路径；测试仍并发执行。

## 3 · 证明（三个新测试）

| 测试 | 断言 |
| --- | --- |
| `retry_would_block_recognises_a_contention_by_type_and_retries_it` | 装箱 `TryLockError::WouldBlock`、包装的 `io::Error(WouldBlock)` 都按类型识别；普通错误不被误判；竞争被重试后成功，且**重试计数器证明重试分支确实进入** |
| `retry_would_block_fails_immediately_on_an_unrelated_error` | 无关错误**第一次尝试即失败**，尝试次数 == 1，重试计数器不变，错误原文保留 |
| `retry_would_block_reports_an_exhausted_budget_instead_of_passing` | 预算耗尽后**显式失败**，尝试次数恰为 `LOCK_RETRY_BUDGET`，错误含「账本锁持续被占用」 |

## 4 · 并发复现（同一台机器、同一命令、仅基线与候选之差）

命令：`bash parallel-repro.sh <out> 20 <test-binary> r2_arch_`（20 个测试二进制并发、每个 `--test-threads=4`）。

| 版本 | 结果 | 失败签名 |
| --- | --- | --- |
| 基线 `50a62f0b`（未改） | **19 passed / 1 failed of 20** | `r2_arch_honest_stop_verdict_and_crash_recovery_contract_for_engineering_personal_mode ... FAILED` / `Error: "WouldBlock"` —— 与 Grok 报告的失败签名一致 |
| 本候选 | **20 passed / 0 failed of 20** | 无 |

> 本机负载低于 Grok 的复现环境，因此基线的失败比例是 1/20 而不是 Grok 的 7/20；**缺陷与失败签名完全一致**，
> 候选侧 20/20 无失败。

## 5 · 边界

- **未修改生产代码**：`arch_eval.rs` 由 `#[cfg(test)] mod arch_eval;` 引入，不编译进任何发布产物；
  `containment.rs`、`decision.rs`、`home.rs`、`ledger.rs`、`lifecycle.rs`、`policy.rs`、`recovery.rs`、`trust.rs` 与
  `native_preview`、`store`、`updates` 等全部未触碰。
- **未改**冻结的 containment/mod/decision/home/ledger/lifecycle/policy 语义；未改 schema、门禁或安全判定。
- 未执行真实 Provider/模型/OAuth/账本/凭据访问；未做生产接线；未合并、未改 main、未打标签、未发布、未进入 Stage 02。
- AUTH-B3 已被拒、**AUTH-B4 继续 HOLD**。
- 本节点**不自审**：Grok Build 独立复核仅针对本整改与稳定性；AGY 待命；Codex 高阶复核与 Human 验收单独进行。
