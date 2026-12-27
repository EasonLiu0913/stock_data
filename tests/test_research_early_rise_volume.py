import sys
from pathlib import Path
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from research_early_rise_volume import volume_groups,rebreak,stopped_outcome
from research_early_rise_sameclock_volume import cumulative,history_curves,replay_volume,MINUTES
from research_early_rise_confirmation import FEE,TAX,entry_outcome

def bar(o,c=None,v=1000,width=.5):
    c=o if c is None else c
    return (o,max(o,c)+width,min(o,c)-width,c,v)

class Tests(unittest.TestCase):
    def test_shrink_and_expand_separate_reference(self):
        a=[bar(10,v=1000,width=.4)]*22+[bar(10,v=400,width=.05)]*3+[bar(10,10.2,600)]
        g=volume_groups(a,25)
        self.assertIn('shrink3',g)
        self.assertIn('expand15',g)
        self.assertIn('shrink_expand',g)
        self.assertNotIn('expand20',g)
        self.assertNotIn('normal15',g)
        self.assertEqual(g,volume_groups(a+[bar(11,11,99999)],25))
        b=a[:25]+[bar(10,10.2,2200)]
        self.assertIn('extreme',volume_groups(b,25))
        self.assertNotIn('moderate',volume_groups(b,25))
    def test_breakout_after_completed_consolidation(self):
        a=[(10,11.1,9.9,11,3000),(10.8,11.05,10.6,10.9,900),(10.9,11.4,10.8,11.3,1500),bar(11.0),bar(11.2),bar(11.4)]
        self.assertEqual(rebreak(a,0,1/3),(2,10.6))
        self.assertIsNone(rebreak(a[:2],0,1/3))
        self.assertIsNone(rebreak([a[0],(10.7,11,10.4,10.8,900)]+a[2:],0,1/3))
        self.assertIsNone(rebreak([a[0],(10.7,11,10.6,10.8,1100)]+a[2:],0,1/3))
        self.assertEqual(rebreak(a,0,.5),(2,10.6))
        self.assertAlmostEqual(entry_outcome(a,0,3,3)[0],11.4/11*(1-FEE-TAX)/(1+FEE)-1)
    def test_stop_is_next_open_not_intraday_hindsight(self):
        a=[bar(10),bar(10,9.9),bar(9.7,9.6),bar(9.8,10.1)]
        self.assertAlmostEqual(stopped_outcome(a,0,1,3,9.95)[0],9.7/10*(1-FEE-TAX)/(1+FEE)-1)
        self.assertEqual(stopped_outcome(a,0,1,3,9),entry_outcome(a,0,1,3))
    def test_reference_prior20_and_missing_session(self):
        dates=[f'd{i:02}' for i in range(21)]
        mins={d:{0:bar(10,v=10),2:bar(10,v=20)} for d in dates[:20]}
        mins[dates[-1]]={0:bar(10,v=9999)}
        ref=history_curves(mins,dates,dates[-1])
        self.assertEqual(ref[:4],[10,10,30,30])
        self.assertEqual(len(ref),MINUTES)
        del mins[dates[5]]
        self.assertIsNone(history_curves(mins,dates,dates[-1]))
    def test_cumulative_signal_at_closed_minute_and_next_open(self):
        p={'low':10.2,'upper':10.8,'prevclose':10,'exit_close':11}
        mins={0:bar(10.1,v=10),**{i:bar(10.25,10.3,v=15) for i in range(1,16)},16:bar(10.4,10.3,v=99999)}
        ref=[10*(i+1) for i in range(MINUTES)]
        out,ok=replay_volume(p,mins,ref)
        self.assertTrue(ok)
        self.assertEqual(out,{'base':10.4,'rvol12':10.4})
        # The huge volume at fill minute is unavailable for the preceding trigger.
        self.assertNotIn('rvol15',out)
        mins[15]=bar(10.25,10.3,v=30)
        self.assertIn('rvol15',replay_volume(p,mins,ref)[0])
        del mins[8]
        self.assertEqual(replay_volume(p,mins,ref)[0],{})
        self.assertEqual(replay_volume(p,mins,None),({},False))

if __name__=='__main__':unittest.main()
