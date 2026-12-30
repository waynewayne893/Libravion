# Reproducible Build & Installation Guide

## Choosing the Right Source Checkout

Current `main` holds the public documentation baseline, not the desktop application source tree. Check out the exact branch or tag matching what you want to build or verify:

- **Published macOS ARM64 preview:** `git clone --branch v0.2.0-preview.12 https://github.com/waynewayne893/Libravion.git`
- **Published Windows x64 preview:** `git clone --branch v0.2.0-preview.4 https://github.com/waynewayne893/Libravion.git`
- **Active `0.2.0` release candidate:** `git clone --branch integration/final-personal-release https://github.com/waynewayne893/Libravion.git` (unmerged; will move to `main` once converged)

## Prerequisites

- **Node.js:** v24.x (locked via `package-lock.json`)
- **Rust:** Stable toolchain (`rustc` / `cargo`, respecting `Cargo.lock` with `--locked`)
- **macOS (Apple Silicon primary target):** Xcode Command Line Tools (`xcode-select --install`)
- **Windows (x64 compatibility target):** Visual Studio Build Tools (C++ workload) and Microsoft Edge WebView2 Runtime
- **Python 3:** Standard library only (used for offline compliance, packaging, and signing-chain verification scripts on the `0.2.0` branch)

## Reproducible Local Build & Offline Verification (`0.2.0` Source Tree)

Run from the root of the checked-out application source tree:

```sh
# 1. Install exact locked frontend dependencies without running third-party install scripts
npm ci --ignore-scripts --no-audit --no-fund

# 2. Typecheck, build production frontend bundle, and run frontend tests
npm run typecheck
npm run build
npm test

# 3. Verify desktop packaging boundary (no dev server, permissions: [], DPI icons)
node --test apps/desktop/src-tauri/tests/desktop.test.mjs

# 4. Run full offline Rust regression suite (no live provider calls)
cd apps/desktop/src-tauri
cargo test --locked --bin Libravion -- --test-threads=1
cd ../../..

# 5. Run OSS compliance & packaging checks (on 0.2.0 release candidate branch)
python3 apps/desktop/scripts/oss-compliance-check.py
python3 -m unittest apps/desktop/scripts/test-oss-compliance.py
python3 -m unittest apps/desktop/scripts/test-alpha-package.py
```

## Installing a Release Artifact (macOS Apple Silicon)

> **Important signing notice:** Current preview and `0.2.0` personal release candidates are **ad-hoc signed** and not Apple Developer ID notarized. Keep macOS Gatekeeper enabled; do not disable SIP or run unverified third-party mirrors.

1. Download the release artifact and `SHA256SUMS.txt` from the official GitHub Release page and verify the checksum:
   ```sh
   shasum -a 256 -c SHA256SUMS.txt
   ```
2. **Back up existing data before upgrading:** Quit any running Libravion instance cleanly and back up `~/Library/Application Support/com.libravion.desktop.personal`.
3. For DMG first-install artifacts (once published), mount the DMG, copy `Libravion.app` to `/Applications`, eject the DMG, and launch from `/Applications`. For existing trusted macOS previews (`v0.2.0-preview.12`), use **Settings → Software Update → Check for updates → Update and restart**.
4. If upgrading an older schema, confirm **Backup & Upgrade** when prompted. Do not open an upgraded database with an older binary without restoring from the pre-upgrade snapshot.

## Installing a Release Artifact (Windows x64)

1. Download the official NSIS installer (`Libravion_0.2.0-preview.4_x64-setup.exe` for the latest published Windows preview) and verify published checksums.
2. Ensure Microsoft Edge WebView2 Runtime is installed. Note that Windows Authenticode signing is not provided by the current preview.

## Reporting Build or Install Problems

Open a [Bug Report](https://github.com/waynewayne893/Libravion/issues/new?template=bug_report.yml) with your OS/architecture, exact version/Build number, and redacted command output.
