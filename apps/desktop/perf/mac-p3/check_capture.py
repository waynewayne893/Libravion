"""Negative checks on private in-memory copies of a complete primary capture."""
from copy import deepcopy
import json
from pathlib import Path
import sys

from compare import check_workload


def exercise(raw):
    check_workload(raw)
    for defect in ("moves", "chars", "duplicate", "chunks", "order", "render",
                   "duration", "index", "clock", "footprint", "counter"):
        trial = deepcopy(raw)
        loaded = trial["loaded"]
        events = loaded["events"]
        by = {e["stage"]: e for e in events}
        points = loaded["samples"]
        mid = (by["oldest"]["idx"] + by["historyCheck"]["idx"]) // 2
        assert by["oldest"]["idx"] < mid < by["historyCheck"]["idx"]
        if defect == "moves":
            by["historyCheck"]["stats"][1]["moves"] -= 1
        elif defect == "chars":
            by["burstEnd"]["lanes"][0]["chars"] = 0
        elif defect == "duplicate":
            events.insert(events.index(by["burstBegin"]), by["burstBegin"])
        elif defect == "chunks":
            by["pacedEnd"]["lanes"][1]["chunks"] = 0
        elif defect == "order":
            by["historyCheck"]["stats"][2]["index"] = 1
        elif defect == "render":
            by["pacedEnd"]["lanes"][0]["batches"] = 0
        elif defect == "duration":
            by["idleEnd"]["at"] = by["idleBegin"]["at"] + 5200
        elif defect == "index":
            by["switchEnd"]["idx"] = by["burstEnd"]["idx"]
        elif defect == "clock":
            points[mid][0] = points[mid - 1][0] - 1
        elif defect == "footprint":
            points[mid][1]["web"][2] = 0
        elif defect == "counter":
            points[mid - 1][1]["gpu"][0] = points[mid][1]["gpu"][0] + 1
        try:
            check_workload(trial)
        except AssertionError:
            continue
        raise AssertionError(f"Accepted invalid {defect}")
    # Changing only a trial's label must never turn its process counters
    # into a new observation, including across the independent repeats.
    seen = set()
    check_workload(raw, seen)
    relabeled = deepcopy(raw)
    relabeled["pair"] = raw["pair"] % 8 + 1
    try:
        check_workload(relabeled, seen)
    except AssertionError:
        return
    raise AssertionError("Accepted replayed process samples")


if __name__ == "__main__":
    for path in sys.argv[1:]:
        exercise(json.loads(Path(path).read_text()))
        print(Path(path).name, "original accepted, all 11 changes and counter replay rejected")
