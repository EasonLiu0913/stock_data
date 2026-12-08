'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createStore,transition}=require('../scripts/persist_pocket_00981a_request_state');
const {initial,reserve}=require('../scripts/pocket_00981a_request_state');
const now=Date.parse('2026-12-08T15:30:00Z');
const sha='a'.repeat(40),commit='b'.repeat(40);
const json=x=>new Response(JSON.stringify(x));
function fixture({state=initial(),getStatus=200,putStatus=200,commitSha=commit,failWrite=false}={}){
 const calls=[];
 const store=createStore({repository:'example/repo',token:'synthetic-token',fetcher:async(url,opt)=>{
  calls.push({url,method:opt.method,body:opt.body&&JSON.parse(opt.body)});
  if(opt.method==='GET')return getStatus===200?json({sha,encoding:'base64',content:Buffer.from(JSON.stringify(state)).toString('base64')}):new Response(null,{status:getStatus});
  if(failWrite)throw new TypeError('network');
  return putStatus===200?json({commit:{sha:commitSha}}):new Response(null,{status:putStatus});
 }});
 const run=extra=>transition({store,action:'reserve',runId:'1:1',targetDate:'20261208',now,...extra});
 return {calls,run};
}
test('reservation requires confirmed main commit with current blob SHA',async()=>{
 const f=fixture(),r=await f.run();assert.equal(r.allowed,true);assert.equal(r.commit,commit);
 assert.equal(f.calls.length,2);assert.match(f.calls[0].url,/\?ref=main$/);
 const b=f.calls[1].body;assert.equal(b.branch,'main');assert.equal(b.sha,sha);
 const s=JSON.parse(Buffer.from(b.content,'base64'));assert.equal(s.status,'RESERVED');assert.equal(s.attemptsByDate['20261208'],1);
});
for(const n of [403,404,429,500])test('state read HTTP '+n+' fails closed',async()=>{const f=fixture({getStatus:n});await assert.rejects(f.run(),/read failed/);assert.equal(f.calls.length,1);});
for(const n of [403,409,422,429,500])test('state write HTTP '+n+' fails closed',async()=>{const f=fixture({putStatus:n});await assert.rejects(f.run(),/write failed/);assert.equal(f.calls.length,2);});
test('network failure never grants reservation',async()=>{const f=fixture({failWrite:true});await assert.rejects(f.run(),/network/);});
test('unconfirmed commit never grants reservation',async()=>{const f=fixture({commitSha:''});await assert.rejects(f.run(),/Unconfirmed/);});
test('invalid persisted state never writes',async()=>{const f=fixture({state:{}});await assert.rejects(f.run(),/Invalid request state/);assert.equal(f.calls.length,1);});
test('cooldown skip does not write',async()=>{const state=reserve({state:initial(),targetDate:'20261208',runId:'other',now:now-1000}).state;const f=fixture({state});assert.equal((await f.run()).reason,'SKIP_COOLDOWN');assert.equal(f.calls.length,1);});
test('completion persists ACCESS_STOP and blocks later reservations',async()=>{const state=reserve({state:initial(),targetDate:'20261208',runId:'1:1',now}).state;const f=fixture({state});const r=await f.run({action:'finish',now:now+1000,status:'ACCESS_STOP'});assert.equal(r.status,'ACCESS_STOP');const s=JSON.parse(Buffer.from(f.calls[1].body.content,'base64'));assert.equal(s.blocked,true);});
test('wrong owner completion fails without write',async()=>{const state=reserve({state:initial(),targetDate:'20261208',runId:'other',now}).state;const f=fixture({state});await assert.rejects(f.run({action:'finish',status:'SUCCESS'}),/ownership/);assert.equal(f.calls.length,1);});
