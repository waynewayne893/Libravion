# PROVIDER-R2-LIFECYCLE-ANALYSIS.md

**任务**：`PROVIDER-R2-LIFECYCLE-001` · Phase A（R2-A 根因分析 / R2-B scope 契约澄清 / 生命周期路线比较）
**执行者**：MiniMax Code · M4
**战略状态（输入）**：`H3-R RECOVERY_ACCEPTED`
**本轮性质**：只读源码审查 + 已有证据分析 + 官方技术资料研究 + 契约设计。
**未**修改生产源码、**未**修改测试、**未**修改真实 Ledger 或认证域、**未**启动 Codex Provider、**未**创建 generation 或 approval、**未**执行 Recovery、**未**重启、**未**执行 OAuth、**未**发送模型请求、**未**重复 TRUST-FIX 研究。

---

## 0. 事实分级约定

本文所有结论按下表三级标注；未标注者为本轮直接读到的源码/账本/证据原文。

| 标记 | 含义 | 判定依据 |
|---|---|---|
| `[F]` | **已验证事实** | 本轮直接读取的源码行、真实账本只读查询、既有证据文件原文 |
| `[L]` | **系统能力限制** | 由平台/内核/构建配置决定，本轮可从源码与平台语义确定，但未做真机实验 |
| `[A]` | **尚未验证的假设** | 本阶段无授权或无条件验证；必须由后续独立授权轮次证实或证伪 |

> 本阶段**没有**任何运行时执行授权（真实 Provider 启动预算已耗尽：`appServerStart=1 / modelRequest=0 / newGeneration=1 / oauth=0`，1 小时窗口已过期）。因此 R2-A 的**真机验证部分全部为 `[A]`**，本文不得把任何 `[A]` 写成已验证。

---

## 1. 固定基线核验

### 1.1 Git 基线 `[F]`

| 项 | 值 |
|---|---|
| Repository | `waynewayne893/Libravion` |
| 分支 | `minimax/macos-provider-trust-fix-001` |
| 本地 HEAD | `675548a166cd61c24a98a79ce116aa55a7f87943` |
| `origin/minimax/macos-provider-trust-fix-001` | `675548a166cd61c24a98a79ce116aa55a7f87943`（一致） |
| `origin/main` | `264eb751261572f1065780100e576ccc5cc116b0`（**未改动**） |
| 工作树 | clean（`git status --porcelain` 无输出） |
| 固定基线（Phase A 起点） | `7f6535831a610735833023c5a978149e1082c14f` |

### 1.2 源码 Candidate 判定（**不得假设证据提交即源码 Candidate**）`[F]`

| 项 | 值 |
|---|---|
| `git log -1 -- apps/desktop/src-tauri/src` | `c45d96ed717c92b6466d1bc6ebd43681eb0b6b7b`（2026-12-24 03:57:18 -0800，`feat(chat): add gated H3 account, billing and model probe`） |
| `git diff --stat c45d96e..HEAD -- apps/desktop/src-tauri/src` | **空** |

**结论**：**生产源码 Candidate = `c45d96ed717c92b6466d1bc6ebd43681eb0b6b7b`**。Evidence HEAD `675548a` 相对它**只新增 `docs/engineering/provider-trust-fix-001/` 下的文档与公开证据**，源码逐字节未变。本轮全部源码依据均取自 `c45d96e` 的工作树内容。

### 1.3 关键源文件 SHA-256（`c45d96e` 工作树，公开源码）`[F]`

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

### 1.4 真实 Ledger 只读核验（本轮重算，未修改）`[F]`

读取方式：`sqlite3 file:<path>?mode=ro&immutable=1`（不建 `-wal`/`-shm`、不加锁、不写）。

| 项 | 值 |
|---|---|
| 文件 SHA-256 | `<LEDGER_SHA256_PREFIX_REDACTED>…c12a`（完整值见本机受限清单） |
| `PRAGMA integrity_check` | `ok` |
| `PRAGMA user_version` | `1` |
| `runtime` 行数 | 2 |
| `approval` 行数 | 1（`approver=h3-human:LIBRAVION-H3-PROVIDER-ADMISSION-001`，`approved_at=1798113075`） |
| `recovery` 行数 | 2 |
| `request` 行数 | **0** |

`runtime` 两行（历史字段均未被改写）：

| generation | boot | lease | reason | root | grp | descendants | pipes | pid | pgid |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `<BOOT_UUID_GEN1_REDACTED>` | `RECOVERED_BY_VERIFIED_REBOOT` | `HELPER_SCOPE_UNCONFIRMED` | `WAIT:0` | `EMPTY_OBSERVED` | `UNKNOWN` | 1 | `<PID_REDACTED>` | `<PID_REDACTED>` |
| 2 | `<BOOT_UUID_GEN2_REDACTED>` | `RECOVERED_BY_VERIFIED_REBOOT` | `HELPER_SCOPE_UNCONFIRMED` | `WAIT:0` | `EMPTY_OBSERVED` | `UNKNOWN` | 1 | `<PID_REDACTED>` | `<PID_REDACTED>` |

schema（本轮从 `sqlite_master` 读出，与 `ledger.rs:36-49` 的建表语句一致）`[F]`：

```sql
CREATE TABLE runtime(
  generation INTEGER PRIMARY KEY AUTOINCREMENT, boot TEXT NOT NULL, pin TEXT NOT NULL,
  scope TEXT NOT NULL, pid INTEGER, pgid INTEGER,
  root TEXT NOT NULL DEFAULT 'UNKNOWN', grp TEXT NOT NULL DEFAULT 'UNKNOWN',
  descendants TEXT NOT NULL DEFAULT 'NOT_ASSESSED', lease TEXT NOT NULL DEFAULT 'STARTING',
  reason TEXT, pipes INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX owner ON runtime((1)) WHERE lease NOT IN ('CHAT_ONLY_QUIESCED','RECOVERED_BY_VERIFIED_REBOOT');
```

### 1.5 既有证据（只读引用）

| 证据 | 位置 | 本轮用途 |
|---|---|---|
| 冻结信任契约 v1.1 | `docs/engineering/provider-trust-fix-001/RUNTIME-TRUST-IDENTITY-CONTRACT.md` | pin policy 3 语义、审计数据边界、禁止事项 |
| 公开证据边界 | 同目录 `EVIDENCE-BOUNDARY.md` | 脱敏规则 |
| H3 执行收据（公开投影） | 同目录 `evidence/h3-execution-summary.json` | 唯一一份含完整 `shutdown` 段的真实运行证据 |
| H3-R 恢复收据 | 同目录 `PROVIDER-H3R-RECOVERY-RECEIPT.md` + `evidence/h3r-*` | 恢复后 `descendants` 仍为 `UNKNOWN`、未伪造 |
| H3 计划 §6 | 同目录 `PROVIDER-H3-ACCOUNT-BILLING-PLAN.md:136` | **既有生命周期规则**（见 §3.2） |
| 本地受限证据 | `<HOME>/Desktop/Libravion/macos-development/PROVIDER-TRUST-FIX-001/`（`logs/`、`scripts/`、`restricted/`） | 原始收据与清单；本轮仅只读 |
| 本地清单 | 同上 `logs/SHA256SUMS-H3R-RECOVERY.txt`（21 项，本轮未重算） | 完整性锚 |

**真实官方运行时关闭观测总数 = 2**（generation 1 与 generation 2）`[F]`。其中**只有 generation 2 留有完整 `shutdown` 收据**（`restricted/h3-account-receipt.json`，本轮只读引用）；generation 1 仅存账本行，原始收据不在当前证据集内。

---

## 2. R2-A — 正常生命周期根因分析

### 2.1 生产关闭路径的完整判定链 `[F]`

关闭入口 `Owner::close()`（`native/chat/mod.rs:575-637`）。判定分三步：

**第一步：`clear` 合取式**（`mod.rs:592-600`）

```rust
let clear = self.profile.helpers_cleared()
    && waited                    // close_chat() 返回 Ok
    && live                      // 关闭前 root 仍存活
    && identity                  // 关闭前身份复核通过
    && !evidence.anomaly         // 无非预期事件
    && !evidence.forced          // 未强杀
    && evidence.drained          // stdout+stderr 均 EOF
    && status == "WAIT:0"        // root 退出码 0
    && evidence.group == "EMPTY_OBSERVED"   // 进程组空
    && self.recheck().is_ok();   // 关闭后身份复核通过
```

**第二步：`descendants` 取值**（`mod.rs:602-608`）

```rust
let descendants = if evidence.group == "KNOWN_RESIDUAL" { "KNOWN_RESIDUAL" }
                  else if clear { "KNOWN_SET_EXITED" }
                  else { "UNKNOWN" };
```

**第三步：租约落定**（`mod.rs:620-635`）

```rust
if clear && db.execute("UPDATE runtime SET lease='CHAT_ONLY_QUIESCED'
    WHERE generation=?1 AND lease='HELD' AND reason IS NULL
      AND NOT EXISTS(SELECT 1 FROM request WHERE generation=?1
                     AND business IN ('UNKNOWN','PREPARED','RUNNING'))",[self.gen])?==1
{ return Ok(()) }
self.ledger.quarantine(self.gen,
    if !identity { "IDENTITY" }
    else if evidence.anomaly { "UNEXPECTED_ACTIVITY" }
    else if !self.profile.helpers_cleared() { "HELPER_SCOPE_UNCONFIRMED" }
    else if !evidence.drained { "PIPES_UNKNOWN" }
    else { "EXIT_UNCERTAIN" })?;
```

### 2.2 根因判定（两层）`[F]`

**根因一（代码层，直接原因）**：`Profile::Official::helpers_cleared()` 是**编译期常量 `false`**，不是任何运行时观测的结果。

```rust
// native/chat/mod.rs:290-295
// Explicit positive review of the fixed peer's no-helper branches.
// Unknown or independent helpers need separate exit evidence. Empty
// pipes + empty outer group do not establish that evidence.
fn helpers_cleared(&self) -> bool {
    match self {
        Self::Official => false,
        #[cfg(any(test, b1_ui_fixture))]
        Self::Fixture { mode, .. } => matches!(*mode, "desktop" | "allow" | "persistent" | ...),
    }
}
```

由此产生一条**确定性因果链**：

1. `clear` 的首项恒为 `false` → `clear` 恒为 `false`；
2. `descendants` 只能取 `KNOWN_RESIDUAL`（当组内有残留）或 `UNKNOWN`，**永远取不到 `KNOWN_SET_EXITED`**；
3. `CHAT_ONLY_QUIESCED` 的 `UPDATE` 永远不执行（`mod.rs:620`）；
4. 每次关闭都走 `ledger.quarantine()`，且在 `identity` 与 `anomaly` 均正常时，`reason` 必然落在 `!helpers_cleared()` 分支 = **`HELPER_SCOPE_UNCONFIRMED`**。

**结论**：`HELPER_SCOPE_UNCONFIRMED` **不是观测到的异常，而是「缺少已知辅助进程集合定义」的 fail-closed 默认值**。即使官方运行时在关闭时完全干净（root 退出码 0、进程组空、管道排空、无异常、身份未漂移、零请求），结果仍然是 `QUARANTINED` + `HELPER_SCOPE_UNCONFIRMED` + `descendants=UNKNOWN`。

**根因二（证据层，结构性缺口）**：账本不变量要求 `CHAT_ONLY_QUIESCED` 必须同时满足五个条件（`ledger.rs:59`）`[F]`：

```sql
lease='CHAT_ONLY_QUIESCED' AND (root!='WAIT:0' OR grp!='EMPTY_OBSERVED'
  OR descendants!='KNOWN_SET_EXITED' OR pipes!=1 OR reason IS NOT NULL)
```

即 `root=WAIT:0` ∧ `grp=EMPTY_OBSERVED` ∧ `descendants=KNOWN_SET_EXITED` ∧ `pipes=1` ∧ `reason IS NULL`。前四项与 `reason` 在干净关闭时都已满足，**唯一缺口是 `descendants`**。而 `descendants` 的取值只可能来自「已知辅助进程集合已退出」这一**当前不存在的证据类**。

**既有契约已确认这一点**（`PROVIDER-H3-ACCOUNT-BILLING-PLAN.md:136`）`[F]`：

> `descendants`：仅当「辅助进程已核验清空 + 管道排空 + 无异常 + 未强杀 + 身份复核通过」时才可写 `KNOWN_SET_EXITED`；否则写 `UNKNOWN`。

以及 `PROVIDER-H3-ADMISSION-CHECKPOINT.md:157` `[F]`：

> `Profile::Official::helpers_cleared()` 恒为 `false` …… 官方 profile 的每次关闭都会落 `HELPER_SCOPE_UNCONFIRMED`……这是既有安全契约的有意保守设计，不应在本轮被绕过。

**状态机本身是完整的、且已被测试覆盖** `[F]`：在 `Profile::Fixture` 的 `helpers_cleared()` 白名单模式（如 `"allow"`、`"persistent"`）下，干净关闭确实产出 `CHAT_ONLY_QUIESCED` 与 `descendants=KNOWN_SET_EXITED`（`tests.rs:104-107` 断言 `"WAIT:0EMPTY_OBSERVEDKNOWN_SET_EXITED"`）。**缺失的不是状态机，而是 Official 的证据来源。**

### 2.3 三个观测原语的实际证明边界 `[F]`

关闭动作由 `Server::close_chat()`（`mod.rs:221-283`）执行，观测原语只有三个：

| 原语 | 源码位置 | 实际证明的命题 | **不**证明的命题 |
|---|---|---|---|
| `child.try_wait()` → `root`（`WAIT:<code>`） | `mod.rs:243-252` | **我们直接子进程（root）**的退出状态；`try_wait` 会 reap 僵尸 | 任何后代进程的存亡 |
| `kill(-pid, 0)` → `grp` | `mod.rs:263-269`、`group_state` `mod.rs:212-219` | **进程组 `pgid==pid` 当前无成员**（`ESRCH`→`EMPTY_OBSERVED`；返回 0→`KNOWN_RESIDUAL`；其它 errno→`UNKNOWN`） | 已 `setpgid`/`setsid` 脱离该组的进程；其它组/其它会话中的进程 |
| stdout EOF ∧ stderr EOF → `drained`（`pipes`） | `mod.rs:230-262` | **没有任何进程仍持有我们 stdout / stderr 管道的写端** | 已主动 `close`/`redirect` 继承 fd 的进程；以 `stdio:'ignore'` 派生的进程；从未继承我们管道的进程 |

`drained` 是三者中**最强**的：它对「脱离进程组但继承了管道」的后代仍然敏感（见 §2.5 的 `chat-escape`）。`kill(-pgid,0)` 的注释已明确自限（`mod.rs:262`）：

> `// Signal zero only probes existence. A recycled group can only block.`

**关键结论**：三个原语合起来证明的是「**root 已正常退出 + root 的进程组已空 + 无人持有我们的管道**」，**不是**「该 generation 的任何后代进程都不再存在」。本轮据此**不把进程组为空等同于完整进程树退出**。

### 2.4 官方辅助进程的创建与退出机制

| 命题 | 分级 | 依据 |
|---|---|---|
| 我们是 root 的**唯一父进程**，且 `pgid == pid`（root 即组长） | `[F]` | `mod.rs:369` `process_group(0)`；`mod.rs:492` `if pid <= 1 || getpgid(pid) != pid { return Err("进程组归属未确认") }`；真实账本两行 `pid == pgid` |
| `close_chat` 只在 `getpgid(pid)==pid` 时才允许强杀，且**只杀我们未 reap 的直接子进程**，不做组杀、不使用保存的 pid | `[F]` | `mod.rs:249-253`（注释：`Only our unreaped direct child. No saved pid or group kill.`） |
| 锁定配置大幅压缩了可能派生辅助进程的子系统 | `[F]` | `home.rs` `LOCKED_DISABLED_FEATURES`（29 项：`shell_tool`、`unified_exec`、`unified_exec_tty`、`hooks`、`plugins`、`plugin_discovery_prefetch`、`computer_use`、`browser_use`、`in_app_browser`、`multi_agent_v2`、`memories`、`host_skills_read`、`skill_search` …）；`render_locked_config`：`mcp_servers = {}`、`notify = []`、`web_search = "disabled"`、`sandbox_mode = "read-only"`、`approval_policy = "never"`、`[agents] enabled = false`、`[skills.bundled] enabled = false`、`skip_host_skill_discovery = true` |
| 派生环境被严格白名单化，且显式禁止 `*_PROXY` 类变量注入 | `[F]` | `home.rs` `ALLOWED_SPAWN_ENV_KEYS`（仅 `CODEX_HOME`/`TMPDIR`/`LANG`/`LC_ALL`/`PATH`）；`FORBIDDEN_ENV_KEYS` 含 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`/`NO_PROXY` 及 `DYLD_`/`LD_` 前缀 |
| `thread/start` 断言 `sandbox = readOnly` 且 `networkAccess = false` | `[F]` | `policy.rs` `build_isolated_thread_start_params` / `validate_isolated_thread_start_response` |
| 官方 0.179.0 app-server 在该锁定配置下**是否派生任何子进程** | `[A]` | **本阶段无法验证**。锁定配置只降低先验，不构成「无辅助进程」的证明 |
| 官方 harness 存在「在沙箱外运行的网络代理进程」，并通过标准 `*_PROXY` 变量把地址传给命令 | `[A]`（官方文档，二手转述） | OpenAI《深入了解 Codex 沙箱》(`https://openai.com/index/inside-the-codex-sandbox`) 描述 `spawn_command_under_sandbox(program_and_args, cwd, env, permission_profile, network_proxy) -> Child`，并称 Codex 在沙箱外运行该代理。本轮**未**核实该文针对 0.179.0 的适用性，也未核实该代理是否作为**独立进程**存在 |
| 官方代码库含 `exec-server`（Posix socket）、`network-proxy`、`login`（localhost:1455 回调）、`process-hardening`（macOS `PT_DENY_ATTACH`）等组件；harness 自身使用 `setsid()`/`setpgid()`；主进程本身不加沙箱，只有它为 AI 执行的 shell 命令被沙箱化；MCP server 进程作为子进程派生 | `[A]`（第三方分析，**非** 0.179.0） | Agent Safehouse《OpenAI Codex CLI — Sandbox Analysis Report》（2026-02-12，针对 `0.2.0-alpha.2` / commit `26d9bddc52f88d9c88f5dd3740b65f675b7eac42`）。版本差距大，**仅可作为抬高的先验** |
| `rust-v0.179.0` 为真实发布 tag（2026-12-17） | `[A]`（多来源一致，未逐一开页核验） | 多个二手来源一致；本轮未打开 GitHub release 页核实 |

**本节结论**：官方资料**不足以**支撑「锁定配置下官方 app-server 无辅助进程」这一断言。相反，「沙箱外网络代理」「`setsid()`/`setpgid()`」两条线索**抬高**了「存在组外或管道外后代」的先验。这直接影响路线选择（§4.3）。

### 2.5 子进程与可能脱离进程组的后代：机器可证伪证据 `[F]`

仓库内的合成 fixture 精确建模了三类辅助进程形态（`apps/desktop/src-tauri/tests/stdio-fixture.mjs` 末尾）：

```js
if (['chat-residual','chat-escape','chat-detached'].includes(mode)) {
  // Fixed finite lifetime, no parent supervision after the leader exits.
  const separate = mode!=='chat-residual'
  const helper=spawn(process.execPath,['-e','setTimeout(()=>{},2300)'],
    {detached:separate, stdio:mode==='chat-escape'?['ignore','inherit','inherit']:'ignore'})
  helper.unref()
}
```

| fixture 模式 | helper 形态 | 观测签名（`tests.rs:196-226` 断言） | 被哪个原语捕获 |
|---|---|---|---|
| `chat-residual` | 同进程组、`stdio:'ignore'` | `root=WAIT:0`、`grp=KNOWN_RESIDUAL` | `kill(-pgid,0)` |
| `chat-escape` | `detached`（新进程组）+ `stdio:['ignore','inherit','inherit']`（继承我们的 stdout/stderr） | `root=WAIT:0`、`grp=EMPTY_OBSERVED`、**`pipes=0`** | 管道未排空 |
| `chat-detached` | `detached` + `stdio:'ignore'`（**不持有我们的管道**） | `root=WAIT:0`、`grp=EMPTY_OBSERVED`、**`pipes=1`**、`descendants=UNKNOWN`、`reason=HELPER_SCOPE_UNCONFIRMED` | **无任何原语能捕获** |

`tests.rs:208-215` 的断言原文（`root||grp||pipes||descendants||reason` 拼接）：

```
"WAIT:0EMPTY_OBSERVED1UNKNOWNHELPER_SCOPE_UNCONFIRMED"
```

**这是「进程组为空 ≠ 完整进程树退出」的机器可证伪证据**：`chat-detached` 的观测签名与一次完全干净的关闭**逐字段相同**，唯一区别是 `reason` —— 而 `reason` 的差异来自 `helpers_cleared()` 的**静态白名单**（这三个模式都不在 `Fixture` 白名单里），**不是**来自观测。

> 注：三个逃逸模式的 `reason` 之所以是 `HELPER_SCOPE_UNCONFIRMED`，是因为它们不在 `Profile::Fixture` 的 `helpers_cleared()` 白名单中；该白名单是「对固定 peer 的无辅助分支的显式正向审查」的人工结论，不是运行时测量。

### 2.6 stdin / stdout / stderr 与管道持有者 `[F]`

| 管道 | 我方动作 | 语义 |
|---|---|---|
| stdin（我方持写端） | `close_chat` 首行 `self.input.take()`（`mod.rs:226`）主动关闭 | root 读到 EOF，触发其正常退出路径；后代若仍读 stdin 会立即得到 EOF |
| stdout（我方持读端） | `frame()` 读到 `n==0` → `Err("标准输出已关闭")` → `eof=true` | **所有**写端持有者都已关闭才可能 EOF |
| stderr（我方持读端） | 读线程 `take(8192).read_until` 得 `Ok(0)` → `stderr_eof=true`（`native.rs:645-650`） | 同上 |

`drained = eof && stderr_eof`（`mod.rs:258`）。因此 `pipes=1` 是一条**全局性**陈述：**在观测瞬间，没有任何进程持有我们 stdout/stderr 的写端**——这涵盖已脱离进程组的后代，只要它仍继承着管道。

**边界**：该原语可被三类行为绕过——(a) 后代主动 `close()`/`dup2()` 重定向继承的 fd；(b) 后代以 `stdio:'ignore'`/`Stdio::null()` 派生；(c) 后代从未继承我们的管道。`chat-detached` 即 (b)。

### 2.7 owner wait、进程组观测与后代退出证据的区别 `[F]`

| 概念 | 对象 | 语义强度 |
|---|---|---|
| **owner wait**（`root=WAIT:<code>`） | 我们的直接子进程 | 精确、可信（内核 `waitpid` 语义）；**范围仅一个进程** |
| **进程组观测**（`grp`） | 进程组 `pgid` | 集合性、**只看组成员身份**；对 `setpgid`/`setsid` 逃逸完全失明 |
| **管道排空**（`pipes`） | 管道写端持有者集合 | 集合性、**跨进程组**；对主动丢弃 fd 者失明 |
| **后代退出证据**（`descendants`） | 该 generation 的全部后代 | **当前不存在任何实现**；`KNOWN_SET_EXITED` 只能由 `helpers_cleared()` 的人工审查结论支撑 |

三者**不可互相替代**，也不可合成为「进程树已退出」。

### 2.8 PID / PGID 重用风险（方向性分析）

| 命题 | 分级 | 说明 |
|---|---|---|
| `close_chat` 在 `root` 已被 `try_wait()` reap 之后才探测 `kill(-pgid,0)` | `[F]` | `mod.rs:243-252` 写 `evidence.waited`；`mod.rs:263` 在循环后探测 |
| 因此探测时 root 的僵尸已不存在，`EMPTY_OBSERVED` 是一条有意义的观测（而非被僵尸污染） | `[F]` | reap 先于探测 |
| root 被 reap 后 `pid` 释放；若被无关进程复用并成为组长，`kill(-pid,0)` 返回 0 → `KNOWN_RESIDUAL` | `[A]` | POSIX 语义推导；**方向是保守的（假残留 → 阻断释放）**，与 `mod.rs:262` 注释 `A recycled group can only block` 一致 |
| `kill(-pgid,0)` 对**僵尸**进程返回成功（僵尸仍算存在） | `[A]` | POSIX 语义；本轮未实测。若成立，则组内只剩未 reap 僵尸时会得到 `KNOWN_RESIDUAL`（**保守方向**） |
| PID/PGID 重用**不会**产生「假干净」 | `[A]` | 假干净只能来自「后代已脱离该组」，与重用无关 |

**结论**：重用风险的**唯一**后果是**假残留**（fail-closed，阻断 `CHAT_ONLY_QUIESCED`），不构成安全削弱。但它会造成**可用性抖动**：一次无关的 pid 复用可能把一次干净关闭记成 `KNOWN_RESIDUAL`。这一点应在实现方案中用 `(pid, 启动时间)` 身份比较消除（§4.3 路线 B）。

### 2.9 异常退出与正常退出的不同证明要求 `[F]`

| 情形 | 既有判定 | 落库结果 |
|---|---|---|
| root 正常退出（退出码 0）、未强杀 | `status == "WAIT:0"` ∧ `!forced` | 满足 `clear` 的必要项之一 |
| root 非零退出（fixture `h1-exit-nonzero`、`h1-crash`） | 探针链判 `EXIT_UNCERTAIN`（`h1_probe.rs:294-296`；`tests.rs:933-934`） | `QUARANTINED` |
| root 挂死不退（fixture `chat-hang`） | `graceful_ms`/`total_ms` 超时后 `forced=true` 并 `child.kill()`（`mod.rs:249-253`）；`root` 形如 `WAIT:signal`（`tests.rs:223-225`） | `QUARANTINED` |
| 进程在 `HELD`/`STARTING` 期间宿主消失 | 下次 `Ledger::open` 强制 `QUARANTINED` + `reason=HOST_LOST` + `root/grp/descendants=UNKNOWN`（`ledger.rs:70`），且 `request` 的 `PREPARED`/`RUNNING` 一律转 `UNKNOWN`（`ledger.rs:63-65`） | `QUARANTINED`（不可自愈，必须走正式 Recovery） |
| 业务终态未确认（fixture `cancel-disconnect`、`crash`） | `request.business=UNKNOWN`（`tests.rs:150-170`、`p5_11` 测试） | `QUARANTINED`，且 `CHAT_ONLY_QUIESCED` 的 `UPDATE` 因 `NOT EXISTS(... business IN ('UNKNOWN','PREPARED','RUNNING'))` 而不可能成功 |

**证明要求的不对称性**：正常关闭需要**全部**条件同时成立才能释放租约；异常关闭只需**任一**条件不成立即 quarantine。**异常路径的证明要求严格弱于正常路径**，这是正确的方向，本轮不得反向调整。

### 2.10 真实观测基线 `[F]`

| generation | root | grp | descendants | pipes | reason | request | 强杀 | anomaly | 身份复核 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `WAIT:0` | `EMPTY_OBSERVED` | `UNKNOWN` | 1 | `HELPER_SCOPE_UNCONFIRMED` | 0 | — | — | — |
| 2 | `WAIT:0` | `EMPTY_OBSERVED` | `UNKNOWN` | 1 | `HELPER_SCOPE_UNCONFIRMED` | 0 | `false` | `false` | 关闭前后均通过 |

generation 2 的完整 `shutdown` 段（`restricted/h3-account-receipt.json`，只读引用）：`closeOk=true`、`liveBeforeClose=true`、`recheckBeforeClose=true`、`recheckAfterClose=true`、`ledgerIntegrity=ok`、`requestCount=0`、`pid==pgid`。

**经验结论**：**2/2 次真实官方运行时关闭都呈现「观测完全干净 + `descendants=UNKNOWN`」的同一签名**；**从未**出现 `KNOWN_RESIDUAL`，也**从未**出现 `KNOWN_SET_EXITED`。这与 §2.2 的因果链完全一致：签名不是异常，而是门禁关闭的必然结果。

> generation 2 会话期间观测到的通知方法为 `remoteControl/status/changed` 与 `account/updated`（`evidence/h3-execution-summary.json`）。这说明官方运行时存在远控状态推送与账户推送子系统；`[A]` 本轮**未**能据此判断是否存在对应辅助进程。

### 2.11 附带发现：`Owner::close()` 的 `reason` 归因被短路（severity 低估）`[F]`

`Owner::close()` 的 `reason` 链（`mod.rs:621-635`）只有五个分支：

`IDENTITY` → `UNEXPECTED_ACTIVITY` → `HELPER_SCOPE_UNCONFIRMED` → `PIPES_UNKNOWN` → `EXIT_UNCERTAIN`

**`forced`、`status != "WAIT:0"`、`evidence.group == "KNOWN_RESIDUAL"`、`live` 都不在链上**——它们只参与 `clear`（`mod.rs:592-600`），不参与 `reason` 归因。因此在 `Profile::Official` 下（`helpers_cleared()` 恒 `false`），只要 `identity` 正常且无 `anomaly`，**下列严重情形都会被记成 `reason=HELPER_SCOPE_UNCONFIRMED`**：

| 实际情形 | 记入 `reason` | 严重度是否被低估 |
|---|---|---|
| 强杀（`forced=true`） | `HELPER_SCOPE_UNCONFIRMED` | **是** |
| root 非零退出 / 被信号终止 | `HELPER_SCOPE_UNCONFIRMED` | **是** |
| 进程组存在残留（`grp=KNOWN_RESIDUAL`） | `HELPER_SCOPE_UNCONFIRMED` | **是** |
| 管道未排空（`pipes=0`） | `HELPER_SCOPE_UNCONFIRMED` | **是**（`PIPES_UNKNOWN` 永不出现） |

**范围限定（重要）**：该缺陷**只存在于 `Owner::close()`（生产路径）**。三个探针的 `reason` 链**包含**这些条件：`h1_probe.rs:294-296`、`h2_auth_probe.rs:506-508`、`h3_probe.rs:692-694` 均为 `!close_ok || forced || root_status != "WAIT:0" || grp_state != "EMPTY_OBSERVED" → "EXIT_UNCERTAIN"`，且 `tests.rs:933-935` 断言 `h1-crash`/`h1-exit-nonzero`/`chat-hang` → `EXIT_UNCERTAIN`。

**信息未完全丢失**：`root`/`grp`/`pipes` 三列仍如实记录（`root=WAIT:signal`、`grp=KNOWN_RESIDUAL`、`pipes=0`），因此判定仍可复原；但**仅看 `reason` 会误判为「干净但未证明」**。

**本轮不修改**：既有测试 `tests.rs:214`（`Owner::close` 路径）、`tests.rs:908`/`1234`/`1283`（探针路径）断言了现行取值；调整优先级会改变既有证据语义，**必须由战略层单独裁决**（决策点 D3，§5）。

### 2.12 R2-A 结论

1. `HELPER_SCOPE_UNCONFIRMED` 的**实际原因**是：`Profile::Official::helpers_cleared()` 为编译期常量 `false`，导致 `descendants` 永远无法取到 `KNOWN_SET_EXITED`，从而 `CHAT_ONLY_QUIESCED` 不可达，每次关闭都 fail-closed 到 `QUARANTINED`。**这是有意的保守设计，不是缺陷，也不是异常。**
2. 支撑该保守设计的**证据层理由**成立且已被 fixture 证伪性验证：现有三个观测原语（root wait / 进程组探测 / 管道 EOF）**无法区分**「无后代」与「后代已脱离进程组且已丢弃我们的管道」。
3. 因此**不得**用现有原语把「进程组为空」或「管道已排空」当作完整进程树退出的证明；**不得**虚构 `TREE_EXIT_CONFIRMED`（`mod.rs:1` 已声明：`A chat-only lease. No tree-exit token is produced or consumed here.`）。
4. 真正缺失的是**一类新的证据**：对该 generation 的「已知进程集合」的可测量定义与退出证明。§4 给出路线比较。
5. 生产可达性补充 `[F]`：`Host::create()` 在非 `b1_ui_fixture` 构建下返回 `Self::default()`（`product.rs:67-74`，`owner=None`），除 `Status`/`Reject` 外的一切动作返回 `真实 Codex 尚未通过权限与来源核验`（`product.rs:144`）；`Profile::Official::approved_package()`/`command()` fail-closed；`h1_probe`/`h2_auth_probe`/`h3_probe`/`recovery`/`provider_storage` 全部 `#[cfg(any(test, h1_handshake_probe))]`（`mod.rs:11,17,19`），且 release 下 `h1_handshake_probe` 触发 `compile_error!`（`mod.rs:9`）。**故当前生产构建中 `Owner::close()` 不可达、`recovery.rs` 不存在。生命周期改动在今天对生产行为是 no-op，只有在未来单独授权启用 Official 准入后才承重。**

---

## 3. R2-B — Scope 契约澄清

### 3.1 scope 的计算来源 `[F]`

scope 是一个 **JSON 字符串**，由**两个彼此独立的生产者**硬编码生成，字段与取值完全相同：

| 生产者 | 位置 | 使用者 |
|---|---|---|
| `h1_probe::build_scope(base, home)` | `h1_probe.rs:98-115`（`"policy": 2` 在 `h1_probe.rs:112`） | `recovery.rs:197`、`h3_probe.rs:435`/`519`、`provider_storage.rs:325`、`tests.rs` 多处 |
| `Owner::scope()` | `mod.rs:430-445` | `Owner::start()`、`Owner::recheck()`、`Owner::recover()` |

字段集合（两侧一致）：`home`、`codexHome`、`configSha256`、`credentialsStore="keyring"`、`provider="openai"`、`authMethod="chatgpt"`、`isolation="isolatedDynamicTools+ephemeral"`、`permission="chat-only"`、`billing="chatgpt"`、**`policy=2`**。

序列化由 `serde_json` 默认 `Map`（`BTreeMap`）决定 → **键按字典序**，与 `json!` 的插入顺序无关 → 两侧当前**字节一致**。

**风险**：两个生产者之间**没有任何测试或断言锁定一致性**。任一侧被改动都会静默产生两个不同的 scope 字符串（见 §3.5 的破坏面）。本轮已逐字段核对两侧一致 `[F]`，但这是**人工核对结论，不是机制保证**。

### 3.2 scope 的使用位置（全部为精确等值或 SHA-256 绑定）`[F]`

| 位置 | 用途 | 比较方式 |
|---|---|---|
| `Ledger::begin`（`ledger.rs:82-97`） | 写入 `runtime.scope` | 落库 |
| `Ledger::reconcile`（`ledger.rs:124-138`） | `WHERE lease='QUARANTINED' AND pin=? AND scope=? AND pin=(SELECT pin FROM approval WHERE id=1)` | **整串精确等值** |
| `recovery.rs:197-206` | `scope_sha256 == expected_scope_sha256` **且** `state_before.scope == scope` | **双重：摘要 + 整串** |
| `h3_probe.rs:435-444` / `519-528` | scope 摘要进入 `ApprovalContext` → 与人工授权 `expected_scope_sha256` 比对（`h3_probe.rs:113-115`） | **摘要精确等值** |
| `provider_storage.rs:325-339` | `--codex-state` 现场重算并输出 `scopeSha256` | 诊断 |
| `Owner::recheck()`（`mod.rs:466-472`） | 每次 `start`/`send`/`close` 前后重算 | 整串（经 `self.scope()`） |

当前真实 scope 摘要：`<SCOPE_SHA256_PREFIX_REDACTED>…b6be8`（跨真实重启未漂移，R2-C 已在当前环境关闭）`[F]`。

### 3.3 `policy` 字段的真实语义 `[F]`

**存在两个同名不同域的 `policy` 字段：**

| 字段 | 位置 | 取值 | 真实语义 | 是否随时间变化 |
|---|---|---|---|---|
| **pin 的 `policy`** | `trust.rs:469`（`inspect` 构造）；`PIN_KEYS` 含 `"policy"`（`trust.rs:562-572`）；`compare_pins` 读取（`trust.rs:854-875`） | 当前 **3** | **Runtime Trust policy 代次**。v2→v3 的实质变化是 identity 槽 0 由 `st_dev`（挂载期分配、跨重启重新枚举）改为**卷 UUID 锚**（磁盘持久）。它决定 `compare_pins` 的可接受关系：`(3,3)` 仅 `Identical`；`(2,3)` 走 `LEGACY_DEVICE_RENUMBERING_COMPATIBILITY`；其它组合一律拒绝 | **是**（v2 → v3 已发生） |
| **scope 的 `policy`** | `h1_probe.rs:112`、`mod.rs:444` | **2** | **scope 契约版本常量**。它描述的是「本 scope JSON 的字段集/语义版本」，与信任身份代次**无关**。`home.rs` `render_locked_config` 的首行注释同样写 `(policy 2)`，指向同一命名 | **否**（从未随 trust policy 变化） |

**语义歧义确认成立**：同一个键名 `policy` 在两个对象中承载**完全不同的语义**，且取值恰好是 `2` 与 `3`，极易被误读为「scope 落后于 pin 一个代次」。**这是命名问题，不是逻辑缺陷**——两侧各自语义自洽，且没有任何代码跨对象比较这两个值。

### 3.4 五个概念的严格区分 `[F]`

| 概念 | 载体 | 判定的问题 | 现状 |
|---|---|---|---|
| **Runtime Trust policy** | pin 的 `policy` + `compare_pins`（`trust.rs:854-875`） | 「哪个运行时身份可信？」 | 完备、已验证（v3→v3 `Identical` 跨真实重启通过） |
| **Scope identity** | scope JSON 字符串 + 其 SHA-256 | 「该 generation 在什么执行封套下运行？」（专属 home、锁定 config 摘要、keyring 凭据、openai/chatgpt、隔离与权限、计费通道、scope 契约版本） | 完备、已冻结；**两个生产者，无一致性锁定** |
| **生命周期证据** | `runtime.root` / `grp` / `descendants` / `pipes` + `reason` | 「关闭时观测到了什么？」 | 三类原语完备；**`descendants` 无证据来源** |
| **Lease admission** | `approval` 单槽（`pin`/`approved_at`/`approver`）+ `Ledger::idle()` + `Ledger::begin` 的 `SELECT 1 FROM approval WHERE pin=?` + `Ledger::reconcile` | 「是否允许开始一个新 generation？」 | 完备、fail-closed；**恢复 ≠ 准入** |
| **Provider 认证与计费授权** | 人工 `Authorization`（`h3_probe.rs:44-58`，含 `app_server_start_budget`/`oauth_budget`/`model_request_budget`/`new_generation_budget`）+ `policy::validate_account_response` / `validate_rate_limits_response` / `BillingReceipt`（`BILLING_RECEIPT_MAX_AGE = 15s`）+ Keychain 凭据 | 「是否允许发请求？按什么计费？」 | 完备、fail-closed；本轮预算已耗尽 |

**这五个概念中，没有任何一个是 scope 的 `policy` 字段。** 该字段只是 scope identity 内部的一个版本常量。

### 3.5 是否需要修改契约 / 字段命名 / 数据结构

**结论：不需要，且本轮不得修改。scope JSON 冻结。**

**若修改会破坏什么（破坏面分析）** `[F]`：

| 改动 | 破坏 |
|---|---|
| 把 scope 的 `policy` 由 `2` 改为 `3`（「与 pin 对齐」） | scope 字符串与摘要改变 → (a) `runtime.scope` 已有两行（gen 1 / gen 2）与新值不等 → `Ledger::reconcile` 的 `scope=?` 精确等值失败 → **现有两代无法再被正式恢复**；(b) `recovery.rs:197-206` 的摘要与整串双重比对失败；(c) 所有已签发人工授权的 `expected_scope_sha256` 失效；(d) `--codex-state` 诊断摘要改变，既有门禁脚本的期望值失效 |
| 重命名键（如 `policy` → `scopeContractVersion`） | 同上（键集变化即字符串变化） |
| 新增任何键（即使只是「更清晰」的说明键） | 同上 |
| 调整任一既有键的值 | 同上 |
| 修改 Ledger schema 以「澄清」 | 违反既有契约 §7.5（不得改 schema、不得改写历史 pin、不得在 state 目录新增文件）；且 `Ledger::open` 的 `PRAGMA user_version=1` 与完整性校验会拒绝 |

**允许的动作（不改变任何持久化字节）**：

| 动作 | 是否允许 | 说明 |
|---|---|---|
| 在文档中澄清两个 `policy` 的语义边界 | **允许** | 本文件 §3.3 |
| 在源码中增加**注释**说明 scope `policy` 是 scope 契约版本、与 pin `policy` 无关 | **允许** | 注释不进入序列化 |
| 增加**测试**锁定 scope JSON 的精确形状与两个生产者的一致性 | **允许**（属实现交接方案） | 见 `PROVIDER-R2-IMPLEMENTATION-PLAN.md` WP-3 |
| 增加**编译期/测试期断言**禁止 scope 形状漂移 | **允许** | 同上 |
| 任何改变 scope 序列化字节的动作 | **禁止** | 需战略层裁决 + 明确迁移方案（当前不存在） |

**「优先保留兼容性，不得仅为命名整洁引入 Ledger 迁移」的落实**：本轮**不引入任何迁移**；命名歧义通过**文档澄清 + 形状锁定测试**处理，不通过改数据处理。若战略层未来确实要求重命名，则必须先设计一个**不破坏既有 `runtime` 行与已签发授权**的迁移方案（当前无此方案），并单独授权。

---

## 4. 生命周期方案设计

### 4.1 评估问题与判定标准

**问题**：能否在当前受限 Chat-only 契约下，以充分的 scoped evidence 安全进入 `CHAT_ONLY_QUIESCED`？

**判定标准**（本轮自设，战略层可覆写）：
- (C1) 不得声称完整进程树退出；不得引入 `TREE_EXIT_CONFIRMED` 或等价声明；
- (C2) 不得弱化现有 `UNKNOWN` / `QUARANTINED` 保护；新证据必须是**附加必要条件**，默认路径必须仍是 `UNKNOWN`；
- (C3) 不得修改 Ledger schema、scope、pin、任何既有门禁；
- (C4) 残留假设必须被**书面化**并可被战略层显式接受或拒绝；
- (C5) 必须明确正常关闭 / 异常关闭 / 证据不足三类迁移规则；
- (C6) 任何无法在本阶段验证的部分必须标 `[A]`，并列入后续独立授权。

### 4.2 可证明的正常退出范围（现状上限）`[F]`

在**不新增证据类**的前提下，可证明的最大范围是：

> **R-1**：root（我们的直接子进程）已退出且退出码为 0，且未被强杀；
> **R-2**：root 的进程组（`pgid == pid`）在观测瞬间**无任何成员**；
> **R-3**：在观测瞬间，**没有任何进程持有我们 stdout / stderr 管道的写端**；
> **R-4**：关闭前后运行时身份（scope + 官方包 pin + 系统启动代次）复核均通过；
> **R-5**：会话期间无非预期事件，且 `request` 表无 `UNKNOWN`/`PREPARED`/`RUNNING`。

**不可证明**（且不得由 R-1..R-5 推出）：

> **U-1**：任何已 `setpgid`/`setsid` 脱离该进程组的后代已退出；
> **U-2**：任何已主动关闭/重定向继承 fd 的后代已退出；
> **U-3**：任何以 `stdio:'ignore'` 派生、从未持有我们管道的后代已退出；
> **U-4**：任何被 reparent 到 `launchd`/`init` 的后代已退出；
> **U-5**：任何不继承我们的环境标记、因而无法被归因的后代已退出。

### 4.3 三条候选路线

#### 路线 A — 配置学已知集合（Configuration-derived Known Set）

**定义**：以「对该固定官方二进制在锁定 chat-only 配置下的辅助进程分支的**显式正向审查**」确立「已知集合」，把 `helpers_cleared()` 从常量 `false` 改为「审查结论 ∧ 版本绑定」的受控门禁。

- 已知集合 = 由审查结论枚举的闭集（可能为空集）。
- 证据需求：(a) 针对 `0.179.0` 官方包的**源码/符号级审查**（辅助进程派生点、`sandbox-exec` 包装、`exec-server`、网络代理、登录回调、更新检查、遥测）；(b) 一次**受授权的运行时观测**（运行期进程表快照，证明无子进程派生）。
- 优点：代码改动最小（一个门禁 + 证据绑定）；不改 schema；不引入新系统调用面；不增加关闭时延。
- 缺点：结论**完全依赖外部审查证据，本阶段不可获得**；`trust::inspect` 已固定 `EXPECTED_VERSION` / 主程序 SHA / 包清单 SHA / codesign，因此**版本漂移会自动 fail-closed**（这是优点）；审查可能漏掉罕见路径。
- 与 §2.4 的关系：官方资料**不足以**支撑「无辅助进程」；「沙箱外网络代理」「`setsid()`/`setpgid()`」两条 `[A]` 线索**抬高**了反先验。

#### 路线 B — 世代作用域进程核算（Generation-scoped Process Accounting）

**定义**：把「已知集合」变成**可测量对象**。在启动前、运行中关键点、关闭后枚举可归因于本 generation 的进程；用 `(pid, 启动时间)` 作为进程身份（消除 PID 重用）；关闭后要求该集合**两次连续观测为空**（间隔 ≥ N ms），且 R-1..R-5 全部成立。

- 归因规则（KnownSet 定义草案）：
  - **K1** `pgid == 我们的 pgid`；
  - **K2** 祖先链（按 `ppid` + 启动时间）可达 root pid；
  - **K3** 环境含本 generation 专属标记（现有 `CODEX_HOME=<专属目录>` 已足够独特；**不得**新增 env 键，见 §3.5）；
  - **K4** 持有我们管道写端（由 EOF 间接覆盖）。
- 候选机制（**全部 `[A]`，本阶段未在本机验证**）：`proc_listallpids` + `proc_pidinfo(PROC_PIDTBSDINFO)`（取 `ppid`/`pgid`/`sid`/启动时间/uid）；`sysctl KERN_PROCARGS2`（同 uid 进程的环境）；`proc_pidinfo(PROC_PIDLISTFDS)`（打开的 fd）。
- 优点：不假设官方运行时行为；残留假设可被明确书写；对 `(pid, 启动时间)` 身份的比较同时消除了 §2.8 的假残留抖动。
- 缺点：枚举**完整性仍非证明**（后代可同时脱离组、丢弃管道、清洗环境、被 reparent）；存在快照/关闭之间的 fork 竞态；`libproc`/`KERN_PROCARGS2` 的同 uid 可读性本阶段未实测；实现成本最高（新模块 + 快照 + 身份比较 + 竞态缓解 + 测试）。
- **新增权限面**：读取其他进程的环境属于新的观测面。**必须作为需战略层批准的决策点（D2），不得作为工程默认。**

#### 路线 C — 结构性容器（Structural Containment）

- **C1 launchd job**：把 App Server 作为一次性 launchd job 提交，由 launchd 维护 job 的进程组并在其退出时判定「job 无存活进程」。这是 macOS 上最接近 Windows Job Object 的机制。**代价**：在用户 launchd 域新增持久面；改变准入/信任模型；与既有「不得在 state 目录新增文件、不得扩大持久化面」的约束张力最大；`launchctl` 在应用内可用性 `[A]`；成本与风险最高。
- **C2 `sandbox-exec` 配置文件**：Seatbelt 限制文件系统与网络，但**不能阻止 `setsid`/`setpgid`**，因此**不能**闭合逃逸。**排除。**
- **C3 自建 supervisor 父进程 + `kqueue EVFILT_PROC NOTE_EXIT`**：只能覆盖已注册的 pid；逃逸后代仍不可见。**不足。**

**结论**：macOS 上不存在与 Windows Job Object 等价的内核级进程容器 `[L]`；C1 是唯一「结构性」选项，但代价显著高于 A/B。

### 4.4 七维度比较

| 维度 | 路线 A（配置学已知集合） | 路线 B（世代进程核算） | 路线 C1（launchd 容器） |
|---|---|---|---|
| **可证明的正常退出范围** | R-1..R-5 + 「审查确立的已知集合已退出」（依赖外部审查的正确性） | R-1..R-5 + 「可归因集合两次观测为空」（依赖归因规则完整性） | R-1..R-5 + 「launchd job 无存活进程」（依赖 launchd 记账语义） |
| **对 Codex 官方运行时的依赖** | **高**：直接依赖「官方在该配置下不派生（或只派生已知）辅助进程」 | **低**：不假设官方行为，只测量 | **低**：不假设官方行为 |
| **macOS ARM64 适用性** | 适用（无平台依赖） | 适用但 `[A]`：`libproc`/`KERN_PROCARGS2` 同 uid 可读性未实测 | `[A]`：`launchctl` 在应用内可用性与 job 记账语义未实测 |
| **对 Windows 既有行为的影响** | **无**（`Profile::helpers_cleared` 与 `Owner::close` 均为 macOS chat 路径；Windows 走 `process_host.rs` Job Object + `native.rs:321-331` `treeConfirmed`） | **无**（同左） | **无**（同左） |
| **生产安全风险** | **中**：若审查有漏，逃逸后代将被误判为已退出 | **中**：新增「读他人进程环境」的权限面；枚举不完整时同样可能误判 | **高**：新增用户 launchd 持久面；改变信任模型；失败模式未知 |
| **实现成本** | **低**（1 个门禁 + 证据绑定）；但**证据成本极高且本阶段不可得** | **高**（新模块 + 快照 + 身份 + 竞态 + 测试） | **很高**（新子系统 + 新持久面 + 新失败模式） |
| **日常使用体验** | **最好**：关闭无额外等待 | **可接受**：关闭增加有界等待（两次观测 + 间隔） | **最差**：launchd job 生命周期管理、失败排查与启动延迟 |

### 4.5 `CHAT_ONLY_QUIESCED` 可行性判定

**判定：在当前受限 Chat-only 契约下，`CHAT_ONLY_QUIESCED` 只能作为「已知集合已退出 + 残留假设被战略层显式接受」的 scoped 状态落地；本阶段不得开启该门禁。**

分项理由：

1. **字面语义已经支持 scoped 声明** `[F]`：账本取值是 `KNOWN_SET_EXITED`（**已知集合**已退出），不是 `TREE_EXIT_CONFIRMED`。它**不**声称完整进程树退出。现有 `mod.rs:1` 注释明确「No tree-exit token is produced or consumed here」。因此落地 `KNOWN_SET_EXITED` **不需要**、也**不允许**引入任何树退出令牌。
2. **但 `KNOWN_SET_EXITED` 的语义必须被契约化**：今天它由 `helpers_cleared()` 的人工白名单支撑（fixture 专用）。对 Official 必须由**可测量证据**支撑，否则就是把 `UNKNOWN` 改写成 `KNOWN_SET_EXITED` 而无证据——**等于弱化保护，违反 C2**。
3. **残留假设必须书面化**：即使路线 B 的归因规则全部成立，仍存在一个不可闭合的残留类（记为 **R-ESCAPE**）：
   > **R-ESCAPE**：一个后代进程，若它同时 (a) 脱离了我们的进程组，(b) 关闭或从未继承我们的 stdout/stderr，(c) 清洗了我们的环境标记（或从未继承），且 (d) 已被 reparent 到 `launchd`/`init`，则在任何基于 `pgid`/管道/环境/祖先链的观测中都不可见。
4. **R-ESCAPE 的实际危害必须评估**（这决定 scoped 声明是否可接受）：
   - 残留进程可能继续持有 `codex-home` 路径（`sqlite`/`log`/`tmp`）→ 污染下一代专属 home；
   - 残留进程可能继续持有 Keychain 凭据句柄与已认证会话 → **可能在 `request` 账本之外发出请求**，从而破坏「`requestCount=0` 是请求未发生的证明」这一不变量，并绕过计费/授权预算；
   - 残留进程可能保持到官方源（`chatgpt.com` 等）的网络连接。
   **因此：单纯的 scoped 声明不足以自动安全；必须同时给出「残留类不持有凭据/不持有网络会话」的证据，或由战略层显式接受该残留。** 这是一个**策略决策**，不是工程可自行决定的默认值。
5. **本阶段不得开启**：门禁开启需要 (a) 官方审查证据（路线 A）、(b) 运行时核算证据（路线 B）、(c) 战略层对 R-ESCAPE 的显式接受、(d) 一次受授权的真实 Provider 验证。四者当前**全部缺失**。

### 4.6 三类状态迁移规则（规范条文）

> 完整契约条文见 `PROVIDER-R2-LIFECYCLE-CONTRACT.md` §5；此处为分析层结论。

**情形一：正常关闭**（全部成立才可释放）

必要条件（缺一即不得写 `KNOWN_SET_EXITED`）：
1. `root == "WAIT:0"`；
2. `!forced`；
3. `grp == "EMPTY_OBSERVED"`；
4. `pipes == 1`（stdout 与 stderr 均 EOF）；
5. `!anomaly`；
6. 关闭前后身份复核均通过（scope + pin + boot）；
7. `request` 表在本 generation 无 `UNKNOWN`/`PREPARED`/`RUNNING`；
8. `live_before_close == true`；
9. **新增**：已知集合证据成立（路线 A 的审查结论有效 ∧ 路线 B 的可归因集合两次连续观测为空 ∧ 两次观测之间无新增可归因进程）；
10. 当前 `lease == 'HELD'` 且 `reason IS NULL`。

→ 写 `descendants='KNOWN_SET_EXITED'`、`reason=NULL`、`lease='CHAT_ONLY_QUIESCED'`（仅当 `UPDATE` 影响 1 行）。

**情形二：异常关闭**（任一成立即 quarantine）

触发条件（任一）：`forced` / `root != "WAIT:0"` / `grp == "KNOWN_RESIDUAL"` / `grp == "UNKNOWN"` / `pipes == 0` / `anomaly` / 身份复核失败 / `request` 有未决业务 / `live_before_close == false` / `close_chat()` 返回 `Err`。

→ `lease='QUARANTINED'`；`descendants` 取 `KNOWN_RESIDUAL`（当 `grp == "KNOWN_RESIDUAL"`）否则 `UNKNOWN`；**`reason` 取值集合与优先级保持不变**（`IDENTITY` → `UNEXPECTED_ACTIVITY` → `HELPER_SCOPE_UNCONFIRMED` → `PIPES_UNKNOWN` → `EXIT_UNCERTAIN`）。宿主消失的情形由 `Ledger::open` 的 `HOST_LOST` 兜底（`ledger.rs:70`）处理，**不变**。

**情形三：证据不足**（默认路径）

触发条件：新证据类不可得 / 超时 / 失败 / 不确定 / 部分满足 / 任何枚举或归因步骤返回错误。

→ `descendants='UNKNOWN'`、`lease='QUARANTINED'`、`reason='HELPER_SCOPE_UNCONFIRMED'` —— **与今天逐字节一致**。**这是默认路径，不得被任何新逻辑绕过。**

**禁止的迁移**（本轮与后续均适用）：
- 不得在任何情况下把 `descendants` 写成 `TREE_EXIT_CONFIRMED` 或任何等价声明；
- 不得把 `UNKNOWN` 改写为 `KNOWN_SET_EXITED` 而不具备情形一的**全部**条件；
- 不得对 `lease != 'HELD'` 的行写入 `CHAT_ONLY_QUIESCED`（现有 `UPDATE` 已含 `AND lease='HELD'`，必须保留）；
- 不得回填/改写任何历史 `runtime` 行（gen 1 / gen 2 的 `root`/`grp`/`descendants`/`pipes`/`reason`/`boot`/`pin`/`scope`/`pid`/`pgid` 全部不可变）；
- 不得用 legacy recovery compatibility 作为新运行时准入凭据（恢复 ≠ 准入）。

### 4.7 推荐方案

**推荐：路线 A ∧ 路线 B 的组合（R-A+B），分两阶段落地；路线 C1 不采用。**

**选择依据**：

1. 单靠 A：结论依赖**本阶段不可获得**的官方审查，且 §2.4 的官方资料**抬高**了反先验（沙箱外网络代理、harness 使用 `setsid()`/`setpgid()`）。**A 单独不足以支撑安全声明。**
2. 单靠 B：归因规则完整性有残留（R-ESCAPE），且新增「读他人进程环境」的权限面需战略层批准。**B 单独在缺少 A 的上界论证时，KnownSet 的合理性缺少依据。**
3. **A ∧ B**：A 给出已知集合的**上界与合理性依据**（该固定二进制在该锁定配置下可能派生什么），B 给出**运行时实测证据**（实际观测到什么）。任一不成立 → 退回 `UNKNOWN`（保持现状）。二者是**附加必要条件**，不改变任何默认路径。
4. **C1 不采用**：新增用户 launchd 持久面、改变信任模型、失败模式未知、成本与风险显著高于 A∧B，且其核心收益（结构性防逃逸）在 macOS 上仍依赖 launchd 记账语义（`[A]`）。**列为战略层可选的长期方向，不进入本轮推荐。**

**落地顺序（关键：本轮不翻转门禁）**：

| 阶段 | 内容 | 是否改变任何落库结果 |
|---|---|---|
| **Phase B-1**（可交 Flash） | 实现已知集合核算机制 + 形状锁定测试 + 合成验证；**`Profile::Official::helpers_cleared()` 保持 `false`** | **否**（对 Official 与三个探针均为 no-op） |
| **Phase B-2**（需独立授权） | 官方审查证据（路线 A）+ 战略层对 R-ESCAPE 的显式接受 + 开启 Official 门禁的**单独签名变更** | 是（**必须单独授权**） |
| **Phase B-3**（需独立授权） | 一次受授权的真实 Provider 运行验证（记录运行期进程表快照与关闭证据） | 是 |

**Phase B-1 的价值**：把「证据机制」与「门禁开启」解耦。机制可被合成验证完整覆盖，而**不改变任何生产或探针行为**；门禁开启是一个可被单独审计、单独授权、单独回滚的最小变更。

---

## 5. 需战略层裁决的决策点

| ID | 决策点 | 选项 | 本轮建议 |
|---|---|---|---|
| **D1** | 是否接受「`KNOWN_SET_EXITED` 是 scoped 声明，不等于完整进程树退出」并显式接受残留假设 **R-ESCAPE** | (a) 接受 scoped 声明 + 接受 R-ESCAPE；(b) 只接受 scoped 声明但要求额外证据证明残留类不持有凭据/网络会话；(c) 不接受，保持 `UNKNOWN` 直到有结构性容器 | **建议 (b)**：不接受无证据的残留；要求把「残留类不持有凭据句柄、不持有到官方源的网络会话」纳入证据要求 |
| **D2** | 是否批准路线 B 引入的新观测面（读取同 uid 其他进程的环境/进程表） | (a) 批准；(b) 批准但限定为「仅 `ppid`/`pgid`/`sid`/启动时间」，不读环境；(c) 不批准 | **建议 (b)**：先用不含环境读取的归因规则（K1/K2/K4），把 K3 列为后续可选 |
| **D3** | 是否修正 `Owner::close()` 的 `reason` 归因短路（§2.11） | (a) 保持不变，仅在诊断输出增加细分投影；(b) 调整优先级使 `forced`/`root!=WAIT:0`/`KNOWN_RESIDUAL` 先于 `HELPER_SCOPE_UNCONFIRMED`；(c) 保持不变且不加投影 | **建议 (a)**：不改既有取值与优先级（3 处既有测试断言），只在**非持久化诊断输出**增加细分投影 |
| **D4** | 是否把路线 C1（launchd 容器）列为长期方向 | (a) 列为长期方向，本轮不启动；(b) 不列入；(c) 立即启动 | **建议 (a)** |
| **D5** | 是否允许在 Phase B-1 中**追加** `tests/stdio-fixture.mjs` 的新模式（现有模式行为必须逐字节不变） | (a) 允许追加；(b) 不允许，仅用注入式快照单测 | **建议 (b) 为主 + (a) 为辅**：主验证用注入式进程表快照（确定性、无竞态）；如需真实进程冒烟，再单独授权追加 fixture 模式 |

---

## 6. 剩余风险

| ID | 风险 | 现状 | 处置 |
|---|---|---|---|
| **RR-1** | **R-ESCAPE 不可闭合**：任何观测手段都无法证明「无后代」 | 结构性 | D1 裁决；契约 §3 书面化；不得声称树退出 |
| **RR-2** | 官方 0.179.0 辅助进程行为**完全未验证**；官方资料反而抬高反先验 | `[A]` | Phase B-2 审查 + Phase B-3 运行时验证 |
| **RR-3** | 路线 B 的 `libproc`/`KERN_PROCARGS2` 同 uid 可读性未在本机实测 | `[A]` | Phase B-1 必须 fail-closed：任何枚举失败 → `UNKNOWN`；实测列入后续授权 |
| **RR-4** | `Owner::close()` 的 `reason` 归因短路会低估严重度（§2.11） | `[F]` 缺陷 | D3 裁决；本轮不改 |
| **RR-5** | scope 存在**两个独立生产者**且无一致性锁定；任一侧漂移会静默破坏 `reconcile` 与已签发授权 | `[F]` 风险 | Phase B-1 WP-3 增加形状锁定与双生产者一致性测试（不改 scope 字节） |
| **RR-6** | PID/PGID 重用会造成**假残留**（可用性抖动，非安全削弱） | `[A]` | 路线 B 用 `(pid, 启动时间)` 身份比较消除 |
| **RR-7** | 快照与关闭之间存在 fork 竞态 | `[A]` | 要求两次连续观测 + 间隔 + 「两次之间无新增可归因进程」；任一不满足 → `UNKNOWN` |
| **RR-8** | 当前生产构建中 `Owner::close()` 与 `recovery.rs` 均不可达（`[F]`）→ 生命周期改动今天无生产影响，但也**无法在生产路径上被验证** | `[F]` | 明确记录；Phase B-3 需独立授权 |
| **RR-9** | 三个探针的 `descendants` 硬编码为 `{KNOWN_RESIDUAL, UNKNOWN}`（`h1_probe.rs:279-283`、`h2_auth_probe.rs:491-495`、`h3_probe.rs:678-682`）且无条件 `quarantine` → **任何探针都不可能产出 `KNOWN_SET_EXITED`** | `[F]` | 记录为事实；探针不在 Phase B-1 修改范围（避免改变既有诊断证据语义） |

---

## 7. 引用与来源

**源码（`c45d96e` 工作树，仓库相对路径）**
`native/chat/mod.rs`（1, 7, 9, 11, 17, 19, 20-26, 36, 212-219, 221-283, 226, 243-252, 249-253, 258, 262, 263-269, 290-295, 369, 430-445, 448-452, 466-472, 475-500, 492, 575-637, 592-600, 602-608, 620, 621-635）；`native/chat/ledger.rs`（36-49, 46, 58-62, 59, 63-65, 70, 75-80, 82-97, 99-112, 114-122, 124-138）；`native/chat/h1_probe.rs`（98-115, 112, 279-283, 294-296, 312）；`native/chat/h2_auth_probe.rs`（491-495, 506-508）；`native/chat/h3_probe.rs`（113-115, 435-444, 519-528, 678-682, 692-694, 710）；`native/chat/trust.rs`（427, 469, 562-572, 854-875）；`native/chat/home.rs`（`LOCKED_DISABLED_FEATURES`、`ALLOWED_SPAWN_ENV_KEYS`、`FORBIDDEN_ENV_KEYS`、`render_locked_config`、`build_spawn_env`）；`native/chat/policy.rs`（`build_isolated_thread_start_params`、`validate_isolated_thread_start_response`、`validate_account_response`、`validate_rate_limits_response`、`BILLING_RECEIPT_MAX_AGE`）；`native/chat/product.rs`（67-74, 144）；`native/chat/provider_storage.rs`（325-339）；`native.rs`（2-3, 105, 117, 321-331, 501, 514, 592-611, 609, 645-650）；`process_host.rs`（125-220, 133, 201, 218）；`process_host_unsupported.rs`（18-60）；`tests/stdio-fixture.mjs`（末尾 helper 派生块）；`native/chat/tests.rs`（104-107, 150-170, 196-226, 208-215, 223-225, 820, 906-908, 929-935, 1234, 1283, 1355）。

**既有文档与证据**
`docs/engineering/provider-trust-fix-001/`：`RUNTIME-TRUST-IDENTITY-CONTRACT.md`（v1.1）、`EVIDENCE-BOUNDARY.md`、`PROVIDER-H3-ADMISSION-CHECKPOINT.md`（:157, :262, :285）、`PROVIDER-H3-ACCOUNT-BILLING-PLAN.md`（:136, :144, :151-153, :193, :205-206, :224）、`PROVIDER-H3-ACCOUNT-BILLING-RECEIPT.md`（:16, :180-187, :250）、`PROVIDER-H3R-RECOVERY-RECEIPT.md`（:101, :132, :146-149, :181-183, :210）、`evidence/h3-execution-summary.json`、`evidence/h3r-recovery-*.json`。

**官方/第三方技术资料（`[A]`，非 0.179.0 源码级证据）**
- OpenAI《深入了解 Codex 沙箱》— `https://openai.com/index/inside-the-codex-sandbox`（沙箱 API 签名、沙箱外网络代理、`*_PROXY` 传递）
- Agent Safehouse《OpenAI Codex CLI — Sandbox Analysis Report》（2026-02-12，针对 `0.2.0-alpha.2` / `26d9bddc52f88d9c88f5dd3740b65f675b7eac42`）— 组件清单、进程组 `setsid()`/`setpgid()`、主进程不加沙箱、MCP 子进程派生
- `rust-v0.179.0` tag 存在性 — 多个二手来源一致（2026-12-17），本轮**未**打开 GitHub release 页核实

**本轮未执行**：启动 Codex Provider、创建 generation/approval、执行 Recovery、重启、OAuth、发送模型请求、修改真实 Ledger 或认证域、修改生产源码及测试、推送以外的任何 Git 写操作（除本文档所在分支的追加式提交）。
