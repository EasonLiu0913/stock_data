import datetime as dt,sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from research_early_rise_rebound import states,index_study,PHASES,stress

def chart(closes):
    return [{'date':(dt.date(2026,1,1)+dt.timedelta(days=i)).strftime('%Y%m%d'),'open':c,'high':c+1,'low':c-1,'close':c,'turnover':1000} for i,c in enumerate(closes)]

class Tests(unittest.TestCase):
 def test_known_close_rebound_and_no_lookahead(self):
    x=chart([100]*64+[79,77,75,72,74])
    d=x[-1]['date'];metrics={'adequate':True,'up_n':1000,'up_pct':61,'breadth_ma20_up':True,'above_ma20_pct':25}
    a=states(x,{d:metrics});s=a[d]
    self.assertTrue(s['deep'])
    self.assertEqual(s['phase'],'first_rebound')
    self.assertIn('first_breadth_repair',s['rules'])
    self.assertEqual(sum(k in PHASES for k in s['rules']),1)
    tail={**x[-1],'date':'20260320','close':55,'open':55,'low':54,'high':56}
    self.assertEqual(states(x+[tail],{d:metrics})[d],s)
 def test_price_fresh_low_and_breadth_coverage(self):
    x=chart([100]*64+[79,77,75,72]);d=x[-1]['date']
    a=states(x,{d:{'adequate':True,'up_n':50,'up_pct':100,'breadth_ma20_up':True}})[d]
    self.assertEqual(a['phase'],'fresh_low');self.assertNotIn('breadth60',a['rules'])
    self.assertEqual(sum(k in PHASES for k in a['rules']),1)
 def test_index_requires_maturity(self):
    x=chart([100]*64+[79,77,75,72,74]);ms=states(x)
    before=index_study(x,ms)['stats']['full']['base']['n']
    y=chart([100]*64+[79,77,75,72,74,75,76,77])
    after=index_study(y,states(y))['stats']['full']['base']['n']
    self.assertGreater(after,before)
 def test_stress_common_day_not_pick_per_rule(self):
    a=[('20260101',.1,1),('20260102',-.02,2)]
    result=stress(a,{'base':a,'variant':[('20260102',.05,2)]})
    self.assertEqual(result['excluded_best_base_day'],'20260101')
    self.assertEqual(result['stats']['base']['n'],1)
    self.assertEqual(result['stats']['variant']['mean_pct'],5)

if __name__=='__main__':unittest.main()
