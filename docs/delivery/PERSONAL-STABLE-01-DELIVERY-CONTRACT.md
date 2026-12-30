# Personal Stable 01 · Stage 01 完整收尾与个人使用验收契约

状态：**`ACTIVE_CLOSURE_CONTRACT`**（`AUTH-B3` **REJECTED**；`AUTH-B4-T1A` **`HOLD`**；未合并 `main`/`integration`，未发布）

依据：`LIBRAVION-STRATEGIC-DECISION-011`、前序集成矩阵 [STAGE01-INTEGRATION-PREP-002.md](STAGE01-INTEGRATION-PREP-002.md)、Grok Build 组件独立验收回执 [#36 8088224716](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8088224716)（证据 `qa/grok-build-s01-independent-qa` @ `b50f8d11626f9c94e2b1b1e18a035ed6c2dde0cf`）。

---

## 1. 里程碑定位与红线

- **`Personal Stable 01`** 是 Stage 01 的**交付与 Human 个人真实使用验收检查点**。
- **不替代**原 Stable Transition Plan v0.2（PR `#40` / `3741ee8cccd3ef680b5fca32dd9b692409d94b54`），**不宣称** Stage 02 或 Stage 05 已完成。
- **严禁仅凭离线测试通过宣称个人工作台已经可用**；任何真实使用宣称必须对应下方第 3 节的原生运行与 Human 验收记录。
- Stage 02 并行开发成果（MiniMax `WP-S02-022-TREE`、DSH `WP-S02-027-LIFECYCLE`、`kody1126` `#39`/PR `#41` 及任务书 K-1..K-3）**不得提前合入** `Personal Stable 01` 候选。

---

## 2. Stage 01 收尾六步顺序与实时门禁状态

| 步骤 | 内容 | 当前状态 | 阻塞 / 放行条件 |
| --- | --- | --- | --- |
| **1** | **`46cf43be` Host / Watchdog 定向独立验收**（`ab0fe487..46cf43be` 6 项增量检查，详见 [#32 8087562411](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8087562411) §3） | **`PASS`（[#32 8088597231](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8088597231) · 证据 `bf6b8fd2`）** | 已放行 `WP-S01-INT-01`；未授权 `AUTH-B4-T1A`、实时准入或发布 |
| **2** | **DSH Mac `616940e1` `CONDITIONAL_PASS` 关闭条件**（见 §2.1） | **已明确 C1 / C2 / C3** | C1 在 `Personal Stable 01` 原生验收前关闭；C2 保留至 Windows 发布前；C3 全程强制 |
| **3** | **`WP-S01-INT-01` 统一离线集成与非实时接线** | **待步骤 1 `PASS` 后立即启动** | 复用 [STAGE01-INTEGRATION-PREP-002.md](STAGE01-INTEGRATION-PREP-002.md) 4 步顺序：先 `cherry-pick 372cdd82`（已 `PASS`），再 `cherry-pick 616940e1`（`CONDITIONAL_PASS`），再合入 `ab0fe487` + `46cf43be`（外科合并 `main.rs`、`native.rs`），完成 UI↔Host `record_disclosure(pin_sha256, accepted_by, summary_sha256)` 映射与组合回归（保持 `DisabledPendingAuthB4`） |
| **4** | **`AUTH-B4-T1A` 最终 Human 审批** | **`HOLD`（材料就绪）** | 审批包：`46cf43be:PROVIDER-R2-AUTH-B4-SINGLE-AUTHORIZATION-PACKET.md`（`1cc66112...3732`）；签署入口：[#32 8087562411](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8087562411) §4（固定 `ab0fe487` 探针 `3905148f...6a38` + `46cf43be` 看护脚本 `dfa05001...3ab1`） |
| **5** | **`WP-S01-LIVE-01` 准入切换与打包债收口** | **BLOCKED（等步骤 3/4 + 实测 `PASS` + Human 批准）** | `AUTH-B4-T1A` 实测 `PASS` 并经 Grok 核对、Human 单独批准解除 `DisabledPendingAuthB4`、收口打包前技术债（工具链/缓存固定、`$HOME` 路径重映射与扫描、`rust-objcopy` strip 失败阻断、异目录重建比对） |
| **6** | **macOS ARM64 `Personal Stable 01` 交付与验收** | **BLOCKED（等步骤 5）** | 提供可安装、可启动、可真实使用的固定候选并完成第 3 节全部交付模板与 Human 使用验收 |

### 2.1 DSH `WP-S01-MAC-01`（`616940e1`）`CONDITIONAL_PASS` 关闭条件

| 编号 | 独立验收条件（来源 `#36 8088224716`） | 归属阶段 | 关闭标准 |
| --- | --- | --- | --- |
| **C1** | 真实 macOS 交互式 `NSOpenPanel` 打开 / 取消测试 | **`Personal Stable 01` 必闭项** | 原生窗口下验证主线程调用、选定目录后正确绑定 `volume_uuid + inode`、点击取消返回 `Ok(None)` 且**原绑定记录零变化** |
| **C2** | Windows 原生测试套件回归（`x86_64-pc-windows-msvc`） | **跨平台 Windows 准入门禁** | macOS `Personal Stable 01` 中显式标注为 `not measured`；任何 Windows 发布前必须在原生 Windows 环境重跑并通过 |
| **C3** | 保持工程准入门控关闭 | **全程硬不变量** | `engineering::admit()` 维持仅 Windows + Medium；`harness::admit_live` 维持仅 `ChatOnly`；`reserve()` 中的 macOS `verify_directory` 不得宣称为已开放 Mac 实时工程准入 |

### 2.2 MiniMax `WP-S01-UI-01`（`372cdd82`）接线前置（来源 `#36 8088224716`）

- 独立组件已获 Grok `PASS`（`typecheck` 0、专项 18/18、`npm test` 296/296、`build` 1744 模块）。
- `WP-S01-INT-01` 接线时必须完成：将 `Tier1aDisclosureModal` / `Tier1aStatusBanner` 接入真实 `Tier1aHostSnapshot`；将 UI 接受载荷 `{disclosureVersion, acceptedBy, acceptedAt}` 映射至宿主 `record_disclosure(pin_sha256, accepted_by, summary_sha256)`（`pin_sha256` 与 `summary_sha256` 由宿主提供，禁止前端伪造）；保持 `DisabledPendingAuthB4` 门控关闭。

---

## 3. `Personal Stable 01` 强制交付与验收模板（步骤 6 必填）

### 3.1 固定候选 SHA 与安装产物

- 集成候选分支 / HEAD SHA：`________________`
- macOS ARM64 安装包路径 / 格式 / 字节数：`________________`
- 安装包 SHA-256 / 签名与公证状态：`________________`
- 工具链与构建环境记录（`rustc`/`cargo`/`node`/`npm`/OS/strip 状态/异目录比对结果）：`________________`
- 路径泄露扫描与 G-2 52 禁用标记结果：`________________`

### 3.2 实际可用功能清单（须附实测证据，严禁填写入未实测项）

- [ ] 应用冷启动、单实例约束与 `MAC-WK-001` 导航白名单拦截
- [ ] macOS 原生 `NSOpenPanel` 文件夹选择、取消保持原绑定与 `ATTR_VOL_UUID + inode` 持久校验（DSH C1）
- [ ] Tier 1A 非隔离披露弹窗、版本/指纹漂移重弹与诚实状态横幅（UI↔Host 真实快照）
- [ ] 经 `AUTH-B4-T1A` 验证后的最小受控工程闭环（审批/拒绝/诚实 Stop/重启恢复）
- [ ] 其他已实测能力：`________________`

### 3.3 尚未实现或尚未验证的功能清单（必须诚实披露）

- Windows 原生测试回归（DSH C2）：`not measured`（macOS 交付包不覆盖 Windows）
- 跨卷绑定/校验与 picker 返回至 bind 期间保持目录 fd：`not measured`
- 真实多 Agent 扩展与 Stage 02 Daily Workbench（02.1–02.9）：**不属于** `Personal Stable 01`
- Tier 1B / MicroVM（Tier 2）强隔离：`not measured`（Tier 1A 为非隔离披露模式）
- `Profile::Official::helpers_cleared()`：保持 `false`
- 其他未测项：`________________`

### 3.4 原生运行与安全验证证据矩阵

| 验证项 | 结果 / 固定证据链接 |
| --- | --- |
| `WP-S01-INT-01` 组合回归（前端/Rust/G-1..G-4） | `待执行` |
| `AUTH-B4-T1A` 真实受控实验（含 `b4-watchdog.py` & `before/after.sha256`） | `HOLD（未授权、未执行）` |
| DSH C1 原生 `NSOpenPanel` 打开/取消主线程实测 | `待执行` |
| WKWebView 原生启动、深浅主题与窄窗检查 | `待执行` |
| Release 52 禁用标记扫描 + strip 阻断校验 + `$HOME` 重映射扫描 | `待执行` |

### 3.5 安装、更新与回退方式

- **安装前备份**：仅备份本地应用数据目录中的数据库与配置副本（严禁提交仓库或覆盖 `state-v1/chat-only/`）。
- **安装与启动**：卸载/替换旧预览包后安装已校验 SHA-256 的 macOS ARM64 `Personal Stable 01` 产物，首次启动核对披露弹窗与准入状态。
- **更新策略**：未经签名验证与单独发布批准前，不开启自动覆盖更新。
- **回退方式**：退出应用 → 保留当前隔离账本现场用于排障 → 切回上一已验证安装包或冻结构建；若发生 `HOST_LOST` / `KnownResidualDetected`，严禁手改真实账本，必须执行真实 macOS 重启使 `kern.bootsessionuuid` 变化后按恢复流程核验。

### 3.6 Human 个人使用验收清单

- [ ] 本人已在目标 MacBook 上实际安装并冷启动 `Personal Stable 01` 候选
- [ ] 已验证项目目录绑定、取消不覆盖原绑定及重启后身份保持
- [ ] 已审阅并确认 Tier 1A 非隔离与 Keychain 披露文案清晰诚实（无虚假隔离宣称）
- [ ] 已亲自完成至少一轮真实允许/拒绝/停止/重开场景体验并确认符合预期
- [ ] 已审阅 §3.3 尚未实现/尚未验证清单与剩余风险，接受 `Personal Stable 01` 作为阶段性个人使用检查点（不代表 Stage 02/05 完成）
- 签署：`DECISION: [ACCEPT / HOLD / REJECT]` · 日期：`________` · 备注：`________________`
