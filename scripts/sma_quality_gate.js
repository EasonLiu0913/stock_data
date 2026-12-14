'use strict';
// Temporary turnover-based policy. It is NOT a market-cap or Taiwan 50 constituent ranking.
const fs=require('node:fs');
const path=require('node:path');
const {validRow}=require('./sma_incremental_plan');
const POLICY='sma-v4.1-turnover-provisional';
const {rankImportantStocks}=require('./twse_important_stocks');
function evaluate({date,codes,data,market}){
 const key=date.slice(0,4)+'/'+date.slice(4,6)+'/'+date.slice(6);
 const universe=[...new Set(codes)];
 const missing=universe.filter(code=>!validRow(data[code]?.[key]));
 const base={policy:POLICY,date,total:universe.length,valid:universe.length-missing.length,missing,coverage:universe.length?(universe.length-missing.length)/universe.length:0};
 const reject=reason=>({...base,pass:false,reason});
 const ranking=rankImportantStocks({date,market});
 if(!ranking.ok)return reject(ranking.reason);
 if(universe.length<900)return reject('insufficient_official_universe');
 const {core,important}=ranking;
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
