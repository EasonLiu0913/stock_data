'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveScheduledCollectionDate } = require('../scripts/resolve_scheduled_collection_date');

const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/crawl-twse-mi-index.yml'), 'utf8');
const declared = [...workflow.matchAll(/^    - cron: '([^']+)' # advance (\d+) min$/gm)].map(m => [m[1], Number(m[2])]);
const mapped = [...workflow.matchAll(/^              '([^']+)'\) advance=(\d+) ;;$/gm)].map(m => [m[1], Number(m[2])]);
const extra = [['30 23 * * 0-4',420], ...Array.from({length:6}, (_,i) => [`30 ${i} * * 1-5`, 360-60*i])];
const original = [...Array.from({length:15}, (_,i) => [`47 ${8+i} * * 0-4`,1303-60*i]), ['30 6 * * 1-5',0], ['24 10 * * 1-5',0]];
function resolve(schedule, advance, now, holidays = new Set()) {
  return resolveScheduledCollectionDate({schedule, scheduleAdvanceMinutes: advance, policy:'same_trade_date', now:new Date(now), holidays});
}

test('MI_INDEX retains all original slots and exact matching of 24 unique cron mappings', () => {
  assert.equal(declared.length, 24);
  assert.equal(new Map(declared).size, 24);
  assert.deepEqual(mapped, declared);
  assert.deepEqual(new Map(declared), new Map([...original,...extra]));
});

test('all positive advances bind to the same Monday 14:30 Taipei anchor', () => {
  for (const [schedule, advance] of declared.filter(x=>x[1]>0)) {
    const at = resolve(schedule,advance,'2026-12-28T06:30:00Z');
    assert.equal(at.target_date,'20261228',schedule);
    assert.equal(at.intended_collection_at_utc,'2026-12-28T06:30:00.000Z',schedule);
    assert.equal(at.collection_due,true,schedule);
    assert.equal(at.is_trading_date,true,schedule);
  }
});

test('new seven slots skip before the anchor and stay bound after Taipei midnight', () => {
  for (const [schedule, advance] of extra) {
    const early = resolve(schedule,advance,'2026-12-28T06:29:59Z');
    const delayed = resolve(schedule,advance,'2026-12-28T17:08:00Z');
    assert.equal(early.collection_due,false,schedule);
    assert.equal(delayed.collection_due,true,schedule);
    assert.equal(delayed.target_date,'20261228',schedule);
    assert.equal(delayed.scheduled_at_utc,early.scheduled_at_utc,schedule);
  }
});

test('new seven slots resolve Friday trading date and respect holiday exclusion', () => {
  for (const [schedule, advance] of extra) {
    const result = resolve(schedule,advance,'2026-12-25T06:30:00Z',new Set(['2026-12-25']));
    assert.equal(result.target_date,'20261225',schedule);
    assert.equal(result.is_trading_date,false,schedule);
  }
});

test('all fixed delays 0–1300 have a slot reaching the anchor within an hour', () => {
  for(let delay=0; delay<=1300; delay++) {
    assert.ok(declared.some(([,advance])=>delay>=advance && delay-advance<60),`delay ${delay}`);
  }
});

test('zero-advance afternoon and evening recovery remain on exact date', () => {
  for (const [schedule, hour] of [['30 6 * * 1-5','06:30'],['24 10 * * 1-5','10:24']]) {
    const result=resolve(schedule,0,'2026-12-28T17:08:00Z');
    assert.equal(result.target_date,'20261228');
    assert.equal(result.intended_collection_at_utc,`2026-12-28T${hour}:00.000Z`);
  }
});
