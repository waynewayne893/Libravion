# Track B · 原生多 Agent 核心

## 工作树与基线

| 项目 | 已核对的值 |
| --- | --- |
| 独立工作树 | `$HOME/Desktop/Libravion/native-multi-agent-core` |
| 分支与审阅 | `feat/native-multi-agent-core` · [Draft PR #91](https://github.com/waynewayne893/Libravion/pull/91) · [增量文件清单](https://github.com/waynewayne893/Libravion/pull/91/files) |
| 冻结基线 | [#90](https://github.com/waynewayne893/Libravion/pull/90) · Build 686 · `integration/mac-personal-030-acceptance` · `175eaa65962408956ac41db9e66d91c719ac8e9a` |
| 四线协调参考 | `fc5a1bf0b365db4f38ec4af954fea32775a8faa7`，已验证为本线祖先 |
| 登记时本地与远端 HEAD | `0cdc9b2d05f4afb47d0ca8fe3a90cad4889849c9`，比固定输入多 12 个提交、92 个变更文件，当前提交由 `git rev-parse HEAD` 与 PR 头复核 |
| 离线验收的源码 HEAD | [`b06ee3b9a6062ad5951debf8a918f3931e93984f`](https://github.com/waynewayne893/Libravion/commit/b06ee3b9a6062ad5951debf8a918f3931e93984f) · 桌面树 `fc8a6af9142cced79161466e663faffa4cad108e`。本行所在提交仅更新交接文档。分支 HEAD 见 PR #91 |
| 构建与验证 | 本工作树独立 `node_modules`、`apps/desktop/dist` 及 `apps/desktop/src-tauri/target`。Windows 交叉输出在该 target 的 `cross-win` 下。每次使用独立临时 SQLite、日志、空浏览器目录、进程管道和系统分配的回环端口 |

　　继续本线已有成果，不重复移植 #77 至 #87 与 #89。登记时仍在验证的改动为 `workflow/tests.rs`、`workflow/tests/performance.rs`、`harness/universe-native-check.mjs`、`scripts/universe-macos-smoke.py`、`scripts/universe-macos-ui.js` 与 `scripts/check-release-boundary.py`。后面三项是接到并行指令前已有的离线 IPC 和测试入口排除检查，不涉及安装、打包、签发或更新配置。

## 目标与归属

　　以 Human 审阅的跨厂商任务为主线，复用原生驱动、权限检查、会话恢复、SQLite DAG、项目资料、额度窗口和空间投影。登记、执行进度、提交、人工验收与最终审批分开记录。未知结果不重发。接续时先读[接口契约](../MULTI-AGENT-FRONTEND-CONTRACT.md)、[复用矩阵](../MULTI-AGENT-ROADMAP.md)和[测试状态](../MULTI-AGENT-IMPLEMENTATION-STATUS.md)。

- Rust 以 `apps/desktop/src-tauri/src/` 为根。B 维护 `workflow.rs`、`workflow/`、`project_context.rs`、`project_context/`、`native_preview/workflow_access.rs` 和 `native_preview/project_context_access.rs`。引擎消费已有 App Server 与 ACP 回执，通过 `workflow_request` 和同一事务校验任务、来源、预算与派发。
- 前端以 `apps/desktop/src/` 为根。B 维护 `workflow/`、`WorkflowPanel.tsx`、工作流宿主接线、`universe/adapters/`、`universe/DesktopUniverse.tsx` 及本线的合成集成用例。`workflow/contract.ts` 与 `workflow/host.ts` 由 B 兼容扩展。保留一个工作流账本，继续用现有 Editor、Run、useRun 与 DispatchPreview。
- A 管安装、恢复、打包与信任链。C 管 Universe 视觉和对应组件。D 管原生发现、账户、运行时信任、登录和额度。B 不接管这些文件，不自建账户或视觉体系，不新增依赖服务，不修改公共迁移或发行配置。共享入口的新写入先交接口变更请求，取得对应负责人移交或由其接线。
- 只写本工作树及本线远端分支、维护 #91。无权操作其他工作树、终止其他进程、清理共享资源、合并、签发、安装或发布。个人安装与账号不可并发占用。跨线合并留给 Human 指定的唯一集成人。

## 共享边界与最小交接

| 对接方 | 已有接线、冲突位置和集成要求 |
| --- | --- |
| C · 视觉 | 从 `fc5a1bf` 保留 `Planet`、`Inspector`、`CommandCenter`、`Constellation`、`SpaceCanvas`、`podActions`、`CollaborationCards`、`Universe.tsx` 及样式中的状态和回调。C 继承键盘顺序、受控确认、模板归零和真实状态投影。图形 ID、连线、悬浮或切换视图不能派发 |
| D · 账户与运行时 | 依赖五个产品的当前能力、运行时、会话、目录版本、原生停止及订阅证据。Grok Build 仅用 Cursor 兼容入口。DeepSeek 只认 V4.1 Flash。`0cdc9b2` 在协调参考后更新了 `agentAccountModel.ts`，请 D 合入时保留可选 `incompleteQuotaEvidence?: true`，或提供等效的解析丢失标记，供 `workflow/energy.ts` 拒绝把异常读数认作可用。只影响建议，不保留原始异常值，不增加账户读取。后续写入归 D |
| B 与 D · 既有原生接线 | `runtime.rs` 向派发登记传入目的地。`native_preview/mod.rs` 观察首个 ACP 进度，`mac_personal_acp.rs` 与 `native/chat/tests.rs` 含测试侧的既有授权复核及合成用例。保留原生门禁和在途锁。新增工作流逻辑放在 B 的专属模块，不再抢写共享入口 |
| 集成负责人 | `Desktop.tsx`、`Alpha2App.tsx`、`universe/Universe.tsx` 已传递工作流宿主与建议。`Cargo.toml` 的 `64ffc29` 仅补齐跨平台测试所需的已锁定 `tempfile 3.27.0`。没有改写 `Cargo.lock`、`main.rs`、前端依赖锁或公共迁移。逐段保留双方接口，避免整文件替换 |
| A · 交付 | 本线不写 Personal 信任链。离线生产边界测试仅比对提交号与测试标记，不能当作签名、安装、回滚或验收证明。新增 SQLite 扩展表兼容读取旧记录，旧客户端不执行新增预算，严禁共用个人库并行测试 |

## 可验收状态

- [√] 从冻结输入独立建线。可编辑目标、两端进程、实例与回执、最小交接、审批、并行与恢复、项目摘录和撤回、项目预算、可解释建议、星座 v2 及跨项目方法均有合成回归。
- [√] 在协调参考上已通过前端 1,014 项、桌面边界 3 项、Mac ARM64 与 Windows GNU x64 的优化构建和测试入口检查。Windows 为交叉构建。`0cdc9b2` 的账户模型、工作流、额度与空间前端定向 250 项及类型检查通过。
- [√] 原生 WKWebView 零轮次草稿与 800 × 560 冷启动通过，两轮所有厂商启动计数为零。合成双端全链与 68 条工作流的 SQLite 负载验证通过。
- [√] `2fa191f` 的离线原生测试已推送。复核登记变化、可选回执故障和队列最小投影，工作流 114 项、资料 52 项、前端 259 项及双端链路通过。C 继续沿用 `execution.phase`，未核实的在途状态不能显示成模型已启动。
- [√] `a03661f` 已推送身份保护。列表、队列与详情复用预编译查询，8 对离线优化构建样本和 115 项工作流相关测试通过。没有修改公共迁移或依赖。
- [√] `a9ef8be` 已推送读取优化。新一轮核对覆盖任务登记与原生结果冲突、回滚、旧记录和已发布摘录。119 项工作流相关及 259 项前端定向测试通过，未改 D 的原生实现。
- [√] `0d96178` 已推送原生回执复核。独立子进程中断与五种并发场景通过，重复 20 轮未见重复登记，工作流过滤 121 项通过。
- [√] `836d509` 已推送中断及并发用例。四项异常目标反例已复现并修复，263 项定向前端测试与类型检查通过。`Command` 的 `preview.target` 类型对齐原生必填约束，不改 IPC 命令和会话历史字段。
- [√] `4707b78` 已推送目标检查。新版前端回归、基线五轮、普通目标和星座双端用例通过。离线隐藏窗口脚本在原有上限内完成协作双轮及默认双轮。没有修改正式窗口或原生进程策略。
- [√] `b06ee3b` 已推送。登记后累计涉及 40 个不同文件，均已核对归属。相对 Build 686 的[固定增量](https://github.com/waynewayne893/Libravion/compare/175eaa65962408956ac41db9e66d91c719ac8e9a...b06ee3b9a6062ad5951debf8a918f3931e93984f)共 104 项，含新增 38 项、修改 66 项。Rust 主程序 1,092 通过、12 忽略，云端组件 13 通过、1 忽略。工作流 121 项是主程序子集。前端 1,026 项及桌面边界 3 项通过。两端优化宿主通过版本和测试入口检查，Mac 隐藏协作窗口独立复测通过。详细口径、产物获取与哈希见[实施状态](../MULTI-AGENT-IMPLEMENTATION-STATUS.md)。
- [ ] 本次专项真实联测被已授权指纹与本机程序版本不一致阻止，未发出任务。按本人最新指令只继续离线验证，暂停真实联测。本人完成原生核验、共享资源空闲且授权有效后另行接续。交接和最终决定保留人工核对。不得代为授权、自动重发或改走付费接口。
- [ ] 四线联合集成、Personal 实机稳定性及后续 Windows 干净环境安装由指定负责人按授权另验。合成或交叉构建不替代这些结果。
