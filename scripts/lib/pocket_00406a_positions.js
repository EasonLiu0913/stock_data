'use strict';
const crypto=require('node:crypto');
const ETF='00406A';
const BASE='https://www.pocket.tw';
const AUTH=BASE+'/api/cm/identity/token';
const HOLDINGS=BASE+'/api/cm/MobileService/ashx/GetDtnoData.ashx?action=getdtnodata&DtNo=59449513&ParamStr=AssignID%3D00406A%3BMTPeriod%3D0%3BDTMode%3D0%3BDTRange%3D1%3BDTOrder%3D1%3BMajorTable%3DM722%3B&FilterNo=0';
const TITLES=['日期','標的代號','標的名稱','權重(%)','持有數','單位'];
const MISSING=['assets_twd','units','nav_twd','futures.settlement_price','futures.signed_notional_twd','options.strike','options.execution_premium','options.exact_expiry_date'];
const snapshotPath=date=>'data_active_etf_flow/derivatives/00406A-pocket/'+date+'.json';
const sha=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
function check(ok,msg){if(!ok)throw Error(msg)}
function dateOK(d){return /^20\d{6}$/.test(d)&&new Date(d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6)+'T00:00:00Z').toISOString().slice(0,10).replaceAll('-','')===d}
function number(raw,label){const s=String(raw??'').trim().replaceAll(',','');check(/^-?\d+(\.\d+)?$/.test(s),label);const n=Number(s);check(Number.isFinite(n),label);return n}
const round=n=>Number(n.toFixed(2));
function position(row){
 const [date,code,name,w,q,unit]=row;
 check(unit==='口'&&typeof name==='string'&&name.length>0,'invalid contract unit/name');
 const signed_contracts=number(q,'invalid quantity'),reported_weight_pct=number(w,'invalid weight');
 check(Number.isSafeInteger(signed_contracts)&&signed_contracts!==0&&Math.sign(signed_contracts)===Math.sign(reported_weight_pct),'quantity/weight sign conflict');
 let m=code.match(/^(20\d{2}(?:0[1-9]|1[0-2]))TX$/);
 if(m){check(/(?:臺|台)(?:股|指)期貨/.test(name),'unexpected futures name');return {kind:'FUTURE',source_code:code,code:'TX',name,contract_month:m[1],signed_contracts,reported_weight_pct,settlement_price:null,signed_notional_twd:null}}
 // Pocket reports series + exchange month/year-letter + full year (without strike).
 // TAIFEX month codes: A-L calls, M-X puts. Match the explicit full year and name too.
 m=code.match(/^(TX[O1-5A-Z])([A-X])(\d)(20\d{2})$/);
 check(m&&/選擇權(?:.*)(買權|賣權)$/.test(name),'unrecognized option series');
 const [,series,letter,digit,year]=m;check(year.endsWith(digit),'year suffix mismatch');
 const n=letter.charCodeAt(0)-65,option_type=n<12?'C':'P';
 check(name.endsWith(option_type==='C'?'買權':'賣權'),'option type mismatch');
 return {kind:'OPTION',source_code:code,code:series,name,contract_month:year+String(n%12+1).padStart(2,'0'),option_type,signed_contracts,reported_weight_pct,strike:null,execution_premium:null,exact_expiry_date:null};
}
function totals(futures,options){return {long_futures_contracts:futures.filter(r=>r.signed_contracts>0).reduce((a,r)=>a+r.signed_contracts,0),short_call_contracts:options.filter(r=>r.option_type==='C'&&r.signed_contracts<0).reduce((a,r)=>a-r.signed_contracts,0),futures_reported_weight_pct:round(futures.reduce((a,r)=>a+r.reported_weight_pct,0)),options_reported_weight_pct:round(options.reduce((a,r)=>a+r.reported_weight_pct,0))}}
function normalize(payload,date,{capture_kind,observed_at,retrieved_at}){
 check(dateOK(date),'invalid target date');
 check(JSON.stringify(payload?.Title)===JSON.stringify(TITLES)&&Array.isArray(payload.Data)&&payload.Data.length>0,'Pocket column/row contract failed');
 check(['user_supplied_response','guest_api_response'].includes(capture_kind)&&Number.isFinite(Date.parse(observed_at))&&Number.isFinite(Date.parse(retrieved_at))&&Date.parse(observed_at)<=Date.parse(retrieved_at),'invalid capture provenance');
 const seen=new Set(),futures=[],options=[],money={};let equity_count=0;
 for(const r of payload.Data){
  check(Array.isArray(r)&&r.length===6&&r.every(x=>typeof x==='string')&&r[0]===date&&r[1]&&r[2]&&!seen.has(r[1]),'wrong date, duplicate or invalid holding row');seen.add(r[1]);
  if(r[5]==='股'){check(Number.isSafeInteger(number(r[4],'invalid equity quantity'))&&Number(r[4].replaceAll(',',''))>=0&&number(r[3],'invalid equity weight')>=0,'invalid equity holding');equity_count++;continue}
  if(r[5]==='口'){const p=position(r);(p.kind==='FUTURE'?futures:options).push(p);continue}
  check(r[5]==='元','unexpected holding unit');
  const val=number(r[4],'invalid cash amount');check(Number.isSafeInteger(val),'non-integer cash amount');
  money[r[1]]={source_code:r[1],name:r[2],amount_twd:val,reported_weight_pct:r[3]===''?null:number(r[3],'invalid money weight')};
 }
 check(equity_count>0&&futures.length>0&&options.length>0,'missing disclosed equities/futures/options; cannot assume zero');
 for(const k of ['C_NTD','M_NTD'])check(money[k]&&money[k].amount_twd>=0&&money[k].reported_weight_pct!==null&&money[k].reported_weight_pct>=0,'missing cash/margin value or weight');
 return {schema_version:1,etf_code:ETF,date,source:'Pocket 口袋證券持股明細',source_url:HOLDINGS,source_status:'pocket_positions_verified_partial',capture_kind,observed_at,retrieved_at,payload_sha256:sha(payload),data_row_count:payload.Data.length,equity_count,futures,options,...totals(futures,options),money_rows:money,cash_twd:money.C_NTD.amount_twd,cash_pct:money.C_NTD.reported_weight_pct,margin_twd:money.M_NTD.amount_twd,margin_reported_weight_pct:money.M_NTD.reported_weight_pct,assets_twd:null,units:null,nav_twd:null,missing_fields:[...MISSING]};
}
function validateSnapshot(s,date){
 try{
  check(s?.schema_version===1&&s.etf_code===ETF&&s.date===date&&dateOK(date)&&s.source_url===HOLDINGS&&s.source_status==='pocket_positions_verified_partial','backup identity mismatch');
  check(['user_supplied_response','guest_api_response'].includes(s.capture_kind)&&Number.isFinite(Date.parse(s.observed_at))&&Number.isFinite(Date.parse(s.retrieved_at))&&Date.parse(s.observed_at)<=Date.parse(s.retrieved_at)&&/^[a-f0-9]{64}$/.test(s.payload_sha256),'invalid capture provenance');
  check(Array.isArray(s.futures)&&s.futures.length>0&&Array.isArray(s.options)&&s.options.length>0&&Number.isSafeInteger(s.equity_count)&&s.equity_count>0&&s.money_rows&&s.data_row_count===s.equity_count+s.futures.length+s.options.length+Object.keys(s.money_rows).length,'invalid complete row counts');
  const seen=new Set();
  for(const [kind,rows] of [['FUTURE',s.futures],['OPTION',s.options]])for(const p of rows){
   const rebuilt=position([date,p.source_code,p.name,String(p.reported_weight_pct),String(p.signed_contracts),'口']);
   check(p.kind===kind&&!seen.has(p.source_code)&&JSON.stringify(p)===JSON.stringify(rebuilt),'invalid/duplicate backup contract or invented values');seen.add(p.source_code);
  }
  for(const [code,p] of Object.entries(s.money_rows))check(code===p.source_code&&typeof p.name==='string'&&Number.isSafeInteger(p.amount_twd)&&(p.reported_weight_pct===null||Number.isFinite(p.reported_weight_pct)),'invalid money row');
  const cash=s.money_rows.C_NTD,margin=s.money_rows.M_NTD;
  check(cash&&margin&&cash.amount_twd>=0&&margin.amount_twd>=0&&cash.reported_weight_pct>=0&&margin.reported_weight_pct>=0&&cash.reported_weight_pct!==null&&margin.reported_weight_pct!==null&&s.cash_twd===cash.amount_twd&&s.cash_pct===cash.reported_weight_pct&&s.margin_twd===margin.amount_twd&&s.margin_reported_weight_pct===margin.reported_weight_pct,'cash/margin mismatch');
  for(const [k,v] of Object.entries(totals(s.futures,s.options)))check(s[k]===v,'contract totals mismatch');
  check(s.assets_twd===null&&s.units===null&&s.nav_twd===null&&JSON.stringify(s.missing_fields)===JSON.stringify(MISSING),'undisclosed data must stay null');
  return [];
 }catch(e){return [e.message]}
}
async function request(fetcher,url,init,stage){
 let res;try{res=await fetcher(url,{...init,redirect:'error',signal:AbortSignal.timeout(25000)})}catch{throw Error(stage+' network failure (details redacted)')}
 if(!res.ok){const e=Error(stage+' HTTP '+res.status);e.httpStatus=res.status;e.retryAfter=res.headers?.get?.('retry-after')||null;throw e}
 try{return await res.json()}catch{throw Error(stage+' invalid JSON (details redacted)')}
}
async function collect(date,fetcher=fetch,now=()=>new Date()){
 const auth=await request(fetcher,AUTH,{method:'POST',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'guest',client_id:'cm-etf-web'})},'Pocket guest token');
 check(typeof auth?.access_token==='string'&&auth.access_token.length>0&&auth.access_token.length<=8192,'invalid Pocket guest token');
 const raw=await request(fetcher,HOLDINGS,{method:'GET',headers:{accept:'application/json',authorization:'Bearer '+auth.access_token}},'Pocket holdings');
 const retrieved_at=now().toISOString();
 return normalize(raw,date,{capture_kind:'guest_api_response',observed_at:retrieved_at,retrieved_at});
}
module.exports={HOLDINGS,AUTH,TITLES,MISSING,snapshotPath,normalize,validateSnapshot,collect};
