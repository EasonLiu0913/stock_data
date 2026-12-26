#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { buildReport, calendarStatus, previousTrade, dateNow, validDate } = require('./build_daily_data_monitor');

const ROOT = path.resolve(__dirname, '..');
const LOOKBACK_SESSIONS = 7;
const UPSTREAM_ROWS = ['P0-09', 'P2-01', 'P2-02', 'P2-03'];
const REQUIRED_REPLAY_FILES = [
  date => `data_predictions/${date}/replay.json`,
  date => `data_predictions/${date}/replay-dashboard.json`,
  date => `data_predictions_v2/${date}/replay-v2.json`,
  date => `data_predictions_v2/${date}/replay-summary-v2.json`,
];

function loadCalendar(root) {
  return JSON.parse(fs.readFileSync(path.join(root, 'config/twse_non_trading_days.json'), 'utf8'));
}

function closeTime(date) {
  return Date.parse(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T13:30:00+08:00`);
}

function closedDates(now, calendar, count = LOOKBACK_SESSIONS) {
  const today = dateNow(now);
  const status = calendarStatus(today, calendar);
  if (status === 'unknown') throw Error('TWSE calendar does not cover today: ' + today);
  let date = status === 'trading' && now.getTime() >= closeTime(today)
    ? today : previousTrade(today, calendar);
  const dates = [];
  while (date && dates.length < count) {
    dates.push(date);
    date = previousTrade(date, calendar);
  }
  return dates;
}

function nonempty(root, relativePath) {
  try {
    const s = fs.statSync(path.join(root, relativePath));
    return s.isFile() && s.size > 0;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function comparisonComplete(date, root, now, report = buildReport, exists = nonempty) {
  if (!REQUIRED_REPLAY_FILES.every(file => exists(root, file(date)))) return false;
  const result = report({ date, root, now, rowIds: ['P2-04'] });
  return result.rows.some(row => row.id === 'P2-04' && row.status === 'PASS');
}

function readiness(date, root, now, report = buildReport) {
  const result = report({ date, root, now, rowIds: UPSTREAM_ROWS });
  const byId = new Map(result.rows.map(row => [row.id, row]));
  return UPSTREAM_ROWS.map(id => ({
    id,
    status: byId.get(id)?.status || 'UNVERIFIED',
    reason: byId.get(id)?.reason || 'No validation result',
  }));
}

function latestComparisonDate(root) {
  const file = path.join(root, 'data_prediction_comparisons/manifest.json');
  if (!fs.existsSync(file)) return null;
  const latest = JSON.parse(fs.readFileSync(file, 'utf8')).latest_date;
  if (!validDate(latest)) throw Error('Invalid latest comparison date');
  return latest;
}

function planReplay({
  root = ROOT,
  now = new Date(),
  calendar = loadCalendar(root),
  report = buildReport,
  exists = nonempty,
  force = false,
  latest = latestComparisonDate(root),
} = {}) {
  const closed = closedDates(now, calendar);
  // New gaps after the latest published comparison are filled chronologically,
  // so tomorrow's market-environment replay can use yesterday's actual result.
  // Older gaps remain eligible without rolling the published pointers backward.
  const dates = force ? closed : [
    ...closed.filter(date => !latest || date > latest).reverse(),
    ...closed.filter(date => latest && date <= latest),
  ];
  const candidates = [];
  for (const date of dates) {
    if (!force && comparisonComplete(date, root, now, report, exists)) {
      candidates.push({ date, status: 'COMPLETE' });
      continue;
    }
    const checks = readiness(date, root, now, report);
    candidates.push({ date, status: checks.every(row => row.status === 'PASS') ? 'READY' : 'WAITING_UPSTREAM', checks });
    if (candidates.at(-1).status === 'READY') {
      return { date, status: 'READY', candidates };
    }
  }
  return { date: null, status: candidates.some(row => row.status === 'WAITING_UPSTREAM') ? 'WAITING_UPSTREAM' : 'UP_TO_DATE', candidates };
}

function assertReady(date, { root = ROOT, now = new Date(), calendar = loadCalendar(root), report = buildReport } = {}) {
  if (!validDate(date) || calendarStatus(date, calendar) !== 'trading' || now.getTime() < closeTime(date)) {
    throw Error('Replay requires an already closed TWSE trading date: ' + date);
  }
  const checks = readiness(date, root, now, report);
  if (checks.some(row => row.status !== 'PASS')) throw Error('Replay upstream not accepted: ' + JSON.stringify(checks));
}

function main(args = process.argv.slice(2)) {
  if (args[0] === '--complete') {
    if (!validDate(args[1])) throw Error('Invalid replay date');
    if (!comparisonComplete(args[1], ROOT, new Date())) process.exitCode = 1;
  } else if (args[0] === '--assert-ready') {
    assertReady(args[1]);
  } else if (args.length === 0 || (args.length === 1 && args[0] === '--force')) {
    console.log(JSON.stringify(planReplay({ force: args.includes('--force') })));
  } else {
    throw Error('Invalid replay planner argument');
  }
}

if (require.main === module) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { closedDates, comparisonComplete, readiness, planReplay, assertReady, REQUIRED_REPLAY_FILES };
