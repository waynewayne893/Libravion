# Libravion 完整开源项目致谢名单与版权归属登记表 (`OPEN-SOURCE-ACKNOWLEDGEMENTS-REGISTRY.md`)

> **0.2.0 实际随包范围说明**：下表保留了 PR #72 的完整评估基线；Libravion 0.2.0 实际仅集成只读且已验证的组件：`@xyflow/react@13.1.0`、`@dagrejs/dagre@3.1.5`、`lowlight@3.3.0`、`highlight.js@11.13.0`、`diff2html@3.8.34`、`minisearch@7.3.0`、`grep-searcher`、`grep-regex`、`grep-matcher`、`serde_yaml_ng`、`gix-discover`、`tracing`。因安全门禁与解析器兼容性要求，`portable-pty`、`@xterm/*`、`@codemirror/*` 与 `unified`/`remark-*` 未随 0.2.0 打包分发；准确随包清单以 [sbom.cdx.json](sbom.cdx.json) 与 [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) 为准。

**基准分支 / 锚点**：`feat/oss-asset-integration-49`（基线 PR #69 Build 509 `e3fee04fbad67ad8e272814745d1c64b5c2ea7ec`）。  
**锁文件溯源**：
- `package-lock.json` SHA-256：`15555ae51f6ed4c488c74888355d1f4abab83694d965b6e88f096e01db50e88b`（`209` 个锁定 npm 组件）
- `apps/desktop/src-tauri/Cargo.lock` SHA-256：`d9d3478bcdaf19905255c5fd7893f0d8ec2632faba9b44f67aeaa0527c72527c`（`549` 个锁定 Cargo 组件）
- 机器可读物料清单：[sbom.cdx.json](sbom.cdx.json)（总计 **`758`** 个组件）

> **原则说明**：本表严格区分 **实际复用（A）**、**间接依赖（B）** 与 **仅参考项目（C）**。所有版本号、许可证与版权声明均直接从锁定依赖与本地缓存上游 `package.json` / `Cargo.toml` / `LICENSE*` / SFNT 表核验提取；未声明具体年份的上游仓库按原文如实记录，不猜测或编造版权信息。

---

## 类别 A：实际复用（Actual Reuse）

### A1. 前端直接运行时依赖（npm — 28 项）

| 项目名称 | 原始 GitHub / 上游地址 | 作者或维护组织 | 版本 | 许可证 | 实际复用范围 | 版权声明 |
| --- | --- | --- | --- | --- | --- | --- |
| `@tauri-apps/api` | https://github.com/tauri-apps/tauri | Tauri Programme within The Commons Conservancy | `2.13.0` | `Apache-2.0 OR MIT` | `Desktop.tsx` 及全部 IPC 调用层 | `Copyright (c) 2017 - Present Tauri Apps Contributors` |
| `react` | https://github.com/facebook/react | Meta Platforms, Inc. | `19.3.1` | `MIT` | 全部前端视图与组件模型 | `Copyright (c) Meta Platforms, Inc. and affiliates.` |
| `react-dom` | https://github.com/facebook/react | Meta Platforms, Inc. | `19.3.1` | `MIT` | `src/main.tsx` DOM 挂载与渲染 | `Copyright (c) Meta Platforms, Inc. and affiliates.` |
| `lucide-react` | https://github.com/lucide-icons/lucide | Lucide Contributors / Eric Fennis / Cole Bemis | `0.552.0` | `ISC`（Feather 部分 `MIT`） | 全站 UI 矢量图标 | `Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2023 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2025.` |
| `katex` | https://github.com/KaTeX/KaTeX | Khan Academy and contributors | `0.19.4` | `MIT`（字体为 `SIL-OFL-1.1`） | `src/Markdown.tsx`、`vite.config.ts` 数学公式排版（`trust: false, maxSize: 10, maxExpand: 1000`） | `Copyright (c) 2013-2020 Khan Academy and other contributors` |
| `unified` | https://github.com/unifiedjs/unified | Titus Wormer / unifiedjs | `11.0.5` | `MIT` | `src/markdownParser.ts` AST 管线 | `Copyright (c) 2015 Titus Wormer <tituswormer@gmail.com>` |
| `remark-parse` | https://github.com/remarkjs/remark | Titus Wormer / remarkjs | `11.0.0` | `MIT` | `src/markdownParser.ts` CommonMark 解析 | `Copyright (c) 2014 Titus Wormer <tituswormer@gmail.com>` |
| `remark-gfm` | https://github.com/remarkjs/remark-gfm | Titus Wormer / remarkjs | `4.0.1` | `MIT` | `src/markdownParser.ts` GFM 表格/删除线/任务列表 | `Copyright (c) Titus Wormer <tituswormer@gmail.com>` |
| `lowlight` | https://github.com/wooorm/lowlight | Titus Wormer (`wooorm`) | `3.3.0` | `MIT` | `src/markdownHighlight.ts` 16 语言纯 JS 高亮（零原始 HTML） | `Copyright (c) Titus Wormer <tituswormer@gmail.com>` |
| `highlight.js` | https://github.com/highlightjs/highlight.js | Ivan Sagalaev & highlight.js team / Josh Goebel | `11.13.0` | `BSD-3-Clause` | `src/markdownHighlight.ts` 按需导入 16 种语法定义 | `Copyright (c) 2006, Ivan Sagalaev.` |
| `@xterm/xterm` | https://github.com/xtermjs/xterm.js | The xterm.js authors / SourceLair | `6.0.0` | `MIT` | `src/components/TerminalViewport.tsx`、`HumanTerminal.tsx` 懒加载只读终端视口 | `Copyright (c) 2017-2019, The xterm.js authors; Copyright (c) 2014-2016, SourceLair Private Company` |
| `@xterm/addon-fit` | https://github.com/xtermjs/xterm.js/tree/master/addons/addon-fit | The xterm.js authors | `0.11.0` | `MIT` | `TerminalViewport.tsx` 自适应尺寸插件 | `Copyright (c) 2019, The xterm.js authors` |
| `diff2html` | https://github.com/rtfpessoa/diff2html | Rodrigo Fernandes (`rtfpessoa`) | `3.8.34` | `MIT` | `src/components/DiffViewer.tsx`、`ProjectGitPanel.tsx`（仅调 `parse()`，React 安全渲染） | `Copyright 2014-2016 Rodrigo Fernandes https://rtfpessoa.github.io/` |
| `@codemirror/state` | https://code.haverbeke.berlin/codemirror/state (镜像: https://github.com/codemirror/state) | Marijn Haverbeke & contributors | `6.7.6` | `MIT` | `src/components/CodeEditorView.tsx` 编辑器状态 | `Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others` |
| `@codemirror/view` | https://code.haverbeke.berlin/codemirror/view (镜像: https://github.com/codemirror/view) | Marijn Haverbeke & contributors | `6.44.5` | `MIT` | `CodeEditorView.tsx` 懒加载视图层 | `Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others` |
| `@codemirror/language` | https://code.haverbeke.berlin/codemirror/language (镜像: https://github.com/codemirror/language) | Marijn Haverbeke & contributors | `6.13.1` | `MIT` | `CodeEditorView.tsx` 语法高亮基座 | `Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others` |
| `@codemirror/commands` | https://code.haverbeke.berlin/codemirror/commands (镜像: https://github.com/codemirror/commands) | Marijn Haverbeke & contributors | `6.11.2` | `MIT` | `CodeEditorView.tsx` 编辑命令（仅非只读启用） | `Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others` |
| `@codemirror/lang-css` | https://github.com/codemirror/lang-css | Marijn Haverbeke & contributors | `6.3.1` | `MIT` | `CodeEditorView.tsx` CSS 语法 | `Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others` |
| `@codemirror/lang-html` | https://code.haverbeke.berlin/codemirror/lang-html (镜像: https://github.com/codemirror/lang-html) | Marijn Haverbeke & contributors | `6.4.12` | `MIT` | `CodeEditorView.tsx` HTML/XML 语法 | `Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others` |
| `@codemirror/lang-javascript` | https://github.com/codemirror/lang-javascript | Marijn Haverbeke & contributors | `6.2.5` | `MIT` | `CodeEditorView.tsx` JS/TS/JSX/TSX 语法 | `Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others` |
| `@codemirror/lang-json` | https://github.com/codemirror/lang-json | Marijn Haverbeke & contributors | `6.0.2` | `MIT` | `CodeEditorView.tsx` JSON 语法 | `Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others` |
| `@codemirror/lang-markdown` | https://code.haverbeke.berlin/codemirror/lang-markdown (镜像: https://github.com/codemirror/lang-markdown) | Marijn Haverbeke & contributors | `6.5.3` | `MIT` | `CodeEditorView.tsx` Markdown 语法 | `Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others` |
| `@codemirror/lang-python` | https://github.com/codemirror/lang-python | Marijn Haverbeke & contributors | `6.2.1` | `MIT` | `CodeEditorView.tsx` Python 语法 | `Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others` |
| `@codemirror/lang-rust` | https://github.com/codemirror/lang-rust | Marijn Haverbeke & contributors | `6.0.2` | `MIT` | `CodeEditorView.tsx` Rust 语法 | `Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others` |
| `@lezer/highlight` | https://code.haverbeke.berlin/lezer/highlight (镜像: https://github.com/lezer-parser/highlight) | Marijn Haverbeke & contributors | `1.2.5` | `MIT` | `CodeEditorView.tsx` 令牌高亮表 | `Copyright (C) 2018 by Marijn Haverbeke <marijn@haverbeke.berlin> and others` |
| `@xyflow/react` | https://github.com/xyflow/xyflow | webkid GmbH (`xyflow`) | `13.1.0` | `MIT` | `src/workflow/TopologyGraph.tsx`、`Run.tsx` 只读 DAG 拓扑投影 | `Copyright (c) 2019-2025 webkid GmbH` |
| `@dagrejs/dagre` | https://github.com/dagrejs/dagre | Chris Pettitt / dagrejs | `3.1.5` | `MIT` | `src/workflow/TopologyGraph.tsx` 确定性 `LR` 有向无环图布局 | `Copyright (c) 2012-2014 Chris Pettitt` |
| `@xyflow/react`（协作空间模块复用同一版本） | https://github.com/xyflow/xyflow | webkid GmbH (`xyflow`) | `13.1.0` | `MIT` | `apps/desktop/src/universe/` 协作空间的自由画布（拖拽、平移、缩放、选中、连线） | `Copyright (c) 2019-2025 webkid GmbH` |
| `@dagrejs/dagre`（协作空间模块复用同一版本） | https://github.com/dagrejs/dagre | Chris Pettitt / dagrejs | `3.1.5` | `MIT` | `apps/desktop/src/universe/layout.ts` 按前置依赖给空间排布 | `Copyright (c) 2012-2014 Chris Pettitt` |
| `minisearch` | https://github.com/lucaong/minisearch | Luca Ongaro | `7.3.0` | `MIT` | `src/sessionSearch.ts` 只读会话 BM25 + 中文双字分词检索 | `Copyright 2022 Luca Ongaro` |

### A2. 前端构建与测试开发依赖（npm devDependencies — 6 项，不直接打入运行时产物）

| 项目名称 | 原始 GitHub 地址 | 作者或维护组织 | 版本 | 许可证 | 实际复用范围 | 版权声明 |
| --- | --- | --- | --- | --- | --- | --- |
| `@types/react` | https://github.com/DefinitelyTyped/DefinitelyTyped | DefinitelyTyped contributors | `19.3.3` | `MIT` | TypeScript 类型检查 | DefinitelyTyped MIT contributors |
| `@types/react-dom` | https://github.com/DefinitelyTyped/DefinitelyTyped | DefinitelyTyped contributors | `19.3.0` | `MIT` | TypeScript 类型检查 | DefinitelyTyped MIT contributors |
| `react-is` | https://github.com/facebook/react | Meta Platforms, Inc. | `19.3.1` | `MIT` | 测试工具链 | `Copyright (c) Meta Platforms, Inc. and affiliates.` |
| `react-test-renderer` | https://github.com/facebook/react | Meta Platforms, Inc. | `19.3.1` | `MIT` | 组件单元测试 | `Copyright (c) Meta Platforms, Inc. and affiliates.` |
| `typescript` | https://github.com/microsoft/TypeScript | Microsoft Corp. | `5.9.3` | `Apache-2.0` | 编译期类型检查 | Microsoft Corporation (`Apache-2.0`) |
| `vite` | https://github.com/vitejs/vite | Evan You & Vite contributors | `7.3.8` | `MIT` | 前端开发服务器与生产打包 | Evan You and Vite contributors (`MIT`) |

### A3. Rust 直接依赖（Cargo — 36 项：20 通用运行时 + 1 构建 + 11 macOS + 2 Windows + 2 仅测试）

| 项目名称 | 原始 GitHub 地址 | 作者或维护组织 | 版本（`Cargo.toml` / 锁版本） | 许可证 | 实际复用范围 | 版权声明 |
| --- | --- | --- | --- | --- | --- | --- |
| `base64` | https://github.com/marshallpierce/rust-base64 | Alice Maz, Marshall Pierce | `0.21.7`（直接锁定） | `MIT OR Apache-2.0` | 运行时编码/解码（签名公钥、摘要） | `Copyright (c) 2015 Alice Maz` |
| `serde` | https://github.com/serde-rs/serde | Erick Tryzelaar, David Tolnay | `1.0.230` | `MIT OR Apache-2.0` | 全后端序列化/反序列化 | Serde contributors (`MIT OR Apache-2.0`) |
| `serde_json` | https://github.com/serde-rs/json | Erick Tryzelaar, David Tolnay | `1.0.157` | `MIT OR Apache-2.0` | JSON 规范字典序摘要与 IPC（禁用 `preserve_order`） | Serde contributors (`MIT OR Apache-2.0`) |
| `sha2` | https://github.com/RustCrypto/hashes | RustCrypto Developers | `0.11.3` | `MIT OR Apache-2.0` | 更新包/工作流/审批 SHA-256 校验 | `Copyright (c) 2016-2026 The RustCrypto Project Developers` |
| `openidconnect` | https://github.com/ramosbugs/openidconnect-rs | David A. Ramos | `4.0.1` | `MIT` | Google 桌面 OAuth/OIDC 登录（`default-features = false`） | `Copyright (c) 2018 David Ramos` |
| `httparse` | https://github.com/seanmonstar/httparse | Sean McArthur | `1.10.1` | `MIT OR Apache-2.0` | 桌面回调 HTTP 解析 | `Copyright (c) 2015-2025 Sean McArthur` |
| `subtle` | https://github.com/dalek-cryptography/subtle | Isis Lovecruft, Henry de Valence | `2.6.1` | `BSD-3-Clause` | 恒定时间摘要比较 | `Copyright (c) 2016-2024 Isis Agora Lovecruft; 2016-2017 Henry de Valence` |
| `rusqlite` | https://github.com/rusqlite/rusqlite | The rusqlite developers | `0.37.0` | `MIT` | 本地 SQLite v14（`bundled`, `backup`, FTS5） | `Copyright (c) 2014 The rusqlite developers` |
| `tauri` | https://github.com/tauri-apps/tauri | Tauri Programme within The Commons Conservancy | `2.13.1` | `Apache-2.0 OR MIT` | 原生桌面宿主（`permissions: []`） | `Copyright (c) 2017 - Present Tauri Apps Contributors` |
| `reqwest` | https://github.com/seanmonstar/reqwest | Sean McArthur | `0.13.5` | `MIT OR Apache-2.0` | 阻塞 JSON HTTP 客户端（`native-tls`） | `Copyright (c) 2016-2026 Sean McArthur` |
| `semver` | https://github.com/dtolnay/semver | David Tolnay | `1.0.28` | `MIT OR Apache-2.0` | 更新通道 SemVer 校验 | David Tolnay (`MIT OR Apache-2.0`) |
| `tauri-plugin-updater` | https://github.com/tauri-apps/plugins-workspace | Tauri Programme within The Commons Conservancy | `2.14.1` | `Apache-2.0 OR MIT` | 应用内 Minisign 签名更新（`requireSignedVersion: true`） | Tauri Programme within The Commons Conservancy |
| `url` | https://github.com/servo/rust-url | The rust-url developers | `2.5.9` | `MIT OR Apache-2.0` | 更新源/MCP/回调 URL 校验 | `Copyright (c) 2013-2025 The rust-url developers` |
| `grep-searcher` | https://github.com/BurntSushi/ripgrep/tree/master/crates/searcher | Andrew Gallant (`BurntSushi`) | `0.1.18` | `Unlicense OR MIT` | `source_search.rs` 受控快照检索引擎 | `Copyright (c) 2015 Andrew Gallant` |
| `grep-regex` | https://github.com/BurntSushi/ripgrep/tree/master/crates/regex | Andrew Gallant (`BurntSushi`) | `0.1.15` | `Unlicense OR MIT` | `source_search.rs` `fixed_strings(true)` 防 ReDoS | `Copyright (c) 2015 Andrew Gallant` |
| `grep-matcher` | https://github.com/BurntSushi/ripgrep/tree/master/crates/matcher | Andrew Gallant (`BurntSushi`) | `0.1.10` | `Unlicense OR MIT` | `source_search.rs` 匹配器接口 | `Copyright (c) 2015 Andrew Gallant` |
| `portable-pty` | https://github.com/wezterm/wezterm | Wez Furlong | `0.9.0` | `MIT` | `pty_adapter.rs` 几何/能力探测（`REVIEWED_HUMAN_PTY: false`） | Wez Furlong (`MIT`) |
| `serde_yaml_ng` | https://github.com/acatton/serde-yaml-ng | Antoine Catton | `0.10.0` | `MIT` | `skill_frontmatter.rs` 16KB 有界 `SKILL.md` 解析与脱敏 | `Copyright 2024 Antoine Catton; Copyright 2016-2024 David Tolnay` |
| `gix-discover` | https://github.com/GitoxideLabs/gitoxide | Sebastian Thiel (`GitoxideLabs`) | `0.58.0` | `MIT OR Apache-2.0` | `github_cli.rs` 纯 Rust 仓库/工作树发现（`sha1`） | Sebastian Thiel & gitoxide contributors (`MIT OR Apache-2.0`) |
| `tracing` | https://github.com/tokio-rs/tracing | Eliza Weisman, Tokio Contributors | `0.1.44` | `MIT` | `diagnostics.rs` 脱敏诊断封装 | `Copyright (c) 2019 Tokio Contributors` |
| `tauri-build` | https://github.com/tauri-apps/tauri | Tauri Programme within The Commons Conservancy | `2.8.1` | `Apache-2.0 OR MIT` | `build.rs` 构建期依赖 | `Copyright (c) 2017 - Present Tauri Apps Contributors` |
| `flate2` | https://github.com/rust-lang/flate2-rs | Alex Crichton, Josh Triplett | `1.1.11` | `MIT OR Apache-2.0` | macOS `mac_update_bundle.rs` gzip 解压校验 | `Copyright (c) 2014-2026 Alex Crichton` |
| `tar` | https://github.com/composefs/tar-rs | The tar-rs Project Contributors | `0.4.47` | `MIT OR Apache-2.0` | macOS `mac_update_bundle.rs` USTAR 原始解析 | `Copyright (c) The tar-rs Project Contributors` |
| `chrono` | https://github.com/chronotope/chrono | Kang Seonghoon & chrono contributors | `0.4.46` | `MIT OR Apache-2.0` | macOS 运行时及通用测试时间戳处理 | `Copyright (c) 2014-2026, Kang Seonghoon and contributors` |
| `libc` | https://github.com/rust-lang/libc | The Rust Project Developers | `0.2.191` | `MIT OR Apache-2.0` | macOS 进程组/flock/文件描述符调用 | `Copyright (c) The Rust Project Developers` |
| `tempfile` | https://github.com/Stebalien/tempfile | Steven Allen & Rust contributors | `3.27.0` | `MIT OR Apache-2.0` | macOS 安全临时目录与原子写入 | `Copyright (c) 2015 Steven Allen` |
| `objc2-app-kit` | https://github.com/madsmtm/objc2 | Mads Marquart & objc2 contributors | `0.3.2` | `Zlib OR Apache-2.0 OR MIT` | macOS 原生弹窗/面板/窗口 API | objc2 contributors（无独立常规 COPYRIGHT 文件，源声明 `Zlib OR Apache-2.0 OR MIT`） |
| `objc2-foundation` | https://github.com/madsmtm/objc2 | Mads Marquart & objc2 contributors | `0.3.2` | `MIT` | macOS Foundation `NSString`/`NSURL` 绑定 | objc2 contributors（无独立常规 COPYRIGHT 文件，源声明 `MIT`） |
| `plist` | https://github.com/ebarnard/rust-plist/ | Ed Barnard | `1.10.5` | `MIT` | macOS `Info.plist` 身份校验 | `Copyright (c) 2015 Edward Barnard` |
| `toml` | https://github.com/toml-rs/toml | toml-rs contributors | `1.2.3+spec-1.1.0` | `MIT OR Apache-2.0` | macOS 本地 MCP TOML 配置发现 | `Copyright (c) Individual contributors` |
| `security-framework` | https://github.com/kornelski/rust-security-framework | Steven Fackler, Kornel | `3.7.0` | `MIT OR Apache-2.0` | macOS Keychain 只读访问 | `Copyright (c) 2015 Steven Fackler` |
| `system-configuration` | https://github.com/mullvad/system-configuration-rs | Mullvad VPN | `0.8.0` | `MIT OR Apache-2.0` | macOS 系统代理探测 | `Copyright (c) 2024 Mullvad VPN AB` |
| `windows-sys` | https://github.com/microsoft/windows-rs | Microsoft Corporation | `0.61.2`（直接锁定） | `MIT OR Apache-2.0` | Windows Job Objects / 文件 / 安全 API | `Copyright (c) Microsoft Corporation.` |
| `windows` | https://github.com/microsoft/windows-rs | Microsoft Corporation | `0.62.2` | `MIT OR Apache-2.0` | Windows Shell / UI / COM API | `Copyright (c) Microsoft Corporation.` |
| `rand` | https://github.com/rust-random/rand | The Rand Project Developers | `0.8.8` | `MIT OR Apache-2.0` | 仅 `[dev-dependencies]` 测试 | `Copyright 2018 Developers of the Rand project; Copyright (c) 2014 The Rust Project Developers` |
| `rsa` | https://github.com/RustCrypto/RSA | RustCrypto Developers, dignifiedquire | `0.9.10` | `MIT OR Apache-2.0` | 仅 `[dev-dependencies]` 测试 | RustCrypto Developers (`MIT OR Apache-2.0`) |

### A4. 随包字体资产（20 个 `.woff2` 文件 / 12 个 Reserved Font Names）

- **来源**：`katex@0.19.4` / https://github.com/KaTeX/katex-fonts（SFNT `Version 1.1; ttfautohint (v1.8.3)`），含 `19` 个 `apps/desktop/dist/assets/KaTeX_*.woff2` 独立文件 + `1` 个 CSS `data:font/woff2` 内联 `KaTeX_Size3-Regular.woff2`（3,624 B）。`.woff`/`.ttf` 已通过 Vite 插件排除。
- **许可证**：`SIL Open Font License, Version 1.1`（http://scripts.sil.org/OFL），完整原文与 20 字体逐一清单见 [licenses/KATEX-FONTS-SIL-OFL-1.1.txt](../../licenses/KATEX-FONTS-SIL-OFL-1.1.txt)。
- **原始版权声明（SFNT `nameID 0` / `nameID 13`）**：`Copyright (c) 2009-2010, Design Science, Inc. (<www.mathjax.org>)`；`Copyright (c) 2014-2018 Khan Academy (<www.khanacademy.org>)`。
- **12 个 Reserved Font Names**：`KaTeX_AMS`、`KaTeX_Caligraphic`、`KaTeX_Fraktur`、`KaTeX_Main`、`KaTeX_Math`、`KaTeX_SansSerif`、`KaTeX_Script`、`KaTeX_Size1`、`KaTeX_Size2`、`KaTeX_Size3`、`KaTeX_Size4`、`KaTeX_Typewriter`。

---

## 类别 B：间接依赖（Transitive Dependencies）

### B1. 全量数量与 SPDX 许可证分布（来自 `docs/open-source/sbom.cdx.json`）

- 总计 **`758`** 个锁定组件：`209` 个 npm 组件（`34` 直接 + `175` 间接/平台可选）+ `549` 个 Cargo 组件（`36` 直接 + `513` 间接），即 **间接依赖合计 `688` 个**。
- **强著佐权（GPL-only / AGPL / SSPL / EUPL / BUSL）数量：`0`**。
- 关键合规说明（如实披露，不隐瞒）：
  - **5 个 `MPL-2.0` 间接 Cargo crate**（仅作为 `selectors`/`cssparser` 等构建/Tauri 间接链路引入，非直接依赖）：`cssparser-macros@0.7.1`、`cssparser@0.38.0`、`dtoa-short@0.3.5`、`option-ext@0.2.0`、`selectors@0.41.0`（MPL-2.0 为文件级弱著佐权，未修改其源码可直接静态链接分发）。
  - **2 个多许可含 `LGPL-2.1-or-later` 备选的间接 Cargo crate**：`r-efi@5.3.0`、`r-efi@7.2.0`（许可为 `MIT OR Apache-2.0 OR LGPL-2.1-or-later`，Libravion 按 `MIT` 或 `Apache-2.0` 选用）。

### B2. 代表性关键间接依赖（完整清单见 [sbom.cdx.json](sbom.cdx.json)）

| 项目名称 | 原始 GitHub / 上游地址 | 作者或维护组织 | 锁定版本 | 许可证 | 关联链路 / 用途 | 版权或来源说明 |
| --- | --- | --- | --- | --- | --- | --- |
| `micromark` | https://github.com/micromark/micromark | Titus Wormer | `4.0.3` | `MIT` | `remark-parse` 词法/语法内核 | Titus Wormer (`MIT`) |
| `mdast-util-from-markdown` | https://github.com/syntax-tree/mdast-util-from-markdown | Titus Wormer | `2.1.0` | `MIT` | `remark-parse` AST 构建 | Titus Wormer (`MIT`) |
| `mdast-util-gfm` | https://github.com/syntax-tree/mdast-util-gfm | Titus Wormer | `3.1.0` | `MIT` | `remark-gfm` GFM 扩展 | Titus Wormer (`MIT`) |
| `@lezer/common` | https://code.haverbeke.berlin/lezer/common | Marijn Haverbeke | `1.5.7` | `MIT` | CodeMirror 6 增量解析树 | Marijn Haverbeke (`MIT`) |
| `d3-selection` / `d3-zoom` | https://github.com/d3/d3-selection · https://github.com/d3/d3-zoom | Mike Bostock | `3.0.1` / `3.0.1` | `ISC` | `@xyflow/react` 平移/缩放 | Mike Bostock (`ISC`) |
| `esbuild` | https://github.com/evanw/esbuild | Evan Wallace | `0.28.2` | `MIT` | `vite` 构建期转译 | Evan Wallace (`MIT`) |
| `rollup` | https://github.com/rollup/rollup | Rich Harris & contributors | `4.71.0` | `MIT` | `vite` 构建期打包分块 | Rich Harris & contributors (`MIT`) |
| `picocolors` | https://github.com/alexeyraspopov/picocolors | Alexey Raspopov | `1.1.1` | `ISC` | `vite` 终端着色 | Alexey Raspopov (`ISC`) |
| `source-map-js` | https://github.com/7rulnik/source-map-js | Valentin 7rulnik Semirulnik | `1.3.0` | `BSD-3-Clause` | PostCSS / `vite` 源码映射 | Valentin 7rulnik Semirulnik (`BSD-3-Clause`) |
| `wry` | https://github.com/tauri-apps/wry | Tauri Programme within The Commons Conservancy | `0.58.2` | `Apache-2.0 OR MIT` | `tauri` WebView 抽象层 | `Copyright (c) 2020-2023 Ngo Iok Ui & Tauri Programme within The Commons Conservancy` |
| `tao` | https://github.com/tauri-apps/tao | Tauri Programme, winit contributors | `0.38.0` | `Apache-2.0` | `tauri` 窗口与事件循环 | Tauri Programme / winit (`Apache-2.0`) |
| `libsqlite3-sys` | https://github.com/rusqlite/rusqlite | The rusqlite developers | `0.35.0` | `MIT` | `rusqlite` 内置 SQLite `3.50.2`（公有领域，含 FTS5） | `Copyright (c) 2014 The rusqlite developers` |
| `minisign-verify` | https://github.com/jedisct1/rust-minisign-verify | Frank Denis | `0.3.2` | `MIT` | `tauri-plugin-updater` 及独立 `verify-mac-update` 验签 | `Copyright (c) 2019-2026 Frank Denis` |
| `tokio` | https://github.com/tokio-rs/tokio | Tokio Contributors | `1.54.2` | `MIT` | `reqwest` / `tauri` 异步运行时 | `Copyright (c) Tokio Contributors` |
| `hyper` | https://github.com/hyperium/hyper | Sean McArthur | `1.13.1` | `MIT` | `reqwest` HTTP 协议栈 | `Copyright (c) 2014-2026 Sean McArthur` |
| `native-tls` | https://github.com/rust-native-tls/rust-native-tls | Steven Fackler | `0.2.18` | `MIT OR Apache-2.0` | `reqwest` / updater 系统 TLS | `Copyright (c) 2016 The rust-native-tls Developers` |
| `openssl` / `openssl-sys` | https://github.com/rust-openssl/rust-openssl | Steven Fackler / Alex Crichton | `0.10.83` / `0.9.119` | `Apache-2.0` / `MIT` | 平台 TLS 间接绑定（Linux 目标） | `Copyright 2011-2017 Google Inc.` / `Copyright (c) 2014 Alex Crichton` |
| `webview2-com` | https://github.com/wravery/webview2-rs | wravery / Microsoft WebView2 | `0.39.1` | `MIT` | Windows `wry` WebView2 绑定 | wravery (`MIT`) |
| `webkit2gtk` | https://github.com/tauri-apps/webkit2gtk-rs | Gtk-rs / Tauri Programme | `3.1.0` | `MIT` | Linux `wry` WebKit 绑定 | `Copyright (c) 2016 Antoni Boucher; 2017-2021 Gtk-rs; 2021 Tauri` |
| `security-framework-sys` / `windows-core` | https://github.com/kornelski/rust-security-framework · https://github.com/microsoft/windows-rs | Steven Fackler / Microsoft | `2.17.0` / `0.62.2` | `MIT OR Apache-2.0` | 平台底层系统绑定 | `Copyright (c) 2015 Steven Fackler` / `Copyright (c) Microsoft Corporation.` |

---

## 类别 C：仅参考项目（Reference Only — 未打包分发）

### C1. 协议规范、外部 CLI 与源码/结构参考

| 项目名称 | 原始 GitHub 地址 | 作者或维护组织 | 参考版本 / Ref | 许可证 | 参考范围与说明 | 版权声明 |
| --- | --- | --- | --- | --- | --- | --- |
| Agent Client Protocol (ACP) | https://github.com/agentclientprotocol/agent-client-protocol | Zed Industries & ACP Community | Spec v1 | `Apache-2.0` | `src/agent_adapter/acp_schema.rs` 协议类型结构参考（**未**直接引入 `agent-client-protocol-schema` crate） | Zed Industries & ACP Contributors |
| Model Context Protocol (MCP) | https://github.com/modelcontextprotocol | MCP Community | `2025-06-18` | `MIT` | 只读 Streamable HTTP 客户端协议规范 | MCP Contributors |
| GitHub CLI (`gh`) | https://github.com/cli/cli | GitHub, Inc. | 本机外部二进制 | `MIT` | `src/github_cli.rs` 只读 JSON 投影解析（不捆绑分发 `gh` 二进制） | GitHub, Inc. |
| GitHub MCP Server | https://github.com/github/github-mcp-server | GitHub, Inc. | Ref `abadc771` | `MIT` | `src/github_mcp.rs` 远程只读接口参考（不捆绑服务端） | GitHub, Inc. |
| OpenAI Codex | https://github.com/openai/codex | OpenAI | Ref `rust-v0.179.0` | `Apache-2.0` | 测试特征键字面量与 Keychain 命名对齐（官方独立 PKG 不入 Git 树） | OpenAI |
| Orca | https://github.com/stablyai/orca | Lovecast Inc. | `v1.4.308` (`793dd75aa78902f328be633ec0dff17550b74cb3`) | `MIT` | `native/quota/agy_usage.rs` 独立移植 Antigravity usage 响应的发现/解析规则（日志噪声中的 JSON 信封、模型轮次拒绝、零重置与未知窗口保留）；`parse_agy_usage` 仅测试保留。发送准入解析未改。原文 MIT 已保留于 `THIRD_PARTY_NOTICES.md` | `Copyright (c) 2026 Lovecast Inc.` |
| CodexBar | https://github.com/steipete/CodexBar | Peter Steinberger | `v0.88.3` (`d96dcb15f2c1e7cd74e508ab29ea0f316af3bf68`) | `MIT` | `native/quota/agy_usage.rs` 独立移植 Antigravity 额度摘要的解析/发现规则（`command.data`/`response`/`summary`/根对象的载荷发现、`displayName`/`bucketId`/`remaining` 别名、epoch 零重置视为未知）；未引入凭据读取、本地会话/数据库发现、PATH 发现、UI 或应用包。原文 MIT 已保留于 `THIRD_PARTY_NOTICES.md` | `Copyright (c) 2026 Peter Steinberger` |
| DeepSeek Harness | https://github.com/deepseek-ai/deepseek-harness | DeepSeek AI | Ref `9c2670d3` | `MIT` | ACP 协议对接参考（不捆绑可执行文件） | DeepSeek AI |
| MiniMax Code | https://github.com/MiniMax-AI/minimax-code | MiniMax AI | Ref `v0.8.5` | `MIT` | ACP 协议对接参考（不捆绑可执行文件） | MiniMax AI |

### C2. 已评估但未采纳的候选开源项目（未引入、未打包）

| 项目名称 | 原始 GitHub 地址 | 许可证 | 未采纳原因 |
| --- | --- | --- | --- |
| OceanBase PowerContext | https://github.com/oceanbase/powercontext | `Apache-2.0` | Python + 独立后台 HTTP/MCP 服务，不符合桌面优先 Alpha 无后台守护进程要求；保留为可选外部 MCP 参考 |
| Shiki | https://github.com/shikijs/shiki | `MIT` | 语法+主题包未打包约 11.27 MB，已选用更轻量的 `lowlight` + `highlight.js` |
| Monaco Editor | https://github.com/microsoft/monaco-editor | `MIT` | Web Worker 与 CSP `unsafe-eval`/`blob:` 冲突，已选用 `CodeMirror 6` |
| `agent-client-protocol-schema` (Rust crate) | https://github.com/agentclientprotocol/rust-sdk | `Apache-2.0` | `1.26.1` 无条件启用 `serde_json/preserve_order`，破坏 `r2_b1_scope_digest_stability_and_key_order` 规范摘要 |
| `rmcp` | https://github.com/modelcontextprotocol/rust-sdk | `Apache-2.0` | 异步全量 SDK 引入过重运行时图，当前精简只读客户端暂不引入 |
| `libgit2` / `git2` | https://github.com/libgit2/libgit2 | `GPL-2.0 w/ linking exception` | C 交叉编译与 OpenSSL 负担，已选用纯 Rust `gix-discover` |
| Open-WebUI / OpenCode / Cline | 各自上游 GitHub | `MIT`/`Apache-2.0` | 独立完整应用，会与 Libravion 桌面壳层及人工治理账本重复冲突 |
| AutoGen / LangGraph | https://github.com/microsoft/autogen · https://github.com/langchain-ai/langgraph | `MIT` | 外部 Python/JS 编排框架，会替代 Libravion SQLite v14 治理账本 |
| Sigstore/Cosign / SLSA / `cargo-about` / ORT | 各自上游 GitHub | `Apache-2.0` | 留作后续 CI 供应链升级备选；当前使用零依赖离线 stdlib Python 门禁 |

---

## README Acknowledgements 与 `THIRD_PARTY_NOTICES.md` 同步维护指引

1. 新增/升级任何直接依赖后，必须依次运行：
   ```sh
   python3 apps/desktop/scripts/generate-sbom.py
   python3 apps/desktop/scripts/oss-compliance-check.py
   python3 -m unittest apps/desktop/scripts/test-oss-compliance.py
   ```
2. `README.md` 与 `ACKNOWLEDGEMENTS.md` 的致谢段落只列示 **类别 A（实际复用）** 及已说明性质的 **类别 C1（参考/协议）**，不得将 **类别 C2（未采纳）** 描述为已集成功能。
3. 每次发版打包前，所有 `licenses/*`、`THIRD_PARTY_NOTICES.md` 与 `ACKNOWLEDGEMENTS.md` 必须通过四产物许可证检查（macOS `.app` / `.tar.gz` / `.dmg` / Windows `.zip`）与 `oss-compliance-check.py`。
