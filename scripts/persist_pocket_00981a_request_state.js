'use strict';
// GitHub Contents API optimistic concurrency; only a confirmed write permits source I/O.
// Bootstrap the state file explicitly before enabling the production workflow.
const fs=require('node:fs');
const {validate,reserve,finish}=require('./pocket_00981a_request_state');
const FILE='runtime/pocket-00981a/request-state.json';
function createStore({repository,token,api='https://api.github.com',fetcher=fetch}){
 if(!/^[\w.-]+\/[\w.-]+$/.test(repository||'')||!token)throw Error('Missing repository credentials');
 const url=api+'/repos/'+repository+'/contents/'+FILE;
 const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};
 async function request(method,body){
  return fetcher(url+(method==='GET'?'?ref=main':''),{method,headers:{...headers,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000),redirect:'error'});
 }
 async function read(){
  const r=await request('GET');
  if(!r.ok)throw Error('Request state read failed HTTP '+r.status);
  const p=await r.json();
  if(!/^[a-f0-9]{40}$/.test(p.sha||'')||p.encoding!=='base64'||typeof p.content!=='string')throw Error('Invalid state response');
  return {sha:p.sha,state:validate(JSON.parse(Buffer.from(p.content,'base64').toString('utf8')))};
 }
 async function write(sha,state){
  const r=await request('PUT',{branch:'main',sha,message:'chore: persist Pocket request guard',content:Buffer.from(JSON.stringify(validate(state),null,2)+'\n').toString('base64')});
  if(!r.ok)throw Error('Request state write failed HTTP '+r.status);
  const p=await r.json();
  if(!/^[a-f0-9]{40}$/.test(p.commit?.sha||''))throw Error('Unconfirmed request state commit');
  return p.commit.sha;
 }
 return {read,write};
}
async function transition({store,action,runId,targetDate,status,retryAfter,now=Date.now()}){
 const current=await store.read();
 if(action==='reserve'){
  const r=reserve({state:current.state,targetDate,runId,now});
  if(!r.allowed)return {allowed:false,reason:r.reason};
  const commit=await store.write(current.sha,r.state);
  return {allowed:true,reason:r.reason,commit};
 }
 if(action!=='finish')throw Error('Invalid state action');
 const next=finish({state:current.state,runId,now,status,retryAfter});
 const commit=await store.write(current.sha,next);
 return {status:next.status,nextAllowedAt:next.nextAllowedAt,commit};
}
if(require.main===module){
 const [action,targetDate]=process.argv.slice(2);
 const runId=process.env.GITHUB_RUN_ID+':'+process.env.GITHUB_RUN_ATTEMPT;
 (async()=>{
  if(!process.env.GITHUB_RUN_ID||!process.env.GITHUB_RUN_ATTEMPT)throw Error('Missing run identity');
  const store=createStore({repository:process.env.GITHUB_REPOSITORY,token:process.env.GITHUB_TOKEN,api:process.env.GITHUB_API_URL});
  const result=await transition({store,action,targetDate,runId,status:process.env.POCKET_RESULT_STATUS,retryAfter:process.env.POCKET_RETRY_AFTER});
  console.log('POCKET_REQUEST_STATE',JSON.stringify(result));
  if(action==='reserve'&&process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'allowed='+result.allowed+'\n');
 })().catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={createStore,transition};
