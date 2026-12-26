#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { isLatestFacts, isLatestAi, isLatestNews, isLatestPublished, isLatestMarketSummary } = require('./lib/daily_gainers_ai_contract');
const { REQUIRED_SOURCES } = require('./annotate_daily_gainers_facts_completeness');
const { calendarStatus, previousTrade, validDate } = require('./build_daily_data_monitor');
const { closedDates } = require('./plan_prediction_replay');
const ROOT = path.resolve(__dirname, '..');
const BASE = 'data_daily_gain_over_5';

const { expectedPaths, dateFiles } = require('./lib/daily_gainers_pipeline_paths');

function filesystem(root = ROOT) {
  const read = p => fs.readFileSync(path.join(root, p));
  return {
    read,
    exists(p) { try { const s = fs.statSync(path.join(root, p)); return s.isFile() && s.size > 0; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } },
    json(p) { try { return JSON.parse(read(p)); } catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return null; throw error; } },
    sha(p) { return crypto.createHash('sha256').update(read(p)).digest('hex'); },
  };
}

function exactCodes(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  const x = a.map(row => String(row.code || ''));
  const y = b.map(row => String(row.code || ''));
  return x.length === y.length && x.every((code, i) => code && code === y[i]) && new Set(x).size === x.length;
}

function isClosed(date, calendar, now) {
  if (!validDate(date) || calendarStatus(date, calendar) !== 'trading') return false;
  const day = date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  return now.getTime() >= Date.parse(day + 'T13:30:00+08:00');
}

function inspectDate(date, { root = ROOT, io = filesystem(root), calendar = io.json('config/twse_non_trading_days.json'), now = new Date() } = {}) {
  const result = { date, stage: 'WAITING_SOURCE', missing: [], source_ready: false, facts_complete: false, s01_pass: false, news_ready: false, pending_ready: false, final_ready: false };
  if (!isClosed(date, calendar, now)) return { ...result, stage: 'NOT_CLOSED' };
  const previous = previousTrade(date, calendar);
  if (!previous) return { ...result, stage: 'CALENDAR_UNKNOWN' };
  const files = expectedPaths(date, previous), output = dateFiles(date);
  const list = io.json(files.list);
  const missing = Object.entries(files).filter(([k,p]) => k !== 'facts' && !io.exists(p)).map(([k]) => k);
  if (!list || list.target_date !== date || list.previous_date !== previous || !Array.isArray(list.stocks)
      || list.stock_count !== list.stocks.length || !exactCodes(list.stocks, list.stocks)) missing.push('list_identity');
  if (!missing.includes('broker_details')) {
    const b = io.json(files.broker_details);
    if (String(b?.date || '').replace(/[-/]/g,'') !== date || b?.complete !== true || !b.stocks || typeof b.stocks !== 'object') missing.push('broker_quality');
  }
  if (!missing.includes('mi_index')) {
    const m = io.json(files.mi_index);
    if (String(m?.date || '').replace(/[-/]/g,'') !== date || !Array.isArray(m.tables) || !m.tables.length) missing.push('mi_index_date_or_shape');
  }
  for (const key of ['foreign', 'investment_trust', 'dealer']) {
    if (!missing.includes(key)) {
      const x = io.json(files[key]);
      if (x?.date !== date || x.stat !== 'OK' || !Array.isArray(x.fields) || !Array.isArray(x.data) || !x.data.length) missing.push(key + '_date_or_shape');
    }
  }
  result.missing = missing;
  result.source_ready = !missing.length;
  if (!result.source_ready) return result;

  const facts = io.json(files.facts);
  const sources = Object.entries(files).filter(([k]) => !['facts','list'].includes(k));
  result.stock_count = list.stocks.length;
  result.facts_complete = isLatestFacts(facts) && facts.target_date === date && facts.previous_date === previous &&
    facts.source_list_file === files.list && facts.stock_count === list.stocks.length && exactCodes(facts.stocks, list.stocks) &&
    sources.every(([k,p]) => facts.source_files?.[k] === p) &&
    REQUIRED_SOURCES.every(k => facts.source_status?.[k] === 'available') &&
    facts.source_completeness?.status === 'complete' && facts.source_completeness.required_source_count === 6 &&
    facts.source_completeness.complete_source_count === 6 && facts.source_completeness.missing_sources?.length === 0;
  if (!result.facts_complete) return { ...result, stage: 'WAITING_FACTS' };

  const receipt = io.json(output.receipt);
  result.s01_pass = receipt?.schema_version === 'official-numeric-receipt-v1' && receipt.target_date === date &&
    receipt.status === 'PASS' && receipt.stock_count === facts.stock_count && receipt.failed_count === 0 &&
    Number.isInteger(receipt.check_count) && receipt.check_count > 0 &&
    Object.entries(files).every(([k,p]) => receipt.source_sha256?.[k]?.path === p && io.sha(p) === receipt.source_sha256[k].sha256);
  if (!result.s01_pass) return { ...result, stage: 'WAITING_S01' };
  result.facts_sha256 = receipt.source_sha256.facts.sha256;
  result.s01_sha256 = io.sha(output.receipt);

  const news = io.json(output.news);
  result.news_ready = isLatestNews(news) && news.target_date === date && news.stock_count === facts.stock_count && exactCodes(news.analyses, facts.stocks);
  if (!result.news_ready) return { ...result, stage: 'WAITING_NEWS' };
  result.news_sha256 = io.sha(output.news);

  const pending = io.json(output.pending);
  // New writers bind exact input bytes; legacy pending retains the publisher's
  // existing historical semantic snapshot check, never a permissive fallback.
  result.pending_ready = isLatestAi(pending) && pending.target_date === date &&
    pending.source_facts_file === files.facts && pending.stock_count === facts.stock_count &&
    exactCodes(pending.analyses, facts.stocks) &&
    ((!pending.source_facts_sha256 && !pending.source_news_sha256) ||
      (pending.source_facts_sha256 === result.facts_sha256 && pending.source_news_sha256 === result.news_sha256));
  if (!result.pending_ready) return { ...result, stage: 'WAITING_AI' };
  result.pending_sha256 = io.sha(output.pending);

  const ai = io.json(output.ai), unified = io.json(output.unified), market = io.json(output.market);
  result.final_ready = isLatestAi(ai) && ai.target_date === date &&
    io.sha(output.ai) === result.pending_sha256 && isLatestPublished(unified) && unified.target_date === date &&
    unified.generation_mode === 'ai_verified' && exactCodes(unified.analyses, facts.stocks) &&
    isLatestMarketSummary(market) && market.target_date === date && market.status === 'final' &&
    market.coverage?.overall === 'complete' && market.source_lineage?.analysis?.sha256 === io.sha(output.unified) &&
    market.source_lineage?.facts?.sha256 === result.facts_sha256 && market.source_lineage?.news?.sha256 === result.news_sha256;
  return { ...result, stage: result.final_ready ? 'COMPLETE' : 'WAITING_PUBLISH' };
}

function plan(kind, options = {}) {
  const root = options.root || ROOT, io = options.io || filesystem(root);
  const calendar = options.calendar || io.json('config/twse_non_trading_days.json'), now = options.now || new Date();
  const dates = closedDates(now, calendar, 7);
  const candidates = dates.map(date => inspectDate(date, { root, io, calendar, now }));
  const selected = candidates.find(x => kind === 'facts'
    ? x.source_ready && !x.s01_pass
    : kind === 'publish' ? x.pending_ready && !x.final_ready
    : x.s01_pass && (!x.news_ready || !x.pending_ready));
  return { date: selected?.date || null, stage: selected?.stage || 'NO_ELIGIBLE_DATE', candidates };
}

function semantic(value) {
  if (Array.isArray(value)) return value.map(semantic);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .filter(k => k !== 'generated_at').map(k => [k, semantic(value[k])]));
  return value;
}
function sameFacts(a,b) { return JSON.stringify(semantic(a)) === JSON.stringify(semantic(b)); }

function refreshFacts(date, root=ROOT) {
  const io=filesystem(root), before=inspectDate(date,{root,io});
  if (!before.source_ready) throw Error('Facts inputs not ready: '+JSON.stringify(before));
  const file=path.join(root,BASE,'analysis-facts',date+'.json');
  const old=io.exists(`${BASE}/analysis-facts/${date}.json`) ? fs.readFileSync(file) : null;
  // An accepted receipt is byte-bound. Avoid touching it on redundant late-source calls.
  if (before.s01_pass) return before;
  for (const args of [['scripts/build_daily_gainers_ai_facts.js', date], ['scripts/annotate_daily_gainers_facts_completeness.js', `${BASE}/analysis-facts/${date}.json`]]) {
    const r=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit'});
    if(r.status!==0) throw Error('Facts build failed: '+args[0]);
  }
  if (old && sameFacts(JSON.parse(old), JSON.parse(fs.readFileSync(file)))) fs.writeFileSync(file,old);
  const next=inspectDate(date,{root});
  if (!next.facts_complete) throw Error('Facts completeness failed: '+JSON.stringify(next));
  return next;
}

function main(argv=process.argv.slice(2)) {
  const [cmd,date]=argv;
  if (cmd==='plan-facts'||cmd==='plan-publish'||cmd==='plan-ai') return console.log(JSON.stringify(plan(cmd.slice(5))));
  if (!validDate(date)) throw Error('Invalid analysis trading date');
  if (cmd==='refresh-facts') { console.log(JSON.stringify(refreshFacts(date))); return; }
  const state=inspectDate(date);
  if (cmd==='status') console.log(JSON.stringify(state));
  else if (cmd==='assert-s01') { if (!state.s01_pass) throw Error('S01 not valid: '+JSON.stringify(state)); }
  else if (cmd==='assert-pending') { if (!state.pending_ready) throw Error('Pending not ready: '+JSON.stringify(state)); }
  else throw Error('Unknown pipeline command');
}

if (require.main===module) { try {main();} catch(error){console.error(error.message);process.exitCode=1;} }
module.exports={expectedPaths,dateFiles,filesystem,exactCodes,isClosed,inspectDate,plan,sameFacts};
