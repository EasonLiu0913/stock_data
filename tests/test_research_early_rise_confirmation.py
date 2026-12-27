import sys
from pathlib import Path
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from research_early_rise_confirmation import *
from research_early_rise_intraday import replay, hourly_events

def bar(o,c=None,v=1000):
    c=o if c is None else c
    return (o,max(o,c)+.1,min(o,c)-.1,c,v)

class Tests(unittest.TestCase):
 def test_volume_repair_and_no_future(self):
    bars=[bar(100,100,1000)]*20+[bar(99,99,500),bar(98,98,500),bar(97,97,500),bar(97,98,600)]
    f=rolling_features(bars)
    self.assertTrue(f[-1]['volume_repair'])
    self.assertEqual(f,rolling_features(bars+[bar(100,100,10000)])[:-1])
    self.assertFalse(rolling_features(bars[:-1]+[bar(97,98,599)])[-1]['volume_repair'])
    self.assertEqual(rolling_features(bars+[None,bar(90) ])[-1]['n'],1)
 def test_nextday_entry_is_after_close_confirmation(self):
    a=[(10,11,9.5,10.5,3000),(10.4,11,9.6,10.6,4000),(10.8,11.1,10.5,11,3000),(11,11.2,10.8,11.1,3000)]
    self.assertTrue(confirm(a,0,True))
    x,_=entry_outcome(a,0,2,1)
    self.assertAlmostEqual(x,11/10.8*(1-FEE-TAX)/(1+FEE)-1)
    self.assertFalse(confirm([a[0],(10,11,9,10.6,4000)],0))
    self.assertEqual(entry_outcome(a,0,2,3)[1],'immature')
 def test_baseline_limit_and_empty(self):
    self.assertIsNone(summarize([])['win_pct'])
    a=[bar(110),bar(110),bar(111)]
    self.assertEqual(entry_outcome(a,0,1,1)[1],'price_cap')
    self.assertEqual(entry_outcome([bar(100),(110,110,110,110,1000)],0,1,1)[1],'price_cap')
 def test_minute_strict_and_15_next_open(self):
    d='20261218';p={'low':10.2,'upper':10.8,'prevclose':10,'exit_close':11}
    m={0:bar(10.1),**{i:bar(10.25,10.3) for i in range(1,16)},16:bar(10.4,10.7)}
    out,ok=replay(p,m,{}, {(d,60):True},d)
    self.assertTrue(ok);self.assertEqual(out,{'confirm15':10.4})
    del m[8]
    self.assertNotIn('confirm15',replay(p,m,{}, {(d,60):True},d)[0])
 def test_hour_event_at_boundary_and_missing_warmup(self):
    d='20261218';p={'low':10.2,'upper':10.8,'prevclose':10,'exit_close':11}
    m={0:bar(10.1),59:bar(10.2,10.3),60:bar(10.4,10.5)}
    event={(d,60):{'low':10.15,'close':10.3,'reversal':True}}
    out,ok=replay(p,m,event,{(d,60):True},d)
    self.assertEqual(out,{'divergence60':10.4,'divergence_reversal60':10.4})
    self.assertEqual(replay(p,m,event,{},d),({},False))
    self.assertFalse(hourly_events({d:{0:bar(10)}},[d])[1][d,60])
 def test_candidate_future_independent(self):
    f={'close':10,'gain':.1,'loss':.2,'avg4':9.95,'peak59':20,'retcap':12,'rsbase':10,'nextvol':3000}
    a=potential_plan(f,0)
    self.assertIsNotNone(a);self.assertGreater(a['low'],10);self.assertLessEqual(a['gap'],5)
    self.assertEqual(a,potential_plan({**f,'unrelated_future':99},0))

if __name__=='__main__':unittest.main()
