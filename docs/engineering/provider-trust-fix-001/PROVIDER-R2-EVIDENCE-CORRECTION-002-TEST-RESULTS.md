# PROVIDER-R2-EVIDENCE-CORRECTION-002-TEST-RESULTS.md

- **Task**: `LIBRAVION-ENG-MAC-001` · `PROVIDER-R2-LIFECYCLE-001` · Bounded Provider Evidence Correction
- **Authorizations**: [Issue #32 comment 8070163775](https://github.com/waynewayne893/Libravion/issues/32#issuecomment-8070163775) · [Issue #31 comment 8070163155](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8070163155)
- **Branch**: `agy/macos-provider-r2-arch-correction-002`
- **Code Commit SHA**: `1a0c34db653c4c1a6231bd69dfb7f0a519358239` (`1 file changed, 199 insertions(+), 16 deletions(-)`: `arch_eval.rs` only)
- **Preserved Base**: `c8e25680b65ed0f30497d8f004ea2e1c73129f50` (Grok Build audit `258f799b54e2ba1d0cb2d54e6cad6f2e2a81c9d8`)
- **OS / Toolchain**: `macOS 27.3.1` (`arm64`), `Darwin 27.3.0`, `xnu-13432.61.2~6/RELEASE_ARM64_T8152`, `rustc 1.100.1 (20ddd0171 2026-11-25)`

## 1. Test, Mutation & Release Gate Summary

| Check | Result | Time |
| --- | --- | --- |
| Targeted `r2_arch_*` (pre-sandboxed runner) | **8 passed; 0 failed; 0 ignored** (`PRESANDBOXED_RUNNER_BRANCH_EXECUTED=true`) | 0.72 s |
| Targeted `r2_arch_verify_p3a_` (unsandboxed macOS 27.3.1 host) | **1 passed; 0 failed; 0 ignored** (`UNSANDBOXED_HOST_BRANCH_EXECUTED=true`; `C1=0, C2=0, C8=0, C3` blocked, `C4/C5/C7=71, C11=SBPL_SETSID_OK`) | 0.48 s |
| Existing `r2_c1_*` ZeroFork suite (unchanged) | **12 passed; 0 failed; 0 ignored** | 0.80 s |
| Mutation **M-A1** (disable `HostToolBroker` approval gate) | **FAILED (`exit 101`)** — `r2_arch_prototype_p2a_*` killed | 0.25 s |
| Mutation **M-A2** (return `complete_tree_proven: true` on non-VM tier) | **FAILED (`exit 101`)** — `r2_arch_honest_stop_verdict_*` killed | 0.00 s |
| Mutation **M-A3** (change restrictive nested `C7` assertion from `71` to `0`) | **FAILED (`exit 101`)** — `r2_arch_verify_p3a_*` killed | 0.02 s |
| Restored `r2_arch_*` after mutations | **8 passed; 0 failed; 0 ignored** | 0.52 s |
| Full default Rust regression (`cargo test --offline --locked -- --quiet`) | **488 passed; 0 failed; 3 ignored** (491 total) | 109.41 s |
| **G-1** default Release build (`--bin Libravion`) | **exit 0** — `Mach-O 64-bit executable arm64`, `11610320` B, SHA-256 **`20086afe5049eec6103e2e4b0de2c5f5921be857ed4a7f6e6758b91aca525196`** (bit-for-bit identical to `c8e25680` / Grok Build `258f799b`) | 38.05 s |
| **G-2** byte-level Release scan (34 tokens) | **`TOTAL_VIOLATIONS=0`** | — |
| **G-3** Release + `--cfg h1_handshake_probe` | **exit 101** (compile-error gate intact) | 32.95 s |
| **G-4** Debug + `--cfg h1_handshake_probe` (build only, never executed) | **exit 0** — `7958264` B, SHA-256 `4e8925cf7db788e25281831e1fed21f90116d5cd5bbb521bc8ecd02517e04ae5` | 24.59 s |
| Real `codex 0.179.0` engineering / tool-replacement runtime | **`"not measured"`** (`AUTH-B3` rejected; `AUTH-B4` `HOLD` / not authorized) | — |

## 2. Controlled Seatbelt Probe Matrix (3/3 Repeats Each)

Full 11-case controlled matrix (`C1..C11`) comparing unsandboxed macOS 27.3.1 host vs pre-sandboxed runner is archived verbatim in `PROVIDER-R2-EVIDENCE-CORRECTION-002.md` §1.3 and `evidence/r2-evidence-correction-002-gates.txt`.

Key resolved facts:
- `C1` (single `(allow default)` `/usr/bin/true`): `0` unsandboxed / `71` pre-sandboxed.
- `C2` (`(allow default)` inside `(allow default)`): **`0` unsandboxed** (confirms Grok Build `258f799b`) / `71` pre-sandboxed.
- `C3` (single `deny file-write*`): `1` unsandboxed, denied file absent (single-layer enforcement works).
- `C4`, `C5`, `C6`, `C7`, `C9` (any restrictive outer or inner policy): **`71`** (`sandbox-exec: sandbox_apply: Operation not permitted`) across **both** environments (3/3 repeats).
- `C8` (standalone restrictive `(deny default)`): `0` unsandboxed (proves `C7=71` is strictly nesting denial).
- `C10`, `C11` (single restrictive / Codex-like SBPL with `process-exec` + `process-fork`): `0` unsandboxed; `fork()` + `setsid()` succeeds (`SBPL_SETSID_OK`).
