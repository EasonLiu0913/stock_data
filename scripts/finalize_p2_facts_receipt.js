'use strict';
const {execFileSync}=require('node:child_process');
const {readReceipt,advanceReceipt,remoteHead}=require('./lib/p2_receipt_ledger');
const {sourceFingerprint}=require('./lib/p2_dispatch_receipt');
const {factsPaths,WORKFLOW}=require('./lib/p2_facts_source_guard');
const {REQUIRED_SOURCES}=require('./annotate_daily_gainers_facts_completeness');
const git=(args,cwd)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:120000}).trim();
function validateResult(record,result,{cwd=process.cwd(),run=git}={}){
 if(!/^[a-f0-9]{40}$/.test(result)||!record||record.workflow!==WORKFLOW||!['QUEUED','RUNNING','PASS'].includes(record.status))throw Error('Invalid result identity');
 const date=record.target_date, file='data_daily_gain_over_5/analysis-facts/'+date+'.json';
 const json=f=>JSON.parse(run(['show',result+':'+f],cwd));
 const list=json('data_daily_gain_over_5/'+date+'.json'),facts=json(file),contract=json('config/daily-gainers-ai-contract.json');
 const evidence=sourceFingerprint(factsPaths(date,list),result,{git:args=>run(args,cwd)});
 if(evidence.source_fingerprint!==record.source_fingerprint||JSON.stringify(evidence.sources)!==JSON.stringify(record.sources))throw Error('Result source mismatch');
 if(facts.target_date!==date||facts.previous_date!==list.previous_date||facts.schema_version!==contract.facts.schema_version||facts.methodology_version!==contract.facts.methodology_version||facts.contract_version!==contract.contract_version||facts.stock_count!==list.stocks.length||!Array.isArray(facts.stocks)||facts.stocks.length!==list.stocks.length)throw Error('Facts schema/date/count mismatch');
 const expected=list.stocks.map(x=>String(x.code)).sort(),actual=facts.stocks.map(x=>String(x.code)).sort();
 if(new Set(expected).size!==expected.length||JSON.stringify(expected)!==JSON.stringify(actual))throw Error('Facts stock coverage mismatch');
 if(REQUIRED_SOURCES.some(k=>facts.source_status?.[k]!=='available')||facts.source_completeness?.status!=='complete'||facts.source_completeness?.complete_source_count!==6||facts.source_completeness?.missing_sources?.length!==0)throw Error('Facts source completeness mismatch');
 if(facts.stock_count&&(facts.stocks.every(x=>x?.flow?.broker?.status!=='available')||facts.stocks.every(x=>x?.flow?.margin?.margin_now==null)))throw Error('Facts broker/margin entirely missing');
 return {status:'PASS',validator:'p2-facts-result-v1',result_commit:result,result_blob:run(['rev-parse',result+':'+file],cwd),stock_count:facts.stock_count,source_fingerprint:evidence.source_fingerprint};
}
function finalize(key,date,result,{cwd=process.cwd(),runId=process.env.GITHUB_RUN_ID}={}){
 if(!/^\d+$/.test(String(runId||'')))throw Error('Run ID required');
 for(let attempt=1;attempt<=3;attempt++){
  git(['fetch','origin','main'],cwd);
  const head=remoteHead(cwd),record=readReceipt(key,head,{cwd});
  if(!record||record.target_date!==date||String(record.dispatch_run_id)!==String(runId))throw Error('Result not bound to this run');
  git(['merge-base','--is-ancestor',result,head],cwd);
  const validator=validateResult(record,result,{cwd});
  if(record.status==='PASS'){
   if(record.validator_result?.result_commit!==result)throw Error('Existing PASS points to different result');
   return record;
  }
  try{return advanceReceipt(key,head,'PASS',{cwd,runId,validator}).record;}
  catch(error){if(attempt===3)throw error;console.error('Finalization CAS conflict; reconcile without redispatch');}
 }
}
if(require.main===module){const [key,date,result]=process.argv.slice(2);console.log(JSON.stringify(finalize(key,date,result)));}
module.exports={validateResult,finalize};
