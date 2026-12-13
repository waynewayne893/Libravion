# ORCA-LICENSE-DEPENDENCY-REVIEW · 许可证与依赖合规审查

> LIBRAVION-REUSE-001 · R06 配套 · 阶段 RESEARCH ONLY
> 固定源码：`stablyai/orca@793dd75aa78902f328be633ec0dff17550b74cb3`（tag `v1.4.308`）
> 配套：[复用矩阵](ORCA-REUSE-MATRIX.md) · [架构地图](ORCA-ARCHITECTURE-MAP.md)

## 0. 本文件的目的与边界

任务书第 9 节明确要求：**「不得因主仓库采用宽松许可证，就推断全部第三方依赖均可直接复用。」**

因此本文件分三层审查：

1. **主仓库许可证**（Orca 自身代码）。
2. **直接依赖的许可证**（`package.json` 的 13 个运行时依赖 + 137 个 devDependencies + Rust 原生依赖）。
3. **内嵌/再分发资产的许可证**（`resources/licenses/`、字体、生成的协议文件）。

**本轮未做**：未执行 `pnpm install`，未逐个下载依赖包核对 LICENSE 文本（那需要安装依赖，超出本轮「不得安装或更新运行依赖」的授权）。因此第 2 层的多数条目标注为 **E0（许可证类型依据公开的包生态常识，未经本轮实证）**，并明确列出需要 Human 或后续授权任务复核的项。

## 1. 主仓库许可证

`LICENSE`（21 行）：

```
MIT License

Copyright (c) 2026 Lovecast Inc.
...
```

| 项 | 结论 | 证据 |
| --- | --- | --- |
| 许可证类型 | **MIT** | `LICENSE` 第 1 行 |
| 版权人 | **Lovecast Inc.** | 第 3 行 |
| 义务 | 保留版权声明与许可声明；**无 copyleft、无专利条款、无署名要求**（除保留声明外） | MIT 标准文本 |
| 与 GitHub 元数据一致性 | 一致：README 徽章 `license-MIT`，仓库 description 与 `orca.dev` 主页 | `README.md` |

**注意**：GitHub API 的 `license` 字段对本仓库返回 `null`，但仓库内 `LICENSE` 文件明确是 MIT。**以仓库内文件为准**（这也是任务书要求「核验 Orca 仓库身份、实际许可证」的原因 —— 不能只看 API 字段）。

### 1.1 MIT 对 Libravion 的含义

- Libravion 可以复制、修改、再分发 Orca 的代码，**包括闭源分发**，只需保留 MIT 声明。
- **不得**暗示 Orca/Lovecast 为 Libravion 背书。
- **不得**使用 Orca 的商标（名称、图标、品牌）。仓库里的 `resources/build/icon.png`、`resources/native-chat-visuals/`、主题资源等**属品牌资产，不属 MIT 授权范围的使用意图**，且任务书第 13 节明确禁止「修改现有品牌与 UI/UX 资产」。

## 2. 直接依赖（TypeScript / npm）

### 2.1 运行时依赖（`dependencies`，13 项）

| 包 | 版本 | 许可证 | 本轮证据等级 | 与 Libravion 相关性 |
| --- | --- | --- | --- | --- |
| `node-pty` | ^1.1.0 | MIT | E0（生态常识，未实证） | PTY；**Libravion 若自建 PTY 层需单独核对** |
| `ssh2` | ^1.17.0 | MIT | E0 | SSH 主机；MIT 友好 |
| `ws` | ^8.23.1 | MIT | E0 | WebSocket；MIT 友好 |
| `tweetnacl` | ^1.0.3 | **Unlicense / Public Domain** | E0 | 远程 E2EE；公有领域，最宽松 |
| `zod` | ~4.6.7 | MIT | E0 | Schema 校验；Libravion 已在用 zod 4.x 的话无新增成本 |
| `smol-toml` | 1.9.1 | MIT | E0 | Codex `config.toml` 解析 |
| `yaml` | ^2.9.1 | **ISC** | E0 | 宽松 |
| `@anthropic-ai/claude-agent-sdk` | 0.3.330 | **需单独核对**（Anthropic 专有 SDK 的分发条款） | **E0 · 高风险** | **Claude 原生适配**；若 Libravion 直接依赖该 SDK，需先核对其条款 |
| `i18next` | ^26.7.2 | MIT | E0 | i18n |
| `@parcel/watcher` | ^2.5.6 | MIT | E0 | 文件监听 |
| `serve-sim` | 0.1.47 | **需核对** | **E0 · 高风险** | Orca 私有用途，Libravion 大概率不需要 |
| `jsonc-parser` | ^3.3.1 | MIT | E0 | JSONC |
| `@orca/process-host` | workspace:* | **随主仓库 MIT** | E2 | **内部包，MIT 覆盖；抽离需保留 MIT 声明** |

### 2.2 devDependencies（137 项）

**本轮结论**：devDependencies 不进入 Libravion 的分发物，**许可证义务通常不触发**（除非 Libravion 也把工具链原样分发）。但有两类需要单独注意：

| 类别 | 代表 | 说明 |
| --- | --- | --- |
| **构建期必用的工具链** | `electron` 45.6.1、`vite` ^8.4.2、`typescript` ^7.0.2、`vitest` 5.1.0、`@vitejs/plugin-react`、`tailwindcss`、`oxlint`、`oxfmt`、`ast-grep`、`knip`、`husky` | Libravion 若复用 Orca 的构建配置需重新评估；Electron 本身 MIT |
| **可能随产物分发的运行时库**（在 `config/build-plugins/bundled-main-dependencies.ts` 打包进 main chunk） | 由 `BUNDLED_MAIN_DEPENDENCIES` 控制 | **需要逐项核对**该清单 |

**BUNDLED_MAIN_DEPENDENCIES 是本轮识别出的一个关键审查点**：Electron 打包会把某些依赖内联进产物。若 Libravion 抽离 Orca 的任何代码片段并内联分发，那些被打包的依赖的许可证义务会随之触发。

### 2.3 Rust 原生依赖

| crate | 版本 | 依赖 | 许可证 | 证据 |
| --- | --- | --- | --- | --- |
| `orca-terminal-host` | 0.2.0 | `serde` 1、`serde_json` 1、`libc` 0.2（unix） | **随主仓库 MIT**（无独立 license 字段） | `native/orca-terminal-host/Cargo.toml` |
| `orca-sidecar` | 0.1.0 | `regex` 1、`serde` 1、`serde_json` 1、`notify` 8（非 Linux）、`libc` 0.2、`inotify` 0.11（Linux） | 同上 | `native/orca-sidecar/Cargo.toml` |
| `windows-agent-hook` | — | — | 同上 | `native/windows-agent-hook/Cargo.toml` |
| `windows-cli-launcher` | — | — | 同上 | `native/windows-cli-launcher/Cargo.toml` |

传递依赖：`serde`（MIT/Apache-2.0）、`serde_json`（MIT/Apache-2.0）、`regex`（MIT/Apache-2.0）、`libc`（MIT/Apache-2.0）、`notify`（CC0-1.0 / MIT）、`inotify`（MIT/Apache-2.0）—— **均为宽松许可**（E0，未逐包实证）。

**注意**：四个 crate 都没有 `license` 字段，且 `publish = false`。它们随主仓库 MIT 授权，但**若单独抽离成 crate，需显式加 `license = "MIT"`**。

## 3. 内嵌 / 再分发资产

### 3.1 `resources/licenses/` —— Orca 自己的做法（值得照抄）

仓库内已有 6 个第三方资产的许可证归档目录：

| 目录 | 资产 | 许可证（目录名暗示） |
| --- | --- | --- |
| `resources/licenses/ripgrep/` | ripgrep（Rust `rg`） | MIT |
| `resources/licenses/shadcn/` | shadcn/ui 组件 | MIT |
| `resources/licenses/heic-to/` | HEIC 转换 | （需核对） |
| `resources/licenses/emojibase-data/` | 表情数据 | （需核对） |
| `resources/licenses/gitlab-emoji-names/` | GitLab 表情名 | （需核对） |
| `resources/licenses/scowl/` | SCOWL 拼写词典 | （需核对） |

**Libravion 若复用 Orca 的任何资产，必须比照建立自己的 `licenses/` 归档目录。**

### 3.2 字体

`docs/site/THIRD_PARTY_NOTICES.md`：

> 「The Geist font files in `src/assets/fonts/` are Copyright (c) 2023 Vercel, in collaboration with basement.studio. They are distributed under the **SIL Open Font License, Version 1.1**.」

OFL 1.1 的关键义务：**不得单独售卖字体**；随软件分发时须保留 OFL 声明与版权声明；**不得以其他许可证重新分发字体本身**（但含字体的软件可以用其他许可证）。

**Libravion 有自己的品牌与 UI/UX 资产（v0.2 Complete），不应引入 Geist 字体。**

### 3.3 生成的协议文件

`src/main/acp/generated/acp-protocol.generated.ts` 头部：

```
// ACP schema-v1.21.0, legacy model API v0.11.6; SPDX-License-Identifier: Apache-2.0.
```

文件内嵌 **Apache License 2.0 全文**（第 5 行起）。

**Apache-2.0 与 MIT 的关键差异（必须注意）**：

| 义务 | MIT | Apache-2.0 |
| --- | --- | --- |
| 保留版权与许可声明 | 必须 | 必须 |
| **标注重大修改** | 不要求 | **要求**（§4(b)） |
| **保留 NOTICE 文件内容** | 不适用 | **要求**（若上游有 NOTICE） |
| 专利授权与专利诉讼终止条款 | 无 | **有**（§3） |
| copyleft | 无 | 无 |

**结论**：ACP 生成物是 Apache-2.0，**比 MIT 更严格但仍然宽松**。Libravion 若基于它生成自己的协议文件，**必须在自己的文件里保留 Apache-2.0 声明，并在修改时标注改动**。

### 3.4 第三方 notice 文件

`docs/site/THIRD_PARTY_NOTICES.md` 存在（目前主要覆盖 Geist 字体）。**Libravion 若分发任何抽离自 Orca 的代码，应建立对应的 `THIRD_PARTY_NOTICES.md`。**

## 4. Orca 私有服务依赖（对抽离的实质影响）

这是比许可证更容易「踩雷」的一层：**代码可以 MIT 拿走，但运行时可能依赖 Orca 的私有服务**。

| 私有依赖 | 证据 | 对抽离的影响 |
| --- | --- | --- |
| **PostHog 遥测** | `src/main/telemetry/posthog-client-start.ts`、`opt-out-capture.ts`、`client-team-policy.test.ts`；构建常量 `ORCA_POSTHOG_WRITE_KEY` | 抽离时必须**移除**或替换遥测客户端。注意源码注释：**「CI release builds substitute telemetry credentials; contributor builds use null and console-mirror only. No runtime env fallback: shell exports must not enable telemetry transmission.」**（遥测在编译期门控，天然易剥离） |
| **Orca Cloud（账号/连接器）** | `src/shared/orca-cloud-console.ts`、`src/main/orcad/orca-orca-account.ts`、`src/main/orcad/orcad-connector.ts`、bots 的 connectors（Slack/Linear/GitHub） | **高耦合**。抽离编排层会连带引入「需要 Orca Cloud 账号才能发消息」的依赖 |
| **诊断上传端点** | `ORCA_DIAGNOSTICS_TOKEN_URL` | 编译期常量，默认 null |
| **官方 skill 安装 pin 到构建 commit** | `config/build-plugins/bundled-skill-guides.ts`、`ORCA_BUILD_COMMIT_LITERAL` | 抽离时须去掉对 Orca 构建流程的依赖 |
| **托管 CLI 下载** | `src/main/node-runtime/managed-runtime-latest-release.ts`、`src/main/managed-agent-cli/` | 抽离后若仍要「自动安装/更新各家 CLI」，需自建分发与版本策略 |
| **ACP 官方 registry** | `src/main/acp/registry/acp-registry-catalog.ts`（`https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json`） | **外部公共依赖**，非 Orca 私有；可继续用 |

**关键结论**：**抽离 `@orca/process-host` 与 ACP/Codex 传输层不会带来 Orca 私有服务依赖**（它们只依赖 Node 标准库 + zod）。而**抽离编排层、bots、connectors 会**。

## 5. 逐候选模块的许可证与依赖结论

| 候选模块 | 主仓库许可 | 传递依赖风险 | Orca 私有服务依赖 | 平台依赖 | 结论 |
| --- | --- | --- | --- | --- | --- |
| `@orca/process-host` | MIT | 低（无第三方依赖，仅 Node 标准库） | **无** | 跨平台（Windows/posix 分支） | **可抽离**（保留 MIT 声明） |
| ACP 传输层（`acp-json-rpc-peer.ts` 等） | MIT | 低（Node stream + zod） | **无** | 跨平台 | **可抽离** |
| ACP 协议生成物 | **Apache-2.0** | 无 | 无 | 跨平台 | **可抽离，须保留 Apache-2.0 + 标注修改** |
| ACP launch spec 契约 | MIT | 低（类型） | 无（但类型引用 `GlobalSettings`/`ManagedRuntime` → 需重写） | 跨平台 | **需适配** |
| Codex 传输层 | MIT | 中（依赖 `provider-process` → `process-host`） | 无 | 跨平台 | **可抽离（连带 process-host）** |
| Codex 信任/hook 账本 | MIT | 中 | 无 | 跨平台 | **技术上可抽离，但强绑定 Orca 目录语义 → REJECT** |
| 会话句柄编码 | MIT | 无 | 无 | 跨平台 | **可抽离** |
| Journal 身份与归属规则 | MIT | 无 | 无 | 跨平台 | **可抽离** |
| 额度数据模型 | MIT | 无 | 无 | 跨平台 | **可抽离** |
| 额度厂商抓取器 | MIT | 低 | 依赖各厂商接口（非 Orca 私有），但 **MiniMax 走非公开接口 → 合规风险** | 跨平台 | **抓取实现 REJECT（合规与稳定性），模型 REUSE** |
| 编排 DB 与认领 | MIT | 中（SQLite） | **部分**（connectors 走 Orca Cloud，但 DB 层本身不依赖） | 跨平台 | **可抽离 DB 层；编排语义不匹配 → REFERENCE** |
| PTY 层 | MIT | 中（`node-pty` MIT + Rust 原生件） | 无 | **强平台依赖**（Rust 构建、Windows/posix/WSL 分支） | **需重写或用 `node-pty`** |
| 远程运行时（E2EE/relay/orcad） | MIT | 中（`tweetnacl` Public Domain、`ssh2` MIT、`ws` MIT） | **有**（配对、账号） | 跨平台 | **REFERENCE** |
| Orca Cloud / connectors / bots | MIT | 中 | **强** | 跨平台 | **REJECT** |
| 品牌与 UI 资产 | **不属于 MIT 授权使用意图** | — | — | — | **REJECT（且任务书明令禁止修改）** |

## 6. 合规待办（需要后续授权任务或 Human 决定）

| # | 事项 | 为什么本轮不能做 |
| --- | --- | --- |
| L1 | 逐包核对 13 个运行时依赖的 LICENSE 文本 | 需 `pnpm install` → 超出「不得安装或更新运行依赖」 |
| L2 | 核对 `@anthropic-ai/claude-agent-sdk` 0.3.330 的分发条款 | 同上；且该 SDK 是 Anthropic 专有产品，分发条款可能限制再分发 |
| L3 | 核对 `serve-sim` 的许可 | 同上 |
| L4 | 核对 `resources/licenses/` 中 4 个未确认资产（heic-to、emojibase-data、gitlab-emoji-names、scowl） | 需读各资产目录的 LICENSE 文件（部分在本仓库内，本轮未逐个打开） |
| L5 | 核对 `config/build-plugins/bundled-main-dependencies.ts` 的完整清单 | 本轮只确认该文件存在，未展开清单 |
| L6 | 确认 Libravion 自身的分发许可模式（开源 / 闭源 / 内部） | **属 Human 决策**，且 ZCode 报告已指出「App-server authentication has never been permitted for commercial or hosted services」——分发模式影响可用路线 |
| L7 | MiniMax 额度非公开接口的合规评估 | 需法律判断，非技术研究 |
| L8 | 确认 Libravion 是否需要保留 Orca 的 MIT 声明文本模板 | 属合规文档工作，随首个抽离 PR 一并处理 |

## 7. 一条必须写进 Libravion 决策记录的原则

> **MIT 许可解决的是「能不能抄」，不解决「抄了之后能不能独立运行」。**

Orca 的抽离候选分为两类：

- **无私有服务依赖的**（process-host、ACP/Codex 传输层、会话句柄、journal 规则、额度模型）—— 抽离后**独立可用**，MIT + 保留声明即可。
- **有私有服务依赖的**（编排 + connectors + bots + 远程配对）—— 抽离后**仍需 Orca Cloud**，等于没抽离，且引入一个 Libravion 不该有的依赖。

因此**「能不能抽离」的真正判据是「有没有 Orca 私有服务依赖」，而不是许可证宽松度**。这一判据与任务书第 9 节的精神一致（不得因主仓库宽松就推断依赖都可复用），只是把判据从「许可证」推进到「运行时依赖闭包」。

## 8. 本模块未完成与未验证项

| 项 | 状态 |
| --- | --- |
| 依赖包的 LICENSE 文本未逐个实证 | **E0**，见 §6 L1–L3 |
| `BUNDLED_MAIN_DEPENDENCIES` 清单未展开 | **未做** |
| `resources/licenses/` 中 4 个资产的许可未逐个打开 | **未做** |
| Orca Cloud 的实际服务边界（哪些功能需要账号） | **部分识别**，未逐功能核对 |
| 移动端（React Native）的依赖与商店分发条款 | **未研究** |
| Libravion 自身的许可模式 | **未定义**（Human 决策） |
| Orca 是否有 CLA / 贡献者许可协议 | **未核**（`CONTRIBUTING` / `CLA` 文件本轮未检查） |

## 9. 证据索引

| 编号 | 路径 | 支撑结论 |
| --- | --- | --- |
| L01 | `LICENSE` | MIT，Lovecast Inc. |
| L02 | `README.md` | MIT 徽章、品牌与功能定位 |
| L03 | `package.json` | 13 运行时依赖 + 137 devDeps |
| L04 | `native/orca-terminal-host/Cargo.toml`、`native/orca-sidecar/Cargo.toml` 等 4 个 | Rust 依赖与无独立 license 字段 |
| L05 | `resources/licenses/`（6 个目录） | Orca 的第三方许可证归档做法 |
| L06 | `docs/site/THIRD_PARTY_NOTICES.md` | Geist 字体 OFL-1.1 |
| L07 | `src/main/acp/generated/acp-protocol.generated.ts:1-30` | ACP Apache-2.0 与内嵌全文 |
| L08 | `src/types/build-constants.d.ts` | 遥测编译期门控、无运行时 env 回退 |
| L09 | `src/main/telemetry/posthog-client-start.ts`、`opt-out-capture.ts` | PostHog 遥测依赖 |
| L10 | `src/shared/orca-cloud-console.ts`、`src/main/orcad/orcad-orca-account.ts`、`orcad-connector.ts` | Orca Cloud 私有服务依赖 |
| L11 | `config/build-plugins/bundled-main-dependencies.ts` | 打包进产物的依赖清单存在 |
| L12 | `config/build-plugins/bundled-skill-guides.ts` + `ORCA_BUILD_COMMIT_LITERAL` | skill 安装 pin 到构建 commit |
| L13 | `src/main/node-runtime/managed-runtime-latest-release.ts` | 托管 CLI 下载依赖 |
| L14 | `src/main/acp/registry/acp-registry-catalog.ts` | ACP 官方 registry（外部公共依赖） |
| L15 | `src/packages/process-host/package.json` | 内部私有包，随主仓库 MIT |
| L16 | GitHub API `license: null` | API 字段与仓库内 LICENSE 不一致，以文件为准 |

---
状态：**READY FOR HUMAN REVIEW**
