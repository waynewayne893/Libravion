#!/bin/bash
# Unmodified-binary no-Provider smoke test in a fully isolated environment.
#
# The candidate binary is started exactly as built, with a clean environment
# (env -i): an empty isolated HOME, an isolated TMPDIR, an isolated working
# directory and a fresh private LIBRAVION_DATA_ROOT. PATH holds system
# directories only, so neither a Provider CLI nor a Node runtime can be reached.
# The script samples the process tree, the files the processes have open, the
# on-screen windows and a window capture, then stops the app with SIGTERM and
# inventories what it wrote.
#
# Usage: native_smoke.sh <binary> <run-dir> <out-dir> <windows-tool> <pixel-stats.py> [seconds]
set -u
BIN="$1"; RUN="$2"; OUT="$3"; WIN="$4"; PIX="$5"; SECS="${6:-10}"
SMOKE="$RUN/smoke"
case "$SMOKE" in
  */run/smoke) ;;
  *) echo "refusing: unexpected smoke directory '$SMOKE'" >&2; exit 2 ;;
esac
[ -x "$BIN" ] || { echo "missing binary $BIN" >&2; exit 2; }
[ -x "$WIN" ] || { echo "missing windows tool $WIN" >&2; exit 2; }
BIN_DIR="$(cd "$(dirname "$BIN")" && pwd -P)"
rm -rf "$SMOKE" "$OUT"
mkdir -p "$SMOKE/home" "$SMOKE/tmp" "$SMOKE/cwd" "$SMOKE/data-root" "$OUT/captures"
chmod 700 "$SMOKE/home" "$SMOKE/tmp" "$SMOKE/cwd" "$SMOKE/data-root"

SUMMARY="$OUT/summary.txt"
: > "$SUMMARY"
VIOLATIONS=0
note() { printf '%s\n' "$*" | tee -a "$SUMMARY"; }
flag() { echo "$*" >> "$SUMMARY.flags"; }
# only files below the smoke root or the harness' own output directory may be
# written; everything else under /Users is outside the isolated roots
outside_roots() {
  case "$1" in
    "$SMOKE"|"$SMOKE"/*) return 1 ;;
    "$OUT"|"$OUT"/*) return 1 ;;
    "$BIN"|"$BIN_DIR"/*) return 1 ;;
    /Users/*) return 0 ;;
    *) return 1 ;;
  esac
}

# ---------------------------------------------------------------- identity
{
  echo "binary_sha256=$(shasum -a 256 "$BIN" | cut -d' ' -f1)"
  echo "binary_bytes=$(stat -f %z "$BIN")"
  file "$BIN"
  codesign -dv "$BIN" 2>&1 | grep -E 'CodeDirectory|Signature|Identifier|flags'
} > "$OUT/binary-identity.txt" 2>&1
note "binary_sha256=$(shasum -a 256 "$BIN" | cut -d' ' -f1) binary_bytes=$(stat -f %z "$BIN" | tr -d ' ')"

# ------------------------------------------------------------ environment
ISO_ENV=(env -i
  HOME="$SMOKE/home" CFFIXED_USER_HOME="$SMOKE/home" TMPDIR="$SMOKE/tmp"
  PATH=/usr/bin:/bin:/usr/sbin:/sbin LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
  LIBRAVION_DATA_ROOT="$SMOKE/data-root" LIBRAVION_GUI_NO_PROVIDER=1)
"${ISO_ENV[@]}" env | LC_ALL=C sort > "$OUT/process-environment.txt"
GOT_VARS=$(wc -l < "$OUT/process-environment.txt" | tr -d ' ')
[ "$GOT_VARS" -eq 8 ] || flag "process environment has $GOT_VARS variables, expected 8"
grep -q '^LIBRAVION_GUI_NO_PROVIDER=1$' "$OUT/process-environment.txt" || flag "LIBRAVION_GUI_NO_PROVIDER=1 not set"
[ -z "$(ls -A "$SMOKE/home")" ] || flag "isolated HOME is not empty before launch"
[ -z "$(ls -A "$SMOKE/data-root")" ] || flag "LIBRAVION_DATA_ROOT is not empty before launch"
note "process_environment_variables=$GOT_VARS: $(cut -d= -f1 "$OUT/process-environment.txt" | tr '\n' ' ')"
note "path_visible_to_app=$( "${ISO_ENV[@]}" sh -c 'echo $PATH')"
note "provider_cli_or_node_on_path=$( "${ISO_ENV[@]}" sh -c 'command -v codex dsh node npm minimax agy antigravity 2>/dev/null | wc -l' | tr -d ' ')"
"$WIN" preflight > "$OUT/host-permissions.txt" 2>&1
note "host_permissions: $(tr '\n' ' ' < "$OUT/host-permissions.txt")"

# ---------------------------------------------------------------- helpers
descendants() {
  local p="$1" c
  for c in $(pgrep -P "$p" 2>/dev/null); do echo "$c"; descendants "$c"; done
}
classify_exec() {
  case "$1" in
    /System/*|/usr/*|/Library/*|/bin/*|/sbin/*) echo system ;;
    *) echo NON-SYSTEM ;;
  esac
}
tree_snapshot() {
  local pids="$1" p
  for p in $pids; do ps -o pid=,ppid=,rss=,comm= -p "$p" 2>/dev/null; done
}
open_files() {
  local pids="$1" p
  for p in $pids; do /usr/sbin/lsof -nP -p "$p" -Fn 2>/dev/null | grep '^n/' | cut -c2-; done | LC_ALL=C sort -u
}
network_files() {
  local pids="$1" p
  for p in $pids; do /usr/sbin/lsof -nP -a -i -p "$p" 2>/dev/null | tail -n +2; done
}

# ---------------------------------------------------------------- launch
cd "$SMOKE/cwd" || exit 2
"${ISO_ENV[@]}" "$BIN" > "$SMOKE/stdout.txt" 2> "$SMOKE/stderr.txt" &
PID=$!
sleep 2
if ! kill -0 "$PID" 2>/dev/null; then
  wait "$PID"; note "FATAL: app exited within 2s, exit=$?"
  cp "$SMOKE/stdout.txt" "$SMOKE/stderr.txt" "$OUT/" 2>/dev/null
  exit 1
fi
RUNNING_BIN="$(ps -o comm= -p "$PID" 2>/dev/null)"
note "launched_pid=$PID executable=$RUNNING_BIN cwd=$SMOKE/cwd at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
[ "$RUNNING_BIN" = "$BIN" ] || { flag "pid $PID runs '$RUNNING_BIN', not the candidate binary"; kill -TERM "$PID" 2>/dev/null; exit 1; }

# --------------------------------------------------------------- samples
ALL_PIDS_SEEN="$PID"
sample() {
  local tag="$1" kids p exec_path cls id layer onscreen x y w h name cap rc
  {
    if kill -0 "$PID" 2>/dev/null; then echo "alive=1"; else echo "alive=0"; fi
    tree_snapshot "$PID"
  } > "$OUT/process-$tag.txt"
  note "sample_$tag: $(tr '\n' ' ' < "$OUT/process-$tag.txt" | sed -E "s|$BIN_DIR/||")"
  kids="$(descendants "$PID")"
  for p in $kids; do ALL_PIDS_SEEN="$ALL_PIDS_SEEN $p"; done
  {
    for p in $kids; do
      exec_path="$(ps -o comm= -p "$p" 2>/dev/null)"
      cls="$(classify_exec "$exec_path")"
      printf '%s\t%s\t%s\n' "$p" "$cls" "$exec_path"
    done
  } > "$OUT/descendants-$tag.txt"
  local non_system=0
  while IFS=$'\t' read -r p cls exec_path; do
    [ -n "$p" ] || continue
    [ "$cls" = "system" ] || { non_system=$((non_system + 1)); flag "non-system child process at $tag: pid=$p exec=$exec_path"; }
  done < "$OUT/descendants-$tag.txt"
  note "sample_$tag descendants=$(echo "$kids" | wc -w | tr -d ' ') non_system_children=$non_system names=$(cut -f3 "$OUT/descendants-$tag.txt" | sed -E 's|.*/||' | sort | uniq -c | tr '\n' ' ' | tr -s ' ')"
  open_files "$PID $kids" > "$OUT/open-files-$tag.txt"
  local outside=0 path
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    if outside_roots "$path"; then outside=$((outside + 1)); flag "open file outside the isolated roots at $tag: $path"; fi
  done < "$OUT/open-files-$tag.txt"
  note "sample_$tag open_files=$(wc -l < "$OUT/open-files-$tag.txt" | tr -d ' ') outside_isolated_roots=$outside network_sockets=$(network_files "$PID $kids" | wc -l | tr -d ' ')"
  [ "$(network_files "$PID $kids" | wc -l | tr -d ' ')" = "0" ] || flag "network sockets open at $tag: $(network_files "$PID $kids" | tr '\n' ';')"
  network_files "$PID $kids" > "$OUT/network-$tag.txt"
  while IFS=$'\t' read -r id layer onscreen x y w h name; do
    [ "$layer" = "0" ] || continue
    [ "$onscreen" = "1" ] || continue
    [ "$w" -ge 400 ] || continue
    cap="$OUT/captures/window-$id-$tag.png"
    screencapture -x -o -l "$id" "$cap" 2>"$OUT/captures/window-$id-$tag.err"
    rc=$?
    if [ -s "$cap" ]; then
      note "sample_$tag capture window=$id size=${w}x${h} at=${x},${y} name='$name' rc=$rc stats=$(python3 -I "$PIX" "$cap")"
    else
      note "sample_$tag capture window=$id size=${w}x${h} at=${x},${y} name='$name' rc=$rc NO_IMAGE ($(tr '\n' ' ' < "$OUT/captures/window-$id-$tag.err"))"
    fi
  done < <("$WIN" list "$PID" 2>"$OUT/windows-count-$tag.txt")
  note "sample_$tag windows: $(tr '\n' ';' < "$OUT/windows-count-$tag.txt") $(tr '\n' ';' < <("$WIN" list "$PID" 2>/dev/null))"
}
sample t2
sleep $((SECS / 2))
sample "t$((SECS / 2 + 2))"
sleep $((SECS - SECS / 2 - 2))
sample "t$((SECS + 2))"

# --------------------------------------------------------------- shutdown
kill -0 "$PID" 2>/dev/null && note "alive_before_sigterm=1" || note "alive_before_sigterm=0"
kill -TERM "$PID" 2>/dev/null
for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$PID" 2>/dev/null || break; sleep 1; done
if kill -0 "$PID" 2>/dev/null; then flag "app still alive 10s after SIGTERM"; kill -KILL "$PID" 2>/dev/null; fi
wait "$PID" 2>/dev/null
RC=$?
note "sigterm_exit_status=$RC (143 = terminated by signal 15)"
sleep 3
LEFT=""
for p in $ALL_PIDS_SEEN; do kill -0 "$p" 2>/dev/null && LEFT="$LEFT $p"; done
note "processes_still_alive_after_exit=${LEFT:- none}"
[ -z "$LEFT" ] || flag "processes survived the app: $LEFT"
cp "$SMOKE/stdout.txt" "$SMOKE/stderr.txt" "$OUT/" 2>/dev/null
note "stdout_bytes=$(stat -f %z "$OUT/stdout.txt" | tr -d ' ') stderr_bytes=$(stat -f %z "$OUT/stderr.txt" | tr -d ' ')"

# ------------------------------------------------------------- inventory
( cd "$SMOKE" && find home data-root tmp cwd -mindepth 1 | LC_ALL=C sort ) > "$OUT/isolated-tree-after.txt"
( cd "$SMOKE" && find home data-root tmp cwd -type f -exec stat -f '%z %N' {} \; | LC_ALL=C sort -k2 ) > "$OUT/isolated-files-after.txt"
note "isolated_entries=$(wc -l < "$OUT/isolated-tree-after.txt" | tr -d ' '): $(cut -d/ -f1 "$OUT/isolated-tree-after.txt" | sort | uniq -c | tr '\n' ' ' | tr -s ' ')"
note "data_root_entries: $(cd "$SMOKE/data-root" && find . -mindepth 1 | LC_ALL=C sort | tr '\n' ' ')"
DB="$SMOKE/data-root/workspace-v1/workspace.sqlite3"
if [ -f "$DB" ]; then
  /usr/bin/sqlite3 "file:$DB?mode=ro&immutable=1" "PRAGMA integrity_check; PRAGMA user_version; SELECT 'foreign_key_violations='||count(*) FROM pragma_foreign_key_check; SELECT 'schema_objects='||count(*) FROM sqlite_master;" > "$OUT/database-check.txt" 2>&1
  note "app_database(read-only, immutable): $(tr '\n' ' ' < "$OUT/database-check.txt")"
else
  note "app_database: workspace.sqlite3 was not created"
fi

# ---------------------------------------------------- hydration signals
# WebKit creates website data per origin only for a document that actually
# committed. A view left on about:blank has an opaque origin and produces no
# origin-keyed entry. The origin file records the scheme and host as strings.
ORIGINS=$(find "$SMOKE/home/Library/WebKit" -type f -name origin 2>/dev/null | wc -l | tr -d ' ')
note "webkit_origin_entries=$ORIGINS"
while IFS= read -r f; do
  note "webkit_origin_file: $(strings -a "$f" | tr '\n' ' ')"
  ls="$(dirname "$f")/LocalStorage/localstorage.sqlite3"
  if [ -f "$ls" ]; then
    note "webkit_localstorage_keys: $(/usr/bin/sqlite3 "file:$ls?mode=ro" "SELECT key||'('||length(value)||')' FROM ItemTable ORDER BY key;" 2>/dev/null | tr '\n' ' ')"
  fi
done < <(find "$SMOKE/home/Library/WebKit" -type f -name origin 2>/dev/null)

if [ -f "$SUMMARY.flags" ]; then
  while IFS= read -r l; do VIOLATIONS=$((VIOLATIONS + 1)); note "VIOLATION: $l"; done < "$SUMMARY.flags"
  rm -f "$SUMMARY.flags"
fi
note "isolation_violations=$VIOLATIONS"
exit $((VIOLATIONS > 0))
