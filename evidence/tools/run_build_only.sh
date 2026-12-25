#!/bin/bash
# Release build only (no tests), for reproducibility comparisons across
# checkout locations and environments. Run through tools/isoenv.sh, or with an
# explicitly constructed environment, from the caller.
#
# Usage: run_build_only.sh <repo> <logs-dir> <label>
set -u
REPO="$1"
LOGS="$2"
LABEL="${3:-B}"
MANIFEST="apps/desktop/src-tauri/Cargo.toml"
mkdir -p "$LOGS"
STEPS="$LOGS/steps.txt"
: > "$STEPS"
now() { perl -MTime::HiRes=time -e 'printf "%.3f", time'; }
step() {
  local name="$1"; shift
  local log="$LOGS/$name.log" t0 rc t1
  t0="$(now)"
  ( "$@" ) >"$log" 2>&1
  rc=$?
  t1="$(now)"
  printf '%s\t%s\t%s\n' "$name" "$rc" "$(perl -e "printf '%.2f', $t1 - $t0")" >> "$STEPS"
  echo "[$LABEL] $name rc=$rc"
  return 0
}
cd "$REPO" || exit 2
{
  echo "label=$LABEL"
  echo "date_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "head: $(git rev-parse HEAD)"
  echo "rustc: $(rustc -V)"; echo "cargo: $(cargo -V)"; echo "node: $(node -v)"; echo "npm: $(npm -v)"
  echo "which cc: $(command -v cc)"; echo "which strip: $(command -v strip || echo '<none on PATH>')"
  echo "which xcrun: $(command -v xcrun || echo '<none on PATH>')"
  echo "status_before (empty means clean):"; git status --porcelain
  echo "environment:"; env | LC_ALL=C sort
} > "$LOGS/00-environment.txt" 2>&1
step 01-npm-ci npm ci --offline --no-audit --no-fund
step 04-npm-build npm run build
( cd apps/desktop && find dist -type f | LC_ALL=C sort | while read -r f; do
    printf '%s  %s  %s\n' "$(shasum -a 256 "$f" | cut -d' ' -f1)" "$(stat -f %z "$f")" "$f"; done ) \
  > "$LOGS/04b-dist-sha256.txt" 2>&1
step 08-release-build cargo build --manifest-path "$MANIFEST" --release --offline --locked --bin Libravion
BIN="apps/desktop/src-tauri/target/release/Libravion"
{
  file "$BIN"
  stat -f 'bytes=%z mode=%Sp' "$BIN"
  shasum -a 256 "$BIN"
  echo "nm_symbol_count=$(nm "$BIN" 2>/dev/null | wc -l | tr -d ' ')"
  codesign -dv "$BIN" 2>&1 | grep -E 'CodeDirectory|Signature|flags' || true
  otool -l "$BIN" | awk '/segname/{seg=$2} /filesize/{print seg, $2}' | sort -u | awk '{a[$1]=$2} END{for(s in a) print "segment", s, a[s]}' | sort
} > "$LOGS/08b-release-info.txt" 2>&1
git status --porcelain > "$LOGS/12-git-status-after.txt" 2>&1
echo "[$LABEL] done"
