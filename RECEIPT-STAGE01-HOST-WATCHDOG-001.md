# LIBRAVION-STRATEGIC-DECISION-011 §2 — `46cf43be` Host / Watchdog Incremental Acceptance (Grok Build)

- Role: sole independent incremental acceptor for `WP-S01-HOST-01`. Not AGY self-review, Codex high-level review, or Human acceptance.
- Authorization: [#32 8088426818](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8088426818)
- Claim: [#32 8088542903](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8088542903) · [#31 8088543776](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8088543776)
- Fixed HEAD: `agy/stage01-finalization-prep-001` @ `46cf43bee3d418df694906b584c1bdb1ccdd60b9`
- Diff range: `ab0fe487f805e1dce2e1917f943a9811ddc4970e..46cf43be`
- AUTH-B4-T1A remains **HOLD**. No real Provider, no production-candidate edits, no merge, no release.
- Reused Foundation, Provider D1–D3, and MiniMax/DSH component results. Did not rerun the 529 full regression, D1–D3 mutation loops, or `c191bea4` audit.

## Verdict

**PASS** for the six directed incremental checks on `46cf43be`.

This PASS does not authorize AUTH-B4-T1A, live admission, `WP-S01-LIVE-01`, merge, or release. Human acceptance remains separate.

## Six directed checks

| # | Check | Independent result |
| --- | --- | --- |
| 1 | Diff / G-4 / SHA256SUMS | `ab0fe487..46cf43be` is exactly 9 files. G-4 15/15 match vs `5ca946c0` and `ab0fe487`. `SHA256SUMS-PUBLIC.txt` **92/92 OK**, missing=[], unlisted=[]. |
| 2 | Host facade / admission / IPC | `tier1a_host` is EOF-gated `#[cfg(all(target_os = "macos", any(test, b4_tier1a_probe)))]`. `latest_generation` added only on `Tier1aLedger`. Snapshot hard-codes `live_launch_allowed: false`. `current_product_admission_status()` remains `DisabledPendingAuthB4`. `attempt_live_start` always errors. `main.rs` `invoke_handler` has no Tier 1A command. |
| 3 | Directed tests / probe build | `cargo test --locked --offline tier1a_`: **22 passed / 0 failed**. Includes all 6 new `native::tier1a_host::tests::*`. `cargo rustc --offline --locked --bin Libravion -- --cfg b4_tier1a_probe`: **exit 0**. Probe binary was built and **not executed**. |
| 4 | Watchdog | SHA-256 `dfa0500179aee2fb76b0fc48bf8100360b6829ed89212db43e2db4b9b05a3ab1`. Pass case `/bin/echo WATCHDOG_OK`: **rc=0**, `timed_out=false`. Timeout case `/bin/sleep 10 --timeout 1`: **rc=124**, `timed_out=true`, `signal_sent=SIGTERM`. Honest note retained: PGID kill does not prove detached `setsid` descendants are gone. |
| 5 | Release identity / G-2 | Default Release **11,610,320 B** / SHA-256 `d9b5d763de33b7e1bda2fe5b99627ec41d6de930afabf3d9dae69b1502c0ccbb`, bit-for-bit match to accepted Provider closure Release. G-2 **52/52 ABSENT**, `TOTAL_VIOLATIONS=0`. `nm` 333 lines; host/probe symbols absent. Debug positive control hit 13 probe tokens. Frontend dist hashes match the candidate gate record. |
| 6 | AUTH-B4 packet / extraction split | Packet SHA-256 `1cc6611210e82efd5e8a2a2f367324a5ea58653d901d232a459cdeb1d0bc3732` (SHA256SUMS match). Status HOLD; signature fields empty; binds code `3d882160` and config `13237ed1…1e63`. Probe sources `b4_probe.rs` / `tier1a_codex.rs` / `darwin_session.rs` are unchanged vs `ab0fe487`. Watchdog exists only on `46cf43be`. Packet command extracts the debug probe from the accepted code baseline and wraps it with the `46cf43be` watchdog. |

## Hash note

Decision comment 8088426818 abbreviated the packet as `1cc61112...3732`. The independently measured and SHA256SUMS-listed digest is `1cc6611210e82efd5e8a2a2f367324a5ea58653d901d232a459cdeb1d0bc3732`. Watchdog digest matched the decision exactly.

## Remaining blockers

- AUTH-B4-T1A remains HOLD pending separate Human signed authorization. Real pin / ledger / config hashes were not collected.
- Real Provider launch, model request, OAuth, Keychain, real ledger, and real reboot recovery: **not measured**.
- `WP-S01-INT-01` still has to wire UI `{disclosureVersion, acceptedBy, acceptedAt}` to host `record_disclosure(pin_sha256, accepted_by, summary_sha256)` and keep admission closed.
- DSH `616940e1` remains **CONDITIONAL_PASS** until C1 interactive `NSOpenPanel` measurement; C2 Windows native stays `not measured` for Mac Personal Stable 01.
- Default Release still contains retained `$HOME` packaging debt from the accepted baseline; this increment did not change the Release bytes.

## Evidence

`evidence/stage01-host-watchdog-001/` on `qa/grok-build-s01-independent-qa`.
