# Stage 01 最终工程收敛 — 固定 SHA 清单

- 授权：[Issue #31 comment 8065177674](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8065177674)
- 执行节点：MiniMax Code（MiniMax M3.1-Flash）
- 平台：macOS arm64 · WKWebView 22626 · Tauri 2.13.1 / wry 0.58.2 · rustc 1.100.1 · node v24.24.0
- 本清单分支：`minimax/macos-stage01-final-manifest-001`（基于 WS02 `0b3921cd94787d9fb70647e4f31efe06e8a96868`，仅含清单与组合回归证据）

## 1 · 冻结输入（全部保持不变）

| 冻结项 | SHA |
| --- | --- |
| WS02 事件/状态契约基线 | `0b3921cd94787d9fb70647e4f31efe06e8a96868` |
| T5 R3 持久化候选 | `d9ba3d90a0b9961bbc20da5a45cc9c2355a5a62c` |
| T6 R3 设计外壳候选 | `9d95fb78d9553d3a587f04504dd214521bac1429` |
| 导航/性能候选 | `a872bb71daf411166b252d9b535fe128a4a070ba` |
| Grok Build 独立 QA | `cb05362e1f46ca5fbc0081485df2cc3239fb6961` |

## 2 · 四个主题分支（各自独立，未正式合并）

| # | 工作包 | 固定基线 | 分支 | 候选 SHA | 改动 |
| --- | --- | --- | --- | --- | --- |
| 1 | MAC-WK-002 原生布局溢出正式修复 | T6 R3 `9d95fb7` | `minimax/macos-wk002-chip-sizing-001` | `4ccf743b51b36ea0857e3aabfd8b6d01327fd2db` | `apps/desktop/src/alpha2.css`（+8/−2） |
| 2 | PERF-RT-001 事件处理性能优化 | 导航/性能候选 `a872bb71` | `minimax/macos-perf-rt001-reducer-001` | `30db910fa5cf0c972f18dbc482238650433791db` | `src/runtime.ts`、`src/seenEventKeys.ts`、`test/fixtures/runtime-frozen.ts`、`test/perf-rt-001-differential.test.mjs`、`perf/perf-rt-001.mjs`、`docs/delivery/STAGE01-PERF-RT001.md`、证据 JSON |
| 3 | T5 clear_pending 持久化残留修复 | T5 R3 `d9ba3d9` | `minimax/macos-t5-clear-pending-001` | `e481f82f61a663559d49610f544b866f72d9799e` | `src-tauri/src/updates.rs`、`src-tauri/src/main.rs`、`docs/delivery/STAGE01-T5-CLEAR-PENDING.md` |
| 4 | Windows 安全 QA 脚本整改 | WS02 `0b3921cd` | `minimax/macos-win-qa-scripts-001` | `3d4e6f5809cbea232b1624c1f14db00a0eb87c6a` | `scripts/no-provider-gui-smoke.ps1`、`scripts/alpha2-triple-agent-gui-smoke.ps1`、新增 `scripts/windows-qa-scripts-audit.mjs`、`docs/delivery/STAGE01-WINDOWS-QA-SCRIPTS.md` |

每个分支只改自己的文件集合，与 T5/T6 的归属文件**无重叠**。

## 3 · 各包验证摘要

| 工作包 | 关键验证 |
| --- | --- |
| MAC-WK-002 | 原生 WKWebView（真实 Tauri IPC）800/1024/1280/1440/1512 五个宽度：**溢出 0**、`scrollW == clientW`、越界元素 0（无裁剪）、strip 内在宽度 214px（与 Chromium 一致）；Chromium：`narrow-window-check.mjs --page shell` 5/5 状态通过；节点测试 272/272；键盘与锁定态保持（ArrowDown 落到真实 `role="option"`、composer textarea 不被抢焦点）。 |
| PERF-RT-001 | 对**冻结 reducer** 的差分测试 6/6（含 200 轮种子随机流，逐段比较完整状态）；相同负载伸缩曲线：frozen 每帧 0.0514→2.4611 ms（O(n²)），optimized 每帧 0.0070→0.0071 ms（O(n)）；9,100 唯一帧 9,716 ms → 69 ms（**140.7×**）；堆增量 18,200 帧时 +129.9 MB → +58.6 MB；未做朴素淘汰、未引入可变共享状态、reducer 仍为纯函数。 |
| T5 clear_pending | `cargo test --offline --locked`：**348 passed / 0 failed / 3 ignored**（T5 R3 基线 346 + 2 个新故障注入/重启测试）。重命名前失败 ⇒ 内存标记保留、磁盘字节未变、错误显式上报；重命名后目录同步失败 ⇒ 内存跟随磁盘并记录警告；重启后两侧一致。 |
| Windows QA 脚本 | 静态审计 **47 项 / 0 失败**（退役选择器全部消失、preflight 在启动前、无 Provider 开关与私有数据根始终设置、真实路径必须显式 opt-in 且真实断言被 gate）。**未执行任何 Windows 二进制，因此不宣称 Windows PASS。** |

## 4 · 一次性组合回归（可抛弃，无正式合并）

把四个包与导航候选组合到一个一次性目录后：

| 回归 | 结果 |
| --- | --- |
| Rust `cargo test --offline --locked` | **350 passed / 0 failed / 3 ignored** |
| Node `npm test` | **278 / 278 pass** |
| Windows 脚本静态审计 | **47 项 / 0 失败** |
| 性能 harness（frozen vs optimized） | 状态逐点相同，退出码 0，9,100 唯一帧 **140.7×** |

机器可读记录：`docs/delivery/evidence/stage01-final/combined-regression.json`。

## 5 · 边界与未完成事项

- 未合并任何分支、未修改 main、未打标签、未发布、未进入 Stage 02；未修改冻结候选；未做无关范围扩张。
- 无真实 Provider、真实账本、凭据操作；真实账本只读复核 `integrity ok` / 90,112 B / `request` 0。
- **Windows 仍未验证**（脚本已整改，但没有原生 Windows 运行）。
- 本节点**不自审**：AGY 的独立复核与 Grok Build 的独立回归保留；Human 验收待定（DB-02：`execution` 记录执行、`review`/`acceptance` 独立推进）。
