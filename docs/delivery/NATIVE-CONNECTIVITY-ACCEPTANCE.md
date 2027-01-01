# 本地连接验收记录

## 合成与编译

　　从仓库根目录运行。Rust 命令前缀为 `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --bin Libravion`。进程测试使用现有 Node 合成对端和独立中文空格路径，每五轮终止一次空闲子进程，观察退出后再连接，检查新运行实例与断开后的宿主状态。无订阅消耗。

- [√] 前缀加 `native_preview::tests::native_onboarding_twenty_cycles -- --exact --nocapture`。20 轮正常断开，另有 4 次强制退出后重连。
- [√] 引导回归通过 TypeScript、38 个账户界面用例与 4 个原生 Antigravity 绑定用例。
- [√] 前缀加 `native_preview::tests::native_onboarding_soak -- --exact --ignored --nocapture --test-threads=1`。同一 Host 实际运行 1800.01 秒，119 轮连接与退出，23 次主动终止后重连。此轮在接入目录过滤前启动，覆盖进程恢复，不证明真实模型可用。
- [√] `npm run typecheck`、`npm run build` 与 `cd apps/desktop && node --test --test-concurrency=3 "test/*.test.mjs"` 通过。前端 998 项通过，含无有效 Flash、登录挑战与缺失退出回执的回归。宿主资源测试 `node --test apps/desktop/src-tauri/tests/desktop.test.mjs` 通过 3 项。
- [√] 运行 `apps/desktop/scripts/` 下的 `oss-compliance-check.py` 和 `test-oss-compliance.py`，许可证清单检查及两项回归通过。
- [√] 原生合成目录测试覆盖账户组、原生选择值、同名冲突、非 Flash、API、重复项、选项与发送前复核。未提交真实消息。
- [√] 第一轮 `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --offline -- --test-threads=1`，主程序 1057 项通过、13 项跳过，云端 13 项通过、1 项跳过。此轮编译早于最终目录校验，后续 36 项及 25 项定向回归通过。最终代码的复跑数据按 SHA 登记在 [PR #92](https://github.com/waynewayne893/Libravion/pull/92)。
- [√] Mac ARM64 在源码 `f8e284985a47db38661cd6f8c4a8675ebc183017` 导出 `LIBRAVION_BUILD_SHA` 为对应 SHA，执行 `cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --offline --release --bin Libravion` 和 `python3 -B apps/desktop/scripts/check-release-boundary.py` 均通过。检查对象为本机二进制，未安装或签发。
- [ ] 双平台结果见 [对应提交的 GitHub Actions](https://github.com/waynewayne893/Libravion/pull/92/checks)。早期检查点 `4f76a74` 的 Windows 通过，单列记录，不沿用到后续版本。

## 隔离系统 WebView

- [√] 运行 `npm run build` 后，执行 `python3 -B apps/desktop/scripts/check-macos-account-panel.py --onboarding`。800、1024、1280 三种宽度通过五产品入口、官方帮助选项与本机重检，800 保留旧退出记录及重启要求。
- [√] 同一脚本使用 `--acp-exit`。1024、1152、1280 三种宽度验证终止拒绝、退出等待、主动断开和更新互锁。均在临时应用副本运行。未启动真实客户端或打开厂商网页，零消息，未改个人数据。

- [√] 默认账户脚本在 800、1024、1280 通过额度中心到管理账户、返回、重检和离线限制。原先切换到账户页触发第二次打开额度对话框。修复后仅显式的额度事件打开对话框。三轮分别记录 7 类客户端启动计数均为 0。脚本检查未分配草稿，保留发送限制。
- [√] 1.6.4 变更为 1.6.6 的卡片动作通过 React 合成状态验证。包括先绑定再重新授权、隔离模式不升级及核验失败时不提供授权。真实原生确认窗口和个人账户仍待本人核对。

## 官方安装与复用

　　复用仓库内的 App Server、ACP、Windows Job、macOS 程序校验器及操作系统默认浏览器。沿用锁文件和既有许可证清单，不引入依赖、执行下载脚本或再分发第三方程序。只打开官方说明，下载、许可接受、系统更改及取消由用户在供应商窗口操作。Libravion 最多执行 12 次本地重检，每次检测等待上限为 20 秒。可以停止或重试，迟到的回执不会覆盖下一次检测。

　　入口为 [Codex](https://developers.openai.com/codex/cli)、[Antigravity](https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli)、[DeepSeek Harness](https://www.deepseek.com/harness/)、[MiniMax Code](https://code.minimax.io/docs/cli/quick-start)、[Grok Build 的 Cursor 兼容命令行](https://cursor.com/cli)。官方最新安装包仍可能超出现有受信版本，不能据此承诺支持。

## 授权脱敏实证与实机

　　首次探测因个人资料在使用而退出，未启动任何客户端。独占锁释放后，`659b88b` 的 Mac 原生宿主在授权范围内执行了一次无消息核对，使用既有程序门禁和临时 ACP 工作区。各客户端均已结束测试，未调用模型、登录、修改授权或读取私有令牌。授权证据仅限本机本次运行。

　　真实核对由人工授权后单独运行 `native_preview::tests::mac_onboarding_checks::native_onboarding_readback`，普通 CI 跳过。进程退出断言通过不代表所有产品连通。首轮测试入口缺少桌面启动时的程序绑定恢复。后续测试入口复用 `restore_selection`，以只读且拒绝符号链接的方式打开工作区，只恢复 Codex 程序绑定。合成库测试 `native_preview::tests::mac_onboarding_checks::probe_uses_read_only_selection_and_never_falls_back_on_unreadable_bindings` 已通过，覆盖只读、缺库、无效绑定和目录链接。真实复核另行登记。

| 产品 | 当前证据 | 尚待验证 |
| --- | --- | --- |
| Codex | 首轮未建立连接，测试入口未恢复桌面的程序选择，原因未定 | 真实绑定复核、账户、目录、额度、发送与恢复 |
| Antigravity | 已授权 1.6.4，现有 1.6.6 的 ARM64、程序摘要和 Google 签名匹配。旧授权失效 | 本人重新确认、登录、模型组额度、发送与恢复 |
| MiniMax Code | 隔离模式完成 ACP 1 握手，明确要求登录，无目录，计费阻断 | 官方订阅登录、default 权限、目录、流式发送与恢复 |
| DeepSeek Harness | 隔离模式完成 ACP 1 握手。创建空会话，断开重连后按原标识恢复，历史为空。筛选后可用模型为 0，计费阻断 | 账户版唯一 V4.1 Flash、真实计费来源与有消息历史的续接 |
| Grok Build | 兼容运行时完成 ACP 1 握手，要求登录，无目录，计费阻断。未声明关闭会话能力 | 原生登录与订阅。协议声明不能证明产品支持恢复 |

- [ ] Mac Personal 安装态 WKWebView，Codex 与 Antigravity 人工交接及本人验收。
- [ ] Windows 干净用户安装与 WebView2，未装、已装、旧版三组。等待指定节点。
