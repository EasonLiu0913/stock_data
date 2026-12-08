'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {initial,validate,reserve,finish,retryAfterMs,HOUR}=require('../scripts/pocket_00981a_request_state');
const t=Date.parse('2026-12-08T15:30:00Z');
const date='20261208';
const take=(state=initial(),now=t,runId='1:1',targetDate=date)=>reserve({state,now,runId,targetDate});
const complete=(state,now=t+60000,status='FAILED',retryAfter=null)=>finish({state,runId:state.lastRunId,now,status,retryAfter});
test('initial reservation records attempt before source IO',()=>{
 const r=take();assert.equal(r.allowed,true);assert.equal(r.state.status,'RESERVED');assert.equal(r.state.attemptsByDate[date],1);assert.equal(Date.parse(r.state.nextAllowedAt),t+HOUR);
});
test('same run cannot reserve twice',()=>assert.equal(take(take().state,t+HOUR).reason,'DUPLICATE_RESERVATION'));
test('within one hour blocked',()=>assert.equal(take(take().state,t+HOUR-1,'2:1').reason,'SKIP_COOLDOWN'));
test('exact one hour after abandoned reservation allowed',()=>assert.equal(take(take().state,t+HOUR,'2:1').allowed,true));
test('completion starts fresh hour',()=>{
 const s=complete(take().state);assert.equal(take(s,t+HOUR,'2:1').reason,'SKIP_COOLDOWN');assert.equal(take(s,t+HOUR+60000,'2:1').allowed,true);
});
test('cooldown survives target-date rollover',()=>assert.equal(take(take().state,t+30*60000,'2:1','20261209').reason,'SKIP_COOLDOWN'));
test('five rounds per target, sixth denied, next date allowed',()=>{
 let s=initial();for(let i=0;i<5;i++){const r=take(s,t+i*HOUR,String(i));assert.ok(r.allowed);s=r.state;}
 assert.equal(take(s,t+5*HOUR,'6').reason,'SKIP_ATTEMPT_LIMIT');
 const next=take(s,t+5*HOUR,'7','20261209');assert.ok(next.allowed);assert.equal(next.state.attemptsByDate[date],5);assert.equal(next.state.attemptsByDate['20261209'],1);
});
test('403 blocks future dates until authorized operator intervention',()=>{
 const s=complete(take().state,t+60000,'ACCESS_STOP');assert.equal(take(s,t+24*HOUR,'2:1','20261209').reason,'ACCESS_STOP');
});
test('429 seconds Retry-After extends cooldown',()=>{
 const s=complete(take().state,t+60000,'RATE_LIMIT','7200');assert.equal(Date.parse(s.nextAllowedAt),t+60000+2*HOUR);
});
test('429 HTTP date Retry-After extends cooldown',()=>{
 const s=complete(take().state,t+60000,'RATE_LIMIT',new Date(t+3*HOUR).toUTCString());assert.equal(Date.parse(s.nextAllowedAt),t+3*HOUR);
});
test('short Retry-After does not shorten one hour cooldown',()=>assert.equal(Date.parse(complete(take().state,t+60000,'RATE_LIMIT','30').nextAllowedAt),t+HOUR+60000));
test('invalid or past Retry-After ignored',()=>{for(const x of [null,'bad',new Date(t-1000).toUTCString()])assert.equal(retryAfterMs(x,t),0);});
test('wrong run cannot finish reservation',()=>assert.throws(()=>finish({state:take().state,runId:'other',now:t,status:'SUCCESS'}),/ownership/));
test('completion cannot precede reservation',()=>assert.throws(()=>complete(take().state,t-1),/precedes/));
test('invalid state rejected before reservation',()=>assert.throws(()=>take({}),/Invalid request state/));
test('invalid count rejected',()=>assert.throws(()=>validate({...take().state,attemptsByDate:{[date]:6}}),/attempt count/));
test('invalid target date rejected',()=>assert.throws(()=>take(initial(),t,'1','20260230'),/invalid calendar/));
test('persisted JSON roundtrip preserves cooldown',()=>{const s=JSON.parse(JSON.stringify(take().state));assert.equal(take(s,t+1,'2').reason,'SKIP_COOLDOWN');});
test('success still retains cooldown',()=>assert.equal(take(complete(take().state,t+60000,'SUCCESS'),t+120000,'2').reason,'SKIP_COOLDOWN'));
