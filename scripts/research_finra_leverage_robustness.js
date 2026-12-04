'use strict';
// Descriptive sensitivity only. Assumed month-end delays are NOT actual publication dates.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),dir='public/data/finra-margin/';
function load(name){const b=fs.readFileSync(path.join(root,dir+name));return {data:JSON.parse(b),sha256:crypto.createHash('sha256').update(b).digest('hex')}}
const h=load('history.json'),i=load('monthly-indices.json'),aligned=new Set(i.data.aligned_months);
function shift(m,n){const [y,k]=m.split('-').map(Number),q=y*12+k-1+n;return Math.floor(q/12)+'-'+String(q%12+1).padStart(2,'0')}
function stats(p){const n=p.length;return {n,mean_return_pct:n?p.reduce((s,x)=>s+x.ret,0)/n:null,down_pct:n?100*p.filter(x=>x.ret<0).length/n:null,drawdown_10_pct:n?100*p.filter(x=>x.dd<=-10).length/n:null}}
function groups(a){return {at_most_30:stats(a.filter(x=>x.y<=30)),over_30:stats(a.filter(x=>x.y>30)),over_40:stats(a.filter(x=>x.y>40))}}
const results={};
for(const [key,s] of Object.entries(i.data.series)){
 results[key]={};
 for(const delay of [0,1,2]){
 const samples=h.data.rows.filter(x=>Number.isFinite(x.yoy_pct)).map(x=>{
 const months=Array.from({length:7},(_,j)=>shift(x.reference_month,j+delay));
 if(!months.every(m=>aligned.has(m)&&Number.isFinite(s.months[m]?.close)&&s.months[m].close>0))return null;
 const p=months.map(m=>s.months[m].close);let peak=p[0],dd=0;
 for(const v of p){peak=Math.max(peak,v);dd=Math.min(dd,v/peak-1)}
 return {month:x.reference_month,y:x.yoy_pct,ret:100*(p[6]/p[0]-1),dd:100*dd,start:months[0],end:months[6]};
 }).filter(Boolean);
 results[key][delay]={all:groups(samples),exclude_bubble_signal_months:groups(samples.filter(x=>x.month<'1999-01'||x.month>'2002-12')),exclude_bubble_overlapping_windows:groups(samples.filter(x=>x.end<'1999-01'||x.month>'2002-12')),eras:[['1998-01','2008-01'],['2008-01','2018-01'],['2018-01','2030-01']].map(([start,end])=>({start,end_exclusive:end,groups:groups(samples.filter(x=>x.month>=start&&x.month<end))})),nonoverlap_phases:Array.from({length:6},(_,phase)=>({phase,groups:groups(samples.filter(x=>(Number(x.month.slice(5))-1)%6===phase))}))};
 }
}
const output={schema_version:1,status:'DESCRIPTIVE_ONLY',point_in_time_verified:false,horizon_months:6,delays_months:[0,1,2],method:'Reference month plus assumed delay to entry month end; six month price return and month-end drawdown. Nonoverlap phases evaluated separately, not independent across phases. Era boundaries refer to signal dates. Thresholds chosen in exploratory research; no formal out-of-sample or significance claim.',sources:{finra_sha256:h.sha256,indices_sha256:i.sha256},results};
fs.writeFileSync(path.join(root,dir+'leverage-robustness-study.json'),JSON.stringify(output,null,2)+'\n');
console.log('PASS descriptive robustness study',Object.keys(results).length,'indices');
