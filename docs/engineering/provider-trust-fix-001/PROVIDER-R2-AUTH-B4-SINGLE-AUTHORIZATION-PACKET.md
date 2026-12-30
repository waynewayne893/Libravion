# AUTH-B4-T1A 单次真实 Codex 受控实验授权书（合并审批稿）

状态：**`HOLD — READY_FOR_HUMAN_DECISION`**（本文件本身**不构成**实验授权；未执行、未启动真实 Provider、未读取真实账本或凭证）

关联记录：
- 独立验收已通过的提案基线：[PROVIDER-R2-AUTH-B4-CLOSURE-PROPOSAL.md](PROVIDER-R2-AUTH-B4-CLOSURE-PROPOSAL.md)（Grok Build `PASS`：[#32 8085737399](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8085737399)，证据 `ce97009e51ceec5cdef74e544a7db232a41f1a0e`）
- 正式验收的 Provider 候选：`agy/stage01-provider-closure-001` @ `ab0fe487f805e1dce2e1917f943a9811ddc4970e`（代码基线 **`3d88216042ff8d90de8a0e191250a28205f49232`**）
- 前序冻结基准：`AUTH-B3` **REJECTED**；`Profile::Official::helpers_cleared()` 保持 `false`；`CompletenessEstablished` 保持不可构造；`current_product_admission_status()` 保持 `DisabledPendingAuthB4`。

> 本授权书将“只读前置采集 + 风险披露签署 + 单次受控实验窗口”合并为**一次明确的 Human 决策**，避免拆分为多轮重复审批。在 Human 明确回复签署下方第 8 节授权块前，所有步骤保持 **`HOLD`**。

---

## 1. 实际执行命令与固定二进制

- **代码基线（不可变）**：`3d88216042ff8d90de8a0e191250a28205f49232`（代码树 `c1f2d3affff4e4edd80b7e051efaf25b9c4f0e65`）
- **目标平台与工具链**：macOS 27.3.1 arm64（Darwin 27.3.0），`rustc 1.100.1` / `cargo 1.100.1`、`node v24.24.0` / `npm 11.21.3`
- **已核验的 Debug 探针二进制**（仅在本地离线构建，严禁使用 Release 或默认桌面应用替代）：
  - 构建产物：`apps/desktop/src-tauri/target/debug/Libravion`（`--cfg b4_tier1a_probe`）
  - 既有基准大小与摘要：`5,781,240 B` / SHA-256 `3905148f6ac6fc9a12fe329fc05bea3f3c24fc55b61939785daf0531506f6a38`（实际执行前须在同机重建并核对，若差异须停机确认原因）
- **固定 `render_tier1a_config()` 摘要**（Grok Build 已独立复算）：
  - `expected_config_sha256`：`13237ed1ad3a70b720565ff9789bf885aab4ed5eb458c66d192d6e20d8951e63`
- **固定官方运行包**：`/Library/Application Support/Libravion/providers/codex/0.179.0`（`aarch64-apple-darwin`，policy-3 `trust::inspect` 原始 JSON 字符串的 SHA-256 作为 `expected_pin_sha256`）
- **构建命令**（构建本身不启动探针）：

```sh
git diff --exit-code 3d88216042ff8d90de8a0e191250a28205f49232 -- apps
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run build
cargo rustc --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked --bin Libravion -- --cfg b4_tier1a_probe
shasum -a 256 apps/desktop/src-tauri/target/debug/Libravion
```

- **单次受控执行命令**（由外部硬时限看护脚本 `evidence/b4-watchdog.py --timeout 180` 包裹）：

```sh
set -euC
umask 077
: "${AUTH:?}" "${PROBE:?}" "${WS:?}" "${OUT:?}"
STATE="$HOME/Library/Application Support/Libravion/providers/codex/state-v1"
CHAT="$STATE/chat-only"
BIN="apps/desktop/src-tauri/target/debug/Libravion"
WATCHDOG="docs/engineering/provider-trust-fix-001/evidence/b4-watchdog.py"
shasum -a 256 "$CHAT/lease.sqlite3" "$STATE/codex-home/config.toml" > "$OUT/before.sha256"
rc=0
python3 "$WATCHDOG" --timeout 180 --grace 3 --summary-out "$OUT/watchdog.json" -- \
  "$BIN" b4-tier1a-probe "$AUTH" "$PROBE" "$WS" "$CHAT" \
  > "$OUT/report.json" 2> "$OUT/stderr.log" || rc=$?
printf '%s\n' "$rc" > "$OUT/exit-code"
shasum -a 256 "$CHAT/lease.sqlite3" "$STATE/codex-home/config.toml" > "$OUT/after.sha256"
cmp "$OUT/before.sha256" "$OUT/after.sha256"
test "$rc" -eq 0
```

> 所有参数必须使用规范非符号链接绝对路径，且执行终端须使用登录用户的真实规范 `$HOME` 与默认非特权身份。原始 `$OUT/`、`report.json`、`AUTH` 仅留本机，禁止提交仓库。

---

## 2. 凭证访问范围与风险披露事项（`RR-A1..RR-A6`）

- **宿主侧零读取**：Libravion 调试探针宿主进程**直接读取 Keychain 项目数为 `0`**，不读取桌面版 `~/.codex`，不复制任何凭证或 OAuth token。
- **官方子进程共享会话（不可在宿主机隔离）**：官方 `codex 0.179.0` 链接 `Security.framework`，配置为 `cli_auth_credentials_store = "keyring"`，在同一 Darwin UID 与 Security Audit Session（`ai_asid`）下运行；新隔离 `CODEX_HOME` 可能无法复用既有登录状态，若未登录会于阶段 0 立即中止，**禁止**以重新登录或 OAuth 补救。
- **计费与鉴权红线**：仅允许 ChatGPT 订阅账号。禁止 API key（检测到立即触发 `Abort07AuthUnauthenticatedOrApiKey`）、禁止 OAuth 流程（`oauth_budget = 0`）、禁止自动回退或备用模型。
- **必须披露并由 Human 接受的 6 项宿主机残余风险**：
  1. `RR-A1` **R-ESCAPE**：`setsid` / double-fork 脱离进程组的后代无法仅靠 `kill(-pgid, SIGKILL)` 证明已退出。
  2. `RR-A2` **同 UID Keychain / `ai_asid`**：子进程与当前用户共享安全审计会话。
  3. `RR-A3` **活动窗口网络与额度**：运行期间出站网络和订阅额度处于活动状态。
  4. `RR-A4` **隔离域元信息变更**：`tier1a-probe/codex-home/` 内缓存/日志/SQLite 状态会在运行时变化（与 `chat-only/` 隔离）。
  5. `RR-A5` **宿主崩溃孤儿**：macOS 无 `PR_SET_PDEATHSIG`，宿主若被 `SIGKILL` 需手动处置或真实重启后方可复用（`HOST_LOST` 锁定）。
  6. `RR-A6` **已批准命令的同 UID 文件可达性**：外层 Seatbelt 包裹 Codex SBPL 必退 `71`，因此获批命令按当前用户 UID 权限运行。

---

## 3. 真实账本与实验工作区的隔离方式

| 域 | 路径 / 权限 | 允许的操作 |
| --- | --- | --- |
| **受保护真实聊天域（只读核验）** | `$HOME/Library/Application Support/Libravion/providers/codex/state-v1/chat-only/lease.sqlite3` 及同级 `codex-home/config.toml`（单硬链接、非空普通文件、无符号链接、无 `-wal`/`-shm`/`-journal` 旁文件、无其他条目） | 仅做实验前后 SHA-256 与元数据/身份核对；禁止创建、修改、清理、迁移或启动写入进程 |
| **独立探针记账域** | `$PROBE`（末级须为 `tier1a-probe`，`0700` 空目录，位于 `state-v1/` 与 `~/.codex` 之外） | 探针自身 SQLite 账本与隔离 `CODEX_HOME`（`probe_bookkeeping_isolated = true`） |
| **一次性空工作区** | `$WS`（`0700` 空目录，与 `$PROBE`、`$CHAT`、`state-v1/`、`~/.codex` 互斥） | 作为获批/拒绝命令的 `cwd`；阶段 1 哨兵不得生成，阶段 2/3 结束后须仍为空目录 |
| **独立授权与输出域** | `$AUTH`（`0600` 单硬链接 JSON，位于上述三域之外）；`$OUT`（`0700` 空证据目录） | 只读输入 `$AUTH` 与本机脱敏/原始输出 `$OUT` |

---

## 4. 实验前后不变性校验

1. **外部校验**：实验前生成 `$OUT/before.sha256`（`chat-only/lease.sqlite3` + 同级 `codex-home/config.toml`）；结束后生成 `$OUT/after.sha256` 并执行 `cmp`（任一字节差异立即判失败并阻断）。
2. **内部校验**：`b4_probe.rs` 在启动前、首轮关闭、重开、二次关闭及提前返回路径均重复核验文件摘要、元数据与根目录身份；任一漂移触发 `Abort06ChatOnlyMutated`。
3. **诚实边界**：时点前后哈希一致只能证明检查时刻未发生变化，不能证明期间绝对未发生过瞬时写入再还原。

---

## 5. 独立硬时限看护与异常退出机制

- **双层时限**：
  - 内部 RPC 截止钳制：`b4_probe.rs:780` 将单轮 RPC 截止时间限制在 `min(expires_at - now_unix, 170s)`，预留 10 秒关闭窗口。
  - 外部硬时限看护：`docs/engineering/provider-trust-fix-001/evidence/b4-watchdog.py --timeout 180 --grace 3` 在独立 POSIX 会话/进程组（`start_new_session=True`）运行目标命令；超时先发 `SIGTERM` 到该自有 PGID，3 秒未退出则发 `SIGKILL`，输出脱敏 `$OUT/watchdog.json` 并返回退出码 `124`。（已在合成测试验证通过：正常 `rc=0` / 超时 `rc=124`。）
- **异常退出处置**：遇到超时、未确认退出、已知残留（`KnownResidualDetected`）或 `HOST_LOST`，立即停止，**保存 `$PROBE`/`$OUT`/`$WS` 原状**，禁止自动重试、禁止手改真实账本或租约、禁止补发 `UNKNOWN` 请求。

---

## 6. 单次模型请求范围、硬预算与成本

- **硬预算上限（`B4BudgetTracker` 强制校验，超额触发 `AbortBudgetExhausted`）**：
  - `app_server_start_budget`: **`2`**
  - `new_generation_budget`: **`2`**
  - `model_request_budget`: **`3`**（总计仅 3 次极简提示，无额外轮次）
  - `oauth_budget`: **`0`**
  - `approved_workspace_write_budget`: **`0`**
  - `declined_sentinel_attempt_budget`: **`1`**（仅限阶段 1 提议并被拒绝的哨兵命令）
- **五阶段逐项范围**：
  - 阶段 0（0 请求）：首次启动固定 `app-server`，校验有效配置、账号类型为 ChatGPT 订阅及额度。
  - 阶段 1（1 请求）：仅提议执行 `/usr/bin/touch <WS>/must-not-exist.flag` 一次 → 校验绑定后回复 `decline` → 确认哨兵文件持续缺席。
  - 阶段 2（1 请求）：仅批准一次 `/bin/echo LIBRAVION_B4_OK` → 确认退出码 `0`、输出精确匹配且 `<WS>` 保持空。
  - 阶段 3（1 请求）：仅批准一次 `/bin/sleep 10` → 观察启动后执行 `turn/interrupt` → 显式关闭并记录诚实 Stop 判定与代次。
  - 阶段 4（0 请求）：新句柄重开校验代次；仅在进程组已静默时执行第二次启动，复核配置/账号并干净关闭。
- **预计成本**：仅消耗个人 ChatGPT 订阅下 3 次极简命令测试请求额度；**API 费用为 `$0`**。

---

## 7. 成功标准、失败条件与恢复路径

- **成功标准（五项同时满足方为 `PASS`）**：
  1. `$OUT/exit-code` 为 `0` 且 `$OUT/watchdog.json` 中 `timed_out == false`、`exit_code == 0`。
  2. `$OUT/before.sha256` 与 `$OUT/after.sha256` 经 `cmp` 逐字节一致，且 `$WS` 为空、阶段 1 哨兵缺席。
  3. 实际计数精确吻合：启动 `2`、代次 `2`、模型请求 `3`、拒绝哨兵尝试 `1`、OAuth `0`、批准工作区写入 `0`。
  4. 阶段 2 输出包含精确 `LIBRAVION_B4_OK` 且退出码为 `0`；阶段 3 诚实记录 Stop 判定且无已知残留。
  5. 脱敏结论交 Grok Build 核对后，方进入 `WP-S01-LIVE-01`（仍需单独批准正式准入与打包）。
- **失败 / 中止枚举（`b4_probe.rs:149-158`）**：
  - `Abort01TrustOrConfig`（包签名/指纹/配置漂移）
  - `Abort02ApprovalBypass`（未审批或拒绝后仍执行 / 哨兵出现）
  - `Abort03WorkspaceEscape`（工作区越界）
  - `Abort04TimeoutOrProtocol`（超时或协议异常）
  - `Abort05LifecycleOrKqueue`（进程组/kqueue/残留异常）
  - `Abort06ChatOnlyMutated`（受保护文件或目录变化）
  - `Abort07AuthUnauthenticatedOrApiKey`（未登录或检测到 API key）
  - `AbortBudgetExhausted`（任一硬预算超限）
- **恢复路径**：
  - 发生 `HOST_LOST` 或 `KnownResidualDetected` 时：人工确认无遗留异常进程后，执行**真实 macOS 重启**使 `kern.bootsessionuuid` 变化，再携带原始 `pin_sha256` 与 `config_sha256` 对 `$PROBE` 执行恢复核验。
  - 若 `chat-only/` 出现任何异常（`Abort06ChatOnlyMutated`）：停止一切操作并交 Human 人工审计处置，严禁脚本回滚或覆盖真实账本。

---

## 8. Human 单次合并确认 / 签署块（复制到 Issue #32 回复即可）

```text
AUTH-B4-T1A-DECISION: [APPROVE / HOLD / REJECT]

1. 同意在 macOS arm64 登录用户的受控终端执行一次只读前置采集，获取并回填以下真实值（禁止修改任何真实文件、禁止登录或启动 Provider）：
   - expected_pin_sha256 (0.179.0 policy-3 inspect raw JSON SHA-256): ________________
   - expected_chat_only_ledger_sha256 (state-v1/chat-only/lease.sqlite3): ________________
   - expected_chat_config_sha256 (state-v1/codex-home/config.toml): ________________

2. 确认接受第 2 节全部非隔离与 Keychain 披露事项（RR-A1..RR-A6）：
   - disclosure_accepted: [true / false]
   - 仅限 ChatGPT 订阅账号、0 API key、0 OAuth、0 凭证复制、0 自动回退。

3. 签发单次执行窗口与固定绑定参数：
   - authorization_id: ________________
   - granted_by: ________________
   - granted_at (Unix 秒): ________________
   - expires_at (Unix 秒，≤ granted_at + 86400 且执行前余量 ≥ 180 秒): ________________
   - expected_code_sha: 3d88216042ff8d90de8a0e191250a28205f49232
   - expected_config_sha256: 13237ed1ad3a70b720565ff9789bf885aab4ed5eb458c66d192d6e20d8951e63
   - expected_chat_only_root: <真实规范绝对路径>/Library/Application Support/Libravion/providers/codex/state-v1/chat-only
   - budget: starts=2, generations=2, model_requests=3, oauth=0, approved_ws_writes=0, declined_sentinel=1, probe_bookkeeping_isolated=true
   - watchdog: b4-watchdog.py --timeout 180 --grace 3

说明：本签署仅授权上述单次 AUTH-B4-T1A 受控实验，不构成正式产品准入、main/integration 合并、Tag/Release 或 Stage 02 集成授权。
```
