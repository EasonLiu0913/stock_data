#!/usr/bin/env node
'use strict';
// Rebuild fixed historical research snapshot from a checked-out stock_data repository.
// Run manually: node scripts/build_kd_red_backtest.js. No workflow or schedule is created.
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {REGIMES,REGIME_RULE,classifyMarket}=require('./lib/market_regime');

function analyze(code,obj,dates,signalStart='20260101',regime=null,marketMap={}){
 const a=dates.map(d=>{const x=obj[d.slice(0,4)+'/'+d.slice(4,6)+'/'+d.slice(6)];if(!x)return null; const {open:o,high:h,low:l,price:c,volume:v}=x;return [o,h,l,c,v].every(z=>typeof z==='number'&&Number.isFinite(z)&&z>0)&&h>=Math.max(o,c)&&l<=Math.min(o,c)&&h>=l?{o,h,l,c,v}:null});
 const groups=['high_red','red','red_not_high','high_not_red','low_red','high_red_breakout','high_red_vol','high_red_first'];const hs=[1,3,5,10];
 let age=0,k=50,d=50,hi=0,lo=0,prevHi=0;const out={code,valid:a.filter(Boolean).length,first:a.findIndex(Boolean),last:a.findLastIndex(Boolean),signals:0,results:{},daily:{},months:{},rejects:0}; 
 function add(g,h,rr,day){const key=g+'_'+h; const r=out.results[key]??=[0,0,0,0,0,0,0]; const net=(1+rr)*(1-.001425-.003)/(1+.001425)-1; r[0]++;r[1]+=rr>0;r[2]+=net>0;r[3]+=rr;r[4]+=net;r[5]+=Math.max(net,0);r[6]+=Math.min(net,0); if(g==='high_red'||g==='red'||g==='red_not_high'){const m=out.months[day.slice(0,6)+'_'+key]??=[0,0,0,0];m[0]++;m[1]+=rr>0;m[2]+=net>0;m[3]+=net;const q=out.daily[day+'_'+key]??=[0,0,0];q[0]++;q[1]+=net>0;q[2]+=net;}}
 for(let i=0;i<a.length;i++){const x=a[i],p=a[i-1];if(!x||!p||Math.abs(x.o/p.c-1)>.12){age=x?1:0;k=d=50;hi=lo=prevHi=0;continue;}age++;if(age<9)continue;
 const nine=a.slice(i-8,i+1),max=Math.max(...nine.map(z=>z.h)),min=Math.min(...nine.map(z=>z.l));const rsv=max===min?50:100*(x.c-min)/(max-min);k=k*2/3+rsv/3;d=d*2/3+k/3;prevHi=hi;hi=k>80&&d>80?hi+1:0;lo=k<20&&d<20?lo+1:0;
 if(age<29||dates[i]<signalStart||(regime&&marketMap[dates[i]]!==regime))continue;const red=x.c>x.o,high=hi>=3;const gs=[];if(red){gs.push('red');gs.push(high?'high_red':'red_not_high');if(lo>=3)gs.push('low_red');if(high){if(prevHi<3)gs.push('high_red_first');if(x.c>Math.max(...a.slice(i-20,i).map(z=>z.h)))gs.push('high_red_breakout');if(x.v>=1.5*a.slice(i-5,i).reduce((s,z)=>s+z.v,0)/5)gs.push('high_red_vol')}}else if(high)gs.push('high_not_red');if(!gs.length)continue;out.signals++;
 for(const h of hs){if(i+h>=a.length)continue;const seq=a.slice(i+1,i+h+1);const e=seq[0],z=seq.at(-1);if(seq.some((v,j)=>!v||Math.abs(v.o/(j===0?x.c:seq[j-1].c)-1)>.12))continue;if(e.h===e.l&&e.o/x.c>=1.095){out.rejects++;continue;}const prev=h===1?x:seq.at(-2);if(z.h===z.l&&z.c/prev.c<=.905){out.rejects++;continue;}const rr=z.c/e.o-1;for(const g of gs)add(g,h,rr,dates[i]);}
 }
 return out;
}
function createRegimeStats(){return Object.fromEntries(Object.keys(REGIMES).map(g=>[g,{totals:{},months:{},stocks:[],days:0,rejected:0}]));}
function mergeRegimeStats(target,code,obj,dates,start,market,universe){function merge(a,b){for(const [k,v] of Object.entries(b)){const z=a[k]??=Array(v.length).fill(0);v.forEach((n,i)=>z[i]+=n)}}for(const g of Object.keys(REGIMES)){const x=analyze(code,obj,dates,start,g,market),a=target[g];merge(a.totals,x.results);merge(a.months,x.months);a.rejected+=x.rejects;if(x.results.high_red_5)a.stocks.push({code,name:universe[code].Name,industry:universe[code].Industry,stats:x.results.high_red_5});}}
function finalizeRegimeStats(target,totals,market,start,end){for(const g of Object.keys(REGIMES))target[g].days=Object.entries(market).filter(([d,v])=>d>=start&&d<=end&&v===g).length;for(const [key,arr] of Object.entries(totals))for(let i=0;i<arr.length;i++){const sum=Object.keys(REGIMES).reduce((s,g)=>s+(target[g].totals[key]?.[i]??0),0);if(Math.abs(sum-arr[i])>1e-7)throw Error('KD market partition mismatch '+key);}return target;}

function build(root){
 const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
 const universe=read('data_twse/twse_industry_Stock.json');
 const chart=read('data_twse_market_chart/market_chart.json').data,dates=chart.map(x=>x.date).sort(),market=classifyMarket(chart),regimes=createRegimeStats();
 if(new Set(dates).size!==dates.length)throw Error('Duplicate trading date');
 const totals={},daily={},months={},stocks=[];let rejects=0,valid=0,withSignals=0,latest='';
 function merge(a,b){for(const [key,v] of Object.entries(b)){const z=a[key]??=Array(v.length).fill(0);v.forEach((n,i)=>z[i]+=n)}}
 for(const code of Object.keys(universe).sort()){
  const data=read('data_history_sma/'+code+'.json'),x=analyze(code,data,dates);mergeRegimeStats(regimes,code,data,dates,'20260101',market,universe);
  merge(totals,x.results);merge(daily,x.daily);merge(months,x.months);
  rejects+=x.rejects;valid+=x.valid;withSignals+=x.signals>0;
  if(x.last>=0&&dates[x.last]>latest)latest=dates[x.last];
  if(x.results.high_red_5)stocks.push({code,name:universe[code].Name,industry:universe[code].Industry,stats:x.results.high_red_5});
 }
 const ds=Object.keys(daily).map(x=>x.slice(0,8)).sort();
 if(!ds.length)throw Error('No mature samples');
 const sha=execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
 return {schema_version:1,source_commit:sha,corporate_action_context:require('./lib/twse_corporate_actions').summarizeBacktestExposure(root,dates.filter(d=>d>='20260101'&&d<=latest),Object.keys(universe)),signal_start:ds[0],signal_end:ds.at(-1),price_last:latest,calendar_last:dates.at(-1),universe:Object.keys(universe).length,read:Object.keys(universe).length,with_signals:withSignals,valid_bars:valid,signal_days:new Set(ds).size,excluded_lock_cases:rejects,fees:{buy_rate:.001425,sell_rate:.001425,tax_rate:.003},totals,months,stocks,regime_rule:REGIME_RULE,regimes:finalizeRegimeStats(regimes,totals,market,'20260101',latest)};
}

function buildRecent(root){
 const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
 const universe=read('data_twse/twse_industry_Stock.json'),codes=Object.keys(universe).sort();
 const chartRows=read('data_twse_market_chart/market_chart.json').data,chart=chartRows.map(x=>x.date).sort(),market=classifyMarket(chartRows),regimes=createRegimeStats();
 const end=chart.at(-1),asDate=d=>new Date(Date.UTC(+d.slice(0,4),+d.slice(4,6)-1,+d.slice(6)));
 const ymd=d=>d.toISOString().slice(0,10).replaceAll('-','');
 const endDate=asDate(end),start=ymd(new Date(endDate.getTime()-29*86400000));
 const warm=ymd(new Date(Date.UTC(endDate.getUTCFullYear(),endDate.getUTCMonth()-4,1)));
 const dates=chart.filter(d=>d>=warm&&d<=end),series=Object.fromEntries(codes.map(c=>[c,{}])),coverage=[];
 const numeric=v=>typeof v==='number'?v:typeof v==='string'&&v.trim()?Number(v.replaceAll(',','')):NaN;
 for(const dt of dates){
  const file=read('data_fubon/fubon_'+dt+'_sma.json'),date=dt.slice(0,4)+'/'+dt.slice(4,6)+'/'+dt.slice(6);let count=0;
  for(const code of codes){const v=file[code]?.[date];if(!v)continue;
   const x={price:numeric(v.Price),open:numeric(v.Open),high:numeric(v.High),low:numeric(v.Low),volume:numeric(v.Volume)};
   if(Object.values(x).every(z=>Number.isFinite(z)&&z>0)&&x.high>=Math.max(x.open,x.price)&&x.low<=Math.min(x.open,x.price)){series[code][date]=x;count++;}
  }coverage.push([dt,count]);
 }
 const totals={},daily={},months={},stocks=[];let rejects=0,valid=0,withSignals=0;
 function merge(a,b){for(const [key,v] of Object.entries(b)){const z=a[key]??=Array(v.length).fill(0);v.forEach((n,i)=>z[i]+=n)}}
 for(const code of codes){const x=analyze(code,series[code],dates,start);mergeRegimeStats(regimes,code,series[code],dates,start,market,universe);merge(totals,x.results);merge(daily,x.daily);merge(months,x.months);rejects+=x.rejects;valid+=x.valid;withSignals+=x.signals>0;if(x.results.high_red_5)stocks.push({code,name:universe[code].Name,industry:universe[code].Industry,stats:x.results.high_red_5});}
 const ds=Object.keys(daily).map(x=>x.slice(0,8)).sort();if(!ds.length)throw Error('No mature recent samples');
 const sha=execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
 return {schema_version:1,source_commit:sha,corporate_action_context:require('./lib/twse_corporate_actions').summarizeBacktestExposure(root,dates.filter(d=>d>=start&&d<=end),codes),range_start:start,range_end:end,signal_start:ds[0],signal_end:ds.at(-1),price_last:end,calendar_last:end,universe:codes.length,read:codes.length,with_signals:withSignals,valid_bars:valid,signal_days:new Set(ds).size,excluded_lock_cases:rejects,fees:{buy_rate:.001425,sell_rate:.001425,tax_rate:.003},daily_files:coverage.length,coverage:coverage.filter(x=>x[0]>=start),mature_last:Object.fromEntries([1,3,5,10].map(h=>[h,dates.at(-1-h)])),totals,months,stocks,regime_rule:REGIME_RULE,regimes:finalizeRegimeStats(regimes,totals,market,start,end)};
}

if(require.main===module){
 const root=path.resolve(__dirname,'..'),result=build(root);
 result.recent=buildRecent(root);
 fs.writeFileSync(path.join(root,'public','kd-red-backtest-data.json'),JSON.stringify(result,null,2)+'\n');
 console.log(JSON.stringify({source_commit:result.source_commit,stocks:result.read,valid_bars:result.valid_bars,signal_end:result.signal_end,high_red_5:result.totals.high_red_5}));
}
module.exports={analyze,build,buildRecent};
