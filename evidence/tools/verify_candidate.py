#!/usr/bin/env python3
"""ZCode independent structural verification of the Mac foundation freeze candidate.

Read-only with respect to every remote and every existing ref. It only runs git
query commands in the clone, plus one throwaway worktree under <workspace>/run
for the alternate-order reconstruction (removed afterwards).

What it establishes, independently of the builder's receipt:

  remote      the candidate branch points at the fixed candidate SHA; protected
              and frozen refs are unchanged; the candidate is contained by its
              own branch only; no new tags
  structure   the candidate is one docs commit on top of a chain of exactly
              seven two-parent --no-ff merges with the expected ordered heads
  replay      every recorded merge equals a clean automatic merge of its own
              parents (git merge-tree --write-tree), so no manual conflict
              resolution or extra edit is hidden in any merge commit
  parity      the code tree equals the reference tree reconstructed by this
              node BEFORE the candidate was delivered, and equals the result of
              merging the same inputs in other orders
  provenance  WS02..code touches exactly the union of the inputs' files; every
              file is carried verbatim from the input that owns it, except the
              single three-way merged file, which is recomputed here
  commits     the commit set of WS02..code is exactly the inputs' commits plus
              the seven merge commits: nothing else, no Provider experiment
  exclusion   no Provider / manifest / follow-up head is an ancestor; Provider
              file paths and identifiers are absent
  gates       security-relevant config files are byte-identical to WS02 and the
              documented window, navigation, updater and Windows gates are present
  archive     the builder's archived files verify against their SHA256SUMS and
              contain no private paths

Usage: python3 -I verify_candidate.py --repo <clone> --work <run-dir> --out <report.json>
"""
import argparse
import datetime
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys

WS02 = "0b3921cd94787d9fb70647e4f31efe06e8a96868"
T5R3 = "d9ba3d90a0b9961bbc20da5a45cc9c2355a5a62c"
TRACK_A = "95c5a41925644280a6f5ed557c225ca99e4df58d"
MAIN = "264eb751261572f1065780100e576ccc5cc116b0"
CANDIDATE = "c191bea44265433313ee2bbe2c133a92e620b4c1"
CODE = "1653fb409a996f6d5384fbbd1e619ba156789164"
CANDIDATE_BRANCH = "agy/macos-foundation-freeze-001"

# ordered inputs, as merged by the candidate (oldest merge first)
ORDERED = [
    ("ws03a-persistence-r3", "d9ba3d90a0b9961bbc20da5a45cc9c2355a5a62c"),
    ("ws03b-design-shell-r3", "9d95fb78d9553d3a587f04504dd214521bac1429"),
    ("mac-wk-002-chip-sizing", "4ccf743b51b36ea0857e3aabfd8b6d01327fd2db"),
    ("perf-evidence-002", "7ecb13188661182faa5a93702bd8496d386dfd67"),
    ("nav-platform-allowlist-001", "865a43f60959aeabf1ce823b42145aa57cf8db3e"),
    ("persist-wording-001", "8c8b4fa659a8e3536a787ba610506b3ce1c94bef"),
    ("win-qa-isolation-002", "48f2bee98717e4b9bf4d486548480afd05fd37be"),
]

# every ancestor the candidate must contain
REQUIRED_ANCESTORS = [
    ("integration/stable-track-a", TRACK_A),
    ("P0 baseline", "89a630649308649efb13190694925d9b51aae56d"),
    ("WS02 code", "85d73e9be6ea76250f268c72ae21139b09ee9f46"),
    ("WS02 head", WS02),
    ("T5 R3 code", "1886eb550375248292f3eadfb4a144da165840d7"),
    ("navigation candidate a872bb71", "a872bb71daf411166b252d9b535fe128a4a070ba"),
    ("perf reducer 30db910f", "30db910fa5cf0c972f18dbc482238650433791db"),
    ("persistence clear_pending e481f82f", "e481f82f61a663559d49610f544b866f72d9799e"),
    ("Windows scripts 3d4e6f58", "3d4e6f5809cbea232b1624c1f14db00a0eb87c6a"),
] + ORDERED

# heads that must NOT be ancestors of the candidate
EXCLUDED = [
    ("MAC-001 B-1", "45f8146412e7fe9530387ae5ce80db77e69b9323"),
    ("Provider B-2", "dcb601a58b6261f0df55eeb7c58b15e3e314b5b5"),
    ("Provider research", "e9fb3841a87d173d2f02b5063d583fbbc8f60492"),
    ("Provider research R2", "7afb7f6e43cafcd74902b0cf73d37a69696cfbfb"),
    ("Provider containment", "22b8b43e4d1df266ddaca3f061268a43f419e17e"),
    ("Provider arch correction", "c8e25680b65ed0f30497d8f004ea2e1c73129f50"),
    ("convergence follow-up 2bf7e485", "2bf7e48508e543b1346dbbae30a6673ba3017406"),
    ("manifest 001", "5982fe237c67065bb9bdd250f8324f0235682a39"),
    ("manifest 002 (authorized)", "f6964edbd7ec3d866f5cc661defd590d4408a334"),
    ("manifest 002 tip", "3d6878892c099cfd1351a495fa193a113706fc8c"),
]

# refs whose remote tips were fixed by the authorizations and receipts
FROZEN_REMOTE_TIPS = {
    "main": MAIN,
    "integration/stable-track-a": TRACK_A,
    "agy/macos-p0-baseline-recovery": "89a630649308649efb13190694925d9b51aae56d",
    "dsh/stable-s01-ws02-event-state": WS02,
    "agy/stable-s01-ws03a-persistence-r3": "d9ba3d90a0b9961bbc20da5a45cc9c2355a5a62c",
    "agy/stable-s01-ws03b-design-shell-r3": "9d95fb78d9553d3a587f04504dd214521bac1429",
    "minimax/macos-provider-stage01-convergence-001": "2bf7e48508e543b1346dbbae30a6673ba3017406",
    "minimax/macos-wk002-chip-sizing-001": "4ccf743b51b36ea0857e3aabfd8b6d01327fd2db",
    "minimax/macos-perf-rt001-reducer-001": "30db910fa5cf0c972f18dbc482238650433791db",
    "minimax/macos-t5-clear-pending-001": "e481f82f61a663559d49610f544b866f72d9799e",
    "minimax/macos-win-qa-scripts-001": "3d4e6f5809cbea232b1624c1f14db00a0eb87c6a",
    "minimax/macos-stage01-final-manifest-001": "5982fe237c67065bb9bdd250f8324f0235682a39",
    "minimax/macos-stage01-final-manifest-002": "3d6878892c099cfd1351a495fa193a113706fc8c",
    "minimax/macos-win-qa-isolation-002": "48f2bee98717e4b9bf4d486548480afd05fd37be",
    "minimax/macos-nav-platform-allowlist-001": "865a43f60959aeabf1ce823b42145aa57cf8db3e",
    "minimax/macos-perf-evidence-002": "7ecb13188661182faa5a93702bd8496d386dfd67",
    "minimax/macos-persist-wording-001": "8c8b4fa659a8e3536a787ba610506b3ce1c94bef",
    "minimax/macos-provider-trust-fix-001": "45f8146412e7fe9530387ae5ce80db77e69b9323",
    "minimax/macos-provider-r2-b2-001": "dcb601a58b6261f0df55eeb7c58b15e3e314b5b5",
    "minimax/macos-provider-r2-b2-research-001": "e9fb3841a87d173d2f02b5063d583fbbc8f60492",
    "minimax/macos-provider-r2-b2-research-r2-001": "7afb7f6e43cafcd74902b0cf73d37a69696cfbfb",
    "agy/macos-provider-r2-containment-001": "22b8b43e4d1df266ddaca3f061268a43f419e17e",
    "agy/macos-provider-r2-arch-correction-001": "c8e25680b65ed0f30497d8f004ea2e1c73129f50",
}
GROK_EVIDENCE = "13c4eeba3e3e2d2db5445f8645a9608e1ac842be"
GROK_BRANCH = "qa/grok-build-s01-independent-qa"
EXPECTED_TAGS = {"v0.2.0-preview.2", "v0.2.0-preview.4"}

# files the integration is not allowed to change relative to WS02
CONFIG_FILES = [
    "apps/desktop/src-tauri/tauri.conf.json",
    "apps/desktop/src-tauri/Cargo.toml",
    "apps/desktop/src-tauri/Cargo.lock",
    "apps/desktop/src-tauri/build.rs",
    "package.json",
    "package-lock.json",
    "apps/desktop/package.json",
    "apps/desktop/tsconfig.json",
    "apps/desktop/vite.config.ts",
    ".github/workflows/track-a-release.yml",
    ".github/workflows/alpha2-windows-release.yml",
]

PROVIDER_PATH_PREFIXES = ["apps/desktop/src-tauri/src/native/chat/"]
PROVIDER_PATHS = ["apps/desktop/src-tauri/src/mac_chat.rs", "apps/desktop/src/MacChat.tsx", "apps/desktop/src/macChat.css"]

ARCHIVE_DIR = "docs/delivery/evidence/stage01-mac-freeze-001/"
ARCHIVE_FILES = [
    "docs/delivery/STAGE01-MAC-FOUNDATION-FREEZE-001.md",
    ARCHIVE_DIR + "manifest.json",
    ARCHIVE_DIR + "release-gates-and-smoke.txt",
    ARCHIVE_DIR + "SHA256SUMS.txt",
]

# markers of the experimental Provider branches and of diagnostic probes; none
# may appear on an added line of the integration diff
PROVIDER_IDENTIFIERS = [
    "ZeroForkSessionLock", "r2_c1_", "r2_arch_", "arch_eval", "containment.rs", "RLIMIT_NPROC",
    "h1_probe", "h2_auth_probe", "h3_probe", "RECOVERY_PROBE_DONE", "H1_PROBE_DONE",
    "H2_AUTH_DONE", "TREE_EXIT_CONFIRMED", "process_fixture", "FixtureChild", "spawn_fixture",
    "mac_chat", "native::chat", "AUTH-B3", "AUTH-B4", "LIBRAVION_DIAG_NAV_POLICY",
    "LIBRAVION_DIAG_WINDOW", "IS_ENTRY_CHECK",
]


def git(repo, *args, check=True):
    proc = subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True)
    if check and proc.returncode != 0:
        raise RuntimeError("git %s failed (%d): %s" % (" ".join(args), proc.returncode, proc.stderr.strip()))
    return proc


def out(repo, *args):
    return git(repo, *args).stdout.strip()


def is_ancestor(repo, a, b):
    return git(repo, "merge-base", "--is-ancestor", a, b, check=False).returncode == 0


def blob_at(repo, treeish, path):
    proc = git(repo, "rev-parse", "%s:%s" % (treeish, path), check=False)
    return proc.stdout.strip() if proc.returncode == 0 else None


def added_lines(diff_text):
    return [l[1:] for l in diff_text.splitlines() if l.startswith("+") and not l.startswith("+++")]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", required=True)
    ap.add_argument("--work", required=True, help="directory for the throwaway worktree")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    repo, work = args.repo, args.work
    report = {"schema": "zcode-mac-foundation-candidate-verification/1",
              "generated_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
              "candidate": CANDIDATE, "code": CODE, "checks": []}
    failures = []

    def check(section, name, ok, detail=""):
        report["checks"].append({"section": section, "name": name, "ok": bool(ok), "detail": detail})
        if not ok:
            failures.append("%s: %s %s" % (section, name, detail))

    # ------------------------------------------------------------------ remote
    ls = {}
    for line in out(repo, "ls-remote", "origin", "refs/heads/*", "refs/tags/*").splitlines():
        sha, ref = line.split("\t")
        ls[ref] = sha
    report["remote"] = {"candidate_branch": CANDIDATE_BRANCH,
                        "candidate_branch_sha": ls.get("refs/heads/" + CANDIDATE_BRANCH),
                        "tags": sorted(r[len("refs/tags/"):] for r in ls if r.startswith("refs/tags/")),
                        "frozen_tips": {}, "moved_tips": {}}
    check("remote", "candidate branch points at the fixed candidate SHA",
          report["remote"]["candidate_branch_sha"] == CANDIDATE, report["remote"]["candidate_branch_sha"] or "missing")
    check("remote", "tag set unchanged", set(report["remote"]["tags"]) == EXPECTED_TAGS, str(report["remote"]["tags"]))
    for ref, expected in FROZEN_REMOTE_TIPS.items():
        actual = ls.get("refs/heads/" + ref)
        report["remote"]["frozen_tips"][ref] = actual
        if actual != expected:
            report["remote"]["moved_tips"][ref] = {"expected": expected, "actual": actual}
        check("remote", "frozen tip unchanged: " + ref, actual == expected, "expected %s actual %s" % (expected, actual))
    grok_tip = ls.get("refs/heads/" + GROK_BRANCH)
    report["remote"]["grok_evidence_branch_tip"] = grok_tip
    check("remote", "authorized Grok evidence %s is an ancestor of its branch tip" % GROK_EVIDENCE[:10],
          is_ancestor(repo, GROK_EVIDENCE, grok_tip) if grok_tip else False, "tip %s" % grok_tip)
    containing = [b.strip() for b in out(repo, "branch", "-r", "--contains", CANDIDATE).splitlines()]
    report["remote"]["branches_containing_candidate"] = containing
    check("remote", "candidate is contained only by its own branch",
          containing == ["origin/" + CANDIDATE_BRANCH], str(containing))
    for label, sha in [("main", MAIN), ("integration/stable-track-a", TRACK_A)]:
        check("remote", "candidate is not merged into %s" % label, not is_ancestor(repo, CODE, sha))

    # --------------------------------------------------------------- structure
    parents = out(repo, "log", "-1", "--format=%P", CANDIDATE).split()
    report["candidate_commit"] = {"sha": CANDIDATE, "tree": out(repo, "rev-parse", CANDIDATE + "^{tree}"),
                                  "parents": parents, "subject": out(repo, "log", "-1", "--format=%s", CANDIDATE)}
    check("structure", "candidate has exactly one parent and it is the code SHA", parents == [CODE], str(parents))
    code_tree = out(repo, "rev-parse", CODE + "^{tree}")
    code_parents = out(repo, "log", "-1", "--format=%P", CODE).split()
    check("structure", "code SHA is a two-parent merge", len(code_parents) == 2, str(code_parents))
    report["code_commit"] = {"sha": CODE, "tree": code_tree, "parents": code_parents}

    chain = []
    cur = CODE
    for i in range(len(ORDERED)):
        ps = out(repo, "log", "-1", "--format=%P", cur).split()
        chain.append({"merge": cur, "parents": ps,
                      "tree": out(repo, "rev-parse", cur + "^{tree}"),
                      "committer_date": out(repo, "log", "-1", "--format=%cI", cur),
                      "author": out(repo, "log", "-1", "--format=%an <%ae>", cur)})
        if len(ps) == 2:
            cur = ps[0]
        else:
            break
    # the walk above starts at the newest merge; report oldest merge first
    chain.reverse()
    for i, rec in enumerate(chain):
        rec["order"] = i + 1
    report["merge_chain"] = chain
    check("structure", "exactly seven merge commits on the first-parent chain above WS02",
          len(chain) == 7 and chain[0]["parents"][0] == WS02,
          "first first-parent %s" % (chain[0]["parents"][0] if chain else None))
    for rec, (label, sha) in zip(chain, ORDERED):
        i = rec["order"]
        check("structure", "merge %d is a two-parent commit" % i, len(rec["parents"]) == 2, str(rec["parents"]))
        check("structure", "merge %d second parent is %s" % (i, label), rec["parents"][1] == sha, rec["parents"][1])
        if i > 1:
            check("structure", "merge %d first parent is merge %d" % (i, i - 1), rec["parents"][0] == chain[i - 2]["merge"])
        else:
            check("structure", "merge 1 first parent is WS02", rec["parents"][0] == WS02, rec["parents"][0])
        # informational: --no-ff forces a merge commit even where a fast-forward was possible
        rec["would_have_fast_forwarded"] = is_ancestor(repo, rec["parents"][0], rec["parents"][1])

    # ------------------------------------------------------------------ replay
    report["replay"] = []
    for rec in chain:
        p1, p2 = rec["parents"]
        proc = git(repo, "merge-tree", "--write-tree", "--no-messages", p1, p2, check=False)
        replayed = proc.stdout.splitlines()[0].strip() if proc.stdout else ""
        clean = proc.returncode == 0
        entry = {"order": rec["order"], "merge": rec["merge"], "recorded_tree": rec["tree"],
                 "replayed_tree": replayed, "clean": clean, "matches": replayed == rec["tree"]}
        report["replay"].append(entry)
        check("replay", "merge %d equals the clean automatic merge of its parents" % rec["order"],
              clean and entry["matches"], "recorded %s replayed %s rc %d" % (rec["tree"], replayed, proc.returncode))

    # ----------------------------------------------------------------- parity
    reference = git(repo, "rev-parse", "refs/zcode-disposable/reference-combo^{tree}", check=False).stdout.strip()
    report["parity"] = {"code_tree": code_tree, "pre_delivery_reference_tree": reference,
                        "candidate_tree": report["candidate_commit"]["tree"]}
    check("parity", "code tree equals this node's pre-delivery reference reconstruction",
          reference == code_tree, "reference %s code %s" % (reference, code_tree))
    doc_changes = [l.split("\t") for l in out(repo, "diff", "--name-status", CODE, CANDIDATE).splitlines()]
    report["parity"]["candidate_over_code"] = doc_changes
    check("parity", "candidate adds exactly the four archived docs files over the code SHA",
          sorted(c[1] for c in doc_changes) == sorted(ARCHIVE_FILES) and all(c[0] == "A" for c in doc_changes),
          str(doc_changes))
    non_docs = out(repo, "diff", CODE, CANDIDATE, "--", ".", ":(exclude)docs/delivery/**")
    check("parity", "zero non-docs diff between code SHA and candidate", non_docs == "", "%d bytes" % len(non_docs))

    # ---------------------------------------------- alternate-order rebuild
    # Merge order is allowed to matter: a different order can conflict. The
    # order named in the authorization sentence must reproduce the code tree;
    # any other order is recorded for information only.
    alt_orders = [
        ("authorization sentence order", [0, 1, 2, 4, 3, 5, 6], True),
        ("reverse order", [6, 5, 4, 3, 2, 1, 0], False),
    ]
    report["alternate_orders"] = []
    wt = os.path.join(work, "order-rebuild")
    for name, order, required in alt_orders:
        # start every order from a freshly registered worktree at WS02
        git(repo, "worktree", "remove", "--force", wt, check=False)
        git(repo, "worktree", "prune")
        if os.path.exists(wt):
            shutil.rmtree(wt, ignore_errors=True)
        git(repo, "worktree", "add", "--quiet", "--detach", wt, WS02)
        steps, final_tree, ok = [], None, True
        for idx in order:
            label, sha = ORDERED[idx]
            proc = subprocess.run(["git", "-C", wt, "merge", "--no-ff", "--no-edit", "-q", sha],
                                  capture_output=True, text=True,
                                  env={"GIT_AUTHOR_NAME": "zcode-verify", "GIT_AUTHOR_EMAIL": "zcode-verify@localhost",
                                       "GIT_COMMITTER_NAME": "zcode-verify", "GIT_COMMITTER_EMAIL": "zcode-verify@localhost",
                                       "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull,
                                       "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                                       "HOME": work, "LC_ALL": "C", "TZ": "UTC"})
            conflicts = [l for l in (proc.stdout + proc.stderr).splitlines() if "CONFLICT" in l]
            tree = subprocess.run(["git", "-C", wt, "rev-parse", "HEAD^{tree}"], capture_output=True, text=True).stdout.strip()
            steps.append({"input": label, "sha": sha, "rc": proc.returncode, "tree": tree, "conflicts": conflicts})
            if proc.returncode != 0:
                ok = False
                break
            final_tree = tree
        rec = {"name": name, "order": [ORDERED[i][0] for i in order], "required": required,
               "clean": ok, "final_tree": final_tree, "steps": steps}
        report["alternate_orders"].append(rec)
        if required:
            check("parity", "alternate merge order (%s) reproduces the same code tree" % name, ok and final_tree == code_tree,
                  str(final_tree))
    git(repo, "worktree", "remove", "--force", wt, check=False)
    git(repo, "worktree", "prune")

    # -------------------------------------------------------------- provenance
    union = set()
    input_commits = set()
    for _label, sha in ORDERED:
        union |= set(out(repo, "diff", "--name-only", WS02, sha).splitlines())
        input_commits |= set(out(repo, "rev-list", "%s..%s" % (WS02, sha)).splitlines())
    changed = out(repo, "diff", "--name-only", WS02, CODE).splitlines()
    report["provenance"] = {"files_changed_vs_ws02": len(changed), "union_of_inputs": len(union),
                            "only_in_candidate": sorted(set(changed) - union), "only_in_inputs": sorted(union - set(changed)),
                            "verbatim": [], "content_merged": [], "owner": {}}
    check("provenance", "WS02..code changes exactly the union of the authorized inputs' files",
          set(changed) == union, "candidate %d union %d" % (len(changed), len(union)))

    prev_tree = out(repo, "rev-parse", WS02 + "^{tree}")
    for rec, (label, _sha) in zip(chain, ORDERED):
        side_tree = out(repo, "rev-parse", rec["parents"][1] + "^{tree}")
        for path in out(repo, "diff", "--name-only", prev_tree, rec["tree"]).splitlines():
            merged_blob = blob_at(repo, rec["tree"], path)
            side_blob = blob_at(repo, side_tree, path)
            if merged_blob == side_blob:
                report["provenance"]["verbatim"].append({"order": rec["order"], "path": path, "blob": merged_blob})
            else:
                report["provenance"]["content_merged"].append({"order": rec["order"], "path": path, "blob": merged_blob})
            report["provenance"]["owner"][path] = label
        prev_tree = rec["tree"]
    merged_paths = sorted({e["path"] for e in report["provenance"]["content_merged"]})
    report["provenance"]["content_merged_paths"] = merged_paths
    check("provenance", "every file is carried verbatim from an authorized input except the known shared file",
          merged_paths == ["apps/desktop/src-tauri/src/main.rs"], str(merged_paths))
    # recompute the one three-way merged file independently of the merge machinery
    main_rs = "apps/desktop/src-tauri/src/main.rs"
    last = chain[5]  # merge 6 brought persistence wording; navigation came in with merge 5
    p1, p2 = last["parents"]
    base_commit = out(repo, "merge-base", p1, p2)
    base_blob, ours_blob, theirs_blob = (blob_at(repo, base_commit, main_rs), blob_at(repo, p1, main_rs), blob_at(repo, p2, main_rs))
    proc = git(repo, "merge-file", "--object-id", ours_blob, base_blob, theirs_blob, check=False)
    recomputed = proc.stdout.strip()
    recorded = blob_at(repo, CODE, main_rs)
    report["provenance"]["main_rs_three_way"] = {
        "base_commit": base_commit, "base_blob": base_blob, "ours_commit": p1, "ours_blob": ours_blob,
        "theirs_commit": p2, "theirs_blob": theirs_blob, "recomputed_blob": recomputed,
        "recorded_blob": recorded, "rc": proc.returncode}
    check("provenance", "main.rs is exactly the three-way merge of base/navigation/persistence wording",
          proc.returncode == 0 and recomputed == recorded, "rc %d" % proc.returncode)
    # line-level decomposition. The navigation line is measured net from WS02
    # at its final head (the platform allowlist commit rewrote part of the
    # navigation candidate's own diff). The persistence line carries two
    # main.rs commits on top of T5 R3 (clear_pending caller propagation, then
    # the wording change), so it is measured net from WS02 at its final head.
    def pairs(text):
        return sorted((l[0], l[1:]) for l in text.splitlines() if l[:1] in "+-" and not l.startswith(("+++", "---")))
    combined = pairs(out(repo, "diff", WS02, CODE, "--", main_rs))
    nav_line = pairs(out(repo, "diff", WS02, "865a43f60959aeabf1ce823b42145aa57cf8db3e", "--", main_rs))
    persist_line = pairs(out(repo, "diff", WS02, "8c8b4fa659a8e3536a787ba610506b3ce1c94bef", "--", main_rs))
    both = sorted(nav_line + persist_line)
    only_combined = [t for t in combined if t not in both]
    only_inputs = [t for t in both if t not in combined]
    report["provenance"]["main_rs_changed_lines"] = {
        "combined": len(combined), "navigation_line": len(nav_line), "persistence_line": len(persist_line),
        "added": sum(1 for p in combined if p[0] == "+"), "removed": sum(1 for p in combined if p[0] == "-"),
        "lines_only_in_combined": only_combined, "lines_only_in_inputs": only_inputs,
        "t5_r3_head_left_main.rs_equal_to_ws02": blob_at(repo, WS02, main_rs) == blob_at(repo, T5R3, main_rs)}
    check("provenance", "main.rs combined diff is exactly the navigation line plus the persistence line (disjoint, no extra edit)",
          combined == both,
          "combined %d vs navigation %d + persistence %d; only_in_combined %d only_in_inputs %d" % (
              len(combined), len(nav_line), len(persist_line), len(only_combined), len(only_inputs)))

    # ----------------------------------------------------------------- commits
    code_commits = set(out(repo, "rev-list", "%s..%s" % (WS02, CODE)).splitlines())
    merge_commits = {c["merge"] for c in chain}
    report["commits"] = {"beyond_ws02": len(code_commits), "from_inputs": len(input_commits), "merge_commits": len(merge_commits),
                         "unexplained": sorted(code_commits - input_commits - merge_commits),
                         "input_commits_missing": sorted(input_commits - code_commits)}
    check("commits", "commit set is exactly the inputs' commits plus the seven merges",
          code_commits == input_commits | merge_commits, "unexplained %d missing %d" % (
              len(report["commits"]["unexplained"]), len(report["commits"]["input_commits_missing"])))

    # --------------------------------------------------------------- exclusion
    report["ancestry_required"] = []
    for label, sha in REQUIRED_ANCESTORS:
        ok = is_ancestor(repo, sha, CANDIDATE)
        report["ancestry_required"].append({"label": label, "sha": sha, "is_ancestor": ok})
        check("ancestry", "required ancestor present: " + label, ok, sha)
    report["excluded_heads"] = []
    for label, sha in EXCLUDED:
        anc = is_ancestor(repo, sha, CANDIDATE)
        report["excluded_heads"].append({"label": label, "sha": sha, "is_ancestor": anc})
        check("exclusion", "excluded head is not an ancestor: " + label, not anc, sha)
        if label.startswith(("MAC-001", "Provider")):
            n_total = int(out(repo, "rev-list", "--count", "%s..%s" % (WS02, CANDIDATE)))
            n_without = int(out(repo, "rev-list", "--count", "%s..%s" % (WS02, CANDIDATE), "^" + sha).split()[0])
            check("exclusion", "no commit shared with " + label, n_total == n_without, "%s vs %s" % (n_total, n_without))
    tree_paths = out(repo, "ls-tree", "-r", "--name-only", CANDIDATE).splitlines()
    present = [p for p in tree_paths if any(p.startswith(pre) for pre in PROVIDER_PATH_PREFIXES) or p in PROVIDER_PATHS]
    report["provider_paths_present_in_candidate"] = present
    check("exclusion", "no Provider experiment path exists in the candidate tree", not present, str(present))
    # Added lines of the integration diff, attributed to their file, so that a
    # documentation mention can be told apart from real code.
    hits = []
    cur_file = None
    for l in out(repo, "diff", WS02, CODE).splitlines():
        if l.startswith("+++ b/"):
            cur_file = l[6:]
        elif l.startswith("+") and not l.startswith("+++"):
            for ident in PROVIDER_IDENTIFIERS:
                if ident in l:
                    hits.append({"file": cur_file, "identifier": ident, "line": l[1:].strip()[:160]})
    code_hits = [h for h in hits if not h["file"].startswith("docs/")]
    report["provider_identifier_hits_on_added_lines"] = {"total": len(hits), "in_code_or_scripts": code_hits,
                                                          "in_docs": [h for h in hits if h["file"].startswith("docs/")]}
    check("exclusion", "no Provider-experiment or diagnostic identifier on any added code or script line", not code_hits, str(code_hits))

    # -------------------------------------------------------------------- gates
    report["config_files"] = {}
    for path in CONFIG_FILES:
        same = blob_at(repo, WS02, path) == blob_at(repo, CANDIDATE, path)
        report["config_files"][path] = same
        check("gates", "unchanged since WS02: " + path, same)
    conf = json.loads(out(repo, "show", "%s:apps/desktop/src-tauri/tauri.conf.json" % CANDIDATE))
    caps = conf["app"]["security"]["capabilities"]
    report["tauri_conf"] = {"csp": conf["app"]["security"]["csp"], "capabilities": caps,
                            "withGlobalTauri": conf["app"]["withGlobalTauri"],
                            "updater": conf["plugins"]["updater"]}
    check("gates", "CSP starts with default-src 'none'",
          conf["app"]["security"]["csp"].startswith("default-src 'none';"), conf["app"]["security"]["csp"])
    check("gates", "capability grants no plugin permissions to the main window",
          len(caps) == 1 and caps[0]["windows"] == ["main"] and caps[0]["permissions"] == [], str(caps))
    check("gates", "withGlobalTauri is false", conf["app"]["withGlobalTauri"] is False)
    upd = conf["plugins"]["updater"]
    check("gates", "updater requires signed versions and has no static endpoints",
          upd.get("requireSignedVersion") is True and upd.get("endpoints") == [], str(upd))
    main_rs_text = out(repo, "show", "%s:%s" % (CANDIDATE, main_rs))
    gate_needles = [".devtools(false)", ".disable_drag_drop_handler()", ".on_navigation(is_entry)",
                    ".on_new_window(|_, _| NewWindowResponse::Deny)", ".on_download(|_, _| false)",
                    'const TRUSTED_ENTRY_ORIGINS: &[(&str, &str)] = &[("https", "tauri.localhost")];',
                    'const TRUSTED_ENTRY_ORIGINS: &[(&str, &str)] = &[("tauri", "localhost")];',
                    "#[cfg(windows)]\nconst TRUSTED_ENTRY_ORIGINS", "#[cfg(not(windows))]\nconst TRUSTED_ENTRY_ORIGINS",
                    "updater_rollback", 'download_and_launch(&app, &service, update, info, "rollback", &events).await;',
                    ".data_directory(data_dir)"]
    report["main_rs_gates"] = {n: (n in main_rs_text) for n in gate_needles}
    for n in gate_needles:
        check("gates", "present in main.rs: %s" % n.replace("\n", "\\n"), n in main_rs_text)
    cargo_toml = out(repo, "show", "%s:apps/desktop/src-tauri/Cargo.toml" % CANDIDATE)
    check("gates", "Windows Job Object feature still declared", "Win32_System_JobObjects" in cargo_toml)
    src_blobs = out(repo, "ls-tree", "-r", CANDIDATE, "apps/desktop/src-tauri/src")
    job_files = [l.split("\t")[-1] for l in src_blobs.splitlines()
                 if l.split("\t")[-1].endswith(".rs") and "JobObject" in out(repo, "show", "%s:%s" % (CANDIDATE, l.split("\t")[-1]))]
    report["job_object_source_files"] = job_files
    check("gates", "Windows Job Object enforcement source is present", len(job_files) > 0, str(job_files))
    # no diagnostic output added to non-test Rust sources
    diag = re.compile(r"\b(eprintln|println|dbg)!\s*\(")
    diag_hits = []
    cur_file = None
    for l in out(repo, "diff", WS02, CODE, "--", "apps/desktop/src-tauri/src").splitlines():
        if l.startswith("+++ b/"):
            cur_file = l[6:]
        elif l.startswith("+") and not l.startswith("+++") and cur_file and "/tests" not in cur_file and not cur_file.endswith("tests.rs") and diag.search(l):
            diag_hits.append({"file": cur_file, "line": l[1:].strip()})
    report["added_diagnostic_prints_in_non_test_rust"] = diag_hits
    check("gates", "no diagnostic print added to non-test Rust sources", not diag_hits, str(diag_hits))

    # ------------------------------------------------------------------ archive
    archive = {}
    for path in ARCHIVE_FILES:
        data = subprocess.run(["git", "-C", repo, "show", "%s:%s" % (CANDIDATE, path)], capture_output=True).stdout
        archive[path] = {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(), "text": data.decode("utf-8", "replace")}
    sums = []
    for line in archive[ARCHIVE_DIR + "SHA256SUMS.txt"]["text"].splitlines():
        if not line.strip():
            continue
        digest, rel = line.split(None, 1)
        rel = rel.strip()
        target = os.path.normpath(os.path.join(ARCHIVE_DIR, rel))
        sums.append({"line": line, "target": target, "ok": target in archive and archive[target]["sha256"] == digest})
    report["archive"] = {p: {"bytes": v["bytes"], "sha256": v["sha256"]} for p, v in archive.items()}
    report["archive"]["sha256sums"] = sums
    check("archive", "builder SHA256SUMS.txt verifies for all listed files (recomputed)", all(s["ok"] for s in sums) and len(sums) == 3, str(sums))
    private = re.compile(r"(/Users/|/private/tmp|/var/folders|/home/|gho_|ghp_|github_pat_|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,})")
    priv_hits = [p for p, v in archive.items() if private.search(v["text"])]
    report["archive"]["private_path_or_secret_hits"] = priv_hits
    check("archive", "no private path or secret pattern in the archived files", not priv_hits, str(priv_hits))
    man = json.loads(archive[ARCHIVE_DIR + "manifest.json"]["text"])
    report["archive_manifest_crosscheck"] = {
        "ordered_heads_match": [m["head"] for m in man["ordered_merges"]] == [s for _l, s in ORDERED],
        "merge_short_match": all(chain[i]["merge"].startswith(man["ordered_merges"][i]["merge_short"]) for i in range(7)),
        "code_sha_match": man["integration_code_sha"] == CODE,
        "code_tree_match": man["integration_code_tree_sha"] == code_tree,
        "claimed_release_sha256": man["artifacts"]["release_binary"]["sha256"],
        "claimed_node_tests": man["regression"]["node_tests"],
        "claimed_rust_tests": man["regression"]["rust_tests"],
        "claimed_windows_audit": man["regression"]["windows_static_audit"],
        "claimed_boundary_scan": man["release_boundary_scan"],
        "smoke_screenshot_claim": man["native_mac_smoke"]["wkwebview_internal_screenshot"],
    }
    for key in ("ordered_heads_match", "merge_short_match", "code_sha_match", "code_tree_match"):
        check("archive", "builder manifest agrees with the repository: " + key, report["archive_manifest_crosscheck"][key])

    report["failed_checks"] = failures
    report["ok"] = not failures
    with open(args.out, "w") as fh:
        json.dump(report, fh, indent=2)
        fh.write("\n")
    print("checks=%d failed=%d" % (len(report["checks"]), len(failures)))
    for f in failures:
        print("FAIL " + f)
    print("code_tree=%s reference=%s candidate_tree=%s" % (code_tree, reference, report["candidate_commit"]["tree"]))
    for rec in report["replay"]:
        print("replay merge %d clean=%s match=%s" % (rec["order"], rec["clean"], rec["matches"]))
    for a in report["alternate_orders"]:
        print("alternate order %-32s clean=%s final_tree=%s" % (a["name"], a["clean"], a["final_tree"]))
    print("files_vs_ws02=%d verbatim=%d content_merged=%s" % (len(changed), len(report["provenance"]["verbatim"]), merged_paths))
    print("commits beyond WS02=%d (inputs %d + merges %d)" % (len(code_commits), len(input_commits), len(merge_commits)))
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
