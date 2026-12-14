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

　　`src/main.tsx` 只注入进程内 Mock。应用通过 `src/workbench.ts` 的 `WorkbenchProvider` 读取快照、启动会话和记录消息。该接口限定在应用内部，与独立交付的 B01 契约分离。Vite 使用相对资源路径，本版本未接入 Tauri 或真实 Provider。
