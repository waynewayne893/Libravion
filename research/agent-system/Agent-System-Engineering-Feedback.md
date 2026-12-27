# 复核者何时应该看到原答案

给 Kody 与 Asuka 的增量建议，关联 [#49](https://github.com/waynewayne893/Libravion/issues/49)。不改变当前 Goal 或验收门槛。**已证实特定图的预览会包含上游答案，尚无证据证明默认复核被污染，或实际判断因此出错。**

## 核对范围

集成基线 `integration/personal-mvp-s01-s02` @ `a96aa91b6ac25ba6c38860958d84385b6aa65582`。下列实现位于 [Draft #55](https://github.com/waynewayne893/Libravion/pull/55) 的 `1f0def67a4bcb18a814612e4665c9c057e0e041d`。核对 8 个提交的历史后，比较[引入工作流的提交](https://github.com/waynewayne893/Libravion/commit/25294ca6f72d11ceed34a6548db60ec837ac56e8)与该 head，下列五个文件 Git blob 相同。不能将候选功能当成已集成版本。

* [planner.rs 104–137](https://github.com/waynewayne893/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src-tauri/src/workflow/planner.rs#L104-L137) 给复杂目标生成 execute (Agent) → review (Human)，accept (Approval) 同时依赖两者。[工程模板 24–29](https://github.com/waynewayne893/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src/workflow/templates.ts#L24-L29) 也指定人工复核。人员独立可以同时允许阅读实现和测试。
* [contract.ts 7–26、59–69](https://github.com/waynewayne893/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src/workflow/contract.ts#L7-L69) 用 dependsOn 表示前置关系。节点没有逐边披露策略。[dispatch.rs 45–97](https://github.com/waynewayne893/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src-tauri/src/workflow/dispatch.rs#L45-L97) 对可投递 Agent 要求直属父节点完成，把来源、轮次、结果、证据和本节点人工上下文、引用等组装成提示，限制 32 KiB。资料不授予权限。[发送时重算并消费一次性证明](https://github.com/waynewayne893/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src-tauri/src/workflow/dispatch.rs#L153-L191)，绑定项目、流程修订、节点、会话、Agent、正文、目标印记及五分钟窗口。确认预览能防止内容被替换，不能使内容变盲。
* [tests.rs 394–430](https://github.com/waynewayne893/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src-tauri/src/workflow/tests.rs#L394-L430) 断言有直接结果且无无关答案。[macOS 合成对端](https://github.com/waynewayne893/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src-tauri/src/workflow/tests.rs#L502-L506) 将 [review 设为依赖 task 的 Agent](https://github.com/waynewayne893/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src-tauri/src/workflow/tests.rs#L535-L541)，并[明确断言复核提示含“合成回复”](https://github.com/waynewayne893/Libravion/blob/1f0def67a4bcb18a814612e4665c9c057e0e041d/apps/desktop/src-tauri/src/workflow/tests.rs#L574-L580)。这是接续的正例。这里只读源码并核对文件身份，未在 Mac 运行该测试、登录或调用真实 Provider。

## 选择披露范围

若要求重新推导，先给原答案可能让人沿用错误分母、只搜支持性证据，或将同一错误算作两票。审阅补丁时，隐藏候选反而会丢失必要证据。先标目的，再选图。

|目的|允许内容|约束|
|---|---|---|
|普通接续|必要上游成果、来源、证据、尝试和未决事项|继承资料，不继承权限|
|独立执行|同版输入、范围、判据、资源边界|独立会话和工作目录，分工不读同伴草稿。候选审查可提供待审工件并标明非盲|
|盲审或复算|仅冻结的原始材料与判据白名单|隔离会话历史、共享记忆、工具检索、链接标题与正文，排除答案、推理、评分和暗示。无法隔离时标未知|
|汇合|双方先锁定各自版本、结论、依据、方法，之后同时揭示|逐项核对输入完整性与差异，不按票数裁决。保留冲突交 Human|

## 最小落地顺序

1. 无需改运行代码。把脱敏输入做成共同节点，分别指向 produce 和 check，二者直接指向 compare。并发为 1 时也能顺序完成。两次使用隔离上下文，不把全局摘要复制给核验者。若 compare 为人工节点，人工核对两份记录。普通审阅继续沿用原图。
2. 先在工作流草稿上提供只读建议。建议接口 `advise({definition, revision, intent, sourceRefs, capabilities, limits}) → {reasons, alternatives, exposure, missingEvidence}`。当无法重排但必须先后执行时才考虑版本化扩展 `inputs[parentId] = full | evidenceOnly | orderOnly`。旧定义继续 full，orderOnly 只等待，evidenceOnly 需逐条审核且不保证盲审。未识别的受限策略必须拒绝，禁止降级成 full。新策略需由 Rust 同时落实在预览与发送，绑定修订、目的和输入摘要，更正后旧证明失效。
3. Agent System 提出任务拆分、最小团队、共享预算、上下文范围、复算和比较建议。将可接受的提案映射为已有 Proposal.definition/reasons，复用 propose、编辑、save(prior)、control、node(correct/assign/reconcile)、preview 与原生发送。宿主管项目绑定、校验、状态、审批、额度、回执、停止与未知占用。授权、验收由 Human 决定。建议层不写库、不发请求、不另建调度服务。

## 复现和待验收项

在本目录运行 `python3 -I -B verify_source.py /path/to/pinned-55` 核五个文件。用 `python3 -I -B test_bridge.py` 和 `python3 -I -B bridge.py` 检查两个离线图。第一图应报 DIRECT_RESULT_VISIBLE 与 TURN_SHORTFALL，第二图不报这两项，仍需指派。另测中间节点转述、缺汇合、环与正文不回显。未发现直接边不代表会话隔离。

宿主回归建议沿用上述 fixture。将唯一标记分别放入结果、证据、人工上下文、历史会话。普通接续应保留所选直接标记。盲审两路在汇合前均不可读对方标记，包括工具可达文件。修改输入、接收者或策略后旧预览必须拒绝。模拟未知退出不得重发。评估偏差另需在同一批已知真值任务随机切换“先看答案”和“先独立提交”，记录漏报、误报、耗时和共同输入错误。现有图测试不能估计偏差率。
