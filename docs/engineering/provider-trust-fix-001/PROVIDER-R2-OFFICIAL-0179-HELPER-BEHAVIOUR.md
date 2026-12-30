# PROVIDER-R2-OFFICIAL-0179-HELPER-BEHAVIOUR.md

**任务**：`LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Phase B-2 补充研究 · 第 1 项
**主题**：官方 Codex **0.179.0** 的辅助进程与「脱离会话」行为核验
**执行者**：MiniMax Code · M3.1 Flash
**性质**：**只读研究**。未启动任何 Provider、未执行任何认证或模型请求、未修改任何生产代码。
**证据分级**：**`[F]` = 已验证事实**（本地官方包只读检查，或精确标签的公开源码逐行引用）；**`[H]` = 假设**（未验证，不得作为结论使用）。

---

## 0. 取证方法与版本锚定

| 项 | 值 |
|---|---|
| 本地官方包（只读） | `/Library/Application Support/Libravion/providers/codex/0.179.0`（`codex-package.json` → `"version": "0.179.0"`，`"target": "aarch64-apple-darwin"`） |
| 公开源码标签 | `rust-v0.179.0` → tag 对象 `d87013953bd3d917a546894a1c92ad5926d7f200`（`git/ref/tags/rust-v0.179.0` 回读） |
| 源码树规模 | 11,273 个文件（`https://codeload.github.com/openai/codex/tar.gz/refs/tags/rust-v0.179.0`） |
| 版本一致性核验 | 源码 `codex-rs/Cargo.toml:183` → `version = "0.179.0"`，与本地包版本**逐字一致** `[F]` |
| 引用格式 | `openai/codex@rust-v0.179.0 → <path>:<line>` |
| 本地取证方式 | 只读：目录列举、`nm -u`（未定义符号表）、二进制字节扫描、官方 `codex-package.json` 读取 |

**本地官方包清单 `[F]`**

| 文件 | 大小 | 备注 |
|---|---|---|
| `bin/codex` | 298,985,840 B | `codex-package.json` 声明的 `entrypoint` |
| `bin/codex-exec-server` | 67,683,232 B | `codex-package.json` 声明的 `execServer` |
| `bin/codex-code-mode-host` | 59,678,976 B | **包内存在但未被清单声明** |
| `codex-path/rg` | — | 随包提供的 ripgrep |
| `codex-resources/voice/*` | — | 语音资源 |

---

## 1. 结论摘要

1. **0.179.0 确实存在「脱离父会话」的机制**：`setsid()` 新建会话，且在 macOS 上**关闭全部继承的文件描述符** `[F]`。
2. **该机制在生产代码中只能经由四个受 feature 开关控制的入口到达** `[F]`。
3. **Libravion 的锁定配置恰好把这四个开关全部关闭** `[F]` —— 这是本轮最重要的可核验事实。
4. **但「关闭开关」只证明配置意图，不证明运行时事实**；且 0.179.0 的 feature 键表与 Libravion 的锁定清单存在**两处不一致**（见 §5），需要登记为遗留问题 `[F]`。
5. **R-ESCAPE 在当前架构下并未被闭合**：上述结论只覆盖「进程逃逸的**触发面**」，不覆盖危害本身（契约 H-1..H-4 仍无解）`[F]`。

---

## 2. 会话逃逸机制（`setsid`）的精确定位 `[F]`

### 2.1 机制本体

`openai/codex@rust-v0.179.0 → codex-rs/utils/pty/src/process_group.rs`：

- 模块文档（第 1–17 行）逐条声明：
  - `set_process_group` 在 `pre_exec` 中调用，使子进程**拥有自己的进程组**；
  - `detach_from_tty` **启动一个新会话**，使非交互子进程不继承控制终端；
  - `kill_process_group_by_pid` 针对**整组**（子进程/孙进程）；
  - `set_parent_death_signal` **仅 Linux**。
- 实现（同文件约第 60–70 行）：`detach_from_tty()` 调用 `libc::setsid()`；若返回 `EPERM` 则回退到 `set_process_group()`。

### 2.2 生产代码中的调用点

| 调用点 | 条件 | 归属能力 |
|---|---|---|
| `codex-rs/core/src/spawn.rs:114` `let detach_from_tty = matches!(stdio_policy, StdioPolicy::RedirectForShellTool);` → `:118-119` 调用 `detach_from_tty()` | **仅** `StdioPolicy::RedirectForShellTool`（`spawn.rs:29-32` 定义 `StdioPolicy::{RedirectForShellTool, Inherit}`） | shell 工具 / 统一执行 |
| `codex-rs/utils/pty/src/child_command.rs:313-328` `ProcessMode::NewSession` → `detach_from_tty()` | `ProcessMode::NewSession` | PTY 子命令（shell 工具 TTY 形态） |
| `codex-rs/utils/pty/src/pipe.rs:160` `.process_mode(ProcessMode::NewSession)` | pipe 路径 | PTY pipe（shell 工具） |
| `codex-rs/core/src/shell_snapshot.rs:1127` `.process_mode(ProcessMode::NewSession)` | shell 快照 | `shell_snapshot` feature |
| `codex-rs/hooks/src/engine/command_runner.rs:522` `.process_mode(ProcessMode::NewSession)` | hooks 命令执行器 | `hooks` feature |

（非测试代码中的 `ProcessMode::NewSession` 调用点全集见 `codex-rs` 全树 grep；测试代码中的调用不计入生产路径。）

### 2.3 与 Libravion 观测面的关系 `[F]`

`spawn.rs:130-132`（macOS 分支）：`codex_utils_pty::pty::close_inherited_fds_except(&[])` → **关闭除白名单外的全部继承 fd**。

这意味着：若上述任一路径被触发，逃逸子进程会同时满足 R-ESCAPE 的 (b)(c)(d) 三条——
关闭继承的 fd（管道证据 E3 被绕过）、脱离进程组（组探测 E2 被绕过）、
且在 D2 允许的元数据下与其它进程不可区分。

> 这与 Libravion 在 B-1 复现的 `chat-detached` fixture（detached + `stdio:'ignore'`）**观测签名与干净关闭逐字段相同**的现象一致：`apps/desktop/src-tauri/tests/stdio-fixture.mjs` 的 detached 模式与本节的机制描述一致。

---

## 3. 四个入口的 feature 门控 `[F]`

| 入口 | 门控条件 | 源码引用 |
|---|---|---|
| shell 工具注册 | `if !features.enabled(Feature::ShellTool) \|\| matches!(context.model_info.shell_type, ConfigShellToolType::Disabled) { return; }` | `codex-rs/core/src/tools/spec_plan.rs:1516-1523` |
| feature 键名 | `key: "shell_tool"` | `codex-rs/features/src/lib.rs:1324` |
| hooks 引擎 | `Feature::CodexHooks` → `key: "hooks"`，`stage: Stage::Stable`，**`default_enabled: true`** | `codex-rs/features/src/lib.rs:1734-1739` |
| code mode 宿主 | `code_mode`、`code_mode_host` feature | `codex-rs/features/src/lib.rs:1072-1074` |

**关键推论 `[F]`**：`hooks` 在 0.179.0 中**默认开启**，而 hooks 的命令执行器使用 `ProcessMode::NewSession`。
若不显式关闭，官方默认会在会话中具备一个**新建会话**的子进程入口。

---

## 4. Libravion 锁定配置的实际效果 `[F]`

`apps/desktop/src-tauri/src/native/chat/home.rs`：

- `LOCKED_DISABLED_FEATURES`（第 22 行起，共 **30** 个键）→ 渲染为 `[features]` 段下的 `key = false`（第 231–234 行）。
- 渲染目标：`$CODEX_HOME/config.toml`（`render_locked_config`，第 207 行起）。
- 相关键：`shell_tool`、`unified_exec`、`unified_exec_tty`、`shell_snapshot`、`hooks`、`plugin_hooks`、
  `code_mode`、`code_mode_host`、`code_mode_only`、`code_mode_prewarm`、`computer_use`、`browser_use`、
  `apply_patch_freeform`、`apps`、`plugins`、`plugin_discovery_prefetch`、`remote_plugin`、`multi_agent_v2`、
  `image_generation`、`in_app_browser`、`view_image`、`sleep_tool`、`standalone_web_search`、`in_app_updates`。

**结论 `[F]`**：§2.2 的**四个生产入口全部**落在 Libravion 已关闭的 feature 之下。

### 4.1 配置无法被旁路 `[F]`

| 旁路面 | 核验 |
|---|---|
| CLI `-c` 覆盖 | Libravion 以 `["app-server", "--stdio"]`（`native.rs:534`）或 `["app-server", "--stdio", "--strict-config"]`（`h1_probe.rs:13`、`h3_probe.rs:25`）启动官方，**不含任何 `-c` 覆盖** |
| 协议层重开 feature | `thread/start` 请求体（`policy.rs:113-127`）只发送 `dynamicTools: []`、`environments: []`、`isolatedDynamicTools: true`、`ephemeral: true`、`approvalPolicy: "never"`、`sandbox: "read-only"`；**不含 `tools` 字段**，且官方 `UserSavedConfig.tools`（`app-server-protocol/src/protocol/v1.rs:228`）只含 `web_search`，与内置工具开关**无关** |
| 配置路径 | 官方从 `$CODEX_HOME` 解析配置（`codex-rs/core/src/config/mod.rs:5650-5655` 区域）；Libravion 以 `CODEX_HOME` 指向每代专属 home |
| 严格模式 | `--strict-config` 使官方对非法配置**拒绝启动** |
| 未知键容忍 | `FeaturesToml` 无 `deny_unknown_fields`（`codex-rs/features/src/lib.rs:1066-1068`），未知 feature 键被**静默忽略**（见 §5） |

---

## 5. 发现的**不一致**（遗留问题，未修复）`[F]`

将 Libravion 的 30 个禁用键与官方 0.179.0 的 feature 键表（`codex-rs/features/src/lib.rs`，共 **252** 个已知键）逐一比对：

| Libravion 键 | 在 0.179.0 中 | 影响 |
|---|---|---|
| `codex_hooks` | **不存在** | 该 `= false` 行被**静默忽略**。**无当前影响**：真正的 hooks feature 键是 `hooks`（`features/src/lib.rs:1736`），Libravion 已单独关闭 `hooks` ✓ |
| `memory_tool` | **不存在** | 该 `= false` 行被**静默忽略**。**无当前影响**：0.179.0 的工具注册表中**不存在 memory 工具**，与记忆相关的唯一 feature 键是 `external_agent_memory_import` |

**风险登记（不修复，仅记录）**：
1. 这两行是**无害的冗余**，但它们制造了「配置已覆盖全部能力」的**错误安全感**——一个只看配置文本的审计者会以为存在 `memory_tool` 与 `codex_hooks` 两个受控开关。
2. **未来升级风险**：若官方后续版本引入同名键，语义会**静默改变**（从「无操作」变成「真的关闭」），反之若官方**移除**同名键，也会静默退化。配置与官方 feature 表之间**没有自动一致性检查**。
3. 本轮**不修改**生产代码（授权明文），因此仅登记。

---

## 6. 辅助可执行文件的性质 `[F]` / `[H]`

| 项 | 结论 | 依据 |
|---|---|---|
| `codex-exec-server` 的角色 | **独立执行的远程执行器**：`codex-rs/exec-server-cli/src/lib.rs` 的 `run_standalone()`；`scripts/start-codex-exec.sh` 通过 SSH 在远端启动它并监听 `8765` 端口 | `exec-server-cli/src/lib.rs`、`scripts/start-codex-exec.sh` |
| 传输形态 | stdio 或 websocket | `codex-rs/exec-server/src/server/transport.rs:162,194`（"listening on stdio" / "listening on ws://…"） |
| 辅助模式的实现方式 | **同一可执行文件按 argv[0] 再执行分派**：`codex-rs/arg0/src/lib.rs` 定义 `Arg0DispatchPaths`（`codex_self_exe` 等），`codex-rs/cli/src/main.rs:1092`、`codex-rs/app-server/src/main.rs:91`、`codex-rs/exec-server-cli/src/lib.rs:28` 均调用 `arg0_dispatch_or_else` | 同左 |
| 本地 `app-server --stdio` 会话是否派生 `codex-exec-server` 子进程 | **`[H]` 未证实**：全树未找到该**生产**派生点（仅见测试与独立 CLI）；不排除由 `code_mode` 等路径派生 | — |
| `code-mode-host` 是否为独立派生进程 | **`[F]` 是**（独立二进制，`code-mode-host` feature 默认路径下由 code mode 派生）；但 Libravion 关闭了该 feature `[F]` | `features/src/lib.rs:1074` + Libravion 锁定配置 |

### 6.1 本地官方二进制的**能力**核验（只读，`nm -u`）`[F]`

| 二进制 | 导入的会话/进程相关符号 |
|---|---|
| `codex` | `_setsid`、`_setpgid`、`_posix_spawn`、`_posix_spawnattr_setpgroup`、`_posix_spawnp`、`_fork`、`_waitpid`、`_proc_pidinfo`、`_kill` |
| `codex-exec-server` | 同上 |
| `codex-code-mode-host` | **无** `_setsid` / `_setpgid` / `_fork` / `_posix_spawn*`；仅 `_waitpid`、`_pthread_kill` |

**必须严格区分 `[F]` 与 `[H]`**：符号表证明**链接代码中存在该能力**，**不**证明某条具体启动路径会调用它。
调用点的判定必须来自 §2.2 的源码引用。

---

## 7. 对 R-ESCAPE 的净结论

| 命题 | 状态 |
|---|---|
| 官方 0.179.0 具备「新建会话 + 关闭继承 fd」的逃逸能力 | **`[F]` 已验证**（§2.1、§2.3） |
| 该能力在生产代码中只能经四个 feature 门控入口到达 | **`[F]` 已验证**（§2.2、§3） |
| Libravion 的锁定配置关闭了这四个开关 | **`[F]` 已验证**（§4） |
| 配置无法被 CLI、协议或环境旁路 | **`[F]` 已验证**（§4.1） |
| 因此「逃逸后代」在**当前锁定配置**下**不可被触发** | **`[H]` 强假设**：依赖 §4 的配置在**运行时**被官方如实加载并生效；本轮**未**做真机验证（无 Provider 操作授权） |
| 即使逃逸不可触发，三类危害（认证能力残留 / 账本外请求与计费 / 共享 `codex-home` 污染）仍**不可充分验证** | **`[F]`**（契约 §3.4 H-1..H-4，H-5：无证据形态可满足） |
| 因此 Official 租约释放仍**不可授权** | **`[F]`**（契约 L-5 / I-21） |

---

## 8. 未决问题（交人类与战略层裁决）

1. **「配置意图」到「运行时事实」的缺口**：本轮证明了配置文本与官方 feature 表的对应关系，但**未**证明运行时确实按此加载。真机核验属 AUTH-B3。
2. **两处无效键**（`codex_hooks`、`memory_tool`）：是否清理、是否引入「配置键 ↔ 官方 feature 表」的一致性校验，属独立决策（本轮不改生产代码）。
3. **升级回归**：官方升级时 feature 键增删**不会**被 Libravion 察觉；是否引入锁版本的 feature 表快照，属独立决策。
4. **`exec-server` 在本地会话中的角色**：仍为 `[H]`，需真机或官方文档确认。
5. **R-ESCAPE 的危害面**：本轮**不改变** H-5 结论；B-4 的可裁决证据基础仍不存在。

---

## 9. 引用与可复现命令

```text
# 精确标签
git ls-remote https://github.com/openai/codex refs/tags/rust-v0.179.0
# 源码树（只读下载）
curl -sL -o codex.tar.gz https://codeload.github.com/openai/codex/tar.gz/refs/tags/rust-v0.179.0
# 关键引用点
grep -rn "detach_from_tty"            codex-rs --include=*.rs
grep -rn "ProcessMode::NewSession"     codex-rs --include=*.rs | grep -v _tests
grep -n  "Feature::ShellTool"          codex-rs/core/src/tools/spec_plan.rs
grep -n  'key: "shell_tool"'           codex-rs/features/src/lib.rs
grep -n  'key: "hooks"'                codex-rs/features/src/lib.rs
# 本地官方包（只读）
cat "/Library/Application Support/Libravion/providers/codex/0.179.0/codex-package.json"
nm -u "/Library/Application Support/Libravion/providers/codex/0.179.0/bin/codex" | grep -E "_setsid|_setpgid|_posix_spawn"
```

第三方源码**仅在本地受限证据目录**用于核验，**不**复制进本仓库，也不发布其内容；本文件只引用路径与行号。