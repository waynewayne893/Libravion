"""Validate local, on-demand math and syntax chunks in the actual offline WebView."""
from pathlib import Path
import hashlib
import json
from statistics import median
import sys

from pair import BASE, HERE, HARNESS, verify
from idle import capture
import run


def scenario():
    source = (HARNESS/"Scenario.js").read_text()
    start = source.index("      await mark('idleBegin')")
    end = source.index("    }\n    check(!background", start)
    rich = (HERE/"rich.js").read_text()
    return (source[:start] + "      await rich()\n" + source[end:]).replace(
        "  async function run()", rich + "\n  async function run()")


def summarize(folder, count, *, baseline=BASE):
    ledger = hashlib.sha256(run.ledger()).hexdigest()
    trials = []
    digests = set()
    code_digests = set()
    for v in ("before", "after"):
        bundle = folder/"rich-apps"/v/"Libravion.app"
        exe, code = verify.signed_program(bundle)
        assert code == verify.signed_program(folder/v/"Libravion.app")[1]
        assert (bundle/"Contents/Resources/Scenario.js").read_text() == scenario()
        for n in range(1,count+1):
            raw = json.loads((folder/"rich-captures"/f"{v}-{n}.json").read_text())
            assert raw["version"] == v and raw["pair"] == n and raw["binarySHA256"] == exe
            assert raw["ledgerSHA256"] == ledger and (raw["build"] == baseline) == (v == "before")
            rows = raw["loaded"]["events"]
            ev = {x["stage"]: x for x in rows}
            assert ev["ready"]["rows"] == 100 and not any(ev["starts"]["counts"].values())
            assert not any(x.get("hidden") or x.get("key") for x in rows if x["stage"]!="shell")
            assert "fail" not in ev and "done" in ev
            e = ev["richEnd"]
            assert 0 <= e["plainMs"] <= e["styledMs"]
            assert len(e["digest"]) == 64 and len(e["sizes"]) == len(e["terminalSizes"]) == 4
            assert all(min(size)>0 for size in e["sizes"]+e["terminalSizes"])
            digests.add(e["digest"])
            begin, end = ev["codeBegin"], ev["codeEnd"]
            assert end["lanes"] == 4 and end["revisions"] == 16 and len(end["codeDigest"]) == 64
            code_digests.add(end["codeDigest"])
            samples = raw["loaded"]["samples"][begin["idx"]:end["idx"]+1]
            peak = max(sum(point[k][2] for k in verify.ROLES) for _,point in samples)/1048576
            trials.append(dict(version=v, pair=n, source=raw["build"], plainMs=e["plainMs"],
                               styledMs=e["styledMs"], sizes=e["sizes"], terminalSizes=e["terminalSizes"],
                               codeMs=round(end["wallMs"]-begin["wallMs"],3), codePeakMiB=round(peak,3)))
    assert len(digests) == len(code_digests) == 1
    stats = {k:{v:median(t[k] for t in trials if t["version"]==v) for v in ("before","after")}
             for k in ("plainMs","styledMs","codeMs","codePeakMiB")}
    return dict(pairs=count, digest=digests.pop(), codeDigest=code_digests.pop(), trials=trials, stats=stats)


if __name__ == "__main__":
    folder = Path(sys.argv[1]).resolve()
    count = int(sys.argv[2])
    capture(folder, count, "rich", scenario(), sys.argv[3:] == ["--resume"])
    result = summarize(folder, count)
    with (folder/"rich-mac-686.json").open("x") as f:
        json.dump(result, f, indent=2, allow_nan=False)
        f.write("\n")
    print(result["stats"])
