"""Check four-lane pressure across repeated replies in one desktop process."""
import hashlib
import json
from pathlib import Path
from statistics import median
import sys

from pair import HARNESS, verify
from idle import capture
import run
from summary import MIB, ROLES, digest

CYCLES = 5


def scenario():
    source = (HARNESS/"Scenario.js").read_text()
    a = source.index("      await mark('idleBegin')")
    b = source.index("    }\n    check(!background", a)
    return source[:a] + """      await open(0, 'open')
      await pause(120)
      for (const i of [1, 2, 3, 0, 1]) await open(i, 'switch')
      await pause(150)
      for (let n=0;n<""" + str(CYCLES) + """;n++) {
        await mark('cycleStart', { n })
        await streams(true)
        await pause(150)
        await streams(false)
        await mark('cycleEnd', { n })
        await pause(2500)
        await mark('cycleRest', { n })
      }
      await mark('recoveryBegin')
      await pause(6200)
      await mark('recoveryEnd')
""" + source[b:]


def sample(data, digests):
    rows = data["events"]
    ev = {e["stage"]:e for e in rows}
    assert "fail" not in ev and "done" in ev and ev["ready"]["rows"] == 100
    assert set(ev["pids"]["roles"]) == set(ROLES)
    assert not any(ev["starts"]["counts"].values())
    assert not any(e.get("hidden") or e.get("key") for e in rows if e["stage"]!="shell")
    assert ev["done"]["statusReads"] >= 9
    points = data["samples"]
    window = points[ev["ready"]["idx"]:ev["recoveryEnd"]["idx"]+1]
    for (t, a), (u, b) in zip(window, window[1:]):
        assert t < u and all(b[r][0] >= a[r][0] - .05 for r in ROLES)
    def memory(p):
        return sum(p[1][r][2] for r in ROLES)/MIB
    def cpu(a, b):
        (t, s), (u, e) = points[a], points[b]
        return 100*sum(e[k][0]-s[k][0] for k in ROLES)/(u-t)
    order = ["cycleStart", "pacedBegin", "pacedEnd", "pacedCheck", "burstBegin",
             "burstEnd", "burstCheck", "cycleEnd", "cycleRest"]
    observed = [e for e in rows if e["stage"] in order]
    assert [e["stage"] for e in observed] == order*CYCLES
    metrics = []
    for n in range(CYCLES):
        group = {e["stage"]:e for e in observed[len(order)*n:len(order)*(n+1)]}
        assert all(group[k]["n"] == n for k in ("cycleStart","cycleEnd","cycleRest"))
        indexes = [group[k]["idx"] for k in order]
        assert all(a<b for a,b in zip(indexes,indexes[1:]))
        for phase in ("paced","burst"):
            assert digest(group, phase) == digests[phase]
        a, b, c = indexes[0], indexes[-2], indexes[-1]
        assert points[c][0]-points[b][0] >= 2490
        metrics.append(dict(cycle=n+1, peakMiB=round(max(map(memory,points[a:b+1])),4),
                            restMiB=round(memory(points[c]),4), outputCpuPct=round(cpu(a,b),5)))
    p = ev["recoveryBegin"]["idx"]
    q = ev["recoveryEnd"]["idx"]
    assert points[q][0]-points[p][0] >= 6190 and p > observed[-1]["idx"]
    return dict(cycles=metrics, reads=ev["done"]["statusReads"], chunks=CYCLES*1360,
                recoveryCpuPct=round(cpu(p,q),5), recoveryMiB=round(memory(points[q]),4))


def summarize(folder, count, *, primary="p2"):
    ids = json.loads((folder/(primary+"-mac-686.json")).read_text())["ids"]
    assert hashlib.sha256(run.ledger()).hexdigest() == ids["ledger"]
    trials = []
    for v in ("before","after"):
        app = folder/"repeat-apps"/v/"Libravion.app"
        exe, body = verify.signed_program(app)
        assert body == verify.signed_program(folder/v/"Libravion.app")[1]
        assert (app/"Contents/Resources/Scenario.js").read_text() == scenario()
        for n in range(1,count+1):
            raw = json.loads((folder/"repeat-captures"/f"{v}-{n}.json").read_text())
            assert raw["version"] == v and raw["pair"] == n and raw["binarySHA256"] == exe
            assert raw["ledgerSHA256"] == ids["ledger"] and raw["build"] == ids[v+"Source"]
            data = sample(raw["loaded"], ids["html"])
            trials.append(dict(version=v, pair=n, source=raw["build"], **data))
    stats = {}
    for v in ("before","after"):
        rows = [t for t in trials if t["version"]==v]
        values = {k:median(t[k] for t in rows) for k in ("recoveryCpuPct","recoveryMiB")}
        for key in ("peakMiB","restMiB","outputCpuPct"):
            values[key] = [median(t["cycles"][i][key] for t in rows) for i in range(CYCLES)]
        values["highestMiB"] = median(max(c["peakMiB"] for c in t["cycles"]) for t in rows)
        stats[v] = values
    return dict(pairs=count, repeatCount=CYCLES, trials=trials, stats=stats)


if __name__ == "__main__":
    folder = Path(sys.argv[1]).resolve()
    count = int(sys.argv[2])
    capture(folder, count, "repeat", scenario(), sys.argv[3:] == ["--resume"])
    result = summarize(folder, count)
    with (folder/"repeat-mac-686.json").open("x") as f:
        json.dump(result, f, indent=2, allow_nan=False)
        f.write("\n")
    print(result["stats"])
