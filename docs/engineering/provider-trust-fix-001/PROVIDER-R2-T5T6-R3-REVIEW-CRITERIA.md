# PROVIDER-R2-T5T6-R3-REVIEW-CRITERIA.md

**任务**：`LIBRAVION-ENG-MAC-001` · 双节点模式下的**独立初审预备**
**用途**：在 AGY 提交 **T5/T6 R3 固定候选**后，对 #34/#35 执行独立初审与对抗性测试时**逐项核验的判据清单**。
**执行者**：MiniMax Code · M3.1 Flash（**被指定的独立初审者**）
**状态**：**判据已就绪，候选未交付**。本文件**不是**评审结论。
**依据**：DSH 的 T5 R2 复审 [8063775966](https://github.com/waynewayne893/Libravion/issues/34#issuecomment-8063775966) 与 T6 R2 复审 [8063776899](https://github.com/waynewayne893/Libravion/issues/35#issuecomment-8063776899)。

---

## 0. 前置与规则

| 项 | 内容 |
|---|---|
| 授权 | Human 在 #32 评论 8063843821（双节点）与 #34/#35 的 R3 授权 |
| 被审对象 | AGY 的 **T5 持久化 R3**（#34）与 **T6 设计外壳 R3**（#35）固定 head —— **尚未交付** |
| 独立环境 | **一次性克隆 + 一次性夹具**；不接触真实 Provider、凭据、真实账本 |
| 禁止 | **自审**、修改待审候选、真实 Provider 操作、真实账本写入、B-3 正式实验、分支合并 |
| 结论纪律 | **不以执行者的 PASS 代替评审结论**；每个结论必须附**独立复现**的证据或明确的「未复现／无法复现」 |
| 分工 | 本执行者初审 T5/T6；AGY 独立复核本执行者的 B-3 R2 研究成果；**互不自审** |

---

## 1. T5 · 持久化 R3 的核验判据（对应 #34）

DSH R2 结论：**T5-F2 CLOSED；T5-F1 与 T5-F3 仅部分闭合；新增阻断缺陷 T5-R2-F1。**

### 1.1 核心阻断项 T5-R2-F1 —— 重命名后同步失败语义

**缺陷描述（DSH 原文要点）**：\`persist_book_with\` 先 \`rename\` 再 \`sync_parent_dir\`
（\`native_preview/mod.rs:230-244\`）。若目录 fsync 失败，它返回 \`Err("sync preview state directory: …")\`，
**但目标文件已被新内容替换、临时文件已消失**。调用方却按「旧状态仍是权威」回滚内存：
pre-send 路径弹出刚追加的 turn（\`:2839-2843\`）；终态成功路径把内存置为 \`Unknown\` 并注释
「pending 记录仍是权威，包括重启后」（\`:2909-2915\`）；错误路径用 \`persist_book(...).is_ok()\`
覆盖内存（\`:2932-2937\`）。**磁盘与内存因此可以不一致**：磁盘上是有效 \`completed\`，内存报 \`Unknown\`；
或磁盘上是 \`pending\`，重启后变成被锁定的幻影 \`unknown\`，尽管请求从未发出。

**我的核验项（对抗性测试，独立克隆）**

| # | 判据 | 期望 |
|---|---|---|
| T5-A1 | 注入**目录 fsync 失败**（在 \`rename\` 之后），使用**互不相同**的旧字节与新字节 | 返回值必须能区分「重命名前失败」与「重命名后耐久性失败」 |
| T5-A2 | 同一注入点，检查**磁盘实际内容** | 磁盘已是新内容时，**不得**由调用方声称旧内容仍是权威 |
| T5-A3 | 同一注入点，检查**内存状态**与调用方行为 | 内存必须与磁盘一致（保留/确认新状态，或进入**明确的耐久性不确定**状态），**不得** pop/回滚 |
| T5-A4 | 失败后**重启**，检查持久化结果 | 不得出现「从未发出的请求」被转成被锁定的幻影 \`unknown\`；不得出现磁盘 \`completed\` 而进程报 \`Unknown\` |
| T5-A5 | 同样注入到 \`write_atomic_with\`（\`updates.rs:645-649\`） | 同一语义；调用方只在 \`Ok\` 后赋值内存（\`dsh_native.rs:248-272\`）⇒ 不得与磁盘分叉 |
| T5-A6 | 同样注入到 \`dsh_native::persist_store\`（\`dsh_native.rs:237-243\`） | 同上 |
| T5-A7 | 同样注入到**快照发布**（\`updates.rs:1145-1149\`）与 **DB 恢复换入**（\`updates.rs:1442\`） | 同上；DSH 指出这两条路径**尚无**故障注入测试 |

### 1.2 其余判据

| # | 判据 | 依据 |
|---|---|---|
| T5-B1 | \`load_book\` 仍要求非空 runtime id、\`request_id\` 精确等于 turn 的 \`request\`、\`session_id\` 精确匹配 \`session.native_session_id\`；空/重复 id 被拒 | T5-F2 CLOSED，需确认**未被回退** |
| T5-B2 | 故障注入测试**不止**断言「返回了错误」，还断言**残留的文件状态与调用方状态** | T5-F3 的缺口 |
| T5-B3 | 覆盖 \`dsh_native\`、快照发布、DB 恢复三条目录同步路径 | T5-F3 缺口 |
| T5-B4 | \`Store::open\` 仍为 \`PRAGMA synchronous=FULL\`（\`store.rs:87\`） | 崩溃耐久性前提 |
| T5-B5 | 所有目录同步调用点在 \`rename\` **之后** | T5-F1 部分闭合 |

---

## 2. T6 · 设计外壳 R3 的核验判据（对应 #35）

DSH R2 结论：**T6-F1、T6-F2 的既有范围闭合；T6-F3 仅部分闭合；新增阻断缺陷 T6-R2-F1。**

### 2.1 核心阻断项 T6-R2-F1 —— AgentPicker 真实交互

**缺陷描述（DSH 原文要点）**：\`AgentPicker.tsx:82-94\` 安装了 document 级
ArrowDown/ArrowUp/Home/End 处理器，但只在 \`root.current\` **内部**查找选项：

\`\`\`ts
const container = root.current
const options = [...container.querySelectorAll('[role="option"]')]
if (options.length === 0) return
\`\`\`

而 \`FloatingPanel\` 通过 **portal 渲染到 \`document.body\`**（\`floatingLayer.tsx:49,111,135\`），
因此真实应用中 \`.agent-picker\` 只含触发器与模型控件，\`[role="option"]\` 按钮在它**之外**，
\`querySelectorAll\` 返回 0，导航**立即返回**。DSH 的独立 Chrome 探针：

\`\`\`
before = {"totalOptions":2,"optionsInsideRoot":0}
after ArrowDown = {"activeTag":"BUTTON","activeRole":null,"activeText":"DSDeepSeek Harness"}
\`\`\`

**我的核验项（对抗性测试，独立克隆 + 一次性真实浏览器探针）**

| # | 判据 | 期望 |
|---|---|---|
| T6-A1 | 真实 DOM 中触发器根节点内的 \`[role="option"]\` 数量 | **必须 > 0**（portal 场景下当前为 0） |
| T6-A2 | 真实浏览器中按 ArrowDown 后焦点所在元素 | 必须落在**可选项**的 \`[role="option"]\` 按钮上，而非触发器 |
| T6-A3 | ArrowUp / Home / End | 焦点在**可选项**集合内正确移动，且不越界 |
| T6-A4 | **锁定项**（不可选） | 必须**不可**获得焦点、**不可**被激活 |
| T6-A5 | 键盘事件作用域 | 只影响本控件，不得劫持其它控件 |
| T6-A6 | 存在**真实浏览器或 portal 感知**的测试 | 静态 TestRenderer 通过**不得**作为该行为的证据 |
| T6-A7 | 修复是否引入新的 Rust/Provider/\`design-tokens.css\`/\`stateContract.ts\`/\`unifiedSession.ts\` 改动 | **不得**（T6 范围为 CSS/组件层） |

### 2.2 其余判据

| # | 判据 | 依据 |
|---|---|---|
| T6-B1 | 已提交的渲染证据（\`s01-ws03b-rendered-measurements.json\` 与四张 PNG）在 R3 候选上**重新可复现** | T6-F2 |
| T6-B2 | **原生 macOS WKWebView** 证据 | 原生 WebView 证据仍 **PENDING**，若 R3 仍无则**明确标记为未提供**，不得以 Chromium 证据替代 |
| T6-B3 | 前端全量：\`npm ci\`、\`typecheck\`、\`test\`、\`build\` 全部 exit 0 | 基线 |
| T6-B4 | 静态 token/布局检查强度未被削弱 | T6-F3 |
| T6-B5 | Rust 未被本候选改动时，是否仍需回归由我独立判断并说明 | — |

---

## 3. 评审方法（预先声明，避免事后解释）

1. **一次性克隆**固定 head，独立构建；不使用候选者的工作树。
2. **故障注入**采用**一次性夹具**：目录 fsync 失败、rename 失败、写入失败、
   崩溃点注入（写入前／rename 后／sync 后）。每个注入点都断言**三件事**：
   返回值语义、**磁盘**内容、**内存**内容。
3. **浏览器探针**在一次性目录中运行，使用与候选一致的 Chromium 版本，
   记录**元素计数与焦点归属**的原始 JSON；Chromium 版本与原生 WebView 结论**分开记录**。
4. **重启恢复**用一次性目录复制 + 新进程启动，检查**持久化文件**与**进程内状态**的一致性。
5. 每个结论必须引用**文件:行**与**可复现命令**；**无法复现**的项如实标为「无法复现」，
   不得以执行者 PASS 代替。
6. 结论状态沿用既有词汇：**PASS** / **CHANGES_REQUESTED** / **BLOCKED**；
   人类验收**始终独立**，评审**不等于**验收。

---

## 4. 明确不做的事

- 不修改待审候选的任何一行；不提交到候选分支；不合并。
- 不以「执行者已自验通过」替代独立复现。
- 不接触真实 Provider、凭据、真实账本。
- 不对 #34/#35 的范围外事项作结论。
- **不**在候选未交付前出具任何评审结论。

## 5. 当前状态

| 项 | 状态 |
|---|---|
| T5 R3 候选 | **未交付** |
| T6 R3 候选 | **未交付** |
| 本判据清单 | **已就绪** |
| 独立初审与对抗性测试 | **待触发**（收到固定 head 后执行） |