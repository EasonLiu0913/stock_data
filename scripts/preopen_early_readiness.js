'use strict';
const path=require('node:path');
const {ROOT,usMarketTradingDayAtOrBefore,latestDatedFileInDirectories,primaryExternalValidation}=require('./market_environment_lib');
const {latestCompletedUsMarketDate}=require('./generate_market_environment');
const {inspectCoreFiles}=require('./resolve_latest_complete_prediction_base');
const {sourceDefinitions,inspectSource}=require('./verify_prediction_data_readiness');
const {validateStockUniverse}=require('./verify_market_environment');
function evaluateEarly({forecastDate,baseDate,now,completedUsDate,expectedUsDate,external,checkLocal}){
 const reject=reason=>({ready:false,reason});
 if(!/^20\d{6}$/.test(forecastDate)||!/^20\d{6}$/.test(baseDate)||baseDate>=forecastDate||!Number.isFinite(now))return reject('INVALID_DATES');
 const iso=forecastDate.slice(0,4)+'-'+forecastDate.slice(4,6)+'-'+forecastDate.slice(6);
 const start=Date.parse(iso+'T00:00:00+08:00'),cutoff=Date.parse(iso+'T09:00:00+08:00');
 if(now<start||now>=cutoff)return reject('OUTSIDE_PREOPEN_WINDOW');
 if(completedUsDate<expectedUsDate)return reject('US_SESSION_NOT_COMPLETED');
 const v=primaryExternalValidation(external,expectedUsDate);
 const captured=Date.parse(v.captured_at);
 if(!v.final_exact||external?.snapshot_status?.is_final!==true||!Number.isFinite(captured)||captured>now)return reject('US_FINAL_UNVERIFIED');
 if((external.indicators||[]).some(i=>(i.rows||[]).some(r=>String(r.date)>expectedUsDate)))return reject('FUTURE_EXTERNAL_ROWS');
 try{if(!checkLocal())return reject('LOCAL_DATA_NOT_READY');}catch{return reject('LOCAL_DATA_NOT_READY');}
 return {ready:true,reason:'EARLY_READY'};
}
function checkEarlyReadiness({forecastDate,baseDate,now=Date.now()}){
 const source=latestDatedFileInDirectories(path.join(ROOT,'data_external_market'),baseDate,'external_market_indicators.json');
 return evaluateEarly({forecastDate,baseDate,now,completedUsDate:latestCompletedUsMarketDate(new Date(now)),expectedUsDate:usMarketTradingDayAtOrBefore(baseDate),external:source?.payload,checkLocal:()=>inspectCoreFiles(baseDate).complete&&sourceDefinitions(baseDate).every(s=>inspectSource(s).status==='fresh')&&validateStockUniverse(baseDate).pass});
}
module.exports={evaluateEarly,checkEarlyReadiness};
