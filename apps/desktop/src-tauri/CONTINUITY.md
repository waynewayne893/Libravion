# M4 · Persistent Goal Core

> v7（M5-I-FIX-001）的额度观测序号栅栏与迁移、以及 v6 的证明、许可、资源失效步骤以 [M5-SR-FIX](SAFETY.md) 为准。下文保留原版本契约。

　　本文描述 v4 基线。当前 Store 顺序升级到 [v5](SCHEDULER.md)，首个资源池配置后，新认领统一经 claim_reserved 调回本账本，受控释放同时结算占用。未配置池时保留原 claim 入口。

　　[#16](https://github.com/waynewayne893/Libravion/issues/16) 对应本机单库、离线实施。入口见 [Rust 类型](src/continuity/model.rs)、[SQLite v4](src/continuity/schema.sql)、[Neon 封装](../src/continuity.ts) 和[行为测试](src/continuity/tests.rs)。不连接 Provider，不改变 [Harness](HARNESS.md) 的准入。

## Neon

　　调用 `continuity(request, invalidate)`。底层使用 `invoke('continuity', { request, events })`，events 为每次调用独立的 Channel。响应 schema 为 1，写入成功后发送 `{schema:1,kind:'continuity.changed',id}`。该提示只回到调用通道，id 的对象类型由请求决定。遗漏、版本未知或回执丢失时重新读库，禁止按超时重发。

| kind | 参数与结果 |
| --- | --- |
| create / revise | 以 project 创建目标，以 id 和 version 编辑。写入返回 id。rev 只随契约修订递增，version 也随生命周期递增。 |
| lifecycle | id、version、state。active 可暂停、取消或按证据完成，paused 可恢复或取消，终态可归档。暂停和取消禁止新认领，已有占用仍须独立对账。 |
| task / depend | 以 goal、version、logical、spec、dependencies 登记，得到本地整数 id。depend 以 task、dependency 补边。拒绝环、跨项目依赖及已锁定契约变更。 |
| list | project 返回 goals、history、关联 tasks 与基线。未绑定 Issue 的任务显示为本地草稿。 |
| inspect | task、baseline 返回最小上下文与恢复状态。fixed 含项目、逻辑键、原始目标修订、任务范围、验收项、源码、决策、风险和依赖。current_goal 独立显示当前契约。head、history、issues、checkpoint、blocks 和 complete 分别给出所有权及状态、历次派发引用、Issue 别名、经过校验的最新工程进度、阻塞项和证据判定。空 blocks 不授权执行。 |
| lookup | dispatch 返回原绑定的实例、epoch、序号、执行事实、停止观察、占用、暂停原因和 DB-02 三轴。查无结果继续冻结。 |

　　IPC 只编辑离线元数据。声明基线不证明真实 Git 状态。不要将凭据、私人数据、日志或推理写入自由文本。清单不读取会话或原生消息，不自动向其他节点传输。当前无界面、文件读取、审批、证明登记或派工按钮。

## 受信 Rust 调用顺序

1. 由本地协调者登记项目内规范 logical。全局占用键是 (project, logical)，stage 再区分工作阶段，attempt 在每个阶段从 1 递增。仅在外部核实后调用 ledger::bind_issue。多个别名不参与指纹。任务永久引用原修订，新修订须建新任务，旧记录仍可结算。
2. 先取得 ledger::contract_digest，按 Intent 固定派发 ID、实例、目标节点、运行时与可选会话关联、参数摘要、当前 epoch、基线、候选和许可。ledger::register 仅导入受信批准记录，revoke 记录撤销。claim 另接收现场基线和 Resource，重新核对授权、依赖、能力、额度池和恢复摘要。只接受 offline，未知拒绝。一次立即事务包含 CAS、排他占用、Intent 和日志。返回 Binding 仅供记录，无发件器、重放或自动重试。
3. observe 以 Binding 和唯一事件引用追加事实。每次以 lookup 重新读取 seq。丢失回执只查询原 dispatch。重启将未决启动和运行标 UNKNOWN，额度暂停仍占有。M3 stop.confirmed 仅可映射 LocalStop。Reconciled 必须有终态、绑定实例的正向对账及实例、进程树、Job、子 Agent、远端运行、其他写入方六项证据引用。缺项、矛盾或撤销均不能释放。旧实例事件只入历史。当前不支持以“未启动”推断释放。冻结冲突保留给人工对账。
4. checkpoint::deposit 以 SHA-256 寻址保存经审查的本地小型证据（单项最多 4 MiB）。save 按版本追加 Work，固定来源、接收者、输出、文件、补丁摘要、完成项、剩余项、阻塞和测试引用。read 重算结构及每份引用的字节摘要。Runtime 会话恢复不能替代该记录。正向对账后保存新检查点，ledger::release 另需有效许可、相同证明及独立释放决定。新 claim 须传入获准接收者、最新检查点摘要、新许可及下一次尝试。无证据或无法核验时保留占用。
5. complete 重读依赖和产物。每个必测项须有受信离线运行器登记的 JSON，形如 `{"schema":1,"dispatch":"d","output":"<40 hex>","test":"unit","exit":0,"artifacts":{"binary":"<64 hex>"}}`，逐项匹配输出和完整产物映射。风险复核及人工验收由 decide 绑定不同于执行者的决策人、证据引用和检查点摘要。普通任务可以不要求两项。目标须覆盖当前修订全部验收项，所有关联占用均已释放。

　　授权和证据来源由受信宿主负责，本版只校验本地绑定、数据库时钟、完整性与时序。没有真人认证、独立执行测试服务、真实跨节点停止证明、跨设备互斥或恶意整库篡改防护。不得将不受信调用者输入直接传给 Rust 写接口。

## 迁移和回退

　　退出旧宿主，保留旧 EXE 与原 workspace-v1，复制整个关闭后的目录至隔离候选 EXE 旁。Store::open 在原独占事务内顺序升级至 v4，任何迁移失败回滚。复查 user_version、integrity_check、foreign_key_check 和旧表摘要。回退时关闭新宿主并回到原 EXE 与未升级库，勿降级覆盖。离线验证命令沿用 [HARNESS.md](HARNESS.md)。

## UI 只读诊断（M5-I）

`inspect` 的 checkpoint 载荷附带 `schema` 与 `proof_digest`。旧 v1 检查点只可读取，缺少 stop proof_digest；UI 必须显示该诊断并说明它不能作为新 Attempt 的释放或恢复结算依据。
