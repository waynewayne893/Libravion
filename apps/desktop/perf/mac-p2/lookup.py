"""Which part of the P0 to P1 history cost is still present? Separate balanced comparison."""
from itertools import permutations
from pathlib import Path
import hashlib
import json
import shutil
from statistics import median
import sys

from pair import HARNESS, verify
from idle import prepare
import run

LABELS = ("P0", "P1", "P2")
ORDERS = list(permutations(LABELS))
ORDERS += ORDERS[::-1]


def scenario():
    source = (HARNESS/"Scenario.js").read_text()
    a = source.index("      await mark('idleBegin')")
    b = source.index("    }\n    check(!background", a)
    return source[:a] + """      await mark('openBegin')
      await mark('openEnd', await open(1, 'open'))
      await pause(120)
      await mark('lookupBegin')
      await oldest()
      await mark('returned')
""" + source[b:]


def expected(folder):
    ids = json.loads((folder/"p2-mac-686.json").read_text())["ids"]
    prior = json.loads((HARNESS/"p1-mac-686.json").read_text())["ids"]
    assert ids["ledger"] == prior["ledger"] == hashlib.sha256(run.ledger()).hexdigest()
    return {"P0": ("lookup-p0", prior["beforeSource"], prior["beforeExe"]),
            "P1": ("before", ids["beforeSource"], ids["beforeExe"]),
            "P2": ("after", ids["afterSource"], ids["afterExe"])}


def version(label):
    return "after" if label == "P2" else "before"


def summarize(folder):
    ids = expected(folder)
    ledger = hashlib.sha256(run.ledger()).hexdigest()
    trials = []
    for label, (src, sha, exe) in ids.items():
        original = folder/src/"Libravion.app"
        app = folder/"lookup-apps"/label/"Libravion.app"
        primary, common = verify.signed_program(original)
        signed, code = verify.signed_program(app)
        assert primary == exe and common == code
        assert (app/"Contents/Resources/Scenario.js").read_text() == scenario()
        v = version(label)
        for n, order in enumerate(ORDERS, 1):
            path = folder/"lookup-captures"/label/f"{v}-{n}.json"
            raw = json.loads(path.read_text())
            assert raw["version"] == v and raw["pair"] == n and raw["binarySHA256"] == signed
            assert raw["ledgerSHA256"] == ledger and raw["build"] == sha
            for run_key, rows in (("empty",0), ("loaded",100)):
                data = raw[run_key]
                ev = {e["stage"]:e for e in data["events"]}
                assert "fail" not in ev and "done" in ev and ev["ready"]["rows"] == rows
                assert not any(ev["starts"]["counts"].values())
                assert not any(e.get("hidden") or e.get("key") for e in data["events"] if e["stage"] != "shell")
            opened = ev["openEnd"]
            assert opened["visible"] and opened["index"] == 1
            assert opened["answers"] == (128 if label == "P0" else 8)
            assert opened["idx"] < ev["lookupBegin"]["idx"] < ev["oldest"]["idx"] < ev["returned"]["idx"]
            start = data["samples"][ev["lookupBegin"]["idx"]][1]
            end = data["samples"][ev["oldest"]["idx"]][1]
            cpu = sum(end[k][0] - start[k][0] for k in verify.ROLES)
            first, find = opened["frameMs"], ev["oldest"]["elapsed"]
            assert min(cpu, first, find) > 0
            trials.append(dict(version=label, source=sha, group=n, order=order.index(label)+1,
                               openMs=first, findMs=find, activeMs=first+find, findCpuMs=round(cpu,4)))
    metrics = ("openMs", "findMs", "activeMs", "findCpuMs")
    stats = {k:{label:median(t[k] for t in trials if t["version"] == label) for label in LABELS} for k in metrics}
    return dict(groups=len(ORDERS), trials=trials, stats=stats)


def measure(folder, baseline, resume):
    ids = expected(folder)
    reference = folder/"lookup-p0"/"Libravion.app"
    assert verify.signed_program(baseline)[0] == ids["P0"][2]
    if not resume or not reference.exists():
        shutil.copytree(baseline, reference)
    apps = {}
    for label, (src, _, expected_hash) in ids.items():
        original = folder/src/"Libravion.app"
        exe, body = verify.signed_program(original)
        assert exe == expected_hash
        app = folder/"lookup-apps"/label/"Libravion.app"
        if not resume or not app.exists():
            prepare(original, app, scenario())
        assert verify.signed_program(app)[1] == body
        assert (app/"Contents/Resources/Scenario.js").read_text() == scenario()
        apps[label] = app
        (folder/"lookup-captures"/label).mkdir(parents=True, exist_ok=resume)

    ledger = run.ledger()
    for n, order in enumerate(ORDERS, 1):
        for label in order:
            v = version(label)
            out = folder/"lookup-captures"/label
            if resume and (out/f"{v}-{n}.json").exists():
                continue
            run.visible_run(apps[label], ledger, out, v, n)
        print("valid lookup group", n, *order, flush=True)
    result = summarize(folder)
    with (folder/"lookup-mac-686.json").open("x") as f:
        json.dump(result, f, indent=2, allow_nan=False)
        f.write("\n")
    print(result["stats"])


if __name__ == "__main__":
    folder = Path(sys.argv[1]).resolve()
    if sys.argv[2:] == ["--verify"]:
        report = summarize(folder)
        assert report == json.loads((folder/"lookup-mac-686.json").read_text())
        print(report["stats"])
    elif len(sys.argv) == 3 or sys.argv[3:] == ["--resume"]:
        measure(folder, Path(sys.argv[2]).resolve(), len(sys.argv) == 4)
    else:
        raise ValueError("usage: lookup.py FOLDER P0_APP [--resume] or lookup.py FOLDER --verify")
