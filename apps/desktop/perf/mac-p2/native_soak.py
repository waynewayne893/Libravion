"""Run just the two opt-in offline native trials on macOS, never a live probe."""
from pathlib import Path
from statistics import median
import hashlib
import json
import os
import re
import subprocess as sp
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "mac-p1"))
from run import usage

TESTS = {
    "cycles": "native_preview::tests::native_onboarding_soak",
    "idle": "provider_driver::tests::session_checks::four_peer_idle_and_recovery",
}
HOST = HERE.parents[1] / "src-tauri"


def executable():
    if not __debug__ or not Path(os.environ["CARGO_TARGET_DIR"]).is_absolute():
        raise RuntimeError("Use an isolated absolute CARGO_TARGET_DIR and enable assertions.")
    result = sp.check_output(["cargo", "test", "--locked", "--offline", "--bin", "Libravion",
                              "--no-run", "--message-format=json"], cwd=HOST, text=True)
    paths = [item["executable"] for item in map(json.loads, result.splitlines())
             if item.get("executable") and item["target"]["name"] == "Libravion" and item["profile"]["test"]]
    assert len(paths) == 1
    exe = Path(paths[0]).resolve()
    assert Path(os.environ["CARGO_TARGET_DIR"]).resolve() in exe.parents
    tests = sp.check_output([exe, "--ignored", "--list"], text=True).splitlines()
    assert all(name + ": test" in tests for name in TESTS.values())
    return exe


def sample(pid):
    # Only direct synthetic children of our own test host, no process arguments.
    children = sp.run(["/usr/bin/pgrep", "-P", str(pid)], text=True, capture_output=True)
    if children.returncode not in (0, 1):
        raise RuntimeError("Unable to count test children")
    ids = [int(p) for p in children.stdout.split()]
    resident = usage(pid)
    peers = [usage(p) for p in ids]
    if resident is None or None in peers:
        return None  # a peer disappeared during the sample
    return dict(children=len(ids), hostMiB=resident[2]/2**20,
                peersMiB=sum(item[2] for item in peers)/2**20)


def spread(values):
    return dict(low=round(min(values), 3), median=round(median(values), 3), high=round(max(values), 3),
                first=round(values[0], 3), last=round(values[-1], 3))


def main():
    exe = executable()
    out = Path(tempfile.mkdtemp(prefix="libravion-d-soak-"))
    print("isolated trial", out, flush=True)
    summary = {"testBinarySha256": hashlib.sha256(exe.read_bytes()).hexdigest()}
    samples = {k: [] for k in TESTS}
    processes = {}
    start = time.monotonic()
    for label, name in TESTS.items():
        tmp = out / label
        tmp.mkdir()
        with (out / (label + ".log")).open("x") as log:
            processes[label] = sp.Popen([exe, "--ignored", "--exact", name, "--nocapture"],
                env=dict(os.environ, TMPDIR=str(tmp), LIBRAVION_DATA_ROOT=str(tmp / "data")),
                cwd=HOST, stdout=log, stderr=sp.STDOUT)
    with (out / "samples.jsonl").open("x") as log:
        while any(p.poll() is None for p in processes.values()):
            elapsed = time.monotonic() - start
            for label, proc in processes.items():
                if proc.poll() is not None:
                    continue
                row = sample(proc.pid)
                if row is not None:
                    print(json.dumps(dict(test=label, seconds=round(elapsed, 3), **row)), file=log, flush=True)
                    if 5 <= elapsed < 1800:
                        samples[label].append(row)
            time.sleep(5)
    for label, proc in processes.items():
        text = (out / (label + ".log")).read_text()
        assert proc.wait() == 0 and "test result: ok. 1 passed" in text, label
        rows = samples[label]
        summary[label] = dict(samples=len(rows), **{k: spread([r[k] for r in rows])
                               for k in ("children", "hostMiB", "peersMiB")})
        if label == "cycles":
            cycles, recovered = re.findall(r"cycles=(\d+) recovered=(\d+)", text)[-1]
            summary[label].update(cycles=int(cycles), recovered=int(recovered))
        else:
            seconds = int(re.findall(r"idle_seconds=(\d+)", text)[-1])
            assert seconds >= 1800
            summary[label]["idleSeconds"] = seconds
            assert "lanes=4 prompts=8 cancelled=4 completed=3 unknown=1 resumes=3 resends=0" in text
            summary[label]["allFourObserved"] = all(r["children"] == 4 for r in rows)
    summary["elapsedSeconds"] = round(time.monotonic() - start, 1)
    with (out / "summary.json").open("x") as log:
        json.dump(summary, log, indent=2)
    print(json.dumps(summary))


if __name__ == "__main__":
    main()
