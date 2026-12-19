# Isolated Cursor ACP evidence only
This workflow targets a public standard Linux x64 GitHub runner, never a user's
device. It is NOT enabled by default, is not attached to Windows packaging, and
has no product effects. Only an explicitly approved first-line commit marker
`ci(cursor-acp): approved initialize-only` on `dot/alpha2-dual-acp-validation`
plus a changed probe path can execute it. Workflow attempts after the first are
skipped. Do not put that marker on exploratory or ordinary feature commits.

The [official Docker Hub tag table](https://hub.docker.com/_/python/tags?name=3.12-slim-bookworm&page=1)
linked the [linux/amd64 manifest](https://hub.docker.com/layers/library/python/3.12-slim-bookworm/images/sha256-1475c4f5b6bcb7d35e57661d6f5d7429ec4041275633c15f2b49350ac898276d).
The workflow uses the linked platform digest rather than the separately displayed
multi-architecture index, verifies OS/architecture, and has no mutable-tag
fallback. Cursor archive URL and `cursor-agent acp` come from the [ACP registry](https://github.com/agentclientprotocol/registry/blob/main/cursor/agent.json).
The registry entry supplies no vendor-published integrity digest. The observed
download and entry SHA-256 values identify tested bytes, not a vendor signature.

Before vendor startup, CI tests parsing locally and uses a clean staging folder.
Only the probe and verified-staging bytes enter the read-only container; no
checkout, GitHub token, personal credentials, home or Docker socket mount.
Vendor entry runs as unprivileged UID 65534 without network/capabilities and
receives exactly one `initialize`, not auth, sessions, models, tools or inference.
If the recorded archive is not available or involves unsupported links or
layout, isolation fails, or the peer rejects, closes or times out, this is
blocked; do not fall back to a live or authenticated run.

A passing receipt is proof of one Linux negotiation only. It is not Windows,
authentication, subscriptions, model availability, runtime integration, or
product admission. MiniMax is not ready for this lane: exact top-level npm
tarball integrity values do not establish the pinned Linux dependency closure
and built SQLite native addon. No MiniMax workflow execution is included.
