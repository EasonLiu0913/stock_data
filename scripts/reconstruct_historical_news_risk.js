#!/usr/bin/env node
'use strict';
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { plan } = require('./plan_historical_prediction_pit');
const { loadAliasMap, scoreNews, externalRisk, combineRisk } = require('./generate_market_risk_snapshot');
const ROOT = path.resolve(__dirname, '..');
const {primaryExternalValidation,usMarketTradingDayAtOrBefore}=require('./market_environment_lib');
function validatePinnedExternal(payload,base,cutoff) {
  const expected=usMarketTradingDayAtOrBefore(base);
  const v=primaryExternalValidation(payload,expected);
  const limit=Date.parse(cutoff), captured=Date.parse(v.captured_at), generated=Date.parse(payload?.generated_at);
  if(!v.final_exact || payload?.snapshot_status?.is_final!==true || payload.snapshot_status.is_market_closed!==true ||
     !Number.isFinite(limit)||!Number.isFinite(captured)||!Number.isFinite(generated)||captured>=limit||generated>=limit)
    throw Error('External FINAL snapshot or cutoff evidence invalid');
  const ids=['nasdaq','sp500','dow','sox','tsm_adr','usd_twd','wti_crude_oil','brent_crude_oil'];
  const rows=payload.indicators;
  if(new Set(rows.map(i=>i.id)).size!==rows.length)throw Error('Duplicate external indicator');
  for(const id of ids){
    const i=rows.find(x=>x.id===id);
    if(!i||i.market_date!==expected||!Number.isFinite(i.close)||i.close<=0||!Number.isFinite(i.change_percent))throw Error('Invalid risk indicator: '+id);
  }
  if(rows.some(i=>!/^20\d{6}$/.test(i.market_date)||i.market_date>expected||(i.rows||[]).some(r=>!/^20\d{6}$/.test(r.date)||r.date>expected)))throw Error('Future or invalid external rows');
  return {expected,captured_at:v.captured_at,indicator_count:rows.length};
}

function readGitJson(ref, file) {
  if (!/^[a-f0-9]{40}$/.test(ref || '')) throw Error('Missing pinned Git reference');
  const r = spawnSync('git', ['show', ref + ':' + file], {cwd: ROOT, encoding:'utf8', maxBuffer:64*1024*1024});
  if (r.status !== 0) throw Error('Cannot read pinned source: '+file);
  return JSON.parse(r.stdout);
}
function filterNews(articles, cutoff) {
  const limit = Date.parse(cutoff);
  if (!Number.isFinite(limit) || !Array.isArray(articles)) throw Error('Invalid news or cutoff');
  const accepted = [], rejected = [];
  for (const article of articles) {
    const raw = article?.published_at;
    const timestamp = typeof raw === 'string' && /(?:Z|GMT|UTC|[+-]\d{2}:?\d{2})$/i.test(raw.trim()) ? Date.parse(raw) : NaN;
    if (!Number.isFinite(timestamp) || timestamp >= limit) {
      rejected.push({id:article?.id ?? null, published_at:raw ?? null, reason:Number.isFinite(timestamp)?'at_or_after_cutoff':'invalid_or_missing_timezone'});
    } else accepted.push(article);
  }
  return {accepted,rejected};
}
function reconstruct(date) {
  const inventory = plan(date);
  const anchor = inventory.pre_cutoff_anchor;
  const cutoff = inventory.decision_cutoff;
  const base = inventory.base_trade_date;
  const newsSource = inventory.sources.find(s=>s.dataset==='news');
  if (!newsSource?.pre_cutoff_blob) throw Error('No pre-cutoff news blob');
  const news = readGitJson(anchor, newsSource.file);
  if (String(news.collection_date)!==base || !Number.isFinite(Date.parse(news.generated_at)) || Date.parse(news.generated_at)>=Date.parse(cutoff)) throw Error('News capture date/time not eligible');
  const stocks = readGitJson(anchor,'data_twse/twse_industry_Stock.json');
  const aliases = readGitJson(anchor,'config/stock_news_aliases.json');
  const {accepted,rejected} = filterNews(news.articles,cutoff);
  if (!accepted.length) throw Error('No eligible historical articles');
  const newsRisk=scoreNews(accepted,loadAliasMap(stocks,aliases));
  const externalSource=inventory.sources.find(s=>s.dataset==='external');
  let external = null, combined = null, externalStatus='UNVERIFIED', externalEvidence=null;
  if (externalSource?.pre_cutoff_blob) {
    const payload=readGitJson(anchor,externalSource.file);
    try{
      externalEvidence=validatePinnedExternal(payload,base,cutoff);
      external=externalRisk(payload.indicators);
      combined=combineRisk(newsRisk,external);
      if(!Number.isFinite(combined))throw Error('Nonfinite combined risk');
      externalStatus='PINNED_FINAL_VALIDATED';
    }catch(e){external=null;combined=null;externalStatus='REJECTED: '+e.message;}
  }
  return {schema_version:1,forecast_date:inventory.forecast_date,base_trade_date:base,
    decision_cutoff:cutoff,reconstructed_at:new Date().toISOString(),prediction_mode:'historical_reconstruction',
    status:combined===null?'PARTIAL':'RISK_RECONSTRUCTED',prediction_allowed:false,pre_cutoff_anchor:anchor,news_source_blob:newsSource.pre_cutoff_blob,
    news_source_file:newsSource.file,news_source_generated_at:news.generated_at,
    article_count:news.articles.length,eligible_article_count:accepted.length,rejected_article_count:rejected.length,
    rejected_articles:rejected,news:newsRisk,external_market_status:externalStatus,external_market:external,
    external_evidence:externalEvidence,external_source_blob:externalSource?.pre_cutoff_blob||null,market_risk_score:combined,limitations:['News score reconstructed using current scoring implementation and historical alias configuration.',
      'Publication timestamps and Git history are evidence, not independent verification of every article.',
      'Pinned payload timestamps and FINAL flags are not independent exchange publication proof; full prediction input closure remains unverified.']};
}
if(require.main===module){
  try{console.log(JSON.stringify(reconstruct(process.argv[2]),null,2));}
  catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={filterNews,reconstruct,validatePinnedExternal};
