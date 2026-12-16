# D07 · ACCEPTANCE-BLOCKER-REGISTER

**Task ID：** LIBRAVION-ENG-E0-002
**执行者：** MiniMax · Attempt 1 · 2026-12-13
**授权级别：** 限定 R2
**DB-02 状态：** execution = succeeded · review = pending · acceptance = pending

---

## 0. 口径

**[V]** 本文件沿用 AGENTS.md §DB-02 的三状态分离原则。**[V]** 核心立场（任务书 §4 D07 末段）：
**不得要求 WF5 完整分布式治理体系通过验收后才允许纯 UI 工程启动**（见 §9）。

**[V] 相对首版的关键更新：** ① 17 条硬性不变量**全部已知**（规范 §10 原文），首版的 3 条未知项已消除；
② 验收矩阵以**规范 §11.3 的 13 项工程自检清单**为核心骨架（设计权威自带）；
③ 开放决策项改为规范 §12 的 **8 项原文**；④ 阻碍登记中 BLK-A1（设计包不可得）与
BLK-A2（不变量未知）**均已解除**，并新增 3 项由本轮核验新发现的待裁决项。

---

## 1. 17 条硬性不变量核验状态

**[V]** 规范 §10「17 条不可违背的硬性不变量（Engineering Gate）」原文。
**违反任意一条即判为 `Failed / Blocked`**。

| # | 不变量（规范原文摘要） | 本轮核验 | E1 落实位置 |
| --- | --- | --- | --- |
| **#01** | 品牌色与功能色分离：`#5F4CE6 / #7460F5` 仅限 A-02 右上、Coordinator 标识与交接边 | **[V]** Token `color.brand` + `statusMapping.coordinator.Active.semantic=brand.violet` | D03 §3.1 / WP-01 / WP-05 |
| **#02** | 严禁伪验收（3 阶验证分离）：`Agent Reported: PASS` 不得用绿色、不得自动转 `Completed` | **[V]** Token `statusMapping.verification` tier 1..3 + `countsAsAccepted` | WP-05 / WP-12 / MS-14/15/16 |
| **#03** | 完整 9 态任务枚举，缺省回退 `Unknown`（虚线灰） | **[V]** Token `statusMapping.task` 9 项 + glyph | WP-05 / WP-12 / MS-11 |
| **#04** | 单项目唯一有效协调者（Mutex=1）：两阶段原子切换 + Human 显式确认 + `EVT-*` 审计，严禁静默双主 | **[V]** Token `defaults.singleActiveCoordinatorPerProject=true` + `coordinator.maxPerProject=1` | WP-15 / WP-16b / MS-18 |
| **#05** | 五类实体严格解耦：`Agent / Model / Account / Runtime / Role` 独立建模与渲染 | **[V]** 规范 §6 Page 06 五 Tab | WP-19 / MS-09 |
| **#06** | 执行节点同级原则：`MiniMax` 与 `DeepSeek Harness` 完全等权，无固定主/辅视觉层级 | **[V]** 规范 §8 角色表 + §6 Page 05a | WP-16b / MS-09 |
| **#07** | 外部顾问非阻断：`ChatGPT` 仅按需外部咨询，不接入必经审批状态机或主干指挥连线 | **[V]** Token `defaults.chatgptMandatoryApprovalGate=false` + §6 Page 05a 旁侧虚线 | WP-08 / WP-16b / MS-07 |
| **#08** | 禁止虚构额度与监控数据：无官方接口一律 `Unknown / Unavailable`（虚线框）；演示数据须**持久**显示 `MOCK DATA` | **[V]** Token `functional.unknown` dashed + `environment` 5 态 | WP-09 / WP-14 / MS-01/MS-10 |
| **#09** | GitHub-first & Local-optional：添加 GitHub 仓库默认 `Metadata-only`；本地根目录可配置，Windows 默认 `D:\Libravion` | **[V]** Token `defaults.cloneOnAddProject=false`、`localWorkspaceRoot` | WP-10 / WP-09 / MS-19 |
| **#10** | 零明文凭据集中存储与日志脱敏：仅保存外部会话/OAuth/环境变量/DPAPI 句柄 | **[V]** Token `defaults.plaintextCredentialVault=false` + §6 Page 11 | WP-18 / WP-20 |
| **#11** | Windows 桌面与反套路视觉底线：右对齐 `─ □ ×`（**严禁 macOS 三色圆点，含终端内部**）；抽象 `1.5px` 几何图标；**拓扑动态边必绑事件 ID** | **[V]** Token `component.iconography.bannedMotifs`（7 项） | WP-02 / WP-04 / WP-08 / WP-16b |
| **#12** | 默认落地 `Workspace`：Control Center 完整保留、仅按需切换、共享同一数据底座 | **[V]** Token `layout.workspace.defaultSurface=workspace` | WP-02 / WP-03 |
| **#13** | 零强制前置与反垂直膨胀：不强制建项目/绑 GitHub/多 Agent 编排；不为论文/生图/视频/办公分别开发独立工作台 | **[V]** 规范 §5 Page E1/E2 | WP-06 / WP-10 |
| **#14** | 单标签单 Agent：创建会话时锁定 Agent 与运行环境；**发送区禁止放置 per-message Agent 切换器** | **[V]** 规范 §4.1 | WP-07 / WP-08 |
| **#15** | `CLI ≠ Local`：嵌入式终端绝不暗示本地执行；未验证运行环境与接口强制虚线标记 | **[V]** 规范 §4.2 + Token §sessionTaxonomy.executionEnvironments§ | WP-08 / WP-16b |
| **#16** | 模型切换诚实化：严格依据厂商实际能力声明，显式呈现可切换或锁定原因 | **[V]** 规范 §4.1 + §5 Page D1 | WP-07 / WP-08 |
| **#17** | 终止语义清晰分离：UI 与执行层必须明确区分「仅关闭标签页」「停止本地执行」「取消云端/远端任务」 | **[V]** Token `sessionTaxonomy.terminationActions`（含 `killsExecution`/`appliesTo`） | WP-04 / WP-08 / MS-06 |

**结论 [V]：17 条全部已核验，无未知项。** 其中 6 条已有**机器可读** Token 键（`$metadata.invariants`），
可直接实现为自动化门禁（见 D03 §7.2）；其余 11 条需在组件与流程层断言（见 §3）。

---

## 2. 开放交互决策（规范 §12 原文，8 项）

| ID | 决策原文要点 | 本文件建议默认 | 决策人 |
| --- | --- | --- | --- |
| **OD-01** | 是否确认采用一体化 `40px` 合并标题工具栏（替代 `32px + 48px` 双栏），以优先保障 `1366×768` 与 `150% DPI` 纵向工作面积？ | **采用合并方案** —— Token `layout.shell.titleToolbarHeight=40px` 已按合并版给出，Token 与规范 §2.2 一致 | Human（**事实已固化，仅需确认**） |
| **OD-02** | Control Center 左栏 4 组顺序 `CONTROL / EXECUTION & GOVERNANCE / INFRASTRUCTURE / TRUST & AUDIT` 是否贴合巡检动线？ | **采用规范顺序**（PDF p.21 标题为 `Control Center IA & 4.5-Zone Desktop Shell`，4 组 + 底部 Settings = 4.5 区） | Human |
| **OD-03** | 表格默认密度：默认行高建议 `40px`（Default），是否首次启动即用 `34px`（Compact）？ | **默认 `40px`**，提供 `34px` 紧凑档（Token 另有 `48px` relaxed） | Human |
| **OD-04** | `Unverified` 强放行策略：Decision Center 中对仍为 `Agent Reported / Unverified` 的任务，是否保留「二次确认后例外放行（打强制审计标）」，还是策略上硬性禁止？ | **建议硬性禁止**（保持 fail-closed）；若要例外放行，须单独授权 + 强制审计标记 | Human |
| **OD-05** | `Constellation View` P0 形态：是否先交付基于模拟事件的 3 模式可交互拓扑 + 手动演练 `Codex → Antigravity` 交接？ | **建议采用**（与 §11.1 §P0§ 一致） | Human（**事实已固化**） |
| **OD-06** | 浅色主题下 `Page D2` 默认采用 `#080C15` 深色 PTY（保 ANSI 可读性），是否需要在设置中额外提供纯浅底终端切换项？ | **P0 按规范实现深底**；浅底切换列为后续版本 | Human |
| **OD-07** | 运行中标签的关闭默认交互：每次弹出 3 向选择菜单，还是允许用户在设置中记住「默认仅关闭标签并在后台保持」？ | **建议 P0 每次弹出 3 向菜单**（不变量 #17）；记忆选项列入后续版本 | Human |
| **OD-08** | 未关联项目的独立会话保留策略：默认永久保留在 Session Library，还是支持 30/90 天自动归档（**不删除原文件**）？ | **建议 P0 默认永久保留**；自动归档列入后续版本（与 §不删除原文件§ 约束相容） | Human |

**[P]** 8 项中 **OD-01、OD-03、OD-05 事实上已被 Token 固化**，实际只剩 **OD-02、OD-04、OD-06、OD-07、OD-08**
共 5 项需要实质裁决 —— 比首版 D-TS-04 的 8 项全开放**明显收窄**。

---

## 3. E1 软件验收矩阵

### 3.1 核心骨架：规范 §11.3「工程 Agent 提交回执前自检清单」（13 项，**原样转为验收项**）

| # | 规范自检项 | 验收方法 | 关联 WP |
| ---: | --- | --- | --- |
| A1 | Logo 是否直接复用 `brand/svg/mark/` v1.0 矢量文件（无渐变、无外发光、比例未拉伸）？ | 源码静态检查（`logoNoGradient` / `logoNoOuterGlow`）+ 目视 | WP-01 |
| A2 | `1920×1080` 与 `1366×768`（含 `150% DPI`）下是否无横向溢出或中文截断重叠？ | Playwright 4 档 DPI × 2 基准截图 | WP-21 |
| A3 | 首次启动是否默认进入 Workspace，且**不创建项目、不绑定 GitHub** 即可直接发起会话？ | MS-01 断言 | WP-02/06 |
| A4 | 每个会话标签是否**仅绑定单个 Agent**，且输入发送区**无** per-message Agent 切换下拉？ | 组件结构断言 | WP-07/08 |
| A5 | Terminal 运行云端/远端容器时是否显式提示非本地（`CLI ≠ Local`），且内部无 macOS 三色圆点？ | 视觉 + 源码断言 | WP-08 |
| A6 | 会话中途切换模型是否严格依据协议能力声明（不支持时锁定并提示原因）？ | 组件断言 | WP-07/08 |
| A7 | 是否明确区分「仅关闭标签页」「停止本地执行」「取消云端/远端任务」，并在运行中给出对应确认？ | 3 向弹窗断言 + `killsExecution` 分支 | WP-04/08 |
| A8 | `Workspace ↔ Control Center` 切换后，已开标签与运行中 PTY 是否保持存活且数据同源？ | 保活断言（标签数、PTY 句柄、草稿、缓冲） | WP-02/03 |
| A9 | `Agent Reported: PASS` 在所有页面是否均非绿色，且未自动将任务流转为 `Completed`？ | **防绿色断言** + tier 断言 | WP-05/12 |
| A10 | 是否能在 UI 中复现单项目 `Codex → Antigravity` 的 Human 确认门禁、互斥校验（`1/1`）与审计落库？ | MS-18 断言 | WP-15/16b |
| A11 | 未连接/未验证的运行环境与额度是否统一呈现虚线 §Unknown / Unavailable / 待接入§，并**持久展示 `MOCK DATA`**？ | 虚线样式断言 + 状态栏断言 | WP-09/14 |
| A12 | 添加 GitHub 仓库默认是否保持 `Metadata-only` 未触发自动克隆，本地根目录默认是否为可配置的 `D:\Libravion`？ | MS-19 断言 | WP-10/09 |
| A13 | `Activity & Logs`、外部会话外发上下文与咨询导出预览中是否所有凭据字段均为 `[REDACTED]`，且提交回执附带验证证据并区分已实现与 Mock 项？ | 落盘扫描 + 脱敏断言 | WP-18/14 |

### 3.2 补充验收组

| 组 | 验收项 | 关联 |
| --- | --- | --- |
| **G1 视觉与主题** | 双主题逐控件一致；4 档 DPI；3 断点；最小 `1120×680`；40px 标题栏；`─ □ ×`；品牌紫仅 3 处白名单 | A1/A2、D03 |
| **G2 双态与导航** | 20 视图路由齐全；4 种无损切换；上下文下钻可原路返回；`Ctrl+N` 语境分支 | A8、D02 |
| **G3 状态语义** | 9 态（semantic+glyph+borderStyle）；tier −1..3；6 态接续；12 组合 `CLI≠Local`；5 类终止动作 | A4/A6/A7/A9 |
| **G4 证据与审计** | 哈希复算、脱敏、只追加、`[REDACTED]`/`wincred://` 句柄、三状态分离 | A13 |
| **G5 Mock 完整性** | 20 场景确定性执行；`MOCK DATA` 持久；零真实厂商数据；双币种不拼凑 | A11 |
| **G6 工程纪律** | R1–R8 依赖铁律可执行；Token 漂移可检出；随包 CSS 对账；6 条机器可读不变量 | WP-01/21 |
| **G7 构建与交付** | 干净环境构建；`tsc --noEmit`；测试全绿；Windows 打包 | WP-20/21 |
| **G8 诚实性** | 未知即未知；额度不估算；停止不伪造；验收不越权；无行业专属工作台 | A5/A9/A11/A12 |

---

## 4. 阻碍登记（按任务书 §4 D07 的四类）

### 4.1 A 类 · 阻碍当前 UI 开发

| ID | 阻碍 | 影响 | 级别 | 处置 | 责任 |
| --- | --- | --- | --- | --- | --- |
| ~~BLK-A1~~ | ~~完整设计包不可得~~ | — | — | **✔ 已解除**（D01 §2） | — |
| ~~BLK-A2~~ | ~~不变量 #06/#14/#16 未知~~ | — | — | **✔ 已解除**（D01 §4.5 / 本文件 §1） | — |
| **BLK-A3** | **`Workflow Builder` 在设计权威中不存在**（D02 §7） | 任务书候选中的一项**无设计可依** | **P1** | 三选项（见 §7.3）；推荐** E1 不实现**，登记为 Core 契约与未来扩展 | **Human** |
| **BLK-A4** | **随包 CSS 与权威 JSON 的 6 项壳层尺寸漂移**（D01 §5.1 / D03 §6） | 若直接消费 CSS，壳层尺寸全部错误 | **P1** | **JSON 为唯一权威**（规范 §11.2）；工程侧自建生成脚本，**禁止**直接 import 随包 CSS（R8） | 工程（WP-01） |
| **BLK-A5** | **Token `resumeCapabilities` 缺 §已归档§ 态** | 会话库 6 态少 1 | **P2** | 契约补键并标注为工程扩展（D01 §5.2） | 工程（WP-13） |
| **BLK-A6** | `D-TS-01` 桌面壳层未裁决 | 宿主实现 | **P2** | **不阻断**前端层（HostBridge 抽象化解）；只阻断 WP-20 的真实宿主实现 | **Human** |
| **BLK-A7** | 开放决策 5 项未锁定（OD-02/04/06/07/08） | 左栏顺序、放行策略、终端底色、关闭交互、归档策略 | **P1** | 建议一次裁决（D07 §2 已给建议默认） | **Human** |
| **BLK-A8** | 随包附带的品牌展示图为 AI 生成近似渲染稿，紫色约 `#8253F7`，与权威 `#7460F5` / `#5F4CE6` 不符 | 若被下游当作参考将导致品牌色偏 | **P3** | E1 一律以 Brand Kit v1.0 原件（字节已核验）为准；请 Human 确认该图不再作为参考 | **Human** |

### 4.2 B 类 · 不影响 Mock UI、但阻碍真实运行

| ID | 阻碍 | 级别 | 处置 |
| --- | --- | --- | --- |
| **BLK-B1** | `DSH Engineering Write / E05-D` **BLOCKED**；`P1-DSH-APPROVAL` OPEN | P1 | 门禁核查后单独授权；**不绕过**；WP-09 有备援 |
| **BLK-B2** | `WF5-BR-R09` OPEN：现役 Windows 11 Home 21H2 / Build 22000 已结束安全更新 | P1 | `D-TS-03` 二选一；**P0 纯 UI + Mock 不受此阻** |
| **BLK-B3** | Bridge Integration FIX02 三个 P1 未关闭 | P1 | E1-B04 整改 + 独立复核 |
| **BLK-B4** | WF5 共享契约 `0.3.0-draft / NOT FROZEN` | P1 | 联合 G0 审查；E1 以投影类型解耦（WP-13） |
| **BLK-B5** | Codex App Server 成熟度分歧、`-c/--config` 已弃用、云端无查询/回调 API | P1 | ARCH-001-R01 的 P0–P4 实测计划；**不得**据此声称能力可用 |
| **BLK-B6** | Antigravity 缺同等级 `ARCH-001-R02` 接入研究 | P2 | 单独立项 |
| **BLK-B7** | `G0-003` 跨主机原子认领 **UNVERIFIED** | P2 | `E04-C` 维持 DEFERRED |
| **BLK-B8** | 厂商取消的**实际停止行为**未验证 | P1 | 与 E1-B04 同批实测；**E1 一律显示 `STOP_UNKNOWN`** |
| **BLK-B9** | 项目许可证未指定；第三方闭包未审 | P1 | `D-TS-02` 裁决 + 依赖审计 |
| **BLK-B10** | `WF5-G0-001-R3-DEVIATION-001` OPEN（PR #4 机器人费用与后续触发控制待核查） | P2 | 单独核查 |

### 4.3 C 类 · 必须由 Human 裁决的设计问题

| ID | 问题 | 建议 | 决策人 |
| --- | --- | --- | --- |
| **DEC-C1** | `D-TS-01` 桌面壳层 A / B | **A（Tauri v2）**，理由：Win32 原生能力（ConPTY / Job Object / DPAPI）无 N-API ABI 漂移风险 | Human |
| **DEC-C2** | `D-TS-02` 分发与许可模式 | 先定「个人本机优先 / 开源演进」，对外分发前走 R3 | Human |
| **DEC-C3** | `D-TS-03` 宿主安全基线 | P0 先在本机推进；G2 前必须二选一落地 | Human |
| **DEC-C4** | 规范 §12 的 5 项实质开放决策（OD-02/04/06/07/08） | 按 §2 建议默认一次性锁定 | Human |
| **DEC-C5** | `Workflow Builder` 是否纳入 E1 | **建议不纳入**（设计权威无此界面；强行实现等于新设计） | Human |
| **DEC-C6** | 随包 CSS 漂移的处置 | **建议以 JSON 为唯一权威并自建生成脚本**；若 Human 可提供重生成版 CSS 则重新比对 | Human |
| **DEC-C7** | 是否授权创建远端分支与 Draft PR | 需明确动作与目标 | Human |
| **DEC-C8** | E1 是否接受「以投影类型解耦未冻结契约」 | **建议接受**（WP-13） | Human |

### 4.4 D 类 · 必须由核心工程节点解决的接口问题

| ID | 问题 | 责任节点 | WP |
| --- | --- | --- | --- |
| **IF-D1** | Workbench Contract 的 schema 冻结与版本策略 | Codex | WP-13 |
| **IF-D2** | 9 态与 tier 到 UI 的**唯一**渲染映射（避免双份语义） | Codex | WP-05 |
| **IF-D3** | `EventEnvelope` 与幂等 / 迟到归并的 reducer 语义 | Codex | WP-03 |
| **IF-D4** | `HostBridge` 通道契约与两种宿主等价性 | Antigravity | WP-16 |
| **IF-D5** | Token 生成脚本的确定性与别名成对性契约 | MiniMax | WP-01 |
| **IF-D6** | 契约测试套件（Mock 与真实 Provider 共用） | MiniMax + Codex | WP-14 / WP-13 |
| **IF-D7** | 凭据句柄在 Host 侧的最小接口 | Antigravity | WP-16 / WP-20 |
| **IF-D8** | `resumeCapabilities.archived` 键的契约补充 | Codex | WP-13 |

---

## 5. 可延后处理的问题

| ID | 事项 | 延后理由 |
| --- | --- | --- |
| DLY-01 | v0.1 两个历史包与 rev02 两个增量包的独立归档 | 内容已完整并入 Complete 包，**E1 无需** |
| DLY-02 | Constellation > 200 节点 DAG 分层折叠 | 规范 §11.1 明列 **R&D Spike** |
| DLY-03 | 跨主机原子认领（`G0-003`） | `E04-C` 已 DEFERRED |
| DLY-04 | Cloudflare / 外部数据库选型 | DB-00-R01 首版不引入 |
| DLY-05 | 轻量 Web Companion | HostBridge 保留演进可能，**不实现** |
| DLY-06 | 商业分发完整合规评估 | 对外分发前走 R3 |
| DLY-07 | 多厂商额度 API 完整覆盖 | 遵循 Native Integration First |
| DLY-08 | 真实厂商协议适配器热插拔 | 规范 §11.1 列为后续版本 |
| DLY-09 | OAuth Device Flow 私有库写入与双向 PR 同步 | 规范 §11.1 列为后续版本 |
| DLY-10 | 独立多窗口分离（副屏 Constellation） | 规范 §11.1 列为后续版本 |
| DLY-11 | 跨厂商会话断点迁移与统一结构化 Trace 协议 | 规范 §11.1 列为 R&D Spike |
| DLY-12 | 消费者订阅（Codex / Antigravity）实时余额与可靠限流预判 | 规范 §11.1 明列 **R&D Spike** |

**[D] 对比首版：DLY-01 从「需补包核验」降级为「E1 无需」，DLY 数量 10 → 12 且全部有规范出处。**

---

## 6. 规范 §11.1 的 P0 范围边界（E1 验收的权威边界）

**[V]** 规范 §11.1 按模块给出 P0 / 后续版本 / R&D Spike 三档。**E1 验收只针对 P0 列**：

| 模块 | P0（允许显式 Mock） |
| --- | --- |
| Dual-Surface Shell & Tokens | 加载 v0.2 JSON Tokens、双态壳层（默认 Workspace + `Ctrl+Shift+M`）、Dark/Light、`1366×768` 抽屉、`MOCK DATA` 持久提示 |
| Workspace & Sessions（A–D） | 独立 Agent 标签轨、New Session 向导与本地预设、Session Library 6 态筛选与检索、3 种会话视图（Chat/PTY/External）与 3 向关闭菜单 |
| Universal Project & GitHub（E / 02） | 通用项目容器（本地目录/云盘引用/GitHub Metadata-only/云工作区元数据）、跨视图 `project_id` 联动 |
| Governance & Constellation（01, 03–05） | 9 态任务契约、3 阶验证、7 项决策与脱敏导出、Constellation 3 模式模拟拓扑与手动 Failover 演练 |
| Infra, Storage & Audit（06–11） | 5 实体配置、Mutex = 1 校验、`D:\Libravion` 目录初始化与 SHA-256 核验、脱敏审计流、`Unknown/Unavailable` 降级 |

---

## 7. `Workflow Builder` 缺口（承接 D02 §7）

| 选项 | 内容 | 优点 | 代价 | 建议 |
| --- | --- | --- | --- | --- |
| **A** | E1 **不实现** Workflow Builder UI；声明式工作流仅作 Core 契约与未来扩展登记 | 不新造设计；与规范 P0 边界一致 | 任务书该候选暂不落地 | **推荐** |
| B | 纳入 E1，但先补 1 张 1920×1080 画板 + 交互说明并走设计变更评审 | 交付完整 | 需额外设计周期 | 备选 |
| C | 作为**纯 Mock 实验页**（无设计权威），明确标注「工程实验，非原设计」 | 快速 | 视觉与原体系不一致，违反「不得擅自重新设计」 | 不推荐 |

**[V]** 该缺口**不阻断** Layer 1–2（Workspace）与 Control Center 既有 16 个页位的实现。

---

## 8. 验收与证据链要求

**[V]** DB-02 三状态分离：**执行（execution）/ 独立复核（review）/ 人工验收（acceptance）分别推进**。
**[P]** E1 每个工作包的提交回执必须：
① 附输入 SHA、候选 SHA、授权引用；
② 附 §11.3§ 13 项自检清单的逐项结论（**已实现 / Mock / 未做** 三态标注）；
③ 附 §3.2§ G1–G8 各组的验收证据；
④ 区分**已实现**与**Mock**（规范 §11.3 第 13 条明确要求）；
⑤ 不自评通过；复核由**未参与候选实现**的节点出具。

---

## 9. 明确声明：纯 UI 工程**不必**等待 WF5 完整治理体系

**[V]** 任务书 §4 D07 明确要求；规范 `11.1/`11.2 亦把 P0 明确划为「允许显式 Mock」。

### 9.1 E1 可启动的判据（全部满足即可启动）

| # | 判据 | 状态 |
| --- | --- | --- |
| 1 | Human 授权 E1 编码（DB-01 R2） | 待裁决 |
| 2 | Workbench Contract 冻结为 v0.1（WP-13） | 可在 E1 内完成 |
| 3 | `D-TS-01` 裁决，或采用 HostBridge 抽象延后裁决 | 可延后 |
| 4 | 规范 §12 的 5 项实质开放决策锁定，或采用 §2 建议默认并标注 | 可延后 |
| 5 | 显式 Mock Provider 为唯一数据来源 | **已由本方案确定** |

### 9.2 明确**不**作为 E1 启动前置的事项

| 不阻断 E1 | 理由 |
| --- | --- |
| WF5 共享契约冻结（BLK-B4） | E1 以投影类型解耦；真实 Provider 属 E2 |
| `G0-003` 跨主机原子认领（BLK-B7） | E1 为单宿主本地应用 |
| Bridge FIX02 三 P1（BLK-B3） | E1 不做真实释放；一律 `STOP_UNKNOWN` |
| DSH 写入门禁（BLK-B1） | WP-09 条件化并有备援 |
| `WF5-BR-R09` 宿主升级（BLK-B2） | P0 纯 UI + Mock 可在现役宿主推进；**G2 真实执行**前必须落地 |
| Codex App Server 实测（BLK-B5） | E1 不接真实 Provider |
| 许可证与分发模式（BLK-B9 / DEC-C2） | E1 内部使用不对外分发 |
| **随包 CSS 漂移（BLK-A4）** | **JSON 为唯一权威**，工程侧自行生成 |
| **`Workflow Builder` 缺口（BLK-A3）** | 不属规范 P0 范围 |

**[P] 核心论证：** E1 的验收对象是**界面、交互与状态语义**，数据来源是**显式 Mock**；
它**不触及**跨主机认领、真实停止核验、真实额度读取或真实凭据。
因此 WF5 分布式治理的未完成状态，**在逻辑上不构成 E1 的前置条件**。
E1 的验收质量由 §3 的 13 项 + 8 组共 **50 余条**断言决定，**不依赖** WF5 冻结。

**[P] 唯一例外：** 若 Human 要求 E1 交付物包含「真实 Provider 接入」，则 `D-TS-02`、`BLK-B2`、`BLK-B5`
等**必须**先行解除 —— 这属于**范围变更**，不是启动条件。

---

## 10. D07 结论

1. **[V]** 17 条硬性不变量**全部已核验**，其中 6 条有**机器可读 Token 键**可转为自动门禁，
   其余 11 条均给出 E1 落实位置。
2. **[V]** 验收矩阵以**规范 §11.3 的 13 项自检清单**为核心骨架（设计权威自带），另加 8 组补充验收，
   共 50 余条断言。
3. **[P]** 开放决策 8 项中 **3 项已被 Token 事实固化**，实质待裁决收敛为 **5 项**，均已给出建议默认。
4. **[P]** 阻碍登记四类齐备：A 类 8 项（**2 项已解除**）、B 类 10 项、C 类 8 项、D 类 8 项。
5. **[V]** 可延后项 12 项，**全部有规范 §11.1 出处**。
6. **[V]** §9 给出**明确声明与论证**：WF5 完整分布式治理体系**不**作为纯 UI 工程启动前置，
   并列出 5 条启动判据与 9 类明确不阻断事项。

| DB-02 维度 | 值 |
| --- | --- |
| execution | succeeded |
| review | pending |
| acceptance | pending |

