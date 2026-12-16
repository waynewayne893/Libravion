# M5-C · DeepSeek Harness Native ACP Adapter (Chat-only)

Fixed baseline: `0c1425456e5e42c2f3e7276f2fffe97fdcc7a81f` (tree `53367b50583a1be8b1f8e01c202b9a6bbdf27143`) · branch `dsh/m5-c-native-adapter`.

## Scope and admission

This is the offline M5-C implementation of a second native Chat-only adapter path for the existing DeepSeek Harness (DSH). It reuses the M5-A `UnifiedAdapter` / `DshAdapter` / `AdapterHub` boundary, the mixed identity types in `agent_adapter/model.rs`, and the existing Universal Workspace. It does not create a second scheduler, ownership system or Core contract.

**Current admission = blocked, not live.** The only runtime evidence is M5-B-R2 against DSH **0.3.0-rc.2**. The installed runtime observed during this attempt is **0.3.0-rc.3** (see `reports/m5-c-native-adapter/discovery-installed.json`): version and executable hash drifted. No `dsh` process was launched, no provider was called, and `liveAdmitted` is `false` in the status exposed to the UI. The only usable product path is an explicitly labelled offline fixture. Re-verification and a separate Human authorisation are required before a real Chat-only connection.

## Protocol basis (verified M5-B-R2, 0.3.0-rc.2)

Evidence: `ops/m5-b-r2-chat/final-run-1/evidence/{stdin-acp1.jsonl,stdout-acp1.jsonl,stdin-acp2.jsonl,stdout-acp2.jsonl,pilot-manifest.json}`.

- Transport is newline-delimited JSON-RPC 2.0 over stdio (`ndJsonStream`); one JSON value per line, sequential integer request ids, server notifications have no id.
- Launch shape observed: `DeepSeek Harness.exe --expose-internals <app.asar/dsh/.../dsh-desktop-host/lib/cli.js> --profile acp --patch <chat-only.override.yml>`; `ELECTRON_RUN_AS_NODE=1`; isolated `DSH_HOME`, `DSH_AGENTS_HOME`; `DSH_PROFILE=acp`; `DSH_PERMISSION_MODE=read-only`; `DSH_TELEMETRY_DISABLED=1`; cwd is the isolated workspace.
- `initialize` → `{protocolVersion:1, agentInfo:{name,version}, agentCapabilities:{sessionCapabilities:{list,resume,close}, promptCapabilities}, authMethods:[]}`. Client capabilities used by R2: `fs.readTextFile=false`, `fs.writeTextFile=false`, `terminal=false`.
- `session/new` `{cwd,mcpServers:[]}` → `{sessionId, configOptions}`.
- `session/set_config_option` `{sessionId,configId,value}` → `{configOptions}`. The only discovered selectors in R2 were `model` (category `model`) and `reasoning_effort` (category `thought_level`). Model choice is an opaque JSON-encoded array such as `["deepseek-account","deepseek-flash"]`; grouped model choices expose both DeepSeek API and DeepSeek Account. The client keeps the exact current value and never silently switches group.
- `session/prompt` `{sessionId,prompt:[{type:"text",text}]}` → `{stopReason}`. During the prompt the server sends `session/update` notifications `{sessionId,update}`; observed kinds: `agent_thought_chunk` (private thought — discarded, never stored or returned), `agent_message_chunk` (text; `content.type=text`, optional `messageId`), `usage_update` `{used,size}` (context-window accounting, not a bill).
- `session/close` `{sessionId}` → `{}`. `session/resume` `{sessionId,cwd,mcpServers:[]}` → `{configOptions}`. `session/list` `{cwd?,cursor?}` → `{sessions:[{sessionId,cwd,title?,updatedAt?}], nextCursor?}` (ACP v1 schema; `list` capability was advertised). `session/cancel` is a notification `{sessionId}` with no request id.
- Server-initiated `session/request_permission` exists in the ACP protocol but was **not** exercised in R2. This client never grants one: it answers `{outcome:{outcome:"cancelled"}}` and records that a permission request occurred.
- ACP `end_turn`, cancel, close and server ACK are not M3/M4 stop proof. No value from ACP is written to M4 ownership, reservation or decision state. `stop_confirmed` is always `false` in this adapter.

## Implementation map

| File | Role |
| --- | --- |
| `src/agent_adapter/dsh_acp.rs` | Protocol types, `AcpTransport`, `StdioAcpTransport`, `AcpClient` (`initialize`, session new/list/resume/close, config select, prompt/update aggregation, cancel), dynamic `AcpConfigCatalog`, `DshNativeAdapter` (`UnifiedAdapter + DshAdapter`) and truthful four-dimensional descriptor, Chat-only overlay builder and measured-gate check. |
| `src/dsh_native.rs` | Explicit offline fixture store (`DshChatStore` / `DshChatSession` / `DshChatMessage`), persistent JSON under the app data directory, fixture seed/send/config, DSH install probe and `DshNativeHost::snapshot`. No SQLite change. |
| `src/main.rs` | Tauri read/status/fixture commands only: `dsh_native_status`, `dsh_native_snapshot`, `dsh_native_fixture_seed`, `dsh_native_fixture_send`, `dsh_native_fixture_set_config`. No live send/resume/connect command is registered. |
| `src/dshNativeModel.ts`, `src/DshNativePanel.tsx` | New DSH Native tab in Universal Workspace: distinct Agent label, connection/evidence state, persisted fixture session tabs, model/effort selectors, text messages, usage display and explicit fixture/live warning. Codex Native remains the existing Workspace path. |
| `src/dsh_native_fixture_config.json` | Static, clearly named fixture copied from the verified R2 ready snapshot; used only to exercise the dynamic config parser/UI offline. |
| `tests/dsh-acp-fixture.mjs` | Synthetic ACP stdio peer; Node child process; no DSH and no Provider. |

## Capability matrix (adapter self-report, not host admission)

`DshNativeAdapter` returns a descriptor whose identity uses the existing `AdapterIdentity` (provider `deepseek-harness`, agent `dsh-native-acp`, adapter `dsh-acp-chat-only`, version `m5c-0.3.0-rc.2`). Evidence is historical R2 evidence, not a claim about rc.3.

| Operation | Support | Evidence | Admission | Note |
| --- | --- | --- | --- | --- |
| capabilities | Custom | StaticVerified | Allowed | descriptor-only M5-A style |
| health / model_discovery / session_create | Native | RuntimeVerified (rc.2) | Pending | version drift makes availability Unknown |
| quota | Unknown | Unverified | Pending | no reliable quota interface; stays UNKNOWN |
| cancel | Native | Documented | Blocked | ACP notification implemented/tested; not exercised in rc.2 pilot |
| start / resume (engineering contract) | Unsupported | StaticVerified | Blocked | requires CoreExecutionBinding; Chat resume is a separate typed path |
| approval | Unsupported | StaticVerified | Blocked | Chat-only always rejects permission requests |
| other operations | absent/unknown | Unverified | Pending | `CapabilityDescriptor::get` keeps unknown; hub gate denies |

`AdapterHub` policies were not changed. A normal `register_adapter` still gets descriptor-only host policy; no adapter self-report can authorize a live call. `DshNotAdmitted` remains in place as the honest placeholder.

## Chat-only config gate

`agent_adapter::dsh_acp::CHAT_ONLY_REQUIRED_DISABLED` lists the 32 rows verified in R2 (`tool-*`, MCP, web, skills, subagents, workflow, todo, goal, retry, compaction, title LLM, telemetry/log upload, plugin inventory). `chat_only_overlay(...)` builds the launch-time overlay with those rows, `approval: never`, read-only sandbox scoped to the isolated workspace, a `chat-only` permission preset, session log disabled, an isolated session root, and no secret read. It is a snapshot builder only; it is not executed in M5-C.

`evaluate_effective_chat_gate(value, expectedWorkspace, expectedSessionRoot)` checks the **measured effective config gate shape** (the R2 `inspect-effective-config.py` result): it does not trust an overlay or a `gate_pass` flag alone; it checks 32/32 disabled, no active tool/MCP rows, no errors, session log off, never approval, read-only sandbox, chat-only preset, workspace and session-root equality. `chat_only_launch_spec(...)` refuses to produce a launch plan on version drift, missing CLI/executable or an absent measured gate. This layer is not an OS sandbox and is not strict Medium IL; it is an application-level config gate.

## Session persistence and identity

- A DSH session has a local tab id (`dsh-fixture-tab-1`), runtime id, native session id (`fixture-native-session-1`), per-message request id, message id, model/effort selection and messages with role/state/stopReason/usageUpdates. These are fixture values and are clearly labelled.
- `DshNativeHost` persists the store atomically in `dsh-native-chat.json` next to the existing workspace data. It is not the Codex SQLite store and does not alter `user_version`/v7. Reopening the app reloads fixture sessions, selections and messages (tested by host restart).
- `AcpClient` discards `agent_thought_chunk` text (never stored, returned, or serialized), aggregates only text chunks into the final assistant text, records `usage_update` as ACP context usage (not billing), rejects unknown update kinds, duplicate update frames, wrong-session updates, unknown stop reasons and unexpected/out-of-order response ids as protocol errors. Timeout/disconnect produce errors, never success. There is no automatic retry.
- `session/resume`/`session/list`/`session/close` are implemented with the ACP schema and exercised against the synthetic peer. Live resume is not registered in the Tauri UI and remains unadmitted.

## Offline use (GUI)

1. Start the built `Libravion.exe` in an isolated directory (no `LIBRAVION_DSH_CLI` needed; discovery reads metadata only).
2. In the top navigation choose **DSH Native** (separate from Workspace/Codex and Control Center).
3. Read the version-drift/未准入 banner. Click **加载离线合成 fixture**; choose one of the two fixture tabs (one tab = one DSH Native Agent).
4. Select a dynamically listed model or reasoning effort; send text with **发送合成 fixture**. Messages and selection survive reload.
5. The screen explicitly says fixture/not live. There is no button that launches DSH or a Provider.

## Reproduce (offline, no provider)

```powershell
$env:TEMP="$PWD\reports\m5-c-native-adapter\tmp"
$env:TMP=$env:TEMP
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --release --locked --offline
npm run build
node --test apps/desktop/test/*.test.mjs apps/desktop/src-tauri/tests/desktop.test.mjs
```

## Out of scope / limits

- No live DSH process, real provider inference, new credentials, real auth or live connect/resume/send. Installed DSH is rc.3 while the only evidence is rc.2: live admission stays blocked until protocol re-verification, a measured effective gate and separate Human admission.
- No Engineering Write, auto dispatch, M4 ownership/settlement changes, IPC permission expansion, SQLite v7 migration, or replacement of the existing Codex path.
- Overlay and config gate are app-level separation, not OS sandbox or strict Medium IL. No claim of full STOP_CONFIRMED: ACP end_turn/cancel/close/ACK are observational only.
- Real GUI smoke is limited to the isolated offline build described in the evidence report; synthetic `StdioAcpTransport` tests use a Node peer, not DSH itself.
