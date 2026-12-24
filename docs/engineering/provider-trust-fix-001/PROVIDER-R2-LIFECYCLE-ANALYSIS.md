# PROVIDER-R2-LIFECYCLE-ANALYSIS.md

**版本**：v1.1（Phase A.1 限定修订；修订项 C1–C6；战略裁决 D1–D6 已记录）
**任务**：`PROVIDER-R2-LIFECYCLE-001` · Phase A / A.1
**执行者**：MiniMax Code · M4
**战略状态（输入）**：`R2_CONTRACT_REVISION_REQUIRED` → 本轮交付后 `READY_FOR_R2_B1_AUTHORIZATION`
**本轮性质**：**限定契约修订，不实施源码**。仅修订既有三份 R2 文档及必要 SHA256 清单。
**未**修改生产源码、**未**修改测试源码、**未**修改真实 Ledger / 认证域 / Keychain、**未**启动真实 Codex Provider、**未**执行 Recovery、**未**执行 OAuth、**未**发送模型请求、**未**重启、**未**运行构建或回归、**未**开展完整重复研究。

**v1.1 修订摘要**：接受 v1.0 的 R2-A 根因、R2-B scope 冻结与 R2-C 当前环境验证结论（战略层已确认）；按 C1–C6 修订阶段模型、R-ESCAPE 测试设计、证据可信边界、纯决策与提交分离、TREE_EXIT 禁止口径、B-1 工作包收敛；按 D1–D6 记录裁决；新增 §5 R-ESCAPE 危害与独立证据设计。

---

## 0. 事实分级约定

| 标记 | 含义 | 判定依据 |
|---|---|---|
| `[F]` | **已验证事实** | 本轮/前轮直接读取的源码行、真实账本只读查询、既有证据文件原文 |
| `[L]` | **系统能力限制** | 由平台/内核/构建配置决定，可从源码与平台语义确定，但未做真机实验 |
| `[A]` | **尚未验证的假设** | 本阶段无授权或无条件验证；必须由后续独立授权轮次证实或证伪 |

> 本阶段**没有**任何运行时执行授权。R2-A 的**真机验证部分全部为 `[A]`**。**未经开页核实的外部资料一律保持 `[A]`**，不得升格。

---

## 1. 固定基线核验

### 1.1 Git 基线 `[F]`

| 项 | 值 |
|---|---|
| Repository | `waynewayne893/Libravion` |
| 分支 | `minimax/macos-provider-trust-fix-001` |
| **Source Candidate** | `c45d96ed717c92b6466d1bc6ebd43681eb0b6b7b` |
| **Evidence HEAD（本轮输入）** | `27ca83496975d6152fbc9518ee81adbe11cb8f9c` |
| `origin/minimax/macos-provider-trust-fix-001` | `27ca83496975d6152fbc9518ee81adbe11cb8f9c`（一致） |
| `origin/main` | `264eb751261572f1065780100e576ccc5cc116b0`（**未改动**） |
| 工作树 | clean |
| 固定基线（Phase A 起点） | `7f6535831a610735833023c5a978149e1082c14f` |
| `git log -1 -- apps/desktop/src-tauri/src` | `c45d96e`（`feat(chat): add gated H3 account, billing and model probe`） |
| `git diff --stat c45d96e..HEAD -- apps/desktop/src-tauri/src` | **空** |

**结论**：**生产源码 Candidate = `c45d96e`**。Evidence HEAD `27ca834` 相对它**只新增 `docs/engineering/provider-trust-fix-001/` 下的文档与公开证据**，源码逐字节未变。**不得假设证据提交即源码 Candidate**——已按要求区分。

### 1.2 关键源文件 SHA-256（`c45d96e` 工作树，公开源码）`[F]`

```
0761ea59cb047cd971f2f9684f116c5279a52397a12d17def2f127f4cb7c1a92  apps/desktop/src-tauri/src/native/chat/mod.rs
794198e074b991b5930ff31ac9e9dc4b421fa905b33864a1849feb31dbb12fb6  apps/desktop/src-tauri/src/native/chat/ledger.rs
fc6ad2b2281c982b81f0a8d3c5f916e2b5f26e5734d1f79ae8fb85a0f1ce371d  apps/desktop/src-tauri/src/native/chat/recovery.rs
1852e59fef3e0552e004445cbb2f095a7cabc2e496c253dd9515c1ab18b57d7e  apps/desktop/src-tauri/src/native/chat/h1_probe.rs
db712a601282ba8952bfe057af52bb87a2046b169273067d10634ca5b1396d99  apps/desktop/src-tauri/src/native/chat/h2_auth_probe.rs
f8b2f04c46125e11c6fc75ccf70fe3017ca3b0feea7acd8fe996f21bc63cf562  apps/desktop/src-tauri/src/native/chat/h3_probe.rs
b28d17aa17f87e0364d38003bfcd7a93401d72b342203734963d36d26ae5b1f6  apps/desktop/src-tauri/src/native/chat/trust.rs
645521518b908dd9f229d339c9d00c7629cd4e7464a7660b4539699aa1fcda88  apps/desktop/src-tauri/src/native/chat/policy.rs
e69a9df3674907a284e7f40e6a4957dad85cb64d925cbf1ac85bcc694edb032e  apps/desktop/src-tauri/src/native/chat/home.rs
e8aeb94df7e15c45bcc2e3bd53654e3d2688a808882072bec7964d5102e9126c  apps/desktop/src-tauri/src/native/chat/product.rs
bc54f9e394f0ee6d3449c7529933d1a09067fe33348438059ffc5b0ee46082cc  apps/desktop/src-tauri/src/native/chat/provider_storage.rs
3f58f7a14a84c1c72a53e7881d456c21803226f8b4734a5de5b91d5783daf165  apps/desktop/src-tauri/src/native/chat/tests.rs
83809da66e76c7dfb80926e4ed03a5cc30828fc512c1d9b9a3ca7a755ec09a35  apps/desktop/src-tauri/src/native.rs
e14080405d27e229d39463a93e0077c5b34845231eee79759c9614bf2acf5499  apps/desktop/src-tauri/src/process_host.rs
b3393406b913665f8c580882de9cd1af45011752e1846966b1d91e9f04e49237  apps/desktop/src-tauri/src/process_host_unsupported.rs
02f11ccf3e9f851b3fed42a711c07269d8056196da8ce5570ed38b332ed39df0  apps/desktop/src-tauri/tests/stdio-fixture.mjs
```

### 1.3 真实 Ledger 只读核验 `[F]`

读取方式：`sqlite3 file:<path>?mode=ro&immutable=1`（不建 `-wal`/`-shm`、不加锁、不写）。

| 项 | 值 |
|---|---|
| 文件 SHA-256 | `<LEDGER_SHA256_PREFIX_REDACTED>…c12a`（完整值见本机受限清单） |
| `PRAGMA integrity_check` | `ok` |
| `PRAGMA user_version` | `1` |
| `runtime` / `approval` / `recovery` / `request` 行数 | 2 / 1 / 2 / **0** |
| `chat-only/` 目录内容 | 仅 `lease.sqlite3`（无 `-wal`/`-shm` 残留） |

| generation | lease | reason | root | grp | descendants | pipes |
|---|---|---|---|---|---|---|
| 1 | `RECOVERED_BY_VERIFIED_REBOOT` | `HELPER_SCOPE_UNCONFIRMED` | `WAIT:0` | `EMPTY_OBSERVED` | `UNKNOWN` | 1 |
| 2 | `RECOVERED_BY_VERIFIED_REBOOT` | `HELPER_SCOPE_UNCONFIRMED` | `WAIT:0` | `EMPTY_OBSERVED` | `UNKNOWN` | 1 |

历史字段（含 `boot`/`pin`/`scope`/`pid`/`pgid`）均未被改写。

### 1.4 既有证据与真实观测基数 `[F]`

| 证据 | 位置 | 用途 |
|---|---|---|
| 冻结信任契约 v1.1 | `RUNTIME-TRUST-IDENTITY-CONTRACT.md` | pin policy 3 语义、审计数据边界、禁止事项 |
| 公开证据边界 | `EVIDENCE-BOUNDARY.md` | 脱敏规则 |
| H3 执行收据（公开投影） | `evidence/h3-execution-summary.json` | 唯一含完整 `shutdown` 段的真实运行证据 |
| H3-R 恢复收据 | `PROVIDER-H3R-RECOVERY-RECEIPT.md` + `evidence/h3r-*` | 恢复后 `descendants` 仍为 `UNKNOWN`、未伪造 |
| H3 计划 §6 | `PROVIDER-H3-ACCOUNT-BILLING-PLAN.md:136` | 既有生命周期规则 |
| 本地受限证据 | `<HOME>/Desktop/Libravion/macos-development/PROVIDER-TRUST-FIX-001/` | 原始收据与清单；本轮仅只读 |
| 本地清单 | 同上 `logs/SHA256SUMS-H3R-RECOVERY.txt`（21 项，本轮未重算） | 完整性锚 |

**真实官方运行时关闭观测总数 = 2**（generation 1、2）。只有 generation 2 留有完整 `shutdown` 收据；generation 1 仅存账本行。

---

## 2. R2-A — 正常生命周期根因分析

### 2.1 生产关闭路径的完整判定链 `[F]`

关闭入口 `Owner::close()`（`native/chat/mod.rs:575-637`）：

```rust
// mod.rs:592-600
let clear = self.profile.helpers_cleared()
    && waited && live && identity
    && !evidence.anomaly && !evidence.forced && evidence.drained
    && status == "WAIT:0" && evidence.group == "EMPTY_OBSERVED"
    && self.recheck().is_ok();

// mod.rs:602-608
let descendants = if evidence.group == "KNOWN_RESIDUAL" { "KNOWN_RESIDUAL" }
                  else if clear { "KNOWN_SET_EXITED" }
                  else { "UNKNOWN" };

// mod.rs:610-620（两条独立语句，见 §2.13）
db.execute("UPDATE runtime SET root=?,grp=?,descendants=?,pipes=? WHERE generation=?", ...)?;
if clear && db.execute("UPDATE runtime SET lease='CHAT_ONLY_QUIESCED' WHERE generation=?1 AND lease='HELD' AND reason IS NULL AND NOT EXISTS(SELECT 1 FROM request WHERE generation=?1 AND business IN ('UNKNOWN','PREPARED','RUNNING'))",[self.gen])?==1 {return Ok(())}

// mod.rs:621-635
self.ledger.quarantine(self.gen,
    if !identity { "IDENTITY" }
    else if evidence.anomaly { "UNEXPECTED_ACTIVITY" }
    else if !self.profile.helpers_cleared() { "HELPER_SCOPE_UNCONFIRMED" }
    else if !evidence.drained { "PIPES_UNKNOWN" }
    else { "EXIT_UNCERTAIN" })?;
```

### 2.2 根因判定（两层）`[F]`

**根因一（代码层）**：`Profile::Official::helpers_cleared()` 是**编译期常量 `false`**（`mod.rs:290-295`），不是任何运行时观测的结果。确定性因果链：

1. `clear` 首项恒 `false` → `clear` 恒 `false`；
2. `descendants` 只能取 `KNOWN_RESIDUAL` 或 `UNKNOWN`，**永远取不到 `KNOWN_SET_EXITED`**；
3. `CHAT_ONLY_QUIESCED` 的 `UPDATE` 永不执行；
4. 每次关闭都 `quarantine()`，`identity` 与 `anomaly` 正常时 `reason` 必然落在 `!helpers_cleared()` 分支 = **`HELPER_SCOPE_UNCONFIRMED`**。

**结论**：`HELPER_SCOPE_UNCONFIRMED` **不是观测到的异常，而是「缺少已知辅助进程集合定义」的 fail-closed 默认值**。

**根因二（证据层）**：账本不变量（`ledger.rs:59`）要求 `CHAT_ONLY_QUIESCED` 必须 `root=WAIT:0` ∧ `grp=EMPTY_OBSERVED` ∧ `descendants=KNOWN_SET_EXITED` ∧ `pipes=1` ∧ `reason IS NULL`。干净关闭时**唯一缺口是 `descendants`**，而它只可能来自「已知辅助进程集合已退出」这一**当前不存在的证据类**。

既有契约已确认（`PROVIDER-H3-ACCOUNT-BILLING-PLAN.md:136`）：「仅当『辅助进程已核验清空 + 管道排空 + 无异常 + 未强杀 + 身份复核通过』时才可写 `KNOWN_SET_EXITED`；否则写 `UNKNOWN`」；`PROVIDER-H3-ADMISSION-CHECKPOINT.md:157`：「官方 profile 的每次关闭都会落 `HELPER_SCOPE_UNCONFIRMED`……这是既有安全契约的有意保守设计，不应在本轮被绕过」。

**状态机本身完整且已被测试覆盖** `[F]`：`Profile::Fixture` 白名单模式下干净关闭确实产出 `CHAT_ONLY_QUIESCED` + `KNOWN_SET_EXITED`（`tests.rs:104-107`）。**缺失的不是状态机，而是 Official 的证据来源。**

### 2.3 三个观测原语的实际证明边界 `[F]`

| 原语 | 源码位置 | 实际证明的命题 | **不**证明的命题 |
|---|---|---|---|
| `child.try_wait()` → `root` | `mod.rs:243-252` | **我们直接子进程（root）**的退出状态；`try_wait` 会 reap 僵尸 | 任何后代进程的存亡 |
| `kill(-pid, 0)` → `grp` | `mod.rs:263-269`、`group_state` `mod.rs:212-219` | **进程组 `pgid==pid` 当前无成员**（`ESRCH`→`EMPTY_OBSERVED`；返回 0→`KNOWN_RESIDUAL`；其它 errno→`UNKNOWN`） | 已 `setpgid`/`setsid` 脱离该组的进程；其它组/会话中的进程 |
| stdout EOF ∧ stderr EOF → `drained` | `mod.rs:230-262` | **没有任何进程仍持有我们 stdout / stderr 管道的写端** | 已主动 `close`/`redirect` 继承 fd 的进程；以 `stdio:'ignore'` 派生的进程；从未继承我们管道的进程 |

`drained` 是三者中最强的（对「脱离进程组但继承管道」的后代仍敏感）。`mod.rs:262` 注释已自限：`Signal zero only probes existence. A recycled group can only block.`

**三者合起来证明的是「root 已正常退出 + root 的进程组已空 + 无人持有我们的管道」，不是「该 generation 的任何后代进程都不再存在」。本轮不把进程组为空等同于完整进程树退出。**

### 2.4 官方辅助进程的创建与退出机制

| 命题 | 分级 | 依据 |
|---|---|---|
| 我们是 root 的唯一父进程，且 `pgid == pid` | `[F]` | `mod.rs:369` `process_group(0)`；`mod.rs:492` `getpgid(pid) != pid` → `进程组归属未确认`；真实账本两行 `pid == pgid` |
| `close_chat` 只在 `getpgid(pid)==pid` 时强杀，且只杀我们未 reap 的直接子进程，不做组杀、不用保存的 pid | `[F]` | `mod.rs:249-253` |
| 锁定配置大幅压缩可能派生辅助进程的子系统 | `[F]` | `home.rs` `LOCKED_DISABLED_FEATURES`（29 项）；`render_locked_config`：`mcp_servers = {}`、`notify = []`、`web_search = "disabled"`、`sandbox_mode = "read-only"`、`approval_policy = "never"`、`[agents] enabled = false`、`[skills.bundled] enabled = false`、`skip_host_skill_discovery = true` |
| 派生环境严格白名单，显式禁止 `*_PROXY` 与 `DYLD_`/`LD_` | `[F]` | `home.rs` `ALLOWED_SPAWN_ENV_KEYS`（5 键）、`FORBIDDEN_ENV_KEYS` |
| `thread/start` 断言 `sandbox = readOnly` 且 `networkAccess = false` | `[F]` | `policy.rs` |
| 凭据存储为 Keychain | `[F]` | `home.rs:212` `cli_auth_credentials_store = "keyring"` |
| `codex-home` **跨 generation 共享**；仅 `cwd` 按代隔离 | `[F]` | `home.rs:287`（`base/codex-home`）、`home.rs:290-292`（`sqlite`/`log`/`tmp` 均在其下）、`home.rs:333-335`（`base/runtime-<gen>/cwd`） |
| 官方 0.179.0 app-server 在该锁定配置下**是否派生任何子进程** | `[A]` | **本阶段无法验证**；锁定配置只降低先验，不构成证明 |
| 官方 harness 存在「在沙箱外运行的网络代理」，经 `*_PROXY` 传给命令 | `[A]`（二手转述，**未开页核实**） | OpenAI《深入了解 Codex 沙箱》搜索摘要 |
| 官方代码库含 `exec-server`、`network-proxy`、`login`（localhost:1455）、`process-hardening`；harness 使用 `setsid()`/`setpgid()`；主进程本身不加沙箱；MCP 子进程派生 | `[A]`（第三方，**非 0.179.0**，未开页核实） | Agent Safehouse 报告（2026-02-12，针对 `0.2.0-alpha.2` / `26d9bdd`） |
| `rust-v0.179.0` 为真实发布 tag | `[A]`（多来源一致，**未开页核实**） | 多个二手来源 |

**本节结论**：官方资料**不足以**支撑「锁定配置下官方 app-server 无辅助进程」。两条 `[A]` 线索（沙箱外网络代理、harness 使用 `setsid()`/`setpgid()`）**抬高**了「存在组外或管道外后代」的先验。**这些资料全部未经开页核实，继续标记为未验证。**

### 2.5 子进程与可能脱离进程组的后代：机器可证伪证据 `[F]`

fixture（`tests/stdio-fixture.mjs` 末尾）建模三类形态：

```js
if (['chat-residual','chat-escape','chat-detached'].includes(mode)) {
  const separate = mode!=='chat-residual'
  const helper=spawn(process.execPath,['-e','setTimeout(()=>{},2300)'],
    {detached:separate, stdio:mode==='chat-escape'?['ignore','inherit','inherit']:'ignore'})
  helper.unref()
}
```

| 模式 | helper 形态 | 观测签名（`tests.rs:196-226`） | 被哪个原语捕获 |
|---|---|---|---|
| `chat-residual` | 同进程组、`stdio:'ignore'` | `root=WAIT:0`、`grp=KNOWN_RESIDUAL` | `kill(-pgid,0)` |
| `chat-escape` | `detached` + 继承我们 stdout/stderr | `root=WAIT:0`、`grp=EMPTY_OBSERVED`、**`pipes=0`** | 管道未排空 |
| `chat-detached` | `detached` + `stdio:'ignore'` | `root=WAIT:0`、`grp=EMPTY_OBSERVED`、**`pipes=1`**、`descendants=UNKNOWN`、`reason=HELPER_SCOPE_UNCONFIRMED` | **无任何原语能捕获** |

`tests.rs:208-215` 断言原文：`"WAIT:0EMPTY_OBSERVED1UNKNOWNHELPER_SCOPE_UNCONFIRMED"`。

**这是「进程组为空 ≠ 完整进程树退出」的机器可证伪证据**：`chat-detached` 的观测签名与完全干净的关闭**逐字段相同**；`reason` 的差异来自 `helpers_cleared()` 的**静态白名单**，**不是**来自观测。

### 2.6 stdin / stdout / stderr 与管道持有者 `[F]`

| 管道 | 我方动作 | 语义 |
|---|---|---|
| stdin（我方写端） | `close_chat` 首行 `self.input.take()`（`mod.rs:226`） | root 读到 EOF，触发其正常退出路径 |
| stdout（我方读端） | `frame()` 得 `n==0` → `Err("标准输出已关闭")` | **所有**写端持有者都已关闭才可能 EOF |
| stderr（我方读端） | 读线程 `Ok(0)` → `stderr_eof=true`（`native.rs:645-650`） | 同上 |

`drained = eof && stderr_eof`（`mod.rs:258`）。`pipes=1` 是**全局性**陈述：观测瞬间无任何进程持有我们 stdout/stderr 写端——涵盖已脱离进程组的后代，只要它仍继承管道。**边界**：可被「主动 close/redirect 继承 fd」「`stdio:'ignore'` 派生」「从未继承」三类行为绕过。

### 2.7 owner wait、进程组观测与后代退出证据的区别 `[F]`

| 概念 | 对象 | 语义强度 |
|---|---|---|
| owner wait（`root`） | 我们的直接子进程 | 精确、可信；**范围仅一个进程** |
| 进程组观测（`grp`） | 进程组 `pgid` | 集合性、只看组成员身份；对 `setpgid`/`setsid` 逃逸失明 |
| 管道排空（`pipes`） | 管道写端持有者集合 | 集合性、**跨进程组**；对主动丢弃 fd 者失明 |
| 后代退出证据（`descendants`） | 该 generation 的全部后代 | **当前不存在任何实现** |

**三者不可互相替代，也不可合成为「进程树已退出」。**

### 2.8 PID / PGID 重用风险

| 命题 | 分级 | 说明 |
|---|---|---|
| `close_chat` 在 `root` 已被 reap 之后才探测 `kill(-pgid,0)` | `[F]` | `mod.rs:243-252` 写 `evidence.waited`；`mod.rs:263` 在循环后探测 |
| 因此 `EMPTY_OBSERVED` 是有意义的观测（未被僵尸污染） | `[F]` | reap 先于探测 |
| root 被 reap 后 `pid` 释放；若被无关进程复用并成为组长 → `KNOWN_RESIDUAL` | `[A]` | POSIX 语义推导；**方向保守（假残留 → 阻断释放）**，与 `mod.rs:262` 注释一致 |
| `kill(-pgid,0)` 对僵尸返回成功 | `[A]` | POSIX 语义；本轮未实测。若成立则组内只剩未 reap 僵尸时得 `KNOWN_RESIDUAL`（**保守方向**） |
| PID/PGID 重用**不会**产生「假干净」 | `[A]` | 假干净只能来自「后代已脱离该组」，与重用无关 |

**结论**：重用风险的唯一后果是**假残留**（fail-closed），不构成安全削弱，但会造成可用性抖动；应通过 `(pid, 启动时间)` 身份比较消除（D2 已批准该元数据）。

### 2.9 异常退出与正常退出的不同证明要求 `[F]`

| 情形 | 既有判定 | 落库结果 |
|---|---|---|
| root 正常退出、未强杀 | `status == "WAIT:0"` ∧ `!forced` | 满足 `clear` 必要项之一 |
| root 非零退出（`h1-exit-nonzero`、`h1-crash`） | 探针链判 `EXIT_UNCERTAIN`（`h1_probe.rs:294-296`；`tests.rs:933-934`） | `QUARANTINED` |
| root 挂死（`chat-hang`） | 超时后 `forced=true` 并 `child.kill()`（`mod.rs:249-253`）；`root` 形如 `WAIT:signal`（`tests.rs:223-225`） | `QUARANTINED` |
| `HELD`/`STARTING` 期间宿主消失 | 下次 `Ledger::open` 强制 `QUARANTINED` + `HOST_LOST` + `root`/`grp`/`descendants`=`UNKNOWN`（`ledger.rs:70`）；`request` 的 `PREPARED`/`RUNNING` 转 `UNKNOWN`（`ledger.rs:63-65`） | `QUARANTINED`（须走正式 Recovery） |
| 业务终态未确认（`cancel-disconnect`、`crash`） | `request.business=UNKNOWN` | `QUARANTINED`；quiesce UPDATE 因 `NOT EXISTS(...)` 不可能成功 |

**不对称性正确**：正常关闭需**全部**条件成立才能释放；异常关闭只需**任一**条件不成立即 quarantine。**不得反向调整。**

### 2.10 真实观测基线 `[F]`

| generation | root | grp | descendants | pipes | reason | request | 强杀 | anomaly | 身份复核 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `WAIT:0` | `EMPTY_OBSERVED` | `UNKNOWN` | 1 | `HELPER_SCOPE_UNCONFIRMED` | 0 | — | — | — |
| 2 | `WAIT:0` | `EMPTY_OBSERVED` | `UNKNOWN` | 1 | `HELPER_SCOPE_UNCONFIRMED` | 0 | `false` | `false` | 关闭前后均通过 |

**2/2 次真实官方运行时关闭都呈现「观测完全干净 + `descendants=UNKNOWN`」的同一签名**；从未出现 `KNOWN_RESIDUAL`，也从未出现 `KNOWN_SET_EXITED`。

> generation 2 会话期间观测到通知 `remoteControl/status/changed` 与 `account/updated`，说明官方运行时存在远控状态推送与账户推送子系统；`[A]` 本轮未能据此判断是否存在对应辅助进程。

### 2.11 附带发现：`Owner::close()` 的 `reason` 归因被短路 `[F]`

`Owner::close()` 的 `reason` 链（`mod.rs:621-635`）只有五分支：`IDENTITY` → `UNEXPECTED_ACTIVITY` → `HELPER_SCOPE_UNCONFIRMED` → `PIPES_UNKNOWN` → `EXIT_UNCERTAIN`。

**`forced`、`status != "WAIT:0"`、`evidence.group == "KNOWN_RESIDUAL"`、`live` 都不在链上**——只参与 `clear`，不参与 `reason`。因此在 `Profile::Official` 下，只要 `identity` 正常且无 `anomaly`，**强杀 / 非零退出 / 组残留 / 管道未排空都会被记成 `HELPER_SCOPE_UNCONFIRMED`**（`PIPES_UNKNOWN` 永不出现）。

**范围限定**：该缺陷**只存在于 `Owner::close()`（生产路径）**。三个探针的链**包含**这些条件（`h1_probe.rs:294-296`、`h2_auth_probe.rs:506-508`、`h3_probe.rs:692-694`），且 `tests.rs:933-935` 断言 `h1-crash`/`h1-exit-nonzero`/`chat-hang` → `EXIT_UNCERTAIN`。

**信息未完全丢失**：`root`/`grp`/`pipes` 三列仍如实记录；但**仅看 `reason` 会误判为「干净但未证明」**。既有测试 `tests.rs:214`（`Owner::close` 路径）、`tests.rs:908`/`1234`/`1283`（探针路径）断言了现行取值。**D3 已裁决：持久化 `reason` 取值与优先级不变，仅批准非持久化诊断投影。**

### 2.12 R2-A 结论

1. `HELPER_SCOPE_UNCONFIRMED` 的实际原因是 `Profile::Official::helpers_cleared()` 为编译期常量 `false`，导致 `descendants` 永远无法取到 `KNOWN_SET_EXITED`，`CHAT_ONLY_QUIESCED` 不可达。**这是有意的保守设计，不是缺陷，也不是异常。**
2. 支撑该保守设计的证据层理由成立且已被 fixture 证伪性验证：三个观测原语**无法区分**「无后代」与「后代已脱离进程组且已丢弃我们的管道」。
3. **不得**用现有原语把「进程组为空」或「管道已排空」当作完整进程树退出的证明；**不得**虚构 `TREE_EXIT_CONFIRMED`（`mod.rs:1`：`A chat-only lease. No tree-exit token is produced or consumed here.`）。
4. 真正缺失的是一类新的证据：对「已知进程集合」的可测量定义与退出证明。
5. 生产可达性 `[F]`：`Host::create()` 在非 `b1_ui_fixture` 构建下返回 `Self::default()`（`product.rs:67-74`，`owner=None`），除 `Status`/`Reject` 外一切动作返回 `真实 Codex 尚未通过权限与来源核验`（`product.rs:144`）；`Profile::Official::approved_package()`/`command()` fail-closed；`h1_probe`/`h2_auth_probe`/`h3_probe`/`recovery`/`provider_storage` 全部 `#[cfg(any(test, h1_handshake_probe))]`（`mod.rs:11,17,19`），release 下 `h1_handshake_probe` 触发 `compile_error!`（`mod.rs:9`）。**故当前生产构建中 `Owner::close()` 不可达、`recovery.rs` 不存在。**

### 2.13 R2-A.1 新增发现：`descendants` 与 `lease` 非原子写入 `[F]`

**由 C4 触发核验，本轮新确认。**

`Owner::close()` 用**两条独立语句**完成落库（`mod.rs:610-620`）：

1. 先 `UPDATE runtime SET root=?,grp=?,descendants=?,pipes=? WHERE generation=?`——**无条件写入 `descendants`**（当 `clear==true` 时即 `KNOWN_SET_EXITED`）；
2. 再尝试 `UPDATE runtime SET lease='CHAT_ONLY_QUIESCED' WHERE ... AND NOT EXISTS(pending requests)`；
3. 若第 2 步影响行数 `!= 1` → 落入 `self.ledger.quarantine(...)`，把 `lease` 改为 `QUARANTINED` 并写 `reason`。

**后果**：当 `clear==true` 但 quiesce `UPDATE` 影响 0 行时（例如关闭时仍有未决 `request`、或 `lease != 'HELD'`、或 `reason` 非空），该行最终为 **`lease='QUARANTINED'` + `descendants='KNOWN_SET_EXITED'`**。

**该状态不会被既有完整性校验拒绝**：`Ledger::open` 的不变量（`ledger.rs:58-62`）只约束 `lease='CHAT_ONLY_QUIESCED'` 的行与 `RECOVERED_BY_VERIFIED_REBOOT` 的行，**不约束 `QUARANTINED` 行的 `descendants`**。因此该不一致会静默存续。

**第二条触发路径（本轮新确认，`[F]`）**：`Owner::send()` 失败时执行 `self.ledger.quarantine(self.gen, "REQUEST_OR_IDENTITY_UNKNOWN")?` 后**立即调用 `let _ = self.close();`**（`mod.rs:508-510`）。此时 `lease` 已是 `QUARANTINED`，但 `close()` 的首条 `UPDATE` **没有 lease 谓词**，仍会无条件写入 `descendants`。因此只要该次 `close()` 的 `clear` 为真，就会把 `KNOWN_SET_EXITED` 写进一个**已被 quarantine 的行**；随后的 quiesce `UPDATE` 因 `WHERE lease='HELD'` 影响 0 行，`quarantine()` 因 `lease IN ('STARTING','HELD')` 也影响 0 行 → **最终行保持 `lease='QUARANTINED'` + `descendants='KNOWN_SET_EXITED'` + `reason='REQUEST_OR_IDENTITY_UNKNOWN'`**。

**满足该路径的条件类（本轮识别，`[F]`）**：`clear` 为真要求 `helpers_cleared()` 为真（Fixture 白名单）且 root `WAIT:0`、未强杀、组空、管道排空、无 anomaly、身份复核通过、关闭前仍存活。逐一对照白名单（`mod.rs:297-344`）与 fixture 行为：

| 模式类 | 是否可能满足 `clear` | 理由 |
|---|---|---|
| `quota-false`/`quota-null`/`quota-missing`/`quota-string`/`account-mismatch`/`spend-control-reached`/`third-party-origin`/`api-key-account`/`account-changed`/`logout`/`account-updated-dirty` | **可能** | 失败来自我方 **policy 校验**（账户/额度/源地址），**不置 `anomaly`**；peer 自身健康，stdin EOF 后正常退出（`WAIT:0`）；这些模式**全部在白名单内** |
| `legacy-omit-isolated`/`isolated-false`/`isolated-string`/`non-ephemeral`/`nonempty-instructions`/`nonempty-workspace-roots`/`paid-tier` | 否 | fixture 对这些模式在 `turn/start` 处 `throw` → 进程非零退出 → `status != "WAIT:0"` → `clear` 为假 |
| `tool-*`/`forbidden` | 否 | 触发 `anomaly` → `clear` 为假 |
| `crash`/`cancel-disconnect` | 否 | root 非零退出 → `clear` 为假 |
| `chat-hang` | 否 | 强杀 → `clear` 为假 |
| `chat-residual`/`chat-escape`/`chat-detached` | 否 | 不在白名单（`helpers_cleared()` 为假） |

**可达性（据实）**：
- 在 `Profile::Official` 下**今天不可达**（`helpers_cleared()` 恒 `false` → `clear` 恒 `false` → `descendants` 只会是 `UNKNOWN`/`KNOWN_RESIDUAL`）；
- 在 `Profile::Fixture` 下**条件类已被识别**（上表「可能」一栏）：白名单模式 + policy 校验失败（不置 anomaly）+ peer 健康退出；
- **具体某个现有测试是否实际产出该不一致行，本轮未运行测试证实（`[A]`）**；
- **但该不一致在现有测试中是静默的**：相关测试（如 `p5_09_account_change_logout_quota_and_synthetic_oauth`、`p5_08`）只断言 `lease` 与 `request` 计数，**不断言 `descendants`**，因此即使发生也不会被任何测试捕获；
- **代码路径存在且未被任何守卫阻止**（`[F]`）。

**处置**：这是 C4（纯决策与提交分离）的直接动因。修订后的契约要求：`descendants` 与 `lease` 必须在**同一原子事务**中落定，最终状态必须依据**实际事务结果与影响行数**确定；纯函数只能产出**候选迁移意图**。**不得改变现有 SQL 安全谓词。** 详见 `PROVIDER-R2-LIFECYCLE-CONTRACT.md` §5.5 与不变量 I-25。

---

## 3. R2-B — Scope 契约澄清

### 3.1 scope 的计算来源 `[F]`

scope 是 JSON 字符串，由**两个彼此独立的生产者**硬编码生成，字段与取值完全相同：

| 生产者 | 位置 | 使用者 |
|---|---|---|
| `h1_probe::build_scope(base, home)` | `h1_probe.rs:98-115`（`"policy": 2` 在 `h1_probe.rs:112`） | `recovery.rs:197`、`h3_probe.rs:435`/`519`、`provider_storage.rs:325`、`tests.rs` |
| `Owner::scope()` | `mod.rs:430-445` | `Owner::start()`、`recheck()`、`recover()` |

字段：`home`、`codexHome`、`configSha256`、`credentialsStore="keyring"`、`provider="openai"`、`authMethod="chatgpt"`、`isolation="isolatedDynamicTools+ephemeral"`、`permission="chat-only"`、`billing="chatgpt"`、**`policy=2`**。

序列化由 `serde_json` 默认 `Map`（`BTreeMap`）决定 → 键按字典序，与插入顺序无关 → 两侧当前**字节一致**（本轮逐字段核对，`[F]`）。

**风险**：两个生产者之间**没有任何测试或断言锁定一致性**；任一侧改动都会静默产生两个不同的 scope 字符串。

### 3.2 scope 的使用位置（全部精确等值或 SHA-256 绑定）`[F]`

| 位置 | 用途 | 比较方式 |
|---|---|---|
| `Ledger::begin`（`ledger.rs:82-97`） | 写入 `runtime.scope` | 落库 |
| `Ledger::reconcile`（`ledger.rs:124-138`） | `WHERE lease='QUARANTINED' AND pin=? AND scope=? AND pin=(SELECT pin FROM approval WHERE id=1)` | **整串精确等值** |
| `recovery.rs:197-206` | `scope_sha256 == expected_scope_sha256` **且** `state_before.scope == scope` | **摘要 + 整串** |
| `h3_probe.rs:435-444` / `519-528` | scope 摘要进入 `ApprovalContext` → 与人工授权 `expected_scope_sha256` 比对（`h3_probe.rs:113-115`） | **摘要精确等值** |
| `provider_storage.rs:325-339` | `--codex-state` 现场重算并输出 `scopeSha256` | 诊断 |
| `Owner::recheck()`（`mod.rs:466-472`） | 每次 `start`/`send`/`close` 前后重算 | 整串 |

当前真实 scope 摘要：`<SCOPE_SHA256_PREFIX_REDACTED>…b6be8`（跨真实重启未漂移，R2-C 已在当前环境关闭）`[F]`。

### 3.3 `policy` 字段的真实语义 `[F]`

| 字段 | 位置 | 取值 | 真实语义 | 是否随时间变化 |
|---|---|---|---|---|
| **pin 的 `policy`** | `trust.rs:469`；`PIN_KEYS`（`trust.rs:562-572`）；`compare_pins`（`trust.rs:854-875`） | 当前 **3** | **Runtime Trust policy 代次**。v2→v3 的实质变化是 identity 槽 0 由 `st_dev` 改为**卷 UUID 锚**。决定 `compare_pins` 的可接受关系：`(3,3)` 仅 `Identical`；`(2,3)` 走 `LEGACY_DEVICE_RENUMBERING_COMPATIBILITY`；其它组合拒绝 | **是** |
| **scope 的 `policy`** | `h1_probe.rs:112`、`mod.rs:444` | **2** | **scope 契约版本常量**，描述本 scope JSON 的字段集/语义版本，与信任身份代次**无关**；`home.rs` `render_locked_config` 首行注释同样写 `(policy 2)` | **否** |

**语义歧义成立**：同名 `policy` 在两个对象中承载完全不同语义，取值恰为 `2` 与 `3`，易被误读为「scope 落后于 pin 一个代次」。**这是命名问题，不是逻辑缺陷**——两侧各自自洽，且没有任何代码跨对象比较这两个值。

### 3.4 五个必须分离的概念 `[F]`

| 概念 | 载体 | 判定的问题 | 现状 |
|---|---|---|---|
| **Runtime Trust policy** | pin 的 `policy` + `compare_pins` | 「哪个运行时身份可信？」 | 完备、已验证（v3→v3 `Identical` 跨真实重启通过） |
| **Scope identity** | scope JSON 字符串 + SHA-256 | 「该 generation 在什么执行封套下运行？」 | 完备、已冻结；**两个生产者，无一致性锁定** |
| **生命周期证据** | `runtime.root`/`grp`/`descendants`/`pipes` + `reason` | 「关闭时观测到了什么？」 | 三类原语完备；**`descendants` 无证据来源** |
| **Lease admission** | `approval` 单槽 + `Ledger::idle()` + `begin` + `reconcile` | 「是否允许开始新 generation？」 | 完备、fail-closed；**恢复 ≠ 准入** |
| **Provider 认证与计费授权** | 人工 `Authorization`（预算）+ `policy` 账户/额度校验 + `BillingReceipt`（15 s）+ Keychain | 「是否允许发请求？按什么计费？」 | 完备、fail-closed；本轮预算已耗尽 |

**这五个概念中，没有任何一个是 scope 的 `policy` 字段。**

### 3.5 结论：scope 冻结，零迁移

**若修改会破坏什么** `[F]`：

| 改动 | 破坏 |
|---|---|
| scope `policy` 由 `2` 改为 `3` | scope 字符串与摘要改变 → (a) `runtime.scope` 已有两行与新值不等 → `Ledger::reconcile` 的 `scope=?` 精确等值失败 → **现有两代无法再被正式恢复**；(b) `recovery.rs:197-206` 双重比对失败；(c) 所有已签发人工授权的 `expected_scope_sha256` 失效；(d) `--codex-state` 诊断摘要改变 |
| 重命名键 / 新增任何键 / 调整任一既有键的值 | 同上（键集或取值变化即字符串变化） |
| 修改 Ledger schema 以「澄清」 | 违反既有契约 §7.5；`Ledger::open` 的 `user_version=1` 与完整性校验会拒绝 |

**允许的动作（不改变任何持久化字节）**：文档澄清（本节）；源码注释；**测试锁定 scope 精确形状与双生产者一致性**（B-1 WP-B1-1）。

**「优先保留兼容性，不得仅为命名整洁引入 Ledger 迁移」的落实**：本轮**不引入任何迁移**；命名歧义通过文档澄清 + 形状锁定测试处理。若未来确需重命名，必须先设计**不破坏既有 `runtime` 行与已签发授权**的迁移方案（当前无此方案）并单独授权。

---

## 4. 生命周期方案设计

### 4.1 评估问题与判定标准

**问题**：能否在当前受限 Chat-only 契约下，以充分的 scoped evidence 安全进入 `CHAT_ONLY_QUIESCED`？

**判定标准**：(C1) 不得声称完整进程树退出；(C2) 不得弱化现有 `UNKNOWN`/`QUARANTINED` 保护，新证据必须是**附加必要条件**，默认路径仍是 `UNKNOWN`；(C3) 不得修改 Ledger schema、scope、pin、任何既有门禁；(C4) 残留假设必须书面化并可被战略层显式接受或拒绝；(C5) 必须明确正常/异常/证据不足三类迁移规则；(C6) 无法在本阶段验证的部分必须标 `[A]` 并列入后续独立授权。

### 4.2 可证明的正常退出范围（现状上限）`[F]`

**可证明**：

> **R-1** root 已退出且退出码 0，未被强杀；
> **R-2** root 的进程组在观测瞬间**无任何成员**；
> **R-3** 观测瞬间**无任何进程持有我们 stdout/stderr 写端**；
> **R-4** 关闭前后运行时身份（scope + 官方包 pin + 系统启动代次）复核均通过；
> **R-5** 会话期间无非预期事件，且 `request` 无 `UNKNOWN`/`PREPARED`/`RUNNING`。

**不可证明**（且不得由 R-1..R-5 推出）：

> **U-1** 任何已 `setpgid`/`setsid` 脱离该进程组的后代已退出；
> **U-2** 任何已主动关闭/重定向继承 fd 的后代已退出；
> **U-3** 任何以 `stdio:'ignore'` 派生、从未持有我们管道的后代已退出；
> **U-4** 任何被 reparent 到 `launchd`/`init` 的后代已退出；
> **U-5** 任何不继承我们的环境标记、因而无法被归因的后代已退出。

### 4.3 三条候选路线

#### 路线 A — 配置学已知集合

以「对该固定官方二进制在锁定 chat-only 配置下的辅助进程分支的**显式正向审查**」确立已知集合，把 `helpers_cleared()` 从常量 `false` 改为「审查结论 ∧ 版本绑定」的受控门禁。

- 证据需求：针对 `0.179.0` 官方包的源码/符号级审查 + 一次受授权的运行时观测。
- 优点：代码改动最小；不改 schema；不引入新系统调用面；不增加关闭时延；`trust::inspect` 已固定版本/摘要，**版本漂移自动 fail-closed**。
- 缺点：结论完全依赖外部审查证据，**本阶段不可获得**；审查可能漏掉罕见路径。

#### 路线 B — 世代作用域进程核算

把「已知集合」变成可测量对象。归因规则（**已按 D2 修订**）：

| ID | 规则 | 观测手段 | D2 后状态 |
|---|---|---|---|
| **K1** | `pgid == 本 generation 的 pgid` | 进程表枚举（`pid`/`ppid`/`pgid`/`sid`/`uid`/启动时间） | **批准** |
| **K2** | 祖先链（按 `ppid` + 启动时间）可达 root pid | 同上 | **批准** |
| **K3** | 进程环境含本 generation 专属标记 | 读取其他进程环境 | **禁用（D2）** |
| **K4** | 持有我们 stdout/stderr 写端 | 真实 fd 枚举 | **仅允许合成注入；真实枚举需独立授权（D2）**。既有 EOF 型 `drained` 观测不变 |

- 优点：不假设官方运行时行为；残留假设可被明确书写；`(pid, 启动时间)` 身份比较同时消除 §2.8 的假残留抖动。
- 缺点：枚举**完整性仍非证明**；存在快照/关闭之间的 fork 竞态；实现成本最高。
- **D2 已限定观测面**：仅批准 PID、PPID、PGID、SID、UID、启动时间等必要身份元数据；**禁止读取其他进程环境、命令行参数、内存、凭据及 Keychain 内容**。

#### 路线 C — 结构性容器

- **C1 launchd job**：macOS 上最接近 Windows Job Object 的机制。**D4 已裁决：列为长期候选，不立项，且不得假定其能够证明完整进程树退出。**
- **C2 `sandbox-exec`**：Seatbelt 不能阻止 `setsid`/`setpgid`，**不能**闭合逃逸。**排除。**
- **C3 自建 supervisor + `kqueue EVFILT_PROC NOTE_EXIT`**：只能覆盖已注册 pid，逃逸后代仍不可见。**不足。**

**结论**：macOS 上不存在与 Windows Job Object 等价的内核级进程容器 `[L]`。

### 4.4 七维度比较

| 维度 | 路线 A | 路线 B | 路线 C1 |
|---|---|---|---|
| **可证明的正常退出范围** | R-1..R-5 + 「审查确立的已知集合已退出」（依赖审查正确性） | R-1..R-5 + 「可归因集合成员为空」（**不等于完整性成立**） | R-1..R-5 + 「launchd job 无存活进程」（依赖其记账语义，`[A]`） |
| **对 Codex 官方运行时的依赖** | **高** | **低** | **低** |
| **macOS ARM64 适用性** | 适用 | 适用但 `[A]`：真实进程表读取需 B-3 独立授权 | `[A]` |
| **对 Windows 既有行为的影响** | **无**（Windows 走 `process_host.rs` Job Object + `native.rs:321-331` `treeConfirmed`） | **无** | **无** |
| **生产安全风险** | **中**：审查有漏则逃逸后代被误判 | **中**：枚举不完整时同样可能误判；观测面已由 D2 限定 | **高**：新增 launchd 持久面 |
| **实现成本** | **低**（证据成本极高且本阶段不可得） | **高** | **很高** |
| **日常使用体验** | **最好** | **可接受**（关闭增加有界等待） | **最差** |

### 4.5 `CHAT_ONLY_QUIESCED` 可行性判定（**D1 后修订**）

**判定：在当前条件下，`CHAT_ONLY_QUIESCED` 对 `Profile::Official` 不可落地。**

1. **字面语义支持 scoped 声明** `[F]`：账本取值是 `KNOWN_SET_EXITED`（**已知集合**已退出），不是树退出令牌；`mod.rs:1` 明确 `No tree-exit token is produced or consumed here`。落地它**不需要**也**不允许**引入任何树退出令牌。
2. **但「已知集合成员为空」不等于「已知集合完整性成立」**（C2）。前者是观测事实；后者是本机制**无法确立**的性质。
3. **D1 裁决：暂不接受 R-ESCAPE 对 Official 租约释放的残留风险，必须提出独立的危害约束证据。** 因此即使成员集为空，也不构成释放依据（详见 §5）。
4. **本阶段不得开启**：门禁开启需要官方审查证据、独立的危害约束证据、战略风险裁决与独立门禁变更、一次受授权的真实观察——**四者当前全部缺失**。

### 4.6 三类状态迁移规则（摘要）

> 规范条文见 `PROVIDER-R2-LIFECYCLE-CONTRACT.md` §5。

| 情形 | 判定 | `descendants` | `lease` | `reason` |
|---|---|---|---|---|
| **正常关闭** | 全部条件成立（含可信内部证据 + 完整性依据 + 独立危害约束证据） | `KNOWN_SET_EXITED` | `CHAT_ONLY_QUIESCED` | `NULL` |
| **异常关闭** | 任一触发条件成立 | `KNOWN_RESIDUAL` 或 `UNKNOWN` | `QUARANTINED` | 既有取值与优先级**不变**（D3） |
| **证据不足**（**默认路径**） | 证据不可得/超时/失败/不确定/部分满足 | `UNKNOWN` | `QUARANTINED` | `HELPER_SCOPE_UNCONFIRMED`（与今天逐字节一致） |

### 4.7 推荐方案与阶段模型（**C1 修订**）

**推荐：路线 A ∧ 路线 B 的组合（R-A+B）；路线 C1 不立项（D4）。**

**阶段模型（消除循环依赖）**：

| 阶段 | 内容 | 是否改变落库结果 | 授权 |
|---|---|---|---|
| **B-1** | **最小证据机制与合成验证**：scope 双生产者一致性锁定；最小进程身份与归因纯函数；可注入观测源；**观测不可区分性验证**；证据不足 fail-closed 测试。**不实现决策函数、不接线、不进入 Release** | **否**（生产与探针均 no-op） | 本轮交付后待 **B-1 授权** |
| **B-2** | **官方行为研究及残留风险验证设计**：官方 0.179.0 辅助进程审查（路线 A）；R-ESCAPE 危害约束证据的**设计**（非采集）；引入受 C4 约束的纯决策函数 | 否 | **AUTH-B2**（独立） |
| **B-3** | **Official 门禁保持关闭时的独立授权真实观察**：在门禁**仍关闭**的前提下做真实运行观察（沿用 H1/H3 探针式路径），记录 D2 允许的身份元数据快照与关闭证据 | 仅新增诊断性 generation 行（与 H3 同形） | **AUTH-B3**（独立） |
| **B-4** | **战略风险裁决及独立门禁变更**：基于 B-2/B-3 证据由战略层裁决 R-ESCAPE 处置；门禁变更为**独立签名、可单独审计与回滚**的最小变更 | 是 | **AUTH-B4**（独立） |
| **B-5** | **正常生命周期真实验收**：在门禁已开启的前提下做一次正常关闭的真实验收 | 是 | **AUTH-B5**（独立） |

**关键约束（C1）**：**真实观察不得依赖门禁已经开启。** B-3 在门禁关闭时进行——这与 H1/H2/H3 探针的既有形态一致（探针可创建 generation 但恒 quarantine）。v1.0 的阶段模型把真实观察放在门禁开启之后，构成循环依赖，已修正。

---

## 5. R-ESCAPE 危害与独立证据设计（**新增**）

### 5.1 R-ESCAPE 定义

> **R-ESCAPE**：存在一类后代进程，若它**同时**满足：
> (a) 已脱离本 generation 的进程组（`setpgid`/`setsid` 或以 `detached` 派生）；
> (b) 已关闭或从未继承我们的 stdout/stderr 写端；
> (c) 已被 reparent 到 `launchd`/`init`（祖先链不可追溯）；
> (d) 在 D2 允许的元数据（`pid`/`ppid`/`pgid`/`sid`/`uid`/启动时间）下与任何其它进程不可区分；
>
> 则它在 K1/K2 的任何观测中都**不可见**，因而**不在已知集合内**。

**注**：v1.0 的 R-ESCAPE 含「清洗环境标记」一条。**D2 已禁用环境读取（K3）**，故环境标记不再是可用的归因维度，该条按 (d) 改写为「在 D2 允许的元数据下不可区分」。

### 5.2 三类危害

#### 5.2.1 对认证能力残留的危害

| 项 | 内容 |
|---|---|
| **机制** | App Server 以 `cli_auth_credentials_store = "keyring"`（`home.rs:212`）从 Keychain 读取凭据；H3-B 已验证「OAuth 0、持久化认证直接复用」。若逃逸后代在关闭前已持有凭据句柄或已建立的已认证会话，它可在 root 退出后继续以该账户身份行动 |
| **后果** | 账户能力在 generation 边界之外存续；下一次 `Ledger::idle()` 判定「可开始新 generation」时，**上一个 generation 的认证能力可能仍在运行** |
| **可结构性降低？** | **否（在当前约束下）**。可选的结构性手段是关闭后撤销/轮换凭据，但这需要 OAuth 或重新认证——**本项目禁止**；且会破坏「持久化认证直接复用」这一已验证属性 |
| **只能依赖官方实现审查？** | **是**：需审查官方 app-server 是否把凭据句柄传给子进程、子进程是否可能 `setsid` 后继续持有 |
| **当前条件下能否充分验证？** | **否**。D2 禁止读取其他进程内存、凭据与 Keychain 内容；**无法观测「某进程是否仍持有可用凭据」** |

#### 5.2.2 对网络请求及计费预算的危害

| 项 | 内容 |
|---|---|
| **机制** | App Server 连接官方源（H3-B 已验证 `backendOrigin` 为官方地址）。逃逸后代可保持或重建连接 |
| **后果** | (a) `request` 表 `requestCount=0` **不再是「请求未发生」的证明**——这是本项目最核心的计费/授权不变量之一；(b) 人工授权的 `model_request_budget=0` 可被绕过；(c) 订阅额度被消耗且不可归因 |
| **可结构性降低？** | **否（在当前约束下）**。网络隔离需要先**识别**残留进程才能对其施加限制，而 R-ESCAPE 的定义就是不可识别；macOS 无非特权网络命名空间 |
| **只能依赖官方实现审查？** | **是**：需审查官方是否在沙箱外运行独立网络代理进程、该进程是否可能在 root 退出后存续 |
| **当前条件下能否充分验证？** | **否**。**不得把一次进程快照或一次网络连接检查解释为不存在未来请求能力的证明**——快照与连接检查都是**瞬时**观测，无法排除「之后才发起请求」 |

#### 5.2.3 对持久化 home 的危害

| 项 | 内容 |
|---|---|
| **机制** | `codex-home` **跨 generation 共享**（`home.rs:287`：`base/codex-home`；`sqlite`/`log`/`tmp` 均在其下，`home.rs:290-292`）。仅 `cwd` 按代隔离（`home.rs:333-335`：`base/runtime-<gen>/cwd`） |
| **后果** | 逃逸后代可继续写入共享的 `codex-home`（sqlite 状态、日志、临时文件），**污染下一个 generation 的专属 home**；后续 generation 可能读到上一个 generation 残留写入的状态 |
| **可结构性降低？** | **理论上是，但当前不可行**。按 generation 隔离 `codex-home` 会改变 scope 的 `codexHome` 字段 → **违反 scope 冻结（不变量 I-02）**，并破坏 `reconcile` 精确等值与全部已签发授权。在不冻结 scope 的前提下无法实现 |
| **只能依赖官方实现审查？** | **部分**：需审查官方是否把 `CODEX_HOME` 下的文件句柄传给可能逃逸的子进程 |
| **当前条件下能否充分验证？** | **否**。D2 禁止真实 fd 枚举（K4 仅允许合成注入）；无法观测「某进程是否仍持有 `codex-home` 下的句柄」 |

### 5.3 危害—证据矩阵

| 危害 | 结构性约束可降低？ | 依赖官方实现审查？ | 当前条件下可充分验证？ | 阻断原因 |
|---|---|---|---|---|
| 认证能力残留 | **否** | 是 | **否** | 撤销凭据需 OAuth（禁止）；D2 禁止读内存/凭据/Keychain |
| 网络请求与计费预算 | **否** | 是 | **否** | 需先识别残留才能隔离；快照/连接检查是瞬时的，**不能证明不存在未来请求能力** |
| 持久化 home 污染 | **理论可（按代隔离 home），当前不可行** | 部分 | **否** | 按代隔离会改变 scope → 违反 I-02；D2 禁止真实 fd 枚举 |

### 5.4 结论（**明确报告限制**）

**在当前 macOS 架构与 D1/D2 约束下，无法为 R-ESCAPE 提供充分的独立危害约束证据。** 具体地：

1. 三类危害中，**没有任何一类**能在当前条件下被充分验证；
2. 唯一「结构性可降低」的方向（按 generation 隔离 `codex-home`）会改变 scope 字符串，**违反已冻结的 scope 不变量**；
3. 依赖官方实现审查的方向需要 **AUTH-B2**（官方行为研究），本阶段不可获得；
4. **不得**把一次进程快照或一次网络连接检查解释为不存在未来请求能力的证明；
5. **不得**因为「观测干净」就把 `UNKNOWN` 改写为 `KNOWN_SET_EXITED`。

**本节不强行给出可行结论。** 相应地：
- **B-1 可以推进**（最小证据机制与合成验证不依赖 R-ESCAPE 的解决）；
- **B-4（战略风险裁决与门禁变更）在当前架构下缺乏可裁决的证据基础**，除非 B-2 的官方审查确立「该固定二进制在该锁定配置下不派生任何后代」，或战略层接受某种结构性变更（其本身需要单独的 scope/架构裁决）。

---

## 6. 战略裁决记录（D1–D6）

| ID | 裁决 | 对本轮修订的直接影响 |
|---|---|---|
| **D1** | **暂不接受** R-ESCAPE 对 Official 租约释放的残留风险；**必须提出独立的危害约束证据** | §4.5 判定改为「不可落地」；§5 新增危害与证据设计；契约 §3.3 R-4 改为「无独立危害约束证据时不得释放」；新增不变量 I-21 |
| **D2** | **批准** PID、PPID、PGID、SID、UID、启动时间等必要身份元数据观测设计；**禁止**读取其他进程环境、命令行参数、内存、凭据及 Keychain 内容；**K3 禁用**；**K4 仅允许合成注入**，真实文件描述符枚举需独立授权 | §4.3 路线 B 归因规则表按此修订；R-ESCAPE 定义 (d) 改写；契约 §3.1 K3 标为禁用、K4 标为受限；新增不变量 I-22、I-23 |
| **D3** | **仅批准非持久化诊断投影**；持久化 `reason` 取值与优先级**不变** | §2.11 处置改为「不改」；契约 §5.2 A-15 保持；§9 P-3 强化为「不得回流成为授权依据」；诊断投影**移出 B-1**（无接线即无验证价值） |
| **D4** | launchd 列为**长期候选，不立项**，**不假定其能够证明完整进程树退出** | §4.3 C1 处置；契约不采用 C1；不把 C1 写成可行结论 |
| **D5** | **暂不追加** fixture 模式；优先使用已有 fixture 与注入式快照 | B-1 全部验证用注入式快照；`tests/stdio-fixture.mjs` 列入禁改 |
| **D6** | **不提前接入** `Owner::close()` 或探针决策路径 | B-1 **不实现决策函数、不接线**；纯决策函数（受 C4 约束）推迟到 B-2；契约 §5.5 的提交核验要求在 B-2 生效 |

---

## 7. 六项修订条款映射（C1–C6）

| 修订 | 要求 | 落实位置 |
|---|---|---|
| **C1** | 消除阶段循环依赖；B-1 最小证据机制与合成验证 / B-2 官方行为研究与残留风险验证设计 / B-3 门禁关闭时的独立授权真实观察 / B-4 战略风险裁决与独立门禁变更 / B-5 正常生命周期真实验收；**真实观察不得依赖门禁已经开启** | 本文 §4.7；`PROVIDER-R2-IMPLEMENTATION-PLAN.md` §1、§9 |
| **C2** | R-ESCAPE 不可观测性测试：构造两个**可观测输入完全相同**的场景（真正干净退出 / 存在不可归因逃逸后代），证明机制无法区分；**不得注入真实运行时无法获得的全知标签**；缺少独立安全依据时**两个场景均不得获得 Official 租约释放权限**；**明确区分「已知集合为空」与「已知集合完整性成立」** | 本文 §4.5、§5.1；契约 §2.2（证据等级 E4/E5 分离）、§3.2（`MembersEmpty` vs `CompletenessEstablished`）、§10 V-16..V-18；计划 §8 |
| **C3** | 区分可信决策证据与非授权诊断投影；修订 N-10 与 P-3 语义边界；**可信内部证据不得从调用方提供的 JSON、诊断日志或其他非可信输入获取**；**诊断投影不得回流成为授权依据** | 契约 §1.3（术语）、§5.1 N-10a/N-10b、§9 P-3、不变量 I-24；计划 §3（诊断投影移出 B-1） |
| **C4** | 分离纯决策与事务提交；**N-13 属于提交结果核验，不属于纯函数前置输入**；纯决策函数只能生成**候选迁移意图**；最终状态必须依据**实际原子事务及影响行数**确定；**不得改变现有 SQL 安全谓词** | 本文 §2.13（新发现）；契约 §5.1（N-13 移出）、§5.5（提交核验与原子性）、不变量 I-25、I-26；计划 §2（决策函数推迟到 B-2） |
| **C5** | 修订 G-10 / V-15 / I-14：禁止 `TREE_EXIT_CONFIRMED` 的**实际状态赋值、序列化、授权用途及无证据的肯定性声明**；**允许**在禁止性文档、负向测试及审查说明中引用该字符串；**不得**要求对已有禁止性文字进行全局删除 | 契约 §6 I-14（修订）、§7（禁止事项措辞）、§10 V-15（修订）与 V-19；计划 §7 门禁 G-10（修订） |
| **C6** | 收敛 B-1 工作包：评估 WP-1..WP-6 中哪些是当前最小必要资产；优先 scope 双生产者一致性锁定、最小进程身份及归因纯函数、可注入观测源、观测不可区分性验证、证据不足 fail-closed 测试；**不要预先实现依赖尚未裁决的完整生产释放机制**；**不要增加当前没有实际验证价值的抽象** | 计划 §2（WP-B1-1..WP-B1-5）、§3（移出 B-1 的内容与去向） |

---

## 8. 剩余风险

| ID | 风险 | 现状 | 处置 |
|---|---|---|---|
| **RR-1** | R-ESCAPE 不可闭合；三类危害在当前条件下**均无法充分验证** | 结构性 + D1/D2 约束 | §5.4 明确报告限制；B-4 缺乏可裁决证据基础 |
| **RR-2** | 官方 0.179.0 辅助进程行为完全未验证；官方资料反而抬高反先验 | `[A]` | **AUTH-B2** 官方行为研究 |
| **RR-3** | 真实进程表读取未授权、未实测 | `[A]` | B-1 用注入源；真实读取属 **AUTH-B3** |
| **RR-4** | `Owner::close()` 的 `reason` 归因短路低估严重度（§2.11） | `[F]` 缺陷 | D3：持久化不变；仅非持久化投影（且移出 B-1） |
| **RR-5** | scope 双生产者无一致性锁定 | `[F]` 风险 | **B-1 WP-B1-1**（不改 scope 字节） |
| **RR-6** | PID/PGID 重用造成假残留（可用性抖动，非安全削弱） | `[A]` | `(pid, 启动时间)` 身份比较（D2 已批准该元数据） |
| **RR-7** | 快照与关闭之间存在 fork 竞态 | `[A]` | 两次连续观测 + 间隔 + 「两次之间无新增可归因进程」；任一不满足 → `UNKNOWN` |
| **RR-8** | 当前生产构建中 `Owner::close()` 与 `recovery.rs` 均不可达 | `[F]` | 明确记录；B-3 需独立授权 |
| **RR-9** | 三个探针硬编码 `descendants` ∈ {`KNOWN_RESIDUAL`,`UNKNOWN`} 且无条件 quarantine | `[F]` | 记录为事实；D6 不接入探针 |
| **RR-10** | **`descendants` 与 `lease` 非原子写入**（§2.13）：`QUARANTINED` 行可携带 `KNOWN_SET_EXITED`，且不被既有完整性校验拒绝 | `[F]` 两条路径均已确认（quiesce 0 行；`send()` 失败后 `close()`）；条件类已识别（白名单 + policy 校验失败 + peer 健康退出）；**具体测试是否实际产出仍未证实（`[A]`）**；**且现有测试不断言 `descendants`，故即使发生也是静默的** | C4；契约 §5.5 与不变量 I-25；B-2 引入决策函数时必须同事务落定 |
| **RR-11** | `codex-home` 跨 generation 共享，残留后代可污染下一代 | `[F]` | §5.2.3；按代隔离会违反 scope 冻结，需单独架构裁决 |
| **RR-12** | 「已知集合为空」可能被误当作「完整性成立」 | 语义风险 | C2；契约以类型区分 `MembersEmpty` 与 `CompletenessEstablished`（后者在 B-1 **无构造器**） |

---

## 9. 引用与来源

**源码（`c45d96e` 工作树，仓库相对路径）**
`native/chat/mod.rs`（1, 7, 9, 11, 17, 19, 20-26, 36, 212-219, 221-283, 226, 243-252, 249-253, 258, 262, 263-269, 290-295, 369, 430-445, 448-452, 466-472, 475-500, 492, 575-637, 592-600, 602-608, **610-620**, 621-635）；`native/chat/ledger.rs`（36-49, 46, 58-62, 59, 63-65, 70, 75-80, 82-97, 99-112, 114-122, 124-138）；`native/chat/h1_probe.rs`（98-115, 112, 279-283, 294-296, 312）；`native/chat/h2_auth_probe.rs`（491-495, 506-508）；`native/chat/h3_probe.rs`（113-115, 435-444, 519-528, 678-682, 692-694, 710）；`native/chat/trust.rs`（427, 469, 562-572, 854-875）；`native/chat/home.rs`（**212**, **287**, **290-292**, **333-335**, `LOCKED_DISABLED_FEATURES`, `ALLOWED_SPAWN_ENV_KEYS`, `FORBIDDEN_ENV_KEYS`, `render_locked_config`, `build_spawn_env`）；`native/chat/policy.rs`（`build_isolated_thread_start_params`, `validate_isolated_thread_start_response`, `validate_account_response`, `validate_rate_limits_response`, `BILLING_RECEIPT_MAX_AGE`）；`native/chat/product.rs`（67-74, 144）；`native/chat/provider_storage.rs`（325-339）；`native.rs`（2-3, 105, 117, 321-331, 501, 514, 592-611, 609, 645-650）；`process_host.rs`（125-220, 133, 201, 218）；`process_host_unsupported.rs`（18-60）；`tests/stdio-fixture.mjs`（末尾 helper 派生块）；`native/chat/tests.rs`（104-107, 150-170, 196-226, 208-215, 223-225, 820, 906-908, 929-935, 1234, 1283, 1355）。

**既有文档与证据**
`docs/engineering/provider-trust-fix-001/`：`RUNTIME-TRUST-IDENTITY-CONTRACT.md`（v1.1）、`EVIDENCE-BOUNDARY.md`、`PROVIDER-H3-ADMISSION-CHECKPOINT.md`（:157, :262, :285）、`PROVIDER-H3-ACCOUNT-BILLING-PLAN.md`（:136, :144, :151-153, :193, :205-206, :224）、`PROVIDER-H3-ACCOUNT-BILLING-RECEIPT.md`（:16, :180-187, :250）、`PROVIDER-H3R-RECOVERY-RECEIPT.md`（:101, :132, :146-149, :181-183, :210）、`evidence/h3-execution-summary.json`、`evidence/h3r-recovery-*.json`。

**官方/第三方技术资料（`[A]`，全部未经开页核实，非 0.179.0 源码级证据）**
- OpenAI《深入了解 Codex 沙箱》— `https://openai.com/index/inside-the-codex-sandbox`（搜索摘要：沙箱 API 签名、沙箱外网络代理、`*_PROXY` 传递）
- Agent Safehouse《OpenAI Codex CLI — Sandbox Analysis Report》（2026-02-12，针对 `0.2.0-alpha.2` / `26d9bddc52f88d9c88f5dd3740b65f675b7eac42`；搜索摘要：组件清单、进程组 `setsid()`/`setpgid()`、主进程不加沙箱、MCP 子进程派生）
- `rust-v0.179.0` tag 存在性 — 多个二手来源一致（2026-12-17），**本轮未打开 GitHub release 页核实**

**本轮未执行**：启动 Codex Provider、创建 generation/approval、执行 Recovery、重启、OAuth、发送模型请求、修改真实 Ledger 或认证域、修改生产源码及测试、构建或回归。
