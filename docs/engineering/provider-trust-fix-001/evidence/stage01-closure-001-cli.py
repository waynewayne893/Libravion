"""Run from repository root after building the B4 debug executable on macOS.
Only negative argv cases with synthetic HOME and an invalid package pin.
No credential state is copied. All temporary data is disposable.
"""

import json
import subprocess as sp
import tempfile
import os
import time
import hashlib
import re
from pathlib import Path

if not __debug__:
    raise RuntimeError("Run without -O to keep all checks active")
proposal = Path(
    "docs/engineering/provider-trust-fix-001/PROVIDER-R2-AUTH-B4-CLOSURE-PROPOSAL.md"
).read_text()
template = json.loads(re.search(r"```json\n(.*?)\n```", proposal, re.S)[1])
assert template["granted_at"] is None and not template["disclosure_accepted"]
assert re.fullmatch("[0-9a-f]{64}", template["expected_config_sha256"])
for block in re.findall(r"```sh\n(.*?)\n```", proposal, re.S):
    sp.run(["/bin/sh", "-n"], input=block.encode(), check=True)
binary = Path("apps/desktop/src-tauri/target/debug/Libravion").resolve()
if b"B4_PROBE_ERROR" not in binary.read_bytes():
    raise RuntimeError("Build the debug-only B4 target first")


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


os.umask(0o077)
out = []
for case in [
    "no_root",
    "wrong_root",
    "missing_hash",
    "hash_drift",
    "config_drift",
    "missing_config",
    "missing_ledger",
    "alias_dir",
    "hard_link",
    "alias_ledger",
    "overlap",
    "expired",
    "too_long",
    "sidecar",
    "nonempty_workspace",
    "bad_mode",
    "bad_pin_shape",
    "unknown_field",
]:
    with tempfile.TemporaryDirectory(prefix="libravion-b4-fake-") as base:
        home = Path(base).resolve()
        state = home / "Library/Application Support/Libravion/providers/codex/state-v1"
        chat = state / "chat-only"
        domain = home / "tier1a-probe"
        ws = home / "ws"
        cfg = state / "codex-home/config.toml"
        db = chat / "lease.sqlite3"
        for d in [domain, ws, chat, cfg.parent]:
            d.mkdir(mode=0o700, parents=True)
        db.write_bytes(b"synthetic fixture only")
        cfg.write_bytes(b"synthetic fixture only")
        now = int(time.time())
        auth = {
            **template,
            "authorization_id": "synthetic-only",
            "granted_by": "fixture",
            "granted_at": now - 5,
            "expires_at": now + 400,
            "expected_chat_only_root": str(chat),
            "expected_pin_sha256": "0" * 64,
            "expected_chat_only_ledger_sha256": digest(db),
            "expected_chat_config_sha256": digest(cfg),
            "disclosure_accepted": True,
        }
        f = home / "fixture.json"
        args = [str(binary), "b4-tier1a-probe", str(f), str(domain), str(ws), str(chat)]
        if case == "no_root":
            args.pop()
        if case == "wrong_root":
            args[5] = str(ws)
        if case == "missing_hash":
            del auth["expected_chat_only_ledger_sha256"]
        if case == "hash_drift":
            auth["expected_chat_only_ledger_sha256"] = "f" * 64
        if case == "config_drift":
            auth["expected_chat_config_sha256"] = "f" * 64
        if case == "missing_config":
            cfg.rename(home / "held-config")
        if case == "missing_ledger":
            db.rename(home / "held-ledger")
        if case == "alias_dir":
            (home / "ws-link").symlink_to(ws)
            args[4] = str(home / "ws-link")
        if case == "hard_link":
            os.link(db, home / "db-copy")
        if case == "alias_ledger":
            db.rename(home / "saved")
            db.symlink_to(home / "saved")
        if case == "overlap":
            args[4] = args[3]
        if case == "expired":
            auth["expires_at"] = now - 1
        if case == "too_long":
            auth["expires_at"] = now + 86401
        if case == "sidecar":
            (chat / "lease.sqlite3-wal").write_bytes(b"fixture")
        if case == "nonempty_workspace":
            (ws / "present").write_bytes(b"fixture")
        if case == "bad_pin_shape":
            auth["expected_pin_sha256"] = ""
        if case == "unknown_field":
            auth["other"] = 1
        f.write_text(json.dumps(auth))
        if case == "bad_mode":
            f.chmod(0o640)

        def snapshot():
            return {
                p.relative_to(home): digest(p) for p in home.rglob("*") if p.is_file()
            }

        before = snapshot()
        r = sp.run(
            args,
            env={"PATH": "/usr/bin:/bin", "HOME": str(home), "TMPDIR": str(home)},
            capture_output=True,
            timeout=5,
        )
        err = r.stderr.decode().strip()
        assert (
            r.returncode == 1
            and "B4_PROBE_ERROR:" in err
            and not r.stdout
            and str(home) not in err
        ), (case, err)
        assert before == snapshot() and not list(domain.iterdir())
        assert "B4_PROBE_ABORTED" not in err
        out.append([case, r.returncode, err])
print(json.dumps(out, ensure_ascii=False, indent=2))
