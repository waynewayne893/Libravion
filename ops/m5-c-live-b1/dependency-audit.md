# M5-C-LIVE-B1-COMPAT · 依赖关系只读核验记录

本记录支撑 `CHAT_ONLY_REQUIRED_DISABLED` 与 `CHAT_ONLY_REQUIRED_ENABLED` 的取值。
全部结论来自对已安装 `0.3.0-rc.3` 的 **只读** 源码核验（解析
`%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\app.asar`），未启动 DSH、未装载
任何 profile、未求值 `!!js`、未读取凭据。

- 输入基线：`634ebd8bc03fd62938bff0bd932ec0d6891a514a`（Tree `8bf22f0ebd857d35f76d6e4355f51110b947adf7`）
- 行数据来源：B-1 attempt 1 实测 `config-rows.json`（106 行，106 个唯一 ID）
- 关键模块哈希：`dsh-session-persistence-jsonl/lib/index.js` = `062bedf05da1c2963f1549e2dcdff875cee774e92aeef1493078df1309a3ff05`
  （与独立复核报告一致）

## 1. 判定方法

1. 对 106 行中的每个包扫描 `lib/**.js` 全部文件（不仅是 `main` 入口）。
2. **必需注入**：`static inject = [...]`、`const inject = [...]`、`inject: { name: true }`。
3. **可选组合**：`ctx.inject([...], cb)` 与 `inject: { name: false }`；可选服务只会让子 fiber
   不激活，不会使插件失败。
4. **服务提供者**：`super(ctx, "name")`、`ctx.provide("name")`，并沿 `extends` 基类链解析
   （`dsh-shell` 的抽象 `ShellExecutor` 即通过子类注册 `ctx.shell`）。
5. **运行期直接访问**：对候选服务名同时扫描 `ctx.<svc>`、`ctx.get("<svc>")` 与 `ctx.<svc>?.`，
   区分激活期直接访问与可选访问。

## 2. 必须保留启用的行（与独立复核清单的差异）

| ID | 结论 | 证据 |
| --- | --- | --- |
| `pwsh-sandbox` | **必须保持启用**，Overlay 显式写入 `disabled: false` | `permission` 声明必需 `static inject = ["shell", ...]`，并在构造时 `if (ctx.shell.sandboxMode === void 0) throw ...`（`dsh-permission-presets/lib/index.js:188-207`）。`ctx.shell` 由 `dsh-shell` 的抽象 `ShellExecutor` 子类注册，rc.3 中只有 `bash-sandbox` 与 `pwsh-sandbox` 两个实现；Windows 上 `bash-sandbox` 已被 `process.platform === 'win32'` 禁用，因此 `pwsh-sandbox` 是唯一提供者。 |

独立复核报告称“所有 shell 工具已禁用且 ACP 不依赖”，这一点在服务层不成立：工具入口
（`tool-bash`/`tool-pwsh`）确实已禁用，但 `permission` 依赖的是 `shell` 服务本身。
若同时禁用两个沙箱执行器，`permission` 永不激活，chat-only 预设（`approval: never`、
`sandbox: read-only`）将失去承载者。因此本轮 **不** 禁用 `pwsh-sandbox`，而是把它固定为
显式布尔 `disabled: false` 并纳入门禁的 `required_enabled_values`。

`bash-sandbox` 仍加入必需禁用清单：在 Windows 上它本就未启用，显式布尔可消除 `!!js` 表达式。

## 3. 新增必需禁用项的依赖核验

| 类别 | ID | 核验结论 |
| --- | --- | --- |
| 子 Agent / 团队 / 工作流 | `subagent`、`agent-team`、`workflow-ptc`、`ptc-runtime` | `subagents` 的必需消费方为 `agent-team`、`workflow-ptc`、`tool-agent-team`、`tool-subagent*`、`subagent-*-in-process`（均已禁用或在本清单内）；`agentTeams` 仅 `tool-agent-team` 必需；`ptcRuntime` 仅 `workflow-ptc` 与 `tool-registry-ptc`（已禁用）必需。`acp` 仅以 `ctx.get("subagents")` 可选读取。 |
| Goal / Commands | `goal`、`goal-round-driver`、`command-goal`、`command-compact`、`command-feedback`、`commands` | `goals` 必需方为 `goal-round-driver`、`command-goal`、`tool-goal`（已禁用）；`commands` 必需方为三个 `command-*`（均在本清单）；`permission` 通过 `ctx.inject(["commands"], ...)` **可选**组合，缺失只失去 `/permission` 命令条目。 |
| Profile 管理 | `plugin-manager`、`config-editor`、`settings` | 三者 rc.3 默认 `!ctx.get('profileContext')`，完整 boot 会求值为 false 即启用。`configEditor` 仅 `settings` 必需；`settings` 被 `permission`、`llm-pi-ai`、`llm-pi-ai-provider` 以 `ctx.inject` 可选使用；无启用插件必需 `pluginManager`。 |
| 遥测 / 上传 / 网关 | `otel`、`session-log-deepseek`、`remote-access`、`typert-gateway` | `otel` 仅 `session-telemetry-otel`（已禁用）必需；`remoteAccess` 仅 `typert-gateway` 必需；`sessionLogDeepSeek` 与 `typertGateway` 无必需消费方。 |
| API Key 路由 | `llm-deepseek` | 仅向 `llm` 注册 API Key 路由；Chat-only 保留 `llm-deepseek-account`。 |
| 本地写入与辅助推理 | `session-projection-cache`、`storage-json`、`attachment-local`、`spill-local`、`session-title`、`tool-result-pruner`、`image-offload`、`repeat-tool-reminder` | 见下表。 |

### 3.1 本地写入与辅助推理逐项证据

| ID | 提供服务 | 消费方证据 | 结论 |
| --- | --- | --- | --- |
| `session-projection-cache` | `sessionProjectionCache` | `session-data-persisted` 明确注释 “neither service is a declared injection”，仅 `ctx.get("sessionProjectionCache")?.` | 可禁用；副作用是 `dsh-home/storages` 不再产生 `session_projcache` 域 |
| `storage-json` | `storage.backend.json` | `storage-domain` 通过 `ctx.inject(backendServices, ...)` 可选组合；`storageDomain` 仅被 `session-projection-cache` 必需 | 可禁用；`storage` hub 与 `storage-domain` 插件本身不抛错 |
| `attachment-local` | `attachments` | `llm`、`llm-pi-ai`、`spill-policy`、`acp` 全部使用 `ctx.get("attachments")` 可选读取；`tool-fs` 为 `ctx.inject` 可选 | 可禁用；避免 `dsh-home/attachments/v1`。**限制**：`dsh-acp` 在图像路径上对缺失的附件存储 fail closed（`AcpContentError("no attachment store is mounted")` 与 `"cannot deliver assistant image: no attachment store is mounted"`），纯文本 Chat-only 不受影响，图像附件与图像回复不可用 |
| `spill-local` | `spillStore` | `spill-policy` 在 `bound()` 内 `ctx.get("spillStore")` 后抛错，但该路径被 try/catch 包裹且仅在工具结果超限时触发（工具已全禁用）；无启用插件在激活期访问 | 可禁用 |
| `session-title` | `sessionTitle` | 仅 `session-title-llm`（已禁用）必需 | 可禁用 |
| `tool-result-pruner` | `toolResultPruner` | 仅 `compaction-basic`（已禁用）必需 | 可禁用 |
| `image-offload` | 无服务 | `const inject = ["agents","sessions"]` 仅挂监听 | 可禁用 |
| `repeat-tool-reminder` | 无服务 | `export { Config, apply, name }`，`apply` 仅注册 `tools/post-execute` 与 `agent/pre-step` 监听；包内 `super(ctx, "llm")` 属随包携带的 `LlmRuntime` 类定义，插件从不实例化（`new LlmRuntime` 出现 0 次） | 可禁用 |

### 3.2 启用插件的二次复核（2026-12-17，工具链就绪后重做）

对**保持启用**的插件逐一复核其是否引用本轮禁用的服务，来源为本机 rc.3 ASAR 只读解包产物
（`reports/b1-compat/analysis/out/`）：

- `dsh-session-persistence-jsonl`（**启用**）：全文不出现 `storageDomain`、`spillStore`、`attachments`。禁用 `storage-json` / `spill-local` / `attachment-local` 不会破坏会话持久化本身。
- `dsh-session-projection-cache`（禁用）：`static inject = ["storageDomain", ...]` 是 `storageDomain` 的唯一必需消费方，而它本身在禁用清单内。
- `dsh-storage-domain`（启用）：`const inject = ["storage"]`，并以 `ctx.inject(backendServices, ...)` 提供 `storageDomain`，属可选组合，缺失不致其抛错。
- `dsh-acp`（**启用**）：`ctx.get("attachments")` 为可选读取；能力判定处缺失即 `return false`，图像路径处缺失即抛 `AcpContentError`（见 §3.1 的限制说明）。

结论：上述依赖推理在启用插件上逐条成立；仍需下一轮真实 profile boot 确认无隐式装载。

## 4. 未验证范围（必须由下一轮零推理 B-1 补齐）

- 以上为 **静态源码结论**，不等于真实 profile boot 的实测结果。
- 完整 boot 会执行 `!!js` 并实际装载插件；`--dump-config` 不装载插件。
- 需实测确认：禁用后 `dsh-acp` 仅暴露 `deepseek-account` 组、无隐式依赖冲突、
  `dsh-home` 只产生 `profiles/acp` 四文件、无额外辅助推理。
- 会话目录三层布局仍为 **候选规则**，需 `initialize → session/new → list → close → resume` 实测确认。
