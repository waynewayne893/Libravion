# AUTH-B4-T1A 实验申请（修订稿，HOLD）

　　本文替代旧提案的执行步骤，适用于 [#32 集中整改授权](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8084865509) 下的代码 `3d88216042ff8d90de8a0e191250a28205f49232`。本次仅完成合成验证。真实运行结果为 **未测**。下列步骤只供单独审批，本文、代码、测试成功或独立复核均不构成实验授权。

## 批准前要决定的事项

- [ ] Grok Build 对交付 HEAD、证据及本方案独立复核，记录固定 SHA 与结论。复核发现阻断项时停止。
- [ ] Human 确认精确提交、设备、操作人和一次性窗口，另行决定是否允许只读核验包指纹、真实账本和配置摘要。当前没有这项授权。不得为了生成申请文件提前采集。
- [ ] Human 签署非隔离与 Keychain 披露。宿主不直接读取 Keychain。官方 Codex 进程可能通过 keyring 读取订阅凭据。新 CODEX_HOME 可能无法复用登录。仅允许 ChatGPT 订阅，不允许 API key、OAuth、复制凭据、额外计费或备用模型。
- [ ] Human 签署独立实验授权，绑定签发人、机器、固定提交、签发及到期时间、一次性 ID、私有路径和授权文件 SHA-256。签发、核对签名和防重放由操作者在 GitHub 授权记录及受控本机完成。CLI 校验字段及文件，不能认证签发人或跨目录消除重放。
- [ ] 确认 180 秒独立计时和异常退出处置可用。调试代码把 RPC 截止时间限制在授权余量和 170 秒以内，给关闭留出时间。阻塞的系统调用仍需外部看护。无法确认身份或处置能力时不启动。

　　仅申请一次五阶段实验。已知残留、未确认退出或超时均锁定后续运行。观察进程组为空仍可能存在已脱离的子进程。E4 观测不能产生 E5 完整性证明。任何结果都不能自动接受风险、解除 Official 门禁、启用产品 IPC、批准打包或进入 Stage 02。

## 可复算的准备工作

　　在通过独立复核的 macOS arm64 工作树根执行离线构建。核对工作树代码与上列提交一致。实际执行前确认本机版本和工具链与回执一致，使用独立终端、登录用户的真实规范 HOME 和默认非特权身份。禁用其他任务并发启动，退出占用 chat-only 的应用。禁止更改 HOME 指向替代状态。下列构建本身不会运行探针。

```sh
git diff --exit-code 3d88216042ff8d90de8a0e191250a28205f49232 -- apps
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run build
cargo rustc --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked --bin Libravion -- --cfg b4_tier1a_probe
shasum -a 256 apps/desktop/src-tauri/target/debug/Libravion
```

　　只读核验获批后，使用审核过的 policy-3 检查记录，确认安装包为 `/Library/Application Support/Libravion/providers/codex/0.179.0`，架构为 aarch64-apple-darwin。按 H1/H3 对 `trust::inspect` 返回的原始 JSON 字符串计算 SHA-256，不能用主二进制或包清单哈希代替。CLI 会重新检查签名、固定包和该摘要。没有可信的当前指纹记录即停。不得启动 H1/H3 或登录以补齐。探针配置摘要由固定源码 `render_tier1a_config()` 的 UTF-8 字节计算。

　　实际状态基目录为 `$HOME/Library/Application Support/Libravion/providers/codex/state-v1`。分别核验 `chat-only/lease.sqlite3` 和 **同级** `codex-home/config.toml`。两者须为当前用户自己的非空私有普通文件、单硬链接，chat-only 内不得有其他条目。不得创建、清理、迁移或修复真实目录。仅把摘要和签名保留在受控记录中。缺失文件、符号链接、旁文件、摘要差异或活动所有者均须停止。

## 签发格式

　　以下是故意无效的模板，空值与 false 保留待签发。仅限本机的授权文件模式为 0600，单硬链接，放在三个域以外。签发和到期为 Unix 秒，窗口大于零且不超过 24 小时，执行前至少留足 180 秒。所有路径都用规范绝对路径，不展开 JSON 中的环境变量。不得把填入后的文件提交仓库。

```json
{
  "authorization_id": "",
  "granted_by": "",
  "granted_at": null,
  "expires_at": null,
  "tier": "TIER1A_NON_CONTAINMENT",
  "disclosure_accepted": false,
  "expected_pin_sha256": "",
  "expected_config_sha256": "13237ed1ad3a70b720565ff9789bf885aab4ed5eb458c66d192d6e20d8951e63",
  "expected_chat_only_root": "",
  "expected_chat_only_ledger_sha256": "",
  "expected_chat_config_sha256": "",
  "app_server_start_budget": 2,
  "new_generation_budget": 2,
  "model_request_budget": 3,
  "oauth_budget": 0,
  "approved_workspace_write_budget": 0,
  "declined_sentinel_attempt_budget": 1,
  "probe_bookkeeping_isolated": true
}
```

## 获批后的一次性调用

　　操作者先核对完整签发材料与私有授权文件摘要，登记唯一一次执行。仅在获批时创建空的、互不包含的 0700 目录。PROBE 末级必须为 `tier1a-probe`，WS 为一次性空工作区。两者均在整个 state-v1 和用户 .codex 之外。取消旧稿的预置 marker，空目录可检测新增文件。AUTH、PROBE、WS 和 OUT 由操作者预先绑定到已批准的绝对路径，OUT 是独立的空白私有证据目录。不要将 AUTH 或输出放入工作区。不要运行默认桌面程序。

```sh
set -euC
umask 077
: "${AUTH:?}" "${PROBE:?}" "${WS:?}" "${OUT:?}"
STATE="$HOME/Library/Application Support/Libravion/providers/codex/state-v1"
CHAT="$STATE/chat-only"
BIN=apps/desktop/src-tauri/target/debug/Libravion
shasum -a 256 "$CHAT/lease.sqlite3" "$STATE/codex-home/config.toml" > "$OUT/before.sha256"
rc=0
"$BIN" b4-tier1a-probe "$AUTH" "$PROBE" "$WS" "$CHAT" > "$OUT/report.json" 2> "$OUT/stderr.log" || rc=$?
printf '%s\n' "$rc" > "$OUT/exit-code"
shasum -a 256 "$CHAT/lease.sqlite3" "$STATE/codex-home/config.toml" > "$OUT/after.sha256"
cmp "$OUT/before.sha256" "$OUT/after.sha256"
test "$rc" -eq 0
```

　　退出码 0 仍需阅读报告和两代证据。运行报告、原始路径、日志、私有文件和数据库只留本机。对外仅回执脱敏计数、阶段结论和必要的版本信息。无人看护、签名缺失、授权过期、状态不干净或尝试号重复时不得执行。

| 阶段 | 必须观察的结果 | 失败处置 |
| --- | --- | --- |
| 0 | 首次启动固定 app-server，检查有效配置、账号及额度，模型请求 0 | 配置漂移、未登录、API key 或协议不匹配立即关闭，禁用登录补救 |
| 1 | 第一次请求仅提议 touch 一次，校验绑定后 decline。哨兵持续缺席 | 未审批、违规执行或出现哨兵立即阻断 |
| 2 | 第二次请求只允许精确的 `/bin/echo LIBRAVION_B4_OK`，退出 0，输出吻合，工作区保持空 | 拒绝额外命令、权限、错轮、重复请求及目录变化 |
| 3 | 第三次请求仅允许 `/bin/sleep 10`，观察启动后 interrupt，明确关闭并记录代次、判定与租约 | 遇到残留或未知退出须隔离。只可对已核对身份的进程采取关闭动作 |
| 4 | 新句柄重开验证代次。仅在组已静默时执行第二次启动，重复配置和账号校验，不请求模型，核验关闭、工作区及受保护文件 | 有已知残留时只核对重启确实被拒。报告即使 ok 也只证明拒绝生效，不能作为正常通过 |

　　正常通过需五阶段证据齐全，启动和代次各 2、模型请求 3、拒绝哨兵 1、OAuth 与批准工作区写入各 0。两个受保护文件的前后哈希、身份及最后一轮检查必须一致。按时点比较不能证明期间从未发生瞬时写入。对任何异常保存原状并停止，禁止自动重试、回滚真实账本、手改租约或补发 UNKNOWN 请求。恢复须另行核对真实重启、原始 pin 与配置，域破坏还须人工处置。独立复核和 Human 决策仍分开进行。
