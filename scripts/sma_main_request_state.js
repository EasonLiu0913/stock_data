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
function createStore({repository,token,api='https://api.github.com',fetcher=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms))}){
 if(!/^[\w.-]+\/[\w.-]+$/.test(repository||'')||!token)throw Error('Missing repository credentials');
 const root=api+'/repos/'+repository, url=root+'/contents/'+FILE;
 const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'};
 const transient=c=>[429,500,502,503,504].includes(c);
 async function pause(i,r){const raw=r?.headers?.get('retry-after');const delay=raw?(/^\d+$/.test(raw)?Number(raw)*1000:Math.max(0,Date.parse(raw)-Date.now())):1000*2**i;if(!Number.isFinite(delay)||delay>60000)throw Error('Retry-After exceeds bounded retry budget');await sleep(delay);}
 async function request(method,where,body){return fetcher(where,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000),redirect:'error'});}
 async function get(where,label){for(let i=0;i<3;i++){let r;try{r=await request('GET',where);}catch(e){if(i===2)throw e;await pause(i);continue;}if(r.ok)return r.json();if(!transient(r.status)||i===2)throw Error(label+' HTTP '+r.status);await pause(i,r);}}
 const same=(a,b)=>require('node:util').isDeepStrictEqual(a,b);
 async function read(){const p=await get(url+'?ref=main','SMA state read');if(!/^[a-f0-9]{40}$/.test(p.sha||'')||p.encoding!=='base64'||typeof p.content!=='string')throw Error('Invalid state response');return {sha:p.sha,state:validate(JSON.parse(Buffer.from(p.content,'base64').toString('utf8')))};}
 return {
 read,
 async ownerCompletion(id){const m=/^(\d+):(\d+)$/.exec(id);if(!m)return null;const p=await get(root+'/actions/runs/'+m[1],'SMA owner run');if(String(p.id)!==m[1]||String(p.run_attempt)!==m[2]||p.status!=='completed'||!['failure','cancelled','success','timed_out'].includes(p.conclusion)||p.path!=='.github/workflows/crawl-sma.yml')return null;const t=Date.parse(p.updated_at);return Number.isFinite(t)?t:null;},
 async write(sha,state){const desired=validate(state);const body={branch:'main',sha,message:'chore: persist SMA main guard',content:Buffer.from(JSON.stringify(desired,null,2)+'\n').toString('base64')};
 for(let i=0;i<3;i++){let r,err;try{r=await request('PUT',url,body);if(r.ok){const p=await r.json();if(/^[a-f0-9]{40}$/.test(p.commit?.sha||''))return p.commit.sha;err=Error('Unconfirmed state commit');}else{err=Error('SMA state write HTTP '+r.status);if(!transient(r.status)&&![409,422].includes(r.status))throw err;}}catch(e){if(r&&!r.ok&&!transient(r.status)&&![409,422].includes(r.status))throw e;err=e;}
 const observed=await read();if(same(observed.state,desired)){console.log('SMA state write reconciled: '+observed.sha);return null;}if(observed.sha!==sha)throw Error('SMA state CAS conflict');if(r&&[409,422].includes(r.status))throw err;if(i===2)throw err;await pause(i,r);
 }}
 };
}
async function transition({store,action,targetDate,runId,status,now=Date.now()}){
 let current=await store.read();
 if(action==='reserve'&&current.state.status==='RESERVED'&&current.state.lastRunId!==runId&&typeof store.ownerCompletion==='function'){
  const completed=await store.ownerCompletion(current.state.lastRunId);
  if(completed!==null&&completed>=time(current.state.lastAttemptAt)&&completed+HOUR<=time(now)&&time(current.state.nextAllowedAt)<=time(now)){
   const recovered=finish({state:current.state,runId:current.state.lastRunId,targetDate:current.state.targetDate,status:'FAILED',now:completed});
   await store.write(current.sha,recovered);
   current=await store.read();
   if(!require('node:util').isDeepStrictEqual(current.state,recovered))throw Error('SMA recovery state changed');
  }
 }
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
