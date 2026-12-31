'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildRules,
  previousMonth,
  rankingExpected,
  resolveAuditDates,
  scheduledWorkflowFiles,
  validateTsmcDashboard,
} = require('../scripts/audit_scheduled_workflow_outputs');

test('2026-09-05 audit targets previous trading day 2026-09-04', () => {
  const holidays = new Set();
  const result = resolveAuditDates({
    now: new Date('2026-09-05T07:01:00+08:00'),
    holidays,
  });
  assert.equal(result.audit_date, '20260905');
  assert.equal(result.target_trade_date, '20260904');
});

test('audit skips weekend and exchange holiday when resolving previous trading day', () => {
  const holidays = new Set(['2026/09/07']);
  const result = resolveAuditDates({
    auditDate: '20260908',
    now: new Date('2026-09-08T07:01:00+08:00'),
    holidays,
  });
  assert.equal(result.audit_date, '20260908');
  assert.equal(result.target_trade_date, '20260904');
});

test('manual audit date is deterministic and independent of runner current date', () => {
  const result = resolveAuditDates({
    auditDate: '20260905',
    now: new Date('2030-01-01T00:00:00Z'),
    holidays: new Set(),
  });
  assert.equal(result.audit_date, '20260905');
  assert.equal(result.target_trade_date, '20260904');
});

test('ranking contract contains the complete 36-file set', () => {
  const files = rankingExpected('20260904');
  assert.equal(files.length, 36);
  assert.ok(files.includes('data_fubon/fubon_20260904_上市主力買超1日排行.csv'));
  assert.ok(files.includes('data_fubon/fubon_20260904_上市外資賣超30日排行.csv'));
  assert.ok(files.includes('data_fubon/fubon_20260904_上市值增排行.csv'));
  assert.ok(files.includes('data_fubon/fubon_20260904_上市量縮排行.csv'));
  assert.equal(new Set(files).size, 36);
});

test('MOPS scheduled audit resolves previous revenue month', () => {
  assert.equal(previousMonth('20260905'), '202608');
  assert.equal(previousMonth('20260103'), '202512');
});

test('audit registry covers every known scheduled workflow from the completed inventory plus later scheduled additions', () => {
  const rules = buildRules();
  const names = rules.map((rule) => rule.workflow);
  assert.equal(new Set(names).size, names.length);
  assert.equal(names.length, 55);
  for (const expected of [
    'build-tsmc-equipment-demand-dashboard.yml',
    'build-industry-heatmap.yml',
    'collect-active-etf-flow.yml',
    'collect-ctbc-00406a-derivatives.yml',
    'collect-twse-corporate-actions.yml',
    'collect-market-theme-radar.yml',
    'collect-mops-material.yml',
    'crawl-cnn-fear-and-greed.yml',
    'crawl-eia-crude-spot.yml',
    'crawl-finra-margin-debt.yml',
    'crawl-finra-monthly-indices.yml',
    'crawl-moneydj-broker-ranking.yml',
    'crawl-rankings.yml',
    'crawl-refined-product-tightness.yml',
    'crawl-tdcc-shareholding-snapshot.yml',
    'crawl-tpex-daily-market-data.yml',
    'crawl-twse-quarterly-financial-quality.yml',
    'crawl-vix-index.yml',
    'refresh-finmind-quarterly-financial-quality-due.yml',
    'update-official-market-constraints.yml',
    'poc-turso-live-shadow-daily.yml',
    'collect-institutional-accumulation-catalyst-prospective-canary.yml',
    'daily-gainers-video-upload-orchestrator.yml',
    'daily-gainers-tts-scene-recovery.yml',
  ]) {
    assert.ok(names.includes(expected), `missing registry entry: ${expected}`);
  }
});

test('source-owned and non-daily workflows are not mislabeled as market-date exact outputs', () => {
  const semantics = Object.fromEntries(buildRules().map((rule) => [rule.workflow, rule.semantic]));
  assert.equal(semantics['crawl-finra-margin-debt.yml'], 'source_observation_month');
  assert.equal(semantics['crawl-finra-monthly-indices.yml'], 'source_observation_month');
  assert.equal(semantics['crawl-moneydj-broker-ranking.yml'], 'source_observation_date');
  assert.equal(semantics['crawl-eia-crude-spot.yml'], 'source_observation_date');
  assert.equal(semantics['crawl-refined-product-tightness.yml'], 'source_observation_date');
  assert.equal(semantics['crawl-tdcc-shareholding-snapshot.yml'], 'source_observation_date');
  assert.equal(semantics['crawl-mops-monthly-revenue.yml'], 'revenue_month');
  assert.equal(semantics['collect-ctbc-00406a-derivatives.yml'], 'market_date');
  assert.equal(semantics['collect-mops-material.yml'], 'calendar_date');
  assert.equal(semantics['collect-twse-corporate-actions.yml'], 'calendar_date');
  assert.equal(semantics['crawl-twse-quarterly-financial-quality.yml'], 'fiscal_quarter');
  assert.equal(semantics['momentum-history-replay.yml'], 'repository_versioned_snapshot');
  assert.equal(semantics['refresh-finmind-quarterly-financial-quality-due.yml'], 'repository_versioned_snapshot');
  assert.equal(semantics['build-twse-market-chart.yml'], 'date_independent');
  assert.equal(semantics['collect-institutional-accumulation-catalyst-prospective-canary.yml'], 'repository_versioned_snapshot');
  assert.equal(semantics['daily-gainers-tts-scene-recovery.yml'], 'date_scoped_manifest');
});


test('every current scheduled workflow has a registry rule', () => {
  const registered = new Set(buildRules().map((rule) => rule.workflow));
  const scheduled = scheduledWorkflowFiles();
  const unregistered = scheduled.filter((name) => !registered.has(name));
  assert.deepEqual(unregistered, []);
});

const dashboardDate = '20261208';
const dashboardCodes = ['3583', '2467'];
function dashboardFixture() {
  return { trading_date: dashboardDate, stocks: dashboardCodes.map(code => ({ code, trading_date: dashboardDate, close: 100, source: 'twse', source_file: 'quotes.json' })) };
}
test('TSMC dashboard accepts complete same-date prices', () => {
  assert.deepEqual(validateTsmcDashboard(dashboardFixture(), dashboardDate, dashboardCodes), []);
});
test('TSMC dashboard rejects stale or future dates and absent payload', () => {
  for (const date of ['20261207', '20261209']) assert.ok(validateTsmcDashboard({...dashboardFixture(), trading_date: date}, dashboardDate, dashboardCodes).length);
  assert.ok(validateTsmcDashboard(null, dashboardDate, dashboardCodes).length);
});
test('TSMC dashboard rejects missing or duplicate stocks, missing prices and provenance', () => {
  for (const patch of [{close:null},{close:0},{source:''},{source_file:null},{trading_date:'20261207'},{code:'2467'}]) {
    const p = dashboardFixture(); Object.assign(p.stocks[0], patch);
    assert.ok(validateTsmcDashboard(p, dashboardDate, dashboardCodes).length);
  }
  const p = dashboardFixture(); p.stocks.pop();
  assert.ok(validateTsmcDashboard(p, dashboardDate, dashboardCodes).length);
});

