# D01 · 设计资产核验（Design Asset Verification）

> 任务：`LIBRAVION-ENG-E0-002` · Attempt 2 · 执行者：DeepSeek Harness（DSH）
> 状态：**DSH Attempt 2 重建稿**（MiniMax Attempt 1 对应文件未能在本机恢复，见 [接管回执](E0-002-DSH-TAKEOVER-RECEIPT.md)）
> 输入基线：`c204d52f457cfc73dd2395f5c820ae81cd96f84c`（`main`）
> 生成日期：2026-12-13
> DB-02：`execution=succeeded`（仅 R1 只读核验）· `review=pending` · `acceptance=pending`

## 1. 结论

设计输入 **可追溯、未损坏**，可作为 E1 工程实施的唯一设计事实源：

- 完整设计包 `libravion-desktop-complete-handoff-v0.2.zip` 的 SHA-256 与 [设计索引](../design/README.md) 声明的预期值**逐字节一致**。
- ZIP 内 `manifest.json` 声明的 **89 个文件**全部通过 SHA-256 与字节数核验（89/89），聚合解压字节数与清单一致，额外/缺失条目均为 0。
- 52 页 PDF、52 张 `1920×1080` 画板、6 层 Windows ICO、v0.2 Tokens（JSON/CSS）均实际可读且与元数据一致。
- 其余 5 个历史归档 ZIP 与散件 Tokens 的哈希与索引一致。

结论级别：**输入可追溯为 PASS**。视觉还原度与设计意图是否符合 Human 预期，仍需 Human 目视评审，不在本文件结论内。

## 2. 输入与固定哈希

权威索引：[docs/design/README.md](../design/README.md)；本地归档说明：[assets/README.md](../../assets/README.md)。

| 资产 | 本地路径 | 大小（bytes） | SHA-256 | 状态 |
| --- | --- | ---: | --- | --- |
| 完整设计候选 v0.2 | `assets/design/v0.2/libravion-desktop-complete-handoff-v0.2.zip` | 27,132,640 | `c243d0d5ab2335f5e765f2c7f9887f5b7da172f09bbad2e6ca1597cc377b2e5f` | 与预期一致 |
| 品牌母版 v1.0 | `assets/brand/libravion-brand-assets-v1.zip` | 133,917 | `5ae78526b21542e71b85675b668434e9eb8df7b0cb92edba6230a24963646f28` | 与索引一致 |
| Rev02 增量（含浅色补充） | `assets/design/v0.2/libravion-uiux-rev02-bundle-v0.2 (1).zip` | 9,774,739 | `a2ceaafb92708208a47471427652dd34f541646be3ebe3ab70876c13c0e8ffea` | 与索引一致 |
| Rev02 增量 | `assets/design/v0.2/libravion-uiux-rev02-bundle-v0.2.zip` | 7,287,387 | `b7d109faeba475edbbef7315c11fb1ff3ac1e01f35bb23145cdcc794052381a7` | 与索引一致 |
| v0.1 完整版 | `assets/design/v0.1/libravion-design-system-complete-v0.1.zip` | 16,430,084 | `2b449998d21c622668a42a3d8dfb1cc4260b74014646f350685abd3f1639814f` | 与索引一致 |
| v0.1 较早版 | `assets/design/v0.1/libravion-design-system-v0.1.zip` | 10,626,973 | `b48619b827b19c20797e75b30ba02d4dba256b48951437d42ba12fc9e794a1b7` | 与索引一致 |

> `assets/` 是按 [docs/design/README.md](../design/README.md) 与 `.git/info/exclude` 约定的**本地归档**，不入 Git；仓库只收录索引与校验值。这不是缺失，也不应被推送。

## 3. 核验方法与结果

### 3.1 ZIP 结构与 Manifest（89/89）

- ZIP 条目总数：**90**（89 个受校验文件 + `manifest.json` 自身）。
- `manifest.json` 元数据：`package=libravion-desktop-complete-handoff-v0.2.zip`、`version=0.2.0-complete`、`generated_date=2026-12-12`、`positioning=Cloud-first Multi-Agent Workflow Infrastructure`。
- 逐文件核验：**89/89** SHA-256 一致、**89/89** 字节数一致；聚合 `total_uncompressed_bytes_excluding_manifest=39,047,440`，实测一致。
- 条目集合比对：无未声明条目、无缺失条目。
- 逐成员流式读取：CRC/解压失败 **0**。
- 顶层目录：`brand/`、`deck/`、`prototypes/`、`screens/`、`specs/`、`tokens/`、`README.md`、`manifest.json`。

### 3.2 PDF、画板与原型

| 项 | 声明值 | 实测值 | 结果 |
| --- | ---: | ---: | --- |
| PDF 页数 | 52 | 52（PyMuPDF 打开实际页数） | PASS |
| PNG 画板数 | 52 | 52 | PASS |
| 画板尺寸 | 1920×1080 | 52/52 均为 1920×1080 | PASS |
| Windows ICO 层数 | 6 | 6（ICO 头计数） | PASS |
| HTML 原型字节数 | 未声明 | 793,172 | 存在且可读 |
| Unified Spec | 未声明 | 331 行 / 30,147 字符 / 28 个标题 | 存在 |

### 3.3 Design Tokens

| 文件 | 实测 | 结果 |
| --- | --- | --- |
| `tokens/libravion-design-tokens-v0.2.json` | 32,454 bytes；JSON 可解析；顶层键含 `$metadata`、`color`、`statusMapping`、`typography`、`spacing`、`radius`、`elevation`、`layout`、`component`、`motion`、`defaults` | PASS |
| `tokens/libravion-tokens-v0.2.css` | 6,844 bytes；存在且可读 | PASS |
| 散件 `assets/design/v0.2/libravion-design-tokens-v0.2.json` | 与 ZIP 内同名文件 **同字节**（SHA-256 `e517162d8be1281995b2bd91d26c47e8d52e5f51207235ded969d6205c026264`） | PASS |

Tokens 内置的关键约束（供 D03 消费）：

- `$metadata.invariants`：Logo 无渐变、无外发光、180° 对称、品牌色与功能色分离、`Agent Reported ≠ Accepted`、未知值不伪造。
- `statusMapping.task` 覆盖 **9 种任务状态**；`statusMapping.verification` 覆盖三阶验证 + `Unverified` + `Blocked/Mismatch`；`statusMapping.coordinator` 覆盖 6 种协调者态。
- `typography.scale` 12 级；`spacing.baseUnit=4px`；`radius` 8 档；`elevation` 深/浅各 6 级。

### 3.4 52 页/画板索引

页码映射以 Unified Spec §1.2 为准，按分册完整覆盖：

| 分组 | 页 | 内容 |
| --- | ---: | --- |
| Cover | 01 | Master Cover & Visual TOC |
| Part I · v0.2 Core | 02–15 | Revision 02 概览、Pages A–F、生命周期/角色/不变量 #12–17 |
| Part II · v0.2 Light | 16–19 | Pages B/C/D2/D3 浅色补齐 |
| Part III · v0.1 Dark | 20–34 | Control Center Pages 01–11 + Constellation 三视图 |
| Part IV · v0.1 Light & System | 35–52 | Pages 01–11 浅色、Flows 01–10、Foundations、22 组件、P0 Scope |

完整的逐页 PNG 路径见 ZIP `manifest.json` 或 [D02 §5 画板清单](D02-PAGE-INTERACTION-INVENTORY.md#5-画板清单52-页)。

### 3.5 规范与原型

- Unified Spec（`specs/libravion-desktop-unified-spec-v0.2.md`）是唯一权威总规范，含：版本优先级、52 页索引、双态壳层、Tokens、会话正交矩阵、Pages A–F/01–11、10 条治理流程、五实体、22 组件、17 条不变量、P0 范围、13 项自检清单、8 项待决项。
- HTML 原型（`prototypes/libravion-rev02-prototype.html`）为 **20 视图双态静态原型**；明确禁止将 Mock 代码直接作为生产架构。
- 归档规范（`specs/archive/`）与历史原型（`prototypes/archive/`）保留，不覆盖 v0.2。

## 4. 可追溯性结论

| 检查 | 结论 |
| --- | --- |
| 完整设计包可按索引定位 | PASS |
| 哈希与预期值一致 | PASS |
| Manifest 逐文件校验 | PASS（89/89） |
| 关键设计对象（PDF/画板/ICO/Tokens）可读 | PASS |
| 版本优先级可解释 | PASS（v0.2 覆盖 v0.1 冲突域，见 Spec 版本优先级表） |
| 视觉/审美符合 Human 预期 | **未验证**（需 Human 目视或独立设计评审） |
| 字体与第三方资产许可 | **未验证**（见 D07 阻碍登记） |
| 设计包真实性/来源签名 | **未验证**（仅依据 Human 本地归档与索引） |

## 5. 限制与未验证项

1. 本文件仅为**静态完整性核验**，不构成视觉走查、像素级比对或无障碍结论。
2. 未对 PDF 与 52 张 PNG 做逐页像素差分；两者一致性以设计包声明为准。
3. 未审计嵌入式字体授权、品牌图形商标权、第三方图标许可；进入分发阶段前须另行核查。
4. 未验证 ZIP 的数字签名或来源真实性；可信度来自 Human 本地归档与既有索引。
5. `assets/` 不入库，因此远端无法直接复核 ZIP 字节；复核需 Human 提供授权副本。本文件记录的是本地实测值。

## 6. 证据索引

| 证据 | 位置/方式 |
| --- | --- |
| 设计索引与预期哈希 | [docs/design/README.md](../design/README.md) |
| 本地归档说明 | [assets/README.md](../../assets/README.md) |
| 设计包 | `assets/design/v0.2/libravion-desktop-complete-handoff-v0.2.zip`（本地） |
| Manifest | ZIP 内 `manifest.json` |
| 规范 | ZIP 内 `specs/libravion-desktop-unified-spec-v0.2.md` |
| 复现方式 | `Get-FileHash -Algorithm SHA256 <zip>`；解压后用 `manifest.json` 逐项比对 SHA-256/大小；PDF 页数用任意 PDF 工具读取；PNG 尺寸用任意图像库读取 |

## 7. DB-02 记录

| 维度 | 状态 | 说明 |
| --- | --- | --- |
| execution | `succeeded` | 仅 R1 只读核验；未修改任何设计文件 |
| review | `pending` | 需独立复核本文件的核验方法与结论 |
| acceptance | `pending` | Human 最终验收 |
| 运行期 | 未涉及 | 零凭据接触、零网络写入、零仓库文件修改（本文件为 DSH Attempt 2 输出） |
