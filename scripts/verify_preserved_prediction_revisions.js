'use strict';
// Read-only preservation gate. A receipt is not proof of publication or PIT eligibility.
const {execFileSync}=require('node:child_process');
const {isDeepStrictEqual}=require('node:util');
const {parseDate}=require('./lib/twse_trading_day');
const {readCommittedReceipt}=require('./prediction_revision_receipt');
function verifyPreserved({date,git=execFileSync,read=readCommittedReceipt}){
 parseDate(date);
 const invoke=(args)=>git('git',args,{encoding:'utf8',maxBuffer:16*1024*1024}).trim();
 // The caller must fetch origin/main before invoking this gate.
 const head=invoke(['rev-parse','HEAD']),remote=invoke(['rev-parse','origin/main']);
 if(head!==remote||!/^[a-f0-9]{40}$/.test(head))throw Error('Preservation check requires exact current main');
 const results=[];
 for(const version of ['v1','v2']){
  const prefix=(version==='v1'?'data_predictions/':'data_predictions_v2/')+date;
  const files=invoke(['ls-tree','-r','--name-only',head,'--',prefix]).split('\n').filter(Boolean);
  if(!files.length){results.push({version,status:'NO_ARTIFACT'});continue;}
  // Match the complete committed prediction directory, not the mutable current environment.
  // A previous environment may have been replaced before the next prediction run completed.
  const receiptDir='runtime/prediction-revisions/'+date+'/'+version;
  const candidates=invoke(['ls-tree','-r','--name-only',head,'--',receiptDir]).split('\n').filter(Boolean);
  let match=null;
  for(const receiptPath of candidates){
   const commit=receiptPath.slice(receiptDir.length+1,-5);
   if(receiptPath!==receiptDir+'/'+commit+'.json'||! /^[a-f0-9]{40}$/.test(commit))throw Error('Invalid receipt path for '+version);
   git('git',['merge-base','--is-ancestor',commit,head],{stdio:'ignore'});
   const rawChanged=invoke(['diff','--no-renames','--name-only',commit,head,'--',prefix]);
   const changed=require('./prediction_derived_revision_evidence').withoutVerifiedReplay({date,version,head,changed:rawChanged,git});
   let derived=null;
   const refreshed=changed&&version==='v1'&&require('./verify_strategy_refresh').verifyStrategyRefresh({date,commit,head,changed,git});
   if(changed&&!refreshed){
    if(version!=='v1')continue;
    derived=require('./persist_prediction_derived_revision').findDerived({date,sourceCommit:commit,head,git});
    if(!derived)continue;
   }
   const stored=JSON.parse(invoke(['show',head+':'+receiptPath]));
   const {recorded_by_run,...evidence}=stored;
   if(!/^\d+:\d+$/.test(recorded_by_run||''))throw Error('Invalid receipt run identity for '+version);
   const expected=read({date,version,commit,git});
   if(!isDeepStrictEqual(evidence,expected))throw Error('Receipt evidence mismatch for '+version);
   match={version,status:derived?'PRESERVED_DERIVED':'PRESERVED',commit,receiptPath,...(derived?{derivedCommit:derived.commit,derivedReceiptPath:derived.file}:{})};
   break;
  }
  if(!match)throw Error('No matching preserved prediction artifact for '+version);
  results.push(match);
 }
 return {status:'PRESERVATION_VERIFIED',checked_main:head,date,results};
}
if(require.main===module){
 try{console.log(JSON.stringify(verifyPreserved({date:process.argv[2]})));}
 catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={verifyPreserved};
