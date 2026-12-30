# Libravion vX.Y.Z (Build NNN)

> **Release Channel:** `stable` / `preview` · **Commit:** `<40-char SHA>` · **Schema:** `v14`

## Highlights

- <!-- Concise, verified user-facing changes only -->

## Capability & Signing Boundaries

- **Execution profile:** `Profile::ChatOnly` (`REVIEWED_HUMAN_PTY = false`). Autonomous file writes and interactive shell execution remain closed in this release.
- **macOS signing status:** Ad-hoc signed (not Apple Developer ID notarized) / *[Update only if Developer ID notarized]*.
- **In-app updater:** Signed with the pinned Libravion Minisign updater key (`requireSignedVersion: true`).

## Artifacts & Verification (`SHA256SUMS.txt`)

| Platform | Artifact | Size | SHA-256 |
| --- | --- | --- | --- |
| macOS ARM64 | `Libravion-macOS-arm64.dmg` | `<bytes>` | `<sha256>` |
| macOS ARM64 (Updater) | `Libravion.app.tar.gz` | `<bytes>` | `<sha256>` |
| Windows x64 | `Libravion-X.Y.Z-windows-x64-portable.zip` | `<bytes>` | `<sha256>` |

## Upgrade & Rollback Notes

1. Back up `~/Library/Application Support/com.libravion.desktop.personal` before upgrading.
2. Verified rollback compatibility from `0.2.0` to `0.2.0-preview.12` (Build 440) when using the official signed rollback path.

## Full Changelog & Compliance

- **Full Changelog:** `https://github.com/waynewayne893/Libravion/compare/v<prev>...v<curr>`
- **Third-Party Notices & Licenses:** Bundled inside `Notices/` and tracked in [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md) and `docs/open-source/sbom.cdx.json`.
