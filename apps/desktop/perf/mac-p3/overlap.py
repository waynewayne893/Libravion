"""Separate collision diagnostic. Never counted in the frozen timed cohorts."""
import hashlib
import json

from p3pair import HERE, HARNESS, verify
import run


def scenario():
    script = (HARNESS/"Scenario.js").read_text()
    start = script.index("      await mark('idleBegin')")
    end = script.index("    }\n    check(!background", start)
    script = script[:start] + "      await overlap()\n" + script[end:]
    return script.replace("  async function run() {",
                          (HERE/"overlap.js").read_text()+"\n  async function run() {")


def summarize(folder, count, *, primary):
    ids = json.loads((folder/(primary+"-mac-686.json")).read_text())["ids"]
    assert ids["ledger"] == hashlib.sha256(run.ledger()).hexdigest()
    trials = []
    for v in ("before", "after"):
        bundle = folder/"overlap-apps"/v/"Libravion.app"
        exe, body = verify.signed_program(bundle)
        assert body == verify.signed_program(folder/v/"Libravion.app")[1]
        assert (bundle/"Contents/Resources/Scenario.js").read_text() == scenario()
        for n in range(1, count+1):
            raw = json.loads((folder/"overlap-captures"/f"{v}-{n}.json").read_text())
            assert raw["pair"] == n and raw["version"] == v and raw["build"] == ids[v+"Source"]
            assert raw["binarySHA256"] == exe and raw["ledgerSHA256"] == ids["ledger"]
            for state in ("empty", "loaded"):
                events = raw[state]["events"]
                ev = {e["stage"]: e for e in events}
                assert not any(e.get("key") or e.get("hidden") for e in events if e["stage"] != "shell")
                assert "done" in ev and "fail" not in ev and not any(ev["starts"]["counts"].values())
                assert ev["ready"]["rows"] == (100 if state == "loaded" else 0)
            action = ev["overlap"]
            assert action["overlap"] is True and action["page"] == 119 and action["statusReads"] >= 1
            assert type(action["manual"]) is bool
            trials.append(dict(version=v, pair=n, manual=action["manual"], source=raw["build"],
                               tickDelayMs=action["delayMs"], statusReads=action["statusReads"]))
    return dict(pairs=count, trials=trials, stats={v: sum(t["manual"] for t in trials if t["version"] == v)
                                                for v in ("before", "after")})
