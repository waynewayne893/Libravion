# Codex conversation file context implementation plan

> Implementation is opt-in through the existing Composer and must preserve the ChatOnly host admission.

- [ ] Test small UTF-8 file selection, invalid-size/type rejection, editable preview, and explicit insertion into a named Codex draft only.
- [ ] Test project-relative path references without filesystem reads, absolute path disclosure, traversal, new host IPC, or implicit uploads.
- [ ] Expose controls in established Codex sessions using the existing scoped draft callback. Remount controls on session/project changes. Keep the normal Send action independent and preserve every existing send guard.
- [ ] Verify TypeScript, Windows frontend build, component regressions and no-provider behavior. Do not equate text import with native binary attachments or project path text with file-access authorization.
