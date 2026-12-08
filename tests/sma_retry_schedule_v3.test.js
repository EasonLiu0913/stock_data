'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {slots,resolveRetry}=require('../scripts/sma_retry_schedule_v3');
const due='2026-12-08T21:00:00+08:00';
const resolve=(slot,createdAt,now=createdAt)=>resolveRetry({schedule:slot.schedule,createdAt,now:Date.parse(now)});
test('12 unique slots cover high middle low and zero latency',()=>{
 assert.equal(slots.length,12);
 assert.equal(new Set(slots.map(s=>s.schedule)).size,12);
 assert.deepEqual(slots.map(s=>s.advance),[1303,1183,1063,943,823,703,583,463,360,240,120,0]);
});
for(const slot of slots){
 test('correct target and release instant: '+slot.advance,()=>{
  const p=resolve(slot,due);
  assert.equal(p.target_date,'20261208');
  assert.equal(p.intended_collection_at_utc,'2026-12-08T13:00:00.000Z');
  assert.equal(p.collection_due,true);
  assert.equal(p.is_trading_date,true);
 });
 if(slot.advance) test('early run waits: '+slot.advance,()=>{
  const created=new Date(Date.parse(due)-slot.advance*60000).toISOString();
  const p=resolve(slot,created);
  assert.equal(p.target_date,'20261208');
  assert.equal(p.collection_due,false);
  assert.equal(resolve(slot,created,due).collection_due,true);
 });
}
test('Friday target survives Saturday delayed start',()=>{
 const p=resolve(slots[11],'2026-12-12T01:00:00+08:00');
 assert.equal(p.target_date,'20261211');assert.equal(p.is_trading_date,true);
});
test('weekend is ineligible',()=>assert.equal(resolve(slots[11],'2026-12-12T21:00:00+08:00').is_trading_date,false));
test('known closure is ineligible',()=>assert.equal(resolve(slots[11],'2026-10-23T21:00:00+08:00').is_trading_date,false));
test('unknown schedule is rejected',()=>assert.throws(()=>resolve({schedule:'0 0 * * *'},due),/Unmapped/));
test('invalid timing is rejected',()=>assert.throws(()=>resolve(slots[0],'invalid',due),/Invalid run timing/));
test('execution earlier than creation is rejected',()=>assert.throws(()=>resolve(slots[0],due,'2026-12-08T20:59:00+08:00'),/Invalid run timing/));
