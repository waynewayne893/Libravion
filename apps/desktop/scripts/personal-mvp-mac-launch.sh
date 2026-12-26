#!/bin/bash
# Personal MVP launcher for macOS ARM64 (keeps Gatekeeper enabled, AUTH-B3 REJECTED).
set -euo pipefail

if [[ "$(uname -s)/$(uname -m)" != "Darwin/arm64" ]]; then
  echo "ERROR: Apple Silicon (Darwin/arm64) required." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
BIN="$REPO_ROOT/apps/desktop/src-tauri/target/debug/Libravion"

if [[ ! -x "$BIN" ]]; then
  echo "ERROR: Binary not found or not executable: $BIN" >&2
  echo "Build with: cd \"$REPO_ROOT/apps/desktop/src-tauri\" && cargo build --locked --offline --bin Libravion" >&2
  exit 1
fi

MODE="live"
DATA_ROOT="${LIBRAVION_DATA_ROOT:-/private/tmp/libravion-personal-mvp-data}"
for arg in "$@"; do
  case "$arg" in
    --offline)
      MODE="offline"
      ;;
    --data-root=*)
      DATA_ROOT="${arg#--data-root=}"
      ;;
    -h|--help)
      echo "Usage: $0 [--offline] [--data-root=/private/tmp/...]"
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $arg" >&2
      exit 1
      ;;
  esac
done

mkdir -m 700 -p "$DATA_ROOT"
# Canonicalize via Python realpath to avoid symlinked components (e.g. /var -> /private/var)
# rejected by dsh_live_unsupported::require_absent.
DATA_ROOT="$(python3 -c 'import os, sys; print(os.path.realpath(sys.argv[1]))' "$DATA_ROOT")"
export LIBRAVION_DATA_ROOT="$DATA_ROOT"

if [[ "$MODE" == "offline" ]]; then
  unset LIBRAVION_PERSONAL_MVP_MAC_CODEX LIBRAVION_PERSONAL_MVP_MAC_TIER1A
  export LIBRAVION_GUI_NO_PROVIDER=1
else
  unset LIBRAVION_GUI_NO_PROVIDER
  export LIBRAVION_PERSONAL_MVP_MAC_CODEX=1
  export LIBRAVION_PERSONAL_MVP_MAC_TIER1A=1
fi

echo "=== Libravion Personal MVP (macOS ARM64) ==="
echo "Mode:       $MODE"
echo "Data root:  $LIBRAVION_DATA_ROOT (isolated; formal user data untouched)"
echo "Binary:     $BIN"
echo "Codex CLI:  ${LIBRAVION_CODEX_EXE:-/Library/Application Support/Libravion/providers/codex/0.179.0/bin/codex}"
echo "Security:   Gatekeeper unchanged | AUTH-B3 REJECTED | approval_policy=untrusted"
exec "$BIN"
