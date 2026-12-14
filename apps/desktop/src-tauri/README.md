# Libravion Windows 宿主

　　桌面模式直接加载编译进 EXE 的 A01 静态资源。运行机需要 Windows x64 和 WebView2 Runtime。无需 Node.js、Rust、开发服务器或相邻的 dist 目录。当前交付是本地未签名的独立可执行文件。

## 构建与验证

　　在已配置 MSVC x64、Windows SDK、Rust stable MSVC、Node.js 24 和 npm 的 Windows 开发终端，从仓库根目录运行。建议使用干净工作树，避免把额外文件带入前端产物。

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm run build
Set-Location apps/desktop/src-tauri
cargo build --release --locked
cargo test --release --locked
```

　　默认产物为 `target/release/Libravion.exe`。设置了 `CARGO_TARGET_DIR` 时，产物位于该目录的 `release` 子目录。将 EXE 单独复制到空目录，确认 5173 和 4173 端口均未监听后双击。切换 Workspace 与 Control Center，关闭后再次打开。每次更新前端都要先重新构建 Web 资源，再重新编译宿主。

　　仅开发 Web 界面时，仍可在仓库根目录运行 `npm run dev`。原生窗口使用系统标题栏，启动时最大化。主题偏好由 WebView2 独立保存，模拟会话在退出时重置。

## 边界

　　宿主限定加载内嵌首页。只创建 main 窗口，拒绝外部导航、弹窗和下载。应用未注册业务 IPC、Shell、文件系统插件或真实 Provider。WebView2 本身会维护浏览器用户数据。这里的权限约束针对应用授予前端的能力。

　　图标由官方 Tauri CLI 2.13.1 从 `docs/assets/brand/libravion-mark-dark.svg` 生成。使用 `tauri icon` 输出到空的临时目录，仅取 `icon.ico` 和 `icon.png`。
