'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {liveWindow,dispatch,validateItem,blockedByRuns,canDispatchAt}=require('../scripts/orchestrate_p2_completion');
const item={workflow:'daily-stock-prediction.yml',field:'forecast_date',date:'20261207'};
const now=()=>new Date('2026-12-07T08:00:00+08:00');
const opts=(execute,time=now)=>({execute,now:time,log:()=>{}});
test('live cutoff is exclusive and same Taipei day only',()=>{
  assert.equal(liveWindow(new Date('2026-12-07T00:00:00+08:00'),item.date),true);
  assert.equal(liveWindow(new Date('2026-12-07T08:59:59+08:00'),item.date),true);
  assert.equal(liveWindow(new Date('2026-12-07T09:00:00+08:00'),item.date),false);
  assert.equal(liveWindow(new Date('2026-12-06T23:59:59+08:00'),item.date),false);
});
test('plan mode never calls external commands',()=>dispatch([item],true,opts(()=>{throw Error('unexpected network')})));
test('allowlist rejects unknown workflow and wrong field before any dispatch',()=>{
  assert.throws(()=>dispatch([item,{...item,workflow:'youtube.yml'}],false,opts(()=>{throw Error('unexpected network')})),/Invalid dispatch plan/);
  assert.throws(()=>validateItem({...item,field:'force'}),/Invalid dispatch plan/);
});
test('active, recent or malformed inventory blocks',()=>{
  assert.equal(blockedByRuns([{status:'queued',created_at:'2026-12-01'}],now().getTime()),true);
  assert.equal(blockedByRuns([{status:'completed',created_at:'2026-12-07T07:45:00+08:00'}],now().getTime()),true);
  assert.equal(blockedByRuns([{status:'completed',created_at:'bad'}],now().getTime()),true);
  assert.equal(blockedByRuns([{status:'completed',created_at:'2026-12-07T07:00:00+08:00'}],now().getTime()),false);
  assert.throws(()=>blockedByRuns(null),/Missing run inventory/);
});
test('successful dispatch only once per workflow per reconcile',()=>{
  const calls=[];dispatch([item,item],false,opts((cmd,args)=>{calls.push(args);return JSON.stringify({workflow_runs:[]})}));
  assert.equal(calls.length,2);assert.equal(calls[1][0],'workflow');assert.equal(calls[1].at(-1),'forecast_date=20261207');
});
test('API error fails closed',()=>assert.throws(()=>dispatch([item],false,opts(()=>{throw Error('API failed')})),/API failed/));
test('both environment and live forecast stop at cutoff',()=>{
  const after=()=>new Date('2026-12-07T09:00:00+08:00');
  assert.equal(canDispatchAt({...item,workflow:'prepare-market-environment.yml'},after()),false);
  dispatch([item],false,opts(()=>{throw Error('unexpected network')},after));
});
test('cutoff rechecked after inventory request',()=>{
  let n=0,calls=0;dispatch([item],false,opts(()=>{calls++;return JSON.stringify({workflow_runs:[]})},()=>new Date(n++<2?'2026-12-07T08:59:59+08:00':'2026-12-07T09:00:00+08:00')));
  assert.equal(calls,1);
});

test('generic dispatch cannot bypass Facts receipt even after another candidate',()=>{
 const facts={workflow:'analyze-daily-gainers-margin-flow-2200.yml',field:'date',date:'20261204'};
 assert.throws(()=>dispatch([item,facts],false,opts(()=>{throw Error('unexpected network')})),/Facts dispatch requires Receipt reconciler/);
 dispatch([facts],true,opts(()=>{throw Error('unexpected network')}));
});
