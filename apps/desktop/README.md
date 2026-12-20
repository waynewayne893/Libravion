# Libravion Web 工作台

　　在仓库根目录运行以下命令。验证环境为 Node.js 24.19.0 和 npm 11.17.0。保留仓库中的 `docs/assets/brand/`，应用从这里载入 v0.2 图标。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
npm run build
npm run dev
```

　　开发地址为 http://127.0.0.1:5173/ 。构建输出在 `apps/desktop/dist/`，运行 `npm run preview` 可通过 http://127.0.0.1:4173/ 验证构建结果。两个服务都只绑定回环地址，端口占用时会退出。按 Ctrl+C 停止。

## 体验范围

- 从顶部切换 Workspace 和 Control Center，或按 Ctrl+Shift+M。右上角可切换深浅主题。浏览器允许时，主题偏好保存在本地。
- 在工作台选择预设，输入目标，启动模拟会话。切换视图保留草稿，已关闭的标签可通过会话库重新打开。刷新页面会重置会话与草稿。
- 控制中心展示合成数据。终端、额度和待处理事项均为模拟内容，应用不会执行命令或发起实际调度。

　　浏览器预览仍使用进程内 Mock。桌面入口通过 Tauri IPC 读取本地数据库，与浏览器预览和 B01 保持分离。详见[桌面构建与运行](src-tauri/README.md)。

## 软件更新（Windows 安装版）

　　安装版在 Settings → 通用 → 软件更新 中提供 Stable / Preview 通道、当前版本与 Commit SHA、检查更新、更新日志、一键更新及受限回滚。更新由 Tauri 官方 Updater 验证签名和签名版本，并额外校验 SHA-256 与数据快照；运行中的 Agent 任务会阻止更新开始。数据保存在 `%LOCALAPPDATA%\com.libravion.desktop`，旧便携工作区只在首次启动时复制导入、不删除源目录。构建、发布与签名唯一操作规范见[Track A 发布与更新通道](../../docs/operations/TRACK-A-RELEASE-AND-UPDATES.md)。
