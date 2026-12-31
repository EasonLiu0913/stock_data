#!/usr/bin/env node
'use strict';
// TWSE-derived legacy-compatible ranking files. All arithmetic before display rounding.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'..');
const START='20261230', PERIODS=[1,2,3,4,5,10,20,30];
const MAIN=PERIODS.flatMap(n=>['買超','賣超'].map(s=>'上市主力'+s+n+'日排行'));
const OFFICIAL=[...PERIODS.flatMap(n=>['買超','賣超'].map(s=>'上市外資'+s+n+'日排行')), '上市量增排行','上市量縮排行','上市值增排行','上市值縮排行'];
const codeOk=c=>/^(?:\d{4}[A-Z]?|0[012]\d{3,4}[A-Z]?|91\d{4})$/.test(c);
const dateISO=d=>d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6);
function assert(ok,msg){if(!ok)throw Error(msg);}
function validDate(d){return /^20\d{6}$/.test(d)&&Number.isFinite(Date.parse(dateISO(d)))&&new Date(dateISO(d)).toISOString().slice(0,10)===dateISO(d);}
function daysFor(date,calendar,n=30){
 assert(validDate(date),'Invalid target date');
 const days=[]; let t=new Date(dateISO(date)+'T00:00:00Z');
 while(days.length<n){let d=t.toISOString().slice(0,10).replaceAll('-','');const holidays=calendar.years[d.slice(0,4)];
  assert(Array.isArray(holidays),'calendar missing '+d);
  const trading=![0,6].includes(t.getUTCDay())&&!holidays.includes(d);
  if(!days.length)assert(trading,'target is not trading date');
  if(trading)days.unshift(d);
  t.setUTCDate(t.getUTCDate()-1);
 }
 return days;
}
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const number=x=>{const s=String(x??'').replaceAll(',','').trim();assert(/^-?\d+$/.test(s)&&Number.isSafeInteger(Number(s)),'invalid integer '+s);return Number(s);};
const half=x=>Math.sign(x)*Math.floor(Math.abs(x)/1000+0.5);
const trunc=x=>Math.trunc(x/1000);
const format=x=>x.toLocaleString('en-US',{maximumFractionDigits:0});
const quote=x=>{x=String(x??'');return /[",\r\n]/.test(x)?'"'+x.replaceAll('"','""')+'"':x;};
const csv=(header,rows)=>[header,...rows].map(r=>r.map(quote).join(',')).join('\n')+'\n';
const snapshotDir='data_fubon/.twse-ranking-inputs';
const receiptPath=d=>'data_fubon/.twse-ranking-receipts/'+d+'.json';
const filename=(d,n)=>'fubon_'+d+'_'+n+'.csv';
const sourceURL=(kind,date)=>kind==='T86'?'https://www.twse.com.tw/rwd/zh/fund/T86?date='+date+'&selectType=ALL&response=json':'https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date='+date+'&type=ALLBUT0999&response=json';
const cutoff=d=>Date.parse(dateISO(d)+'T20:00:00+08:00');
function normalize(kind,date,obj) {
 assert(obj.stat==='OK'&&obj.date===date,kind+' wrong date / not ready: '+date);
 const table=kind==='T86'?obj:obj.tables?.find(t=>t.fields?.includes('證券代號')&&t.fields?.includes('成交金額'));
 assert(table&&Array.isArray(table.data)&&Array.isArray(table.fields),kind+' missing table');
 const fields=kind==='T86'?['證券代號','外陸資買賣超股數(不含外資自營商)']:['證券代號','證券名稱','成交股數','成交金額','收盤價','漲跌(+/-)','漲跌價差'];
 const indices=fields.map(f=>table.fields.indexOf(f));assert(indices.every(i=>i>=0),kind+' unexpected schema');
 const rows={};
 for(const row of table.data){const [c,...r]=indices.map(i=>String(row[i]??'').trim());if(!codeOk(c))continue;assert(!(c in rows),kind+' duplicate '+c);
  if(kind==='T86')rows[c]=number(r[0]);
  else{const [name,v,a,close,sign,ch]=r;const volume=number(v),value=number(a);assert(volume>=0&&value>=0&&name,kind+' invalid row '+c);rows[c]=[name,volume,value,close,sign.replace(/<[^>]+>/g,'').trim(),ch];}
 }
 assert(Object.keys(rows).length>=1000,kind+' suspiciously incomplete universe '+date);
 return rows;
}
function priceCols(c,m){
 const [name,,,cl,sign,ch]=m;
 const close=Number(cl),change=Number(String(ch).replaceAll(',',''));
 const v=sign==='-'?-Math.abs(change):Math.abs(change);
 const price=Number.isFinite(close)&&close>0?close.toFixed(2):'-';
 const valid=price!=='-'&&Number.isFinite(change)&&sign!=='X'&&close-v>0;
 const delta=valid?(v>0?'+ ':v<0?'-':'')+Math.abs(v).toFixed(2):'-';
 const pct=valid?(v>0?'+':'')+(v/(close-v)*100).toFixed(2)+'%':'-';
 return [c+' '+name,price,delta,pct];
}
function build(date,days,t86,today,prior){
 assert(days.length===30&&days.at(-1)===date&&days.every(d=>t86[d]),'missing 30 trading-day T86 window');
 const codes=Object.keys(today), active=codes.filter(c=>today[c][1]>0);
 assert(active.filter(c=>Object.hasOwn(t86[date],c)).length>=active.length*.90,'T86/MI_INDEX universe mismatch');
 const out={};
 function put(name,values,side,round,detail){
  const ranked=values.filter(r=>r[1]*side>0).sort((a,b)=>side*(b[1]-a[1])||a[0].localeCompare(b[0])).slice(0,50);
  assert(ranked.length===50,'less than 50 valid '+name);
  const rows=ranked.map(([c,v],i)=>[i+1,...priceCols(c,today[c]),...(detail?detail(c):[]),format(round(v))]);
  const cols=['Rank','Stock','Price','Change','ChangePercent',...(detail?['Buy','Sell']:[]),name.includes('賣超')?'NetSell':'NetBuy'];
  out[filename(date,name)]=csv(cols,rows);
 }
 for(const n of PERIODS){
  const window=days.slice(-n), v=codes.map(c=>[c,window.reduce((s,d)=>s+(t86[d][c]??0),0)]);
  for(const [s,side] of [['買超',1],['賣超',-1]])put('上市外資'+s+n+'日排行',v,side,half);
 }
 for(const [name,i,round] of [['量',1,half],['值',2,trunc]]){
  const v=codes.filter(c=>prior[c]).map(c=>[c,today[c][i]-prior[c][i]]);
  for(const [s,side] of [['增',1],['縮',-1]])put('上市'+name+s+'排行',v,side,round,c=>[format(round(today[c][i])),format(round(prior[c][i]))]);
 }
 return out;
}
function read(root,p){return fs.readFileSync(path.join(root,p));}
function write(root,p,b){const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});if(!fs.existsSync(f)||!fs.readFileSync(f).equals(Buffer.from(b)))fs.writeFileSync(f,b);}
const json=b=>JSON.parse(b.toString());
const jsonBytes=v=>JSON.stringify(v)+'\n';
function snapshotPath(kind,d,hash){return snapshotDir+'/'+kind+'/'+d+'/'+hash+'.json';}
function verifyRef(root,ref,kind,date) {
 assert(ref.kind===kind&&ref.date===date&&ref.url===sourceURL(kind,date)&&/^[a-f0-9]{64}$/.test(ref.raw_sha256)&&/^[a-f0-9]{64}$/.test(ref.sha256)&&ref.path===snapshotPath(kind,date,ref.sha256),'invalid source reference');
 const bytes=read(root,ref.path);assert(sha(bytes)===ref.sha256,'source snapshot SHA mismatch');
 const a=json(bytes);assert(a.kind===kind&&a.date===date&&a.raw_sha256===ref.raw_sha256&&a.url===ref.url&&a.fetched_at===ref.fetched_at&&Object.keys(a.rows).length>=1000,'source snapshot schema mismatch');
 return a.rows;
}
function rebuildReceiptOutputs(root,date,receipt) {
 assert(receipt.date===date&&receipt.schema_version===1&&receipt.source==='TWSE_T86_AND_MI_INDEX'&&['preliminary','evening_verified'].includes(receipt.stage),'ranking receipt mismatch');
 const days=daysFor(date,json(read(root,'config/twse_non_trading_days.json')));
 assert(JSON.stringify(receipt.trading_dates)===JSON.stringify(days)&&receipt.sources.length===32,'incomplete source window');
 const t86={};
 for(const [i,d] of days.entries())t86[d]=verifyRef(root,receipt.sources[i],'T86',d);
 const today=verifyRef(root,receipt.sources[30],'MI_INDEX',date),prior=verifyRef(root,receipt.sources[31],'MI_INDEX',days.at(-2));
 if(receipt.stage==='evening_verified')assert([receipt.sources[29],receipt.sources[30],receipt.sources[31]].every(r=>Date.parse(r.fetched_at)>=cutoff(date)),'evening revalidation not performed');
 const computed=build(date,days,t86,today,prior);
 assert(Object.keys(receipt.outputs).length===20,'output count mismatch');
 for(const [name,body] of Object.entries(computed)){assert(receipt.outputs[name]===sha(body),'ranking receipt output SHA mismatch '+name);}
 return computed;
}
function verifyReceipt(root,date,receipt) {
 const computed=rebuildReceiptOutputs(root,date,receipt);
 for(const [name,body] of Object.entries(computed))assert(sha(read(root,'data_fubon/'+name))===sha(body),'ranking output SHA mismatch '+name);
 return true;
}
function getReceipt(root,d){try{return json(read(root,receiptPath(d)));}catch{return null;}}
function mainCount(root,date){return MAIN.filter(n=>{try{return read(root,'data_fubon/'+filename(date,n)).toString().trim().split(/\r?\n/).length===51;}catch{return false;}}).length;}
function inspect(root,date){const r=getReceipt(root,date);if(!r)return {stage:'missing',official:0,main:mainCount(root,date)};try{verifyReceipt(root,date,r);return {stage:r.stage,official:20,main:mainCount(root,date),run_id:r.run_id||null};}catch(e){return {stage:'invalid',official:0,main:mainCount(root,date),error:e.message};}}
async function collect(root,date,{now=new Date(),fetcher=fetch,delay=1500,force=false,clock=()=>new Date()}={}){
 const days=daysFor(date,json(read(root,'config/twse_non_trading_days.json')));
 assert(date>=START,'historic Fubon data protected; earliest migration '+START);
 const current=inspect(root,date), preliminaryAt=Date.parse(dateISO(date)+'T18:00:00+08:00');
 if(now.getTime()<preliminaryAt)return {status:'WAITING_DATA',...current};
 const stage=now.getTime()>=cutoff(date)?'evening_verified':'preliminary';
 if(!force&&(current.stage==='evening_verified'||current.stage===stage))return {status:'ALREADY_VERIFIED',...current};
 const cache=new Map();
 // Reuse only validated evening snapshots for dates earlier than the three most recent trading days.
 // Early versions never become final solely because time passed.
 for(const d of days){
  const f=path.join(root,snapshotDir,'T86',d);
  if(!fs.existsSync(f))continue;
  for(const name of fs.readdirSync(f)){
   try{const p=snapshotDir+'/T86/'+d+'/'+name,bytes=read(root,p),a=json(bytes),ref={kind:'T86',date:d,url:a.url,raw_sha256:a.raw_sha256,fetched_at:a.fetched_at,path:p,sha256:sha(bytes)};
    if(Date.parse(a.fetched_at)>=cutoff(d)&&(!cache.has(d)||a.fetched_at>cache.get(d).fetched_at)){verifyRef(root,ref,'T86',d);cache.set(d,ref);}
   }catch{/* invalid snapshot must be fetched again */}
  }
 }
 let requests=0; const fetched=[];
 async function get(kind,d){
  if(requests++)await new Promise(r=>setTimeout(r,delay));
  const url=sourceURL(kind,d), response=await fetcher(url,{headers:{Accept:'application/json','Cache-Control':'no-cache'},signal:AbortSignal.timeout(45000)});
  assert(response.ok,kind+' HTTP '+response.status+' date '+d);
  const raw=Buffer.from(await response.arrayBuffer()), rows=normalize(kind,d,json(raw));
  const a={kind,date:d,url,raw_sha256:sha(raw),fetched_at:clock().toISOString(),rows};
  const bytes=jsonBytes(a), ref={kind,date:d,url,raw_sha256:a.raw_sha256,fetched_at:a.fetched_at,sha256:sha(bytes),path:snapshotPath(kind,d,sha(bytes))};
  fetched.push([ref.path,bytes]);
  console.log(kind,d,Object.keys(rows).length,a.raw_sha256.slice(0,12));return {ref,rows};
 }
 // Probe today's actual sources before requesting historical data.
 const target=await get('T86',date),mi=await get('MI_INDEX',date),prev=await get('MI_INDEX',days.at(-2));
 const sources=[],t86={};
 for(const d of days){
  if(d===date){sources.push(target.ref);t86[d]=target.rows;continue;}
  if(cache.has(d)&&!days.slice(-3).includes(d)){const r=cache.get(d);sources.push(r);t86[d]=verifyRef(root,r,'T86',d);continue;}
  const x=await get('T86',d);sources.push(x.ref);t86[d]=x.rows;
 }
 sources.push(mi.ref,prev.ref);
 const output=build(date,days,t86,mi.rows,prev.rows);
 const receipt={schema_version:1,date,source:'TWSE_T86_AND_MI_INDEX',stage,verified_at:clock().toISOString(),run_id:process.env.GITHUB_RUN_ID||null,run_attempt:process.env.GITHUB_RUN_ATTEMPT||null,trading_dates:days,sources,outputs:Object.fromEntries(Object.entries(output).map(([n,b])=>[n,sha(b)])),main_force:{expected:16,source:'pending_verified_complete_broker_source'},previous_stage:current.stage};
 for(const [p,b] of fetched)write(root,p,b);
 for(const [n,b] of Object.entries(output))write(root,'data_fubon/'+n,b);
 verifyReceipt(root,date,receipt);
 write(root,receiptPath(date),jsonBytes(receipt));
 return {status:'WRITTEN',...inspect(root,date)};
}
if(require.main===module){
 const date=process.argv[2],force=process.argv.includes('--force');
 collect(ROOT,date,{force}).then(r=>{console.log(JSON.stringify(r));if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'status='+r.status+'\nstage='+r.stage+'\n');}).catch(e=>{console.error(e.stack);process.exitCode=1;});
}
module.exports={START,PERIODS,MAIN,OFFICIAL,filename,receiptPath,daysFor,normalize,build,inspect,collect,verifyReceipt,rebuildReceiptOutputs,half,trunc,sourceURL};
