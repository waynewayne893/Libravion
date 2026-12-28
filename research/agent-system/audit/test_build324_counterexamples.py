"""Synthetic counterexamples and safety controls, not product acceptance.
Run with Python 3.11+ from any directory: python3 -I -B <this file>.
No product IPC, external calls, real credentials, or user data.
"""
import copy
import json
import itertools
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import planner
import resume
import bridge
import compare
from experiments import fixture
from baseline import relay


class AdditionalAudit(unittest.TestCase):
    def brief(self):
        return json.loads((ROOT / 'brief.json').read_text(encoding='utf8'))

    def test_a01_two_tasks_reuse_one_reported_turn_same_worker(self):
        # The synthetic ledger is per-task; the pool appearing in a claim is a
        # user declaration, not a reservation shared by claims.
        db = relay.Trial()
        self.addCleanup(db.db.close)
        for job in ('one', 'two'):
            s = db.submit('register', f'{job}-reg', job, 0,
                          **relay.registration(targets=[]))['current']
            args = relay.claim_args(s, 'sim-a')
            self.assertEqual(args['node']['quota'], 1)
            self.assertEqual(db.submit('claim', f'{job}-claim', job, 1,
                                       **args)['current']['owner'], 'sim-a')
        self.assertEqual([db.get(job)['state'] for job in ('one','two')], ['intent','intent'])

    def test_a02_separate_ledger_duplicate_ownership(self):
        # Two devices using separate local SQLite databases cannot prevent this.
        with tempfile.TemporaryDirectory() as td:
            for name, worker in [('a','sim-a'),('b','sim-b')]:
                db = relay.Trial(Path(td) / (name + '.sqlite'))
                try:
                    s = db.submit('register','r','same-job',0,**relay.registration())['current']
                    s = db.submit('claim','c','same-job',1,**relay.claim_args(s,worker))['current']
                    self.assertEqual(s['owner'],worker)
                finally:
                    db.db.close()

    def test_a03_missing_source_card_still_proposal(self):
        p = fixture(one=True)
        # Reject the source for every recipient. Required cards remain goal/limits.
        p['board']['source']['confirmed'] = False
        result = planner.solve(p)
        self.assertEqual(result['status'],'proposal')
        self.assertNotIn('source',result['plan']['context']['contract']['ids'])
        self.assertFalse(result['dispatch'])

    def test_a04_retry_failed_not_declared_supported(self):
        # Public brief restricts resume reasons; the synthetic replan path does not.
        out = resume.demonstration(fixture(one=True), 'failed')
        self.assertEqual(out['before']['status'],'blocked')
        self.assertEqual(out['settled'],'released')
        self.assertEqual(out['after']['status'],'proposal')
        self.assertFalse(out['after']['dispatch'])

    def test_a05_optional_malformed_card_dropped_required_card_blocks(self):
        p = fixture(one=True)
        p['board']['source']['body'] = 17
        result = planner.solve(p)
        self.assertEqual(result['status'],'proposal')
        self.assertNotIn('source',result['plan']['context']['contract']['ids'])
        # Required malformed card is correctly refused, unlike optional loss.
        p['board']['goal']['body'] = 17
        self.assertEqual(planner.solve(p)['status'],'blocked')

    def test_a06_bridge_draft_common_conclusion_is_accepted(self):
        b = self.brief()
        d = bridge.proposal(b)['definition']
        for v in d['nodes'][1:3]:
            v['context'] = 'Synthetic previously obtained answer: marker.'
        result = bridge.inspect(d)
        self.assertEqual(result['issues'], [['UNASSIGNED','produce'],['UNASSIGNED','check'],['TURN_SHORTFALL',2]])
        self.assertFalse(result['dispatch'])

    def test_a07_bridge_missing_top_level_text_validation(self):
        d = bridge.proposal(self.brief())['definition']
        d['name'] = ''
        d['goal'] = ''
        result = bridge.inspect(d)
        self.assertEqual(result['status'],'advisory')
        self.assertEqual(result['issues'],[['UNASSIGNED','produce'],['UNASSIGNED','check'],['TURN_SHORTFALL',2]])

    def test_a08_receipt_cannot_release_unknown_but_repeated_advice_is_stateless(self):
        b = self.brief(); b['review'] = 'objective'
        r = json.loads((ROOT/'receipt.json').read_text(encoding='utf8'))
        r.update(binding=relay.digest(b),revision=b['revision'],state='released',reason='lost',
                 worker_stop='mock-a',downstream_stop='mock-b',checkpoint='mock-ck',
                 effects='read_only_confirmed',scope_confirmed=True,quota_confirmed=True,
                 remaining_attempts=1,expires=400)
        result = resume.reassess(b,r,100)
        self.assertEqual(result,resume.reassess(b,r,100))
        self.assertFalse(result['dispatch'])
        with self.assertRaisesRegex(relay.Blocked,'RECONCILE'):
            resume.reassess(b,dict(r,state='unknown'),100)
        with self.assertRaisesRegex(relay.Blocked,'RECONCILE'):
            resume.reassess(b,dict(r,reason='revoke'),100)

    def test_a09_comparison_no_integrity_binding_to_source_manifest(self):
        b = self.brief(); binding = relay.digest(b)
        a = dict(binding=binding,source_digest='arbitrary-label',session='one',method='sql',evidence='A',
                 findings=[{'count':1} for _ in b['criteria']])
        result = compare.compare(b,a,dict(a,session='two',method='rows',evidence='B'))
        self.assertTrue(all(r['status']=='agree' for r in result['results']))
        self.assertEqual(result['review'],'unverified')
        self.assertEqual(result['acceptance'],'pending')

    def test_a11_exhaustive_two_task_oracle_disproves_blocked(self):
        p=fixture(one=True)
        p['task']['slots']=1
        a=p['task']['steps'][0]
        b=dict(a,id='short')
        p['task']['steps']=[a,b]
        p['cards']['short']=copy.deepcopy(p['cards'][a['id']])
        p['nodes']['sim-a']['bids']={a['id']:dict(time=4,units=1,method='one')}
        p['nodes']['sim-b']['bids']={'short':dict(time=1,units=1,method='two')}
        p['nodes']['sim-b']['until']=2
        p['setup']=p['transfer']=0; p['deadline']=5
        self.assertEqual(planner.solve(p)['status'],'blocked')
        # Exact independent oracle: both orders, no conflict or precedence.
        durations={a['id']:4,'short':1}; expires={a['id']:100,'short':2}
        feasible=[]
        for order in itertools.permutations(durations):
            clock=0; valid=True
            for step in order:
                clock+=durations[step]; valid &= clock<=expires[step]
            if valid and clock<=5: feasible.append(order)
        self.assertEqual(feasible,[('short',a['id'])])

    def test_a10_shared_pool_constraint_within_one_plan(self):
        p = fixture()
        p['pools']['a']=2
        p['nodes']['sim-b']['pool']='a'
        r=planner.solve(p)
        self.assertEqual(r['status'],'blocked')
        self.assertGreater(r['rejected']['POOL_LIMIT'],0)

if __name__=='__main__':
    unittest.main()
