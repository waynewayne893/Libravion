"""Cross-check the isolated app pairs, then generate a local-only interactive comparison."""
import json
from pathlib import Path
from statistics import median
import sys

import detail
import history
import idle
import lookup
import repeat
import rich
from pair import HERE, HARNESS, verify_pair, verify
from summary import VERSIONS, ROLES, MIB, summarize


def gates(folder, version, n, digests, captures="captures"):
    raw = json.loads((folder/captures/f"{version}-{n}.json").read_text())["loaded"]
    ev = {e["stage"]:e for e in raw["events"]}
    def cpu(key):
        (a, s), (b, t) = [raw["samples"][ev[key+x]["idx"]] for x in ("Begin","End")]
        return 100*sum(t[r][0]-s[r][0] for r in ROLES)/(b-a)
    span = raw["samples"][ev["ready"]["idx"]:ev["measured"]["idx"]+1]
    counts = {key: [lane["chunks"] for lane in ev[key+"End"]["lanes"]] for key in ("paced", "burst")}
    turns = [s["turns"] for s in ev["historyCheck"]["stats"]]
    assert counts == {"paced": [100]*4, "burst": [240]*4} and turns == [128]*4
    assert {p: ev[p+"Check"]["digest"] for p in ("paced","burst","history")} == digests
    verified = dict(chunks=sum(map(sum,counts.values())), turns=sum(turns))
    return dict(openMs=ev["openEnd"]["frameMs"],
                switchMs=median(t["frameMs"] for t in ev["switchEnd"]["turns"]),
                peakFootprintMiB=max(sum(p[r][2] for r in ROLES)/MIB for _,p in span),
                idleCpuPct=cpu("idle"), pacedCpuPct=cpu("paced")), verified


def confirmation(folder, primary):
    # The repeat uses the very same signed pair. Validate the warm-up too,
    # but never mix it into either cohort or move the original thresholds.
    name = "confirm-captures"
    second = json.loads((folder/"confirm-mac-686.json").read_text())
    assert second == summarize(folder/name, 8) and second["ids"] == primary["ids"]
    for v in VERSIONS:
        for n in range(9):
            raw = json.loads((folder/name/f"{v}-{n}.json").read_text())
            assert raw["pair"] == n and raw["version"] == v
            assert raw["binarySHA256"] == primary["ids"][v+"Exe"]
            assert raw["build"] == primary["ids"][v+"Source"]
            assert raw["ledgerSHA256"] == primary["ids"]["ledger"]
            ev = {e["stage"]:e for e in raw["loaded"]["events"]}
            assert ev["measured"]["statusReads"] >= 2
            exact, _ = gates(folder, v, n, primary["ids"]["html"], name)
            if n:
                row = second["trials"][n-1][v]
                assert all(abs(row[k]-x) < .00006 for k,x in exact.items())
                row.update(exact)
    return {k:{v:[median(t[v][k] for t in rows) for rows in
                   (primary["trials"], second["trials"], primary["trials"]+second["trials"])]
               for v in VERSIONS}
            for k in second["stats"]}


def idle_segments(folder, runs):
    # Split the long control at its first sample at or after 6.2 s.
    # The primary 6.2 s measurement always uses its own exact markers.
    phases = {}
    for version in VERSIONS:
        first, rest, counts = [], [], []
        for n in range(1, runs + 1):
            raw = json.loads((folder/"idle-captures"/f"{version}-{n}.json").read_text())["loaded"]
            events = {e["stage"]:e for e in raw["events"]}
            points = raw["samples"][events["idleBegin"]["idx"]:events["idleEnd"]["idx"]+1]
            def cpu(start, end):
                (a, s), (b, t) = start, end
                return 100*sum(t[r][0]-s[r][0] for r in ROLES)/(b-a)
            split = next(p for p in points if p[0]-points[0][0] >= idle.CONTROL_MS)
            first.append(cpu(points[0], split))
            rest.append(cpu(split, points[-1]))
            counts.append(len(events["idleEnd"]["polls"]))
        phases[version] = dict(first=median(first), rest=median(rest), reads=counts)
    return phases


def validate(folder, candidate):
    def read(name):
        return json.loads((folder/(name+"-mac-686.json")).read_text())
    verify_pair(folder, candidate)
    report = read("p2")
    phases = read("phases")
    assert phases == detail.calculate(folder) and phases["ids"] == report["ids"]
    assert not (phases["stats"].keys() & report["stats"].keys())
    report["stats"].update(phases["stats"])
    for row, extra in zip(report["trials"], phases["trials"]):
        assert row["pair"] == extra["pair"]
        for v in VERSIONS:
            row[v].update(extra[v])
            # Use full-precision values for the thresholds, including borderline observations.
            exact, verified = gates(folder, v, row["pair"], report["ids"]["html"])
            for k, x in exact.items():
                assert abs(x-row[v][k]) < .00006
            row[v].update(exact)
            row[v]["verified"] = verified
    report["limits"] = verify.LIMIT
    # Avoid rounding a median to three decimals and then rounding it again
    # for display. The gate values above retain the raw samples' precision.
    for k in report["stats"]:
        for v in VERSIONS:
            report["stats"][k][v] = median(t[v][k] for t in report["trials"])
    report["early"] = read("early")["stats"]
    for kind, calculate, count in (("idle",idle.summarize,3),
                                   ("control",lambda path,n: idle.summarize(path,n,control=True),3),
                                   ("rich",rich.summarize,3),
                                   ("history",history.summarize,8)):
        extra = read(kind)
        assert extra == calculate(folder, count)
        for t in extra["trials"]:
            assert t["source"] == report["ids"][t["version"]+"Source"]
        report[kind] = extra
    report["segments"] = idle_segments(folder, report["idle"]["pairs"])
    if (folder/"lookup-captures").is_dir() or (folder/"lookup-mac-686.json").exists():
        report["lookup"] = read("lookup")
        assert report["lookup"] == lookup.summarize(folder)
    if (folder/"repeat-captures").is_dir() or (folder/"repeat-mac-686.json").exists():
        report["repeat"] = read("repeat")
        assert report["repeat"] == repeat.summarize(folder, 3)
    if (folder/"confirm-captures").is_dir() or (folder/"confirm-mac-686.json").exists():
        report["confirmation"] = confirmation(folder, report)
    return report


def render(report):
    data = json.dumps(report, separators=(",",":"), allow_nan=False).replace("<","\\u003c")
    style = (HARNESS/"view.html.in").read_text().split("<style>")[1].split("</style>")[0]
    return (HERE/"view.html.in").read_text().replace("@@STYLE@@",style).replace("@@DATA@@",data)


if __name__ == "__main__":
    root = Path(sys.argv[1]).resolve()
    report = validate(root, sys.argv[2])
    output = root/"Mac-P2-686.html"
    body = render(report)
    if output.exists():
        assert output.read_text() == body
    else:
        with output.open("x") as f:
            f.write(body)
    print("Metrics, code identity, early, idle, history navigation, rich text and HTML verified.")
