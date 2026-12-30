# Third-party notices

**Inventory as of 2026-12-30 (Libravion 0.2.0 release-compliance remediation).** Libravion itself is licensed under the **[Apache License, Version 2.0](LICENSE)** (`Copyright 2026 Brant Wayne (waynewayne893) and Libravion Contributors`; see [NOTICE](NOTICE), adopted on `main` via PR #76 at `39251ec3809ccde5c12abfa0906201664357323f`). Third-party components, adapted upstream references, and separately licensed assets remain governed by their own original licenses.

## Scope, reproducibility and limits

- Integrated source: [Build 308](https://github.com/waynewayne893/Libravion/tree/a96aa91b6ac25ba6c38860958d84385b6aa65582); active draft candidate: [Build 332](https://github.com/waynewayne893/Libravion/tree/4a24eaae6e218459596a4a4d55e158e845df6218) ([PR #55](https://github.com/waynewayne893/Libravion/pull/55)).
- Read and compared [root package.json](https://github.com/waynewayne893/Libravion/blob/4a24eaae6e218459596a4a4d55e158e845df6218/package.json), [desktop package.json](https://github.com/waynewayne893/Libravion/blob/4a24eaae6e218459596a4a4d55e158e845df6218/apps/desktop/package.json), [package-lock.json](https://github.com/waynewayne893/Libravion/blob/4a24eaae6e218459596a4a4d55e158e845df6218/package-lock.json), [Cargo.toml](https://github.com/waynewayne893/Libravion/blob/4a24eaae6e218459596a4a4d55e158e845df6218/apps/desktop/src-tauri/Cargo.toml) and [Cargo.lock](https://github.com/waynewayne893/Libravion/blob/4a24eaae6e218459596a4a4d55e158e845df6218/apps/desktop/src-tauri/Cargo.lock). These five files have no diff between the integrated baseline and Build 332, nor between the baseline and the separate visual candidate #54.
- **2026-12-29 KaTeX delta (PR #69 integration)**: Added direct runtime dependency `katex@0.19.4` (MIT; 20 bundled `.woff2` math fonts: 19 standalone `.woff2` assets in `apps/desktop/dist/assets/` plus 1 Vite CSS data-URI inlined `KaTeX_Size3-Regular.woff2`, 3,624 B; SFNT `Version 1.1; ttfautohint (v1.8.3)`, `Copyright (c) 2009-2010, Design Science, Inc. (<www.mathjax.org>)` and `Copyright (c) 2014-2018 Khan Academy (<www.khanacademy.org>)`, Reserved Font Names `KaTeX_AMS`, `KaTeX_Caligraphic`, `KaTeX_Fraktur`, `KaTeX_Main`, `KaTeX_Math`, `KaTeX_SansSerif`, `KaTeX_Script`, `KaTeX_Size1`, `KaTeX_Size2`, `KaTeX_Size3`, `KaTeX_Size4`, `KaTeX_Typewriter` under SIL OFL 1.1; `.woff` and `.ttf` excluded via Vite `katex-woff2-only` plugin) and transitive CLI-only lockfile entry `commander@15.1.0` (MIT, not bundled into `apps/desktop/dist`). Updated `package-lock.json` SHA-256: `9684616d439db02750c2c3719800ceb253aef47aa7d3d999d38f614d05dd59e6` (78 `node_modules/` locked entries; 79 total package records including workspace link).
- **2026-12-30 Full 8-file distribution notice bundle (`0.2.0` release-compliance remediation)**: Every `0.2.0` distribution artifact (`Libravion.app/Contents/Resources/Notices/` sealed by `codesign` inside both `.app.tar.gz` and `.dmg`, DMG root `Notices/`, and Windows portable `.zip` `Notices/`) embeds verbatim copies of:
  - `LICENSE` — repository Apache License, Version 2.0 (202 lines, 11,358 B, SHA-256 `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30`).
  - `NOTICE` — Libravion copyright, Section 6 trademark exclusion, and third-party attribution notice.
  - `THIRD_PARTY_NOTICES.md` — this reconciled register.
  - `ACKNOWLEDGEMENTS.md` — open-source acknowledgements and non-endorsement disclaimer.
  - `licenses/KATEX-MIT-LICENSE.txt` — verbatim `katex@0.19.4` MIT license (`Copyright (c) 2013-2020 Khan Academy and other contributors`).
  - `licenses/KATEX-FONTS-SIL-OFL-1.1.txt` — verbatim SFNT copyright attribution (`Copyright (c) 2009-2010, Design Science, Inc. (<www.mathjax.org>)` and `Copyright (c) 2014-2018 Khan Academy (<www.khanacademy.org>)`), all 12 Reserved Font Names, complete 20-font `.woff2` inventory (19 assets + CSS-inlined `KaTeX_Size3-Regular.woff2`), and verbatim SIL Open Font License Version 1.1 (26 February 2007).
  - `licenses/RUNTIME-FRONTEND-LICENSES.txt` — verbatim licenses for `react@19.3.1` (MIT), `react-dom@19.3.1` (MIT), `lucide-react@0.552.0` (ISC / Feather MIT), `@tauri-apps/api@2.13.0` (MIT and Apache-2.0), `lowlight@3.3.0` (MIT), `highlight.js@11.13.0` (BSD-3-Clause), `diff2html@3.8.34` (MIT), `@xyflow/react@13.1.0` (MIT, production workflow topology), `@dagrejs/dagre@3.1.5` (MIT, production workflow layout), `minisearch@7.3.0` (MIT), plus bundled runtime transitive dependencies (`@xyflow/system@1.0.2`, `@dagrejs/graphlib@4.1.0`, `zustand@5.1.1`, `d3-zoom@3.0.1`, `d3-selection@3.0.1`, `d3-drag@3.0.1`, `d3-transition@3.0.2`, `d3-ease@3.0.2`, `d3-interpolate@3.0.2`, `d3-color@3.1.1`, `d3-dispatch@3.0.2`, `d3-timer@3.0.2`, `classcat@5.0.5`).
  - `licenses/PLATFORM-BINDINGS-LICENSES.txt` — verbatim upstream `LICENSE.md` + MIT license text for `objc2-app-kit@0.3.2` and `objc2-foundation@0.3.2` (`madsmtm/objc2@7b1abfd750a2cacaea71d6a56ecfb83cb7de560b`, `Mads Marquart <mads@marquart.dk>`, including the Apple Xcode SDK derivation disclosure), verbatim upstream `LICENSE` (`MIT`, `Copyright (c) 2021 Bill Avery`) for `webview2-com@0.39.1`, `webview2-com-sys@0.39.1` (`wravery/webview2-rs@edc2caf886175ccaebe86078c9cfe1ae2a187328`), and `webview2-com-macros@0.8.1` (`dffa41a8a46d3f5565eefbff2de57d38d399f158`), verbatim crate `LICENSE` for `minisign-verify@0.3.2` (`Copyright (c) 2019-2026 Frank Denis`, MIT; derived `rust-crypto` ISC `Copyright (c) 2006-2009 Graydon Hoare`, `Copyright (c) 2009-2013 Mozilla Foundation`), and verbatim crate `LICENSE` for `tracing-core@0.1.37` and `tracing@0.1.44` (`Copyright (c) 2019 Tokio Contributors`, MIT).
- **Target-platform distribution mapping:** Exact `macos-arm64` (`aarch64-apple-darwin`) and `windows-x64` (`x86_64-pc-windows-msvc`) Cargo runtime closures, production npm runtime closure, bundled font inventory, OS WebView non-redistribution boundaries, external user-local CLIs, and SHA-256 bindings are generated deterministically in `docs/open-source/platform-distribution-sbom.json` alongside `docs/open-source/sbom.cdx.json`.
- npm lock SHA-256 (prior Build 308/332 baseline): `4c966f16ef7a9e042d2234c1ce53d1e23a03335b0dbd813a13b1a03d8c56cf86` (75 external locked package entries, including optional platform packages). Cargo lock SHA-256: `bf7341ad0b258cc10438f70414e0279b9d5a668365935d72285090f6c9d6db76` (496 records, 495 registry package/version entries and one local crate; no Git-source dependencies).
- For the 10 direct npm packages, the registry archives were downloaded read-only and integrity checked against the lock; packaged manifest license fields and conventional license file paths were inspected. For the 26 direct Rust crates and 11 selected transitive crates, the exact crates.io archives matched the SHA-256 in Cargo.lock; packaged Cargo.toml license fields and conventional license filenames were inspected. No dependency was installed or executed.
- An SPDX expression below reflects the package's declared license; an OR expression is not a selection by Libravion. An archive link points to the original package, not a Libravion mirror. Build/test, target-optional and transitive entries must not be assumed to ship in either final binary. Complete transitive license-text collection, bundled component/feature audit, and installer inspection remain release checks.

## JavaScript / TypeScript direct packages

| Package | Locked version | Role | Declared license | Exact source / notice |
| --- | --- | --- | --- | --- |
| `@tauri-apps/api` | 2.13.0 | Runtime | Apache-2.0 OR MIT | [archive](https://registry.npmjs.org/@tauri-apps/api/-/api-2.13.0.tgz); `package/LICENSE-MIT`, `package/LICENSE-APACHE-2.0` |
| `katex` | 0.19.4 | Runtime (math typesetting + woff2 fonts) | MIT (fonts: SIL OFL 1.1) | [archive](https://registry.npmjs.org/katex/-/katex-0.19.4.tgz); `package/LICENSE` |
| `lucide-react` | 0.552.0 | Runtime | ISC (Feather portions: MIT) | [archive](https://registry.npmjs.org/lucide-react/-/lucide-react-0.552.0.tgz); `package/LICENSE` |
| `react` | 19.3.1 | Runtime | MIT | [archive](https://registry.npmjs.org/react/-/react-19.3.1.tgz); `package/LICENSE` |
| `react-dom` | 19.3.1 | Runtime | MIT | [archive](https://registry.npmjs.org/react-dom/-/react-dom-19.3.1.tgz); `package/LICENSE` |
| `@types/react` | 19.3.3 | Build/test/type | MIT | [archive](https://registry.npmjs.org/@types/react/-/react-19.3.3.tgz); `react/LICENSE` |
| `@types/react-dom` | 19.3.0 | Build/test/type | MIT | [archive](https://registry.npmjs.org/@types/react-dom/-/react-dom-19.3.0.tgz); `react-dom/LICENSE` |
| `react-is` | 19.3.1 | Build/test/type | MIT | [archive](https://registry.npmjs.org/react-is/-/react-is-19.3.1.tgz); `package/LICENSE` |
| `react-test-renderer` | 19.3.1 | Build/test/type | MIT | [archive](https://registry.npmjs.org/react-test-renderer/-/react-test-renderer-19.3.1.tgz); `package/LICENSE` |
| `typescript` | 5.9.3 | Build/test/type | Apache-2.0 | [archive](https://registry.npmjs.org/typescript/-/typescript-5.9.3.tgz); `package/LICENSE.txt` |
| `vite` | 7.3.8 | Build/test/type | MIT | [archive](https://registry.npmjs.org/vite/-/vite-7.3.8.tgz); `package/LICENSE.md` |

The complete npm lock records 70 MIT, 2 ISC, 1 Apache-2.0 OR MIT, 1 BSD-3-Clause, 1 Apache-2.0 package entries. Besides the direct packages above, `picocolors@1.1.1` is ISC and `source-map-js@1.3.0` is BSD-3-Clause in lock metadata. Build-related optional packages include esbuild 0.28.2 and Rollup 4.71.0 platform binaries (MIT declared in the lock). The remaining 65 entries are lock-metadata-only in this review; the precise files included by Vite and the release bundle still require notice collection.

## Rust direct and selected transitive packages

| Package | Locked version | Role | Declared license | Exact source / notice |
| --- | --- | --- | --- | --- |
| `base64` | 0.21.7 | Runtime | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/base64/base64-0.21.7.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `chrono` | 0.4.46 | Dev | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/chrono/chrono-0.4.46.crate); `LICENSE.txt` |
| `httparse` | 1.10.1 | Runtime | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/httparse/httparse-1.10.1.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `libc` | 0.2.191 | macOS | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/libc/libc-0.2.191.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `objc2-app-kit` | 0.3.2 | macOS | Zlib OR Apache-2.0 OR MIT | [archive](https://static.crates.io/crates/objc2-app-kit/objc2-app-kit-0.3.2.crate); upstream `madsmtm/objc2@7b1abfd750a2cacaea71d6a56ecfb83cb7de560b` (`Mads Marquart <mads@marquart.dk>`); full notice in `licenses/PLATFORM-BINDINGS-LICENSES.txt` (Apache-2.0 in `LICENSE`) |
| `objc2-foundation` | 0.3.2 | macOS | MIT | [archive](https://static.crates.io/crates/objc2-foundation/objc2-foundation-0.3.2.crate); upstream `madsmtm/objc2@7b1abfd750a2cacaea71d6a56ecfb83cb7de560b` (`Mads Marquart <mads@marquart.dk>`); full notice in `licenses/PLATFORM-BINDINGS-LICENSES.txt` |
| `openidconnect` | 4.0.1 | Runtime | MIT | [archive](https://static.crates.io/crates/openidconnect/openidconnect-4.0.1.crate); `LICENSE` |
| `plist` | 1.10.5 | macOS | MIT | [archive](https://static.crates.io/crates/plist/plist-1.10.5.crate); `LICENCE` |
| `rand` | 0.8.8 | Dev | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/rand/rand-0.8.8.crate); `COPYRIGHT`, `LICENSE-APACHE`, `LICENSE-MIT` |
| `reqwest` | 0.13.5 | Runtime | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/reqwest/reqwest-0.13.5.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `rsa` | 0.9.10 | Dev | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/rsa/rsa-0.9.10.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `rusqlite` | 0.37.0 | Runtime | MIT | [archive](https://static.crates.io/crates/rusqlite/rusqlite-0.37.0.crate); `LICENSE` |
| `security-framework` | 3.7.0 | macOS | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/security-framework/security-framework-3.7.0.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `semver` | 1.0.28 | Runtime | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/semver/semver-1.0.28.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde` | 1.0.230 | Runtime | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/serde/serde-1.0.230.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde_json` | 1.0.157 | Runtime | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/serde_json/serde_json-1.0.157.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `sha2` | 0.11.3 | Runtime | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/sha2/sha2-0.11.3.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `subtle` | 2.6.1 | Runtime | BSD-3-Clause | [archive](https://static.crates.io/crates/subtle/subtle-2.6.1.crate); `LICENSE` |
| `system-configuration` | 0.8.0 | macOS | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/system-configuration/system-configuration-0.8.0.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `tauri` | 2.13.1 | Runtime | Apache-2.0 OR MIT | [archive](https://static.crates.io/crates/tauri/tauri-2.13.1.crate); `LICENSE-APACHE-2.0`, `LICENSE-MIT` |
| `tauri-build` | 2.8.1 | Build | Apache-2.0 OR MIT | [archive](https://static.crates.io/crates/tauri-build/tauri-build-2.8.1.crate); `LICENSE-APACHE-2.0`, `LICENSE-MIT` |
| `tauri-plugin-updater` | 2.14.1 | Runtime | Apache-2.0 OR MIT | [archive](https://static.crates.io/crates/tauri-plugin-updater/tauri-plugin-updater-2.14.1.crate); `LICENSE.spdx`, `LICENSE_APACHE-2.0`, `LICENSE_MIT` |
| `tempfile` | 3.27.0 | macOS | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/tempfile/tempfile-3.27.0.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `url` | 2.5.9 | Runtime | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/url/url-2.5.9.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `windows` | 0.62.2 | Windows | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/windows/windows-0.62.2.crate); `license-apache-2.0`, `license-mit` |
| `windows-sys` | 0.61.2 | Windows | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/windows-sys/windows-sys-0.61.2.crate); `license-apache-2.0`, `license-mit` |
| `libsqlite3-sys` | 0.35.0 | Selected transitive | MIT | [archive](https://static.crates.io/crates/libsqlite3-sys/libsqlite3-sys-0.35.0.crate); `LICENSE`, `sqlcipher/LICENSE` |
| `wry` | 0.58.2 | Selected transitive | Apache-2.0 OR MIT | [archive](https://static.crates.io/crates/wry/wry-0.58.2.crate); `LICENSE-APACHE`, `LICENSE-MIT`, `LICENSE.spdx` |
| `tao` | 0.38.0 | Selected transitive | Apache-2.0 | [archive](https://static.crates.io/crates/tao/tao-0.38.0.crate); `LICENSE`, `LICENSE.spdx` |
| `webview2-com` | 0.39.1 | Selected transitive | MIT | [archive](https://static.crates.io/crates/webview2-com/webview2-com-0.39.1.crate); upstream `wravery/webview2-rs@edc2caf886175ccaebe86078c9cfe1ae2a187328` (`Copyright (c) 2021 Bill Avery`); full MIT text in `licenses/PLATFORM-BINDINGS-LICENSES.txt` (also covers `webview2-com-sys@0.39.1` and `webview2-com-macros@0.8.1` at `dffa41a8a46d3f5565eefbff2de57d38d399f158`) |
| `webkit2gtk` | 3.1.0 | Selected transitive | MIT | [archive](https://static.crates.io/crates/webkit2gtk/webkit2gtk-3.1.0.crate); `LICENSE` |
| `native-tls` | 0.2.18 | Selected transitive | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/native-tls/native-tls-0.2.18.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `openssl` | 0.10.83 | Selected transitive | Apache-2.0 | [archive](https://static.crates.io/crates/openssl/openssl-0.10.83.crate); `LICENSE`, `LICENSE-APACHE` |
| `openssl-sys` | 0.9.119 | Selected transitive | MIT | [archive](https://static.crates.io/crates/openssl-sys/openssl-sys-0.9.119.crate); `LICENSE-MIT` |
| `security-framework-sys` | 2.17.0 | Selected transitive | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/security-framework-sys/security-framework-sys-2.17.0.crate); `LICENSE-APACHE`, `LICENSE-MIT` |
| `windows-core` | 0.62.2 | Selected transitive | MIT OR Apache-2.0 | [archive](https://static.crates.io/crates/windows-core/windows-core-0.62.2.crate); `license-apache-2.0`, `license-mit` |
| `minisign-verify` | 0.3.2 | Selected transitive | MIT (derived `rust-crypto`: ISC) | [archive](https://static.crates.io/crates/minisign-verify/minisign-verify-0.3.2.crate); `Copyright (c) 2019-2026 Frank Denis` (`rust-crypto`: `Graydon Hoare` / `Mozilla Foundation`); full `LICENSE` in `licenses/PLATFORM-BINDINGS-LICENSES.txt` |
| `tracing-core` | 0.1.37 | Selected transitive | MIT | [archive](https://static.crates.io/crates/tracing-core/tracing-core-0.1.37.crate); `Copyright (c) 2019 Tokio Contributors`; full `LICENSE` in `licenses/PLATFORM-BINDINGS-LICENSES.txt` |

The Rust lock also contains 458 other registry package/version entries, not individually archive/license-text checked here. Exact identities, version and checksum are in the linked lock and `docs/open-source/sbom.cdx.json`. The selected transitive rows cover native window/WebView, TLS, SQLite and updater-related dependencies; platform and feature selection still require an actual release dependency inventory. Upstream notices for `objc2-app-kit@0.3.2`, `objc2-foundation@0.3.2`, `webview2-com@0.39.1`, `webview2-com-sys@0.39.1`, and `webview2-com-macros@0.8.1` are archived verbatim in `licenses/PLATFORM-BINDINGS-LICENSES.txt` and bundled into `Notices/`.

## Bundled and separate components

| Component / asset | Provenance and treatment |
| --- | --- |
| SQLite core | `rusqlite 0.37.0` uses features `bundled` and `backup`. The verified `libsqlite3-sys 0.35.0` archive includes SQLite amalgamation 3.50.2 (the C source header specifies Fossil check-in `2af157d77fb1304a74176eaee7fbc7c7e932`); [SQLite copyright](https://www.sqlite.org/copyright.html) describes its public-domain dedication. The crate also carries SQLCipher source/license; the declared product features are not SQLCipher. Verify actual selected C sources and notices in final artifacts. |
| Tauri native host | Wry/Tao and operating-system WebView APIs are not a separate installed Electron application. Windows WebView2 and macOS WebKit are platform runtime dependencies; native bindings' Rust licenses do not grant redistribution rights for proprietary system binaries. |
| Codex runtime (user-local only; **NOT bundled**) | Libravion `0.2.0` release packaging (`apps/desktop/scripts/package-alpha-app-only.py`, `apps/desktop/scripts/package-windows-portable.ps1`, `VENDOR_PACKAGE=false`, empty `LIBRAVION_CODEX_PKG_SHA256`) **does NOT bundle, embed, or redistribute** OpenAI Codex official binaries, helpers (`codex-code-mode-host`, `codex-exec-server`, `codex-path/rg`, `codex-voice-host`), or `Libravion-Codex-0.179.0-arm64.pkg`. Libravion discovers and invokes only the user's own locally installed Codex CLI runtime (`apps/desktop/src-tauri/src/mac_environment.rs`, `apps/desktop/src-tauri/src/native/chat/trust/release.rs`). Legacy local-only helper scripts (`prepare-macos-codex.py`, `build-macos-release.py`) are excluded from `0.2.0` release artifacts. [Official Codex source license](https://github.com/openai/codex/blob/rust-v0.179.0/LICENSE) is Apache-2.0, which does not authorize redistributing proprietary vendor binaries, helpers, trademarks, or service terms. |
| Other native Agent executables | Antigravity 1.6.2 is listed as proprietary by the [official ACP registry entry](https://github.com/agentclientprotocol/registry/blob/main/antigravity-acp/agent.json). [DeepSeek Harness historical source](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/LICENSE) and [MiniMax Code v0.8.5 source](https://github.com/MiniMax-AI/minimax-code/blob/v0.8.5/LICENSE) declare MIT; these are source reference versions, not clearance of the actual installed vendor executables, accounts or commercial/service terms. Cursor and Grok Build distribution terms are unchecked. No vendor CLI is a declared npm or Cargo runtime dependency. |
| Git / GitHub | Git is invoked as a local tool; GitHub MCP is an external service using a limited own client, not a vendored server. [Fixed GitHub MCP Server reference license](https://github.com/github/github-mcp-server/blob/abadc771cdadacb4de16dc59dd8faf748ee82ab6/LICENSE): MIT, GitHub copyright. No Git or MCP server binary redistribution is established. |
| Orca-derived reference | [Orca v1.4.308 source](https://github.com/stablyai/orca/tree/793dd75aa78902f328be633ec0dff17550b74cb3) is MIT (`Copyright (c) 2026 Lovecast Inc.`). The Rust `parse_agy_usage` function in `apps/desktop/src-tauri/src/native_preview/mod.rs` adapts the response structure of the independently maintained TypeScript parser and stays test-only. `apps/desktop/src-tauri/src/native/quota/agy_usage.rs` independently adapts Orca's Antigravity usage-reply discovery rules (`antigravity-usage-response.ts`, `antigravity-usage-command.ts`): scan stdout log noise for a JSON envelope, require a `usage` command, reject replies that spent a model turn, keep unknown windows named and treat agy's zero reset as no reset scheduled. Libravion's host binding remains the only launch authority and the admission parser is unchanged. Preserve the original MIT notice below as attribution. No whole Orca package, app, UI assets, credential store, PATH discovery or copied unchanged module is imported. |
| CodexBar-derived reference | [CodexBar v0.88.3 source](https://github.com/steipete/CodexBar/tree/d96dcb15f2c1e7cd74e508ab29ea0f316af3bf68) is MIT (`Copyright (c) 2026 Peter Steinberger`). `apps/desktop/src-tauri/src/native/quota/agy_usage.rs` independently adapts only the Antigravity quota-summary parsing/discovery rules from `Sources/CodexBarCore/Providers/Antigravity/AntigravityQuotaSummaryParser.swift` and `AntigravityStatusProbe.swift`: discover the payload under `command.data`, `response`, `summary` or the root object; accept `displayName`/`name`, `bucketId`/`id` and `remaining.remainingFraction` aliases; parse ISO-8601/numeric reset values and treat epoch zero as unknown. No CodexBar app, credentials/auth reader, local session/database discovery, PATH lookup, UI or unchanged source module is imported. Full MIT notice below. |
| Codex-derived source data | [native/chat/tests.rs](https://github.com/waynewayne893/Libravion/blob/4a24eaae6e218459596a4a4d55e158e845df6218/apps/desktop/src-tauri/src/native/chat/tests.rs#L4463) explicitly retains the sorted feature-key literals from [Codex 0.179.0 feature table](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/features/src/lib.rs), test-only, and [provider_storage.rs](https://github.com/waynewayne893/Libravion/blob/4a24eaae6e218459596a4a4d55e158e845df6218/apps/desktop/src-tauri/src/native/chat/provider_storage.rs#L312) mirrors the keyring account derivation in own Rust. Credit upstream Apache-2.0, retain its license/source notices and distinguish extracted data/behavior adaptation from a full copied source module. |
| Brand and design assets | Historic marks and design preview PNGs in [docs/assets](https://github.com/waynewayne893/Libravion/tree/4a24eaae6e218459596a4a4d55e158e845df6218/docs/assets), Windows application icons in [icons](https://github.com/waynewayne893/Libravion/tree/4a24eaae6e218459596a4a4d55e158e845df6218/apps/desktop/src-tauri/icons), historic evidence images, and proposed #54 macOS icon variants: [project design index](docs/design/README.md) records project design packages. No external asset license or independent ownership proof was found for each graphic; preserve original project attribution and ascertain rights before redistribution. Preview images are mock concepts, not current product screenshots. |
| Fonts | Source CSS names local/system/fallback fonts, including the design branch's SF Pro, PingFang SC, Noto Sans CJK SC, JetBrains Mono and other fallbacks. No font binary (.ttf/.otf/.woff) was present in the inspected candidate or visual trees. Names do not imply bundled fonts, rights, or a font dependency. |
| Research | #56 contains a distinct Python/JS research prototype with referenced publications. Not in the main or candidate application tree. Do not include its code/inputs/assets in a product notice as if already integrated. |

## Preserved upstream notices

These original texts are included for attribution to the referenced/adapted Orca and CodexBar implementations and distributed UI icon dependency. They do not designate a Libravion license.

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

### CodexBar (MIT) — [fixed upstream LICENSE](https://github.com/steipete/CodexBar/blob/d96dcb15f2c1e7cd74e508ab29ea0f316af3bf68/LICENSE)

```text
MIT License

Copyright (c) 2026 Peter Steinberger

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

## Libravion 0.2.0 Added Open-Source Components

The following permissive-licensed direct dependencies were integrated into the final personal workbench (full verbatim license texts for frontend runtime packages are bundled in `licenses/RUNTIME-FRONTEND-LICENSES.txt`, and the full locked inventory is generated in `docs/open-source/sbom.cdx.json`):

| Ecosystem | Package | Version | License | Role |
| --- | --- | --- | --- | --- |
| npm | `@xyflow/react` | `13.1.0` | MIT | Read-only workflow DAG topology canvas (`src/workflow/TopologyGraph.tsx`) |
| npm | `@dagrejs/dagre` | `3.1.5` | MIT | Deterministic left-to-right DAG layout |
| npm | `lowlight` | `3.3.0` | MIT | Pure-JS token-based syntax highlighting |
| npm | `highlight.js` | `11.13.0` | BSD-3-Clause | Language grammars for `lowlight` |
| npm | `diff2html` | `3.8.34` | MIT | Pure diff parser rendered as escaped React elements (`src/components/DiffViewer.tsx`) |
| npm | `minisearch` | `7.3.0` | MIT | Transient BM25 + CJK bigram session search (`src/sessionSearch.ts`) |
| Cargo | `grep-searcher` | `=0.1.18` | Unlicense OR MIT | Ripgrep literal search kernel inside bounded snapshot handles |
| Cargo | `grep-regex` | `=0.1.15` | Unlicense OR MIT | Ripgrep literal/regex matcher builder |
| Cargo | `grep-matcher` | `=0.1.10` | Unlicense OR MIT | Ripgrep matcher trait |
| Cargo | `serde_yaml_ng` | `=0.10.0` | MIT | 16 KiB sanitized `SKILL.md` frontmatter parser |
| Cargo | `gix-discover` | `=0.58.0` | MIT OR Apache-2.0 | Pure-Rust Git repository discovery (`src/github_cli.rs`) |
| Cargo | `tracing` | `0.1.44` | MIT | Sanitized structured diagnostics (`src/diagnostics.rs`; `Copyright (c) 2019 Tokio Contributors`, full `LICENSE` in `licenses/PLATFORM-BINDINGS-LICENSES.txt`) |
| Cargo | `flate2` | `1` | MIT OR Apache-2.0 | macOS update archive gzip reader (already locked with `tauri-plugin-updater`) |

Excluded from 0.2.0: `portable-pty`, `@xterm/xterm`, `@xterm/addon-fit` (`REVIEWED_HUMAN_PTY: false`), `@codemirror/*` / `@lezer/highlight` (no unreviewed file write path), and `unified` / `remark-parse` / `remark-gfm` (preserving PR #71's stricter math/currency parser).

## Open items before distribution

1. **Issue #75 contributor written records:** Repository Apache-2.0 `LICENSE` and `NOTICE` are now active on `main` (PR #76, `39251ec3809ccde5c12abfa0906201664357323f`) and synchronized into `package.json`, `apps/desktop/package.json`, and `apps/desktop/src-tauri/Cargo.toml`. Maintainer confirmed `@kody1126` has no objection; written reply and real ownership confirmation for the 4 anonymous `Libravion Contributor` commits remain tracked in [Issue #75](https://github.com/waynewayne893/Libravion/issues/75).
2. **Release-bound artifact & SBOM synchronization:** Confirm final converged commit SHA matches `LICENSE`, `NOTICE`, `THIRD_PARTY_NOTICES.md`, `docs/open-source/sbom.cdx.json`, bundled 8-file `Notices/` (inside macOS `.app.tar.gz`, `.dmg`, and Windows portable `.zip`), `latest.json`, and `SHA256SUMS.txt`. Platform-binding upstream notices (`objc2-app-kit@0.3.2`, `objc2-foundation@0.3.2`, `webview2-com@0.39.1`, `webview2-com-sys@0.39.1`, `webview2-com-macros@0.8.1`) are archived verbatim in `licenses/PLATFORM-BINDINGS-LICENSES.txt`.
3. **Non-bundled vendor runtimes:** Codex official binaries/helpers and all other agent CLIs are NOT bundled or redistributed by Libravion `0.2.0` (`VENDOR_PACKAGE=false`). Users run their own locally installed runtimes under the respective vendor terms.
4. **Apple Xcode SDK disclosure note:** `madsmtm/objc2`'s upstream `LICENSE.md` (reproduced verbatim in `licenses/PLATFORM-BINDINGS-LICENSES.txt`) notes that those crates are derived from Apple SDK headers shipped with Xcode.
5. **Bounded derivation scope note:** Current review covers source trees, manifests, explicit source comments, historical records, and locked dependencies; it is not a whole-history line-by-line similarity scan across external projects. Keep notices synchronized when lockfiles, upstream assets, or dependencies change. Do not remove original licenses or claim endorsement.

See [Acknowledgements](ACKNOWLEDGEMENTS.md) and the [technology provenance register](docs/architecture/technology-provenance.md).

## Unified Workspace 0.3.0

| Component | Version | License | Integration |
|---|---|---|---|
| `split.js` | 1.6.5 | MIT | Resizable terminal panes |
| `portable-pty` | 0.9.0 | MIT | macOS interactive PTY, explicit user launch |
| `@xterm/xterm`, `@xterm/addon-fit` | 6.0.0, 0.11.0 | MIT | Terminal output, input and resize |
| `@codemirror/view`, `@codemirror/state`, `@codemirror/commands`, `@codemirror/lang-javascript` | 6.44.5, 6.7.6, 6.11.2, 6.2.5 | MIT | Project text editor |
| `@lobehub/icons-static-svg` | 1.107.0 | MIT | Five brand marks from Lobe Icons. Trademarks belong to their owners |
| `papaparse` | 5.7.2 | MIT | CSV preview |
| `fflate` | 0.8.4 | MIT | Selected Office XML parts |
| `pdfjs-dist` | 6.5.438 | Apache-2.0 | PDF.js text layer and local worker |

Upstream packages are unmodified. The lockfiles and CycloneDX inventory identify package sources. Frontend licenses accompany the application. Native clients, GitHub CLI and OpenSSH are invoked from the user's installation.
