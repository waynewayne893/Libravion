# Stage 2 交付证据 · 项目预算与算力（Phase 5a + 5b）

分支 `feat/universe-multi-agent-ui`，未合并 main。

| 文件 | 内容 |
| --- | --- |
| `02-wave4-energy-and-trace-dark-1280x800.png` | 驾驶舱的算力证据卡：额度组（宿主报的状态、采样与失效时间）、每个额度窗口逐条列出（绝不相加）、接棒建议 |
| `02b-wave4-command-center-energy-dark-1280x800.png` | 指挥中心面板（320px）里的同一份证据：整张卡与每一条槽位行都在面板内 |

　　这两个文件与 `../wave4/` 下的同名文件**逐字节一致**：它们是同一次门禁运行的原始输出，由门禁自己按阶段归档（`harness/universe-wave4-check.mjs`）。

## 真实限制

　　核心线尚未把这些字段挂到 Universe 的投影上（接线清单 A 类）：额度组、额度窗口、接棒建议与主备排序都还是宿主未报告时的样子。核心线一旦投影，界面立刻有真实数据。
