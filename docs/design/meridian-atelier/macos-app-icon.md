# Libravion macOS app icon · light and dark

The Human selected white for the default icon and black for the dark icon. Preserve the established Fulcrum Interlock geometry, with two intact rounded mirrored shapes, cobalt/violet colors, moderate depth, and deliberate clear margins for a compact Dock appearance. No external artwork is added. The previous raster's clipped right shape is replaced, not reproduced.

- `apps/desktop/src-tauri/icons/icon-macos.png`: default light 1024×1024 artwork; existing macOS bundle configuration uses it.
- `icon-macos@512.png`: matching light preview.
- `icon-macos-dark.png` / `icon-macos-dark@512.png`: matched dark artwork, ready for future appearance assets.
- Reproduce on macOS with `swift apps/desktop/scripts/generate-mac-icons.swift OUTPUT_DIRECTORY`.

The current native packaging uses a single ICNS and `CFBundleIconFile`. It does **not** implement system-wide appearance switching. The dark artwork is a design asset only; automatic Default/Dark selection requires a separately validated appearance-aware asset build (for example Apple [Icon Composer](https://developer.apple.com/icon-composer/) with Xcode). No new dependency, no system-setting change, no runtime Dock override, and no Windows icon or Provider change are introduced here.
