'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {createRequire}=require('node:module');
const sourcePath=path.resolve(__dirname,'../scripts/crawl_pocket_00981A_holdings.js');
const source=fs.readFileSync(sourcePath,'utf8');
const boundary=source.indexOf('\n(async () => {');
assert.ok(boundary>0);
function fixture(responses){
 const calls=[],delays=[];
 const context={require:createRequire(sourcePath),__dirname:path.dirname(sourcePath),Buffer,URLSearchParams,AbortSignal,Date,process:{env:{}},console:{log(){},warn(){},error(){}},setTimeout:(fn,ms)=>{delays.push(ms);fn();},fetch:async(url,options)=>{calls.push({url,options});if(!responses.length)throw Error('Unexpected request');return responses.shift();}};
 const api=vm.runInNewContext(source.slice(0,boundary)+'\n({fetchAnonymousToken,fetchPocketData,pocketHttpError})',context);
 return {api,calls,delays};
}
for(const status of [403,429]){
 for(const label of ['auth','holdings','industry']){
  test(label+' HTTP '+status+' stops after one request',async()=>{
   const f=fixture([new Response('',{status,headers:{'Retry-After':'7200'}})]);
   const run=label==='auth'?f.api.fetchAnonymousToken():f.api.fetchPocketData('https://example.invalid',label,'synthetic');
   await assert.rejects(run,e=>e.httpStatus===status&&e.retryable===false&&e.retryAfterMs===7200000);
   assert.equal(f.calls.length,1);assert.equal(f.delays.length,0);
   assert.equal(f.calls[0].options.redirect,'error');assert.ok(f.calls[0].options.signal);
  });
 }
}
test('auth transient 502 retries and succeeds',async()=>{
 const f=fixture([new Response('',{status:502}),new Response(JSON.stringify({access_token:'synthetic'}))]);
 assert.equal(await f.api.fetchAnonymousToken(),'synthetic');assert.equal(f.calls.length,2);
});
test('holdings transient 503 retries and succeeds',async()=>{
 const f=fixture([new Response('',{status:503}),new Response(JSON.stringify({Title:['date'],Data:[['20261207']]}))]);
 const p=await f.api.fetchPocketData('https://example.invalid','holdings','synthetic');assert.equal(p.Data[0][0],'20261207');assert.equal(f.calls.length,2);
});
test('industry 503 long Retry-After stops rather than sleeping indefinitely',async()=>{
 const f=fixture([new Response('',{status:503,headers:{'Retry-After':'7200'}})]);
 await assert.rejects(f.api.fetchPocketData('https://example.invalid','industry','synthetic'),e=>e.httpStatus===503&&e.retryAfterMs===7200000);
 assert.equal(f.calls.length,1);
});
test('HTTP 401 is not retried',async()=>{
 const f=fixture([new Response('',{status:401})]);
 await assert.rejects(f.api.fetchPocketData('https://example.invalid','holdings','synthetic'),e=>e.httpStatus===401);assert.equal(f.calls.length,1);
});
