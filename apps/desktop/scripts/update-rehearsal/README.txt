Libravion Auto Update Rehearsal (Preview only, NOT for everyday use)

Separate executable: LibravionAutoRehearsal.exe. Separate test product and data.
No real Provider can initialize. This artifact does not modify the default trust store.
mock-https-key.pem is a disposable loopback SERVER key only. It is not an
update signing key, and must never be reused. The signing key and the CA
private key are not in this artifact. The certificate expires after five days.

Extract all files into one folder. From that folder start:
  node serve-rehearsal.mjs
Keep it open and install only feeds/v0.2.0-preview.1/Libravion_0.2.0-preview.1_x64-setup.exe.
Open Libravion Auto Update Rehearsal and create a sample project and draft. Use Settings >
General only if startup does not show a prompt. On first launch do NOT check manually. Wait for the startup update notice, choose Update and Restart, then verify 0.2.0-preview.2,
one installed test entry, and retained sample data after restart. Do not
install preview.2 manually; the upgrade path is what this exercise tests.
The NSIS executables carry a Tauri test update signature, not Authenticode.
