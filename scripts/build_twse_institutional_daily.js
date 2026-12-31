#!/usr/bin/env node
'use strict';
// Daily primary source: the exchange's daily T86 and MI_INDEX, never brokerage pages.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {REQUIRED_FIELDS:FIELDS,readEligibleStockUniverse,toRocDate}=require('./lib/institutional_data_common');
const {parseDate,getTradingDayStatus}=require('./lib/twse_trading_day');
// The exact T86 rounding and dealer arithmetic were calibrated over 17,664 historical values.
const {normalize}=require('./recover_twse_institutional_20261230');
const ROOT=path.resolve(__dirname,'..');
const SOURCE='TWSE_T86_MI_INDEX_DAILY';
const universePath='data_twse/twse_industry.csv';
const dataPath=d=>'data_fubon/fubon_'+d+'_institutional.json';
const statusPath=d=>'data_fubon/fubon_'+d+'_institutional_status.json';
const failurePath=d=>'data_fubon/fubon_'+d+'_institutional_failedList.json';
const receiptPath=d=>'data_fubon/.twse-institutional-receipts/'+d+'.json';
const t86Path=d=>'data_twse_institutional_investors/'+d+'_twse_institutional_investors.json';
const miPath=d=>'data_twse_mi_index/'+d+'_twse_mi_index.json';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const assert=(ok,txt)=>{if(!ok)throw Error(txt)};
const abs=(root,p)=>path.join(root,p);
function read(root,p,refs){const bytes=fs.readFileSync(abs(root,p));if(refs)refs[p]=hash(bytes);return JSON.parse(bytes);}
function write(root,p,value){const full=abs(root,p);fs.mkdirSync(path.dirname(full),{recursive:true});const temp=full+'.tmp-'+process.pid;fs.writeFileSync(temp,typeof value==='string'?value:JSON.stringify(value,null,2)+'\n');fs.renameSync(temp,full);}
function daysThrough(root,date,count=21){
 const calendarPath=abs(root,'config/twse_non_trading_days.json');
 const {date:cursor}=parseDate(date);const dates=[];
 for(let n=0;n<count*4&&dates.length<count;n++,cursor.setUTCDate(cursor.getUTCDate()-1)){
  const d=cursor.toISOString().slice(0,10).replaceAll('-','');
  const status=getTradingDayStatus(d,{calendarPath});assert(status.calendarCovered,'Calendar not covered '+d);
  if(status.isTradingDay)dates.push(d);
 }
 assert(dates.length===count&&dates[0]===date,'Target must be proven trading date');return dates;
}
function officialMarket(o,d){
 assert(o?.stat==='OK'&&o.date===d&&Array.isArray(o.tables),'MI_INDEX date/schema mismatch '+d);
 const t=o.tables.find(x=>x.fields?.includes('證券代號')&&x.fields?.includes('成交股數')&&x.title?.includes('每日收盤行情(全部)'));
 assert(t?.data?.length>=1000,'Incomplete MI_INDEX '+d);
 const idx=t.fields.indexOf('證券代號');return new Set(t.data.map(r=>String(r[idx]).trim()));
}
function validatedPrior(root,date,refs){
 try{
  const st=read(root,statusPath(date)),prior=read(root,dataPath(date));
  assert(st.date===date&&st.status==='ready'&&st.valid_count===Object.keys(prior).length,'Prior not accepted');
  // The status file may be regenerated; the accepted numeric data is the immutable input.
  refs[dataPath(date)]=hash(fs.readFileSync(abs(root,dataPath(date))));
  return prior;
 }catch{return {}}
}
function valuesFromPrior(row,d){
 const vals=FIELDS.map(k=>row?.[k]?.[toRocDate(d)]);
 if(vals.every(Number.isSafeInteger)&&vals[3]===vals[0]+vals[1]+vals[2])return vals;
 return null;
}
function build(root,date){
 const days=daysThrough(root,date),refs={},target=normalize(read(root,t86Path(date),refs),date),market=officialMarket(read(root,miPath(date),refs),date);
 const stocks=readEligibleStockUniverse(abs(root,universePath));refs[universePath]=hash(fs.readFileSync(abs(root,universePath)));
 assert(stocks.size>=1000&&[...stocks.keys()].filter(c=>market.has(c)).length>=stocks.size*0.98,'TWSE target market coverage too small');
 const prior=validatedPrior(root,days[1],refs),cache=new Map();
 const getHistorical=d=>{
   if(cache.has(d))return cache.get(d);
   const map=normalize(read(root,t86Path(d),refs),d);
   let m=null;
   const value={map,market:()=>m||(m=officialMarket(read(root,miPath(d),refs),d))};cache.set(d,value);return value;
 };
 const out={},direct=[],zeros=[],shortHistory=[];
 for(const [code,name] of [...stocks.entries()].sort((a,b)=>a[0].localeCompare(b[0]))){
   let today=target.get(code);
   if(today){assert(market.has(code),'T86 present without TWSE target market row '+code);direct.push(code);}
   else if(market.has(code)){today=[0,0,0,0];zeros.push(code);}
   else throw Error('No target T86 or MI_INDEX record; cannot infer zero '+code);
   const observations=[[date,today]];let beforeListing=false;
   for(const d of days.slice(1)){
     let v=valuesFromPrior(prior[code],d);
     if(v){assert(!beforeListing,'Interior missing historical observation '+code+' '+d);observations.push([d,v]);continue;}
     // A previously accepted, contiguous historical window may legitimately start
     // at a recent listing. Preserve it; never invent earlier zero observations.
     if(prior[code]){
       const k=toRocDate(d);
       assert(FIELDS.every(f=>!Object.hasOwn(prior[code][f]||{},k)),'Invalid historical numeric fields '+code+' '+d);
       const remaining=days.slice(days.indexOf(d)+1);
       assert(!remaining.some(x=>FIELDS.some(f=>Object.hasOwn(prior[code][f]||{},toRocDate(x)))),'Prior historical window has interior gap '+code+' '+d);
       break;
     }
     const m=getHistorical(d);v=m.map.get(code);
     if(v){assert(!beforeListing,'Interior missing historical observation '+code+' '+d);observations.push([d,v]);}
     else if(m.market().has(code)){assert(!beforeListing,'Interior missing historical observation '+code+' '+d);observations.push([d,[0,0,0,0]]);}
     else beforeListing=true; // Exact-date market absence is not a fabricated zero.
   }
   const row={StockName:name};for(let i=0;i<FIELDS.length;i++)row[FIELDS[i]]=Object.fromEntries(observations.map(([d,v])=>[toRocDate(d),v[i]]));out[code]=row;
   if(observations.length<days.length)shortHistory.push({code,actual_dates:observations.length});
 }
 const serialized=JSON.stringify(out,null,2)+'\n';
 const receipt={schema_version:1,date,source:SOURCE,universe_count:stocks.size,universe_snapshot:Object.entries(out).map(([code,row])=>[code,row.StockName]),direct_count:direct.length,omitted_no_institution_rows:zeros,history_dates:days,short_history:shortHistory,references:refs,output_sha256:hash(serialized),rounding:'Round half away from zero per institution; DailyTotal is sum of displayed components.',run_id:process.env.GITHUB_RUN_ID||null};
 return {data:out,serialized,receipt};
}
function verifyDailyReceipt(root,date){
 const r=read(root,receiptPath(date));assert(r.source===SOURCE&&r.date===date,'Wrong institutional receipt source/date');
 const bytes=fs.readFileSync(abs(root,dataPath(date)));assert(hash(bytes)===r.output_sha256,'Institutional output hash mismatch');
 const data=JSON.parse(bytes);assert(r.universe_count===Object.keys(data).length&&r.direct_count+r.omitted_no_institution_rows.length===r.universe_count,'Institutional count mismatch');
 assert(Object.keys(r.references).includes(t86Path(date))&&Object.keys(r.references).includes(miPath(date)),'Missing official target source references');
 assert(JSON.stringify(r.universe_snapshot)===JSON.stringify(Object.entries(data).map(([code,row])=>[code,row.StockName])),'Institutional universe snapshot mismatch');
 for(const [p,h] of Object.entries(r.references)){assert(!path.isAbsolute(p)&&!p.split('/').includes('..')&&/^[a-f0-9]{64}$/.test(h)&&(p===universePath||hash(fs.readFileSync(abs(root,p)))===h),'Institutional source hash mismatch '+p);}
 for(const [c,row] of Object.entries(data))assert(valuesFromPrior(row,date),'Invalid target-date values '+c);
 return r;
}
function acceptedSnapshot(root,date,status){
 if(status?.status!=='ready'||status.date!==date||!Number.isSafeInteger(status.valid_count)||status.valid_count<1000||
    !(status.completion_rate>=98)||status.valid_count>status.universe_count)return false;
 const data=read(root,dataPath(date));
 if(!data||Array.isArray(data)||typeof data!=='object'||Object.keys(data).length!==status.valid_count)return false;
 // Legacy accepted observations remain immutable, but status alone is not proof.
 // Older source totals may differ by rounding; new exchange receipts enforce exact arithmetic.
 return Object.entries(data).every(([code,row])=>/^\d{4}$/.test(code)&&FIELDS.every(f=>Number.isSafeInteger(row?.[f]?.[toRocDate(date)])));
}
function run(root,date){
 parseDate(date);
 const cal=getTradingDayStatus(date,{calendarPath:abs(root,'config/twse_non_trading_days.json')});
 if(!cal.isTradingDay)return {ready:false,reason:'non_trading_day',date};
 if(fs.existsSync(abs(root,dataPath(date)))&&fs.existsSync(abs(root,statusPath(date)))){
  const status=read(root,statusPath(date));
  if(acceptedSnapshot(root,date,status)){
   if(status.source===SOURCE||fs.existsSync(abs(root,receiptPath(date)))&&read(root,receiptPath(date)).source===SOURCE)verifyDailyReceipt(root,date);
   else if(status.source==='TWSE_T86_MI_INDEX_COMPATIBILITY_RECOVERY')require('./recover_twse_institutional_20261230').verify(root);
   if(status.valid_count===status.universe_count&&fs.existsSync(abs(root,failurePath(date))))fs.unlinkSync(abs(root,failurePath(date)));
   return {ready:true,reason:'existing_accepted_snapshot',date};
  }
 }
 const {serialized,receipt}=build(root,date);
 // Build and validate before writing; keep a previous accepted snapshot immutable.
 write(root,dataPath(date),serialized);write(root,receiptPath(date),receipt);
 if(fs.existsSync(abs(root,failurePath(date))))fs.unlinkSync(abs(root,failurePath(date)));
 verifyDailyReceipt(root,date);
 return {ready:true,reason:'twse_official_daily',date,universe:receipt.universe_count,direct:receipt.direct_count,omitted:receipt.omitted_no_institution_rows.length};
}
if(require.main===module){try{console.log(JSON.stringify(run(ROOT,process.argv[2])));}catch(e){console.error(e.stack||e.message);process.exitCode=1}}
module.exports={SOURCE,daysThrough,officialMarket,valuesFromPrior,build,run,verifyDailyReceipt,receiptPath,acceptedSnapshot};

