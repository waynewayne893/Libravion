# Track A · Libravion optional Google identity

This Windows desktop sign-in is separate from Agent authentication, MCP, GitHub, usage and billing. The workbench is usable without an account. Only a verified email address and the current identity status enter the UI. Identity exists in app memory and is cleared on sign-out or app exit. Sign-out does not sign out of Chrome or Google globally.

## Local setup

1. In your own Google Cloud project, use an OAuth client of type **Desktop app**. Configure the consent screen and test audience there if Google requires it. No Gmail, Drive, Cloud API or backend is required for this feature.
2. Close the candidate, then from a PowerShell window in its extracted folder run:

```powershell
$env:LIBRAVION_GOOGLE_CLIENT_ID = Read-Host 'Google Desktop OAuth Client ID'
try {
    Start-Process -FilePath (Join-Path (Get-Location) 'Libravion.exe')
} finally {
    Remove-Item Env:LIBRAVION_GOOGLE_CLIENT_ID -ErrorAction SilentlyContinue
}
```

The Client ID is only local launch configuration. Do not add it to a Git file, artifact, CI job or log. **Do not enter a client secret**, download a credentials JSON file for this app, or choose a Web client ID. The command sets only this terminal process and the newly launched instance. A later launch without it presents local mode and no Google sign-in option. This candidate does not manage accounts in Google Cloud.

3. In Libravion, open **账户与设置** at the lower left, then select **使用 Google 登录**. Complete consent yourself in the system browser. Return to Libravion for the verified result. Cancel, denial or failure leaves local mode available.
4. Optional real-account validation is separate from CI. Use a fresh candidate instance; compare the displayed email to the selected account, then test sign-out and restarting. If Google rejects the Desktop client or requires an additional credential, stop. Do not disable token verification, change the client type as a workaround, or provide a secret in chat.

The existing `LIBRAVION_GUI_NO_PROVIDER=1` launch mode always disables sign-in, even with a valid-looking client ID. It blocks before a browser, listener, or HTTP request is created. Use it for offline UI/CI verification, not for a real sign-in.

## Implementation boundary

- Uses [Google's desktop OAuth flow](https://developers.google.com/identity/protocols/oauth2/native-app) and the [Google OpenID Connect profile](https://developers.google.com/identity/openid-connect/openid-connect). Public desktop client, Authorization Code + PKCE S256, state and nonce per attempt, `openid email` only, online access.
- Maintained [OpenID Connect Rust client](https://github.com/ramosbugs/openidconnect-rs) builds the protocol requests and verifies the ID token. The token exchange omits `client_secret` as permitted by the desktop documentation. Google issuer, endpoints, and RS256 verification are constrained; the blocking host HTTP adapter follows no redirects and bounds response size/time.
- A temporary listener binds `127.0.0.1` on an OS-selected ephemeral port. Callback path, host, unique parameters and matching state are checked; accepted results are one-shot. Cancelled, stale, concurrent or replayed results cannot replace the current app identity. The provider's response strings, tokens and verifier are not logged, persisted, or exposed via IPC. No refresh flow.
