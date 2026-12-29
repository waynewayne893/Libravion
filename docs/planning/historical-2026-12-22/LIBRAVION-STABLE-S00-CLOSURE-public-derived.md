> **公开派生历史记录（非原件 / 非当前规划与授权）**：Stage 00 收尾报告，2026-12-22 UTC。来源是 PR #40 固定提交 3741ee8cccd3ef680b5fca32dd9b692409d94b54；原件未修改。为公开归档去除本机绝对路径、标识缺失链接并改写派生文件互链；不能证明当前工程状态、审批或产品验收。详见 [归档清单](README.md)。

# Libravion — Stage 00 收尾报告（LIBRAVION-STABLE-S00-SYNC）

- 日期：2026-12-22 UTC（America/Tijuana 2026-12-21）
- 阶段状态：**Stage 00 CLOSED — READY_FOR_STAGE_01**（等待 Human 授权启动 Stage 01）
- **Stage 01 唯一候选开发基线：`154531891f9315f202c07b4da9b678766adb4a6d`**
- 发布标签：`v0.2.0-preview.4` · 发布树：`453855c536019fada3056365ead84a034f580d8c`
- 配套：[总体规划 v0.2](LIBRAVION-STABLE-TRANSITION-PLAN-v0.2-public-derived.md) · 归档文件索引（原归档缺失：`INDEX.md`） · 已批准决策记录（原归档缺失：`S00-07-APPROVED-DECISIONS.md`）

## 1. 结论

**READY_FOR_STAGE_01。** Stage 00.7 战略规划已获 Human 批准；本轮按其已批准决策完成 Stage 00 收尾，未重新执行完整 Stage 00：

1. 可取得的 Stage 00.1–00.5 报告已从 Codex 会话记录逐字转录归档；缺失的 00.6 / 00.7 书面报告、原始 Human 反馈、AGY 设计评审等已在归档索引中逐项标明。
2. Preview.4 Release、标签、发布提交、发布资产摘要、Actions 构建记录与当前工程工作树已核验：发布标签与 Release 均指向 `154531891…`；当前 `worktrees/libra-int-001` 的 `apps` / `docs` 子树与该提交一致，工作树干净，但其 HEAD 是发布提交的父提交 `d457af929…`（只差一处签名准备工作流配置）。
3. 规划文档已更新至 v0.2：Stage 00 关闭，固化已批准决策，纳入 **F16 Context Compaction**，并标明 Stage 01 尚未启动。
4. 唯一候选开发基线、材料缺失和归档索引见本报告及 归档索引（原归档缺失：`INDEX.md`）。

**本轮边界已遵守**：仅整理 `docx/` 规划文档与只读 Git/GitHub 核验；未修改产品源码，未启动 Provider，未执行 Stage 01，未提交、未推送、未发布；未运行产品测试、未启动安装包。

## 2. Stage 01 唯一候选开发基线

| 项目 | 值 / 结论 |
|---|---|
| 正式仓库 | `waynewayne893/Libravion` |
| 产品版本 | `v0.2.0-preview.4`（GitHub **prerelease**，不是 Stable） |
| 发布标签 | `v0.2.0-preview.4` → `154531891f9315f202c07b4da9b678766adb4a6d`（轻量标签，对象类型 commit） |
| **唯一候选开发基线 SHA** | **`154531891f9315f202c07b4da9b678766adb4a6d`** |
| 提交树 | `453855c536019fada3056365ead84a034f580d8c` |
| 父提交 | `d457af929ab018896fa6596ecce1b89f0e4765a5`（`integration/track-a-int-001` 当前 HEAD） |
| `apps` 子树 | `ff150bdce0490e0e342ef7f336eee55ea57c7139`（与当前集成工作树一致） |
| `docs` 子树 | `703cb893f30945d1abd9f5fe8cf2c6df32977c51`（与当前集成工作树一致） |
| 正式工程工作路径 | `worktrees/libra-int-001`（Human 已确认；本轮只读） |
| 当前工作树分支 / HEAD | `integration/track-a-int-001` / `d457af929…`，与 `origin` 同步、工作树干净 |
| `main` | `6a430f45b7171ed02cf0af7e71e48113d4ce8418`；**未合入**，本轮不改动 |
| Release | <https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0-preview.4> |

**唯一性说明**：本报告把 Preview.4 的实际发布提交 `154531891…` 作为 Stage 01 唯一候选开发基线，没有并列候选。`d457af929…` 是“当前可用源码对照/现有集成分支 HEAD”，不是 Stage 01 开发基线。集成工作树当前在基线的父提交；Stage 01 授权后的首个写操作应先取得 `1545318…` 对象并建立或对齐独立任务分支（见第 6 节）。

## 3. 核验结果

核验时间：2026-12-22 UTC（收尾轮）。来源：GitHub REST API 只读查询、`gh` 只读下载发布资产、本地 `git status` / `rev-parse`。未执行任何产品测试或应用。

### 3.1 Release、标签与源码提交一致性

| 检查 | 结果 |
|---|---|
| Release 标签 | `v0.2.0-preview.4`，`refs/tags/v0.2.0-preview.4` → commit `154531891f9315f202c07b4da9b678766adb4a6d`（`git/ref` 对象类型 `commit`，轻量标签） |
| Release `target_commitish` | `154531891f9315f202c07b4da9b678766adb4a6d`（与标签一致） |
| Release 状态 | `draft=false`、`prerelease=true`、`author=waynewayne893`；`created_at=2026-12-22T02:27:41Z`、`published_at=2026-12-22T02:48:37Z` |
| 发布提交 | `154531891…`；message = “Prepare Preview.4 NSIS input for local updater signing; no release”；父提交 `d457af929…`；树 `453855c5…` |
| 发布提交所在分支 | 远端 `dot/preview4-offline-signing` 同指 `154531891…`；现有集成分支 `integration/track-a-int-001` 指向父提交 `d457af929…` |
| 与父提交差异 | 仅 1 个文件：`.github/workflows/track-a-preview-signing-prep.yml`（+1 / −1；`branches: [dot/track-a-unified-review-ci]` → `[dot/preview4-offline-signing]`） |
| 应用源码一致性 | 两个提交的 `apps` 子树哈希同为 `ff150bdce0490e0e342ef7f336eee55ea57c7139`，`docs` 子树同为 `703cb893f30945d1abd9f5fe8cf2c6df32977c51`；**应用源码与文档完全一致** |
| PR #30 | `open`、`draft=true`、`merged=false`；head `integration/track-a-int-001` @ `d457af929…`；base `codex/preview-004-wp03-core-runtime` @ `2f40b1ef…`（不是 `main`） |
| `main` 关系 | `main` 仍为 `6a430f45…`；与发布提交 compare 为 `diverged`（146 / 2），未合并 |

证据链接：[标签引用](https://api.github.com/repos/waynewayne893/Libravion/git/refs/tags/v0.2.0-preview.4) · [发布提交](https://github.com/waynewayne893/Libravion/commit/154531891f9315f202c07b4da9b678766adb4a6d) · [与父提交的差异](https://github.com/waynewayne893/Libravion/compare/d457af929ab018896fa6596ecce1b89f0e4765a5...154531891f9315f202c07b4da9b678766adb4a6d) · [PR #30](https://github.com/waynewayne893/Libravion/pull/30) · [main 对比](https://github.com/waynewayne893/Libravion/compare/main...154531891f9315f202c07b4da9b678766adb4a6d)

结论：**Release 与标签一致，标签与发布提交一致；发布提交相对现有集成 HEAD 只多一处签名准备工作流配置，应用源码和文档子树完全相同。**

### 3.2 发布资产与构建来源

下载 Release 的 4 个资产并复算 SHA-256；结果与 GitHub API 返回的资产 `digest` 一致，前 3 项与 Release 内 `release-SHA256SUMS.txt` 一致。

| 资产 | 大小（字节） | SHA-256（复算 = GitHub digest） |
|---|---:|---|
| `latest.json` | 1364 | `1919b8f5e57458e817a144a8edbfe045e307b304053e903d5736b02dd7abf8fd` |
| `Libravion_0.2.0-preview.4_x64-setup.exe` | 4863878 | `9d1574323a30023fc6812df4c8e1c51becd2cac774ff5a9ee264eddc3b55514f` |
| `Libravion_0.2.0-preview.4_x64-setup.exe.sig` | 464 | `e2423390a45e06c99721f1d5811f558c7be83262d4df798446282dba87cd26cd` |
| `release-SHA256SUMS.txt` | 297 | `58db9fa7d6da1411d7f5bbdbb5cc5ebbe9f7ce8c57f13747bcf8e71ad41772f5` |

`latest.json` 关键字段：`version=0.2.0-preview.4`、`commit=154531891f9315f202c07b4da9b678766adb4a6d`、`channel=preview`、`sha256=9d157432…`（与安装包一致）、`schemaVersion=9`、`persistenceVersion=1`、`pub_date=2026-12-22T02:47:01.939Z`，Windows 更新 URL 指向该 Release。

Actions：该提交只有 1 条工作流运行 —
- run `50954141757`，workflow **Track A Preview Setup for offline signing**（`.github/workflows/track-a-preview-signing-prep.yml`），event=`push`，head_sha=`154531891…`，head_branch=`dot/preview4-offline-signing`，run_number=4；
- `status=completed`、`conclusion=success`，`created_at=2026-12-22T02:27:44Z`，`updated_at=2026-12-22T02:34:45Z`；唯一 job `package` 成功；
- 链接：<https://github.com/waynewayne893/Libravion/actions/runs/50954141757>。

### 3.3 当前工程工作树状态

- `worktrees/libra-int-001`：分支 `integration/track-a-int-001`，HEAD `d457af929ab018896fa6596ecce1b89f0e4765a5`，`git status --porcelain` 无输出（含未跟踪文件检查），与 `origin/integration/track-a-int-001` 的 ahead/behind 为 0 / 0。
- 它与 Release 提交 `154531891…` 的差异只在 `.github/workflows/track-a-preview-signing-prep.yml`；`apps` 与 `docs` 子树一致（见 3.1）。
- 因此：**源码一致（应用范围）；整体提交不是发布提交，而是其父提交**。任何 Stage 01 写入前需按第 6 节步骤对齐，不得把 `d457af929…` 当作最终基线。
- 根工作区 `[LOCAL WINDOWS WORKSPACE REDACTED]` 位于 `docs/libravion-eng-e0-002-ui-engineering` @ `af5a5a738cf0db379467b4fbf583ada062b6633c`，不是 Stage 01 基线；其 `docx/`（本轮规划文档）为未跟踪本地内容。本轮没有把产品改动带入根工作区。
- **本地对象库限制**：本地 `git cat-file -e 154531891…^{commit}` 失败，`git tag` 只有 `v0.2.0-preview.2`；即本地尚未 fetch 该发布提交和 `v0.2.0-preview.4` 标签。上述发布提交/标签/树的结论来自 GitHub API。本轮按只读边界未 fetch、未创建分支。

### 3.4 未核验 / 明确限制

- 未运行产品仓库的 `cargo test`、Node 测试、静态检查、构建或安装；未启动桌面应用；未启动任何 Provider 或真实 Agent。Release 说明声称的 Windows 回归与构建通过仅作为发布声明，本轮未复跑。
- 未验证 Tauri 更新包签名的密码学有效性；未验证 Windows Authenticode（Release 说明明确为 **非** Authenticode）；未安装/升级，未验证恢复或数据迁移。
- 未执行 Stage 01.1 的 MiniMax 复现；未读取用户会话数据库。
- 历史报告的技术结论未重新审计；本轮仅重新核验了 Preview.4 发布基线、提交树、资产摘要与当前工作树状态。

## 4. 已批准决策（Stage 00.7 · 本轮记录）

来源：Human 在本轮 `LIBRAVION-STABLE-S00-SYNC` 指令中的批准结论；逐字记录见 S00-07-APPROVED-DECISIONS.md（原归档缺失：`S00-07-APPROVED-DECISIONS.md`）。未取得 00.7 独立报告或审批链接。

1. 归档已有审计和研究成果，不重新执行完整 Stage 00。
2. 核验 Preview.4 发布基线，继续使用独立集成分支，暂不合入 `main`。
3. Stage 01.4 采用统一契约、渐进迁移方向，不提前锁定 Schema。
4. Stage 01 采用三波次安排，Wave 2 默认串行，最多两个写入 Agent。
5. Stage 01.1 允许有限 MiniMax 纯文本复现，不进行工程写入或额外付费 API 调用。
6. 纳入 **F16 Context Compaction** 需求（同一轮 Human 补充；仅登记需求，未定义设计/验收）。

上述内容已写入 [总体规划 v0.2](LIBRAVION-STABLE-TRANSITION-PLAN-v0.2-public-derived.md) 第 0、2、6、8 节。

## 5. Stage 00 阶段状态

| 小阶段 | 状态 | 归档 / 证据 | 限制 |
|---|---|---|---|
| 00.1–00.2 | 完成 / Human **有条件接受** | S00-01-02-AUDIT.md（原归档缺失：`S00-01-02-AUDIT.md`） | 静态检查；未运行测试/应用/Provider；接受条件文本未取得 |
| 00.3 | 战略层完成需求归类 | S00-03-FEEDBACK-INVENTORY.md（原归档缺失：`S00-03-FEEDBACK-INVENTORY.md`） | 未找到 Preview.4 Human 验收记录与 AGY 设计评审原文；反馈多为待补充 |
| 00.4 | 完成 / Human **接受** | S00-04-ARCHITECTURE-AUDIT.md（原归档缺失：`S00-04-ARCHITECTURE-AUDIT.md`） · S00-04-ACCEPTANCE.md（原归档缺失：`S00-04-ACCEPTANCE.md`） | 静态审计；未实机复现 MiniMax；独立复核 pending |
| 00.5 | 完成 / 已归档 | S00-05-OPEN-SOURCE-RESEARCH.md（原归档缺失：`S00-05-OPEN-SOURCE-RESEARCH.md`） | 静态研究；未安装/运行候选、未核验许可兼容；未找到单独验收消息 |
| 00.6 | **已批准结论已记录；独立报告缺失** | 已批准结论仅见本轮记录 S00-07（原归档缺失：`S00-07-APPROVED-DECISIONS.md`） | 未找到路线/所有权/集成顺序原文；三波次工作包明细未取得 |
| 00.7 | **Human 已批准**；**独立书面版缺失** | 本轮指令转述；S00-07（原归档缺失：`S00-07-APPROVED-DECISIONS.md`） | 未取得报告、审批链接或签署页 |
| Stage 00 整体 | **CLOSED（按 Human 批准）** | 本报告 · 归档索引（原归档缺失：`INDEX.md`） | 缺失材料按索引第 4 节保留；不重做 Stage 00 |

## 6. Stage 01 启动前置（未执行 · 等待授权）

1. **唯一候选开发基线**：`154531891f9315f202c07b4da9b678766adb4a6d`（`v0.2.0-preview.4`，tree `453855c5…`）。
2. 正式工作路径继续为 `worktrees/libra-int-001`。当前 HEAD `d457af929…` 是发布提交的父提交，**尚需在获得写入授权后**：fetch 标签/提交并核对 → 在独立分支/工作树中建立于 `1545318…`（或把独立集成分支对齐到该提交并记录）→ 再开始 Stage 01 任务。不得修改或合入 `main`。
3. 已批准约束：三波次；Wave 2 默认串行；最多两个写入 Agent；Stage 01.4 统一契约、渐进迁移、不提前锁定 Schema；Stage 01.1 有限 MiniMax 纯文本复现，不做工程写入或额外付费 API 调用。
4. **新增需求**：F16 Context Compaction。仅登记；工作包归属、验收与设计在 Stage 01 授权后细化。
5. 本轮未执行上述任何写操作；**Stage 01 未启动，等待 Human 授权。**

## 7. 本轮文档变更与归档

新建（均在本地未跟踪的 `docx/` 下，未提交）：

- `docx/archive/stage-00/S00-01-02-AUDIT.md`
- `docx/archive/stage-00/S00-03-FEEDBACK-INVENTORY.md`
- `docx/archive/stage-00/S00-04-ARCHITECTURE-AUDIT.md`
- `docx/archive/stage-00/S00-04-ACCEPTANCE.md`
- `docx/archive/stage-00/S00-05-OPEN-SOURCE-RESEARCH.md`
- `docx/archive/stage-00/S00-PLAN-v0.1.md`
- `docx/archive/stage-00/S00-07-APPROVED-DECISIONS.md`
- `docx/archive/stage-00/S00-ACCEPTANCE-TRAIL.md`
- `docx/archive/stage-00/INDEX.md`
- `docx/archive/stage-00/SHA256SUMS.txt`
- `docx/planning/LIBRAVION-STABLE-S00-CLOSURE.md`（本报告）

更新：

- `docx/planning/LIBRAVION-STABLE-TRANSITION-PLAN.md`（v0.1 → v0.2：Stage 00 关闭、最终决策、Stage 01 约束、F16、状态与下一步；v0.1 快照在归档）
- `docx/README.md`（入口、基线、归档索引链接）

临时工作文件（非正式交付）：`.local/s00-work/`（会话转录提取脚本与结果、Release 资产下载与摘要复核）。

## 8. 状态

**READY_FOR_STAGE_01。**

Stage 00 收尾完成并停止；等待 Human 对 Stage 01 的启动授权。未获授权前不启动 Stage 01、不修改产品源码、不提交、不推送、不发布。
