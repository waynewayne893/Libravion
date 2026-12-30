# Libravion Windows Personal Alpha · v0.1.0-alpha.1

状态：**READY FOR HUMAN HANDS-ON TEST — PARTIAL AGENT SUPPORT**

这是执行者交付，不是 Human 验收。`review=pending`，`acceptance=pending`。

## 安装

本机没有 NSIS 编译器，所以这版是便携包，不是安装向导。

1. 打开 `D:\Libravion\personal-alpha\v0.1.0-alpha.1\`。
2. 核对 `SHA256SUMS.txt`。
3. 直接运行同目录的 `Libravion.exe`，或先解压 `Libravion-0.1.0-alpha.1-windows-x64.zip` 再运行其中的 `Libravion.exe`。
4. 需要已安装的 WebView2 Runtime，以及本机已经登录过的 Codex 与 DeepSeek Harness。

解包后的 `Libravion.exe` 已在本机启动，出现 Tauri 窗口，关闭后进程退出码为 0。

## 可以使用

- Codex：沿用已有实机证据（自动连接、动态模型、连续对话、空闲后续写、退出与重启恢复）。本轮没有重跑完整专项。
- DeepSeek Harness：沿用已有实机证据。本轮没有重跑完整专项。
- 打开工作台后，满足条件的 Codex / DeepSeek 会自动初始化。切换页面不主动释放 Runtime。UNKNOWN 不自动重发。未知额度显示 UNKNOWN。

## 不能使用

- Antigravity 保持独立阻断。`--include-default-customizations=false` 已被官方帮助接受，并且一次隔离目录里的 `session/new` 没有把用户全局 hooks、plugins、skills 或 rules 复制进隔离 home。这还不能证明后续 prompt 不会打开用户全局 hooks，所以没有设置 `LIBRAVION_AGY_ISOLATION_PROVEN`，也没有做 AGY 自动连接、模型发现、流式对话、会话恢复或额度读取。
- `agy usage` 没有 `--gemini-dir`。隔离未证明时，额度按钮和后端都会在创建目录、启动 CLI 之前拒绝。

## 不要做

- 不要把 `LIBRAVION_AGY_ISOLATION_PROVEN=1` 写进环境来绕过阻断。
- 不要合并 `main`，这不是正式 Release。
