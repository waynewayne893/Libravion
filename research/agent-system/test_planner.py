import copy
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT))
from planner import solve, old, Blocked, packed
from experiments import fixture, run, CASES
from resume import demonstration, propose
import audit_lab


class Planning(unittest.TestCase):
    def setUp(self):
        self.p = fixture()
        self.n = self.p["nodes"]
        self.t = self.p["task"]

    def test_team_size_versus_time(self):
        self.assertEqual(solve(self.p)["plan"]["team"],["sim-a"])
        self.assertEqual(solve(self.p,"fastest")["plan"]["finish"],14)
        self.p["deadline"]=16
        self.assertEqual(len(solve(self.p)["plan"]["team"]),2)
        self.p["work_limit"]=20
        self.assertIsNone(solve(self.p)["plan"])

    def test_no_parallel_default(self):
        for signal in ("unknown","no"):
            self.t["parallel_gain"]=signal
            self.assertIsNone(solve(self.p,"parallel")["plan"])

    def test_serial_oracle(self):
        # Independent closed form over 2 ordered units with a mandatory dependency.
        for a in range(4):
            for b in range(4):
                for deadline in range(9,24):
                    p=fixture()
                    p["task"]["steps"].pop()
                    p["task"]["steps"][1]["after"]=["contract"]
                    del p["cards"]["merge"]
                    for n in p["nodes"].values():
                        n["bids"].pop("merge",None)
                    p["pools"].update(a=a,b=b)
                    p["deadline"]=deadline
                    expected=[(size,time) for na,nb,size,time in [
                        (2,0,1,17),(0,2,1,17),(1,1,2,17),(1,1,2,25)]
                        if na<=a and nb<=b and time<=deadline]
                    plan=solve(p)["plan"]
                    self.assertEqual((len(plan["team"]),plan["finish"]) if plan else None,
                                     min(expected,default=None))

    def test_shared_pool(self):
        self.n["sim-b"]["pool"]="a"
        self.p["pools"]["a"]=2
        self.assertIsNone(solve(self.p)["plan"])

    def test_unknown_quota_or_stale(self):
        for field,v in [("until",None),("until",7),("bytes",False),("approved",1),("pricing","unknown")]:
            p = fixture()
            p["nodes"]["sim-a"][field]=v
            p["pools"]["b"]=None
            self.assertIsNone(solve(p)["plan"])

    def test_conflicts(self):
        self.t["risk"]="R2"
        self.t["steps"][0]["writes"]=["snapshot"]
        self.assertIsNone(solve(self.p,"parallel")["plan"])
        self.assertIsNotNone(solve(self.p,"sequence")["plan"])

    def test_cycle(self):
        self.t["steps"][0]["after"]=["merge"]
        with self.assertRaisesRegex(Blocked,"CYCLE"):
            solve(self.p)

    def test_human_gate(self):
        for k,v in [("risk","R3"),("data","RESTRICTED"),("verification","human"),("explore",True)]:
            p=fixture()
            p["task"][k]=v
            with self.assertRaisesRegex(Blocked,"HUMAN"):
                solve(p)

    def test_no_real(self):
        self.p["mode"]="live"
        with self.assertRaisesRegex(Blocked,"NO_LIVE"):
            solve(self.p)

    def test_search_cap(self):
        for i in range(9):
            k="step"+str(i)
            self.t["steps"].append(dict(self.t["steps"][0],id=k))
            self.p["cards"][k]=self.p["cards"]["contract"]
            for a in ("sim-a","sim-b"):
                self.n[a]["bids"][k]=self.n[a]["bids"]["contract"]
        self.n["sim-c"]=copy.deepcopy(self.n["sim-a"])
        for c in self.p["board"].values():
            if "sim-c" not in c["to"]:
                c["to"].append("sim-c")
        with self.assertRaisesRegex(Blocked,"SEARCH_LIMIT"):
            solve(self.p)

    def test_independence(self):
        p=fixture(review=True)
        p["nodes"]["sim-b"]["approved"]=False
        v=p["nodes"]["sim-v"]
        self.assertNotIn("prior",solve(p)["plan"]["context"]["audit"]["ids"])
        v["domain"]="origin-a"
        self.assertIsNone(solve(p)["plan"])
        v["domain"]="origin-v"
        v["bids"]["audit"]["method"]="primary"
        self.assertIsNone(solve(p)["plan"])

    def test_review_scope(self):
        p=fixture(review=True)
        p["task"]["steps"][-1]["after"]=["contract"]
        with self.assertRaisesRegex(Blocked,"REVIEW"):
            solve(p)

    def test_context_mandatory(self):
        for field,value in [("class","SECRET"),("version","outdated"),("project","other"),("confirmed",False),("to",[])]:
            p=fixture()
            p["board"]["limits"][field]=value
            self.assertIsNone(solve(p)["plan"])

    def test_optional(self):
        self.p["board"]["source"]["class"]="SECRET"
        self.assertNotIn("source",solve(self.p)["plan"]["context"]["contract"]["ids"])

    def test_bytes_and_digest(self):
        before = solve(self.p)
        self.p["board"]["goal"]["body"]="核对！"
        after = solve(self.p)
        self.assertNotEqual(before["binding"],after["binding"])
        self.assertNotEqual(before["plan"]["context"]["merge"]["preview"],
                            after["plan"]["context"]["merge"]["preview"])
        self.p["board"]["goal"]["body"]="核"*100
        self.assertIsNone(solve(self.p)["plan"])

    def test_quota_resume(self):
        d=demonstration(fixture(one=True))
        self.assertEqual(d["before"]["reason"],"RECONCILE")
        self.assertEqual(d["after"]["next_attempt"],2)
        self.assertIn("checkpoint",d["after"]["plan"]["context"]["contract"]["ids"])
        self.assertEqual(d["after"]["plan"]["team"],["sim-b"])

    def test_revoke(self):
        for reason in ("revoke","cancel"):
            d=demonstration(fixture(one=True),reason)
            self.assertEqual(d["settled"],"cancelled")
            self.assertEqual(d["after"]["status"],"blocked")

    def test_shared_outage(self):
        p=fixture(one=True)
        p["nodes"]["sim-b"]["pool"]="a"
        self.assertIsNone(demonstration(p)["after"]["plan"])

    def test_settled_but_deadline(self):
        p=fixture(one=True)
        p["deadline"]=14
        self.assertIsNone(demonstration(p)["after"]["plan"])

    def test_schedule_properties(self):
        for case in CASES:
            for policy in ("minimum","parallel","single","sequence","fastest"):
                p=fixture(case)
                r=solve(p,policy)
                self.assertNotIn("Previous transcript",json.dumps(r))
                self.assertFalse(r["dispatch"])
                rows=r["plan"]["timeline"]
                self.assertEqual(len(rows),3)
                self.assertEqual(sum(r["plan"]["units"].values()),3)
                self.assertEqual(rows[2]["step"],"merge")
                for row in rows[:2]:
                    d=0 if row["owner"]==rows[2]["owner"] else p["transfer"]
                    self.assertGreaterEqual(rows[2]["start"],row["end"]+d)
                self.assertEqual(r["feasible"]+sum(r["rejected"].values()),r["evaluated"])

    def test_faults(self):
        r=audit_lab.run()
        self.assertEqual(sum(t["wrong"] for t in r["trials"]),8)
        for t in r["trials"]:
            self.assertEqual(t["wrong"],t["separate_flags"])
            self.assertFalse(t["repeat_flags"])
        self.assertTrue(r["shared_omission"]["agreed"])
        self.assertFalse(r["shared_omission"]["correct"])

    def test_reproduce(self):
        for name,data in [("results",run()),("example",fixture()),("audit-results",audit_lab.run())]:
            self.assertEqual(json.loads((ROOT/(name+".json")).read_text()),json.loads(json.dumps(data)))


if __name__=="__main__":
    unittest.main()
