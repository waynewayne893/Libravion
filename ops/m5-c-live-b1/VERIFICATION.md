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
| 离线合成测量 | `python ops/m5-c-live-b1/measure_effective_config.py`（合成运行目录） | 106 行、`required_disabled_total/ok = 59`、`session_compression = zstd`、`gate_pass = true` | `05-measure-synthetic.log` |
| crates 依赖 | `cargo fetch --locked` | 退出码 0 | `06-cargo-fetch.log` |
| Rust 测试 | `cargo test --release --locked --offline -- --test-threads=1` | **193 passed / 0 failed / 1 ignored** | `07-cargo-test.log` |
| Release 构建 | `cargo build --release --locked --offline` | 退出码 0 | `08-cargo-build-release.log` |
| 候选 EXE | `apps/desktop/src-tauri/target/release/Libravion.exe` | 13,171,712 字节，SHA-256 `bee6f3e7f0ed386ee0d6df44ea95a828ffaf54889da72f913cb4ea8f882e357a` | — |
| 隔离 GUI 冒烟 | `LIBRAVION_CODEX_EXE=C:\nonexistent\codex.exe` | 进程存活、窗口标题 `Libravion`、隔离目录内生成 `workspace-v1/workspace.sqlite3` 与 WebView2 配置、无真实 Provider | `09-gui-smoke.log` |
| 修复前反例（基线） | 基线 worktree `634ebd8b` 上运行同一份断言 | **14 passed / 0 failed**（三条基线缺陷断言全部成立） | `10-baseline-counterexamples.log` |
| 修复后反例（候选） | 候选 worktree `e9f1a960` 上运行同一份断言 | **11 passed / 3 failed**（三条断言全部失败 = 行为已纠正） | `11-candidate-counterexamples.log` |
| Overlay 由被测代码导出 | `python ops/m5-c-live-b1/prepare_overlay.py` | 成功：59 项禁用、`pwsh-sandbox` 启用、Overlay SHA-256 `ef1478a7a986ea92aa8bef50fac7b34ec350077bf5186fb22bdca7ee7dcf798f` | `12-measure-from-real-plan.log` |
| 测量链闭环 | `measure_effective_config.py` 读取**上面这份真实 plan** | `gate_pass = true`、106 行、无错误 | `12-measure-from-real-plan.log` |

T-B1-01～T-B1-08 全部在 `07-cargo-test.log` 中实际执行并通过（`dsh_live::tests::t_b1_01` … `t_b1_08`）。1 项 ignored 是需本机真实 DSH 安装的只读 ASAR 探测，与既有基线一致。

Node 85 项包含 `test/dsh-live.test.mjs` 与 `src-tauri/tests/desktop.test.mjs`（后者需要 `dist/index.html`，由本轮 Vite 构建产出）。

离线测量是**合成运行**：输入为按候选 Overlay 构造的 `effective.yml`，`--dump-config` 不装载插件、不求值 `!!js`。它验证的是测量脚本与门禁形状的一致性，不是真实 profile boot 的实测结果。主机侧字段（`libravion_host_zero_retention`、`dsh_native_private_content_storage`、`auxiliary_inference_disabled`）在合成输出中保持 `null`，由审批流程凭证据填写。

### 环境备注（均可回溯）

- 全局 npm 损坏（`pacote/lib/util/cache-dir.js` 缺失）→ 使用下载到 worktree 外部临时目录的独立 npm 11.17.0 副本执行 `npm ci`，不改动系统安装。
- Vite 在默认 `%TEMP%` 下因 esbuild 临时文件删除被拒而失败 → 指向独立 `TMP`/`TEMP`/`TMPDIR` 后通过。
- 本会话进程为低完整性级别，无法写 `C:\Users\86191\.cargo`（rustup 首次安装报 os error 5）→ 经 Human 授权后把 `CARGO_HOME`/`RUSTUP_HOME` 放在工作区内，并以 `--no-modify-path` 保持系统 PATH 不变。
- rustup 自带下载器在 78 MB 的 `rustc-1.100.1-x86_64-pc-windows-msvc.tar.xz` 上超时 → 按官方 channel manifest 用 curl 断点续传该组件，SHA-256 与 manifest 完全一致后装入干净的 `RUSTUP_HOME`。最终工具链：rustc 1.100.1 (20ddd0171 2026-11-25)。
- MSVC 与 Windows SDK 本机可用：VS 生成工具 2022（17.14.37930.15）、MSVC 14.44.35207（`cl.exe`/`link.exe`）、Windows SDK 10.0.26100.0。本轮早期曾误判为「无 MSVC」，该结论已更正。
- 候选 EXE 由低完整性级别进程构建并启动；该哈希只覆盖本次构建，复核者以 Medium IL 重建可能得到不同字节。

## 2. 修复前后反例

反例断言写在同一份文件里，依次在两个一次性 worktree 上运行：基线 `634ebd8b` 与候选 `e9f1a960`。断言描述的是**基线的错误行为**，因此在基线上必须全部通过、在候选上必须全部失败。

| 反例 | 基线 `634ebd8b` | 候选 `e9f1a960` |
| --- | --- | --- |
| C1 基线拒绝正确的 rc.3 profile home（`dsh-home/profiles/acp` 四个真实文件） | 通过 → 缺陷成立 | **失败** → 候选接受真实 profile home |
| C2 基线接受 rc.3 拒绝的扁平会话布局（`sessions/one.jsonl`） | 通过 → 缺陷成立 | **失败** → 候选拒绝扁平布局 |
| C3 基线门禁无法区分布尔与 `!!js` 表达式（逐行证据为 `"!!js true"` 仍通过） | 通过 → 缺陷成立 | **失败** → 候选拒绝表达式值 |

反例文件只存在于两个一次性 worktree（`baseline/`、`after/`），不进入候选树，也不在候选中留下痕迹。

## 3. 编译期发现并修复的缺陷

人工逐行复查 804 行 Rust 后仍遗漏 4 项，由编译器发现：

1. `dsh_acp.rs` `required_disabled_values` 循环 `values.get(*id)` 多余解引用 → `values.get(id)`。
2. `dsh_acp.rs` `required_enabled_values` 循环同一问题 → `values.get(id)`。
3. `gate.rs` `check_dsh_home` 中 `seen` 已改为 `BTreeSet<String>`，但插入仍传入 `&str` → `leaf.to_string()`。
4. `dsh_acp.rs` 插入新测试时把既有 `chat_only_launch_plan_requires_installation_metadata` 的 `#[test]` 属性顶掉，该测试不再运行（计数 192 而非 193）→ 恢复属性。

结论：**逐行人工自审不足以替代编译验证。** 执行者的自审与自测 PASS 只作执行记录（DB-02 `execution` 轴），不构成独立复核（`review` 轴）。

人工自审先前已修正、编译器亦确认无错的 3 项：重复的 `#[test]` 属性、`BTreeSet<&str>` 借用生命周期、`Command::args` 数组元素类型不一致。

### ops 脚本缺陷（工具链就绪后运行脚本时暴露）

`prepare_overlay.py` 首次运行时把「没有 `disabled` 键的行」（acp、credentials、sandbox-policy 等纯 config 行）判为「非布尔 disabled 值」而拒绝。该不变式本身是错的，已改为「**带** `disabled` 键的行必须是布尔」。修正后脚本成功导出 Overlay 并写出 plan.json。这是执行者脚本的缺陷，不是候选代码的缺陷。

## 4. 未执行验证

| 项目 | 状态 | 原因 |
| --- | --- | --- |
| 真实 rc.3 profile boot 与有效配置实测 | not_run | 本轮禁止启动真实 DSH |
| 原生会话三层布局实测 | not_run | 同上；布局仍是静态源码候选规则 |
| ACP `initialize → new → list → close → resume` | not_run | 同上 |
| Windows Medium IL 与 Job 生命周期实测 | not_run | 同上 |
| 独立复核 | pending | 由 Issue #22 契约指定的复核方执行，执行者不得代替 |
| Human 验收 | pending | 不能由执行者自行宣布 |

## 5. 下一轮最小验证矩阵

1. `cargo test --release --locked --offline -- --test-threads=1`（本轮已通过，可作基线）。
2. `cargo build --release --locked --offline`（本轮已通过，可作基线）。
3. `python ops/m5-c-live-b1/prepare_overlay.py`，由被测 Rust 代码导出 Overlay。
4. 零推理 B-1 实测：真实 profile boot 后确认 59 行布尔禁用、`pwsh-sandbox` 保持启用、`dsh-home` 仅 `profiles/acp` 四文件。
5. ACP `initialize → session/new → list → close → resume`，确认三层会话布局与 zstd 文件名。
6. Windows Medium IL 与 Job 生命周期复核。
7. 隔离 GUI 冒烟（本轮已通过，可作基线）。
