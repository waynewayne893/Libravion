# M5-SR-FIX · 单库离线安全结算

适用于 #19，自 v6 起覆盖 CONTINUITY.md 和 SCHEDULER.md 中旧的结算步骤；M5-I-FIX-001 的 v7 序号栅栏修订适用于 #20 的额度失效与结算路径。受信 Rust 宿主负责鉴别批准人、批准范围、证据来源和稳定身份。没有新增 IPC 写入入口、Provider 执行资格、接管或后台派工。

## SR-01 与 SR-04

1. 从 M4 读取当前 Binding。原许可有效时用 settlement::deposit_fact 导入每项审核过的离线记录。每份 UTF-8 JSON 包含 schema 1、origin offline、target、scope、result、witness。target 按 task、stage、attempt、dispatch、instance、epoch 和 outcome 绑定当前执行。六个 scope 分别为 instance、process_tree、jobs、child_agents、remote_runs、other_writers，result 为 stopped。第七项 reconciliation 的 result 为 matched。witness 为经宿主核对的证据引用。底层保存附件原字节和包含其 SHA-256 的分项记录。只验证本地内容及关联，无法证明远端事实。
2. StopProof 七个值均为分项记录的 SHA-256。Rust 字段 instance_ref 在 Adapter JSON 中仍叫 instance，执行实例 ID 来自 Binding.instance。旧的任意文本引用不再接受。以 Reconciled 提交，账本复核全部范围和 outcome，写入 stop_records。证明版本为 1，摘要为固定字段顺序的 Rust 结构体经紧凑 serde_json 编码后计算的 SHA-256，十六进制小写。附件重读时校验实际字节及结构。没有从此类型到真实 Provider 证明的转换。
3. 重新读取 seq，保存检查点 v2，固定 proof 事件引用和 proof_digest。审核人读取指定版本、摘要、交付物和接收者。将该次审查明确批准的 ReleaseDecision 交给 approve_release，包含 reference、actor、permit、完整 binding、revision、checkpoint_digest 和 proof_digest。禁止在释放时以最新值补填批准内容。
4. ledger::release 参数签名不变，第三参数必须引用已经登记的决定。IMMEDIATE 事务中重读原 Intent、检查点、附件、完整事件和许可，验证当前所有者及版本后同时释放、结算和追加日志。检查点被替换须重新批准。重复释放拒绝。任何证明不完整均保留占用。M3 的停止结果仍仅代表本地状态。

## SR-02 与 SR-03

ScopedExhaustion 对应 Observation::Limited。Runtime 和 Account 使指定身份失效，Pool 使整个共享池失效，Unknown 和原 QuotaExhausted 保守使工作区失效。不得从不可信输入推断更窄范围。Runtime 和 Account 的限制体现在逐候选评估中，Pools 仅返回池及工作区的公共限制。

失效时间跟随事件同事务登记。迟到的同实例耗尽信号可追加限制，不能改写当前执行或恢复余额。每个必需窗口均须取得严格晚于适用失效时间和最近结算秒的新鲜有效观测。同秒更新不放行。旧预占保留且受原观测指纹约束，确认未启动后显式取消并重新评估。已绑定实例始终经过受控释放。

v7 额度观测序号栅栏（M5-I-FIX-001 / F04）：`quota_invalidations.after_sample` 与 `reservations.after_sample` 在失效/成功结算的同一事务中记录当时最大的 `quota_samples.id`。`pool::snapshot` 保留原有失效/结算时间水位、`valid_until`/`reset` 和未来时间异常检查，但同时要求候选样本 `id > max(适用 after_sample)`。因此被失效事件覆盖的历史样本，即使时钟回拨后追平、重启或迁移，也不能在没有新可信观测时重新取得资格；只有新插入的观测行（更大的 id）才可能恢复正常。时间仍用于有效期、reset 与异常检查，但不再是失效后恢复资格的唯一依据。旧 v6→v7 迁移在一个 EXCLUSIVE 事务中 `ALTER TABLE` 新增两列并保守回填：已有 `quota_invalidations.after_sample` 及已 `settled` 的 `reservations.after_sample` 都设为迁移时最大 `quota_samples.id`；这会迫使重新观测，但不会删除样本、释放占用或降低新鲜度要求。迁移失败整体回滚，回退时封存整个 v7 工作区，禁止降级 `user_version`。保留既有 reserved/bound 占用、ownership、UNKNOWN 证据与结算决定不变。

历史实例没有预占时不推算消费。受信宿主如有确切依据，可在批准释放前用 link_legacy 导入 LegacyLink，其 witness 为已存入 checkpoint::deposit 的审核记录摘要。记录必须包含 schema 1、origin offline、verified true、dispatch、instance、epoch、fingerprint、runtime、account 和 pool，并与原 Intent、登记身份和成员关系匹配。无法核实则不登记。释放时已核实的历史池失效，未登记则全库失效。损坏的已登记证据须先人工对账。

## SR-05

原执行许可失效后，受信宿主可按当前 Binding 独立导入 RecoveryPermit，必须包含唯一 reference、issuer、authority、expires 及明确的 actions。不可延长、修改或复用，revoke_recovery 单向撤销。签发和使用均不复活原许可。

| 动作 | 对应唯一用途 |
|---|---|
| Evidence | deposit_fact 为该执行补充停止证据 |
| Confirm | ledger::recover_stop 仅提交该实例正向终态对账 |
| Checkpoint | checkpoint::save_with_permit 保存离线检查点 |
| Settle | approve_release 和 release 复验独立授权及决定 |

普通 save 仍使用原许可。恢复许可不进入 permits，不可用于 Started、claim、新 Attempt、真实执行、工作区扩权或自动接管。新接收者必须按原有 M4 认领协议另获许可。

## 迁移和回退

关闭宿主并保留原程序及完整工作区的离线副本。在隔离副本上打开新程序。Store::open 在 EXCLUSIVE 事务内顺序升级至 v7（v6→v7 新增 `safety_v7.sql`），核验 integrity_check 和 foreign_key_check，失败回滚。对比迁移前后实例、目标、检查点及证据。已知旧耗尽记录或无结算的旧释放会触发全库重新观测。未完成的旧停止确认保留原 journal 和检查点，取消事件级确认并要求重新对账。RUNNING 和 NOT_STARTED 重启成为 UNKNOWN，占用保留。旧 v1 检查点仍可读取。已经释放且只有 v1 检查点的历史记录不自动重新认领，须交 Human 对账，当前没有自动升级证明的入口。

v5 迁移边界（M5-I 定向补验）：v5 journal 中的 `kind='late'` 同实例 exhausted 记录同样触发全库重新观测，即使旧 Attempt 已 RELEASED 且其预占已 settled；否则迁移会丢失历史迟到耗尽留下的额度围栏。只扩展迁移读取，不改当前 observe 语义。见 `safety_sql.py::test_v5_late_exhaustion_after_settled_release` 与 `v5_late_exhaustion_survives_v6_migration_with_settled_release`。

时钟回拨限制（v7 修正，M5-I-FIX-001）：失效时间、观察时间与结算时间仍来自本机 SQLite `unixepoch()`。旧 v6 只按时间水位判断时，时钟回拨发生后旧样本先被未来时间阻断，时间追平或迁移后却可能重新合格；这正是 M5-I-INDEPENDENT-DELTA-002 F04 的反例。v7 的持久化序号栅栏使该路径失败关闭：无新观测时 `reserve` 与 `claim_reserved` 仍拒绝，重启后同样保持失效。系统时钟继续回拨仍会使新观察/到期检查 fail-closed。时间仍用于 `valid_until`、`reset`、异常检查；不用于证明新的观测。未验证系统时钟异常、跨机时钟一致性、恶意整库篡改或手工改库。

回退时关闭候选并封存整个 v7 工作区，使用原程序和升级前副本。不得调低 user_version，不得将还原副本用于重复调度。升级后发生的认领、撤销或结算必须先逐项对账。

## 定向验证

在 src-tauri 目录运行 python3 -IB tests/safety_sql.py。该程序只在内存中执行 SQL，未覆盖 Rust 控制流。已有依赖的 Windows 隔离宿主应先在仓库根目录执行 npm run build、node --test apps/desktop/test/*.test.mjs apps/desktop/src-tauri/tests/desktop.test.mjs，随后在 src-tauri 执行 cargo test --release --locked --offline 和 cargo build --release --locked --offline。独立复核限 SR-01 至 SR-05 与受影响的事务。DB-02 三轴独立。

M5-I 定向补验补充：`continuity::inspect` 的 checkpoint 只读载荷附带 `schema` 与 `proof_digest`，UI 对旧 v1（或 proof digest 缺失）显示不可用于释放/恢复结算的诊断。`CoreLink::ingest` 的 ScopedExhaustion 回归断言作用域来自已登记预占；LegacyLink 的 witness 在登记后被篡改时使 release 失败并保持 RELEASE_PENDING（`core_link_ingest_scoped_exhaustion_uses_registered_pool`、`legacy_link_witness_tamper_blocks_release`）。这些是只读诊断或回归，不放宽任何既有门禁。
