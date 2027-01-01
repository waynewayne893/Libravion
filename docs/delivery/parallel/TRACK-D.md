# Track D · 本地 Agent 接入与稳定性

- 工作树为 `Desktop/Libravion/native-local-onboarding`，分支为 `feat/native-local-onboarding`。登记时 HEAD 与冻结基线同为 Build 686 / PR #90 / `175eaa65962408956ac41db9e66d91c719ac8e9a`，目标分支为 `integration/mac-personal-030-acceptance`。后续 HEAD 以本分支 Git 引用和 Draft PR 为准。
- 目标为普通用户可发现、核验、授权、连接和恢复五家本地客户端。Mac Personal 先行，Windows Beta 在干净用户环境通过验收后再定支持范围。
- Rust 负责 `mac_environment.rs` 及子目录、`windows_runtime.rs`、`agent_auth.rs` 及子目录、`agent_account.rs`、`provider_driver.rs` 及子目录、`native/chat/` 的连接与信任、`native/quota/`。复用现有预览宿主，新增逻辑和测试隔离在独立子模块及已有测试中。
- 前端负责 `AgentAccountCenter.tsx`、`agentAccountModel.ts`、`agentAccountStore.ts`、`accountConnection.ts`、`accountReconnect.ts`、`macRuntimeRecovery.ts`、`QuotaCenter.tsx` 与配套测试。
- 不写工作流、项目上下文、Universe、签发和安装链，除下述两处已移交的局部外，不修改共享入口、清单、锁文件、数据库和发行配置。复用官方原生登录、现有授权记录和校验、App Server、ACP、额度回执、进程退出与未知结果互锁。
- 已核对 #91 `fc5a1bf` 至 `836d509`。按 Track B 契约提供五产品的当前连接证据，不新增路由。保留其 `agentAccountModel.ts` 中 Codex 额度完整性标记，避开其 `native/chat/tests.rs`、原生发送进度、授权复核测试及工作流。既有目录、计费和恢复字段不放宽。若 Windows 测试依赖缺失，由集成人继承 #91 的 tempfile 开发依赖，D 不改 Cargo 清单。
- 本树独享 node_modules、src-tauri/target、临时库、合成对端和日志。真实账户使用前要求独占及本人确认，不占用其他线的进程、正式配置、签发或安装资源。

## 进度与验收

- [√] 只读证实程序从授权的 1.6.4 变为通过签名和摘要核验的 1.6.6。旧授权在握手前失效。
- [√] [Draft PR #92](https://github.com/waynewayne893/Libravion/pull/92) 的首个检查点为 `7f58f8c`，授权引导为 `4f76a74`，原生目录与设备发现为 `d86a5c6`。兼容扩展 `desktop_environment.agyVerifiedVersion` 和 `macLifecycle.approvedVersion`，仅显示版本，不授权。对应展示类型在 MacEnvironment 和 nativePreviewModel。专用 CI 只在本线 PR 检查源码，不签发、不更新共享工作流。
- [√] Human 已将 `native_preview/mod.rs` 的 DeepSeek 目录、选模及发送校验接线和 `native_preview/mac_personal_acp.rs` 原生确认版本文案局部交给 D。独立规则在 `provider_driver/dsh_catalog.rs`。由集成人合并，保留 #91 的 relay 和工作流。
- [√] 五产品官方引导、候选程序检查、安装后重新发现及退出恢复已接到现有面板。官方安装器外部运行，安装进度及取消以厂商窗口为准。
- [√] 原生登录回执刷新、重连前的会话保护、安装后重新检测和额度返回修复。20 轮合成退出、前端全量、许可证及隔离 WKWebView 已通过。
- [√] 代码检查点 `f8e284985a47db38661cd6f8c4a8675ebc183017`。记录半小时进程恢复、Rust 首轮全量和本机 ARM64 发布边界。与 #91 的 `836d509` 同改两处已授权 Rust 文件和 `tests/native-preview-peer.mjs`，原始修改行不重叠。集成人保留双方合成场景。
- [ ] 按 [PR #92](https://github.com/waynewayne893/Libravion/pull/92) 最终提交回读本机复跑与双端 CI。
- [ ] 按 [验收记录](../NATIVE-CONNECTIVITY-ACCEPTANCE.md) 分列实机证据。独占时完成一次无消息实测。三家握手，DeepSeek 空会话重连恢复，零模型调用。待本人核对新指纹、Codex 程序绑定复核及 Windows 节点。未证明计费的客户端继续禁止发送。
