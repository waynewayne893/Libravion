#!/usr/bin/env python3
"""ZCode independent input verification for the Mac foundation freeze candidate.

Read-only. Runs git query commands in the given clone and writes a JSON report.
Expected SHAs come from the Human authorizations (#36 8069816346 / 8069863378,
#31 8069862746), the authorized manifest f6964edb, and the Grok freeze receipt 13c4eeba.

Usage: python3 -I verify_inputs.py --repo <clone> --out <report.json> [--expect-remote]
"""
import argparse
import datetime
import json
import subprocess
import sys

WS02 = "0b3921cd94787d9fb70647e4f31efe06e8a96868"
WS02_CODE = "85d73e9be6ea76250f268c72ae21139b09ee9f46"
P0 = "89a630649308649efb13190694925d9b51aae56d"
P0_CODE = "c708c078435cd3c10d9b44152e58fc4e05d5086c"
TRACK_A = "95c5a41925644280a6f5ed557c225ca99e4df58d"
S_CODE = "9f03336ccc22a48d56df75cbf3e8963a752c9c5e"
MAIN = "264eb751261572f1065780100e576ccc5cc116b0"

T5R3 = "d9ba3d90a0b9961bbc20da5a45cc9c2355a5a62c"
T5R3_CODE = "1886eb550375248292f3eadfb4a144da165840d7"
T6R3 = "9d95fb78d9553d3a587f04504dd214521bac1429"
T6R3_CODE = "5f179740325129358f1a0146d7de030ee5d81c47"
NAV = "a872bb71daf411166b252d9b535fe128a4a070ba"
NAV_TIP = "2bf7e48508e543b1346dbbae30a6673ba3017406"
LAYOUT = "4ccf743b51b36ea0857e3aabfd8b6d01327fd2db"
PERF = "30db910fa5cf0c972f18dbc482238650433791db"
PERSIST = "e481f82f61a663559d49610f544b866f72d9799e"
WIN = "3d4e6f5809cbea232b1624c1f14db00a0eb87c6a"
MAN1 = "5982fe237c67065bb9bdd250f8324f0235682a39"
NAV_PLATFORM = "865a43f60959aeabf1ce823b42145aa57cf8db3e"
PERF_EVIDENCE = "7ecb13188661182faa5a93702bd8496d386dfd67"
PERSIST_WORDING = "8c8b4fa659a8e3536a787ba610506b3ce1c94bef"
WIN_ISOLATION = "48f2bee98717e4b9bf4d486548480afd05fd37be"
MAN2 = "f6964edbd7ec3d866f5cc661defd590d4408a334"
MAN2_TIP = "3d6878892c099cfd1351a495fa193a113706fc8c"
GROK = "13c4eeba3e3e2d2db5445f8645a9608e1ac842be"

MAC001 = "45f8146412e7fe9530387ae5ce80db77e69b9323"
PROVIDER_B2 = "dcb601a58b6261f0df55eeb7c58b15e3e314b5b5"
PROVIDER_RESEARCH = "e9fb3841a87d173d2f02b5063d583fbbc8f60492"
PROVIDER_RESEARCH_R2 = "7afb7f6e43cafcd74902b0cf73d37a69696cfbfb"
PROVIDER_CONTAINMENT = "22b8b43e4d1df266ddaca3f061268a43f419e17e"
PROVIDER_ARCH = "c8e25680b65ed0f30497d8f004ea2e1c73129f50"

# ref -> SHA that the remote branch must point at right now.
REMOTE_BRANCH_TIPS = {
    "main": MAIN,
    "integration/stable-track-a": TRACK_A,
    "agy/macos-p0-baseline-recovery": P0,
    "dsh/stable-s01-ws02-event-state": WS02,
    "agy/stable-s01-ws03a-persistence-r3": T5R3,
    "agy/stable-s01-ws03b-design-shell-r3": T6R3,
    "minimax/macos-provider-stage01-convergence-001": NAV_TIP,
    "minimax/macos-wk002-chip-sizing-001": LAYOUT,
    "minimax/macos-perf-rt001-reducer-001": PERF,
    "minimax/macos-t5-clear-pending-001": PERSIST,
    "minimax/macos-win-qa-scripts-001": WIN,
    "minimax/macos-stage01-final-manifest-001": MAN1,
    "minimax/macos-stage01-final-manifest-002": MAN2_TIP,
    "minimax/macos-win-qa-isolation-002": WIN_ISOLATION,
    "minimax/macos-nav-platform-allowlist-001": NAV_PLATFORM,
    "minimax/macos-perf-evidence-002": PERF_EVIDENCE,
    "minimax/macos-persist-wording-001": PERSIST_WORDING,
    "minimax/macos-provider-trust-fix-001": MAC001,
    "minimax/macos-provider-r2-b2-001": PROVIDER_B2,
    "minimax/macos-provider-r2-b2-research-001": PROVIDER_RESEARCH,
    "minimax/macos-provider-r2-b2-research-r2-001": PROVIDER_RESEARCH_R2,
    "agy/macos-provider-r2-containment-001": PROVIDER_CONTAINMENT,
    "agy/macos-provider-r2-arch-correction-001": PROVIDER_ARCH,
}

# Every commit the verification depends on must exist in the clone as a commit.
KNOWN_COMMITS = {
    "main": MAIN,
    "integration/stable-track-a": TRACK_A,
    "S_CODE (I1 apps tree)": S_CODE,
    "P0 code": P0_CODE,
    "P0 baseline HEAD": P0,
    "WS02 code": WS02_CODE,
    "WS02 HEAD": WS02,
    "T5 R3 code": T5R3_CODE,
    "T5 R3 HEAD": T5R3,
    "T6 R3 code": T6R3_CODE,
    "T6 R3 HEAD": T6R3,
    "navigation candidate (frozen)": NAV,
    "navigation branch tip": NAV_TIP,
    "layout": LAYOUT,
    "perf reducer": PERF,
    "perf evidence": PERF_EVIDENCE,
    "persistence clear_pending": PERSIST,
    "persistence wording": PERSIST_WORDING,
    "Windows scripts": WIN,
    "Windows isolation": WIN_ISOLATION,
    "navigation platform allowlist": NAV_PLATFORM,
    "manifest 001": MAN1,
    "manifest 002 (authorized)": MAN2,
    "manifest 002 tip": MAN2_TIP,
    "Grok freeze evidence": GROK,
    "MAC-001 B-1 (excluded)": MAC001,
    "Provider B-2 (excluded)": PROVIDER_B2,
    "Provider research (excluded)": PROVIDER_RESEARCH,
    "Provider research R2 (excluded)": PROVIDER_RESEARCH_R2,
    "Provider containment (excluded)": PROVIDER_CONTAINMENT,
    "Provider arch correction (excluded)": PROVIDER_ARCH,
}

# (ancestor label, ancestor sha, descendant label, descendant sha)
EXPECTED_ANCESTRY = [
    ("S_CODE", S_CODE, "integration/stable-track-a", TRACK_A),
    ("integration/stable-track-a", TRACK_A, "P0 code", P0_CODE),
    ("P0 code", P0_CODE, "P0 baseline HEAD", P0),
    ("P0 baseline HEAD", P0, "WS02 code", WS02_CODE),
    ("WS02 code", WS02_CODE, "WS02 HEAD", WS02),
    ("WS02 HEAD", WS02, "T5 R3 code", T5R3_CODE),
    ("T5 R3 code", T5R3_CODE, "T5 R3 HEAD", T5R3),
    ("WS02 HEAD", WS02, "T6 R3 code", T6R3_CODE),
    ("T6 R3 code", T6R3_CODE, "T6 R3 HEAD", T6R3),
    ("WS02 HEAD", WS02, "navigation candidate", NAV),
    ("navigation candidate", NAV, "navigation branch tip", NAV_TIP),
    ("T6 R3 HEAD", T6R3, "layout", LAYOUT),
    ("navigation candidate", NAV, "perf reducer", PERF),
    ("perf reducer", PERF, "perf evidence", PERF_EVIDENCE),
    ("navigation candidate", NAV, "navigation platform allowlist", NAV_PLATFORM),
    ("T5 R3 HEAD", T5R3, "persistence clear_pending", PERSIST),
    ("persistence clear_pending", PERSIST, "persistence wording", PERSIST_WORDING),
    ("WS02 HEAD", WS02, "Windows scripts", WIN),
    ("Windows scripts", WIN, "Windows isolation", WIN_ISOLATION),
    ("WS02 HEAD", WS02, "manifest 001", MAN1),
    ("WS02 HEAD", WS02, "manifest 002 (authorized)", MAN2),
    ("manifest 002 (authorized)", MAN2, "manifest 002 tip", MAN2_TIP),
]

# audited combination, in Grok's first-parent order (oldest merge first).
COMBO_ORDER = [
    ("T5 R3", T5R3, WS02),
    ("T6 R3", T6R3, WS02),
    ("layout", LAYOUT, T6R3),
    ("perf evidence", PERF_EVIDENCE, PERF),
    ("navigation platform allowlist", NAV_PLATFORM, NAV),
    ("persistence wording", PERSIST_WORDING, PERSIST),
    ("Windows isolation", WIN_ISOLATION, WIN),
]

EXCLUDED_PROVIDER_HEADS = [
    ("MAC-001 B-1", MAC001),
    ("Provider B-2", PROVIDER_B2),
    ("Provider research", PROVIDER_RESEARCH),
    ("Provider research R2", PROVIDER_RESEARCH_R2),
    ("Provider containment", PROVIDER_CONTAINMENT),
    ("Provider arch correction", PROVIDER_ARCH),
]

EXPECTED_TAGS = {"v0.2.0-preview.2", "v0.2.0-preview.4"}


def git(repo, *args):
    proc = subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError("git %s failed: %s" % (" ".join(args), proc.stderr.strip()))
    return proc.stdout


def is_ancestor(repo, a, b):
    proc = subprocess.run(["git", "-C", repo, "merge-base", "--is-ancestor", a, b],
                          capture_output=True, text=True)
    if proc.returncode not in (0, 1):
        raise RuntimeError(proc.stderr.strip())
    return proc.returncode == 0


def short(sha):
    return sha[:10]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--remote", default="origin")
    args = ap.parse_args()
    repo = args.repo
    report = {
        "schema": "zcode-mac-foundation-input-verification/1",
        "generated_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "repo": repo,
        "checks": [],
    }
    failures = []

    def check(section, name, ok, detail):
        report["checks"].append({"section": section, "name": name, "ok": bool(ok), "detail": detail})
        if not ok:
            failures.append("%s: %s" % (section, name))

    # 1. remote read-back
    ls = {}
    for line in git(repo, "ls-remote", args.remote, "refs/heads/*", "refs/tags/*").splitlines():
        sha, ref = line.split("\t")
        ls[ref] = sha
    report["remote_readback"] = {
        "remote": args.remote,
        "heads": sum(1 for r in ls if r.startswith("refs/heads/")),
        "tags": sorted(r[len("refs/tags/"):] for r in ls if r.startswith("refs/tags/")),
        "refs": {},
    }
    for ref, expected in REMOTE_BRANCH_TIPS.items():
        actual = ls.get("refs/heads/" + ref)
        report["remote_readback"]["refs"][ref] = {"expected": expected, "actual": actual}
        check("remote", ref, actual == expected, "expected %s actual %s" % (expected, actual))
    check("remote", "tag set", set(report["remote_readback"]["tags"]) == EXPECTED_TAGS,
          str(report["remote_readback"]["tags"]))

    # 2. objects
    report["commits"] = {}
    for label, sha in KNOWN_COMMITS.items():
        try:
            typ = git(repo, "cat-file", "-t", sha).strip()
        except RuntimeError as exc:
            typ = "missing: %s" % exc
        entry = {"sha": sha, "type": typ}
        if typ == "commit":
            parts = git(repo, "log", "-1", "--format=%H%x00%P%x00%aI%x00%cI%x00%s", sha).split("\x00")
            entry["parents"] = parts[1].split()
            entry["author_date"] = parts[2]
            entry["committer_date"] = parts[3]
            entry["subject"] = parts[4]
        report["commits"][label] = entry
        check("objects", label, typ == "commit", "%s %s" % (sha, typ))

    # 3. ancestry
    report["ancestry"] = []
    for a_label, a, b_label, b in EXPECTED_ANCESTRY:
        ok = is_ancestor(repo, a, b)
        report["ancestry"].append({"ancestor": a_label, "ancestor_sha": a, "descendant": b_label,
                                   "descendant_sha": b, "is_ancestor": ok})
        check("ancestry", "%s -> %s" % (a_label, b_label), ok, "%s -> %s" % (a, b))
    # main must contain none of the Stage 01 heads; nothing may be merged into main or track-a.
    for label, sha in [("WS02 HEAD", WS02), ("T5 R3 HEAD", T5R3), ("T6 R3 HEAD", T6R3),
                       ("layout", LAYOUT), ("navigation platform allowlist", NAV_PLATFORM)]:
        merged_into_main = is_ancestor(repo, sha, MAIN)
        merged_into_track_a = is_ancestor(repo, sha, TRACK_A)
        check("boundaries", "%s not merged into main" % label, not merged_into_main, sha)
        check("boundaries", "%s not merged into integration/stable-track-a" % label,
              not merged_into_track_a, sha)

    # 4. own changes per combination input, measured against the WS02 base
    report["input_files_vs_ws02"] = {}
    file_sets = {}
    for label, sha, declared_base in COMBO_ORDER:
        files = git(repo, "diff", "--name-only", WS02, sha).splitlines()
        file_sets[label] = set(files)
        own = git(repo, "diff", "--name-status", declared_base, sha).splitlines()
        report["input_files_vs_ws02"][label] = {
            "sha": sha, "declared_base": declared_base,
            "files_vs_ws02": files, "own_changes_vs_declared_base": own,
            "commits_beyond_base": int(git(repo, "rev-list", "--count", "%s..%s" % (declared_base, sha)).strip()),
        }

    # 5. pairwise overlap
    report["overlaps"] = []
    labels = [c[0] for c in COMBO_ORDER]
    for i in range(len(labels)):
        for j in range(i + 1, len(labels)):
            shared = sorted(file_sets[labels[i]] & file_sets[labels[j]])
            if shared:
                report["overlaps"].append({"a": labels[i], "b": labels[j], "files": shared})
    union = set()
    for s in file_sets.values():
        union |= s
    report["union_files_vs_ws02"] = sorted(union)

    # 6. Provider experiments must be absent from every combination input
    report["provider_exclusion"] = []
    for p_label, p_sha in EXCLUDED_PROVIDER_HEADS:
        p_files = set(git(repo, "diff", "--name-only", WS02, p_sha).splitlines())
        for label, sha, _base in COMBO_ORDER:
            beyond = int(git(repo, "rev-list", "--count", "%s..%s" % (WS02, sha)).strip())
            beyond_excluding_provider = int(git(repo, "rev-list", "--count", "%s..%s" % (WS02, sha), "^" + p_sha).split()[0])
            head_is_ancestor = is_ancestor(repo, p_sha, sha)
            shared_files = sorted(file_sets[label] & p_files)
            rec = {"provider": p_label, "provider_sha": p_sha, "input": label, "input_sha": sha,
                   "provider_head_is_ancestor": head_is_ancestor,
                   "commits_beyond_ws02": beyond,
                   "commits_beyond_ws02_not_reachable_from_provider": beyond_excluding_provider,
                   "shared_changed_files_vs_ws02": shared_files}
            report["provider_exclusion"].append(rec)
            check("provider-exclusion", "%s not ancestor of %s" % (p_label, label), not head_is_ancestor, p_sha)
            check("provider-exclusion", "%s shares no commits with %s" % (p_label, label),
                  beyond == beyond_excluding_provider, "%s vs %s" % (beyond, beyond_excluding_provider))
    # provider-touched paths that the combination also changes (informational unless content is identical)
    provider_paths = set()
    for _l, p_sha in EXCLUDED_PROVIDER_HEADS:
        provider_paths |= set(git(repo, "diff", "--name-only", WS02, p_sha).splitlines())
    report["provider_paths_overlapping_combination"] = sorted(provider_paths & union)

    report["failed_checks"] = failures
    report["ok"] = not failures
    with open(args.out, "w") as fh:
        json.dump(report, fh, indent=2)
        fh.write("\n")
    total = len(report["checks"])
    print("checks=%d failed=%d" % (total, len(failures)))
    for f in failures:
        print("FAIL " + f)
    print("union_files_vs_ws02=%d" % len(union))
    for o in report["overlaps"]:
        print("overlap %s x %s: %s" % (o["a"], o["b"], ", ".join(o["files"])))
    print("provider_paths_overlapping_combination=%s" % report["provider_paths_overlapping_combination"])
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
