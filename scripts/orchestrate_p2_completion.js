'use strict';
const fs=require('node:fs');
const {sourceFingerprint,receiptKey}=require('./lib/p2_dispatch_receipt');
const {factsPaths,WORKFLOW:FACTS_WORKFLOW}=require('./lib/p2_facts_source_guard');
const {execFileSync}=require('node:child_process');
const dates=require('./resolve_forecast_dates');
const lib=require('./market_environment_lib');
const {expectedUsMarketDate}=require('./generate_market_environment');
const {inspectCoreFiles}=require('./resolve_latest_complete_prediction_base');
const {isLatestFacts}=require('./lib/daily_gainers_ai_contract');
const {validateReplayDate}=require('./resolve_prediction_replay_date');
const {REQUIRED_SOURCES}=require('./annotate_daily_gainers_facts_completeness');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const exists=f=>{try{return fs.statSync(f).size>0}catch{return false}};
const iso=d=>d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6,8);
const compact=d=>d.replaceAll('-','');
function run(command,args){return execFileSync(command,args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()}
function validEnv(d,b){try{run('node',['scripts/verify_market_environment.js','--forecast-date',d,'--base-date',b]);return true}catch{return false}}
function universe(d,b){try{run('node',['scripts/verify_market_environment.js','--forecast-date',d,'--base-date',b,'--scope','stock-universe']);return true}catch{return false}}
function environmentReady(d,b){
  if(!universe(d,b))return false;
  try{
    const expected=expectedUsMarketDate(b);
    const ext=lib.latestDatedFileInDirectories('data_external_market',b,'external_market_indicators.json');
    const risk=lib.latestDatedFileInDirectories('data_market_risk',b,'market_risk_snapshot.json');
    const check=lib.primaryExternalValidation(ext.payload,expected);
    return check.final_exact && ext.payload.snapshot_status?.is_final===true && Number.isFinite(risk.payload.market_risk_score) && lib.loadTwseHistory(b).some(row=>row.date===b&&Number.isFinite(row.close)) && lib.loadFuturesHistory(b).some(row=>row.date===b&&Number.isFinite(row.net_contracts));
  }catch{return false}
}
function liveWindow(now,d){const cutoff=Date.parse(iso(d)+'T09:00:00+08:00');return now.getTime()<cutoff&&now.getTime()>=Date.parse(iso(d)+'T00:00:00+08:00')}
function predictionReady(d,b,now){
  try{
    if(!liveWindow(now,d)||!inspectCoreFiles(b).complete||!validEnv(d,b))return false;
    const env=read('data_market_environment/'+d+'/market_environment.json');
    const cutoff=Date.parse(iso(d)+'T09:00:00+08:00');
    return env.historical_reconstruction===false&&[env.generated_at,env.information_cutoff].every(t=>Number.isFinite(Date.parse(t))&&Date.parse(t)<cutoff)&&environmentReady(d,b);
  }catch{return false}
}
function predictionComplete(d){
  try{
    const env=read('data_market_environment/'+d+'/market_environment.json');
    return ['data_predictions','data_predictions_v2'].every(dir=>{
      const m=read(dir+'/'+d+'/manifest.json');
      return (m.forecast_date_compact||String(m.forecast_date||'').replaceAll('-',''))===d&&m.market_environment?.snapshot_hash===env.snapshot_hash&&Number(m.generated_reports)>0;
    })&&fs.readFileSync('data_predictions/'+d+'/generation-status.txt','utf8').trim()==='success';
  }catch{return false}
}
function factsState(d){
  const diagnostic=(reason,details={})=>console.log(JSON.stringify({status:'FACTS_PLAN_DIAGNOSTIC',date:d,reason,...details}));
  try{
    const raw='data_daily_gain_over_5/'+d+'.json',list=read(raw);
    if(list.target_date!==d||!Array.isArray(list.stocks)||!/^20\d{6}$/.test(list.previous_date)){diagnostic('INVALID_RAW_LIST');return null;}
    const sources=factsPaths(d,list);
    const missing=sources.filter(f=>!exists(f));
    if(missing.length){diagnostic('MISSING_OR_EMPTY_SOURCES',{paths:missing});return null;}
    const broker=read(sources[4]);if(broker.complete!==true){diagnostic('BROKER_INCOMPLETE');return null;}
    const facts='data_daily_gain_over_5/analysis-facts/'+d+'.json';
    let current=false;
    if(exists(facts)){
      const p=read(facts);
      const commit=run('git',['log','-1','--format=%H','--',facts]);
      current=Boolean(commit)&&isLatestFacts(p)&&p.target_date===d&&p.stock_count===list.stocks.length&&REQUIRED_SOURCES.every(k=>p.source_status?.[k]==='available')&&!run('git',['diff','--name-only',commit,'HEAD','--',...sources]);
    }
    diagnostic(current?'FACTS_CURRENT':'FACTS_REFRESH_REQUIRED');
    return {current,sources};
  }catch(error){diagnostic('FACTS_STATE_ERROR',{message:error.message});return null}
}
function plan(now=new Date()){
  const result=[], today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const holidays=dates.loadHolidaySet(), current=compact(today);
  if(dates.isTradingDate(today,holidays)&&liveWindow(now,current)){
    const base=compact(dates.previousTradingDate(today,holidays,false));
    if(environmentReady(current,base)){
      if(!validEnv(current,base))result.push({workflow:'prepare-market-environment.yml',field:'forecast_date',date:current});
      else if(predictionReady(current,base,now)&&!predictionComplete(current))result.push({workflow:'daily-stock-prediction.yml',field:'forecast_date',date:current});
    }
  }
  // Bounded recent trade-date reconciliation, never infer historical live forecasts.
  const last=dates.isTradingDate(today,holidays)?today:dates.previousTradingDate(today,holidays,true);
  for(const d of [compact(last),compact(dates.previousTradingDate(last,holidays,false))]){
    if(now.getTime()<Date.parse(iso(d)+'T22:40:00+08:00'))continue;
    const f=factsState(d);
    if(f&&!f.current){
      const item={workflow:'analyze-daily-gainers-margin-flow-2200.yml',field:'date',date:d};
      try{const evidence=sourceFingerprint(f.sources,run('git',['rev-parse','HEAD']));result.push({...item,...evidence,receipt_key:receiptKey(item.workflow,d,evidence.source_fingerprint)});}catch(error){console.log('BLOCKED_SOURCE_FINGERPRINT '+d+' '+error.message);}
    }
    try{
      validateReplayDate(lib.ROOT,d);
      if(universe(d,d)&&!['data_prediction_comparisons/'+d+'/comparison.json','data_predictions/'+d+'/replay.json','data_predictions/'+d+'/replay-dashboard.json'].every(exists))result.push({workflow:'daily-prediction-replay.yml',field:'replay_date',date:d});
    }catch{}
  }
  return result;
}
const allowed=new Map([['prepare-market-environment.yml','forecast_date'],['daily-stock-prediction.yml','forecast_date'],['analyze-daily-gainers-margin-flow-2200.yml','date'],['daily-prediction-replay.yml','replay_date']]);
function validateItem(item){if(!item||allowed.get(item.workflow)!==item.field||!allowed.has(item.workflow)||!/^20\d{6}$/.test(item.date))throw Error('Invalid dispatch plan');}
function blockedByRuns(runs,now=Date.now()){if(!Array.isArray(runs))throw Error('Missing run inventory');return runs.some(x=>x.status!=='completed'||!Number.isFinite(Date.parse(x.created_at))||now-Date.parse(x.created_at)<30*60000);}
function canDispatchAt(item,now){return !['prepare-market-environment.yml','daily-stock-prediction.yml'].includes(item.workflow)||liveWindow(now,item.date);}
function dispatch(items,dry,{execute=run,now=()=>new Date(),log=console.log}={}){
  items.forEach(validateItem);
  if(!dry&&items.some(item=>item.workflow===FACTS_WORKFLOW))throw Error('Facts dispatch requires Receipt reconciler');
  const done=new Set();
  for(const item of items){
    log(JSON.stringify({decision:dry?'PLAN':'CANDIDATE',...item}));
    if(dry||done.has(item.workflow))continue;
    // Conservative workflow-wide active/cooldown check, fail closed on API errors.
    if(!canDispatchAt(item,now()))continue;
    const data=JSON.parse(execute('gh',['api','repos/'+process.env.GITHUB_REPOSITORY+'/actions/workflows/'+item.workflow+'/runs?branch=main&per_page=100']));
    if(blockedByRuns(data.workflow_runs,now().getTime())){
      log('SKIP_ACTIVE_OR_COOLDOWN '+item.workflow);continue;
    }
    if(!canDispatchAt(item,now()))continue;
    execute('gh',['workflow','run',item.workflow,'--ref','main','-f',item.field+'='+item.date]);
    done.add(item.workflow);
    log('DISPATCH_REQUESTED '+item.workflow+' '+item.date);
  }
}
if(require.main===module)dispatch(plan(),!process.argv.includes('--dispatch'));
module.exports={liveWindow,plan,dispatch,validateItem,blockedByRuns,canDispatchAt};
