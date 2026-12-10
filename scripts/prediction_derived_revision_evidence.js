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
 const derivedFiles=new Set(['summary.json','group-summary.json','industry-summary.json','replay-summary.json','replay-dashboard.json']);
 const changed=run(['diff','--name-only',sourceCommit,derivedCommit,'--',prefix]).split('\n').filter(Boolean);
 for(const file of changed){
  const name=file.slice(prefix.length+1);
  if(derivedFiles.has(name))continue;
  if(!/^\d{4,6}\.json$/.test(name))throw Error('Unexpected derived prediction file: '+name);
  const before=JSON.parse(run(['show',sourceCommit+':'+file]));
  const after=JSON.parse(run(['show',derivedCommit+':'+file]));
  assertDerivedReport(before,after,name);
 }
 return {schema_version:1,forecast_date:date,version:'v1',source_commit:sourceCommit,derived_commit:derivedCommit,original_tree:originalTree,derived_tree:derivedTree,source_receipt:receiptPath,classification:'derived_dashboard_revision',prediction_allowed:null,publication_verified:false};
}
module.exports={buildDerivedEvidence,assertDerivedReport};
