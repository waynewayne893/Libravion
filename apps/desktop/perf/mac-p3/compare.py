"""P3 reuses the frozen P1 pair and the P2 checks, including both cohorts."""
import json
from pathlib import Path
import plistlib
from statistics import median
import subprocess
import sys

from p3pair import BASE, HERE, ID, P2, verify

sys.path.insert(0, str(P2))  # P1 and P2 both have a report.py.
import detail
import history
import idle
import repeat
import report
import rich

PRIMARY = "p3"
EXTRAS = {
    "idle": (idle, 3), "control": (idle, 3), "history": (history, 8),
    "repeat": (repeat, 3), "rich": (rich, 3),
}


def check_bundles(folder, candidate):
    assert len(candidate) == 40 and candidate != BASE
    assert all(c in "0123456789abcdef" for c in candidate)
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, candidate], cwd=HERE, check=True)
    for role, sha in (("before", BASE), ("after", candidate)):
        bundle = folder/role/"Libravion.app"
        meta = plistlib.loads((bundle/"Contents/Info.plist").read_bytes())
        assert meta["OfflineBenchmarkOnly"] is True and meta["CFBundleIdentifier"] == ID + role
        assert meta["LibravionSourceCommit"] == sha and meta["CFBundleVersion"] == "686"
        verify.signed_program(bundle)


def record(path, data):
    if path.exists():
        assert json.loads(path.read_text()) == data, path.name
    else:
        with path.open("x") as f:
            json.dump(data, f, indent=2, allow_nan=False)
            f.write("\n")


def supplement(folder, key, resume):
    module, count = EXTRAS[key]
    script = module.control_scenario() if key == "control" else module.scenario()
    idle.capture(folder, count, key, script, resume)
    options = dict(baseline=BASE) if key == "rich" else dict(primary=PRIMARY)
    if key == "control":
        options["control"] = True
    result = module.summarize(folder, count, **options)
    record(folder/(key+"-mac-686.json"), result)
    print(key, result.get("stats", result.get("medians")))


def print_checks(data):
    for name, group in (("primary", data), ("confirmation", data["replica"])):
        print(name)
        for v in ("before", "after"):
            rows = [t[v] for t in group["trials"]]
            hits = sum(all(r[k] <= x for k, x in verify.LIMIT.items()) for r in rows)
            gates = sum(median(r[k] for r in rows) <= x for k, x in verify.LIMIT.items())
            print(v, gates + 1, "of 6 including integrity,", hits, "of 8 trials within all limits")


def validate(folder, candidate):
    check_bundles(folder, candidate)
    data = report.validate(folder, candidate, primary=PRIMARY, baseline=BASE)
    assert "repeat" in data and "confirmation" in data and "lookup" not in data
    assert data["ids"]["html"] == json.loads((P2/"p2-mac-686.json").read_text())["ids"]["html"]
    print_checks(data)
    return data


def render(data):
    template = (P2/"view.html.in").read_text()
    # The optional three-way P0 lookup uses different versions and is out of scope here.
    template = template[:template.index('<section class="card" id="lookup"')] + template[template.index('<details class="card" id="repeat"'):]
    template = template[:template.index("if(d.lookup){")] + template[template.index("if(d.repeat){"):]
    template = template.replace("P2", "P3").replace("P1", "P2")
    return report.render(data, template=template)


if __name__ == "__main__":
    command, location, candidate, *options = sys.argv[1:]
    folder = Path(location).resolve()
    assert (command in EXTRAS and options == ["--resume"]) or not options
    if command == "verify":
        text = render(validate(folder, candidate))
        output = folder/"Mac-P3-686.html"
        if output.exists():
            assert text == output.read_text()
        else:
            with output.open("x") as f:
                f.write(text)
    else:
        check_bundles(folder, candidate)
        if command == "phases":
            verify.check(folder, PRIMARY+"-mac-686.json")
            record(folder/"phases-mac-686.json", detail.calculate(folder))
        elif command in EXTRAS:
            supplement(folder, command, bool(options))
        else:
            raise ValueError("phases | idle | control | history | repeat | rich | verify")
