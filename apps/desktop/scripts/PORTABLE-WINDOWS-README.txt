Libravion Windows x64 Portable Preview

1. Compare the ZIP SHA-256 with the separate .zip.sha256 file using
   PowerShell: Get-FileHash .\Libravion-*-portable.zip -Algorithm SHA256
2. Extract all files to a new writable local folder under your user profile.
   Do not run from inside the ZIP or use Program Files. Confirm Libravion.exe
   matches SHA256SUMS.txt before launch.
3. Run Libravion.exe normally, not as administrator. If Windows blocks the
   unsigned preview, stop and check the release source; do not disable Windows
   security settings. Microsoft Edge WebView2 Evergreen Runtime is required.
4. A clean launch does not provision any Agent. Libravion uses eligible
   locally installed Codex, DeepSeek Harness and Antigravity clients; their
   own availability, sign-in and account usage rules still apply. Missing or
   unverified clients are not proof of a broken workspace. No Agent packages
   or credentials are included. MiniMax Code and Cursor/Grok Build are not
   included or production-enabled by this ZIP.
5. Workspace and WebView2 state are created alongside the executable. Back
   up your existing state before trying a new version. Use a fresh folder for
   acceptance; do not reuse a newer workspace with an older executable.

The build manifest records both the artifact label and the application's
declared version. GitHub Actions packaging does not certify a clean GUI
launch, model access, subscription eligibility or first-run sign-in.
