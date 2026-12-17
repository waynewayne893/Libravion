# B-1 Attempt 2 · 零推理验证程序

本程序是**准备**给下一轮执行的，不在本轮运行真实 DSH。

## 绑定

- 最终候选：`<candidate sha>`（Tree `<tree>`），执行前写入 `evidence/candidate.json`，
  必须满足 `git status --porcelain` 为空且 `git rev-parse HEAD` 与绑定值一致。
- 授权时间窗：Human 授权消息的时间戳与到期时间写入 `evidence/authorization-window.json`；
  超出时间窗的证据一律作废。
- 全新隔离目录：`<run dir>`，不得复用 attempt 1 的任何目录；工作区、会话根、
  `DSH_HOME`、`DSH_AGENTS_HOME` 全部新建。
- 生产 `APPROVED_MANIFEST_SHA256` 保持 `None`。本程序不产生生产准入。

## 步骤（零 prompt）

| 步骤 | 动作 | 证据 |
| --- | --- | --- |
| 0 | 候选身份与工作树洁净度 | `evidence/candidate.json` |
| 1 | 安装盘点：递归枚举安装目录全部文件（含 unpacked ASAR 与 side-by-side DLL），记录相对路径、大小、SHA-256；必须与候选 approval 的 `dependencies` 逐项一致，**不允许通配豁免** | `evidence/install-inventory.json` |
| 2 | 宿主与子进程完整性级别 | `evidence/host-identity.json`（`host_identity.ps1`） |
| 3 | 受控启动：按候选 launch plan 启动，记录进程树、Job 对象与启动参数 | `evidence/process.json` |
| 4 | 配置证据：Overlay 由被测 Rust 代码导出（`prepare_overlay.py`），随后 `--dump-config` 得到 `effective.yml`，再由 `measure_effective_config.py --evidence-kind dump-static` 归一化 | `evidence/overlay.yml`、`evidence/effective.yml`、`evidence/normalized.json` |
| 5 | 目录快照：`snapshot_runtime.py` 对隔离根与 `dsh-home` 取快照 | `evidence/snapshot-home.json`、`evidence/snapshot-root.json` |
| 6 | 第一进程 ACP：`initialize → session/new → session/list → session/close` | `evidence/acp-frames-1.jsonl`、`evidence/acp-ledger-1.json` |
| 7 | 第二进程 ACP：**第二个进程也必须 initialize**，再 `session/list → resume 同一 ID → session/close` | `evidence/acp-frames-2.jsonl`、`evidence/acp-ledger-2.json` |
| 8 | 两次退出与所有权证明：两个进程的退出码、Job 清零、无残留进程与句柄 | `evidence/ownership.json` |

## 判定

- `acp_frame_log.py` 的 `prompt_count` 必须为 **0**：程序必须能证明没有任何
  `session/prompt` 帧到达对端。
- `snapshot_runtime.py` 的 `reserved_device_names`、`reparse_points` 与
  `multi_link_files` 必须为空。
- `normalized.json` 的五层证据中，第 3～5 层（profile boot、ACP 运行、生产准入）
  在本程序中仍为 `not_measured`，必须由独立复核与人工验收补齐。
- 只有 1～8 全部满足且独立复核通过，才可讨论 Live 准入。

## 禁止

真实推理、真实 Provider、读取秘密、修改全局配置或正式数据库、权限绕过、
Engineering Write 准入、合并 main、发布。

## 本轮准备状态

程序已写好并用**合成对端**验证（见 `attempt2/synthetic/`）：
`snapshot_runtime.py`、`acp_frame_log.py` 与 `host_identity.ps1` 均能对隔离目录与
ACP 帧流产出结构化证据。本轮没有启动真实 DSH，没有产生任何推理。
