# Libravion 工程协作规则 · DB-01 / DB-02

先读 [README](README.md)、[HANDOFF](HANDOFF.md) 和[项目文档索引](docs/README.md)。核对仓库身份、完整输入 SHA、任务授权、验收条件和相关证据。GitHub 的已核验提交、任务和验收记录是软件工程正式事实来源。本地与云端 Agent 使用同一经核验的研发基线。Human 拥有最终决策和授权权，执行者可在已授权范围内自主完成可逆工作。

## Libravion 任务边界

- 每项任务使用独立 Task ID，记录责任节点、输入 SHA、授权动作、目标环境及期限。默认从经核验的基线创建独立任务分支。直接修改 `main`、合并或发布须由 Human 对具体动作单独授权。
- 向正式仓库的任务分支推送或创建 Draft PR 须由 Human 明确授权目标和动作。此类授权仅适用于所列交付。
- 领取前核对同一任务和阶段的现有认领及执行状态。发现重复、冲突或状态未知时先对账，按 DB-01 处理失败接管与重试。
- 协调者可按项目配置。同一受治理项目最多有一个有效协调者，替换时向任务记录写明生效人和交接证据。候选角色与能力边界见 [Master Blueprint](docs/architecture/master-blueprint.md)。
- 新增计费资源、启用额外 API、配置凭据或启动子 Agent 均需 Human 对具体动作明确授权。
- 重要交付须能追溯输入、候选 SHA、验证记录、产物与授权。Agent 自述 PASS 仅作执行记录，工程复核和人工验收按 DB-02 独立记录。

## DB-01 · 权限与任务接续

风险级别决定最低审批要求。实际授权以任务记录里的具体动作、目标、环境和期限为准，级别本身不授予权限。一个步骤涉及多个级别时按最高级处理。

| 级别 | 典型动作 | 执行条件 |
| --- | --- | --- |
| R1 · 只读与本地核验 | 读取允许的数据，核验固定提交，在隔离环境运行已审查的只读检查或生成临时报告。 | 确认读范围和执行环境。可按任务授权直接执行。 |
| R2 · 可逆变更 | 在独立工作区编辑文件和生成 diff，或在明确指定的隔离测试仓库提交工作分支、写 Issue 或运行一次已审查的工作流。 | 任务必须明确授权该类操作及目标。远端写入、触发有费用的运行和启用测试集成需分别列明。工作区编辑授权不延伸到远端。 |
| R3 · 高影响或权限扩张 | 主分支写入、合并、发布、生产操作、不可逆变更，或配置新凭据、扩大访问范围、启用持续调度、购买服务。 | 用户针对具体动作单独批准。先提交可审查的变更、影响、费用与回退方案。等待授权期间仅继续独立且已授权的工作。 |

需要越界、授权含糊或发现平台副作用时，将该步骤标为 `blocked`，记录原级别、提议级别、原因、目标和停止点。批准记录应有批准人、时间、动作、目标、范围与有效期，并引用对应审查结果。拒绝或过期则维持原边界。获批后新建尝试并引用批准记录，既有证据不覆盖。仓库或平台策略更严时适用更严约束。

用 [工程任务模板](.github/ISSUE_TEMPLATE/engineering-task.md) 创建 Issue。Issue URL 是入口，`owner/repo#number` 是 **Task ID**。每阶段从 `attempt=1` 开始，人工重试或接管递增，前次记录保留。活动任务用 Issue 保存输入 SHA、责任节点、授权、验收条件和结果摘要。Actions 运行确定性检查，提供日志、产物、事件和原生运行 ID。厂商执行器状态与 Actions 状态分别记录。

- **并发控制**限制同时运行的数量。Actions 按仓库、Task ID 与阶段设 `concurrency` 组，首版不自动取消正在运行的尝试。它无法覆盖从厂商侧或人工直接发起的运行。
- **幂等**阻止同一次尝试重复执行。以 `Task ID + stage + attempt` 为键，并绑定输入 SHA、候选 SHA（如有）、运行参数、执行节点、授权和验收版本。首版由一个指定发起人查阅 Issue 和已有运行，在 Issue 认领该键后再发起。已存在同键运行就复用或补记，输入有冲突就停止。提交响应丢失时先对账，无法判断是否已启动时标为阻塞。首版人工认领不提供跨平台原子保证。启用自动化前另验并发触发、重复投递和丢失响应。
- **失败接管**由发起人或用户负责。失败、超时、取消或状态未知时保留错误、可用产物和最后已知状态。分别核对 Actions 与下游 Agent 是否已停。确认停止且授权仍有效后，才人工启动下一次尝试。需要扩大权限则先走升级。不要覆盖日志、静默重试或自动转交。
- **事件边界**由 GitHub 和厂商分别决定。使用 `GITHUB_TOKEN` 写入通常不会触发新的 Actions 运行，显式 dispatch 等例外按官方规则处理。厂商 GitHub App 的事件处理需另外验证。 [GitHub 触发规则](https://docs.github.com/en/actions/concepts/security/github_token)

## DB-02 · 证据与验收

三个状态独立推进。状态先写证据，再写入 Issue 摘要。复核者应与执行者独立，记录复现方法和差异。用户验收必须有可追溯的决策。

| 维度 | 状态值 |
| --- | --- |
| 执行 `execution` | `not_started`、`queued`、`running`、`succeeded`、`failed`、`cancelled`、`blocked` |
| 独立复核 `review` | `pending`、`passed`、`failed`、`blocked` |
| 人工验收 `acceptance` | `pending`、`accepted`、`rejected` |

按阶段和尝试保存 UTF-8 JSON 证据。以下为字段示例，实际交付应填入可回查的真实值。

```json
{
  "schema_version": 1,
  "task_id": "example/workflow-poc#12",
  "stage": "verify",
  "attempt": 1,
  "input_commit_sha": "0123456789abcdef0123456789abcdef01234567",
  "candidate_commit_sha": "abcdef0123456789abcdef0123456789abcdef01",
  "run_inputs": {"mode": "normal"},
  "executor": "GitHub Actions",
  "authorization": {
    "level": "R2",
    "scope": "在隔离仓库手动运行一次检查",
    "ref": "https://github.com/example/workflow-poc/issues/12#issuecomment-1"
  },
  "criteria_ref": "https://github.com/example/workflow-poc/issues/12#issuecomment-1",
  "runs": [
    {"provider": "github-actions", "id": "1234", "url": "https://github.com/example/workflow-poc/actions/runs/1234"}
  ],
  "artifacts": [],
  "status": {"execution": "running", "review": "pending", "acceptance": "pending"},
  "review_ref": null,
  "acceptance_ref": null,
  "failure": null
}
```

`artifacts` 的每项写 `url` 和 `sha256`，摘要注明校验结果和受限访问。没有候选提交时将对应字段置空，交付补丁时另记补丁哈希。厂商只暴露会话链接时可将运行 `id` 置空并说明原因。未启动时使用空 `runs` 并记录阻塞。失败对象记录 `reason`、可用的日志链接 `evidence_url`、`last_known_state` 和 `takeover_owner`。平台原生重跑计数可以随运行记录保留，协议的下一次尝试应使用新 `attempt` 发起。复核或人工决策更新后，填可回查的审批或复核记录链接，保留此前尝试的证据。

Agent 自报成功、独立复核通过和用户验收分别记录。Issue 摘要及证据链接应支持接续，长日志和运行产物留在经批准的存储位置，考虑平台留存期限。交付时更新 HANDOFF 中持久且有工程意义的状态，注明验证范围和限制。

## 安全与资产

使用最小权限。禁止提交凭据、运行状态、私人数据、未经审查的压缩包和第三方源码。保留历史证据原始字节。复用历史组件前盘点来源、许可、依赖、权限、行为和维护状态，先做隔离测试。备份和可恢复性分别验证。
