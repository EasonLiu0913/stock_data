'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { read: readSmaPlan } = require('./sma_incremental_plan');
const { getTradingDayStatus } = require('./lib/twse_trading_day');

function nonempty(root, relativePath) {
  const file = path.join(root, relativePath);
  return fs.existsSync(file) && fs.statSync(file).isFile() && fs.statSync(file).size > 0;
}

// The production SMA gate is the only quality authority. This is a read-only
// recovery decision, not a crawler or a replacement for SMA publication.
function checkRecovery(root, date) {
  const day = getTradingDayStatus(date, {
    calendarPath: path.join(root, 'config/twse_non_trading_days.json'),
  });
  if (!day.calendarCovered || !day.isTradingDay) {
    return { date, ready: false, reason: 'non_trading_or_uncovered_date' };
  }
  if (!nonempty(root, 'data_fubon/fubon_' + date + '_sma.json')) {
    return { date, ready: false, reason: 'missing_sma_checkpoint' };
  }
  if (!nonempty(root, 'data_twse_mi_index/' + date + '_twse_mi_index.json')) {
    return { date, ready: false, reason: 'missing_official_market' };
  }

  const plan = readSmaPlan(root, date);
  const quality = {
    policy: plan.quality.policy,
    pass: plan.quality.pass,
    valid: plan.quality.valid,
    total: plan.quality.total,
    coverage: plan.quality.coverage,
    core_missing: plan.quality.core_missing ?? null,
    important_coverage: plan.quality.important_coverage ?? null,
    reason: plan.quality.reason ?? null,
  };
  if (quality.pass !== true) {
    return { date, ready: false, reason: 'sma_quality_gate_blocked', quality };
  }
  // Existing list and summary mean there is no missing-output recovery to do.
  // Their formal content validation remains the existing monitor's responsibility.
  if (nonempty(root, 'data_daily_gain_over_5/' + date + '.json') &&
      nonempty(root, 'data_daily_gain_over_5/market-summary/' + date + '.json')) {
    return { date, ready: false, reason: 'downstream_outputs_present', quality };
  }
  return { date, ready: true, reason: 'missing_downstream_output', quality };
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(checkRecovery(path.resolve(__dirname, '..'), process.argv[2])));
  } catch (error) {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  }
}

module.exports = { checkRecovery };
