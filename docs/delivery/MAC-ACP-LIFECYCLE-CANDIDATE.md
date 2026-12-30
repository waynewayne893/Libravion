# Mac ACP lifecycle candidate (increment after Build 416)

Input: Build 416 `0b2151c3467d639d54b24a4490958ddf7540da5d`, tree `03b1c8b9cf437b09785982e024e6093d1b26e6c8`. Issue #49. Independent branch only; no change to Kody, MiniMax, #58, #59 or the installed application.

## Implemented

The Gemini proposal was not cherry-picked: post-spawn permission checks, synthetic identity, and same-UID/PGID signaling after the root disappeared cannot meet the existing lifecycle contract. Its original local patch remains preserved.

- Existing ACP stdio frame transport accepts pipes from an already owned, pre-exec-pinned Darwin session. Windows/legacy `Child` attachment retains the original ownership and identical framing logic.
- Mac observed ACP adapter composes `ObserveOnlySession` and that same transport, closes input and abandons the receiver queue before explicitly observing closure, uses the existing bounded interactive path. It never reconstructs a PID/pgrp owner or calls the old Windows Job kill path. Repeated close returns the same receipt; requests after close fail before submission. Incomplete pipe draining is not misrepresented.
- Stop evidence is root-exit confirmation, enumerated group observation and the existing honest verdict. It **cannot satisfy legacy complete-tree release**, including the clean root+empty-group case: a helper may have left the group. No permission, session reuse, update release or restart is inferred from it.

## Validation

Three added macOS tests: real native `/bin/cat` child and piped JSON frame round-trip with stable identity, post-close no submission and idempotent evidence; finite local shell helper outliving the root (real group residual, no raw PID kill); all possible verdict/root/group combinations must refuse legacy release. These are OS-native synthetic protocol fixtures, not vendor authentication or real model requests. Mac execution environment disconnected during work; native CI pending. Full unchanged frontend and Windows baseline evidence exists for 416 only; this tree still requires native regression.

## Remaining product gate

This is the reusable native macOS pipe/ownership **component**, not yet a production Provider connection. It is private, has no IPC command, no launcher path, and is not invoked by the registered production Preview host. The current `MAC_PREVIEW_CLOSED` checks, existing B1 Codex path, AUTH-B3 REJECTED, AUTH-B4-T1A HOLD, and Windows semantics remain unchanged. Do not release the AGY durable marker or reconnect from the weaker observation. Next step must connect the component to a separately reviewed Provider-specific executable/identity/account/billing authorization and durable lifecycle policy; do not remove the existing gate based on these tests. No actual vendor launched, no credentials, no model calls, no installation or new public release. No new DMG requested for this internal component increment.
