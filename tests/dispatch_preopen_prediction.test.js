'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {decision,handoff}=require('../scripts/dispatch_preopen_prediction');
const now=Date.parse('2026-12-09T07:55:00+08:00');
const state={date:'20261209',base:'20261208',environment:{snapshot_hash:'abc',generated_at:'2026-12-09T07:00:00+08:00'}};
test('valid preopen environment ready',()=>assert.equal(decision({...state,now}),'READY'));
test('after cutoff and future date skipped',()=>{assert.equal(decision({...state,now:Date.parse('2026-12-09T09:00:00+08:00')}),'OUTSIDE_LIVE_WINDOW');assert.equal(decision({...state,now:now-86400000}),'OUTSIDE_LIVE_WINDOW');});
test('historical and post-cutoff snapshots rejected',()=>{assert.equal(decision({...state,now,environment:{...state.environment,historical_reconstruction:true}}),'INVALID_ENVIRONMENT');assert.equal(decision({...state,now,environment:{...state.environment,generated_at:'2026-12-09T09:01:00+08:00'}}),'INVALID_ENVIRONMENT');});
test('both matching versions complete',()=>{const m={forecast_date_compact:state.date,generated_reports:1,market_environment:{snapshot_hash:'abc'}};assert.equal(decision({...state,now,v1:m,v2:m,v1Status:'success'}),'ALREADY_COMPLETE');assert.equal(decision({...state,now,v1:m,v1Status:'success'}),'READY');});
test('active or reserved runs do not dispatch',async()=>{const dispatch=()=>{throw Error('unexpected dispatch');};assert.equal((await handoff({state,clock:()=>now,readRuns:async()=>true,reserve:async()=>true,dispatch})).status,'ACTIVE_PREDICTION_EXISTS');assert.equal((await handoff({state,clock:()=>now,readRuns:async()=>false,reserve:async()=>false,dispatch})).status,'ALREADY_RESERVED');});
test('only allowlisted main prediction request with exact date and no force',async()=>{const r=await handoff({state,clock:()=>now,readRuns:async()=>false,reserve:async()=>true,dispatch:async r=>{assert.deepEqual(r,{workflow:'daily-stock-prediction.yml',inputs:{forecast_date:'20261209',force_v1:'false',force_v2:'false',force_environment:'false'}});return {status:'DISPATCHED'};}});assert.equal(r.status,'DISPATCHED');});
test('cutoff after reservation prevents POST',async()=>{let i=0;const r=await handoff({state,clock:()=>++i<3?now:Date.parse('2026-12-09T09:00:00+08:00'),readRuns:async()=>false,reserve:async()=>true,dispatch:()=>{throw Error('unexpected');}});assert.equal(r.status,'CUTOFF_AFTER_RESERVATION');});
test('ambiguous POST does not retry',async()=>{let n=0;const r=await handoff({state,clock:()=>now,readRuns:async()=>false,reserve:async()=>true,dispatch:async()=>{n++;throw Error('timeout');}});assert.equal(r.status,'UNCERTAIN');assert.equal(n,1);});

const {reserveSnapshot}=require('../scripts/dispatch_preopen_prediction');
const hashA='a'.repeat(64),hashB='b'.repeat(64);
const baseArgs={date:'20261209',base:'20261208',runId:'123',snapshotHash:hashB,clock:()=>new Date(now)};
const prefix='/contents/runtime/market-environment/prediction-handoff/';
const response=(status,payload={})=>({status,ok:status>=200&&status<300,json:async()=>payload});
const legacy=(hash,over={})=>response(200,{encoding:'base64',content:Buffer.from(JSON.stringify({date:baseArgs.date,base:baseArgs.base,snapshotHash:hash,...over})).toString('base64')});
function reservationFixture({old=response(404),existing=response(404),write=response(201,{commit:{sha:'c'.repeat(40)}})}={}){
 const calls=[];
 const request=async(path,method='GET',body)=>{calls.push({path,method,body});return method==='PUT'?write:path===prefix+baseArgs.date+'.json?ref=main'?old:existing;};
 return {calls,args:{...baseArgs,request}};
}
test('new snapshot creates exact date/hash reservation on main',async()=>{const f=reservationFixture();assert.equal(await reserveSnapshot(f.args),true);assert.equal(f.calls.length,3);const put=f.calls[2];assert.equal(put.path,prefix+baseArgs.date+'/'+hashB+'.json');assert.equal(put.body.branch,'main');assert.deepEqual(JSON.parse(Buffer.from(put.body.content,'base64')), {schema_version:2,date:baseArgs.date,base:baseArgs.base,runId:'123',snapshotHash:hashB,reservedAt:new Date(now).toISOString()});});
test('legacy receipt for same hash blocks duplicate',async()=>{const f=reservationFixture({old:legacy(hashB)});assert.equal(await reserveSnapshot(f.args),false);assert.equal(f.calls.length,1);});
test('legacy receipt for different hash allows new reservation',async()=>{const f=reservationFixture({old:legacy(hashA)});assert.equal(await reserveSnapshot(f.args),true);assert.equal(f.calls.length,3);});
test('existing hash receipt blocks duplicate',async()=>{const f=reservationFixture({existing:response(200)});assert.equal(await reserveSnapshot(f.args),false);assert.equal(f.calls.length,2);});
for(const status of [409,422])test('reservation write conflict '+status+' does not dispatch',async()=>{const f=reservationFixture({write:response(status)});assert.equal(await reserveSnapshot(f.args),false);assert.equal(f.calls.length,3);});
for(const [name,config,pattern] of [
 ['legacy HTTP error',{old:response(503)},/Legacy handoff receipt lookup HTTP/],
 ['legacy encoding invalid',{old:response(200,{encoding:'utf8',content:'{}'})},/encoding/],
 ['legacy malformed JSON',{old:response(200,{encoding:'base64',content:Buffer.from('{').toString('base64')})},/JSON|Unexpected/],
 ['legacy base mismatch',{old:legacy(hashA,{base:'20261207'})},/identity/],
 ['legacy hash malformed',{old:legacy('abc')},/identity/],
 ['hash lookup HTTP error',{existing:response(403)},/Handoff receipt lookup HTTP/],
 ['write HTTP error',{write:response(500)},/Handoff receipt write HTTP/],
 ['missing commit confirmation',{write:response(201,{})},/Unconfirmed handoff reservation/]
])test(name+' fails closed',async()=>{const f=reservationFixture(config);await assert.rejects(()=>reserveSnapshot(f.args),pattern);});
for(const over of [{snapshotHash:'../bad'},{runId:'invalid'},{date:'bad'},{base:'bad'}])test('invalid reservation identity '+JSON.stringify(over),async()=>{const f=reservationFixture();await assert.rejects(()=>reserveSnapshot({...f.args,...over}),/Invalid handoff reservation identity/);assert.equal(f.calls.length,0);});
test('new environment hash requires new prediction even when old V1/V2 complete',()=>{const m={forecast_date_compact:state.date,generated_reports:1,market_environment:{snapshot_hash:hashA}};assert.equal(decision({...state,now,environment:{...state.environment,snapshot_hash:hashB},v1:m,v2:m,v1Status:'success'}),'READY');});
