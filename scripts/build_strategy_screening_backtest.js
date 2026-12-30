#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {REGIMES,REGIME_RULE,classifyMarket}=require('./lib/market_regime');

const S10_DEFS={
 ma_stack:{label:'均線多頭排列',rule:'收盤 > MA5 > MA20 > MA60（嚴格不等）；取連續有效日線重算均線。',type:'趨勢'},
 ma_pullback:{label:'多頭拉回 MA20',rule:'前一日 MA5 > MA20 > MA60；當日最低價觸及或跌破 MA20，收盤站回 MA20 且收紅 K。',type:'趨勢'},
 macd_cross:{label:'MACD 黃金交叉',rule:'MACD(12,26,9) DIF 由 ≤ DEA 轉為 > DEA；至少 60 個連續有效日線暖機。',type:'動能'},
 breakout20:{label:'20 日突破',rule:'當日收盤高於此前 20 個交易日的最高價（不含當日）。',type:'突破'},
 relative_strength:{label:'相對強勢 RS',rule:'連續 21 個有效日線，20 日價格報酬位居當日有效上市股前 10%；同分全納入，至少 500 檔可比較。',type:'動能'},
 rsi_rebound:{label:'RSI 超賣反彈',rule:'Wilder RSI(14) 由 ≤30 轉為 >30，至少 29 個連續有效日線暖機。',type:'反轉'},
 volume_breakout:{label:'放量突破',rule:'收盤突破此前 20 日最高價，且當日成交量 ≥ 前 20 日均量的 1.5 倍。',type:'量價'},
 bollinger_squeeze:{label:'布林通道收斂突破',rule:'前一日布林(20,2)帶寬不高於其前 60 個有效帶寬的第 20 百分位；當日收盤突破上軌且前日仍未突破。',type:'波動'},
 trust_streak:{label:'投信連續買超',rule:'官方投信日報連續 5 個交易日皆淨買超（>0）；未列出或缺資料不視為零或正值。',type:'籌碼'},
 dealer_streak:{label:'自營商自行買賣連買',rule:'官方自營商自行買賣連續 3 個交易日皆淨買超（>0）；排除避險，未列出不視為零。',type:'籌碼'}
};
const H=[1,3,5,10];
function finiteBar(v){return Array.isArray(v)&&v.length===5&&v.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>0)&&v[1]>=Math.max(v[0],v[3])&&v[2]<=Math.min(v[0],v[3])}
function signalsFor(a,trust,dealer){const n=a.length,signal=Array.from({length:n},()=>[]),rs=Array(n).fill(null),admissible=Array(n).fill(false);
 let age=0,ema12=0,ema26=0,dea=0,prevDiff=null,prevMa=null,prevRSI=null,avgGain=0,avgLoss=0,bb=[],trustRun=0,dealerRun=0;
 const sma=(i,k,field=3)=>a.slice(i-k+1,i+1).reduce((sum,v)=>sum+v[field],0)/k;
 for(let i=0;i<n;i++){const x=a[i],prev=a[i-1];trustRun=trust[i]>0?trustRun+1:0;dealerRun=dealer[i]>0?dealerRun+1:0;
  if(!x){age=0;prevDiff=prevMa=prevRSI=null;bb=[];continue}
  if(!prev||Math.abs(x[0]/prev[3]-1)>.12||age===0){age=1;ema12=ema26=x[3];dea=0;prevDiff=prevMa=prevRSI=null;avgGain=avgLoss=0;bb=[];}
  else{age++;ema12+=(x[3]-ema12)*2/13;ema26+=(x[3]-ema26)*2/27;}
  const diff=ema12-ema26;dea+=(diff-dea)*2/10;const osc=diff-dea;
  if(age>=60&&prevDiff!==null&&prevDiff<=0&&osc>0)signal[i].push('macd_cross');
  prevDiff=osc;
  if(age>=2){const change=x[3]-prev[3],gain=Math.max(change,0),loss=Math.max(-change,0);if(age<=15){avgGain+=gain/14;avgLoss+=loss/14;}else{avgGain=(13*avgGain+gain)/14;avgLoss=(13*avgLoss+loss)/14;}
   if(age>=15){const rsi=avgLoss===0?(avgGain===0?50:100):100-100/(1+avgGain/avgLoss);if(age>=29&&prevRSI!==null&&prevRSI<=30&&rsi>30)signal[i].push('rsi_rebound');prevRSI=rsi;}}
  let ma5=null,ma20=null,ma60=null;
  if(age>=5)ma5=sma(i,5);
  if(age>=20){ma20=sma(i,20);const var20=a.slice(i-19,i+1).reduce((s,v)=>s+(v[3]-ma20)**2,0)/20,upper=ma20+2*Math.sqrt(var20),width=4*Math.sqrt(var20)/ma20;
   if(bb.length>=61){const prior=bb.at(-1),historic=bb.slice(-61,-1).map(v=>v.width).sort((x,y)=>x-y);if(prior.width<=historic[Math.floor(.2*(historic.length-1))]&&prior.close<=prior.upper&&x[3]>upper)signal[i].push('bollinger_squeeze');}
   bb.push({width,upper,close:x[3]});if(bb.length>61)bb.shift();}
  if(age>=60){ma60=sma(i,60);if(x[3]>ma5&&ma5>ma20&&ma20>ma60)signal[i].push('ma_stack');if(prevMa&&prevMa[0]>prevMa[1]&&prevMa[1]>prevMa[2]&&x[2]<=ma20&&x[3]>ma20&&x[3]>x[0])signal[i].push('ma_pullback');}
  prevMa=ma60===null?null:[ma5,ma20,ma60];
  if(age>=21){const p20=a.slice(i-20,i),maxHigh=Math.max(...p20.map(v=>v[1])),avgVol=p20.reduce((s,v)=>s+v[4],0)/20;rs[i]=x[3]/a[i-20][3]-1;if(x[3]>maxHigh){signal[i].push('breakout20');if(x[4]>=1.5*avgVol)signal[i].push('volume_breakout');}}
  if(trustRun>=5)signal[i].push('trust_streak');
  if(dealerRun>=3)signal[i].push('dealer_streak');
  if(x[3]>x[0])signal[i].push('red');
  admissible[i]=true;
 }
 return {signal,rs,admissible};
}
function compute10(raw,hist,universe,sourceCommit,marketMap){const dates=raw.dates,codes=Object.keys(universe).sort(),n=dates.length,end=dates.at(-1),recentStart=(()=>{const t=new Date(end.slice(0,4)+'-'+end.slice(4,6)+'-'+end.slice(6)+'T00:00:00Z');t.setUTCDate(t.getUTCDate()-29);return t.toISOString().slice(0,10).replaceAll('-','')})();
 const per={},rank=Array.from({length:n},()=>[]),coverage=dates.map(d=>[d,0,0,0,0]),diagnostics={daily:0,historyFallback:0,overlap:0,priceConflict:0,volumeConflict:0};
 for(const code of codes){const a=[],trust=[],dealer=[];for(let i=0;i<n;i++){const d=dates[i],r=raw.series[d]??[{}, {}, {}],daily=r[0][code],historical=hist[code]?.[d],hasD=finiteBar(daily),hasH=finiteBar(historical);
    if(hasD&&hasH){diagnostics.overlap++;if(daily.slice(0,4).some((v,j)=>Math.abs(v-historical[j])>1e-6))diagnostics.priceConflict++;if(Math.abs(daily[4]-historical[4])>1e-6)diagnostics.volumeConflict++;}
    const x=hasD?daily:hasH?historical:null;if(hasD)diagnostics.daily++;else if(hasH)diagnostics.historyFallback++;a.push(x);if(x)coverage[i][1]++;
    const t=r[1][code],b=r[2][code];trust.push(Number.isFinite(t)?t:null);dealer.push(Number.isFinite(b)?b:null);if(Number.isFinite(t))coverage[i][2]++;if(Number.isFinite(b))coverage[i][3]++;
   }const p=signalsFor(a,trust,dealer);per[code]={a,...p};for(let i=0;i<n;i++)if(Number.isFinite(p.rs[i]))rank[i].push([code,p.rs[i]]);
 }
 for(let i=0;i<n;i++){const r=rank[i];coverage[i][4]=r.length;if(r.length<500)continue;r.sort((a,b)=>b[1]-a[1]);const cut=r[Math.ceil(r.length*.1)-1][1];for(const [c,v] of r){if(v<cut)break;per[c].signal[i].push('relative_strength');}}
 const base=[{id:'full',start:'20260101'},{id:'recent',start:recentStart}];const windows=[...base,...base.flatMap(w=>Object.keys(REGIMES).map(regime=>({id:w.id+'_'+regime,start:w.start,regime})))];
 const summaries=Object.fromEntries(windows.map(w=>[w.id,{totals:{},months:{},stockStats:{},first:{},last:{},sets:{},rejects:0}]));
 function add(s,g,h,rr,d,code){const key=g+'_'+h,arr=s.totals[key]??=[0,0,0,0,0,0,0],net=(1+rr)*(1-.001425-.003)/(1+.001425)-1;
  function upd(a){a[0]++;a[1]+=rr>0;a[2]+=net>0;a[3]+=rr;a[4]+=net;a[5]+=Math.max(net,0);a[6]+=Math.min(net,0);}
  upd(arr);const month=s.months[d.slice(0,6)+'_'+key]??=[0,0,0,0];month[0]++;month[1]+=rr>0;month[2]+=net>0;month[3]+=net;
  if(h===5&&g!=='red'){const st=(s.stockStats[g]??={})[code]??=[0,0,0,0,0,0,0];upd(st);}
  s.first[key]=s.first[key]&&s.first[key]<d?s.first[key]:d;s.last[key]=s.last[key]&&s.last[key]>d?s.last[key]:d;
  const unique=s.sets[key]??={stocks:new Set(),dates:new Set()};unique.stocks.add(code);unique.dates.add(d);
 }
 for(const code of codes){const {a,signal}=per[code];for(let i=0;i<n;i++){if(dates[i]<'20260101'||!a[i]||!signal[i].length)continue;const targets=windows.filter(w=>dates[i]>=w.start&&(!w.regime||marketMap[dates[i]]===w.regime)).map(w=>summaries[w.id]);for(const h of H){if(i+h>=n)continue;const seq=a.slice(i+1,i+h+1),entry=seq[0],exit=seq.at(-1);if(seq.some((v,j)=>!v||Math.abs(v[0]/(j===0?a[i][3]:seq[j-1][3])-1)>.12))continue;const prev=h===1?a[i]:seq.at(-2);if(entry[1]===entry[2]&&entry[0]/a[i][3]>=1.095||exit[1]===exit[2]&&exit[3]/prev[3]<=.905){for(const s of targets)s.rejects++;continue;}const rr=exit[3]/entry[0]-1;for(const s of targets)for(const g of signal[i])add(s,g,h,rr,dates[i],code);}}}
 const result={schema_version:1,source_commit:sourceCommit,universe:codes.length,source_dates:dates.length,first_source:dates[0],last_source:end,coverage,diagnostics,source_errors:raw.errors,definitions:S10_DEFS,fees:{buy_rate:.001425,sell_rate:.001425,tax_rate:.003},windows:{}};
 for(const w of windows){const s=summaries[w.id],stocks={};for(const g of Object.keys(S10_DEFS)){stocks[g]=Object.entries(s.stockStats[g]??{}).map(([code,stats])=>({code,name:universe[code].Name,industry:universe[code].Industry,stats})).sort((a,b)=>a.code.localeCompare(b.code));}
  result.windows[w.id]={range_start:w.start,range_end:end,totals:s.totals,months:s.months,stocks,first:s.first,last:s.last,distinct:Object.fromEntries(Object.entries(s.sets).map(([k,v])=>[k,{stocks:v.stocks.size,dates:v.dates.size}])),excluded:s.rejects,mature_last:Object.fromEntries(H.map(h=>[h,dates.at(-1-h)]))};
 }
 return result;
}

const numeric=x=>x==null||String(x).trim()===''?NaN:Number(String(x).replaceAll(',','').trim());
function parseFlow(p,d,kind,set){
 if(!p||p.date!==d||p.stat!=='OK'||!Array.isArray(p.fields)||!Array.isArray(p.data)||Number(p.total)!==p.data.length)throw Error('invalid official report');
 const ci=p.fields.indexOf('證券代號');let bi=kind==='trust'?p.fields.indexOf('買進股數'):kind==='dealer'?p.groups?.find(x=>/自行買賣/.test(x.title))?.start:p.fields.indexOf(kind==='t86_self'?'自營商買進股數(自行買賣)':'投信買進股數');
 if(ci<0||!Number.isInteger(bi)||bi<0)throw Error('missing columns');
 if(kind==='trust'||kind==='dealer'){if(p.fields[bi]!=='買進股數'||p.fields[bi+1]!=='賣出股數'||p.fields[bi+2]!=='買賣超股數')throw Error('bad split columns')}
 else{const fields=kind==='t86_self'?['自營商買進股數(自行買賣)','自營商賣出股數(自行買賣)','自營商買賣超股數(自行買賣)']:['投信買進股數','投信賣出股數','投信買賣超股數'];if(fields.some((x,i)=>p.fields[bi+i]!==x))throw Error('bad T86 columns')}
 const m={};for(const row of p.data){const code=String(row[ci]??'').trim();if(!set.has(code))continue;const [a,b,n]=row.slice(bi,bi+3).map(numeric);if(![a,b,n].every(Number.isSafeInteger)||a<0||b<0||a-b!==n||code in m)throw Error('invalid flow arithmetic '+code);m[code]=n;}
 if(Object.keys(m).length<30)throw Error('low flow coverage');return m;
}
function build(root){const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8')),universe=read('data_twse/twse_industry_Stock.json'),codes=Object.keys(universe).sort(),set=new Set(codes),dates=read('data_twse_market_chart/market_chart.json').data.map(x=>x.date).filter(x=>x>='20251202').sort(),series={},errors=[],hist={};
 for(const code of codes){const d=read('data_history_sma/'+code+'.json'),o={};for(const [dt,x] of Object.entries(d)){const date=dt.replaceAll('/','');if(!/^20\d{6}$/.test(date))continue;const v=[x.open,x.high,x.low,x.price,x.volume];if(finiteBar(v))o[date]=v;}hist[code]=o;}
 for(const date of dates){const key=date.slice(0,4)+'/'+date.slice(4,6)+'/'+date.slice(6),price={},err=[];let trust={},dealer={},tError,bError;
  try{const p=read('data_fubon/fubon_'+date+'_sma.json');for(const code of codes){const x=p[code]?.[key];if(!x)continue;const v=[x.Open,x.High,x.Low,x.Price,x.Volume].map(numeric);if(finiteBar(v))price[code]=v;}}catch(e){err.push('price: '+e.message)}
  try{trust=parseFlow(read('data_twse_investment_trust/'+date+'_twse_investment_trust.json'),date,'trust',set)}catch(e){tError=e.message}
  try{dealer=parseFlow(read('data_twse_dealers/'+date+'_twse_dealers.json'),date,'dealer',set)}catch(e){bError=e.message}
  if(tError||bError){try{const t=read('data_twse_institutional_investors/'+date+'_twse_institutional_investors.json');if(tError){trust=parseFlow(t,date,'t86_trust',set);tError=null}if(bError){dealer=parseFlow(t,date,'t86_self',set);bError=null}}catch(e){err.push('T86: '+e.message)}}
  if(tError)err.push('trust: '+tError);if(bError)err.push('dealer: '+bError);if(err.length)errors.push([date,err]);series[date]=[price,trust,dealer];}
 const sha=execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),market=classifyMarket(read('data_twse_market_chart/market_chart.json').data);const result=partitionRegimes(compute10({dates,series,errors},hist,universe,sha,market),market);result.common.corporate_action_context=require('./lib/twse_corporate_actions').summarizeBacktestExposure(root,dates.filter(d=>d>='20260101'),codes);return result;
}
function partitionRegimes(r,market){const market_counts={};for(const p of ['full','recent']){const w=r.windows[p];market_counts[p]=Object.fromEntries(Object.keys(REGIMES).map(g=>[g,Object.entries(market).filter(([d,v])=>d>=w.range_start&&d<=w.range_end&&v===g).length]));for(const [key,arr] of Object.entries(w.totals))for(let i=0;i<arr.length;i++){const sum=Object.keys(REGIMES).reduce((s,g)=>s+(r.windows[p+'_'+g].totals[key]?.[i]??0),0);if(Math.abs(sum-arr[i])>1e-7)throw Error('market partition mismatch '+p+' '+key);}}const common={...r,regime_rule:REGIME_RULE,market_counts,market_source_commit:r.source_commit,market_dates:Object.fromEntries(Object.entries(market).filter(([d])=>d>='20260101'&&d<=r.last_source)),windows:{full:r.windows.full,recent:r.windows.recent}};const partitions={};for(const g of Object.keys(REGIMES))partitions[g]={schema_version:1,regime:g,source_commit:r.source_commit,windows:{full:r.windows['full_'+g],recent:r.windows['recent_'+g]}};return {common,partitions};}
if(require.main===module){const root=path.resolve(__dirname,'..'),result=build(root);fs.writeFileSync(path.join(root,'public','strategy-screening-backtest-data.json'),JSON.stringify(result.common)+'\n');for(const [g,v] of Object.entries(result.partitions))fs.writeFileSync(path.join(root,'public','strategy-screening-backtest-'+g+'.json'),JSON.stringify(v)+'\n');console.log(JSON.stringify({source:result.common.source_commit,universe:result.common.universe,last:result.common.last_source,errors:result.common.source_errors.length}));}
module.exports={S10_DEFS,signalsFor,compute10,parseFlow,partitionRegimes,build};
