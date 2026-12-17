# B-1 Attempt 2 · 零推理验证方案（待 Human 另行授权）

本方案只准备执行条件，**不启动真实 DSH、不调用 Provider**。执行前必须取得针对本候选 SHA 的单独授权与时间窗。

## 0. 前置

- 候选：minimax/m5-c-live-b1-compat 的固定 SHA（见交付报告），Tree 与 Parent 一并记录。
- 宿主：正常可信 Windows 宿主，Medium IL、未提权；测量脚本自身先做 host.json 门禁。
- 安装：0.3.0-rc.3，EXE d04b9c2b…dcb2、resources/app.asar ce00d0e1…3917，签名指纹 84032578657219876E273E0D1BD303CFE1B82E6F；版本与哈希必须现场读回，漂移即停。
- 全量安装盘点（8,036 文件 / 948 目录）保持逐文件 SHA-256 校验，不得引入 *.log 或 app.asar.unpacked 通配符豁免；dsh-cua-windows.log 继续按精确哈希纳入。
- B-1/B-2 期间不得并发运行 Desktop CUA。

## 1. 步骤

1. 隔离目录预检：workspace、sessions、agents-home、dsh-home 为空且非重解析点；overlay/ 仅 chat-only.override.yml。
2. Overlay 生成：python ops/m5-c-live-b1/prepare_overlay.py --run <run> --credential-ref <路径字符串> --model deepseek-flash --commit <sha>。Overlay 由被测 Rust 代码写出，脚本只做不变量校验；凭据只引用路径，不读取内容。
3. 零推理配置导出：以 --profile acp --dump-config --patch <overlay>、stdin=NUL 运行一次；挂起创建 → KILL_ON_JOB_CLOSE Job → 映像路径校验 → Medium IL 校验 → 恢复；记录 process.json（退出码、根进程信号、Job 计数）。
4. 有效配置测量：python ops/m5-c-live-b1/measure_effective_config.py --run <run> --plan <run/plan.json> --out <evidence>。期望 gate_pass=true、required_disabled_ok=59、session_compression=zstd、api_route_disabled=true、all_log_upload_disabled=true。
5. 目录快照：记录 dsh-home/、agents-home/、workspace/、sessions/ 完整树与逐文件 SHA-256。期望 dsh-home 仅 profiles/acp/ 四文件且 4/4 哈希匹配；若出现 storages/、attachments/、node_modules 或 home 级 cordis.patch.yml 即为 BLOCKED 证据。
6. ACP 零推理序列（不发送 session/prompt）：initialize → session/new → session/list → close → Job ActiveProcesses=0 → 新进程 session/resume（0 prompt）→ close。记录 protocol.json：帧计数、prompt_calls=0、provider_inference=UNKNOWN、billing=UNKNOWN。
7. 会话布局实测：在第 6 步每个静止点记录 sessions/ 树，确认 <projectKey(cwd)>/<encodeSegment(id)>/session.v4.jsonl.zstd 与 session.lock；记录 .tmp 瞬时文件的出现与消失时点，用于确认 Phase::Running 规则。
8. configOptions 原始结构：记录模型组是否仅 deepseek-account、reasoning_effort 可选值，与 AcpConfigCatalog 的严格校验是否一致（rc.3 切换模型时的 efforts 漂移按保守隔离处理）。
9. Job 生命周期：进程退出后确认 ActiveProcesses=0、TotalTerminatedProcesses 与 root_signaled；再确认无同名残留进程。

## 2. 判定

- 全部通过：把 normalized.json、layout.json、process.json、protocol.json 与逐项 SHA-256 清单交独立复核；仍不等于 Live 准入。
- 任一不符：保留证据、立即停止、不重试、不改候选源码，按 DB-01 记 blocked。

## 3. 本轮无法在本机完成的原因

本机没有任何 Rust 工具链（cargo/rustc/rustup 均不存在），因此候选的 Rust 测试与 Windows Release 构建未在本机执行；prepare_overlay.py 依赖 cargo test。测量脚本 measure_effective_config.py 已用真实 rc.3 dump + 合成 Overlay 离线验证可运行。
