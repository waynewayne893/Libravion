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
