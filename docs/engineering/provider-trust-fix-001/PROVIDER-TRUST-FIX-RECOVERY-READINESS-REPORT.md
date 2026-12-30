# PROVIDER-TRUST-FIX-RECOVERY-READINESS-REPORT.md

**任务**：`LIBRAVION-ENG-MAC-001-PROVIDER-TRUST-FIX-001` · Phase E（真实恢复前准入准备）
**执行者**：MiniMax Code · M3.1 Flash
**性质**：**只读**准入准备；本阶段**未执行真实 Recovery**
**准入判定**：**`READY_FOR_RECOVERY_RETRY_REVIEW`**（真实恢复仍需战略层单独授权）

---

## 1. E1 — 固定恢复候选

| 项 | 值 |
|---|---|
| 已审查生产源码 Candidate（M4 定向复审对象） | `7893b2f23a03aafec8e89db88ec2fc51ab4a4399` |
| 最终 Fix Source Candidate | `a0bdb79a771eb634c2adaeb3240830a02150c86b` |
| 生产源码一致性 | `git diff 7893b2f a0bdb79 -- apps/desktop/src-tauri/src` → **仅 `native/chat/tests.rs`**；`trust.rs` / `recovery.rs` / `ledger.rs` / `provider_storage.rs` / `mod.rs` / `home.rs` / `h1_probe.rs` / `h2_auth_probe.rs` **逐字节一致** |
| 本轮变更性质 | **仅测试源码与文档**；生产源码、冻结契约 `RUNTIME-TRUST-IDENTITY-CONTRACT.md` v1.1、Ledger Schema、CLI、依赖 `Cargo.toml`/`Cargo.lock` **均未改动** |
| `tests.rs` 的构建影响 | `tests.rs` 位于 `#[cfg(test)] mod tests`（`mod.rs:22-23`），**不进入任何构建产物** ⇒ 已审 Candidate 的生产产物对最终候选仍然有效 |
| 原 Release 产物 | SHA-256 `5e7ce72cccb528e4db82902eb223709f371d84b105dee80112a42e29998197e4`，`Mach-O 64-bit executable arm64`；10 项诊断入口标记**全部 ABSENT**（本轮重新逐字节扫描） |
| 恢复执行所用构建 | debug recovery probe（`--cfg h1_handshake_probe`），exit 0；产物 SHA-256 `d0de4fe7473de7668a79338d611478af5e306d55a5f18e6feba63fbfe413a3da`，`Mach-O 64-bit executable arm64` |

---

## 2. E2 — 真实环境只读核验

只读方式：Ledger 以 `mode=ro&immutable=1` 打开（无锁、无日志、无写）；`config.toml` 仅哈希；不读取任何凭据内容；不触碰 Keychain。

| 核验项 | 期望 | 实测 | 判定 |
|---|---|---|---|
| 真实 Ledger 存在且摘要一致 | `<SHA256_REDACTED>` | `<SHA256_REDACTED>`（核验前后**一致**） | ✅ |
| SQLite 完整性 | `ok` | `ok`（`user_version=1`） | ✅ |
| generation | `1` | `1`（runtime 行数 1） | ✅ |
| 租约状态 | `QUARANTINED` | `QUARANTINED` | ✅ |
| 历史 UNKNOWN 状态保留 | 保留 | `descendants=UNKNOWN`、`reason=HELPER_SCOPE_UNCONFIRMED`、`root=WAIT:0`、`grp=EMPTY_OBSERVED`、`pipes=1` | ✅ |
| recovery 记录数 | `0` | `0` | ✅ |
| request 记录数 | `0` | `0` | ✅ |
| 历史 policy 2 Pin 未修改 | 与既有记录一致 | 摘要 `<SHA256_REDACTED>`、policy 2、9 键、51 行、槽 0 为设备号整数、approval == runtime pin | ✅ |
| 当前 boot ≠ 历史 boot | 不同 | `<BOOT_UUID_REDACTED>` ≠ `<BOOT_UUID_REDACTED>` | ✅ |
| scope 完整性 | 重算 == 存储 | 重算 `<SHA256_REDACTED>` == 存储 `<SHA256_REDACTED>` | ✅ |
| 锁定配置完整性 | 实际 == 渲染 | `<SHA256_REDACTED>` == `<SHA256_REDACTED>` | ✅ |
| 状态目录与文件权限 | 目录 `0700`、文件 `0600`、属主当前用户 | `state-v1` `0700`、`chat-only` `0700`、`codex-home` `0700`、`lease.sqlite3` `0600`、`config.toml` `0600`；`chat-only/` 仅含 `lease.sqlite3` | ✅ |
| 无活动 Provider 进程 | 0 | 官方安装路径进程数 **0** | ✅ |
| 无状态锁冲突 | 无打开句柄 | `lsof -D` 与 `lsof` 对状态目录 / Ledger **均无输出** | ✅ |
| 认证域资产仍存在 | 存在 | `config.toml` / `installation_id` / `auth.lock` / `auth.json.lock` / `sqlite/` / `log/` / `tmp/` 均在（**未读取内容**；`auth.json` 不在该目录，凭据在 Keychain，**未触碰**） | ✅ |

---

## 3. E3 — 当前运行时信任预检（只读）

| 核验项 | 实测 | 判定 |
|---|---|---|
| 官方安装路径规范化 | 规范绝对路径 | ✅ |
| `codex-package.json` 版本 | `0.179.0` == 固定版本 | ✅ |
| 主程序 SHA-256 | `dff4bebb…ab7bf` == 固定值 | ✅ |
| 包清单摘要 | `1ed1b865…4225` == 固定值 | ✅ |
| codesign（team + leaf） | team ✅、team+leaf ✅（生产同款要求串） | ✅ |
| 安装树规模 / 卷锚一致性 | 51 条目；卷锚全条目一致；dev 全条目一致 | ✅ |
| 当前 Pin（policy 3）复算 | 摘要 `<SHA256_REDACTED>`，槽 0 为规范卷 UUID 字符串；严格读取**无重复键**；严格结构校验**无问题** | ✅ |
| 历史 Pin（policy 2）严格校验 | 严格读取**无重复键**；严格结构校验**无问题** | ✅ |
| 复算自校验 | 以历史设备号回填同一清单 → 与存储 Pin **逐字节相等**（证明复算与生产清单遍历/序列化口径一致） | ✅ |
| legacy 兼容性严格判定 | **满足**：`LEGACY_DEVICE_RENUMBERING_COMPATIBILITY`，`stored_device=<ST_DEV_OLD>`，`volume_uuid=<VOLUME_UUID_REDACTED>`，`historical_volume_uuid_verified=false`，无任何差异项 | ✅ |
| 真实 Recovery 事务 | **未调用** | ✅ |
| 历史 Pin 是否被构造 / 修改 | **否**（原样读取并原样参与判定） | ✅ |

**预期恢复关系（已记录）**

```
LEGACY_DEVICE_RENUMBERING_COMPATIBILITY
historical_volume_uuid_verified=false
```

---

## 4. E4 — 恢复执行检查点

| 项 | 值 |
|---|---|
| 检查点文件 | `PROVIDER-RECOVERY-RETRY-CHECKPOINT.md`（**本地受限，不上传**） |
| 可执行文件绝对路径 | 见本地检查点（debug recovery probe） |
| 架构 / 二进制 SHA-256 | `Mach-O 64-bit executable arm64` / `d0de4fe7…a3da`（**摘要与构建路径绑定**：debug 产物内嵌 DWARF 路径，换目录重建摘要不同；已从最终候选在独立目录全新重建验证 exit 0 ⇒ 最终候选在启用恢复诊断入口的配置下编译通过） |
| 对应源码 Candidate | `7893b2f…02b`（生产源码逐字节一致） |
| 完整恢复命令与参数 | **仅存于本地受限检查点**；本报告只给出参数形状（`--recover --base <BASE> --expected-generation 1 --expected-scope-sha256 <SCOPE_SHA256> --expected-ledger-sha256 <LEDGER_SHA256> --out <ABS_OUT>`） |
| 预期 Ledger SHA / generation / scope SHA | 见本地检查点（真实值已脱敏） |
| 预期输出路径 | 见本地检查点（必须**不存在**，CLI 以 `create_new` + `0600` 创建） |
| 当前 boot / 历史 boot | 当前 `<BOOT_UUID_REDACTED>` ≠ 历史 `<BOOT_UUID_REDACTED>` |
| 执行前必须再次核验的条件 | 12 项（账本摘要、完整性、世代、租约、recovery/request 计数、历史 Pin、scope 与锁定配置、boot 差异、锁与进程、官方安装摘要与 codesign、二进制身份、输出路径、权限）——见本地检查点 §4 |
| 恢复成功后的预期状态 | `lease` → `RECOVERED_BY_VERIFIED_REBOOT`；`recovery` 表新增 1 行；`reason`/`root`/`grp`/`descendants`/`pipes` 与 `request`/`approval` **不变**；输出 `RECOVERY_PROBE_DONE outcome=recovered …`；账本文件摘要**预期变化** |
| 失败分类及停止条件 | 15 类失败文案与对应处置（信任门禁 / 目标漂移 / 认证域漂移 / 安装树变化 / 幂等冲突 / 锁占用 …）——一律 fail-closed，不重试、不改参数、不跳过门禁、不手工构造 Pin |
| 无需再次重启 | ✅ 当前启动代次已与历史代次不同 |
| 无需重新认证 / 重建认证域 | ✅ 认证域资产齐备且 `config.toml` 与锁定渲染一致 |

---

## 5. 准入判定

| 维度 | 结论 |
|---|---|
| 生产源码与已复审 Candidate 一致 | ✅ |
| 真实环境只读核验 | ✅ 全部通过，账本摘要前后**一致** |
| 当前运行时信任预检 | ✅ 严格 legacy 兼容性成立 |
| 恢复执行检查点 | ✅ 已就绪（命令**未执行**） |
| **最终状态** | **`READY_FOR_RECOVERY_RETRY_REVIEW`** |

**真实 Recovery 未执行，必须等待战略层单独授权。**

---

## 6. 剩余风险

| ID | 事项 | 状态 |
|---|---|---|
| R2 | 卷 UUID 锚跨**真实重启**稳定性 | **仍未实测**；本轮 legacy 恢复不依赖 R2，失败模式 fail-closed |
| — | 真实 Recovery | 未执行；本轮全部恢复结论为只读准入结论 |
| — | 设备号变化的拒绝路径 | 合成注入（单卷沙箱无法真实构造），已标注 |
| — | 整树 `manifest()` 中途变化断言（O-1）、R7-1 字面断言强化 | 按指令记录为后续验证项，本轮不实施 |
| — | Phase C 首轮编译错误日志 | 缺失且未补造（D4-3） |

---

## 7. 权限边界遵守声明

本阶段**未**修改任何生产源码、真实 Ledger、认证域或 Keychain；**未**执行真实 Recovery、Codex Provider、OAuth、重新认证、模型请求或系统重启；
**未**启动 H3 / R2 / H4 / Wave 2 / Track B；**未** force push、创建 PR、merge、tag、release 或修改 `main`。
