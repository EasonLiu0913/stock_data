#!/usr/bin/env node
'use strict';

// Read-only inventory. A pre-cutoff Git blob is evidence of repository history,
// not proof of source publication or model input completeness.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { resolveExplicitForecastDate } = require('./resolve_forecast_dates');
const ROOT = path.resolve(__dirname, '..');

function git(args, root = ROOT) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw Error((r.stderr || r.error?.message || 'git failed').trim());
  return r.stdout.trim();
}
function blob(ref, file, root) {
  const r = spawnSync('git', ['rev-parse', '--verify', ref + ':' + file], { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}
function inventoryFile(file, anchor, root) {
  const current = blob('HEAD', file, root);
  const historical = anchor ? blob(anchor, file, root) : null;
  return { file, current_blob: current, pre_cutoff_blob: historical,
    status: !current ? 'MISSING' : !historical ? 'UNVERIFIED' :
      current === historical ? 'UNCHANGED_SINCE_ANCHOR' : 'CHANGED_SINCE_ANCHOR' };
}
function plan(date, root = ROOT, now = new Date()) {
  const resolved = resolveExplicitForecastDate(date, now);
  const forecast = resolved.forecast_target_date_compact;
  const base = resolved.base_trade_date_compact;
  const cutoff = resolved.forecast_target_date + 'T09:00:00+08:00';
  if (now.getTime() < Date.parse(cutoff)) throw Error('Historical inventory requires a past decision cutoff');
  if (git(['rev-parse', '--is-shallow-repository'], root) !== 'false') throw Error('Full Git history required');
  const head = git(['rev-parse', 'HEAD'], root);
  const anchor = git(['rev-list', '--first-parent', '-1', '--before=' + new Date(Date.parse(cutoff)-1000).toISOString(), head], root) || null;
  const paths = [
    ['stock_universe','data_twse/twse_industry_Stock.json'],
    ['sma','data_fubon/fubon_'+base+'_sma.json'],
    ['institutional','data_twse_institutional_investors/'+base+'_twse_institutional_investors.json'],
    ['normalized_institutional','data_normalized/institutional_investors/'+base+'.json'],
    ['margin','data_twse_margin_balance/'+base+'_twse_margin_balance.csv'],
    ['broker','data_fubon_broker_details/fubon_'+base+'_券商分點進出明細.json'],
    ['normalized_broker','data_normalized/broker_details/'+base+'.json'],
    ['twse_index','data_twse_mi_index/'+base+'_twse_mi_index.json'],
    ['foreign_futures','data_taifex_major_institutional_traders_futures_contracts/'+base+'_taifex_major_institutional_traders_futures_contracts.json'],
    ['news','data_market_news/'+base+'/market_news.json'],
    ['external','data_external_market/'+base+'/external_market_indicators.json'],
    ['risk','data_market_risk/'+base+'/market_risk_snapshot.json'],
    ['prediction_context','data_prediction_context/'+forecast+'/latest.json'],
    ['environment','data_market_environment/'+forecast+'/market_environment.json']
  ];
  const sources = paths.map(([dataset,file]) => ({dataset,...inventoryFile(file,anchor,root)}));
  return {schema_version:1, forecast_date:forecast, base_trade_date:base,
    decision_cutoff:cutoff, inspected_at:now.toISOString(), head_sha:head, pre_cutoff_anchor:anchor,
    status:'UNVERIFIED', prediction_allowed:false, sources,
    limitations:[
      'Git committer timestamps are not independent publication evidence.',
      'Inventory covers named candidates only; full model input closure, historical universe, news publication times, exchange calendars, historical quote availability and source revisions require separate verification.',
      'External market and news candidate paths use base date; actual source selection and market calendars must be independently verified.',
      'No historical predictions, snapshots or manifests are generated or changed.'
    ]};
}
if (require.main === module) {
  try { console.log(JSON.stringify(plan(process.argv[2]),null,2)); }
  catch(e) { console.error(e.message); process.exitCode=1; }
}
module.exports={plan,inventoryFile};
