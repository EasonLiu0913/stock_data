'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {resolveScheduledCollectionDate}=require('../scripts/resolve_scheduled_collection_date');
const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/crawl-fubon-broker-details.yml'),'utf8');
const declared=[...workflow.matchAll(/^    - cron: '([^']+)' # advance (\d+) min$/gm)].map(m=>[m[1],Number(m[2])]);
const mapped=[...workflow.matchAll(/^                '([^']+)'\) advance=(\d+) ;;$/gm)].map(m=>[m[1],Number(m[2])]);
const expected=[...Array.from({length:15},(_,i)=>[`17 ${(11+i)%24} * * ${i<13?'0-4':'1-5'}`,1303-60*i]),...Array.from({length:7},(_,i)=>[`0 ${2+i} * * 1-5`,420-60*i]),['0 9 * * 1-5',0],['0 11 * * 1-5',0]];
const resolve=(cron,advance,now,holidays=new Set())=>resolveScheduledCollectionDate({schedule:cron,scheduleAdvanceMinutes:advance,policy:'same_trade_date',now:new Date(now),holidays});
test('24 exact unique slots, same original ten retained',()=>{
  assert.equal(new Map(declared).size,24);
  assert.deepEqual(declared,expected);
  assert.deepEqual(mapped,declared);
});
test('all 22 compensated events: Monday and Friday at Taipei 17:00, before gate skip, after midnight same date',()=>{
  for(const date of ['2026-12-28','2027-01-08']) for(const [cron,advance] of expected.filter(x=>x[1]>0)){
    const anchor=date+'T09:00:00.000Z';
    // Existing common resolver binds to the latest cron occurrence. Test delayed execution
    // before its next daily occurrence; the low/medium slots also span Taipei midnight.
    const late=new Date(Date.parse(anchor)+Math.min(525,1439-advance)*60000).toISOString();
    for(const [now,due] of [[date+'T08:59:59Z',false],[anchor,true],[late,true]]){
      const r=resolve(cron,advance,now);
      assert.equal(r.target_date,date.replaceAll('-',''),cron);
      assert.equal(r.intended_collection_at_utc,anchor,cron);
      assert.equal(r.collection_due,due,cron);
      assert.equal(r.is_trading_date,true,cron);
    }
  }
});
test('explicit holiday is never an eligible collection date',()=>{
  for(const [cron,advance] of expected){const r=resolve(cron,advance,'2027-01-01T11:00:00Z',new Set(['2027-01-01']));assert.equal(r.target_date,'20270101');assert.equal(r.is_trading_date,false);}
});
test('0–1300 minutes delay coverage has a within-one-hour matching slot',()=>{
  for(let delay=0;delay<=1300;delay++) assert.ok(expected.some(([,advance])=>delay>=advance&&delay-advance<60),delay);
});
test('17:00 and 19:00 recovery retain intended trading day when scheduled delivery is delayed past midnight',()=>{
  for(const [cron,hour] of [['0 9 * * 1-5','09'],['0 11 * * 1-5','11']]){
    const r=resolve(cron,0,'2026-12-28T17:42:00Z');
    assert.equal(r.target_date,'20261228');assert.equal(r.intended_collection_at_utc,`2026-12-28T${hour}:00:00.000Z`);
  }
});
test('pre-container exact-date gate and both checkpoint-enabled modes preserved',()=>{
  assert.match(workflow,/p.collection_due && p.is_trading_date/);
  assert.match(workflow,/SKIPPED_ALREADY_COMPLETE/);
  assert.equal((workflow.match(/export CATHAY_DURABLE_CHECKPOINT=true/g)||[]).length,2);
  assert.match(workflow,/cancel-in-progress: false/);
});
