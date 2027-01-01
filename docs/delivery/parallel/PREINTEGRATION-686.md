# 0.3.0 · Four-track pre-integration rehearsal

This branch is an isolated review candidate, not a signed build, release, or replacement for Build 686. No live accounts, model calls, user data, system settings, private keys or other branches were accessed or modified.

## Fixed source heads

- Frozen Build 686 / PR #90: `175eaa65962408956ac41db9e66d91c719ac8e9a`
- A / PR #93: `dd05ff4254aaa8ffcb399247ae2dfc479ba6ae61` (handoff only)
- B / PR #91: `08eee803b7e1efd6b63b28ab4d2d549b5fec9ee4`
- C / PR #95: `fa324219a3d3fac8bcdc79aa9b762b4e1e6e8856` (already includes B)
- D / PR #92: `d2a4ce49015d190d45448ed4a59cac78e8eda827`
- P1 / PR #94: `bdeb4406759ca678257cbe13e1aa1ecc02c24e2a` (already included in P2)
- P2 / PR #96: `c284e4a36b978a9c2d117404fba74f43fbcfd808`

## Merge procedure and evidence

Compared complete recursive Git trees; checked source snapshots for all nine multiply modified files against their Git blob hashes. Ran local git merge-file with Build 686 as the common ancestor, C → D → P2. Eight files merged without textual conflict. Two conflict regions in native_preview/mod.rs (snapshot construction) were resolved by preserving moved history/session subtrees and applying dsh_catalog::project(result, false) at the final return. This retains exact Flash projection for full, recent and known-tag reads. Extended the existing synthetic DSH test with recent/known-tag regression assertions; no real provider was called. All shared merged blobs independently matched the local git hash-object output on upload.

The preflight-only CI branch guard extends the existing native onboarding job, maintaining read-only permissions, ignored live probes and the pinned toolchain. A cloud receipt regression is added for this branch only. No publishing or signing steps.

## Acceptance remains open

- This is a source merge rehearsal. Direct git clone was blocked by TLS trust in this cloud environment; no full local build, Rust compilation or UI runtime verification has been performed here.
- Run joint macOS + Windows CI and independently review cross-file behavior, including selection, dispatch receipts, access controls and history paging.
- B/C must finish the pending real Energy/budget/publication/follow-up projections and reason propagation; no fabricated values.
- D must resolve update interlock behavior under real zero-task/exit conditions without suppressing genuine in-flight or unknown requests. Five-provider login/send/resume remains unverified.
- Re-run performance thresholds on the joint build; P2 idle CPU remains above its short-window threshold.
- Human-authorized Mac Personal installation/update and Windows clean-user WebView2 acceptance remain separate. Do not merge main or existing development branches, sign, publish, or overwrite installed Build 686 from this rehearsal. Recheck heads before final integration.
