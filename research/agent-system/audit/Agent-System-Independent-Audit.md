# Agent System 独立审计报告（PR #56 @ `365b6fb`）

> 最新追加独立复验：[PR #56 × Build 324](Agent-System-Build324-Independent-Review.md)。以下为保留的 Build 322 原报告（`4f778605`）；其原始结果不代表最新 Build 324，复验及更新判断请见追加报告。

- **审计日期**：2026-12-28（UTC）
- **仓库**：`waynewayne893/Libravion`
- **审计对象**：PR #56（分支 `codex/agent-system-research`）
- **审计交付分支**：`agy/agent-system-independent-audit`
- **独立性声明**：本报告不采信 Astra、Asuka 或其他 Agent 的既有验收结论，所有结论均基于本轮独立检出的固定源码、复跑命令、实测反例及与 PR #55 Build 322 最新源码的逐文件比对。未修改任何研发分支、未调用真实付费模型、未读写正式数据库、未扩大权限或解除安全门禁。

## 执行摘要与固定审计基线

| 对象 | 固定版本（SHA） | Tree / 范围 | 备注 |
| --- | --- | --- | --- |
| PR #56 被审 HEAD | `365b6fb7f9c2bf47ffad203d916f708c6f954ca2` | `573e5f531a9e8d7a1011e41af10425fede28c2f6` | `research/agent-system/` 共 34 文件，+4,419 行 |
| PR #56 基线 | `a96aa91b6ac25ba6c38860958d84385b6aa65582` | `integration/personal-mvp-s01-s02` | 与 PR #55 共同祖先 |
| PR #56 历史提交 | `f79b1dc2ad4564d3fde26ad33ab6e1c3db74393c` | 首个归档 | Asuka 复核 `#49#issuecomment-8133237471` **仅覆盖此提交，不覆盖 `365b6fb`** |
| PR #55 Build 320 | `809119f54be969c062ff0468ef1bc8d3052a5e39` | PR #56 `verify_source.py` 锁定目标 | 9 个 Git blob 核对 9/9 一致 |
| PR #55 Build 322（最新） | `0681658314d6dc57b0c92d75a299cfb44f1ae642` | `a778e2101dea5587b45b57e15258a60b95bc7b6a` | 新增 `workflow_barrier.rs`、`Command::Isolate` 等 |
| Venture Engine 公开索引 | `264eb751261572f1065780100e576ccc5cc116b0` | `notes/ai-side-hustle-threads-summary.md` | 本轮唯一可独立复算的真实任务输入 |

### 总体结论

| 维度 | 明确判断 | 关键依据 |
| --- | --- | --- |
| **独立离线工具包使用** | **有条件可用（需修 P1 缺陷并明确 Python 3.11+）** | Python 3.12.16 下 67/67 通过、3 份 JSON 逐字节一致、脱离 Libravion 可运行；但系统 Python 3.9.6 失败 1 项（`hashlib.file_digest`），且存在 5 项 P1 缺陷（D-01～D-05） |
| **接入 Libravion 主线** | **HOLD（暂不接入产品代码）** | Build 322 的 `dispatch.rs` 已变化导致 `verify_source.py` 失配；`bridge.py` 与 Build 322 `model.ts` 均漏掉备用同源与共同上游 Agent 污染；PR #56 的状态机/规划器与 PR #55 存在重叠与拓扑割裂（D-04、D-07、D-14） |
| **安全与隐私边界** | **基础安全良好，需补输入过滤与脱敏收尾** | 零私人绝对路径、零凭据/API Key、零生产库/付费模型调用；但存在 `PUBLIC` 任务接纳 `INTERNAL` 卡（D-03）、缺少 `safe_text` 控制字符/凭据模式预检（D-10）及 `cases.json` 残留项目哈希（D-14） |

> 本次审计新增可复现反例套件：[test_audit_counterexamples.py](test_audit_counterexamples.py)（15 项）；结构化证据：[audit_evidence.json](audit_evidence.json)；缺陷清单：[defects.json](defects.json)。

---

## 一、研究与算法审计

### 1.1 关键论文、开源项目与许可证核验

对 [Agent-System-Research.md](Agent-System-Research.md) 与 [Algorithm-Catalog.md](Algorithm-Catalog.md) 所列关键文献与开源项目进行逐项交叉核验：

| 类别 | 引用来源 | 核验状态 | 许可证 / 备注 |
| --- | --- | --- | --- |
| 经典协议与调度 | Contract Net (1980)、IJCAI 1995 联盟分配、AAAI 技能博弈、AAMAS 2023、HEFT/CPOP、Blackboard (1986) | 来源合理、仅借用设计思想 | 未复制第三方代码 |
| 2024–2026 核心论文 | `arXiv:2512.08296` (Scaling Agent Systems)、`arXiv:2601.12307` (Strong Single Agent Baseline)、`arXiv:2607.09600` (Agora)、`arXiv:2609.04217` (Equal Inference Cost)、`2026.emnlp-main.2031` (Collaboration Tax)、`2025.emnlp-main.584` (AnyMAC)、`2025.findings-acl.606` (Voting or Consensus)、`arXiv:2503.13657` (MAST)、`arXiv:2511.03690` (OpenHands SDK)、`arXiv:2407.01489` (Agentless)、`arXiv:2406.12045` (τ-bench) | **均检索核实存在，标题与核心议题匹配** | 报告均正确标注"未在本机复现作者数据"，未做不当外推 |
| 开源框架许可证（12 项） | `microsoft/autogen`（代码 MIT，文档 CC BY 4.0）、`ag2ai/ag2`（Apache-2.0）、`microsoft/agent-framework`（MIT）、`langchain-ai/langgraph`（MIT）、`crewAIInc/crewAI`（MIT）、`FoundationAgents/MetaGPT`（MIT）、`camel-ai/camel`（Apache-2.0）、`OpenHands/software-agent-sdk`（MIT）、`lm-sys/RouteLLM`（Apache-2.0）、`metauto-ai/GPTSwarm`（MIT）、`sierra-research/tau-bench`（MIT） | **主要许可证标注均核实正确** | 零第三方框架安装、零源码复制；仅依赖 Python 标准库与 Node 内置模块 |

> **说明**：各框架的固定 Git commit 日期/哈希（如 `83909851`、`cc50c26a` 等）因未在隔离环境逐一克隆上游仓库核验，此处标记为“未独立拉取核验（`not measured`）”。

### 1.2 核心算法实现分类、复杂度与适用边界

| 能力模块 | 源码位置 | 真实实现级别 | 复杂度 | 适用条件与已知缺陷 |
| --- | --- | --- | --- | --- |
| 任务分配与最小团队 | [planner.py](../planner.py) (`solve`, `candidates`) | **简化实现**（完整指派枚举，不含技能博弈效用分摊） | `O(∏|offers(s)|)`，上限 50,000 映射、6 节点、12 步 | 仅适用 `mode == "synthetic"`；无跨任务额度预约；与 `advise()` 拓扑割裂（CE-08） |
| 额度约束与中断恢复 | [planner.py](../planner.py) (`timeline`)、[resume.py](../resume.py) (`propose`, `reassess`) | **简化实现**（单维整数池，无多池/重置窗口） | `O(V + E)` | `resume.propose()` 在同一节点重复执行后触发额度耗尽时冻结**错误额度池**（CE-03 / D-01）；截止期下溢抛 `BOUNDS`（CE-04 / D-12）；`reassess()` 允许额度耗尽自交接及 `"tbd"` 占位符（CE-05 / D-05） |
| DAG 调度 | [planner.py](../planner.py) (`timeline`) | **启发式规则**（静态向上关键路径优先级列表调度，无 HEFT 平均代价与插空） | `O(V² + VE)` | **不保证全局最优**。资源冲突或节点 `until` 紧约束下会误判 `EXPIRED_AT_FINISH`（CE-01）或错失合法工期（CE-02 / D-06） |
| 上下文选择 | [planner.py](../planner.py) (`packed`)、[baseline/relay.py](../baseline/relay.py) (`render`, `preview`) | **完整算法**（≤10 张可选卡子集穷举 0/1 背包，按精确 UTF-8 序列化字节计） | `O(2^k)`，`k ≤ 10` | 必选 `goal`/`limits` 验证齐全；但 `PUBLIC` 任务允许注入 `INTERNAL` 卡，且 `preview()` 摘要忽略 `blind_safe`（CE-07 / D-03） |
| 中断接续状态机 | [baseline/relay.py](../baseline/relay.py) (`Trial`) | **简化实现**（单机 SQLite 模拟账本） | 单事务串行 | 无跨进程/真实 Provider 原子锁；`revoke` 无法用于未认领任务，且 `fixture-human` 无法撤销运行中任务（CE-06 / D-02）；参数缺失直接抛 `KeyError`（CE-15 / D-12） |
| 独立复算 / 差异比对 | [compare.py](../compare.py)、[audit_lab.py](../audit_lab.py) | **启发式规则 / 演示脚本** | `O(C)` / `O(R)` | `compare.py` 仅校验非空标识符与整数字典相等，存在假一致风险（CE-11 / D-09）；`audit_lab.py` 未检同键异值冲突（CE-14 / D-13） |

### 1.3 研究结论边界与内部一致性核查

- **值得肯定的克制**：明确区分合成数据与真实任务，明确不将抽象刻度折算为分钟/token/费用，未宣称已测得真实召回率或跨厂商表现，明确反对群聊、全量历史注入、多数票验真和自动付费回退。
- **发现的 4 处越界或内部矛盾**：
  1. **Python 版本兼容声明冲突**：[Agent-System-Architecture.md](../Agent-System-Architecture.md) L5 与 [Algorithm-Catalog.md](../Algorithm-Catalog.md) L36 宣称支持 Python `3.9+` / `3.9.6`，与 [README.md](../README.md) L3（`3.11+`）矛盾；实际在 macOS 系统 Python `3.9.6` 下 `manifest_check.py:35` 直接报 `AttributeError`（D-11）。
  2. **脱敏声明与实际残留矛盾**：[README.md](../README.md) L21 声称已删去私有输入版本、项目链接与特定业务锚点，但 `baseline/cases.json` / `task.json` 仍保留 4 组项目哈希，文档中仍保留 `Agent-System-20261227`、`AI-Environment-Assets` 及 `环境信息披露论文`（D-14）。
  3. **回归数量口径陈旧**：[Agent-System-Research.md](../Agent-System-Research.md) L45 仍记录“26 + 22 + 6 共 54 项”，未同步 `365b6fb` 新增后的 67 项（41 + 26）（D-14）。
  4. **站点检查覆盖范围与汇总表述存在落差**：`field.json` 记录 `routes: 20` 与 `criteria_agreed: 2/2`，但 [site_check.py](../site_check.py) L29-L56 仅检查 `/en/projects/` 单页的 `img`/`alt`/`src`/`links`，其余 19 条路由仅校验 sitemap 与 canonical（CE-12 / D-08）。

---

## 二、独立工程验证

### 2.1 全量测试复跑与逐字节复现

| 验证项 | 运行环境 | 实测结果 | 备注 |
| --- | --- | --- | --- |
| 根测试套件（41 项） | Python 3.12.16（`-I -B`） | **41/41 PASS** | 耗时 0.339s |
| `baseline/test_relay.py`（26 项） | Python 3.12.16（`-I -B`） | **26/26 PASS** | 耗时 0.094s |
| **合计（67 项）** | Python 3.12.16 | **67/67 PASS** | 与 PR #56 说明一致 |
| 根测试套件（41 项） | macOS 系统 Python 3.9.6 | **40/41 PASS, 1 ERROR** | `test_manifest` 报错：`AttributeError: module 'hashlib' has no attribute 'file_digest'`（`manifest_check.py:35`） |
| `baseline/test_relay.py`（26 项） | macOS 系统 Python 3.9.6 | **26/26 PASS** | 耗时 0.274s |
| `example.json` 复现 | Python 3.9.6 & 3.12.16 | **BYTE_IDENTICAL** | `cmp -l` 零字节差异 |
| `results.json` 复现 | Python 3.9.6 & 3.12.16 | **BYTE_IDENTICAL** | `cmp -l` 零字节差异 |
| `audit-results.json` 复现 | Python 3.9.6 & 3.12.16 | **BYTE_IDENTICAL** | `cmp -l` 零字节差异 |
| `baseline/relay.py` SHA-256 | `shasum -a 256` | **匹配** | `7fb25e78a399fb3450f4e8f0ad2a0f7388468678b69c36991ac9f814f8cb0600` |

### 2.2 脱离 Libravion 独立运行验证

将 `research/agent-system/` 完整复制到仓库外独立临时目录（Python 3.12.16，`-I -B`）：

- `planner.py example.json --policy minimum` / `--policy fastest`：通过（exit 0）。
- `planner.py brief.json --brief` / `--packet produce` / `--definition`：通过（exit 0）。
- `bridge.py proposal.local.json`：通过（exit 0）。
- `resume.py brief.json receipt.json`：按预期拒绝模板（exit 2）。
- **外部依赖边界**：仅纯 Python CLI 可完全脱离 Libravion 独立运行；`verify_source.py` 与 `validate_proposal.mjs` 必须依赖外部检出的 PR #55 源码快照，后者还额外依赖支持 `--experimental-strip-types` 的 Node.js。

### 2.3 新增主动反例验证（15 项）

通过 [test_audit_counterexamples.py](test_audit_counterexamples.py) 覆盖现有 67 项测试未触及的边界（全部在 `365b6fb` 上确定性复现）：

| 反例 | 审计维度 | 核心发现 | 对应缺陷 |
| --- | --- | --- | --- |
| CE-01 | DAG 调度 | 静态优先级导致 `s2` 阻塞 `s1`，`until=5` 被误判 `EXPIRED_AT_FINISH`（存在 `[0,4]` 可行解） | D-06 |
| CE-02 | DAG 调度 | 静态优先级使 R2 冲突例完工 12（期限 10 误判 `DEADLINE`），实际存在完工 10 调度 | D-06 |
| CE-03 | 额度约束 / 中断接续 | 同一节点第 3 次运行耗尽额度时，`producers[-1]` 指向错误节点，冻结健康池 `b` 并将新尝试派往已耗尽池 `a` | D-01 |
| CE-04 | 边界处理 | `elapsed + transfer >= deadline` 抛 `Blocked("BOUNDS")` 而非 `DEADLINE` | D-12 |
| CE-05 | 停止未知 / 重复派发 | `resume.reassess()` 允许额度耗尽 `owner == recipient` 自交接、接受 `"tbd"` 停止凭据，且无重放防护 | D-05 |
| CE-06 | 权限撤销 / 所有权 | `Trial` 拒绝撤销 `ready` 任务，且拒绝 `fixture-human` 撤销运行中任务（均报 `FENCED`） | D-02 |
| CE-07 | 上下文污染 | `PUBLIC` 任务接受 `INTERNAL` 卡；`preview()` 摘要忽略 `blind_safe` 翻转 | D-03 |
| CE-08 | 架构一致性 | `planner.solve()` 对 `bridge.proposal()` 推荐的兄弟盲审 DAG 报 `REVIEW_COVERAGE` | D-07 |
| CE-09 | Libravion 契约 / 盲审 | `bridge.inspect()` 对备用同源（`fallback==peer.agent`）、不支持端（`cursor`/`grok-build`）、空标题/非法链接及共同上游 Agent 均返回空告警 `[]` | D-04 |
| CE-10 | 输入验证 / 安全 | `advise()` / `proposal()` 放行 ANSI 控制字符 `\x1b[31m` 与 `sk-...` 凭据模式 | D-10 |
| CE-11 | 对比可靠性 | `compare.py` 接受非 SHA `source_digest="fake"`、同厂商双会话（`codex-1`/`codex-2`）并对同计数不同缺陷判 `agree` | D-09 |
| CE-12 | 现场验证 | `site_check.py` 漏报 `/zh/projects/` 坏图/空 alt/断链；对二进制文件 `#frag` 抛 `UnicodeDecodeError` | D-08 |
| CE-13 | 兼容性 / 输入边界 | Python 3.9.6 缺 `hashlib.file_digest`；Python 3.12+ 下裸 `--mount` 前缀行静默判 `unavailable` | D-11, D-12 |
| CE-14 | 统计口径 | `audit_lab.py` 对 `[("A","passed",3), ("A","passed",4)]` 静默输出 `(2, 7)`，未报同键冲突 | D-13 |
| CE-15 | 异常处理 | `Trial.submit("claim", ...)` 缺字段直接抛未捕获 `KeyError` 而非 `Blocked` | D-12 |

---

## 三、真实项目验证审计

严格区分执行性质与独立可验证性（无法取得的私有原始材料一律标记为**不可独立验证**，不补造证据）：

| 项目 / 场景 | 验证性质归类 | 跨厂商协作 | 本轮独立可验证性 | 夸大/失真风险核查 |
| --- | --- | --- | --- | --- |
| **Brant Studio 双语静态站** | 真实本地构建 + **同厂商双原生会话**（Codex）+ 事后结构化回放 | **否** | **不可独立验证**（私有构建目录与会话日志不在公开仓库） | 未夸大费用/召回率（`tokens`/`billing`/`false_negative_rate` 均为 `null`）；但 `site_check.py` 只验单页却呈现 `routes=20` 与 `criteria_agreed=2/2`，存在局部指标被误读风险（D-08） |
| **环境信息披露研究** | 私有清单字节核对 + 历史审阅回放 | **否** | **不可独立验证**（40 份私有文件与清单不在公开仓库） | 明确写明 `39/40` 可核、1 项不可用、无新增数学结论，未夸大效果 |
| **Venture Engine 线索盘点** | 单人读固定公开 Markdown 索引 + 历史矩阵节选回放 | **否** | **部分可验证**：本轮已用 `lead_inventory.py` 在 `264eb751:notes/ai-side-hustle-threads-summary.md` 上复现 `{"post_links": 10, "distinct_posts": 10, "short_link_lines": 9, "adjacent_lines": 9, "quote_lines": [54, 102], "followup_lines": [82]}`；历史机会矩阵节选**不可独立验证** | 未见目标买方付款证据即停止扩队，结论克制 |
| **额度耗尽 / 丢回执 / 恢复** | **合成模拟** | **否** | 完全可复现（`results.json` 逐字节一致） | 文档已明示 `quota_outage: "simulation only"`，无真实额度消耗测量（`not measured`） |

**小结**：三个真实案例中**跨厂商协作证据为 0**，真实 token/费用/错误发现率均为 `not measured`；报告本身未虚构协作收益或错误发现率，但“真实项目验证”目前主要停留在**单次同厂商提示交接、离线字节清单核对与公开索引盘点**。

---

## 四、Libravion 集成兼容性审计（对标 PR #55 Build 322 `06816583`）

### 4.1 固定源码与校验兼容性

对 PR #55 Build 320（`809119f5`）与最新 Build 322（`06816583`）执行实测核对（Build 320 → 322 在工作流相关目录修改了 10 个文件，+466 / −25 行，包括新增 `workflow_barrier.rs`、`Command::Isolate`、`NodeRun.isolated`）：

- `verify_source.py` 对 **Build 320**：9/9 blob 匹配。
- `verify_source.py` 对 **Build 322**：**失败**（`Snapshot mismatch: src-tauri/src/workflow/dispatch.rs`）。
- `validate_proposal.mjs`（Node v24.24.0）对 **Build 320 与 Build 322**：双路与单路草稿均被 `issue()` 接受，6 个非法变体均被拒绝。
- **直接探测 Build 322 `apps/desktop/src/workflow/model.ts` `issue()`**：
  - `fallback_same_as_peer`（备用 Agent 与盲审同伴相同）：返回 `""`（**未拦截**）。
  - `common_upstream_agent`（共同上游 Agent 喂给盲审双方）：返回 `""`（**未拦截**）。
  - `cursor_and_grok_assigned`：返回 `""`（前端未拦截，由 Rust `engine.rs` / `routing.rs` 拦阻）。
  - `empty_title_bad_links`：返回 `"节点 2 · 请填写标题，最多 80 字。"`（前端会拦截）。

### 4.2 关键语义与四大污染通道核验

1. **普通接续 / 独立复算 / 盲审 / 结果汇合**：PR #55 Build 322 已通过 `Spec.role`、`Spec.blind_peer`、`routing.rs:55-120` 与 `dispatch.rs:62-88` 正确区分普通接续与配对复算（配对移除任务 ID、校验同输入、强制全新会话、要求消费者同时依赖两侧）。
2. **共同输入污染（高风险缺口）**：`dispatch.rs:62-66` 仍会将共同直属父节点的结果/证据注入两侧消息；若 `freeze` 或共同上游 `Agent` 节点写入结论/线索，则“输入相等”反而会导致**双侧同受污染**（CE-09）。
3. **会话历史污染**：Build 322 在 `dispatch.rs:103-114` 与 `workflow_access.rs:133-135` 校验全新会话（Codex `thread IS NULL` 且无历史 turn；ACP `turns.is_empty()`），可隔离本地会话历史，但**无法隔离云端账号记忆**。
4. **共享文件与外部工具污染（高风险缺口）**：当前契约未提供只读沙箱/独立 worktree 绑定，双方 Agent 运行时若共享工作目录或搜索工具视野，仍可间接读取对方写入或共享状态。
5. **中断隔离与 Build 322 新契约缺失**：Build 322 已引入 `workflow_barrier.rs`（双账本预登记 `PREPARING` → `Pending`）、`Command::Isolate` / `NodeRun.isolated`、`workflow_interlock` 全局紧急暂停以及 `workflow_v14.sql` 中的 `workflow_relay` / `workflow_relay_history` 表；PR #56 的 `bridge.py`、`resume.py` 与 `Libravion-Integration.md` **均未覆盖这些新契约**（D-14）。

### 4.3 重复建设与架构合理性

- **明确禁止重复建设**：`baseline/relay.py`（SQLite 状态机）与 `planner.py:advise()` 的流程编排能力与 PR #55 `apps/desktop/src-tauri/src/workflow/` 直接重叠。**严禁**将 `baseline/relay.py` 作为第二套持久化状态机或执行引擎接入产品。
- **架构定位合理**：将 Agent System 限定为**纯无状态、只读、可忽略的决策建议层**（输出 `Proposal`、风险提示、最小/最快方案对照与缺失证据）是合理的，但须先消除内部 `solve()` 与 `advise()` 的拓扑割裂（D-07）。

### 4.4 最小接入接口与未满足前置条件

**建议最小纯函数接口**：
```text
advise(definition, revision, project_capabilities, remaining_budget_range, intent, source_manifest_digest)
  -> { proposal_draft, warnings[], alternatives[], missing_evidence[], binding_digest }
```
- 仅由宿主传入脱敏结构，不读库、不持锁、不发请求、不产回执；
- 修订、会话、模型、来源摘要或权限变化时必须丢弃建议；
- 复用 PR #55 既有 `save(prior)` / `preview` / `dispatch` / `isolate` / `workflow_interlock`。

**尚未满足的 5 项前置条件**：
1. 修复本报告 P1 缺陷（D-01～D-05），并补齐 Build 322 的 `verify_source.py` 校验集与 `safe_text` 预检（D-10、D-14）。
2. 统一 `planner.solve()` 与 `advise()`/`bridge.proposal()` 对兄弟盲审拓扑的支持（D-07）。
3. 宿主侧对共同上游 Agent 节点增加告警/阻断，并对 `auditor.fallback == blindPeer.agent` 增加硬校验（D-04）。
4. 完成双真实原生客户端的只读跨厂商交接、取消、重启与真实额度观测验证（当前均为 `not measured`）。
5. 为盲审节点建立可验证的文件系统/工作目录与外部工具只读隔离策略。

---

## 五、安全与工程质量审计

- **敏感信息与隐私扫描**（全量 34 文件）：
  - 私人绝对路径（`/Users/`、`/home/`、`C:\` 等）：**0 处**。
  - API Key / Token / 私钥 / 凭据：**0 处**。
  - 真实付费模型调用 / 正式数据库访问 / 安全门禁放宽：**0 处**。
  - 残余内部/历史项目锚点：`baseline/cases.json` 与 `baseline/task.json` 含 4 组项目哈希；`Agent-System-Architecture.md:27` 含 `Agent-System-20261227`；`Libravion-Integration.md:54` 含 `AI-Environment-Assets`；`Workflow-Patterns.md:18` 含 `环境信息披露论文`（均已列入 D-14）。
- **权限边界**：严格保持 `dispatch=false`、只读建议、未指派、零轮次预算；无网络请求、无子进程执行、无文件写入产品目录。
- **依赖安全**：纯 Python 标准库 + Node 内置模块，零第三方供应链风险。
- **输入验证与异常处理**：存在 `safe_text` 缺失（D-10）、`KeyError` 泄漏（D-12）、二进制 `#frag` 崩溃（D-08）及 Python 3.9 兼容断层（D-11），详见缺陷清单。

---

## 六、缺陷清单、严重程度与修复建议

| ID | 严重程度 | 领域 | 标题与精确位置 | 反例 | 修复建议 |
| --- | --- | --- | --- | --- | --- |
| D-01 | **P1-High** | 额度/中断恢复 | `resume.propose()` 重复执行者触发额度耗尽时冻结错误池（`resume.py:30`, `baseline/relay.py:224-225`） | CE-03 | 在 `Trial` 中显式记录 `last_owner`，`resume.propose()` 读取失败尝试的真实 `last_owner` 而非 `producers[-1]` |
| D-02 | **P1-High** | 权限撤销/所有权 | `Trial` 拒绝撤销 `ready` 任务，且拒绝 Human 撤销运行中任务（`baseline/relay.py:242-249`） | CE-06 | 允许权威角色（`fixture-human`）绕过 worker fence 从任意未终态执行 `revoke`/`cancel` |
| D-03 | **P1-High** | 上下文隔离 | `PUBLIC` 任务接纳 `INTERNAL` 卡；`preview()` 忽略 `blind_safe`（`baseline/relay.py:114-129`, `planner.py:92-104`） | CE-07 | 当 `task["data"]=="PUBLIC"` 时强制 `card["class"]=="PUBLIC"`；将 `blind_safe` 纳入 `preview()` 摘要 |
| D-04 | **P1-High** | 契约/盲审隔离 | `bridge.py` 与 Build 322 `model.ts` 漏掉 `fallback==peer.agent` 与共同上游 Agent 污染（`bridge.py:22-50`, Build 322 `model.ts:86-102`） | CE-09 | 拒绝 `auditor.fallback` 与任何上游/同伴同源；标记共同上游 Agent 污染；补齐不支持端与链接/标题校验 |
| D-05 | **P1-High** | 中断建议/门禁 | `resume.reassess()` 允许额度耗尽自交接、`"tbd"` 占位符且无重放防护（`resume.py:72-97`） | CE-05 | `reason=="quota"` 时强制 `owner != recipient`；校验结构化停止凭据；声明/对接外部幂等账本 |
| D-06 | **P2-Medium** | DAG 调度 | 静态列表调度导致误判 `EXPIRED_AT_FINISH` 与非最优工期（`planner.py:114-152`） | CE-01, CE-02 | 明确标注启发式条件最优；为小图增加截止期感知排序或有限置换搜索 |
| D-07 | **P2-Medium** | 架构一致性 | `planner.solve()` 拒绝兄弟盲审 DAG（`planner.py:66-72`, `bridge.py:112-135`） | CE-08 | 扩展 `validate()` 与 `timeline()` 支持 `blindPeer` 兄弟拓扑 |
| D-08 | **P2-Medium** | 现场检查 | `site_check.py` 仅验 `/en/projects/` 且二进制 `#frag` 崩溃（`site_check.py:29-56`） | CE-12 | 遍历全部路由输出汇总与失败列表；仅对 HTML 文件解析 fragment |
| D-09 | **P2-Medium** | 对比完整性 | `compare.py` 接受假摘要、同厂商会话与同计数假一致（`compare.py:12-35`） | CE-11 | 强制 64 位 SHA-256 `source_digest`、增加厂商/域字段并比较规范化问题标识 |
| D-10 | **P2-Medium** | 输入安全 | `advise()`/`proposal()` 缺控制字符与凭据模式预检（`planner.py:189-203`） | CE-10 | 增加对齐 PR #55 `safe_text` 的输入过滤 |
| D-11 | **P2-Medium** | 兼容性 | Python 3.9+ 文档声明与 `hashlib.file_digest`（3.11+）冲突（`manifest_check.py:35`） | CE-13 | 改为分块流式 SHA-256 或统一要求 Python 3.11+ 并加版本检查 |
| D-12 | **P3-Low** | 异常处理/边界 | 截止期下溢抛 `BOUNDS`、裸挂载前缀静默失败、`KeyError` 未封装（`resume.py:24-27`, `manifest_check.py:25-33`, `baseline/relay.py:210-260`） | CE-04, CE-13, CE-15 | 分别返回 `DEADLINE`、`ValueError` 与 `Blocked` |
| D-13 | **P3-Low** | 统计口径 | `audit_lab.py` 未检同键异值冲突（`audit_lab.py:11-28`） | CE-14 | 增加 `COUNT(*) != COUNT(DISTINCT k)` 冲突检查 |
| D-14 | **P3-Low** | 文档/脱敏/版本 | 残余内部锚点/哈希、54 项测试旧口径、`verify_source.py` 失配 Build 322、缺失 `workflow_relay` v14 与 `Command::Isolate` 说明 | 静态审查 | 清理残留锚点、更新测试数至 67、增加 Build 322 pin 并同步 v14/隔离契约 |

---

## 七、最终判断与后续建议

1. **独立使用判断**：可作为**离线人工规划、任务接续卡与离线比对辅助工具**小范围试用，前提是固定使用 **Python 3.11+**、人工核验共同输入与真实停止证据，并在日常依赖其诊断前优先修复 **D-01、D-02、D-03、D-05、D-08、D-09**。
2. **Libravion 集成判断**：**HOLD（不建议当前直接合入产品源码）**。PR #55 Build 322 已具备更完整的宿主级事务锁、双账本中断恢复与全局紧急暂停能力；Agent System 若后续接入，必须以**纯无状态只读建议层**形式通过最小纯函数接口挂接，严禁引入双套执行状态机，并须先满足第 4.4 节所列 5 项前置条件。
3. **本轮未验证范围（`not measured`）**：真实跨厂商客户端互通、真实订阅额度耗尽与计费、云端账号记忆隔离、PR #55 Rust `cargo test` 本机重跑、以及上游 12 个开源仓库的具体历史 commit 哈希逐一克隆核验。
