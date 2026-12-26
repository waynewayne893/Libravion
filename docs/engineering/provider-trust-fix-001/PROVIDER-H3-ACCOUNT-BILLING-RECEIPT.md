# PROVIDER-H3-ACCOUNT-BILLING-RECEIPT.md

**任务**：`LIBRAVION-ENG-MAC-001-PROVIDER-H3-ACCOUNT-BILLING-002` · H3-B ~ H3-E（账户 · 计费 · 动态模型能力）
**执行者**：MiniMax Code · M3.1 Flash
**战略授权**：本会话显式批准 **E-1 + E-2 + E-3**（准入实现、审批写入入口、契约裁决）并继续
**最终状态**：**`H3_EXECUTED_WITH_EVIDENCE`**（H3-B/C/D/E 全部完成；账本现处于受控 QUARANTINED 状态，下一次启动需新的系统代次）

---

## 0. 结论摘要

1. **E-1 受门控准入入口**、**E-2 policy-3 人工审批写入入口**、**E-3 契约裁决**均已实现并通过确定性测试；实现位于 `native/chat/h3_probe.rs`，**仅在 `cfg(any(test, h1_handshake_probe))` 下编译**，默认 Release 产物中不含任何 H3 诊断标记（15 项标记扫描全部 ABSENT）。
2. **H3-B 成功**：一次受控 Codex App Server 启动即完成 `initialize/initialized`、`config/read`、`configRequirements/read`、`account/read {refreshToken:false}`；**已持久化认证可直接复用，未发生任何 OAuth**（预算 0 未消耗）。
3. **H3-C 成功**：`model/list` 实测返回 **9 个可见模型**（1 页、无游标、未截断）与 **13 个含隐藏模型**（4 个 hidden，含 `gpt-reserve`、`gpt-5.6-sol`、`gpt-5.6-terra`、`codex-auto-review`）；默认模型 `gpt-6.3-astra`，各模型实际返回了 `supportedReasoningEfforts` 与 `defaultReasoningEffort`。
4. **H3-D 成功**：`account/rateLimits/read {supportsLunaReserve:false, excludeResetCreditDetails:true}` 实测 `ordinaryUsageAllowed=true`（布尔）、`spendControlReached=false`、`credits.hasCredits=false`、`resetCreditsAvailable=0`；账户前后两次读取一致。
5. **H3-E 完成**：有界关闭得到 `root=WAIT:0`、`grp=EMPTY_OBSERVED`、`pipes=1`、`descendants=UNKNOWN`、`lease=QUARANTINED / HELPER_SCOPE_UNCONFIRMED`——**保守状态被保留，未清除 quarantine，未伪造退出证据**。
6. **执行预算全部合规**：App Server 启动 1 次、新审批写入 1 次、新 generation 1 次、OAuth 0、模型请求 0、thread/turn 0、Credits 购买/兑换 0、Reserve 启用 0、API Key fallback 0、计费渠道切换 0、系统重启 0。
7. **后续影响（必须记录）**：新 generation 2 处于 `QUARANTINED`，且当前系统启动代次与恢复代次相同 ⇒ **在下次真实重启并完成新的正式恢复之前，不能再启动 Provider**（既有契约的幂等约束，非本轮缺陷）。

---

## 1. 固定基线与本轮源码变更

| 项 | 值 |
|---|---|
| Repository / Branch | `waynewayne893/Libravion` / `minimax/macos-provider-trust-fix-001` |
| 上一轮 Final Source Candidate | `a0bdb79a771eb634c2adaeb3240830a02150c86b` |
| 本轮 Evidence HEAD（执行前） | `148fec1663b7b07b0cfa1f2bd635a0c54f1bf6df` → H3-A 归档提交 `64e097e32fed51081637c92e78aeb1b6f311e2a5` |
| 本轮源码变更 | `native/chat/h3_probe.rs`（**新增**）、`native/chat/mod.rs`、`native/chat/h1_probe.rs`、`native.rs`、`native/chat/tests.rs` |
| 默认 Release 产物（本轮重建） | SHA-256 `<SHA256_REDACTED>`，`Mach-O 64-bit executable arm64` |
| H3 诊断 probe 产物 | SHA-256 `<SHA256_REDACTED>`，arm64（摘要与构建路径绑定） |
| 官方安装 | `/Library/Application Support/Libravion/providers/codex/0.179.0`（只读，未变） |
| 主程序 / 包清单 / codesign | `dff4bebb…ab7bf` / `1ed1b865…4225` / team+leaf 通过（与基线一致） |
| 当前 policy-3 Pin | `<CURRENT_POLICY3_PIN_SHA256_REDACTED>` |
| scope / config 摘要 | `<SCOPE_SHA_PREFIX_REDACTED>…b6be8` / `<CONFIG_SHA_PREFIX_REDACTED>…e5f5`（均未变） |

### 1.1 Release 隔离验证（默认 Release 不得含诊断入口或诊断标记）

| 标记 | 结果 |
|---|---|
| `--h3-approve` / `--h3-account` | ABSENT |
| `H3_APPROVE_DONE` / `H3_ACCOUNT_DONE` | ABSENT |
| `h3-human:` / `h3_probe` / `人工授权` / `h3-approval-archive-v1` / `H3 诊断阶段仅允许` | ABSENT |
| 既有标记 `RECOVERY_PROBE_DONE` / `H1_PROBE_DONE` / `H2_AUTH_DONE` / `--recover` / `--codex-state` / `--h2-auth` | ABSENT |
| Release + `--cfg h1_handshake_probe` | **构建失败，exit 101**（`compile_error!`：`The H1 handshake diagnostic probe is forbidden in release builds`） |

### 1.2 回归

| 轮次 | 结果 |
|---|---|
| H3 新增 6 项契约测试 | 6 passed / 0 failed |
| 全量回归（最终） | **427 passed / 0 failed / 3 ignored**（running 430，exit 0，82.48 s） |
| 连续两轮全量回归 | 均 427 passed / 0 failed / 3 ignored（83.16 s / 84.97 s） |

> **附带修复（必须记录）**：首轮全量回归出现 1 次 `host_crash_same_boot_and_simulated_boot_reconciliation` 失败（`WouldBlock`）。根因是**既有测试竞态**：崩溃 peer 派生的子进程在 exec 前短暂继承了账本目录锁，而该测试的重开路径没有使用已有的有界重试助手。修复方式与 D-FIX-002 一致——**只给"崩溃后重开"路径加有界等待，不放宽任何故意互锁断言**（`recovery_current_resource_conflict_is_rejected` 与 `Owner::open` 必须失败的断言均未改动），随后连续三轮全量回归稳定通过。

---

## 2. E-1 / E-2 / E-3 实现与裁决

### E-1 受门控准入入口（新增 `native/chat/h3_probe.rs`）

| 能力 | 实现 |
|---|---|
| 编译期门控 | `#[cfg(any(test, h1_handshake_probe))]`；Release 不编译、且 release+probe 被 `compile_error!` 拒绝 |
| RPC 白名单 | `allow_h3_rpc`：`initialize / config/read / configRequirements/read / account/read / model/list / account/rateLimits/read`；**不含** `thread/start`、`thread/resume`、`thread/read`、`turn/start`、`command/exec`、`account/login/start`、`account/login/cancel` |
| 通知策略 | `account/updated` → 置脏；其余任何通知（含聊天类事件）→ **异常**，拒绝继续 |
| 启动与身份 | `trust::inspect(INSTALL)` 取当前 Pin；启动前/启动后各做一次 `recheck_runtime` 身份复核 |
| 关闭 | 复用既有 `Server::close_chat()` 有界关闭与 `group_state` 判定 |

### E-2 policy-3 人工审批写入入口

| 能力 | 实现 |
|---|---|
| 人工授权文件 | 私有文件（0600）、严格 JSON（`deny_unknown_fields`），绑定：授权 id、授权人、生效/失效时间、**Pin 摘要**、**scope 摘要**、**账本摘要**、**generation**、四项预算 |
| 授权门禁 | 纯函数 `verify_authorization_core` + `verify_authorization`（追加账本摘要精确等值）；过期/未生效/超窗/摘要不符/代次不符/OAuth 预算≠0/模型请求预算≠0/启动预算≠1/世代预算≠1 一律拒绝 |
| 审批写入 | `INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,?,?)`，`approver='h3-human:<authorization_id>'`；写入前先读出历史行 |
| 历史审批留存 | **先写只读审计副本**（账本外的本地受限 0600 文件，含历史 Pin 原文与其摘要），再替换单槽 |
| 启动侧绑定 | 启动阶段不再依赖授权里的旧账本摘要，而是绑定**审批收据中的写后账本摘要**（`verify_approval_receipt`）：授权后账本有任何变化即拒绝启动 |

### E-3 安全契约裁决（依冻结契约作出）

| 编号 | 裁决 | 依据 |
|---|---|---|
| E-3.1 单槽审批语义 | **替换 `approval.id=1`，历史审批行原样归档到账本外的本地受限审计副本**；**不**升版 schema、**不**在状态目录新增文件 | 契约 §7.5「不得修改 Ledger schema；不得在 state 目录新增文件」；契约 R3 已预期「v3 指纹与 v2 不同 → 首次切换需人工重新核对指纹」，即单槽替换是设计内的过渡 |
| E-3.2 scope 的 policy 代次 | **保持持久化 scope 逐字节不变（`policy: 2`）**；该字段是**冻结的隔离 scope 契约版本**，不是 Pin 的决策代次；Pin 代次由 Pin 自身与审批行承载 | 契约 §5 第 4 条与 §7.5 要求 scope 摘要精确等值且不变更；scope 摘要 `<SCOPE_SHA_PREFIX_REDACTED>…` 已被恢复门禁与既有证据冻结。**命名歧义留作 R2 契约澄清项** |
| E-3.3 审批有效期与再核验 | 审批绑定 **Pin 摘要 + scope 摘要 + 账本摘要 + generation + 时间窗（≤24h）+ 预算**；时间窗与预留在执行入口强制校验，账本侧通过 `approver` 记录授权 id；**不**改表结构 | 与既有 `approved_at/approver` 列语义一致，且不引入 schema 变更 |

---

## 3. 执行记录

| 步 | 动作 | 结果 |
|---|---|---|
| H3-A 前置 | 22 项只读门禁复跑 | allGates=true，账本摘要未变 |
| 授权落盘 | 写人工授权文件（0600，1 小时窗口） | `LIBRAVION-H3-PROVIDER-ADMISSION-001` |
| **E-2 审批写入** | `--h3-approve` | **exit 0**，stderr 空；`approver=h3-human:LIBRAVION-H3-PROVIDER-ADMISSION-001`；历史审批归档 13322 字节（0600）；账本 `<LEDGER_SHA_PREFIX_REDACTED>…` → `<LEDGER_SHA_PREFIX_REDACTED>…` |
| **H3-B/C/D/E 会话** | `--h3-account`（**唯一一次 App Server 启动**） | **exit 0**，stderr 空；`sessionOk=true`；2026-12-24T03:51:38-0800 → 03:51:54-0800（16 s）；generation 1 → **2**；账本 `<LEDGER_SHA_PREFIX_REDACTED>…` → `<LEDGER_SHA_PREFIX_REDACTED>…` |

**观测到的通知**：`remoteControl/status/changed`（disabled，允许）、`account/updated`（**置脏标记**）。按冻结契约，`account/updated` 会作废计费回执并要求重连复核；本轮未发送任何请求，且两次 `account/read` 的账户标识完全一致（`stable=true`），但**该通知意味着后端在会话期间刷新过账户状态，下一次连接必须重新读取账户与额度**（见 §9 风险 H3-R3）。

---

## 4. H3-B — 账户与认证复用

| 项 | 实测 |
|---|---|
| 认证方式 | `type=chatgpt`（ChatGPT OAuth 订阅），`requiresOpenaiAuth=true` |
| 订阅类型 | `planType=plus` |
| 后端来源 | `workspaceRouting.backendOrigin=https://chatgpt.com`（官方来源校验通过） |
| 账户标识 | `accountIdMasked=sha256:<ACCOUNT_ID_MASKED_REDACTED>`、`userIdMasked=sha256:<USER_ID_MASKED_REDACTED>`（仅掩码摘要，原值未落盘） |
| 邮箱 | `g***@<EMAIL_DOMAIN_REDACTED>`（掩码投影） |
| ChatGPT 订阅计费 vs API 计费 | 已区分：账户类型为 ChatGPT 订阅；额度响应来自订阅额度桶（`limitId=codex`、`planType=plus`）；**未**出现 API Key 账户分支（`apiKey` 类型会被 `validate_account_response` 直接拒绝） |
| 已持久化认证是否可直接复用 | **是**：同一持久化 `codex-home` + Keychain 条目下 `account/read` 直接成功，**未触发 OAuth、未触发重新登录**（`account/login/*` 不在白名单内） |
| `refreshToken=false` 表述边界 | 该参数仅表示**不请求刷新令牌**，**不构成"绝对无网络访问"的保证**；本轮未据此声称任何网络事实 |

---

## 5. H3-C — 动态模型能力发现

请求形态（与生产实现一致）：`model/list {cursor, limit:100, includeHidden:false, modelProvider:"openai"}`；另做一次 `includeHidden:true` 的**附加**枚举以记录 hidden 条目。分页上限 16 页，实际 **1 页、无 nextCursor、未截断**。

### 5.1 可见模型（9 个）

| 模型 ID | 显示名 | 默认 | hidden | 支持的 reasoning effort | 默认 effort |
|---|---|---|---|---|---|
| `gpt-6.3-astra` | GPT-6.3-Astra | **是** | false | low, medium, high, xhigh, max, ultra, persistent | low |
| `gpt-6.2-astra` | GPT-6.2-Astra | 否 | false | low, medium, high, xhigh, max, ultra | low |
| `gpt-6.2-sol` | GPT-6.2-Sol | 否 | false | low, medium, high, xhigh, max, ultra | low |
| `gpt-6.1-terra` | GPT-6.1 Terra | 否 | false | low, medium, high, xhigh, max, ultra | low |
| `gpt-6.1-sol` | GPT-6.1-Sol | 否 | false | low, medium, high, xhigh, max, ultra | low |
| `gpt-6-astra` | GPT-6-Astra | 否 | false | low, medium, high, xhigh, max, ultra | low |
| `gpt-6-sol` | GPT-6-Sol | 否 | false | low, medium, high, xhigh, max, ultra | medium |
| `gpt-6-luna` | GPT-6-Luna | 否 | false | low, medium, high, xhigh, max | medium |
| `gpt-5.6-luna` | GPT-5.6-Luna | 否 | false | low, medium, high, xhigh, max | medium |

### 5.2 隐藏模型（4 个，仅在 `includeHidden:true` 时出现）

| 模型 ID | 显示名 | hidden | 支持的 effort | 默认 effort |
|---|---|---|---|---|
| `gpt-reserve` | GPT-Reserve | **true** | low, medium, high, xhigh, max | medium |
| `gpt-5.6-sol` | GPT-5.6-Sol | **true** | low, medium, high, xhigh, max | low |
| `gpt-5.6-terra` | GPT-5.6-Terra | **true** | low, medium, high, xhigh, max | medium |
| `codex-auto-review` | Codex Auto Review | **true** | low, medium, high, xhigh, max | medium |

### 5.3 记录到的实际字段

`additionalSpeedTiers`、`availabilityNux`、`availableAccessPrograms`、`defaultReasoningEffort`、`defaultServiceTier`、`description`、`displayName`、`hidden`、`id`、`inputModalities`、`isDefault`、`model`、`modelSpecialty`、`multiAgentVersion`、`serviceTiers`、`supportedReasoningEfforts`、`supportsPersonality`、`upgrade`、`upgradeInfo`。

**边界**：以上为服务端**实际返回**的字段，未做任何推断；**未**由套餐名推断任何模型可用性；**未**硬编码模型列表；未启动 thread/turn，未发送任何推理请求。

---

## 6. H3-D — 计费安全门禁

请求：`account/rateLimits/read {supportsLunaReserve:false, excludeResetCreditDetails:true}`（冻结参数，未改动）。

| 项 | 实测 |
|---|---|
| `ordinaryUsageAllowed` | **true**（布尔，严格满足门禁） |
| `spendControlReached` | 顶层未返回；额度桶内 `false` → 未触达消费上限 |
| 普通订阅额度窗口 | primary：300 分钟，已用 **0%**；secondary：10080 分钟（7 天），已用 **97%** |
| 额度重置时间 | primary `resetsAt=1798131109`；secondary `resetsAt=1798343836` |
| 数据新鲜度 | 计费回执 `fresh=true`（`BILLING_RECEIPT_MAX_AGE=15s` 门禁内） |
| 账户绑定 | 额度 `accountIdMasked` 与 `account/read` 绑定账户一致；`generation=2` 绑定本次世代 |
| 普通额度 vs 额外 Credits | 额度桶 `credits={hasCredits:false, unlimited:false, balance:"0"}`；`rateLimitResetCredits.availableCount=0` → **无额外 Credits**；二者与 `ordinaryUsageAllowed` 分列记录 |
| Reserve | 未启用（请求显式 `supportsLunaReserve=false`；响应中未出现 reserve 额度） |
| 禁止动作 | 未购买 Credits、未兑换 Credits、未启用 Reserve、未使用 API Key fallback、未切换计费渠道、**未为验证额度发送任何模型请求** |

> **重要观察**：模型目录中存在隐藏模型 `gpt-reserve`（GPT-Reserve）。本轮**仅记录其存在**，**未**启用、未申请、未使用。

---

## 7. H3-E — 受控关闭

| 证据 | 值 |
|---|---|
| root | `WAIT:0`（根进程正常退出） |
| process group | `EMPTY_OBSERVED`（组内无残留） |
| descendants | **`UNKNOWN`**（辅助进程退出无法证明 ⇒ 按契约保留未知） |
| pipes | `1` / `pipesDrained=true`（管道已排空） |
| forced kill | `false`（未强杀） |
| anomaly | `false`（无未授权事件） |
| 身份复核 | 启动前 / 关闭后均通过（`recheckBeforeClose/AfterClose=true`） |
| 账本终态 | generation 2：`lease=QUARANTINED`、`reason=HELPER_SCOPE_UNCONFIRMED`、`requestCount=0`、`integrity=ok` |

**未**清除 quarantine、**未**写 `CHAT_ONLY_QUIESCED`、**未**伪造进程退出证据。官方 profile 的 `helpers_cleared()` 恒为 false，因此 `HELPER_SCOPE_UNCONFIRMED + UNKNOWN` 是**契约预期的保守结果**，不是失败。

---

## 8. 恢复后独立只读核验（16/16 通过）

脚本 `scripts/h3_postverify.py` → `logs/h3-postverify.json`（`mode=ro&immutable=1`，无锁、无写）。

| # | 核验项 | 结果 |
|---|---|---|
| P1 | 账本摘要 == 执行后基线 `<LEDGER_SHA_PREFIX_REDACTED>…` | ✅ |
| P2 | 核验未改动账本 | ✅ |
| P3 | `integrity_check=ok` | ✅ |
| P4 | generation 1 历史 UNKNOWN 状态保留 | ✅ |
| P5 | generation 1 的 policy-2 Pin 未被改写（`<STORED_PIN_SHA_PREFIX_REDACTED>…`） | ✅ |
| P6 | generation 2 的 Pin 为当前 policy-3（`<CURRENT_PIN_SHA_PREFIX_REDACTED>…`） | ✅ |
| P7 | generation 2 处于 `QUARANTINED` | ✅ |
| P8 | generation 2 `descendants=UNKNOWN` | ✅ |
| P9 | scope 摘要未变（`<SCOPE_SHA_PREFIX_REDACTED>…`） | ✅ |
| P10 | 审批行持有当前 policy-3 Pin | ✅ |
| P11 | 审批行 approver 为人工授权标识 | ✅ |
| P12 | 历史 policy-2 审批已原样归档（摘要 == `<STORED_PIN_SHA_PREFIX_REDACTED>…`） | ✅ |
| P13 | recovery 历史保留（1 行，gen 1） | ✅ |
| P14 | `request` 表 **0 行** | ✅ |
| P15 | 无活动 Provider 进程 | ✅ |
| P16 | 无状态锁冲突（`lsof` 空） | ✅ |

---

## 9. 执行预算

| 预算项 | 上限 | 实际 | 说明 |
|---|---:|---:|---|
| Codex App Server 启动 | 1 | **1** | 唯一一次 |
| OAuth / 重新登录 | 0 | **0** | 复用已持久化认证 |
| 模型推理请求 | 0 | **0** | `request` 表 0 行 |
| thread / turn | 0 | **0** | 白名单不含 |
| `account/read` | ≤2 | **2** | 读取 + 飞行中复核 |
| `account/rateLimits/read` | 1 | **1** | 冻结参数 |
| `model/list` | ≤32（2×16 页） | **2** | 可见 + 含隐藏 |
| 新审批写入 | 1 | **1** | approver = 人工授权标识 |
| 新 generation | 1 | **1** | generation 2 |
| 购买/兑换 Credits、启用 Reserve | 0 | **0** | — |
| API Key fallback / 切换计费渠道 | 0 | **0** | — |
| 真实 Recovery | 0 | **0** | — |
| 系统重启 | 0 | **0** | — |
| 自动重试 | 0 | **0** | 任何失败即停 |

---

## 10. 禁止事项遵守声明

本轮**未**发起 OAuth / 重新登录、**未**发送模型请求、**未**启动 thread/turn、**未**购买或消耗 Credits、**未**启用 Reserve、**未**使用 API Key fallback、**未**自动切换计费渠道、**未**为验证额度发送请求、**未**执行真实 Recovery、**未**重启系统、**未**清除 quarantine、**未**伪造进程退出证据、**未**用 legacy 兼容作为准入凭据、**未**复制凭据数据、**未**猜测不存在的协议字段、**未**硬编码模型列表、**未**由套餐名推断模型可用性。

唯一的生产源码变更是**受编译期门控**的诊断实现（E-1/E-2），默认 Release 不含任何相关入口或标记字符串。

---

## 11. 剩余风险

| ID | 事项 | 状态 |
|---|---|---|
| H3-R1 | **账本现处于 `QUARANTINED`（generation 2）**：在新的系统启动代次到来并完成正式恢复之前，无法再启动 Provider | **未解决**；属既有契约的幂等约束，非本轮缺陷；R2 需处理 |
| H3-R2 | 官方 profile 的 `helpers_cleared()` 恒 false ⇒ 每次关闭都落 `HELPER_SCOPE_UNCONFIRMED` / `UNKNOWN` | 既有契约的有意保守设计；完整辅助进程树证明属 R2 |
| H3-R3 | 会话期间观测到 `account/updated` | 按契约必须作废计费回执并重连复核；本轮两次账户读取一致，但**下一次连接必须重新读取账户与额度** |
| H3-R4 | 次级（7 天）额度窗口已用 97% | 事实记录；本轮未发送请求，不影响结论 |
| H3-R5 | 模型目录含隐藏模型 `gpt-reserve`（Reserve 家族） | 仅记录存在；未启用、未申请、未使用；后续若要评估 Reserve 必须另行授权 |
| H3-R6 | scope 对象中的 `policy: 2` 命名易与 Pin policy 混淆 | 本轮按契约保持逐字节不变；建议 R2 在契约中显式命名该字段语义 |
| H3-R7 | 既有测试竞态（崩溃 peer 子进程短暂继承账本锁）已修（仅重开路径有界等待） | 已修；连续三轮全量回归稳定 |
| H3-R8 | 卷 UUID 锚跨**真实重启**稳定性（R2） | 仍未实测；失败模式 fail-closed |
| H3-R9 | `refreshToken=false` 不等于无网络访问 | 表述边界保持 |

---

## 12. 证据与完整性

| 产物 | 位置 |
|---|---|
| 人工授权（本地受限 0600） | `restricted/h3-authorization.json` |
| 历史审批审计副本（本地受限 0600） | `restricted/h3-approval-audit.json` |
| 审批收据（本地受限 0600） | `restricted/h3-approval-receipt.json` |
| H3 会话收据（本地受限 0600） | `restricted/h3-account-receipt.json` |
| 执行 stdout / stderr | `logs/h3-approve-stdout.log`、`logs/h3-approve-stderr.log`、`logs/h3-account-stdout.log`、`logs/h3-account-stderr.log` |
| 核验产物 | `logs/h3a-admission-check.json`、`logs/h3a-admission-check-preflight.json`、`logs/h3-postverify.json` |
| 构建与回归日志 | `logs/h3-probe-build.log`、`logs/h3-release-build.log`、`logs/h3-release-probe-guard.log`、`logs/h3-full-rust-test*.log` |
| 脚本 | `scripts/h3a_admission_check.py`、`scripts/h3_postverify.py`、`scripts/h3a_stage_public_evidence.py` |

公开仓库侧只提交**脱敏**副本与 SHA-256 清单；真实 Ledger、完整 Pin、账户标识、Keychain 账户、认证数据一律不进入公开仓库。

---

## 13. 归档 SHA（提交后回填）

| 项 | 值 |
|---|---|
| 本轮 Final Source Candidate（实现提交） | `c45d96e`（feat(chat): add gated H3 account, billing and model probe） |
| 本轮 Evidence HEAD（H3-B~E 证据提交） | `30a4844dce9fcad4aed2a37b5d664ed239ed800f`（§13 回填另起一次提交，最终 HEAD 见交付记录） |
| 远端分支 HEAD | `30a4844dce9fcad4aed2a37b5d664ed239ed800f`（与本地一致） |
| `origin/main` | `264eb751261572f1065780100e576ccc5cc116b0`（未改动） |
| 源码变更规模 | 5 个文件，+1408 / −7（`h3_probe.rs` 1130 行新增，`tests.rs` +267，`native.rs` +7，`mod.rs` +5/−2，`h1_probe.rs` +6） |
| 公开证据 | `docs/engineering/provider-trust-fix-001/`，28 项 SHA-256 全部 OK，敏感扫描零命中 |

**提交后复核**：在最终源码上重新构建，默认 Release 产物摘要仍为 `<SHA256_REDACTED>`，H3 诊断 probe 产物摘要仍为 `<SHA256_REDACTED>`（与执行时所用二进制**逐字节一致**），15 项诊断标记在 Release 中全部 ABSENT。
