'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { inspectV2Summary } = require('../scripts/apply_prediction_context_to_readiness');

test('valid V2 aggregate is recognized without modifying original data', () => {
  const summary = Object.freeze({forecast_date: '2026-12-09', total_predictions: 1052});
  assert.deepEqual(inspectV2Summary(summary, '20261209'), {
    skipped: true, reason: 'v2_dashboard_enrichment_not_supported',
    total_predictions: 1052, original_preserved: true
  });
  assert.deepEqual(summary, {forecast_date: '2026-12-09', total_predictions: 1052});
});
test('missing V2 aggregate is distinguished from unsupported enrichment', () => {
  assert.deepEqual(inspectV2Summary(null, '20261209'), {
    skipped: true, reason: 'missing_v2_summary'
  });
});
test('wrong forecast date fails V2 validation', () => {
  assert.equal(inspectV2Summary({forecast_date: '2026-12-08', total_predictions: 1052}, '20261209').reason, 'invalid_v2_summary');
});
test('invalid V2 prediction counts fail validation', () => {
  for (const count of [0, -1, 1.5, '1052', null, undefined]) {
    assert.equal(inspectV2Summary({forecast_date: '2026-12-09', total_predictions: count}, '20261209').reason, 'invalid_v2_summary');
  }
});
