# 本地连接验收记录

## 合成与编译

　　从仓库根目录运行。Rust 命令前缀为 `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --bin Libravion`。进程测试使用现有 Node 合成对端和独立中文空格路径，每五轮终止一次空闲子进程，观察退出后再连接，检查新运行实例与断开后的宿主状态。无订阅消耗。

- [√] 前缀加 `native_preview::tests::native_onboarding_twenty_cycles -- --exact --nocapture`。20 轮正常断开，另有 4 次强制退出后重连。
- [√] 引导回归通过 TypeScript、38 个账户界面用例与 4 个原生 Antigravity 绑定用例。
- [ ] 前缀加 `native_preview::tests::native_onboarding_soak -- --exact --ignored --nocapture --test-threads=1`，同一 Host 至少运行 1800 秒。
- [√] `npm run typecheck`、`npm run build` 与 `cd apps/desktop && node --test --test-concurrency=3 "test/*.test.mjs"` 通过。前端 996 项通过。宿主资源测试 `node --test apps/desktop/src-tauri/tests/desktop.test.mjs` 通过 3 项。
- [√] 运行 `apps/desktop/scripts/` 下的 `oss-compliance-check.py` 和 `test-oss-compliance.py`，许可证清单检查及两项回归通过。
- [√] 原生合成目录测试覆盖账户组、原生选择值、同名冲突、非 Flash、API、重复项、选项与发送前复核。未提交真实消息。
- [ ] Rust 全量、发布边界。
- [ ] GitHub Actions 的 Mac 和 Windows 结果独立登记。

## 隔离系统 WebView

- [√] 运行 `npm run build` 后，执行 `python3 -B apps/desktop/scripts/check-macos-account-panel.py --onboarding`。800、1024、1280 三种宽度通过五产品入口、官方帮助选项与本机重检，800 保留旧退出记录及重启要求。
- [√] 同一脚本使用 `--acp-exit`。1024、1152、1280 三种宽度验证终止拒绝、退出等待、主动断开和更新互锁。均在临时应用副本运行。未启动真实客户端或打开厂商网页，零消息，未改个人数据。

- [√] 默认账户脚本在 800、1024、1280 通过额度中心到管理账户、返回、重检和离线限制。原先切换到账户页触发第二次打开额度对话框。修复后仅显式的额度事件打开对话框。三轮分别记录 7 类客户端启动计数均为 0。脚本检查未分配草稿，保留发送限制。
- [√] 1.6.4 变更为 1.6.6 的卡片动作通过 React 合成状态验证。包括先绑定再重新授权、隔离模式不升级及核验失败时不提供授权。真实原生确认窗口和个人账户仍待本人核对。

## 官方安装与复用

　　复用仓库内的 App Server、ACP、Windows Job、macOS 程序校验器及操作系统默认浏览器。沿用锁文件和既有许可证清单，不引入依赖、执行下载脚本或再分发第三方程序。只打开官方说明，下载、许可接受、系统更改及取消由用户在供应商窗口操作。Libravion 最多执行 12 次本地重检，每次检测等待上限为 20 秒。可以停止或重试，迟到的回执不会覆盖下一次检测。

　　入口为 [Codex](https://developers.openai.com/codex/cli)、[Antigravity](https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli)、[DeepSeek Harness](https://www.deepseek.com/harness/)、[MiniMax Code](https://code.minimax.io/docs/cli/quick-start)、[Grok Build 的 Cursor 兼容命令行](https://cursor.com/cli)。官方最新安装包仍可能超出现有受信版本，不能据此承诺支持。

## 授权脱敏实证与实机

　　首次无消息联测未取得独占锁。确认应用资料已在使用，未启动客户端，也未改写任何授权。

| 产品 | 当前证据 | 尚待验证 |
| --- | --- | --- |
| Codex | 继承 App Server 接口 | 账户、目录、额度、发送与恢复 |
| Antigravity | 已授权 1.6.4，现有 1.6.6 的 ARM64、程序摘要和 Google 签名匹配。旧授权失效 | 本人重新确认、登录、模型组额度、发送与恢复 |
| MiniMax Code | 记录为隔离模式 | 官方订阅、default 权限、目录、流式发送与恢复 |
| DeepSeek Harness | 记录为隔离模式 | 账户目录唯一 V4.1 Flash、计费证明、会话标识与续接 |
| Grok Build | 复用 Cursor 兼容入口 | 原生登录、协议能力、订阅与恢复边界 |

- [ ] Mac Personal 安装态 WKWebView，Codex 与 Antigravity 人工交接及本人验收。
- [ ] Windows 干净用户安装与 WebView2，未装、已装、旧版三组。等待指定节点。
