import unittest
from array import array
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from research_fugle_early_rise import *

def sample(break_at=None,strong_peers_until=None,missing_entry_at=None):
    codes=['A']+['P'+str(n) for n in range(9)]
    data={}
    for c in codes:
        op=array('d',[0])*MINUTES;cl=array('d',[0])*MINUTES
        for i in range(30):
            if c=='A':
                op[i]=80 if i==0 else 81.1
                cl[i]=81.2
                if i==break_at:op[i]=cl[i]=0
                if i==missing_entry_at:op[i]=cl[i]=0
            else:
                op[i]=100;cl[i]=103 if strong_peers_until is not None and i<strong_peers_until else 100
        data[c]=(op,cl)
    day={'plans':{'A':{'low':81,'upper':85,'gap':1.25,'rsbase':80,'prevclose':80,'sell':86,'confirmed':True}},
      'peers':{c:80 if c=='A' else 100 for c in codes},'expected':set(codes),'deep':True,'baseline':[]}
    return day,data

class Tests(unittest.TestCase):
    def test_tick_bands(self):
        self.assertEqual(ceil_tick(50,True),50.1)
        self.assertEqual(floor_tick(50,True),49.95)
        self.assertEqual(floor_tick(100,True),99.9)
        self.assertEqual(ceil_tick(9.99,True),10)
    def test_rsi_bounds(self):
        for p in (.3,.5):
            price=rsi_price(80,.4,.5,p)
            diff=price-80
            self.assertAlmostEqual(rsi((13*.4+max(diff,0))/14,(13*.5+max(-diff,0))/14),100*p,places=7)
    def test_next_minute_and_duration(self):
        day,data=sample()
        t,q=replay_day('20261218',day,data)
        self.assertTrue(q['accepted'])
        self.assertEqual({x['rule']:x['entry_minute'] for x in t},{'price_1m':1,'all_1m':1,'all_5m':5,'all_15m':15})
        self.assertTrue(all(x['buy']==81.1 for x in t))
    def test_missing_minute_resets(self):
        day,data=sample(break_at=2)
        t,_=replay_day('20261218',day,data)
        self.assertEqual({x['rule']:x['entry_minute'] for x in t}['all_5m'],8)
        self.assertEqual({x['rule']:x['entry_minute'] for x in t}['all_15m'],18)
    def test_rank_changes_asof(self):
        day,data=sample(strong_peers_until=3)
        t,_=replay_day('20261218',day,data)
        result={x['rule']:x['entry_minute'] for x in t}
        self.assertEqual(result['price_1m'],1)
        self.assertEqual(result['all_1m'],4)
        self.assertEqual(result['all_5m'],8)
    def test_fill_outside_band_rejected(self):
        day,data=sample()
        data['A'][0][1]=86
        t,_=replay_day('20261218',day,data)
        self.assertEqual({x['rule']:x['entry_minute'] for x in t}['price_1m'],2)
    def test_rank_coverage_required(self):
        day,data=sample()
        del data['P0'];del data['P1']
        t,q=replay_day('20261218',day,data,min_day_coverage=.7)
        self.assertFalse(any(x['rule'].startswith('all_') for x in t))
        self.assertEqual(q['rank_minutes'],0)
    def test_parse_minute_boundary(self):
        row={'date':'2026-12-18T09:00:00+08:00','open':80,'high':82,'low':79,'close':81,'volume':5}
        closing=dict(row,date='2026-12-18T13:30:00+08:00')
        result=parse_minutes({'symbol':'A','data':[row,closing]},'A',{'20261218'})
        self.assertEqual(result['20261218'][1][0],81)
        self.assertEqual(sum(x>0 for x in result['20261218'][1]),1)
        with self.assertRaises(ValueError):
            parse_minutes({'symbol':'A','data':[row,row]},'A',{'20261218'})

if __name__=='__main__':unittest.main()
