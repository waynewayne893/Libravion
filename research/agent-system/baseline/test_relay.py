"""Version 1. Offline contract tests. No provider, network, or existing user DB."""
import copy
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import relay as r

CASES = r.load_cases()
HERE = Path(__file__).resolve().parent


class Planning(unittest.TestCase):
    def setUp(self):
        self.task = copy.deepcopy(CASES["studio-large"])

    def test_eight_plans(self):
        expected = ["coordinated","single+verify","bounded-discovery","parallel"]
        for project, route in zip(("studio","paper","venture","libravion"),expected):
            self.assertEqual(r.plan(CASES[project+"-small"])["advice"], "single")
            result = r.plan(CASES[project+"-large"])
            self.assertEqual(result["advice"],route)
            self.assertFalse(result["dispatch"])

    def test_quota_scenarios(self):
        db = r.Trial()
        self.addCleanup(db.db.close)
        runs = [r.quota_demo(t,db) for k,t in CASES.items() if k.endswith("-quota")]
        self.assertEqual(len(runs),4)
        for run in runs:
            self.assertEqual(run["events"],["register","claim","started","quota","settle",
                                            "claim","started","finish","review"])
            self.assertEqual((run["attempt"],run["state"],run["review"],run["acceptance"]),
                             (2,"succeeded","passed","pending"))

    def test_read_write_collision(self):
        self.task["steps"][1]["reads"].append("working-copy")
        result = r.plan(self.task)
        self.assertEqual(result["advice"],"sequence")
        self.assertIn("RESOURCE_CONFLICT",result["checks"])

    def test_unsafe_graph(self):
        for parent in ("integration","missing"):
            self.task["steps"][0]["after"]=[parent]
            with self.assertRaisesRegex(r.Blocked,"CYCLE"):
                r.plan(self.task)

    def test_resource_bounds(self):
        for field,value,reason in [("depth",2,"LIMIT"),("slots",True,"LIMIT"),("data","SECRET","SCOPE"),
                                   ("explore",1,"LIMIT"),("risk","R1","WRITE_SCOPE"),("extra",1,"SCHEMA")]:
            with self.assertRaisesRegex(r.Blocked,reason):
                r.plan(dict(self.task, **{field:value}))

    def test_human_and_no_gain(self):
        result=r.plan(dict(self.task,risk="R3",parallel_gain="unknown"))
        self.assertEqual(result["advice"],"sequence")
        self.assertIn("HUMAN_GATE",result["checks"])
        self.assertIn("HUMAN_GATE",r.plan(CASES["paper-small"])["checks"])

    def test_no_recursion(self):
        with self.assertRaisesRegex(r.Blocked,"DEPTH_LIMIT"):
            r.plan(dict(self.task,depth=1,explore=True))

    def test_cli_controls(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"case.json"
            def call():
                return subprocess.run([sys.executable,"-I","-B",str(HERE/"relay.py"),"plan",str(path)],
                                      capture_output=True,text=True,timeout=8)
            self.assertEqual(call().returncode,3)  # missing input is not a policy success
            path.write_text('{"data":"PUBLIC","data":"SECRET"}')
            self.assertEqual(call().returncode,2)
            path.write_text(json.dumps(self.task))
            self.assertEqual(json.loads(call().stdout)["advice"],"coordinated")


class Journal(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path=Path(tmp.name)/"mock.sqlite"
        self.db=r.Trial(self.path)
        self.addCleanup(self.db.db.close)
        self.db.submit("register","init","t",0,**r.registration())
        self.a=dict(by="sim-a",attempt=1)

    def emit(self, op, **kw):
        rev=self.db.get("t")["rev"]
        return self.db.submit(op,"r"+str(rev),"t",rev,**kw)["current"]

    def claim(self, who="sim-a"):
        args=r.claim_args(self.db.get("t"),who)
        self.emit("claim",**args)
        return args

    def running(self):
        args=self.claim()
        self.emit("started",**self.a,node=args["node"],now=2,run="sim-run")

    def test_replay_including_late_replay(self):
        args=self.claim()
        self.emit("lost",**self.a)
        self.assertTrue(self.db.submit("claim","r1","t",1,**args)["replayed"])
        self.assertEqual(self.db.get("t")["state"],"unknown")
        args["now"]=10
        with self.assertRaisesRegex(r.Blocked,"ID_CONFLICT"):
            self.db.submit("claim","r1","t",1,**args)

    def test_crash_between_intent_and_ack(self):
        self.claim()
        second=r.Trial(self.path)
        self.addCleanup(second.db.close)
        s=second.get("t")
        self.assertEqual(s["state"],"intent")
        with self.assertRaisesRegex(r.Blocked,"OWNED"):
            second.submit("claim","reroute","t",2,**r.claim_args(s,"sim-b"))

    def test_two_connections_one_owner(self):
        gate=threading.Barrier(2)
        outcomes=[]
        def claim(who):
            other=r.Trial(self.path)
            try:
                args=r.claim_args(other.get("t"),who)
                gate.wait(timeout=3)
                other.submit("claim","req-"+who,"t",1,**args)
                outcomes.append("ok")
            except r.Blocked as e:
                outcomes.append(str(e))
            finally:
                other.db.close()
        workers=[threading.Thread(target=claim,args=(who,)) for who in ("sim-a","sim-b")]
        for w in workers:w.start()
        for w in workers:w.join(6)
        self.assertEqual(sorted(outcomes),["STALE_REV","ok"])
        self.assertEqual(self.db.get("t")["budget"],1)

    def test_cross_task_write_conflict(self):
        self.running()
        s=self.db.submit("register","init2","u",0,**r.registration())["current"]
        with self.assertRaisesRegex(r.Blocked,"WRITE_CONFLICT"):
            self.db.submit("claim","u1","u",1,**r.claim_args(s,"sim-b"))

    def test_unavailable_or_bad_approval(self):
        for key,value in [("approved",False),("quota",None),("quota",0),("expires",1),("remote",True),
                          ("pricing","api"),("origin","tool-allow"),("skills",[]),("node","sim-z")]:
            args=r.claim_args(self.db.get("t"))
            args["node"][key]=value
            with self.assertRaisesRegex(r.Blocked,"AUTH|UNAVAILABLE"):
                self.emit("claim",**args)
        self.assertEqual(self.db.get("t")["attempt"],0)

    def test_secret_context_rejected(self):
        args=r.claim_args(self.db.get("t"))
        args["ctx"]["next"]["class"]="SECRET"
        with self.assertRaisesRegex(r.Blocked,"DISCLOSURE"):
            self.emit("claim",**args)

    def test_minimal_context(self):
        args=r.claim_args(self.db.get("t"))
        p=r.render(args["ctx"],["next"],r.Mock(**args["node"]),"example","v1")
        self.assertNotIn("excluded",json.dumps(p))
        self.assertNotIn("body",json.dumps(self.claim() and self.db.get("t")))

    def test_stale_or_unapproved(self):
        for field,value,reason in [("project","other","STALE"),("version","v2","STALE"),
                     ("body","new","PREVIEW_CHANGED"),("to",["sim-b"],"DISCLOSURE"),
                     ("confirmed",False,"DISCLOSURE"),("body","x"*2049,"CONTEXT")]:
            args=r.claim_args(self.db.get("t"))
            args["ctx"]["next"][field]=value
            with self.assertRaisesRegex(r.Blocked,reason):
                self.emit("claim",**args)

    def test_no_remote_or_secret(self):
        ctx=r.claim_args(self.db.get("t"))["ctx"]
        node=r.Mock("sim-a",("readback",),remote=True)
        with self.assertRaisesRegex(r.Blocked,"REMOTE"):
            r.preview(ctx,["next"],node,"example","v1")
        ctx["next"]["class"]="INTERNAL"
        with self.assertRaisesRegex(r.Blocked,"DISCLOSURE"):
            r.preview(ctx,["next"],node,"example","v1",True)

    def test_changed_or_expired(self):
        q=self.claim()
        for node,now in [(q["node"],100),(dict(q["node"],quota=0),3)]:
            with self.assertRaisesRegex(r.Blocked,"RECHECK"):
                self.emit("started",**self.a,node=node,now=now,run="sim-run")

    def test_unknown_and_late_events(self):
        self.running()
        self.emit("lost",**self.a)
        for key in ("root_stopped","children_stopped","effects_checked"):
            with self.assertRaisesRegex(r.Blocked,"UNSETTLED"):
                self.emit("settle",**self.a,checkpoint="snap",**dict(r.observation(),**{key:False}))
        self.assertEqual(self.db.get("t")["owner"],"sim-a")
        self.emit("settle",**self.a,checkpoint="snap",**r.observation())
        args=r.claim_args(self.db.get("t"),"sim-b")
        for key in ("checkpoint","criteria","version"):
            with self.assertRaisesRegex(r.Blocked,"INPUT_MISMATCH"):
                self.emit("claim",**dict(args,**{key:"wrong"}))
        self.claim("sim-b")
        with self.assertRaisesRegex(r.Blocked,"FENCED"):
            self.emit("finish",**self.a,output="late",**r.observation())

    def test_pause_and_failed_budget(self):
        self.running()
        self.emit("pause",**self.a)
        self.emit("settle",**self.a,checkpoint="s1",**r.observation())
        args=self.claim()
        b=dict(by="sim-a",attempt=2)
        self.emit("started",**b,run="r2",now=3,node=args["node"])
        self.emit("failed",**b)
        self.emit("settle",**b,checkpoint="s2",**r.observation())
        with self.assertRaisesRegex(r.Blocked,"BUDGET"):
            self.claim()

    def test_revocation_overrides_pause(self):
        self.running()
        self.emit("quota",**self.a)
        self.emit("revoke",**self.a)
        with self.assertRaisesRegex(r.Blocked,"OWNED"):
            self.claim("sim-b")
        end=self.emit("settle",**self.a,checkpoint="s",**r.observation())
        self.assertEqual(end["state"],"cancelled")
        with self.assertRaisesRegex(r.Blocked,"FINAL"):
            self.claim("sim-b")

    def test_disclosure_change(self):
        for key,value in (("class","INTERNAL"),("to",["sim-a","sim-b"])):
            args=r.claim_args(self.db.get("t"))
            args["ctx"]["next"][key]=value
            with self.assertRaisesRegex(r.Blocked,"PREVIEW_CHANGED"):
                self.emit("claim",**args)

    def test_all_candidates_unknown_or_ineligible(self):
        s=self.db.get("t")
        pool=[r.Mock("sim-a",("readback",),quota=None), r.Mock("sim-b",("readback",),context_bytes=4)]
        with self.assertRaisesRegex(r.Blocked,"NO_MATCH"):
            r.choose(s,pool,10,256)
        pool.append(r.Mock("sim-v",("readback",)))
        self.assertEqual(r.choose(s,pool,10,256).node,"sim-v")
        self.running()
        with self.assertRaisesRegex(r.Blocked,"NOT_RELEASED"):
            r.choose(self.db.get("t"),pool,10,256)

    def test_cancel(self):
        self.running()
        self.emit("cancel",**self.a)
        with self.assertRaisesRegex(r.Blocked,"OWNED"):
            self.claim()
        self.emit("settle",**self.a,checkpoint="s1",**r.observation())
        with self.assertRaisesRegex(r.Blocked,"FINAL"):
            self.claim()

    def test_revoke(self):
        self.claim()
        self.emit("revoke",**self.a)
        end=self.emit("settle",**self.a,checkpoint="s",**r.observation())
        self.assertEqual(end["state"],"cancelled")

    def test_review_and_rejection(self):
        self.running()
        self.emit("finish",**self.a,output="v2",**r.observation())
        v=dict(output="v2",receipt="check",ok=True)
        with self.assertRaisesRegex(r.Blocked,"REVIEW"):
            self.emit("review",by="sim-a",**v)
        with self.assertRaisesRegex(r.Blocked,"NEEDS_REVIEW"):
            self.emit("decide",by="fixture-human",**v)
        self.emit("review",by="sim-v",**v)
        with self.assertRaisesRegex(r.Blocked,"DECISION"):
            self.emit("decide",by="sim-v",**v)
        s=self.emit("decide",by="fixture-human",**dict(v,ok=False))
        self.assertEqual((s["state"],s["review"],s["acceptance"]),("succeeded","passed","rejected"))

if __name__=="__main__":
    unittest.main(verbosity=2)
