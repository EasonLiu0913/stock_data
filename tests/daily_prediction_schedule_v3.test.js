'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {slots,advances,resolvePrediction}=require('../scripts/daily_prediction_schedule_v3');
const at=(s)=>Date.parse(s);
const anchor=(date,slot)=>at(date+'T'+(slot.anchorIndex===0?'04:50':'08:30')+':00+08:00');
function resolve(slot,created,now=created){return resolvePrediction({schedule:slot.schedule,createdAt:new Date(created).toISOString(),now});}
test('14 unique schedules preserve original two cron expressions and seven bands',()=>{
 assert.equal(slots.length,14);assert.equal(new Set(slots.map(s=>s.schedule)).size,14);
 assert.deepEqual(advances,[1303,1000,750,500,250,120,0]);
 assert.deepEqual(slots.filter(s=>s.advance===1303).map(s=>s.schedule),['7 23 * * 6,0-3','47 2 * * 0-4']);
});
for(const slot of slots){
 for(const date of ['2026-12-07','2026-12-08','2026-12-11']){
  const intended=anchor(date,slot),created=intended-slot.advance*60000;
  test('exact anchor '+date+' '+slot.schedule,()=>{
   const p=resolve(slot,created,intended);
   assert.equal(p.target_date,date.replaceAll('-',''));
   assert.equal(p.intended_collection_at_utc,new Date(intended).toISOString());
   assert.equal(p.scheduled_at_utc,new Date(created).toISOString());
   assert.equal(p.eligible,true);
  });
 }
 const intended=anchor('2026-12-09',slot),created=intended-slot.advance*60000,cutoff=at('2026-12-09T09:00:00+08:00');
 if(slot.advance>0)test('early opportunity skips '+slot.schedule,()=>assert.equal(resolve(slot,created).skip_reason,'WAITING_DATA'));
 test('cutoff boundary '+slot.schedule,()=>{
  assert.equal(resolve(slot,created,cutoff-1).eligible,true);
  const p=resolve(slot,created,cutoff);
  assert.equal(p.eligible,false);assert.equal(p.skip_reason,'LIVE_CUTOFF_EXCEEDED');
 });
}
test('delayed runner cannot move forecast to next day',()=>{
 const s=slots.find(s=>s.anchorIndex===1&&s.advance===0),created=anchor('2026-12-09',s);
 const p=resolve(s,created,created+25*3600000);
 assert.equal(p.target_date,'20261209');assert.equal(p.eligible,false);
});
test('unknown schedule fails closed',()=>assert.throws(()=>resolve({schedule:'0 0 * * *'},at('2026-12-09T04:50:00+08:00')),/Unmapped/));
test('invalid creation time fails closed',()=>assert.throws(()=>resolvePrediction({schedule:slots[0].schedule,createdAt:'bad'}),/Invalid run timing/));
test('runner cannot precede creation',()=>assert.throws(()=>resolve(slots[0],1000,999),/Invalid run timing/));
test('uncovered calendar year fails closed',()=>{
 const s=slots.find(s=>s.anchorIndex===1&&s.advance===0);
 assert.throws(()=>resolve(s,anchor('2099-12-09',s)),/coverage/);
});
