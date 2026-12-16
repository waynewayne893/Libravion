"""Offline v7 SQL probes. Run python3 -B tests/safety_sql.py from src-tauri.
Uses actual SQL literals, no Rust execution. All databases are in memory.
"""
from pathlib import Path
import hashlib
import json
import re
import sqlite3
import unittest

ROOT = Path(__file__).resolve().parents[1] / "src"
FILES = ["continuity/settlement.rs", "continuity/ledger.rs", "continuity/checkpoint.rs",
         "continuity/mod.rs", "agent_adapter/governance/pool.rs",
         "agent_adapter/governance/storage.rs", "agent_adapter/governance/ranking.rs"]
SQL = [s for f in FILES for s in re.findall(r'"((?:INSERT|SELECT|UPDATE|WITH RECURSIVE)[^"]*)"',
                                             (ROOT/f).read_text(encoding="utf-8")) if "{axis}" not in s]


def query(prefix):
    result = [s for s in SQL if s.startswith(prefix)]
    assert len(result) == 1, (prefix, result)
    return result[0]


def body(v):
    return json.dumps(v, separators=(",", ":"))


def sha(s):
    return hashlib.sha256(s.encode()).hexdigest()


def schema(name):
    return (ROOT/name).read_text(encoding="utf-8")


V5 = schema("agent_adapter/governance.sql")
V6 = schema("continuity/safety.sql")
V7 = schema("continuity/safety_v7.sql")
STARTUP = query("INSERT INTO journal(dispatch,kind,detail) SELECT dispatch,'restart'")


class Safety(unittest.TestCase):
    def setUp(self):
        db = sqlite3.connect(":memory:", isolation_level=None)
        self.addCleanup(db.close)
        self.db = db
        self.x = db.execute
        db.executescript("PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY;" + schema("schema.sql") +
                         "ALTER TABLE turns ADD COLUMN runtime_id TEXT; ALTER TABLE turns ADD COLUMN request_id TEXT;"
                         "CREATE UNIQUE INDEX turn_request ON turns(request_id);" + schema("continuity/schema.sql"))
        self.x("INSERT INTO projects(name) VALUES('test')")
        self.x("INSERT INTO goals(project) VALUES(1)")
        self.x("INSERT INTO revisions(goal,rev,contract) VALUES(1,1,'{}')")
        for n, state in enumerate(["RUNNING", "UNKNOWN", "SUCCEEDED"], 1):
            d, i, p = f"d{n}", f"i{n}", f"p{n}"
            self.x("INSERT INTO tasks(project,logical,goal,rev,spec,epoch) VALUES(1,?,1,1,'{}',1)", (d,))
            intent = body(dict(task=n, dispatch=d, instance=i, runtime=f"r{n}", permit=p))
            self.x("INSERT INTO permits(ref,binding,approver,expires) VALUES(?,?,'human',unixepoch()+600)", (p,intent))
            self.x(query("INSERT INTO attempts("), (d,n,1,"build",1,i,p,intent,sha(intent)))
            self.x("UPDATE attempts SET execution=? WHERE dispatch=?", (state,d))
        self.x("UPDATE attempts SET ownership='RELEASE_PENDING',proof='legacy',stop='STOP_CONFIRMED' WHERE dispatch='d3'")
        self.x("INSERT INTO journal(dispatch,event,kind,detail) VALUES('d3','legacy','observation','[]')")
        self.x("INSERT INTO checkpoints(dispatch,revision,body,digest) VALUES('d3',1,'{}','old')")
        self.x("INSERT INTO evidence VALUES('old',x'ff')")
        self.now = self.one("SELECT unixepoch()")

    def one(self, sql, *args):
        return self.x(sql, args).fetchone()[0]

    def migrate(self):
        self.db.executescript("BEGIN EXCLUSIVE;" + V5 + V6 + V7 + STARTUP + "COMMIT;")
        self.assertEqual(self.one("PRAGMA user_version"), 7)
        self.assertEqual(self.one("PRAGMA integrity_check"), "ok")
        self.assertFalse(self.x("PRAGMA foreign_key_check").fetchall())

    def test_prepare_all_core_statements(self):
        self.migrate()
        statements = [part.strip() for sql in SQL for part in sql.split(";") if part.strip()]
        for sql in statements:
            # EXPLAIN compiles all statements without modifying the fixture.
            try:
                self.x("EXPLAIN " + sql)
            except sqlite3.ProgrammingError as e:
                count = int(re.search(r"uses (\d+)", str(e))[1])
                self.x("EXPLAIN " + sql, (None,)*count)
        print("SQL statements prepared", len(statements))

    def test_active_v4_and_migration_abort(self):
        self.x("CREATE TABLE release_decisions(sentinel)")
        with self.assertRaisesRegex(sqlite3.OperationalError, "already exists"):
            self.db.executescript("BEGIN EXCLUSIVE;" + V5 + V6 + V7)
        self.db.rollback()
        self.assertEqual(self.one("PRAGMA user_version"),4)
        self.assertEqual(self.one("SELECT count(*) FROM sqlite_master WHERE name IN ('pool_limits','stop_records')"),0)
        self.x("DROP TABLE release_decisions")
        self.migrate()
        self.assertEqual(self.x("SELECT execution,ownership,proof FROM attempts ORDER BY task").fetchall(),
                         [("UNKNOWN","HELD",None)]*2 + [("SUCCEEDED","RELEASE_PENDING",None)])
        self.assertEqual(self.one("SELECT detail FROM journal WHERE kind='legacy_proof'"),"legacy")
        self.assertEqual(self.one("SELECT digest FROM checkpoints"),"old")
        self.assertEqual(self.one("SELECT content FROM evidence"),b"\xff")
        self.assertEqual(self.one("SELECT count(*) FROM reservations"),0)

    def test_v5_prior_exhaustion(self):
        self.db.executescript(V5)
        self.x("INSERT INTO journal(dispatch,kind,detail) VALUES('d2','observation',?)",(body([{},'exhausted']),))
        self.db.executescript("BEGIN EXCLUSIVE;" + V6 + V7 + STARTUP + "COMMIT;")
        self.assertGreaterEqual(self.watermark("any","any","any"),self.now)

    def test_v5_late_exhaustion_after_settled_release(self):
        # v5 already has a released attempt whose reservation was settled.
        # A *late* exhausted observation (kind='late') for that same instance
        # was recorded after the release. v6 observe() would still widen the
        # invalidation; the v5->v6 migration must preserve that fence.
        self.db.executescript(V5)
        self.x("INSERT INTO pool_limits(pool,capacity,concurrency,state,windows) VALUES('shared',4,2,'\"available\"',?)", (body(['day']),))
        self.x("INSERT INTO scheduling_policy VALUES(1,'{}')")
        fingerprint = self.one("SELECT fingerprint FROM attempts WHERE dispatch='d1'")
        self.x("UPDATE attempts SET execution='SUCCEEDED',stop='STOP_CONFIRMED',ownership='RELEASED',proof='stop' WHERE dispatch='d1'")
        self.x("INSERT INTO reservations(dispatch,instance,task,fingerprint,pool,units,policy,revision,expires,plan,state,changed) "
               "VALUES('d1','i1',1,?,'shared',2,1,1,unixepoch()+600,'{}','settled',unixepoch()-20)", (fingerprint,))
        detail = body([{'instance':'i1','epoch':1,'seq':0},'exhausted'])
        self.x("INSERT INTO journal(dispatch,event,kind,detail) VALUES('d1','late-exhaustion','late',?)", (detail,))
        self.assertEqual(self.one("SELECT state FROM reservations WHERE dispatch='d1'"), 'settled')
        self.now = self.one("SELECT unixepoch()")
        self.db.executescript("BEGIN EXCLUSIVE;" + V6 + V7 + STARTUP + "COMMIT;")
        self.assertEqual(self.one("PRAGMA user_version"), 7)
        self.assertEqual(self.one("SELECT ownership FROM attempts WHERE dispatch='d1'"), 'RELEASED')
        self.assertEqual(self.one("SELECT state FROM reservations WHERE dispatch='d1'"), 'settled')
        self.assertGreaterEqual(self.watermark('shared','a','r1'), self.now)

    def watermark(self, pool, account, runtime):
        return self.one(query("SELECT max(invalidated)"), pool, account, runtime)

    def test_scopes_reopen_and_rollback(self):
        self.migrate()
        insert = query("INSERT INTO quota_invalidations")
        for scope, subject, match in [("runtime","r1",[1,0,0,0]),("account","a",[1,1,0,0]),
                                      ("pool","shared",[1,1,1,0]),("workspace",None,[1,1,1,1])]:
            self.x("BEGIN IMMEDIATE")
            self.x(insert, ("d1","exhausted",scope,subject))
            keys = [("shared","a","r1"),("shared","a","r2"),("shared","b","r3"),("solo","b","r4")]
            self.assertEqual([int(self.watermark(*k) is not None) for k in keys],match)
            self.db.rollback()
            self.assertIsNone(self.watermark(*keys[0]))
        self.x(insert, ("d1","exhausted","pool","shared"))
        before = self.watermark("shared","a","r1")
        self.db.executescript(STARTUP)
        self.assertEqual(self.watermark("shared","b","r2"),before)
        self.assertGreaterEqual(before,self.now)

    def test_legacy_release_atomicity_and_scope(self):
        self.migrate()
        cas = query("UPDATE attempts SET ownership='RELEASED'")
        settle = query("UPDATE reservations SET state='settled'")
        invalidate = query("INSERT INTO quota_invalidations")
        for subject in [None, "shared"]:
            self.x("BEGIN IMMEDIATE")
            self.assertEqual(self.x(cas, ("review","d3","i3",1,1)).rowcount,1)
            self.assertEqual(self.x(settle, ("review","d3","i3",1)).rowcount,0)
            self.x(invalidate, ("d3","legacy_release","pool" if subject else "workspace",subject))
            self.assertGreaterEqual(self.watermark("shared","a","r1"),self.now)
            self.assertEqual(self.watermark("solo","b","r2") is None,subject is not None)
            self.assertEqual(self.x(cas, ("review","d3","i3",1,1)).rowcount,0)
            self.db.rollback()
            self.assertEqual(self.one("SELECT ownership FROM attempts WHERE dispatch='d3'"),"RELEASE_PENDING")
            self.assertIsNone(self.watermark("shared","a","r1"))

    def test_shared_pool_bound_hold_and_every_window(self):
        self.migrate()
        self.x(query("INSERT INTO pool_limits"),("shared",4,2,'"available"',body(["day","week"])))
        self.x("INSERT INTO scheduling_policy VALUES(1,'{}')")
        self.x("DELETE FROM attempts WHERE task=2")
        samples = {}

        def observe(window, at):
            s = dict(observed=at, remaining=4, window=window)
            key = self.one(query("INSERT INTO quota_samples"),"shared",window,at,body(s))
            samples[window]=[key,s]

        for w in ["day","week"]:
            observe(w,self.now-50)
        for n in [1,2]:
            fp=sha(self.one("SELECT binding FROM permits WHERE ref=?",f"p{n}"))
            plan=body(dict(runtime=f"r{n}",account=f"a{n}",pool=dict(id="shared",samples=samples),offer_digest="off"))
            self.x(query("INSERT INTO reservations"),(f"d{n}",f"i{n}",n,fp,"shared",2,1,1,self.now+600,plan,self.now+600))
            if n==1:
                self.x(query("UPDATE reservations SET state='bound'"),("d1","i1",1,fp,"shared",2,1,1,body(samples),"off"))
        pool,account=self.x(query("SELECT h.pool,json_extract"),("d1",)).fetchone()
        self.assertEqual((pool,account),("shared","a1"))
        self.x(query("INSERT INTO quota_invalidations"),("d1","exhausted","pool",pool))
        watermark=self.watermark("shared","a2","r2")
        self.assertGreaterEqual(watermark,self.now)
        self.assertEqual(self.x(query("SELECT coalesce(sum(units)"),("shared","d2")).fetchone(),(2,1,None,None))
        seq_gate=self.one("SELECT max(after_sample) FROM quota_invalidations")
        fresh=lambda w:self.x(query("SELECT id,body,observed>"),("shared",w,watermark,seq_gate)).fetchone()[2]
        self.assertEqual([fresh("day"),fresh("week")],[0,0])
        # Test strictly-later SQL comparison with a synthetic DB time.
        observe("day",watermark)
        self.assertEqual(fresh("day"),0)
        observe("day",watermark+1)
        self.assertEqual([fresh("day"),fresh("week")],[1,0])
        observe("week",watermark+1)
        self.assertEqual([fresh("day"),fresh("week")],[1,1])
        self.assertEqual(self.x(query("UPDATE reservations SET state='bound'"),
            ("d2","i2",2,fp,"shared",2,1,1,body(samples),"off")).rowcount,0)
        self.x("BEGIN IMMEDIATE")
        self.x("UPDATE attempts SET ownership='RELEASED' WHERE dispatch='d1'")
        self.assertEqual(self.x(query("UPDATE reservations SET state='settled'"),("review","d1","i1",1)).rowcount,1)
        self.db.rollback()
        self.assertEqual(self.x("SELECT state FROM reservations ORDER BY task").fetchall(),[("bound",),("reserved",)])


    def test_pinned_decision_and_stop_journal(self):
        self.migrate()
        refs = dict(instance="a",jobs="b",process_tree="c",child_agents="d",remote_runs="e",
                    other_writers="f",reconciliation="g")
        detail = body([dict(instance="i1",epoch=1),dict(reconciled=["SUCCEEDED",refs])])
        self.x("INSERT INTO journal(dispatch,event,kind,detail) VALUES('d1','stop','observation',?)",(detail,))
        predicate = query("SELECT count(*) FROM journal WHERE dispatch=? AND event=? AND kind='observation'")
        self.assertEqual(self.one(predicate,"d1","stop",detail),1)
        self.x("UPDATE journal SET detail=json_remove(detail,'$[1].reconciled[1].remote_runs') WHERE event='stop'")
        self.assertEqual(self.one(predicate,"d1","stop",detail),0)
        self.x("UPDATE journal SET detail=? WHERE event='stop'",(detail,))
        proof = sha(detail)
        self.x(query("INSERT INTO stop_records"),("stop","d1",detail,proof))
        self.x("UPDATE attempts SET proof='stop',checkpoint=1 WHERE dispatch='d1'")
        cp = body(dict(proof_digest=proof,recipient="A"))
        self.x(query("INSERT INTO checkpoints"),("d1",1,cp,sha(cp)))
        decision = body(dict(revision=1,checkpoint_digest=sha(cp),proof_digest=proof))
        self.x(query("INSERT INTO release_decisions"),("review","d1",decision,sha(decision)))
        read = query("SELECT d.body,d.digest FROM release_decisions")
        self.assertEqual(self.one(read,"review","d1"),decision)
        self.x("UPDATE stop_records SET digest='other'")
        self.assertIsNone(self.x(read,("review","d1")).fetchone())
        self.x("UPDATE stop_records SET digest=?",(proof,))
        new = body(dict(proof_digest=proof,recipient="B"))
        self.x(query("INSERT INTO checkpoints"),("d1",2,new,sha(new)))
        self.x("UPDATE attempts SET checkpoint=2 WHERE dispatch='d1'")
        self.assertIsNone(self.x(read,("review","d1")).fetchone())

    def test_recovery_never_grants_execution(self):
        self.migrate()
        fp = self.one("SELECT fingerprint FROM attempts WHERE dispatch='d1'")
        add = query("INSERT INTO recovery_permits")
        check = query("SELECT count(*) FROM recovery_permits p")
        args = ("d1","i1",1,fp,"human","source",body(["settle"]),self.now+600)
        with self.assertRaises(sqlite3.IntegrityError):
            self.x(add,("p1",*args))
        self.x("UPDATE permits SET revoked=unixepoch()")
        self.x(add,("recovery",*args))
        with self.assertRaises(sqlite3.IntegrityError):
            self.x(query("INSERT INTO permits("),("recovery","{}","human",self.now+600))
        for action in ["start","resume","checkpoint","evidence","confirm","settle"]:
            self.assertEqual(self.one(check,"recovery",*args[:4],body(action)),int(action=="settle"))
        self.assertEqual(self.one(check,"recovery","d1","i2",1,fp,'"settle"'),0)
        self.assertEqual(self.one(check,"recovery","d1","i1",2,fp,'"settle"'),0)
        self.x(query("UPDATE recovery_permits SET revoked"),("recovery",))
        self.assertEqual(self.one(check,"recovery",*args[:4],'"settle"'),0)
        with self.assertRaises(sqlite3.IntegrityError):
            self.x("UPDATE recovery_permits SET revoked=NULL")
        with self.assertRaises(sqlite3.IntegrityError):
            self.x("UPDATE recovery_permits SET actions='[]'")
        self.x("""INSERT INTO recovery_permits(ref,dispatch,instance,epoch,fingerprint,issuer,authority,actions,issued,expires)
                  VALUES('expired',?,?,?,?,?,?,?,unixepoch()-10,unixepoch()-1)""",args[:-1])
        self.assertEqual(self.one(check,"expired",*args[:4],'"settle"'),0)
        self.assertEqual(self.one("SELECT count(*) FROM permits WHERE revoked IS NULL"),0)


    def test_v5_to_v7_clock_catchup_does_not_revive_sample(self):
        self.db.executescript(V5)
        self.x("INSERT INTO pool_limits(pool,capacity,concurrency,state,windows) VALUES('shared',4,2,'\"available\"',?)", (body(["day"]),))
        self.x("INSERT INTO scheduling_policy VALUES(1,'{}')")
        observed = self.now - 10
        self.x("INSERT INTO quota_samples(pool,window,observed,body) VALUES('shared','day',?,?)", (observed, body({"observed": observed})))
        sid = self.one("SELECT id FROM quota_samples WHERE pool='shared' AND window='day'")
        self.x("INSERT INTO journal(dispatch,kind,detail) VALUES('d1','observation',?)", (body([{}, "exhausted"]),))
        self.db.executescript("BEGIN EXCLUSIVE;" + V6 + V7 + STARTUP + "COMMIT;")
        self.assertEqual(self.one("PRAGMA user_version"), 7)
        self.assertEqual(self.one("SELECT after_sample FROM quota_invalidations"), sid)
        # Simulate time catching up (the old v6 time-only watermark would now accept).
        self.x("UPDATE quota_invalidations SET invalidated=unixepoch()-3600")
        watermark = self.one("SELECT max(invalidated) FROM quota_invalidations")
        seq = self.one("SELECT max(after_sample) FROM quota_invalidations")
        self.assertGreater(self.one("SELECT observed FROM quota_samples WHERE id=?", sid), watermark)
        self.assertEqual(self.x(query("SELECT id,body,observed>"), ("shared", "day", watermark, seq)).fetchone()[2], 0)
        # A new observation has a new id and may qualify again.
        at = self.one("SELECT unixepoch()")
        self.x(query("INSERT INTO quota_samples"), ("shared", "day", at, body({"observed": at})))
        self.assertEqual(self.x(query("SELECT id,body,observed>"), ("shared", "day", watermark, seq)).fetchone()[2], 1)

    def test_existing_v6_upgrade_adds_sequence_fences(self):
        self.db.executescript(V5 + V6)
        self.assertEqual(self.one("PRAGMA user_version"), 6)
        self.x("INSERT INTO pool_limits(pool,capacity,concurrency,state,windows) VALUES('shared',4,2,'\"available\"',?)", (body(["day"]),))
        self.x("INSERT INTO scheduling_policy VALUES(1,'{}')")
        observed = self.now - 10
        self.x("INSERT INTO quota_samples(pool,window,observed,body) VALUES('shared','day',?,?)", (observed, body({"observed": observed})))
        sid = self.one("SELECT max(id) FROM quota_samples")
        fingerprint = self.one("SELECT fingerprint FROM attempts WHERE dispatch='d1'")
        self.x("INSERT INTO reservations(dispatch,instance,task,fingerprint,pool,units,policy,revision,expires,plan,state,changed) "
               "VALUES('d1','i1',1,?,'shared',1,1,1,unixepoch()+600,'{}','settled',unixepoch()-20)", (fingerprint,))
        self.x("INSERT INTO quota_invalidations(dispatch,reason,scope,subject) VALUES('d1','exhausted','workspace',NULL)")
        self.db.executescript("BEGIN EXCLUSIVE;" + V7 + "COMMIT;")
        self.assertEqual(self.one("PRAGMA user_version"), 7)
        self.assertEqual(self.one("SELECT after_sample FROM quota_invalidations"), sid)
        self.assertEqual(self.one("SELECT after_sample FROM reservations"), sid)
        self.assertEqual(self.one("PRAGMA integrity_check"), "ok")
        self.assertFalse(self.x("PRAGMA foreign_key_check").fetchall())

if __name__ == "__main__":
    unittest.main(verbosity=2)
