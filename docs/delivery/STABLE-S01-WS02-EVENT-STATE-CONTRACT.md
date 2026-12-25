# LIBRAVION-STABLE-S01-WS02 · T3/T4 Event & State Contract Freeze

- **Task**: `waynewayne893/Libravion` Issue #33 — `LIBRAVION-STABLE-S01-WS02` (Stage 01 v0.3-R, T3 + T4)
- **Executor**: DSH (DeepSeek Harness)
- **Authorization**: Human implementation authorization [Issue #33 comment 8060072784](https://github.com/waynewayne893/Libravion/issues/33#issuecomment-8060072784); v0.3-R approval [Issue #31 comment 8060019974](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8060019974); controlled Mac baseline acceptance [Issue #37 comment 8059981569](https://github.com/waynewayne893/Libravion/issues/37#issuecomment-8059981569)
- **Fixed base**: `89a630649308649efb13190694925d9b51aae56d` (accepted for controlled Mac development only; `origin/integration/stable-track-a` remains `95c5a41925644280a6f5ed557c225ca99e4df58d`)
- **Branch / isolated worktree**: `dsh/stable-s01-ws02-event-state` in `stable-development-ws02`
- **Code candidate**: `85d73e9be6ea76250f268c72ae21139b09ee9f46` (`feat(contract): freeze runtime and preview state contract (S01-WS02 T3/T4)`)
- **State**: `READY_FOR_INDEPENDENT_REVIEW`; review/acceptance pending; integration `NOT_AUTHORIZED`
- **Contract version**: `libravion.s01-ws02.event-state` v1 (`RUNTIME_EVENT_VERSION = 1`)

This report records the implemented contract, the downstream interface-freeze **candidate**, ownership inventory, and test evidence. It does not merge, does not authorize T5/T6, and does not change any Provider security gate.

---

## 1. Deliverables and ownership inventory (code commit `85d73e9`)

| Path | Role |
| --- | --- |
| `apps/desktop/src/contracts/s01-ws02-contract.json` | Machine-readable, shared Rust/TS contract (42 runtime event kinds, policy groups, state vocabularies, preview stream groups/stages) |
| `apps/desktop/src/stateContract.ts` | TypeScript definitions/classifiers, turn-transition policy, preview stream state machine, frontend projection helpers |
| `apps/desktop/src-tauri/src/state_contract.rs` | Rust equivalents (`RuntimeEventClass`, `RuntimeTurnStatus`, `ActivityStage`, `PreviewTurnState`, policy lists, fail-closed lock semantics) + shared-JSON consistency tests |
| `apps/desktop/src/runtime.ts` | Uses `RUNTIME_EVENT_VERSION`, adds `turnDisposition` to `RecordedEvent`, binds request identity on terminal/reconcile events, ignores late/conflicting turn events via contract policy |
| `apps/desktop/src/unifiedSession.ts` | Re-exports contract vocabulary; delegates preview status/activity/stream helpers to `stateContract.ts` |
| `apps/desktop/src/previewHost.ts` | Uses the pure preview stream contract (sequence, terminal vs settlement, unknown kinds) instead of local ad-hoc arrays |
| `apps/desktop/src/Desktop.tsx` | Uses derived stream/attention helpers; invalid persisted state blocks sending (fail-closed) |
| `apps/desktop/src-tauri/src/events.rs` | Emits `RUNTIME_EVENT_VERSION` and debug-asserts every emitted kind is classified |
| `apps/desktop/src-tauri/src/main.rs` | Declares `mod state_contract` |
| `apps/desktop/src-tauri/src/native_preview/mod.rs` | Uses `PreviewTurnState` for persisted state transitions; unrecognized state locks fail-closed |
| `apps/desktop/src-tauri/src/native_preview/tests.rs` | Tests invalid persisted turn state is locked and cannot be unlocked by `reconciled` |
| `apps/desktop/test/stable-s01-ws02-contract.test.mjs` | 7 synthetic/adversarial contract suites (shared JSON parity, terminal/late/duplicate/conflict, reconciliation, stop/cancel/approval separation, illegal transitions, preview stream, frontend projection) |
| `docs/delivery/STABLE-S01-WS02-EVENT-STATE-CONTRACT.md` | This evidence report / contract specification / downstream freeze candidate |

**No changes** to `native/chat/**`, `mac_chat.rs`, `MacChat.tsx`, `macChat.css`, SQLite DDL/migrations/persistence serialization, product shell/CSS, MAC-001 Provider code, Provider auth/config, or PowerContext/workflow. No `package-lock.json`/`Cargo.lock` change. No merge/main/tag/release; Provider gates and P0 fail-closed behavior remain as accepted in `89a6306`.

---

## 2. Normative contract (v1)

The JSON file is the single machine-readable vocabulary. Rust and TypeScript both compare their definitions against it in their own test suites, so drift on either side fails tests.

### 2.1 Truth sources and scope

- **RuntimeEvent v1** is the Codex runtime event envelope emitted by `events.rs` / `native.rs` and consumed by `runtime.ts`. Its envelope (`version`, `runtimeId`, `seq`, `kind`, `sessionId`, `requestId`, `threadId`, `turnId`, `data`) is unchanged.
- **Native Preview** snapshots/stream frames are emitted by `native_preview/mod.rs` and consumed by `nativePreviewModel.ts` / `previewHost.ts` / `unifiedSession.ts`. Persisted `preview.json` schema and field names are unchanged.
- **Durable snapshot evidence is authoritative for settlement** (native terminal is not enough; the persisted `committed` record is required for `completed`; UNKNOWN stays locked until matching durable evidence/reconciliation).
- A **stream is ephemeral UI evidence**, not the source of session truth. A terminal preview stream is not running work; `UnifiedSession.status` is derived from durable session state plus the active-stream contract.
- Approval, cancel, stop evidence, turn failure, and UNKNOWN remain **separate state channels** (see §2.4).

### 2.2 RuntimeEvent v1 ordering, duplicate and gap rules

- Identity: `(runtimeId, seq)`, with `seq` a safe positive integer sequence per runtime.
- Frontend cursor (`eventCursor`) returns:
  - `ignored` for future `version`, empty `runtimeId`, non-safe/non-increasing `seq`, or a different runtime after binding; the reducer returns the previous state object untouched;
  - `gap` when `seq > last + 1`: the event is accepted and the gap is recorded (`hasGap`), with no synthetic fill and no resend;
  - `next` only for contiguous `seq = last + 1`.
- `seenEventKeys[runtimeId:seq]` makes duplicates inert inside the reducer independent of the cursor; `sortAndDedupeEvents` keeps only the first event for a key in the diagnostic timeline.
- A non-`apply` turn disposition (below) is appended to the diagnostic timeline with its `turnDisposition` label but never mutates runtime/turn/stop/approval state.
- `runtimeOrder`/`receivedAt` are timeline ordering metadata only; they never substitute for `(runtimeId, seq)` state ordering.

### 2.3 Event classification

`RuntimeEventClass`: `runtime`, `session`, `turn`, `output`, `approval`, `tool`, `engineering`, `cancel`, `stop`, `process`, `unknown`. Unknown kinds classify as `unknown` and never as terminal. The complete 42-kind map is frozen in `apps/desktop/src/contracts/s01-ws02-contract.json` (`runtime_event_classes`); summary:

| Class | Kinds |
| --- | --- |
| `runtime` | `runtime.connecting`, `connection.failed`, `connection.initialized`, `initialization.failed`, `runtime.ready`, `runtime.closing`, `runtime.disconnected` |
| `process` | `process.started`, `process.exit`, `process.unknown` |
| `session` | `session.checking`, `account.checked`, `resource.checked`, `models.checked`, `thread.started`, `thread.resumed`, `reconciliation.started`, `reconciliation.completed`, `reconciliation.blocked` |
| `turn` | `request.rejected`, `turn.started`, `turn.completed`, `turn.failed`, `turn.unknown`, `turn.terminated` |
| `output` | `text.delta`, `provider.activity` |
| `approval` | `approval.requested`, `approval.resolved` |
| `tool` | `tool.started`, `tool.ended` |
| `engineering` | `engineering.requested`, `file.read`, `evidence.linked` |
| `cancel` | `cancel.requested`, `cancel.deferred`, `cancel.sent`, `cancel.rejected`, `cancel.timeout`, `cancel.acknowledged` |
| `stop` | `stop.confirmed`, `stop.unknown` |

Turn-policy groups:

- **start / reset identities**: `session.checking`, `thread.started`, `thread.resumed`, `turn.started`, `reconciliation.started`, `request.rejected`
- **progress**: `text.delta`, `provider.activity`
- **native terminal evidence (not settlement)**: `turn.terminated`
- **native failure evidence (not final settlement)**: `turn.failed`
- **settlement**: `turn.completed`, `turn.unknown`, `request.rejected`, `reconciliation.completed`, `reconciliation.blocked`

### 2.4 Turn state machine and illegal transitions

Runtime turn status vocabulary (unchanged names): `idle`, `checking`, `running`, `completed`, `failed`, `unknown`, `rejected`, `reconciling`, `reconciled`, `reconciliation_blocked`.
Terminal statuses: `completed`, `failed`, `unknown`, `rejected`, `reconciled`, `reconciliation_blocked`.

`turnEventDisposition(currentTurn, event)` is the frozen policy; only `apply` mutates `sessionTurns`/`activeTurn`. Non-applied events remain timeline-only with the recorded disposition.

| Current turn state | Allowed turn-state events | Ignored (non-`apply`) |
| --- | --- | --- |
| none / `idle` | any turn-scoped event | — |
| `checking`, `running` | same-request progress/terminal/native-failure events; duplicate `turn.started` while `running` is **denied**; `request.rejected` while `running` is **denied**; `reconciliation.*` while not reconciling is **denied** | `duplicate-or-illegal` |
| any active state with a different requestId | old-request late events; a new request while this request is unresolved/active | `active-request-conflict` |
| `failed` | same request: `turn.unknown` only (the runtime's final settlement after native failure); a new request may not start until settled | `late-after-terminal` / `previous-request-unresolved` |
| `unknown` | same request: `reconciliation.started` only; a new request is refused until resolved | `late-after-terminal` / `previous-request-unresolved` |
| `reconciling` | same request: `reconciliation.completed` or `reconciliation.blocked` only; all late output is ignored | `late-after-terminal` |
| `reconciliation_blocked` | same request: `reconciliation.started` (retry); a new request is refused until resolved | `late-after-terminal` / `previous-request-unresolved` |
| `completed`, `rejected`, `reconciled` | a new request may start via a start/reset event; same-request late progress/conflicting terminals are ignored | `late-after-terminal` / `stale-request` |
| terminal with no requestId | never revived by unbound events | `late-after-terminal` |

Additional binding rules:

- Terminal/reconciliation/rejected events bind `requestId` (and thread/turn when present) onto the session turn even if a start frame was missed, so late-frame identity checks remain meaningful.
- A completed turn never becomes `running` again because of a late `text.delta`/`provider.activity`; a late conflicting `turn.unknown`/`turn.failed` cannot replace a completed outcome.
- `turn.failed` is recorded as native failure, but the runtime's subsequent same-request `turn.unknown` is the final settlement; late progress after either is ignored.
- **Stop is evidence, not success.** `cancel.*` only records cancel intent/acknowledgement; `turn.terminated` records native terminal evidence; `stop.confirmed` records the separate stop proof (preempted-by-completion is explicit when the native turn already terminated successfully); `stop.unknown` is sticky/active and blocks resend; none of these promotes a failed/unknown turn to completed.
- **Approval is its own channel.** `approval.requested`/`approval.resolved` upsert `ApprovalRecord` with `localDecisionOnly: true`; approval records are not authorization to execute, not a turn outcome, and not stop evidence.
- Connection/process state is independent from turn state: `runtime.closing`/`process.exit`/`runtime.disconnected` do not fabricate turn completion; `process.unknown` never claims exited.

### 2.5 Preview turn state and stream state machine

Preview turn-state vocabulary: `pending`, `unknown`, `notSent`, `completed`; attention-required: `pending`, `unknown` **plus any unrecognized persisted value**; valid terminal: `completed`, `notSent`, `unknown`. Business results: `text`, `empty`, `truncated`, `refused`, `cancelled`.

- `previewTurnRequiresAttention(raw)` returns false only for valid `completed`/`notSent`; pending, unknown and garbled values return true. Frontend status/`Desktop` uses it, so an unrecognized persisted state is `needs_human` and cannot be sent as if idle.
- Rust `PreviewTurnState::locks_session(raw, reconciled)` locks valid `pending`/`unknown` unless reconciled, never locks validated `completed`/`notSent`, and **always locks an unrecognized state (even if reconciled)**. `native_preview` now uses this for `session_locked` and for its state literals; `load_book` still normalizes persisted `pending` to `unknown`.
- Preview stream kinds: `registered`, `delta`, `usage`, `terminal`, `committed`, `cancelRegistered`, `unknown`, `notSent`. Progress kinds: `registered`, `delta`, `usage`, `cancelRegistered`. Native terminal evidence: `terminal`. Settlements: `committed`, `unknown`, `notSent`.
- Stream rules implemented in `acceptPreviewStreamFrame` and used by `usePreviewHost`:
  - sequence starts at 1 and must be contiguous: duplicate (`sequence < expected`) and out-of-order/gap (`sequence > expected`) frames are ignored without advancing;
  - foreign frames (agent/runtime/transport/nativeSession/session/request mismatch) are ignored before the contract;
  - after `terminal`, only `committed` may pass; a late `delta`/`terminal` is ignored; an intervening rejected frame does not advance the sequence;
  - `committed` is durable settlement (`text → completed`, `cancelled → cancelled`, empty/truncated/refused/unrecognized → `incomplete`); `unknown`/`notSent` are honest settlements; once settled, **no** further frame is accepted (including a later `committed`);
  - `cancelRegistered`/`terminal`/settlement kinds disable further cancel requests; cancel registration is not stop proof;
  - unknown stream kinds are ignored without changing state/sequence;
  - a stream with no `observedStage` counts as active local submission; terminal activity stages are not running.
- `ActivityStage` vocabulary and `activityStageIsActive`/`previewStreamIsActive`/`previewStreamTargetsSession`/`previewStreamMatches` are frozen; `UnifiedSessionStatus` is derived by `previewSessionStatus(session, streaming)` from the durable session plus the active-stream boolean. `Desktop.tsx` now calls these projection helpers instead of duplicating raw stream/stage checks.

---

## 3. Downstream interface-freeze candidate

This is a **candidate for review and Human acceptance**, not an accepted downstream API. T5/T6/T7 must not start implementation against it until acceptance.

### 3.1 TypeScript surface (exported)

From `apps/desktop/src/stateContract.ts` (also re-exported through `unifiedSession.ts` where legacy imports expect them):

- constants: `STATE_CONTRACT_ID`, `STATE_CONTRACT_VERSION`, `RUNTIME_EVENT_VERSION`, `RUNTIME_EVENT_CLASS`, `RUNTIME_TURN_STATUSES`, `TERMINAL_TURN_STATUSES`, `ACTIVITY_STAGES`, `TERMINAL_ACTIVITY_STAGES`, `SESSION_STATUSES`, `PREVIEW_TURN_STATES`, `PREVIEW_ATTENTION_TURN_STATES`, `PREVIEW_TERMINAL_TURN_STATES`, `PREVIEW_BUSINESS_RESULTS`, `PREVIEW_STREAM_KINDS`, and the three stream-kind sets;
- functions: `classifyRuntimeEvent`, `turnEventDisposition`, `activityStageIsActive`, `previewTurnState`, `previewTurnRequiresAttention`, `previewStreamPhase`, `previewStreamObservedStage`, `previewStreamDisablesCancel`, `previewStreamProgress`, `acceptPreviewStreamFrame`, `previewStreamIsActive`, `previewStreamMatches`, `previewStreamTargetsSession`, `previewSessionStatus`, `previewActivity`;
- types: `SessionStatus`, `ActivityStage`, `SessionActivity`, `PreviewActivityTiming`, `RuntimeEventClass`, `RuntimeTurnStatus`, `TurnEventDisposition`, `PreviewTurnState`, `PreviewBusinessResult`, `PreviewStreamProgress`, `PreviewStreamVerdict`;
- existing `runtime.ts` exports (`eventCursor`, `reduceRuntimeEvent`, `createCodexRequest`, `sortAndDedupeEvents`, `describeRuntimeEvent`) remain; `RecordedEvent.turnDisposition` is additive; `UnifiedSessionStatus` is a type alias of `SessionStatus`.

### 3.2 Rust surface

`apps/desktop/src-tauri/src/state_contract.rs` (compiled into the binary; marked `#![allow(dead_code)]` as a frozen vocabulary for tests/downstream):
`CONTRACT_ID`, `CONTRACT_VERSION`, `RUNTIME_EVENT_VERSION`, `CONTRACT_JSON`, `RuntimeEventClass::{ALL, as_str}`, `classify_runtime_event`, `RUNTIME_TURN_*` policy lists, `RuntimeTurnStatus::{ALL, as_str, is_terminal}`, `ActivityStage::{ALL, as_str, is_active}`, `CONNECTION_PHASES`, `SESSION_STATUSES`, `PreviewTurnState::{ALL, as_str, parse, locks_session}`, `PREVIEW_BUSINESS_RESULTS`, `PREVIEW_STREAM_*_KINDS`.
`events.rs` uses the version constant and debug-asserts classification; `native_preview` uses `PreviewTurnState` for lock/state semantics.

### 3.3 Obligations for T5 / T6 / T7

- **T5 (persistence/recovery)**: persisted turn states must remain in the closed vocabulary `pending|unknown|notSent|completed`; restart `pending → unknown`; invalid/unrecognized persisted state must be treated as attention/locked (never success/idle). T5 owns any persistence serialization/DDL validation; this WS-02 change adds no schema/DDL and no migration. `completed` records must retain their `outcome` evidence; malformed/incomplete data must be rejected or locked by T5. Reconciliation may only resolve matching request/session evidence.
- **T6 (product shell)**: consume `previewSessionsToUnified` / `previewSessionStatus` / `previewStreamTargetsSession` / `previewTurnRequiresAttention` and the frozen `ActivityStage`/`SessionStatus` vocabulary; do not infer running/completed from stream existence or raw arbitrary strings. No state-wiring changes should bypass the contract.
- **T7 (unified acceptance)**: repeat the shared-JSON cross-language parity tests, adversarial sequences, full ARM64 frontend/Rust suites and native Windows validation; Windows-native validation is still **PENDING** (only `aarch64-apple-darwin` installed here). Windows static cfg audit only; no native Windows claim.
- **Mac development vs cross-platform**: this candidate is validated on the controlled Mac development baseline; formal cross-platform stable adoption still requires native Windows validation and Human decision.

---

## 4. Verification evidence (independent rerun required)

Executed on the isolated worktree from code commit `85d73e9` with the adopted baseline toolchain (`rustc 1.100.1`, `cargo 1.100.1`, Node `v24.24.0`, npm `11.21.3`, macOS arm64):

| Check | Exit | Result |
| --- | --- | --- |
| `npm run typecheck` | 0 | pass |
| `npm test` | 0 | **262 passed / 0 failed / 0 skipped** (255 baseline + 7 new WS02 tests) |
| `npm run build` | 0 | pass, Vite 7.3.8, 1743 modules, built in 777 ms |
| `cargo check --offline --locked --tests` | 0 | pass |
| `cargo build --offline --locked --bin Libravion` | 0 | pass, Mach-O arm64 |
| `cargo build --release --offline --locked --bin Libravion` | 0 | pass, Mach-O arm64; release sha256 `c0a84ad45d4efc3b1c61651b2499836559c901f0046ab7d644a7f28f88562be0` |
| `cargo test --offline --locked` | 0 | **331 passed / 0 failed / 3 ignored** (325 baseline + 6 new Rust tests; 9.98 s) |

Pre-existing ignored tests (unchanged): `agent_adapter::dsh_acp::tests::actual_windows_install_probe_uses_read_only_asar`, `github_mcp::tests::live_github_mcp_list_issues_reads_bound_repository`, `github_mcp::tests::live_github_mcp_reads_repository_pull_requests_branches_and_commits`.

New targeted tests cover: 42-kind JSON↔Rust↔TS classification parity; stream-kind/state-vocabulary parity; first-terminal-wins vs late/conflicting/duplicate events; `turn.failed → turn.unknown` settlement; unknown → reconcile → blocked → retry → completed; new request blocked while prior unresolved; illegal reconciliation/duplicate start/request-rejected during running; cancel-ack vs stop proof separation; approval separation; preview sequence/duplicate/out-of-order/post-terminal/post-settlement/unknown-kind behavior; invalid persisted state attention/locked; stream target decoupling.

**Untouched/verification notes**: base branch `agy/macos-p0-baseline-recovery` remains `89a6306`; `origin/integration/stable-track-a` remains `95c5a41`; `origin/main` remains `264eb751`; MAC-001/Provider security work and real provider ledger untouched. No Provider was started/authenticated/queried; no credentials or ledger writes. The accepted P0 filesystem check/use residual limitation and the controlled-Mac-only scope are unchanged.

## 5. Limitations

1. Windows native compilation/tests are **not performed**; static cfg audit only. This candidate cannot be declared formal cross-platform baseline ready.
2. The historical Stable Transition Plan v0.2 full text remains unrecovered; v0.3-R is the Human-approved operational replacement only.
3. T5 durable persistence/DDL and T6 UI changes are deliberately excluded; `completed` without `outcome` / malformed persistence validation is a T5 obligation (invalid state string is already fail-closed in the reducer/Rust lock).
4. Independent review and Human acceptance remain mandatory; this report claims execution evidence only, not acceptance or integration.
