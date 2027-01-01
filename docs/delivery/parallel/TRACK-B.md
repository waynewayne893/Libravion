# Track B · 原生多 Agent 核心

## 原生生产力引擎 · 当前阶段

| 项目 | 登记 |
| --- | --- |
| 独立工作树与研发分支 | `$HOME/Desktop/Libravion/native-productivity-engine` · `feat/native-productivity-engine`。本阶段初始 HEAD 与输入相同，当前检查点以 `git rev-parse HEAD` 和远端分支复核 |
| 已核实的预集成输入 | [#97](https://github.com/waynewayne893/Libravion/pull/97) · `integration/preflight-030-four-track` · `0539ea59c7ca3730ca04a761eec207b1a8d830d6` · 树 `e3161f01fe41c637121064de58412e921e5dc794`。含 #90 Build 686、B #91 `08eee803`、C #95 `fa324219`、D #92 `d2a4ce49`、#93 `dd05ff42` 和 #96 `c284e4a3`，不重复移植 |
| 目标与实现 | 复用 `workflow/` 的规划、DAG、派发回执、交接与方法库及 `project_context/`。补足任务交付契约、三类可编辑计划、精选成果接续、经确认的方法复用与 Universe 读模型。以三类产物、恢复和审核实证验收 |
| 本线写入范围 | `src-tauri/src/workflow.rs` 及 `workflow/`，`src/workflow/`、工作流面板、`universe/adapters/` 和 `DesktopUniverse.tsx` 的宿主接线，专属测试与交接。共享 `workflow/contract.ts`、`workflow/host.ts` 仅由 B 兼容扩展请求、响应和校验，继续使用 `workflow_request` |
| 隔离与禁区 | 独立 node_modules、dist、Cargo target、临时 SQLite、工作区和日志。保留 #91 工作树。A 安装与签发、C 视觉与其测试、D 账户和运行时、共享注册、迁移及依赖均不写入。真实双订阅按 Human 指令暂停 |
| [√] 输入自测 | 离线前端构建、工作流及 Universe 等 296 项、Rust workflow 121 项通过，1 项忽略。真实验收仍待授权 |
| [√] 原生测试 · 集成人与 D | #97 `7b67c33` 已使用类型化请求处理下述问题，B 固定基线保留原测试。 [#97 CI](https://github.com/waynewayne893/Libravion/actions/runs/53081222962) Windows 原生测试失败，本机独立复现。`native_preview/tests.rs` 251/256 把内部 `#[serde(skip)] Request::Poll` 当公开 JSON 解析。请改用经 `provider_driver.rs` 校验的 `status { knownHistory, recent }` 路由，或在该测试直接向 `Host::handle` 传入类型化 Poll，保留 Flash 与历史增量断言。无需开放 poll 或变更生产协议 |
| [√] 合成浏览器 · 集成人 | #97 `1eae8b2d` 已核对真实子进程、临时目录中的端口和合成页地址。原 [#97 `0a26cc10` 的 Mac CI](https://github.com/waynewayne893/Libravion/actions/runs/53083798041/job/164379407503) 在 `test/browser-tools.test.mjs` 第 121 行等待 Chrome DevTools 超时。更新后的 [CI](https://github.com/waynewayne893/Libravion/actions/runs/53084311101) 两平台通过该步。B 未改浏览器或 CI 配置 |
| [ ] 文件协调 · C 与集成人 | [#99](https://github.com/waynewayne893/Libravion/pull/99) 目标仍为 #90。`4bfbf261` 的父提交就是 `0539ea59`，相对该点实际新增 1 个提交和 55 个文件变更。仅核对该增量，避免重放相对 #90 的 130 个提交。B 只与 `DesktopUniverse.tsx` 重叠，须保留 `Editor sessions={panel.sessions}` 及 C 的原因传递。另三份 `universe/adapters/{hostWorkflow,workflow,workflowProjection}.ts` 保留 C 最新改动，宿主组合要点见下文 |
| [ ] 跨线请求 · C | `test/universe-contract-alignment.test.mjs` 把缺字段登记为断言。B 新增真实投影后，请 C 同步将相应缺失断言换成字段与消费行为断言，核对 `UNIVERSE-FRONTEND-SYNC-STATUS.md`。B 保持 C 文件原样并独立验证接线 |
| [√] C 已转发原因 | `4bfbf261` 已将 `Inspector.tsx`、`Universe.tsx` 和 `DesktopUniverse.tsx` 统一到 `(planetId, action, scope, reason?)` 并在弹层展示。导航参数不授权写入，仍须本人确认 |
| [√] I | `NodeSpec.outputs`、`execution.attemptOutcome`、`decision`、`WorkflowEvent.rejectionReason` 已接入原工作流和面板。检查点从 `e692fb26` 接续。无数据库迁移 |
| [√] B 消费 D 接口 | `native_preview/workflow_access.rs` 复用 `dsh_catalog::selected`，`workflow/destination.ts` 核对 `flashSelected`、唯一清单和连接状态。本线原生 1 项、会话与 Energy 14 项通过。保留 Grok Build 的兼容入口展示，当前工作流无可核验的独立派发身份 |
| [√] II | 从 `8d824937` 接续到本地三场景提案与编辑分工。沿用 `workflow_request`，新增只读 `proposeProductivity` 和 `advise`，未注册新入口。实发仍逐轮确认。 |
| [√] III | 接续 `8953d6fc`，在原 `handoff` 增加可选结构化材料和文件复核。原生状态校验仍以已验收原文、请求、尝试及预览摘要为准。 |
| [√] IV | 从 `b3063e7f` 接续。复用原星座结构、方法账本与事件，显式确认后可在新项目参数化复用，历史按接收项目过滤。无新表或迁移。 |
| [√] D 观察结果 | 从 `5a9f0bba` 接续。用 D 的 `currentPreviewRuntime` 同时复核会话和 Energy。旧目录不得覆盖授权已撤、进程未就绪或握手异常。33 项前端合成用例及构建通过，原生授权及发送仍由 D 持有。#98 `029b0ed` 合入后建议由 D 把 `previewLinkProblem` 统一纳入现有读取函数，B 可去除对应字段复核 |
| [√] V · 宿主 | 从 `ffa497a5` 接续。新增 `universe/adapters/productivity.ts` 组合既有投影，`workflow/observation.ts` 提供状态、预算、额度候选、交接、决定与原请求锁。C 的在途文件未改。另收到 E 主账户协作边界，产品登录不参与本线 Agent 授权或派发判据，无文件重叠。 |
| [√] B 接线登记 | 原 #91 提交 `4ff9510` 的宿主校验 `universe/workflowScope.ts` 未列入 C 在途文件。本线仅将选中节点复读与 `projectProductivity` 对齐，保留权限、版本和会话校验。四个 C 在途宿主文件继续隔离 |
| [ ] 最小接线请求 · C 与集成人 | `workflowScope.inspect` 已复读检查动作，请 `hostWorkflow.view` 共用 `projectProductivity`，以当前面板填充候选。`DesktopUniverse.tsx` 给 `Run` 传 `requestedAction={page.action} requestedReason={page.reason}`，免去重复抄写。详细接口见 [B 契约](../MULTI-AGENT-FRONTEND-CONTRACT.md)。仅宿主读法和可编辑预填，不改变权限 |
| [√] 三类产物 · 合成 | 接续 `ce939371`。实际 SQLite 引擎、ACP 测试进程和 Codex 模拟账本每例运行 5 轮，验证未决锁、原请求对账、驳回、改派、两次重开及跨项目复用。验证器复算并拒绝被改动的导出副本，重跑见[实施状态](../MULTI-AGENT-IMPLEMENTATION-STATUS.md) |
| [√] 响应贯通 | 从 `f8e0fe41` 接续。重放三例共 129 份合成响应，测试进程将 Rust 当前回包送入宿主与 Universe，识别改派后旧星球失配。只存检查名与计数 |
| D 兼容性 · 早期组合 | 在临时目录按文件从 D `4ac5b230`（含 #97 `1eae8b2d`）与 B `f8e0fe41` 取互无重叠的增量，独立构建和桌面结构通过。前端 1,187/1,188，通过之外的一项为 `test/agent-status-words.test.mjs`。请 D 在 `src/macRuntimeRecovery.ts` 的连接异常分支沿用 `AGENT_STATUS_WORDS.pending` 或对应已核实词条，保留核对原因和断开操作。另 [#98 Mac CI](https://github.com/waynewayne893/Libravion/actions/runs/53085023528/job/164383305477) 原生守卫命中 `windows_image.rs` 同名类型，已见 D 本地 `0fc7786` 改名，待复验。无 B 协议变更 |
| [√] 宿主与人工节点 | 从 `93aefc80` 接续。增加 `gates` 读模型，人工核对和最终审批均可复查相关附件，不增加 Agent 输入。D `77fc783` 已沿用 `STATUS.pending`，待组合验证 |
| [√] 集成参考 | #97 已更新到 Build 820 `1eae8b2df51feb15e19dd2cb1600c8ba7d6d1510`，Windows 与 macOS [CI](https://github.com/waynewayne893/Libravion/actions/runs/53084311101) 均完成并通过。相对原始输入的 11 个文件与本线现有增量互不重叠。保持分支历史，以该树做隔离组合验证，未合并或替换安装版 |
| [√] 分工与身份 | 从 `612542e8` 接续。候选每步重排，避免两个上游偏好占完独立复核资源。仅接受本机执行清单，显式退出、非订阅、无效回执或受限读数不转为无额度数据的候选。D 仍负责授权与执行，E 登录不参与该判据 |
| [√] C、D 接口演练 | 只读采集 C 在 `0539ea59` 上的未提交界面、接线与测试，补丁摘要 `ec78a964419987e34392bb76cbca41155bc07a2b99f05f6e3aec2e6489cc3c22`。D `e4929f71` 与 B `a53a1c01` 的隔离组合中，C 唯一重叠处是 `DesktopUniverse.tsx`。保留 B 的 `Editor sessions={panel.sessions}` 后 C 四处增量可同时使用。C 现将模型置于算力页签，B 回归已实际切换页签。组合的工作流、Universe、状态词与账户回归 365 项通过，C 待正式提交 |
| [√] B 消费 D 的恢复警告 | 在 `workflow/destination.ts` 接受 `macConnectionWarning` 的否决。与 D `e4929f71` 的独立合成验证通过 1 种正常及 9 种连接漂移情况。先前状态词冲突已在 D 修正并复验 |
| [√] D 测试请求 | D `e4929f71` 单独运行 `node --test --test-name-pattern="DSH result gate" test/desktop-connection.test.mjs` 可复现新会话失败，B 加 D 连续三次失败，B 单独三次通过。`previewAgent` 保留 `jobActive: null, hello: null`，模拟的连接不足以证明已启动。D 本地 `40f0d9e2` 已修正合成数据，含 C `4bfbf261` 和 B `f385f1ed` 的独立目录内 1,203 项前端及 3 项桌面结构检查和构建均通过。含修正的远端 CI 待验 |
| [√] 浏览器回放 | 基于 `f385f1ed` 扩展隔离用例。真实浏览器操作覆盖三种计划与方法复用，两个本地程序应答。`--productivity` 不启用订阅。 |
| [ ] C 接口请求 | `4bfbf261` 提出的当前项目摘录状态已提供给 `projectProductivity`。请 C 使用 `publicationSummary` 并保持单条来源与聚合数量分开。画布驳回已提供独立的准备和确认接口。请 C 保留撤销单独确认以及任务面板的回退路径 |
| [√] 成果可见性 | 接续 `d130b2fe`。`project_context/publications.rs` 仅读取本次尝试在当前项目的原始版本和最新状态，`workflow/{contract,host}.ts` 仅补充可选的 `publicationSummary` 与复核。区分修订、删除和源流程撤销，不改变使用或删除权限。无迁移与依赖变化 |
| [√] 画布驳回 | 在 `a404a25c` 上增补 `workflowScope.prepareCanvasRejection`。本人明确确认前只读。二次读取时可以取消，发出后只核对同一请求的持久化决定，不自动重发。`test/workflow-universe.test.mjs` 使用现有组件验证原因和确认，详见[宿主契约](../MULTI-AGENT-FRONTEND-CONTRACT.md)。请 C 在原地确认控件绑定。 |
| [√] 方法复用与历史 | 在 [Draft #100](https://github.com/waynewayne893/Libravion/pull/100) 的 `079e88d2` 上扩展 `methods.apply` 和 B 的 `workflow/{contract,host}.ts`。用户切换节点时保留每步输入及验收条件，历史仅按当前项目和完整版本来源查找。独立测试库中重新分配会话并批准一轮合成执行，验证重开与最终决定。D `f9a974ec` 的 Windows 和连接变更静态核对无新增文件冲突，仍以 D 的实际连接状态为准 |
| [√] 合成交付复验 | 接续 `e76339ae`。复核输入和已结请求在原生库中逐条比对。导出仅保留合成请求摘要、已核对的决定与白名单材料。三类任务均核对全部 47 个事件及 45 份命令响应，22 个文件通过。支持对照另行保留的清单摘要，未使用签发密钥 |
| [√] D 回归核对 | [#98 `f9a974ec` 的 CI](https://github.com/waynewayne893/Libravion/actions/runs/53090675950) 在 Windows 的 `provider_driver/session_checks.rs` 两处观测到 `jobActive=2`，预期 1。macOS 的 `native_preview/session_lifecycle_tests.rs` 在创建退出标记时已报告 DeepSeek 上次退出未确认。请 D 分别核对进程计数与测试标记隔离，保留未确认时的派发互锁。B 不改变计数、不清理标记、不改动入口。[D `54d5b678` 两平台复跑](https://github.com/waynewayne893/Libravion/actions/runs/53116514649) 已通过 |
| [√] C 小窗口复测 | B `079e88d2`、D `6ace4c56` 和 C `4bfbf261` 的隔离回放在 800×560 下两次测到第二张卡片右边界 801。C 在 `dfd55d86` 提交的 `universe.css` 副本（SHA-256 `f1484eb38c678e8a6da432040b1b3fe91f922c1e2b7a50f0609b8fc22920e52d`）恢复至 800。一次返回后抽屉已收起，等待停止按钮超时。临时测试改为先等待工具栏、必要时打开详情，170 次调用通过。C `dfd55d86`、B `b74c9f36`、D `f9a974ec` 按提交重建后，原样浏览器 170 次调用通过，前端 1,217 项、桌面结构 3 项和构建通过。保留原断言与 C 文件不变 |
| [√] 多行原文 | 接续 `c79dccad`。摘录、Diff、补查和项目保存按原件的换行记录。原生在交接和生成发送内容时核对完整文件摘要。部分摘录不可用于整份文件认证。旧记录保留可读 |
| [√] C 接线演练 | 在无 Git 的副本，用 `projectProductivity` 提供投影，把 `requestedAction` 和 `requestedReason` 传给 `Run`。B `e76339ae` 与 C `4bfbf261` 的临时接线加下述样式和 D `6ace4c56` 能构建，相关前端 367 项通过。混合换行扩展实验按同一页面的真实预览元素检查，经过 Chromium、Rust、两个本地测试程序和重开。仅为合成联调，不代表 C 已合入或安装版已验证 |
| [√] 成对复算 | 接续 `b74c9f36`。沿用 `methods.apply.parameters`，界面明确列出两个接收节点，主机核对两份参数完全相同。原单节点输入不会自动复制。两侧均在新项目从零轮次、未指派开始 |
| [√] D 新增确认 | D `25e4b2b6` 已将 Mac 标记测试目录规范化，Windows 按同一次启动及其进程组核对，启动前另核程序。`observedPeer` 沿用实际已连接、进程组非空、握手和授权，主账户登录不能代替这些观察。D 的变更与 B 无文件交集。复测发现另一项 Windows 阻塞 |
| [√] D · Windows 入口 | [#98 `25e4b2b6` Windows](https://github.com/waynewayne893/Libravion/actions/runs/53103404145/job/164441166989) 原生 694 通过、2 失败、5 忽略，均在 `provider_driver/windows_acp.rs` 测试模拟入口的 `Entry::matches`。请 D 核对构造测试路径时的混合分隔符与逐段 `join` 的差异，保留原有程序及脚本身份检查。D 本地 `e416ba8d` 已逐段构建路径，新增混合分隔符拒绝用例。#98 `25e4b2b6` 的 Mac 检查已通过，[Windows `54d5b678` 复跑](https://github.com/waynewayne893/Libravion/actions/runs/53116514649/job/164481907237) 通过。B 未在 Windows 实机复现 |
| [√] C、D 组合复测 | B `5025d5de`、C `dfd55d86`、D `25e4b2b6` 在隔离目录通过前端 1,220 项、桌面结构 3 项、生产构建、Mac 原生 1,139 项与模拟云端 13 项。后两者分别忽略 17 和 1 项。Windows GNU 交叉检查通过，未执行 Windows 二进制。下述 B 增量另验 |
| [√] 本机批量核对 | 在 `5025d5de` 的工作流材料详情上复用 `inspectFile`。按一次交接选多份原件，逐项标出缺失、同名冲突、差异和读取失败。复核结果只在当前任务版本和尝试中有效，不保留原件，不自动批准或发送。未新增 IPC，未修改画布文件 |
| [√] 并行分工 | 接续 `0be9a919`。复用依赖层、原有候选和独立性。草稿建议最多尝试 512 个选择，保留手动指派与备用，在项目并发余量内优先错开同层、有额度证据的候选，不占用会话或轮次 |
| [√] 独立会话 | 接续 `113af9ed`。手动和建议的复核、双盲两侧按空白会话逐条计入，遇到同一模型多会话、同一 Agent 多个模型时按数量核对。只给 Agent 建议，空白会话仍须派发时重核 |
| [√] 清单分工 | 接续 `b2a2e370`。在 B 主写的 `workflow/contract.ts` 与 `host.ts` 兼容扩展 `proposeProductivity.splitItems`，按清单建立每项人工交接，沿用编辑器确认、原政策和审批。共享入口无需注册。D、E 账户和 C 画布无变化 |
| [√] 并行恢复 | 在 `4716f654` 的逐项交付计划中，隔离 SQLite 经 3 次重新打开，保留 3 条不同的请求。未知结果阻止重发，复核只收到双方各自批准的摘录。工作流及项目资料 192 项通过，1 项真实订阅忽略 |
| [√] C · v1 与 v2 | 检查 C 在 `dfd55d86` 上的在途补丁 `c7bba177`，`Constellation.tsx` 曾把 v1 布局交给 v2 `onDraft`，缺少 `format`，并发现 `goal` 与 `GhostStagePod.gate` 缺失。v1 布局仅用于展示，需独立的 `collaborationWire` 和新目标才能走 `proposeTemplate`。C 在途快照 `539c2632` 已移除该调用，连同本线 `0624f163` 与 D `54d5b678` 在隔离目录通过构建、1,246 项前端、3 项桌面结构及 Windows GNU 交叉检查，含 C 新增的 4 项测试。实机与远端另验。B 继续拒绝把布局当成方法。C 已提交版与 B `c7915741`、D `e416ba8d` 在隔离目录通过构建、前端 1,236 项和桌面结构 3 项 |
| [√] D · MiniMax | 在 `c7915741` 上使用 `agentReadiness`、`isStale`、`verify_minimax_billing_source` 和原生订阅目录。派发预览须符合当前会话默认权限、模型、强度和订阅证据。登录变更后重新预览。旧证明不能用来建立新建议，不阻挡对账和停止 |
| [√] 共同标准 | 从 `0624f163` 接续。从目标中提取独立一行验收标准，追加到执行、复核、验证、汇总和审批。支持明确的中英文行首，重复、空白或过长时退回人工。英语目标按完整词或短语识别，避免把 dispatch 当成 patch |
| [√] 接收范围 | 从 `e5409cb9` 接续。验收、批准或交接时，按当前直接下游显示任务、指派或待指派。任务或直接接收方改变后丢弃未确认的摘录与附件，间接改派不影响输入。`projectProductivity` 为节点和人工关卡提供 `recipients`。实际会话和权限仍在每次发送时单独核验 |
| [√] 多来源引文 | 从 `5fc728d0` 接续。共享 `workflow/contract.ts`、`host.ts` 在原 `node/complete` 增加可选 `citations` 及回读校验。仅在手动交付时逐条选取直接 Agent 成果的原文。重启按来源轮次和验收记录复查。整改清空新交付，旧事件保留。Universe 只投影来源，不含引文 |
| [ ] C · 布局请求 | C 本地 `da715fa0` 第三项请求为布局到可审阅草稿。B 已提供映射与宿主入口，见前端契约「布局提案转草稿」。C 负责在 `Constellation.tsx` 确认后接入，保留原本机保存入口。C 在途回放组件不在本线修改范围 |
| [√] B · 布局宿主 | 从 `3203bc4c` 接续。已提供 `host.proposeLayout`，共享 `workflow/host.ts` 复用 `proposeTemplate` 和 `advise`，无新原生命令。B 负责校验及返回零轮草稿，C 负责核对表单与可见方案标识，集成人负责共享入口。E `f51bf8b9` 与工作流路径无重叠 |
| [√] 事件翻页 | 从 `77f5f4d8` 接续。共享 `workflow/contract.ts` 与 `workflow/host.ts` 通过原 `workflow_request` 增加只读 `earlierEvents`。工作流面板按项目、版本和序号核对，可按节点向前读取，不保存流程、不使预览失效 |
| [ ] C · 回放 | C 本地 `d4feb603` 的 `podView.mergeTimeline` 合并每个实例最后 8 条记录。10 条事件中最后两条同毫秒，画布顺序与记录相反的样例返回 2 至 8、10、9。请 C 在 `hostWorkflow.view`、`Universe.tsx` 与 `ReplayScrubber.tsx` 接入原序号与版本，在历史视图禁用操作。B 不写这些入口 |
| [√] B · 回放投影 | 从 `d5bd7508` 接续。`universe/adapters/replay.ts` 按原序号和版本组装只读投影，`workflow/host.ts` 共用既有状态名称。C 接 `projectProductivity.timeline` 与 `frameAt`，取代按实例末尾记录重排的做法。C 的交互与入口未改 |
| [ ] C · 算力与引用 | C 本地 `a3e87013` 的 `EnergyCard.xrayWindow` 仅读 `energy.quota`，现有窗口在 `energy.slots[].samples`。`Inspector` 按 `entryId` 找输入，但投影用 `note-` 前缀，且缺少版本维度。B 已提供单组摘要和版本引用核对，C 负责界面消费，请按接收节点读取已核验来源 |
| [√] B · 算力透视 | 从 `bbe85b1a` 接续。`energy.quota` 兼容 C 的 `xrayWindow`，复用工作流面板的额度判据。候选、当前绑定和历史执行分开投影。多组未决时只给明细，摘要不自动优选可用组。C 仍需把实时 panel 传给投影并刷新 |
| [√] B · 引用核对 | 从 `d7e4c150` 接续。`workflow/contract.ts` 与 `host.ts` 兼容增加只读 `inputSources`。沿用已存的节点输入、发布凭据、原会话及上游核验。`NodeDetail` 可按需读取，C 在接收节点调用同一入口。未修改数据库、交接文本或派发权限 |
| [ ] 集成人 · C 新重叠 | C 本地 `4d44fac1` 新增改动 `harness/universe-native-check.mjs`，与 B 在 `profile` 后相邻。保留 B 的 `--productivity` 和 `--follow-up` 依赖检查，再接 C 的 `--out` 与报告命名。使用独立新目录保留历史证据。另有 `DesktopUniverse.tsx` 的编辑器会话传入。D `54d5b678` 和 E `f51bf8b9` 均与本线无路径重叠 |
| [√] 三类任务的来源核对 | 从 `408efabb` 接续。重开后确认已发布条目，在同项目另存一份零轮次检查草稿，用 `inputSources` 核验来源，再读原流程。每例核对 49 份成功响应，原流程仍为 47 条事件与 5 个唯一请求，另一个项目只接收已确认的方法结构 |
| [√] 人工会话与复核 | 从 `70f41a95` 接续。复核和盲算双方复用新会话判据。手选会话与建议使用同一项目、运行时、模型目录和额度组。已知用过的复核会话、受限或冲突的证据不能打开预览。额度跨过有效期时，原确认失效。E 的主账户登录不参与判定 |
| [√] III · 本人接续 | 从 `3eb3539f` 接续。原生 `takeOver` 仅变更已核对的单个执行节点，以同一次保存的事件保留 `continuedFrom`。保留审批、历史参与者、预算和既有交付物，无法核实的请求不接续。未改注册和数据库结构 |
| [√] III / V · 接续确认 | 从 `e2e1d98f` 接续。编辑器只在原生明确允许时提供本人接续。`workflow/contract.ts` 和 `host.ts` 兼容新增 `takeOver` 请求及接续来源，`projectProductivity` 将已接续的原星球解除映射，保留关卡。C 的 `hostWorkflow.view` 若仍只读 `projectFlow`，原执行者可能显示人工成果。请接入 B 读模型，勿按节点 ID 推断执行者 |
| [√] II · 清单逐项验收 | 从 `6caf16f5` 接续。`proposeProductivity` 的清单模式可把单项要求紧跟在交付任务下一行，保留原有共同要求、复核和审批。缺漏或超界时走人工建稿，无新增预算或 IPC。`WorkflowPanel.tsx` 在清单模式提示输入方法 |
| [√] 三类任务 · 回执复算 | 从 `376387d7` 接续。`source.json` 的 `receiptVersion: 2` 要求每条事件从实际账本导出保存版本和指派，逐项核对审批、交接尝试、失败、改派、暂停与重开。旧格式按原有字段复验。仅更新离线导出与复验，产品接口和数据库不变 |
| [√] II、III | 从 `452f9fb0` 接续。已复现额度到期后重新预览仍可用。手选、推荐与画布证据按最早的窗口重置、宿主到期和本地有效期撤回。明确失效时不取新预览，缺失时保留原生核验。C、D 无需新增字段。 |
| [√] I、III、V · 核心契约 | B 维护 `workflow/contract.ts` 与 `host.ts` 的可选 `localFiles`。人工完成和对应事件仅记录项目内的文件名、大小和摘要，解决多来源核验不能保留实物凭据的问题。复用现有选择器和工作流命令。C 可读取本地复查计数，不需要改视觉、运行时、权限或迁移。 |
| [√] III | 从 `60cf4b34` 接续。人工完成可同时保存多份引文和最多四份仅供本项目复查的文件记录。原件由本人保留。退回保留历史并清空本次登记。重新核对仅显示本次选择的结果。 |
| [√] 三类任务与本地复验 | 从 `85c2a2a4` 接续。每例把独立复核与实跑结果登记在人工核验事件。原版样例正文曾主动列出本地文件名，新版正文只列获准交接材料。面板提示登记信息与可转交文字重叠。合成浏览器继续保持本人接续流程零轮。 |
| [√] II · 人工分工复核 | 接续 `5aa1a5a7`。未填与已填节点共用 `advise` 和现有会话观察。复核已有执行者和复核者时不自动改派，也不保留会话 ID。当前缺少独立空白会话、额度过期、请核对在途请求等按节点说明。 |
| [√] IV、V · 核心契约 | B 为 `workflow/contract.ts` 与 `host.ts` 增加只读 `Flow.methodUse?`。受限于单页历史，长流程首条记录滚出后难以追溯起始星座。沿用首条事件和既有方法校验。无新命令、写入或跨项目原文。 |
| [√] IV、V | 从 `4f79330a` 接续。接收项目的运行详情按最初保存记录展示版本与当前结构差异。撤回与再版不重写旧的起点，画布进度不带分享 ID 或凭据。 |
| [√] III、V | 从 `ef78ca2f` 接续。三例均通过原始回执到节点表单、动作与请求的逐项核对。B `5aa1a5a7` 与 C 本地 `03a62c02`、D `54d5b678` 临时组合的原生、模拟云及 Chromium 回归通过。 |
| [√] III、V | 从 `5ebb52c1` 接续。`workflow/host.ts` 核对预算变更前后计数和时间。用量不一致时补读当前流程，写入前撤下派发确认，保留暂停和对账。仅 B 线面板和既有命令的回执校验，无新命令和数据库改动。 |
| [√] III、V | 从 `463d947e` 接续。审批面板汇总当前记录的文件核对结果。相同文件名按来源分开，比对期间仍允许拒绝，版本变化后重选。只使用本次查看的内存，不写入工作流或 Universe。 |
| [ ] 验收 | 两家真实订阅的交接、独立复核与人工验收由 Human 暂停。离线的两次传输确认与程序复核不等同于真实模型复核或计费验证 |

## #91 历史工作树与基线

| 项目 | 已核对的值 |
| --- | --- |
| 独立工作树 | `$HOME/Desktop/Libravion/native-multi-agent-core` |
| 分支与审阅 | `feat/native-multi-agent-core` · [Draft PR #91](https://github.com/waynewayne893/Libravion/pull/91) · [增量文件清单](https://github.com/waynewayne893/Libravion/pull/91/files) |
| 冻结基线 | [#90](https://github.com/waynewayne893/Libravion/pull/90) · Build 686 · `integration/mac-personal-030-acceptance` · `175eaa65962408956ac41db9e66d91c719ac8e9a` |
| 四线协调参考 | `fc5a1bf0b365db4f38ec4af954fea32775a8faa7`，已验证为本线祖先 |
| 登记时本地与远端 HEAD | `0cdc9b2d05f4afb47d0ca8fe3a90cad4889849c9`，比固定输入多 12 个提交、92 个变更文件，当前提交由 `git rev-parse HEAD` 与 PR 头复核 |
| 离线验收的源码 HEAD | [`b06ee3b9a6062ad5951debf8a918f3931e93984f`](https://github.com/waynewayne893/Libravion/commit/b06ee3b9a6062ad5951debf8a918f3931e93984f) · 桌面树 `fc8a6af9142cced79161466e663faffa4cad108e`。本行所在提交仅更新交接文档。分支 HEAD 见 PR #91 |
| 构建与验证 | 本工作树独立 `node_modules`、`apps/desktop/dist` 及 `apps/desktop/src-tauri/target`。Windows 交叉输出在该 target 的 `cross-win` 下。每次使用独立临时 SQLite、日志、空浏览器目录、进程管道和系统分配的回环端口 |

　　继续本线已有成果，不重复移植 #77 至 #87 与 #89。登记时仍在验证的改动为 `workflow/tests.rs`、`workflow/tests/performance.rs`、`harness/universe-native-check.mjs`、`scripts/universe-macos-smoke.py`、`scripts/universe-macos-ui.js` 与 `scripts/check-release-boundary.py`。后面三项是接到并行指令前已有的离线 IPC 和测试入口排除检查，不涉及安装、打包、签发或更新配置。

## 目标与归属

　　以 Human 审阅的跨厂商任务为主线，复用原生驱动、权限检查、会话恢复、SQLite DAG、项目资料、额度窗口和空间投影。登记、执行进度、提交、人工验收与最终审批分开记录。未知结果不重发。接续时先读[接口契约](../MULTI-AGENT-FRONTEND-CONTRACT.md)、[复用矩阵](../MULTI-AGENT-ROADMAP.md)和[测试状态](../MULTI-AGENT-IMPLEMENTATION-STATUS.md)。

- Rust 以 `apps/desktop/src-tauri/src/` 为根。B 维护 `workflow.rs`、`workflow/`、`project_context.rs`、`project_context/`、`native_preview/workflow_access.rs` 和 `native_preview/project_context_access.rs`。引擎消费已有 App Server 与 ACP 回执，通过 `workflow_request` 和同一事务校验任务、来源、预算与派发。
- 前端以 `apps/desktop/src/` 为根。B 维护 `workflow/`、`WorkflowPanel.tsx`、工作流宿主接线、`universe/adapters/`、`universe/DesktopUniverse.tsx` 及本线的合成集成用例。`workflow/contract.ts` 与 `workflow/host.ts` 由 B 兼容扩展。保留一个工作流账本，继续用现有 Editor、Run、useRun 与 DispatchPreview。
- A 管安装、恢复、打包与信任链。C 管 Universe 视觉和对应组件。D 管原生发现、账户、运行时信任、登录和额度。B 不接管这些文件，不自建账户或视觉体系，不新增依赖服务，不修改公共迁移或发行配置。共享入口的新写入先交接口变更请求，取得对应负责人移交或由其接线。
- 只写本工作树及本线远端分支、维护 #91。无权操作其他工作树、终止其他进程、清理共享资源、合并、签发、安装或发布。个人安装与账号不可并发占用。跨线合并留给 Human 指定的唯一集成人。

## 共享边界与最小交接

| 对接方 | 已有接线、冲突位置和集成要求 |
| --- | --- |
| C · 视觉 | 从 `fc5a1bf` 保留 `Planet`、`Inspector`、`CommandCenter`、`Constellation`、`SpaceCanvas`、`podActions`、`CollaborationCards`、`Universe.tsx` 及样式中的状态和回调。C 继承键盘顺序、受控确认、模板归零和真实状态投影。图形 ID、连线、悬浮或切换视图不能派发 |
| D · 账户与运行时 | 依赖五个产品的当前能力、运行时、会话、目录版本、原生停止及订阅证据。Grok Build 仅用 Cursor 兼容入口。DeepSeek 只认 V4.1 Flash。`0cdc9b2` 在协调参考后更新了 `agentAccountModel.ts`，请 D 合入时保留可选 `incompleteQuotaEvidence?: true`，或提供等效的解析丢失标记，供 `workflow/energy.ts` 拒绝把异常读数认作可用。只影响建议，不保留原始异常值，不增加账户读取。后续写入归 D |
| B 与 D · 既有原生接线 | `runtime.rs` 向派发登记传入目的地。`native_preview/mod.rs` 观察首个 ACP 进度，`mac_personal_acp.rs` 与 `native/chat/tests.rs` 含测试侧的既有授权复核及合成用例。保留原生门禁和在途锁。新增工作流逻辑放在 B 的专属模块，不再抢写共享入口 |
| 集成负责人 | `Desktop.tsx`、`Alpha2App.tsx`、`universe/Universe.tsx` 已传递工作流宿主与建议。`Cargo.toml` 的 `64ffc29` 仅补齐跨平台测试所需的已锁定 `tempfile 3.27.0`。没有改写 `Cargo.lock`、`main.rs`、前端依赖锁或公共迁移。逐段保留双方接口，避免整文件替换 |
| A · 交付 | 本线不写 Personal 信任链。离线生产边界测试仅比对提交号与测试标记，不能当作签名、安装、回滚或验收证明。新增 SQLite 扩展表兼容读取旧记录，旧客户端不执行新增预算，严禁共用个人库并行测试 |

## 可验收状态

- [√] 从冻结输入独立建线。可编辑目标、两端进程、实例与回执、最小交接、审批、并行与恢复、项目摘录和撤回、项目预算、可解释建议、星座 v2 及跨项目方法均有合成回归。
- [√] 在协调参考上已通过前端 1,014 项、桌面边界 3 项、Mac ARM64 与 Windows GNU x64 的优化构建和测试入口检查。Windows 为交叉构建。`0cdc9b2` 的账户模型、工作流、额度与空间前端定向 250 项及类型检查通过。
- [√] 原生 WKWebView 零轮次草稿与 800 × 560 冷启动通过，两轮所有厂商启动计数为零。合成双端全链与 68 条工作流的 SQLite 负载验证通过。
- [√] `2fa191f` 的离线原生测试已推送。复核登记变化、可选回执故障和队列最小投影，工作流 114 项、资料 52 项、前端 259 项及双端链路通过。C 继续沿用 `execution.phase`，未核实的在途状态不能显示成模型已启动。
- [√] `a03661f` 已推送身份保护。列表、队列与详情复用预编译查询，8 对离线优化构建样本和 115 项工作流相关测试通过。没有修改公共迁移或依赖。
- [√] `a9ef8be` 已推送读取优化。新一轮核对覆盖任务登记与原生结果冲突、回滚、旧记录和已发布摘录。119 项工作流相关及 259 项前端定向测试通过，未改 D 的原生实现。
- [√] `0d96178` 已推送原生回执复核。独立子进程中断与五种并发场景通过，重复 20 轮未见重复登记，工作流过滤 121 项通过。
- [√] `836d509` 已推送中断及并发用例。四项异常目标反例已复现并修复，263 项定向前端测试与类型检查通过。`Command` 的 `preview.target` 类型对齐原生必填约束，不改 IPC 命令和会话历史字段。
- [√] `4707b78` 已推送目标检查。新版前端回归、基线五轮、普通目标和星座双端用例通过。离线隐藏窗口脚本在原有上限内完成协作双轮及默认双轮。没有修改正式窗口或原生进程策略。
- [√] `b06ee3b` 已推送。登记后累计涉及 40 个不同文件，均已核对归属。相对 Build 686 的[固定增量](https://github.com/waynewayne893/Libravion/compare/175eaa65962408956ac41db9e66d91c719ac8e9a...b06ee3b9a6062ad5951debf8a918f3931e93984f)共 104 项，含新增 38 项、修改 66 项。Rust 主程序 1,092 通过、12 忽略，云端组件 13 通过、1 忽略。工作流 121 项是主程序子集。前端 1,026 项及桌面边界 3 项通过。两端优化宿主通过版本和测试入口检查，Mac 隐藏协作窗口独立复测通过。详细口径、产物获取与哈希见[实施状态](../MULTI-AGENT-IMPLEMENTATION-STATUS.md)。
- [ ] 本次专项真实联测被已授权指纹与本机程序版本不一致阻止，未发出任务。按本人最新指令只继续离线验证，暂停真实联测。本人完成原生核验、共享资源空闲且授权有效后另行接续。交接和最终决定保留人工核对。不得代为授权、自动重发或改走付费接口。
- [ ] 四线联合集成、Personal 实机稳定性及后续 Windows 干净环境安装由指定负责人按授权另验。合成或交叉构建不替代这些结果。
