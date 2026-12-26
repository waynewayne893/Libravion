# PROVIDER-H3-ACCOUNT-BILLING-PLAN.md

**任务**：`LIBRAVION-ENG-MAC-001-PROVIDER-H3-ACCOUNT-BILLING-002` · H3-B ~ H3-E（账户 · 计费 · 动态模型能力）
**执行者**：MiniMax Code · M3.1 Flash
**状态**：**待战略层批准后执行**（本轮仅授权 H3-A 只读准备；H3-B ~ H3-E **未执行**）
**配套文档**：`PROVIDER-H3-ADMISSION-CHECKPOINT.md`（H3-A 只读核验与准入入口分析）

---

## 0. 前置条件（全部满足才可启动 H3-B）

| # | 前置条件 | 当前状态 |
|---|---|---|
| P-1 | H3-A 只读核验通过 | ✅ 22/22 门禁通过（恢复后基线 `<LEDGER_SHA_PREFIX_REDACTED>…79a1`） |
| P-2 | 当前官方运行时通过 policy-3 信任检查 | ✅ 主程序/包清单/codesign/严格 Pin 校验全通过 |
| P-3 | 认证域资产完整、持久化认证已绑定 | ✅ 介质层面成立（有效性须由 H3-B 实测） |
| P-4 | 无活动 Provider 进程与锁冲突 | ✅ 0 进程、`lsof` 无输出 |
| P-5 | **战略层签发新的 policy-3 人工审批授权**（§7 模板） | ❌ **未获得** |
| P-6 | **新增受门控的准入/诊断入口**（E-1） | ❌ **未实现** |
| P-7 | **新增 policy-3 审批写入入口**（E-2） | ❌ **未实现** |
| P-8 | **单槽审批替换语义 + scope policy 代次裁决**（E-3） | ❌ **未裁决** |

> **P-5 ~ P-8 未满足前，H3-B 不得启动。** 本文件给出的是「获批后如何执行」的固定计划，不是执行记录。

---

## 1. 实际协议面（来自当前生产源码，非推测）

下表全部来自 `Final Source Candidate a0bdb79a771eb634c2adaeb3240830a02150c86b` 的生产源码；**没有猜测任何字段**。凡在源码中不存在的能力，一律标注「源码未见」。

| RPC | 参数 / 形态 | 生产源码位置 | 白名单门控 | 校验器 |
|---|---|---|---|---|
| `initialize` | `{clientInfo:{name,title,version}, capabilities:{experimentalApi:true}}` | `native.rs:865,886` | `allow_rpc`（`native/chat/mod.rs:74-86`） | `policy::validate_initialize_response`（`policy.rs:81`）校验 `CODEX_HOME` 绑定 |
| `initialized` | 通知（无 id） | `native.rs:874` | — | 握手后置条件 |
| `config/read` | `{includeLayers:true, cwd}` | `native.rs:930` | 同上 | `policy::validate_effective_config`（`policy.rs:205`）：`sandbox_mode=read-only`、`approval_policy=never`、`web_search=disabled` 等 |
| `configRequirements/read` | `{}` | `native.rs:933` | 同上 | `policy::validate_config_requirements`（`policy.rs:319`） |
| `account/read` | `{refreshToken:false}` | `native.rs:947,979,1037`；`agent_account.rs:226` | 同上 | `policy::validate_account_response`（`policy.rs:518-567`）：`account` 必须非 null、`type=="chatgpt"`、`requiresOpenaiAuth` 若出现必须为 true；提取 `planType` / `accountId` / `userId` / `workspaceRouting.backendOrigin` |
| `model/list` | `{cursor, limit:100, includeHidden:false, modelProvider:"openai"}` | `native.rs:1001-1035` | 同上 | 目录页 ≤ 16；`hidden==true` 的条目被跳过；目录在发送前后必须一致，否则「模型目录发生变化，请重新连接」 |
| `account/rateLimits/read` | `{supportsLunaReserve:false, excludeResetCreditDetails:true}`（聊天路径按需附 `threadId`） | `native.rs:964-971` | 同上 | `policy::validate_rate_limits_response`（`policy.rs:571-601`） |
| `account/usage/read` | `{}` | `agent_account.rs:286` | **不在聊天白名单内**（仅账户中心投影使用） | 可选读取；未实现时记为 rpc 错误码 `-32601` |

**协议边界（必须原样保留的表述）**

- `account/read` 采用 `refreshToken=false`。**这只表示不请求刷新令牌，不构成「绝对无网络访问」的保证**；不得据此声称任何网络事实。
- `account/updated` 是**通知**（无 id）：收到即置脏并作废计费回执（`native/chat/mod.rs:160-171`、`native.rs:957-962`）；**不得**据此推断账户仍有效。
- 源码中**未见** `supportsLunaReserve` / `excludeResetCreditDetails` 之外的 Reserve/Credit 购买或兑换 RPC；本轮也**不得**引入。

### 1.1 计费门禁的既有实现（H3-D 直接复用，不新造）

| 门禁 | 源码位置 | 行为 |
|---|---|---|
| `ordinaryUsageAllowed` 必须为布尔 `true` | `policy.rs:576-578` | 缺失 / null / false / 字符串 → **拒绝**，错误文案「未确认普通订阅额度可用（ordinaryUsageAllowed 非 true），禁止发送且不切换付费 credits/API」 |
| 账户绑定 | `policy.rs:580-590` | 额度返回的 `accountId` 必须与 `account/read` 绑定账户一致，否则拒绝 |
| `spendControlReached` | `policy.rs:591-599` | 顶层或任一额度桶为 true → 拒绝（「账户已触达消费上限」「额度桶已触达消费上限」） |
| 回执新鲜度 | `policy.rs:17,442+`；`native.rs:984` | `BILLING_RECEIPT_MAX_AGE = 15s`；过期即拒绝（「普通订阅额度回执已过期或无效」） |
| 飞行中账户变更 | `native.rs:978-983` | 发送前二次 `account/read`，`user_id`/`account_id` 变化 → 拒绝（「账户核验期间发生变更，已拒绝发送」） |
| generation 绑定 | `policy.rs:418+` | `AccountIdentity.generation` 绑定本次 generation，跨代次不可复用 |
| 普通额度 vs 额外 Credits | `agent_account.rs:145-156` | `credits.hasCredits/unlimited/balance` 为**额度桶内的字段**，与 `ordinaryUsageAllowed` **分列**；`resetCreditsAvailable` 来自 `rateLimitResetCredits.availableCount`，仅**读取**，不得兑换 |

> **fail-closed 判定表（H3-D 强制）**：`ordinaryUsageAllowed` 缺失 / null / false / 过期 / 账户不匹配 / `spendControlReached=true` / 回执超龄 → **一律判定为不可用并停止**。不得通过购买 Credits、启用 Reserve、API Key fallback 或切换计费渠道来「变成可用」。

---

## 2. H3-B — 账户与认证复用（最多一次受控 App Server 启动）

### 2.1 执行步骤（固定顺序）

| 步 | 动作 | 通过判据 | 失败即停 |
|---|---|---|---|
| B-0 | 执行前门禁：Pin/账本/scope/config/安装树摘要、启动代次、锁与进程、审批记录（含新审批授权标识）、预算确认 | 全部一致 | 停止，输出证据 |
| B-1 | 以**受门控入口**启动官方 `codex app-server --stdio --strict-config`（argv 同 H1 探针：`native/chat/h1_probe.rs:13`），cwd 为受控空目录、`CODEX_HOME` 为持久化状态根下的 `codex-home`（`home.rs:332,349`） | 进程组归属确认（`pgid == pid`） | 停止 |
| B-2 | `initialize` → `initialized` | `policy::validate_initialize_response` 通过 | 停止 |
| B-3 | `config/read` → `configRequirements/read` | 两个校验器通过 | 停止 |
| B-4 | `account/read {refreshToken:false}` | 校验器通过（`type=chatgpt`、`requiresOpenaiAuth` 合法） | **若需 OAuth → 立即停止，不自动重新登录** |
| B-5 | 记录：认证方式、订阅类型（`planType`）、账户类型、ChatGPT 订阅计费与 API 计费的区分 | 字段取自实测响应 | — |
| B-6 | 判定「已持久化认证是否可直接复用」 | `account/read` 成功即**认证可复用**；不得由 Keychain 元数据存在推断 | — |

### 2.2 明确不做

- 不发起 `account/login/start` / `account/login/cancel`（不在允许 RPC 列表内）。
- 不自动重新登录、不读取或输出凭据、不复制认证数据、不迁移 `CODEX_HOME`。
- 不读取 Keychain 秘密值。

### 2.3 停止条件

认证失效、`requiresOpenaiAuth` 异常、`account.type != chatgpt`、任一摘要漂移、出现允许列表外的请求 → 立即停止并保留全部证据（含 stderr、租约与账本摘要）。

---

## 3. H3-C — 动态模型能力发现（不启动 thread/turn，不发送推理请求）

### 3.1 执行步骤

| 步 | 动作 | 记录项 |
|---|---|---|
| C-1 | `model/list {cursor:null, limit:100, includeHidden:false, modelProvider:"openai"}` | 首屏条目 |
| C-2 | 按返回游标翻页，**上限 16 页**（与 `native.rs:1004` 一致）；记录是否出现分页与是否有 next cursor | 分页与完整性证据 |
| C-3 | 对每条记录记录：**实际模型 ID、显示名称、默认模型标记、可用性、支持的 reasoning effort、默认 reasoning effort、`hidden` 等实际存在的属性** | 仅记录响应中**实际存在**的字段；字段不存在则写「响应未提供」，**不得**推测 |
| C-4 | 记录 `hidden==true` 的条目数量（`native.rs:1010-1012` 会跳过它们），但**不猜测**其模型 ID 是否可用 | 计数与说明 |

### 3.2 禁止

- 禁止硬编码模型列表；禁止用 ChatGPT 套餐名（如 plus/pro）推断某模型必然可用。
- 禁止 `thread/start`、`turn/start`、`thread/resume`、`command/exec`。
- 禁止为「试一下模型」而发送任何推理请求。

---

## 4. H3-D — 计费安全门禁

| 步 | 动作 | 判据 |
|---|---|---|
| D-1 | `account/rateLimits/read {supportsLunaReserve:false, excludeResetCreditDetails:true}`（无 thread 时不带 `threadId`） | 响应存在且为对象 |
| D-2 | 核验 `ordinaryUsageAllowed` | **必须严格为布尔 true**；缺失 / null / false / 类型不符 → fail-closed |
| D-3 | 核验 `spendControlReached`（顶层与各额度桶） | 任一为 true → fail-closed |
| D-4 | 核验账户绑定 | 额度 `accountId` 与 `account/read` 绑定账户一致；generation 绑定一致 |
| D-5 | 核验额度窗口与重置时间 | `primary/secondary` 的 `usedPercent`、`windowDurationMins`、`resetsAt`；数据新鲜度按 15s 回执上限判定 |
| D-6 | 区分普通订阅额度与额外 Credits | `ordinaryUsageAllowed` = 普通订阅可用性；`credits.*` / `rateLimitResetCredits.availableCount` = 额外 Credits 现状，**只读** |
| D-7 | 输出门禁结论 | 仅当 D-2 ~ D-5 全部通过才可标注「额度可用」；否则标注「不可用（原因）」 |

### 4.1 禁止

购买 Credits、消耗额外 Credits、启用 Reserve、API Key fallback、自动切换计费渠道、**为验证额度而发送模型请求**、修改 `supportsLunaReserve` / `excludeResetCreditDetails` 的冻结取值。

---

## 5. H3-E — 受控关闭（现有运行时安全契约）

### 5.1 关闭协议（沿用既有实现，不新造）

1. 优雅关闭窗口：`graceful_ms` 1500ms（诊断/认证模式）／总窗口 `total_ms` 2500ms（`native/chat/mod.rs:216-218`）。
2. 仅对**自己的直系子进程**在超时后强制终止（`getpgid(pid) == pid` 才 kill），**不做**组杀、不使用保存的 pid。
3. 管道排空检测（stdout EOF + stderr EOF）→ `pipes` 证据。
4. 进程组存在性探测（`kill(-pid, 0)`）→ `grp` 取值 `EMPTY_OBSERVED` / `KNOWN_RESIDUAL` / `UNKNOWN`。
5. 根进程退出状态 → `root`（`WAIT:<code>`）。
6. `descendants`：仅当「辅助进程已核验清空 + 管道排空 + 无异常 + 未强杀 + 身份复核通过」时才可写 `KNOWN_SET_EXITED`；否则写 `UNKNOWN`。

### 5.2 必须记录的实际证据

| 字段 | 来源 |
|---|---|
| `root` | 根进程退出码 |
| `grp`（process group） | 组存在性探测结果 |
| `descendants` | 辅助进程退出证明；**无法证明即 UNKNOWN** |
| `pipes` | 管道排空布尔值 |
| `lease` / `reason` | 账本中的最终租约与原因 |
| 启动前后 Pin / scope / config / 账本摘要 | 用于证明身份未漂移 |

### 5.3 保守规则

- **不得**为让 H3 通过而清除 `quarantine`、写 `CHAT_ONLY_QUIESCED` 或伪造进程退出证据。
- 官方 profile 的 `helpers_cleared()` 恒为 `false`（`native/chat/mod.rs:292`），因此**预期**的关闭结论是 `HELPER_SCOPE_UNCONFIRMED` + `descendants=UNKNOWN`。这属于**预期结果**，不是失败，也不得被「优化」。
- 正常生命周期的进一步完善（完整辅助进程树证明、`CHAT_ONLY_QUIESCED` 落地）属于 R2，不在本轮扩展。

---

## 6. 执行预算（获批后）

| 预算项 | H3-B | H3-C | H3-D | H3-E | 合计上限 |
|---|---:|---:|---:|---:|---:|
| Codex App Server 启动 | 1 | 0 | 0 | 0 | **1** |
| OAuth / 重新登录 | 0 | 0 | 0 | 0 | **0** |
| 模型推理请求 | 0 | 0 | 0 | 0 | **0** |
| `thread/start` / `turn/start` | 0 | 0 | 0 | 0 | **0** |
| `account/read` | 1 | 0 | 0 | 0 | 1 |
| `account/rateLimits/read` | 0 | 0 | 1 | 0 | 1 |
| `model/list` 调用（含翻页） | 0 | ≤16 | 0 | 0 | ≤16 |
| 新审批写入 | 1 | 0 | 0 | 0 | **1** |
| 新 generation | 1 | 0 | 0 | 0 | **1** |
| 购买/兑换 Credits、启用 Reserve | 0 | 0 | 0 | 0 | **0** |
| API Key fallback / 自动切换计费渠道 | 0 | 0 | 0 | 0 | **0** |
| 真实 Recovery | 0 | 0 | 0 | 0 | **0** |
| 系统重启 | 0 | 0 | 0 | 0 | **0** |
| 生产源码修改 | 0（除非 E-1/E-2 另行授权） | 0 | 0 | 0 | **0** |

**无自动重试。** 任一阶段失败即停止，不重复启动、不重发请求。

---

## 7. 失败分类（fail-closed）

| 现象 | 分类 | 处置 |
|---|---|---|
| 启动代次 / Pin / scope / config / 账本摘要漂移 | 身份漂移 | 停止；不重试、不重建认证域 |
| `initialize` / `config/read` / `configRequirements/read` 校验失败 | 运行时契约不匹配 | 停止 |
| `account/read` 返回需 OAuth 或认证失效 | 认证失效 | 停止；**不自动重新登录** |
| `ordinaryUsageAllowed` 非 true / 缺失 / 过期 | 额度门禁 | 停止；不购买 Credits、不切渠道 |
| `spendControlReached=true` | 消费上限 | 停止 |
| 账户在核验期间变更 | 账户漂移 | 停止 |
| 模型目录前后不一致 | 目录漂移 | 停止；不硬编码模型 |
| 出现允许列表外的请求 | 越界 | 停止；保留全部证据 |
| 账本锁被占用 | 并发 | 停止；不强制 |
| 关闭时无法证明进程树退出 | 退出证据不足 | 保留 `UNKNOWN` 与保守租约 |
| 任何非零退出或缺失收据 | 未分类 | 停止；保留全部输出与摘要，交战略层判定 |

---

## 8. 剩余风险与前提

| ID | 事项 |
|---|---|
| H3-P1 | H3-B 的「认证可复用」在 H3-A 只是**介质层面**成立；真实有效性未知，失败模式为立即停止 |
| H3-P2 | `model/list` 的完整分页与字段集合**必须实测**；源码只说明请求形态，不保证 0.179.0 实际返回哪些字段 |
| H3-P3 | 额度的 `ordinaryUsageAllowed` 与 `spendControlReached` 的**实际存在性**由后端决定；缺失即 fail-closed，可能导致 H3-D 必然 fail-closed（这属于正确行为，不是缺陷） |
| H3-P4 | 关闭后租约预期落 `HELPER_SCOPE_UNCONFIRMED`；这会使后续新 generation 仍需走审批与 `begin()` 流程（符合设计） |
| H3-P5 | R2（卷锚跨真实重启稳定性、完整辅助进程树证明、`CHAT_ONLY_QUIESCED` 落地）仍未实测，属后续轮次 |
| H3-P6 | 若 E-1/E-2 以新增受门控模块实现，则该模块**不得**进入 release 构建（既有 `compile_error!` 门禁必须保持） |

---

**本计划为固定执行方案。** 在 P-5 ~ P-8 满足并获得战略层正式批准前，H3-B ~ H3-E **一律不执行**。

---

## 9. 执行状态更新（2026-12-24，战略层批准 E-1+E-2+E-3 后）

本计划已按 §0 的 P-5 ~ P-8 全部满足后执行完毕，实际协议与结果见 `PROVIDER-H3-ACCOUNT-BILLING-RECEIPT.md`。

| 阶段 | 实际执行 | 结果 |
|---|---|---|
| H3-B | 1 次受控 App Server 启动，`initialize/initialized`、`config/read`、`configRequirements/read`、`account/read {refreshToken:false}` | 已持久化认证**直接复用**，OAuth 0 次；账户类型 chatgpt、订阅 plus、官方 backendOrigin |
| H3-C | `model/list` 两次（可见 + 含隐藏），各 1 页无游标 | 可见 9 个、隐藏 4 个；默认 `gpt-6.3-astra`；实际返回 effort 集合与默认 effort |
| H3-D | `account/rateLimits/read {supportsLunaReserve:false, excludeResetCreditDetails:true}` | `ordinaryUsageAllowed=true`、`spendControlReached=false`、无额外 Credits；账户与 generation 绑定一致；回执新鲜度通过 |
| H3-E | 既有有界关闭 | `root=WAIT:0`、`grp=EMPTY_OBSERVED`、`pipes=1`、`descendants=UNKNOWN`、`lease=QUARANTINED/HELPER_SCOPE_UNCONFIRMED`（保守保留） |

**与本计划的两处偏差（据实记录）**：`account/read` 实际调用 2 次（读取 + 飞行中复核，符合冻结契约的二次读取要求）；`model/list` 在生产的 `includeHidden:false` 形态之外**额外**做了一次 `includeHidden:true` 枚举，用于记录 hidden 条目（不涉及任何推理请求）。

**预算**：App Server 1、审批写入 1、新 generation 1、OAuth 0、模型请求 0、thread/turn 0、Credits 0、Reserve 0、渠道切换 0、重启 0、自动重试 0。
