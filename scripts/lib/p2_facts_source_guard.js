'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {sourceFingerprint}=require('./p2_dispatch_receipt');
const {readReceipt}=require('./p2_receipt_ledger');
const WORKFLOW='analyze-daily-gainers-margin-flow-2200.yml';
const RULES=['config/daily-gainers-ai-contract.json','config/daily-gainers-theme-taxonomy.json','scripts/lib/daily_gainers_ai_contract.js','scripts/daily_gainers_ai_contract_cli.js','scripts/build_daily_gainers_ai_facts.js','scripts/annotate_daily_gainers_facts_completeness.js'];
function dateOk(d){return typeof d==='string'&&/^20\d{6}$/.test(d)&&Number.isFinite(Date.parse(d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6,8)))&&new Date(d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6,8)).toISOString().slice(0,10).replaceAll('-','')===d;}
function factsPaths(d,list){
 if(!dateOk(d)||list?.target_date!==d||!Array.isArray(list.stocks)||!dateOk(list.previous_date)||list.previous_date>=d)throw Error('Invalid Facts date/list');
 return ['data_daily_gain_over_5/'+d+'.json','data_fubon/fubon_'+d+'_sma.json','data_fubon/fubon_'+list.previous_date+'_sma.json','data_twse_margin_balance/'+d+'_twse_margin_balance.csv','data_fubon_broker_details/fubon_'+d+'_券商分點進出明細.json','data_twse_mi_index/'+d+'_twse_mi_index.json',...['foreign_investors','investment_trust','dealers'].map(x=>'data_twse_'+x+'/'+d+'_twse_'+x+'.json'),...RULES];
}
function verifyFactsReceipt(key,d,{cwd=process.cwd(),runId=process.env.GITHUB_RUN_ID}={}){
 if(!dateOk(d)||!/^\d+$/.test(String(runId||'')))throw Error('Explicit valid date and run ID required');
 const git=args=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const head=git(['rev-parse','HEAD']);
 const record=readReceipt(key,head,{cwd});
 // Do not accept an unclaimed RESERVED receipt: it is not authorization for this runner.
 if(record&&record.workflow===WORKFLOW&&record.target_date===d&&record.status==='RESERVED'&&record.dispatch_run_id==null){
   const error=Error('Receipt not bound: awaiting confirmed Run ID');error.code='P2_BINDING_PENDING';throw error;
 }
 if(!record||record.workflow!==WORKFLOW||record.target_date!==d||!['QUEUED','RUNNING'].includes(record.status)||String(record.dispatch_run_id)!==String(runId))throw Error('Receipt not bound to this Facts run');
 const list=JSON.parse(git(['show',head+':data_daily_gain_over_5/'+d+'.json']));
 const files=factsPaths(d,list);
 const evidence=sourceFingerprint(files,head,{git});
 if(evidence.source_fingerprint!==record.source_fingerprint||JSON.stringify(evidence.sources)!==JSON.stringify(record.sources))throw Error('Facts source fingerprint mismatch; replan required');
 for(const f of files){
   const full=path.join(cwd,f);
   if(!fs.statSync(full).isFile()||fs.statSync(full).size===0||git(['hash-object','--no-filters','--',f])!==evidence.sources.find(x=>x.path===f).blob_sha)throw Error('Facts working tree differs from committed source: '+f);
 }
 return {receipt_key:key,target_date:d,run_id:String(runId),source_commit:head,source_fingerprint:evidence.source_fingerprint,source_count:files.length};
}
if(require.main===module){const [key,date]=process.argv.slice(2);try{console.log(JSON.stringify(verifyFactsReceipt(key,date)));}catch(error){console.error(error.message);process.exitCode=error.code==='P2_BINDING_PENDING'?75:1;}}
module.exports={factsPaths,verifyFactsReceipt,WORKFLOW};
