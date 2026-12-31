"""Independent cross-check of the six gates using only standard library and saved samples."""
import hashlib
import json
from pathlib import Path
from statistics import median
import sys

import summary

ROLES = ("app", "web", "gpu", "net")
LIMIT = {"openMs": 80, "switchMs": 60, "peakFootprintMiB": 400, "idleCpuPct": .7, "pacedCpuPct": 40}


def check(folder):
    report = json.loads((folder/"p1-mac-686.json").read_text())
    assert report["nPairs"] == 8
    assert report == summary.summarize(folder/"captures", 8)
    samples = {v: {k: [] for k in LIMIT} for v in ("before","after")}
    digests = {}
    for v, values in samples.items():
        bundle = folder/v/"Libravion.app/Contents"
        exe = hashlib.sha256((bundle/"MacOS/Libravion").read_bytes()).hexdigest()
        assert (bundle/"Resources/Scenario.js").read_bytes() == Path(__file__).with_name("Scenario.js").read_bytes()
        for n in range(9):
            raw = json.loads((folder/"captures"/f"{v}-{n}.json").read_text())
            assert raw["binarySHA256"] == exe and raw["ledgerSHA256"] == report["ids"]["ledger"]
            assert raw["build"] == report["ids"][v+"Source"]
            ev = {x["stage"]:x for x in raw["loaded"]["events"]}
            assert ev["measured"]["statusReads"] >= 2
            assert [x["index"] for x in ev["switchEnd"]["turns"]] == [1,2,3,0,1]
            for phase,chunks in (("paced",100),("burst",240),("history",None)):
                digest = ev[phase+"Check"]["digest"]
                assert len(digest) == 64 and digests.setdefault(phase,digest) == digest
                if chunks is None:
                    assert sum(x["turns"] for x in ev["historyCheck"]["stats"]) == 512
                else:
                    assert [x["chunks"] for x in ev[phase+"End"]["lanes"]] == [chunks]*4
            if not n:
                continue
            points = raw["loaded"]["samples"]
            def cpu(phase):
                t, a = points[ev[phase+"Begin"]["idx"]]
                u, b = points[ev[phase+"End"]["idx"]]
                return 100 * sum(b[k][0] - a[k][0] for k in ROLES) / (u-t)
            memory = [sum(sample[k][2] for k in ROLES)/1048576
                      for _,sample in points[ev["ready"]["idx"]:ev["measured"]["idx"]+1]]
            values["openMs"].append(ev["openEnd"]["frameMs"])
            values["switchMs"].append(median(turn["frameMs"] for turn in ev["switchEnd"]["turns"]))
            values["idleCpuPct"].append(cpu("idle"))
            values["pacedCpuPct"].append(cpu("paced"))
            values["peakFootprintMiB"].append(max(memory))
    assert digests == report["ids"]["html"]
    passed = 1
    for metric, limit in LIMIT.items():
        a,b = (median(samples[v][metric]) for v in ("before","after"))
        for v,value in (("before",a), ("after",b)):
            assert abs(value-report["stats"][metric][v]) < .0006
        passed += b <= limit
        print(metric,round(a,4),round(b,4),limit,"PASS" if b<=limit else "MISS",
              sum(x<=limit for x in samples["after"][metric]),"of 8")
    print("integrity PASS")
    print(passed, "of 6 gates passed")


if __name__ == "__main__":
    check(Path(sys.argv[1]).resolve())
