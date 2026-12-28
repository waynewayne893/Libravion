"""Compare two manually recorded observations. Never claim independent provenance."""
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from planner import advise, fields, old, require, Blocked


def compare(brief, left, right):
    plan = advise(brief)
    require(brief["review"] == "blind", "NOT_PAIRED")
    for row in (left, right):
        require(fields(row, "binding source_digest session method evidence findings")
                and row["binding"] == plan["binding"]
                and all(old.name(row[k]) for k in ("session", "method", "evidence", "source_digest"))
                and type(row["findings"]) is list
                and len(row["findings"]) == len(brief["criteria"]), "RECEIPT")
        for finding in row["findings"]:
            require(finding is None or (type(finding) is dict and finding
                    and all(old.name(k) and type(v) is int for k, v in finding.items())), "MEASUREMENTS")
    require(left["source_digest"] == right["source_digest"], "SOURCE_DRIFT")
    require(all(left[k] != right[k] for k in ("session", "method", "evidence")), "SHARED_PROVENANCE")
    results = []
    for index, (a, b) in enumerate(zip(left["findings"], right["findings"]), 1):
        if not a or not b or a.keys() != b.keys():
            status = "incomplete"
        elif a != b:
            status = "conflict"
        else:
            status = "agree"
        results.append(dict(criterion=index, status=status))
    return dict(acceptance="pending", review="unverified", dispatch=False, results=results,
                receipt_digests=[old.digest(left), old.digest(right)],
                next_action="human review" if all(r["status"] == "agree" for r in results)
                else "reconcile evidence")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs=3, type=Path, metavar="FILE")
    try:
        docs = []
        for f in parser.parse_args().files:
            require(f.is_file() and f.stat().st_size <= 262144, "INPUT")
            docs.append(json.loads(f.read_text(encoding="utf8"), object_pairs_hook=old.unique))
        report = compare(*docs)
        print(json.dumps(report, indent=2))
        sys.exit(0 if report["next_action"] == "human review" else 1)
    except (Blocked, ValueError, TypeError, OSError, RecursionError) as exc:
        sys.exit(str(exc) if isinstance(exc, Blocked) else "INVALID_INPUT")
