#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process'),crypto=require('node:crypto');
const {followingTradeDate,buildFromRepository}=require('./build_rs_deep_pullback');
const DIR='data_research/early-rise-tracking/cohorts',SEALED='data_research/early-rise-tracking/settled',FEE=.001425,TAX=.003,SHARES=1000;
const tidyDate=d=>String(d).replaceAll('/','').replaceAll('-','');
const dateOK=d=>/^20\d{6}$/.test(d);
const positive=v=>Number.isFinite(v)&&v>0;
const number=v=>v==null||String(v).trim()===''?null:(Number.isFinite(Number(String(v).replaceAll(',','')))?Number(String(v).replaceAll(',','')):null);
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const todayTaipei=now=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(now).replaceAll('-','');
function entryDeadline(date){return Date.parse(date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6)+'T09:00:00+08:00');}
function validateCohort(c,calendar){
 assert(c?.schema_version===1&&dateOK(c.base_date)&&dateOK(c.entry_date)&&Array.isArray(c.stocks),'invalid frozen cohort');
 assert(followingTradeDate(c.base_date,calendar)===c.entry_date,'entry not next trading date');
 assert(['observed_original','daily_validated_snapshot','late_published_snapshot','pinned_deployment_replay'].includes(c.provenance),'unknown capture type');
 assert(typeof c.captured_at==='string'&&Number.isFinite(Date.parse(c.captured_at)),'invalid capture time');
 assert(new Set(c.stocks.map(s=>s.code)).size===c.stocks.length,'duplicate stock code');
 for(const s of c.stocks)assert(/^\d{4,6}$/.test(s.code)&&typeof s.name==='string'&&s.name.length,'invalid stock');
 if(c.provenance!=='observed_original')assert(/^[a-f0-9]{40}$/.test(c.source_commit),'invalid snapshot revision');
 if(c.provenance==='pinned_deployment_replay'){assert(c.original_deployment?.status==='success'&&/^https:\/\/github\.com\/EasonLiu0913\/stock_data\/actions\/runs\/\d+\/job\/\d+$/.test(c.original_deployment.job_url)&&Number.isFinite(Date.parse(c.original_deployment.published_at))&&c.original_deployment.coverage_match===true,'missing historical deployment evidence');}
 return c;
}
function freeze(d,calendar,{capturedAt=new Date().toISOString(),provenance='daily_validated_snapshot'}={}){
 assert(d?.status==='ready'&&d.schema_version===1&&dateOK(d.price_date)&&Array.isArray(d.stocks)&&d.coverage?.eligible_rs5>=500&&d.coverage.signals===d.stocks.length,'invalid signal snapshot');
 const c={schema_version:1,base_date:d.price_date,entry_date:followingTradeDate(d.price_date,calendar),captured_at:capturedAt,snapshot_generated_at:d.generated_at,source_commit:d.source_commit,provenance,selection:{avg_volume20_lots_min:2000,price_cap:null,volume_group:'all',description:'今日訊號預設清單：前20日均量≥2,000張；不限價格/量能（固定首次封存）'},stocks:d.stocks.filter(s=>Number.isFinite(s.avg_volume20_lots)&&s.avg_volume20_lots>=2000).map(s=>({code:s.code,name:s.name,signal_close:s.close,avg_volume20_lots:s.avg_volume20_lots}))};
 return validateCohort(c,calendar);
}
function parseReport(raw,date,codes){
 assert(tidyDate(raw?.date)===date&&raw.stat==='OK'&&Array.isArray(raw.tables),'wrong-date or unsuccessful MI_INDEX');
 const table=raw.tables.find(t=>t.fields?.[0]==='證券代號'&&t.fields[1]==='證券名稱'&&t.fields.includes('收盤價')&&t.fields.includes('開盤價'));
 assert(table&&Array.isArray(table.data),'missing quote table');
 const ix=Object.fromEntries(table.fields.map((v,i)=>[v,i]));const rows={};
 for(const r of table.data){
  const code=String(r[0]).trim();if(!codes.has(code))continue;
  assert(!(code in rows),'duplicate quote');
  const v=field=>number(r[ix[field]]);
  rows[code]={open:v('開盤價'),close:v('收盤價'),volume:v('成交股數'),change:v('漲跌價差'),sign:String(r[ix['漲跌(+/-)']]??'').replace(/<[^>]*>/g,'').trim().toUpperCase(),high:v('最高價'),low:v('最低價')};
 }
 return rows;
}
function refMatches(prev,q){
 if(!positive(prev)||!positive(q?.close)||q.change==null||q.sign.includes('X'))return false;
 const r=q.change===0?q.close:q.sign==='+'?q.close-q.change:q.sign==='-'?q.close+q.change:null;
 return positive(r)&&Math.abs(prev-r)<=Math.max(.031,prev*.00008);
}
function valuation(open,close){
 const purchase=open*SHARES,cost=purchase*(1+FEE),market_value=close*SHARES,buy_fee=purchase*FEE,sell_fee=market_value*FEE,tax=market_value*TAX,net=market_value-cost-sell_fee-tax;
 return {close,price_change_pct:(close/open-1)*100,market_value,cost,buy_fee,sell_fee,fees:buy_fee+sell_fee,tax,net,net_return_pct:100*net/cost};
}
function build({cohorts,calendar,report,asOf,sourceCommit,sealed={}}){
 const all=cohorts.map(c=>validateCohort(c,calendar)).sort((a,b)=>b.entry_date.localeCompare(a.entry_date));
 assert(new Set(all.map(c=>c.entry_date)).size===all.length,'duplicate batch date');
 const wanted=new Map(),dates=new Map();
 for(const c of all){
  if(sealed[c.entry_date])continue;
  const days=[c.entry_date];for(let i=1;i<3;i++)days.push(days.at(-1)?followingTradeDate(days.at(-1),calendar):null);dates.set(c.entry_date,days);
  for(const day of days){if(!day||day>asOf)continue;if(!wanted.has(day))wanted.set(day,new Set());for(const s of c.stocks)wanted.get(day).add(s.code);}
 }
 const quotes=new Map();for(const [date,codes] of wanted)quotes.set(date,report(date,codes));
 const batches=all.map(c=>{
  if(sealed[c.entry_date]){const b=sealed[c.entry_date];assert(b.entry_date===c.entry_date&&b.base_date===c.base_date&&JSON.stringify(b.stocks)===JSON.stringify(c.stocks)&&b.quote_sources?.length===3&&b.quote_sources.every(x=>x.status==='ready'&&/^[a-f0-9]{64}$/.test(x.sha256)),'invalid frozen completed result');return b;}
  const days=dates.get(c.entry_date);const publicationTime=c.provenance==='pinned_deployment_replay'?c.original_deployment.published_at:c.captured_at;const late=c.provenance!=='observed_original'&&Date.parse(publicationTime)>=entryDeadline(c.entry_date);
  const rows=c.stocks.map(s=>{
   const entry=quotes.get(days[0])?.rows[s.code];const open=positive(entry?.open)&&entry.volume>0?entry.open:null;let prev=null,pathValid=true;
   const track=days.map((date,i)=>{
    const q=quotes.get(date)?.rows[s.code];let status='ready';
    if(!date||date>asOf)status='not_due';
    else if(!quotes.get(date)?.valid)status='awaiting_data';
    else if(!positive(open))status='entry_unavailable';
    else if(!positive(q?.close)||!(q.volume>0))status='no_close';
    else if(i>0&&(!pathValid||!refMatches(prev,q)))status='reference_unverified';
    if(status!=='ready'){pathValid=false;prev=q?.close??null;return {date,status,close:positive(q?.close)?q.close:null,price_change_pct:positive(q?.close)&&positive(open)?(q.close/open-1)*100:null,valuation:null};}
    prev=q.close;return {date,status,close:q.close,price_change_pct:(q.close/open-1)*100,valuation:valuation(open,q.close)};
   });
   return {...s,open,entry_cost:open===null?null:open*SHARES*(1+FEE),track};
  });
  const count=rows.length,entryComplete=rows.every(s=>s.entry_cost!=null);
  const totalCost=count&&entryComplete?rows.reduce((n,r)=>n+r.entry_cost,0):null;
  const summary=days.map((date,i)=>{
   const v=rows.map(r=>r.track[i].valuation).filter(Boolean),complete=count>0&&v.length===count,base={date,complete,covered:v.length,total:count,status:count===0?'empty':complete?'ready':!date||date>asOf?'not_due':'incomplete',cost:totalCost,market_value:null,fees:null,tax:null,net:null,net_return_pct:null,wins:null};
   if(!complete)return base;
   for(const k of ['market_value','fees','tax','net'])base[k]=v.reduce((a,b)=>a+b[k],0);
   base.net_return_pct=100*base.net/base.cost;base.wins=v.filter(r=>r.net>0).length;return base;
  });
  return {...c,late,dates:days,rows,summary,quote_sources:days.map(date=>({date,...(quotes.get(date)?.source||{})}))};
 });
 return {schema_version:1,as_of:asOf,source_commit:sourceCommit,rule:{shares:SHARES,fee_rate:FEE,tax_rate:TAX,entry:'次交易日開盤',exit:'第1、2、3交易日收盤各自模擬賣出',no_actual_trades:true},batches};
}
function readQuote(root,date,codes,sha){
 const p='data_twse_mi_index/'+date+'_twse_mi_index.json',file=path.join(root,p);
 if(!fs.existsSync(file))return {valid:false,rows:{},source:{status:'missing'}};
 try{const bytes=fs.readFileSync(file),rows=parseReport(JSON.parse(bytes),date,codes);return {valid:true,rows,source:{status:'ready',path:p,sha256:hash(bytes),commit:sha}};}
 catch(e){return {valid:false,rows:{},source:{status:'invalid',path:p,error:String(e.message)}};}
}
function writeAtomic(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file+'.tmp',JSON.stringify(value,null,2)+'\n');fs.renameSync(file+'.tmp',file);}
function stored(root,dir){const p=path.join(root,dir);return fs.existsSync(p)?fs.readdirSync(p).filter(f=>/^20\d{6}\.json$/.test(f)).map(f=>read(path.join(p,f))):[];}
function main(args=process.argv.slice(2),root=path.resolve(__dirname,'..')){
 const mode=args[0],arg=k=>{const i=args.indexOf(k);return i<0?null:args[i+1];},calendar=read(path.join(root,'config/twse_non_trading_days.json')),sha=arg('--source-commit')||execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
 if(mode==='archive'){
  const target=arg('--target-date');assert(dateOK(target),'target date required');
  const entry=followingTradeDate(target,calendar);assert(entry,'unknown next trading day');const file=path.join(root,DIR,entry+'.json');
  if(fs.existsSync(file)){validateCohort(read(file),calendar);console.log('ALREADY_FROZEN',entry);return;}
  const snapshot=buildFromRepository(root).early_rise;
  if(snapshot.price_date!==target)throw Error('Exact-date signal unavailable: expected '+target+' got '+snapshot.price_date+'; refusing historical substitute.');
  const cohort=freeze(snapshot,calendar);writeAtomic(file,cohort);console.log('FROZEN_COHORT',entry,cohort.stocks.length,cohort.source_commit);return;
 }
 if(['build','seal','plan'].includes(mode)){
  const asOf=arg('--as-of')||todayTaipei(new Date());assert(dateOK(asOf));
  const cohorts=stored(root,DIR),sealed=Object.fromEntries(stored(root,SEALED).map(b=>[b.entry_date,b]));
  if(mode==='plan'){
   const paths=new Set();for(const c of cohorts){validateCohort(c,calendar);if(sealed[c.entry_date])continue;let d=c.entry_date;for(let i=0;i<3&&d;i++,d=followingTradeDate(d,calendar)){if(d<=asOf)paths.add('/data_twse_mi_index/'+d+'_twse_mi_index.json');}}
   console.log([...paths].sort().join('\n'));return;
  }
  const result=build({cohorts,calendar,asOf,sourceCommit:sha,sealed,report:(d,c)=>readQuote(root,d,c,sha)});
  if(mode==='seal'){
   for(const b of result.batches){if(sealed[b.entry_date]||!b.dates[2]||b.dates[2]>asOf||!b.quote_sources.every(s=>s.status==='ready'))continue;writeAtomic(path.join(root,SEALED,b.entry_date+'.json'),b);console.log('SEALED_BATCH',b.entry_date);}
   return;
  }
  const out=arg('--output');assert(out,'output required');writeAtomic(path.resolve(out),result);console.log('EARLY_RISE_TRACKING',JSON.stringify({batches:result.batches.length,latest:result.batches[0]?.entry_date,asOf}));return;
 }
 throw Error('Expected archive or build');
}
if(require.main===module)main();
module.exports={freeze,validateCohort,parseReport,refMatches,valuation,build,readQuote,main,DIR,SEALED};
