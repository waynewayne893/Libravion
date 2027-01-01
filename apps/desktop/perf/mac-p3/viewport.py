"""Measure both panel placements without changing the primary signed scenario."""
import json
from statistics import median

from p3pair import HERE, HARNESS, verify
import detail
import summary

PANELS = ("bare", "hosted")


def scenario(key):
    assert key in PANELS
    code = (HARNESS/"Scenario.js").read_text()
    mount = "document.body.appendChild(panel)"
    close = "    lanes.forEach(l => l.root.unmount())"
    assert code.count(mount) == code.count(close) == 1
    if key == "hosted":
        code = code.replace(mount, "one('.alpha2').appendChild(panel)")
    # No inline style overrides. Record bounds after the original timing
    # and HTML check, before React unmounts the four independent roots.
    return code.replace(close, (HERE/"viewport.js").read_text()+"\n"+close)


def summarize(folder, count, *, primary, key):
    expected = json.loads((folder/(primary+"-mac-686.json")).read_text())["ids"]
    captures = folder/(key+"-captures")
    ids = summary.summarize(captures, count)["ids"]
    assert all(ids[k] == expected[k] for k in ("ledger", "html", "beforeSource", "afterSource"))
    rows = []
    stats = {}
    for version in ("before", "after"):
        bundle = folder/(key+"-apps")/version/"Libravion.app"
        exe, body = verify.signed_program(bundle)
        assert ids[version+"Exe"] == exe
        assert body == verify.signed_program(folder/version/"Libravion.app")[1]
        assert (bundle/"Contents/Resources/Scenario.js").read_text() == scenario(key)
        for n in range(1, count + 1):
            raw = json.loads((captures/f"{version}-{n}.json").read_text())
            extra = detail.reduce_phases(raw)
            events = raw["loaded"]["events"]
            by = {v["stage"]:v for v in events}
            assert by["measured"]["statusReads"] >= 2
            for stage, following in (("paced", "burstBegin"), ("burst", "measured")):
                check = stage+"Geometry"
                assert sum(e["stage"] == check for e in events) == 1
                assert by[stage+"Check"]["idx"] <= by[check]["idx"] <= by[following]["idx"]
                panes = by[check]["geometry"]
                assert len(panes) == 4
                for g in panes:
                    assert g["content"] >= g["viewport"] > 0 and g["panel"] > 0
                    assert type(g["tail"]) is bool and type(g["composer"]) is bool
                rows.append(dict(version=version, pair=n, stage=stage, panes=panes,
                                 peakMiB=extra[stage+"PeakMiB"], frameMs=by[stage+"End"]["frameMs"]))
        stats[version] = {}
        for stage in ("paced", "burst"):
            group = [r for r in rows if r["stage"] == stage and r["version"] == version]
            panes = [p for r in group for p in r["panes"]]
            stats[version][stage] = dict(panes=len(panes), tails=sum(p["tail"] for p in panes),
                inputs=sum(p["composer"] for p in panes), panel=median(p["panel"] for p in panes),
                viewport=median(p["viewport"] for p in panes), peakMiB=median(r["peakMiB"] for r in group),
                frameMs=median(r["frameMs"] for r in group))
    return dict(pairs=count, mode=key, ids=ids, trials=rows, stats=stats)
