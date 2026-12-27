#!/usr/bin/env node
'use strict';
// Production candidate generator + actual browser evaluate(), with historical minute-open proxy.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const prod=require('./build_rs_deep_pullback.js'),live=require('../public/early-rise-live.js');
const CAP=100,EPS=1e-8,M=60000,MINUTES=265;
const RULES={base:'現行15分確認（不含盤中RS）',rvol12:'現行15分確認＋前20日同時段累計量≥1.2倍',rvol15:'現行15分確認＋前20日同時段累計量≥1.5倍',estimated_rs:'對照：額外要求盤前RS估算觸發價（非重新排名）'};
function candidates(p){return p.stocks.filter(s=>Number.isFinite(s.required_rise_pct)&&s.required_rise_pct<=5+EPS&&s.avg_volume20_lots>=2000&&s.trigger_price<=Math.min(CAP,s.price_ceiling)+EPS);}
function valid(b){return Array.isArray(b)&&b.length===5&&b.every(x=>Number.isFinite(x)&&x>0)&&b[1]>=Math.max(b[0],b[3])&&b[2]<=Math.min(b[0],b[3]);}
function makePlans(root,source,start,end){
 const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
 const universe=read('data_twse/twse_industry_Stock.json'),market=read('data_twse_market_chart/market_chart.json'),calendar=read('config/twse_non_trading_days.json');
 const dates=market.data.map(x=>x.date).sort(),first=dates.indexOf(start),last=dates.indexOf(end);
 assert(first>=260&&last+2<dates.length,'insufficient date history or forward exit');
 const needed=dates.slice(first-260,last+3),set=new Set(needed),daily={},hist={};
 for(const d of needed){const p='data_fubon/fubon_'+d+'_sma.json';if(fs.existsSync(path.join(root,p)))daily[d]=prod.normalizeDaily(read(p),d,universe);}
 for(const c of Object.keys(universe)){const p='data_history_sma/'+c+'.json';if(!fs.existsSync(path.join(root,p)))continue;
  hist[c]={};for(const [k,x] of Object.entries(read(p))){const d=k.replaceAll('/',''),b=[x.open,x.high,x.low,x.price,x.volume];if(set.has(d)&&valid(b))hist[c][d]=b;}
 }
 const result={source_commit:source,date_range:[start,end],warmup_start:dates[first-20],dates:dates.slice(first-20,last+1),days:{}};
 const bar=(c,d)=>daily[d]?.[c]?.bar??hist[c]?.[d];
 for(let i=first;i<=last;i++){
  const target=dates[i],base=dates[i-1],record={base_date:base,plans:{},status:'unavailable'};
  result.days[target]=record;
  try{
   const r=prod.buildRS({dates:dates.slice(i-260,i),universe,daily,hist,market:{data:market.data.filter(x=>x.date<=base)},flow:null,sourceCommit:source,generatedAt:base,calendar});
   assert.equal(r.price_date,base,'no exact prior trading day snapshot');assert.equal(r.early_rise.potential.target_date,target,'actual next trading date mismatch');
   const list=candidates(r.early_rise.potential);record.candidate_count=list.length;record.regime=r.market.regime;record.deep=r.market.regime==='bear'&&r.market.drawdown60<=-20;record.status=list.length>live.LIMIT?'over_monitor_limit':'ready';
   if(record.status!=='ready')continue;
   for(const s of list){
    const a=bar(s.code,base),b=bar(s.code,target),c=bar(s.code,dates[i+1]),z=bar(s.code,dates[i+2]);
    const cont=(x,y)=>valid(x)&&valid(y)&&Math.abs(y[0]/x[3]-1)<=.12;
    const sell=cont(a,b)&&cont(b,c)&&cont(c,z)&&!(z[1]===z[2]&&z[3]/c[3]<=.905)?z[3]:null;
    record.plans[s.code]={stock:s,exit_close:sell};
   }
  }catch(e){record.error=String(e.message).slice(0,200);record.status='unavailable';}
  console.error(target,record.status,record.candidate_count??0);
 }
 return result;
}
function replay(stock,target,mins,ref){
 const cap=Math.min(CAP,stock.price_ceiling),bounds=live.band(stock,cap),strictStock={...stock,ma5_min_price:Math.max(stock.ma5_min_price,stock.trigger_price)};
 const buys={},signals={},closed=[],pending={};
 if(!bounds||!Object.keys(mins).length)return {buys,signals};
 const day=target.slice(0,4)+'-'+target.slice(4,6)+'-'+target.slice(6),start=Date.parse(day+'T09:00:00+08:00');
 const iso=m=>new Date(start+m*M).toISOString();
 let cum=0,dayOpen=null;
 const observe=(s,partial,now)=>live.evaluate({symbol:s.code,date:day,type:'EQUITY',market:'TSE',data:[...closed,partial]},s,cap,target,now);
 for(let m=0;m<MINUTES;m++){
  const b=mins[m];if(!valid(b)){for(const k of Object.keys(pending))delete pending[k];continue;}
  if(dayOpen===null)dayOpen=b[0];
  // Historical bar's first trade is a proxy for the price available at this minute's +5s poll.
  // No final OHLC or full-minute volume from the current bar enters evaluate().
  const partial={date:iso(m),open:b[0],high:b[0],low:b[0],close:b[0],volume:1};
  const now=start+m*M+5000,ready=observe(stock,partial,now).ready===true;
  const strict=observe(strictStock,partial,now).ready===true;
  const rvol=m>0&&ref&&ref[m-1]>0?cum/ref[m-1]:null;
  const flags={base:ready,rvol12:ready&&rvol!==null&&rvol>=1.2-EPS,rvol15:ready&&rvol!==null&&rvol>=1.5-EPS,estimated_rs:strict};
  for(const k of Object.keys(RULES)){
   if(flags[k]&&signals[k]===undefined)signals[k]=m;
   // Entry at the following minute open; require current live eligibility too, avoid stale/invalid/near-limit fills.
   if(pending[k]===m-1&&flags[k]&&buys[k]===undefined&&b[0]/stock.close<1.095&&Math.abs(dayOpen/stock.close-1)<=.12)buys[k]=b[0];
   if(flags[k])pending[k]=m;else delete pending[k];
  }
  closed.push({date:iso(m),open:b[0],high:b[1],low:b[2],close:b[3],volume:b[4]});cum+=b[4];
 }
 return {buys,signals};
}
if(require.main===module){
 if(process.argv[2]==='plans'){let [root,source,start,end,out]=process.argv.slice(3);fs.writeFileSync(out,JSON.stringify(makePlans(root,source,start,end)));}
 else if(process.argv[2]==='replay'){const entries=JSON.parse(fs.readFileSync(0,'utf8'));process.stdout.write(JSON.stringify(entries.map(e=>replay(e.stock,e.date,e.mins,e.ref))));}
 else throw Error('plans or replay required');
}
module.exports={candidates,replay,RULES};
