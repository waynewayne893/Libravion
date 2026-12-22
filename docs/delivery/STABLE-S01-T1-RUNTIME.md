# Stable 01 Wave 1 · S01-T1 Runtime 终态修复

- 任务：`LIBRAVION-STABLE-S01-T1`（Stage 01 Wave 1，已获 Human 授权）。
- 输入基线：`154531891f9315f202c07b4da9b678766adb4a6d`（`v0.2.0-preview.4`，tree `453855c536019fada3056365ead84a034f580d8c`）。
- 分支：`dsh/stable-s01-t1-runtime`；B0 为 `integration/stable-track-a`（同一 SHA）。集成分支和 `minimax/stable-s01-t2-design-tokens` 均未改动。
- 范围：Runtime、ACP 与会话终态逻辑及其测试。未修改 Design Tokens、主题或 S01-T2 文件；未调用额外付费 API；未合入 main、未推送、未发布。

## 现场证据与复现状态

- 修复前对已安装的 MiniMax Code CLI 0.8.8 做了一次原生 ACP 探针（不是产品 Host）：`initialize` → `session/new` → 将 `permissionMode` 收紧为 `default` → 一次纯文本“只回复 OK，不执行任何操作”。文本在约 13.0 s 出现，`session/prompt` 在约 13.6 s 返回 `stopReason=end_turn`，随后 `session/close` 正常。
- 只读查看 Preview.4 已落盘的 `preview.json`：MiniMax 会话的 2 个真实轮次均为 `completed` / `end_turn`（1 个文本分片与 73 个文本分片）。该样本未显示终态缺失。
- 两次真实订阅通道测试之间没有观察到“回复完成后长期运行中/无法继续发送”。因此**不把任何单一原因声称为已复现症状的已证实根因**；下面列的是由代码与确定性测试证明会在同一链路导致或放大该现象的缺陷。

## 修复内容

1. **UI 状态不再等同于 Stream 是否存在**（`unifiedSession.ts`、`previewHost.ts`、`Desktop.tsx`）。
   - `committed` 事件按持久化业务结果映射为 `completed` / `cancelled` / `incomplete`，不再映射为 `saving`。
   - `activityStageIsActive` / `previewStreamIsActive` 仅把提交、登记、回复、保存、取消登记、核对中视为运行中；`completed`、`incomplete`、`cancelled`、`failed`、`notSent`、`unknown`、`reconciled` 为终态。
   - 只有在 Stream 仍活跃时才显示停止入口/停止令牌；最终快照仍是下一次请求身份的权威来源。收到原生终态但尚未持久化（`saving`）时仍显示运行中。
2. **单飞门禁按所有权释放**（`previewHost.ts`）。清理不再取决于快照 generation 是否变化；旧读取/新 generation 不能让唯一发送槽和 Stream 永久卡在 busy。
3. **过滤传输不刷新截止时间**（`native_preview/mod.rs`）。丢弃无害元数据帧时改为一个绝对 deadline，保证 prompt 超时、停止检查与外层等待不会被元数据洪峰延后。
4. **ACP 重复/迟到帧隔离**（`agent_adapter/dsh_acp.rs`）。
   - 已结算的 JSON-RPC id 进入 retired 集合，重复/迟到响应不会污染后续请求。
   - 捕获到迟到终态后，同流上的重复响应或后续 update 不再使已捕获结果失效。
   - 新 prompt 提交前（仅非 Live 模式）清掉旧轮次遗留的通知；未决轮次的 update 仍归原 progress，重复响应忽略，无法归属的响应才是协议错误。Live 的 `ensure_quiet` 契约保持不变。
5. **MiniMax 的合法结算窗口不再被 120 s 截断**（`native_preview/mod.rs`）。已安装的 MiniMax Code 0.8.8 在其 ACP 服务端 `jv`/`settle` 逻辑中可在 turn 成功后继续等待后续活动至 `600000 ms`，`session/prompt` 因此可能超过旧客户端的 `120 s` 上限。MiniMax 现等待 `630 s`，其他 Agent 保持 `120 s`；超时仍持久化为 UNKNOWN，不会伪造完成或自动重发。

## 验证

- `cargo test`（完整 Rust 套件，测试专用 `TEMP/TMP`）：**349 passed; 0 failed; 3 ignored**。
- `npm test`（完整桌面 Node 套件）：**243 passed; 0 failed**。
- `tsc --noEmit`（`apps/desktop`）：**通过**。
- 新增 Rust 专项测试 8 项（`s01t1_*` 7 项 + 受 `LIBRAVION_MINIMAX_LIVE=1` 门控的真实 Host 测试）：覆盖正常结算、第二消息、迟到终态经原连接 reconcile、超时/停工期、元数据洪峰、持久化失败（既有）、重复终态、迟到 update。
- 新增 Node 专项测试 6 项（`stable-s01-t1-runtime.test.mjs`）：覆盖已提交终态、仅有文本但无终态、超时/UNKNOWN 仅锁本会话、丢失 IPC 后按已落盘证据恢复、重复/乱序/迟到事件、再次发送。
- **修复后真实 Host 验证**：从非沙箱低完整性位置的测试二进制、以 `LIBRAVION_MINIMAX_LIVE=1` 运行 `minimax_live_native_terminal_settles_through_the_host`，通过同一 MiniMax 订阅通道发送一次“只回复 OK，不执行任何操作”。14.6 s 后结算：事件序列 `registered → delta → usage → terminal → committed`，`state=completed`、`stopReason=end_turn`、文本 `OK`、`locked=false`、`blocked=false`，并已重新读取 `preview.json` 验证持久化状态。
- **两轮真实 MiniMax 纯文本**：① 修复前原生 ACP 探针；② 修复后产品 Host live test。未调用额外付费 API，未构造工具或文件写入型 Prompt。合成测试与真实 Provider 结果分别记录，未混用。

## 已知限制

- 原症状在实测中未复现；本修复的因果判断来自确定性的协议/状态测试，而非一次“修复前失败→修复后成功”的同构实机对照。
- 真实 Host live test 在本机由 Medium 完整性临时副本运行；workspace 内编译的二进制带 Low 完整性标签，会被 DSH 文件策略拒写 `~/.minimax`，这是测试环境限制，不是产品问题。正常套件未设置 `LIBRAVION_MINIMAX_LIVE` 时该测试直接返回，不启动 Provider。
- 具体测试日志与 ACP 探针原始事件保存在本机未跟踪的 `reports/stable-s01-t1-runtime/`，不随本分支提交。

## 集成注意

- 修改限于 `dsh/stable-s01-t1-runtime`：`dsh_acp.rs`、`native_preview/mod.rs`、`native_preview/tests.rs`、`tests/native-preview-peer.mjs`、`previewHost.ts`、`unifiedSession.ts`、`Desktop.tsx`、新增 `stable-s01-t1-runtime.test.mjs` 与本文件。
- 与 S01-T2 的设计 Token 文件无重叠；集成前请按统一新基线复核 Rust 测试数、Node `test/*.test.mjs` 与 TypeScript 类型检查。
