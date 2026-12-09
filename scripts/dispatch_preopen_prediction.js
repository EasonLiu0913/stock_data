'use strict';
const fs=require('node:fs');
const {resolveExplicitForecastDate}=require('./resolve_forecast_dates');
const {createDispatcher}=require('./dispatch_market_environment_recovery');
function decision({date,base,environment,v1,v2,v1Status,now=Date.now()}){
 const d=resolveExplicitForecastDate(date,new Date(now));
 if(d.base_trade_date_compact!==base)throw Error('Base date mismatch');
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now)).replaceAll('-','');
 const cutoff=Date.parse(d.forecast_target_date+'T09:00:00+08:00');
 if(today!==date||now>=cutoff)return 'OUTSIDE_LIVE_WINDOW';
 if(!environment||environment.historical_reconstruction||!environment.snapshot_hash)return 'INVALID_ENVIRONMENT';
 const generated=Date.parse(environment.generated_at);
 if(!Number.isFinite(generated)||generated>=cutoff||generated>now)return 'INVALID_ENVIRONMENT';
 const valid=m=>m&&(m.forecast_date_compact||String(m.forecast_date||'').replaceAll('-',''))===date&&Number(m.generated_reports)>0&&m.market_environment?.snapshot_hash===environment.snapshot_hash;
 if(v1Status==='success'&&valid(v1)&&valid(v2))return 'ALREADY_COMPLETE';
 return 'READY';
}
async function handoff({state,readRuns,reserve,dispatch,clock=Date.now}){
 const result=decision({...state,now:clock()});if(result!=='READY')return {status:result};
 if(await readRuns())return {status:'ACTIVE_PREDICTION_EXISTS'};
 if(decision({...state,now:clock()})!=='READY')return {status:'CUTOFF_OR_STATE_CHANGED'};
 if(!await reserve())return {status:'ALREADY_RESERVED'};
 if(decision({...state,now:clock()})!=='READY')return {status:'CUTOFF_AFTER_RESERVATION'};
 try{return await dispatch({workflow:'daily-stock-prediction.yml',inputs:{forecast_date:state.date,force_v1:'false',force_v2:'false',force_environment:'false'}});}
 catch(error){return {status:'UNCERTAIN',error:error.message};}
}
// A legacy date-only reservation blocks only its own snapshot.
// Invalid legacy evidence fails closed rather than risking a duplicate dispatch.
async function reserveSnapshot({date,base,runId,snapshotHash,request,clock=()=>new Date()}){
 if(!/^20\d{6}$/.test(date)||!/^20\d{6}$/.test(base)||!/^\d+$/.test(runId)||! /^[a-f0-9]{64}$/.test(snapshotHash))throw Error('Invalid handoff reservation identity');
 const prefix='/contents/runtime/market-environment/prediction-handoff/';
 const legacy=await request(prefix+date+'.json?ref=main');
 if(legacy.ok){
  const p=await legacy.json();
  if(p.encoding!=='base64'||typeof p.content!=='string')throw Error('Invalid legacy handoff receipt encoding');
  const old=JSON.parse(Buffer.from(p.content,'base64').toString('utf8'));
  if(old.date!==date||old.base!==base||! /^[a-f0-9]{64}$/.test(old.snapshotHash||''))throw Error('Invalid legacy handoff receipt identity');
  if(old.snapshotHash===snapshotHash)return false;
 }else if(legacy.status!==404)throw Error('Legacy handoff receipt lookup HTTP '+legacy.status);
 const path=prefix+date+'/'+snapshotHash+'.json';
 const existing=await request(path+'?ref=main');
 if(existing.ok)return false;
 if(existing.status!==404)throw Error('Handoff receipt lookup HTTP '+existing.status);
 const r=await request(path,'PUT',{branch:'main',message:'chore: reserve preopen prediction handoff '+date+' '+snapshotHash.slice(0,12),content:Buffer.from(JSON.stringify({schema_version:2,date,base,runId,snapshotHash,reservedAt:clock().toISOString()},null,2)+'\n').toString('base64')});
 if(r.status===409||r.status===422)return false;
 if(!r.ok)throw Error('Handoff receipt write HTTP '+r.status);
 const p=await r.json();if(!p.commit?.sha)throw Error('Unconfirmed handoff reservation');return true;
}
async function main(){
 const {GITHUB_REPOSITORY:repo,GITHUB_TOKEN:token,GITHUB_API_URL:api,GITHUB_RUN_ID:runId,FORECAST_TARGET_DATE:date,FORECAST_BASE_DATE:base}=process.env;
 if(!repo||!token||!api||!runId||!/^20\d{6}$/.test(date||''))throw Error('Missing handoff identity');
 const read=p=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):null;
 const envFile='data_market_environment/'+date+'/market_environment.json';
 const statusFile='data_predictions/'+date+'/generation-status.txt';
 const state={date,base,environment:read(envFile),v1:read('data_predictions/'+date+'/manifest.json'),v2:read('data_predictions_v2/'+date+'/manifest.json'),v1Status:fs.existsSync(statusFile)?fs.readFileSync(statusFile,'utf8').trim():null};
 const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json'};
 const request=(url,method='GET',body)=>fetch(api+'/repos/'+repo+url,{method,headers,body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(30000),redirect:'error'});
 const readRuns=async()=>{
  for(const status of ['queued','in_progress','waiting','requested','pending']){
   const r=await request('/actions/workflows/daily-stock-prediction.yml/runs?branch=main&status='+status+'&per_page=1');
   if(!r.ok)throw Error('Prediction run lookup HTTP '+r.status);
   const p=await r.json();if(!Number.isInteger(p.total_count))throw Error('Invalid run lookup');if(p.total_count>0)return true;
  }return false;
 };
 const reserve=()=>reserveSnapshot({date,base,runId,snapshotHash:state.environment.snapshot_hash,request});
 const result=await handoff({state,readRuns,reserve,dispatch:createDispatcher({repository:repo,token,api})});
 console.log('PREDICTION_HANDOFF',JSON.stringify(result));
 if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,'- Prediction handoff: '+JSON.stringify(result)+'\n');
 if(result.status==='UNCERTAIN')process.exitCode=1;
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={decision,handoff,reserveSnapshot};
