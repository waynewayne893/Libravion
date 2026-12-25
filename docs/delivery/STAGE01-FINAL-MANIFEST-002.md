# Stage 01 有界收敛（第二轮）— 固定 SHA 清单

- 授权：[Issue #31 comment 8068192522](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8068192522)
- 分项授权：[#34 8068193158](https://github.com/waynewayne893/Libravion/issues/34#issuecomment-8068193158) · [#36 8068193801](https://github.com/waynewwayne893/Libravion/issues/36#issuecomment-8068193801)
- 参照：Grok Build 独立终审 [#36 8067705903](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8067705903)
- 执行节点：MiniMax Code（MiniMax M3.1-Flash）· 独立分支、隔离合成工作区 · **不自审**

## 1 · 冻结输入（全部未改动）

| 冻结项 | SHA |
| --- | --- |
| WS02 事件/状态契约基线 | `0b3921cd94787d9fb70647e4f31efe06e8a96868` |
| T5 R3 持久化候选 | `d9ba3d90a0b9961bbc20da5a45cc9c2355a5a62c` |
| T6 R3 设计外壳候选 | `9d95fb78d9553d3a587f04504dd214521bac1429` |
| 导航/性能候选（上一轮） | `a872bb71daf411166b252d9b535fe128a4a070ba` |
| PERF 包候选（上一轮） | `30db910fa5cf0c972f18dbc482238650433791db` |
| 持久化包候选（上一轮） | `e481f82f61a663559d49610f544b866f72d9799e` |
| Windows 脚本候选（上一轮） | `3d4e6f5809cbea232b1624c1f14db00a0eb87c6a` |
| 上一轮清单 | `5982fe237c67065bb9bdd250f8324f0235682a39` |

## 2 · 本轮四个定向整改（独立主题分支，未正式合并）

| # | 整改 | 固定基线 | 分支 | 候选 SHA |
| --- | --- | --- | --- | --- |
| 1 | Windows QA 路径隔离 | `3d4e6f5809cbea232b1624c1f14db00a0eb87c6a` | `minimax/macos-win-qa-isolation-002` | `48f2bee98717e4b9bf4d486548480afd05fd37be` |
| 2 | 平台导航白名单 | `a872bb71daf411166b252d9b535fe128a4a070ba` | `minimax/macos-nav-platform-allowlist-001` | `865a43f60959aeabf1ce823b42145aa57cf8db3e` |
| 3 | 性能证据 | `30db910fa5cf0c972f18dbc482238650433791db` | `minimax/macos-perf-evidence-002` | `7ecb13188661182faa5a93702bd8496d386dfd67` |
| 4 | 持久化错误提示 | `e481f82f61a663559d49610f544b866f72d9799e` | `minimax/macos-persist-wording-001` | `8c8b4fa659a8e3536a787ba610506b3ce1c94bef` |

每个分支只改自己的文件集合，与 T5/T6 的归属文件无重叠。

## 3 · 各包验证摘要

| 整改 | 关键证据 |
| --- | --- |
| Windows QA 路径隔离 | 共享 `windows-qa-isolation.ps1`：**拒绝路径中的任何 reparse point**（junction/symlink 别名）、**受保护根按大小写不敏感比较**、**创建后再次复核最终路径**、**WebView2 profile 落在隔离根内**（Alpha.2 脚本原先仍写在候选旁边，已修）。静态审计 **54 项 / 0 失败**（上一轮 47 项）。**未执行任何 Windows 二进制 ⇒ 不宣称 Windows PASS。** |
| 平台导航白名单 | 允许列表改为**按平台精确**：Windows 只信 `https://tauri.localhost`，其它平台只信 `tauri://localhost`；新增 `the_origin_of_the_other_platform_is_not_trusted` 与 4 条对抗性用例（尾点主机、环回主机、无 authority、非默认端口）。Rust **334 passed / 0 failed / 3 ignored**；原生实测应用仍加载并水合（`href=tauri://localhost/`、`title=Libravion · Workspace`、151 节点）。 |
| 性能证据 | harness 新增 `--repeat`（默认 3）并输出**中位数**，同时给出**瞬时堆**与 **GC 后保留堆**。Canonical（9,100 唯一帧，3 次中位数）：frozen **4,744.34 ms** → optimized **31.96 ms**（**148.5×**）；瞬时堆 +50.75 MB → +22.89 MB；**GC 后保留堆 +0.67 MB → +1.17 MB**。与 Grok 独立测量同向同量级。**未改 reducer 设计。** |
| 持久化错误提示 | 重命名后耐久性不确定不再被报告为「写入/清除失败」：`native_preview` 7 处、`updates` 5 处返回精确措辞，`main.rs` 调用方不再自行贴「失败」标签。**持久化语义、磁盘/内存一致性、fail-closed 与重试语义一律未改。** Rust **348 passed / 0 failed / 3 ignored**，含重命名前/后与重启的措辞断言。 |

## 4 · 一次性组合回归（可抛弃目录，无正式合并）

| 回归 | 结果 |
| --- | --- |
| Rust `cargo test --offline --locked` | **351 passed / 0 failed / 3 ignored** |
| Node `npm test` | **278 / 278 pass** |
| Windows 脚本静态审计 | **54 项 / 0 失败** |
| 性能 harness（frozen vs optimized） | canonical frozen 4,739.2 ms / optimized 31.5 ms（**150.5×**），保留堆 +0.69 MB / +1.16 MB，状态**逐点相同** |

机器可读记录：`docs/delivery/evidence/stage01-final-002/combined-regression.json`。

## 5 · 边界与未完成事项

- 未合并任何分支、未修改 main、未打标签、未发布、未进入 Stage 02；未修改冻结候选；未做无关范围扩张。
- 无真实 Provider 启动/实验/模型请求/OAuth、真实账本写入、凭据访问；**未放宽任何安全门禁**。
- **Windows 仍未验证**：脚本已加固，但没有原生 Windows 运行，因此不宣称 Windows PASS。
- 本节点**不自审**：Grok Build 的独立审计/复现、AGY 的复杂发现待命、Codex 的高阶安全复核均保留；Human 验收单独进行。
