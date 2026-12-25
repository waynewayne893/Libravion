#!/bin/bash
# Full regression of the candidate checkout. Run it through tools/isoenv.sh so
# that it executes in the isolated environment.
#
# Usage: run_regression.sh <repo> <logs-dir> <mode: net|offline> <label>
#
#   net     npm ci and cargo fetch --locked may contact the package registries
#           into the EMPTY isolated caches; everything else is --offline.
#   offline reuse the isolated caches filled by a previous "net" run.
#
# Every step's stdout+stderr goes to <logs-dir>/<step>.log and its exit code
# and wall time are appended to <logs-dir>/steps.txt. A failing step does not
# stop the run; the summary reports it.
set -u

REPO="$1"
LOGS="$2"
MODE="${3:-net}"
LABEL="${4:-A}"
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
  echo "label=$LABEL mode=$MODE"
  echo "date_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "sw_vers:"; sw_vers
  echo "uname:"; uname -a
  echo "cpu: $(sysctl -n machdep.cpu.brand_string) ncpu=$(sysctl -n hw.ncpu) memsize=$(sysctl -n hw.memsize)"
  echo "rustc:"; rustc -Vv
  echo "cargo:"; cargo -V
  echo "node: $(node -v)"
  echo "npm: $(npm -v)"
  echo "clang:"; clang --version
  echo "sdkroot: $(xcrun --show-sdk-path 2>/dev/null)"
  echo "head: $(git rev-parse HEAD)"
  echo "status_before (empty means clean):"; git status --porcelain
  echo "environment:"; env | LC_ALL=C sort
} > "$LOGS/00-environment.txt" 2>&1
printf '%s\t%s\t%s\n' "00-environment" "$?" "0.00" >> "$STEPS"

if [[ "$MODE" == "net" ]]; then
  step 01-npm-ci npm ci --no-audit --no-fund
  step 05-cargo-fetch cargo fetch --locked --manifest-path "$MANIFEST"
else
  step 01-npm-ci npm ci --offline --no-audit --no-fund
fi
step 02-typecheck npm run typecheck
step 03-npm-test npm test
step 04-npm-build npm run build
( cd apps/desktop && find dist -type f | LC_ALL=C sort | while read -r f; do
    printf '%s  %s  %s\n' "$(shasum -a 256 "$f" | cut -d' ' -f1)" "$(stat -f %z "$f")" "$f"; done ) \
  > "$LOGS/04b-dist-sha256.txt" 2>&1
printf '%s\t%s\t%s\n' "04b-dist-sha256" "$?" "0.00" >> "$STEPS"

step 07-cargo-test cargo test --manifest-path "$MANIFEST" --offline --locked
step 08-release-build cargo build --manifest-path "$MANIFEST" --release --offline --locked --bin Libravion
BIN="apps/desktop/src-tauri/target/release/Libravion"
{
  file "$BIN"
  stat -f 'bytes=%z mode=%Sp' "$BIN"
  shasum -a 256 "$BIN"
} > "$LOGS/08b-release-info.txt" 2>&1
printf '%s\t%s\t%s\n' "08b-release-info" "$?" "0.00" >> "$STEPS"

step 09-win-static-audit node apps/desktop/scripts/windows-qa-scripts-audit.mjs
step 10-release-check node apps/desktop/scripts/release-check.mjs --channel preview --version 0.2.0-preview.4 --local
step 11-perf node --expose-gc apps/desktop/perf/perf-rt-001.mjs --repeat 3 --out "$LOGS/11-perf-report.json"

git status --porcelain > "$LOGS/12-git-status-after.txt" 2>&1
printf '%s\t%s\t%s\n' "12-git-status-after" "$?" "0.00" >> "$STEPS"
echo "[$LABEL] done"
