# Native Multi-Agent · MiniMax 前端实施契约 v1

## #97 增量 · 任务与交付

### Universe 生产力读模型

　　`universe/adapters/productivity.ts` 的 `projectProductivity(flow, space, panel?, now?)` 调用既有 `projectFlow`。只接受当前项目、流程及非归档绑定。`panel` 只需 `projectId, sessions, energy`。每次读数改变或到期时用当下快照重算，禁止将结果存回 Space。`progress` 取自持久版本、时间、最近事件序号、完成数及轮次。`choices` 保留角色、备用、依赖、目标、验收、偏好与预期交付，不含私有上下文。`projectBudget` 与 `nodes[id].budget` 同源。`issues` 分列不可用原因，保留停止和对账通道。

　　`nodes[id]` 带 `publicationCount`、`followUp`、`decision`、`rejectionReason`、`lock`、`delivery` 文件标识和 `energy`。未发布时不补数字，补查选项不带尚未填写的问题。未知请求的登记时间只取原生记录。候选沿用 `recommend`，先排除过期观测，再投影仅含当前 Agent 的额度窗口，不携带登录或会话资料。`details[id].allowed` 中的 `publish` 只导航到选取原文表单，真正保存仍经 `op: publish` 验证。

　　布局只绘制已指派的 Agent。`gates[]` 独立列出本流程的人工、审批和检查点，带当前状态、尝试、依赖、决定、`followUp` 与 `delivery`。按 `nodes[id].gateIds` 找到直接相邻的输入或输出，不得把补查选项当作对来源 Agent 的操作。文件只投影名称、字节数和 SHA-256。工作流人工验证与最终验收页可复查上游已选附件，间接依赖仍不进入发送内容。

　　共享接线需保留 C 的视觉与宿主增量。在 `hostWorkflow.view` 调用本投影，传入经项目校验的面板观察值。在 `workflowScope.inspect` 复读时核对同一动作集。在 `DesktopUniverse` 把核验后的 `page.action`、`page.reason` 经 `requestedAction`、`requestedReason` 传给 `Run`。只有驳回或撤销原因可编辑预填，项目、版本、节点、尝试、请求、会话及实例变化时弃用。不会自动审批。

### 布局提案转草稿

　　供 C 在 `Constellation.tsx` 确认后调用。保留本机模板入口。用当前项目和重新核对的数据调用 `await host.proposeLayout(projectId, proposal, {goal, issues, parallel})`。`proposal` 为 `parseConstellationProposal` 的当前编辑结果，`issues` 须传解析器原始问题清单，有修复或丢弃时先让本人处理并重新解析。`goal` 为本人核对的本次目标，`parallel` 省略时为 1。每个 `planet` 要有唯一 `key`、`name`、`role`、`goal` 和 `acceptance`。空白或缺失时在编辑器补齐，不从角色猜任务和标准。调用前可用 `workflow/layout.ts` 的 `prepareLayout` 本地预检。`host.problem` 可展示简短提示。

| 布局关系 | v2 草稿含义 |
| --- | --- |
| 实例 | 仅保留已核对的名称、角色、目标和验收要求。复核者用 `freshText`，需要上游。其他角色用 `plainText` |
| `dependency`、`gate` | 每条插入一次人工审批。下游只引用审批意见和证据 |
| `handoff`、`delivery` | 每条插入一个独立的人工交接。分别决定给每个任务的内容 |
| `parallel` | 不传递成果，不创建依赖。须明确允许至少 2 并发，两端互不依赖。不能保证同时启动 |
| `branch`、`delegation` | 暂不映射，保留人工调整路径。未知或损坏的连线、循环、超过 32 节点或 16 层时均拒绝生成 |

　　模板只传匿名结构。最终人工审批直接覆盖全部 Agent。宿主先用 `proposeTemplate` 核对 v2，再用 `advise` 验证填入本次任务的定义。返回 `Proposal`，目标项目内由现有编辑器打开 `{...proposal, prior:null}`。不保存、不派发，起始零轮，不复制模型、服务、备用服务、会话、位置、说明或历史授权。项目、可见方案或修订在等待期间改变就丢弃返回值。C 与集成人可在 `Universe.tsx`、`DesktopUniverse.tsx` 增加独立回调，沿用 `onProposeTemplate` 的作用域检查。已有 `collaborationWire` 仍只处理 v2 星座。

### 画布原地驳回

　　`universe/workflowScope.ts` 的 `await prepareCanvasRejection(scope, projectId, planetId, reason, host)` 供 C 的实例卡片使用。`host` 是原有 `workflow/host.ts` 的 `read`、`change`。只有已提交、待人核对、能核实本次执行身份和完整可见成果的 Agent 节点可走此接口。先核对展示状态和原生复读，只返回临时确认对象。原因去首尾空白，限 1 至 512 字符。原因不进工作流输入、模型或空间存储。

　　卡片显示 `title`、`attempt` 和 `reason`。本人明确确认驳回后调用一次 `await card.confirm(current)`。`current` 须同步检查原卡片仍打开、项目及原因未变。关闭、更换或编辑时调用 `card.cancel()`，包括复读期间。再次核对版本、指派、证据、请求、会话和实例后才用原 `node/reject` 写入。仅在下一版本的决定、事件及原请求结算相符时确认成功。若收到 `rejectionUnconfirmed`，刷新核对结果，禁止自动重发。写入发出后的取消不能撤销结果。

　　`onRequestAction(planetId, action, scope, reason?)` 仍是导航意图，不能凭原因已填写直接写入。请在 C 的明确确认环节使用上述接口，或继续传给 `Run` 供本人编辑和确认。非 Agent 的人工驳回、批准、撤销以及改派仍走原面板。该扩展没有新增 IPC 或改动视觉文件。

### 本项目成果摘录

　　`NodeRun.publicationSummary?` 对应当前项目、流程、节点与尝试。`projectId` 必须匹配，`visibility: 'project'` 表示仅在当前项目资料中可见，不自动发给 Agent。`sourceState` 由源流程与节点的验收状态得出。`accepted` 仍需核验原会话、原文和前置引用。`invalidated` 表示源流程已失去验收，即使资料尚在也不能用于新交接。

　　`count` 为仍是原版本的条数。正数才保留兼容的 `publicationCount`。`withdrawnCount` 为当前已删除的条数，`supersededCount` 为当前已修订的条数。`items[]` 最多列 24 个最近发布的 `{entryId, version, state}`，状态有 `current`、`withdrawn`、`superseded`，只标识原版本，`truncated` 提示超出。`canWithdraw` 表示仍有原版本可到项目资料中复核删除。删除走已有 `project_context_request` 的 `delete` 与 `previous` 版本校验，不赋予画布写权限，保留历史，也无法收回已发送的内容。

　　C 使用 `projectProductivity` 的 `nodes[planetId].publicationSummary`。仅当一条当前记录可唯一定位时，另给 `publication` 的 `entryId`、`version`、`source` 和 `count`，用于现有 `excerptSources`。不把多条记录挤进一个条目，不返回正文或 `stamp`。旧宿主可能只给条数。`publicationsUnavailable` 时省略整组信息。资料版本可在工作流版本不变时改变，复读时一起更新。项目不匹配应清除投影，缺少权限结论时不推测拒绝原因。

### 已验收星座与方法库

　　`Flow.methodUse?` 来自第一版保存事件。`id` 与 `edition` 标识起始方法。原分享仍可核对时，`scope` 为原先确认的场景或 `null`（通用），`structure` 为 `matching` 或 `modified`。仅比较角色、独立复算关系、依赖、并发与交付类型，不表示输入、执行者或验收意见相同。当前无法核对时为 `unavailable`，不返回场景，不据此宣称已撤回。可在流程版本不变时刷新。`progress.methodUse` 仅带版本、结构结论和可核对的场景。此字段不发起读取其他项目对话、复用或派发。

　　`methods.share` 的可选 `constellation { edition, scope }` 须由 Human 在核对结构后选入，未选时保留旧版清单。`methods.library` 列出当前有效的结构、适用场景、交付类型和本项目至多五次使用记录。源流程引用仅返回所属项目。撤回后再分享递增版号。`methods.apply` 用接收项目的 `origin { id, edition, stamp }`、目标、最终验收条件及本项目填写的节点参数生成零轮草稿。无原项目正文、凭据、会话和派发权限。保存时重新核对 `origin`、拓扑与交付类型，结构已改可解除关联。首次事件保留 `methodOrigin`，撤回不删除已保存的本地流程。

　　`methods.apply` 可选 `parameters: Array<{ step, text?, acceptance? }>`。`step` 从 0 开始，同一位置只可出现一次，限人工或 Agent 任务。成对复算在界面明确列出两侧，调用方须同时提供两个不同位置、相同输入与相同验收条件。不得从旧版 `input` 单边扩写。每项至少一段非空内容，输入至多 4,000 字符，验收要求至多 1,000 字符。仅一项输入时沿用 `input`，不得与非空参数列表同时使用。切换节点保留表单，清除只移除本项，复算两侧共同清除。参数只用于新项目草稿，重新分享时不带出。历史按本项目与首次事件中的完整 `origin` 核对，点击历史记录按当前项目重读。

### 按当前任务核对输入来源

　　`nodes[planetId].inputReferences` 为该任务已选的 `{id, version, mode}` 列表，不含正文与 `stamp`。材料显示标识仍使用 `note-` 前缀。直接发布的 `publication` 另带 `flowId, nodeId, attempt`。`source` 是可读名称，不能用于匹配。多条、来源失效或无法确定唯一当前版本时使用 `publicationSummary`，不补造单条来源。

　　用户在接收节点选择核对时，调用 `await host.inputSources(projectId, {id, revision}, node.id, node.inputReferences)`。只有流程、版本与接收节点发给已有命令。Rust 重新解析保存的引用并核验来源、验收与上游。返回 `{projectId, flow, nodeId, checkedAt, items}`。每项为已选引用及 `sources[]`，每个来源仅给 `entryId, version, flowId, nodeId, attempt`。直接引用匹配条目和版本，项目摘要可以有多个不同的原始条目。人工笔记与跨项目方法没有本项目的工作流摘录来源，不显示原项目标识。

　　从接收任务展示来源链，避免按当前空间反推所有引用者。发布发生在源流程完成后，引用者往往属于后续流程。显示本次核对的时间，变更项目、节点、版本或读取失败时丢弃结果。该快照不证明曾向厂商发送，也不替代预览、输入确认或派发前复核。

### 普通执行任务由本人接续

　　面板和 `projectProductivity(...).nodes[planetId]` 读取 `canTakeOver`。缺失时不可操作。只有当前版本的普通执行任务可以申请。节点须首次等待发送，或已有确定失败记录。收到回复时需要能核对的驳回决定。工作流内有未结算的请求、全局暂停、重试次数不足、独立复核或盲算、委派任务、节点附有项目资料、缺少最终总审批或接续会破坏独立性时不提供。原生宿主重查上游、身份和账本。

　　本人确认后，由工作流面板发出 `{op:"takeOver", flow:{id,revision}, nodeId}`。确认仅改变所选任务的执行者，保留任务 ID、目标、要求、交付类型、依赖和预算。该节点不再派给 Agent，分配偏好退出。原预览失效，原请求、已经使用的轮次与决定保留。恢复和提交人工结果是后续两个操作。剩余复核、审批和发送确认仍需分别完成。

　　`continuedFrom={agent,state,attempt}` 由同一次保存的接续前后两条事件核对，`state` 为 `waiting` 或 `failed`。历史可能超出当前页。原请求不属于新的人工交付。接续任务保留在 `gates`，按旧任务 ID 关联依赖。仅在当前读模型中解除原星球绑定，审批和其他映射不变。C 从面板打开确认入口，不能根据剩余预算自行生成接续操作。

### 独立会话与手动交接

　　`projectProductivity(...).nodes[planetId].needsNewSession` 表示复核或双盲复算要求。`SessionChoice.empty` 只在可核对时给出。已知有对话的会话不能用于这些节点，未知的仍需原生宿主在预览时确认。普通节点可以延续已有会话。

　　手选和推荐共用 `matchesSlot` 与 `matching`。有额度快照时，先核对项目、唯一运行时、目录版本和目标模型，再取对应组的读数。受限、过期、未来采样或窗口时间异常均阻止预览和确认。到期取宿主期限、采样有效期与窗口重置的最早时间。新证据到达后重新预览。读数缺失仍提示额度未知，发送由原生宿主核验。MiniMax Code 继续要求当前订阅证明。选择、会话使用情况、预算、目标组读数或时效变化后重新预览，无关模型组刷新不改变当前选择。确认时再次核对时效。Agent 连接和计费仍由原生宿主裁决。

### 算力窗口的单行摘要

　　`nodes[id].energy.quota` 只描述当前实例。`label` 为厂商额度组，`state` 与工作流面板共用判据，`observedAt` 为观测毫秒时间。`source` 只在收到已核验来源证据时出现。只有组内所有窗口明确报告相同重置时间时才返回 `resetAt`，读数过期时间不代替重置时间。

　　有执行记录时核对模型、运行时和目录版本。尚未执行时，当前实例的全部可用模型必须属于同一组。跨组、读数重叠、过期、运行身份不明时省略单行摘要，明细仍按 `slots[].samples` 的实际读数显示。`suggestion` 指向的是候选，不用于填写当前模型、额度或授权。C 可直接交给 `readEnergyEvidence` 和 `xrayWindow`，随账户、模型、额度或时间变动重算，禁止保留过期快照。

### 事件记录的连续读取

　　`read` 继续返回最近 128 条事件。需要更早记录时，用当前页第一条的 `seq` 调用 `host.earlierEvents(projectId, {id, revision}, before)`。返回 `{projectId, flow, before, events}`，按原序号升序，排除游标本身，最多 128 条。首条为 1 时结束。同一次保存可产生时间相同的多条事件，不能用时间排序或重新编号。

　　版本变化后丢弃已读的旧页和未完成的响应。缺页、游标无效或核对失败时停止翻页，从当前流程刷新。该操作不保存、不派发、不更改待确认预览。原始事件可能含已选材料，仅供受控的任务面板使用，不保存到空间。

### Universe 按原序号回放

　　`projectProductivity(...).timeline` 为只读投影。`events` 保留原始 `seq`、`eventId`、`at`、`label`、`state`、`nodeId`、`attempt` 和当时的 `agent`。未匹配、已改派、人工或流程事件的 `planetId` 为空，仍保留其序号。时间 0 表示未报告。非连续记录或失效的范围返回空投影。不能把详情中的最近 8 条当成完整历史。

　　C 从 `universe/adapters/replay.ts` 使用 `replayCursor(timeline, seq)` 固定所选序号。用 `frameAt(当前时间线, 游标)` 取 `{event, planets}`。空间、绑定、项目、版本或序号不再匹配时返回 `null`，应退出回放。留在历史视图时禁用所有写入，不叠加当下的额度、批准、工具或会话状态。请求登记事件的 `running` 只表示已占用，缺少独立的运行证据时星球维持 `unknown`。

　　`earlierBefore` 有值时先为该序号取游标，再用上节的 `earlierEvents` 读取。响应返回后把此时的最新投影、原游标、响应交给 `withEarlierEvents`，仅接纳非空返回值。旧页附加到前端时已选序号不变。不可存入空间或由此生成派发凭据。

### 人工核验的本地文件

　　`node` 的 `action: "complete"` 可附 `localFiles: Array<{name,bytes,sha256}>`，限 Human 自行提交结果，允许同时提交 `citations`。至多 4 个不同名的文件，每份至多 16 MiB。不保存路径、原件或摘录。与显式转交的 `handoff.material` 独立，不进入 Agent 提示、方法、项目摘录或复用草稿。未选文件时省略此字段，旧记录按原规则核验。交付文字和引文仍可转交。面板会提示其中完整重复的登记文件名或校验值，不作自动脱敏。

　　`NodeRun` 和 `WorkflowEvent` 以同名字段保留本次登记。核验依据绑定当前流程、节点、尝试和人工决定。退回后旧记录只留在历史。当前节点、后续人工检查与最终审批可在本机重新选原件比对。匹配只证明本次选中的文件与登记值一致，不能替代内容验收。流程版本或复查对象变化即清除比对状态。`gates[].localFileCount` 只为有效的已完成人工节点给出数量，画布不接收登记明细。

　　有审批权限时，审批意见旁汇总各来源在本次查看中的文件比对。未选择或名称未找到记为未核对，内容不同、重名歧义、不可读取分别提示异常。比对期间暂缓批准，保留拒绝与补查入口。核对结果不改写审批意见，不跟随回执或方法传播。

### 人工选定交接

　　`node` 的 `action: "complete"` 允许人工节点在独立结论 `text` 外增加可选 `citations: [{sourceId,sourceAttempt,excerpt}]`。每个来源限一段连续原文，仅限当前已验收的直接 Agent 依赖。上限 5 个来源，每段 1,000 字，合计 4,000 字。保留原换行。手动提交与 `handoff.material` 为不同操作。发送预览只在直接输入中附加「人工选定引文」，不递归转交证据、文件或会话。该项同存于节点与完成事件，退回后须重新选择。`projectProductivity` 的 `citationSources` 只给来源与尝试。未声明则沿用原有交付。

　　`projectProductivity` 的 `nodes[planetId].recipients` 和 `gates[].recipients` 按当前定义列出把本步结果作为直接输入的 Agent 任务。每项仅含 `id, title, agent`，`agent` 为空表示待指派。间接依赖、人工审批、备用服务与会话不在本表。已完成步骤重新指派后的当前名单不能证明历史发送。任务面板按直接接收方和来源尝试清除失效的交接草稿。发送仍须核对本轮全文、证据与实际会话。

　　旧 `handoff` 可增加 `material { acceptance, files, diff? }`。`excerpt` 和可选 Diff 须是已验收回复的连续原文。`evidence` 仍按引用白名单验证。`NodeRun.handoff` 及历史事件包含来源节点、尝试和已确认材料。每次最多 4 个文件，逐个由系统选择器读取，单个上限 16 MiB。仅文件名、长度、SHA-256 和手选的 UTF-8 摘录（每份最多 1000 字）随交接保存。下游预览显示发送全文。文件为人工提供的引用，重新选择文件比对的结果仅对本次查看有效。没有读取路径或自动打开文件的命令。多行选择按原始文本偏移取回 CRLF，粘贴后只对唯一匹配恢复换行。完整文件摘录与空文件在提交和派发预览时复核摘要，部分摘录须另选原件核对。同一次交接可多选复核。仅同名唯一且大小匹配的本机文件会读取内容，不读取额外文件，也不会将原件交给宿主。重新选择、切换任务版本或来源尝试会清除旧核对结果。核对不触发验收。

### 目标与分工

　　草稿指派完毕仍可调用 `advise` 复核。`suggestDraft` 的 `assigned` 只供本次查看，按节点给出当前可匹配的模型、读数状态或待核对原因。`picks` 仅含未指派项。复核不改写已选 Agent，不保留会话身份或预订轮次。更改计划或过期后须重新核对。

　　`proposeProductivity { goal, domain }` 读取自然语言，`domain` 可空或为 `software / empirical / research`。本地规则有歧义时提示手选。规划者、执行者、复核者、协调者经人工选择资料再接续。`advise { definition }` 复用项目预算与原生排序，返回本项目的 `tasks[].routes`。编辑器按当前会话、账户、运行时、独立性和额度筛选，最多显示一分钟。在同层有并发余量时优先分散有额度证据的候选。同一条可用空白会话最多计入一个复核或盲审节点，手动指派优先计入。当前会话数量不足时显示部分建议，草稿不绑定会话。遇到复核冲突会在限定次数内改选未指派节点，未找到完整分工时保留部分建议供人核对。只在明确选择后填入空缺 Agent，保留已有指派。未知额度须另核，不带入模型切换、工具或费用权限。

　　按清单交付时可另传 `splitItems: true`。共同目标在前，随后用连续编号或同一种项目符号逐行列出 2 至 4 项。生成 5 至 7 轮、默认串行的草稿。每个 `produce-N` 后有 `share-N`，串行时选择的材料会同时传给下一执行者与复核者。所有 Agent 可见总目标，勿在清单中写入私有材料。只有响应提供 `parallelItems`、宿主核对完整依赖、本人确认各项独立且未改稿时，才可一键移除上一项交接到下一执行者的边，并发上限改为 2。仅编辑器持有的 `parallelSources` 从核对过的人工节点推导。复核、原件核验与最终审批均保留。未传该选项仍按原四轮生成。支持在目标中单独写一行「验收标准：内容」。行首也接受「验收要求」「验收条件」或英文 `Acceptance criteria`。使用中文或英文冒号。执行、复核、验证、汇总和审批各自追加该条，仍保留场景要求。重复、内容为空或合并超过每步 1,000 字时请修改目标或手动建稿。

　　清单模式允许在单项任务的下一行写 `本项验收：标明样本窗口`，也接受 `Item acceptance: ...`。每项至多一行。执行与人工交接仅追加该项要求，独立复核、实际验证、汇总与终审按编号保留所有单项要求。共同标准仍按原有节点分配。各处为可独立修改的提案文本，人工修改后需一起核对。所有 Agent 均可见总目标，包括清单的完整原文。无对应任务、重复、空白或超过节点上限时提示修订或手动建稿，不截断、不增加轮次。

### 声明与决定

　　`NodeSpec.outputs?` 是可编辑的预期类型列表，取值见 `workflow/contract.ts` 的 `outputNames`。它与目标、直接输入和验收条件共同绑定到预览和决定。只有人工或 Agent 任务可以声明，留空沿用旧版摘要。文件真实性仍需核验。

　　`NodeRun.state` 表示任务，`execution.phase` 保留旧显示阶段，`execution.attemptOutcome?` 是该请求的持久记录（`running / unknown / done / failed`）。例如厂商已回复但人驳回时，分别为 `failed / failed / done`。`decision?.kind` 区分待核对、验收、批准、驳回和撤销，后两者带 `reason`。重试清除本次关联，原 `WorkflowEvent.rejectionReason` 随原请求和尝试保留。缺字段不推断通过。动作仍以最新 `allowed` 和原生复核为准。

　　基线为 [Build 686](https://github.com/waynewayne893/Libravion/pull/90) 的 Spatial Pod。接入进度见[实施状态](MULTI-AGENT-IMPLEMENTATION-STATUS.md)。以下标识为合成示例。编译以 `apps/desktop/src/workflow/contract.ts` 为准，运行以 Rust 校验过的响应为准。

　　[本次核验的前端](https://github.com/waynewayne893/Libravion/tree/b06ee3b9a6062ad5951debf8a918f3931e93984f/apps/desktop/src)沿用 `fc5a1bf` 的视觉接线。集成时请同时保留后续的额度异常标记、观测失效降级和 `4707b78` 的预览目标约束。8 个示例按严格 TypeScript 配置编译通过，22 个操作名与原生定义静态一致。具体可执行性须逐项读取宿主回包。

## 文件边界

| 负责人 | 相对 apps/desktop/src 的范围 | 内容 |
| --- | --- | --- |
| C · Gemini 与 MiniMax | universe/Planet、Route、Inspector、CommandCenter、Constellation、SpaceCanvas、podActions、universe.css 及视觉组件 | 保留 Pod、抽屉与键盘交互，消费投影，转发用户意图，缺回调时降级只读 |
| B · 核心线 | universe/DesktopUniverse.tsx、adapters、工作流宿主接线、workflow/、WorkflowPanel.tsx | 会话选择、校验、轮询、宿主回调、草稿与执行面板。B 维护 workflow/contract.ts 和 workflow/host.ts |
| B · 原生工作流 | ../src-tauri/src/ 下的 workflow、project_context 及各自的 native_preview 访问模块 | 权限、预算、状态迁移、源记录、回执与 SQLite 事务。没有画布专用派发入口 |
| D · 原生接入 | 现有账户、连接、运行时信任、会话与额度模块 | 提供可核对的运行身份、原生能力与额度证据。视觉组件不读取账户凭据 |
| 共享入口 | Desktop.tsx、Alpha2App.tsx、universe/Universe.tsx 及原生注册入口 | 保留已有接线。新增改动按[并行登记](parallel/TRACK-B.md)先协调写入权 |

## 从画布到宿主

　　视觉组件保留三个入口。宿主组合层附上当前空间、项目、工作流版本和节点映射。换空间、换绑、权限变化或读取失败不得沿用旧观察。布局存储不得写入令牌、派发全文、事件原文或运行时凭据。

| 回调 | 允许的下一步 | 禁止行为 |
| --- | --- | --- |
| `onRequestAction(planetId, action)` | 解析唯一 nodeId，核对项目、工作流、版本、节点与执行者，重读后打开操作。只接受 allowed 内的动作 | 用星球名、备注模型、布局线、历史会话或 fixture 派发 |
| `onRequestControl(control)` | 绑定项目和流程，仅接受 controls 内的启动、暂停、继续、停止。停止需确认 | 启动即发送、暂停即取消、把停止申请显示为进程退出 |
| `onProposeGoal(agent, goal, review?)` | 主 Agent 只作候选。按本地规则生成可编辑计划，另行保存、启动，发送仍须逐次预览 | 代选账户、自动提交、计费规划、由文本产生权限 |

　　回读失败、版本落后、项目变化、歧义映射、错配的 Agent 或失效会话应关闭对应动作。保留刷新、定位和查看事件。远端结果未知时不得重发。仅在两端映射到同一工作流且真实 DAG 存在对应依赖时展示运行路线。

　　Wave 3B 的 `DesktopUniverse` 复用桌面 `workflowHost: WorkflowPanelProps`。`UniverseView` 在上述回调后附 `WorkflowScope`，规划还可指定 `review`。`onOpenWorkflow(scope, handoffFrom?)` 只打开经复核的账本或唯一待交接人工节点。“按任务新建空间”仅从已指派的任务建图。审批、交接和未指派任务始终在任务面板可见。布局操作不修改任务。

　　`observed {id,projectId,revision,state,watch}` 由只读 adapter 提供。会话导航重读并检查同项目、同执行者、同尝试和请求，拒绝归档与歧义。两端之间唯一明确的人工中继可显示为 gate。静态自绘线仅为 planned。`handoffNodeId` 仅代表唯一已就绪的直接人工交接节点，实际写入仍需在详情页选取原文。活动视图每 3 秒串行读一次绑定账本，后台、关闭或弹出完整运行页时暂停画布轮询。

## 状态与身份

| 数据 | 值与含义 |
| --- | --- |
| Flow.state | `draft` 草稿、`active` 可调度、`paused` 暂停新派发、`stopping` 等待在途回执、`stopped` 已停止、`failed` 失败、`unknown` 待对账、`done` 全部节点完成 |
| NodeRun.state | `pending` 待排、`blocked` 等待依赖、`waiting` 等待指派、派发或人工操作、`running` 在途、`submitted` 宿主已收成果待验收、`done` 已验收或人工完成、`failed`、`unknown`、`stopped` |
| NodeRun.execution | 可选。以项目、Provider、运行时和会话区分实例，以工作流、节点、尝试、请求区分轮次。`dispatched` 为本地宿主已登记，`running` 需原生确认或进度。没有观测时只报在途，不推断模型开始或计费成功 |
| WorkflowEvent | 按 seq 排序，time 为毫秒。以 nodeId、attempt、requestId、sessionId 追溯。徽标不能代替原始回执和验收条件 |
| 模型与权限 | 产品 ID 仅有 codex、antigravity、deepseek-harness、minimax-code、grok-build。后者沿用 cursor-agent 兼容入口。旧别名仅可回看。DeepSeek 只接受账户目录核实的 V4.1 Flash。工具、费用、重置时间缺失时显示未知 |

## IPC 与合成示例

　　复用 `workflow/host.ts` 的 `invoke('workflow_request', { projectId, request })`。项目必须等于宿主当前选择。以下请求彼此独立，真实版本号须逐次从响应取得。

```ts
import type { Command } from './workflow/contract'

const projectId = 7
const flow = { id: 23, revision: 6 }
const examples = [
  { op: 'list' }, { op: 'read', id: 23 },
  { op: 'propose', goal: '整理两段材料，分别列出来源' },
  { op: 'proposeReview', goal: '独立核对测量结果' },
  { op: 'control', flow, action: 'pause' },
  { op: 'node', flow, nodeId: 'produce', action: 'accept',
    text: '核对后为 41', evidence: [], agent: null },
  { op: 'handoff', flow, nodeId: 'share', sourceId: 'produce',
    excerpt: '41', evidence: ['worktree:sample'] },
  { op: 'preview', flow, nodeId: 'review', sessionId: 'local-2',
    target: { runtimeId: 'fixture-acp', model: 'fixture-model', effort: null, catalogEpoch: null } }
] satisfies Command[]

export const packets = examples.map(request => ({ projectId, request }))
```

- `proposeReview` 返回可编辑的执行、人工交接、异厂商复核、最终批准四节点定义。默认无指派、两轮、串行、120 分钟、无重试和委派。`handoff` 仅接受唯一上游已验收成果中的连续原文，另附人工选择的证据。改写摘要走人工 `complete`。复核必须使用新会话。
- `NodeRun.execution` 含 instanceId、runtimeId、model、effort、catalogEpoch、protocol、phase、registeredAt、settledAt。App Server 用原生轮次 ID，ACP 用首次进展区分 running 与 dispatched，结束后区分 submitted、accepted、failed、stopped 和 unknown。实例标识不可用于寻址或授权。
- `save {prior: Ref | null, definition: Definition, requirements?: Requirement[]}` 只保存草稿。`control {flow, action}` 在传统工作台另支持删除草稿。
- `node {flow,nodeId,action,text,evidence,agent}` 支持 complete、accept、approve、revoke、reject、retry、rework、assign、correct、reconcile、stop。验收提交原文，驳回与撤销须记录原因。`dispatch` 只打开交接面板，不能传给 node 充当发送。
- `preview` 请求必须携带 `target { runtimeId, model, effort, catalogEpoch }`。Codex 的目录版本为非负安全整数，ACP 为 null。DeepSeek 只允许已核实的 Flash。`SessionChoice.target` 在历史或不可用会话可为空，`available` 单独为真不足以预览或推荐。不要从星球标签补齐目标。
- `preview` 的原生回包含 agent、sessionId、完整 prompt 和 digest。`host.preview` 把发起时的目标快照附到 `DispatchPreview`，回包如另带目标须完全一致。确认前再次比对当前会话、模型、推理选项、运行时及目录版本。reviewInputs 为真时独立确认并绑定 reviewedInputs = digest。预览 5 分钟内一次有效，工作流变更、重启或同节点重新预览后作废。
- `Handoff → useRun → Desktop.dispatchWorkflow → resolveDispatch → ProviderDriver` 复核当前目标，传 `WorkflowBinding {projectId, flow, nodeId, digest, reviewedInputs?}`。正常完成先为 submitted，验收由人记录。流式末帧、关闭窗口或成功返回均不能代替验收。
- `projectBudget {}` 返回 `{projectId, revision, updatedAt, stamp, limits, usedAgentTurns, outstanding, unknown, blocked}`。`limits` 为空或 `{maxAgentTurns, parallel}`，unknown 是在途的一部分。`setBudget {stamp,change}` 使用刚读取的摘要与 `{kind:"limit",maxAgentTurns,parallel}` 或 `{kind:"remove"}`，须先展示影响、人工确认，再刷新。跨流程设置可改变派发资格，即使流程 revision 相同也要清掉旧预览。
- `Flow.projectBudget?` 和 `DispatchPreview.projectBudget?` 仅在设置项目总上限时出现。`budgetUnavailable` 或 `blocked` 禁止派发。工作流预算不覆盖普通聊天，不能代表任何厂商的余额。
- 预算面板发现项目用量或配置与流程不一致时重读详情，暂停中的流程也会刷新。写入 `setBudget` 前撤下已有发送确认，期间可暂停、停止和对账。设置或移除上限的同一事务不会注册或结算任务，返回值的已用、在途、待核对计数必须保持，修改时间不得回退。结果不明时只读回状态，不重发写入。
- `NodeRun.followUp? {sourceId, auditors}` 仅在可以补查的审批点出现。`followUp {flow,nodeId,sourceId,mode,question,excerpt}` 用 `human` 补证或 `auditor` 追加异厂商复核。仅唯一末端 Agent 的已验收连续原文可入选。候选为结构上允许的服务，需结合会话就绪状态，复核仍需新会话和确认。原审批保持阻塞。初始双 Agent 草稿为人工补证留出两层，不增加轮次。
- `publish {flow,nodeId,excerpt}` 仅限已完成流程的已验收 Agent 成果。截取连续原文并人工确认，存入本项目的版本化资料。`NodeRun.publicationCount?` 是未修订摘录的数量，使用前仍须校验。项目历史可显示 `publication? {flow,node,attempt}`，仅供追溯。
- 包含项目资料的根节点也须核对 `reviewInputs` 并绑定本次预览摘要。旧界面缺少确认时应停止，不能把预览降级成普通聊天。
- `projectNotes / readNote` 使用 id、version、stamp 和 full/extract。共享区读 `project_context_request`。只发送明确选择的资料，复算分支使用相同输入，禁止在同伴完成前传播单侧答案。普通复核可读已批准的交接内容。
- `queue` 由 `workflow/Queue.tsx` 单独读取，`relay` 由 `workflow/relayProtocol.ts` 处理。两者沿用 `workflow_request`，无需新增公共命令。
- `isolate` 仅记录未知请求及原因，保持锁与占用。`delegate` 只能确认已有建议摘要，受预算、深度及独立性限制。

## Energy 分配建议

　　`WorkflowPanelProps.energy?` 由 Desktop 的已有快照生成，仅在当前项目使用。`slots[]` 按五个产品 ID 展示连接、目录、恢复能力、可定位取消凭据的会话数和窗口证据。界面不得写入账号、授权、私有会话和运行时标识。不得为渲染主动连接、刷新厂商或派发。

　　`save` 的 `requirements` 每项含 `nodeId`、`complexity`（routine、standard、complex）、`preference`（balanced、planning、economy），可选 `candidate {agent,model}`。`host.save` 从 `NodeSpec.energy` 拆出该数组，省略或空数组表示无偏好。读取时按节点回填。`requirementsUnavailable` 表示旧偏好失效。偏好仅代表人工意愿，无价格保证，不进入提示和权限。

　　`NodeRun.routes[]` 增加 `accepted`、`reviewed`。验收率分母仅包含同一请求上有明确人工决定的回复，取最后一次，撤销计未通过。平均用时按登记到回复回执计算，可能包含离线中断。统计范围为项目内各服务最近 32 次结算。无有效分母显示未知。

　　`recommend` 先核对范围、独立性、负载、预算、时限和可选会话。新会话复核必须有空记录。匹配的有效额度优先，再看人工标定的模型，最后沿用 Rust 的主备及历史排序。额度未知会明确提示。已受限、到期、跨运行时或冲突的候选不获相应额度推荐。只填写 Agent，实际改派、模型核对、预览和派发均独立确认。支持的来源为 Codex 常规订阅与 Antigravity 对应模型组。MiniMax Code 仍无额度读数。仅在 D 的订阅和当前目录预检通过时作为候选。`EnergySlot.subscriptionCheckedAt` 只供工作流本地重核，单位秒，不进画布和持久化。证明失效、刷新或会话变更时取消旧预览，实际发送仍由原生宿主重新检查。窗口不相加，最晚 60 秒或遇到更早的重置时间即失效。

　　五个产品的能力与四个工作流路由分开显示。Grok Build 通过 Cursor 兼容入口定位历史。Agent 同步目录缺少当前模型或同名多项时不建议该模型。Codex 和 Antigravity 若提供统一回执，须与 `codex/account/read` 或 `agy/usage`、刷新状态、时间和本轮实测相符。对解析时被丢弃的异常额度字段仅保留不完整标记，不允许降级为旧版有效读数。隔离未知请求不释放并发名额。

## 星座布局与协作模板

　　`Constellation` 的 v1 布局保留本机显示文字。跨项目导出和导入重新编号，只保留已知产品、角色、有限坐标及关系类型。用布局替换空间会解除工作流绑定。v2 通过 `CollaborationCards` 独立预览，只能进入编辑器。两者继续使用按项目分隔的模板存储和手动 JSON 交换。

- `onCaptureTemplate(scope)` 只出现在当前已完成的流程。提取及确认保存各核对一次空间、版本和回执。`captureTemplate {flow}` 返回 `{projectId,flow,template}`，仅 `template` 可导出。源流程须有覆盖所有任务的人工最终审批。
- `onProposeTemplate(template,goal,scope)` 调用 `proposeTemplate {template,goal}`。新目标来自本次输入。返回 `{projectId,definition,reasons}`，核对依赖、初始轮次、指派和输入后显示草稿。未点保存时不建流程。保存后仍无法启动，需亲自核对权限与预算。
- 外层 `{format:1,version:2,collaboration:{steps,policy}}`。`dependsOn` 与 `blindPeer` 均为从零开始的结构序号。任务类型、角色、文本或全新会话能力、人工输入用途为封闭枚举，由宿主生成目标、交付和验收标准。拒绝未知字段。无项目内容、授权、产品指派、会话、实例或原编号。
- `workflow/collaboration.ts` 的 `reviewTemplate()` 是四节点合成示例。`policy` 保留 1 至 4 的并发上限，固定 0 轮、0 重试、120 分钟，关闭委派、工具与额外计费。结构有效不代表已执行，导入者仍需自行审阅。已复制到外部的匿名结构无法远程撤回。

## 项目间的脱敏方法

　　`workflow_request` 的 `op` 为 `methods`，`action.kind` 决定操作。仅限同一台设备的本地数据库。共享者查看原项目，接收方只读经确认的通用步骤。

- `prepare {flow}` 返回 `{projectId,flow,stamp,items:[{id,text}]}`。`share {flow,stamp,selected}` 只接受该次清单中按原序勾选的主题，重新验证原流程与回执。每个流程最多一份有效授权。
- `owned {offset}` 返回本项目的共享状态，`withdraw {id,stamp}` 由来源项目确认。`browse {query,offset}` 仅从其他项目列出可用项，按 12 条分页。接收项限定 `id,version,stamp,category,source,body,extract`，不含来源项目、任务编号、日期、目标、厂商或原始成果。
- 在「项目资料」选材处主动查找，按 `projectNotes` 绑定当前接收项目、版本与摘要，只允许全文。预览、登记和发送前重复校验。撤回后旧引用不可继续派发，已发送文字不能追回。星座公共导出不包含方法引用。

## 并行集成

　　[Track B 登记](parallel/TRACK-B.md)列出文件归属和已有接线。C 从 `fc5a1bf` 继承 Universe 状态及回调并负责后续视觉。B 维护本契约和工作流 IPC。D 维护账户及运行时契约，需保留 `0cdc9b2` 引入的可选 `incompleteQuotaEvidence` 或等价信号。后续跨界变更由相应维护方确认。不得用演示状态覆盖真实回执。

　　离线验证分为两组。`universe-macos-smoke.py --multi-agent` 用临时个人配置和真实 IPC，禁止全部厂商启动。`universe-native-check.mjs --template --follow-up --profile` 用 Chromium、隔离管道和合成双端，计时只读取同一流程。两者的回执不得互换，测试入口不得进入生产宿主或打包资源。

　　隐藏窗口联测会检查当前项目行的 `aria-current`、工作流和节点选择框的实际值、零轮次草稿的焦点与禁用态。选择器或文案改变时应同步对应的离线用例。不要仅以按钮已点击、动画已结束或等待时间已到作为成功。

## 宿主异常与恢复

　　可选 `executionUnavailable?: true` 表示同一工作流的执行观测无法核对。此时不返回任何 `execution`，不允许 `dispatch`，也不推荐接棒。保留在途请求、停止、对账与已用轮次。`publicationsUnavailable?: true` 时省略整组 `publicationCount`、`publicationSummary` 与单条来源，界面保留已验收结果并隐藏新增摘录入口。旧记录缺少观测时只显示在途，不能凭登记推断已开始执行。队列仅在有证据的在途 Agent 项返回 `executionPhase?: 'dispatched' | 'running'`，不含会话和运行时详情。进度更新本身不需要改变工作流版本。

　　列表和详情每次读取都重查本项目的持久记录。客户端不得缓存验收结果作为授权，路由统计只随具有 `assign` 的节点返回。列表中 `unavailable: true` 必须显示为待核对，不能视为不存在。

　　新派发将目的地与请求摘要放在已有登记事件的 `decisionScope` 中，用于宿主核对。该字段不能启动、恢复或授权任何操作。Codex 回执须对应登记的运行时、模型和请求的推理选项，ACP 同时核对请求前缀与原有会话回执。身份不一致保留在途占用并等待核对。`executionUnavailable` 时同时收起 `accept` 和摘录入口，历史原文可查看。

　　异常退出后先读 `projectBudget` 和工作流详情。未知结果继续占用会话与并发，不复用重启前的预览。对账发现原始回执后只回到待人工继续的状态，仍需独立验收。多处操作同一任务时以原生登记结果为准，界面不能因超时自行重新发送。

## 验收条件

- 同项目切换工作台与空间、关闭重开空间，核对相同 revision、attempt、requestId、事件和成果。缩放与拖动不触发派发。
- 空项目、fixture、错项目、孤立布局线、重复节点、无效回包、过期预览和更换模型均安全降级。
- 目标可编辑，创建后只出现草稿。启动、暂停、继续、停止均可复查。进行中能定位、回到正确会话及查看未决请求。
- A 提交、人工验收、摘录、B 独立新会话预览与确认、B 提交、人工最终批准。未选原文、私有会话和授权均未传给 B。
- 新增按钮与链接显式声明 `tabIndex={0}`，在 WKWebView 中可用键盘到达。复验 `node apps/desktop/scripts/ensure-focus-order.mjs --check`。
- 800 × 560 与 1280 × 800 可操作，长内容可滚动，关闭弹层后回到原空间。合成验证与真实订阅回执分列。
