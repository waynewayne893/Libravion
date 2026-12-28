import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from planner import advise, packet, Blocked, old
from bridge import inspect, proposal, demo
from resume import reassess
from manifest_check import inventory
from site_check import check


class Native(unittest.TestCase):
    def setUp(self):
        self.b = json.loads((ROOT / 'brief.json').read_text())

    def test_paired_contract(self):
        self.assertEqual(packet(self.b, "produce"), packet(self.b, "check"))
        d = proposal(self.b)["definition"]
        self.assertEqual(inspect(d)["declared_pairs"], {"produce": "check"})
        self.assertFalse(d["policy"]["delegation"])
        d["nodes"][2]["goal"] += " leak"
        self.assertIn(["PAIR_INPUT_MISMATCH","check","goal"], inspect(d)["issues"])
        d["nodes"].append(dict(d["nodes"][0], id="early", dependsOn=["produce"]))
        self.assertIn(["PAIR_EARLY_OR_MISSING_JOIN","check"], inspect(d)["issues"])

    def test_role_guards(self):
        d = proposal(self.b)["definition"]
        d["nodes"][2].update(agent="codex", fallback="codex")
        with self.assertRaises(Blocked):
            inspect(d)
        d["nodes"][2].update(fallback=None, role="coordinator")
        with self.assertRaises(Blocked):
            inspect(d)

    def test_comparison(self):
        from compare import compare
        a = dict(binding=old.digest(self.b), session="one", method="sql", evidence="A",
                 source_digest="fixture", findings=[{"count":1},{"total":2}])
        b = dict(a, session="two", method="rows", evidence="B")
        self.assertEqual(compare(self.b,a,b)["next_action"], "human review")
        self.assertEqual(compare(self.b,a,b)["acceptance"], "pending")
        b["findings"] = [None, {"total":3}]
        self.assertEqual([v["status"] for v in compare(self.b,a,b)["results"]], ["incomplete","conflict"])
        for key,value in [("session","one"),("source_digest","changed"),("binding","stale")]:
            with self.assertRaises(Blocked):
                compare(self.b,a,dict(b, **{key:value}))

    def test_cli(self):
        for flags in (['--brief'], ['--packet', 'check'], ['--definition']):
            raw = subprocess.check_output([sys.executable, '-I', '-B', str(ROOT / 'planner.py'),
                                           str(ROOT / 'brief.json'), *flags])
            self.assertIsInstance(json.loads(raw), dict)

    def test_minimum(self):
        self.b.update(review='objective')
        self.assertEqual(advise(self.b)['minimum_workers'], 1)
        with self.assertRaises(Blocked):
            packet(self.b, 'check')
        self.assertEqual(len(proposal(self.b)['definition']['nodes']), 3)

    def test_sequential_isolation(self):
        self.b.update(slots=1)
        self.assertEqual(advise(self.b)['waves'], [['freeze'], ['produce'], ['check'], ['compare'], ['accept']])
        d = proposal(self.b)['definition']
        report = inspect(d, 'check', ['produce'])
        self.assertEqual(report['issues'], [['UNASSIGNED','produce'], ['UNASSIGNED','check'], ['TURN_SHORTFALL',2]])
        self.assertEqual(d['nodes'][2]['dependsOn'], ['freeze'])
        self.assertFalse(report['dispatch'])

    def test_reject_hidden_fields_and_stale(self):
        digest = packet(self.b, 'check')['binding']
        self.b['goal'] += ' revised'
        self.assertNotEqual(packet(self.b, 'check')['binding'], digest)
        self.b['producer_answer'] = 'not allowed'
        with self.assertRaises(Blocked):
            advise(self.b)

    def test_indirect_join(self):
        d = demo(True)
        d['nodes'].append(dict(d['nodes'][0], id='summary', dependsOn=['produce']))
        d['nodes'][3]['dependsOn'] = ['summary','check']
        self.assertIn(['NO_COMPARISON_JOIN','check'], inspect(d,'check',['produce'])['issues'])

    def test_reverse(self):
        d = demo(True)
        d['nodes'][1]['dependsOn'] = ['check']
        self.assertIn(['REVERSE_DISCLOSURE','check'], inspect(d,'check',['produce'])['issues'])

    def receipt(self):
        row = json.loads((ROOT/'receipt.json').read_text())
        row.update(binding=old.digest(self.b), state='released', worker_stop='event-1',
                   downstream_stop='event-2', checkpoint='checkpoint-1', effects='read_only_confirmed',
                   scope_confirmed=True, quota_confirmed=True, remaining_attempts=1, expires=300)
        return row

    def test_resume_gates(self):
        self.b['review'] = 'objective'
        row = self.receipt()
        self.assertEqual(reassess(self.b, row, 100)['next_attempt'], 2)
        for k,v in [('state','unknown'),('worker_stop',None),('downstream_stop','unknown'),
                    ('quota_confirmed',None),('scope_confirmed',1),('reason','cancel'),('reason','revoke'),
                    ('expires',100),('effects','pending'),('revision',True),('remaining_attempts',0)]:
            with self.subTest(k=k), self.assertRaises(Blocked):
                reassess(self.b, dict(row, **{k:v}), 100)
        self.b['limits'] += ' human correction'
        with self.assertRaisesRegex(Blocked,'REPLAN'):
            reassess(self.b, row, 100)

    def test_blind_reassignment(self):
        with self.assertRaisesRegex(Blocked, 'ISOLATION'):
            reassess(self.b, self.receipt(), 100)

    def test_manifest(self):
        import hashlib
        with tempfile.TemporaryDirectory() as name:
            p = Path(name)
            h = hashlib.sha256(b'abc').hexdigest()
            (p/'a').write_bytes(b'abc')
            (p/'b').write_bytes(b'bad')
            m = p/'list'
            m.write_text(f'\ufeff# test\n{h}  dir\\a\n{h}  b\n{h}  c\n')
            self.assertEqual(inventory(m, ('dir',p))['exceptions'], [(3,'mismatch'),(4,'unavailable')])
            for bad in ('../a', '/etc', 'x/../a', 'a'):
                m.write_text(f'{h}  a\n{h}  {bad}')
                with self.assertRaises(ValueError):
                    inventory(m)

    def test_web_counterexamples(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            (root/'en/projects').mkdir(parents=True)
            (root/'en/projects/index.html').write_text('<a href="#missing">go</a><img src="/absent" alt="">')
            (root/'sitemap.xml').write_text('<urlset><url><loc>https://example.org/en/projects/</loc></url></urlset>')
            r = check(root,'https://example.org')
            for key in ('broken_links','missing_src','blank_alt','canonical_mismatch'):
                self.assertEqual(r[key],1)
            self.assertEqual(r['sitemap_delta'],0)


if __name__ == '__main__':
    unittest.main()
