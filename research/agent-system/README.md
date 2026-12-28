# Agent System · 可独立运行的任务规划与接续工具

只需 Python 3.11+ 标准库。命令从仓库根开始。复制本目录也可独立使用。没有自动派发、账户探测、产品依赖或后台服务。

```sh
cd research/agent-system
python3 -I -B planner.py example.json --policy minimum
python3 -I -B planner.py example.json --policy fastest
python3 -I -B bridge.py
python3 -I -B -m unittest discover -s . -p 'test_*.py'
python3 -I -B baseline/test_relay.py
python3 -I -B experiments.py --example | cmp - example.json
python3 -I -B experiments.py | cmp - results.json
python3 -I -B audit_lab.py | cmp - audit-results.json
```

[研究和实验](Agent-System-Research.md) · [算法目录](Algorithm-Catalog.md) · [架构与参数](Agent-System-Architecture.md) · [任务卡](Workflow-Patterns.md) · [Task Relay](task-relay/SKILL.md) · [集成建议](Libravion-Integration.md) · [#55 复核证据与建议](Agent-System-Engineering-Feedback.md)

## 归档边界

依据 2026-12-27 工程版最终清单恢复 21 个文件。来源为先前会话记录的写入正文与配置输出，三份合成 JSON 由原脚本重建。4 个 baseline 文件在脱敏前与历史 SHA-256 一致，另有文件长度与测试记录可比，缺少整包原始摘要。公开版已将私有输入版本替换为固定示例，删去私人路径、项目链接和特定业务锚点，调整本地文档引用。独立旧版长稿及个人迁移手册属于工程包外历史资料，未拼补缺页。归档回归为 26 + 22 + 6 项，未执行正式产品。耗时与效用模型仅作模拟，不能推算真实费用或授权。

## 从一个真实任务开始

在本目录复制 [brief.json](brief.json) 到私有工作区。填写可核验的版本、经许可的来源编号、交付物、限制与逐项判据。只填当前接收者可以读到的内容。工具按显式判据规划阶段，不能自行理解未写出的需求或获知可用的账号。默认的合成求解器继续只接受 synthetic，禁止把假设时长当实测。以下命令可直接用示例试跑，实际输出请保存到私有目录。

```sh
python3 -I -B planner.py brief.json --brief
python3 -I -B planner.py brief.json --packet produce
python3 -I -B planner.py brief.json --packet check
python3 -I -B planner.py brief.json --definition > proposal.local.json
python3 -I -B bridge.py proposal.local.json
python3 -I -B resume.py brief.json receipt.json  # 预期拒绝，退出 2
```

- **单人或复算**　objective 只需一位执行者。blind 要求两位，slots=1 时串行，两个预览正文相同。人数不含 Human。实际接收者需另验工具、上下文隔离和权限。不得在共同输入里写入结论。#55 的 Proposal 默认未指派、预算为零，预期出现 UNASSIGNED 与 TURN_SHORTFALL。离线检查不代表可以发送。
- **汇合**　独立形成并固定两份结果后才比对。每份 JSON 提供 binding（本次计划摘要）、source_digest（相同获准输入清单的摘要）、session、method、evidence（分别使用不同的脱敏标识）和 findings。后者按 criteria 顺序填写整数指标字典，如 `[{"routes":20},{"broken":0}]`，缺失填 null。运行 `python3 -I -B compare.py brief.json left.json right.json`。一致退出 0，差异或不完整退出 1，非法或漂移拒绝。保留原件，工具不能鉴定来源真实性或替 Human 验收。
- **中断**　[receipt.json](receipt.json) 是故意不满足条件的模板。只对真实已释放的只读尝试填入当前 binding、revision、原生请求、所有者、接收者和尝试号。核对旧执行者和下游终止记录、检查点引用，确认无写入后才记录 released、read_only_confirmed、scope_confirmed、quota_confirmed、授权截止 Unix 秒和剩余尝试数。原因限 quota、lost、pause。停止未知、范围变化、撤销、配对复算换人均不出接续建议。台账、凭据和实际停止状态由原生宿主核实，脚本仅检查输入声明。Human 修正后保留旧证据、递增 revision 并重新预览。
- **候选兼容性**　详见[固定源码与验证命令](Agent-System-Engineering-Feedback.md)。需要单独检出的指定源码和 Node，仅使用 Python 工具时无需这两项。

## 真实验证与回放

[观测值](field.json) 来自单次任务，UTC 时间窗含其他操作，不可相加为净工时。两次继续指示没有新增授权。无额度、令牌和账单观测，错误总量未知，不计算真实召回率。完整私有输入和回执不在公开仓库。以下三个检查器可在获准的本地材料上使用。

|任务|执行与可复现入口|边界与决策|
|---|---|---|
|双语静态站|在空目录实际构建，独立会话 Node 枚举与主会话 Python 标准库交叉核对。用 `python3 -I -B site_check.py DIST ORIGIN --expected 20` 检查中英文目录和英文项目页|20 条路由、2 张图片、15 个锚点，两个判据组均一致。额外会话不继承历史，共享文件系统和模型来源。实测覆盖提示交接，不能证明强隔离、跨厂商或视觉通过。无已知缺陷样本，不据此推荐每次双人|
|研究证据清单|单人复查原始字节，`python3 -I -B manifest_check.py MANIFEST --mount PREFIX INPUT_DIR` 支持单一来源映射。限信任的只读快照|39/40 当次可核，1 项大文件传输中断。历史通过没有补足当前缺项。6 条文档摘要中重现 2 条已知错误，无新增数学结论。仅续核缺项|
|创业线索|用 `python3 -I -B lead_inventory.py INDEX.md` 读取[固定公开索引](https://github.com/waynewayne893/Libravion/blob/264eb751261572f1065780100e576ccc5cc116b0/notes/ai-side-hustle-threads-summary.md)。完整本地研究目录不可用，缩小范围并重新绑定|10 个帖子编号含一条汇总，9 个相邻短链未解析。54 与 102 行同源，82 行仅一般建议。历史矩阵节选仅回放，未见目标买方付款证据，停止扩队|

站点和清单的结构化计划、数字汇合在实际操作后回放，线索盘点使用新任务单。真实中断后核对分支、草稿与已有评论，未重复写入。丢失回执用例、额度不足、审批与纠偏为离线演练。未模拟真实人员的决定。首次归档的[独立离线复核](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8133237471)只覆盖 f79b1dc。
