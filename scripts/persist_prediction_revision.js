'use strict';
// Append-only, commit-addressed prediction revision receipts. Never overwrite evidence.
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {parseDate}=require('./lib/twse_trading_day');
const {readCommittedReceipt}=require('./prediction_revision_receipt');
const ROOT=path.resolve(__dirname,'..');
function persistRevision({date,version,commit,runId,root=ROOT,git=execFileSync,read=readCommittedReceipt}){
 parseDate(date);
 if(!['v1','v2'].includes(version)||!/^[a-f0-9]{40}$/.test(commit||'')||!/^\d+:\d+$/.test(runId||''))throw Error('Invalid revision identity');
 // Only record a source commit already reachable from the fetched remote main.
 git('git',['merge-base','--is-ancestor',commit,'origin/main'],{cwd:root,stdio:'ignore'});
 const receipt=read({date,version,commit,git:(cmd,args,options)=>git(cmd,args,{...options,cwd:root})});
 if(receipt.forecast_date!==date||receipt.version!==version||receipt.source_commit!==commit)throw Error('Receipt identity mismatch');
 const relative=path.posix.join('runtime','prediction-revisions',date,version,commit+'.json');
 const file=path.join(root,relative);
 const payload={...receipt,recorded_by_run:runId};
 const encoded=JSON.stringify(payload,null,2)+'\n';
 fs.mkdirSync(path.dirname(file),{recursive:true});
 try{
  fs.writeFileSync(file,encoded,{flag:'wx'});
  return {status:'CREATED',file:relative,receipt:payload};
 }catch(error){
  if(error.code!=='EEXIST')throw error;
  const existing=JSON.parse(fs.readFileSync(file,'utf8'));
  // A rerun may record the same source commit. Preserve the original run identity.
  const {recorded_by_run,...evidence}=existing;
  if(!/^\d+:\d+$/.test(recorded_by_run||'')||JSON.stringify(evidence)!==JSON.stringify(receipt))throw Error('Existing revision receipt conflicts; refusing overwrite');
  return {status:'ALREADY_RECORDED',file:relative,receipt:existing};
 }
}
function main(){
 const [date,version,commit]=process.argv.slice(2);
 const runId=process.env.GITHUB_RUN_ID+':'+process.env.GITHUB_RUN_ATTEMPT;
 const result=persistRevision({date,version,commit,runId});
 console.log(JSON.stringify(result));
 if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'receipt_file='+result.file+'\n');
}
if(require.main===module){try{main();}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={persistRevision};
