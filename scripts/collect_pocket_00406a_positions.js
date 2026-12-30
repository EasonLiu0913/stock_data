'use strict';
const fs=require('node:fs'),path=require('node:path');
const pocket=require('./lib/pocket_00406a_positions');
const {createStore,transition}=require('./persist_pocket_00981a_request_state');
const {snapshotPath:issuerPath,validateSnapshot:validateIssuer}=require('./lib/ctbc_00406a_acceptance');
const ROOT=path.resolve(__dirname,'..');
function save(date,data,root=ROOT){
 const errors=pocket.validateSnapshot(data,date);if(errors.length)throw Error(errors.join('; '));
 const file=path.join(root,pocket.snapshotPath(date));
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
 return file;
}
async function run(date,{root=ROOT,store,runId,collect=pocket.collect,now=Date.now}={}){
 const issuer=path.join(root,issuerPath(date)),file=path.join(root,pocket.snapshotPath(date));
 if(fs.existsSync(issuer)&&validateIssuer(JSON.parse(fs.readFileSync(issuer,'utf8')),date).length===0)return {status:'ISSUER_ALREADY_VALID'};
 if(fs.existsSync(file)){
  const errors=pocket.validateSnapshot(JSON.parse(fs.readFileSync(file,'utf8')),date);if(errors.length)throw Error(errors.join('; '));
  return {status:'POCKET_ALREADY_VALID_PARTIAL'};
 }
 if(!store||!runId)throw Error('shared Pocket request guard required');
 const r=await transition({store,action:'reserve',targetDate:date,runId,now:now()});
 if(!r.allowed)return {status:r.reason};
 let data,err;
 try{data=await collect(date);const errors=pocket.validateSnapshot(data,date);if(errors.length)throw Error(errors.join('; '));}catch(e){err=e}
 const status=!err?'SUCCESS':err.httpStatus===403?'ACCESS_STOP':err.httpStatus===429?'RATE_LIMIT':'FAILED';
 await transition({store,action:'finish',targetDate:date,runId,now:now(),status,retryAfter:err?.retryAfter||null});
 if(err)throw err;
 save(date,data,root);
 return {status:'POCKET_POSITIONS_VALID_PARTIAL',long_futures_contracts:data.long_futures_contracts,short_call_contracts:data.short_call_contracts};
}
if(require.main===module){
 const date=process.argv[2];
 (async()=>{
  if(!/^20\d{6}$/.test(date||''))throw Error('invalid date');
  const store=createStore({repository:process.env.GITHUB_REPOSITORY,token:process.env.GITHUB_TOKEN,api:process.env.GITHUB_API_URL});
  const runId=process.env.GITHUB_RUN_ID+':'+process.env.GITHUB_RUN_ATTEMPT;
  if(!process.env.GITHUB_RUN_ID||!process.env.GITHUB_RUN_ATTEMPT)throw Error('missing run identity');
  console.log(JSON.stringify(await run(date,{store,runId})));
 })().catch(e=>{console.error('Pocket fallback failed: '+e.message);process.exitCode=1});
}
module.exports={run,save};
