# T5 clear_pending 持久化残留修复

- Task: Issue #34 · 授权 [#34 comment 8065178282](https://github.com/waynewayne893/Libravion/issues/34#issuecomment-8065178282)
- 固定基线：T5 R3 `d9ba3d90a0b9961bbc20da5a45cc9c2355a5a62c`（代码 `1886eb550375248292f3eadfb4a144da165840d7`）
- 分支：`minimax/macos-t5-clear-pending-001`

## 1 · 缺陷

`updates::Service::clear_pending` 先取走内存中的 `pending` 标记，随后执行 `let _ = write_json(...)`——写入错误被静默丢弃。
写入在**重命名前**失败时，磁盘仍保留 `pending`，而内存已经认为它被清除：**磁盘/内存分叉，且无任何提示**。
下一次启动会把磁盘上的 `pending` 当作权威状态重新进入更新流程，而当前进程已经认为它不存在。

## 2 · 修复

- `clear_pending` 改为使用分阶段写入 `write_json_phase`，因此能区分**重命名前失败**与**重命名后目录同步未确认**；
- 新增 `clear_pending_with` 写入接缝（与 R3 的 `set_channel_with` / `create_snapshot_with` 同构），便于故障注入；
- **重命名前失败**：磁盘仍有标记 ⇒ 内存保持不动（内存 == 磁盘），并返回显式错误；
- **重命名后目录同步失败**：磁盘已是清除后的状态 ⇒ 内存跟随磁盘，并记录 `warning`；
- `clear_pending_after_failed_launch` 改为返回 `Result`，`main.rs` 的调用方把失败并入对外错误信息，不再静默丢弃；
- 未改 schema，未做无关 updater 改动。

## 3 · 测试

| 测试 | 断言 |
| --- | --- |
| `ws03a_r3b_clear_pending_distinguishes_pre_and_post_rename_failures` | PreRename：内存仍有 `pending`、磁盘字节逐字未变、错误含「磁盘仍保留该标记」；PostRenameDirSync：内存跟随磁盘、记录 `目录同步未确认` 警告、磁盘字节与 `pending` 时不同；**重启**后新 `Service` 读到的仍是清除后的状态 |
| `ws03a_r3b_clear_pending_success_clears_memory_and_disk_together` | 成功路径：内存与磁盘同时清除，重启后一致 |

故障注入使用**不同字节**（写入清除后的状态文件，目录同步失败），因此能区分「磁盘已换」与「磁盘未换」。

## 4 · 验证

- `cargo test --offline --locked`：**348 passed / 0 failed / 3 ignored**（T5 R3 基线为 346，新增 2 个测试）。

## 5 · 边界

- 未修改 T5/T6 之外的文件；未改安全门禁；未改 schema。
- 无真实 Provider、真实账本、凭据操作；未合并、未修改 main、未打标签、未发布、未进入 Stage 02；Windows 仍未验证。
