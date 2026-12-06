'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {parseDispatchResponse,confirmRun,dispatchFacts,reconcileFacts,observeReceipt,observeFactsLedger,recoverFactsReceipt,failureEvidence}=require('../scripts/dispatch_p2_facts_pilot');
const workflow='analyze-daily-gainers-margin-flow-2200.yml',repository='owner/repo';
const item={workflow,field:'date',date:'20261203',receipt_key:'a'.repeat(64),sources:Array(15).fill({})};
const run={id:123,event:'workflow_dispatch',head_branch:'main',path:'.github/workflows/'+workflow,head_repository:{full_name:repository}};
function fixture(overrides={}){
 let posts=0,reservations=0,advances=[],state={status:'RESERVED',dispatch_run_id:null};
 const opts={repository,api:args=>{if(args.includes('POST')){posts++;return '{"workflow_run_id":123}';}return args.at(-1).includes('/runs/123')?JSON.stringify(run):'{"total_count":0,"workflow_runs":[]}';},reserve:()=>{reservations++;return {reservation_commit:'b'.repeat(40)};},refresh:()=> 'b'.repeat(40),read:()=>state,advance:(key,head,status,o)=>{advances.push(status);state={status,dispatch_run_id:o?.runId??null};return {ledger_commit:'c'.repeat(40)};},log:()=>{},...overrides};
 return {opts,get posts(){return posts},get reservations(){return reservations},advances};
}
test('only explicit positive run ID accepted',()=>{assert.equal(parseDispatchResponse('{"workflow_run_id":123}'),'123');assert.throws(()=>parseDispatchResponse(''));assert.throws(()=>parseDispatchResponse('{}'));});
test('run identity must match dispatch workflow, branch and repository',()=>{assert.equal(confirmRun(run,'123',repository),'123');assert.throws(()=>confirmRun({...run,event:'schedule'},'123',repository));assert.throws(()=>confirmRun({...run,path:'other'},'123',repository));});
test('reserve then POST once then bind verified Run ID',()=>{const f=fixture();assert.equal(dispatchFacts(item,f.opts).run_id,'123');assert.equal(f.posts,1);assert.equal(f.reservations,1);assert.deepEqual(f.advances,['QUEUED']);});
test('active run skips reservation',()=>{const f=fixture({api:()=> '{"total_count":1,"workflow_runs":[{"status":"queued"}]}'});assert.equal(dispatchFacts(item,f.opts).status,'SKIP_ACTIVE_OR_COOLDOWN');assert.equal(f.reservations,0);});
test('ambiguous POST never repeats and records UNKNOWN',()=>{let posts=0;const f=fixture({api:args=>{if(args.includes('POST')){posts++;throw Error('timeout');}return '{"total_count":0,"workflow_runs":[]}';}});assert.throws(()=>dispatchFacts(item,f.opts),/do not repeat POST/);assert.equal(posts,1);assert.deepEqual(f.advances,['UNKNOWN']);});
test('binding conflicts retry state only and never POST again',()=>{let attempts=0;const f=fixture({advance:()=>{if(++attempts<3)throw Error('conflict');return {ledger_commit:'c'.repeat(40)};}});assert.equal(dispatchFacts(item,f.opts).status,'QUEUED');assert.equal(f.posts,1);assert.equal(attempts,3);});
test('reject unapproved workflow before network',()=>{const f=fixture({api:()=>{throw Error('network called');}});assert.throws(()=>dispatchFacts({...item,workflow:'youtube.yml'},f.opts),/Invalid Facts/);});

test('documented 2026 API request uses one POST and no obsolete flag',()=>{let request;const f=fixture({api:args=>{if(args.includes('POST')){request=args;return '{"workflow_run_id":123}';}return args.at(-1).includes('/runs/123')?JSON.stringify(run):'{"total_count":0,"workflow_runs":[]}';}});dispatchFacts(item,f.opts);assert.ok(request.includes('X-GitHub-Api-Version: 2026-03-10'));assert.ok(!request.some(x=>x.includes('return_run_details')));assert.throws(()=>parseDispatchResponse('{"id":123}'));});

test('compact inventory projection preserves safety and rejects incomplete page',()=>{let request;const f=fixture({api:args=>{request=args;return '{"total_count":2,"workflow_runs":[]}';}});assert.throws(()=>dispatchFacts(item,f.opts),/Incomplete run inventory/);assert.ok(request.includes('--jq'));assert.equal(f.reservations,0);});
test('older active runs beyond first hundred block dispatch',()=>{const rows=Array.from({length:100},()=>({status:'completed',created_at:'2026-01-01T00:00:00Z'}));const f=fixture({api:args=>args.at(-1).includes('status=queued')?'{"total_count":1}':JSON.stringify({total_count:279,workflow_runs:rows})});assert.equal(dispatchFacts(item,f.opts).status,'SKIP_ACTIVE_OR_COOLDOWN');assert.equal(f.reservations,0);});

const candidate=(date,key)=>({...item,date,receipt_key:key.repeat(64)});
const decision=(item,d)=>({receipt_key:item.receipt_key,receipt_decision:d});
test('production plan-only inspects but never dispatches',()=>{
 const a=candidate('20261203','a');
 const result=reconcileFacts([a],{inspect:x=>decision(x,'NEW'),send:()=>{throw Error('unexpected dispatch')},log:()=>{}});
 assert.equal(result.status,'PLAN_ONLY');assert.equal(result.new_count,1);
});
test('production reconciler dispatches only oldest new Facts candidate',()=>{
 const a=candidate('20261203','a'),b=candidate('20261204','b');let calls=[];
 const result=reconcileFacts([b,{workflow:'daily-stock-prediction.yml'},a],{enabled:true,inspect:x=>decision(x,'NEW'),send:x=>{calls.push(x);return {status:'QUEUED'}},log:()=>{}});
 assert.equal(result.status,'QUEUED');assert.deepEqual(calls,[a]);
});
test('existing receipt including FAIL never automatically redispatches',()=>{
 const a=candidate('20261203','a');
 for(const state of ['PASS','RESERVED','QUEUED','RUNNING','UNKNOWN','FAIL']){
  const result=reconcileFacts([a],{enabled:true,inspect:x=>({...decision(x,state==='FAIL'?'RETRY':'BLOCK'),receipt_status:state}),send:()=>{throw Error('unexpected dispatch')},log:()=>{}});
  assert.equal(result.status,'NO_NEW_FACTS_RECEIPT');
 }
});
test('invalid receipt decision or evidence failure prevents all dispatch',()=>{
 const a=candidate('20261203','a'),b=candidate('20261204','b');
 const send=()=>{throw Error('unexpected dispatch')};
 assert.throws(()=>reconcileFacts([a,b],{enabled:true,inspect:x=>x===a?decision(x,'NEW'):decision(x,'INVALID'),send,log:()=>{}}),/Invalid receipt decision/);
 assert.throws(()=>reconcileFacts([a],{enabled:true,inspect:()=>{throw Error('ledger unavailable')},send,log:()=>{}}),/ledger unavailable/);
});

const receipt=(status,id=123)=>({key:'a'.repeat(64),workflow,target_date:'20261203',status,dispatch_run_id:id});
test('terminal and unbound receipts never query API or infer run identity',()=>{
 const api=()=>{throw Error('unexpected API')};
 for(const state of ['PASS','FAIL'])assert.equal(observeReceipt(receipt(state),{api}).observation,'TERMINAL');
 for(const state of ['RESERVED','UNKNOWN'])assert.equal(observeReceipt(receipt(state,null),{api}).observation,'UNBOUND_REVIEW_REQUIRED');
});
test('bound receipt tracks queue and running using exact run identity',()=>{
 for(const [status,expected] of [['queued','ACTIVE_QUEUED'],['in_progress','ACTIVE_RUNNING']]){
  const api=args=>{assert.deepEqual(args,['api','repos/'+repository+'/actions/runs/123']);return JSON.stringify({...run,status})};
  assert.equal(observeReceipt(receipt('QUEUED'),{repository,api}).observation,expected);
 }
});
test('successful GitHub run cannot substitute for validator PASS',()=>{
 const api=()=>JSON.stringify({...run,status:'completed',conclusion:'success'});
 assert.equal(observeReceipt(receipt('RUNNING'),{repository,api}).observation,'RESULT_VALIDATION_REQUIRED');
});
test('failed or cancelled bound run is review only, no retry or state write',()=>{
 for(const conclusion of ['failure','cancelled','timed_out']){
  const api=()=>JSON.stringify({...run,status:'completed',conclusion});
  assert.equal(observeReceipt(receipt('QUEUED'),{repository,api}).observation,'TERMINAL_NON_SUCCESS_REVIEW');
 }
});
test('mismatched run or API error fails closed',()=>{
 assert.throws(()=>observeReceipt(receipt('QUEUED'),{repository,api:()=>JSON.stringify({...run,id:999})}),/identity mismatch/);
 assert.throws(()=>observeReceipt(receipt('UNKNOWN'),{repository,api:()=>{throw Error('API unavailable')}}),/API unavailable/);
});
test('ledger observation includes receipts absent from current candidate plan',()=>{
 const key='a'.repeat(64),head='b'.repeat(40),logs=[];
 const result=observeFactsLedger({head,list:()=>[key+'.json'],read:(k,h)=>{assert.equal(k,key);assert.equal(h,head);return receipt('PASS')},log:s=>logs.push(JSON.parse(s))});
 assert.equal(result.receipt_count,1);assert.equal(logs[0].ledger_status,'PASS');
 assert.throws(()=>observeFactsLedger({head,list:()=>['invalid.json']}),/Unexpected receipt/);
});

const recoveryKey='a'.repeat(64), recoveryHead='b'.repeat(40);
const failedRun={...run,status:'completed',conclusion:'failure',run_attempt:1};
const recoveryOpts=(r,extra={})=>({repository,refresh:()=>recoveryHead,read:()=>r,api:()=>JSON.stringify(failedRun),advance:()=>{throw Error('unexpected write')},send:()=>{throw Error('unexpected POST')},...extra});
test('explicit recovery records only exact bound failure with evidence',()=>{
 const r=receipt('QUEUED');const opts=recoveryOpts(r,{advance:(key,head,status,o)=>{assert.equal(key,recoveryKey);assert.equal(head,recoveryHead);assert.equal(status,'FAIL');assert.equal(o.validator.run_id,'123');return {record:{status}}}});
 assert.equal(recoverFactsReceipt(recoveryKey,opts).status,'FAIL');
});
test('explicit recovery records running but never fabricates PASS',()=>{
 const r=receipt('QUEUED');
 assert.equal(recoverFactsReceipt(recoveryKey,recoveryOpts(r,{api:()=>JSON.stringify({...run,status:'in_progress'}),advance:(k,h,s)=>({record:{status:s}})})).status,'RUNNING');
 assert.equal(recoverFactsReceipt(recoveryKey,recoveryOpts(r,{api:()=>JSON.stringify({...run,status:'completed',conclusion:'success'})})).status,'NO_SAFE_STATE_CHANGE');
});
test('unknown and PASS stay blocked even with explicit retry',()=>{
 for(const state of ['UNKNOWN','PASS'])assert.equal(recoverFactsReceipt(recoveryKey,recoveryOpts(receipt(state),{retry:true})).status,'RECOVERY_BLOCKED');
});
test('retry requires unchanged confirmed failure and current candidate',()=>{
 const r={...receipt('FAIL'),attempt:1};r.validator_result=failureEvidence(r,failedRun);
 const item={workflow,receipt_key:recoveryKey,source_commit:recoveryHead};
 assert.equal(recoverFactsReceipt(recoveryKey,recoveryOpts(r,{retry:true,makePlan:()=>[]})).status,'RETRY_NOT_ELIGIBLE');
 assert.throws(()=>recoverFactsReceipt(recoveryKey,recoveryOpts(r,{retry:true,api:()=>JSON.stringify({...failedRun,run_attempt:2})})),/Failure evidence changed/);
 assert.throws(()=>recoverFactsReceipt(recoveryKey,recoveryOpts({...r,attempt:3},{retry:true})),/attempt limit/);
 const res=recoverFactsReceipt(recoveryKey,recoveryOpts(r,{retry:true,makePlan:()=>[item],reserveRetry:(x,o)=>{assert.equal(x,item);assert.deepEqual(o.failure,r.validator_result);return {ok:true}},send:(x,o)=>o.reserve(x)}));
 assert.equal(res.ok,true);
});
test('cancelled and unknown run conclusions are not retryable failure evidence',()=>{
 for(const conclusion of ['cancelled','neutral',null])assert.throws(()=>failureEvidence(receipt('QUEUED'),{...failedRun,conclusion}),/Confirmed failed run/);
});
