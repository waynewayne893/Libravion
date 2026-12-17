# M5-C · DeepSeek Harness Native ACP Adapter (Chat-only)

> Historical #21 offline baseline. For #22 implementation, current admission, evidence and the Phase B plan see [DSH Live](DSH_LIVE.md).

Original baseline: `0c1425456e5e42c2f3e7276f2fffe97fdcc7a81f` (tree `53367b50583a1be8b1f8e01c202b9a6bbdf27143`).
Attempt 3, M5-C-TARGETED-FIX-002, starts at `9561e651da0ba3f76c004c0bc8442cef42b30036` on branch `codex/m5-c-targeted-fix-002`. [Review 2](https://github.com/waynewayne893/Libravion/issues/21#issuecomment-7779704527) defines G01–G05.

## Scope and admission

**Current admission = BLOCKED, not live.** `liveAdmitted` is hardcoded `false`.
The only runtime protocol evidence is M5-B-R2 against DSH **0.3.0-rc.2**. The
locally installed DSH is **0.3.0-rc.3**; discovery now reads that from the
Windows ASAR archive and reports `version_drift`, with `installed=true`,
`readMethod="asar"`, the archive CLI path and the executable path. No real DSH
process was launched, no provider was called, and no rc.3 runtime verification
is claimed. Discovery success is not admission.

The previous `not_found` was caused by treating the path
`resources/app.asar/dsh` as a normal directory. It was not attributed to Low
IL. The probe now reads the ASAR directory header and only the metadata/CLI
entries it needs, without extraction, execution, or writes. Distinct states
are `not_found`, `permission_denied`, `archive_corrupt`,
`archive_unreadable`, `cli_missing`, `unknown_version`, `version_drift`,
and `evidence_version_match`. Only an evidence match and an installed CLI can
make `live_evidence_ready()` true; product admission is still false.

## Protocol basis (verified M5-B-R2, 0.3.0-rc.2)

Evidence (read-only reuse): `ops/m5-b-r2-chat/final-run-1/evidence/`; it covers
rc.2 only. The independent R1 original was not located and is not restated.

- Transport is newline-delimited JSON-RPC 2.0 over stdio; sequential integer
  request ids are client-owned. Server notifications have no id.
- `initialize` → `{protocolVersion:1, agentInfo, agentCapabilities:{sessionCapabilities:{list,resume,close}, promptCapabilities}, authMethods:[]}`.
  Client capabilities: `fs.readTextFile=false`, `fs.writeTextFile=false`, `terminal=false`.
- `session/new` `{cwd,mcpServers:[]}` → `{sessionId, configOptions}`.
- `session/set_config_option` `{sessionId,configId,value}` → `{configOptions}`.
  R2 discovered only `model` (category `model`) and `reasoning_effort`
  (category `thought_level`). Model values are opaque JSON-array strings that
  include the Account vs API group; the exact value is preserved.
- `session/prompt` `{sessionId,prompt:[{type:"text",text}]}` → `{stopReason}`.
  During prompt, `session/update` carries `{sessionId,update}`; observed
  updates are `agent_thought_chunk` (private — dropped at receipt),
  `agent_message_chunk` (text; optional `messageId`), and `usage_update`
  `{used,size}` (context-window accounting, not a bill).
- `session/close` `{sessionId}` → `{}`. `session/resume`
  `{sessionId,cwd,mcpServers:[]}` → `{configOptions}`. `session/list`
  `{cwd?,cursor?}` → `{sessions:[...],nextCursor?}`.
- `session/cancel` is a notification `{sessionId}` with no request id.
- Server-initiated `session/request_permission` is rejected with
  `{outcome:{outcome:"cancelled"}}` and never granted. It was not exercised in R2.

## Targeted-fix behavior (F01–F08)

| Finding | Implemented behavior |
| --- | --- |
| F01 | Read-only ASAR header/entry probing for the Windows install. Synthetic archives test installed/missing/corrupt/denied/CLI-missing/unknown/drift. The actual installed rc.3 probe is `version_drift`; discovery never sets `liveAdmitted`. |
| F02 / G01 | Each runtime and native session retains its accepted model value and effort across close and resume. A changed selection in a resume reply keeps the session blocked. Only a confirmed explicit selection replaces that baseline. An initial resume has no previous selection to compare. |
| F03 | Text chunks append by arrival, including two identical `ha` chunks (same `messageId`). There is no content-signature dedupe and no event-id claim. Equal consecutive usage snapshots are idempotent (one stored snapshot, no error). Wrong-session updates, multiple message ids, unsupported kinds and wrong response ids still fail. The old negative assertion requiring duplicate usage to fail was removed. |
| F04 / G02–G04 | The client routes pending updates by session and pending replies by RPC ID during prompt, poll and control waits. One unresolved turn per session holds the send lock. Identity conflicts invalidate progress before text is appended. See recovery below. |
| F05 / G05 | The stdio reader drops private thought notifications after JSON decoding and before enqueueing. Custom transports must also avoid retaining raw private frames. The client ignores thought contents in injected frames. |
| F06 | Two versioned verification entry points share one rule set. `evaluate_r2_offline_gate` keeps the historical R2 meaning — path, row count, all empty error/active lists, 32/32 disabled, session-log off, telemetry/retry/compaction disabled details, never approval, read-only sandbox, chat-only preset, matching workspace/session root, non-empty ACP config/model — so the accepted R2 summary fixture stays a complete positive. `evaluate_effective_chat_gate` is the rc.3 live gate: it requires the per-row boolean evidence, the required enabled row, the pinned zstd compression, the mounted permission preset and persistence plugin, the empty activity lists and the row identity of the pinned effective file, and it refuses the historical summary. The R2 entry point is offline only, never downgrades the live gate and cannot admit rc.3. The boolean passed to `chat_only_launch_spec` is only an offline placeholder; no production admission path consumes it. |
| F07 | Seed/send/set-config clone the store, persist atomically, and only then commit memory. A failed write leaves messages, selection, request counter and original bytes unchanged. `DshNativeHost::open_for_app` turns corrupt/unsupported/unreadable JSON into a local DSH-unavailable snapshot (`fixtureAvailable:false`, `unavailableReason`), preserving the file; it no longer aborts app setup. Non-fixture sessions are refused by synthetic operations. |
| F08 | `DshNativePanel` stores draft, error and busy state per session id, rejects stale snapshot completions with a request generation token, and keeps per-session request generations for errors. Switching tabs preserves drafts. An older read cannot overwrite a newer snapshot. When the active session vanishes, no first-tab fallback or draft move occurs. A failed send keeps the draft; success clears only that sent draft. |

## Offline recovery contract

A timeout keeps the original turn locked. Use `poll_unknown_turn` to collect its terminal response, including replies routed while another session was waiting. A valid terminal response ends that ordered stream of updates. A message identity conflict keeps the result invalid, even when a later terminal frame arrives.

A replacement transport cannot supply a terminal result or RPC error for a detached turn. Either frame invalidates that turn, leaves it locked for explicit reconciliation and lets the foreground request continue. A late reply captured on the original stream before the snapshot remains pollable after recovery.

For an undrainable stream, stop using the old peer. Restore the serialized state on a fresh isolated transport, independently reconcile the unresolved request, and only then call `reconcile_unknown_turn`. A caller decision on the original connection cannot release the lock. Each transport must provide a stable, distinct stream ID. This comparison catches accidental object reuse. The host still has to isolate the replacement peer and establish the reconciliation evidence. ACP notifications lack a turn ID, so the protocol assumes the peer emits no old updates after the matching terminal response.

Offline recovery schema 2 includes the stream ID, accepted selection, invalid progress flag and a compact late reply. Schema 1 snapshots lack those guarantees and are rejected. Preserve older evidence and reconcile externally. This has no effect on the fixture store or SQLite schema.

## Semantics that remain distinct (not live features)

- **Chunk aggregation, not real-time UI streaming.** The client consumes ACP
  `session/update` notifications until the final response and returns an
  aggregated outcome. No streaming Tauri events or live UI push are implemented.
- **Cancel notification, not active-turn cancellation.** `cancel()` sends the
  `session/cancel` notification only. It has no response or acknowledgement, and
  it does not clear an UNKNOWN lock or prove that an active turn stopped.
- **Process exit, end_turn, close and RPC completion are not complete stop
  proof.** `stop_confirmed` is always `false`. `stop_reason` (for example
  `end_turn`/`cancelled`), derived `business_result` (`text`, `empty`,
  `truncated`, `refused`, `cancelled`), and M3/M4 stop ownership remain
  separate. No M4 ownership, reservation or decision state is written.
- ACP transport timeout/disconnect and unknown session/config lifecycle are
  offline-tested with a synthetic peer. There is no live connect/send/resume
  Tauri command, no provider, no Engineering Write, and no auto dispatch.
- `AcpRecoveryState` is an offline serializable recovery boundary, not a claim
  that the currently unadmitted host persists live ACP sessions on disk.

## Implementation map

| File | Role |
| --- | --- |
| `src/agent_adapter/dsh_acp.rs` | ASAR/readiness probe, protocol types, `AcpTransport`, `StdioAcpTransport`, `AcpClient` session/runtime binding, config validation, request identity and UNKNOWN lock, sanitized prompt aggregation, `DshNativeAdapter`, overlay and effective-gate validators. |
| `src/dsh_native.rs` | Explicit offline fixture store with transactional JSON persistence, local-unavailable startup mode, discovery status and fixture commands. No SQLite v7 change. |
| `src/main.rs` | Tauri read/status/fixture commands only: `dsh_native_status`, `dsh_native_snapshot`, `dsh_native_fixture_seed`, `dsh_native_fixture_send`, `dsh_native_fixture_set_config`. No live send/resume/connect/cancel command. Setup now uses the lenient DSH host opener. |
| `src/dshNativeModel.ts`, `src/DshNativePanel.tsx` | New DSH Native tab with per-session UI state, request-generation snapshot ownership, explicit fixture/availability labels, dynamic model/effort selection, messages and usage. |
| `src/dsh_native_fixture_config.json` | Static fixture copied from the verified R2 ready snapshot; offline UI/parser coverage only. |
| `tests/dsh-acp-fixture.mjs` | Synthetic ACP stdio peer; Node child process, no DSH and no provider. |
| `tests/r2-config-gate.isolated.json` | UTF-8 test fixture derived from the R2 gate summary; only for the complete-positive consistency test. |

## Capability matrix (adapter self-report, not host admission)

`DshNativeAdapter` uses the existing `AdapterIdentity` (provider `deepseek-harness`,
agent `dsh-native-acp`, adapter `dsh-acp-chat-only`, version `m5c-0.3.0-rc.2`).
Historical R2 evidence is not a claim about rc.3.

| Operation | Support | Evidence | Admission | Note |
| --- | --- | --- | --- | --- |
| capabilities | Custom | StaticVerified | Allowed | descriptor-only M5-A style |
| health / model_discovery / session_create | Native | RuntimeVerified (rc.2) | Pending | version drift makes availability Unknown |
| quota | Unknown | Unverified | Pending | no reliable quota interface; stays UNKNOWN |
| cancel | Native | Documented | Blocked | notification implemented/tested; not exercised in rc.2 pilot |
| start / resume (engineering contract) | Unsupported | StaticVerified | Blocked | requires CoreExecutionBinding; Chat resume is a separate typed path |
| approval | Unsupported | StaticVerified | Blocked | Chat-only always rejects permission requests |
| other operations | absent/unknown | Unverified | Pending | `CapabilityDescriptor::get` keeps unknown; hub gate denies |

`AdapterHub` policies were not changed. A normal `register_adapter` still gets
descriptor-only host policy; no adapter self-report authorizes a live call.
`DshNotAdmitted` remains in place. `AdapterHub`, Codex Runtime, M4, scheduler,
quota fences and SQLite v7 are untouched.

## Chat-only config gate

`CHAT_ONLY_REQUIRED_DISABLED` still lists 32 rows. `chat_only_overlay(...)`
builds the launch-time overlay with those rows, never approval, read-only
sandbox scoped to the isolated workspace, a `chat-only` preset, session log
off, isolated session root and no secret read. `evaluate_effective_chat_gate(...)`
checks the full measured R2 shape and detail/summary consistency described above.
It is an application-level config gate, not an OS sandbox or strict Medium IL.
The `bool` argument to `chat_only_launch_spec` is only an offline placeholder;
the only launch spec path is a builder, never wired to a production command.

## Offline use (GUI)

1. Start a built Release EXE from a fresh isolated directory; set
   `LIBRAVION_CODEX_EXE=C:\nonexistent-codex.exe` for the provider-free smoke.
2. The **DSH Native** tab now reports the installed rc.3 drift via the ASAR probe
   (when the normal-context archive is readable); production live ACP remains
   unadmitted and not sendable.
3. **加载离线合成 fixture** creates the two explicit fixture tabs. Per-session
   drafts/errors/busy survive tab switching; a vanished active tab shows a local
   alert instead of selecting the first tab.
4. Dynamic model/effort selection and synthetic send remain labelled fixture
   operations. `end_turn`/usage in fixture messages are display-only and
   `stopConfirmed=false`.
5. If the fixture JSON is corrupt, unsupported or unreadable, the main window and
   Codex workspace still start. The DSH tab shows its local unavailable alert and
   offers no seed/write action; the original file is preserved.

## Re-run (offline, no provider)

With the existing Rust toolchain, cached dependencies, frontend assets and Node available, use a writable isolated checkout and temporary directory.

```powershell
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --release --locked --offline -- agent_adapter::dsh_acp:: dsh_native:: --test-threads=1
```

The installation probe is separate and reads only local metadata.

```powershell
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --release --locked --offline -- --ignored actual_windows_install_probe_uses_read_only_asar --nocapture
```

Local evidence for G03-R3-01 is in `reports/m5-c-targeted-fix-003/`. The previous G01–G05 evidence remains in `reports/m5-c-targeted-fix-002/`. The earlier EXE and GUI smoke belong to attempt 2.

## Out of scope / known limits

- No real DSH process, Provider inference, new credentials, live connect/resume/
  send, live rc.3 validation, Engineering Write, auto dispatch, or live UI
  streaming. Live admission remains `false`.
- No changes to Codex Runtime, M4, M5 Scheduler, SQLite v7, quota fence,
  ownership/settlement, AdapterHub host policy or accepted #20 governance core.
- The synthetic peer and component tests are not real GUI tests; the separate
  isolated Release EXE smoke in the evidence report covers window boot,
  corruption isolation and fixture UI only.
- Overlay/config gate are application-level separation, not OS sandbox or strict
  Medium IL. No claim of complete STOP_CONFIRMED: ACP `end_turn`/`cancel`/
  `close`/`ACK`/process exit are observational only.
- `AcpRecoveryState` is serialized/tested offline; there is no admitted live
  host persistence path for ACP sessions in this batch.
