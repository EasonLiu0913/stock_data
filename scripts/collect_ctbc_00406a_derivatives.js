'use strict';
const EXPECTED_FUND = {CNO:'00682450', ETF_ID:'00406A', FID:'E0038'};
function requireCondition(ok, label) { if (!ok) throw new Error(label); }
function number(raw, label) {
  requireCondition(typeof raw==='number'||typeof raw==='string',label);
  const s=String(raw).replace(/,/g,'').trim();
  requireCondition(/^-?\d+(?:\.\d+)?$/.test(s),label);
  const n=Number(s);requireCondition(Number.isFinite(n),label);return n;
}
function close(a,b,tol=.015){return Math.abs(a-b)<=tol}
function normalize(payload, date) {
  requireCondition(/^20\d{6}$/.test(date),'date format');
  requireCondition(payload?.ResultCode === 0,'CTBC ResultCode not OK');
  const d=payload.Data;
  requireCondition(d?.Fund?.length===1&&Object.entries(EXPECTED_FUND).every(([k,v])=>d.Fund[0][k]===v),'wrong fund');
  requireCondition(d.FundAssets?.length===1,'fund assets missing');
  const a=d.FundAssets[0];
  requireCondition(a.FID===EXPECTED_FUND.FID&&a['資料日期']?.replaceAll('/','')===date&&a.NAV_DT?.slice(0,10).replaceAll('-','')===date,'stale or wrong date');
  requireCondition(a.NAV_CURX==='台幣','currency mismatch');
  const assets=number(a['基金淨資產'],'assets'), units=number(a['基金在外流通單位數'],'units'), nav=number(a['基金每單位淨值'],'nav');
  requireCondition(Number.isSafeInteger(assets)&&assets>0&&Number.isSafeInteger(units)&&units>0&&nav>0&&close(assets/units,nav,.0051),'NAV / units reconciliation failed');
  const groups=new Map();
  requireCondition(Array.isArray(d.FundAssetsDetail),'missing groups');
  for(const g of d.FundAssetsDetail){requireCondition(!groups.has(g.Code)&&Array.isArray(g.Data),'duplicate or malformed group');groups.set(g.Code,g);}
  function group(code){const g=groups.get(code);requireCondition(g!=null,'missing '+code+' group');return g}
  const futureGroup=group('FUTURE'),optionGroup=group('OPTION');
  function shared(r) {
    requireCondition(r.cur_==='TWD'&&/^20\d{4}$/.test(r.ym_)&&typeof r.code_==='string'&&r.code_.length>0,'invalid contract identity');
    const qty=number(r.qty_,'contract quantity'),weight=number(r.weights_,'weight');
    requireCondition(Number.isSafeInteger(qty)&&qty!==0&&Math.sign(qty)===Math.sign(weight),'invalid contract quantity/weight');
    return {code:r.code_,name:r.name_,contract_month:r.ym_,signed_contracts:qty,reported_weight_pct:weight};
  }
  const futures=futureGroup.Data.map(r=>{requireCondition(r.invtp_==='FUTURE'&&r.code_==='TX','unexpected futures contract');const row=shared(r),price=number(r.price_,'futures settlement price'),amount=number(r.amount_,'futures amount');
    requireCondition(price>0&&close(price*200*row.signed_contracts,amount,1)&&close(amount*100/assets,row.reported_weight_pct),'futures notional mismatch');
    return {...row,settlement_price:price,signed_notional_twd:amount};});
  const options=optionGroup.Data.map(r=>{requireCondition(r.invtp_==='OTO'&&['C','P'].includes(r.ename_),'unexpected option type');
    // The issuer reports series and contract month, NOT exact strike, premium or market value.
    // Current source price_ = 0 and amount_ = 1 are placeholders. Never interpret those as trade prices.
    return {...shared(r),option_type:r.ename_,strike:null,execution_premium:null,exact_expiry_date:null};});
  const id=new Set();
  for(const r of [...futures,...options]) {let k=[r.code,r.contract_month,r.option_type||'FUTURE'].join(':');requireCondition(!id.has(k),'duplicate contract series');id.add(k);}
  const sum=a=>a.reduce((s,r)=>s+r.reported_weight_pct,0);
  requireCondition(close(sum(futures),number(futureGroup.Sum,'futures total weight'))&&close(sum(options),number(optionGroup.Sum,'options total weight')),'group weight reconciliation failed');
  const cashGroup=group('CASH'),marginGroup=group('MARGIN');
  const unique=(g,k)=>{const rows=g.Data.filter(r=>r.invtp_===k);requireCondition(rows.length===1,'missing or duplicate '+k);return number(rows[0].amount_,k)};
  const cash=unique(cashGroup,'CASH'), margin=unique(marginGroup,'MARGIN'),payables=unique(cashGroup,'PAYRCIV');
  requireCondition(cash>=0&&cash<=assets&&margin>=0&&margin<=assets,'asset bounds');
  return {schema_version:1,etf_code:'00406A',date,source:'CTBC issuer ETFHoldingWeight',source_observed_at:payload.ExecuteTime??null,assets_twd:assets,units,nav_twd:nav,cash_twd:cash,cash_pct:100*cash/assets,margin_twd:margin,payables_twd:payables,futures,options,short_call_contracts:options.filter(r=>r.option_type==='C'&&r.signed_contracts<0).reduce((s,r)=>s-r.signed_contracts,0),long_futures_contracts:futures.filter(r=>r.signed_contracts>0).reduce((s,r)=>s+r.signed_contracts,0),futures_reported_weight_pct:sum(futures),options_reported_weight_pct:sum(options)};
}
module.exports={normalize};

const BASE='https://www.ctbcinvestments.com.tw';
const HOLDING='/API/etf/ETFHoldingWeight';
const AUTH='/API/home/AuthToken';
function queryDate(date,now=new Date()){
  requireCondition(/^20\d{6}$/.test(date),'date format');
  const day=date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6);
  const target=new Date(day+'T10:30:00.000Z');
  requireCondition(!Number.isNaN(target.getTime())&&target.toISOString().slice(0,10)===day,'invalid date');
  const local=Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(now).replaceAll('-','');
  requireCondition(date<=local,'future date');
  return date===local?now.toISOString():target.toISOString();
}
async function post(fetcher,stage,pathname,query,body){
  const url=new URL(pathname,BASE);
  url.searchParams.set('token',query);
  const headers={Accept:'application/json, text/plain, */*',Origin:BASE,Referer:BASE+'/Etf/00682450/Combination'};
  if(body!==undefined)headers['Content-Type']='application/json; charset=UTF-8';
  let response;
  try {response=await fetcher(url.toString(),{method:'POST',headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(25000)});}
  catch{throw new Error(stage+' network request failed (details redacted)');}
  if(!response.ok)throw new Error(stage+' HTTP '+response.status);
  let value;
  try{value=await response.json();}catch{throw new Error(stage+' did not return JSON');}
  if(value?.ResultCode!==0)throw new Error(stage+' ResultCode not OK (details redacted)');
  return value;
}
async function collect(date,fetcher=fetch,now=new Date()){
  const startDate=queryDate(date,now);
  const auth=await post(fetcher,'AuthToken',AUTH,'www.ctbcinvestments.com',{token:'www.ctbcinvestments.com'});
  const token=auth?.Data?.token;
  requireCondition(typeof token==='string'&&token.length>0&&token.length<=4096,'AuthToken missing token');
  const holdings=await post(fetcher,'ETFHoldingWeight',HOLDING,token,{token,FID:EXPECTED_FUND.FID,StartDate:startDate});
  return {...normalize(holdings,date),retrieved_at:now.toISOString(),source_url:BASE+HOLDING,source_status:'issuer_api_verified'};
}
function verifyStored(data,date){
  requireCondition(data?.source_status==='issuer_api_verified'&&data?.source_url===BASE+HOLDING&&data.schema_version===1&&data.etf_code==='00406A'&&data.date===date,'stored file identity mismatch');
  requireCondition(Number.isSafeInteger(data.short_call_contracts)&&Array.isArray(data.options)&&data.short_call_contracts===data.options.filter(r=>r.option_type==='C'&&r.signed_contracts<0).reduce((s,r)=>s-r.signed_contracts,0),'stored call totals invalid');
  requireCondition(Number.isSafeInteger(data.long_futures_contracts)&&Array.isArray(data.futures)&&data.long_futures_contracts===data.futures.filter(r=>r.signed_contracts>0).reduce((s,r)=>s+r.signed_contracts,0),'stored future totals invalid');
}
async function run(argv=process.argv.slice(2)){
  const date=argv[0]; queryDate(date);
  const fs=require('node:fs'),path=require('node:path');
  const out=path.resolve(__dirname,'../data_active_etf_flow/derivatives/00406A',date+'.json');
  if(fs.existsSync(out)){verifyStored(JSON.parse(fs.readFileSync(out,'utf8')),date);console.log('ALREADY_VALID '+date);return;}
  const data=await collect(date);
  fs.mkdirSync(path.dirname(out),{recursive:true});
  fs.writeFileSync(out,JSON.stringify(data,null,2)+'\n',{flag:'wx'}); 
  console.log('VERIFIED '+date+' short_call='+data.short_call_contracts+' long_TX='+data.long_futures_contracts+' output='+path.relative(process.cwd(),out));
}
if(require.main===module) run().catch(e=>{console.error('CTBC collector failed: '+e.message);process.exitCode=1});
Object.assign(module.exports,{collect,queryDate,verifyStored});
