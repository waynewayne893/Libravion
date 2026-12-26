#!/bin/bash
# Personal MVP launcher for macOS ARM64.
# Default mode is strictly offline (LIBRAVION_GUI_NO_PROVIDER=1).
# AUTH-B3 REJECTED | AUTH-B4-T1A HOLD (B2 engineering and PTY stay closed on macOS).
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

MODE="offline"
DATA_ROOT="${LIBRAVION_DATA_ROOT:-/private/tmp/libravion-personal-mvp-data}"
for arg in "$@"; do
  case "$arg" in
    --offline)
      MODE="offline"
      ;;
    --b1-chat)
      MODE="b1-chat"
      ;;
    --data-root=*)
      DATA_ROOT="${arg#--data-root=}"
      ;;
    -h|--help)
      echo "Usage: $0 [--offline | --b1-chat] [--data-root=/private/tmp/...]"
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $arg" >&2
      exit 1
      ;;
  esac
done

# Never erase an active LIBRAVION_GUI_NO_PROVIDER=1 veto.
if [[ "$MODE" == "b1-chat" && "${LIBRAVION_GUI_NO_PROVIDER:-}" == "1" ]]; then
  echo "ERROR: LIBRAVION_GUI_NO_PROVIDER=1 veto is active; refusing --b1-chat." >&2
  exit 1
fi

# Reject empty, relative, parent-traversal, symlinked, or formal/Desktop-overlapping data roots.
VALIDATED_ROOT="$(python3 - "$DATA_ROOT" "${HOME:-}" <<'PY'
import os, pathlib, sys

raw = sys.argv[1]
home = sys.argv[2]
if not raw or not raw.startswith("/"):
    sys.exit("ERROR: --data-root must be a non-empty absolute path.")
parts = pathlib.PurePosixPath(raw).parts
if ".." in parts:
    sys.exit("ERROR: --data-root must not contain '..' segments.")

norm = pathlib.Path(os.path.normpath(raw))
forbidden = [
    "/Library/Application Support/Libravion",
    "/Applications/ChatGPT.app",
]
if home:
    forbidden.extend([
        os.path.join(home, "Library/Application Support/com.libravion.desktop"),
        os.path.join(home, "Library/Application Support/Libravion"),
        os.path.join(home, ".codex"),
        os.path.join(home, "Desktop/ChatGPT.app"),
    ])

def overlaps(a: pathlib.Path, b: pathlib.Path) -> bool:
    return a == b or a.is_relative_to(b) or b.is_relative_to(a)

for f in forbidden:
    fp = pathlib.Path(os.path.normpath(f))
    if overlaps(norm, fp):
        sys.exit(f"ERROR: --data-root overlaps forbidden/formal path: {fp}")

cur = pathlib.Path("/")
for part in parts[1:]:
    cur = cur / part
    if cur.is_symlink():
        sys.exit(f"ERROR: --data-root path contains symlink: {cur}")

for f in forbidden:
    fp = pathlib.Path(os.path.normpath(f))
    try:
        if fp.exists():
            f_real = fp.resolve()
            if overlaps(norm, f_real):
                sys.exit(f"ERROR: --data-root overlaps resolved forbidden/formal path: {f_real}")
    except OSError:
        continue

print(str(norm))
PY
)"

mkdir -m 700 -p "$VALIDATED_ROOT"
chmod 700 "$VALIDATED_ROOT"
REAL_ROOT="$(python3 -c 'import os, sys; print(os.path.realpath(sys.argv[1]))' "$VALIDATED_ROOT")"
if [[ "$REAL_ROOT" != "$VALIDATED_ROOT" ]]; then
  echo "ERROR: --data-root canonical path mismatch: $VALIDATED_ROOT != $REAL_ROOT" >&2
  exit 1
fi
export LIBRAVION_DATA_ROOT="$VALIDATED_ROOT"

if [[ "$MODE" == "offline" ]]; then
  unset LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1
  export LIBRAVION_GUI_NO_PROVIDER=1
else
  # Explicitly opt in to B1 strict Chat-Only ONLY. Never touch LIBRAVION_GUI_NO_PROVIDER.
  export LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1=1
fi

echo "=== Libravion Personal MVP (macOS ARM64) ==="
echo "Mode:       $MODE"
echo "Data root:  $LIBRAVION_DATA_ROOT (isolated, validated 0700)"
echo "Binary:     $BIN"
echo "Package:    /Library/Application Support/Libravion/providers/codex/0.179.0 (pinned SHA-256 + codesign)"
echo "Security:   Gatekeeper unchanged | AUTH-B3 REJECTED | AUTH-B4-T1A HOLD (B2/PTY closed)"
exec "$BIN"
