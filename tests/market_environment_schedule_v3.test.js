'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {environmentSlots,predictionSlots,bands,resolveSlot}=require('../scripts/preopen_schedule_v4');
const holidays=new Set();
for(const [name,slots,file] of [['environment',environmentSlots,'prepare-market-environment.yml'],['prediction',predictionSlots,'daily-stock-prediction.yml']]){
 test(name+' cron registry matches workflow',()=>{
  assert.equal(new Set(slots.map(s=>s.schedule)).size,slots.length);
  assert.deepEqual([...fs.readFileSync('.github/workflows/'+file,'utf8').matchAll(/- cron: '([^']+)'/g)].map(x=>x[1]),slots.map(s=>s.schedule));
  for(const b of bands)assert.ok(slots.some(s=>s.advance===b));
 });
 for(const slot of slots)for(const date of ['2026-12-07','2026-12-09','2026-12-11']){
  const anchor=Date.parse(date+'T00:00:00+08:00')+slot.anchor*60000;
  const created=anchor-slot.advance*60000;
  const run=now=>resolveSlot({slots,schedule:slot.schedule,createdAt:new Date(created).toISOString(),now,holidays});
  test(name+' '+date+' '+slot.schedule,()=>{
   const p=run(anchor);assert.equal(p.target_date,date.replaceAll('-',''));assert.equal(p.status,'DUE');
   assert.equal(p.intended_collection_at_utc,new Date(anchor).toISOString());
   assert.equal(run(Date.parse(date+'T09:00:00+08:00')).status,'CUTOFF_EXCEEDED');
   if(slot.advance)assert.equal(run(created).status,'WAITING_DATA');
  });
 }
 test(name+' holiday fails closed',()=>{const s=slots[0],a=Date.parse('2026-12-07T00:00:00+08:00')+s.anchor*60000;assert.equal(resolveSlot({slots,schedule:s.schedule,createdAt:new Date(a-s.advance*60000).toISOString(),now:a,holidays:new Set(['2026-12-07'])}).status,'NON_TRADING_DATE');});
 test(name+' unmapped schedule fails closed',()=>assert.throws(()=>resolveSlot({slots,schedule:'0 0 * * *',createdAt:new Date().toISOString()}),/Unmapped/));
}
