'use strict';
// Model evaluation only. Outcomes are supplied by the existing replay evaluator.
// Each population is admitted through committed artifact verification.
const {readCommittedReceipt,readCommittedDelayedReceipt}=require('./prediction_revision_receipt');
const {execFileSync}=require('node:child_process');
function evaluateModelPopulation({entries,publicKey,git=execFileSync,now=Date.now()}){
 if(!Array.isArray(entries))throw Error('Entries required');
 const seen=new Set(),groups={LIVE_PREOPEN:{verified:0,hits:0},DELAYED_PREOPEN:{verified:0,hits:0}},dates=[];
 for(const entry of entries){
  const {date,version,commit,authorization,outcomes}=entry;
  const id=date+':'+version;
  if(seen.has(id))throw Error('Duplicate forecast '+id);
  seen.add(id);
  const receipt=authorization
   ?readCommittedDelayedReceipt({date,version,commit,authorization,publicKey,git,now})
   :readCommittedReceipt({date,version,commit,git});
  if(receipt.prediction_stage!=='final')throw Error('Final prediction required');
  const population=authorization?'DELAYED_PREOPEN':'LIVE_PREOPEN';
  if(!Array.isArray(outcomes))throw Error('Outcome rows required');
  const prefix=(version==='v1'?'data_predictions/':'data_predictions_v2/')+date+'/';
  const names=git('git',['ls-tree','-r','--name-only',commit,'--',prefix],{encoding:'utf8',maxBuffer:32*1024*1024}).trim().split('\n');
  const codes=new Set(names.filter(p=>p.startsWith(prefix)&&/^\d{4,6}\.json$/.test(p.slice(prefix.length))).map(p=>p.slice(prefix.length,-5)));
  if(codes.size!==receipt.generated_reports)throw Error('Report count mismatch');
  const used=new Set();let verified=0,hits=0;
  for(const row of outcomes){
   if(!codes.has(row.stock_code)||used.has(row.stock_code)||typeof row.hit!=='boolean')throw Error('Invalid outcome');
   used.add(row.stock_code);verified++;if(row.hit)hits++;
  }
  groups[population].verified+=verified;groups[population].hits+=hits;
  dates.push({date,version,commit,population,verified,hits});
 }
 return {schema_version:1,scope:'model_evaluation_only',groups,dates};
}
module.exports={evaluateModelPopulation};
