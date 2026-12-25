# STAGE01 · MAC-WK-001 / MAC-WK-002 / PERF-RT-001 — macOS 原生收敛候选

- Task ID: `waynewayne893/Libravion#31`（授权评论 `8064228340`）与 `waynewayne893/Libravion#36`（授权评论 `8064228899`）
- 执行节点: MiniMax Code（M3.1-Flash）
- 输入基线: `0b3921cd94787d9fb70647e4f31efe06e8a96868`（WS02 已验收）
- 冻结参照输入: T5 R2 `99c63579eb62e89c60892caf2ef4d11925821f43`、T6 R2 `6b0932e9ed6d716ab7ee3c1856b12747b2c78124`
- 分支: `minimax/macos-provider-stage01-convergence-001`（独立分支与独立工作区）
- 平台: macOS arm64 · WKWebView 22626 · Tauri 2.13.1 / wry 0.58.2 · rustc 1.100.1 · node v24.24.0

## 0 · 边界与所有权核验

| 项 | 结论 |
| --- | --- |
| 是否修改 AGY 拥有的 T5/T6 文件 | **否**。`git diff --name-only 0b3921cd 99c6357` = `dsh_native.rs`、`native_preview/mod.rs`、`native_preview/tests.rs`、`store.rs`、`updates.rs`、`docs/delivery/STABLE-S01-WS03A-PERSISTENCE.md`；`0b3921cd 6b0932e` = `harness/stub.js`、9 个 `.tsx`、`alpha2.css`、`component-tokens.css`、`engineering.css`、`styles.css`、`test/stable-s01-ws03b-design-shell.test.mjs` 及 2 个文档 + 5 个证据文件。两者交集为空。 |
| 本候选实际改动 | `apps/desktop/src-tauri/src/main.rs`（+81 / -8）＋新增 `apps/desktop/perf/perf-rt-001.mjs` ＋新增 `docs/delivery/evidence/stage01-macos/`。均与 AGY 文件无重叠。 |
| 真实 Provider / 真实账本 | 未触碰。所有原生运行使用私有 `LIBRAVION_DATA_ROOT` ＋ `LIBRAVION_GUI_NO_PROVIDER=1`；运行期间子进程数 **0**，真实账本未读写。 |
| 分支合并 / main / 标签 / 发布 / Stage 02 / B-3 | 未执行。Windows 仍未验证。 |

## 1 · MAC-WK-001 — 原生 WKWebView 白屏（修复候选）

### 1.1 根因

`main.rs` 的 `is_entry` 只放行 `https://tauri.localhost/` 与 `https://tauri.localhost/index.html`。
该字符串是 **Windows** 的资产 origin。Tauri 2.13.1 的 `protocol::origin` 明确规定：

```rust
// tauri-2.13.1/src/protocol/mod.rs
pub(crate) fn origin(scheme: &str, use_https: bool) -> String {
  if cfg!(windows) || cfg!(target_os = "android") {
    let http = if use_https { "https" } else { "http" };
    format!("{http}://{scheme}.localhost")
  } else {
    format!("{scheme}://localhost")
  }
}
```

即 **macOS 的资产 origin 是 `tauri://localhost`**；`use_https_scheme(true)` 只在 Windows/Android 生效。
wry 的 `WryNavigationDelegate` 在 `on_navigation` 返回 `false` 时以 `WKNavigationActionPolicy::Cancel` 取消该次导航，
初始文档因此永远不提交，WKWebView 停留在空白初始文档 → 白屏。

### 1.2 原生证据（同一诊断二进制，唯一变量是导航谓词）

诊断构建**只记录与测量，不改变任何导航判定**；`legacy` 分支的谓词与基线 `main.rs:699-704` 逐字节一致。
原生运行方式：`LIBRAVION_DATA_ROOT=<私有目录>` ＋ `LIBRAVION_GUI_NO_PROVIDER=1` ＋ `LIBRAVION_DIAG=1`。

| 运行 | `IS_ENTRY_CHECK` | Tauri `on_page_load` | 文档探针 |
| --- | --- | --- | --- |
| `legacy`（未修改候选语义） | `url=tauri://localhost/ allowed=false` | **从未触发**（0 条） | **0 次**（文档根本不存在） |
| `candidate`（本候选） | `url=tauri://localhost/ allowed=true` | `event=Started` / `event=Finished` `url=tauri://localhost/` | 9 次；`href=tauri://localhost/`、`title=Libravion · Workspace`、151 个 DOM 节点 |

`legacy` 运行中应用进程存活、窗口正常创建、无崩溃、无 Provider 子进程，
说明故障点不是启动失败，而是**应用自己的文档被导航策略拒绝**。

### 1.3 修复候选（最小、非重叠）

```rust
const TRUSTED_ENTRY_ORIGINS: &[(&str, &str)] =
    &[("tauri", "localhost"), ("https", "tauri.localhost")];
const TRUSTED_ENTRY_PATHS: &[&str] = &["/", "/index.html"];
```

`is_entry` 改为「精确 scheme ＋ 精确 host ＋ 精确 path」白名单，并显式拒绝：
userinfo、密码、非默认端口、query、fragment；其它 scheme（含 `tauri+http`）、lookalike host
（`tauri://localhost.example.org/`、`https://tauri.localhost./`、`https://evil.example/tauri.localhost/`）、
以及白名单 origin 下的任何非入口路径。Windows 的 `https://tauri.localhost` 语义**不变**，只**新增** macOS 的 `tauri://localhost`。

> 端口语义说明：`url` 解析器会归一化默认端口，`https://tauri.localhost:443/index.html` 与 `https://tauri.localhost/index.html` 是同一 origin，仍放行；
> 非默认端口（如 `:8443`、`:1234`）一律拒绝。已有测试固定这一行为。

### 1.4 正反向测试

| 测试 | 内容 |
| --- | --- |
| `embedded_entry_is_allowed` | 2 个来源 × 2 条入口路径 = 4 条正向 |
| `the_macos_custom_protocol_entry_is_not_denied` | macOS 自定义协议入口显式正向断言（MAC-WK-001 回归锁） |
| `a_default_port_is_the_same_origin_and_stays_allowed` | 默认端口放行、非默认端口拒绝 |
| `no_server_external_page_or_file_navigation` | 18 条负向：外部站点 / `file://` / `data:` / 其它 scheme / lookalike host / userinfo / 端口 / query / fragment / 非入口路径 |

### 1.5 验证结果

- `cargo test --offline --locked`：**333 passed / 0 failed / 3 ignored**（exit 0）
- 前端 `npm run build`：exit 0；`npm test`：**262 / 262 pass**
- `git diff` 仅 `main.rs`（+81 / -8），无 AGY 文件改动

## 2 · MAC-WK-002 — 原生界面 +93px 横向溢出（只定位与提案，未改任何文件）

### 2.1 复现

在真实原生 WKWebView（真实 Tauri IPC、真实前端）中测量，四个宽度全部复现 **恒定 +93px**：

| 窗口 | `innerWidth` | `clientWidth` | `scrollWidth` | 溢出 |
| --- | --- | --- | --- |
| 800×560 | 800 | 800 | 893 | **+93** |
| 1024×768 | 1024 | 1024 | 1117 | **+93** |
| 1280×800 | 1280 | 1280 | 1373 | **+93** |
| 1440×820 | 1440 | 1440 | 1533 | **+93** |
| 1512（最大化） | 1512 | 1512 | 1605 | **+93** |

与 AGY 记录（Issue #36 评论 `8064103109`：`1440→1533 / 1280→1373 / 1024→1117 / 800→893`）**逐项一致**。

### 2.2 根因（元素级测量）

溢出元素全部在底部 Agent 快捷栏（`.alpha2-agent-dock`）内，链路为：

```
button.alpha2-agent-chip  →  div.alpha2-agent-strip  →  footer.alpha2-agent-dock  →  div.alpha2  →  body  →  html
```

在 1440 宽度下的实测几何：

| 盒 | 左 | 右 | 宽 | `clientWidth` | `scrollWidth` | `flex` |
| --- | --- | --- | --- | --- | --- | --- |
| `.alpha2-agent-dock` | 0 | 1440 | 1440 | 1440 | **1533** | — |
| `.alpha2-dock-profile` | 12 | 144.5 | 132.5 | 133 | 133 | `0 0 auto` |
| `.alpha2-agent-strip` | 1319 | 1428 | **109** | 109 | **214** | `0 1 auto` |
| 5 × `.alpha2-agent-chip` | 1319…1495 | 1357…1533 | 38 each | — | — | `0 0 38px`（`flex-shrink: 0`） |

因果链：

1. `.alpha2-agent-strip` 是 dock 的 flex 项（`flex: 0 1 auto`、`min-width: 0`），其**内在宽度**由子项贡献决定。
2. 子项 `.alpha2-agent-chip` 的 `flex-basis: 38px` 是**确定值**，但它的 **max-content 贡献**只有 17px
（15px 的 SVG 图标 ＋ 1px×2 透明边框；`padding: 0`、状态点是 `position: absolute` 不参与）。
3. **WebKit 用 max-content 贡献（17px）计算 strip 的内在宽度**：`5 × 17 + 4 × 6 gap = 109px`；
   **Chromium 用 flex base size（38px）计算**：`5 × 38 + 4 × 6 = 214px`。
4. strip 盒只有 109px，而 5 个 chip 是 `flex: 0 0 38px`（**不可收缩**），于是内容溢出 strip 盒 **214 − 109 = 105px**；
5. dock 右内边距 12px ⇒ 文档级溢出恒为 `105 − 12 = 93px`，**与视口宽度无关**。

> 交叉验证（Chromium，同一套真实 DOM）：`narrow-window-check.mjs --page shell` 的记录里，
>> `page.scrollWidth = page.clientWidth = 1440`，`dock.scrollWidth = dock.clientWidth = 1440`，
>> 且第一个 chip 的 `x = 1214`（strip 宽 214px，右端 1428）——**Chromium 没有溢出**。
>> 同一套 CSS、同一份 DOM，差异只来自引擎的 flex 内在尺寸算法，这正是该缺陷此前未被 Chromium 用例发现的原因。

### 2.3 修复建议（提案，未实施）

最小改动落在 **AGY 拥有的 `apps/desktop/src/alpha2.css`**，本轮**未修改**：

```css
/* 让 chip 的 min-content 贡献等于其实际宽度，使 strip 的内在宽度在两个引擎中一致 */
.alpha2-agent-dock { --alpha2-chip: 38px; }
.alpha2-agent-chip {
  flex: 0 0 var(--alpha2-chip);
  min-width: var(--alpha2-chip);   /* 关键：min-content 贡献由 17px 提升为 38px */
}
```

**验证（内存注入，未改任何源文件）**：在原生 WKWebView 中运行时给 5 个 chip 注入 `min-width: 38px` 后重测：

| 宽度 | 修复前 `scrollWidth` | 修复前溢出 | 修复后 strip 宽 | 修复后 `scrollWidth` | 修复后溢出 |
| --- | --- | --- | --- | --- | --- |
| 1440 | 1533 | +93 | **214**（与 Chromium 一致） | 1440 | **0** |
| 800 | 893 | +93 | **214** | 800 | **0** |

该结果与 flex 内在尺寸分析完全吻合：把 chip 的 min-content 贡献补齐到 flex base size，
strip 的内在宽度在两个引擎都变成 214px，恒定 +93px 溢出整体消失。

### 2.4 建议的补充用例（提案）

1. **原生 WKWebView 回归用例**：Chromium 用例**结构上无法**发现该类缺陷（同一 DOM 在 Chromium 无溢出），
   需要一个原生测量用例把「`documentElement.scrollWidth − clientWidth` 必须为 0」固定下来。
   本轮的 `run-native.sh`（见 §4）已经是可复用的最小载体。
2. **Chromium 用例补强**：在 `narrow-window-check.mjs` 中增加断言「dock 的 strip 宽度 == 各 chip 宽度之和 ＋ gap 之和」，
   即可在 Chromium 侧提前发现内在尺寸被低估的改动。
3. **横向滚动的可达性**：当前 `+93px` 会让页面整体横向可滚，左侧栏在横滚后被裁掉（与 AGY 视觉记录一致），
   修复后该横向滚动通道应一并消失。

## 3 · PERF-RT-001 — 9100 帧基准复现与瓶颈定位（未改生产 reducer）

### 3.1 Harness

`apps/desktop/perf/perf-rt-001.mjs`（新增目录，**不落在 AGY 拥有的 `harness/` 与 `test/`**）。
它只 import 生产 reducer，不修改任何生产文件；断言不成立时 exit 1。

```bash
node --expose-gc apps/desktop/perf/perf-rt-001.mjs --out report.json
```

帧混合（显式定义，AGY 未公开其混合比例，故绝对值不可逐位对齐）：
100 个 runtime 通道 × 每通道 91 条唯一帧（6 条建立连接/会话/回合 ＋ 83 条 `text.delta` ＋ 1 条未知 kind ＋ 1 条 `turn.completed`）
＋ 每通道 9 条重复帧 = **10,000 帧 / 9,100 唯一 / 100 runtime**。

### 3.2 复现结果（headline：10,000 帧 / 9,100 唯一 / 100 runtime）

| 指标 | 本轮 | AGY（#36 `8064103109`） |
| --- | --- | --- |
| `sortAndDedupeEvents` | 2.038 ms | 3.11 ms |
| `reduceRuntimeEvent` | 9,832.21 ms | 4,936.77 ms |
| 吞吐（按 10,000 帧） | 1,017 fps | 2,024 fps |
| 堆增量 | +62.39 MB | +92.45 MB |
| `unknownKind` | 100 | 100 |
| `completed` | 100 | 100 |
| `falseStopConfirmed` | 0 | 0 |
| 不变量违规 | 0 | 0 |
| `PreviewStream`（10,000 帧 / 50 会话） | 1.253 ms（7.98M fps） | 0.64 ms（15.75M fps） |
| `UnifiedSession`（250 会话） | 4.125 ms · uniqueKeys 250 · groups 4 · idle 225 · needs_human 25 | 1.11 ms · 250 · 4 · 225 · 25 |

`UnifiedSession` 的四组计数与 AGY **完全一致**；`PreviewStream` 同一量级；`RuntimeEvent` 同一量级但本轮约 2× 于 AGY。
差异来源：帧混合未公开 + 机器不同 + 本轮 delta 流密度更高。**可对齐的是形状与伸缩曲线，不是绝对毫秒。**

### 3.3 伸缩曲线（关键证据）

| 唯一帧 | reduce 耗时 | 每帧耗时 | `seenEventKeys` |
| --- | --- | --- | --- |
| 910 | 64.8 ms | 0.0712 ms | 910 |
| 1,820 | 333.8 ms | 0.1834 ms | 1,820 |
| 4,550 | 2,412.4 ms | 0.5302 ms | 4,550 |
| **9,100** | **9,832.2 ms** | **1.0805 ms** | **9,100** |
| 18,200 | 40,405.8 ms | 2.2201 ms | 18,200 |
| 9,098（单 runtime 通道） | 9,324.7 ms | 1.0249 ms | 9,098 |

**帧数翻倍 → 每帧耗时同步翻倍**（0.071 → 2.220 ms，20× 帧数对应 31× 每帧耗时）⇒ 总成本为 **O(n²)**。
单 runtime 通道跑 9,098 帧与 100 个通道跑 9,100 帧耗时几乎相同（9,325 ms vs 9,832 ms），
说明瓶颈与 runtime 数量无关，只与**累计处理过的帧数**有关。

### 3.4 瓶颈定位

`apps/desktop/src/runtime.ts` 的 `reduceRuntimeEvent` 对**每个被接受的事件**都做一次全量状态拷贝：

```ts
const seenEventKeys: Record<string, true> = { ...prev.seenEventKeys, [eventKey]: true }
```

`seenEventKeys` **从不裁剪**（与 `events` 的 `MAX_RETAINED_EVENTS = 160` 不同），
因此 9,100 个事件会拷贝约 `9100²/2 ≈ 4.1×10⁷` 个属性 —— 时间二次、分配量二次，
这正是 9.8 s 与 +62 MB 堆增量的来源。

次要成本（同样每事件一次，但有上界）：`sessionTurns` / `sessionContinuity` / `runtimeOrder` 拷贝、
`events` 数组拷贝（上限 160）、`approvals`（64）与 `engineeringActivities`（80）拷贝。

### 3.5 建议（提案，本轮未实施）

1. **给 `seenEventKeys` 设上界**：与 `events` 一样只保留最近 N 个键，
   或改为「只保留当前 runtime 的键 ＋ runtime 切换时重置」。单点改动即可把 O(n²) 降回 O(n)。
2. **改用 `Set` 或原地变更**：当前 `Record<string, true>` 的每次展开是主要成本；
   `Set` 的 `add` 为摊销 O(1)（需配套不可变语义的处理）。
3. **把 `sessionTurns` / `sessionContinuity` 的拷贝改为按需拷贝**（仅在真的改动该 session 时才复制）。
4. **回归口径**：本轮 harness 可直接作为该优化的验收基准（伸缩曲线应从 O(n²) 变为近线性）。

## 4 · 证据索引

| 证据 | 路径 | SHA-256 |
| --- | --- | --- |
| 性能报告 | `docs/delivery/evidence/stage01-macos/perf-rt-001.json` | `1af1cc94807f490be84eb945a6f3de632f3947a3e0eeb3188db86644e8e0e1bf` |
| 原生测量 | `docs/delivery/evidence/stage01-macos/macwk-native-measurements.json` | `a84c5b5ea8680f833b54fe3b8e415cd790d6448b235072e153f1242f8a2cc533` |
| 性能 harness | `apps/desktop/perf/perf-rt-001.mjs` | `746c89a1c86eaf2461537fce46f6b3571339cdd85285e93efecd3acf04b947f0` |
| 候选 `main.rs` | `apps/desktop/src-tauri/src/main.rs` | `5b81a65a8869c2f0322d35db08dee17adf9dce4eadbc4eae507f3b9f84ef01c3` |
| DB-02 状态记录 | `docs/delivery/evidence/stage01-macos/stage01-evidence.json` | 见提交记录 |

原始运行日志（未入库）：
`PROVIDER-TRUST-FIX-001/logs/stage01/` — `native-macwk001-legacy.log`、`native-macwk002-{800,1024,1280,1440}.log`、
`native-*.ps.txt`（进程与子进程证明）、`perf-rt-001.json`、`cargo-test-candidate.log`、`frontend-{build,test}.log`、
`run-native.sh`、`extract-native.py`、`build-native-evidence.py`。

## 5 · 状态（DB-02）

| 维度 | 状态 |
| --- | --- |
| `execution` | `succeeded`（本节点自述执行记录） |
| `review` | `pending`（需独立复核；本节点不得自审） |
| `acceptance` | `pending`（Human 验收延后） |

未完成/未验证事项：Windows 仍为未验证；AGY 的 T5/T6 R3 固定候选尚未交付，
已授权的独立初审与对抗性测试（持久化原子性、重命名后同步失败语义、内存与磁盘一致性、重启恢复、AgentPicker 真实交互）
在 R3 候选到达后启动；本候选未做任何合并、打标签或发布。

---

## 附记（后续复核补入）

### A1 · `5 × 17 px` 分解是推断，直接测量的是盒模型

§2.2 的因果链中，**直接测得**的是：strip 盒宽 109px、其内容 `scrollWidth` 214px、5 个 chip 各 38px 且 `flex-shrink: 0`、
内容溢出 strip 105px、dock 右内边距 12px、文档级溢出 93px（五个宽度一致）。
把 109px 分解为 `5 × 17px（chip 的 max-content 贡献：15px 图标 + 1px×2 边框）+ 4 × 6px gap` 是**与测量一致的推断**，
而非直接读数；同理 Chromium 的 214px = `5 × 38px（flex base size）+ 4 × 6px` 也来自「strip 盒 214px、chip 38px、间距 44px」的实测。
该推断不承载结论：§2.3 的修复提案是**实测验证**的（注入 `min-width` 后 strip 变为 214px、文档溢出 93 → 0，两个宽度）。

### A2 · 性能瓶颈的 CPU profile 佐证

`node --cpu-prof --cpu-prof-dir=… apps/desktop/perf/perf-rt-001.mjs` 的 V8 profile（本次全部规模合计 62,884 ms 自采样时间）：

| 帧 | 自耗时 | 占比 |
| --- | --- | --- |
| `reduceRuntimeEvent`（`runtime.ts:729`） | **61,809.5 ms** | **98.3%** |
| `(garbage collector)` | 865.5 ms | 1.4% |
| `appendSortedDeduped`（`runtime.ts:556`） | 73.9 ms | 0.12% |
| `sortAndDedupeEvents`（`runtime.ts:590`） | 7.5 ms | 0.01% |
| `turnEventDisposition`（`stateContract.ts:208`） | 7.2 ms | 0.01% |

两点结论：① 耗时几乎全部落在 `reduceRuntimeEvent` 内部，排序与去重可忽略（与 AGY 的 3.11 ms 一致）；
② **GC 只占 1.4%**，说明代价主要来自每事件的状态展开本身（`seenEventKeys` 的 `{ ...prev.seenEventKeys, [eventKey]: true }`），
而不只是分配 churn。伸缩曲线（§3.3）是与引擎无关的硬证据，profile 是佐证。

### A3 · R3 初审状态更正

本文件初版曾写「AGY 的 T5/T6 R3 固定候选尚未交付」。**该表述有误**：AGY 已于 2026-12-25 交付
T5 R3 `d9ba3d90a0b9961bbc20da5a45cc9c2355a5a62c`（代码 `1886eb55…`，回执 #34 `8064275132`）与
T6 R3 `9d95fb78d9553d3a587f04504dd214521bac1429`（代码 `5f179740…`，回执 #35 `8064303767`）。
本节点已按授权完成两者的独立初审（一次性隔离克隆、只读候选、不采用执行者 PASS 代替评审结论）：

| 候选 | 结论 | 回执 |
| --- | --- | --- |
| T5 R3 持久化与耐久性 | **PASS**（1 条非阻塞残留观察：`updates::clear_pending` 的 best-effort 写入，R2 已存在、非本轮范围；Windows 仍未验证） | [#34 8065054329](https://github.com/waynewayne893/Libravion/issues/34#issuecomment-8065054329) |
| T6 R3 AgentPicker portal 键盘 | **PASS**（Chromium 复跑 `WS03B_AUDIT_PASS`；并首次补上原生 macOS WKWebView 证据——`MAC-WK-001` 修复后原生不再受阻，portal 条件成立且 ArrowDown 落到真实 `role="option"`） | [#35 8065055484](https://github.com/waynewayne893/Libravion/issues/35#issuecomment-8065055484) |

状态更正与初审回执另发于 [#31 8065056624](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8065056624) 与 [#36 8065057747](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8065057747)。

### A4 · 原生取证的仓库内可复现件

本目录新增可复现件，使 §2 的原生证据无需依赖本机外部目录：

| 文件 | 用途 |
| --- | --- |
| `run-native.sh` | 一次原生运行（隔离 `LIBRAVION_DATA_ROOT` ＋ `LIBRAVION_GUI_NO_PROVIDER=1` ＋ 诊断构建），产出 `native-<label>.log` 与进程/子进程证明 |
| `extract-native.py` | 把原生日志压缩成可复核的 JSON（导航判定、`on_page_load`、文档探针、dock 几何、内存注入修复探针） |
| `build-native-evidence.py` | 汇总五个宽度为 `macwk-native-measurements.json` |
| `diagnostic-instrumentation.patch` | 诊断构建相对候选 `main.rs` 的**完整差分**：只含 `IS_ENTRY_CHECK` 日志、`on_page_load` 记录、文档/DOM 测量与内存注入修复探针，**不含任何导航判定改动**（`legacy` 与 `candidate` 两个谓词分支逐一可见） |

复现顺序：把 `diagnostic-instrumentation.patch` 应用到候选 `main.rs` → `cargo build` → `bash run-native.sh <label> legacy` 与 `bash run-native.sh <label> candidate 1440x820` → `python3 build-native-evidence.py <logs> <out.json>`。

