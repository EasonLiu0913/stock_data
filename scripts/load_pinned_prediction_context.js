'use strict';
// Read only an immutable Git snapshot. No network requests, no writes.
// This is context-level evidence, not full-model PIT authorization.
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const path=require('node:path');
const ROOT=path.resolve(__dirname,'..');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function cutoffFor(date){
 if(!/^20\d{6}$/.test(date))throw Error('Invalid forecast date');
 const iso=date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6);
 const cutoff=Date.parse(iso+'T09:00:00+08:00');
 if(!Number.isFinite(cutoff)||new Date(cutoff-3600000).toISOString().slice(0,10)!==iso)throw Error('Invalid forecast date');
 return cutoff;
}
function validateContext({forecastDate,baseDate,latest,manifest,night,external}){
 const cutoff=cutoffFor(forecastDate);
 cutoffFor(baseDate);
 if(baseDate>=forecastDate)throw Error('Invalid base date');
 const before=(value,label)=>{
  if(typeof value!=='string'||!/(Z|[+-]\d{2}:\d{2})$/.test(value))throw Error('Missing timestamp: '+label);
  const t=Date.parse(value);
  if(!Number.isFinite(t)||t>=cutoff)throw Error('Post-cutoff or invalid timestamp: '+label);
  return t;
 };
 const id=latest?.snapshot_id;
 if(!new RegExp('^'+forecastDate+'T[0-9]{6}\\+0800$').test(id||''))throw Error('Invalid snapshot id');
 const prefix='data_prediction_context/'+forecastDate+'/snapshots/'+id+'/';
 for(const p of [latest,manifest]){
  if(p?.forecast_date!==forecastDate||p?.base_trade_date!==baseDate||p?.snapshot_id!==id)throw Error('Context identity mismatch');
 }
 if(latest.manifest_file!==prefix+'manifest.json'||latest.night_futures_file!==prefix+'night-futures.json'||latest.external_market_file!==prefix+'external-market.json')throw Error('Unexpected context path');
 if(manifest.immutable!==true||manifest.snapshot_type!=='prediction_time_market_context')throw Error('Invalid context manifest');
 const {snapshot_hash,...body}=manifest;
 if(hash(body)!==snapshot_hash||latest.snapshot_hash!==snapshot_hash)throw Error('Context manifest hash mismatch');
 const captured=before(manifest.captured_at,'manifest capture');
 if(captured!==before(latest.captured_at,'latest capture')||captured<cutoff-9*3600000)throw Error('Context capture mismatch');
 if(night?.target_date!==forecastDate||night?.trading_date!==forecastDate)throw Error('Night session date mismatch');
 if(external?.expected_market_date!==baseDate)throw Error('External base date mismatch');
 for(const [label,p] of [['night',night],['external',external]]){
  for(const key of ['generated_at','observed_at'])if(before(p?.[key],label+' '+key)!==captured)throw Error('Capture timestamp mismatch');
 }
 if(night.available===true)before(night.quote_timestamp,'night quote');
 for(const item of external.indicators||[]){
  if(item.quote_timestamp)before(item.quote_timestamp,'external quote');
  else if(item.last_price!=null||item.close!=null)throw Error('External quote lacks timestamp');
  if(item.observed_at&&before(item.observed_at,'external observed')!==captured)throw Error('External observation mismatch');
 }
 if(manifest.night_futures?.source_file!==latest.night_futures_file||manifest.external_market?.source_file!==latest.external_market_file)throw Error('Manifest file references mismatch');
 return {snapshot_id:id,snapshot_hash,context_payload_sha256:hash({manifest,night,external}),captured_at:manifest.captured_at};
}
function loadPinnedContext({forecastDate,baseDate,anchor,root=ROOT}){
 if(!/^[a-f0-9]{40}$/.test(anchor||''))throw Error('Explicit immutable Git commit required');
 cutoffFor(forecastDate);
 const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:64*1024*1024}).trim();
 if(git(['rev-parse',anchor+'^{commit}'])!==anchor)throw Error('Invalid anchor commit');
 const read=file=>JSON.parse(git(['show',anchor+':'+file]));
 const latest=read('data_prediction_context/'+forecastDate+'/latest.json');
 const id=latest?.snapshot_id;
 if(!new RegExp('^'+forecastDate+'T[0-9]{6}\\+0800$').test(id||''))throw Error('Invalid snapshot id');
 const prefix='data_prediction_context/'+forecastDate+'/snapshots/'+id+'/';
 const manifest=read(prefix+'manifest.json'),night=read(prefix+'night-futures.json'),external=read(prefix+'external-market.json');
 const evidence=validateContext({forecastDate,baseDate,latest,manifest,night,external});
 return {anchor,forecast_date:forecastDate,base_trade_date:baseDate,...evidence,latest,manifest,night,external};
}
module.exports={validateContext,loadPinnedContext};
