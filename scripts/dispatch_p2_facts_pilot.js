'use strict';
const {execFileSync}=require('node:child_process');
const {plan,blockedByRuns}=require('./orchestrate_p2_completion');
const {WORKFLOW}=require('./lib/p2_facts_source_guard');
const {reserveNewCandidate,advanceReceipt,readReceipt,remoteHead}=require('./lib/p2_receipt_ledger');
const git=args=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:120000}).trim();
const gh=args=>execFileSync('gh',args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000}).trim();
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
 const inventory=JSON.parse(api(['api',endpoint+'/runs?branch=main&per_page=100']));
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
module.exports={parseDispatchResponse,confirmRun,dispatchFacts};
