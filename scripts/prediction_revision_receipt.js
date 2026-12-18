'use strict';
// Evidence for an immutable committed prediction, not a grant of PIT eligibility.
const {execFileSync}=require('node:child_process');
const {parseDate}=require('./lib/twse_trading_day');
const {expectedUsMarketDate}=require('./generate_market_environment');
const {sha256}=require('./market_environment_lib');
const REQUIRED=['price_sma','institutional','margin','broker','twse_index','market_news'];
const compact=v=>String(v||'').replaceAll('-','');
function buildReceipt({date,version,commit,manifest,environment,readiness,generationStatus}){
 parseDate(date);
 if(!['v1','v2'].includes(version)||!/^[a-f0-9]{40}$/.test(commit||''))throw Error('Invalid version or commit');
 const base=compact(manifest?.base_trade_date);parseDate(base);
 if(base>=date||compact(manifest?.forecast_date_compact||manifest?.forecast_date)!==date)throw Error('Forecast/base date mismatch');
 if(manifest.prediction_mode!=='prospective'||generationStatus!=='success'||!Number.isSafeInteger(manifest.generated_reports)||manifest.generated_reports<1)throw Error('Prediction not a successful prospective artifact');
 const cutoff=Date.parse(date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6,8)+'T09:00:00+08:00');
 const generated=Date.parse(manifest.generated_at),envGenerated=Date.parse(environment?.generated_at),information=Date.parse(environment?.information_cutoff),checked=Date.parse(readiness?.checked_at);
 if(Date.parse(manifest.decision_cutoff)!==cutoff||![generated,envGenerated,information,checked].every(t=>Number.isFinite(t)&&t<cutoff)||envGenerated>generated||information>generated||checked>generated)throw Error('Invalid pre-open evidence timestamps');
 if(environment.historical_reconstruction!==false||environment.forecast_date_compact!==date||environment.base_trade_date_compact!==base)throw Error('Environment identity or PIT mismatch');
 const {snapshot_hash:hash,...payload}=environment;
 if(!hash||sha256(payload)!==hash||manifest.market_environment?.snapshot_hash!==hash)throw Error('Environment hash mismatch');
 if(readiness.ready!==true||readiness.stale_fallback_allowed!==false||readiness.forecast_date!==date||readiness.base_trade_date!==base||!REQUIRED.every(k=>{const s=readiness.sources?.[k];return s?.required===true&&s.status==='fresh'&&s.expected_date===base&&s.actual_date===base;}))throw Error('Input readiness evidence incomplete');
 const fresh=environment.data_freshness||{},us=fresh.actual_us_market_date;
 if(!['fresh','holiday_adjusted'].includes(fresh.status)||us!==fresh.expected_us_market_date||us!==fresh.source_collection_date||us!==expectedUsMarketDate(base,new Date(envGenerated)))throw Error('US session evidence mismatch');
 const finalUs=expectedUsMarketDate(base,new Date(cutoff-1));
 return {schema_version:1,forecast_date:date,base_trade_date:base,version,prediction_stage:us===finalUs?'final':'preliminary',generated_at:manifest.generated_at,decision_cutoff:manifest.decision_cutoff,us_market_date:us,final_expected_us_market_date:finalUs,environment_hash:hash,source_commit:commit,generated_reports:manifest.generated_reports,manifest_hash:sha256(manifest),readiness_hash:sha256(readiness),pit_evidence_status:'preopen_artifact_checks_passed',prediction_allowed:null,publication_verified:false};
}
function readCommittedReceipt({date,version,commit,git=execFileSync}){
 parseDate(date);
 if(!['v1','v2'].includes(version)||!/^[a-f0-9]{40}$/.test(commit||''))throw Error('Invalid version or commit');
 const prefix=(version==='v1'?'data_predictions/':'data_predictions_v2/')+date+'/';
 const show=p=>git('git',['show',commit+':'+p],{encoding:'utf8',maxBuffer:16*1024*1024});
 return buildReceipt({date,version,commit,manifest:JSON.parse(show(prefix+'manifest.json')),environment:JSON.parse(show('data_market_environment/'+date+'/market_environment.json')),readiness:JSON.parse(show(prefix+'prediction-data-readiness.json')),generationStatus:show(prefix+'generation-status.txt').trim()});
}
// Separate receipt contract. The trusted verifier must independently validate
// authorization and the exact committed artifact bytes. No default verifier.
function buildDelayedReceipt({date,version,commit,manifest,environment,readiness,generationStatus,authorization,verifyAuthorization}){
 parseDate(date);
 if(!['v1','v2'].includes(version)||!/^[a-f0-9]{40}$/.test(commit||''))throw Error('Invalid version or commit');
 const base=compact(manifest?.base_trade_date);parseDate(base);
 if(base>=date||compact(manifest?.forecast_date_compact||manifest?.forecast_date)!==date)throw Error('Forecast/base date mismatch');
 const cutoff=Date.parse(date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6,8)+'T09:00:00+08:00');
 const generated=Date.parse(manifest.generated_at),envGenerated=Date.parse(environment?.generated_at),information=Date.parse(environment?.information_cutoff),checked=Date.parse(readiness?.checked_at);
 if(generationStatus!=='success'||!Number.isSafeInteger(manifest.generated_reports)||manifest.generated_reports<1||manifest.publication_status!=='DELAYED_PREOPEN'||!['delayed_reconstruction','historical_reconstruction'].includes(manifest.prediction_mode)||manifest.research_only!==false||manifest.pit_verified!==true||manifest.eligible_for_model_performance!==true||manifest.eligible_for_preopen_performance!==false)throw Error('Not a successful authorized delayed artifact');
 if(Date.parse(manifest.decision_cutoff)!==cutoff||!Number.isFinite(generated)||generated<cutoff||![envGenerated,information].every(t=>Number.isFinite(t)&&t<cutoff)||!Number.isFinite(checked)||checked>generated)throw Error('Invalid delayed evidence timestamps');
 if(environment.historical_reconstruction!==false||environment.forecast_date_compact!==date||environment.base_trade_date_compact!==base)throw Error('Environment identity or PIT mismatch');
 const {snapshot_hash:hash,...payload}=environment;
 if(!hash||sha256(payload)!==hash||manifest.market_environment?.snapshot_hash!==hash)throw Error('Environment hash mismatch');
 if(readiness.ready!==true||readiness.stale_fallback_allowed!==false||readiness.forecast_date!==date||readiness.base_trade_date!==base||!REQUIRED.every(k=>{const s=readiness.sources?.[k];return s?.required===true&&s.status==='fresh'&&s.expected_date===base&&s.actual_date===base&&/^[a-f0-9]{64}$/.test(s.sha256||'');}))throw Error('Input readiness evidence incomplete');
 const fresh=environment.data_freshness||{},us=fresh.actual_us_market_date,finalUs=expectedUsMarketDate(base,new Date(cutoff-1));
 if(!['fresh','holiday_adjusted'].includes(fresh.status)||us!==fresh.expected_us_market_date||us!==fresh.source_collection_date||us!==finalUs)throw Error('Final US session evidence mismatch');
 const closure=manifest.input_closure_sha256;
 const binding={forecast_date:date,base_trade_date:base,version,source_commit:commit,manifest_hash:sha256(manifest),readiness_hash:sha256(readiness),environment_hash:hash,input_closure_sha256:closure};
 if(!/^[a-f0-9]{64}$/.test(closure||'')||!authorization||authorization.full_model_input_closure_verified!==true||authorization.prediction_allowed!==true||authorization.downstream_input_closure_verified!==true||!Object.entries(binding).every(([k,v])=>authorization[k]===v)||typeof verifyAuthorization!=='function'||verifyAuthorization({authorization,binding})!==true)throw Error('Independent delayed publication authorization required');
 return {schema_version:2,...binding,prediction_stage:'final',generated_at:manifest.generated_at,decision_cutoff:manifest.decision_cutoff,us_market_date:us,final_expected_us_market_date:finalUs,generated_reports:manifest.generated_reports,publication_status:'DELAYED_PREOPEN',eligible_for_model_performance:true,eligible_for_preopen_performance:false,pit_evidence_status:'authorized_delayed_artifact_checks_passed',prediction_allowed:true,publication_verified:true};
}
// Read-only adapter for a committed delayed artifact. The caller must supply
// an independently provisioned trust key, not a key embedded in the artifact.
function readCommittedDelayedReceipt({date,version,commit,authorization,publicKey,git=execFileSync,now=Date.now()}){
 parseDate(date);
 if(!['v1','v2'].includes(version)||!/^[a-f0-9]{40}$/.test(commit||''))throw Error('Invalid version or commit');
 if(!publicKey)throw Error('Independent trust key required');
 const {createHash}=require('node:crypto');
 const {verifySignedAuthorization}=require('./verify_delayed_publication_authorization');
 const digest=b=>createHash('sha256').update(b).digest('hex');
 const prefix=(version==='v1'?'data_predictions/':'data_predictions_v2/')+date+'/';
 const show=p=>{const b=git('git',['show',commit+':'+p],{maxBuffer:64*1024*1024});return Buffer.isBuffer(b)?b:Buffer.from(b);};
 const read=p=>JSON.parse(show(p).toString('utf8'));
 const manifest=read(prefix+'manifest.json');
 const readiness=read(prefix+'prediction-data-readiness.json');
 const environment=read('data_market_environment/'+date+'/market_environment.json');
 const status=show(prefix+'generation-status.txt').toString('utf8').trim();
 const paths=git('git',['ls-tree','-r','--name-only',commit,'--',prefix],{encoding:'utf8',maxBuffer:32*1024*1024}).trim().split('\n').filter(Boolean);
 const names=paths.filter(p=>p.startsWith(prefix)&&/^\d{4,6}\.json$/.test(p.slice(prefix.length))).map(p=>p.slice(prefix.length)).sort();
 if(!names.length||new Set(names).size!==names.length||names.length!==manifest.generated_reports)throw Error('Committed report count mismatch');
 const hashes=names.map(name=>{
  const bytes=show(prefix+name),row=JSON.parse(bytes.toString('utf8'));
  if(String(row.stock_code)!==name.slice(0,-5)||compact(row.forecast_date)!==date||compact(row.base_trade_date)!==compact(manifest.base_trade_date)||row.publication_status!=='DELAYED_PREOPEN'||row.research_only!==false||row.pit_verified!==true||row.eligible_for_preopen_performance!==false||row.eligible_for_model_performance!==true)throw Error('Invalid committed delayed report: '+name);
  return [name,digest(bytes)];
 });
 const reportsSha=digest(JSON.stringify(hashes));
 // A single canonical downstream bundle is reserved for independently audited
 // strategy/enrichment outputs. It must exist at the same immutable commit.
 const downstreamPath='data_prediction_analysis/delayed-publication/'+date+'/downstream.json';
 const downstreamBytes=show(downstreamPath);
 const downstream=JSON.parse(downstreamBytes.toString('utf8'));
 if(downstream.forecast_date!==date||downstream.base_trade_date!==compact(manifest.base_trade_date)||downstream.publication_status!=='DELAYED_PREOPEN'||downstream.eligible_for_preopen_performance!==false)throw Error('Invalid downstream publication identity');
 if(readiness.pre_cutoff_anchor!==authorization?.pre_cutoff_anchor)throw Error('Authorization anchor mismatch');
 return buildDelayedReceipt({date,version,commit,manifest,environment,readiness,generationStatus:status,authorization,verifyAuthorization:({authorization,binding})=>verifySignedAuthorization({authorization,binding,publicKey,expectedReportsSha256:reportsSha,expectedDownstreamSha256:digest(downstreamBytes),now})});
}
module.exports={buildReceipt,readCommittedReceipt,buildDelayedReceipt,readCommittedDelayedReceipt};
