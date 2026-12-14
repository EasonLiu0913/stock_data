'use strict';
// Temporary turnover-based policy. It is NOT a market-cap or Taiwan 50 constituent ranking.
const fs=require('node:fs');
const path=require('node:path');
const {validRow}=require('./sma_incremental_plan');
const POLICY='sma-v4.1-turnover-provisional';
const SENTINELS=['1101','2330','2317','2882'];
function evaluate({date,codes,data,market}){
 const key=date.slice(0,4)+'/'+date.slice(4,6)+'/'+date.slice(6);
 const universe=[...new Set(codes)];
 const missing=universe.filter(code=>!validRow(data[code]?.[key]));
 const base={policy:POLICY,date,total:universe.length,valid:universe.length-missing.length,missing,coverage:universe.length?(universe.length-missing.length)/universe.length:0};
 const reject=reason=>({...base,pass:false,reason});
 if(!/^20\d{6}$/.test(date)||market?.date!==date||market.stat!=='OK')return reject('missing_or_wrong_date_official_market');
 const t=market.tables?.find(t=>t.fields?.includes('證券代號')&&t.fields?.includes('成交金額'));
 if(!t||!Array.isArray(t.data))return reject('missing_official_turnover_table');
 const codeIdx=t.fields.indexOf('證券代號'),moneyIdx=t.fields.indexOf('成交金額');
 const ordinary=t.data.filter(r=>/^[1-9]\d{3}$/.test(String(r[codeIdx])));
 const seen=new Set(),rank=[];
 for(const r of ordinary){
  const code=String(r[codeIdx]),raw=String(r[moneyIdx]).replaceAll(',','');
  if(seen.has(code)||!/^\d+$/.test(raw))return reject('invalid_official_rank_rows');
  seen.add(code);rank.push({code,amount:Number(raw)});
 }
 if(rank.length<900||universe.length<900)return reject('insufficient_official_universe');
 rank.sort((a,b)=>b.amount-a.amount||a.code.localeCompare(b.code));
 const core=[...new Set([...SENTINELS,...rank.slice(0,50).map(r=>r.code)])];
 const important=[...new Set([...core,...rank.slice(0,200).map(r=>r.code)])];
 const coreMissing=core.filter(code=>!validRow(data[code]?.[key]));
 const importantMissing=important.filter(code=>!validRow(data[code]?.[key]));
 const importantCoverage=(important.length-importantMissing.length)/important.length;
 // Ranking uses same-day official TWSE turnover only. Operational denominator uses crawler CSV;
 // historical universe membership is not certified point-in-time by this provisional policy.
 return {...base,source:'data_twse_mi_index/'+date+'_twse_mi_index.json',universe_source:'data_twse/twse_industry.csv',historical_universe_pit_verified:false,core,important,core_missing:coreMissing,important_missing:importantMissing,important_coverage:importantCoverage,pass:base.coverage>=.95&&coreMissing.length===0&&importantCoverage>=.98};
}
function readGate(root,date,codes,data){
 const file=path.join(root,'data_twse_mi_index',date+'_twse_mi_index.json');
 let market=null;
 if(fs.existsSync(file))market=JSON.parse(fs.readFileSync(file,'utf8'));
 return evaluate({date,codes,data,market});
}
module.exports={evaluate,readGate,POLICY};
