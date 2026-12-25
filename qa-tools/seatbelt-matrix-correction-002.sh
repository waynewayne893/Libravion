#!/bin/zsh
set -euo pipefail

ENV_LABEL="${1:-unsandboxed}"
REPEAT="${2:-1}"
ROOT="${SEATBELT_ISO_ROOT:-/tmp/libravion-seatbelt-iso}/seatbelt-${ENV_LABEL}-r${REPEAT}"
rm -rf "$ROOT"
mkdir -p "$ROOT"
REAL="$(cd "$ROOT" && pwd -P)"

cat > "$REAL/setsid_peer.c" <<'EOF'
#include <stdio.h>
#include <sys/wait.h>
#include <unistd.h>
int main(void) {
    pid_t pid = fork();
    if (pid < 0) return 2;
    if (pid == 0) {
        pid_t sid = setsid();
        if (sid < 0) _exit(3);
        puts("SBPL_SETSID_OK");
        fflush(stdout);
        _exit(0);
    }
    int st = 0;
    if (waitpid(pid, &st, 0) != pid) return 4;
    return (st == 0) ? 0 : 5;
}
EOF
cc -O0 -o "$REAL/setsid_peer" "$REAL/setsid_peer.c"

ALLOW='(version 1)(allow default)'
DENY_WRITE_OUTER="(version 1)(allow default)(deny file-write* (literal \"$REAL/outer_denied.txt\"))"
DENY_WRITE_INNER="(version 1)(allow default)(deny file-write* (literal \"$REAL/inner_denied.txt\"))"
DENY_DEFAULT_MIN='(version 1)(deny default)(allow process-exec)(allow file-read*)(allow sysctl-read)'
CODEX_LIKE='(version 1)(deny default)(allow process-exec)(allow process-fork)(allow file-read*)(allow sysctl-read)(allow mach-lookup)'
OUTER_CODEX_LIKE='(version 1)(deny default)(allow process-exec)(allow process-fork)(allow file-read*)(allow sysctl-read)'

run_case() {
  local id="$1"; shift
  local stdout_f="$REAL/${id}.stdout"
  local stderr_f="$REAL/${id}.stderr"
  set +e
  "$@" >"$stdout_f" 2>"$stderr_f"
  local rc=$?
  set -e
  local stdout_s stderr_s
  stdout_s="$(tr '\n' ' ' < "$stdout_f" | sed 's/[[:space:]]*$//')"
  stderr_s="$(tr '\n' ' ' < "$stderr_f" | sed 's/[[:space:]]*$//')"
  printf '%s rc=%s stdout=%q stderr=%q\n' "$id" "$rc" "$stdout_s" "$stderr_s"
}

echo "ENV=$ENV_LABEL REPEAT=$REPEAT REAL=$REAL"
echo "C1_PROBE_BEGIN"
/usr/bin/sandbox-exec -p "$ALLOW" /usr/bin/true >/dev/null 2>"$REAL/c1probe.stderr" || true
echo "C1_PROBE_RC=$(/usr/bin/sandbox-exec -p "$ALLOW" /usr/bin/true >/dev/null 2>&1; echo $?)"
echo "C1_PROBE_STDERR=$(tr '\n' ' ' < "$REAL/c1probe.stderr")"

run_case C1 /usr/bin/sandbox-exec -p "$ALLOW" /usr/bin/true
run_case C2 /usr/bin/sandbox-exec -p "$ALLOW" /usr/bin/sandbox-exec -p "$ALLOW" /usr/bin/true
run_case C3 /usr/bin/sandbox-exec -p "$DENY_WRITE_OUTER" /bin/sh -c "echo x > '$REAL/outer_denied.txt'"
echo "C3_outer_exists=$([[ -e "$REAL/outer_denied.txt" ]] && echo True || echo False)"
run_case C4 /usr/bin/sandbox-exec -p "$DENY_WRITE_OUTER" /usr/bin/sandbox-exec -p "$ALLOW" /bin/sh -c "echo x > '$REAL/outer_denied.txt'"
echo "C4_outer_exists=$([[ -e "$REAL/outer_denied.txt" ]] && echo True || echo False)"
run_case C5 /usr/bin/sandbox-exec -p "$ALLOW" /usr/bin/sandbox-exec -p "$DENY_WRITE_INNER" /bin/sh -c "echo x > '$REAL/inner_denied.txt'"
echo "C5_inner_exists=$([[ -e "$REAL/inner_denied.txt" ]] && echo True || echo False)"
run_case C6 /usr/bin/sandbox-exec -p "$OUTER_CODEX_LIKE" /usr/bin/sandbox-exec -p "$ALLOW" /usr/bin/true
run_case C7 /usr/bin/sandbox-exec -p "$ALLOW" /usr/bin/sandbox-exec -p "$DENY_DEFAULT_MIN" /usr/bin/true
run_case C8 /usr/bin/sandbox-exec -p "$DENY_DEFAULT_MIN" /usr/bin/true
run_case C9 /usr/bin/sandbox-exec -p "$DENY_WRITE_OUTER" /usr/bin/sandbox-exec -p "$DENY_WRITE_INNER" /bin/sh -c "echo x > '$REAL/outer_denied.txt'; echo y > '$REAL/inner_denied.txt'"
echo "C9_outer_exists=$([[ -e "$REAL/outer_denied.txt" ]] && echo True || echo False)"
echo "C9_inner_exists=$([[ -e "$REAL/inner_denied.txt" ]] && echo True || echo False)"
run_case C10 /usr/bin/sandbox-exec -p "$DENY_WRITE_OUTER" "$REAL/setsid_peer"
run_case C11 /usr/bin/sandbox-exec -p "$CODEX_LIKE" "$REAL/setsid_peer"
