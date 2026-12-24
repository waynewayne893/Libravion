#!/usr/bin/python3
"""MAC-TD-007 contract probe.

Reads the runtime rows captured by the synthetic reproduction and decides
whether the atomicity contract of PROVIDER-R2-LIFECYCLE-CONTRACT.md 5.5 is
violated.

Contract under test:
  * descendants and lease must be settled by one transaction (C-4, I-25)
  * when the commit does not reach the expected result, descendants must not
    stay at KNOWN_SET_EXITED (C-3)

Exit code 0: no violation in the captured rows.
Exit code 1: at least one captured row violates the contract.
Exit code 2: usage error.
"""
import json
import sys

KNOWN_SET_EXITED = "KNOWN_SET_EXITED"


def main(path):
    rows = []
    with open(path, encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    if not rows:
        print("FAIL: no captured row was provided")
        return 1
    violations = 0
    for row in rows:
        lease = row.get("lease")
        descendants = row.get("descendants")
        if lease != "HELD" and descendants == KNOWN_SET_EXITED:
            violations += 1
            print(
                "VIOLATION mode={mode} lease={lease} descendants={descendants} "
                "reason={reason} root={root} grp={grp} pipes={pipes} "
                "request_rows={request_rows} request_business={request_business}".format(
                    **row
                )
            )
        else:
            print(
                "OK mode={0} lease={1} descendants={2}".format(
                    row.get("mode"), lease, descendants
                )
            )
    if violations:
        print(
            "FAIL: {0} of {1} captured rows violate the atomicity contract".format(
                violations, len(rows)
            )
        )
        return 1
    print("PASS: {0} captured rows satisfy the atomicity contract".format(len(rows)))
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("usage: mac_td_007_verify.py <captured-rows.jsonl>")
        sys.exit(2)
    sys.exit(main(sys.argv[1]))
