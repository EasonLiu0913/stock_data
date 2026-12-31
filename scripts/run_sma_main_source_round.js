'use strict';
// Source-round orchestration; callers must first validate the target and incremental plan.
const {spawnSync}=require('node:child_process');
const {parseDate}=require('./lib/twse_trading_day');
const {createStore,transition}=require('./sma_main_request_state');
async function runSourceRound({targetDate,runId,store,probe,crawl,clock=Date.now}){
 parseDate(targetDate);
 const act=(action,status)=>transition({store,action,targetDate,runId,status,now:clock()});
 const reservation=await act('reserve');
 if(!reservation.allowed)return {ready:false,availableDate:'',skipReason:reservation.reason};
 let status='FAILED';
 try {
  const availableDate=String(await probe()).trim();
  if(availableDate)parseDate(availableDate);
  if(!availableDate||availableDate<targetDate){
   status='SUCCESS';
   return {ready:false,availableDate,skipReason:'source_not_ready'};
  }
  await act('promote');
  await crawl(targetDate);
  status='SUCCESS';
  return {ready:true,availableDate,skipReason:''};
 } finally {
  // A failed or ambiguous finish is fatal, never treated as a successful source round.
  await act('finish',status);
 }
}
function execute(script,args=[],capture=false){
 const r=spawnSync(process.execPath,[require('node:path').join(__dirname,script),...args],{
  encoding:'utf8',stdio:['ignore',capture?'pipe':2,2],maxBuffer:1024*1024,timeout:script==='detect_latest_sma_date.js'?180000:undefined
 });
 if(r.error)throw r.error;
 if(r.status!==0){const err=Error(script+' failed: '+(r.signal||r.status));err.code='SMA_SOURCE_COMMAND_FAILED';throw err;}
 return capture?r.stdout:'';
}
// Corporate actions remain raw-price evidence; official fallback is independent of Fubon reservations.
async function runWithOfficialFallback({targetDate,sourceRound,fallback,isQualified,log=console.error}){
 let result,sourceFailure;
 try{result=await sourceRound()}catch(e){
  if(e.code!=='SMA_SOURCE_COMMAND_FAILED')throw e;
  sourceFailure=e;log('Fubon source failed; checking official TWSE fallback: '+e.message);
 }
 const safeSkips=['source_not_ready','SKIP_COOLDOWN','SKIP_ATTEMPT_LIMIT','SKIP_PROBE_LIMIT'];
 if(!sourceFailure&&result.ready&&isQualified())return result;
 if(!sourceFailure&&!result.ready&&!safeSkips.includes(result.skipReason))return result;
 let backup;
 try{backup=await fallback()}catch(e){
  if(sourceFailure)throw Error(sourceFailure.message+'; TWSE fallback failed: '+e.message);
  // Preserve a genuinely collected partial Fubon checkpoint; the caller still gates downstream.
  log('TWSE official backup unavailable: '+e.message);
  return result;
 }
 if(backup.ready){
  log('TWSE official fallback: '+JSON.stringify(backup));
  return {ready:true,availableDate:targetDate,skipReason:'',source:backup.reason==='twse_official_fallback'?'TWSE_MI_INDEX':'existing_valid_snapshot',fallback:backup,fubonStatus:sourceFailure?'failed':result.skipReason||'partial'};
 }
 log('TWSE fallback not ready: '+JSON.stringify(backup));
 if(sourceFailure)throw Error(sourceFailure.message+'; TWSE fallback not ready: '+backup.reason);
 return result;
}
// The legacy Fubon endpoint returned HTTP 410. Keep its historical helpers for
// rollback/audit tests only; no daily source request is made to it.
async function runOfficialPrimary({targetDate,official,log=console.error}){
 parseDate(targetDate);
 const result=await official();
 log('TWSE official primary: '+JSON.stringify(result));
 if(result.ready!==true)return {ready:false,availableDate:'',skipReason:result.reason||'official_not_ready',source:'TWSE_MI_INDEX',official:result};
 return {ready:true,availableDate:targetDate,skipReason:'',source:result.reason==='already_valid'?'existing_valid_snapshot':'TWSE_MI_INDEX',official:result};
}
async function main(){
 const targetDate=process.argv[2];
 if(!process.env.GITHUB_RUN_ID||!process.env.GITHUB_RUN_ATTEMPT)throw Error('Missing run identity');
 const root=require('node:path').resolve(__dirname,'..');
 const result=await runOfficialPrimary({targetDate,
  official:()=>require('./build_twse_sma_fallback').run({root,date:targetDate})});
 console.log(JSON.stringify(result));
}
if(require.main===module)main().catch(e=>{console.error(e.stack||e.message);process.exitCode=1;});
module.exports={runSourceRound,runWithOfficialFallback,runOfficialPrimary};
