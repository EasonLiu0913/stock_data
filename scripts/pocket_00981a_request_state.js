'use strict';
// Pure state transitions. A caller must durably reserve before any source I/O.
// Cooldown is global across target dates; the five-round cap is per target date.
const {assertDate}=require('./pocket_00981a_freshness');
const HOUR=3600000;
const MAX_ROUNDS=5;
const stamp=x=>new Date(x).toISOString();
function instant(x){const n=typeof x==='number'?x:Date.parse(x);if(!Number.isFinite(n))throw Error('Invalid state timestamp');return n;}
function initial(){return {schemaVersion:1,lastAttemptAt:null,nextAllowedAt:null,lastRunId:null,targetDate:null,status:'IDLE',attemptsByDate:{},blocked:false};}
function validate(s){
 if(!s||s.schemaVersion!==1||typeof s.blocked!=='boolean'||!s.attemptsByDate||Array.isArray(s.attemptsByDate)||typeof s.attemptsByDate!=='object'||!['IDLE','RESERVED','SUCCESS','FAILED','RATE_LIMIT','ACCESS_STOP'].includes(s.status))throw Error('Invalid request state');
 for(const [d,n] of Object.entries(s.attemptsByDate)){assertDate(d);if(!Number.isSafeInteger(n)||n<1||n>MAX_ROUNDS)throw Error('Invalid attempt count');}
 if(s.status==='IDLE'){if(s.lastAttemptAt!==null||s.nextAllowedAt!==null||s.lastRunId!==null||s.targetDate!==null||s.blocked||Object.keys(s.attemptsByDate).length)throw Error('Invalid idle state');}
 else {
  assertDate(s.targetDate);
  if(typeof s.lastRunId!=='string'||!s.lastRunId||!s.attemptsByDate[s.targetDate]||instant(s.nextAllowedAt)<instant(s.lastAttemptAt)+HOUR)throw Error('Invalid reservation');
  if(s.blocked!==(s.status==='ACCESS_STOP'))throw Error('Invalid block status');
 }
 return s;
}
function reserve({state,targetDate,runId,now}){
 const s=validate(state);assertDate(targetDate);const t=instant(now);
 if(typeof runId!=='string'||!runId)throw Error('Invalid run ID');
 if(s.blocked)return {allowed:false,reason:'ACCESS_STOP',state:s};
 if(s.lastRunId===runId)return {allowed:false,reason:'DUPLICATE_RESERVATION',state:s};
 if(s.nextAllowedAt!==null&&t<instant(s.nextAllowedAt))return {allowed:false,reason:'SKIP_COOLDOWN',state:s};
 const count=s.attemptsByDate[targetDate]||0;
 if(count>=MAX_ROUNDS)return {allowed:false,reason:'SKIP_ATTEMPT_LIMIT',state:s};
 const next={...s,targetDate,lastRunId:runId,lastAttemptAt:stamp(t),nextAllowedAt:stamp(t+HOUR),status:'RESERVED',attemptsByDate:{...s.attemptsByDate,[targetDate]:count+1}};
 return {allowed:true,reason:'RESERVED',state:validate(next)};
}
function retryAfterMs(value,now){
 const t=instant(now);
 if(value===null||value===undefined||String(value).trim()==='')return 0;
 const v=String(value).trim();
 const n=/^\d+$/.test(v)?Number(v)*1000:Date.parse(v)-t;
 return Number.isFinite(n)&&n>0?n:0;
}
function finish({state,runId,now,status,retryAfter=null}){
 const s=validate(state),t=instant(now);
 if(s.status!=='RESERVED'||s.lastRunId!==runId)throw Error('Reservation ownership mismatch');
 if(t<instant(s.lastAttemptAt))throw Error('Completion precedes reservation');
 if(!['SUCCESS','FAILED','RATE_LIMIT','ACCESS_STOP'].includes(status))throw Error('Invalid completion status');
 // A full hour after completion prevents bursts from long-running internal retries.
 const until=Math.max(instant(s.nextAllowedAt),t+HOUR,t+retryAfterMs(retryAfter,t));
 return validate({...s,status,blocked:status==='ACCESS_STOP',nextAllowedAt:stamp(until)});
}
module.exports={initial,validate,reserve,finish,retryAfterMs,HOUR,MAX_ROUNDS};
