# 原生多 Agent 实施状态

　　`feat/native-multi-agent-core` 从 [#90](https://github.com/waynewayne893/Libravion/pull/90) Build 686 的 `175eaa65962408956ac41db9e66d91c719ac8e9a` 创建。[复用矩阵与验证计划](MULTI-AGENT-ROADMAP.md) · [MiniMax 契约](MULTI-AGENT-FRONTEND-CONTRACT.md)

- [√] 1 · 核对 686 源码、ADR、复用登记、工作流与空间边界。基线 `npm ci --ignore-scripts --no-audit --no-fund`、`npm run build` 通过。在 apps/desktop/src-tauri 运行 `cargo test --offline --locked --bin Libravion workflow:: -- --test-threads=1`，70 通过，1 项真实订阅联测忽略。
- [√] 2 · 两个原生驱动、独立实例、受控交接与证据。`cargo test --offline --locked --bin Libravion workflow -- --test-threads=1` 通过 86 项，忽略单独授权的联测。`npm run typecheck` 和 `node --test test/workflow*.test.mjs` 通过 60 项前端测试。
  - 合成数据验证覆盖 App Server 和 ACP 独立子进程。A 的未选后缀未进入 B 的提示，流式进度可观测，原文验收和最终审批后冷开数据库，节点和事件一致且完整性检查通过。另测重放、来源变化、同厂商不同实例和 DeepSeek 目录冲突。
- [√] 3 · Universe Wave 3B 与传统工作台共用 React 编辑、派发、验收和 Rust 账本。类型检查及 `node --test test/universe*.test.mjs test/workflow*.test.mjs` 共 192 项通过。
  - 在 Mac 的 `apps/desktop` 运行 `node harness/universe-native-check.mjs`。1280 × 800 和 800 × 560 下，Chromium 经私有进程管道调用隔离 Rust 测试宿主，使用临时 SQLite 与两个合成 stdio 对端。已核对目标、方案与两次派发、交接、状态与事件、项目切换、重开、会话定位、审批、复制归零、轮询、停止和数据库冷开。未验证 WKWebView/WebView2 的实际 IPC、真实订阅与人工验收。
- [√] 4a · 人工发布已验收成果的选定摘录、跨任务复用、来源追溯和逐级撤销。合成回归 `workflow` 92 通过、1 项真实联测忽略，`project_context` 52 通过。工作流、空间和项目上下文前端 223 通过，类型检查通过。隔离 Chromium 用例增加 ACP 摘录拒绝错误内容、确认保存、回读与重开检查。
- [√] 4b · 人工条件分支、顺序与并行、重启后的接续和冲突校验。`workflow` 97 项通过，1 项真实联测忽略。前端工作流与空间 194 项通过，类型检查通过。`node harness/universe-native-check.mjs --follow-up` 走完 6 个节点、2 次合成派发、补证和冷开核对。磁盘用例分别模拟已提交与未知的并行尝试，连续重开后仍持锁，核对原请求、手动继续、补查和汇合后仅 2 条原始轮次。
- [√] 5a · 跨工作流累计轮次和并发上限、人工确认、重启保持、预算变动撤销预览。`workflow` 102 通过、1 项真实联测忽略。前端工作流与空间 196 通过，类型检查通过。隔离浏览器六节点用例设为项目 2 轮并发 1，两次合成派发后，新流程不能再派发，仍可验收、保存摘录和停止。
- [√] 5b · 五个产品的实际能力、模型目录、现有额度窗口、验收率、人工标定和接棒建议。`workflow` 105 项通过、1 项真实联测忽略。前端工作流、空间与 `quota-model` 合计 216 项通过，类型检查通过。合成额度覆盖窗口到期、模型组隔离、登录与运行时失配。`--follow-up` 隔离用例通过，偏好保存后回读，额度未知明确提示，两次发送均未附带分配偏好。未测真实余额或费用。
- [√] 6a · 可执行协作星座 v2。`workflow` 108 项通过，1 项真实联测忽略。前端工作流和空间 208 项通过，类型检查通过。`node harness/universe-native-check.mjs --template --follow-up` 从 0 轮草稿开始，手动填入两轮并指派，完成双对端交接、补证、审批和摘录保存，提取 6 步结构，导出再导入并保存无启动权的新草稿，冷开一致。全程 2 次合成发送。另用双项目 SQLite 核对原文移除、错误版本、回执漂移与越权拒绝。
- [√] 6b · 本机跨项目复用脱敏方法及撤销。`workflow` 110 通过、1 项真实联测忽略。`project_context` 52 通过。前端工作流、空间与项目上下文 240 通过，类型检查通过。双项目测试验证未授权、跨项目冒用、撤回旧预览及登记后撤回均无法继续发送。`--template --follow-up` 确认共享、管理、撤回和冷开，2 次发送仅到合成对端。
- [√] 6c · Windows 跨平台测试依赖。Mac 上 `cargo check --locked --offline --target x86_64-pc-windows-gnu --bin Libravion --tests` 最初在 `studio_cloud` 缺少仅列于 Mac 的 `tempfile`。复用锁定的 3.27.0 作为开发依赖后通过。Mac 的 `studio_cloud` 13 通过，真实 GitHub 探针 1 项忽略。SBOM 一致，开源合规与打包配置各 2 项通过，锁文件未变化。尚未验证 Windows 执行。
- [√] 6d · 全套前端回归修复 32 个新控件遗漏的 WKWebView 键盘顺序。`ensure-focus-order.mjs --check`、`npm run build`、`npm test` 1,014 项及 `node --test apps/desktop/src-tauri/tests/desktop.test.mjs` 3 项通过。合成网页使用临时空配置的无头浏览器。
- [√] 6e · Energy 反例回归。修复未知隔离后仍推荐、目录重复或已撤下模型被推荐、损坏或跨厂商额度回执被识别为可用的问题。`workflow*`、`universe*`、`quota*` 与 `agent-account-model` 的前端测试共 250 通过，类型检查通过。原生派发门禁不变。
- [√] [Track B 独立登记](parallel/TRACK-B.md)已核对协调参考、冻结输入、现有接线、冲突点及其维护方。协调参考的 Mac ARM64 与 Windows GNU x64 优化构建通过提交号和测试入口检查。
- [√] 6f · 合成桌面与性能基准。`python3 -B apps/desktop/scripts/universe-macos-smoke.py --multi-agent` 在 macOS ARM64 隐藏 WKWebView 用真实 IPC 保存 0 轮、未指派的四节点草稿。第二次启动以 800 × 560 重新绑定，核对依赖、事件、禁用启动、失效会话、项目归属与 SQLite 完整性。两轮各 7 个原生入口启动计数全部为 0。第一次重跑超时，沿用 Stage 02 的 150 秒上限后双轮通过。前置原生全量回归在系统进程检查可用的环境 1,081 项通过、12 项忽略。
  - `node harness/universe-native-check.mjs --template --follow-up --profile` 通过，154 次本机桥调用中仅 2 次合成提交。50 次 Chromium 到隔离管道读取的 P50 / P95 为 3.5 / 12.6 ms。`workflow::tests::performance::synthetic_projection_is_stable_and_read_only` 以 64 个已验收、3 个活动、1 个草稿流程测试 6 种读取。每种 50 次，返回内容一致且 SQLite 无新增写入。首轮优化构建中 32 节点活动详情 P95 为 0.871 ms，68 项列表为 15.510 ms。计时包含命令解码及结果编码，不含图形界面和网络。均为本机单次样本，受负载影响。
- [√] 6g · 登记和进度。先用合成故障复现登记被改写或缺失后最后复核仍通过，以及可选回执异常阻断停止。修复后 `workflow` 过滤 114 通过、1 项真实联测忽略，`project_context` 52 通过。前端工作流、拓扑、空间、额度与账户模型 259 项通过，类型检查通过。双端 `--template --follow-up --profile` 再跑 154 次本机桥调用、2 次合成提交，核对交接、审批和重开。
- [√] 6h · 只复用编译后 SQL，合并尝试计数，按需读取分配统计。`workflow` 过滤 115 项通过、1 项真实联测忽略。合成负载以两份优化测试程序在同一台 Mac 上交替先后顺序，8 对，每种读取每轮 50 次。返回字节数相同，各程序内逐字节一致，写入计数不变。各轮 P95 的中位数（微秒）为列表 4,505 → 2,386、队列 880 → 789.5、活动详情 813.5 → 723.5、草稿 448.5 → 257.5、已完成 300 → 65、预算 14 → 15.5。列表的 8 个 P95 范围为 3,931–5,422 → 2,093–3,566 微秒。保留波动，不能据此推断其他机器表现。
- [√] 6i · 回执与登记一致性。先复现合成运行时被替换仍能提交与验收，现对新登记、原生写入、终态、人工验收和下游引用逐次核对。`workflow` 119 项通过、1 项真实联测忽略，前端定向 259 项与类型检查通过。覆盖运行时、模型、推理选项与目录版本变化、登记缺失、旧记录兼容、原生写入回滚和跨任务摘录失效。
- [√] 6j · 合成异常退出与并发。只在新建临时库中以专用子进程写入两个在途请求和第三个未用预览，故意在未提交事务中退出。真实重开两次，未提交的结果与身份变化回滚，已提交原始回执待验收，另一项仍为未知并占用会话。旧预览清除，对账后回到暂停，实际登记轮次仍为 2。并发竞争覆盖相同预览、相同会话、重复请求、最后一轮及两份独立请求。两项测试并行重复 20 轮全部通过，`workflow` 过滤 121 项通过、1 项真实联测忽略。
- [ ] 6k · 针对最新源码的全量离线回归、跨平台构建、证据与交接。
- [ ] 独立验证 · 本分支真实订阅联测在连接前被原生指纹门禁阻止。已保留原授权，未发出任一任务。需在账户中心由本人核验新版本后才能继续。不得自动重发。

　　所有离线数据均为合成数据，不代表真实账号、Windows 实机或生产数据验证。无个人安装、签发、合并或发布授权。
