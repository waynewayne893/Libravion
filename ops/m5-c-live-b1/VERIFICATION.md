# M5-C-LIVE-B1-COMPAT-001 · 验证记录

- 任务：`waynewayne893/Libravion#22`，Stage B-1 / remediation，Attempt 1，Executor MiniMax
- 固定输入：`634ebd8bc03fd62938bff0bd932ec0d6891a514a`（Tree `8bf22f0ebd857d35f76d6e4355f51110b947adf7`，Parent `b239785da5f0de77a35628121e265733c5ddd78a`）
- 分支：`minimax/m5-c-live-b1-compat`（独立 worktree）
- 风险级别：R2（仅离线研发，单 Attempt）

## 1. 已执行验证

| 项目 | 命令 | 结果 | 日志 |
| --- | --- | --- | --- |
| TypeScript | `npm run typecheck`（`tsc --noEmit`） | 退出码 0 | `01-typescript-typecheck.log` |
| Vite | `npm run build`（`tsc --noEmit && vite build`） | 退出码 0，1704 modules | `02-vite-build.log` |
| Node | `node --test`（17 个测试文件） | **85 pass / 0 fail** | `03-node-tests.log` |
| SQL | `python -B apps/desktop/src-tauri/tests/safety_sql.py` | **11/11 OK** | `04-safety-sql.log` |
| 离线测量 | `python ops/m5-c-live-b1/measure_effective_config.py`（合成运行目录） | 106 行、`required_disabled_total/ok = 59`、`session_compression = zstd`、`gate_pass = true` | `05-measure-synthetic.log` |

Node 85 项包含 `test/dsh-live.test.mjs` 与 `src-tauri/tests/desktop.test.mjs`（后者需要 `dist/index.html`，由本轮 Vite 构建产出）。

离线测量是**合成运行**：输入为按候选 Overlay 构造的 `effective.yml`，`--dump-config` 不装载插件、不求值 `!!js`。它验证的是测量脚本与门禁形状的一致性，不是真实 profile boot 的实测结果。主机侧字段（`libravion_host_zero_retention`、`dsh_native_private_content_storage`、`auxiliary_inference_disabled`）在合成输出中保持 `null`，由审批流程凭证据填写。

环境备注：本机全局 npm 损坏（`pacote/lib/util/cache-dir.js` 缺失），本轮使用下载到 worktree 外部临时目录的独立 npm 11.17.0 副本执行 `npm ci`；Vite 构建在默认 `%TEMP%` 下因 esbuild 临时文件删除被拒绝而失败，改用独立 `TMP`/`TEMP`/`TMPDIR` 目录后通过。两者都不改动系统安装。

## 2. 未执行验证与阻断

| 项目 | 状态 | 原因 |
| --- | --- | --- |
| `cargo test`（含 T-B1-01～T-B1-08） | not_run | 本机无 `cargo`/`rustc`/`rustup` |
| `cargo build --release --locked --offline` | not_run | 同上（仅缺 Rust 工具链；MSVC 与 Windows SDK 可用） |
| Windows Release EXE | not_run | 同上 |
| 隔离 GUI 冒烟 | not_run | 依赖 Release EXE |
| 真实 rc.3 profile boot / 有效配置实测 | not_run | 本轮禁止启动真实 DSH |

MSVC 核验（更正）：`vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64` 返回安装路径 `D:\HuaweiMoveData\Users\86191\Desktop\Libravion\B`（Visual Studio 生成工具 2022 / 17.14.37930.15）。该安装**可用**：`VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64\cl.exe` 与 `link.exe` 均存在，Windows SDK `10.0.26100.0` 位于 `C:\Program Files (x86)\Windows Kits\10\Lib`。本轮早期曾按空目录结论误判为「无 MSVC」，该结论已更正。

安装 Rust 工具链（rustup）属于系统软件变更，需 Human 明确授权；本轮未执行任何安装。生成工具与 SDK 无需安装。

## 3. 无编译器条件下的自审

对 804 行 Rust 改动逐文件复查（`dsh_acp.rs`、`gate.rs`、`mod.rs`、`tests.rs`、`dsh_native.rs`），发现并修复三处必然编译错误：

1. `dump_chat_only_overlay_for_measurement` 上重复的 `#[test]` 属性。
2. `check_dsh_home` 中 `seen: BTreeSet<&str>` 持有循环内 `PathBuf` 的借用，生命周期不合法；改为 `BTreeSet<String>`。
3. `junction()` 中 `Command::args` 数组混用 `&str` 与 `&Cow<str>`，类型不一致；改为统一 `&str`。

同时确认：`verify()` 通过 `evaluate_effective_chat_gate` 校验 `required_disabled_values`，因此 T-B1-01/02 的反例断言链路成立；`CHAT_ONLY_REQUIRED_DISABLED` 声明长度 59 与实际元素数一致且无重复；合成 peer 只写 workspace 计数文件、ledger 只写根目录 SQLite，严格的 sessions 规则不会破坏既有 `boot()` 流程；历史夹具不含 `session_private_content_disabled` 键，新门禁对基线夹具成立。

**以上为人工静态复查，不等于编译器验证。**

## 4. 下一轮最小验证矩阵

1. `cargo test --release --locked --offline -- --test-threads=1`，确认 T-B1-01～T-B1-08 与既有 Rust 回归。
2. `cargo build --release --locked --offline`，产出候选 EXE 并记录大小与 SHA-256。
3. `python ops/m5-c-live-b1/prepare_overlay.py`，由被测 Rust 代码导出 Overlay。
4. 零推理 B-1 实测：真实 profile boot 后确认 59 行布尔禁用、`pwsh-sandbox` 保持启用、`dsh-home` 仅 `profiles/acp` 四文件。
5. ACP `initialize → session/new → list → close → resume`，确认三层会话布局与 zstd 文件名。
6. Windows Medium IL 与 Job 生命周期复核。
7. 隔离 GUI 冒烟（`LIBRAVION_CODEX_EXE=C:\nonexistent\codex.exe`）。
