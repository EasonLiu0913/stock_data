'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {record}=require('../scripts/record_committed_prediction_revision');
const date='20261209',commit='a'.repeat(40);
function fixture(version='v1'){
 const calls=[],saved=[];
 const git=(cmd,args,options)=>{calls.push({cmd,args,options});return args[0]==='log'?commit+'\n':'';};
 const persist=args=>{saved.push(args);return {status:'CREATED',file:'runtime/receipt.json'};};
 return {calls,saved,args:{date,version,runId:'123:1',git,persist}};
}
for(const version of ['v1','v2'])test('stable '+version+' artifact commit selected independently of unrelated HEAD commits',()=>{
 const f=fixture(version),result=record(f.args),prefix=(version==='v1'?'data_predictions/':'data_predictions_v2/')+date;
 assert.equal(result.status,'CREATED');
 assert.deepEqual(f.calls[0].args,['log','-1','--format=%H','HEAD','--',prefix+'/manifest.json',prefix+'/generation-status.txt',prefix+'/prediction-data-readiness.json','data_market_environment/'+date+'/market_environment.json']);
 assert.deepEqual(f.calls[1].args,['diff','--no-renames','--name-only',commit,'HEAD','--',prefix,'data_market_environment/'+date+'/market_environment.json']);
 assert.equal(f.saved.length,1);assert.equal(f.saved[0].commit,commit);assert.equal(f.saved[0].version,version);assert.equal(f.saved[0].runId,'123:1');
});
test('missing artifact commit prevents persistence',()=>{
 const f=fixture();assert.throws(()=>record({...f.args,git:()=>''}),/Cannot resolve/);assert.equal(f.saved.length,0);
});
test('malformed commit prevents persistence',()=>{
 const f=fixture();assert.throws(()=>record({...f.args,git:()=>'abc'}),/Cannot resolve/);assert.equal(f.saved.length,0);
});
test('changed report after manifest commit prevents incorrect revision evidence',()=>{
 const f=fixture();assert.throws(()=>record({...f.args,git:(c,a)=>a[0]==='log'?commit:a[0]==='diff'?'data_predictions/20261209/2330.json\n':a[0]==='rev-parse'?'b'.repeat(40):a[0]==='ls-tree'?'':(()=>{throw Error('Unexpected Git command '+a[0]);})()}),/changed after evidence commit/);assert.equal(f.saved.length,0);
});
test('git failure does not create receipt',()=>{
 const f=fixture();assert.throws(()=>record({...f.args,git:()=>{throw Error('git unavailable');}}),/git unavailable/);assert.equal(f.saved.length,0);
});
test('invalid date rejected before git',()=>{
 const f=fixture();assert.throws(()=>record({...f.args,date:'20260230'}));assert.equal(f.calls.length,0);
});
test('invalid version rejected before git',()=>{
 const f=fixture();assert.throws(()=>record({...f.args,version:'../v1'}),/Invalid prediction version/);assert.equal(f.calls.length,0);
});
test('persistence failure propagates',()=>{
 const f=fixture();assert.throws(()=>record({...f.args,persist:()=>{throw Error('receipt conflict');}}),/receipt conflict/);
});

test('date-matched V2 replay does not create a new prediction revision',()=>{const f=fixture('v2'),prefix='data_predictions_v2/'+date+'/';f.args.git=(c,a)=>a[0]==='log'?commit:a[0]==='diff'?prefix+'replay-v2.json':a[0]==='show'?JSON.stringify({replay_version:'2.0.0-experimental',prediction_date:'2026-12-09',actual_trade_date:'2026-12-09'}):(()=>{throw Error('Unexpected Git command '+a[0]);})();assert.equal(record(f.args).status,'CREATED');assert.equal(f.saved[0].commit,commit);});
