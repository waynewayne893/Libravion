"""Independent audit counterexample suite for PR #56 @ 365b6fb.

Each test deterministically reproduces a defect, boundary failure, or contract
gap verified against the unmodified parent modules under research/agent-system/.
Compatible with Python 3.9+ and Python 3.12+ using only the standard library.
"""
import copy
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import audit_lab
import bridge
import compare
from experiments import fixture
import manifest_check
import planner
import resume
import site_check
from baseline import relay


class AuditCounterexamples(unittest.TestCase):
    """Reproducible counterexamples proving verified gaps at 365b6fb."""

    def test_ce01_timeline_false_expiry_suboptimal(self):
        """List scheduling misses a feasible schedule due to static priority."""
        p = fixture(one=True)
        p["task"]["risk"] = "R2"
        p["task"]["slots"] = 2
        p["task"]["steps"] = [
            {"id": "s1", "needs": ["contract"], "after": [], "reads": [], "writes": ["r"]},
            {"id": "s2", "needs": ["contract"], "after": [], "reads": ["r"], "writes": []},
            {"id": "s3", "needs": ["contract"], "after": ["s2"], "reads": [], "writes": []},
        ]
        p["cards"] = {s["id"]: copy.deepcopy(p["cards"]["contract"]) for s in p["task"]["steps"]}
        p["setup"] = 0
        p["transfer"] = 0
        p["deadline"] = 12
        p["work_limit"] = 20
        p["nodes"] = {
            "sim-a": {
                "domain": "origin-a", "skills": ["contract"], "pool": "a", "until": 5,
                "bytes": 255, "approved": True, "pricing": "fixture",
                "bids": {"s1": {"time": 4, "units": 1, "method": "m1"}},
            },
            "sim-b": {
                "domain": "origin-b", "skills": ["contract"], "pool": "b", "until": 100,
                "bytes": 255, "approved": True, "pricing": "fixture",
                "bids": {
                    "s2": {"time": 3, "units": 1, "method": "m2"},
                    "s3": {"time": 3, "units": 1, "method": "m2"},
                },
            },
        }
        p["pools"] = {"a": 4, "b": 4}
        for card in p["board"].values():
            card["to"] = ["sim-a", "sim-b"]

        # Valid schedule exists: s1:[0,4]@sim-a (<=5), s2:[4,7]@sim-b, s3:[7,10]@sim-b (<=12).
        # Static upward priority runs s2 (6) ahead of s1 (4), delaying s1 to [3,7] > until(5).
        result = planner.solve(p, "minimum")
        self.assertEqual(result["status"], "blocked")
        self.assertEqual(result["rejected"], {"EXPIRED_AT_FINISH": 1})

    def test_ce02_timeline_makespan_suboptimal_misses_deadline(self):
        """List schedule returns finish=12 (DEADLINE at 10) when finish=10 exists."""
        p = fixture(one=True)
        p["task"]["risk"] = "R2"
        p["task"]["slots"] = 2
        p["task"]["steps"] = [
            {"id": "a1", "needs": ["contract"], "after": [], "reads": ["r"], "writes": []},
            {"id": "a1_tail", "needs": ["contract"], "after": ["a1"], "reads": [], "writes": []},
            {"id": "a2", "needs": ["contract"], "after": [], "reads": [], "writes": []},
            {"id": "b1", "needs": ["contract"], "after": [], "reads": [], "writes": ["r"]},
            {"id": "b2", "needs": ["contract"], "after": ["a2"], "reads": [], "writes": []},
        ]
        p["cards"] = {s["id"]: copy.deepcopy(p["cards"]["contract"]) for s in p["task"]["steps"]}
        p["setup"] = 0
        p["transfer"] = 0
        p["deadline"] = 10
        p["work_limit"] = 50
        p["nodes"] = {
            "sim-a": {
                "domain": "origin-a", "skills": ["contract"], "pool": "a", "until": 100,
                "bytes": 255, "approved": True, "pricing": "fixture",
                "bids": {
                    "a1": {"time": 4, "units": 1, "method": "m1"},
                    "a1_tail": {"time": 2, "units": 1, "method": "m1"},
                    "a2": {"time": 2, "units": 1, "method": "m1"},
                },
            },
            "sim-b": {
                "domain": "origin-b", "skills": ["contract"], "pool": "b", "until": 100,
                "bytes": 255, "approved": True, "pricing": "fixture",
                "bids": {
                    "b1": {"time": 4, "units": 1, "method": "m2"},
                    "b2": {"time": 4, "units": 1, "method": "m2"},
                },
            },
        }
        p["pools"] = {"a": 10, "b": 10}
        for card in p["board"].values():
            card["to"] = ["sim-a", "sim-b"]

        # Optimal: a2:[0,2]@sim-a, b1:[0,4]@sim-b, a1:[4,8]@sim-a, b2:[4,8]@sim-b, a1_tail:[8,10]@sim-a.
        tight = planner.solve(p, "fastest")
        self.assertEqual(tight["status"], "blocked")
        self.assertEqual(tight["rejected"], {"DEADLINE": 1})
        p["deadline"] = 20
        loose = planner.solve(p, "fastest")
        self.assertEqual(loose["plan"]["finish"], 12)

    def test_ce03_resume_propose_zeroes_wrong_pool_on_repeat_producer(self):
        """resume.propose reads producers[-1] instead of the last attempt owner."""
        p = fixture(one=True)
        p["nodes"]["sim-c"] = copy.deepcopy(p["nodes"]["sim-b"])
        p["nodes"]["sim-c"]["pool"] = "b"
        p["nodes"]["sim-c"]["domain"] = "origin-c"
        p["nodes"]["sim-d"] = copy.deepcopy(p["nodes"]["sim-a"])
        p["nodes"]["sim-d"]["pool"] = "a"
        p["nodes"]["sim-d"]["domain"] = "origin-d"
        for card in p["board"].values():
            card["to"] = list(p["nodes"].keys())

        db = relay.Trial()
        self.addCleanup(db.db.close)
        task = p["task"]
        job = task["task"]

        def ev(op, **kw):
            rev = (db.get(job) or {}).get("rev", 0)
            return db.submit(op, f"req-{rev}", job, rev, **kw)["current"]

        spec = relay.registration(task["project"], task["version"], budget=5, targets=[])
        spec.update(review=False, criteria=relay.digest(p),
                    need=task["steps"][0]["needs"], allowed=list(p["nodes"]))
        state = ev("register", **spec)

        # Attempt 1: sim-a -> pause -> settle
        c1 = relay.claim_args(state, "sim-a")
        ev("claim", **c1)
        ev("started", by="sim-a", attempt=1, run="r1", node=c1["node"], now=2)
        ev("pause", by="sim-a", attempt=1)
        state = ev("settle", by="sim-a", attempt=1, **relay.observation(), checkpoint="cp-1")

        # Attempt 2: sim-b -> pause -> settle
        c2 = relay.claim_args(state, "sim-b")
        ev("claim", **c2)
        ev("started", by="sim-b", attempt=2, run="r2", node=c2["node"], now=3)
        ev("pause", by="sim-b", attempt=2)
        state = ev("settle", by="sim-b", attempt=2, **relay.observation(), checkpoint="cp-2")

        # Attempt 3: sim-a hits QUOTA -> settle
        c3 = relay.claim_args(state, "sim-a")
        ev("claim", **c3)
        ev("started", by="sim-a", attempt=3, run="r3", node=c3["node"], now=4)
        ev("quota", by="sim-a", attempt=3)
        state = ev("settle", by="sim-a", attempt=3, **relay.observation(), checkpoint="cp-3")

        # Because producers deduplicates insertion order, producers[-1] is sim-b (pool b),
        # so pool b (sim-c) is wrongly zeroed and exhausted pool a (sim-d) is selected!
        self.assertEqual(state["producers"], ["sim-a", "sim-b"])
        proposed = resume.propose(db, p, state["rev"], 3, 3, {"a": 2, "b": 2, "v": 1})
        self.assertEqual(proposed["status"], "proposal")
        self.assertEqual(proposed["plan"]["team"], ["sim-d"])
        self.assertEqual(proposed["plan"]["units"], {"a": 1})

    def test_ce04_resume_propose_deadline_underflow_raises_bounds(self):
        """elapsed + transfer >= deadline raises Blocked('BOUNDS') instead of DEADLINE."""
        p = fixture(one=True)
        p["deadline"] = 5
        db = relay.Trial()
        self.addCleanup(db.db.close)
        task = p["task"]
        job = task["task"]
        spec = dict(
            relay.registration(task["project"], task["version"], targets=[]),
            review=False, criteria=relay.digest(p),
            need=task["steps"][0]["needs"], allowed=list(p["nodes"]),
        )
        state = db.submit("register", "r0", job, 0, **spec)["current"]
        claim = relay.claim_args(state, "sim-a")
        db.submit("claim", "r1", job, 1, **claim)
        db.submit("started", "r2", job, 2, by="sim-a", attempt=1, run="r1", node=claim["node"], now=2)
        db.submit("quota", "r3", job, 3, by="sim-a", attempt=1)
        state = db.submit("settle", "r4", job, 4, by="sim-a", attempt=1,
                          **relay.observation(), checkpoint="cp1")["current"]

        with self.assertRaisesRegex(relay.Blocked, "^BOUNDS$"):
            resume.propose(db, p, state["rev"], 3, 3, {"a": 3, "b": 3, "v": 1})

    def test_ce05_resume_reassess_self_handoff_and_placeholder_proofs(self):
        """reassess allows owner==recipient on quota, 'tbd' stop refs, and replay."""
        brief = json.loads((ROOT / "brief.json").read_text(encoding="utf-8"))
        brief["review"] = "objective"
        receipt = {
            "binding": relay.digest(brief),
            "role": "produce",
            "attempt": 1,
            "request": "req-1",
            "revision": 1,
            "state": "released",
            "reason": "quota",
            "checkpoint": "tbd",
            "owner": "codex-a",
            "recipient": "codex-a",
            "worker_stop": "tbd",
            "downstream_stop": "tbd",
            "effects": "read_only_confirmed",
            "scope_confirmed": True,
            "quota_confirmed": True,
            "expires": 9999999999,
            "remaining_attempts": 1,
        }
        first = resume.reassess(brief, receipt, 100)
        second = resume.reassess(brief, receipt, 100)
        self.assertEqual(first["status"], "advisory")
        self.assertEqual(first["recipient"], "codex-a")
        self.assertEqual(first["checkpoint_ref"], "tbd")
        self.assertEqual(first["next_attempt"], 2)
        self.assertEqual(second["next_attempt"], 2)

    def test_ce06_trial_revoke_defects(self):
        """Trial refuses revoke on unowned tasks and refuses Human revoking running tasks."""
        db = relay.Trial()
        self.addCleanup(db.db.close)
        db.submit("register", "r0", "t6", 0, **relay.registration())
        with self.assertRaisesRegex(relay.Blocked, "^FENCED$"):
            db.submit("revoke", "r1", "t6", 1, by="fixture-human")

        claim = relay.claim_args(db.get("t6"), "sim-a")
        db.submit("claim", "r2", "t6", 1, **claim)
        db.submit("started", "r3", "t6", 2, by="sim-a", attempt=1, run="run1", node=claim["node"], now=2)
        with self.assertRaisesRegex(relay.Blocked, "^FENCED$"):
            db.submit("revoke", "r4", "t6", 3, by="fixture-human", attempt=1)

    def test_ce07_public_task_accepts_internal_cards_and_preview_ignores_blind_safe(self):
        """PUBLIC task accepts INTERNAL cards and preview digest omits blind_safe."""
        p = fixture(one=True)
        p["task"]["data"] = "PUBLIC"
        result = planner.solve(p)
        self.assertEqual(result["status"], "proposal")
        self.assertIn("goal", result["plan"]["context"]["contract"]["ids"])
        self.assertEqual(p["board"]["goal"]["class"], "INTERNAL")

        node = relay.Mock("sim-a", ("contract",), context_bytes=255)
        before = relay.preview(p["board"], ["goal", "limits", "source"], node,
                               p["task"]["project"], p["task"]["version"])
        p["board"]["source"]["blind_safe"] = False
        after = relay.preview(p["board"], ["goal", "limits", "source"], node,
                              p["task"]["project"], p["task"]["version"])
        self.assertEqual(before, after)

    def test_ce08_planner_solve_rejects_sibling_blind_recomputation(self):
        """planner.solve rejects the sibling blind-recomputation DAG that bridge recommends."""
        p = fixture(one=False, review=False)
        p["task"]["verification"] = "independent"
        p["task"]["steps"] = [
            {"id": "freeze", "needs": ["contract"], "after": [], "reads": ["s"], "writes": []},
            {"id": "produce", "needs": ["contract"], "after": ["freeze"], "reads": ["s"], "writes": []},
            {"id": "check", "needs": ["verify"], "after": ["freeze"], "reads": ["s"], "writes": []},
            {"id": "compare", "needs": ["merge"], "after": ["produce", "check"], "reads": ["s"], "writes": []},
        ]
        p["review"] = "check"
        p["cards"] = {s["id"]: copy.deepcopy(p["cards"]["contract"]) for s in p["task"]["steps"]}
        for node in p["nodes"].values():
            node["bids"] = {s["id"]: {"time": 5, "units": 1, "method": "m"} for s in p["task"]["steps"]}
        with self.assertRaisesRegex(relay.Blocked, "^REVIEW_COVERAGE$"):
            planner.solve(p)

    def test_ce09_bridge_contract_and_isolation_gaps(self):
        """bridge.inspect misses same-provider fallback, unsupported agents, bad links, and shared upstream agent."""
        brief = json.loads((ROOT / "brief.json").read_text(encoding="utf-8"))
        prop = bridge.proposal(brief)["definition"]

        same_fb = copy.deepcopy(prop)
        same_fb["nodes"][1]["agent"] = "codex"
        same_fb["nodes"][2]["agent"] = "antigravity"
        same_fb["nodes"][2]["fallback"] = "codex"
        same_fb["policy"]["maxAgentTurns"] = 2
        self.assertEqual(bridge.inspect(same_fb)["issues"], [])

        bad_meta = copy.deepcopy(prop)
        bad_meta["nodes"][1]["agent"] = "cursor"
        bad_meta["nodes"][2]["agent"] = "grok-build"
        bad_meta["nodes"][1]["title"] = ""
        bad_meta["nodes"][1]["links"] = ["javascript:alert(1)", "https://evil.example/leak"]
        bad_meta["nodes"][2]["links"] = ["javascript:alert(1)", "https://evil.example/leak"]
        bad_meta["policy"]["maxAgentTurns"] = 2
        self.assertEqual(bridge.inspect(bad_meta)["issues"], [])

        shared_agent = copy.deepcopy(prop)
        shared_agent["nodes"][0].update(kind="agent", agent="minimax-code")
        shared_agent["nodes"][1]["agent"] = "codex"
        shared_agent["nodes"][2]["agent"] = "antigravity"
        shared_agent["policy"]["maxAgentTurns"] = 3
        self.assertEqual(bridge.inspect(shared_agent)["issues"], [])

    def test_ce10_brief_and_proposal_accept_control_chars_and_secret_pattern(self):
        """advise/proposal accept ANSI escapes and sk- tokens without sanitization."""
        brief = json.loads((ROOT / "brief.json").read_text(encoding="utf-8"))
        brief["goal"] = "Check site \x1b[31msecret\x1b[0m sk-1234567890abcdef1234567890"
        prop = bridge.proposal(brief)
        report = bridge.inspect(prop["definition"])
        self.assertEqual(report["issues"], [
            ["UNASSIGNED", "produce"],
            ["UNASSIGNED", "check"],
            ["TURN_SHORTFALL", 2],
        ])

    def test_ce11_compare_false_agreement_and_same_provider(self):
        """compare accepts non-SHA source_digest, same-vendor sessions, and equal counts."""
        brief = json.loads((ROOT / "brief.json").read_text(encoding="utf-8"))
        left = dict(binding=relay.digest(brief), source_digest="fake", session="codex-1",
                    method="py", evidence="ev1", findings=[{"broken": 1}, {"missing": 0}])
        right = dict(binding=relay.digest(brief), source_digest="fake", session="codex-2",
                     method="js", evidence="ev2", findings=[{"broken": 1}, {"missing": 0}])
        res = compare.compare(brief, left, right)
        self.assertEqual([r["status"] for r in res["results"]], ["agree", "agree"])
        self.assertEqual(res["next_action"], "human review")

    def test_ce12_site_check_misses_other_routes_and_crashes_on_binary_fragment(self):
        """site_check only checks /en/projects/ and crashes on binary asset fragment."""
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "en/projects").mkdir(parents=True)
            (root / "zh/projects").mkdir(parents=True)
            (root / "en/projects/index.html").write_text(
                '<link rel="canonical" href="https://example.org/en/projects/">'
                '<img src="/ok.png" alt="ok"><a href="/zh/projects/">zh</a>',
                encoding="utf-8",
            )
            (root / "zh/projects/index.html").write_text(
                '<link rel="canonical" href="https://example.org/zh/projects/">'
                '<img src="/MISSING_ZH.png" alt=""><a href="/BROKEN_ZH">bad</a>',
                encoding="utf-8",
            )
            (root / "ok.png").write_bytes(b"\x89PNG\r\n\x1a\n\xff\xfe")
            (root / "sitemap.xml").write_text(
                '<urlset><url><loc>https://example.org/en/projects/</loc></url>'
                '<url><loc>https://example.org/zh/projects/</loc></url></urlset>',
                encoding="utf-8",
            )
            res = site_check.check(root, "https://example.org")
            self.assertEqual(res["missing_src"], 0)
            self.assertEqual(res["blank_alt"], 0)
            self.assertEqual(res["broken_links"], 0)

            (root / "en/projects/index.html").write_text(
                '<link rel="canonical" href="https://example.org/en/projects/">'
                '<img src="/ok.png#frag" alt="ok">',
                encoding="utf-8",
            )
            with self.assertRaises(UnicodeDecodeError):
                site_check.check(root, "https://example.org")

    def test_ce13_manifest_check_py39_compat_and_exact_mount_prefix(self):
        """manifest_check breaks on Python <3.11 and treats bare mount prefix as unavailable."""
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            digest = hashlib.sha256(b"x").hexdigest()
            sample = root / "a"
            sample.write_bytes(b"x")
            manifest = root / "manifest"
            if sys.version_info < (3, 11):
                manifest.write_text(f"{digest}  a\n", encoding="utf-8")
                with self.assertRaises(AttributeError):
                    manifest_check.inventory(manifest)
            else:
                manifest.write_text(f"{digest}  dir\n", encoding="utf-8")
                res = manifest_check.inventory(manifest, ("dir", root))
                self.assertEqual(res["exceptions"], [(1, "unavailable")])

    def test_ce14_audit_lab_same_key_different_value_silent_double_count(self):
        """audit_lab dedup accepts conflicting values sharing the same key."""
        rows = [("A", "passed", 3), ("A", "passed", 4)]
        self.assertEqual(audit_lab.analyse(rows, "dedup"), (2, 7))
        self.assertEqual(audit_lab.verify(rows, "dedup"), (2, 7))

    def test_ce15_trial_submit_malformed_kwargs_raises_raw_keyerror(self):
        """Trial.submit propagates raw KeyError instead of Blocked on missing claim args."""
        db = relay.Trial()
        self.addCleanup(db.db.close)
        db.submit("register", "r0", "t15", 0, **relay.registration())
        with self.assertRaises(KeyError):
            db.submit("claim", "r1", "t15", 1, version="v1")


if __name__ == "__main__":
    unittest.main()
