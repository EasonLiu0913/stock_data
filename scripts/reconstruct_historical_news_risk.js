#!/usr/bin/env node
'use strict';
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { plan } = require('./plan_historical_prediction_pit');
const { loadAliasMap, scoreNews } = require('./generate_market_risk_snapshot');
const ROOT = path.resolve(__dirname, '..');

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
  // Do not substitute current external data or a zero score for absent historical evidence.
  let external = null, combined = null, externalStatus='UNVERIFIED';
  if (externalSource?.pre_cutoff_blob) {
    // External exchange/session and quote availability verification is a separate gate.
    externalStatus='HISTORICAL_BLOB_AVAILABLE_NOT_VALIDATED';
  }
  return {schema_version:1,forecast_date:inventory.forecast_date,base_trade_date:base,
    decision_cutoff:cutoff,reconstructed_at:new Date().toISOString(),prediction_mode:'historical_reconstruction',
    status:'PARTIAL',prediction_allowed:false,pre_cutoff_anchor:anchor,news_source_blob:newsSource.pre_cutoff_blob,
    news_source_file:newsSource.file,news_source_generated_at:news.generated_at,
    article_count:news.articles.length,eligible_article_count:accepted.length,rejected_article_count:rejected.length,
    rejected_articles:rejected,news:newsRisk,external_market_status:externalStatus,external_market:external,
    market_risk_score:combined,limitations:['News score reconstructed using current scoring implementation and historical alias configuration.',
      'Publication timestamps and Git history are evidence, not independent verification of every article.',
      'Combined risk remains null until external market PIT evidence is validated.']};
}
if(require.main===module){
  try{console.log(JSON.stringify(reconstruct(process.argv[2]),null,2));}
  catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={filterNews,reconstruct};
