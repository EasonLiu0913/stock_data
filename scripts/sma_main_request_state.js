'use strict';
// SMA main crawler: reserve before the readiness probe; finish after the source round.
// This limits SMA main rounds, not all Fubon I/O.
const fs=require('node:fs');
const {parseDate}=require('./lib/twse_trading_day');
const HOUR=3600000,MAX_ROUNDS=5,MAX_PROBES=8;
const FILE='runtime/sma-main/request-state.json';
function time(v){const n=typeof v==='number'?v:Date.parse(v);if(!Number.isFinite(n))throw Error('Invalid timestamp');return n;}
const stamp=n=>new Date(n).toISOString();
function initial(){return {schemaVersion:2,status:'IDLE',phase:null,lastRunId:null,targetDate:null,lastAttemptAt:null,nextAllowedAt:null,attemptsByDate:{},crawlAttemptsByDate:{}};}
function validate(s){
 // Only the never-used v1 bootstrap can migrate without losing quota history.
 if(s?.schemaVersion===1&&s.status==='IDLE'&&s.lastRunId===null&&s.targetDate===null&&s.lastAttemptAt===null&&s.nextAllowedAt===null&&s.attemptsByDate&&!Array.isArray(s.attemptsByDate)&&Object.keys(s.attemptsByDate).length===0)s=initial();
 if(!s||s.schemaVersion!==2||!['IDLE','RESERVED','SUCCESS','FAILED'].includes(s.status)||!s.attemptsByDate||typeof s.attemptsByDate!=='object'||Array.isArray(s.attemptsByDate))throw Error('Invalid SMA main state');
 for(const [d,n] of Object.entries(s.attemptsByDate)){parseDate(d);if(!Number.isSafeInteger(n)||n<1||n>MAX_PROBES)throw Error('Invalid probe count');}
 if(!s.crawlAttemptsByDate||typeof s.crawlAttemptsByDate!=='object'||Array.isArray(s.crawlAttemptsByDate))throw Error('Invalid crawl counters');
 for(const [d,n] of Object.entries(s.crawlAttemptsByDate)){parseDate(d);if(!Number.isSafeInteger(n)||n<1||n>MAX_ROUNDS||n>(s.attemptsByDate[d]||0))throw Error('Invalid crawl count');}
 if(s.status==='IDLE'?s.phase!==null:!['PROBE','CRAWL'].includes(s.phase))throw Error('Invalid phase');
 if(s.phase==='CRAWL'&&!s.crawlAttemptsByDate[s.targetDate])throw Error('Missing crawl reservation');
 if(s.status==='IDLE'){if([s.lastRunId,s.targetDate,s.lastAttemptAt,s.nextAllowedAt].some(v=>v!==null)||Object.keys(s.attemptsByDate).length||Object.keys(s.crawlAttemptsByDate).length)throw Error('Invalid idle state');}
 else {parseDate(s.targetDate);if(typeof s.lastRunId!=='string'||!s.lastRunId||!s.attemptsByDate[s.targetDate]||time(s.nextAllowedAt)<time(s.lastAttemptAt)+HOUR)throw Error('Invalid reservation');}
 return s;
}
function reserve({state,targetDate,runId,now}){
 const s=validate(state),t=time(now);parseDate(targetDate);
 if(typeof runId!=='string'||!runId)throw Error('Invalid run identity');
 const deny=reason=>({allowed:false,reason,state:s});
 if(s.lastRunId===runId)return deny('DUPLICATE_RESERVATION');
 if(s.status==='RESERVED')return deny('UNRESOLVED_RESERVATION');
 if(s.nextAllowedAt!==null&&t<time(s.nextAllowedAt))return deny('SKIP_COOLDOWN');
 const count=s.attemptsByDate[targetDate]||0;
 if((s.crawlAttemptsByDate[targetDate]||0)>=MAX_ROUNDS)return deny('SKIP_ATTEMPT_LIMIT');
 if(count>=MAX_PROBES)return deny('SKIP_PROBE_LIMIT');
 return {allowed:true,reason:'RESERVED',state:validate({...s,status:'RESERVED',phase:'PROBE',lastRunId:runId,targetDate,lastAttemptAt:stamp(t),nextAllowedAt:stamp(t+HOUR),attemptsByDate:{...s.attemptsByDate,[targetDate]:count+1}})};
}
function promote({state,runId,targetDate,now}){
 const s=validate(state),t=time(now);
 if(s.status!=='RESERVED'||s.phase!=='PROBE'||s.lastRunId!==runId||s.targetDate!==targetDate)throw Error('Probe ownership or phase mismatch');
 if(t<time(s.lastAttemptAt))throw Error('Promotion precedes reservation');
 const count=s.crawlAttemptsByDate[targetDate]||0;
 if(count>=MAX_ROUNDS)throw Error('Crawl limit reached');
 return validate({...s,phase:'CRAWL',crawlAttemptsByDate:{...s.crawlAttemptsByDate,[targetDate]:count+1}});
}
function finish({state,runId,targetDate,status,now}){
 const s=validate(state),t=time(now);
 if(s.status!=='RESERVED'||s.lastRunId!==runId||s.targetDate!==targetDate)throw Error('Reservation ownership mismatch');
 if(!['SUCCESS','FAILED'].includes(status)||t<time(s.lastAttemptAt))throw Error('Invalid completion');
 return validate({...s,status,nextAllowedAt:stamp(Math.max(time(s.nextAllowedAt),t+HOUR))});
}
function createStore({repository,token,api='https://api.github.com',fetcher=fetch}){
 if(!/^[\w.-]+\/[\w.-]+$/.test(repository||'')||!token)throw Error('Missing repository credentials');
 const url=api+'/repos/'+repository+'/contents/'+FILE;
 const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'};
 async function request(method,body){return fetcher(url+(method==='GET'?'?ref=main':''),{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000),redirect:'error'});}
 return {
 async read(){const r=await request('GET');if(!r.ok)throw Error('SMA state read HTTP '+r.status);const p=await r.json();if(!/^[a-f0-9]{40}$/.test(p.sha||'')||p.encoding!=='base64'||typeof p.content!=='string')throw Error('Invalid state response');return {sha:p.sha,state:validate(JSON.parse(Buffer.from(p.content,'base64').toString('utf8')))};},
 async write(sha,state){const r=await request('PUT',{branch:'main',sha,message:'chore: persist SMA main guard',content:Buffer.from(JSON.stringify(validate(state),null,2)+'\n').toString('base64')});if(!r.ok)throw Error('SMA state write HTTP '+r.status);const p=await r.json();if(!/^[a-f0-9]{40}$/.test(p.commit?.sha||''))throw Error('Unconfirmed state commit');return p.commit.sha;}
 };
}
async function transition({store,action,targetDate,runId,status,now=Date.now()}){
 const current=await store.read();
 if(action==='reserve'){const r=reserve({state:current.state,targetDate,runId,now});if(!r.allowed)return {allowed:false,reason:r.reason};return {allowed:true,reason:r.reason,commit:await store.write(current.sha,r.state)};}
 if(action==='promote'){const next=promote({state:current.state,targetDate,runId,now});return {phase:next.phase,commit:await store.write(current.sha,next)};}
 if(action!=='finish')throw Error('Invalid action');
 const next=finish({state:current.state,targetDate,runId,status,now});
 return {status:next.status,nextAllowedAt:next.nextAllowedAt,commit:await store.write(current.sha,next)};
}
if(require.main===module){(async()=>{
 const [action,targetDate]=process.argv.slice(2);
 if(!process.env.GITHUB_RUN_ID||!process.env.GITHUB_RUN_ATTEMPT)throw Error('Missing run identity');
 const store=createStore({repository:process.env.GITHUB_REPOSITORY,token:process.env.GITHUB_TOKEN,api:process.env.GITHUB_API_URL});
 const result=await transition({store,action,targetDate,runId:process.env.GITHUB_RUN_ID+':'+process.env.GITHUB_RUN_ATTEMPT,status:process.env.SMA_MAIN_RESULT});
 console.log('SMA_MAIN_STATE',JSON.stringify(result));
 if(action==='reserve'&&process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'allowed='+result.allowed+'\n');
})().catch(e=>{console.error(e.message);process.exitCode=1;});}
module.exports={initial,validate,reserve,promote,finish,createStore,transition,HOUR,MAX_ROUNDS,MAX_PROBES,FILE};
