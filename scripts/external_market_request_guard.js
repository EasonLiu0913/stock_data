'use strict';
// Reserve a request window on main before making any external-market network request.
const {parseDate}=require('./lib/twse_trading_day');
const COOLDOWN_MS=30*60*1000;
async function reserve({date,runId,now=Date.now(),request}){
 parseDate(date);
 if(!/^\d+:\d+$/.test(runId||'')||!Number.isFinite(now))throw Error('Invalid external crawl reservation identity');
 const path='/contents/runtime/external-market/request-state/'+date+'.json';
 const r=await request(path+'?ref=main');
 let sha;
 if(r.ok){
  const p=await r.json();
  if(!/^[a-f0-9]{40}$/.test(p.sha||'')||p.encoding!=='base64')throw Error('Invalid request state response');
  sha=p.sha;
  const s=JSON.parse(Buffer.from(p.content,'base64').toString('utf8'));
  const previous=Date.parse(s.reserved_at);
  if(s.schema_version!==1||s.date!==date||!/^\d+:\d+$/.test(s.run_id||'')||!Number.isFinite(previous)||previous>now)throw Error('Invalid external crawl state');
  if(now-previous<COOLDOWN_MS)return {allowed:false,status:'COOLDOWN',retry_at:new Date(previous+COOLDOWN_MS).toISOString()};
 }else if(r.status!==404)throw Error('External crawl state read HTTP '+r.status);
 const payload={schema_version:1,date,run_id:runId,reserved_at:new Date(now).toISOString()};
 const w=await request(path,'PUT',{branch:'main',...(sha?{sha}:{}),message:'chore: reserve external market request window '+date,content:Buffer.from(JSON.stringify(payload,null,2)+'\n').toString('base64')});
 if(w.status===409||w.status===422)return {allowed:false,status:'RESERVATION_CONFLICT'};
 if(!w.ok)throw Error('External crawl reservation HTTP '+w.status);
 const p=await w.json();if(!/^[a-f0-9]{40}$/.test(p.commit?.sha||''))throw Error('Unconfirmed external crawl reservation');
 return {allowed:true,status:'RESERVED',commit:p.commit.sha};
}
async function main(){
 const {GITHUB_REPOSITORY:repo,GITHUB_TOKEN:token,GITHUB_API_URL:api,GITHUB_RUN_ID:id,GITHUB_RUN_ATTEMPT:attempt,GITHUB_OUTPUT:output}=process.env;
 if(!repo||!token||!api||!output)throw Error('Missing request reservation credentials');
 const request=(path,method='GET',body)=>fetch(api+'/repos/'+repo+path,{method,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000),redirect:'error'});
 const result=await reserve({date:process.argv[2],runId:id+':'+attempt,request});
 console.log(JSON.stringify(result));
 require('node:fs').appendFileSync(output,'allowed='+result.allowed+'\nstatus='+result.status+'\n');
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={reserve,COOLDOWN_MS};
