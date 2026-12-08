'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {slots,resolveScheduledTarget}=require('../scripts/pocket_00981a_schedule_v3');
const target=(schedule,createdAt,now=createdAt)=>resolveScheduledTarget({schedule,createdAt,now:Date.parse(now)});
test('17 unique slots and original extreme compensation retained',()=>{
 assert.equal(slots.length,17);assert.equal(new Set(slots.map(s=>s.schedule)).size,17);
 assert.equal(slots[0].advance,1303);
});
for(const [schedule,createdAt] of [
 ['30 2 * * 1,2,3,4,5','2026-12-08T16:30:00+08:00'],
 ['30 4 * * 1,2,3,4,5','2026-12-08T16:30:00+08:00'],
 ['30 6 * * 1,2,3,4,5','2026-12-08T16:30:00+08:00'],
 ['30 13 * * 1,2,3,4,5','2026-12-08T21:30:00+08:00'],
 ['30 15 * * 1,2,3,4,5','2026-12-08T23:30:00+08:00'],
 ['30 17 * * 1,2,3,4,5','2026-12-09T01:30:00+08:00'],
 ['30 17 * * 1,2,3,4,5','2026-12-09T07:30:00+08:00'],
 ['30 17 * * 1,2,3,4,5','2026-12-09T23:13:00+08:00']
])test('target remains December 8: '+createdAt+' '+schedule,()=>assert.equal(target(schedule,createdAt),'20261208'));
test('Friday overnight slot retains Friday target',()=>assert.equal(target('30 17 * * 1,2,3,4,5','2026-12-12T01:30:00+08:00'),'20261211'));
test('early compensation skips before release gate',()=>assert.equal(target('30 2 * * 1,2,3,4,5','2026-12-08T10:30:00+08:00'),'WAITING_DATA'));
test('queued early slot can become due at actual execution',()=>assert.equal(target('30 2 * * 1,2,3,4,5','2026-12-08T10:30:00+08:00','2026-12-08T16:31:00+08:00'),'20261208'));
test('high compensation retains next target date',()=>assert.equal(target('47 10 * * 0,1,2,3,4','2026-12-08T16:30:00+08:00'),'20261208'));
test('known market closure remains waiting',()=>assert.equal(target('30 13 * * 1,2,3,4,5','2026-10-23T21:30:00+08:00'),'WAITING_DATA'));
test('unmapped cron fails closed',()=>assert.throws(()=>target('0 0 * * *','2026-12-08T16:30:00+08:00'),/Unmapped/));
test('invalid run timing fails closed',()=>assert.throws(()=>target(slots[0].schedule,'invalid','2026-12-08T16:30:00+08:00'),/Invalid run timing/));
