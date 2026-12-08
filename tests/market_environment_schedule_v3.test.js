'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {slots,advances,resolveEnvironment}=require('../scripts/market_environment_schedule_v3');
const {resolveForecastDates}=require('../scripts/resolve_forecast_dates');
const first=Date.parse('2026-12-08T06:55:00+08:00');
const resolve=(slot,created,now=created)=>resolveEnvironment({schedule:slot.schedule,createdAt:new Date(created).toISOString(),now});
test('21 unique slots preserve three original cron entries',()=>{
 assert.equal(slots.length,21);assert.equal(new Set(slots.map(s=>s.schedule)).size,21);
 assert.deepEqual(advances,[1303,1000,750,500,250,120,0]);
 assert.deepEqual(slots.filter(s=>s.advance===1303).map(s=>s.schedule),['12 1 * * 1-5','42 1 * * 1-5','12 2 * * 1-5']);
});
for(const slot of slots){
 const intended=first+slot.anchorIndex*30*60000,created=intended-slot.advance*60000;
 test('anchor and forecast date '+slot.schedule,()=>{
  const p=resolve(slot,created,intended);
  assert.equal(p.intended_collection_at_utc,new Date(intended).toISOString());
  assert.equal(p.forecast_target_date_compact,'20261208');assert.equal(p.base_trade_date_compact,'20261207');
  assert.equal(p.collection_due,true);assert.equal(p.repair_candidate,slot.anchorIndex===0);
 });
 if(slot.advance>0)test('early slot cannot collect '+slot.schedule,()=>assert.equal(resolve(slot,created).collection_due,false));
}
test('Saturday anchor preserves original next trading date semantics',()=>{
 const slot=slots.find(s=>s.anchorIndex===0&&s.advance===0);
 const t=Date.parse('2026-12-12T06:55:00+08:00');
 const p=resolve(slot,t);const expected=resolveForecastDates(new Date(t));
 assert.equal(p.forecast_target_date_compact,expected.forecast_target_date_compact);
 assert.equal(p.forecast_target_date_compact,'20261214');assert.equal(p.base_trade_date_compact,'20261211');
});
test('runner queue does not change intended anchor after market close',()=>{
 const slot=slots.find(s=>s.anchorIndex===0&&s.advance===0);
 const p=resolve(slot,first,first+30*3600000);
 assert.equal(p.forecast_target_date_compact,'20261208');assert.equal(p.base_trade_date_compact,'20261207');
});
test('unknown slot fails closed',()=>assert.throws(()=>resolve({schedule:'0 0 * * *'},first),/Unmapped/));
test('invalid timestamps fail closed',()=>assert.throws(()=>resolveEnvironment({schedule:slots[0].schedule,createdAt:'bad',now:first}),/Invalid run timing/));
test('execution cannot precede creation',()=>assert.throws(()=>resolve(slots[0],first,first-1),/Invalid run timing/));
