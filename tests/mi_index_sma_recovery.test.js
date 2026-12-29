'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkRecovery } = require('../scripts/check_mi_index_sma_recovery');

const date = '20261228';
const key = '2026/12/28';
const smaPath = 'data_fubon/fubon_' + date + '_sma.json';
const marketPath = 'data_twse_mi_index/' + date + '_twse_mi_index.json';
const listPath = 'data_daily_gain_over_5/' + date + '.json';
const summaryPath = 'data_daily_gain_over_5/market-summary/' + date + '.json';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mi-sma-recovery-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const codes = ['1101', '2330', '2317', '2882', ...Array.from({length: 1000}, (_, i) => String(4000 + i))];
  const row = { Price: 10, Open: 10, High: 11, Low: 9, Volume: 1, SMA5: 10 };
  const data = Object.fromEntries(codes.map(c => [c, {[key]: row}]));
  const market = {
    date, stat: 'OK',
    tables: [{ fields: ['證券代號', '成交金額'], data: codes.map((c, i) => [c, String(2000 - i)]) }],
  };
  const write = (p, v) => {
    const out = path.join(root, p);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, typeof v === 'string' ? v : JSON.stringify(v));
  };
  const remove = p => fs.rmSync(path.join(root, p));
  write('config/twse_non_trading_days.json', {years: {'2026': ['20261225']}});
  write('data_twse/twse_industry.csv', 'code,name\n' + codes.map(c => c + ',test').join('\n'));
  write(smaPath, data);
  write(marketPath, market);
  return { root, write, remove, data, market };
}

test('SMA can be ready first; exact-date MI_INDEX arrival enables recovery', t => {
  const f = fixture(t);
  f.remove(marketPath);
  assert.equal(checkRecovery(f.root, date).reason, 'missing_official_market');
  f.write(marketPath, f.market);
  const result = checkRecovery(f.root, date);
  assert.equal(result.ready, true);
  assert.equal(result.quality.pass, true);
  assert.equal(result.quality.important_coverage, 1);
});
test('MI_INDEX can arrive first without crawling SMA', t => {
  const f = fixture(t);
  f.remove(smaPath);
  assert.equal(checkRecovery(f.root, date).reason, 'missing_sma_checkpoint');
});
test('same file path with future or stale market date fails original gate', t => {
  const f = fixture(t);
  for (const wrongDate of ['20261224', '20261229']) {
    f.write(marketPath, {...f.market, date: wrongDate});
    const result = checkRecovery(f.root, date);
    assert.equal(result.ready,false);
    assert.equal(result.quality.reason,'missing_or_wrong_date_official_market');
  }
});
test('core missing blocks, non-core missing does not alter quality policy', t => {
  const f = fixture(t);
  delete f.data['4999'];
  f.write(smaPath, f.data);
  assert.equal(checkRecovery(f.root,date).ready,true);
  delete f.data['2330'];
  f.write(smaPath,f.data);
  assert.equal(checkRecovery(f.root,date).ready,false);
});
test('important coverage and overall coverage stay fail-closed', t => {
  const f = fixture(t);
  for (let i=4100;i<4105;i++) delete f.data[String(i)];
  f.write(smaPath,f.data);
  assert.equal(checkRecovery(f.root,date).ready,false);
  for (let i=4900;i<5000;i++) delete f.data[String(i)];
  f.write(smaPath,f.data);
  assert.equal(checkRecovery(f.root,date).ready,false);
});
test('weekend, holiday, uncovered calendar cannot publish', t => {
  const f = fixture(t);
  for (const d of ['20261225','20261226','20270104']) {
    assert.equal(checkRecovery(f.root,d).reason,'non_trading_or_uncovered_date');
  }
});
test('after another producer writes both outputs recovery is a no-op', t => {
  const f = fixture(t);
  f.write(listPath, {target_date:date});
  assert.equal(checkRecovery(f.root,date).ready,true);
  f.write(summaryPath, {target_date:date});
  const result=checkRecovery(f.root,date);
  assert.equal(result.ready,false);
  assert.equal(result.reason,'downstream_outputs_present');
});
test('empty output is missing and corrupted upstream fails rather than returning PASS', t => {
  const f = fixture(t);
  f.write(listPath, '');
  f.write(summaryPath, {target_date:date});
  assert.equal(checkRecovery(f.root,date).ready,true);
  f.write(marketPath, '{malformed');
  assert.throws(()=>checkRecovery(f.root,date),SyntaxError);
});
test('workflow handoff is exact-date, success-gated, shared writer, and no crawler', () => {
  const base = path.resolve(__dirname,'../.github/workflows');
  const mi = fs.readFileSync(path.join(base,'crawl-twse-mi-index.yml'),'utf8');
  const gainers = fs.readFileSync(path.join(base,'daily-gainers-over-5.yml'),'utf8');
  assert.ok(mi.indexOf('Commit and push changes') < mi.indexOf('Check for deferred 5% list'));
  assert.match(mi,/needs: crawl-twse-mi-index\n    if: needs\.crawl-twse-mi-index\.result == 'success' && needs\.crawl-twse-mi-index\.outputs\.recover_daily_gainers == 'true'/);
  assert.match(mi,/uses: \.\/\.github\/workflows\/daily-gainers-over-5\.yml\n    with:\n      date: .*outputs\.target_date.*\n      mi_index_recovery: true/);
  assert.match(gainers,/group: daily-gainers-over-5\n  cancel-in-progress: false/);
  assert.ok(gainers.indexOf('check_mi_index_sma_recovery.js "$INPUT_DATE"') < gainers.indexOf('Generate daily list and preliminary market summary'));
  assert.match(gainers,/if: steps\.resolve\.outputs\.ready == 'true'/);
  const added=mi.slice(mi.indexOf('  recover-daily-gainers:'));
  assert.doesNotMatch(added,/workflow_dispatch|YouTube|crawl-sma\.yml|generate-upload/i);
});
