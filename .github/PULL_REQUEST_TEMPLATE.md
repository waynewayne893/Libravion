## Summary

<!-- What does this PR change and why? Link related Issue(s). -->

- Related Issue: #

## Scope & Safety Checklist

- [ ] Changes stay within the stated issue scope (no unrelated refactors or unapproved gate relaxations).
- [ ] Production safety boundaries remain intact (`Profile::ChatOnly`, `REVIEWED_HUMAN_PTY`, updater verification, `UNKNOWN` interlocks), unless explicitly authorized in the linked issue.
- [ ] No secrets, API keys, personal databases, private local paths, or proprietary third-party binaries are included.
- [ ] Documentation reflects real verified behavior (no unreleased features described as shipped, and no premature license claims).

## Dependencies & Licensing

- [ ] No new dependencies added, **OR** I have updated `THIRD_PARTY_NOTICES.md`, `licenses/`, and `docs/open-source/sbom.cdx.json` and passed `oss-compliance-check.py`.

## Verification Evidence

<!-- Paste exact commands run and pass/fail counts. -->

- `npm run typecheck && npm run build && npm test`:
- `cargo test --locked --bin Libravion -- --test-threads=1`:
- Additional checks (if applicable):
