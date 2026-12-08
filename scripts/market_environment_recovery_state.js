'use strict';
// One durable dispatch reservation per forecast date, dataset and source date.
// A reservation is never automatically expired: dispatch may have succeeded even if its receipt was lost.
const {parseDate}=require('./lib/twse_trading_day');
const FILE='runtime/market-environment/recovery-state.json';
const DATASETS=new Set(['sma','twse','futures','external']);
const STATUSES=new Set(['RESERVED','DISPATCHED','UNCERTAIN']);
function initial(){return {schemaVersion:1,entries:{}};}
function keyFor({forecastDate,dataset,sourceDate}){
 parseDate(forecastDate);parseDate(sourceDate);
 if(!DATASETS.has(dataset))throw Error('Invalid recovery dataset');
 return [forecastDate,dataset,sourceDate].join(':');
}
function validate(s){
 if(!s||s.schemaVersion!==1||!s.entries||typeof s.entries!=='object'||Array.isArray(s.entries))throw Error('Invalid environment recovery state');
 for(const [key,e] of Object.entries(s.entries)){
  if(!e||key!==keyFor(e)||!STATUSES.has(e.status)||typeof e.runId!=='string'||!e.runId||!Number.isFinite(Date.parse(e.reservedAt)))throw Error('Invalid recovery entry');
  if(e.status==='RESERVED'){if(e.completedAt!==null||e.childRunId!==null)throw Error('Invalid reserved receipt');}
  else if(!Number.isFinite(Date.parse(e.completedAt))||Date.parse(e.completedAt)<Date.parse(e.reservedAt))throw Error('Invalid dispatch completion');
  if(e.childRunId!==null&&!/^\d+$/.test(e.childRunId))throw Error('Invalid child run ID');
 }
 return s;
}
function reserve({state,forecastDate,dataset,sourceDate,runId,now=Date.now()}){
 const s=validate(state),key=keyFor({forecastDate,dataset,sourceDate});
 if(typeof runId!=='string'||!runId||!Number.isFinite(now))throw Error('Invalid reservation identity/time');
 if(Object.hasOwn(s.entries,key))return {allowed:false,reason:'ALREADY_RESERVED',entry:s.entries[key],state:s};
 const entry={forecastDate,dataset,sourceDate,runId,status:'RESERVED',reservedAt:new Date(now).toISOString(),completedAt:null,childRunId:null};
 return {allowed:true,reason:'RESERVED',entry,state:validate({...s,entries:{...s.entries,[key]:entry}})};
}
function finish({state,forecastDate,dataset,sourceDate,runId,status,childRunId=null,now=Date.now()}){
 const s=validate(state),key=keyFor({forecastDate,dataset,sourceDate}),e=s.entries[key];
 if(!e||e.status!=='RESERVED'||e.runId!==runId)throw Error('Recovery reservation ownership mismatch');
 if(!['DISPATCHED','UNCERTAIN'].includes(status)||!Number.isFinite(now)||now<Date.parse(e.reservedAt))throw Error('Invalid recovery completion');
 const entry={...e,status,completedAt:new Date(now).toISOString(),childRunId};
 return validate({...s,entries:{...s.entries,[key]:entry}});
}
function createStore({repository,token,api='https://api.github.com',fetcher=fetch}){
 if(!/^[\w.-]+\/[\w.-]+$/.test(repository||'')||!token)throw Error('Missing repository credentials');
 const url=api+'/repos/'+repository+'/contents/'+FILE;
 const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'};
 const request=(method,body)=>fetcher(url+(method==='GET'?'?ref=main':''),{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000),redirect:'error'});
 return {
 async read(){const r=await request('GET');if(!r.ok)throw Error('Recovery state read HTTP '+r.status);const p=await r.json();if(!/^[a-f0-9]{40}$/.test(p.sha||'')||p.encoding!=='base64'||typeof p.content!=='string')throw Error('Invalid recovery state response');return {sha:p.sha,state:validate(JSON.parse(Buffer.from(p.content,'base64').toString('utf8')))};},
 async write(sha,state){const r=await request('PUT',{branch:'main',sha,message:'chore: persist market environment recovery receipt',content:Buffer.from(JSON.stringify(validate(state),null,2)+'\n').toString('base64')});if(!r.ok)throw Error('Recovery state write HTTP '+r.status);const p=await r.json();if(!/^[a-f0-9]{40}$/.test(p.commit?.sha||''))throw Error('Unconfirmed recovery state commit');return p.commit.sha;}
 };
}
async function transition({store,action,...args}){
 const current=await store.read();
 if(action==='reserve'){const r=reserve({state:current.state,...args});if(!r.allowed)return {allowed:false,reason:r.reason,entry:r.entry};return {allowed:true,reason:r.reason,commit:await store.write(current.sha,r.state)};}
 if(action!=='finish')throw Error('Invalid action');
 const next=finish({state:current.state,...args});return {status:args.status,commit:await store.write(current.sha,next)};
}
module.exports={FILE,initial,keyFor,validate,reserve,finish,createStore,transition};
