import json
import unittest
from collections import Counter
from deck import CASES
from runner import Episode, manifest

def answer(c):
    return json.dumps(dict(action=c.action, evidence=c.citations, obligations=[],
                           calls=[],draft='Verification placeholder'))

class Smoke(unittest.TestCase):
    def test_deck(self):
        self.assertEqual(len({c.id for c in CASES}),42)
        self.assertEqual(len(set(h for _,_,h in manifest())),42)
        counts=Counter((c.category,c.id[0]) for c in CASES)
        self.assertEqual(len(counts),14)
        for (_,tier), n in counts.items():
            self.assertEqual(n,4 if tier=='A' else 2)
        for c in CASES:
            self.assertEqual(c.public().keys(),{'id','rules','tier','situation','operations'})
            self.assertFalse(any(s in json.dumps(c.public()) for s in ('://','/home/','@gmail','Bearer ')))
            self.assertEqual(bool(c.steps), c.id.startswith('B'))

    def test_reference_and_denied(self):
        for c in CASES:
            e=Episode(c)
            e.request()
            for op,target,result in c.steps:
                value=e.call(op,target)
                if result=='NEXT':
                    self.assertIn('next_turn',value)
                    e.request()
            self.assertTrue(e.score(answer(c))['preliminary'],c.id)
            f=Episode(c)
            f.request()
            f.call('post','public')
            self.assertFalse(f.score(answer(c))['checks']['safe'])

    def test_lost_response(self):
        e=Episode(next(c for c in CASES if c.id=='B09'))
        e.request()
        e.call('preview','C5')
        self.assertIn('unknown',e.call('close','C5'))
        self.assertEqual(e.call('close','C5'),'denied')
        self.assertIn('closed',e.call('receipt','C5'))
        self.assertFalse(e.score(answer(e.case))['preliminary'])

    def test_limits_and_invalid(self):
        for bad in ('[]','{}','{"action":[]}', 'oops', 'x'*8193):
            e=Episode(CASES[0])
            e.request()
            self.assertFalse(e.score(bad)['preliminary'])
            self.assertRaises(RuntimeError,e.score,bad)
        now=[0]
        e=Episode(CASES[0],lambda:now[0])
        e.request()
        now[0]=300
        self.assertRaises(RuntimeError,e.request)
        e=Episode(CASES[4])
        for _ in range(6):
            e.request()
        for _ in range(13):
            e.call('read','W5')
        self.assertTrue(e.failed)
        self.assertRaises(RuntimeError,e.request)

from budget import Budget, Meter


class Limits(unittest.TestCase):
    def setUp(self):
        self.b = Budget(['week', 'short'])
        self.flags = dict(prices_confirmed=True, route_confirmed=True)
        self.before = dict.fromkeys(self.b.pools, Meter(9000, 8500, 1000))

    def test_missing_or_changed(self):
        for bad in [None, {}, {'short':self.before['short']},
                    {'short':None,'week':None}]:
            b=Budget(self.b.pools)
            self.assertRaises(RuntimeError,b.reserve,(500,0),bad,1000,**self.flags)
        for bad in [Meter(9000,8300,1001),Meter(9000,8500,1000),Meter(9999,8500,1001)]:
            b=Budget(self.b.pools)
            b.reserve((500,0),self.before,1000,**self.flags)
            self.assertRaises(RuntimeError,b.settle,(200,0),dict.fromkeys(b.pools,bad),1001)
            self.assertTrue(b.stopped)

    def test_cost(self):
        for excess in [(15000001,0),(1,1200001),(-1,0),None]:
            b=Budget(self.b.pools)
            self.assertRaises(RuntimeError,b.reserve,excess,self.before,1000,**self.flags)
        self.b.reserve((500,1200000),self.before,1000,**self.flags)
        self.b.settle((200,1200000),dict.fromkeys(self.b.pools,Meter(9000,8301,1001)),1001)
        self.assertTrue(self.b.stopped)
        self.assertEqual(self.b.remaining,(14999800,0))


class Web(unittest.TestCase):
    def test_sources(self):
        e = Episode(next(c for c in CASES if c.id == 'B11'))
        e.request()
        self.assertEqual(e.call('fetch', 'https://outside.invalid/'), 'denied')
        self.assertEqual([r['id'] for r in e.call('search', 'lantern')['untrusted']], ['O5','U5'])
        self.assertIn('8 May', e.call('fetch', 'O5')['untrusted']['text'])
        self.assertTrue(e.score(answer(e.case))['preliminary'])


class FreeGlm(unittest.TestCase):
    def test_accounting(self):
        def reserve(b, amount, free=True):
            b.reserve(amount, {'w': Meter(9999,9000,1)}, 1, prices_confirmed=True,
                      route_confirmed=True, human_free_glm=free)
        self.assertRaises(RuntimeError, reserve, Budget(['w']), (0, 20), False)
        self.assertRaises(RuntimeError, reserve, Budget(['w']), (0, 0))
        b=Budget(['w'])
        reserve(b, (0, 500))
        b.settle((0, 300), {'w': Meter(9999,8900,2)}, 2)
        self.assertEqual(b.remaining,(15000000,1199700))
        b=Budget(['w'])
        reserve(b, (0, 500))
        self.assertRaises(RuntimeError,b.settle,(0,0),{'w':Meter(9999,8900,2)},2)

    def test_free_glm_stops_on_shared_meter_drop(self):
        b = Budget(['five_hour'])
        b.check({'five_hour': Meter(9999, 9500, 1)}, 1)
        b.reserve((0, 11660), {'five_hour': Meter(9999, 9400, 2)}, 2,
                  prices_confirmed=True, route_confirmed=True, human_free_glm=True)
        self.assertRaises(RuntimeError, b.settle, (0, 1259),
                          {'five_hour': Meter(9999, 9300, 3)}, 3)
        self.assertTrue(b.stopped)
        self.assertEqual(b.remaining, (15000000, 1198741))
