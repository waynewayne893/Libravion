# Libravion 设计资产索引

当前设计候选为 **Libravion Desktop v0.2 Complete**，来自 Human 本地归档。ZIP 内 Unified UI/UX Specification v0.2 Complete 是该候选的总规范，决定通用 Workspace、会话标签、项目容器及版本冲突的解释。v0.1 专业 Control Center 保留，按需使用。

## 当前设计入口

| 资产 | v0.2 Complete ZIP 内路径 |
| --- | --- |
| Unified UI/UX Specification v0.2 Complete | `specs/libravion-desktop-unified-spec-v0.2.md` |
| Design Tokens v0.2 JSON | `tokens/libravion-design-tokens-v0.2.json` |
| Design Tokens v0.2 CSS | `tokens/libravion-tokens-v0.2.css` |
| 最新 HTML 交互原型 | `prototypes/libravion-rev02-prototype.html` |
| 52 页高保真设计 PDF | `deck/libravion-desktop-design-system-complete-v0.2.pdf` |
| 52 张设计画板 | `screens/`，含 Revision 02 深浅色、v0.1 Control Center 和治理流程。 |
| 品牌图形 | `brand/svg/mark/`、`brand/svg/avatar/`、`brand/png/` 及 `brand/windows/libravion.ico`。 |
| 交付清单 | `manifest.json`。 |

**Brand Asset Kit v1.0** 提供 A-02 Interlock 母版、SVG、PNG 和含多分辨率预览的 Windows ICO。原始 ZIP 内入口为 `libravion-brand-assets-v1/README-BRAND-SPEC.md`。主包保留其图形副本，两个包内的深色与浅色主标 SVG 字节分别一致。

## 本地版本与 ZIP 校验

以下文件名均相对于 Human 的本地归档根目录。开发者从 Human 获取获准查看的副本，并用 SHA-256 核对版本。仓库仅收录索引。

| 文件 | 用途 | ZIP 文件数 | SHA-256 |
| --- | --- | ---: | --- |
| `libravion-desktop-complete-handoff-v0.2.zip` | 当前完整设计候选 | 90 | `c243d0d5ab2335f5e765f2c7f9887f5b7da172f09bbad2e6ca1597cc377b2e5f` |
| `libravion-brand-assets-v1.zip` | 品牌母版 | 25 | `5ae78526b21542e71b85675b668434e9eb8df7b0cb92edba6230a24963646f28` |
| `libravion-uiux-rev02-bundle-v0.2 (1).zip` | 历史增量，含浅色补充，原型与 Complete 同字节 | 25 | `a2ceaafb92708208a47471427652dd34f541646be3ebe3ab70876c13c0e8ffea` |
| `libravion-uiux-rev02-bundle-v0.2.zip` | 历史增量，原型与 Complete 字节有别 | 20 | `b7d109faeba475edbbef7315c11fb1ff3ac1e01f35bb23145cdcc794052381a7` |
| `libravion-design-system-complete-v0.1.zip` | 历史 Control Center 深浅色全量版 | 40 | `2b449998d21c622668a42a3d8dfb1cc4260b74014646f350685abd3f1639814f` |
| `libravion-design-system-v0.1.zip` | 历史 Control Center 较早版 | 28 | `b48619b827b19c20797e75b30ba02d4dba256b48951437d42ba12fc9e794a1b7` |

六个 ZIP 均通过逐成员 CRC 检查。Complete 的 89 条 Manifest 记录与全部预期文件的路径、大小和 SHA-256 一致，第 90 个文件是 Manifest 自身。核实主 PDF 共 52 页、52 张画板均为 1920 × 1080，Windows ICO 含 6 层。其余五包记录 ZIP 文件的 SHA-256。

## 散件与历史入口

- `libravion-design-tokens-v0.2.json` 与 Complete 中的当前 JSON 同字节。`libravion-design-tokens.json`、`libravion_desktop_v0_1_interactive_ui_ux_review_prototype_mock.html` 分别与 Complete 内 `tokens/archive/` 和 `prototypes/archive/` 的对应项同字节。
- `libravion_uiux_design_spec_v0_1.md`、`libravion_uiux_rev02_spec_v0_2.md` 与 Complete 内 `specs/archive/` 的对应项同字节。`libravion_brand_spec.md` 与品牌母版内说明同字节，`libravion_engineering_handoff.md` 与早版 v0.1 包内交接同字节。后两项与 Complete 内历史副本存在字节差异，保留各自来源。
- 散件 `libravion_mark_dark.svg` 与 `libravion_mark_light.svg` 和包内同名主标存在尾部空白差异。主标以 Brand Asset Kit v1.0 内版本为准。
