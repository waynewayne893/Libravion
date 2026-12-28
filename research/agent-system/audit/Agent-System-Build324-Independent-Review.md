# Agent System 独立复验 · PR #56 × Build 324

**结论：CONDITIONAL_READY（人工、离线建议层）；HOLD（任何自动派发、准入决策、产品运行时接入）；Personal Stable 01 仍 BLOCKED。**

本轮不是对已有报告的形式签字；固定远端后从源码、实验、公开输入和最新版宿主重新核对。审计分支此前已存在，保留其 `4f778605f4aea42c3cb950f01cdbb2c644c8c72c` 提交及原报告，不重写历史。以下为独立追加复验，依据当前工作环境结果，不将先前 AGY/Astra 的陈述当作证据。仅写审计目录；未启动任何真实 Provider、登录、购买、付费模型、正式数据库、跨端传输或产品功能。

## 1. 固定范围与方法

| 对象 | 固定值 |
|---|---|
| [PR #56](https://github.com/waynewayne893/Libravion/pull/56) | `365b6fb7f9c2bf47ffad203d916f708c6f954ca2` · tree `573e5f531a9e8d7a1011e41af10425fede28c2f6` · Draft · 34 文件、+4419 行 |
| [PR #55](https://github.com/waynewayne893/Libravion/pull/55) | **Build 324** `94a5d2a004a9047d3b6890368471726ca23f6976` · Draft · 122 路径 |
| 共同集成基础 | `a96aa91b6ac25ba6c38860958d84385b6aa65582` |
| #56 原固定产品参照 | `809119f54be969c062ff0468ef1bc8d3052a5e39` (Build 320) |
| 已有审计分支 | `4f778605f4aea42c3cb950f01cdbb2c644c8c72c`，父提交精确为 #56，4 文件均为 audit/ 新增 |

Linux 沙箱，Python 3.12.16、Node 24.24.0。直接 Git 访问因证书链失败（没有禁用 TLS 验证），故使用授权 GitHub API 按固定 SHA 获取 #56 全部 34 个文件和 #55 相关源码，逐文件复算 Git blob SHA-1（标准 `blob <length>\0<bytes>`）与 SHA-256；非完整 Git 对象检出，不声称核验全部仓库或签名。独立临时复制研究目录验证不依赖产品代码。完整取样文件及摘要见 [source-manifest-build324.tsv](source-manifest-build324.tsv)。未访问原私有归档 ZIP 和现有正式资料。

远端回读：#56 对应 [CI 52206406974](https://github.com/waynewayne893/Libravion/actions/runs/52206406974) 两项 native job 已 success；#55 对应 [CI 52209052711](https://github.com/waynewayne893/Libravion/actions/runs/52209052711) 读取时两项运行中。CI 是远端状态，不是本审计的本机 macOS/Windows/真实 Provider 结果。

## 2. 研究源与算法正确性

### 2.1 来源与许可

核验关键一手来源与入口，不运行上游软件：

- [Smith 1980 Contract Net](https://www.reidgsmith.com/The_Contract_Net_Protocol_Dec-1980.pdf)：分布式协商任务与授予，而 `candidates` 是离线报价过滤，不实现公告/竞价、通信、激励、异步市场。
- [AAAI-10 Skill Games](https://ojs.aaai.org/index.php/AAAI/article/view/7620)：技能联盟结构优化；当前每步技能须由单个节点完整具备，不实现联盟游戏的价值、效用分摊或协商。
- [HEFT/CPOP 2002](https://disco.ethz.ch/courses/fs14/seminar/paper/Jochen/4.pdf)：HEFT 结合平均代价向上优先级与插空式最早结束的处理器选择；当前先固定指派再跑列表调度，不能称为 HEFT 实现，更不保证全局最优。
- [Blackboard 1986](https://onlinelibrary.wiley.com/doi/abs/10.1609/aimag.v7i2.537)、[Lost in the Middle](https://aclanthology.org/2024.tacl-1.9/)、[MemGPT](https://arxiv.org/abs/2310.08560)：支持选择上下文而非盲目灌历史；未支持当前人工效用分数、字节数与实际 token/答题质量等价。
- [RouteLLM v4](https://arxiv.org/abs/2406.18665)、[FrugalGPT](https://arxiv.org/abs/2305.05176)、[Agora](https://arxiv.org/abs/2607.09600)、[AnyMAC](https://aclanthology.org/2025.emnlp-main.584/)、[GPTSwarm](https://proceedings.mlr.press/v235/zhuge24a.html)、[Learning to Defer](https://proceedings.mlr.press/v119/mozannar20b.html)：源标题、方法与借鉴方向一致；未训练路由、校准模型能力、学习拓扑或推理级联。RouteLLM 部分基准报告成本下降超过一半，不能套用于订阅额度。
- [Scaling Agent Systems v3](https://arxiv.org/abs/2512.08296) 当前摘要为 260 配置、六类基准、不同架构及三类模型；能力饱和和工具协调成本成立于论文条件。研究文档的 +80.8%/-70.0% 应注明对应论文版本、表格、体系和任务，不把两个极值当一般期望；本轮未直接核对该两项数字在 v3 表中的位置。
- [MAST v3](https://arxiv.org/abs/2503.13657) 确认 7 框架、1600+ 轨迹、14 类失败；[τ-bench v1](https://arxiv.org/abs/2406.12045) 终态及 pass^k，零售 pass^8 <25% 是基准结果；[Agentless v2](https://arxiv.org/abs/2407.01489) SWE-bench Lite 96/300、32%。不得作为当前工具质量或费率。 [AI Agents That Matter](https://arxiv.org/abs/2407.01502)、[单 Agent 基线](https://arxiv.org/abs/2601.12307)、[等成本比较](https://arxiv.org/abs/2609.04217)、[Collaboration Tax](https://aclanthology.org/2026.emnlp-main.2031/) 均指向严格同预算、单人强基线与协调开销；0.769 vs 0.754 的比较非统计显著，非本产品实测。后者 32 任务、11 模型的范围明确。
- [AutoGen](https://arxiv.org/abs/2308.08155)、[CAMEL](https://arxiv.org/abs/2303.17760)、[MetaGPT](https://arxiv.org/abs/2308.00352)、[演化编排](https://papers.neurips.cc/paper_files/paper/2025/hash/f1320d2e2842169c6fc89dcbd80e94d0-Abstract-Conference.html)、[投票或共识](https://aclanthology.org/2025.findings-acl.606/)、[Du 等](https://proceedings.mlr.press/v235/du24e.html)、[OpenHands SDK](https://arxiv.org/abs/2511.03690) 原入口可查，未复算论文表格与模型成绩。AAMAS 2023 p494 PDF 与 IJCAI 1995 联盟论文未取得足够原文供本轮严格独立核验，保持待查。不是系统综述或学术实验复现。

18 个固定上游 README/源码入口可读取（每份取前 70 行核验路径和 blob 标识，非逐行复审）；17 个仓库 18 份根许可（含 AutoGen 两份）取得全文并复算 Git blob。清单见 evidence JSON/TSV。AutoGen 代码 MIT、文档 CC BY 4.0；Agent Framework、LangGraph、CrewAI、MetaGPT、OpenHands、OpenHands SDK、GPTSwarm、τ-bench、MCP Python SDK、OpenAI Agents SDK 为 MIT；AG2、CAMEL、RouteLLM、A2A、ACP、Google ADK 为 Apache-2.0。对应根许可不自动覆盖第三方子目录、数据、模型、服务、订阅或商标。#56 根目录与研究目录未见独立 LICENSE；公开可读并不等于已对外授权再分发，若要发布独立包先由权利人明确许可。代码审查发现 Python 标准库及本地模块、Node 内置 API；没有引入上述第三方运行框架，无直接新增第三方依赖。不代表解释器、OS、未来依赖零风险；未做全仓 SCA 或法律合规鉴定。

### 2.2 算法范围与反例

| 模块 | 对实际实现的判断 | 限制与修复 |
|---|---|---|
| `planner.validate/candidates/solve` | DAG Kahn 检环、每步技能/报价/准入/时限、共享离线池和整数约束；枚举映射后按人数、工作量、工期、字节与确定性排序 | N≤12、A≤6、映射积≤50000；穷举映射不是穷举调度。若每步最多 K=10 可选卡，每候选约 O(2^K ·(K+序列化字节))，再 O(映射数·N^3) 的保守列表调度上界；实际可能更低。规模上限不是任何输入的耗时承诺。|
| `timeline` | 非抢占、资源冲突按显式逻辑键、同一 owner 单任务、跨 owner edge 成本、到期检查 | A11 + CE01/02：固定排序把 4 格长任务先运行、1 格短任务需在第2格结束，返回 blocked；短任务先执行则总5格可行。必须区分“启发式未找到方案”与“已证无解”，小图用精确排列/分支限界；不对时变实际额度作线性外推。|
| `packed` | 必选 goal/limits、按指定白名单/版本/接收者/确认与标记过滤，可选卡穷举效用和整包字节 | A03/A05：来源标记无效仍有 proposal，若证据是必须项，应强制 pin 为 required，否则降级为待澄清；`blind_safe` 自报并非语义鉴定。相同效用偏少字节是明确规则，不是内容真值。公共任务的数据级别与卡片分类边界 CE07 需明确，当前离线并无实际泄露。|
| `baseline.Trial` | 单库 BEGIN IMMEDIATE、req 唯一、相同指纹回放、修订和所有人/attempt fence、显式目标冲突、unknown 不自动释放 | A01/A02：同库不同任务可重复使用模拟额度，同一任务分库可重复认领。不存在全局额度或跨设备锁；CE06 Human revoke 不足。仅实验账本，绝不部署成实际调度器。|
| `resume.propose/reassess` | 旧版单步 R1 对账、扣减时间/工作、限制额度；新版手工凭据、拒绝 unknown/revoke/取消，盲审不换人 | CE03 错冻配额池，CE05 占位/自交接/重放。A04 synthetic `failed` 仍可提案，与公开实际接续原因不一致；A08 反复调用产生同一建议（非派发）。仍要从宿主按原 request/attempt/账户/权限原子重验，不能根据手工布尔值释放。|
| `compare/audit_lab` | 数值字典的相等性、差异和缺项，保留 pending；合成 SQL 独立算法对特定故障 | A09/CE11 自报证明和相同计数不能证明同一证据或独立，来源摘要应绑定真实清单且附规范化问题 ID。CE14 同键异值不能作为去重，应阻塞；不要由两路相同错误得出正确。|
| `advise/bridge` | 规则：客观检查一人、明确独立复算两人，新任务未指派/零轮次/无委派；非对真实模型的选人算法 | A06/A07；不会理解语义、生成真实能力或测出效率。只作草稿；可见的已知答案、空字段、不支持端、链接与退路提示须更严谨。模拟尾部复核与配对兄弟拓扑（CE08）不同，勿以模拟成本证明盲审图最优。|

六组调度时间与工作量是人为构造的抽象量；四组并行更快，但其中两组增加工作；额外复核任务量不同。10 次注入中八错、SQL 找出八错只是该固定故障族，不是实际正确率、普适召回率或安全证明。共同遗漏最后一行仍可一致出错。未见文档声称真实费用或普适增益，但 `Agent-System-Research.md` 中 54 项计数是旧版本，当前 67；建议更新并标注实验设计约束。

## 3. 独立复现与测试证据

| 检验 | 结果 |
|---|---|
| 原始 discovery | 41/41，exit 0 |
| 原始 baseline | 26/26，exit 0 |
| 复制进非产品临时目录重新运行 | 41+26 全通过，三份输出仍相等 |
| `experiments.py --example`, `experiments.py`, `audit_lab.py` | 分别与 example.json、results.json、audit-results.json 字节一致，生成和 cmp 均 exit 0 |
| 已有审计反例 | 15/15 复现，exit 0（通过表示复现预期缺口，不表示缺陷修复） |
| 本轮新增 [反例及安全对照](test_build324_counterexamples.py) | 11/11，exit 0（含小图独立穷举、跨库与同池、可选证据、故障原因、重复建议、来源绑定及拒绝 unknown 对照） |
| Build 320 官方 pin 脚本 | 9/9 blob 一致 |
| Build 320 + Build 324 原前端函数 `issue` | 每版 3 份合成草稿接受；每版两个配对草稿各六类非法变体拒绝；324 另接受 8 次静态边界输入（4 类 × 两个配对草稿） |

执行日志、哈希、来源及环境在 [build324-evidence.log](build324-evidence.log) 、[build324-evidence.json](build324-evidence.json)；本轮未安装上游依赖、没有完整 #55 Rust 编译/测试或实机；不把纯前端 `issue` 通过当成完整后端 `Save/Start/preview/dispatch` 验收。

复现：在审计分支 `research/agent-system` 内运行 README 的 67 项命令及三个 cmp；另运行 `python3 -I -B audit/test_audit_counterexamples.py` 与 `python3 -I -B audit/test_build324_counterexamples.py`。固定 #55 `94a5d2a004a9047d3b6890368471726ca23f6976` 的源码目录作为参数，Node 24+ 运行 `node audit/validate_build324.mjs SNAPSHOT_DIR audit/build324-drafts/paired-serial.json audit/build324-drafts/paired-parallel.json audit/build324-drafts/single.json`。脚本先校验三个 blob 再导入纯校验函数。草稿来自公开 `brief.json` 的 serial/parallel/objective 三种变体，不是三个真实项目的原件。

## 4. 三个真实项目：不越过证据边界

| 项目 | 原报告性质 | 本轮独立核验 | 可支持结论与缺口 |
|---|---|---|---|
| Brant Studio | 自报真实原生 Codex 两路独立会话、共享文件系统，同厂商；结构化计划回放 | 核对 field.json、README、site_check 源码和合成反例。未取得私有构建输入、原始产物、两会话完整回执 | 自报 20 路由、2/2 判据一致；路由与 canonical 全局，图片与 anchor 仅英文项目页；不是全站图片/视觉验收。无真实假阴性样本，不支持跨厂商、收益或独立隔离证明。|
| 环境信息披露 | 自报 39/40 当次文件核验，历史复核回放；一人 | 无私有清单、40 文件和引用原件；可核对工具能力与合成测试 | 39 matched、1 unavailable、0 mismatch 不等于 40/40；两处已知错误被重现，非新增发现，无数学结论。不能验证实际字节/引用或协作收益。|
| Venture Engine | 一人读取固定公开文档，历史摘录回放 | 重新取得 [固定公开索引](https://github.com/waynewayne893/Libravion/blob/264eb751261572f1065780100e576ccc5cc116b0/notes/ai-side-hustle-threads-summary.md) 并独立计数：10 distinct_posts、9 adjacent_lines、quote_lines 54/102、followup_lines 82，与现场记录相符 | 不是实际付款或产品需求实验。短链未展开，目标买家付款证据没有，不能断言买家不存在。没有私有完整研究目录。|

额度耗尽、丢回执、恢复与故障注入均为合成演练；真实 token/费用/额度、净 Human 工时、质量的配对基线均缺失。field.json 明确 null、acceptance pending。不要公布节约百分比、发现率或跨厂商成功率。建议先用原生单 Agent 同工具同预算作基线，盲评同一快照；重复任务统计带缺失和失败样本，不为验证而真实付费。归档恢复是从先前记录重建，只有部分旧文件散列一致，不是原始工程包整体恢复证明。

## 5. 与 #55 Build 324 的集成判定

关键文件均来自最新固定提交：

- [UI model.ts](https://github.com/kody1126/Libravion/blob/94a5d2a004a9047d3b6890368471726ca23f6976/apps/desktop/src/workflow/model.ts) 与 320 **逐字节相同**；[contract.ts](https://github.com/kody1126/Libravion/blob/94a5d2a004a9047d3b6890368471726ca23f6976/apps/desktop/src/workflow/contract.ts) 增加 isolated 与 isolate，不改变 Definition；Rust routing/validation/planner 同 320，dispatch/model 改变。`Save` 仍经过宿主校验，`maxAgentTurns=0` 不是可执行产品图。
- [routing.rs](https://github.com/kody1126/Libravion/blob/94a5d2a004a9047d3b6890368471726ca23f6976/apps/desktop/src-tauri/src/workflow/routing.rs) 拒绝同 Provider 复核并查实际 attempt history，要求 blindPeer 相同 goal/acceptance/context/links/有序前驱、双结果共同传给消费者。UI/bridge 的 `fallback` 不拒绝同伴 provider，**不是已证明可绕过宿主**：实际 assign 调 independent，宿主预检还会重核。静态前端会接受重复依赖（Rust validation 拒绝），会接受 Cursor/Grok 标签却只有四家宿主路由候选，需诚实显示未接入。零轮次草稿通过不授权执行。
- [dispatch.rs](https://github.com/kody1126/Libravion/blob/94a5d2a004a9047d3b6890368471726ca23f6976/apps/desktop/src-tauri/src/workflow/dispatch.rs#L43-L94)：普通审阅显式传父结果，独立配对省略 peer ID/角色/顺序、双方同前驱；新会话检查。共用前驱会传其结果，既有答案被写入共同 raw input、上下文、同一工作树文件、搜索/插件/账户记忆，均可污染，A06 与 TypeScript 验证已实测共同答案输入可通过。区分产品的“应用级独立复算约束”和真正盲审；双方有效输入清单、隔离目录与工具权限、协作前后快照须另验。
- [dispatch reserve](https://github.com/kody1126/Libravion/blob/94a5d2a004a9047d3b6890368471726ca23f6976/apps/desktop/src-tauri/src/workflow/dispatch.rs#L180-L270) 事务、单次预览、请求/session 绑定、interlock、轮次和 attempt ledger；[workflow_barrier.rs](https://github.com/kody1126/Libravion/blob/94a5d2a004a9047d3b6890368471726ca23f6976/apps/desktop/src-tauri/src/native_preview/workflow_barrier.rs) 针对 ACP armed/未决持久化；不能将 isolate 解析为退出或重新派发。读取源码没有看到研究原型的模拟账本直接进入产品。
- **Build 324 新增** [TASK-RELAY.md](https://github.com/kody1126/Libravion/blob/94a5d2a004a9047d3b6890368471726ca23f6976/docs/delivery/TASK-RELAY.md) 与 [relay/protocol.rs](https://github.com/kody1126/Libravion/blob/94a5d2a004a9047d3b6890368471726ca23f6976/apps/desktop/src-tauri/src/workflow/relay/protocol.rs)、[relay/storage.rs](https://github.com/kody1126/Libravion/blob/94a5d2a004a9047d3b6890368471726ca23f6976/apps/desktop/src-tauri/src/workflow/relay/storage.rs)、[queue.rs](https://github.com/kody1126/Libravion/blob/94a5d2a004a9047d3b6890368471726ca23f6976/apps/desktop/src-tauri/src/workflow/queue.rs)：项目绑定、Issue、前版本摘要、逐版接收、事件回放、收回、三次尝试及截止时间；本机事务与全局 interlock。队列只观察，不调度。卡片不联网、不自动领单、不认证身份。端侧分歧和跨端唯一认领须靠原 Issue 人工核对。过去参与者可补读历史，改派接收者能看到完整历史，先核对新接收者有权看整个包；不要把私有结论放入共享包。
- **新增建议（静态，尚未执行 Rust 实测）**：`protocol.rs:299-319` 的 `Deliver` 接受非空 stopped/effects 文本和同库证据地址即清 `uncertain` 进入 delivered；`RelayForms.tsx:83-84,102-107` 有人工核对勾选，但不能证明远端进程停止，显式写“仍未知”的非空字段结构上也可能通过。其手工记录本就不授权主机，因此不认定真实进程泄露或执行旁路；建议补结构化停止核对与实际证据类型，明确“未知”禁止退回/再派，在本机临时库增加定向回归。身份、Comment URL 所属、跨设备锁仍不可由摘要证明。不要把卡片 delivered 转换成运行时可重派依据。

**唯一建议接口**：研究层接收已审阅的版本化目标/判据/允许源摘要、Host 提供的只读可用性/能力快照、资源与预算观察（未知保持未知）；输出 `Proposal {definition,reasons}`、可选成本估计标签、未决风险/所需确认、inputDigest、contractVersion。无令牌、真实账户 ID、执行/写 DB/提交/停止接口。`Task Relay` Skill 保留 Markdown 人工提示（独立使用）；Build 324 的 `libravion.task.v1` 继续由产品拥有、允许手工生成预填 Topic，绝不在研究包新增另一份权威领取、卡片状态、执行账本、任务队列或派发器；`resume` 仅建议核查，不映射 release 状态。宿主原有确认、额度、权限、进程和唯一请求门禁完整保留。时间窗口用实测经授权快照，分清异构度量单位，不合计凭证或按需自报余额。

## 6. 风险与优先修复

此前 [defects.json](defects.json) 14 项为前一独立审计的分类。其 15 项反例在本轮复跑通过，但“高危”是未来作为自动层的严重性，不是当前无发送原型的可利用漏洞。补充条目与合并口径见 [build324-defects.json](build324-defects.json)。不重复计算同一缺陷：

1. **P1（接入前）**：额度池/失败所有者/重复尝试（D01+A01/A02）、Human revoke 与实际授权（D02）、必选来源和分类/盲审输入（D03/D04+A03/A06）、真实对账与 no replay（D05+A04/A08）；直接用宿主接口替代模拟账本，避免为实验状态机造生产能力。
2. **P2（人工工具稳健）**：明确启发式结果、兄弟图模型（D06/07+A11）、核验范围和异常（D08）、问题标识与证据真值（D09/13+A09）、strict draft/text validation 及未接入服务提示（D10+A07）、Build324 人工卡的停止依据提示（新增 L04）；必要小图精确解即可，不引入大框架。
3. **P3（维护）**：Python 3.11+ 与旧模块注明原版本兼容范围，输入错误不冒未捕获 traceback，统一测试计数及最新契约 pin。公开 34 文件模式扫描无匹配常见私人绝对路径、API token、私钥、邮箱；仍见 `baseline/cases.json`、`baseline/task.json` 四组真实形式版本哈希和文档项目名称/私有研究锚点。未证明其属于公开内容，公开发布前替换为合成 ID 或获许可，非已证实凭据泄露。任何任意文本仍可能夹带机密/提示注入；以许可输入、预览、最小披露、源绑定和宿主隔离为准，不仅用正则。未做全量密钥扫描平台、依赖 CVE 扫描或完整安全审计。

**最终决定**：不阻塞 Kody 当前 Stable 01 工程开发。用户可继续把 Agent System 当离线、人工确认的 Task Relay/规划 Skill 使用，禁止把“建议”当授权、自动选厂商付费或真实接续。优先等待两个真实 Provider/真实额度来源及合法停止与先前 #55 独立安全验收，再以零轮次草稿接口试点一个只读任务；先修上述 P1，再尝试受控接入，真实双厂商、用量、Mac/Windows 原生验证仍未达成。独立研究保留，不合并、不发布。无需扩大产品 Stage 或再建设完整 Agent 平台。
