"""Check the production host and client together. Never launch the executable."""
import os
from pathlib import Path
import re
import sys

DESKTOP = Path(__file__).resolve().parents[1]

FORBIDDEN = (
    b"dsh_native_fixture_", b"dsh_native_snapshot", b"dsh-native-chat.json",
    b"RAW_SHOULD_NOT_APPEAR", b"seed_synthetic_acp_exit_check", b"synthetic-handshake-fail-kept-group",
    b"LIBRAVION_SYNTHETIC_SPACE", b"SPACE_TEST ", b"ONE CODEX AND ONE GEMINI SUBSCRIPTION TURN NO CREDITS",
    b"multiAgentSmoke", b"mac_b1_universe_with_two_isolated_peers",
    b"github_mcp_fixture_call", b"gui_test_mode", b"createMockProvider",
)


def check_release(host, dist, commit):
    if not re.fullmatch("[a-f0-9]{40}", commit):
        raise ValueError("Missing source identity")
    if not host.is_file() or host.is_symlink():
        raise ValueError("Missing release host")
    raw = host.read_bytes()
    if commit.encode("ascii") not in raw:
        raise ValueError("Build SHA missing from host")
    assets = list(dist.rglob("*.js"))
    if not (dist / "index.html").is_file() or not assets:
        raise ValueError("Missing production frontend")
    if any(marker in raw for marker in FORBIDDEN):
        raise ValueError("Test surface in production executable")
    for asset in assets:
        script = asset.read_bytes()
        if any(marker in script for marker in FORBIDDEN):
            raise ValueError("Test surface in production frontend")


if __name__ == "__main__":
    filename = "Libravion.exe" if sys.platform == "win32" else "Libravion"
    target = Path(os.environ.get("CARGO_TARGET_DIR", DESKTOP / "src-tauri/target"))
    check_release(target / "release" / filename, DESKTOP / "dist", os.environ["LIBRAVION_BUILD_SHA"])
    print("Release host matches the expected commit. No prohibited test entry points found.")
