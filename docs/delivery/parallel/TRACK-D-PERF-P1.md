# Track D 稳定性专项附录 · Mac 桌面性能

　　根据 LIBRAVION-PARALLEL-ENGINEERING-001 及 Human 对专项归属的确认，本附录只登记会话性能工作。Track D 主登记 `TRACK-D.md` 由 `feat/native-local-onboarding` 维护，专项不写入该文件。当前目标是先解决长会话首开回退，再验证消息虚拟化、历史按需读取与 Markdown 增量缓存的完整桌面效果。

## 身份与隔离

| 项目 | 已核验记录 |
| --- | --- |
| 冻结来源 | [PR #90](https://github.com/waynewayne893/Libravion/pull/90)，Build 686，`integration/mac-personal-030-acceptance`，`175eaa65962408956ac41db9e66d91c719ac8e9a`。此提交是专项分支的祖先 |
| 工作树及分支 | `Desktop/Libravion/perf-p1-686`，`perf/p1-686`。只推送该分支，Draft PR 目标为冻结来源分支 |
| 保留的 P0 | `Desktop/Libravion/perf-p0-686`，`perf/p0-686`，`eec682757e2f03bd8db85f23a1c63a4a7988f270` |
| 收到指令时 HEAD | `482333f8ef6c65a7d2d09fa65ab927db5058e2f0`，也是 P1 实测源码。未提交内容限 `apps/desktop/perf/mac-p1/`。后续登记与测量提交以远端分支和 Draft PR 为准 |
| 物理隔离 | 工作树独立安装前端依赖并使用独立 Rust 测试目录。两版从冻结提交导出，串行使用专项临时构建目录，分别保留二进制。每次运行新建私有主目录、数据根、SQLite、账本与日志，使用原生 IPC，不占用共享开发端口 |

## 负责范围与接线请求

　　沿用 Build 686 的 React 会话界面、ACP 会话存储、可见回执过滤、Tauri 通道、系统 WebKit 和 Mac 打包工具。复用 P0 的历史版本标签、轻量轮询、显示合并和测试夹具。保留新指令前已有提交。自登记起，新增变更限专项脚本、测试证据及本附录。下表路径以 `apps/desktop/` 为起点。

| 归属及文件 | 既有变更及合入请求 |
| --- | --- |
| 专项实现 | `src/UnifiedSessionView.tsx`、`useTranscriptWindow.ts`、`useHistoryPages.ts`、`Markdown.tsx`、`markdownParser.ts`、`alpha2.css`。保留原始消息 ID 和阅读锚点。仅在渲染层合并连续文本 |
| Track D 宿主 | 请核对 `src-tauri/src/provider_driver.rs`、`provider_driver/{acp,status_perf}.rs`，以及 `src/{nativePreviewModel,previewHost,previewPolling,unifiedSession}.ts` 的兼容扩展。普通请求保持原语义。仅在明确请求时返回可信历史的末 8 轮。只读 `historyPage(tag,before)` 每次最多 32 轮。完整回合数仍用于生命周期校验 |
| Track B 与集成负责人 | 请在 `src-tauri/src/native_preview/mod.rs` 保留既有工作流及接入入口、P0 版本标签与已验证的可见回执筛选。后续由负责人决定分页子模块拆分和入口注册。前端在 `src/Desktop.tsx` 和 `src/Alpha2App.tsx` 保留可选分页回调、偏移量和忙碌状态，不覆盖 [PR #91](https://github.com/waynewayne893/Libravion/pull/91) 的实际工作流接线 |
| 证据 | `test/p1-*.test.mjs`、`perf/mac-p1/` 和 Rust 的合成状态测试。P0 已有的 `perf/mac-ab/`、测量及回归用例保持原样 |

　　对照 PR #91 的 `fc5a1bf`、`0cdc9b2` 及 `3c3a3b2`，已阅读其前端契约。与 `3c3a3b2` 共同涉及上述三个共享入口。Track D 主线 `7f58f8c` 与 P0 同时涉及 `native_preview/tests.rs`。这两个检查点和前端分支 `7b3ab3a` 分别与专项源码进行 Git 合并模拟，均无文本冲突，尚未做联合运行验证。

　　不修改 Track A 正式签发、安装或更新链，Track B 工作流、上下文或 Universe 接线契约，Track C 视觉组件，Track D 主线的账号、信任、运行时、额度和恢复判据。不修改公共数据库、依赖锁或发行配置。临时测试包禁用 Provider，不使用真实账号、正式安装或签发资源。

## 进度与验收

- [√] 继承冻结提交与 P0，完成 P1 实现、全量离线回归、两份临时签名 ARM64 应用及试跑。
- [√] 八组主测和八组补测均已完成，[实测报告](../../../apps/desktop/perf/mac-p1/README.md)及[专项状态](../../../apps/desktop/perf/mac-p1/STATUS.md)已同步。首屏 48.5 ms、切换 33.0 ms、四路定速 CPU 35.244% 通过 80 ms、60 ms 和 40% 门槛。全部正式样本未发现丢失或串线。
- [ ] 主场景峰值 407.90 MiB 和空闲 CPU 1.069% 分别超过 400 MiB 和 0.70% 门槛。后续定位定速输出峰值和后台唤醒。协议接线和统一验收交指定集成人。
