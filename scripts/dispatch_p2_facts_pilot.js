'use strict';
const {execFileSync}=require('node:child_process');
const {plan,blockedByRuns}=require('./orchestrate_p2_completion');
const {WORKFLOW}=require('./lib/p2_facts_source_guard');
const {reserveNewCandidate,reserveFailedCandidate,advanceReceipt,readReceipt,remoteHead,inspectCandidate,ROOT}=require('./lib/p2_receipt_ledger');
const git=args=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:120000}).trim();
const gh=args=>{
 try{return execFileSync('gh',args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000,maxBuffer:8*1024*1024}).trim();}
 catch(error){throw Error('GitHub CLI failed: '+(error.code||error.status||'unknown')+'; inspect request status before retry');}
};
function parseDispatchResponse(raw){
 const response=JSON.parse(raw);
 const id=response.workflow_run_id;
 if(!/^\d+$/.test(String(id??''))||!Number.isSafeInteger(Number(id))||Number(id)<=0)throw Error('No confirmed dispatch Run ID');
 return String(id);
}
function confirmRun(run,id,repository){
 if(String(run?.id)!==String(id)||run.event!=='workflow_dispatch'||run.head_branch!=='main'||run.path!=='.github/workflows/'+WORKFLOW||run.head_repository?.full_name!==repository)throw Error('Dispatch response run identity mismatch');
 return String(id);
}
function dispatchFacts(item,{repository,api=gh,reserve=reserveNewCandidate,advance=advanceReceipt,refresh=()=>{git(['fetch','origin','main']);return remoteHead(process.cwd())},read=readReceipt,now=()=>new Date(),log=console.log}={}){
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository||'')||item?.workflow!==WORKFLOW||item.field!=='date'||!/^20\d{6}$/.test(item.date)||! /^[a-f0-9]{64}$/.test(item.receipt_key||'')||item.sources?.length!==15)throw Error('Invalid Facts pilot candidate');
 const endpoint='repos/'+repository+'/actions/workflows/'+WORKFLOW;
 const inventory=JSON.parse(api(['api','--jq','{total_count,workflow_runs:[.workflow_runs[] | {id,status,created_at}]}',endpoint+'/runs?branch=main&per_page=100']));
 if(!Number.isInteger(inventory.total_count)||inventory.total_count<0||!Array.isArray(inventory.workflow_runs)||inventory.workflow_runs.length!==Math.min(inventory.total_count,100))throw Error('Incomplete run inventory');
 // A full page may hide older active runs. Query each active state separately.
 if(inventory.total_count>100){
   for(const status of ['queued','in_progress','waiting','requested','pending']){
     const active=JSON.parse(api(['api','--jq','{total_count}',endpoint+'/runs?branch=main&status='+status+'&per_page=1']));
     if(!Number.isInteger(active.total_count)||active.total_count<0)throw Error('Invalid active run inventory');
     if(active.total_count>0)return {status:'SKIP_ACTIVE_OR_COOLDOWN'};
   }
 }
 if(blockedByRuns(inventory.workflow_runs,now().getTime()))return {status:'SKIP_ACTIVE_OR_COOLDOWN'};
 const reservation=reserve(item);
 log(JSON.stringify({status:'RESERVED',key:item.receipt_key,commit:reservation.reservation_commit}));
 let id;
 try{
   // Explicit API response only. Never guess the newest run or repeat a timed-out POST.
   id=parseDispatchResponse(api(['api','--method','POST','-H','X-GitHub-Api-Version: 2026-03-10',endpoint+'/dispatches','-f','ref=main','-f','inputs[date]='+item.date,'-f','inputs[receipt_key]='+item.receipt_key]));
   confirmRun(JSON.parse(api(['api','repos/'+repository+'/actions/runs/'+id])),id,repository);
 }catch(error){
   try{const head=refresh();const record=read(item.receipt_key,head);if(record?.status==='RESERVED'&&record.dispatch_run_id==null)advance(item.receipt_key,head,'UNKNOWN');}catch(e){log('UNKNOWN_STATE_WRITE_FAILED '+e.message);}
   throw Error('Dispatch not confirmed; do not repeat POST: '+error.message);
 }
 // Refresh ledger, then bind only the reserved receipt. No new dispatch on conflict.
 for(let attempt=1;attempt<=3;attempt++){
   const head=refresh(),record=read(item.receipt_key,head);
   if(record?.status==='QUEUED'&&String(record.dispatch_run_id)===id)return {status:'QUEUED',run_id:id,receipt_key:item.receipt_key};
   if(record?.status!=='RESERVED'||record.dispatch_run_id!=null)throw Error('Reservation changed before binding; confirmed Run ID '+id);
   try{const q=advance(item.receipt_key,head,'QUEUED',{runId:id});return {status:'QUEUED',run_id:id,receipt_key:item.receipt_key,ledger_commit:q.ledger_commit};}
   catch(error){log('BIND_RECONCILE '+id+' '+attempt+' '+error.message);}
 }
 throw Error('Confirmed Run ID '+id+' not bound; reconcile without redispatch');
}
// Production caller reuses the proven single-POST primitive. Existing receipts
// (including FAIL) are not retried here; reconciliation/retry authorization is separate.
function reconcileFacts(items,{enabled=false,repository,inspect=inspectCandidate,send=dispatchFacts,log=console.log}={}){
 if(!Array.isArray(items))throw Error('Invalid P2 plan');
 const candidates=items.filter(x=>x?.workflow===WORKFLOW).sort((a,b)=>a.date.localeCompare(b.date));
 const decisions=candidates.map(item=>{
   if(item.field!=='date'||!/^20\d{6}$/.test(item.date)||! /^[a-f0-9]{64}$/.test(item.receipt_key||'')||item.sources?.length!==15)throw Error('Invalid Facts reconciliation candidate');
   const evidence=inspect(item);
   if(evidence.receipt_key!==item.receipt_key||!['NEW','BLOCK','RETRY'].includes(evidence.receipt_decision))throw Error('Invalid receipt decision');
   log(JSON.stringify({status:'FACTS_RECEIPT_DECISION',date:item.date,...evidence}));
   return {item,evidence};
 });
 const next=decisions.find(x=>x.evidence.receipt_decision==='NEW');
 if(!enabled)return {status:'PLAN_ONLY',candidate_count:candidates.length,new_count:decisions.filter(x=>x.evidence.receipt_decision==='NEW').length};
 if(!next)return {status:'NO_NEW_FACTS_RECEIPT',candidate_count:candidates.length};
 return send(next.item,{repository,log});
}
// Observe committed receipts independently of candidate eligibility. GitHub success
// alone cannot authorize PASS; only the bound result validator can do so.
function observeReceipt(record,{repository,api=gh}={}){
 if(!record||record.workflow!==WORKFLOW||!['RESERVED','QUEUED','RUNNING','UNKNOWN','PASS','FAIL'].includes(record.status))throw Error('Invalid Facts receipt for observation');
 const base={receipt_key:record.key,date:record.target_date,ledger_status:record.status,run_id:record.dispatch_run_id??null};
 if(['PASS','FAIL'].includes(record.status))return {...base,observation:'TERMINAL'};
 if(record.dispatch_run_id==null)return {...base,observation:'UNBOUND_REVIEW_REQUIRED'};
 const id=String(record.dispatch_run_id);
 if(!/^[1-9]\d*$/.test(id)||! /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository||''))throw Error('Invalid receipt observation identity');
 const run=JSON.parse(api(['api','repos/'+repository+'/actions/runs/'+id]));
 confirmRun(run,id,repository);
 const observed={...base,github_status:run.status,github_conclusion:run.conclusion??null};
 if(['queued','waiting','requested','pending'].includes(run.status))return {...observed,observation:'ACTIVE_QUEUED'};
 if(run.status==='in_progress')return {...observed,observation:'ACTIVE_RUNNING'};
 if(run.status==='completed'){
   if(run.conclusion==='success')return {...observed,observation:'RESULT_VALIDATION_REQUIRED'};
   if(['failure','cancelled','timed_out','action_required','startup_failure','stale','skipped','neutral'].includes(run.conclusion))return {...observed,observation:'TERMINAL_NON_SUCCESS_REVIEW'};
 }
 return {...observed,observation:'UNRECOGNIZED_RUN_STATE'};
}
function observeFactsLedger({repository,head=git(['rev-parse','HEAD']),list=()=>git(['ls-tree','--name-only',head+':'+ROOT]).split('\n').filter(Boolean),read=readReceipt,api=gh,log=console.log}={}){
 const observations=[];
 for(const file of list()){
   if(!/^[a-f0-9]{64}\.json$/.test(file))throw Error('Unexpected receipt ledger entry');
   const record=read(file.slice(0,-5),head);
   if(!record)throw Error('Missing receipt in committed ledger');
   if(record.workflow!==WORKFLOW)continue;
   const observed=observeReceipt(record,{repository,api});
   observations.push(observed);
   log(JSON.stringify({status:'FACTS_RECEIPT_OBSERVATION',...observed}));
 }
 return {status:'RECEIPT_OBSERVATION_COMPLETE',receipt_count:observations.length,observations};
}
// Exact bound run evidence, never infer an ID from the workflow inventory.
function boundRun(record,{repository,api=gh}={}){
 const id=String(record?.dispatch_run_id??'');
 if(record?.workflow!==WORKFLOW||! /^[1-9]\d*$/.test(id)||! /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository||''))throw Error('Bound Facts run required');
 const run=JSON.parse(api(['api','repos/'+repository+'/actions/runs/'+id]));
 confirmRun(run,id,repository);
 return run;
}
function failureEvidence(record,run){
 if(run.status!=='completed'||!['failure','timed_out'].includes(run.conclusion)||!Number.isInteger(run.run_attempt)||run.run_attempt<1||String(run.id)!==String(record.dispatch_run_id))throw Error('Confirmed failed run required');
 return {status:'FAIL',validator:'p2-facts-run-failure-v1',run_id:String(run.id),run_attempt:run.run_attempt,conclusion:run.conclusion};
}
// Explicit maintenance only. A successful run without validator evidence stays unresolved.
function recoverFactsReceipt(key,{repository,retry=false,api=gh,refresh=()=>{git(['fetch','origin','main']);return remoteHead(process.cwd())},read=readReceipt,advance=advanceReceipt,makePlan=plan,reserveRetry=reserveFailedCandidate,send=dispatchFacts,log=console.log}={}){
 if(!/^[a-f0-9]{64}$/.test(key||''))throw Error('Explicit receipt key required');
 const head=refresh(),record=read(key,head);
 if(!record||record.key!==key||record.workflow!==WORKFLOW)throw Error('Facts receipt not found');
 if(record.status==='PASS'||record.dispatch_run_id==null||record.status==='UNKNOWN')return {status:'RECOVERY_BLOCKED',ledger_status:record.status};
 if(retry){
   if(record.status!=='FAIL'||record.attempt>=3)throw Error('Retry requires confirmed FAIL below attempt limit');
   const proof=failureEvidence(record,boundRun(record,{repository,api}));
   if(JSON.stringify(proof)!==JSON.stringify(record.validator_result))throw Error('Failure evidence changed; review required');
   const item=makePlan().find(x=>x.workflow===WORKFLOW&&x.receipt_key===key&&x.source_commit===head);
   if(!item)return {status:'RETRY_NOT_ELIGIBLE'};
   return send(item,{repository,api,log,reserve:x=>{
     const latest=failureEvidence(record,boundRun(record,{repository,api}));
     if(JSON.stringify(latest)!==JSON.stringify(proof))throw Error('Failure evidence changed before retry');
     return reserveRetry(x,{failure:latest});
   }});
 }
 if(record.status==='FAIL')return {status:'ALREADY_FAIL',receipt_key:key};
 if(!['QUEUED','RUNNING'].includes(record.status))return {status:'RECOVERY_BLOCKED',ledger_status:record.status};
 const run=boundRun(record,{repository,api});
 if(run.status==='in_progress'&&record.status==='QUEUED')return advance(key,head,'RUNNING',{runId:record.dispatch_run_id}).record;
 if(run.status==='completed'&&['failure','timed_out'].includes(run.conclusion))return advance(key,head,'FAIL',{runId:record.dispatch_run_id,validator:failureEvidence(record,run)}).record;
 return {status:'NO_SAFE_STATE_CHANGE',github_status:run.status,github_conclusion:run.conclusion??null};
}
function main(){
 if(!['workflow_dispatch','push'].includes(process.env.GITHUB_EVENT_NAME)||process.env.GITHUB_REF!=='refs/heads/main')throw Error('Main pilot only');
 if(process.env.P2_ENABLE_DISPATCH==='true'&&process.env.GITHUB_EVENT_NAME!=='workflow_dispatch')throw Error('Actual dispatch requires manual invocation');
 const date=process.env.P2_TARGET_DATE;
 if(process.env.GITHUB_EVENT_NAME==='push'){
   const items=plan().filter(x=>x.workflow===WORKFLOW);
   console.log(JSON.stringify({status:'PLAN_SMOKE',candidate_count:items.length,dates:items.map(x=>x.date)}));
   return;
 }
 if(!/^20\d{6}$/.test(date||''))throw Error('Explicit target date required');
 const item=plan().find(x=>x.workflow===WORKFLOW&&x.date===date);
 if(!item){console.log(JSON.stringify({status:'NO_ELIGIBLE_CANDIDATE',date}));return;}
 if(process.env.P2_ENABLE_DISPATCH!=='true'){console.log(JSON.stringify({status:'PLAN_ONLY',...item}));return;}
 console.log(JSON.stringify(dispatchFacts(item,{repository:process.env.GITHUB_REPOSITORY})));
}
if(require.main===module)main();
module.exports={parseDispatchResponse,confirmRun,dispatchFacts,reconcileFacts,observeReceipt,observeFactsLedger,recoverFactsReceipt,failureEvidence};
