'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseTable,SCOPES}=require('../scripts/crawl_wantgoo_margin_html');
function fixture(scope='include_etf'){
  return {...SCOPES[scope],anchor:'2026/12/04',headers:['日期','融資','融券','券資比％','收盤價','漲跌%','成交量','餘額','增減','維持率','餘額','增減'],rows:[['12/04','4369.81','-9.11','169.68%','211508','5062','2.49','40963.46','-2.57','8,527'],['12/03','4378.92','37.12','175.56%','206446','4126','2.4','42043.09','1.92','7,604']]};
}
test('parses displayed metrics and preserves unavailable lots',()=>{
 const m=parseTable(fixture(),'include_etf').get('20261204').metrics;
 assert.equal(m.financingBalance100M,4369.81);
 assert.equal(m.marginMaintenanceRatePercent,169.68);
 assert.equal(m.shortBalanceLots,211508);
 assert.equal(m.financingBalanceLots,null);
 assert.equal(m.financingChangeLots,null);
});
test('rejects cross-scope page',()=>assert.throws(()=>parseTable(fixture(),'exclude_etf'),/Scope mismatch/));
test('handles calendar year boundary',()=>{
 const s=fixture();s.anchor='2027/01/04';s.rows[0][0]='01/04';s.rows[1][0]='12/31';
 assert.deepEqual([...parseTable(s,'include_etf').keys()],['20270104','20261231']);
});
test('rejects duplicate dates',()=>{const s=fixture();s.rows[1][0]='12/04';assert.throws(()=>parseTable(s,'include_etf'),/chronological/);});
test('rejects wrong anchor',()=>{const s=fixture();s.anchor='2026/12/07';assert.throws(()=>parseTable(s,'include_etf'),/chronological/);});
test('rejects missing percent unit and blank numeric cells',()=>{for(const [i,v] of [[3,'169.68'],[1,'']]){const s=fixture();s.rows[0][i]=v;assert.throws(()=>parseTable(s,'include_etf'),/percent unit|numeric cell/);}});
test('rejects changed table width or missing headers',()=>{const s=fixture();s.rows[0].pop();assert.throws(()=>parseTable(s,'include_etf'),/width/);const t=fixture();t.headers=['日期'];assert.throws(()=>parseTable(t,'include_etf'),/headers/);});
