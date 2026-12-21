# LIBRAVION-PREVIEW-004-WP01 · Preview.4 界面与基础工程专项交付记录

> 状态：实现与本地离线验证完成；等待 Human + ChatGPT 复核。未推送、未合并、未发布。

## 基线（实际安装版）

- 分支：`feat/libravion-preview4-wp01`（自 `b6290d848846244ffb8ab24207cd94cce3c5c760` 创建）。
- 安装版：本机 `Libravion.exe`，FileVersion/ProductVersion `0.2.0-preview.3`，SHA-256 `809f44e2cdbb7f4e29586bdba1f7746960b7ba3fd587903f6f349c38c87d58e1`；EXE 内嵌构建 SHA 为 `b6290d…`。
- 最新统一集成分支 `dot/track-a-local-integration` 调查值 `5b5d260806996a0ea2eb0354407118db53eb5e24` 是安装基线的祖先（安装基线领先 6 个提交），因此以实际安装版本为调查与实现基线。
- GitHub Releases 只有 `v0.2.0-preview.2`；Preview.3 可核验记录是 Actions run `50643287371` 的 packaging-review artifact，不是公开 Release。本轮不把它描述为已发布版本。

## 已完成改动

| 项 | 实现 |
| --- | --- |
| D01 | 新增 `floatingLayer.tsx`：Agent 菜单通过 portal 渲染、视口内定位、上下翻转、高度约束与内部滚动；项目页菜单与首页共用；Escape 关闭并恢复焦点。 |
| D02 | `agentCapability.ts` 新增 `thinkingValueValid`、`reconcileCapabilitySelection`、`isModelSelectionValid`；`Alpha2App` 在模型/思考强度目录变化时同步校正失效选择，并阻止失效选择发送；`AgentPicker` 保留任意后端 effort 值，修复失效模型时模型下拉被禁用的问题。 |
| D03 | 新增 `quickStatusModel.ts`；底部快捷卡片订阅现有账户快照，展示连接、账号、额度、任务状态；任务数来自现有 sessions/pendingDecisions；缺失数据诚实显示，不伪造。 |
| D04 | `AgentBottomDock` 通过 `useSyncExternalStore` 订阅 `agentAccountStore` 的 Codex 快照，复用 `buildAccountRows`/`codexQuotaLines` 展示主/次额度窗口，不合并窗口；重启后无快照显示未读取。 |
| D05 | `AgentAccountCenter` 改为每 Agent 一个摘要状态与一个主操作，其余操作放入“更多操作”折叠区；统一单一通知区与用户文案，移除默认卡片中的厂商文档；原始账号/计费/额度说明与命令移入 `AgentAccountDiagnostics`。 |
| D06 | 默认隐私页改为“隐私与使用范围”简单说明，技术准入矩阵移入诊断页；首页、会话页、顶层栏移除“工程写入/自动派工未准入”等工程术语；更新与账号诊断分别加入诊断页；`AgentAccountDiagnostics` 保留厂商文档、命令与原始状态。 |
| D07 | `SoftwareUpdatePanel` 新增 `mode='simple' \| 'diagnostics'`：默认 `SoftwareUpdateConnected` 使用 simple，仅显示当前版本、检查更新及发现新版本后的更新入口/进度；通道、Commit SHA、SHA-256、签名/历史/回滚与完整日志保留在诊断页高级面板。后端 updater API、签名校验、数据保护与启动检查逻辑未改动。 |
| D08 | `styles.css` 为原生 dialog 增加视口安全宽度/高度、flex 纵向布局、内部滚动与粘性标题；`parts.tsx` 关闭后恢复打开前焦点；`floatingLayer` 负责 popover 的视口/滚动/高 DPI 安全定位；未改变窄窗口既有三栏 containment。 |
| D09 | 新增动态模型、快捷状态、底部订阅组件、默认/诊断文案与视图契约测试；扩展现有账号、工作区、更新测试；扩展 `harness/narrow-window-check.mjs` 的“项目页 Agent 菜单不被裁切/可命中”和“搜索浮层在视口内”检查；保留现有 `--scale`/`--sizes` 高 DPI 矩阵。 |

## 验证结果

- Node：**231 passed / 0 failed**，36 个测试入口（含 `src-tauri/tests/desktop.test.mjs` 3 项）；Preview.3 基线为 217 项，本轮新增 14 项（新增 4 个测试文件；扩展 software-update、alpha2-unified-workspace、agent-account-center 测试）。
- TypeScript：`tsc --noEmit -p apps/desktop/tsconfig.json` exit 0。
- 前端生产构建：Vite `build` exit 0，1739 modules。
- `node --check apps/desktop/harness/narrow-window-check.mjs` exit 0。
- **Rust 后端未改动**：未触碰 updater/签名/数据保护/持久格式逻辑，未运行 cargo（本轮无 Rust 变更）。

## 未验证 / 限制

- **渲染布局 harness 未能在当前执行沙箱完成**：运行 `--page shell --sizes 800x560 --scale 1.5` 时 Vite 依赖扫描报 `spawn EPERM`，随后 Chrome DevTools 端口未打开（exit 3）。这是执行环境限制；未取得项目页高 DPI 截图/测量结果。需要在有可启动 Chrome/Edge 的 Windows 开发机或 CI 运行新增 harness 断言。
- 未在真实 Windows WebView2 的 100% / 125% / 150% / 200% 缩放下人工验收；高清 DPI 矩阵仍待执行。
- 未读取真实账号/额度、未向 Provider 发消息；测试全部使用合成夹具。非 Codex 真实账号/额度和按模型思考强度、DSH Live/Detached 任务聚合仍依赖核心工程后端（见计划 §4），当前 UI 保持“未确认/不可读/未接入/任务状态不可用”而不伪造。
- 未创建正式 Release、未修改生产签名密钥、未推送、未合并、未触碰 #27/#29、统一集成分支或 `main`。

## 待复核

1. 默认更新面板只保留当前版本/检查更新，发现新版本后才出现更新入口；通道、SHA、回滚等高级项在诊断页——确认产品边界。
2. 账号卡片“一个主操作 + 更多操作”的映射是否符合预期（Codex 主操作为读取账号与额度；其他 Agent 按可用性为检查状态/登录/重新连接）。
3. 在有浏览器的环境执行 harness 高 DPI 矩阵；若有真实账号/额度需求，由核心工程补齐接口后再接入，不在 UI 层伪造。
