# Third-Party Notices

> **Repository license notice:** This file records third-party components, adapted upstream references, and separately licensed assets only. It does **not** activate a repository-wide license for Libravion. The maintainer (`@waynewayne893`) has selected **Apache License, Version 2.0** as the target license; candidate texts are staged under [`docs/open-source/candidates/`](docs/open-source/candidates/README.md) and remain inactive until formally promoted to the repository root `LICENSE`.

**Inventory baseline:** Libravion `0.2.0` release candidate ([PR #74](https://github.com/waynewayne893/Libravion/pull/74), branch `integration/final-personal-release`, commit `94a86ce7f529ac428bc7abece3b6b9b9374fe622`, SBOM `docs/open-source/sbom.cdx.json` with **653** locked components: 113 npm + 540 Cargo). Current `main` remains the public documentation baseline.

Third-party components and separately licensed assets remain governed by their own licenses. Verbatim license texts for bundled frontend runtime packages and KaTeX math fonts are distributed alongside `0.2.0` release artifacts in `licenses/` (`Notices/` inside packaged macOS/Windows distributions).

## 1. Direct Frontend Runtime Dependencies (Bundled in `0.2.0`)

| Package | Version | License | Role |
| --- | --- | --- | --- |
| `@tauri-apps/api` | `2.13.0` | `Apache-2.0 OR MIT` | Desktop IPC bridge |
| `react` | `19.3.1` | `MIT` | UI runtime |
| `react-dom` | `19.3.1` | `MIT` | DOM renderer |
| `lucide-react` | `0.552.0` | `ISC` (Feather portions `MIT`) | UI vector icons |
| `katex` | `0.19.4` | `MIT` (fonts: `SIL-OFL-1.1`) | Math typesetting & bundled `.woff2` fonts |
| `@xyflow/react` | `13.1.0` | `MIT` | Read-only workflow DAG topology canvas |
| `@dagrejs/dagre` | `3.1.5` | `MIT` | Deterministic DAG layout |
| `lowlight` | `3.3.0` | `MIT` | Pure-JS syntax highlighting |
| `highlight.js` | `11.13.0` | `BSD-3-Clause` | Language grammars for `lowlight` |
| `diff2html` | `3.8.34` | `MIT` | Diff parser (rendered as escaped React elements) |
| `minisearch` | `7.3.0` | `MIT` | Local BM25 + CJK session search |

*Build/test-only devDependencies (not bundled into runtime artifacts):* `vite@7.3.8` (`MIT`), `typescript@5.9.3` (`Apache-2.0`), `@types/react@19.3.3` (`MIT`), `@types/react-dom@19.3.0` (`MIT`), `react-is@19.3.1` (`MIT`), `react-test-renderer@19.3.1` (`MIT`).

*Components present only on the separate R&D branch (`feat/oss-asset-integration-49`, [PR #72](https://github.com/waynewayne893/Libravion/pull/72)) and NOT bundled in `0.2.0`:* `@xterm/xterm@6.0.0` (`MIT`), `@xterm/addon-fit@0.11.0` (`MIT`), `portable-pty@0.9.0` (`MIT`), `@codemirror/*` & `@lezer/highlight` (`MIT`), `unified` / `remark-parse` / `remark-gfm` (`MIT`).

## 2. Direct Rust Dependencies (Cargo, `0.2.0`)

- **Runtime (cross-platform):** `tauri@2.13.1` (`Apache-2.0 OR MIT`), `tauri-plugin-updater@2.14.1` (`Apache-2.0 OR MIT`), `rusqlite@0.37.0` (`MIT`; bundles SQLite amalgamation `3.50.2` via `libsqlite3-sys@0.35.0`, public domain; SQLCipher feature disabled), `serde@1.0.230` (`MIT OR Apache-2.0`), `serde_json@1.0.157` (`MIT OR Apache-2.0`), `reqwest@0.13.5` (`MIT OR Apache-2.0`), `openidconnect@4.0.1` (`MIT`), `base64@0.21.7` (`MIT OR Apache-2.0`), `sha2@0.11.3` (`MIT OR Apache-2.0`), `httparse@1.10.1` (`MIT OR Apache-2.0`), `subtle@2.6.1` (`BSD-3-Clause`), `semver@1.0.28` (`MIT OR Apache-2.0`), `url@2.5.9` (`MIT OR Apache-2.0`), `grep-searcher@0.1.18` / `grep-regex@0.1.15` / `grep-matcher@0.1.10` (`Unlicense OR MIT`), `serde_yaml_ng@0.10.0` (`MIT`), `gix-discover@0.58.0` (`MIT OR Apache-2.0`), `tracing@0.1` (`MIT`).
- **Build & platform-specific:** `tauri-build@2.8.1` (`Apache-2.0 OR MIT`); macOS: `flate2`, `tar`, `chrono`, `libc`, `tempfile`, `toml`, `security-framework`, `system-configuration` (`MIT OR Apache-2.0`), `plist` (`MIT`), `objc2-app-kit@0.3.2` (`Zlib OR Apache-2.0 OR MIT`), `objc2-foundation@0.3.2` (`MIT`); Windows: `windows@0.62.2`, `windows-sys@0.61.2` (`MIT OR Apache-2.0`).
- **Dev-only:** `chrono`, `rand`, `rsa` (`MIT OR Apache-2.0`).

### Notable Transitive License Disclosures (653-component SBOM)

- **Strong copyleft (GPL-only / AGPL / SSPL):** `0`.
- **Weak file-level copyleft (`MPL-2.0`, unmodified transitive Cargo crates):** `cssparser@0.38.0`, `cssparser-macros@0.7.1`, `dtoa-short@0.3.5`, `option-ext@0.2.0`, `selectors@0.41.0`. Libravion does not modify these files.
- **Multi-licensed with LGPL option:** `r-efi@5.3.0`, `r-efi@7.2.0` (`MIT OR Apache-2.0 OR LGPL-2.1-or-later`); used under `Apache-2.0` / `MIT`.
- **Unicode / Zlib / BSL:** `icu_*` and related crates (`Unicode-3.0`), `foldhash` / `zlib-rs` (`Zlib`), `ryu` (`Apache-2.0 OR BSL-1.0`).
- **Pending upstream license-file fetch:** `objc2-app-kit@0.3.2`, `objc2-foundation@0.3.2`, `webview2-com@0.39.1` (crates.io archives declare SPDX metadata without a conventional standalone `LICENSE` filename).

## 3. Separately Licensed Bundled Assets: KaTeX Math Fonts (`SIL OFL 1.1`)

Libravion `0.2.0` bundles 20 `.woff2` math font files from `katex@0.19.4` / `katex-fonts` (19 standalone files in `apps/desktop/dist/assets/KaTeX_*.woff2` plus 1 CSS data-URI inlined `KaTeX_Size3-Regular.woff2`, 3,624 B; `.woff` and `.ttf` excluded). These fonts remain governed by the **SIL Open Font License, Version 1.1** (`http://scripts.sil.org/OFL`).

- **SFNT Copyright Notices:** `Copyright (c) 2009-2010, Design Science, Inc. (<www.mathjax.org>)`; `Copyright (c) 2014-2018 Khan Academy (<www.khanacademy.org>)`.
- **Reserved Font Names (12):** `KaTeX_AMS`, `KaTeX_Caligraphic`, `KaTeX_Fraktur`, `KaTeX_Main`, `KaTeX_Math`, `KaTeX_SansSerif`, `KaTeX_Script`, `KaTeX_Size1`, `KaTeX_Size2`, `KaTeX_Size3`, `KaTeX_Size4`, `KaTeX_Typewriter`.
- **Full verbatim license text & 20-file inventory:** `licenses/KATEX-FONTS-SIL-OFL-1.1.txt` (on the `0.2.0` release branch and packaged artifacts).

## 4. Original Project Icons & Brand Assets

- **Icons & design graphics (`apps/desktop/src-tauri/icons/`, `docs/assets/`):** Maintainer-confirmed original Libravion assets (`Human-confirmed`).
- **Trademark boundary:** Original asset ownership does not grant trademark licensing. Under Section 6 of the target Apache License, Version 2.0, the "Libravion" name, icons, logos, and brand marks are excluded from open-source trademark rights. Any newly added third-party icons or fonts in future releases must be verified incrementally before distribution.

## 5. Adapted References & External Tools (Not Bundled)

- **Orca (`stablyai/orca@793dd75`, v1.4.308, `MIT`):** `apps/desktop/src-tauri/src/native_preview/mod.rs` (`parse_agy_usage`, marked `#[allow(dead_code)]`, test-only / inactive in the product path — verified only in `native_preview/tests.rs`) adapts the response structure of Orca's `antigravity-usage-response.ts`. Orca's original MIT notice is conservatively preserved below.
- **OpenAI Codex (`openai/codex@rust-v0.179.0`, `Apache-2.0`):** Test-only feature-key literals in `native/chat/tests.rs` and keyring account derivation alignment in `native/chat/provider_storage.rs`. Official Codex binaries are not committed to this repository; any separate binary distribution requires independent clearance of bundled helpers, notices, trademarks, and service terms.
- **External Agent CLIs & Platform Runtimes:** Antigravity (proprietary), DeepSeek Harness, MiniMax Code, Cursor/Grok Build, Git, GitHub CLI (`gh`), GitHub MCP Server, macOS WebKit, and Windows WebView2 are external tools or OS components, not bundled open-source dependencies of Libravion.
- **System/Fallback Fonts:** CSS font-family names (`SF Pro`, `PingFang SC`, `Noto Sans CJK SC`, `JetBrains Mono`) refer to user/OS fonts and are not bundled.

## 6. Preserved Upstream Verbatim Notices

### Orca (MIT) — [fixed upstream LICENSE](https://github.com/stablyai/orca/blob/793dd75aa78902f328be633ec0dff17550b74cb3/LICENSE)

```text
MIT License

Copyright (c) 2026 Lovecast Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Lucide and Feather — original `lucide-react@0.552.0` package LICENSE

```text
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2023 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2025.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The MIT License (MIT) (for portions derived from Feather)

Copyright (c) 2013-2023 Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 7. Open Compliance Items Before Public Release Distribution

1. **Repository license activation:** Complete written confirmation from `@kody1126` and record attribution for the 4 `Libravion Contributor` commits on [Issue #75](https://github.com/waynewayne893/Libravion/issues/75), then await explicit maintainer approval before promoting [`docs/open-source/candidates/LICENSE.APACHE-2.0.candidate`](docs/open-source/candidates/LICENSE.APACHE-2.0.candidate) to root `LICENSE`.
2. **Upstream license-file fetch for 3 platform crates:** Retrieve and archive official upstream `LICENSE`/copyright notices from matching release tags for `objc2-app-kit@0.3.2`, `objc2-foundation@0.3.2`, and `webview2-com@0.39.1` before public binary distribution.
3. **Codex official binary/helper boundary:** Verify rights, bundled helper notices, and provider terms separately before redistributing any external Codex binary package; source `Apache-2.0` licensing does not establish binary redistribution clearance.
4. **Release-bound SBOM & artifact synchronization:** At `0.2.0` `main` convergence, regenerate and verify target-specific macOS/Windows inventories, `docs/open-source/sbom.cdx.json`, `Notices/`, `LICENSE`, `NOTICE`, and `THIRD_PARTY_NOTICES.md` against the exact frozen release Commit SHA.
5. **Bounded derivation scope note:** Current review covers source trees, manifests, explicit comments, historical records, and locked dependencies; it is not a whole-history line-by-line similarity scan across external projects.

See [Acknowledgements](ACKNOWLEDGEMENTS.md) and the [technology provenance register](docs/architecture/technology-provenance.md).
