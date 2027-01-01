# Track D · 本机接入与运行稳定性

　　工作树 `Desktop/Libravion/native-runtime-readiness-030`，分支 `feat/native-runtime-readiness-030`。从 [#97](https://github.com/waynewayne893/Libravion/pull/97) 的 `0539ea59c7ca3730ca04a761eec207b1a8d830d6` 建立，已确认 #92、#94、#96 是祖先。目标是让发现、授权、连接、会话与恢复各自有可复核证据。保留原来的身份、计费和未知结果互锁。独立构建、临时配置和测试进程，不修改工作流、更新器或签发路径。

## 转交 Track A · 预集成原生测试

　　[Windows 作业 164371175870](https://github.com/waynewayne893/Libravion/actions/runs/53081222962/job/164371175870) 只有一项失败，679 项通过、4 项忽略。完整日志 SHA-256 为 `77c03af9e8210ec7cea3921069b3a44eb8715aaa04603ecc17df3e2e230d5bb3`。首个失败在 `native_preview/tests.rs:70` 的 JSON 解析。第 251、256 行是 `0539ea5` 联合时新增的断言。内部 `Request::Poll` 有 `serde(skip)`。公开的 `provider_request` 使用 `status`、`knownHistory` 和 `recent`，由驱动验证后构造内部请求。

　　请 Track A 仅替换 `apps/desktop/src-tauri/src/native_preview/tests.rs` 中以下两条调用，保持原断言和生产反序列化边界。无接口、权限或执行契约变动，无需改动 Track B 的任务状态。

```diff
-    let recent = ok(&h, json!({"op":"poll","known":[],"recent":true}));
+    let recent = h.handle(Request::Poll { known: Default::default(), recent: true }, |_| {}).unwrap();
@@
-    let unchanged = ok(&h, json!({"op":"poll","known":[tag],"recent":true}));
+    let unchanged = h.handle(Request::Poll { known: [tag.to_owned()].into(), recent: true }, |_| {}).unwrap();
```

　　已在 Mac ARM64 独立工作树以原始 SHA 复现同一行的 `unknown variant poll`。验证命令为 `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --bin Libravion native_preview::tests::dsh_preview_dynamic_config_streams_and_persists_public_text_only -- --exact --test-threads=1`。[Mac 原作业](https://github.com/waynewayne893/Libravion/actions/runs/53081222962/job/164371175587) 1103 通过、1 失败、15 忽略，也是同一个 Poll。A 已于 7b67c33 按上述补丁处理。D 从 #97 继承到 0a26cc10eb22fd326cda06488ca615c9a0bd08f2，合并时仅协调 previewHost.ts 的相同行，保留 A 的单次观测互斥和 D 的分页保护。A 的共享接线和更新器代码原样保留。原接入工作流只接受 #90 的目标分支与指定来源。

　　获 Human 单独授权，D 仅调整 .github/workflows/native-local-onboarding.yml 的两处分支筛选，允许同仓库 #98 的 feat/native-runtime-readiness-030 指向 integration/preflight-030-four-track。保持原两条来源的目标约束、只读权限和测试命令。#97 后续 Mac 作业 164379407503 在合成浏览器测试等待 Chrome 就绪时失败；A 已在 1eae8b2 修复。D 原样继承对应测试与记录。

## 本轮 Mac Personal 授权脱敏实证

　　在独占锁内按 CODEX_DSH_ONLY_NO_TURNS 范围各核对一次。运行时与探针来源为 e72dc42，测试进程正常退出。未更改授权、启动其他客户端或发起模型请求。这两次许可已经用完。后续 Mac 连接按已登出、账户类型、标识缺失、连接中身份变化、协议响应及超时等不同证据给出固定提示。旧结果不能倒推细类。新探针支持只核对 Codex。

| 客户端 | 程序及连接 | 登录与目录 | 发送、取消与续接 |
| --- | --- | --- | --- |
| Codex | 恢复内置程序选择，身份绑定通过，连接返回 account 类失败 | 未取得本次登录、目录和额度结论。该分类含多种账户检查，不能推断已登出 | 均未执行 |
| DeepSeek Harness | 已核验隔离运行时，ACP 1 握手成功 | 会话能力探测成功。原始目录 1 项，账户组、选择器、名称分别匹配 0 项。无账户版 Flash，计费未确认 | 拒绝发送。声明支持载入或续接和关闭，本轮未测续接 |

　　其余三家仅沿用 #92 历史记录。Antigravity 的旧授权不适用于 1.6.6，需本人在支持新引导的应用重新确认。MiniMax Code 和 Grok Build 先前仅握手且要求登录。DeepSeek 曾恢复无消息隔离会话。以上均无本轮真实可发证据。

　　经新增单独许可，在 eda81de9321244eafb816066a70cc2eddc07faf8 上用 CODEX_ONLY_NO_TURNS 独占复核一次，程序绑定和握手通过，ChatGPT 已登录，模型 9 个，额度与账户匹配且允许普通用量，进程关闭成功。首次失败的根因未确定。此次未触及其他四家，未测发送、停止或恢复。新增许可已用完。

　　abaf100bb3f9f6e3e11fe7eee6b83b68da5c8c13 另获 Codex 单次两轮许可。两次发送前均为 ChatGPT 登录、同一账户额度可用、普通用量获准且未触顶。固定算术请求在同一原生线程得到 41 和 42，两轮均有流式事件与独立完成回执。进程确认退出，重开临时库为 2 轮。用例耗时 54.53 秒。许可用完，未测取消及冷启动原生续接。

## 运行授权与重连接口

　　macLifecycle.bindingRevision 为进程内的可选关联值。只有本机运行许可与已有进程归属一致时才提供，新许可、程序或配置范围变化会使旧重连中止。它不证明登录、额度或启动许可。更换账户后的复核仍依赖官方协议。重连拒绝旧进程未退出、会话仍打开、结果未知或新进程无存活证据。账户中心按握手、登录要求、目录及计费分开显示，不再将进程已退出的旧快照显示为可运行。定向回归及类型检查已通过。

## 联合历史回看

　　P2 原场景在第 7 组联合版的首次向上翻页遇到 page rejected，当时窗口可见。定向复现发现每次 3 秒轮询开始时都使读取中的分页失效，即使返回完全相同的状态。仅在 #94 的 previewHost.ts 轮询逻辑内分开轮询序号与状态版本。保持采样、轮询间隔、发送和工作流行为不变。原始现场单列，修复后另跑对照。新增先红后绿用例，覆盖同快照、撤销及乱序回包。

## 合成回归

　　已在 D 的 provider_driver/session_checks.rs 用桌面公开 status 入口及仓库 Node 对端复算。验证已知历史省略、第二轮导致旧标签失效、账户版 Flash 目录保持、重放拒绝以及重启后保留两轮且不自动打开会话。内部 poll 仍拒绝外部反序列化。Mac 定向测试通过，原始联合测试已由 A 修复。

　　Mac 定向 Rust 28 项通过，2 项忽略。前端定向 109 项通过，后增账户卡用例所在文件 5 项通过，重复项目不累加。npm run typecheck 通过。

　　继承 0a26cc1 后，Mac 原失败用例及联合定向 Rust 32 项通过，2 项忽略。联合前端 142 项通过。原联合版 0539ea5 对 P1 主场景按原脚本续跑后集齐 8 对有效记录，复算 5/6，空闲 CPU 中位 0.881%，8 轮中 2 轮达标。另有 1 次可见状态翻页失败，不计为稳定通过。

## Windows 隔离

　　原验证脚本常会在受保护 LOCALAPPDATA 下选择默认 TEMP，然后被自己的隔离检查拒绝。复用 windows-qa-isolation.ps1，选择全新隔离目录，隔离数据、构建、测试临时目录，结束后恢复调用者环境。Rust 临时目录改用已锁定的 tempfile，避免 PID 复用时删除同名目录。Windows Codex 启动前复用现有打包程序的 PE 判据并核对架构；首次观测后同一进程内阻断路径或内容漂移，持有只读句柄直至连接返回。检出文件不代表已核实签发者或登录身份。未新增跨重启授权库。增加 Windows 测试宿主自身架构、空路径、未完成安装和同路径替换回归。[首次 D 线 Windows CI](https://github.com/waynewayne893/Libravion/actions/runs/53085023528/job/164383305089) 原生 684 项通过、4 项忽略，发布边界通过。对应 [Mac 作业](https://github.com/waynewayne893/Libravion/actions/runs/53085023528/job/164383305477) 1110 项通过、1 项失败、15 项忽略。Windows 私有程序绑定类型与 Mac 生命周期受限类型同名，触发跨文件构造检查。本机复现后将 Windows 私有类型改名为 ImageBinding，保留原有门禁和全部断言。

## Codex 断线恢复

　　原自动重连只排除运行中和结果未知的轮次。合成输入复现了另一会话仍处于 checking 以及运行事件缺失时仍获准重连。改为遵循 stateContract 的结算语义，失败待核对、对账中、对账受阻、未知新状态，以及有取消请求但缺少停止回执时均保留现场。用既有状态机逐项比对后，connection-lifecycle.test.mjs 的 5 项测试通过。仅影响异常断线后的自动尝试，不发消息，不改变手动核对或更新门禁。

## 账户卡、输入框与额度一致性

　　复现 Mac 连接快照报告 connected 但进程已退出时，其余入口仍显示旧证据的问题。三个入口共用原连接检查。缺少进程、握手、许可或有效通道时保留手动核对，停止显示可用额度。Antigravity 同时比对上次授权、本机核验版本及握手产品。保留真实受限登录状态。断开回执有残留握手、会话归属状态缺失时不触发重连。新增合成用例在原逻辑失败，修复后 runtime-readiness.test.mjs 7 项通过。全量前端检查另发现一处旧的状态词，已改用产品共用的「待核对」，缺失进程证据时不显示「已连接」。

　　Track E 独占 Google 产品主账户。这里的 Google 状态只针对 Antigravity 原生账户，没有主账户控件、授权或云端写入交叉。

## 进程退出与历史归属

　　合成测试先复现两个漏洞。进程仍由宿主持有但握手失败时，以及重启后只剩退出记录时，旧版都允许归档。现在会话状态识别内存中的未确认退出，写入前在原有会话锁内再次检查宿主和磁盘标记。原文件保持不变，其他厂商的同名原生会话不受影响。两条用例均已通过。更新器、工作流与数据库结构不变。

　　给 Track A 的可选接线建议：在 native_preview/mod.rs 的 session_status 将 lifecycleBlocked 投影与已有 self.exit_unconfirmed 对应厂商的结果合并，按厂商复用同一批观察。这样冷启动只剩磁盘记录时也可提前禁用按钮。D 先在提交动作时拒绝修改，未改共享文件。

## 四路原生合成对端与实测边界

　　provider_driver/session_checks.rs 通过公开请求解析和原有 Host 同时运行四个 Node 合成对端，各用独立中文空格目录。等待四个真实子进程均收到请求，交叉取消被拒，逐条取消有回执但不宣称进程停止。第二轮三条完成、一条进程异常退出。重启后显式续接三条，剩下一条仍是 UNKNOWN，更新检查仍报告未决。八个请求没有重发。另一个原测试完成 20 轮，强制退出后恢复 4 次。合成定向 Rust 20 项通过，3 项显式忽略。前端类型检查及 67 项定向测试通过。单窗口的并发派发策略没有变化。

　　30 分钟测试只运行 native_onboarding_soak 和 four_peer_idle_and_recovery 两个忽略用例。运行命令为设置本线绝对 CARGO_TARGET_DIR 后执行 `python3 -B apps/desktop/perf/mac-p2/native_soak.py`。记录宿主与直属合成进程的内存及数量，不读取参数。两条测试分别隔离目录。

　　Codex 真实两轮使用另行许可的精确用例 codex_subscription_continuity，常规测试不运行。保留正式应用排他锁、只读程序选择、官方 B1 连接和发送前的原生账户及用量检查。独立空项目、固定算术输入，不使用发布数据库。只有两次完成回执、流事件、同一原生线程和本地重开均符合预期才清理临时账本，异常时保留并停止。未决不重发。无消息探针的作用域无法进入该测试。

## 实施范围与检查点

- [√] 继承原生驱动、账户界面、运行时发现与 P1/P2 采样器。只在本线模块、测试和脚本中做增量。
- [ ] 核验接入状态、身份变化、异常退出与会话恢复。Finder 缺少 shell PATH 时也枚举既有白名单中归本人所有且不可被他人写入的目录。仅供展示，定向测试通过。
- [ ] 按 P2 原口径重测联合版本，区分实机合成数据和真实客户端。
- [ ] 记录五家真实客户端证据和 Windows 清洁环境待验项。
