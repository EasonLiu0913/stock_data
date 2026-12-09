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
  const paths=[prefix+'/manifest.json',prefix+'/generation-status.txt',prefix+'/prediction-data-readiness.json','data_market_environment/'+date+'/market_environment.json'];
  const commit=invoke(['log','-1','--format=%H',head,'--',...paths]);
  if(!/^[a-f0-9]{40}$/.test(commit))throw Error('Missing artifact commit for '+version);
  if(invoke(['diff','--name-only',commit,head,'--',prefix,paths[3]]))throw Error('Artifact changed since evidence commit for '+version);
  git('git',['merge-base','--is-ancestor',commit,head],{stdio:'ignore'});
  const receiptPath='runtime/prediction-revisions/'+date+'/'+version+'/'+commit+'.json';
  const stored=JSON.parse(invoke(['show',head+':'+receiptPath]));
  const {recorded_by_run,...evidence}=stored;
  if(!/^\d+:\d+$/.test(recorded_by_run||''))throw Error('Invalid receipt run identity for '+version);
  const expected=read({date,version,commit,git});
  if(!isDeepStrictEqual(evidence,expected))throw Error('Receipt evidence mismatch for '+version);
  results.push({version,status:'PRESERVED',commit,receiptPath});
 }
 return {status:'PRESERVATION_VERIFIED',checked_main:head,date,results};
}
if(require.main===module){
 try{console.log(JSON.stringify(verifyPreserved({date:process.argv[2]})));}
 catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={verifyPreserved};
