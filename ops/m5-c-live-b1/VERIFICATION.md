# M5-C-LIVE-B1-COMPAT-FIX-003 · 验证记录

- 任务：`waynewayne893/Libravion#22`，Stage B-1 / remediation，Attempt 3，Executor MiniMax
- 固定输入：`4c4a57c970c9ed9cec7b4b458c02d45876023f8e`（Tree `e85e230a1fed6c1d9b7e19e39d15219199dccb63`）
- 契约：[独立复核 REVIEW-002](https://github.com/waynewayne893/Libravion/issues/22#issuecomment-7811609398)（Antigravity，REQUEST CHANGES）

## 1. 已修复的阻断缺陷

| 复核发现 | 本轮处理 |
| --- | --- |
| Python 测量脚本对 7 项核心安全约束漏判 | 补齐 `approval.policy`、`sandbox-policy.mode`、`permission.defaultPreset`、`permission_chat_only`、`session-persistence-jsonl.root`、`sessions/` 存在性、`session-log-deepseek.enabled`、`acp.model`；脚本只产出证据，**判定交给 Rust 门禁**（`--b1-gate-check`），两者不再各自决策 |
| `missing_required_rows` 变量遮蔽 | 循环变量改名，报告类型不再退化为字符串 |
| 服务图被宿主注册表污染（141/165） | 图生成只承认真实 `provide()` / `super(ctx, ...)`；服务拆为**插件提供者**与**宿主内建服务**，非插件包不再默认常驻；无法确认的关系标记 UNKNOWN 并拒绝 |
| 隔离根 `chat.sqlite3*` 前缀白名单 | 收紧为精确四个文件名 + `is_file()` + 链接数校验 |
| `New`/`Select` 缺调用后检查 | 两者在 RPC 返回后再次复核目录 |
| `Reconcile` 在漂移时误报失败 | 以只读方式读取清单，**漂移时不结算**、保留 UNKNOWN 所有权，并要求断开后在新传输上恢复 |

## 2. 零推理控制器（硬性交付项）

`apps/desktop/src-tauri/src/b1_controller.rs` + `b1_controller_support.rs`，由本二进制 `Libravion.exe --b1-controller <config.json>` 执行，复用既有 `ProcessTree`（挂起创建、Job 绑定、Token 校验后恢复）与 `AcpClient`。

- 绑定：候选 SHA/Tree、工作树洁净度、授权时间窗、全新隔离目录、全量安装盘点（逐文件 SHA-256，无通配）、宿主完整性级别。
- 两进程闭环：进程 1 `initialize → new → list → close`；进程 2 `initialize → list → resume(同一 ID) → close`；两次退出后 Job `ActiveProcesses = 0`。
- **发送前硬拦截**：`AcpClient::restrict_to` 在写入 stdin 之前校验方法白名单，`session/prompt` 无法到达对端；`sent_methods` 记录真实发出的方法。
- 证据：目录快照、原始协议方法序列、所有权报告。

## 3. 已执行验证

| 项目 | 结果 |
| --- | --- |
| Rust `cargo test --release --locked --offline -- --test-threads=1` | **204 passed / 0 failed / 1 ignored** |
| 测量链（干净服务图 + Rust 门禁判定） | 见 `evidence/fix003-measurement/normalized.json` |

## 4. 本轮未完成项（如实登记）

1. **差分测试套件未落地**：Python 与 Rust 的逐项一致性目前靠同一套规则与一次联合运行保证，尚缺自动化逐条变异回归。
2. **控制器故障路径测试未落地**：授权过期、错误完整性级别、非法 RPC、身份漂移、超时、异常退出、Job 未清零七条故障路径的自动化测试尚未补齐；控制器代码已实现这些拒绝分支。
3. **`host_identity.ps1` 的 SID 解析与 PID 参数、`snapshot_runtime.py` 的上标设备名**尚未修正（复核实测的三处缺陷仍在）。
4. **Google Drive 归档未完成**：按任务书要求不再重复检索连接器，保留本机证据包。

因此本轮状态为 **PARTIAL**，不得宣布全部完成；Live 仍为 BLOCKED，`APPROVED_MANIFEST_SHA256 = None`。
