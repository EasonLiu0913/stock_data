'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
const {chartSlots,dashboardSlots,resolveSlot}=require('../scripts/market_chart_dashboard_schedule');
for(const [slots,file] of [[chartSlots,'build-twse-market-chart.yml'],[dashboardSlots,'build-tsmc-equipment-demand-dashboard.yml']]){
 test(file+' registry matches cron',()=>{assert.deepEqual([...fs.readFileSync('.github/workflows/'+file,'utf8').matchAll(/- cron: '([^']+)'/g)].map(m=>m[1]),slots.map(s=>s.schedule));});
 for(const s of slots)for(const day of ['2026-12-07','2026-12-11']){
  test(file+' '+day+' '+s.schedule,()=>{const a=Date.parse(day+'T00:00:00+08:00')+s.anchor*60000,c=a-s.advance*60000;const run=now=>resolveSlot({slots,schedule:s.schedule,createdAt:new Date(c).toISOString(),now,holidays:new Set()});assert.equal(run(a).target_date,day.replaceAll('-',''));assert.equal(run(a).collection_due,true);if(s.advance)assert.equal(run(c).collection_due,false);});
 }
}
