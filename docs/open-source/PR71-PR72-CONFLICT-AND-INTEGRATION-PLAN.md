# Libravion 下一版本集成准备：PR #71 vs PR #72 重叠、冲突与统一集成方案

**文档定位**：以当前冻结且待 Asuka 独立复验的 **PR #69 Build 509**（`e3fee04fbad67ad8e272814745d1c64b5c2ea7ec`）为最终当前版本基线，完整审计 Kody 下一版本分支 **PR #71** 与全面开源移植分支 **PR #72** 的功能重叠、文件冲突、依赖冲突及架构差异，给出可直接执行的下一版本统一集成方案。

> **保护边界**：本阶段不修改 PR #69（Build 509 冻结）、不修改 Kody 原始分支 PR #71、不合并 PR #69/#71/#72、不动用正式签名私钥或发布 Release。

---

## 1. 分支拓扑与固定提交锚点（核验时间：2026-12-29）

| 对象 | 分支 | 固定 Commit SHA | 相对共同祖先 `27160bf` | 当前状态 |
| --- | --- | --- | --- | --- |
| 共同祖先 (Build 503) | — | `27160bf39f611a91f857220048b19504be357234` | 基点 | 历史锚点 |
| **PR #69 (Build 509 冻结版)** | `integration/personal-alpha-consolidation-49` | `e3fee04fbad67ad8e272814745d1c64b5c2ea7ec`（tree `5ac2f41b...`） | `+6` 提交 | **冻结待 Asuka 复验**（Windows CI PASS，Mac CI 容量取消） |
| **PR #71 (Kody 下一版本)** | `collab/next-personal-workbench-49` | `cda35e751766b8fd66e749d3d51f988a09daca94`（原登记 `94380979` + 后续 3 提交） | `+14` 提交（`4` 个 Build 503→508 cherry-pick + **`10` 个独有提交**） | Draft OPEN（CI `52576046561`：Windows PASS，Mac 容量取消） |
| **PR #72 (开源移植分支)** | `feat/oss-asset-integration-49` | 基于 `e3fee04` + 开源适配提交（`bface64`, `86464c6`, `ce59fbb`, `c12a1cd` + 本轮文档提交） | 基于 `e3fee04` 叠加 | Draft OPEN（独立工作树 `oss-integration`） |

### PR #71 的 14 个提交分类（严格区分 cherry-pick 与独有增量）

- **4 个已包含在 Build 509 中的 PR #69 同步 cherry-pick（统一集成时跳过）**：
  - `2b7feb5`（对应 Build 506 `04af6ce` 公式解析修复）
  - `8bc48c2`（对应 Build 506 `bf53876` 完整许可证入包）
  - `12a0e51`（对应 Build 507 `64f89c4` 历史 9 条目回滚兼容）
  - `a4c1a01`（对应 Build 508 `6bb65c9` 20 字体 SFNT 版权与 12 RFN）
- **10 个 Kody 独有下一版本提交（统一集成时保留）**：
  1. `8dd6ba0`：工作流列表依赖默认按序保留，明确确认独立性后才允许移除建议草稿依赖
  2. `c4ed22d`：Agent 决策绑定已审范围并在派发前复核来源
  3. `619befc`：显式展示未交接的间接依赖并阻止验收不完整预览
  4. `1ed3727`：拒绝隐蔽的 ACP 模式/模型漂移并限制空闲元数据排空
  5. `1800c57`：仅投影 scoped ACP 清单计数并接受信息性会话更新
  6. `23e350f`：个人版 Antigravity 握手与展示版本绑定已批准 CLI 摘要
  7. `9438097`：将实时客户端目录作用域收窄至当前项目并尊重原生发送限制
  8. `7ac02e2`：在 Mac 上分别展示进程授权、账号证据与当前项目恢复
  9. **`266a908`**：**关键加固** — 在 `mac_update_bundle.rs` 中将历史 9 条目回滚包绑定至完整 `LEGACY_PUBLIC_KEY_SHA256`（`30f25f24992516dcdd8e6ba9f488820b811a9a9467bd91263547f41ccd59bd90`），防止仅靠 Mach-O 子串伪造公钥身份
  10. `cda35e7`：将未核验的旧版 Grok 运行时排除出项目交接预览

---

## 2. 文件冲突与重叠清单（实测 `git diff` 精确结果）

### 2.1 PR #71 与 PR #72 的 7 个共同修改文件（全部源自 PR #69 同步，无业务逻辑冲突）

| 文件 | PR #71 改动 (`27160bf..cda35e7`) | Build 503..509 改动 (`27160bf..e3fee04`) | PR #72 改动 (`e3fee04..HEAD`) | 真实冲突风险与处理策略 |
| --- | --- | --- | --- | --- |
| `THIRD_PARTY_NOTICES.md` | `+5 / -1`（= `8bc48c2`） | `+5 / -1`（已含 `bf53876` + `6bb65c9`） | `+6 / -1`（新增开源复用条目） | **无实质冲突**：跳过 PR #71 重复 cherry-pick，保留 PR #72 完整版本 |
| `licenses/RUNTIME-FRONTEND-LICENSES.txt` | `+314`（= `8bc48c2`） | `+314` | `+660 / -59`（补齐新增前端包全文） | **无实质冲突**：保留 PR #72 完整版本 |
| `apps/desktop/scripts/test-alpha-package.py` | `+63`（= `8bc48c2` + `a4c1a01`） | `+63` | `+17 / -1`（增强开源门禁测试） | **无实质冲突**：保留 PR #72 扩展版本 |
| `apps/desktop/src-tauri/src/main.rs` | `+2 / -1`（`verify_for_kind` = `12a0e51`） | `+2 / -1`（= `64f89c4`） | `+4`（新增 4 行 `mod` 声明） | **无实质冲突**：Build 509 已含 `verify_for_kind`，只需叠加 PR #72 的 4 行 `mod` |
| `apps/desktop/src/Markdown.tsx` | `+3`（= `2b7feb5`） | `+3`（= `04af6ce`） | `+7 / -1`（接入 `markdownHighlight.ts`） | **无实质冲突**：保留 PR #72 版本（包含 Build 506 安全回退） |
| `apps/desktop/src/markdownParser.ts` | `+114 / -33`（= `2b7feb5`） | `+114 / -33`（= `04af6ce`） | `+385 / -225`（接管 `unified`/`remark` 并保留全部金融与公式防护） | **无实质冲突**：跳过 `2b7feb5`，继承 PR #72 版本并复跑全量公式测试 |
| `apps/desktop/test/markdown.test.mjs` | `+124`（= `2b7feb5`） | `+124`（= `04af6ce`） | `+22`（新增高亮/AST 回归） | **无实质冲突**：保留 PR #72 测试集（超集） |

### 2.2 单方独有重要文件（零重叠）

- **PR #71 独有（36+ 个文件，零冲突）**：`workflow.rs`、`workflow/{dependencies,dispatch,engine,ledger,planner,receipt}.rs`、`workflow/tests/{governance,reliability}.rs`、`agent_adapter/dsh_acp.rs`、`mac_environment/antigravity.rs`、`native_preview/{mac_antigravity,mac_personal_acp,mac_personal_lifecycle,mod,tests}.rs`、`project_context.rs`、`project_context/purpose_tests.rs`、`AgentAccountCenter.tsx`、`Desktop.tsx`、`ExecutionVisibilityPanel.tsx`、`macClientFacts.ts`、`workflow/{Editor,NodeDetail,Parts}.tsx`、`workflow/{contract,host,model}.ts` 等。
- **PR #71 超过 Build 509 的 1 个重要加固文件**：`apps/desktop/src-tauri/src/mac_update_bundle.rs`（提交 `266a908`）→ **务必继承 Kody `266a908`**（补上 `LEGACY_PUBLIC_KEY_SHA256` 全键哈希绑定）。
- **Build 509 独有、PR #71 尚未包含的 8 个签名信任链文件**：`.github/workflows/sign-mac-preview.yml`、`.github/mac-preview-request.md`、`apps/desktop/scripts/verify-mac-signing-input.py`、`apps/desktop/scripts/test-mac-signing-chain.py`、`apps/desktop/scripts/verify-mac-update.{rs,sh}`、`apps/desktop/scripts/verify-mac-update/{Cargo.toml,Cargo.lock}` → **务必从 Build 509 (`e3fee04`) 继承**。
- **PR #72 独有（41 个文件，零冲突）**：`agent_adapter/acp_schema.rs`、`diagnostics.rs`、`github_cli.rs`、`pty_adapter.rs`、`skill_frontmatter.rs`、`components/{CodeEditorView,DiffViewer,TerminalViewport}.tsx`、`markdownHighlight.ts`、`workflow/TopologyGraph.tsx`、`docs/open-source/*`、`generate-sbom.py`、`oss-compliance-check.py`、`test-oss-compliance.py`、`test/oss-*.test.mjs` 等。

---

## 3. 依赖冲突与安全不变量审计

| 维度 | PR #71 (`cda35e7`) | PR #72 (`feat/oss-asset-integration-49`) | 冲突判定 |
| --- | --- | --- | --- |
| `package.json` / `package-lock.json` / `apps/desktop/package.json` | **0 改动** | `+24` 直接运行时 npm 包（总计 `209` 锁定包，`0` copyleft-only） | **无冲突** |
| `apps/desktop/src-tauri/Cargo.toml` / `Cargo.lock` | **0 改动** | `+7` 直接 Cargo crate（总计 `549` 锁定包，`0` copyleft-only） | **无冲突** |
| `serde_json/preserve_order` 安全不变量 | 保持关闭 | 已在 `c12a1cd` 移除 `agent-client-protocol-schema@1.26.1`，改为零 `preserve_order` 适配 `acp_schema.rs` | **一致通过**（`r2_b1_scope_digest_stability_and_key_order` 受回归保护） |
| Tauri capability / CSP | `permissions: []`、`default-src 'none'` | `permissions: []`、`default-src 'none'`（`desktop.test.mjs` 3/3） | **一致通过** |
| 全局安全门禁 | `AUTH-B3: REJECTED`、`AUTH-B4-T1A: HOLD`、`REVIEWED_HUMAN_PTY: false` | 全部保持不变 | **一致通过** |

---

## 4. 分模块架构对比与取舍决策（继承 Kody / 继承开源复用 / 互补整合）

| 子系统 / 模块 | Kody PR #71 实现 | PR #72 开源复用实现 | 最终决策 | 决策依据 |
| --- | --- | --- | --- | --- |
| **工作流引擎与治理账本** | `workflow/*`（按序默认、依赖确认、来源绑定、未交接输入阻断验收） | `workflow/TopologyGraph.tsx` + `Run.tsx`（`@xyflow/react` + `@dagrejs/dagre` 只读 DAG 投影 + 键盘回退） | **互补整合** | 治理与审批属自研核心必须继承 Kody；经核验 Kody 仅在 `contract.ts` 增加可选 `Proposal.parallelItems`，不破坏 `NodeSpec`/`NodeRun` 接口 |
| **Markdown / 公式 / 代码高亮** | 仅同步 Build 506 `04af6ce` | `unified` + `remark-parse` + `remark-gfm` + `lowlight`/`highlight.js` + 保留 Build 506 全部金融/公式/CSP 防护 | **继承 PR #72 开源复用** | 超集能力，消除自研正则语法解析维护负担且保留全部安全回归 |
| **Mac 客户端发现、授权、额度与 ACP 生命周期** | `native_preview/*`、`dsh_acp.rs`、`macClientFacts.ts`（CLI 摘要绑定、目录作用域收窄、授权/证据分离） | `agent_adapter/acp_schema.rs`（纯类型 ACP v1 schema 适配） | **互补整合** | 运行时/授权/防漂移继承 Kody；类型层复用开源规范适配（零 `preserve_order`） |
| **项目上下文与交接** | `project_context.rs`（`cda35e7` 排除未核验旧版 Grok 运行时） | 未改动 | **继承 Kody 实现 (PR #71)** | 保持单一事实来源，避免未核验运行时进入交接预览 |
| **终端、差异、代码查看与源码检索** | 未改动 | `TerminalViewport.tsx` (`@xterm/xterm`)、`DiffViewer.tsx` (`diff2html` 纯解析)、`CodeEditorView.tsx` (`CodeMirror 6`)、`source_search.rs` (`ripgrep`)、`pty_adapter.rs` (`portable-pty`) | **继承 PR #72 开源复用** | 全部采用懒加载/纯解析/沙箱隔离封装，保留 `humanTerminalProtocol.ts` 与 `REVIEWED_HUMAN_PTY: false` |
| **Skill / Git / GitHub 只读 / 诊断 / 搜索** | 未改动 | `skill_frontmatter.rs` (`serde_yaml_ng`)、`github_cli.rs` (`gix-discover` + `gh` JSON)、`diagnostics.rs` (`tracing` + FTS5)、`sessionSearch.ts` (`MiniSearch`) | **继承 PR #72 开源复用** | 零重复建设，全面采用宽松许可成熟组件 |
| **更新回滚与签名信任链** | `266a908`（`mac_update_bundle.rs` 绑定完整 `LEGACY_PUBLIC_KEY_SHA256`） | 继承 Build 509 `e3fee04` 签名工作流信任链与真 `minisign-verify` | **互补整合** | 同时保留 Build 509 强来源证明签名链 + Kody `266a908` 公钥全哈希防伪加固 |
| **第三方声明、SBOM 与合规门禁** | 仅同步 Build 506/508 许可证文件 | `oss-compliance-check.py`、`generate-sbom.py`、`sbom.cdx.json`、`INTEGRATION-REGISTER.md`、`OPEN-SOURCE-ACKNOWLEDGEMENTS-REGISTRY.md` | **继承 PR #72 开源复用** | 自动化门禁覆盖全部 758 个锁定组件与四产物许可证检查 |

---

## 5. 以 Build 509 为基线的下一版本统一集成方案

### 前置条件（Phase 0）
1. Asuka 完成 **PR #69 Build 509（`e3fee04`）** 独立定向复验，Human 确认当前版本收口状态。
2. Kody **PR #71** 到达经复核的固定提交（当前最新为 `cda35e751766b8fd66e749d3d51f988a09daca94`）。
3. Human 单独授权启动下一版本统一集成（本方案不自动执行合并）。

### 分阶段操作流程
1. **Phase 1（建独立集成分支）**：从最终验收通过的当前版本固定提交（`e3fee04` 或后续微调版）创建 `integration/next-personal-workbench-49`，**不**从过期的 `27160bf` 分叉。
2. **Phase 2（合入 Kody 10 个独有提交）**：仅按序 cherry-pick `8dd6ba0`, `c4ed22d`, `619befc`, `1ed3727`, `1800c57`, `23e350f`, `9438097`, `7ac02e2`, `266a908`, `cda35e7`，**跳过**已合并进 Build 509 的 `2b7feb5`, `8bc48c2`, `12a0e51`, `a4c1a01`。重点确认 `266a908` 干净叠加在 Build 507 `64f89c4` 的 `mac_update_bundle.rs` 之上。
3. **Phase 3（叠加 PR #72 开源复用提交栈）**：合并或 cherry-pick `e3fee04..HEAD` 的 `feat/oss-asset-integration-49`。预期 **0 文件冲突**；重点核对 `main.rs` 新增 4 行 `mod` 以及 `TopologyGraph.tsx` 与 Kody `workflow/contract.ts` 联合编译通过。
4. **Phase 4（统一全量回归与审计）**：
   - `npm run typecheck`、`npm test`、`npm run build`、`desktop.test.mjs`、`release-check.mjs`
   - `oss-compliance-check.py`、`test-oss-compliance.py`、`test-alpha-package.py`、`test-mac-signing-chain.py`
   - 完整离线 Rust 回归 + `check-release-boundary.py` + 3 项只读扩展 + 3 项原生探针
   - Chromium 视觉/窄窗 + 原生 WKWebView 矩阵
   - 双平台 GitHub Actions CI（`windows-2025` + `macos-26`）+ 四产物许可证与 SFNT 核验 + `SHA256SUMS.txt`
   - Asuka 独立审计 + Human 最终合并/签发审批。

### 回滚与隔离原则
- 若 Phase 2/3 任一模块回归失败，独立集成分支按对应 commit 回滚，**不影响已冻结/已交付的当前版本 Build 509**。
- 始终保持 `AUTH-B3: REJECTED`、`AUTH-B4-T1A: HOLD`、`REVIEWED_HUMAN_PTY: false`、`permissions: []`。
