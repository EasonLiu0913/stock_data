'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const sha=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const workflows=new Set(['prepare-market-environment.yml','daily-stock-prediction.yml','analyze-daily-gainers-margin-flow-2200.yml','daily-prediction-replay.yml']);
function sourceFingerprint(files,commit,{git=(args)=>execFileSync('git',args,{encoding:'utf8'}).trim()}={}){
  if(!sha.test(commit)||!Array.isArray(files)||!files.length)throw Error('Invalid source manifest');
  const sources=[...new Set(files)].sort().map(file=>{
    if(typeof file!=='string'||!file||file.startsWith('/')||file.split('/').some(x=>x==='..'||x==='.')||/[\r\n\0:]/.test(file))throw Error('Invalid source path');
    const blob=git(['rev-parse','--verify',commit+':'+file]);
    if(!sha.test(blob)||git(['cat-file','-t',blob])!=='blob')throw Error('Source is not a committed blob: '+file);
    return {path:file,blob_sha:blob};
  });
  return {source_commit:commit,sources,source_fingerprint:hash(sources)};
}
function receiptKey(workflow,date,fingerprint){
  if(!workflows.has(workflow)||!/^20\d{6}$/.test(date)||! /^[a-f0-9]{64}$/.test(fingerprint))throw Error('Invalid receipt identity');
  return hash([workflow,date,fingerprint]);
}
function createReceipt(item,evidence,now=new Date()){
  const key=receiptKey(item.workflow,item.date,evidence.source_fingerprint);
  if(!sha.test(evidence.source_commit)||!Array.isArray(evidence.sources)||hash(evidence.sources)!==evidence.source_fingerprint)throw Error('Invalid evidence');
  return {schema_version:1,key,workflow:item.workflow,target_date:item.date,...evidence,status:'RESERVED',attempt:1,requested_at:now.toISOString(),dispatch_run_id:null,validator_result:null};
}
function transition(record,status,{runId,validator,now=new Date()}={}){
  const edges={RESERVED:['QUEUED','UNKNOWN','FAIL'],QUEUED:['RUNNING','PASS','FAIL','UNKNOWN'],RUNNING:['PASS','FAIL','UNKNOWN'],UNKNOWN:['QUEUED','RUNNING','PASS','FAIL'],FAIL:[],PASS:[]};
  if(!edges[record.status]?.includes(status))throw Error('Invalid receipt transition');
  const id=runId??record.dispatch_run_id;
  if(record.dispatch_run_id!=null&&String(id)!==String(record.dispatch_run_id))throw Error('Run ID cannot change');
  if(['QUEUED','RUNNING','PASS'].includes(status)&&!/^\d+$/.test(String(id??'')))throw Error('Confirmed Run ID required');
  if(status==='PASS'&&(validator?.status!=='PASS'||!sha.test(validator?.result_commit||'')))throw Error('Validator PASS and result commit required');
  return {...record,status,dispatch_run_id:id,validator_result:validator??record.validator_result,updated_at:now.toISOString()};
}
function retryReceipt(record,now=new Date()){
  if(record.status!=='FAIL')throw Error('Only confirmed FAIL may retry');
  if(!Number.isInteger(record.attempt)||record.attempt<1||record.attempt>=3)throw Error('Retry limit reached');
  return {...record,status:'RESERVED',attempt:record.attempt+1,requested_at:now.toISOString(),dispatch_run_id:null,validator_result:null,previous_attempts:[...(record.previous_attempts||[]),{attempt:record.attempt,run_id:record.dispatch_run_id,status:record.status,validator_result:record.validator_result}]};
}
function receiptDecision(record){return !record?'NEW':record.status==='FAIL'&&record.attempt<3?'RETRY':'BLOCK';}
// Local atomic persistence primitives. Cross-run Git commit/lease and API reconciliation are separate integration gates.
function saveReceipt(dir,record,{create=false}={}){
  const key=receiptKey(record.workflow,record.target_date,record.source_fingerprint);
  if(key!==record.key)throw Error('Receipt key mismatch');
  fs.mkdirSync(dir,{recursive:true});
  const target=path.join(dir,key+'.json'),tmp=target+'.'+crypto.randomUUID()+'.tmp';
  try{
    fs.writeFileSync(tmp,JSON.stringify(record,null,2)+'\n',{flag:'wx'});
    if(create)fs.linkSync(tmp,target);else fs.renameSync(tmp,target);
  }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
  return target;
}
module.exports={sourceFingerprint,receiptKey,createReceipt,transition,retryReceipt,receiptDecision,saveReceipt};
