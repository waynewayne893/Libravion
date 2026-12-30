# 持久化错误提示 — 重命名后耐久性不确定的措辞更正

- Task: Issue #34 · 授权 [#34 comment 8068193158](https://github.com/waynewayne893/Libravion/issues/34#issuecomment-8068193158) · 总体 [#31 8068192522](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8068192522)
- 固定基线：`e481f82f61a663559d49610f544b866f72d9799e`（T5 R3 + 本节点 `clear_pending` 修复）
- 分支：`minimax/macos-persist-wording-001`
- 参照：Grok Build 终审 [#36 8067705903](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8067705903)

## 1 · 缺陷

**重命名前**失败 ⇒ 写入没有提交，磁盘仍是旧内容，内存也保持旧状态 ⇒ 报告「失败」是**正确**的。

**重命名后目录同步失败** ⇒ 文件**已经被替换**，磁盘已是新内容，内存跟随磁盘，失败-closed 标记与告警都已落位 —— 但调用方看到的却是「写入失败 / 清除失败」，与事实相反。
这会把一次**已经提交但耐久性未确认**的写入报告成一次未提交的写入，误导操作者与下游恢复逻辑。

## 2 · 整改（只改措辞，不改语义）

| 位置 | 改前 | 改后 |
| --- | --- | --- |
| `native_preview::Host` 的持久化失败返回（7 处） | `本地 Preview 记录写入失败 · <io error>` | 重命名后：`本地 Preview 记录写入失败（文件已替换但目录同步未确认） · <io error>`；重命名前保持原样 |
| `updates::set_channel_with` | 裸 io error | `更新通道设置已写入但目录同步未确认：<io error>`（与 `warning` 同一措辞） |
| `updates::mark_pending` | 裸 io error | `更新待处理标记已写入但目录同步未确认：<io error>` |
| `updates::clear_pending_with` | 裸 io error | `更新待处理标记已清除但目录同步未确认：<io error>` |
| `updates` 状态写入 / 结算 | 裸 io error | `更新状态已写入但目录同步未确认：…` / `更新结算已写入但目录同步未确认：…` |
| `main.rs` 的 `updater_install` 调用方 | `安装程序启动失败：…；清除待处理更新标记失败：…` | `安装程序启动失败：…；<持久化层的精确措辞>`（调用方不再自行贴「失败」标签） |

**未改变**：任何状态迁移、磁盘/内存一致性、fail-closed 语义、重试语义、schema、门禁。

## 3 · 测试

`ws03a_r3b_clear_pending_distinguishes_pre_and_post_rename_failures` 增加了措辞断言：

- 重命名前：措辞含「清除待处理更新标记失败」与「磁盘仍保留该标记」；
- 重命名后：措辞含「已清除但目录同步未确认」，且**不含**「清除待处理更新标记失败」；
- 两种情形都保持原有的磁盘字节/内存状态/重启一致性断言。

`cargo test --offline --locked` ⇒ **348 passed / 0 failed / 3 ignored**。

## 4 · 边界

- 只改 `updates.rs`、`native_preview/mod.rs`、`main.rs` 的**措辞**；持久化语义、schema、门禁未动。
- 无真实 Provider、真实账本、凭据操作；未合并、未改 main、未打标签、未发布、未进入 Stage 02；Windows 仍未验证。
