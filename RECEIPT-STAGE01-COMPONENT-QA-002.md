# LIBRAVION-STAGE01-COMPONENT-QA-002 — Independent Component Acceptance (Grok Build)

- Role: independent engineering acceptance only. Not MiniMax/DSH self-review, Codex high-level review, or Human acceptance.
- Claim: [#36 8088110678](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8088110678) · [#31 8088124889](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8088124889)
- Common baseline: `c191bea44265433313ee2bbe2c133a92e620b4c1`
- AUTH-B4-T1A remains **HOLD**. No candidate production edits, no real Provider/model/credential operations, no merge, no release.
- Frozen Mac Foundation and Provider D1–D3 were not re-audited.

## Verdicts

| Candidate | Independent component verdict | Product wiring |
| --- | --- | --- |
| A. MiniMax `WP-S01-UI-01` `minimax/stage01-ui-001` @ `372cdd827f0d7226c7de4f720efe2772d1008e61` | **PASS** | **Not passed.** The four new modules are unwired; no existing shell import; `dist` does not contain them. |
| B. DSH `WP-S01-MAC-01` `dsh/stage01-mac-001` @ `616940e1720afee83c69b8695736b200eac5425a` | **CONDITIONAL_PASS** | Chat folder binding path is implemented. Live engineering admission remains closed. Interactive `NSOpenPanel` and Windows native execution were not measured. |

These verdicts do not authorize AUTH-B4-T1A, live admission, merge, or release.

## A. WP-S01-UI-01

Delivery receipt: [#36 8087708954](https://github.com/waynewayne893/Libravion/issues/36#issuecomment-8087708954)

### Diff / ownership

- Parent is the frozen baseline. One commit, four added files, zero existing-file edits:
  - `apps/desktop/src/tier1aDisclosureModel.ts`
  - `apps/desktop/src/Tier1aDisclosureModal.tsx`
  - `apps/desktop/src/Tier1aStatusBanner.tsx`
  - `apps/desktop/test/tier1a-disclosure.test.mjs`
- Matches `WP-S01-UI-01` ownership. No Rust, CSS, or existing UI file changed.

### Independent findings

- Host snapshot contract: 11 serde camelCase fields and types match `Tier1aHostSnapshot` on read-only contract branch `46cf43bee3d418df694906b584c1bdb1ccdd60b9`.
- Disclosure: SG-01..SG-10, RR-A1..RR-A6, TD-01..TD-06 are all present. Copy states non-containment and does not claim isolation, containment, or a confirmed process tree. SG-10 records AUTH-B4-T1A HOLD.
- Unknown handling: missing snapshot, unknown admission, and unknown lease render “无法确认” rather than a guessed live state.
- Stop semantics: `TIER1A_KNOWN_RESIDUAL_DETECTED`, `TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN`, `QUARANTINED`, and verified-reboot guidance stay honest. Admission remains `DisabledPendingAuthB4`.
- Component interaction: accept stays disabled until the acknowledgement box is checked; missing snapshot blocks accept; current accepted version does not re-prompt.
- Acceptance payload emitted by the UI is `{ disclosureVersion, acceptedBy, acceptedAt }`. Host `record_disclosure(pin_sha256, accepted_by, summary_sha256)` is a separate integration mapping.

### Tests run

| Check | Result |
| --- | --- |
| `npm run typecheck` | exit 0 |
| `node --test test/tier1a-disclosure.test.mjs` | 18/18 pass |
| `npm test` | 296/296 pass |
| `npm run build` | exit 0, 1744 modules |
| Independent model probe | snapshot types, 22 IDs, unknown/stop wording passed |

The focused tests check IDs, non-empty copy, forbidden-claim absence, and interaction. They do not lock each disclosure sentence to the approved design document. Independent reading found the 22 items semantically aligned and free of containment claims.

### Blocking defects

None for independent component acceptance.

### Integration prerequisites (`WP-S01-INT-01`)

1. Wire modal/banner into the shell and supply a real `Tier1aHostSnapshot`.
2. Map the UI acceptance payload onto `record_disclosure`, attaching host `pin_sha256` and `summary_sha256`. The snapshot DTO does not currently carry those hashes.
3. Keep `record_disclosure` behind the existing host gate until separately authorized. Do not flip `DisabledPendingAuthB4`.
4. After wiring, `dist` will no longer match the unwired baseline; that difference is expected.

### Unmeasured

- Real host snapshot rendering
- Native WKWebView / Tauri window presentation
- Windows presentation, light theme, narrow width, keyboard/screen-reader use
- Bound `boundProjectId` / `boundVolumeUuid` / `boundInode` display (`latestVerdict` and bound identity are in the contract but not rendered)
- Product wiring

## B. WP-S01-MAC-01

Delivery receipt: [#31 8087606396](https://github.com/waynewayne893/Libravion/issues/31#issuecomment-8087606396)

### Diff / ownership

- Parent is the frozen baseline. One commit, four owned files, +447/−6:
  - `project_folder.rs`, `main.rs` (macOS `pick_project_folder` branch), `store.rs` (`bind_project_folder` identity), `engineering/mod.rs` (macOS `verify_directory`)
- `Cargo.toml` / `Cargo.lock`, `harness.rs`, frontend, and Stage 02 files unchanged.
- Windows `pick_project_folder` block remains present. `admit()` still requires Windows + Medium integrity. `admit_live` still admits only ChatOnly.

### Independent findings

- macOS picker uses AppKit `NSOpenPanel` through ObjC runtime calls: directories only, single selection, cancel `response == 0` → `Ok(None)`, other non-OK responses error.
- `pick_project_folder` dispatches the panel with `WebviewWindow::run_on_main_thread`, then waits on a blocking recv. Single-picker `AtomicBool` lease is released on drop. Cancel returns before `bind_project_folder`.
- Directory identity: reject symlink leaf via `symlink_metadata`; open with `O_NOFOLLOW | O_DIRECTORY | O_CLOEXEC`; capture `fgetattrlist(ATTR_VOL_UUID)` and `fstat` inode from the same fd; fail closed on missing/all-zero UUID.
- Independent `fgetattrlist` probe UUID `DF7FCB24-DB7D-46FF-B377-01CB8A5484A7` matches `diskutil` Data volume UUID. `O_NOFOLLOW|O_DIRECTORY` rejects a symlink leaf and a regular file (`errno=20`). Directory replacement changes inode.
- Persistence: `bind_project_folder` stores UUID + decimal inode in existing `volume_id` / `directory_id`. Reopen + `verify_directory` passed. NULL identity, symlink substitution, rename, and replacement are rejected by the candidate tests.
- Production pick path canonicalizes through `validated_folder` before bind, so a selected symlink is stored as the resolved directory. Later replacement of the bound path with a symlink is rejected.
- Descriptor lifetime: the capture fd is closed when `darwin_directory_identity` returns. Verify reopens and recaptures. The fd is not held across bind.
- TOCTOU residual: replacement between picker return and bind can still occur; later `verify_directory` fails closed if UUID/inode/path no longer match. Chat bind may persist NULL identity if capture fails; such a row is not eligible for verify.
- Windows: identity capture still uses volume serial + file index, now converted to strings before the shared SQL bind. Native Windows build/test was not run (`x86_64-pc-windows-msvc` is not installed).

### Tests run

| Check | Result |
| --- | --- |
| `cargo test --locked --offline project_folder` | 10 passed / 0 failed |
| `cargo test --locked --offline engineering` | 8 passed / 0 failed; `admit()` still errors |
| `cargo test --locked --offline` | 354 passed / 0 failed / 3 ignored |
| Independent Darwin identity probe | UUID/symlink/replace/file checks passed |
| `git diff --check` | clean |

### Blocking defects

None found in the measured identity, persistence, symlink/replacement, admission-closed, and ownership checks.

### Conditions for CONDITIONAL_PASS

1. Before product-wiring acceptance, exercise the real macOS `NSOpenPanel` path: open, cancel leaves the previous binding unchanged, and the call occurs on the main thread.
2. `WP-S01-INT-01` / Windows qualification must re-run the Windows native suite on the merged candidate. This review is a static Windows compatibility check only.
3. Keep engineering admission closed. Widening `reserve()` to call macOS `verify_directory` is not live Mac engineering admission.

### Integration prerequisites

- `main.rs` and `store.rs` overlap other Stage 01 tracks; integrate with conflict-aware review.
- Folder picker enables chat-folder binding UI only. It does not open AUTH-B4-T1A or Official helpers.

### Unmeasured

- Interactive `NSOpenPanel` open / cancel / screenshot
- Dynamic confirmation that the panel ran on the AppKit main thread
- Windows native build and tests
- Cross-volume bind/verify
- Holding a directory descriptor across the bind window

## Evidence

Fixed evidence directory: `evidence/stage01-component-qa-002/` on `qa/grok-build-s01-independent-qa`.

No candidate production code was modified. AUTH-B4-T1A remains HOLD.
