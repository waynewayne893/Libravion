"""Diagnostic: the same startup, open and selection actions before idle polling."""
from pathlib import Path
import json
import shutil
import statistics
import subprocess
import sys
import run


def prepare(source, destination):
    assert source.resolve() != destination.resolve()
    scenario = Path("Contents/Resources/Scenario.js")
    original = (source/scenario).read_text()
    assert original == Path(__file__).with_name("Scenario.js").read_text()
    assert 'await pause(6200)' in original
    script = original.replace("await pause(6200)", "// No idle delay before first open.")
    a, b = script.index("      await pause(150)"), script.index("    }\n    check(!background")
    script = script[:a] + script[b:]
    assert "await streams(" not in script and "await pause(300)" in script
    subprocess.run(["codesign","--verify","--deep","--strict", source],check=True)
    shutil.copytree(source, destination,ignore=shutil.ignore_patterns("Scenario.js"))
    with (destination/scenario).open("x") as f:
        f.write(script)
    subprocess.run(["codesign","--force","--sign","-","--options","runtime",
                    "--timestamp=none",destination],check=True)


def summarize(root, count):
    trials = []
    for i in range(1,count+1):
        trial = {"pair":i}
        for version in ("before","after"):
            r=json.loads((root/f"{version}-{i}.json").read_text())
            assert r["version"]==version and r["pair"]==i
            ev={x["stage"]:x for x in r["loaded"]["events"]}
            assert not any(ev["starts"]["counts"].values())
            assert ev["ready"]["rows"]==100 and ev["openEnd"]["visible"]
            assert "pacedBegin" not in ev and ev["done"]["statusReads"]==0
            assert 290 <= ev["openBegin"]["at"] - ev["ready"]["at"] <= 450
            assert ev["switchEnd"]["at"]-ev["ready"]["at"] < 2500
            turns=ev["switchEnd"]["turns"]
            assert [t["index"] for t in turns]==[1,2,3,0,1] and all(t["visible"] for t in turns)
            answers = 128 if r["build"] == "eec682757e2f03bd8db85f23a1c63a4a7988f270" else 8
            assert all(t["answers"]==answers for t in turns+[ev["openEnd"]])
            trial[version]={
                "openMs":ev["openEnd"]["frameMs"],
                "openDomMs":ev["openEnd"]["domMs"],
                "openLayoutMs":ev["openEnd"]["layoutMs"],
                "switchMs":statistics.median(t["frameMs"] for t in turns),
                "readyToClickMs":ev["openBegin"]["at"]-ev["ready"]["at"],
            }
        trials.append(trial)
    stats={}
    for k in trials[0]["before"]:
        a,b=[[r[v][k] for r in trials] for v in ("before","after")]
        stats[k]={"before":statistics.median(a),"after":statistics.median(b),
                  "pairedDelta":statistics.median(y-x for x,y in zip(a,b)),
                  "afterLower":sum(y<x for x,y in zip(a,b))}
    return {"stats":stats,"trials":trials}


if __name__=="__main__":
    appdir, packages, root=[Path(x).resolve() for x in sys.argv[1:4]]
    packages.mkdir()
    root.mkdir()
    inputs=run.ledger()
    count=int(sys.argv[4])
    for v in ("before","after"):
        prepare(appdir/v/"Libravion.app",packages/v/"Libravion.app")
    for n in range(count+1):
        for v in (["before","after"] if n%2 else ["after","before"]):
            run.visible_run(packages/v/"Libravion.app",inputs,root,v,n)
        print("valid early pair",n,flush=True)
    result=summarize(root,count)
    with (root/"summary.json").open("x") as f:
        json.dump(result,f,indent=2)
        f.write("\n")
    print(result["stats"])
