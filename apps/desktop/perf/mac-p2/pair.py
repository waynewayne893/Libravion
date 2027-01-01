"""Build from named commits and check the P1/P2 pair against the frozen P1 workload."""
from pathlib import Path
import hashlib
import json
import subprocess
import sys

if not __debug__:
    raise RuntimeError("Run Python without -O: the P1 and P2 checks require assertions.")

HERE = Path(__file__).resolve().parent
HARNESS = HERE.parent / "mac-p1"
# Keep this directory ahead of the P1 helpers. Both have a report.py.
sys.path.insert(1, str(HARNESS))
import build
import verify

BASE = "bdeb4406759ca678257cbe13e1aa1ecc02c24e2a"
ID = "org.libravion.lab.p686.p2."


def build_app(op, lab, version, tag, sha):
    assert version in ("before", "after") and tag.isalnum()
    assert len(sha) == 40 and all(c in '0123456789abcdef' for c in sha)
    assert (version == "before") == (sha == BASE)
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, sha], cwd=HERE, check=True)
    binary = lab / (version + "-" + tag) / "Libravion"
    stamp = binary.with_suffix(".source")
    if op == "compile":
        build.build(version, tag, lab, sha, ID)
        with stamp.open("x") as f:
            f.write(sha + " " + hashlib.sha256(binary.read_bytes()).hexdigest())
    else:
        assert stamp.read_text() == sha + " " + hashlib.sha256(binary.read_bytes()).hexdigest()
        build.package(version, tag, "pair" + tag, lab, sha, ID)


def verify_pair(folder, candidate, *, primary="p2", baseline=BASE):
    name = primary + "-mac-686.json"
    verify.check(folder, name)
    report = json.loads((folder/name).read_text())
    previous = json.loads((HARNESS/"p1-mac-686.json").read_text())
    ids = report["ids"]
    assert ids["beforeSource"] == baseline and ids["afterSource"] == candidate
    assert ids["html"] == previous["ids"]["html"] and ids["ledger"] == previous["ids"]["ledger"]
    for asset in ("Scenario.js", "probe.rs"):
        frozen = subprocess.check_output(["git", "show", BASE+":apps/desktop/perf/mac-p1/"+asset], cwd=HERE)
        assert (HARNESS/asset).read_bytes() == frozen
        print(asset, hashlib.sha256(frozen).hexdigest())
    assert (folder/"early-captures").is_dir()
    print("P1 ledger, stream outputs, history and workload match")


if __name__ == "__main__":
    op, location = sys.argv[1:3]
    if op in ("compile", "package"):
        build_app(op, build.workspace(location, "libravion-trackd-p2."), *sys.argv[3:])
    elif op == "verify":
        verify_pair(Path(location).resolve(), sys.argv[3])
    else:
        raise ValueError("compile|package LAB before|after TAG SHA or verify FOLDER SHA")
