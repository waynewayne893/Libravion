"""Build isolated Release copies using the P2 harness and its unchanged ledger/IPC workload."""
import hashlib
import plistlib
from pathlib import Path
import subprocess
import sys

if not __debug__:
    raise RuntimeError("Run with assertions enabled.")

HERE = Path(__file__).resolve().parent
P2 = HERE.parent / "mac-p2"
sys.path.insert(1, str(P2))
from pair import HARNESS, build, verify

BASE = "c284e4a36b978a9c2d117404fba74f43fbcfd808"
ID = "org.libravion.lab.p686.p3."


def make(lab, role, tag, sha, action):
    assert role in ("before", "after") and tag.isalnum()
    assert len(sha) == 40 and all(c in "0123456789abcdef" for c in sha)
    assert (role == "before") == (sha == BASE)
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, sha], cwd=HERE, check=True)
    binary = lab / (role + "-" + tag) / "Libravion"
    stamp = binary.with_suffix(".source")
    if action == "compile":
        build.build(role, tag, lab, sha, ID)
        with stamp.open("x") as f:
            f.write(sha + " " + hashlib.sha256(binary.read_bytes()).hexdigest())
    elif action == "package":
        assert stamp.read_text() == sha + " " + hashlib.sha256(binary.read_bytes()).hexdigest()
        build.package(role, tag, "pair" + tag, lab, sha, ID)
        bundle = lab / ("pair" + tag) / role / "Libravion.app"
        meta = plistlib.loads((bundle/"Contents/Info.plist").read_bytes())
        assert meta["CFBundleIdentifier"] == ID + role and meta["OfflineBenchmarkOnly"] is True
        assert meta["LibravionSourceCommit"] == sha and meta["CFBundleVersion"] == "686"
        print("signed executable", verify.signed_program(bundle)[0])
    else:
        raise ValueError("compile or package")


if __name__ == "__main__":
    action, root, role, tag, sha = sys.argv[1:]
    make(build.workspace(root, "libravion-trackd-p3."), role, tag, sha, action)
