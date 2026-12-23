'use strict';
// A derived tree is evidence of preservation, never evidence of a new prospective prediction.
const {execFileSync}=require('node:child_process');
const {isDeepStrictEqual}=require('node:util');
const {parseDate}=require('./lib/twse_trading_day');
const {readCommittedReceipt}=require('./prediction_revision_receipt');
function assertDerivedReport(before,after,name){
 const code=name.slice(0,-5);
 for(const value of [before,after]){
  if(!value||typeof value!=='object'||Array.isArray(value)||String(value.stock_code)!==code)throw Error('Invalid derived report identity: '+name);
 }
 const {fundamental_signal:oldSignal,...original}=before;
 const {fundamental_signal:newSignal,...derived}=after;
 if(!isDeepStrictEqual(original,derived))throw Error('Derived revision changed protected report content: '+name);
 if(newSignal!==undefined&&newSignal!==null&&(typeof newSignal!=='object'||Array.isArray(newSignal)))throw Error('Invalid derived signal: '+name);
 return true;
}
// Replay outputs are post-close research, not original prediction artifacts.
// Only the six exact producer filenames are excluded, and only with matching date metadata.
const REPLAY_FILES={
 v1:new Set(['replay.json','replay-summary.json','replay-mistakes.json','replay-dashboard.json']),
 v2:new Set(['replay-v2.json','replay-summary-v2.json'])
};
function withoutVerifiedReplay({date,version,head,changed,git=execFileSync}){
 parseDate(date);
 if(!REPLAY_FILES[version])throw Error('Invalid replay version');
 const prefix=(version==='v1'?'data_predictions/':'data_predictions_v2/')+date+'/';
 return String(changed||'').split('\n').filter(Boolean).filter(file=>{
  if(!file.startsWith(prefix)||!REPLAY_FILES[version].has(file.slice(prefix.length)))return true;
  const name=file.slice(prefix.length),p=JSON.parse(git('git',['show',head+':'+file],{encoding:'utf8',maxBuffer:64*1024*1024}));
  const compact=x=>typeof x==='string'?x.replaceAll('-',''):'';
  if(compact(p.prediction_date)!==date||compact(p.actual_trade_date)!==date||typeof p[version==='v1'?'replay_schema_version':'replay_version']!=='string')throw Error('Invalid replay artifact identity: '+name);
  return false;
 }).join('\n');
}
function assertTagSnapshot(snapshot,manifest,date){
 const compact=x=>typeof x==='string'?x.replaceAll('-',''):'';
 const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 if(!object(snapshot)||snapshot.schema_version!==1||compact(snapshot.forecast_date)!==date||compact(manifest.forecast_date||manifest.forecast_date_compact)!==date||snapshot.base_trade_date!==manifest.base_trade_date)throw Error('Invalid derived tag snapshot identity');
 const base=compact(snapshot.base_trade_date),asOf=compact(snapshot.data_as_of);
 parseDate(base);parseDate(asOf);
 if(!['live_snapshot','historical_recalculation'].includes(snapshot.evaluation_mode)||(snapshot.evaluation_mode==='live_snapshot'&&asOf!==base))throw Error('Invalid derived tag snapshot cutoff');
 if(!object(snapshot.registry)||!object(snapshot.tag_classifications)||!object(snapshot.strategy_classifications))throw Error('Invalid derived tag snapshot schema');
}
function buildDerivedEvidence({date,sourceCommit,derivedCommit,git=execFileSync,read=readCommittedReceipt}){
 parseDate(date);
 for(const sha of [sourceCommit,derivedCommit])if(!/^[a-f0-9]{40}$/.test(sha||''))throw Error('Invalid derivation commit');
 const run=args=>git('git',args,{encoding:'utf8',maxBuffer:16*1024*1024}).trim();
 git('git',['merge-base','--is-ancestor',sourceCommit,derivedCommit],{stdio:'ignore'});
 git('git',['merge-base','--is-ancestor',derivedCommit,'origin/main'],{stdio:'ignore'});
 const prefix='data_predictions/'+date;
 const receiptPath='runtime/prediction-revisions/'+date+'/v1/'+sourceCommit+'.json';
 const stored=JSON.parse(run(['show',derivedCommit+':'+receiptPath]));
 const {recorded_by_run,...receipt}=stored;
 if(!/^\d+:\d+$/.test(recorded_by_run||'')||!isDeepStrictEqual(receipt,read({date,version:'v1',commit:sourceCommit,git})))throw Error('Original prediction receipt mismatch');
 const originalTree=run(['rev-parse',sourceCommit+':'+prefix]);
 const derivedTree=run(['rev-parse',derivedCommit+':'+prefix]);
 if(!/^[a-f0-9]{40}$/.test(originalTree)||! /^[a-f0-9]{40}$/.test(derivedTree))throw Error('Invalid prediction tree');
 // Do not certify modified generation identity or readiness as a dashboard-only revision.
 for(const name of ['manifest.json','generation-status.txt','prediction-data-readiness.json']){
  if(run(['rev-parse',sourceCommit+':'+prefix+'/'+name])!==run(['rev-parse',derivedCommit+':'+prefix+'/'+name]))throw Error('Derived revision changed original evidence: '+name);
 }
 const names=ref=>run(['ls-tree','-r','--name-only',ref,'--',prefix]).split('\n').filter(p=>/^\d{4,6}\.json$/.test(p.slice(prefix.length+1)));
 const old=names(sourceCommit),next=names(derivedCommit);
 if(!isDeepStrictEqual(old,next)||old.length!==receipt.generated_reports)throw Error('Derived revision changed stock universe');
 // Only this explicitly audited individual report field is mutable.
 const derivedFiles=new Set(['summary.json','group-summary.json','industry-summary.json']);
 const changed=withoutVerifiedReplay({date,version:'v1',head:derivedCommit,changed:run(['diff','--name-only',sourceCommit,derivedCommit,'--',prefix]),git}).split('\n').filter(Boolean);
 for(const file of changed){
  const name=file.slice(prefix.length+1);
  if(name==='tag-strategy-snapshot.json'){
   const manifest=JSON.parse(run(['show',sourceCommit+':'+prefix+'/manifest.json']));
   const snapshot=JSON.parse(run(['show',derivedCommit+':'+file]));
   assertTagSnapshot(snapshot,manifest,date);
   continue;
  }
  if(derivedFiles.has(name))continue;
  if(!/^\d{4,6}\.json$/.test(name))throw Error('Unexpected derived prediction file: '+name);
  const before=JSON.parse(run(['show',sourceCommit+':'+file]));
  const after=JSON.parse(run(['show',derivedCommit+':'+file]));
  assertDerivedReport(before,after,name);
 }
 return {schema_version:1,forecast_date:date,version:'v1',source_commit:sourceCommit,derived_commit:derivedCommit,original_tree:originalTree,derived_tree:derivedTree,source_receipt:receiptPath,classification:'derived_dashboard_revision',prediction_allowed:null,publication_verified:false};
}
module.exports={buildDerivedEvidence,assertDerivedReport,withoutVerifiedReplay};
