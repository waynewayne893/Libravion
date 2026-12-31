# Build, Verification & Installation Guide

This guide covers the current **Stable v0.2.0 (Build 561)** release and the source now present on `main`. The release tag, not a moving branch, defines the published Stable source.

## Choosing the Right Source Checkout

Current `main` contains the desktop application source and documentation. The `v0.2.0` commit is merged into `main` at `928535b31c3e4f9cf2ee58b48b807e19af81d012`.

| Purpose | Checkout |
| --- | --- |
| Reproduce the exact Stable source | `git clone --branch v0.2.0 https://github.com/waynewayne893/Libravion.git` — tag commit `50ddda0ddee72a77efccccec7395ec73d34000ba` |
| Contribute to the current codebase | `git clone https://github.com/waynewayne893/Libravion.git` and branch from `main` |
| Inspect historical release evidence | Read the fixed tag or commit; do not treat older Preview instructions as current Stable guidance |

Earlier `v0.2.0-preview.*` tags and `integration/final-personal-release` are historical release records. They are not the current Stable download or new-work baseline.

## Official Stable Artifacts

The formal downloads are on the [v0.2.0 Release page](https://github.com/waynewayne893/Libravion/releases/tag/v0.2.0):

| Platform | Official artifact | Expected SHA-256 |
| --- | --- | --- |
| macOS Apple Silicon (ARM64) | [Libravion-macOS-arm64.dmg](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0/Libravion-macOS-arm64.dmg) | `fc99d74745dcaf63b38927636224aa33fad011799b239b18836f03f0629123fc` |
| Windows x64 | [Libravion-0.2.0-windows-x64-portable.zip](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0/Libravion-0.2.0-windows-x64-portable.zip) | `37363b73bc9dbb7644acec9bfe583069807f2123170ed7706953d4681ad44d4c` |

Download the artifact and [`SHA256SUMS.txt`](https://github.com/waynewayne893/Libravion/releases/download/v0.2.0/SHA256SUMS.txt) into the same directory before installing.

On macOS, verify the DMG line with:

```sh
grep 'Libravion-macOS-arm64\.dmg$' SHA256SUMS.txt | shasum -a 256 -c -
```

On Windows PowerShell, compute the ZIP hash and compare it with the value above or the matching line in `SHA256SUMS.txt`:

```powershell
Get-FileHash .\Libravion-0.2.0-windows-x64-portable.zip -Algorithm SHA256
```

> **Checksum-manifest detail:** `SHA256SUMS.txt` also contains a line for `EXECUTABLE_SHA256`. That name identifies an internal build record and is **not** published as a separate Release asset, so running `shasum -a 256 -c SHA256SUMS.txt` over the whole manifest after downloading only the published assets will report that entry as missing. Verify the specific artifact line as shown above, or download every attached asset and allow missing names explicitly. The Windows portable ZIP also contains its own `SHA256SUMS.txt`, covering `Libravion.exe` and the bundled notices.

The Release additionally provides `Libravion.app.tar.gz`, `Libravion.app.tar.gz.sig`, `latest.json`, license texts, third-party notices, both SBOMs and `platform-distribution-sbom.json`. The updater archive and metadata are for existing trusted installations on the Stable path; they are not a first-install macOS DMG.

## Installing a Release Artifact (macOS Apple Silicon)

**Current signing boundary:** `Libravion-macOS-arm64.dmg` contains an ARM64 app with `CFBundleShortVersionString` `0.2.0` and `CFBundleVersion` `561`. It is **ad-hoc signed**, not signed with an Apple Developer ID and not notarized. `codesign --verify --deep --strict` verifies its local seal, but Gatekeeper rejected this build on the review host. Keep Gatekeeper and SIP enabled. Do not disable security settings, remove quarantine attributes, or use an unverified mirror; if macOS blocks the app, stop and report the block.

1. Verify the DMG hash and open the disk image. It contains `Libravion.app`, a `Notices` directory, and release notes.
2. Quit any running Libravion instance. Before replacing an existing app or changing versions, back up the app and `~/Library/Application Support/com.libravion.desktop.personal`.
3. If you accept the signing limitation and your Mac allows it, copy `Libravion.app` to `/Applications`, eject the disk image, and launch the app from `/Applications`. Do not bypass a Gatekeeper denial.
4. Existing trusted installations that expose update channels can select **Stable** and use **Settings → Software Update → Check for updates**. The first-install DMG above is the supported new-install artifact.
5. If upgrading an older data schema, confirm **Backup & Upgrade** when prompted. Do not open an upgraded database with an older binary without restoring the pre-upgrade snapshot.

> **Packaging-copy note:** the published DMG contains earlier release-note wording such as “本地预览” and refers to a trusted preview channel in its bundled text. The artifact identity is nevertheless `0.2.0` / Build `561` / source `50ddda0d…`, and it is attached to the Stable `v0.2.0` Release. This guide and the [README](../README.md) are the canonical current-channel description; legacy wording inside the package does not establish a new Stable capability or a “Mac Personal” channel.

## Installing a Release Artifact (Windows x64)

1. Verify the portable ZIP hash, then extract **all** files to a new writable local folder under your user profile. Do not run directly from the ZIP or from `Program Files`.
2. Confirm `Libravion.exe` against the ZIP's internal `SHA256SUMS.txt` and, for provenance, inspect `BUILD-MANIFEST.json` (`releaseVersion: 0.2.0`, `sourceCommit: 50ddda0ddee72a77efccccec7395ec73d34000ba`, `distribution: portable`).
3. Install or confirm Microsoft Edge WebView2 Evergreen Runtime, then run `Libravion.exe` normally rather than as administrator.
4. **No Windows Authenticode signature is provided for this artifact.** If Windows or SmartScreen blocks it, stop and check the release source; do not disable Windows protections.
5. Workspace and WebView2 state are created alongside the executable according to the package README. Back up any existing state and use a fresh folder for acceptance; do not reuse a newer workspace with an older executable.

> **Packaging-copy note:** the Windows package's bundled `README.txt` still says “Portable Preview” and mentions an older separate `.zip.sha256` workflow. The actual official attachment is `Libravion-0.2.0-windows-x64-portable.zip` on `v0.2.0`, with the hash published in the Release `SHA256SUMS.txt`. No separate `.zip.sha256` file is attached. Treat those bundled strings as legacy packaging copy, not as the current channel or download instructions.

## Building and Verifying from Source

### Prerequisites

- **Node.js:** v24.x with npm, using the locked `package-lock.json`
- **Rust:** stable toolchain (`rustc` / `cargo`), respecting `Cargo.lock` with `--locked`
- **macOS (Apple Silicon):** Xcode Command Line Tools (`xcode-select --install`)
- **Windows (x64):** Visual Studio Build Tools with the C++ workload, Windows SDK and Microsoft Edge WebView2 Runtime
- **Python 3:** standard library only, for the offline compliance and packaging checks

### Reproducible Local Build and Offline Verification

Run these commands from the root of the `v0.2.0` checkout (or current `main` when verifying the integrated source):

```sh
npm ci --ignore-scripts --no-audit --no-fund

npm run typecheck
npm run build
npm test
node --test apps/desktop/src-tauri/tests/desktop.test.mjs

(
  cd apps/desktop/src-tauri
  cargo test --locked --bin Libravion -- --test-threads=1
  cargo build --locked --release --bin Libravion
)

cargo fetch --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
python3 -B apps/desktop/scripts/oss-compliance-check.py
python3 -B apps/desktop/scripts/test-oss-compliance.py
python3 -B apps/desktop/scripts/test-alpha-package.py
```

These steps typecheck and build the frontend, run the frontend and desktop configuration tests, run the offline Rust regression suite without live paid-provider calls, build the release host, and execute the license/SBOM/packaging checks used by CI. If dependency manifests change in a future contribution, regenerate and re-review the SBOM and notices as described in [CONTRIBUTING.md](../CONTRIBUTING.md).

A local build produces an unsigned host binary at `apps/desktop/src-tauri/target/release/Libravion`; it is not a signed public DMG, portable ZIP or in-app update. Signing and distributable packaging remain controlled release actions under [GOVERNANCE.md](../GOVERNANCE.md).

## Reporting Build or Install Problems

Open an issue with the [Bug Report template](https://github.com/waynewayne893/Libravion/issues/new?template=bug_report.yml). Include your OS/architecture, exact version and Build number, artifact SHA-256, commit/tag, expected and actual behavior, and redacted command output. Never attach credentials, personal databases or unredacted private workspace data.
