"""Supplementary measurements from the original samples. No change to the P1 gates."""
from pathlib import Path
import json
from statistics import median
import sys

from pair import verify
from summary import MIB, ROLES, VERSIONS, summarize


def reduce_phases(raw):
    loaded = raw["loaded"]
    events = {e["stage"]: e for e in loaded["events"]}
    samples = loaded["samples"]
    values = {}

    def span(a, b):
        i, j = (events[key]["idx"] for key in (a, b))
        assert i < j
        return samples[i:j+1]

    def peak(a, b):
        return max(sum(m[r][2] for r in ROLES) for _, m in span(a, b))/MIB

    for k in ("paced", "burst"):
        values[k+"PeakMiB"] = peak(k+"Begin", k+"End")
    values["concurrentPeakMiB"] = max(values["pacedPeakMiB"], values["burstPeakMiB"])
    for key, first, last in (("idle","idleBegin","idleEnd"), ("find","measured","oldest"),
                             ("history","measured","historyCheck")):
        points = span(first, last)
        for role in ROLES:
            ms = points[-1][1][role][0] - points[0][1][role][0]
            assert ms >= 0
            values[key+role.capitalize()+"CpuMs"] = ms
        values[key+"SumMs"] = sum(values[key+role.capitalize()+"CpuMs"] for role in ROLES)
    values["moves"] = sum(s["moves"] for s in events["historyCheck"]["stats"])
    return {k:round(v,4) for k,v in values.items()}


def idle_windows(folder, captures, count, margin=20):
    """Time overlap only. An interval may contain unrelated work."""
    assert captures in ("control-captures", "idle-captures") and margin >= 0
    result = {}
    for v in VERSIONS:
        outside, share = [], []
        for n in range(1, count+1):
            raw = json.loads((folder/captures/f"{v}-{n}.json").read_text())["loaded"]
            ev = {e["stage"]: e for e in raw["events"]}
            a, b = ev["idleBegin"], ev["idleEnd"]
            points = raw["samples"][a["idx"]:b["idx"]+1]
            scale = (b["wallMs"] - a["wallMs"]) / (b["at"] - a["at"])
            spans = []
            for begin, elapsed in b["polls"]:
                start = a["wallMs"] + (begin - a["at"]) * scale
                spans.append((start - margin, start + elapsed*scale + margin))
            total = near = 0
            for (t, p), (u, q) in zip(points, points[1:]):
                cpu = sum(q[k][0]-p[k][0] for k in ROLES)
                total += cpu
                if any(t <= end and u >= start for start, end in spans):
                    near += cpu
            outside.append(total - near)
            share.append(100*near/total)
        result[v] = dict(outsideMs=median(outside), overlapPct=median(share))
    return result


def calculate(folder, captures="captures"):
    assert captures in ("captures", "confirm-captures")
    root = folder/captures
    report = summarize(root, 8)
    rows = []
    for t in report["trials"]:
        n = t["pair"]
        row = {"pair":n}
        for v in VERSIONS:
            row[v] = reduce_phases(json.loads((root/f"{v}-{n}.json").read_text()))
            assert row[v]["concurrentPeakMiB"] <= t[v]["peakFootprintMiB"]
            assert abs(row[v]["idleSumMs"] - t[v]["idleCpuMs"]) < .001
        rows.append(row)
    stats = {}
    for k in rows[0]["before"]:
        a, b = [[row[v][k] for row in rows] for v in VERSIONS]
        m, n = median(a), median(b)
        stats[k] = dict(before=round(m,3), after=round(n,3), afterLower=sum(y<x for x,y in zip(a,b)),
                        pairedDelta=round(median(y-x for x,y in zip(a,b)),3),
                        reductionPct=round(100*(1-n/m),2) if m else None)
    return {"ids":report["ids"], "nPairs":len(rows), "stats":stats, "trials":rows}


if __name__ == "__main__":
    root = Path(sys.argv[1]).resolve()
    verify.check(root, "p2-mac-686.json")
    extra = calculate(root)
    with (root/"phases-mac-686.json").open("x") as f:
        json.dump(extra, f, indent=2, allow_nan=False)
        f.write("\n")
    for k, v in extra["stats"].items():
        print(k, v["before"], v["after"], v["reductionPct"], v["afterLower"])
