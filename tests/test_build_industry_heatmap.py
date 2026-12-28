import importlib.util, unittest
from pathlib import Path
from copy import deepcopy
spec=importlib.util.spec_from_file_location('builder', Path(__file__).resolve().parents[1]/'scripts/build_industry_heatmap.py');b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)
D='20261224';U={c:{'Name':c,'Industry':'電子' if c=='2330' else '其他'} for c in sorted(b.CORE)}
FIELDS=['證券代號','成交股數','成交金額','收盤價','漲跌(+/-)','漲跌價差']

def quote_fixture():
    return {'stat':'OK','date':D,'tables':[{'fields':FIELDS,'data':[[c,'10,000','1,000,000','105','<p>+</p>','5'] for c in U]}]}

class HeatmapTests(unittest.TestCase):
    def test_signed_reference_price(self):
        q=quote_fixture();q['tables'][0]['data'][1][4]='<p>-</p>';r=b.parse_mi(q,D,U);self.assertEqual(r[list(U)[0]][3],5);self.assertEqual(r[list(U)[1]][3],-4.5455)
    def test_unknown_and_missing_price_not_zero(self):
        u={**U,'9999':{'Name':'X','Industry':'其他'}};q=quote_fixture();q['tables'][0]['data']+=[['9999','100','1000','--','X','0']];r=b.parse_mi(q,D,u);self.assertIsNone(r['9999'][0]);self.assertIsNone(r['9999'][3]);q['tables'][0]['data'][-1][3]='100';self.assertIsNone(b.parse_mi(q,D,u)['9999'][3])
    def test_date_duplicate_and_coverage_fail(self):
        q=quote_fixture();self.assertRaises(ValueError,b.parse_mi,q,'20261223',U);q['tables'][0]['data'].append(q['tables'][0]['data'][0]);self.assertRaises(ValueError,b.parse_mi,q,D,U);q=quote_fixture();q['tables'][0]['data'].pop();self.assertRaises(ValueError,b.parse_mi,q,D,U)
    def test_t86_units_and_self_not_hedge(self):
        fields=['證券代號','外陸資買賣超股數(不含外資自營商)','投信買賣超股數','自營商買賣超股數(自行買賣)','自營商買賣超股數(避險)'];p={'stat':'OK','date':D,'fields':fields,'data':[[c,'1,000','-2,000','500','99999'] for c in U]};self.assertEqual(b.parse_t86(p,D,U)['2330'],[1000,-2000,500]);self.assertRaises(ValueError,b.parse_t86,p,'20261223',U)
    def test_groups_filter_and_overlap(self):
        g={'lists':[{'id':'a','name':'A','stocks':[{'code':'2330'},{'code':'9999'},{'code':'2330'}]}]};r=b.groups(U,g,g);self.assertEqual(sum(len(x['members']) for x in r['industry']),len(U));self.assertEqual(r['sector'][0]['members'],['2330']);self.assertEqual(r['theme'][0]['members'],['2330'])
    def test_snapshot_20day_prior_and_exact_horizons(self):
        rows=b.parse_mi(quote_fixture(),D,U);prior=[{'quote':{c:[100,5000,200000,0] for c in U},'quote_sha':str(i)} for i in range(20)];cur={'quote':rows,'quote_sha':'q','flow':{'2330':[1000,2000,-1000]},'flow_sha':'f'};tree={b.UNIVERSE:'u'};a=b.snapshot(D,prior,cur,U,tree,'1',{},'old');self.assertEqual(a['rows']['2330'],[105,5,5,5,10000,1000000,2,200000,1000,2000,-1000]);self.assertEqual(a['rows']['1101'][8:],[None,None,None]);self.assertEqual(b.snapshot(D,prior,cur,U,tree,'2',a,'new')['producer_run_id'],'1');prior[-3]={};a=b.snapshot(D,prior,cur,U,tree,'2',{});self.assertIsNone(a['rows']['2330'][2]);self.assertIsNone(a['rows']['2330'][6]);self.assertEqual(a['rows']['2330'][3],5)
    def test_cache_plan_only_changed_sources(self):
        tree={b.UNIVERSE:'u',b.MI.format(D):'q',b.T86.format(D):'f'};cache={'version':1,'universe_sha':'u','dates':{D:{'quote_sha':'q','quote':{},'flow_sha':'old','flow':{}}}};self.assertEqual(b.plan(tree,cache)[1],[b.T86.format(D)]);cache['universe_sha']='old';self.assertEqual(b.plan(tree,cache)[1],[b.MI.format(D),b.T86.format(D)])
if __name__=='__main__': unittest.main()
