# PUSH-HANDOFF · 推送交接说明

**Task ID：** LIBRAVION-ENG-E0-002
**候选分支：** `docs/libravion-eng-e0-002-ui-engineering`
**基点（不可移动）：** `c204d52f457cfc73dd2395f5c820ae81cd96f84c`
**目的：** 供**具备 GitHub 凭据的本地环境**执行远端写入。本文档产出环境无凭据，无法自行推送。

---

## 0. 状态：本交接**已执行完毕**（推送于 2026-08 完成）

**[V]** 候选分支 `docs/libravion-eng-e0-002-ui-engineering` **已推送**，13 份文件位于
`docs/engineering/e0-002/`。远端内容经 `git archive` 回取并 `sha256sum -c` **12/12 逐字节通过**。

**具体 HEAD SHA 以 `git ls-remote origin refs/heads/docs/libravion-eng-e0-002-ui-engineering` 为准**
（本文件不写死该值，以避免提交自引用）。

**说明：** 本文保留原始交接流程作为过程记录；以下步骤若需重跑（例如换基点或重建分支）仍然有效。

---

## 1. 授权边界（推送前必读）

### 1.1 本次**可以**推送

| # | 动作 | 说明 |
| --- | --- | --- |
| 1 | 创建远端分支 `docs/libravion-eng-e0-002-ui-engineering` | 任务书建议的候选交付分支名 |
| 2 | 推送 `docs/engineering/e0-002/§ 下 **13 个文件** | 12 份 Markdown + 1 份 `SHA256SUMS§ |
| 3 | 创建 **Draft PR**（不合并） | 按 AGENTS.md，PR 必须为 Draft |
| 4 | 创建 **Issue**（任务入口） | Task ID = `waynewayne893/Libravion#<number>` |

### 1.2 本次**绝对不**推送（硬红线）

| # | 红线 | 依据 |
| --- | --- | --- |
| 1 | **任何设计包 ZIP**（complete handoff / rev02 ×2 / brand-assets） | 任务书 §6；AGENTS.md §安全与资产「禁止提交……未经审查的压缩包」 |
| 2 | `docs/assets/` 下的品牌主标改动 | 禁止修改原始品牌资产 |
| 3 | `main` 的任何改动 | 禁止 |
| 4 | 任何凭据、令牌、`.env`、运行状态、私人数据 | AGENTS.md |
| 5 | 正式产品源码（`apps/§、`packages/§、`tools/§、`e2e/§） | 禁止提前编写产品源码；本候选**零**源码目录 |
| 6 | 解包后的设计资产目录 | 只读解包目录位于仓库外，不进 Git |

> **[V] 自检已通过：** 候选提交相对基点的 diff = **13 个文件，全部为 `.md` 与 `SHA256SUMS`**，
> 0 个 ZIP、0 个二进制、0 个产品源码目录；密钥模式扫描 CLEAN；UTF-8 无 BOM 无 CRLF。

---

## 2. 执行步骤（按序）

### 路径 A（推荐 · 一条命令）· 用 bundle 移交，SHA 逐字节一致

**[V]** 候选已封装为 `e0-002-candidate.bundle`（约 100 KB），以 `c204d52f` 为 prerequisite，
**只含本任务的一个提交**。接收方无需手工复制文件，**一条命令**即可得到完全相同的提交 SHA。

§§§bash
git fetch /path/to/e0-002-candidate.bundle   'refs/heads/docs/libravion-eng-e0-002-ui-engineering:refs/heads/docs/libravion-eng-e0-002-ui-engineering'

# 校验：SHA 必须与 bundle 内记录的候选 SHA 完全一致（不在此写死，避免自引用）
git bundle list-heads /path/to/e0-002-candidate.bundle
git rev-parse refs/heads/docs/libravion-eng-e0-002-ui-engineering
# 两个 SHA 必须逐字符相等
§§§

**[V] 该路径已做 fresh-clone 端到端演练并通过：**
`git fetch` 后 SHA 完全一致 → `sha256sum -c SHA256SUMS` **12/12 OK** →
diff vs main 为 **13 个文件、0 个二进制/资产、main 零改动**。

> 也可以直接执行同目录的 `push-e0-002.sh`，它把 fetch、校验、推送、远端复核、Draft PR 创建串成一步。

### 路径 B · 手工放置文件（bundle 不可用时）

### Step 0 · 前置校验

```bash
git fetch origin
git rev-parse origin/main
# 必须输出：c204d52f457cfc73dd2395f5c820ae81cd96f84c
# 若不等：停止，先核对远端是否已前进，并把差异报告给执行者，不得静默改基点
```

### Step 1 · 建立 Issue（任务入口，先于分支）

按 AGENTS.md，Issue URL 是入口，`owner/repo#number` 是 Task ID。
用 `ISSUE-DRAFT.md` 的正文创建 Issue，记录：输入 SHA、授权级别、验收条件、范围、证据。

### Step 2 · 建立并推送分支

**方式 A（推荐，本地已有候选提交）**

```bash
git checkout -b docs/libravion-eng-e0-002-ui-engineering c204d52f457cfc73dd2395f5c820ae81cd96f84c
# 将 docs/engineering/e0-002/ 下 13 个文件放入该路径
git add docs/engineering/e0-002/
git status --short          # 期望恰好 13 行新增，无其他改动
git diff --cached --stat    # 期望 8 个 .md + 1 个 SHA256SUMS
git commit -m "LIBRAVION-ENG-E0-002: UI/UX design engineering preparation (D01-D07 + receipt)"
git push -u origin docs/libravion-eng-e0-002-ui-engineering
```

**方式 B（候选提交已在某处可取）**

```bash
git fetch <candidate-source> docs/libravion-eng-e0-002-ui-engineering
git checkout -b docs/libravion-eng-e0-002-ui-engineering FETCH_HEAD
git push -u origin docs/libravion-eng-e0-002-ui-engineering
```

### Step 3 · 推送后自检（必做）

```bash
# 3.1 远端树内容与本地校验表一致
git fetch origin
git ls-tree -r --name-only origin/docs/libravion-eng-e0-002-ui-engineering \
  | grep '^docs/engineering/e0-002/' | sort
# 期望恰好 13 行

# 3.2 内容哈希逐条复核
git show origin/docs/libravion-eng-e0-002-ui-engineering:docs/engineering/e0-002/SHA256SUMS > /tmp/sums.txt
git show origin/docs/libravion-eng-e0-002-ui-engineering:docs/engineering/e0-002/D01-DESIGN-ASSET-VERIFICATION.md > /tmp/D01.md
sha256sum /tmp/D01.md   # 必须等于 SHA256SUMS 中 D01 那一行

# 3.3 确认没有意外文件
git diff --name-only origin/main origin/docs/libravion-eng-e0-002-ui-engineering
# 期望恰好 13 行，且全部位于 docs/engineering/e0-002/

# 3.4 确认没有 ZIP / 二进制
git ls-tree -r --name-only origin/docs/libravion-eng-e0-002-ui-engineering | grep -iE '\.(zip|png|pdf|ico|exe)$'
# 期望无输出
```

### Step 4 · 创建 Draft PR

```bash
gh pr create --draft --base main --head docs/libravion-eng-e0-002-ui-engineering \
  --title "LIBRAVION-ENG-E0-002: UI/UX design engineering preparation (D01-D07 + receipt)" \
  --body-file PR-DRAFT.md
```

**不要合并。** 合并与后续 E1 编码授权均需 Human 另行决定。

---

## 3. 失败处置

| 情形 | 处置 |
| --- | --- |
| `origin/main` 已前进（≠ 基点 SHA） | **停止推送**，把新 HEAD 与差异报告给执行者；不得静默 rebase 改基点 |
| 推送被拒（保护分支 / 权限） | 不要提权绕过；记录错误原文并交回 Human |
| `sha256sum -c` 有任一文件失败 | **不要强推**；说明是文件损坏还是传输问题，再决定 |
| 发现远端已有同名分支 | 先 `git fetch§ 比对内容再决定是否覆盖；**不得** `--force§ |
| 误把设计包加进了暂存区 | `git reset` 撤出，**不要**推到任何远端 |

### 回滚

```bash
git push origin --delete docs/libravion-eng-e0-002-ui-engineering   # 删远端分支
gh pr close <pr-number>                                              # 关 PR
```

**注意：** `origin/main` 未被改动，删除分支即可完全回退。

---

## 4. 推送后应交付给谁

1. **ChatGPT** —— 战略复核（任务书 §7）
2. **Human** —— 授权与最终验收；同时处理 `D07 §4.3§ 的 4 项待裁决与 `D07 §2§ 的 5 项开放决策锁定

复核者与执行者**保持独立**：本候选的执行者是 MiniMax，复核不得由 MiniMax 自审。

