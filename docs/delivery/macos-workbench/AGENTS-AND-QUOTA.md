# Agent 接入、额度与项目交接

[Build 288 源码](https://github.com/kody1126/Libravion/commit/b536fcddececc6b2851413a70b8c8aeaad7766b1) · [本轮认领](https://github.com/waynewayne893/Libravion/issues/49#issuecomment-8114567987) · **真实接入与跨 Agent 接续受阻**

本轮 Human 限定离线测试。没有启动任何真实 Agent，没有获取真实账户、授权、订阅或余额，也没有用历史模型列表替代当前连接。下表写明代码尝试识别的本机名称和已有接口的能力，不推断第三方服务是否提供其他接口。

## 六个独立来源

| Agent | 检测及可信边界 | 连接和授权 | 额度来源及无法读取时的表现 | 真实读取、聊天、工程 |
| --- | --- | --- | --- | --- |
| Codex | 识别桌面包、内嵌工具和 `codex`。可直接复用固定目录已验证的 0.179.0，本机静态核验通过 | 仅 B1 隔离运行时。须确认连接，已有合规独立授权可重新核对，未授权使用官方登录。外部客户端凭据不导入 | 已有连接的 `account/read` 与 `account/rateLimits/read`。未登录、API 账户、未返回窗口和读取失败分别显示 | 本轮均未执行。B2 关闭 |
| Antigravity | 桌面包与 `agy`、`antigravity` 分开识别 | 未核定 Mac 插件与进程隔离，不能自动启动 | 引导查看官方用量页。本地插件探测保持禁用，不填百分比 | 无 |
| DeepSeek Harness | 桌面包与 `dsh`、`deepseek-harness` | Mac 尚无已准入的 ACP 运行、认证和停止链路 | 受支持的会话分组不代表账户金额。引导区分充值与赠送钱包 | 无，仅有合成交接 |
| MiniMax Code | 桌面包与 `minimax-code`、`mcode` | 未准入 Mac 启动、登录和订阅核验 | 仅可信回执可标明订阅或按量计费，提示在供应商端查看用量。本轮未调用 | 无 |
| Cursor | 独立桌面包和 `cursor-agent`，不以通用 `agent` 命名判定 | 检测与连接分离，未准入 Mac 运行时 | 无本宿主已验证的查询。保留不可用状态 | 无 |
| Grok Build | 独立桌面包和 `grok`、`grok-build`，不继承 Cursor 的标识 | 独立卡片及状态，无已准入的 Mac 运行时 | 没有可验证的查询结果，不复用 Cursor 额度 | 无 |

自动探测只检查受限位置的文件和版本元数据。手选文件由系统选择器返回，核验文件身份、来源与版本，不能把一个可执行文件变成运行许可。找不到不代表未安装。受限版本没有“已连接”回执。修复入口只允许在 Finder 中定位挂载映像上摘要匹配的固定包，不执行安装。生产选择器、Finder 和安装器未在本轮操作。

**核查入口**　[mac_environment.rs](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/src-tauri/src/mac_environment.rs) · [MacEnvironment.tsx](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/src/MacEnvironment.tsx) · [AgentAccountCenter.tsx](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/src/AgentAccountCenter.tsx) · [accountConnection.ts](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/src/accountConnection.ts)

## 如何判读额度

- 额度中心可从工作台、设置、Agent 详情及对话中的模型区域访问。打开面板不触发推理。默认由本人刷新，只有本次查看主动勾选后，前台有效连接才允许按 10 分钟间隔重新核对。账户或连接变化使旧结果失效。
- Codex 在同一连接内两次调用 `account/read` 并设置 `refreshToken=false`，其间读取订阅限制。仅接受同一身份和工作区的结果。即使显示字段相同，收到账号更新通知也拒绝沿用旧快照。模型目录不构成登录或额度凭证。
- 使用实际返回的主、副窗口和分组。时长来自窗口分钟数，重置来自供应商时间，余量依据合法的已用百分比计算。仅在实际返回时标记 5 小时或一周。模型专属信息须匹配当前模型与明确标识。消费上限不能被正向可用信号覆盖。
- 最新读取、同身份缓存、过期、失败、未连接与不可查询分别显示。没有返回值时保留未知。重置时间到达后等待重新核对，不自行补满。单列额外 Credits、普通额度及已知的重置次数，不折算为货币或 API 余额。
- Mac B1 禁止额外的 `account/usage/read` 调用出站，未拓宽允许列表。没有真实 API 用量或余额证据。无自动付费、购买、Agent 切换或重发。

**核查入口**　[agent_account.rs](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/src-tauri/src/agent_account.rs) · [native.rs](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/src-tauri/src/native.rs) · [QuotaCenter.tsx](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/src/QuotaCenter.tsx) · [quotaModel.ts](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/src/quotaModel.ts) · [quota-center.test.mjs](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/test/quota-center.test.mjs)

## 项目交接的验证范围

1. 项目独立存储目标、决策、进度、待办、引用、成果、问题和下一步。编辑生成新版本，删除保留删除标记。可追溯来源与旧版本，删除不承诺安全擦除。
2. 摘录必须来自同一项目、仍有效且已完成的会话记录。摘要按选中条目在本机生成，本人确认后才写入。目标变更和版本过期会阻止使用旧预览。
3. 新会话默认不带内容。确认目标 Agent、模型与实际文本后，原生端只准新会话使用一次，最迟 10 分钟失效。发送保留阶段再核对。切换、篡改、超时、重放或重启均不可用旧许可。拒绝交接时不静默发送裸草稿。
4. Rust 使用合成 Codex → DSH 和反向会话，验证原生预留、目标不匹配、归档/移动竞态和重放。组件测试验证切换时取消附带内容，隔离 Tauri 验证修订、摘录、摘要、重开与重新选择。进程中断后未提交事务回滚，已确认内容保留，临时许可失效。
5. 已知敏感模式与隐藏标记受到拦截，这不能代替本人核读预览。没有读取引用文件、默认传输历史、配置 MCP、执行 Skill 或向 Agent 授予目录权限。

**真正的接续验收仍未发生。** 还需两个分别获准的真实 Provider，A 完成任务，本人确认成果和下一步，B 仅凭所选内容实际接续，再重开检查数据。工程任务还须单独解除相应的运行限制。正式证据只记录脱敏结果，不上传聊天原文或账号。

**核查入口**　[project_context.rs](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/src-tauri/src/project_context.rs) · [project_context_access.rs](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/src-tauri/src/native_preview/project_context_access.rs) · [project-context.test.mjs](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/test/project-context.test.mjs) · [stage02-macos-ui.js](https://github.com/kody1126/Libravion/blob/b536fcddececc6b2851413a70b8c8aeaad7766b1/apps/desktop/scripts/stage02-macos-ui.js)

## 其他账户与资源

Google 主账户有独立的公开桌面客户端 ID 配置、登录、退出和身份界面。本机只测试公开标识的格式、保存、恢复及移除。未配置生产 OAuth、访问 Keychain、打开浏览器或验证回调。没有主账户不阻断本地工作。

Skills 和 MCP 的发现与筛选限于元数据。定位前复核选中条目的身份和版本，配置项存在不代表服务器已连接。未读取配置正文、导入秘密、启动服务或授权工具调用。Darwin PTY 仅测试文件描述符和终端行为，没有真实会话执行。

[回归输出](checks.log) · [37 项对齐](WINDOWS-MACOS-FEATURE-PARITY.md) · [未决事项](KNOWN-LIMITATIONS.md)
