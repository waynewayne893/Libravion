# D05 · Mock 场景登记（Mock Scenario Register）

> 任务：`LIBRAVION-ENG-E0-002` · Attempt 2 · 执行者：DeepSeek Harness（DSH）
> 状态：**DSH Attempt 2 重建稿**（MiniMax Attempt 1 对应文件未恢复）
> 输入基线：`c204d52f457cfc73dd2395f5c820ae81cd96f84c`（`main`）
> 关联：[D04 Workbench Contract](D04-FRONTEND-ARCHITECTURE-PROPOSAL.md) · [D07 验收](D07-ACCEPTANCE-BLOCKER-REGISTER.md)
> 生成日期：2026-12-13
> DB-02：`execution=succeeded`（场景设计）· `review=pending` · `acceptance=pending`

## 1. 目的

为 E1 的显式 Mock 阶段提供**确定性、零真实副作用**的场景集合，覆盖设计规范中 10 条治理流程、9 态任务、三阶验证、双态保活、未知状态与异常路径。所有场景必须：

- 由 `MockWorkbenchProvider` 驱动（`dataSource=mock`）；
- 不访问网络、不读写真实 `D:\Libravion`、不接触凭据；
- 可固定时钟、固定 ID、可重复回放；
- 在 UI 上持久显示 `MOCK DATA`。

## 2. 基线与夹具

| 项 | 约定 |
| --- | --- |
| 固定时间 | `2026-12-13T00:00:00Z` 起始，所有场景使用同一虚拟时钟 |
| 固定 ID | `SES-0001…`、`PRJ-0001…`、`TSK-0001…`、`APR-0001…`、`EVD-0001…`、`EVT-0001…` |
| 项目夹具 | `PRJ-0001` 研发（GitHub `Metadata-only`）、`PRJ-0002` 非研发（本地目录 + 云盘引用） |
| Agent 夹具 | Codex（协调者）、Antigravity（备）、MiniMax/DSH（同级执行）、ChatGPT（外部） |
| 未知值 | `Unknown<T>`，UI 显示虚线 + 原因；禁止用 0/空串替代 |
| 回放 | 每个场景生成事件序列与最终 Store 快照（JSON），用于回归对比 |

## 3. 场景矩阵

| ID | 场景 | 触发/步骤 | 期望 UI | 关键不变量 | 证据 |
| --- | --- | --- | --- | --- | --- |
| MS-01 | 空工作区 | 首次启动，无会话/项目/资源 | Page A 空态；可直接选 Agent/环境开会话；无强制项目；`MOCK DATA` 可见 | #12 #13 #08 | 截图 + Store 快照 |
| MS-02 | 多项目多会话 | 创建 2 项目、4 独立会话（Chat/Terminal/External × 环境） | 标签轨每个仅 1 Agent；Session Library 可按环境/模式/项目筛选；项目卡显示资源类型 | #14 #06 #09 | 截图 + 列表断言 |
| MS-03 | 审批等待 | 任务进入 `Waiting Approval`；Decision Center 待办 | 任务双列（Receipt/Verification）；Decision 卡显示证据；不得自动 `Completed` | #02 #03 | 状态断言 |
| MS-04 | 审批拒绝 | 对 MS-03 执行 `Reject` + 理由 | 任务回 `Blocked`；理由与事件留痕；无“已通过”文案 | #02 #03 | 事件 + 截图 |
| MS-05 | 执行成功待复核 | Agent 回执 `Agent Reported: PASS` | 验证列仍 `Agent Reported`（非绿）；任务 `Review`；等待独立复核 | #02 #08 | 颜色/状态断言 |
| MS-06 | 复核失败 | 复核返回 `Blocked/Mismatch` | 任务 `Failed`；错误组件显示原因与证据链接；可重试但不得改历史 | #02 #03 | 截图 |
| MS-07 | 人工验收 | Human `Approve` 且证据为 `Evidence Verified` | 任务 `Completed`；验收徽标 `Human Accepted`（唯一绿色） | #02 | 事件 + 截图 |
| MS-08 | 未知额度 | 刷新 Compute Center；Provider 返回 `unknown` | 卡片虚线 `Unknown`；不显示 0/假进度；两个节点同级、各币种 | #06 #08 | 截图 |
| MS-09 | 取消待停止 | Terminal 云端运行中点击取消 | 二次确认；状态 `STOP_UNKNOWN`（未确认前）；对应动作与文案清晰分离 | #15 #17 | 状态断言 |
| MS-10 | 协调者交接 | Codex → Antigravity 手动 Failover | 冻结 Codex → 激活 Antigravity；`Confirm Coordinator Handover` 门禁；双主被拒绝 | #04 | 事件 + 截图 |
| MS-11 | 迟到/重复事件 | 重放重复 `EVT-*` 与乱序事件 | 去重不重复渲染；迟到事件不覆盖新状态；审计保留 | #11 #04 | 事件日志 |
| MS-12 | 离线/检查点缺失 | 断网 + 恢复；Mock 缺失检查点 | 离线提示、可继续只读；不得伪造恢复成功；`Unverified` 保持虚线 | #08 #15 | 截图 |
| MS-13 | 双态保活 | 打开运行中会话与终端，`Ctrl+Shift+M` 往返 | 标签、草稿、PTY 句柄 ID 保持；数据同源 | #12 #15 | 状态 + 截图 |
| MS-14 | 添加项目 Metadata-only | Add Project 输入 GitHub URL | 默认 `Metadata-only`；不自动克隆；确认后方可本地克隆 | #09 | 截图 + 网关断言 |
| MS-15 | 脱敏导出 | Decision/日志导出外部咨询 | 预览中凭据字段均为 `[REDACTED]`；无明文 token | #10 | 导出文件断言 |
| MS-16 | 契约拒绝 | 注入未知字段/版本漂移 | fail-closed：拒绝命令/拒绝启动；错误原因与证据 | 契约规则 | 单测 + 截图 |

## 4. 场景详情（关键三例）

### MS-03 · 审批等待（三阶验证分离）

1. 夹具任务 `TSK-0003` 处于 `Waiting Approval`，`receipt.status=Agent Reported`，`verification.tier=1`。
2. 打开 `/control/tasks` 与 `/control/decisions`：Receipt 列与 Verification 列必须分行；验证列颜色非绿。
3. 点击 `Request Evidence`：出现证据清单（`EVD-*`）与 SHA-256；任务保持等待。
4. 断言：不存在自动 `Completed` 路径；UI 无“验收通过”措辞。

### MS-09 · 取消待停止（终止语义）

1. `SES-0009` 为 Terminal + Native Cloud，状态 `running`。
2. 点击“取消云端任务”：二次确认；确认后 Mock 返回 `cancelling`，随后返回 `cancel-acknowledged`。
3. 在未取得停止证据前，状态必须是 `STOP_UNKNOWN`（虚线），不得显示“已停止”。
4. 断言：`Stop Local` 按钮禁用并说明“仅 Local 可用”；`Close Tab` 不会终止云端任务。

### MS-10 · 协调者交接（Mutex = 1）

1. `PRJ-0001` 活跃协调者 Codex；Antigravity 为 Standby。
2. 打开 Failover 抽屉：预览移交契约；点击 `Confirm Coordinator Handover`。
3. 期望事件顺序：冻结 Codex → 激活 Antigravity → 写 `EVT-*`；任何时刻不得双 `Active`。
4. 断言：无 Human 确认时禁止切换；失败回滚保留 `Paused · No Active Coordinator`，不得静默恢复。

## 5. 负面与安全场景

| ID | 场景 | 期望 |
| --- | --- | --- |
| MS-15 | 凭据/路径脱敏 | 日志、导出、外部咨询预览均 `[REDACTED]`；路径按需保留 |
| MS-16 | 契约漂移/未知字段 | fail-closed，不降级为“部分可用” |
| MS-17 | 未知 Provider 能力 | 能力四维缺失 → `unknown`；UI 不渲染“可用” |
| MS-18 | 非法状态迁移 | Sidecar 拒绝（如 `Completed` 直接回 `Running`），UI 显示原因 |
| MS-19 | 资源越界 | 本地根目录外访问被拒绝；不泄漏绝对路径到外部 |
| MS-20 | 视觉反套路 | 终端无 macOS 三色点；无星云/发光/机器人图标 |

## 6. 自动断言与证据

- **快照断言**：每场景最终 Store 的 `sessions/tasks/events` 序列化快照。
- **UI 断言**：Playwright 选择器对状态徽标、虚线未知、`MOCK DATA`、按钮禁用原因。
- **事件断言**：`EVT-*` 顺序、去重、审计字段。
- **安全断言**：导出文本无 token 模式；无越界路径。
- **证据格式**：DB-02 证据 JSON（场景 ID、固定时钟、快照 SHA-256、截图哈希、执行者、时间）。

## 7. 与验收的映射

| 验收项（D07） | 覆盖场景 |
| --- | --- |
| AC-01 设计还原 | MS-01/02/13 |
| AC-03 三阶验证 | MS-03/05/06/07 |
| AC-04 9 态任务 | MS-03/04/05/06/07 |
| AC-05 协调者 1/1 | MS-10 |
| AC-06 未知诚实 | MS-08/12/17 |
| AC-07 终止语义 | MS-09 |
| AC-08 双态保活 | MS-13 |
| AC-10 安全脱敏 | MS-15/19/20 |
| AC-11 契约 | MS-16/18 |

## 8. 限制

1. Mock 只证明 UI/状态机一致性，不证明真实 Provider 协议、额度、取消或云端连续性。
2. 场景不含真实网络/文件写入；真实集成需另建任务与授权。
3. 设计走查与像素级比对不在 Mock 层完成。

## 9. DB-02 记录

| 维度 | 状态 | 说明 |
| --- | --- | --- |
| execution | `succeeded` | 场景设计完成，未执行代码 |
| review | `pending` | 需独立复核覆盖度与断言强度 |
| acceptance | `pending` | Human 最终验收 |
