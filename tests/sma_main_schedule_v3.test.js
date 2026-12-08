'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {slots,resolveMain}=require('../scripts/sma_main_schedule_v3');
const release=Date.parse('2026-12-08T16:00:00+08:00');
const date='20261208';
const resolve=(slot,created,now=created)=>resolveMain({schedule:slot.schedule,createdAt:new Date(created).toISOString(),now});
test('24 unique slots include all 16 original opportunities and low-latency coverage',()=>{
 assert.equal(slots.length,24);assert.equal(new Set(slots.map(s=>s.schedule)).size,24);
 assert.deepEqual(slots.filter(s=>s.advance>0).map(s=>s.advance),[1303,1243,1183,1123,1063,1003,943,883,823,763,703,643,583,523,463,360,240,120]);
 assert.equal(slots.filter(s=>s.advance===0).length,6);
});
for(const slot of slots){
 const hour=Number(slot.schedule.split(' ')[1]);
 const intended=slot.advance>0?release:release+(hour-8)*3600000;
 test('target and intended time '+slot.schedule,()=>{
  const p=resolve(slot,intended);
  assert.equal(p.target_date,date);assert.equal(p.collection_due,true);assert.equal(p.is_trading_date,true);
  assert.equal(Date.parse(p.intended_collection_at_utc),intended);
 });
 if(slot.advance>0)test('early invocation performs no source collection '+slot.schedule,()=>{
  const created=intended-slot.advance*60000;
  const p=resolve(slot,created);
  assert.equal(p.target_date,date);assert.equal(p.collection_due,false);
  assert.equal(resolve(slot,created,intended).collection_due,true);
 });
}
for(const hour of [16,17])test('Friday recovery stays Friday on Saturday Taipei '+hour,()=>{
 const s=slots.find(x=>x.schedule==='0 '+hour+' * * *');
 const t=Date.parse('2026-12-11T16:00:00+08:00')+(hour-8)*3600000;
 const p=resolve(s,t);assert.equal(p.target_date,'20261211');assert.equal(p.is_trading_date,true);
});
test('queued run uses creation occurrence rather than execution day',()=>{
 const s=slots.find(x=>x.schedule==='0 8 * * *');
 assert.equal(resolve(s,release,release+26*3600000).target_date,date);
});
test('weekend ineligible',()=>assert.equal(resolve(slots.find(s=>s.schedule==='0 8 * * *'),Date.parse('2026-12-12T16:00:00+08:00')).is_trading_date,false));
test('official closure ineligible',()=>assert.equal(resolve(slots.find(s=>s.schedule==='0 8 * * *'),Date.parse('2026-10-23T16:00:00+08:00')).is_trading_date,false));
test('unknown slot fails closed',()=>assert.throws(()=>resolve({schedule:'0 0 * * *'},release),/Unmapped/));
test('invalid run timing fails closed',()=>assert.throws(()=>resolveMain({schedule:slots[0].schedule,createdAt:'bad',now:release}),/Invalid run timing/));
test('execution cannot precede creation',()=>assert.throws(()=>resolve(slots[0],release,release-1),/Invalid run timing/));
