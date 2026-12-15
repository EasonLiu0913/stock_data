'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {parsePriceNumber:num,validPriceRow}=require('./prediction_price_readiness');
const {loadHolidaySet,previousTradingDate}=require('./resolve_forecast_dates');
const WINDOWS=[5,20,60];
function auditWindows(history,base,holidays,tolerance=0.011){
 const dates=[base];
 while(dates.length<60)dates.push(previousTradingDate(dates.at(-1),holidays));
 const result={};
 for(const n of WINDOWS){
  const observed=history.get(base)?.['sma'+n]??null;
  const window=dates.slice(0,n);
  const missing=window.filter(d=>!history.has(d));
  const computed=missing.length?null:window.reduce((sum,d)=>sum+history.get(d).close,0)/n;
  const delta=computed===null||!Number.isFinite(observed)?null:observed-computed;
  result['SMA'+n]={status:!Number.isFinite(observed)||observed<=0?'MISSING_REPORTED':missing.length?'INSUFFICIENT_SESSIONS':Math.abs(delta)<=tolerance?'MATCH':'MISMATCH',reported:observed,computed,delta,missing_sessions:missing,window_start:window.at(-1),window_end:base};
 }
 return result;
}
function audit(root,base){
 if(!/^20\d{6}$/.test(base))throw Error('Expected base YYYYMMDD');
 const iso=base.slice(0,4)+'-'+base.slice(4,6)+'-'+base.slice(6);
 const dir=path.join(root,'data_fubon');
 // Same file ordering and valid-row selection as V1. This is an independent
 // arithmetic check, not independent market-source or adjustment verification.
 const files=fs.readdirSync(dir).filter(f=>/^fubon_20\d{6}_sma\.json$/.test(f)&&f.slice(6,14)<=base).sort().slice(-40);
 if(!files.length)throw Error('No prediction SMA source files');
 const histories=new Map();let excluded=0;
 for(const file of files){
  const data=JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'));
  for(const [code,rows] of Object.entries(data)){
   for(const date of Object.keys(rows||{}).filter(d=>/^20\d{2}[/-]\d{2}[/-]\d{2}$/.test(d)).sort()){
    const day=date.replaceAll('/','-');if(day>iso){excluded++;continue}
    const r=rows[date]||{};
    const row={close:num(r.Price??r.Close),open:num(r.Open),high:num(r.High),low:num(r.Low),volume:num(r.Volume),sma5:num(r.SMA5),sma20:num(r.SMA20),sma60:num(r.SMA60)};
    if(!validPriceRow(row))continue;
    if(!histories.has(code))histories.set(code,new Map());
    histories.get(code).set(day,row);
   }
  }
 }
 const holidays=loadHolidaySet(path.join(root,'data_history_sma/non_trading_days.json'));
 const counts=Object.fromEntries(WINDOWS.map(n=>['SMA'+n,{MATCH:0,MISMATCH:0,INSUFFICIENT_SESSIONS:0,MISSING_REPORTED:0}]));
 const stocks={};
 for(const [code,history] of histories){
  if(!history.has(iso))continue;
  const results=auditWindows(history,iso,holidays);
  stocks[code]=results;
  for(const [key,row] of Object.entries(results))counts[key][row.status]++;
 }
 if(!Object.keys(stocks).length)throw Error('No valid base-day rows');
 const marketFile=path.join(root,'data_twse_mi_index',base+'_twse_mi_index.json');
 const ranking=fs.existsSync(marketFile)?require('./twse_important_stocks').rankImportantStocks({date:base,market:JSON.parse(fs.readFileSync(marketFile,'utf8'))}):{ok:false,reason:'official_ranking_file_missing'};
 const tierSummary=codes=>{
  const summary=Object.fromEntries(WINDOWS.map(n=>['SMA'+n,{MATCH:0,MISMATCH:0,INSUFFICIENT_SESSIONS:0,MISSING_REPORTED:0,NO_VALID_BASE_ROW:0}]));
  for(const code of codes)for(const n of WINDOWS){const key='SMA'+n;summary[key][stocks[code]?.[key]?.status||'NO_VALID_BASE_ROW']++}
  return {stock_count:codes.length,counts:summary};
 };
 const tiers=ranking.ok?{core:tierSummary(ranking.core),important:tierSummary(ranking.important)}:null;
 return {base_trade_date:base,source_files:files,stock_count:Object.keys(stocks).length,future_rows_excluded:excluded,tolerance:0.011,counts,stocks,ranking_verified:ranking.ok,ranking_reason:ranking.reason||null,tiers,calendar_basis:'repository holiday calendar; suspension/adjustment conventions not independently verified',independent_source_verified:false,prediction_allowed:false};
}
if(require.main===module){try{console.log(JSON.stringify(audit(path.resolve(__dirname,'..'),process.argv[2]),null,2))}catch(e){console.error(e.message);process.exitCode=1}}
module.exports={audit,auditWindows};
