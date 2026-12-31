# 本地连接验收记录

## 合成与编译

　　从仓库根目录运行。Rust 命令前缀为 `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --bin Libravion`。进程测试使用现有 Node 合成对端和独立中文空格路径，每五轮终止一次空闲子进程，观察退出后再连接，检查新运行实例与断开后的宿主状态。无订阅消耗。

- [√] 前缀加 `native_preview::tests::native_onboarding_twenty_cycles -- --exact --nocapture`。20 轮正常断开，另有 4 次强制退出后重连。
- [√] 引导回归通过 TypeScript、38 个账户界面用例与 4 个原生 Antigravity 绑定用例。
- [ ] 前缀加 `native_preview::tests::native_onboarding_soak -- --exact --ignored --nocapture --test-threads=1`，同一 Host 至少运行 1800 秒。
- [ ] TypeScript、前端全量、Rust 全量、发布边界与许可检查。
- [ ] GitHub Actions 的 Mac 和 Windows 结果独立登记。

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
