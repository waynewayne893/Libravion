# M5-C-LIVE-B1-COMPAT-FIX-002 · 验证记录

- 任务：`waynewayne893/Libravion#22`，Stage B-1 / remediation，Attempt 2，Executor MiniMax
- 固定输入：`0a0a7570ed9af1b45301119b756846fa5f22c3e6`（Tree `ab9914b0f73bc8312e74d7a0c8e27ca229e176cf`）
- 分支：`minimax/m5-c-live-b1-compat-fix-002`（独立 worktree）
- 契约：[独立复核](https://github.com/waynewayne893/Libravion/issues/22#issuecomment-7805272421)（REQUEST CHANGES）
- 风险级别：R2（仅离线研发，单 Attempt）

## 1. 已执行验证

| 项目 | 命令 | 结果 | 日志 |
| --- | --- | --- | --- |
| Rust 测试 | `cargo test --release --locked --offline -- --test-threads=1` | **204 passed / 0 failed / 1 ignored** | `07-cargo-test.log` |
| Release 构建 | `cargo build --release --locked --offline` | 退出码 0 | `08-cargo-build-release.log` |
| 候选 EXE | `apps/desktop/src-tauri/target/release/Libravion.exe` | 见交付报告 | — |
| 隔离 GUI 冒烟 | `LIBRAVION_CODEX_EXE=C:\nonexistent\codex.exe` | 进程存活、窗口标题 `Libravion`、产物留在隔离目录、无真实 Provider | `09-gui-smoke.log` |
| 修复前反例（受审输入 `0a0a7570`） | 一次性 worktree + 同一份断言 | **18 passed / 0 failed**，其中 c1–c7 七条缺陷断言全部成立 | `14-baseline-counterexamples.log` |
| 修复后反例（候选 `b68ebc92`） | 同一份断言 | **12 passed / 6 failed**：c1–c6 全部失败（缺陷行为已纠正），c7 仍成立（Live 门禁本就应拒绝旧摘要） | `15-candidate-counterexamples.log` |
| Node | `node --test`（17 个测试文件） | **85 pass / 0 fail** | `13-node-tests.log` |
| SQL | `python -B apps/desktop/src-tauri/tests/safety_sql.py` | **11/11** | — |
| TypeScript | `npm run typecheck` | 退出码 0 | `11-typescript-typecheck.log` |
| Vite | `npm run build` | 退出码 0，1704 modules | `12-vite-build.log` |
| Overlay 导出 | `prepare_overlay.py`（被测 Rust 代码写出） | 59 项禁用 + `pwsh-sandbox` 启用 | — |
| 测量链 | `measure_effective_config.py` 读取该真实 plan | `gate_pass=true`、106 行、零错误（**synthetic** 输入） | `fix002-measurement/normalized.json` |

## 2. 四类缺陷的修复与证据

### H1 运行期目录不变式

- `check_dsh_home(Phase)`：只有 Cold 允许空 `dsh-home`；Running 必须存在 `profiles/acp` 且四文件逐字节匹配。
- 业务 RPC（new、list 每页、resume、select、send）在调用前后逐次复核目录。
- 取消、连接、断开、状态与对账不受该门禁牵连。
- 反例：受审输入在 Running 下接受空 home（c1）；候选拒绝，且合成对端在 `initialize` 前移走 profile 时连接被拒、`dispatch-count = 0`。

### H2 配置证据契约

- 五层证据分离，测量只产出 Overlay 意图与 dump 静态检查，后三层恒为 `not_measured`。
- 宿主门禁绑定报告的 `effective_sha256`、`row_count`、`row_identity_sha256` 与被钉住的文件。
- permission 与 persistence 必须挂载；活动清单必须全空；上传明细与 `all_log_upload_disabled` 不得矛盾。
- 106 行 id↔包名、工具分类与服务提供关系由 `ops/m5-c-live-b1/rc3-row-identity.json` 钉住；测量不再按 ID 前缀判断工具行。
- 依赖图复核：对 rc.3 ASAR 内 388 个包的全部 `lib/**` 与 `src/**` 源文件扫描必需注入与提供关系，47 个启用行的必需服务全部可用（0 违规），`ptcRuntime` 由核心包 `dsh-ptc-runtime` 提供，`piAiProviders` 由宿主包 `dsh-cordis-host-runner` 的服务注册表提供。扫描结果已钉进 `ops/m5-c-live-b1/rc3-row-identity.json`。
- 反例：受审输入的门禁不看 permission 与 persistence 证据（c6）。

### H3 Windows 文件身份

- 拒绝 Windows 保留设备名（CON/PRN/AUX/NUL、COM1-9、LPT1-9）及扩展名、大小写与上标等价形式；隔离根条目纳入白名单。
- 通过可信句柄检查文件身份与链接数，多硬链接文件一律拒绝。
- 瞬时文件按 rc.3 源码：原子写 `session.v4.jsonl.zstd.<12 位小写 hex>.tmp`，迁移 `session.migration.<16 位小写 hex>.jsonl.zstd.tmp`。
- 反例：受审输入接受保留设备名与设备目录（c2、c3）、接受硬链接会话文件（c4）、接受四位 hex 的迁移 token 与自由形式 token（c5）。

### M1 历史契约

- `evaluate_r2_offline_gate` 保留 #21 的 R2 语义，历史夹具 `tests/r2-config-gate.isolated.json` 仍是完整正例。
- `evaluate_effective_chat_gate` 是 rc.3 Live 门禁，拒绝旧摘要；R2 入口不参与生产准入，也不让 Live 门禁降级。
- 反例：受审输入没有版本化 R2 入口，历史正例被改写成预期拒绝（c7，在候选上该断言仍成立，因为 Live 门禁本就应拒绝旧摘要；M1 的修复由版本化 R2 入口与恢复的历史正例证明）。

## 3. 下一轮零推理验证程序（本轮只准备）

- `ops/m5-c-live-b1/attempt2/PROGRAM.md` — 与候选 SHA、授权时间窗和全新隔离目录绑定的执行程序。
- `snapshot_runtime.py` — 目录快照：实测零保留设备名、零重解析点、零多链接文件。
- `acp_frame_log.py` — ACP 帧账本：实测 `prompt_count = 0`。
- `host_identity.ps1` — 宿主完整性标签：实测 `Medium Mandatory Level`（S-1-16-8192）。
- `synthetic_probe.mjs` — 用合成对端驱动上述程序。
- `B1-ATTEMPT2-PLAN.md` — 过时的工具链描述已更正，并补齐两进程 initialize/list/resume/close 与两次退出证明。

本轮未启动真实 DSH，推理次数为 0，生产 `APPROVED_MANIFEST_SHA256` 保持 `None`。
