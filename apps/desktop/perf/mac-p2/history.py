"""Measure paging and keyboard navigation separately from the frozen full sweep."""
from pathlib import Path
import hashlib
import json
import math
from statistics import median
import sys

from pair import HERE, HARNESS, verify
from idle import capture
import run


def scenario():
    template = (HARNESS/"Scenario.js").read_text()
    a = template.index("      await mark('idleBegin')")
    b = template.index("    }\n    check(!background", a)
    body = (HERE/"history.js").read_text()
    return (template[:a] + "      await historyActions()\n" + template[b:]).replace(
        "  async function run()", body + "\n  async function run()")


def summarize(folder, count, *, primary="p2"):
    ledger = hashlib.sha256(run.ledger()).hexdigest()
    ids = json.loads((folder/(primary+"-mac-686.json")).read_text())["ids"]
    assert ledger == ids["ledger"]
    timings = ("previousMs", "homeMs", "endMs", "repeatMs")
    trials = []
    for v in ("before","after"):
        app = folder/"history-apps"/v/"Libravion.app"
        exe, code = verify.signed_program(app)
        assert code == verify.signed_program(folder/v/"Libravion.app")[1]
        assert (app/"Contents/Resources/Scenario.js").read_text() == scenario()
        for n in range(1,count+1):
            raw = json.loads((folder/"history-captures"/f"{v}-{n}.json").read_text())
            assert raw["version"] == v and raw["pair"] == n and raw["binarySHA256"] == exe
            assert raw["ledgerSHA256"] == ledger and raw["build"] == ids[v+"Source"]
            rows = raw["loaded"]["events"]
            events = {e["stage"]:e for e in rows}
            assert "fail" not in events and "done" in events and events["ready"]["rows"] == 100
            assert not any(events["starts"]["counts"].values())
            assert not any(e.get("hidden") or e.get("key") for e in rows if e["stage"]!="shell")
            turns = events["historyActions"]["turns"]
            assert [t["index"] for t in turns] == [0,1,2,3]
            assert all(math.isfinite(t[k]) and t[k]>0 for t in turns for k in timings)
            assert all(math.isfinite(t["anchorDriftPx"]) and t["anchorDriftPx"]>=0 for t in turns)
            values = {k:median(t[k] for t in turns) for k in timings}
            trials.append(dict(version=v, pair=n, source=raw["build"], **values,
                               maxDriftPx=max(t["anchorDriftPx"] for t in turns), turns=turns))
    stats = {k:{v:median(t[k] for t in trials if t["version"] == v) for v in ("before","after")}
             for k in timings}
    drift = {v:max(t["maxDriftPx"] for t in trials if t["version"] == v) for v in ("before","after")}
    return dict(pairs=count, trials=trials, stats=stats, maxDriftPx=drift)


if __name__ == "__main__":
    folder = Path(sys.argv[1]).resolve()
    count = int(sys.argv[2])
    capture(folder, count, "history", scenario(), sys.argv[3:] == ["--resume"])
    result = summarize(folder, count)
    with (folder/"history-mac-686.json").open("x") as f:
        json.dump(result, f, indent=2, allow_nan=False)
        f.write("\n")
    print(result["stats"], result["maxDriftPx"])
