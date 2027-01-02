"""Reduce the two Track D pairs with the unchanged P1/P2 validators.

On macOS pass the preflight and corrected pair directories to regenerate.
With no arguments recompute the published statistics on any platform.
"""
from pathlib import Path
from statistics import median
import json
import math
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(1, str(HERE.parent / "mac-p1"))
from verify import LIMIT

if not __debug__:
    raise RuntimeError("Assertions are required for capture validation.")


def metrics(values, limit=None):
    assert all(math.isfinite(x) and x >= 0 for x in values)
    stats = dict(median=round(median(values), 5), low=round(min(values), 5),
                 high=round(max(values), 5))
    if limit is not None:
        stats.update(limit=limit, passed=sum(v <= limit for v in values),
                     medianPassed=median(values) <= limit)
    return stats


def summarize(rows):
    # Thresholds always apply to each cohort separately and before rounding.
    assert set(rows) == set(LIMIT)
    assert all(len(v) == 8 for v in rows.values())
    return {key: metrics(rows[key], limit) for key, limit in LIMIT.items()}


def reduce_pair(folder, ids, captures):
    from report import gates
    group = {"visibilityInterruptions": len(list((folder / captures).glob("invalid-*.json")))}
    for version in ("before", "after"):
        rows = [gates(folder, version, n, ids["html"], captures) for n in range(1, 9)]
        values = {k: [row[k] for row, _ in rows] for k in LIMIT}
        group[version] = dict(samples=values, metrics=summarize(values),
                              chunks=sum(v["chunks"] for _, v in rows),
                              turns=sum(v["turns"] for _, v in rows))
    return group


def capture(preflight, candidate):
    import report
    from pair import BASE, verify
    name = "p2-mac-686.json"
    verify.check(preflight, name)
    base = json.loads((preflight / name).read_text())["ids"]
    ids = json.loads((candidate / name).read_text())["ids"]
    assert base["afterSource"] == "0539ea59c7ca3730ca04a761eec207b1a8d830d6"
    assert base["beforeSource"] == ids["beforeSource"] == BASE
    for key in ("ledger", "html", "beforeExe"):
        assert base[key] == ids[key]
    detail = report.validate(candidate, ids["afterSource"])
    assert detail["replica"]["ids"] == detail["ids"] == ids
    data = dict(preflightIds=base, candidateIds=ids, cohorts={
        "preflight": reduce_pair(preflight, base, "captures"),
        "primary": reduce_pair(candidate, ids, "captures"),
        "confirmation": reduce_pair(candidate, ids, "confirm-captures"),
    })
    # Secondary probes have distinct workloads and no pass threshold.
    for kind, fields in (("idle", ("idleCpuPct", "reads", "elapsedMs")),
                         ("rich", ("plainMs", "styledMs", "codeMs", "codePeakMiB")),
                         ("history", ("previousMs", "homeMs", "endMs", "maxDriftPx")),
                         ("repeat", ("recoveryCpuPct", "recoveryMiB", "cycles"))):
        data[kind] = [{k: row[k] for k in fields}
                      for row in detail[kind]["trials"] if row["version"] == "after"]
    return data


def check(data):
    assert set(data["cohorts"]) == {"preflight", "primary", "confirmation"}
    before, after = data["preflightIds"], data["candidateIds"]
    for key in ("ledger", "html", "beforeExe", "beforeSource"):
        assert before[key] == after[key]
    assert before["afterSource"] == "0539ea59c7ca3730ca04a761eec207b1a8d830d6"
    assert before["afterSource"] != after["afterSource"]
    for name, group in data["cohorts"].items():
        for version in ("before", "after"):
            trial = group[version]
            assert trial["metrics"] == summarize(trial["samples"])
            assert (trial["chunks"], trial["turns"]) == (8 * 4 * (100 + 240), 8 * 4 * 128)
            passed = 1 + sum(s["medianPassed"] for s in trial["metrics"].values())
            print(name, version, passed, "of 6")
    assert len(data["idle"]) == len(data["rich"]) == len(data["repeat"]) == 3
    assert len(data["history"]) == 8 and all(len(t["cycles"]) == 5 for t in data["repeat"])
    # Separate observations, never substitute these for the six P2 checks.
    for scene, field in (("idle", "idleCpuPct"), ("rich", "codeMs"),
                         ("history", "maxDriftPx"), ("repeat", "recoveryMiB")):
        print(scene, field, metrics([row[field] for row in data[scene]]))


if __name__ == "__main__":
    if len(sys.argv) == 1:
        check(json.loads((HERE / "readiness-030.json").read_text()))
    elif len(sys.argv) == 4:
        result = capture(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())
        check(result)
        with Path(sys.argv[3]).open("x") as out:
            json.dump(result, out, allow_nan=False, indent=2)
            out.write("\n")
    else:
        raise SystemExit("readiness.py [PREFLIGHT_DIR CANDIDATE_DIR NEW_JSON]")
