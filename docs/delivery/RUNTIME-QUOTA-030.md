# 0.3.0 · 运行时额度证据

分支 `feat/030-runtime-quota`，从 `feat/unified-workspace-030` 的 `b90f2cc29eb251e74f77ccdea1fc61431293346a` 建立。目标分支 `feat/unified-workspace-030`，以 Draft PR 提交。只做本机 host 侧的只读证据投影，不新增实时账户验证、不产生费用。

## 范围

- 新增 `apps/desktop/src-tauri/src/native/quota/evidence.rs`：host 侧额度证据状态机与投影。
- 新增 `apps/desktop/src-tauri/src/native/quota/agy_usage.rs`：从固定上游参考独立移植的 Antigravity usage 发现/解析规则（仅证据用途）。
- 沿用并扩展 `mac_environment/status.rs`、`mac_environment/antigravity.rs`、`native/quota.rs`、`native_preview/mac_personal_acp/usage.rs` 的调用链；新增字段均为可选。
- 保持 `desktop_environment` 快照、`check_client` 返回的既有字段和文案、Codex 账户快照与 Antigravity 额度视图的既有键和值不变。
- `native/quota.rs` 的计费互锁、`agent_account::require_subscription_quota`、`usage.rs::check_agy_quota_value` 发送前准入解析、连接授权与发送路径**均未改动**；本模块不启动进程、不读取凭据、不重连、不重发、不授权发送。

## 五个独立证据面

每个运行时（`codex`、`antigravity`）分别输出，未知值一律为 `null` 或空数组，不从其他证据面推断：

| 证据面 | 来源 | 关键字段 | 未知时的表示 |
| --- | --- | --- | --- |
| `runtime` | host 重新核验的绑定/包身份（`Selection::identity_evidence`、`antigravity::verified_identity`、`native_preview/verify_runtime`） | `id`、`version`、`fingerprint`、`verified`、`evidence`、`source` | `evidence: "absent"`，其余 `null`；未核验时 `evidence: "unconfirmed"` 且版本/指纹清空 |
| `account` | Codex `account/read` 的 host 投影 | `status`、`type`、`planType`、`hint`（已脱敏）、`workspace`、`evidence`、`source` | `status: "unknown"`、`evidence: "absent"`，其余 `null`；Antigravity 的 `agy usage` 本身不提供账户，保留为空 |
| `quota` | 既有 Codex `quota` 投影或 Antigravity 额度视图 | `status`、`evidence`、`source`、`ordinaryUsageAllowed`、`spendControlReached`、`windows[]`（剩余/已用/窗口/禁用/重置/逐窗口证据） | 失败或缺失时 `windows: []`，允许字段 `null` |
| `reset` | 窗口的 `resetsAt` / `resetTime`（经 ISO-8601、数字秒、epoch 零规则解析）与 Codex `resetCreditsAvailable` | `evidence`、`source`、`resetCredits`、`windows[]`（`at`、`state`） | 未提供时 `at: null`、`state: "unknown"`、`resetCredits: null` |
| `updatedAt` | Codex `readAt` / Antigravity `sampledAt` | `sampledAt`、`ageSecs`、`fresh`、`source`、`evidence` | 未读取时均为 `null` |

证据状态：`measured`、`partial`、`absent`、`disabled`、`expired`、`stale`、`clockSkew`、`timeout`、`accountMismatch`、`error`、`unknown`。

## 接入点（全部为可选新增）

- `apps/desktop/src-tauri/src/mac_environment.rs`：`snapshot` 增加 `runtimeQuota`（`schema: 1`，`agents.codex` / `agents.antigravity`），离线路径保持原样。
- `apps/desktop/src-tauri/src/mac_environment/status.rs`：`check_client` 返回的 `String` 及文案不变；核对成功后把结构化证据写入 host book，失败时按超时/其他错误记录；重复核对仍被既有单飞锁和 book 的 `begin/finish` 双重拒绝。
- `apps/desktop/src-tauri/src/agent_account.rs`：Codex 账户快照增加可选 `evidence`；既有字段逐一断言不变。
- `apps/desktop/src-tauri/src/native_preview/mac_personal_acp/usage.rs`：Antigravity 额度视图增加可选 `evidence`；既有键值与发送准入解析不变。
- `apps/desktop/src-tauri/src/native_preview/mod.rs`：连接初始化、发送前预取与额度刷新三条成功路径以及额度查询失败路径同步 book；仅作观察。
- `apps/desktop/src-tauri/src/native/chat/trust/binding.rs`：新增只读 `identity_evidence()`，重新核验安装包/绑定后才返回版本与指纹。

## 校验场景

证据模块与接入测试覆盖：

- **缺失**：从未观察、缺失字段、未核验运行时、无账户、无重置、无时间戳都保持空；不以 0%、1970-01-01 或猜测版本填充。
- **过期**：`sampledAt`/`readAt` 超过 60 秒（与额度中心 live 窗口一致）标为 `stale`、`fresh: false`，窗口逐项标 `stale`；重置时间已到标 `expired` / `state: "reached"`；未来时间标 `clockSkew`，不当作新鲜；非禁用的未知余额不伪造 100%。
- **换号**：Codex `accountRevision` 变化或 host 报 `accountMismatch` 时丢弃旧余额/重置/更新时间；旧账户的迟到响应被 `Rejected`，不会覆盖新账户的身份或额度。
- **超时**：Codex `quota.failure.timeout` 与 Antigravity `timeout` 清空额度、重置与更新时间证据，保留独立核验成功的账户/运行时证据；旧值不显示为当前。
- **恢复**：同一账户/运行时之后的有效样本恢复 `measured` 并推进 `revision`。
- **防重复刷新**：`begin` 对同一运行时并发第二次返回 `None`；错误 ticket 不能清除新尝试；相同样本再次提交为 `Unchanged` 且不推进 `revision`；更旧样本为 `Rejected`。
- **解析复用**：Orca 风格 stdout 噪声信封发现、模型轮次（`num_turns`、`denied_actions`、`conversation_id`）拒绝、CodexBar 的 `command.data`/`response`/`summary`/根载荷发现与 `displayName`/`bucketId`/`remaining` 别名、`reset` 的 ISO-8601/数字/epoch 零处理、重复 id、超限数组与畸形 `disabled`。

## 复用来源与许可核对（固定引用）

| 来源 | 固定版本/提交 | 许可证与版权 | 引用文件 | 采纳范围与排除项 |
| --- | --- | --- | --- | --- |
| Orca | `v1.4.308` = `793dd75aa78902f328be633ec0dff17550b74cb3`（tag 与提交本地复核一致） | `MIT`，`Copyright (c) 2026 Lovecast Inc.`（LICENSE 原文复核） | `src/main/rate-limits/providers/antigravity/antigravity-usage-response.ts`、`antigravity-usage-command.ts` | 仅独立改写：日志噪声中的 JSON 信封发现、`usage` 命令校验、模型轮次拒绝、零重置视为未安排、未知窗口保留名称。未引入 PATH/安装目录发现、凭据门禁、UI、应用包或任何 TypeScript 源码。 |
| CodexBar | `v0.88.3` = `d96dcb15f2c1e7cd74e508ab29ea0f316af3bf68`（tag 与提交本地复核一致） | `MIT`，`Copyright (c) 2026 Peter Steinberger`（LICENSE 原文复核） | `Sources/CodexBarCore/Providers/Antigravity/AntigravityQuotaSummaryParser.swift`、`AntigravityStatusProbe.swift` | 仅独立改写：载荷候选发现、bucket/remaining 别名、ISO-8601/数字重置解析与 epoch 零为未知。未引入 `auth.json`/OAuth 读取、本地会话/数据库/偏好发现、PATH 查找、应用、CLI、UI 或 Swift 源码。 |

完整 MIT 原文已补入 `THIRD_PARTY_NOTICES.md`（含 CodexBar），并同步 `ACKNOWLEDGEMENTS.md`、`docs/open-source/INTEGRATION-REGISTER.md`、`docs/open-source/OPEN-SOURCE-ACKNOWLEDGEMENTS-REGISTRY.md` 与 `docs/open-source/REUSE-MAP.md`。两处上游都是独立参考；没有整包引入，也没有改变任何第三方依赖清单或锁文件。

## 测试命令与结果

在 `runtime-quota-030/apps/desktop/src-tauri`：

```bash
cargo test --locked --bin Libravion -- --test-threads=1
```

- 新增模块定向：`cargo test --locked --bin Libravion native::quota:: -- --test-threads=1` → 23 passed（原 `native/quota` 互锁 5 项保持通过）。
- 接入断言：`evidence_is_optional`（Codex 既有投影字段逐项不变 + 可选 `evidence`）、`quota_view_keeps`（Antigravity 既有键值不变 + 可选 `evidence`）均通过。
- 全量结果以 PR 的同一提交回执为准；未在该工作区运行真实账户/真实 `agy` 查询。

## 限制与未授权项

- 未执行真实账户登录、真实额度读取、真实模型发送、计费/充值/重置操作或任何额外付费验证；真实账户、费用与 HOLD 项需另行授权。`AUTH-B3` 保持 `REJECTED`，`AUTH-B4-T1A` 保持 `HOLD`。
- 证据是 host 侧展示/核验辅助，60 秒 live 窗口，**不是**发送准入依据；发送仍由原有 Codex 计费互锁与 Antigravity 分组准入解析决定。
- Antigravity 的账户身份在 `agy usage` 输出中不存在，故保持 `unknown`/空值；这是有意保留未知，而不是遗漏。
- `check_client` 对 Antigravity 的结构化证据优先使用通用载荷解析，旧文本 `response` 仅作为标签回退；若未来 `agy` 输出既非结构化也非已知文本标签，证据保持为空。
- 前端额度中心仍只渲染既有字段；证据已在 host 返回中可选提供，UI 展示留给主线后续接入。
- 未做 Windows 构建/测试与真实 macOS 实机验证；本 PR 的验证为隔离单元/集成测试（以合成的 `agy usage` JSON、Codex 夹具与证据状态机输入）。
- 未修改数据库 schema、迁移、备份/恢复、更新签名或连接授权策略；回退只需撤销本分支/PR 的提交。
