"""Cursor ACP initialize-only probe. Credential-free writable Linux runner only."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import selectors
import shutil
import stat
import subprocess
import tarfile
import tempfile
import time

ARCHIVE_URL = "https://downloads.cursor.com/lab/2026.12.15-99da7c2/linux/x64/agent-cli-package.tar.gz"
ENTRY = "dist-package/cursor-agent"
LIMIT = 256 * 1024
ARCHIVE_LIMIT = 512 * 1024**2
EXPANDED_LIMIT = 1200 * 1024**2
ATTEST = """set -eu
test "$(readlink /proc/self/ns/net)" != "$1"
test "$(grep -c : /proc/net/dev)" = 1
grep -q 'lo:' /proc/net/dev
grep -q '^CapEff:[[:space:]]*0000000000000000$' /proc/self/status
for p in /home /root /workspace /etc /run /var; do test ! -e "$p"; done
mkdir /tmp/probe-home /tmp/probe-work
cd /tmp/probe-work
exec /vendor/dist-package/cursor-agent acp
"""


def sha256(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def validate_name(name):
    if name.startswith("./"):
        name = name[2:]
    parts = PurePosixPath(name).parts
    if (not parts or len(parts) > 32 or parts[0] != "dist-package"
        or any(part in (".", "..") or ":" in part or chr(92) in part
               or any(ord(ch) < 32 for ch in part) for part in parts)):
        raise ValueError("archive layout not allowed")
    return parts


def stage(archive, destination):
    seen = set()
    total = 0
    with tarfile.open(archive, "r|gz") as source:
        for entry in source:
            if entry.name in (".", "./") and entry.isdir():
                continue
            parts = validate_name(entry.name)
            if parts in seen or len(seen) >= 12000:
                raise ValueError("duplicate or excessive archive entries")
            seen.add(parts)
            target = destination.joinpath(*parts)
            if entry.isdir():
                target.mkdir(parents=True, exist_ok=True)
            elif entry.isreg() and not entry.issparse():
                total += entry.size
                if entry.size < 0 or total > EXPANDED_LIMIT:
                    raise ValueError("archive size policy failed")
                target.parent.mkdir(parents=True, exist_ok=True)
                with source.extractfile(entry) as payload, target.open("xb") as out:
                    shutil.copyfileobj(payload, out, 65536)
                target.chmod(0o700 if entry.mode & 0o111 else 0o600)
            else:
                raise ValueError("archive link or special entry denied")
    binary = destination / ENTRY
    if not binary.is_file() or not binary.stat().st_mode & stat.S_IXUSR:
        raise ValueError("registry entry missing or not executable")
    return binary


def response(line):
    if len(line) > LIMIT:
        raise ValueError("message size policy failed")
    message = json.loads(line)
    if (not isinstance(message, dict) or message.get("jsonrpc") != "2.0"
        or type(message.get("id")) is not int or message["id"] != 1
        or "method" in message or "error" in message):
        raise ValueError("expected a successful initialize response only")
    result = message.get("result")
    if (not isinstance(result, dict) or type(result.get("protocolVersion")) is not int
        or result["protocolVersion"] != 1):
        raise ValueError("ACP version 1 not confirmed")
    capabilities = result.get("agentCapabilities", {})
    auth = result.get("authMethods", [])
    if not isinstance(capabilities, dict) or not isinstance(auth, list):
        raise ValueError("malformed capability shape")
    return {"protocolVersion": 1,
            "loadSessionAdvertised": capabilities.get("loadSession") is True,
            "authMethodCount": len(auth)}


def run(vendor):
    if os.uname().sysname != "Linux" or os.uname().machine != "x86_64" or os.getuid() == 0:
        raise ValueError("require unprivileged Linux x64 host")
    ns = os.readlink("/proc/self/ns/net")
    command = ["/usr/bin/unshare", "-Urn", "/usr/bin/bwrap", "--unshare-pid",
               "--die-with-parent", "--new-session", "--cap-drop", "ALL", "--clearenv",
               "--setenv", "HOME", "/tmp/probe-home",
               "--setenv", "XDG_CONFIG_HOME", "/tmp/probe-home/config",
               "--setenv", "XDG_DATA_HOME", "/tmp/probe-home/data",
               "--setenv", "XDG_CACHE_HOME", "/tmp/probe-home/cache",
               "--setenv", "PATH", "/usr/bin:/bin",
               "--ro-bind", "/usr", "/usr", "--ro-bind", "/bin", "/bin",
               "--ro-bind", "/lib", "/lib", "--ro-bind-try", "/lib64", "/lib64",
               "--ro-bind", str(vendor), "/vendor", "--dev", "/dev", "--proc", "/proc",
               "--tmpfs", "/tmp", "--chdir", "/tmp", "/bin/sh", "-c", ATTEST, "probe", ns]
    return exchange(command, {}, None)


def run_container(vendor, parent_netns):
    # Defense-in-depth; only the wrapper's Docker config establishes which
    # system files and host mounts are present. Never run this mode on host.
    if os.uname().sysname != "Linux" or os.uname().machine != "x86_64" or os.getuid() == 0:
        raise ValueError("require non-root Linux x64 container")
    if os.readlink("/proc/self/ns/net") == parent_netns:
        raise ValueError("runtime did not isolate networking")
    dev = Path("/proc/net/dev").read_text().splitlines()[2:]
    if [line.split(":", 1)[0].strip() for line in dev] != ["lo"]:
        raise ValueError("unexpected container network interface")
    caps = next(line.split()[1] for line in Path("/proc/self/status").read_text().splitlines()
                if line.startswith("CapEff:"))
    if int(caps, 16) != 0 or Path("/var/run/docker.sock").exists() or Path("/workspace").exists():
        raise ValueError("runtime containment check failed")
    home = vendor / "empty-home"
    home.mkdir()
    work = vendor / "empty-work"
    work.mkdir()
    env = {"HOME": str(home), "XDG_CONFIG_HOME": str(home / "config"),
           "XDG_CACHE_HOME": str(home / "cache"), "XDG_DATA_HOME": str(home / "data"),
           "PATH": "/usr/bin:/bin"}
    return exchange([str(vendor / ENTRY), "acp"], env, work)


def exchange(command, env, cwd):
    child = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, env=env, cwd=cwd, close_fds=True)
    deadline = time.monotonic() + 20
    data = bytearray()
    try:
        # Keep stdin open until reply to avoid EOF-triggered agent shutdown.
        body = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
                "params": {"protocolVersion": 1, "clientCapabilities": {}}}
        child.stdin.write(json.dumps(body).encode() + b"\n")
        child.stdin.flush()
        with selectors.DefaultSelector() as ready:
            ready.register(child.stdout, selectors.EVENT_READ)
            while time.monotonic() < deadline and ready.select(max(0, deadline - time.monotonic())):
                piece = os.read(child.stdout.fileno(), 4096)
                if not piece:
                    break
                data.extend(piece)
                if len(data) > LIMIT:
                    raise ValueError("response exceeds safety limit")
                if b"\n" in data:
                    return response(bytes(data).split(b"\n", 1)[0])
        raise ValueError("no bounded initialize response from isolated process")
    finally:
        child.stdin.close()
        try:
            child.wait(timeout=2)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait(timeout=2)
        child.stdout.close()


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--archive", type=Path, required=True, help=f"Separately staged from {ARCHIVE_URL}")
    args.add_argument("--observed-sha256", required=True, help="Trusted staging receipt hash, not a vendor signature")
    args.add_argument("--container-netns-parent", help="Wrapper-provided host netns; use only inside the documented isolated container")
    cfg = args.parse_args()
    path = cfg.archive.resolve(strict=True)
    if not path.is_file() or path.stat().st_size > ARCHIVE_LIMIT:
        raise ValueError("archive is missing or oversized")
    digest = sha256(path)
    if digest != cfg.observed_sha256.lower():
        raise ValueError("archive does not match its recorded receipt")
    with tempfile.TemporaryDirectory(prefix="cursor-acp-isolated-") as scratch:
        vendor = Path(scratch)
        binary = stage(path, vendor)
        binary_digest = sha256(binary)
        report = run_container(vendor, cfg.container_netns_parent) if cfg.container_netns_parent else run(vendor)
    print(json.dumps({"archiveUrl": ARCHIVE_URL, "archiveSha256Observed": digest,
                      "vendorDigestPublished": False, "entry": ENTRY,
                      "entrySha256": binary_digest, "platform": "linux-x64",
                      "isolation": "docker-no-network" if cfg.container_netns_parent else "user-netns-bwrap",
                      "realModelPromptSent": False, **report}, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, EOFError, subprocess.SubprocessError, tarfile.TarError):
        # No provider stderr, raw response, local path or account details.
        raise SystemExit("Cursor ACP probe blocked: archive, isolation or bounded response check failed.")
