# PROVIDER-TRUST-FIX-MODEL-HANDOFF.md

**版本**：v1.1（Phase A.1 补充；取代 v1.0 中关于 `device` 审计块的全部描述）
**任务**：`PROVIDER-TRUST-FIX-001`（Phase B 实施交接）
**交接方**：MiniMax Code · M4
**接收方**：M3.1 Flash（确定性实现）
**固定基线**：`7f6535831a610735833023c5a978149e1082c14f`
**分支**：`minimax/macos-provider-trust-fix-001`（已检出，clean；不得改基线、不得 rebase/force）
**权威文档**：`RUNTIME-TRUST-IDENTITY-CONTRACT.md` v1.1（契约）、`PROVIDER-TRUST-FIX-IMPLEMENTATION-PLAN.md` v1.1（计划）

> 目标：让你**不需要重新做架构研究**、**不需要也不允许自行改变安全契约**，就能按步骤完成实现并产出可验收证据。

---

## 1. 一句话任务

让**持久化决策 Pin 本身跨重启稳定**：pin 字符串里**不出现任何设备号数据**，identity 槽 0 由 `st_dev` 改为**卷 UUID 锚**；`st_dev` 保留为**瞬时审计对象**（`DeviceAudit`）与**全部即时 TOCTOU 比较**；新增纯字符串 fail-closed 的 `compare_pins`，使正式 Recovery 能在**仅设备号不同、其余逐位相同**时接受历史 policy-2 pin（`LEGACY_DEVICE_RENUMBERING_COMPATIBILITY`）。**不得**放宽任何既有精确等值门禁。

---

## 2. 已完成背景（不要重复研究）

- 根因（已独立复核）：macOS 重启后 APFS 数据卷 `st_dev` `<ST_DEV_OLD>` → `<ST_DEV_NEW>`（51/51 条目一致），其余 identity 槽与 42 个摘要**逐位未变**。
- **决策 pin 跨重启稳定的实测依据**：T1 证据中「去掉槽 0」与「槽 0 换卷 UUID 锚」两种投影，存储侧与当前侧**摘要完全相等**（`<PROJECTION_SHA_PREFIX_REDACTED>…2915` / `<PROJECTION_SHA_PREFIX_REDACTED>…a256`）。因此只依赖这些字段 + 稳定锚的 pin 形状跨该次重启逐字节稳定。
- 真实 Ledger（只读，**不要再去读写它**）：`runtime=1, approval=1, request=0, recovery=0`；generation 1 `QUARANTINED`；ledger SHA-256 `<LEDGER_SHA_PREFIX_REDACTED>1efc81598191df77b5f3a749546e2007c37e9d0cbdbe94e672914fec`。
- 卷 UUID 锚可行且已实测：`fgetattrlist(fd, attrlist{bitmapcount=5, volattr=0x00040000}, buf, 64, 0)` → `rc=0`、长度字段 `20`、UUID `<VOLUME_UUID_REDACTED>`，与 `diskutil` 一致。
- **Phase A v1.0 的缺陷已被战略层指出并在本版修正**：把 `device` 审计块放进持久化 pin 会让 pin 跨重启仍变化，既破坏 `begin/approve/recheck` 精确等值，也与「v3 仅 Identical」自相矛盾。**不要复现这个错误。**

---

## 3. 固定事实表（照抄）

| 项 | 值 |
|---|---|
| 工作树 | `<HOME>/Desktop/Libravion/macos-development/PROVIDER-H1-src` |
| HEAD / 分支 | `7f6535831a610735833023c5a978149e1082c14f` / `minimax/macos-provider-trust-fix-001` |
| 源码根 | `apps/desktop/src-tauri/src/native/chat/` |
| 现有 identity 槽 | `[dev, ino, size, ctime, ctime_nsec, mtime, mtime_nsec, uid, gid, mode, nlink]`（`trust.rs:88`） |
| 行形状 | 目录 `[path, identity]`；文件 `[path, identity, sha256hex]`；**row[2] 必须是摘要** |
| **pin 键集（v2 与 v3 相同，9 键）** | `archiveSha256, arch, files, path, policy, provider, root, source, version` |
| v3 差异 | 仅 `policy` = 3，且 identity 槽 0 = 规范大写卷 UUID 字符串 |
| **pin 中禁止出现** | `device` 键、任何等于 `st_dev` 的整数、任何契约外键 |
| `inspect` 目标签名 | `Result<(PathBuf, String /*pin*/, DeviceAudit)>` |
| `DeviceAudit` | `{ st_dev: u64, uniform: bool, entries: usize, volume_uuid: String }`（**非决策**） |
| 恢复门禁 | `recovery.rs:187`；位置：scope 之后、QUARANTINED 分支（:192）与 `reconcile`（:203）之前 |
| 既有错误文案（必须保持） | `目标 ledger 运行时身份不匹配` |
| `reconcile` SQL（不改） | `WHERE lease='QUARANTINED' AND pin=? AND scope=? AND pin=(SELECT pin FROM approval WHERE id=1)`（`ledger.rs:129`） |
| `begin` SQL（不改） | `SELECT 1 FROM approval WHERE pin=?`（`ledger.rs:87`） |
| `inspect` 调用点（只改解构） | `mod.rs:357`、`h1_probe.rs:127`（`|(_, p)|`→`|(_, p, _)|`）、`h1_probe.rs:146`、`h2_auth_probe.rs:356`、`recovery.rs:132`、`tests.rs:1327` |
| SDK 常量 | `ATTR_VOL_UUID = 0x00040000`；`ATTR_BIT_MAP_COUNT = 5`；`struct attrlist{bitmapcount:u16,reserved:u16,commonattr:u32,volattr:u32,dirattr:u32,fileattr:u32,forkattr:u32}`；`fgetattrlist` 声明于 `unistd.h` |
| 返回缓冲 | 前 4 字节为返回长度（小端），随后 16 字节 UUID；成功时长度字段 `== 20` |
| serde_json | 1.0.157，默认 BTreeMap → 键字典序；**禁止**启用 `preserve_order` |
| 测试基线 | `376 passed / 0 failed / 3 ignored` |
| 工具链 | macOS 27.3.1 arm64；`rustc/cargo 1.100.1` |

---

## 4. 你要做的（按顺序）

1. **S0** 只读复核：HEAD/分支/clean；无 DSH、无 Libravion 进程。不满足 → 停止上报。
2. **S1** 先写失败测试：计划 §4 全量，**必须包含 R7-1…R7-7**。确认在基线上按预期失败。
3. **S2** `trust.rs`：`AttrList` + `fgetattrlist` + `volume_anchor`（fail-closed）；`meta()` 拆成 `raw_meta()`（不变，含 dev/ino，用于 `checked()` 与 TOCTOU）与 `identity(m, anchor)`；`manifest()` 增加 dev/锚一致性校验并收集 `DeviceAudit`；`inspect` 改三元返回、`policy=3`、**pin 中不写任何设备数据**；同步更新 6 个调用点的解构。官方包校验一行不动。
4. **S3** `compare_pins`：纯字符串、零 IO、fail-closed。v3→v3 **只有 `Identical`**；只有 (stored policy 2, current policy 3) 可返回 `LegacyDeviceRenumbered{stored_dev, volume_uuid}`；两侧键集必须恰为 9 键且**不得含 `device`**。
5. **S4** `recovery.rs`：门禁两步化（(a) `approval_pin == state_before.pin` 精确；(b) `compare_pins`）；所有 `Err` 统一映射既有文案；`reconcile` **传 `&approval_pin`**；outcome 增加 `stored_pin_sha256`、`pin_match`、`stored_device`、`current_device`、`current_volume_uuid`、`device_uniform`、`device_entries`、`historical_volume_uuid_verified`（**legacy 必须 false**）。不得新增 CLI 参数、不得接受调用方 pin/boot。
6. **S5** 全量回归：`failed==0`、`passed == 376 + 新增数`。
7. **S6** Release 三项：默认 Release exit 0；诊断标记全部 ABSENT；`release + h1_handshake_probe` 必须 exit 101 命中既有 `compile_error!`。
8. **S7** 证据：`logs/`（失败测试、回归、Release、扫描、diff 摘要）、`SHA256SUMS-ALL.txt`、实现收据（写明 `--out` 新字段、`pinSummary` 键不变、未执行真实 Provider 操作、未推送）。
9. **S8** 本地提交（允许）；**禁止** push / merge / publish。

---

## 5. 必须由 M4 处理、你**不得自行决定**的高风险项

1. **持久化 pin 的边界**：哪些数据可以进入 pin 字符串（契约 §3.1）。**任何把设备数据写回 pin 的改动都属越权**。
2. **审计数据的位置**（契约 §3.2）：只能进瞬时对象与诊断输出。
3. **legacy 语义与限定条件**（契约 §4.1/§4.2 C1–C7、§4.3 L1–L10）：不得放宽、不得新增容忍项、不得扩展到准入。
4. **门禁位置与错误文案**。
5. **`reconcile` 传参语义**（传存储 pin）。若认为必须改 `ledger.rs` → 停止上报。
6. **任何会放宽既有精确等值门禁的改动**（`begin`/`approve`/`recheck`/`recheck_runtime`/`product` 指纹/`reconcile` SQL）。
7. **契约 §9 R2 的「去槽 0」变体**（若战略层否决卷锚残留风险）：**不得自行启用**。
8. **是否进入第二轮修复**：你只能做第 1 轮。

---

## 6. 禁止事项（违反即回滚）

- **不得**在 pin 中出现 `st_dev`、`device` 键或任何契约外键。
- **不得**删除 `st_dev` 本身：必须保留在 `DeviceAudit`、诊断输出与全部即时 TOCTOU 中。
- **不得**绕过/弱化 pin mismatch 门禁；**不得**放宽任何精确等值门禁。
- **不得**修改 Ledger schema；不得改写/迁移历史 pin；不得在 state 目录新增文件。
- **不得**新增 CLI 参数；不得接受调用方 pin/boot/dev/UUID。
- **不得**执行 `--recover`/`--h2-auth`/`--codex-state`、启动 Codex、OAuth、重启、重新认证。
- **不得**读取/复制/迁移/删除真实 Ledger、Keychain、`auth.json`（测试只用 Sandbox/fixture）。
- **不得**把 legacy 用于准入或新 generation 审批；**不得**宣称历史卷 UUID 已验证。
- **不得**引入宽松匹配；不得在默认 Release 引入诊断入口/标记字符串。
- **不得** push / merge / publish；不得改基线；不得 rebase/force。

---

## 7. 陷阱清单

1. **pin 里绝不能有设备数据**（这是 v1.0 的错误）：包括 `device` 键、`stDev` 字段、任何等于 `st_dev` 的整数。用 R7-1 守住。
2. **row[2] 必须是文件摘要**；不得在 row[1] 之前插入元素（`canonical_package_digest` 与官方主程序校验依赖 row[0]/row[2]）。
3. **TOCTOU 必须继续用 `raw_meta`（含 dev + ino）**：`checked()` 内部比较与 `manifest` 的「检查期间文件变化」判定不得改用 `identity`（R7-4 守住）。
4. **锚必须取自已校验 fd**（`fgetattrlist`），不要用路径版 `getattrlist`。
5. **锚失败必须 fail-closed**：`rc != 0` / 长度字段 ≠ 20 / 全零 UUID → `Err("无法确认卷标识")`；不得回退到 dev、不得空锚。
6. **v3 只有精确等值**：任何 v3→v3 差异（**包括卷锚**）都必须拒绝（R7-2/R7-3）。
7. **legacy 只在 (stored=2, current=3)**：v2/v2、v3/v3 差异、其它 policy 一律拒绝；两侧键集必须恰为 9 键且不得含 `device`（L9）。
8. **审计不参与判定**：`DeviceAudit` 任何字段被改都不得影响 `compare_pins`、`begin`、pin 字符串（R7-6）。
9. **准入在重启后必须仍可用**：approval 存 v3 pin 时，设备号重新枚举后 `Ledger::begin` 必须成功（R7-7）。若失败，说明 pin 仍含设备数据。
10. **`reconcile` 传存储 pin**；传新计算的 pin 会让 SQL 精确等值失败。
11. **错误文案唯一**：所有 pin 拒绝统一返回 `目标 ledger 运行时身份不匹配`；细分原因只用于单测断言。
12. **失败零副作用**：拒绝时 ledger 快照完全不变、无 `--out`。
13. **`historical_volume_uuid_verified`**：v3 `Identical` 为 `true`；legacy **必须为 `false`**（C7 的机器可读固化）。
14. **历史 pin 保持原值**：恢复事务不得改写 `approval.pin`/`runtime.pin`；事务后断言必须仍成立。
15. **`pinSummary` 键不能少**：`policy/provider/arch/source/version/files` 必须仍在（键集未变 → 探针无需改）。
16. **指纹会变一次**：`product.rs:176` 指纹是 pin 串 SHA-256，v3 后必然变化——预期，不要试图保持旧指纹。
17. **测试不得碰真实资产**：legacy v2 pin 用 test-only helper 从 v3 pin 构造（`policy`→2、槽 0→合成整数 dev）；不得读真实 Ledger / 真实安装目录 / Keychain。
18. **拒绝矩阵逐槽覆盖**：ino、size、ctime、ctime_nsec、mtime、mtime_nsec、uid、gid、mode、nlink 各一个断言；纳秒不得忽略。
19. **Release 标记扫描**：新增代码不得把 `--recover`、`RECOVERY_PROBE_DONE`、`CODEX_STATE_READY`、`provider-state-v1`、H1/H2 入口字符串带进默认 Release。

---

## 8. 交付物与证据要求

- 源码 diff（仅计划 §2 列出的文件与函数）。
- `logs/`：S1 失败测试、S5 全量回归、S6 Release 构建 / 标记扫描 / `release+probe` 门禁、diff 摘要。
- `SHA256SUMS-ALL.txt`（覆盖全部证据与文档）。
- 实现收据，状态只能是 `READY_FOR_RECOVERY_RETRY_REVIEW` 或 `BLOCKED_WITH_EVIDENCE`，且必须写明：`--out` 新增字段及含义；`pinSummary` 键不变；pin 中无设备数据；审计数据仅在诊断输出；未执行真实 Recovery/Codex/OAuth/重启/重新认证；未推送/合并/发布；Ledger schema 与历史 pin 未被改写；R7-1…R7-7 全部通过。
- 本地提交（信息含 `PROVIDER-TRUST-FIX-001`）。

---

## 9. 停止条件与上报模板

立即停止并上报（不要继续改）：S0 不满足；需要改动「不修改」文件；需要放宽契约任何条款（L1–L10、C1–C7、I1–I9、禁止事项）；第 1 轮后仍有失败且需要第 2 轮；出现「只有改 schema / 加参数 / 放宽精确等值 / 把 legacy 用于准入 / 启用去槽 0 变体才能通过」的迹象。

```text
状态：BLOCKED_WITH_EVIDENCE
基线：7f6535831a610735833023c5a978149e1082c14f（未改）
分支：minimax/macos-provider-trust-fix-001（未推送/未合并/未发布）
阻塞点：<文件:行 + 契约条款编号>
已尝试：<步骤编号 + 结果>
证据：<日志路径 + SHA-256>
未执行：Recovery / Codex / OAuth / 重启 / 重新认证 / push
需要战略层决定：<一句话>
```

---

## 10. 自检清单（提交前逐项打勾）

- [ ] pin 中**无** `st_dev` / `device` 键 / 契约外键；键集恰为 9 键；`policy==3`；槽 0 = 卷 UUID 锚
- [ ] `DeviceAudit` 仅出现在瞬时对象与诊断输出；未进 pin / Ledger / state 目录
- [ ] TOCTOU 仍用含 dev + ino 的 `raw_meta`（R7-4）
- [ ] v3→v3 仅 `Identical`；卷锚变化与其它字段变化全部拒绝（R7-2/R7-3）
- [ ] 合法 v3 重启恢复不依赖 legacy（R7-5）；重启后 `begin` 仍成功（R7-7）
- [ ] legacy 仅 (2→3)、仅正式 Recovery、满足 C1–C7；历史 pin 原值；`historical_volume_uuid_verified=false`
- [ ] 既有精确等值门禁与 SQL 守卫零放宽；`ledger.rs` / schema / 历史 pin diff 为空
- [ ] 门禁位置与错误文案不变；失败零副作用
- [ ] 无新增 CLI 参数；无调用方 pin/boot
- [ ] 官方包校验未放宽
- [ ] 全量回归 `failed==0`；Release 三项门禁全绿
- [ ] 证据齐全 + `SHA256SUMS-ALL.txt`；未推送/合并/发布
