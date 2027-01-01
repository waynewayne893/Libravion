# Track A · 四线集成与 Mac Personal 候选

　　唯一集成工作树为 `preflight-030-four-track`，分支 `integration/preflight-030-four-track`，目标为 [#97](https://github.com/waynewayne893/Libravion/pull/97)。从干净的 `0539ea59c7ca3730ca04a761eec207b1a8d830d6` 开始，登记时 HEAD 为 `7b67c337965eb311f8aae447e83972cd5d900b30`。候选身份以包内提交、PR head 和检出同一 SHA 的 CI 互证。日常版保留 `175eaa65962408956ac41db9e66d91c719ac8e9a`。

## 范围与依赖

- A 负责更新、Mac 打包、验签与投递，以及联合 CI。复用 `updates.rs`、`updates/`、`mac_update_bundle.rs`、`SoftwareUpdate.tsx` 和原有打包、验签、留存及恢复脚本。构建、临时目录、合成数据库和证据独立存放。
- 共享接线涉及 `main.rs`、`native_preview/mod.rs`、`native_preview/tests.rs`。复用 D 的 `mac_personal_lifecycle.rs` 进程所有权判断和 `previewHost.ts` 状态轮询。后续合入 D 时保留单次读取、串行观察与未确认退出保护。增加可选 `retryPreviewStatus`，只允许重读状态。
- B 提供工作流与任务契约，C 提供 Universe 与工作台，D 提供连接、终态和退出证据。活动面板与安装门禁统计口径不同。不改写工作流、视觉布局或会话生命周期，不变更数据库、公开信任根、正式账户和其他工作树。保留计费互锁、UNKNOWN 和安装前复检。

## 固定候选前的检查点

- [√] 核对 686 和 #91 至 #96 祖先关系，预集成树与远端 1357 个文件、113 个目录逐项一致。无需再次合并。
- [√] [原始 CI](https://github.com/waynewayne893/Libravion/actions/runs/53081222962) 的 Windows 失败可在 Mac 复现。按 [#98 的两处补丁](https://github.com/waynewayne893/Libravion/blob/e72dc42276b8ae9a40b5372ed3e033f1c73f1f07/docs/delivery/parallel/TRACK-D-NEXT.md) 直接构造内部 Poll。保留全部原断言及生产反序列化限制，定向回归通过。
- [√] 合成空连接下持锁复现两条阻塞信息，原机当时持锁者未知。新实现区分锁竞争和进程所有权，仍禁止在不确定状态安装。定向测试覆盖释放、连接、异常状态与禁止自动安装。
- [ ] 固定提交跑 Mac 全量、生产构建、WKWebView、临时信任根 686 升级、回滚与恢复。Windows 平台独有问题单列，共享失败先解决。
- [ ] 将固定 SHA、实测结果及限制汇总至原 Draft PR 和本机交付记录。长期公钥候选经核验后集中申请人工签发与真实更新，正式验收单列。不合入主线或公开发布。
