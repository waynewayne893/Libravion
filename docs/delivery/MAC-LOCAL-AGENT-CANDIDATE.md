# Mac local Agent candidate — first incremental engineering receipt

**PARTIAL / not a live acceptance**. Human confirmed the Build 414 UI preview looked normal. This candidate starts from Alpha #58 head `99e06f77b62192aae0b74ef32999286fcf2849b1` (Build 415), with #55 `4a24eaae6e218459596a4a4d55e158e845df6218` and #57 `ecfb0b1ac8444e3cc32b632fd9b21c04f05b5bfd` already in its history. No new Kody head observed when work began. Use Issue #49 to coordinate. Do not edit Kody's branch or re-integrate the visual work.

## Implemented in this increment

- Explicit **核验并复用已有 CLI** action for the known standalone Codex install or the known AGY install directory. The host selects fixed native paths; the renderer cannot supply one. A cancel-first system dialog confirms the exact selected location. Existing full identity/pin, profile and update admission checks still apply. No shell, PATH shim, copied credentials, execution, automatic OAuth, or fallback to another binary. A missing candidate returns a distinct result. Existing manual selection stays available. Existing connection activation is separate.
- Account cards distinguish unsupported Mac runtime from installation metadata. The app-only DMG no longer instructs the user to open a nonexistent embedded Codex installer. Official fixed-version constraint remains.
- Existing Mac project, Skill metadata, MCP preview and explicit resource selection retained; no external configuration is copied or executed.

## Provider capability and evidence matrix (macOS)

User states all six tools are installed, but the target Mac was offline to the execution environment. No native binary, account, quota, chat, or engineering result was collected from that Mac in this increment. No credentials were accessed. Product implementation and target verification are separate.

| Provider | Native route in existing baseline | Installation/binding | Account/models/quota/chat | Engineering | Blocking condition |
|---|---|---|---|---|---|
| Codex | app-server, fixed reviewed 0.179.0 ARM64 | existing typed native binding; new one-click reuse action | existing independent official ChatGPT login, catalogue/usage, chat and stop/recovery implementation; target evidence pending | B2/PTY/B3/B4-T1A restrictions remain | connect target Mac; inspect actual official package identity; Human login if needed; bounded subscription chat authorization |
| Antigravity | native_preview/mac_antigravity.rs, ACP 1.6.2 | existing signed/hash-bound route; new reuse action | handshake/transport code exists, but native preview start closed; no production entitlement issuer | blocked | native process lifetime/ownership and stable account identity, subscription/credits-disabled evidence and approval needed; auth success alone is not sufficient |
| DSH | native_preview ACP + Windows DSH live | discovery/file compatibility, no Mac binding authorization | Windows implementation not proof of Mac execution | blocked | Mac executable/runtime identity and isolated ACP launch/auth/billing/exit path unqualified |
| MiniMax Code | native_preview ACP | discovery/file compatibility | existing launch path relies on Windows layout and USERPROFILE; Mac closed | blocked | official Mac install and isolated login/billing/exit path unqualified |
| Cursor | legacy cursor-agent records | discovery/file compatibility | historical sessions only; no new admitted runtime | blocked | vendor-specific protocol and identity proof; do not treat Grok as Cursor |
| Grok Build | separate product identity | discovery/file compatibility | no admitted native transport | blocked | official protocol, runtime identity, account and bill-source proof, no ambiguous agent alias |

Evidence locations at the candidate:
- `apps/desktop/src-tauri/src/native_preview/mod.rs`, `agent_safe_to_start` explicitly closes macOS native preview production starts; this patch does not change it.
- `apps/desktop/src-tauri/src/agent_auth/mac_antigravity.rs`: synthetic subscription proof cannot issue production permissions; check requires fresh stable identity, allowlist, credits and tools disabled.
- `apps/desktop/src-tauri/src/provider_driver.rs`: closed typed routing, Cursor historical and Grok separately unsupported.
- `apps/desktop/src-tauri/src/native/chat/trust/release.rs` and `trust/binding.rs`: reviewed package only, no unverified update admission. `mac_desktop::bind_choice` invalidates old consent for changed Codex binding.
- `apps/desktop/src-tauri/src/local_resources.rs`: metadata-only inventory plus explicit bounded preview; no execution grant.

## Acceptance and follow-up

Do not launch other providers to prove detection. After the target Mac reconnects, inspect only permitted installation metadata first. On an installed app (not mounted read-only preview), verify Codex candidate path, signature, package pin, existing isolated independent authorization or official Human login; then obtain explicit approval for any actual chat request and check ordinary subscription availability. Validate two distinct turns, actual streamed response, stop only the designated task, reopen and recover history with a disposable session. No API fallback, no private auth copying, no real project write. Record separate stages: found, config seen, verified program, authenticated, successful live turn, successful approved engineering operation.

For the remaining five, prove official protocol and process/account/billing controls, request any necessary new permission explicitly, then validate provider by provider using isolated resources. Do not change the existing security decisions by changing a compile flag or substituting synthetic evidence. AUTH-B3 REJECTED, AUTH-B4-T1A HOLD. No source merge, release or production data replacement.

Use the same #58 Kody checkpoint for subsequent fast-forward ancestry checks and merge-tree preview; this new branch is an incremental fork of Alpha. Only integrate reviewed Kody deltas. Mac/Windows native CI and exact app-only ARM64 DMG are pending at the time of writing; Linux tests do not constitute Mac native execution.

Local independent Linux checks: frontend 664/664 (including new reuse/cancel/no-provider assertions), TypeScript and production build PASS, desktop config 3/3, focus contract PASS, app-only package config 1/1. The first targeted run exposed the formerly incorrect assumption that every DMG contains an installer; the regression now explicitly checks the app-only case. Native added test remains pending Mac CI.
