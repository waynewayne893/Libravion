# B-1 Attempt 2 · 零推理实测方案（待 Human 另行授权）

本方案只准备执行条件，**不启动真实 DSH、不调用 Provider**。执行前必须取得针对本候选 SHA 的单独授权与时间窗。

> 勘误（Attempt 2 修订）：上一版本第 3 节写有「本机没有任何 Rust 工具链……未在本机执行」，
> 该描述已过时。本机 rustc 1.100.1 (20ddd0171 2026-11-25)、MSVC 14.44.35207 与 Windows SDK
> 10.0.26100.0 均可用，离线 Release 测试与构建已实际完成并留有日志与候选 EXE。
> **工具链可用不等于 Medium IL**：宿主与子进程的完整性级别必须由程序单独测量并记录。

执行入口、证据清单与判定表见 [attempt2/PROGRAM.md](attempt2/PROGRAM.md)。

## 0. 前置

- 候选：minimax/m5-c-live-b1-compat-fix-002 的固定 SHA（见交付报告），Tree 与 Parent 一并记录；`git status --porcelain` 必须为空。
- 授权时间窗：Human 授权时间戳与到期时间写入 `evidence/authorization-window.json`。
- 全新隔离目录，不复用 attempt 1 的任何路径。
- 宿主：正常可信 Windows 宿主，Medium IL、未提权；测量脚本自身先做 host-identity 门禁（`attempt2/host_identity.ps1`）。
- 安装：0.3.0-rc.3，EXE d04b9c2b…dcb2、resources/app.asar ce00d0e1…3917，签名指纹 84032578657219876E273E0D1BD303CFE1B82E6F；版本与哈希必须现场读回，漂移即停。
- 全量安装盘点（8,036 文件 / 948 目录）保持逐文件 SHA-256 校验，不得引入 *.log 或 app.asar.unpacked 通配符豁免；dsh-cua-windows.log 继续按精确哈希纳入。
- B-1/B-2 期间不得并发运行 Desktop CUA。
- 生产 `APPROVED_MANIFEST_SHA256` 保持 `None`；本方案不产生生产准入。

## 1. 步骤

1. 隔离目录预检：workspace、sessions、agents-home、dsh-home 为空且非重解析点；overlay/ 仅 chat-only.override.yml。
2. Overlay 生成：`python ops/m5-c-live-b1/prepare_overlay.py --run <run> --credential-ref <路径字符串> --model deepseek-flash --commit <sha>`。Overlay 由被测 Rust 代码写出，脚本只做不变量校验；凭据只引用路径，不读取内容。
3. 零推理配置导出：以 `--profile acp --dump-config --patch <overlay>`、stdin=NUL 运行一次；挂起创建 → KILL_ON_JOB_CLOSE Job → 映像路径校验 → Medium IL 校验 → 恢复；记录 process.json（退出码、根进程信号、Job 计数）。
4. 有效配置测量：`python ops/m5-c-live-b1/measure_effective_config.py --run <run> --plan <run/plan.json> --out <evidence> --evidence-kind dump-static`。期望 gate_pass=true、required_disabled_ok=59、session_compression=zstd、api_route_disabled=true、all_log_upload_disabled=true、permission_enabled=true、persistence_enabled=true、unknown_active_rows 为空，且报告的 effective_sha256 与 row_identity_sha256 与被钉住的文件一致。
5. 目录快照：`python attempt2/snapshot_runtime.py --root <dsh-home> --out <evidence>/snapshot-home.json`。期望仅 profiles/acp 四文件且 4/4 哈希匹配、零保留设备名、零重解析点、零多链接文件；出现 storages/、attachments/、node_modules 或 home 级 cordis.patch.yml 即为 BLOCKED 证据。
6. ACP 零推理序列（不发送 session/prompt）：**第一进程** initialize → session/new → session/list → close → Job ActiveProcesses=0；**第二进程也必须 initialize**，再 session/list → resume 同一 ID → close。帧全部落盘后由 `python attempt2/acp_frame_log.py` 生成账本，记录帧计数、prompt_calls=0、provider_inference=UNKNOWN、billing=UNKNOWN。
7. 会话布局实测：在第 6 步每个静止点记录 sessions/ 树，确认 `<projectKey(cwd)>/<encodeSegment(id)>/session.v4.jsonl.zstd` 与 session.lock；记录 .tmp 瞬时文件的出现与消失时点，用于确认 Phase::Running 规则（原子写 12 位小写 hex、迁移 16 位小写 hex）。
8. configOptions 原始结构：记录模型组是否仅 deepseek-account、reasoning_effort 可选值，与 AcpConfigCatalog 的严格校验是否一致（rc.3 切换模型时的 efforts 漂移按保守隔离处理）。
9. Job 生命周期与所有权：两个进程退出后分别确认 ActiveProcesses=0、TotalTerminatedProcesses 与 root_signaled，再确认无同名残留进程与残留句柄。

## 2. 判定

- 全部通过：把 normalized.json、snapshot-*.json、acp-ledger-*.json、process.json、ownership.json 与逐项 SHA-256 清单交独立复核；仍不等于 Live 准入。
- 任一不符：保留证据、立即停止、不重试、不改候选源码，按 DB-01 记 blocked。

## 3. 本轮状态

工具链已具备，候选的 Rust 测试与 Windows Release 构建已在本机执行并留有日志。
`attempt2/` 下的快照器、帧账本与完整性记录器已写好并用**合成对端**验证；真实 DSH 未启动，
推理次数为 0，生产准入仍为 BLOCKED。
