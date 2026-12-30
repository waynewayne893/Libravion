# PROVIDER-H3-ADMISSION-CHECKPOINT.md

**任务**：`LIBRAVION-ENG-MAC-001-PROVIDER-H3-ACCOUNT-BILLING-002` · H3-A（新运行时准入准备 · 只读）
**执行者**：MiniMax Code · M3.1 Flash
**性质**：**只读核验 + 准入入口分析**；本阶段**未写入审批、未新建 generation、未启动 Provider、未发起 OAuth、未发送模型请求**
**最终状态**：**`BLOCKED_WITH_EVIDENCE`**

---

## 0. 结论摘要

1. **H3-A 的 6 项只读核验全部通过（22/22 门禁）**：恢复后真实 Ledger 的正式恢复状态、recovery 恰为 1、历史 UNKNOWN / policy-2 Pin / 审批记录保留、当前官方运行时通过 policy-3 信任检查、认证域资产完整、无活动 Provider 进程与锁冲突——全部成立，且核验前后 Ledger 摘要未变。
2. **Ledger 机制本身已具备开新 generation 的条件**（`idle()` 接受 `RECOVERED_BY_VERIFIED_REBOOT`、`begin()` 会插入新 `runtime` 行、部分唯一索引已排除该租约）。
3. **但现有正式审批路径无法为当前 policy-3 Pin 创建新的人工审批**：release 构建中不存在可写入真实 Ledger 审批的正式路径（`Profile::Official` 为 fail-closed 桩；唯一的人工审批写入点依赖它；产品层在 release 下根本没有 Owner）。**因此「人工审批」这一项单独不足以放行 H3-B**——还缺一项新增工程实现与一项安全契约决策。
4. **同时，H3-B 所需的受控 App Server 启动在 macOS 上目前没有可用的生产启动器**：生产工作台路径在 macOS 上既发现不到 `codex` 可执行文件，也不具备进程隔离启动能力；唯一能启动官方 `codex app-server --stdio` 的是诊断探针层，其 RPC 白名单不含 `account/read` / `model/list` / `account/rateLimits/read`。这同样需要新增工程实现。
5. **结论**：H3-A 只读阶段已尽其所能，准入所需材料齐备；但**放行 H3-B 需要战略层同时给出两项授权与一项契约决策**（见 §5、§6）。在获得该授权前**停止**，不执行 H3-B 至 H3-E。

---

## 1. 固定基线

| 项 | 值 |
|---|---|
| Repository | `waynewayne893/Libravion` |
| Branch | `minimax/macos-provider-trust-fix-001` |
| Final Source Candidate | `a0bdb79a771eb634c2adaeb3240830a02150c86b` |
| Evidence HEAD（执行前 = 执行后，本阶段未提交源码） | `148fec1663b7b07b0cfa1f2bd635a0c54f1bf6df` |
| 远端分支 HEAD（`git ls-remote`） | `148fec1663b7b07b0cfa1f2bd635a0c54f1bf6df`（与本地一致，Ahead 0 / Behind 0，工作树 clean） |
| `origin/main` | `264eb751261572f1065780100e576ccc5cc116b0`（未改动） |
| 候选→证据提交的源码差异 | `git diff a0bdb79 148fec1 -- apps/desktop/src-tauri/src` → **空**（无源码修改） |
| 官方安装 | `/Library/Application Support/Libravion/providers/codex/0.179.0`（只读） |
| 主程序 SHA-256 | `dff4bebb18d09865a49a8175b4872cbeebeef752e60cdce0d061fa94ad5ab7bf` |
| 包清单摘要 | `1ed1b8653bf4d8e79bdc49d8596ae20e0c99a89fb62b70ed70c5240c99c34225` |
| codesign | team `2DC432GLL2` + leaf `570280b1b090e8ae22ed3450d29aa0388e067ac1`，`--verify --strict` 通过 |
| Release 产物摘要 | `5e7ce72cccb528e4db82902eb223709f371d84b105dee80112a42e29998197e4`（arm64） |
| 恢复探针摘要 | `d0de4fe7473de7668a79338d611478af5e306d55a5f18e6feba63fbfe413a3da`（debug，摘要与构建路径绑定） |
| 真实状态根 | `<HOME>/Library/Application Support/Libravion/providers/codex/state-v1`（只读） |

---

## 2. 恢复后真实 Ledger 状态（本轮基线）

> 恢复前基线 `<LEDGER_SHA_PREFIX_REDACTED>…14fec` **已作废**，不再作为当前基线。当前基线为恢复后摘要。

| 项 | 值 |
|---|---|
| Ledger 路径 | `<STATE_ROOT>/chat-only/lease.sqlite3` |
| SHA-256 | `<POST_RECOVERY_LEDGER_SHA256_REDACTED>` |
| 核验前后摘要一致 | **是**（本轮核验未改动账本） |
| `PRAGMA integrity_check` | `ok`；`user_version=1` |
| `runtime` 行数 / generation | 1 / **1**（未新建世代） |
| `runtime.lease` | **`RECOVERED_BY_VERIFIED_REBOOT`** |
| `runtime.reason` / `root` / `grp` / `descendants` / `pipes` | `HELPER_SCOPE_UNCONFIRMED` / `WAIT:0` / `EMPTY_OBSERVED` / **`UNKNOWN`** / `1`（与恢复前逐字节一致，未被伪造为 `TREE_EXIT_CONFIRMED`） |
| `runtime.pid` / `pgid` | `<PID_REDACTED>` / `<PID_REDACTED>`（历史值，未改写） |
| `recovery` 行数 | **1**：`generation=1`，`new_boot=<BOOT_UUID_REDACTED>`（= 当前启动代次） |
| 历史启动代次 | `<OLD_BOOT_UUID_REDACTED>`（与当前不同 ✅） |
| `approval` 行数 / Pin | 1 / 历史 policy-2 Pin（摘要 `<STORED_POLICY2_PIN_SHA256_REDACTED>`，9 键，policy=2） |
| `approval.approved_at` / `approver` | `1798079086` / `h2-auth-diagnostic`（**未被改写**） |
| `runtime.pin` vs `approval.pin` | 相同（未分叉） |
| `request` 行数 | **0**（无业务请求记录） |
| scope | 重算 `<SCOPE_SHA256_REDACTED>` == 存储 scope |
| 锁定配置 | `config.toml` 摘要 `<CONFIG_SHA256_REDACTED>` == 锁定渲染 |
| 目录/文件权限 | `state-v1` `0700`、`chat-only` `0700`、`codex-home` `0700`、`lease.sqlite3` `0600`、`config.toml` `0600`，属主为当前用户 |
| `chat-only/` 内容 | 仅 `lease.sqlite3`（无残留 journal/wal） |

---

## 3. H3-A 只读核验门禁（22/22 通过）

脚本：`scripts/h3a_admission_check.py` → `logs/h3a-admission-check.json`（只读：以 `mode=ro&immutable=1` 打开账本，无锁、无日志、无写）。

| # | 门禁 | 实测 | 判定 |
|---|---|---|---|
| G1 | Ledger 摘要 == 恢复后基线 | `<LEDGER_SHA_PREFIX_REDACTED>…79a1` | ✅ |
| G2 | 核验未改动账本 | 前后摘要一致 | ✅ |
| G3 | SQLite 完整性 | `ok` | ✅ |
| G4 | generation == 1 且 runtime 行数 == 1 | 1 / 1 | ✅ |
| G5 | 租约 == `RECOVERED_BY_VERIFIED_REBOOT` | 一致 | ✅ |
| G6 | recovery 记录恰为 1 | 1 | ✅ |
| G7 | recovery 绑定当前启动代次 | `new_boot` == 当前 boot | ✅ |
| G8 | 历史 UNKNOWN 状态保留 | `descendants=UNKNOWN`、reason/root/grp/pipes 未变 | ✅ |
| G9 | 历史 policy-2 审批保留 | Pin 摘要 == `<STORED_PIN_SHA_PREFIX_REDACTED>…4763` | ✅ |
| G10 | 审批行数 == 1 | 1 | ✅ |
| G11 | request == 0 | 0 | ✅ |
| G12 | scope 重算 == 存储 | 一致 | ✅ |
| G13 | 锁定配置 == 锁定渲染 | 一致 | ✅ |
| G14 | 官方主程序摘要 | == 基线 | ✅ |
| G15 | 官方包清单摘要 | == 基线 | ✅ |
| G16 | codesign team+leaf | 通过 | ✅ |
| G17 | 当前 policy-3 Pin 严格读取与结构校验 | 无重复键、无结构问题 | ✅ |
| G18 | legacy 兼容性仍可推导（仅留档） | `LEGACY_DEVICE_RENUMBERING_COMPATIBILITY`，`historical_volume_uuid_verified=false` | ✅ |
| G19 | 无活动 Provider 进程 | 0 | ✅ |
| G20 | 无状态锁冲突 | `lsof -D` 与 `lsof` 均无输出 | ✅ |
| G21 | 认证域资产齐备 | 见 §4 | ✅ |
| G22 | 私有权限 | 目录 0700 / 文件 0600 | ✅ |

> **注**：G18 只是记录「历史 policy-2 Pin 仍可被 legacy 规则解释」，**不构成新运行时准入凭据**。准入只认当前 policy-3 Pin 的显式人工审批。

---

## 4. 当前官方运行时（policy-3 信任检查）与认证域

### 4.1 当前 policy-3 Pin

| 项 | 值 |
|---|---|
| 当前 Pin 摘要 | `<CURRENT_POLICY3_PIN_SHA256_REDACTED>` |
| policy / 架构 / 版本 | 3 / arm64 / 0.179.0 |
| 清单条目数 | 51（与恢复前一致） |
| 槽 0 语义 | 卷标识字符串（规范 UUID），全条目一致（`uniformVolumeAnchor=true`） |
| 卷 UUID | `<VOLUME_UUID_REDACTED>` |
| 严格读取 / 结构校验 | 0 问题 |
| 与历史 policy-2 Pin 的关系 | **legacy 兼容可推导，但两者摘要不同 → 当前 Pin 尚未被任何审批记录** |

### 4.2 认证域（只读，未读取任何凭据内容，未触碰 Keychain 秘密）

| 项 | 值 |
|---|---|
| `codex-home/` 条目 | `config.toml`、`installation_id`、`auth.lock`、`auth.json.lock`、`sqlite/`、`log/`、`tmp/` |
| `auth.json` | **不在该目录**（凭据在 Keychain） |
| Keychain 服务 / 账户 | `Codex Auth` / `<KEYCHAIN_ACCOUNT_REDACTED>`（由 canonical CODEX_HOME 派生） |
| Keychain 元数据查询 | **命中**（`exit=0`；属性含 `class=genp`、`acct=<KEYCHAIN_ACCOUNT_REDACTED>`、`svce=Codex Auth`） |
| 是否读取秘密值 | **否**（仅查元数据，未使用 `-w` / `-g`） |
| 结论 | 持久化认证域**已存在且已绑定**；H3-B「复用已持久化认证、不重新 OAuth」在介质层面成立，但**有效性必须在 H3-B 由真实 App Server 实测**，不得由本条推断 |

---

## 5. 正式 policy-3 新审批入口：源码依据与判定

### 5.1 准入链路（已具备的部分）

| 环节 | 源码位置 | 事实 |
|---|---|---|
| 空闲判定 | `native/chat/ledger.rs:75-80` | `idle()` 仅在存在租约不属于 `CHAT_ONLY_QUIESCED` / `RECOVERED_BY_VERIFIED_REBOOT` 时拒绝；恢复后**通过** |
| 世代开启 | `native/chat/ledger.rs:82-96` | `begin(boot, pin, scope)` 要求 `approval` 中存在**精确等值**的 pin，随后 `INSERT INTO runtime` → 新 generation |
| 并发互锁 | `native/chat/ledger.rs:46` | 部分唯一索引 `owner` 排除 `CHAT_ONLY_QUIESCED` / `RECOVERED_BY_VERIFIED_REBOOT`，恢复后的历史行不占用唯一槽 → 新行可插入 |

**结论**：**账本机制侧无阻塞**；阻塞只在「谁来写审批」。

### 5.2 审批写入路径（全部枚举）

| # | 写入点 | 源码位置 | 可达性 | 判定 |
|---|---|---|---|---|
| A | `Owner::approve()` → `INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'local-user')` | `native/chat/mod.rs:418-426` | 依赖 `profile.approved_package()` | **不可达（Official）** |
| B | `Profile::Official::approved_package()` | `native/chat/mod.rs:351-355` | 恒返回 `Err("BLOCKED：发行来源、签名、辅助程序、账户与有效工具权限尚未核验")` | **fail-closed 桩** |
| C | `Profile::Official` 实例化 | `native/chat/product.rs:67-104` | `Host::create()` 仅在 `#[cfg(b1_ui_fixture)]` 下构造 Owner；**release 构建返回无 Owner 的 Host**，任何聊天动作返回「真实 Codex 尚未通过权限与来源核验」 | **release 中不存在** |
| D | H1 诊断探针写入 `approver='h1-diagnostic'` | `native/chat/h1_probe.rs:149-152` | `#[cfg(any(test, h1_handshake_probe))]`（`native/chat/mod.rs:10-11`） | **诊断入口，非人工审批路径** |
| E | H2 诊断探针写入 `approver='h2-auth-diagnostic'` | `native/chat/h2_auth_probe.rs:359-362` | 同上（`native/chat/mod.rs:12-13`） | **诊断入口，非人工审批路径**；历史审批行的 approver 正是它 |
| F | 直接写 SQL | — | — | **禁止**，本轮未执行 |

### 5.3 结构性约束（即便新增实现也必须裁决）

| # | 约束 | 源码依据 | 影响 |
|---|---|---|---|
| C-1 | `approval` 表是**单槽表**：`CREATE TABLE approval(id INTEGER PRIMARY KEY CHECK(id=1), ...)` | `native/chat/ledger.rs:39` | 任何新 Pin 的写入都是 `INSERT OR REPLACE` → **必然替换**历史 policy-2 审批行。指令「不得修改历史审批」与「创建新审批」在现行 schema 下**不能同时满足**：要么授权替换（历史审批另存审计副本），要么升版为追加式审批表 |
| C-2 | 持久化 scope 的 `policy` 字段仍硬编码为 **2** | `native/chat/mod.rs:427-444`、`native/chat/h1_probe.rs:98-115` | 当前 Pin 为 policy 3；新 generation 若携带 policy-2 scope，则 scope 与 pin 代次不一致；若修改渲染，则 scope 摘要变化，而 `reconcile`（`ledger.rs:129`）要求 scope **精确等值**匹配存储 scope → 后续恢复路径会被自身阻断 |
| C-3 | `Profile::Official::helpers_cleared()` 恒为 `false` | `native/chat/mod.rs:292` | 官方 profile 的每次关闭都会落 `HELPER_SCOPE_UNCONFIRMED`（与 generation 1 一致），**不会**产生 `CHAT_ONLY_QUIESCED`；这是既有安全契约的有意保守设计，不应在本轮被绕过 |

### 5.4 判定

> **现有正式审批路径无法为当前 policy-3 Pin 创建新的人工审批，也无任何生产可达的写入点。**
> 依据 §5.2（全部写入点枚举与可达性）与 §5.3 C-1（单槽替换语义）。
> legacy recovery compatibility **未被**用作准入凭据；恢复**不等于**准入。

---

## 6. 是否需要新增工程实现

**需要，且至少两项。** 同时需要一项安全契约决策。

### E-1（新增工程实现 · 必需）：受门控的正式准入/诊断入口

现有 macOS 上的 Codex 启动能力只有两处，且都不满足 H3-B：

| 事实 | 源码依据 | 后果 |
|---|---|---|
| 生产工作台发现器只接受文件名为 `codex.exe` 的可执行文件 | `native.rs:100-118`（`file_name() == "codex.exe"`） | **macOS 上发现不到官方 `codex`** → `connect()` 报「未找到 Codex Runtime」 |
| 生产启动器在非 Windows、非 test 下无法建立进程隔离 | `native.rs:592-610`（`process isolation unavailable on this platform`） | 生产工作台路径在 macOS 上**不能启动** app-server |
| 聊天租约路径 `Owner::launch()` 用 `cmd.spawn()` + `Server::attach()` | `native/chat/mod.rs:472+` | macOS 可用，但 profile 仅 Fixture（合成 peer）或被阻断的 Official |
| H1/H2 探针可启动官方 `codex app-server --stdio --strict-config` | `native/chat/h1_probe.rs:13,130+` | 但 RPC 白名单只有 `initialize/config read/configRequirements read`（`allow_h1_rpc`），**不含** `account/read` / `model/list` / `account/rateLimits/read` |

**最小实现方向**（供战略层裁决，本轮未实施）：新增一个与既有 `h1_handshake_probe` / `h2_auth_probe` 同构的**编译期门控诊断入口**（建议 `h3_probe`），复用 `h1_probe` 的启动、身份复核、账本与有界关闭机制，仅将 RPC 白名单扩展为：

~~~text
initialize → initialized
config/read → configRequirements/read
account/read            { refreshToken: false }
model/list              { cursor, limit, includeHidden, modelProvider: "openai" }
account/rateLimits/read { supportsLunaReserve: false, excludeResetCreditDetails: true }
~~~

并**明确不包含** `thread/start`、`turn/start`、`thread/resume`、`command/exec`、任何写操作与登录动作。

### E-2（新增工程实现 · 必需）：policy-3 人工审批写入入口

需要一个**可达、可审计、绑定人工授权**的写入点：读取当前 policy-3 Pin（`trust::inspect(trust::INSTALL)`）、与人工出示的指纹比对、写入 `approval`、随后 `begin()` 开新 generation。写入时必须记录**人工授权标识**（授权人、指纹、scope 摘要、预算、有效期），且**不得**用 legacy 兼容关系代替指纹比对。

### E-3（安全契约决策 · 必须由战略层给出）

1. **单槽审批的替换语义**：授权「替换 id=1 并把历史审批行另存为只读审计副本」，或升版 schema 为追加式审批表（`user_version` 2）+ 迁移路径。**在裁决前不得写任何审批**。
2. **scope 的 policy 代次**：确认新 generation 的 scope 是否随 Pin 升为 policy 3，以及由此产生的 scope 摘要变化如何与 `reconcile` 的精确等值要求共存。
3. **审批的有效期与再核验**：确认审批是否绑定启动代次、Pin 摘要与 scope 摘要，并在何条件下必须重新审批。

---

## 7. 人工审批所需内容（供战略层直接签发的授权草案）

> 本节是**待签发**的模板，不是已获得的授权。本轮未取得任何新运行时人工审批。

~~~yaml
authorization_id: LIBRAVION-H3-PROVIDER-ADMISSION-001
granted_by: <人工授权人姓名/角色>
granted_at: <ISO-8601 带时区>
expires_at: <ISO-8601 带时区；建议与单次执行同窗口>

scope_target:
  provider: codex
  install_root: "/Library/Application Support/Libravion/providers/codex/0.179.0"
  main_sha256: dff4bebb18d09865a49a8175b4872cbeebeef752e60cdce0d061fa94ad5ab7bf
  package_manifest_sha256: 1ed1b8653bf4d8e79bdc49d8596ae20e0c99a89fb62b70ed70c5240c99c34225
  codesign_team: 2DC432GLL2
  codesign_leaf_sha1: 570280b1b090e8ae22ed3450d29aa0388e067ac1
  expected_pin_policy: 3
  expected_pin_sha256: <CURRENT_POLICY3_PIN_SHA256_REDACTED>

state_target:
  state_base: "<当前用户的 Application Support Codex 持久状态根>"
  expected_ledger_sha256: <POST_RECOVERY_LEDGER_SHA256_REDACTED>
  expected_generation: 1
  expected_scope_sha256: <SCOPE_SHA256_REDACTED>
  expected_config_sha256: <CONFIG_SHA256_REDACTED>
  approval_replacement_allowed: <true|false>   # C-1 裁决结果
  historical_approval_retention: <"audit-copy"|"in-place-replace">

budget:
  app_server_start: 1
  oauth: 0
  model_request: 0
  thread_or_turn: 0
  new_generation: 1
  purchase_or_redeem_credits: 0
  reserve_enable: 0
  api_key_fallback: 0
  billing_channel_switch: 0
  production_source_change: 0

allowed_rpc: [initialize, initialized, config/read, configRequirements/read,
              account/read, model/list, account/rateLimits/read]
forbidden_rpc: [thread/start, thread/resume, turn/start, command/exec,
                account/login/start, account/login/cancel]

billing_gate:
  ordinary_usage_allowed_required_true: true
  spend_control_reached_blocks: true
  supports_luna_reserve: false
  exclude_reset_credit_details: true
  fail_closed_on_missing_null_false_stale_or_account_mismatch: true

stop_conditions:
  - 认证失效或需要 OAuth → 立即停止，不自动重新登录
  - ordinaryUsageAllowed 缺失 / null / false / 过期 / 账户不匹配 → 立即停止
  - 无法证明完整进程树退出 → 保留 UNKNOWN 与保守租约，不清除 quarantine
  - 账本 / Pin / scope / 配置 / 安装树任一摘要漂移 → 立即停止
  - 出现任何未列入 allowed_rpc 的请求 → 立即停止并保留全部证据
~~~

---

## 8. 禁止事项遵守声明

本阶段**未**执行：Provider 启动、OAuth / 重新认证、模型请求、thread/turn、真实 Recovery、新审批写入、新 generation、购买或消耗 Credits、启用 Reserve、API Key fallback、自动切换计费渠道、系统重启、生产源码修改、清除 quarantine、伪造进程退出证据、自动重新登录、直接写 SQL 绕过正式审批、修改历史审批、复制认证数据。

本阶段**未**把 legacy recovery compatibility 当作准入凭据；**未**把恢复成功当作新运行时授权；**未**推测不存在的协议字段；**未**硬编码模型列表；**未**由套餐名推断模型可用性。

---

## 9. 剩余风险

| ID | 事项 | 状态 |
|---|---|---|
| H3-R1 | release 构建缺少可达的官方准入写入点 | **未解决**；需 E-2 |
| H3-R2 | macOS 无可用生产 App Server 启动器 | **未解决**；需 E-1 |
| H3-R3 | 单槽审批的替换/追加语义未裁决 | **未解决**；需 E-3 |
| H3-R4 | 持久化 scope 仍为 policy 2 | **未解决**；需 E-3 |
| H3-R5 | 官方 profile 的 `helpers_cleared()` 恒 false → 关闭必落 `HELPER_SCOPE_UNCONFIRMED` | 既有契约的有意保守设计；H3-E 必须保留 UNKNOWN，不得清除 |
| H3-R6 | Keychain 元数据存在 ≠ 认证有效 | **未验证**；只能在 H3-B 由真实 App Server 实测 |
| H3-R7 | R2：卷 UUID 锚跨**真实重启**稳定性 | 仍未实测；失败模式 fail-closed |
| H3-R8 | `account/read` 的 `refreshToken=false` **不等于**绝对无网络访问 | 表述边界保持；不得据此声称任何网络事实 |
| H3-R9 | 既有 H3（2026-12-23）阻塞报告基于**临时** H2 home，与当前持久化状态根不同域 | 其结论不可直接外推到当前域；仅作为方法论参考 |

---

## 10. 证据与完整性

| 产物 | 位置 |
|---|---|
| H3-A 只读核验脚本 | `scripts/h3a_admission_check.py` |
| H3-A 核验输出（本地，真实值） | `logs/h3a-admission-check.json` |
| 本地 SHA-256 清单 | `logs/SHA256SUMS-H3-A.txt` |
| 公开脱敏副本 | 仓库 `docs/engineering/provider-trust-fix-001/`（`PROVIDER-H3-ADMISSION-CHECKPOINT.md`、`PROVIDER-H3-ACCOUNT-BILLING-PLAN.md`、`evidence/h3a-admission-check.json`） |

脱敏规则沿用既有公开边界：个人路径、卷/启动代次 UUID、uid/gid、真实 Ledger / Pin / config / scope 摘要与 Keychain 账户名一律脱敏；仅保留 Git 提交 SHA、官方公开常量与两个构建产物摘要。

---

**本检查点到此为止。** H3-B 至 H3-E 在获得 §6 / §7 的授权前**不执行**。

---

## 11. 执行状态更新（2026-12-24，战略层批准 E-1+E-2+E-3 后）

本检查点 §5 的判定（「现有正式审批路径无法为当前 policy-3 Pin 创建新的人工审批」）**已被 E-2 的实现取代**：现已新增**受编译期门控**的 policy-3 人工审批写入入口（`native/chat/h3_probe.rs`），并已实际写入一次人工授权审批。§6 的 E-1/E-2/E-3 已全部实现并裁决，E-3 的裁决依据为冻结契约 §7.5 与 R3。

| 项 | 值 |
|---|---|
| 新增准入/诊断入口 | `native/chat/h3_probe.rs`（仅 `cfg(any(test, h1_handshake_probe))`） |
| 新增 RPC 白名单 | `initialize / config/read / configRequirements/read / account/read / model/list / account/rateLimits/read`（无 thread/turn/login） |
| 人工审批 | approver = `h3-human:LIBRAVION-H3-PROVIDER-ADMISSION-001`，Pin = 当前 policy-3 |
| 历史审批留存 | 原样归档到账本外的本地受限审计副本（0600），摘要与原文均可核 |
| Release 隔离 | 15 项诊断标记全部 ABSENT；release+probe 构建 exit 101 |
| 全量回归 | 427 passed / 0 failed / 3 ignored（连续三轮） |
| 执行结果与证据 | `PROVIDER-H3-ACCOUNT-BILLING-RECEIPT.md` |
| 账本当前状态 | generation 2 `QUARANTINED / HELPER_SCOPE_UNCONFIRMED`；下一次启动需新的系统代次 |
