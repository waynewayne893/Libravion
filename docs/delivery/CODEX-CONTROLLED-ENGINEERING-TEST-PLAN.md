# Codex 受控工程最小权限测试方案（待 Human 审批）

- 状态：**HOLD**（`AUTH-B4-T1A` 当前保持关闭，**未经 Human 明确批准前不得在任何构建中启用**）
- 技术准备模块：`apps/desktop/src-tauri/src/engineering/personal_sandbox.rs`（已实现并单测通过路径包含性、敏感路径黑名单、`32 KiB` diff 上限、SHA-256 绑定、变更前恢复快照/回滚校验与 JSONL 审计；未接入生产准入路径，门禁保持关闭）
- 适用范围：仅限 **专用一次性测试工作树（Disposable Git Worktree）**，绝不触碰主仓库、Human 个人项目目录、Kody 分支、`integration/personal-mvp-s01-s02`、`main` 或 `/Applications/Libravion.app`。
- 安全底线：`AUTH-B3` 保持 `REJECTED`，`REVIEWED_HUMAN_PTY` 保持 `false`，不关闭签名或完整性校验，不读取或写入 `.env*`、私钥、凭据文件。

---

## 1. 专用一次性测试工作树隔离

1. 从当前固定基线 SHA 创建独立工作树与临时分支：
   - 工作树路径：`/private/tmp/lv-codex-eng-sandbox-<YYYYMMDD-HHMMSS>`
   - 分支名称：`scratch/codex-eng-verify-<YYYYMMDD-HHMMSS>`
   - 目标范围：仅允许工作树内单个指定测试目录（例如 `sandbox-target/`）下的白名单普通文本文件。
2. 启动前核验并记录：
   - 基线提交 `git rev-parse HEAD`
   - 工作树干净状态 `git status --porcelain`（必须为空）
   - 绝对路径规范化（`canonicalize()`），拒绝任何符号链接逃逸。

---

## 2. 变更前恢复快照（Pre-Change Recovery Snapshot）

任何写入前，必须生成可离线验证的恢复快照：

1. 将允许路径集合内所有文件写入清单，计算并记录逐文件 **SHA-256**（保存至 `/private/tmp/lv-codex-eng-pre-<ts>.sha256`）。
2. 生成完整工作树打包备份 `/private/tmp/lv-codex-eng-snapshot-<ts>.tar.gz` 并记录该归档自身 SHA-256。
3. 验证 `git status --porcelain` 仍为空、无未跟踪文件、无锁文件冲突。

---

## 3. 逐项补丁核对与审批门禁（`engineering::Job::decide`）

每个补丁项必须通过全部以下校验后，才允许进入人工确认界面：

| 校验项 | 强制规则 | 失败处理 |
| --- | --- | --- |
| 路径包含性 | 仅允许相对路径且必须落在专用工作树允许目录内 | 硬拒绝，不落盘 |
| 危险路径黑名单 | 拒绝 `..`、绝对路径、符号链接、`movePath`、`.git/**`、`.env*`、`*.pem`、`*.key`、凭据 JSON、`.github/workflows/**` | 硬拒绝 |
| 差异体积上限 | 单个补丁 unified diff `<= 32 KiB` | 硬拒绝，要求拆分或人工处理 |
| 全量 Diff 展示 | 在确认弹窗/评审输出中完整显示待应用 unified diff，不得截断隐藏改动 | 禁止自动批准 |
| 摘要绑定 | 为规范化 diff 字节流计算 SHA-256，审批令牌与该 SHA-256 一一绑定且 **单次有效** | 摘要变化立即失效 |
| 停止与中断 | 支持任意时刻取消；若退出或写入结果未确认，保留现场锁并标记 `UNKNOWN`，禁止自动重试 | 人工核对后恢复 |

---

## 4. 应用后校验与回滚演练

1. **变更核对**：
   - 对比应用后实际 diff SHA-256 与已批准摘要，必须字节级一致。
   - 确认白名单之外 **0 个文件被修改、新增或删除**。
   - 在专用工作树内运行最小目标测试并记录原始退出码与输出摘要。
2. **回滚验证**：
   - 使用 `git checkout -- .` / `git clean -fd` 或变更前快照 `/private/tmp/lv-codex-eng-snapshot-<ts>.tar.gz` 执行完整恢复。
   - 校验恢复后 `git diff` 为空，且逐文件 `shasum -a 256 -c` 与变更前清单 **100% 匹配**。
   - 演练结束后删除一次性工作树（`git worktree remove`）并归档验证报告；若存在任何异常，保留现场供 Human 排查。

---

## 5. Human 审批清单（全部勾选并明确回复后方可执行）

- [ ] 批准在 **专用一次性测试工作树**（`/private/tmp/lv-codex-eng-sandbox-*`）内临时启用 `AUTH-B4-T1A` 单次验证（不扩展到真实个人项目）
- [ ] 确认本次验证仅涉及白名单测试文件，单个补丁 diff `<= 32 KiB`，且必须逐项人工批准 SHA-256 摘要
- [ ] 确认验证完成后立即恢复快照并重新关闭 `AUTH-B4-T1A`，直到独立正式评审通过
