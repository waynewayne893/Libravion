#!/bin/bash
# Native macOS WKWebView evidence runner (MAC-WK-001 / MAC-WK-002).
# usage: run-native.sh <label> <legacy|candidate> [WxH]
# Reproduces one isolated native run: a private LIBRAVION_DATA_ROOT, the
# no-provider switch, and the diagnostic build that only logs and measures.
set -u
BASE="${BASE:-/Users/brantwayne/Desktop/Libravion/macos-development/PROVIDER-TRUST-FIX-001}"
RUN="${RUN:-/Users/brantwayne/Desktop/Libravion/macos-development/PROVIDER-TRUST-FIX-001/logs/stage01}"
LABEL="$1"; POLICY="$2"; WIN="${3:-}"
DATA="$RUN/data-$LABEL"
LOG="$RUN/native-$LABEL.log"
rm -rf "$DATA" "$LOG"; mkdir -p "$DATA"
cd "$RUN"
if [ -n "$WIN" ]; then export LIBRAVION_DIAG_WINDOW="$WIN"; fi
export LIBRAVION_DATA_ROOT="$DATA"
export LIBRAVION_GUI_NO_PROVIDER=1
export LIBRAVION_DIAG=1
export LIBRAVION_DIAG_NAV_POLICY="$POLICY"
"$BASE/target-dfix/debug/Libravion" > "$LOG" 2>&1 &
APP=$!
sleep 10
{
  echo "label=$LABEL policy=$POLICY window=${WIN:-default} app_pid=$APP"
  echo "--- app alive ---"
  kill -0 $APP 2>/dev/null && echo "alive=yes" || echo "alive=no"
  echo "--- direct children (provider proof) ---"
  ps -o pid,ppid,command -ax | awk -v p="$APP" '$2==p'
  echo "--- grandchildren ---"
  for c in $(ps -o pid,ppid -ax | awk -v p="$APP" '$2==p {print $1}'); do
    ps -o pid,ppid,command -ax | awk -v p="$c" '$2==p'
  done
  echo "--- isolated data root ---"
  find "$DATA" -maxdepth 2 | head -30
} > "$RUN/native-$LABEL.ps.txt" 2>&1
kill $APP 2>/dev/null || true
sleep 1
kill -9 $APP 2>/dev/null || true
cat "$RUN/native-$LABEL.ps.txt"
echo "=== log head ==="
head -14 "$LOG"
echo "=== log lines: $(wc -l < "$LOG") ==="
