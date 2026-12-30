# M5 资源调度与算力治理

> v7（M5-I-FIX-001）的额度观测序号栅栏与迁移、以及 v6 的证明、许可、资源失效步骤以 [M5-SR-FIX](SAFETY.md) 为准。下文保留原版本契约。

　　[任务 #18](https://github.com/waynewayne893/Libravion/issues/18) 的实现位于 [governance](src/agent_adapter/governance/mod.rs)。调度器回答谁满足条件、为何优先、使用哪个池、还缺什么证据。它没有启动或接管 Agent 的能力。以下接口均限本机单库。所有时间均为 Unix 秒。费用单位为用户在同一工作区选定的单一币种的百万分之一，不做换算。

## 复现一个建议

　　先按桌面工程说明在仓库根目录构建前端，再进入 `apps/desktop/src-tauri`。使用本机已经缓存的 Rust 工具链与依赖。

```powershell
cargo test --release --locked --offline stable_ranking_host_and_user_constraints -- --nocapture
cargo test --release --locked --offline governance_tests
cargo test --release --locked --offline
cargo build --release --locked --offline
```

　　首条命令的 `OFFLINE_DECISION` 行是 [合成夹具](src/agent_adapter/governance_tests.rs) 的实际输出。在策略版本 2 下，优先列表前两项分别缺宿主准入和有效能力，a 的保留门槛高于本任务复杂度。建议 b 使用 shared 池的 2 个单位，c 使用 solo 池作为备选。额度来源是 Synthetic，费用和耗时待核验。测试不会连接这些名称对应的真实服务。

## 宿主登记与策略

1. 按 [M5-A](ADAPTERS.md) 登记 Provider、Adapter、Agent、Account、Model、Runtime、Pool 和账户成员关系。复用唯一的 AgentRegistry。共享池按显式 ID 聚合，故障域来自账户。跨重启保持 ID 语义稳定，不可将旧 ID 复用于另一账户或额度。宿主用 AdapterHub::register_projection 登记已核对的离线能力快照，投影对象没有 Start 实现。普通 Adapter、DSH 占位、仅文档声明或自报 Allowed 均不能取得调度准入。
2. 在隔离工作区调用 configure，首次 expected=0，修订时提交旧 revision。**配置首个池后，整个库的新认领必须经过预占**，避免旧 Resource 自报另一池绕过检查。未配置时保留 M4 原入口。存在未释放且无法映射到池的旧实例时先对账。旧任务不自动补造预占。
3. 用 observe_quota 逐窗口登记 Sample v1。每池每窗口严格递增，重复秒拒绝。来源 Manual、VerifiedProvider、LocalStatistics、Synthetic 由受信宿主核实，核心不联网。每窗口需要新鲜 Observed、明确状态和已知剩余量。到期、重置、未来观测、纯估算、未知、缺窗均阻断，过期不回退到更旧记录。池内所有窗口与需求使用相同计量单位，取最紧窗口并扣除占用。容量与并发另行检查。结算后每个窗口都要有晚于结算秒的新观测，防止重复消费。不自动充值。
4. 用户提供 JSON 策略，经宿主审查并反序列化为 Policy，调用 install 追加严格递增版本。默认不偏好任何厂商。以下只是配置示意，ID 必须映射到本地注册项。固定 Agent 用 agent，和禁止节点、资源下限、复杂度门槛、费用上限一起作为硬条件。其他优先项只能改变合格候选顺序。

```json
{
  "preferred": ["local-primary"],
  "forbidden": ["paused-runtime"],
  "min_complexity": {"astra-runtime": 4},
  "reserve": {"shared": 2},
  "max_micros": 100000,
  "prefer_by_capability": {
    "architecture": ["codex-astra"],
    "engineering": ["dsh", "minimax"],
    "ui": ["agy"],
    "isolated-component": ["cursor"],
    "cloud": ["cloud-agent"]
  }
}
```

5. 以 M4 task 整数为索引，在 Planner.jobs 中放入 Demand、现场基线与按 Runtime 排列的 Offer。任务能力、复杂度、依赖、审查标记与契约来自现有 Task 和 Core。每项 Offer 带 M4 Intent、现场资源、模型和账户、数据资格、有效期、证据及可选估算。用 parameters 把 Demand、Runtime 绑定、Model 和原参数摘要写入 Intent.params_digest，由 M4 导入已批准且精确匹配的许可。不同节点需要分别匹配的许可。DB-01 级别与操作范围由宿主在导入前核实。需求、执行位置或风险变更须重新核验。调度器不签发许可。
6. 读取 Planner::evaluate。缺少预算或时间估算时保留未知，若有相应上限则阻断。所有硬条件通过才按运行节点偏好、能力角色偏好、额外能力覆盖、经人工接受且 M4 complete 复验通过的同能力交付数、更小的能力余量、更多可用资源、费用和时间证据及数值、Runtime ID 依次比较。观测优于估算，未知最后。没有模型排行榜。相同输入包括库快照、观测时效和授权状态。历史按当前仍可复验的最新交付计算，不估算通过率。对候选重算即可响应健康、额度、能力和偏好变化。
7. 由受信 Rust 宿主另行决定是否调用 reserve。它在立即事务内重新评估并比对建议。reserved 不产生 M4 所有权。仅可用 dispatch、指纹和原因调用 cancel_unstarted 取消确认未认领的占用，旧 dispatch 和 instance 不复用。claim_reserved 由受信宿主另行调用，只写 Core 认领。重验当前准入、指纹、池修订、观测、版本和许可，在同一事务内绑定占用与 M4 epoch CAS。过期或变化的建议需要重新评估，禁止静默改派。
8. bound 随 [M4](CONTINUITY.md) 保留。重启、TTL、失联、额度耗尽、局部停止均不能释放。只有正向对账、完整停止证明、有效工程检查点和受控释放决定才能经 ledger::release 同事务转 settled。之后接收人须持新许可和检查点摘要，经 Core 变更所有权。旧实例未决期间只展示受阻候选及必要步骤。record_usage 按执行实例登记一次可取得的汇总，关联任务、阶段、Attempt 与原始资源身份。未知字段保留 null，不从套餐价或时长倒推。

## AGY 只读 IPC

　　调用 `invoke("scheduler", {request: {kind: "evaluate", task: 1}})`。成功返回 `{schema: 1, data: ...}`。请求拒绝多余字段。IPC 不接收候选、许可、费用填报、修改策略、预占、释放或启动操作。前端只读展示，禁止将日志、密钥或原始会话写入证据引用。生产候选默认使用空 Planner。重启后可查询持久记录，缺受信登记时保持阻塞。宿主加载真实身份、授权与刷新证据仍需独立准入。

| kind | 额外字段 | data |
| --- | --- | --- |
| pools | 无 | 池修订、容量、预占、并发、可用量、各窗口样本及阻塞 |
| quota | pool | 该池按记录 ID 排序的完整观测历史 |
| agents | task | 运行时和任务相关的现场可用性，准入以 evaluate 为准 |
| policy | 无 | 当前 version、policy 或 null |
| evaluate | task | blocked、blockers、recommended、alternatives、rejected、intent、policy_version、review、handover。每个候选含 factors、pool.samples、pending 和 blockers。automatic_dispatch 恒为 false |
| reservations | task | 原建议、占用状态、原因、执行与所有权 |
| usage | task | 绑定的执行身份、测试、交付、用量和证据 |

　　review 是一次审查建议，普通可逆功能采用确定性测试与人工产品验收，跨模块聚焦受影响模块，状态并发及安全类要求专项复核，修复后缩小到变更范围。需要独立审查但 M4 契约未登记时阻断。不会设置 DB-02 任何轴，也不会创建重复审计任务。

## 迁移、回退与复核

　　关闭旧宿主，保留原 EXE 和完整 workspace-v1。复制关闭后的整个工作区到隔离候选 EXE 旁。Store::open 在原独占事务中顺序升级到 [v5](src/agent_adapter/governance.sql)。检查 user_version、integrity_check、foreign_key_check 及旧目标、任务、会话、执行和检查点。失败回滚。回退时关闭新宿主并封存升级库，使用旧 EXE 和未升级副本，禁止直接调低版本。旧副本不包含新写入，若已认领必须先对账，禁止用旧副本重新派工。

　　独立复核优先尝试伪造登记与许可、把同一额度拆成不同池、并发争用、认领事务中断、迟到停止证据和恢复时重复释放。离线测试没有证明真实身份、厂商额度、跨机排他、系统时钟可靠性或恶意整库篡改防护。

## UI 范围说明（M5-I）

`scheduler::query` 的 `evaluate`、`reservations`、`usage` 均按 task 查询；没有权威的全局 UNKNOWN 占用 API。UI 的 UNKNOWN / 未释放占用只能标注为所选 Task 范围，未选择 Task 时必须显示 UNKNOWN（无权威全局观测），不得用当前 Task 的计数冒充全局。
