/* Browser-only session: never persist credentials or licensed live quotes. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.EarlyRiseLive=factory();})(typeof window==='undefined'?this:window,function(){
'use strict';
const M=60000,EPS=1e-8,LIMIT=45,URL='https://api.fugle.tw/marketdata/v1.0/stock/intraday/candles/';
function clock(t){const d=new Date(t+8*3600000);return {date:d.toISOString().slice(0,10).replaceAll('-',''),minute:d.getUTCHours()*60+d.getUTCMinutes()};}
function session(target,t){if(!/^20\d{6}$/.test(target||'')||!Number.isFinite(t))return 'invalid';const c=clock(t);if(c.date!==target)return c.date<target?'future':'expired';if(c.minute<540)return 'preopen';if(c.minute>=805)return 'closed';return 'open';}
function nextTick(p){const t=p<10?.01:p<50?.05:p<100?.1:p<500?.5:p<1000?1:5;return Number(((Math.floor(p/t+EPS)+1)*t).toFixed(4));}
function band(s,cap){const values=[s.close,s.ma5_min_price,s.rsi_min_price,s.rsi_max_price,s.drawdown_max_price,s.return20_max_price];if(!values.every(x=>Number.isFinite(x)&&x>0)||!(cap>0))return null;const low=Math.max(nextTick(s.close),s.ma5_min_price,s.rsi_min_price),high=Math.min(cap,s.rsi_max_price,s.drawdown_max_price,s.return20_max_price);return low<=high+EPS?{low,high}:null;}
function validBar(b){return b&&[b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)&&b.volume>0&&b.low>0&&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close);}
function evaluate(payload,s,cap,target,now){
 const bounds=band(s,cap);if(!bounds||session(target,now)!=='open')return {state:'無有效區間／非交易時段',streak:0,checkedAt:now};
 if(String(payload?.symbol)!==String(s.code)||String(payload?.date||'').replaceAll('-','')!==target||!Array.isArray(payload?.data)||payload.type!=='EQUITY'||payload.market!=='TSE')throw Error('行情日期或股票代號不符');
 const bars=new Map(),cur=Math.floor(now/M)*M,lastDone=Math.floor((now-5000)/M)*M-M;
 for(const b of payload.data){const t=Date.parse(b.date);if(!Number.isFinite(t)||t%M!==0||clock(t).date!==target)throw Error('分鐘K 時間不符');const c=clock(t);if(c.minute<540||c.minute>=805||t>cur)continue;if(bars.has(t)||!validBar(b))throw Error('分鐘K 重複或資料不完整');bars.set(t,b);}
 const list=[...bars].sort((a,b)=>a[0]-b[0]);if(!list.length)return {state:'尚無成交',streak:0,checkedAt:now};
 const open=list[0][1].open,qualifies=b=>!!b&&b.close>=bounds.low-EPS&&b.close<=bounds.high+EPS&&b.close>open+EPS;
 let streak=0;for(let t=lastDone;qualifies(bars.get(t));t-=M)streak++;
 const [latestTime,latest]=list.at(-1),current=latestTime===cur,liveOK=current&&qualifies(latest);
 let state;if(streak>=15&&liveOK)state='已達成';else if(streak>=15&&current)state='15 分已滿，現價失效';else if(streak>=15)state='15 分已滿，等新成交';else if(!current&&latestTime<lastDone)state='無新成交／連續中斷';else if(current&&!liveOK)state='目前未達標';else state=streak?'連續確認中':'等待條件';
 // Effective progress drops to zero if the newest traded price breaks a condition.
 const ready=streak>=15&&liveOK,progress=qualifies(latest)?Math.min(streak,15):0;
 const trigger=Math.max(bounds.low,nextTick(open));
 const distance=trigger>bounds.high+EPS?Infinity:Math.max(0,trigger-latest.close,latest.close-bounds.high)/latest.close;
 return {price:latest.close,priceAt:latestTime,open,streak:Math.min(streak,15),progress,distance,state,ready,partial:current,checkedAt:now};
}
// Ready first, then effective completed minutes, then price proximity. Missing data goes last.
function compareProgress(a,b){const n=v=>Number.isFinite(v?.progress)?v.progress:-1,d=v=>Number.isFinite(v?.distance)?v.distance:Infinity;return Number(!!b?.ready)-Number(!!a?.ready)||n(b)-n(a)||(d(a)===d(b)?0:d(a)<d(b)?-1:1);}
function retryAt(header,now){const v=Number(header);const t=header&&Number.isFinite(v)?now+v*1000:Date.parse(header||'');return Math.max(now+60000,Number.isFinite(t)?t:now+60000);}
function createMonitor({getRows,getTarget,onChange,fetcher=fetch,now=()=>Date.now(),isHidden=()=>false,setTimer=setTimeout,clearTimer=clearTimeout}){
 let active=false,key='',timer=null,generation=0,abort=null,requests=[],blockedUntil=0,results=new Map(),message='盤中模式尚未開啟。';
 const emit=()=>onChange({active,message,results:new Map(results)});
 function stop(reason='已停止盤中更新。'){active=false;generation++;key='';if(timer!==null)clearTimer(timer);timer=null;abort?.abort();abort=null;results.clear();message=reason;emit();}
 function schedule(delay){if(timer!==null)clearTimer(timer);if(active)timer=setTimer(()=>{timer=null;void poll();},Math.max(0,delay));}
 function next(){const t=now();schedule(Math.floor(t/M)*M+M+5000-t);}
 function start(privateKey){
  if(active)return;
  const status=session(getTarget(),now());
  if(!['preopen','open'].includes(status)){message='觀察交易日尚未開盤或已過期，未送出行情請求。';emit();return;}
  if(typeof privateKey!=='string'||!privateKey.trim()){message='請先輸入自己的富果行情 API Key。';emit();return;}
  const n=getRows().length;if(!n||n>LIMIT){message='請先篩選 1～'+LIMIT+' 檔潛力股，再開啟。';emit();return;}
  key=privateKey.trim();active=true;generation++;message='盤中模式已開啟。';emit();void poll();
 }
 async function poll(){
  if(!active||abort)return;const status=session(getTarget(),now());
  if(!['preopen','open'].includes(status)){stop('當日監控結束，已清除行情與金鑰。');return;}
  if(status==='preopen'){message='等待觀察日 09:00 開盤。';emit();next();return;}
  if(isHidden()){results.clear();message='分頁未在前景，暫停更新；返回後重新確認。';emit();next();return;}
  if(now()<blockedUntil){results.clear();message='富果額度暫時不足，等待冷卻後重查。';emit();next();return;}
  if(now()%M<5000){schedule(5000-now()%M);return;}
  const rows=getRows(),target=getTarget();
  if(!rows.length||rows.length>LIMIT){results.clear();message='目前 '+rows.length+' 檔，請將篩選縮至 1～'+LIMIT+' 檔。';emit();next();return;}
  requests=requests.filter(t=>now()-t<60000);
  if(requests.length+rows.length>LIMIT){message='本分鐘已達安全查詢額度，等待下一輪。';emit();next();return;}
  const currentGen=generation,controller=new AbortController();abort=controller;let halted=false,ok=0;
  results.clear();message='正在查詢 '+rows.length+' 檔的分K…';emit();
  const runOne=async ({stock:s,cap})=>{
   if(!active||generation!==currentGen||halted||isHidden()||session(target,now())!=='open')return;
   if(!/^[0-9A-Z]{4,6}$/.test(String(s.code))||!band(s,cap)){results.set(s.code,{cap,state:'無有效價格區間',streak:0,checkedAt:now()});return;}
   // Budget applies across stop/start and all requests in this tab.
   requests=requests.filter(t=>now()-t<60000);
   if(requests.length>=LIMIT){halted=true;return;}
   requests.push(now());
   try{
    const response=await fetcher(URL+encodeURIComponent(s.code)+'?timeframe=1',{headers:{'X-API-KEY':key},method:'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])});
    if(!active||generation!==currentGen||isHidden())return;
    if(response.status===401||response.status===403){halted=true;stop('富果拒絕存取，已停止並清除金鑰。請確認行情方案與 API Key。');return;}
    if(response.status===429){halted=true;blockedUntil=retryAt(response.headers.get('Retry-After'),now());controller.abort();results.clear();message='富果 API 額度暫滿，等待冷卻。';emit();return;}
    if(!response.ok)throw Error('HTTP '+response.status);
    const data=await response.json();if(!active||generation!==currentGen||halted||isHidden())return;
    const result=evaluate(data,s,cap,target,now());results.set(s.code,{...result,cap});ok++;
   }catch{if(active&&generation===currentGen&&!halted)results.set(s.code,{cap,state:'行情讀取失敗，不計時',streak:0,checkedAt:now()});}
  };
  try{for(let i=0;i<rows.length&&active&&generation===currentGen&&!halted;i+=4)await Promise.all(rows.slice(i,i+4).map(runOne));}
  finally{if(abort===controller)abort=null;if(active&&generation===currentGen){if(!halted)message='本輪已更新 '+ok+' / '+rows.length+' 檔（每分鐘重新確認）。';emit();next();}}
 }
 function visibilityChanged(){if(!active)return;if(isHidden()){results.clear();message='分頁暫停，返回後重新確認。';emit();}else if(!abort){if(timer!==null)clearTimer(timer);timer=null;void poll();}}
 return {start,stop,visibilityChanged};
}
return {LIMIT,clock,session,band,evaluate,retryAt,createMonitor,nextTick,compareProgress};
});
