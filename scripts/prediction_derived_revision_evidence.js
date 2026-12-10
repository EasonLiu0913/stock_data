'use strict';
// A derived tree is evidence of preservation, never evidence of a new prospective prediction.
const {execFileSync}=require('node:child_process');
const {isDeepStrictEqual}=require('node:util');
const {parseDate}=require('./lib/twse_trading_day');
const {readCommittedReceipt}=require('./prediction_revision_receipt');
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
 return {schema_version:1,forecast_date:date,version:'v1',source_commit:sourceCommit,derived_commit:derivedCommit,original_tree:originalTree,derived_tree:derivedTree,source_receipt:receiptPath,classification:'derived_dashboard_revision',prediction_allowed:null,publication_verified:false};
}
module.exports={buildDerivedEvidence};
