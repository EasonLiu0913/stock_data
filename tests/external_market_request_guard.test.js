'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {reserve,COOLDOWN_MS}=require('../scripts/external_market_request_guard');
const date='20261209',now=Date.parse('2026-12-10T06:00:00+08:00'),sha='a'.repeat(40),commit='b'.repeat(40);
const path='/contents/runtime/external-market/request-state/'+date+'.json';
const response=(status,payload={})=>({status,ok:status>=200&&status<300,json:async()=>payload});
const state=(age,over={})=>response(200,{sha,encoding:'base64',content:Buffer.from(JSON.stringify({schema_version:1,date,run_id:'100:1',reserved_at:new Date(now-age).toISOString(),...over})).toString('base64')});
function fixture(read=response(404),write=response(201,{commit:{sha:commit}})){
 const calls=[];
 return {calls,args:{date,runId:'101:1',now,request:async(path,method='GET',body)=>{calls.push({path,method,body});return method==='PUT'?write:read;}}};
}
test('first attempt reserves exact date on main before crawling',async()=>{const f=fixture();assert.deepEqual(await reserve(f.args),{allowed:true,status:'RESERVED',commit});assert.equal(f.calls.length,2);assert.equal(f.calls[0].path,path+'?ref=main');assert.equal(f.calls[1].path,path);assert.equal(f.calls[1].body.branch,'main');assert.equal(f.calls[1].body.sha,undefined);assert.deepEqual(JSON.parse(Buffer.from(f.calls[1].body.content,'base64')),{schema_version:1,date,run_id:'101:1',reserved_at:new Date(now).toISOString()});});
test('cooldown blocks immediately repeated attempt from another run',async()=>{const f=fixture(state(0));assert.deepEqual(await reserve(f.args),{allowed:false,status:'COOLDOWN',retry_at:new Date(now+COOLDOWN_MS).toISOString()});assert.equal(f.calls.length,1);});
test('one millisecond before cooldown expires is blocked',async()=>{const f=fixture(state(COOLDOWN_MS-1));assert.equal((await reserve(f.args)).status,'COOLDOWN');assert.equal(f.calls.length,1);});
test('exactly thirty minutes permits CAS reservation',async()=>{const f=fixture(state(COOLDOWN_MS));assert.equal((await reserve(f.args)).allowed,true);assert.equal(f.calls[1].body.sha,sha);assert.equal(COOLDOWN_MS,1800000);});
test('expired reservation from cancelled or failed run is reusable',async()=>{const f=fixture(state(COOLDOWN_MS*2));assert.equal((await reserve(f.args)).allowed,true);});
for(const status of [409,422])test('concurrent reservation conflict '+status+' blocks network access',async()=>{const f=fixture(state(COOLDOWN_MS),response(status));assert.deepEqual(await reserve(f.args),{allowed:false,status:'RESERVATION_CONFLICT'});});
for(const [name,read,write,pattern] of [
 ['read HTTP failure',response(503),undefined,/state read HTTP/],
 ['invalid blob SHA',response(200,{sha:'bad',encoding:'base64'}),undefined,/state response/],
 ['invalid encoding',response(200,{sha,encoding:'utf8'}),undefined,/state response/],
 ['wrong date',state(0,{date:'20261208'}),undefined,/Invalid external crawl state/],
 ['wrong schema',state(0,{schema_version:2}),undefined,/Invalid external crawl state/],
 ['invalid prior run ID',state(0,{run_id:'bad'}),undefined,/Invalid external crawl state/],
 ['future reservation',state(-1),undefined,/Invalid external crawl state/],
 ['invalid timestamp',state(0,{reserved_at:'bad'}),undefined,/Invalid external crawl state/],
 ['write HTTP failure',response(404),response(500),/reservation HTTP/],
 ['missing commit confirmation',response(404),response(201,{}),/Unconfirmed external crawl reservation/]
])test(name+' fails closed',async()=>{const f=fixture(read,write);await assert.rejects(()=>reserve(f.args),pattern);});
for(const over of [{date:'20260230'},{runId:'bad'},{now:NaN}])test('invalid input identity '+JSON.stringify(over)+' rejected before API',async()=>{const f=fixture();await assert.rejects(()=>reserve({...f.args,...over}));assert.equal(f.calls.length,0);});
