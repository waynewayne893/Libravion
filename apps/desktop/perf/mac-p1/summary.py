"""Validate paired captures and reduce per-run counters. Python standard library only."""
import json
from pathlib import Path
import statistics as stats
import sys

ROLES = ("app", "web", "gpu", "net")
VERSIONS = ("before", "after")
MIB = 1024 ** 2


def digest(check, phase):
    start = check[phase+"Begin"]
    end = check[phase+"End"]
    lanes = end["lanes"]
    assert len(lanes)==4 and all(l["firstMs"] is not None for l in lanes)
    assert all(l["chunks"]==(100 if phase=="paced" else 240) for l in lanes)
    assert len(set(l["chars"] for l in lanes))==1
    assert end["domMs"] <= end["frameMs"] and end["at"] >= start["at"]
    return check[phase+"Check"]["digest"]


def reduce_run(record):
    samples = record["loaded"]["samples"]
    events = {}
    for key in ("empty","loaded"):
        rows = record[key]["events"]
        ev = {x["stage"]: x for x in rows}
        assert not any(x.get("hidden") for x in rows if x["stage"]!="shell")
        assert not any(x.get("key") for x in rows if x["stage"]=="window")
        assert ev["ready"]["rows"] == (0 if key=="empty" else 100)
        assert set(ev["pids"]["roles"])==set(ROLES)
        assert "fail" not in ev and "done" in ev and not any(ev["starts"]["counts"].values())
        events[key] = ev
    ev = events["loaded"]
    stop = ev["measured"]["idx"]
    assert stop < ev["oldest"]["idx"] < ev["historyCheck"]["idx"] < ev["done"]["idx"]
    first = ev["ready"]["idx"]
    points = samples[first:stop+1]
    for role in ROLES:
        assert all(s[role] for _,s in points)
        cpu = [s[role][0] for _,s in points]
        assert all(b>=a-0.05 for a,b in zip(cpu,cpu[1:])), (role,"counter reset")
    def value(idx, slot):
        return sum(samples[idx][1][r][slot] for r in ROLES)
    def peak(slot):
        return max(sum(m[r][slot] for r in ROLES) for _,m in points)/MIB
    def cost(a, b):
        i, j = ev[a]["idx"] if a else None, ev[b]["idx"]
        elapsed = samples[j][0] - (samples[i][0] if a else 0)
        ms = value(j,0) - (value(i,0) if a else 0)
        assert ms>=0 and elapsed>0
        return ms, 100*ms/elapsed
    turns = ev["switchEnd"]["turns"]
    assert [x["index"] for x in turns]==[1,2,3,0,1]
    # Only P0 mounted every turn. Either side of a later pair can use P1.
    answers = 128 if record["build"] == "eec682757e2f03bd8db85f23a1c63a4a7988f270" else 8
    assert all(x["answers"]==answers and x["visible"] for x in [ev["openEnd"]]+turns)
    sweep = ev["historyCheck"]["stats"]
    assert sorted(x["index"] for x in sweep)==[0,1,2,3]
    assert all(x["turns"]==128 and x["maxRows"]==answers*2 for x in sweep)
    digests = {p:digest(ev,p) for p in ("paced", "burst")}
    digests["history"] = ev["historyCheck"]["digest"]
    result = {
        "hostOneMinuteLoad": record["loadBeforeHistory"][0],
        "emptyReadyMs": events["empty"]["ready"]["wallMs"],
        "loadedReadyMs": ev["ready"]["wallMs"],
        "openMs": ev["openEnd"]["frameMs"],
        "openDomMs": ev["openEnd"]["domMs"],
        "openLayoutMs": ev["openEnd"]["layoutMs"],
        "openDomToLayoutMs": ev["openEnd"]["layoutMs"] - ev["openEnd"]["domMs"],
        "openLayoutToFrameMs": ev["openEnd"]["frameMs"] - ev["openEnd"]["layoutMs"],
        "switchMs": stats.median(t["frameMs"] for t in turns),
        "switchLayoutMs": stats.median(t["layoutMs"] for t in turns),
        "switchTotalMs": sum(t["frameMs"] for t in turns),
        "wallMs": ev["measured"]["wallMs"],
        "oldestMs": ev["oldest"]["elapsed"],
        "historyCheckedMs": ev["historyCheck"]["wallMs"] - ev["measured"]["wallMs"],
        "historyPeakMiB": max(sum(m[r][2] for r in ROLES) for _,m in samples[stop:ev["historyCheck"]["idx"]+1])/MIB,
        "statusReads": ev["measured"]["statusReads"],
        "peakFootprintMiB": peak(2),
        "peakRssMiB": peak(1),
        "maxSampleGapMs": max(b[0]-a[0] for a,b in zip(points,points[1:])),
    }
    for phase in ("paced","burst"):
        x = ev[phase+"End"]
        result.update({phase+"Ms": x["frameMs"], phase+"ReceiveMs":x["receiveMs"],
                       phase+"Batches":sum(l["batches"] for l in x["lanes"]),
                       phase+"FirstMs":stats.median(l["firstMs"] for l in x["lanes"]),
                       phase+"LastSentMs":max(l["lastSenderUs"] for l in x["lanes"])/1000,
                       phase+"LongFrames":x["longFrames"], phase+"MaxFrameMs":x["largestGap"]})
    result["activeMs"] = sum(result[k] for k in ("loadedReadyMs","openMs","switchTotalMs","pacedMs","burstMs"))
    for stage in ("ready","idleEnd","openEnd","switchEnd","pacedEnd","burstEnd","measured"):
        result[stage+"MiB"] = value(ev[stage]["idx"],2)/MIB
    for phase in ("idle","open","switch","paced","burst"):
        result[phase+"CpuMs"], result[phase+"CpuPct"] = cost(phase+"Begin",phase+"End")
    result["bootCpuMs"], result["bootCpuPct"] = cost(None,"ready")
    result["totalCpuMs"], result["totalCpuPct"] = cost(None,"measured")
    for role in ROLES:
        result[role+"CpuMs"] = samples[stop][1][role][0]
        result[role+"OpenCpuMs"] = (samples[ev["openEnd"]["idx"]][1][role][0] -
                                     samples[ev["openBegin"]["idx"]][1][role][0])
    return {k:round(v,4) for k,v in result.items()},digests


def summarize(root, count, start=1):
    trials = []
    ids = {}
    for pair in range(start,start+count):
        pair_data = {"pair":pair}
        for v in VERSIONS:
            record = json.loads((root/f"{v}-{pair}.json").read_text())
            assert record["version"]==v and record["pair"]==pair
            vals,digests = reduce_run(record)
            for key,val in (("html",digests),("ledger",record["ledgerSHA256"]),
                            (v+"Source",record["build"]),(v+"Exe",record["binarySHA256"])):
                assert ids.setdefault(key,val)==val
            pair_data[v] = vals
        trials.append(pair_data)
    out = {}
    for key in trials[0]["before"]:
        a,b = [[r[v][key] for r in trials] for v in VERSIONS]
        m,n = stats.median(a), stats.median(b)
        out[key] = {"before":round(m,3), "after":round(n,3),
                    "reductionPct":round(100*(1-n/m),2) if m else None,
                    "pairedDelta":round(stats.median(y-x for x,y in zip(a,b)),3),
                    "afterLower":sum(y<x for x,y in zip(a,b)),
                    "beforeRange":[min(a),max(a)], "afterRange":[min(b),max(b)]}
    return {"type":"synthetic offline Mac desktop", "nPairs":count, "ids":ids,"stats":out,"trials":trials}


if __name__=="__main__":
    report=summarize(Path(sys.argv[1]),int(sys.argv[2]))
    with Path(sys.argv[3]).open("x") as f:
        json.dump(report,f,indent=2,allow_nan=False)
        f.write("\n")
    for field,cell in report["stats"].items():
        print(field,cell["before"],cell["after"],cell["reductionPct"],cell["afterLower"])
