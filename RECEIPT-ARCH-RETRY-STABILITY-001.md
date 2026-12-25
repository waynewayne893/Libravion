# Issue #32 flock Retry / Test Stability Remediation — Independent Review Receipt (Grok Build)

- Role: independent audit and reproduction only
- Authorization: [#32 8071195095](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8071195095), [#31 8071195596](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8071195596)
- Claim: [#32 8071522114](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8071522114), [#31 8071523022](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8071523022)
- MiniMax receipt: [#32 8071435791](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8071435791)
- Fixed candidate: `250f48053b3cc192161fd45c15973f20ac9f76e8`
- Base HEAD: `50a62f0b683dc89b4bd689c1b8ac1f65e7778015`
- Prior independent evidence: `af87079409452a4e4d2bfb0141dd52e79bb9ec28`
- AUTH-B3: rejected. AUTH-B4: HOLD / not authorized / not executed.

## Verdict

**PASS** for this bounded flock retry / test-stability remediation.

The previous HOLD cause is independently closed: ledger-lock contention is now classified by type, real `Ledger::open` contention enters the bounded retry, unrelated errors fail immediately, budget exhaustion fails honestly, 20/20 parallel `r2_arch_*` rounds passed, and two full default regressions passed. AUTH-B4 remains HOLD. This PASS is not Stage 01 admission, Codex high-level review, or Human acceptance.

## Independent results

| Check | Result |
| --- | --- |
| Code boundary | PASS. `50a62f0b..250f4805` changes only `arch_eval.rs` plus two evidence docs. Frozen containment/mod/decision/home/ledger/lifecycle/policy/recovery/trust files unchanged. |
| Structured classification | PASS. `is_lock_contention` downcasts `TryLockError::WouldBlock` and `io::ErrorKind::WouldBlock` along `source()`. Independent real-flock probe: Display `lock acquisition failed because the operation would block`, Debug `"WouldBlock"`, downcast succeeds. |
| Real contention trigger | PASS. Disposable probe held a real disposable ledger lock. Immediate `Ledger::open` failed with that Display string and classified as contention. After release, `retry_would_block` succeeded and the retry counter increased by 5. |
| Unrelated error | PASS. Candidate test `retry_would_block_fails_immediately_on_an_unrelated_error`: 1 attempt, retry counter unchanged. |
| Budget exhaustion | PASS. Synthetic exhaustion test failed after exactly 200 attempts. Real held-lock probe also exhausted at 200 and returned `账本锁持续被占用`. |
| Bounded / not serialized | PASS. Budget is 200 × 10 ms. No global lock or ignored-failure path was added. Parallel `r2_arch_*` still ran concurrently. |
| 20 parallel `r2_arch_*` rounds | **20 passed / 0 failed**. Prior independent baseline on `50a62f0b` was 13/20 with `WouldBlock`. |
| Full default regression | Run 1: **491 passed / 0 failed / 3 ignored**. Run 2: **491 passed / 0 failed / 3 ignored**. |
| Seatbelt dual-environment assertions | PASS. P3-A test body is byte-identical to `50a62f0b`. Unsandboxed serial `r2_arch_*` 8/8 with `UNSANDBOXED_HOST_BRANCH_EXECUTED=true`. Pre-sandboxed P3-A 1/1 with `PRESANDBOXED_RUNNER_BRANCH_EXECUTED=true`. |
| `r2_c1_*` | **12/12** |
| Mutations M-A1 / M-A2 / M-A3 | all killed, exit 101 |
| Release G-1/G-2/G-3 | SHA-256 `20086afe5049eec6103e2e4b0de2c5f5921be857ed4a7f6e6758b91aca525196` exact match; 11610320 B; 34-token scan 0; retry-helper tokens absent; G-3 exit 101 |
| Official gate | `Profile::Official::helpers_cleared()` remains `false` |

## Remaining blockers

- AUTH-B4 remains HOLD / not authorized. Real `codex 0.179.0` engineering runtime remains `"not measured"`.
- Personal MVP Provider admission remains a Stage 01 blocker.
- Tier 1A residual process/auth/network/shared-home risks remain open.
- Tier 1B tool-replacement and approval enforcement remain unproven.
- Candidate docs `PROVIDER-R2-ARCH-RETRY-STABILITY.md` and `PROVIDER-R2-ARCH-RETRY-STABILITY-EVIDENCE.json` are not yet listed in `SHA256SUMS-PUBLIC.txt`. This is a documentation-archive residual, not a reopening of the flock defect.

No production edits, real Provider experiment, gate relaxation, formal merge, or Stage 02.
