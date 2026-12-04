'use strict';
// Descriptive reference-month study, NOT point-in-time investment backtest.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const load=p=>{const b=fs.readFileSync(path.join(root,p));return {data:JSON.parse(b),sha256:crypto.createHash('sha256').update(b).digest('hex')}};
const h=load('public/data/finra-margin/history.json'),i=load('public/data/finra-margin/monthly-indices.json');
const aligned=new Set(i.data.aligned_months);
const shift=(m,n)=>{const [y,k]=m.split('-').map(Number),q=y*12+k-1+n;return Math.floor(q/12)+'-'+String(q%12+1).padStart(2,'0')};
const round=x=>Number.isFinite(x)?Number(x.toFixed(6)):null;
const thresholds=[null,20,30,40],horizons=[1,3,6],results={};
for(const [key,s] of Object.entries(i.data.series)){
 results[key]={};
 for(const horizon of horizons){
 const samples=h.data.rows.filter(x=>Number.isFinite(x.yoy_pct)).map(x=>{
 const months=Array.from({length:horizon+1},(_,j)=>shift(x.reference_month,j));
 if(!months.every(m=>aligned.has(m)&&Number.isFinite(s.months[m]?.close)&&s.months[m].close>0))return null;
 const prices=months.map(m=>s.months[m].close);let peak=prices[0],dd=0;
 for(const p of prices){peak=Math.max(peak,p);dd=Math.min(dd,p/peak-1)}
 return {month:x.reference_month,yoy:x.yoy_pct,ret:100*(prices.at(-1)/prices[0]-1),dd:100*dd};
 }).filter(Boolean);
 results[key][horizon]=thresholds.map(t=>{
 const p=samples.filter(x=>t===null||x.yoy>t),n=p.length;
 const mean=k=>n?round(p.reduce((s,x)=>s+x[k],0)/n):null;
 return {threshold:t,n,mean_return_pct:mean('ret'),down_pct:n?round(100*p.filter(x=>x.ret<0).length/n):null,mean_drawdown_pct:mean('dd'),worst_drawdown_pct:n?round(Math.min(...p.map(x=>x.dd))):null,drawdown_10_pct:n?round(100*p.filter(x=>x.dd<=-10).length/n):null};
 });
 }
}
const result={schema_version:1,status:'DESCRIPTIVE_ONLY',point_in_time_verified:false,method:'Strict YoY thresholds; overlapping monthly cohorts; entry at reference month end; price index returns, month-end peak-to-trough drawdown; no publication adjustment; no significance or causal claims.',sources:{finra_sha256:h.sha256,indices_sha256:i.sha256},latest_finra_month:h.data.rows.at(-1).reference_month,latest_index_month:i.data.aligned_months.at(-1),results};
const dest=path.join(root,'public/data/finra-margin/leverage-risk-study.json');fs.writeFileSync(dest,JSON.stringify(result,null,2)+'\n');console.log('PASS descriptive leverage study',Object.keys(results).length,'indices');
