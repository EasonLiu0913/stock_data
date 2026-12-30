'use strict';
// Build the legacy Fubon-compatible SMA schema from *actual* TWSE closes.
// The date is caller-validated; no use of today's browser/calendar guess.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {getTradingDayStatus,parseDate}=require('./lib/twse_trading_day');
const {stockCodes,validRow}=require('./sma_incremental_plan');
const {evaluate}=require('./sma_quality_gate');
const PERIODS=[5,10,20,60,120,240];
const SOURCE='TWSE_MI_INDEX';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const dateKey=d=>d.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1/$2/$3');
const dayPath=d=>'data_twse_mi_index/'+d+'_twse_mi_index.json';
const backupPath=d=>'data_twse_sma_fallback/history/'+d+'.json.gz';
const receiptPath=d=>'data_twse_sma_fallback/receipts/'+d+'.json';
const p=(root,file)=>path.join(root,file);
function readJson(file){return JSON.parse(fs.readFileSync(file,'utf8'))}
function atomic(file,data){fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.tmp';fs.writeFileSync(tmp,data);fs.renameSync(tmp,file)}
function daysThrough(date,calendarPath,count=240){
 let current=parseDate(date).date;
 const out=[];
 for(let i=0;out.length<count;i++){
   if(i>500)throw Error('insufficient covered trading dates');
   const value=current.toISOString().slice(0,10).replaceAll('-','');
   const s=getTradingDayStatus(value,{calendarPath});
   if(!s.calendarCovered)throw Error('TWSE calendar not covered: '+value);
   if(s.isTradingDay)out.push(value);
   current=new Date(current.getTime()-86400000);
 }
 if(out[0]!==date)throw Error('target is not a trading date');
 return out.reverse();
}
function number(v){
 const s=String(v??'').replaceAll(',','').trim();
 if(!/^\d+(?:\.\d+)?$/.test(s))return null;
 const n=Number(s);return Number.isFinite(n)&&n<1e16?n:null;
}
function normalizeMarket(bytes,date,codes=null){
 const market=JSON.parse(bytes.toString('utf8'));
 if(market.stat!=='OK')throw Error('MI_INDEX status not OK: '+date);
 if(String(market.date??'').replaceAll('/','').replaceAll('-','')!==date)throw Error('wrong MI_INDEX date: '+date+' got '+market.date);
 const matches=(market.tables??[]).filter(t=>t.fields?.[0]==='證券代號'&&t.fields?.[1]==='證券名稱'&&t.fields?.includes('收盤價')&&t.fields?.includes('成交股數'));
 if(matches.length!==1)throw Error('missing/ambiguous official price table: '+date);
 const table=matches[0],cols=['證券代號','證券名稱','開盤價','最高價','最低價','收盤價','成交股數'],idx=cols.map(k=>table.fields.indexOf(k));
 if(idx.includes(-1)||!Array.isArray(table.data)||table.data.length<900)throw Error('invalid official market coverage: '+date);
 const rows=new Map();
 for(const r of table.data){
   if(!Array.isArray(r)||idx.some(i=>i>=r.length))throw Error('malformed market record: '+date);
   const [code,name,...v]=idx.map(i=>r[i]);const c=String(code).trim();
   if(!/^\d+[A-Z0-9]*$/.test(c)||!String(name).trim()||(codes&&!codes.has(c)))continue;
   if(rows.has(c))throw Error('duplicate market record '+date+' '+c);
   rows.set(c,[String(name),...v.map(number)]);
 }
 if(rows.size<900)throw Error('insufficient market records '+date);
 return {market,rows};
}
const realClose=r=>r&&r[4]>0?r[4]:null;
function actualOHLC(r){return r&&r.slice(1,5).every(x=>x!==null&&x>0)&&r[2]>=Math.max(r[1],r[4])&&r[3]<=Math.min(r[1],r[4])&&r[5]!==null&&r[5]>=0}
function round2(x){return (Math.round((x+1e-10)*100)/100).toFixed(2)}
function avgStrict(values,n){
 const v=values.slice(-n);
 if(v.length!==n||v.some(x=>x===null))return null;
 // Work in 1/10000 TWD integers; half-cent ties round up deterministically.
 const scaled=v.reduce((s,x)=>s+Math.round(x*10000),0);
 if(!Number.isSafeInteger(scaled))throw Error('SMA sum exceeds safe integer range');
 return (Math.floor((scaled+50*n)/(100*n))/100).toFixed(2);
}
function buildCandidate({dates,daily,codes,old={},date}){
 if(dates.at(-1)!==date||dates.length<5)throw Error('wrong history date or insufficient sessions');
 const key=dateKey(date),out=JSON.parse(JSON.stringify(old));const flags={no_actual_ohlcv:0,incomplete_five_actual_closes:0,fubon_preserved:0,twse_existing:0};let added=0;
 for(const code of codes){
   const existing=out[code]?.[key];
   if(validRow(existing)){if(existing.Source===SOURCE)flags.twse_existing++;else flags.fubon_preserved++;continue}
   const t=daily.get(date)?.get(code);
   if(!actualOHLC(t)){flags.no_actual_ohlcv++;continue}
   const values=dates.map(k=>realClose(daily.get(k)?.get(code)));
   const sma5=avgStrict(values,5);
   if(sma5===null){flags.incomplete_five_actual_closes++;continue}
   const row={Price:round2(t[4]),Open:round2(t[1]),High:round2(t[2]),Low:round2(t[3]),Volume:String(Math.round(t[5]/1000)),Source:SOURCE,PriceBasis:'raw_unadjusted',VolumeBasis:'official_shares_rounded_to_lots'};
   for(const n of PERIODS){const avg=avgStrict(values,n);if(avg!==null)row['SMA'+n]=avg}
   out[code]={...(out[code]??{}),StockName:out[code]?.StockName??t[0],[key]:row};
   added++;
 }
 return {data:out,added,flags};
}
async function fetchOfficial(date){
 const url='https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date='+date+'&type=ALLBUT0999&response=json';
 const r=await fetch(url,{headers:{Accept:'application/json','User-Agent':'stock-data-final-verifier/1.0'},signal:AbortSignal.timeout(45000)});
 if(!r.ok)throw Error('official historical gap '+date+' HTTP '+r.status+' (stop, no data written)');
 const b=Buffer.from(await r.arrayBuffer());
 if(b.length>35000000)throw Error('unexpected MI_INDEX response size');
 normalizeMarket(b,date);
 return {bytes:b,url,observed_at:new Date().toISOString()};
}
async function loadHistory(root,dates,{fetcher=fetchOfficial,codes=null}={}){
 const daily=new Map(),sources=[],newGaps=[];let targetMarket;
 for(const date of dates){
   const normal=dayPath(date),alternate=backupPath(date);
   let bytes,source,sourceUrl,observedAt=null;
   if(fs.existsSync(p(root,normal))){
     bytes=fs.readFileSync(p(root,normal));source='repository_mi_index';sourceUrl='https://github.com/EasonLiu0913/stock_data/blob/main/'+normal;
   }else if(date===dates.at(-1)){
     throw Error('same-date official MI_INDEX must exist in main, waiting '+date);
   }else if(fs.existsSync(p(root,alternate))){
     bytes=zlib.gunzipSync(fs.readFileSync(p(root,alternate)));
     const receipt=readJson(p(root,alternate+'.receipt.json'));
     if(receipt.date!==date||receipt.sha256!==hash(bytes))throw Error('historical gap receipt mismatch: '+date);
     source='official_history_cache';sourceUrl=receipt.source_url;observedAt=receipt.observed_at;
   }else{
     // Only missing *historical* trading dates are fetched; never duplicate today's MI_INDEX crawler.
     const fetched=await fetcher(date);bytes=fetched.bytes;source='official_history_fetch';sourceUrl=fetched.url;observedAt=fetched.observed_at;
     newGaps.push({path:alternate,bytes:zlib.gzipSync(bytes),receipt:{date,source_url:sourceUrl,observed_at:observedAt,sha256:hash(bytes)}});
     await new Promise(resolve=>setTimeout(resolve,1000));
   }
   const market=normalizeMarket(bytes,date,codes);
   daily.set(date,market.rows);
   if(date===dates.at(-1))targetMarket=market.market;
   sources.push({date,source,path:source==='repository_mi_index'?normal:alternate,url:sourceUrl,sha256:hash(bytes),...(observedAt?{observed_at:observedAt}:{})});
 }
 return {daily,sources,newGaps,targetMarket};
}
async function run({root=path.resolve(__dirname,'..'),date,fetcher=fetchOfficial}){
 const calendarPath=p(root,'config/twse_non_trading_days.json');
 const dates=daysThrough(date,calendarPath);
 // A same-date official market file is the indispensable upstream (same gate used by Fubon).
 if(!fs.existsSync(p(root,dayPath(date))))return {ready:false,reason:'same_date_mi_index_missing',date};
 const raw=fs.readFileSync(p(root,'data_twse/twse_industry.csv'),'utf8');const codes=stockCodes(raw);
 const dest=p(root,'data_fubon/fubon_'+date+'_sma.json');
 const failedDest=p(root,'data_fubon/fubon_'+date+'_sma_failedList.json');
 const old=fs.existsSync(dest)?readJson(dest):{};
 const oldFailures=fs.existsSync(failedDest)?readJson(failedDest):[];
 const {daily,sources,newGaps,targetMarket}=await loadHistory(root,dates,{fetcher,codes:new Set(codes)});
 const built=buildCandidate({dates,daily,codes,old,date});
 const gate=evaluate({date,codes,data:built.data,market:targetMarket});
 if(!gate.pass)return {ready:false,reason:'original_quality_gate_blocked',date,quality:{total:gate.total,valid:gate.valid,coverage:gate.coverage,core_missing:gate.core_missing,important_coverage:gate.important_coverage},flags:built.flags};
 if(!built.added){
   return {ready:true,reason:'already_valid',date,quality:{total:gate.total,valid:gate.valid,coverage:gate.coverage}};
 }
 const key=dateKey(date),failed=gate.missing.map(stock=>oldFailures.find(x=>String(x.stock)===stock)??{stock,url:'https://www.twse.com.tw/zh/trading/historical/mi-index.html',error:'TWSE fallback lacks actual same-day OHLCV or 5 consecutive actual closes'});
 // Existing treasury/company-action data must not adjust raw closes. Record what version was available.
 const corp='data_twse_corporate_actions/registry.json',corpFile=p(root,corp);
 const payload=JSON.stringify(built.data,null,2)+'\n';
 const accepted={schema_version:1,date,generated_at:new Date().toISOString(),source:SOURCE,price_basis:'raw_unadjusted_actual_exchange_closes',volume_basis:'official_shares_rounded_to_lots',periods:PERIODS,missing_policy:'strict_consecutive_exchange_sessions_no_imputation',universe_path:'data_twse/twse_industry.csv',universe_sha256:hash(raw),company_action_registry:fs.existsSync(corpFile)?{path:corp,sha256:hash(fs.readFileSync(corpFile)),usage:'audit_only_raw_prices_unadjusted_no_historical_lookahead'}:null,history:sources,quality:{policy:gate.policy,total:gate.total,valid:gate.valid,coverage:gate.coverage,core_missing:gate.core_missing,important_coverage:gate.important_coverage,pass:gate.pass},new_twse_rows:built.added,flags:built.flags,canonical_sha256:hash(payload),twse_row_sha256:Object.fromEntries(Object.entries(built.data).filter(([,v])=>v[key]?.Source===SOURCE).map(([c,v])=>[c,hash(JSON.stringify(v[key]))])),run_id:process.env.GITHUB_RUN_ID??null,run_attempt:process.env.GITHUB_RUN_ATTEMPT??null};
 // Writes occur only after the existing quality gate passes; workflow commits all files together.
 for(const x of newGaps){atomic(p(root,x.path),x.bytes);atomic(p(root,x.path+'.receipt.json'),JSON.stringify(x.receipt,null,2)+'\n')}
 atomic(p(root,receiptPath(date)),JSON.stringify(accepted,null,2)+'\n');
 atomic(dest,payload);
 if(failed.length)atomic(failedDest,JSON.stringify(failed,null,2)+'\n');else if(fs.existsSync(failedDest))fs.unlinkSync(failedDest);
 return {ready:true,reason:'twse_official_fallback',date,added:built.added,quality:accepted.quality,receipt:receiptPath(date)};
}
module.exports={daysThrough,normalizeMarket,buildCandidate,avgStrict,actualOHLC,loadHistory,run};
if(require.main===module)run({date:process.argv[2]}).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack||e.message);process.exitCode=1});
