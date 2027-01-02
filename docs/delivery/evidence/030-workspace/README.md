# 0.3.0 收口的关键界面截图

全部来自实际运行界面的门禁，不是设计图。生成命令见 PR #85 正文。

| 文件 | 界面 | 来自哪道门禁 |
| --- | --- | --- |
| `workbench-home-dark-1440.png` | 统一工作台首页（深色） | ws03b 视觉矩阵 |
| `workbench-home-light-1440.png` | 统一工作台首页（浅色） | ws03b 视觉矩阵 |
| `agent-picker-dark-1440.png` | Composer 的 Agent 选择器：选的是「跟谁说话」 | ws03b 视觉矩阵 |
| `agent-accounts-words.png` | 账户中心：五个 Agent 各说各的事实，同一件事同一个词 | 日用场景第 10 项 |
| `formula-dark-1440.png` | 公式排版 | ws03b 视觉矩阵 |
| `workbench-home-dark-800.png` | 800×560 窄窗 | ws03b 视觉矩阵 |
| `settings-general-light-1440.png` | 设置（浅色） | ws03b 视觉矩阵 |
| `file-and-path-reference.png` | 放进对话的文件与路径：同一种引用标题 | 日用场景第 9 项 |
| `money-beside-formula.png` | 金额与公式并排 | 金额按原样读，旁边的公式照常排版 |
| `formula-on-screen.png` | 公式排版 | TeX 源码与公式里的美元符号都不到读者眼前 |
| `project-and-reading-place.png` | 多项目并行与阅读位置归属 | 日用场景第 3 项 |
| `process-exit-in-view.png` | 进程退出时错误卡自己走进视野 | 日用场景第 6 项 |
| `session-rename-archive.png` | 会话改名与归档恢复 | 日用场景第 16 项 |
| `project-archive.png` | 项目归档与恢复 | 日用场景第 19 项 |
| `webkit-800x560-light.png` | macOS WKWebView 原生，800×560 浅色 | WKWebView 矩阵 |

两份机读记录：

- `daily-scenarios-report.json` —— 日用场景门禁的每一项读数。
- `ws03b-audit-report.json` —— Chromium 视觉矩阵的截图清单与对比度读数。

## 工作区界面（新增门禁 `harness/studio-workspace-check.mjs`）

| 文件 | 界面 | 门禁查的是什么 |
| --- | --- | --- |
| `studio-preview-pdf.png` | PDF 预览 | 文本层被读出来，页数写清楚 |
| `studio-preview-png.png` | 图片预览 | 本地图片被画出来 |
| `studio-guard-unquoted-attachment.png` | 关闭标签前先问 | 没人引用的附件不会被静默丢掉 |
| `studio-tabs-after-restart.png` | 重启后的标签 | 标签清单回来了，标签里的东西照实说「待重开」 |
| `studio-launcher-agent-state.png` | Studio 的五个 Agent 按钮 | 与工作台别处共用同一份状态，被门禁关掉的那个点不了并说明原因 |
| `studio-cloud-receipt-states.png` | 云端任务回执台账 | 每条回执各说各的状态，提交结果未知的被锁住、不会读成已完成 |

`studio-workspace-report.json` —— 这道门禁的每一项读数（十二项：六种文件的预览、一种读不了的文件、标签标记、关闭前的询问、重启后的标签、五个 Agent 共用同一份状态、云端回执各说各的状态）。
