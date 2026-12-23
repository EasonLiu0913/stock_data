'use strict';
// Locate a stable artifact commit, not the latest unrelated main commit.
const {execFileSync}=require('node:child_process');
const {persistRevision}=require('./persist_prediction_revision');
const {parseDate}=require('./lib/twse_trading_day');
function record({date,version,runId,git=execFileSync,persist=persistRevision}){
 parseDate(date);
 if(!['v1','v2'].includes(version))throw Error('Invalid prediction version');
 const prefix=(version==='v1'?'data_predictions/':'data_predictions_v2/')+date;
 const paths=[prefix+'/manifest.json',prefix+'/generation-status.txt',prefix+'/prediction-data-readiness.json','data_market_environment/'+date+'/market_environment.json'];
 const commit=git('git',['log','-1','--format=%H','HEAD','--',...paths],{encoding:'utf8'}).trim();
 if(!/^[a-f0-9]{40}$/.test(commit))throw Error('Cannot resolve committed artifact revision');
 // All evidence must match HEAD, even when the last relevant commit is older.
 const rawDiff=git('git',['diff','--no-renames','--name-only',commit,'HEAD','--',prefix,paths[3]],{encoding:'utf8'}).trim();
 const diff=require('./prediction_derived_revision_evidence').withoutVerifiedReplay({date,version,head:'HEAD',changed:rawDiff,git});
 if(diff){
  const receipt='runtime/prediction-revisions/'+date+'/v1/'+commit+'.json';
  const strategyRefresh=version==='v1'&&require('./verify_strategy_refresh').verifyStrategyRefresh({date,commit,head:'HEAD',changed:diff,git});
  const derived=version==='v1'&&!strategyRefresh&&diff.split('\n').every(file=>file.startsWith(prefix+'/'))?require('./persist_prediction_derived_revision').findDerived({date,sourceCommit:commit,head:git('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),git}):null;
  if(!strategyRefresh&&!derived) throw Error('Prediction artifacts changed after evidence commit: '+diff);
  // Reuse only a previously committed receipt. persistRevision checks its contents.
  git('git',['cat-file','-e','HEAD:'+receipt]);
 }
 return persist({date,version,commit,runId,git});
}
if(require.main===module){
 try{
  const [date,version]=process.argv.slice(2);
  const result=record({date,version,runId:process.env.GITHUB_RUN_ID+':'+process.env.GITHUB_RUN_ATTEMPT});
  console.log(JSON.stringify(result));
  require('node:fs').appendFileSync(process.env.GITHUB_OUTPUT,'receipt_file='+result.file+'\n');
 }catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={record};
