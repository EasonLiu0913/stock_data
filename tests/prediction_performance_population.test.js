'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { assertLivePerformance } = require('../scripts/prediction_performance_population');

test('legacy live records remain compatible', () => {
  assert.doesNotThrow(() => assertLivePerformance({ manifest: {}, summary: {} }));
});
test('live publication remains eligible', () => {
  assert.doesNotThrow(() => assertLivePerformance({ manifest: {
    publication_status: 'LIVE_PREOPEN', eligible_for_preopen_performance: true,
  } }));
});
for (const record of [
  { publication_status: 'DELAYED_PREOPEN' },
  { publication_status: 'DELAYED_RESEARCH' },
  { prediction_mode: 'delayed_reconstruction' },
  { prediction_mode: 'historical_reconstruction' },
  { research_only: true },
  { eligible_for_preopen_performance: false },
]) {
  for (const field of ['manifest', 'summary']) {
    test(field + ' excludes ' + JSON.stringify(record), () => {
      assert.throws(() => assertLivePerformance({ [field]: record }), /cannot enter live performance/);
    });
  }
}
test('authorization proof excludes even unmarked legacy records', () => {
  assert.throws(() => assertLivePerformance({ manifest: {}, hasDelayedProof: true }), /Delayed publication/);
});
