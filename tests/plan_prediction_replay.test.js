'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { closedDates, planReplay, comparisonComplete, assertReady } = require('../scripts/plan_prediction_replay');
const calendar = { years: { 2026: ['20261225'], 2027: ['20270101'] } };
const saturday = new Date('2026-12-26T09:15:00Z');
function fixture({ complete = [], blocked = [], invalid = [] } = {}) {
  const ids = ['P0-09', 'P2-01', 'P2-02', 'P2-03'];
  const exists = (_, name) => complete.some(date => name.includes('/'+date+'/'));
  const report = ({ date, rowIds }) => ({
    rows: rowIds.map(id => ({ id, status: id === 'P2-04'
      ? (complete.includes(date) && !invalid.includes(date) ? 'PASS' : 'MISSING')
      : blocked.includes(date) && ids.includes(id) ? 'PARTIAL' : 'PASS' })),
  });
  return { root: '/fixture', now: saturday, calendar, exists, report, latest: '20261222' };
}
test('12/24 preopen cannot choose 12/24 even with apparent SMA', () => {
  assert.equal(closedDates(new Date('2026-12-24T05:59:00+08:00'), calendar)[0], '20261223');
});
test('exact close permits current trading day', () => {
  assert.equal(closedDates(new Date('2026-12-24T13:29:59+08:00'), calendar)[0], '20261223');
  assert.equal(closedDates(new Date('2026-12-24T13:30:00+08:00'), calendar)[0], '20261224');
});
test('holiday and Saturday select the last trading date', () => {
  assert.equal(closedDates(new Date('2026-12-25T22:30:00+08:00'), calendar)[0], '20261224');
  assert.equal(closedDates(saturday, calendar)[0], '20261224');
});
test('both missing dates: recover 12/23, then 12/24 chronologically', () => {
  assert.equal(planReplay(fixture()).date, '20261223');
  assert.equal(planReplay({...fixture({ complete: ['20261223'] }), latest: '20261223'}).date, '20261224');
});
test('after new completion, skip both and check earlier eligible days', () => {
  assert.equal(planReplay(fixture({ complete: ['20261224', '20261223', '20261222'] })).date, '20261221');
});
test('skip partially collected earlier gap, preserve retry reason', () => {
  const plan = planReplay(fixture({ blocked: ['20261223'] }));
  assert.equal(plan.date, '20261224');
  assert.equal(plan.candidates[0].status, 'WAITING_UPSTREAM');
});
test('existing comparison without accepted common sample is not complete', () => {
  const f = fixture({ complete: ['20261223', '20261224'], invalid: ['20261224'] });
  assert.equal(comparisonComplete('20261224', f.root, f.now, f.report, f.exists), false);
  assert.equal(planReplay(f).date, '20261224');
});
test('file missing despite accepted comparison triggers retry', () => {
  const f = fixture({ complete: ['20261223', '20261224'] });
  const exists = f.exists;
  f.exists = (root, name) => exists(root, name) && !name.endsWith('/20261224/replay-v2.json');
  assert.equal(planReplay(f).date, '20261224');
});
test('no eligible dates does not fabricate success, completed dates skip', () => {
  const dates = closedDates(saturday, calendar);
  assert.equal(planReplay(fixture({ blocked: dates })).status, 'WAITING_UPSTREAM');
  assert.equal(planReplay(fixture({ complete: dates })).status, 'UP_TO_DATE');
  assert.equal(planReplay({...fixture({ complete: dates }), force: true}).date, '20261224');
});
test('unknown official calendar fails closed', () => {
  assert.throws(() => closedDates(saturday, { years: {} }), /calendar does not cover/);
});
test('post-sync assert rejects changed input, future and holiday', () => {
  assert.doesNotThrow(() => assertReady('20261224', fixture()));
  assert.throws(() => assertReady('20261224', fixture({ blocked: ['20261224'] })), /upstream not accepted/);
  assert.throws(() => assertReady('20261225', fixture()), /already closed/);
  assert.throws(() => assertReady('20261228', fixture()), /already closed/);
});
test('prior year/holiday are handled without relying on a scheduled occurrence', () => {
  assert.equal(closedDates(new Date('2027-01-01T23:00:00+08:00'), calendar)[0], '20261231');
});
