#!/bin/bash
set -euo pipefail
root=$(cd "$(dirname "$0")" && pwd)
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
lib=$(find "${CARGO_TARGET_DIR:-$root/../src-tauri/target}/release" -name 'libminisign_verify-*.rlib' -type f | head -n 1)
test -f "$lib"
rustc --edition 2021 "$root/verify-mac-update.rs" --extern "minisign_verify=$lib" -o "$temp/verify"
python3 - "$1.sig" "$temp/public" "$temp/signature" <<'PY'
import base64, os, sys
sig_path, pub_out, sig_out = sys.argv[1:4]
pub = os.environ["LIBRAVION_UPDATER_PUBKEY"].strip()
open(pub_out, "wb").write(base64.b64decode(pub, validate=True))
sig = open(sig_path, "r", encoding="utf-8").read().strip()
open(sig_out, "wb").write(base64.b64decode(sig, validate=True))
PY
"$temp/verify" "$1" "$temp/public" "$temp/signature" "$2"
