'use strict';
// Evidence from an observed immutable checkout, not permission to publish.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const sha=b=>createHash('sha256').update(b).digest('hex');
function build({root,audit,observation,normalization}){
 const date=audit.forecast_date,base=audit.base_trade_date,anchor=audit.pre_cutoff_anchor;
 if(!/^20\d{6}$/.test(date)||!/^20\d{6}$/.test(base)||base>=date||!/^[a-f0-9]{40}$/.test(anchor))throw Error('Invalid replay identity');
 const cutoff=Date.parse(date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6)+'T09:00:00+08:00');
 const observed=Date.parse(observation.observed_at);
 if(Date.parse(audit.decision_cutoff)!==cutoff||observation.forecast_date!==date||observation.pre_cutoff_anchor!==anchor||observation.anchor_observed_before_cutoff!==true||!Number.isFinite(observed)||observed>=cutoff||normalization.base_date!==base||normalization.source_commit!==anchor||normalization.source_files_mutated!==false)throw Error('Invalid observation or normalization');
 const git=args=>execFileSync('git',args,{cwd:root,maxBuffer:64*1024*1024});
 if(git(['rev-parse','HEAD']).toString().trim()!==anchor)throw Error('Checkout anchor mismatch');
 function pinned(file){
  const bytes=fs.readFileSync(path.join(root,file));
  const original=git(['show',anchor+':'+file]);
  if(!bytes.length||!bytes.equals(original))throw Error('Pinned file mismatch: '+file);
  return bytes;
 }
 const {sourceDefinitions,inspectSource}=require(path.join(root,'scripts/verify_prediction_data_readiness.js'));
 const sources=Object.fromEntries(sourceDefinitions(base).map(def=>{
  const result=inspectSource(def);
  if(result.status!=='fresh'||result.actual_date!==base)throw Error('Source not fresh: '+def.id);
  return [def.id,{...result,sha256:sha(pinned(def.path))}];
 }));
 for(const key of ['institutional','broker'])if(sources[key].sha256!==normalization.files[key].sha256)throw Error('Normalization source hash mismatch: '+key);
 const environmentFile='data_market_environment/'+date+'/market_environment.json';
 const environmentBytes=pinned(environmentFile);
 const environment=JSON.parse(environmentBytes);
 const {snapshot_hash:hash,...payload}=environment;
 const generated=Date.parse(environment.generated_at),information=Date.parse(environment.information_cutoff);
 const freshness=environment.data_freshness||{};
 const {expectedUsMarketDate}=require(path.join(root,'scripts/generate_market_environment.js'));
 if(hash!==sha(JSON.stringify(payload))||environment.forecast_date_compact!==date||environment.base_trade_date_compact!==base||environment.historical_reconstruction!==false||![generated,information].every(t=>Number.isFinite(t)&&t<=observed&&t<cutoff)||!['fresh','holiday_adjusted'].includes(freshness.status)||freshness.actual_us_market_date!==freshness.expected_us_market_date||freshness.actual_us_market_date!==freshness.source_collection_date||freshness.actual_us_market_date!==expectedUsMarketDate(base,new Date(cutoff-1)))throw Error('Pinned market environment invalid or not final');
 return {schema_version:1,checked_at:new Date().toISOString(),forecast_date:date,base_trade_date:base,decision_cutoff:audit.decision_cutoff,pre_cutoff_anchor:anchor,observation_run_id:observation.observation_run_id,observed_at:observation.observed_at,ready:true,stale_fallback_allowed:false,sources,blocking_sources:[],broker_data_quality:normalization.data_quality,environment:{path:environmentFile,sha256:sha(environmentBytes),snapshot_hash:hash,generated_at:environment.generated_at,information_cutoff:environment.information_cutoff,actual_us_market_date:freshness.actual_us_market_date},scope:'pinned_source_readiness_only',full_model_input_closure_verified:false,prediction_allowed:false};
}
if(require.main===module){try{const root=path.resolve(process.argv[2]),dir=path.resolve(process.argv[3]);const read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));console.log(JSON.stringify(build({root,audit:read('pit-inventory.json'),observation:read('pinned-anchor-observation.json'),normalization:read('pinned-normalization.json')}),null,2));}catch(e){console.error(e.stack);process.exitCode=1;}}
module.exports={build};
