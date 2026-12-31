"""Additional idle control. Keep the P1 6.2 s gate unchanged in the main run."""
import hashlib
import json
from pathlib import Path
import shutil
from statistics import median
import subprocess
import sys

from pair import HARNESS, verify
import run

WINDOW_MS = 36200


def scenario():
    source = (HARNESS/"Scenario.js").read_text()
    start = source.index("      await pause(6200)")
    end = source.index("    }\n    check(!background", start)
    return source[:start] + f"""      await pause({WINDOW_MS})
      await mark('idleEnd', {{ polls: performance.getEntriesByName('libravion.status').map(
        entry => [entry.startTime, entry.duration]) }})
""" + source[end:]


def prepare(source, dest, script_text):
    script = Path("Contents/Resources/Scenario.js")
    verify.signed_program(source)
    assert (source/script).read_bytes() == (HARNESS/"Scenario.js").read_bytes()
    shutil.copytree(source, dest, ignore=shutil.ignore_patterns("Scenario.js"))
    with (dest/script).open("x") as f:
        f.write(script_text)
    subprocess.run(["codesign", "--force", "--sign", "-", "--options", "runtime",
                    "--timestamp=none", dest], check=True)
    assert verify.signed_program(source)[1] == verify.signed_program(dest)[1]


def capture(folder, count, key, script, resume=False):
    assert key in ("idle","rich","history") and count > 0
    output = folder/(key+"-captures")
    output.mkdir(exist_ok=resume)
    ledger = run.ledger()
    bundles = {}
    for v in ("before", "after"):
        source = folder/v/"Libravion.app"
        dest = folder/(key+"-apps")/v/"Libravion.app"
        if not resume or not dest.exists():
            prepare(source, dest, script)
        assert verify.signed_program(source)[1] == verify.signed_program(dest)[1]
        assert (dest/"Contents/Resources/Scenario.js").read_text() == script
        bundles[v] = dest
    for n in range(1, count+1):
        for v in (("before","after") if n%2 else ("after","before")):
            capture = output/f"{v}-{n}.json"
            if resume and capture.exists():
                previous = json.loads(capture.read_text())
                assert previous["version"] == v and previous["pair"] == n
                assert previous["binarySHA256"] == verify.signed_program(bundles[v])[0]
                assert previous["ledgerSHA256"] == hashlib.sha256(ledger).hexdigest()
            else:
                run.visible_run(bundles[v], ledger, output, v, n)
        print("valid", key, "pair", n, flush=True)


def measure(folder, count, resume=False):
    capture(folder, count, "idle", scenario(), resume)
    result = summarize(folder, count)
    with (folder/"idle-mac-686.json").open("x") as f:
        json.dump(result, f, indent=2, allow_nan=False)
        f.write("\n")
    print(result["medians"])


def summarize(folder, count):
    trials = []
    ledger = hashlib.sha256(run.ledger()).hexdigest()
    identities = json.loads((folder/"p2-mac-686.json").read_text())["ids"]
    assert identities["ledger"] == ledger
    for v in ("before","after"):
        bundle = folder/"idle-apps"/v/"Libravion.app"
        exe, code = verify.signed_program(bundle)
        assert code == verify.signed_program(folder/v/"Libravion.app")[1]
        assert (bundle/"Contents/Resources/Scenario.js").read_text() == scenario()
        for n in range(1,count+1):
            raw = json.loads((folder/"idle-captures"/f"{v}-{n}.json").read_text())
            assert raw["version"] == v and raw["pair"] == n and raw["binarySHA256"] == exe
            assert raw["ledgerSHA256"] == ledger and raw["build"] == identities[v+"Source"]
            data = raw["loaded"]
            ev = {row["stage"]:row for row in data["events"]}
            assert ev["ready"]["rows"] == 100 and not any(ev["starts"]["counts"].values())
            assert not any(x.get("hidden") or x.get("key") for x in data["events"] if x["stage"]!="shell")
            assert "fail" not in ev and "openBegin" not in ev
            (t, a), (u, b) = [data["samples"][ev[s]["idx"]] for s in ("idleBegin", "idleEnd")]
            reads = ev["idleEnd"]["polls"]
            assert u-t >= WINDOW_MS-10 and ev["done"]["statusReads"] >= len(reads) >= 11
            cpu = {r: b[r][0] - a[r][0] for r in verify.ROLES}
            assert min(cpu.values()) >= 0
            trials.append(dict(version=v, pair=n, source=raw["build"], elapsedMs=round(u-t,3),
                               cpuMs={k:round(x,3) for k,x in cpu.items()},
                               idleCpuPct=round(sum(cpu.values())*100/(u-t),5),
                               reads=len(reads), pollMedianMs=median(d for _,d in reads)))
    return {"windowMs":WINDOW_MS, "pairs":count, "trials":trials,
            "medians":{v: median(t["idleCpuPct"] for t in trials if t["version"]==v)
                       for v in ("before","after")}}


if __name__ == "__main__":
    measure(Path(sys.argv[1]).resolve(), int(sys.argv[2]), sys.argv[3:] == ["--resume"])
