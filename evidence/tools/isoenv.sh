#!/bin/bash
# Run a command inside the isolated ZCode verification environment.
#
# The command gets a clean environment (env -i): nothing from the caller's
# environment is inherited. HOME, TMPDIR, the npm cache and CARGO_HOME point at
# isolated directories under <workspace>/run, so builds and tests cannot read or
# write the developer's real home, caches, Provider configuration or ledgers.
#
# Usage: tools/isoenv.sh [--cargo-offline] [-- <command> [args...]]
#   --cargo-offline  also set CARGO_NET_OFFLINE=true for every cargo invocation
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(dirname "$HERE")"
RUN="$ROOT/run"

CARGO_OFFLINE=""
if [[ "${1:-}" == "--cargo-offline" ]]; then
  CARGO_OFFLINE="true"
  shift
fi
if [[ "${1:-}" == "--" ]]; then shift; fi
if [[ $# -eq 0 ]]; then
  echo "usage: $0 [--cargo-offline] -- <command> [args...]" >&2
  exit 2
fi

# Toolchain binaries are resolved now, from the caller's environment, and passed
# as absolute directories. rustup shims are not used, so the real rustup home is
# never consulted from inside the isolated environment.
RUSTC_PATH="$(rustup which rustc 2>/dev/null || command -v rustc)"
TOOLCHAIN_BIN="$(dirname "$RUSTC_PATH")"
NODE_BIN="$(dirname "$(command -v node)")"

mkdir -p "$RUN/home" "$RUN/tmp" "$RUN/npm-cache" "$RUN/cargo-home"
chmod 700 "$RUN/home" "$RUN/tmp"

exec env -i \
  HOME="$RUN/home" \
  TMPDIR="$RUN/tmp" \
  PATH="$TOOLCHAIN_BIN:$NODE_BIN:/usr/bin:/bin:/usr/sbin:/sbin" \
  LANG=en_US.UTF-8 \
  LC_ALL=en_US.UTF-8 \
  npm_config_cache="$RUN/npm-cache" \
  npm_config_update_notifier=false \
  npm_config_fund=false \
  npm_config_audit=false \
  npm_config_yes=false \
  CARGO_HOME="$RUN/cargo-home" \
  CARGO_TERM_COLOR=never \
  ${CARGO_OFFLINE:+CARGO_NET_OFFLINE=true} \
  NO_COLOR=1 \
  "$@"
