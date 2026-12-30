# PERF-RT-001 — 事件处理性能优化（frozen → optimized）

- Task: Issue #36 · PERF-RT-001 · 授权 [#36 comment 8065179998](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8065179998)
- 固定基线：导航/性能候选 `a872bb71daf411166b252d9b535fe128a4a070ba`
- 分支：`minimax/macos-perf-rt001-reducer-001`
- 参考实现：`apps/desktop/test/fixtures/runtime-frozen.ts`（冻结候选 `a872bb71` 的 `runtime.ts` 逐字副本）

## 1 · 问题与方案

`reduceRuntimeEvent` 每个被接受的事件都执行 `{ ...prev.seenEventKeys, [eventKey]: true }`，而 `seenEventKeys` **从不裁剪**（与 `events` 的 `MAX_RETAINED_EVENTS = 160` 不同），因此 9,100 个事件会拷贝约 `9100²/2 ≈ 4.1×10⁷` 个属性，总成本为 **O(n²)**。

新实现不改变去重语义，只改变**存储表达**：

- `apps/desktop/src/seenEventKeys.ts`：**不可变、持久化的字符树**（persistent character trie），插入一个键只复制它触及的那条路径，不复制全部键。
- 对外读取面保持 `Record<string, true>` 形状：下标访问 `seenEventKeys[eventKey]` 与 `Object.keys()` 仍然可用，状态字段类型未变。枚举顺序改为排序后的确定性顺序。
- **不做朴素淘汰**：键永远不删除，任意迟到的重复仍然被拒绝。
- **不引入可变共享状态**：树节点不可变，reducer 仍然是纯函数。

## 2 · 差分测试（对冻结 reducer）

`apps/desktop/test/perf-rt-001-differential.test.mjs`：冻结 reducer 作为参考实现与优化实现跑**同一批帧**（同一 cursor 裁定），比较每个分段后的完整状态。

| 场景 | 断言 |
| --- | --- |
| 任意迟到的重复 | 状态完全不变（两侧 reducer 均不变） |
| 跨 runtime 帧 | 外来 runtime 帧不变；同 runtime 的下一帧正常应用 |
| gap | `hasGap = true`，不补齐合成帧 |
| 终态保护/首次结算 | 回合只结算一次，终态后的帧不再改写回合状态 |
| 未知 kind | 仅进诊断时间线，不改动会话/回合状态 |
| 随机流 | 200 轮种子随机流（重复/gap/跨 runtime/未知 kind/终态混合），两侧状态逐段相等 |

全量节点测试：`npm test` 全绿，含新增差分测试。

## 3 · 伸缩曲线与内存证据（相同负载）

| runtime | 唯一帧 | frozen ms | frozen ms/帧 | optimized ms | optimized ms/帧 | frozen 堆 MB | optimized 堆 MB | 加速 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 10 | 910 | 51.0 | 0.05605 | 7.0 | 0.00765 | +1.48 | +3.35 | 7x |
| 20 | 1820 | 300.0 | 0.16485 | 12.6 | 0.00693 | +6.80 | +7.35 | 23x |
| 50 | 4550 | 2220.2 | 0.48795 | 34.5 | 0.00759 | +29.54 | +11.04 | 64x |
| 100 | 9100 | 11679.7 | 1.28348 | 65.6 | 0.00721 | +29.05 | +21.54 | 178x |
| 200 | 18200 | 41591.9 | 2.28527 | 145.2 | 0.00798 | +129.86 | +58.67 | 286x |
| 1 | 9098 | 9646.1 | 1.06024 | 84.2 | 0.00925 | +47.05 | +6.88 | 114x |

读数：冻结实现的**每帧耗时随帧数线性上升**（0.05605 → 2.2853 ms/帧，20 倍帧数对应 48 倍每帧耗时）；优化实现的每帧耗时**基本不变**（0.0076 → 0.0080 ms/帧），即总成本从 O(n²) 变为 **O(n)**。

9,100 唯一帧头条：frozen 11679.7 ms（856 fps，堆 +29.1 MB）→ optimized 65.6 ms（152506 fps，堆 +21.5 MB），**178.1 倍**。

## 4 · 残留风险

- **契约保持**：去重语义、首次结算语义、终态保护、gap 记录与未知 kind 诊断行为均未变；差分测试逐段比较完整状态。
- **可观察差异**：`seenEventKeys` 的枚举顺序由插入顺序变为**排序顺序**；成员语义完全一致。应用内无任何代码枚举该集合（仅本优化的性能 harness 枚举）。
- **常数折中**：持久树的每键常数开销高于平凡对象：910 帧时堆增量两者接近（1.48 MB vs 3.35 MB），但随帧数增长优化实现的堆增量增长明显更慢（9,100 帧 29.1 MB vs 21.5 MB；18,200 帧 129.9 MB vs 58.7 MB）。
- **未解决**：`sessionTurns` / `sessionContinuity` / `runtimeOrder` 仍是每事件一次完整拷贝（会话数增长时会变化，但不是当前瓶颈）；Windows 仍未验证。

## 5 · 证据与边界

- 性能报告：`docs/delivery/evidence/stage01-final/perf-rt-001-optimized.json`
- 差分测试：`apps/desktop/test/perf-rt-001-differential.test.mjs`
- 冻结参考实现：`apps/desktop/test/fixtures/runtime-frozen.ts`
- 未修改 Rust 生产代码；未修改安全门禁、Provider 门禁与事件/状态契约。
- 无真实 Provider、真实账本、凭据操作；未合并、未修改 main、未打标签、未发布、未进入 Stage 02。
