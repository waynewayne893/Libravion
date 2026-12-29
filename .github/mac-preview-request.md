Apple 芯片 Mac 个人工程候选版（0.2.0-preview.14）

- 继承已发布 Build 440（`ab6aa0d5ef16d78880b8f60f3798a8ebc6aa1e5c` / `0.2.0-preview.12`）与 PR #69 全部当前版本收敛成果及已核验的 MiniMax PR #68 UI/UX 与数学公式增量。
- 统一保留五个产品入口：Codex、Antigravity、DeepSeek Harness、MiniMax Code、Grok Build；不建立独立 Cursor 入口。
- 修复 Markdown / KaTeX 公式边界缺陷（闭合 `$$` 后正文保留、未闭合公式不吞掉后续标题/正文、紧邻段落的块级公式、普通货币金额与区间不误解析、失败回退保留原文），并保持 `trust: false` / `maxSize: 10` / `maxExpand: 1000` 与 CSP 不放宽。
- 补齐全部生产分发第三方许可证原文并打入 macOS App、DMG、更新包及 Windows 便携包，完整转录 `katex@0.19.4` 全部 20 个 `.woff2` 字体（19 个独立资源 + 1 个 CSS 内联 `KaTeX_Size3-Regular.woff2`）的 SFNT 原始版权（Design Science, Inc. 2009-2010 / Khan Academy 2014-2018）及全部 12 个 Reserved Font Names（SIL OFL 1.1）。
- 恢复受信任历史 9 条目已发布回滚包（Build 440 / 429 / 424，按版本、Build、Commit 与 SHA-256 精确锁定）的回滚兼容性；前向安装继续强制要求完整 15 条目与许可证原文。
- 强化签名工作流信任链：固定 `source_sha`、`source_tree`、授权分支、Draft Release 来源证明、签名前包内身份与许可证复核、签发环境审批边界（`mac-preview-signing`）及签后 `minisign-verify` 密码学验签与篡改拒绝。
- 保持 `AUTH-B3 REJECTED`、`AUTH-B4-T1A HOLD`、`REVIEWED_HUMAN_PTY = false`。
- 当前应用仅含本机临时签名（ad-hoc），未经 Apple Developer ID 签名或公证；本候选仅用于受控签名与更新清单生成，未经 Human 批准不发布 Release、不切换正式更新通道、不更换签名公钥。
