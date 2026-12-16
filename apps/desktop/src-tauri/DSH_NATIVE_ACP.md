# M5-C · DeepSeek Harness Native ACP Adapter (Chat-only)

Original baseline: `0c1425456e5e42c2f3e7276f2fffe97fdcc7a81f` (tree `53367b50583a1be8b1f8e01c202b9a6bbdf27143`).
Current targeted-fix input: `d73daf74fb791547b95d9d714e634ef658f7529c` (tree `6cef1f18f2e1106b41f7383202ee01741cf785b2`),
branch `dsh/m5-c-targeted-fix-001`. This document describes attempt 2 after
`M5-C-INDEPENDENT-REVIEW-001` requested F01–F08. The original candidate and its
evidence remain unchanged.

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
| F02 | `AcpClient` binds every native session to its runtime id, cwd and validated config catalog. `new_for_runtime` keeps same native ids isolated across runtimes. Unknown sessions, wrong cwd, closed sessions and drifted config responses fail before sending. A config response must equal the previous catalog with only the explicitly selected field changed; an unrequested Account→API or effort change sets `NeedsReconcile` and blocks until explicit `session/resume` reconciliation. Close clears the binding config; resume rebinds it. |
| F03 | Text chunks append by arrival, including two identical `ha` chunks (same `messageId`). There is no content-signature dedupe and no event-id claim. Equal consecutive usage snapshots are idempotent (one stored snapshot, no error). Wrong-session updates, multiple message ids, unsupported kinds and wrong response ids still fail. The old negative assertion requiring duplicate usage to fail was removed. |
| F04 | Each prompt has caller-visible identity `(runtimeId, sessionId, requestId)` plus a persisted local JSON-RPC id. After a sent request whose receipt is lost (timeout, disconnect, protocol error, malformed/late/wrong-id outcome), the session holds an `AcpUnknownTurn` lock. Any further prompt on that session is rejected before send (regardless of text or new request id) until an explicit reconciliation. Other sessions are unaffected. `poll_unknown_turn` can consume a late matching reply without resending; `reconcile_unknown_turn` (alias `reconcile_unknown`) clears the lock only after an explicit caller reconciliation and retires the old JSON-RPC id so a late reply cannot satisfy a new request. Closed request ids cannot be submitted again. `AcpRecoveryState` serializes the lock and counters across a client restart in the offline tests; live host wiring is not claimed. |
| F05 | `agent_thought_chunk` content is not read or cloned. Raw notifications are never queued or cached. Tests check success, timeout, disconnect, RPC-error and wrong-id exits with a synthetic marker in outcome/error/recovery/sent surfaces. |
| F06 | The gate evaluator checks full R2 fields: path, row count, all empty error/active lists, 32/32 disabled, session-log off, telemetry/retry/compaction disabled details, never approval, read-only sandbox, chat-only preset, matching workspace/session root, non-empty ACP config/model. Missing keys, wrong types and contradictions reject. The actual R2 summary fixture is a complete positive. The boolean passed to `chat_only_launch_spec` is only an offline placeholder; no production admission path consumes it. |
| F07 | Seed/send/set-config clone the store, persist atomically, and only then commit memory. A failed write leaves messages, selection, request counter and original bytes unchanged. `DshNativeHost::open_for_app` turns corrupt/unsupported/unreadable JSON into a local DSH-unavailable snapshot (`fixtureAvailable:false`, `unavailableReason`), preserving the file; it no longer aborts app setup. Non-fixture sessions are refused by synthetic operations. |
| F08 | `DshNativePanel` stores draft, error and busy state per session id, rejects stale snapshot completions with a request generation token, and keeps per-session request generations for errors. Switching tabs preserves drafts. An older read cannot overwrite a newer snapshot. When the active session vanishes, no first-tab fallback or draft move occurs. A failed send keeps the draft; success clears only that sent draft. |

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

Use the local repository toolchain when needed and a writable workspace temp dir:

```powershell
$env:TEMP = "$PWD\reports\m5-c-targeted-fix-001\tmp"; $env:TMP = $env:TEMP
$tc = "D:\HuaweiMoveData\Users\86191\Desktop\Libravion\ops\toolchain"
$env:CARGO_HOME = "$tc\cargo"; $env:RUSTUP_HOME = "$tc\rustup"
& "$tc\cargo\bin\cargo.exe" test --manifest-path apps/desktop/src-tauri/Cargo.toml --release --locked --offline
npm run typecheck
node --test apps/desktop/test/*.test.mjs apps/desktop/src-tauri/tests/desktop.test.mjs
```

The explicit installed-probe evidence test is ignored by default because it
requires the local DSH installation:

```powershell
& "$tc\cargo\bin\cargo.exe" test --manifest-path apps/desktop/src-tauri/Cargo.toml --release --locked --offline actual_windows_install_probe_uses_read_only_asar -- --ignored --nocapture
```

Evidence, raw logs, patch, EXE and checklist are in
`reports/m5-c-targeted-fix-001/` (untracked; old `reports/m5-c-native-adapter/`
was not modified). Execution is DSH's self-report; independent review and Human
acceptance remain separate.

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
