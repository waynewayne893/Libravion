#!/bin/bash
set -euo pipefail
root=$(cd "$(dirname "$0")" && pwd)
if [ "$#" -lt 2 ] || [ "$#" -gt 3 ]; then
  echo "Usage: verify-mac-update.sh <archive> <version> [expected_filename]" >&2
  exit 2
fi
archive="$1"
version="$2"
expected_filename="${3:-Libravion.app.tar.gz}"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
chmod 0700 "$temp"

lib=$(find "${CARGO_TARGET_DIR:-$root/../src-tauri/target}/release" -maxdepth 4 -name 'libminisign_verify-*.rlib' -type f 2>/dev/null | head -n 1 || true)
if [ -n "$lib" ] && [ -f "$lib" ]; then
  rustc --edition 2021 "$root/verify-mac-update.rs" --extern "minisign_verify=$lib" -o "$temp/verify"
  verifier="$temp/verify"
else
  cargo_args=(build --locked --release --manifest-path "$root/verify-mac-update/Cargo.toml" --target-dir "$temp/target")
  if [ "${CARGO_NET_OFFLINE:-false}" = "true" ]; then
    cargo_args+=(--offline)
  fi
  cargo "${cargo_args[@]}" >/dev/null
  verifier="$temp/target/release/verify-mac-update"
fi

python3 - "$archive.sig" "$temp/public" "$temp/signature" <<'PY'
import base64, os, sys
sig_path, pub_out, sig_out = sys.argv[1:4]
pub = os.environ.get("LIBRAVION_UPDATER_PUBKEY", "").strip()
if not pub:
    raise SystemExit("LIBRAVION_UPDATER_PUBKEY is empty")
open(pub_out, "wb").write(base64.b64decode(pub, validate=True))
sig = open(sig_path, "r", encoding="utf-8").read().strip()
if not sig:
    raise SystemExit("signature file is empty")
open(sig_out, "wb").write(base64.b64decode(sig, validate=True))
PY

"$verifier" "$archive" "$temp/public" "$temp/signature" "$version" "$expected_filename"
