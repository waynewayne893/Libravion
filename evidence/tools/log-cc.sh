#!/bin/bash
# Diagnostic linker wrapper: log the exact driver invocation, then run Apple's cc unchanged.
printf '%s\n' "$@" > "${CC_LOG:?CC_LOG must be set}"
exec /usr/bin/cc "$@"
