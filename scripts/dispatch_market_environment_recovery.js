'use strict';
// Dispatch only the four established upstream recovery workflows. No automatic retries.
const {parseDate}=require('./lib/twse_trading_day');
const {createStore,transition,keyFor}=require('./market_environment_recovery_state');
function buildRequest(dataset,sourceDate){
 parseDate(sourceDate);
 switch(dataset){
 case 'sma':return {workflow:'backfill-fubon-sma-range.yml',inputs:{start_date:sourceDate,end_date:sourceDate,stock_batch_size:'100',minimum_records:'900'}};
 case 'twse':return {workflow:'crawl-twse-mi-index.yml',inputs:{date:sourceDate,type:'ALL'}};
 case 'futures':return {workflow:'crawl-taifex-major-institutional-traders-futures-contracts.yml',inputs:{date:sourceDate}};
 case 'external':return {workflow:'crawl-external-market-indicators.yml',inputs:{date:sourceDate}};
 default:throw Error('Invalid recovery dataset');
 }
}
function createDispatcher({repository,token,api='https://api.github.com',fetcher=fetch}){
 if(!/^[\w.-]+\/[\w.-]+$/.test(repository||'')||!token)throw Error('Missing dispatch credentials');
 return async({workflow,inputs})=>{
  const r=await fetcher(api+'/repos/'+repository+'/actions/workflows/'+workflow+'/dispatches',{
   method:'POST',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},
   body:JSON.stringify({ref:'main',inputs}),signal:AbortSignal.timeout(30000),redirect:'error'
  });
  if(r.status===204)return {status:'DISPATCHED',childRunId:null,httpStatus:204};
  if(r.status===200||r.status===201){
   let body;try{body=await r.json();}catch{return {status:'UNCERTAIN',childRunId:null,httpStatus:r.status};}
   const raw=body?.workflow_run_id;
   const childRunId=(typeof raw==='string'&&/^\d+$/.test(raw))||(Number.isSafeInteger(raw)&&raw>0)?String(raw):null;
   return {status:childRunId?'DISPATCHED':'UNCERTAIN',childRunId,httpStatus:r.status};
  }
  return {status:'UNCERTAIN',childRunId:null,httpStatus:r.status};
 };
}
async function dispatchRecovery({store,dispatch,forecastDate,dataset,sourceDate,runId,clock=Date.now,report=()=>{}}){
 const request=buildRequest(dataset,sourceDate),identity={forecastDate,dataset,sourceDate,runId};
 keyFor(identity);
 const reservation=await transition({store,action:'reserve',...identity,now:clock()});
 if(!reservation.allowed)return {dataset,workflow:request.workflow,status:'SKIP_DUPLICATE',existing:reservation.entry};
 report({phase:'RESERVED',dataset,commit:reservation.commit});
 let receipt;
 try{receipt=await dispatch(request);}
 catch(error){receipt={status:'UNCERTAIN',childRunId:null,error:String(error.message||error)};}
 report({phase:'DISPATCH_RESPONSE',dataset,workflow:request.workflow,...receipt});
 const completion=await transition({store,action:'finish',...identity,status:receipt.status,childRunId:receipt.childRunId,now:clock()});
 return {dataset,workflow:request.workflow,...receipt,commit:completion.commit};
}
async function main(){
 const [forecastDate,baseDate,usDate,...datasets]=process.argv.slice(2);
 parseDate(forecastDate);parseDate(baseDate);parseDate(usDate);
 if(!datasets.length||new Set(datasets).size!==datasets.length)throw Error('Invalid missing dataset list');
 // Validate the entire list before any external side effect.
 for(const dataset of datasets)buildRequest(dataset,dataset==='external'?usDate:baseDate);
 if(!process.env.GITHUB_RUN_ID||!process.env.GITHUB_RUN_ATTEMPT)throw Error('Missing run identity');
 const options={repository:process.env.GITHUB_REPOSITORY,token:process.env.GITHUB_TOKEN,api:process.env.GITHUB_API_URL};
 const store=createStore(options),dispatch=createDispatcher(options),runId=process.env.GITHUB_RUN_ID+':'+process.env.GITHUB_RUN_ATTEMPT;
 let failed=false;
 for(const dataset of datasets){
  try{
   const result=await dispatchRecovery({store,dispatch,forecastDate,dataset,sourceDate:dataset==='external'?usDate:baseDate,runId,report:r=>console.log('ENV_RECOVERY',JSON.stringify(r))});
   console.log('ENV_RECOVERY_RESULT',JSON.stringify(result));
   if(result.status==='UNCERTAIN')failed=true;
  }catch(error){failed=true;console.error('ENV_RECOVERY_ERROR',JSON.stringify({dataset,error:error.message}));}
 }
 if(failed)process.exitCode=1;
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={buildRequest,createDispatcher,dispatchRecovery};
