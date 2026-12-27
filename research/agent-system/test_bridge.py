import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from bridge import inspect, demo, Blocked


class Bridge(unittest.TestCase):
    def check(self,d):
        return inspect(d,"check",["produce"])["issues"]

    def test_leak(self):
        issues=self.check(demo(False))
        self.assertIn(["DIRECT_RESULT_VISIBLE","produce","check"],issues)
        self.assertIn(["TURN_SHORTFALL",1],issues)

    def test_split(self):
        d=demo(True)
        self.assertEqual(self.check(d),[["UNASSIGNED","produce"],["UNASSIGNED","check"]])
        d["nodes"][1]["agent"]=d["nodes"][2]["agent"]="codex"
        self.assertIn(["SAME_PROVIDER_REVIEW","produce","check"],self.check(d))

    def test_join(self):
        d=demo(True)
        d["nodes"].pop()
        self.assertIn(["NO_COMPARISON_JOIN","check"],self.check(d))

    def test_cycle(self):
        d=demo(False)
        d["nodes"][0]["dependsOn"]=["compare"]
        with self.assertRaisesRegex(Blocked,"CYCLE"):
            self.check(d)

    def test_no_echo(self):
        d=demo(True)
        d["nodes"][3]["goal"]="test-hidden-text"
        d["policy"]["maxDepth"]=2
        r=inspect(d)
        self.assertFalse(r["dispatch"])
        self.assertFalse(r["blind_checked"])
        self.assertNotIn("test-hidden-text",str(r))
        self.assertIn(["GRAPH_DEPTH",3],r["issues"])

    def test_nested(self):
        d=demo(False)
        d["nodes"].append(dict(d["nodes"][0],id="intermediate",dependsOn=["produce"]))
        d["nodes"][2]["dependsOn"]=["intermediate"]
        self.assertIn(["CHECK_TRANSITIVE_DISCLOSURE","produce","check"],self.check(d))


if __name__=="__main__":
    unittest.main()
