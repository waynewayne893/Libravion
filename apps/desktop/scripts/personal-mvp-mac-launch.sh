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
DATA_ROOT="${LIBRAVION_DATA_ROOT-/private/tmp/libravion-personal-mvp-$UID}"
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
      echo "Usage: $0 [--offline | --b1-chat] [--data-root=/private/tmp/libravion-personal-mvp-NAME]"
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

# Only reuse a private root created by this launcher. Never adopt or chmod
# an existing directory, even if its name and permissions look plausible.
VALIDATED_ROOT="$(python3 -I - "$DATA_ROOT" "${HOME:-}" <<'PY'
import os, pathlib, re, stat, sys

raw, home = sys.argv[1:]
if not re.fullmatch(r"/private/tmp/libravion-personal-mvp-[a-zA-Z0-9_-]+", raw):
    sys.exit("ERROR: expected /private/tmp/libravion-personal-mvp-NAME.")
root = pathlib.Path(raw)
if root.is_symlink() or root.resolve() != root:
    sys.exit("ERROR: data root must be canonical and not a symlink.")

# A formal path can itself be a symlink into /private/tmp.
forbidden = ["/Library/Application Support/Libravion", "/Applications/ChatGPT.app"]
if home:
    forbidden.extend(os.path.join(home, p) for p in (
        "Library/Application Support/com.libravion.desktop",
        "Library/Application Support/Libravion", ".codex", "Desktop/ChatGPT.app",
    ))
for path in forbidden:
    target = pathlib.Path(path).resolve()
    if root == target or root in target.parents or target in root.parents:
        sys.exit("ERROR: data root overlaps a formal path.")

os.umask(0o077)
try:
    root.mkdir(mode=0o700)
    created = True
except FileExistsError:
    created = False

info = root.lstat()
if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid()
        or stat.S_IMODE(info.st_mode) != 0o700):
    sys.exit("ERROR: data root must be an owned 0700 directory.")

marker = root / ".libravion-personal-mvp"
identity = f"v1 {info.st_uid} {info.st_dev} {info.st_ino}\n".encode()
if created:
    with marker.open("xb") as f:
        f.write(identity)
else:
    try:
        meta = marker.lstat()
        if (not stat.S_ISREG(meta.st_mode) or meta.st_uid != info.st_uid
                or meta.st_nlink != 1 or stat.S_IMODE(meta.st_mode) != 0o600
                or meta.st_size != len(identity) or marker.read_bytes() != identity):
            sys.exit("ERROR: invalid Personal MVP directory marker.")
    except FileNotFoundError:
        sys.exit("ERROR: refusing to adopt an existing directory.")
    for name in ("workspace-v1", "webview2-data", "providers", "providers/codex"):
        if (root / name).is_symlink():
            sys.exit("ERROR: symlink in Personal MVP data directory.")
print(root)
PY
)"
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
